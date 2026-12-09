import test from "node:test";
import assert from "node:assert/strict";
import { planModelTrial, runModelTrial, type ModelTrialDeps } from "../../server/lib/model-trials";
import { readTrialResponse } from "../../server/lib/model-trials-runtime";

const id = "11111111-1111-4111-8111-111111111111";
function wav(seconds=1) {
  const b=Buffer.alloc(44+32000*seconds);
  b.write("RIFF",0);b.writeUInt32LE(b.length-8,4);b.write("WAVEfmt ",8);
  b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);
  b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28);
  b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write("data",36);
  b.writeUInt32LE(b.length-44,40);return b.toString("base64");
}
const image = {requestId:id,kind:"image",prompt:"A green tree",quality:"low"};
test("specialist plans pin route, price, provider and payload rather than trusting caller overrides",()=>{
  const p=planModelTrial(image);
  assert.equal(p.model,"black-forest-labs/flux-3-1-image");
  assert.equal(p.maximumCostCents,3);
  assert.equal(p.payload.n,1);
  assert.equal(p.payload.resolution,"1K");
  assert.equal(p.payload.response_format,"b64_json");
  assert.equal(p.payload.provider.allow_fallbacks,false);
  const t=planModelTrial({requestId:id,kind:"transcription",audio:wav(1)});
  assert.equal(t.model,"microsoft/mai-transcribe-2.5");
  assert.equal(t.maximumCostCents,1);
  assert.equal(t.payload.input_audio.format,"wav");
  for(const extra of [{model:"other"},{url:"http://127.0.0.1"},{provider:{}},
    {n:10},{requestId:"../unsafe"},{quality:"max"},{prompt:""}]) {
    assert.throws(()=>planModelTrial({...image,...extra}));
  }
});
test("duration is derived from exact PCM bytes, never caller claims or compressed headers",()=>{
  assert.throws(()=>planModelTrial({requestId:id,kind:"transcription",audio:wav(301)}));
  for(const audio of ["garbage","data:audio/wav;base64,"+wav(),Buffer.from("fake wav").toString("base64")]) {
    assert.throws(()=>planModelTrial({requestId:id,kind:"transcription",audio}));
  }
  assert.throws(()=>planModelTrial({requestId:id,kind:"transcription",audio:wav(),seconds:1}));
});
function fixture(changes:Partial<ModelTrialDeps>={}) {
  const events:string[]=[];
  const d:ModelTrialDeps={
    authorize:async()=>{events.push("auth");},
    reserve:async args=>{events.push("reserve");return {id:1,attemptKey:args.attemptKey};},
    settle:async()=>{events.push("settle");}, overrun:async()=>{events.push("overrun");},
    record:async()=>{events.push("ledger");return true;},
    send:async()=>{events.push("send");return {body:{text:"hello",usage:{seconds:1,cost:0.00003}},
      generationId:"gen-test"};},
    ...changes,
  };
  return {d,events};
}
test("paid trial rechecks authority after durable claim and records before settlement",async()=>{
  const {d,events}=fixture();
  const r=await runModelTrial(1,{requestId:id,kind:"transcription",audio:wav()},d);
  assert.deepEqual(events,["auth","reserve","auth","send","ledger","settle"]);
  assert.equal(r.requestedModel,"microsoft/mai-transcribe-2.5");
  assert.equal(r.servedModel,null,"do not invent an exact served identity");
  assert.equal(r.text,"hello");
});
test("denied reservation, changed authority, unknown network outcomes never send/replay",async()=>{
  for(const stage of ["reserve","auth","send"]) {
    let authorizations=0,sends=0,settlements=0;
    const {d}=fixture({
      authorize:async()=>{if(stage==="auth"&&++authorizations===2)throw new Error("stopped");},
      reserve:async a=>{if(stage==="reserve")throw new Error("duplicate or exhausted");return {id:1,attemptKey:a.attemptKey};},
      send:async()=>{sends++;throw new Error("unknown outcome");},
      settle:async()=>{settlements++;},
    });
    await assert.rejects(()=>runModelTrial(1,{requestId:id,kind:"transcription",audio:wav()},d));
    assert.equal(sends,stage==="send"?1:0);
    assert.equal(settlements,stage==="auth"?1:0);
  }
});
test("missing cost/output or overrun cannot silently release the hold",async()=>{
  for(const body of [{text:"hello"},{text:"",usage:{seconds:1,cost:0.00003}},
    {text:"hello",usage:{seconds:1,cost:"0"}},{text:"hello",usage:{seconds:1,cost:5}}]){
    const {d,events}=fixture({send:async()=>({body,generationId:"gen-test"})});
    await assert.rejects(()=>runModelTrial(1,{requestId:id,kind:"transcription",audio:wav()},d));
    assert.equal(events.includes("settle"),false);
  }
});
test("ledger or settlement failure preserves the received result with an explicit held status",async()=>{
  for(const field of ["record","settle"] as const){
    const {d}=fixture({[field]:async()=>{throw new Error("unavailable");}});
    const r=await runModelTrial(1,{requestId:id,kind:"transcription",audio:wav()},d);
    assert.equal(r.text,"hello");assert.equal(r.billingStatus,"held");
  }
});

test("a PNG header without complete image data cannot settle or masquerade as a usable image",async()=>{
  const b=Buffer.alloc(33);Buffer.from([137,80,78,71,13,10,26,10]).copy(b);b.write("IHDR",12);
  b.writeUInt32BE(1024,16);b.writeUInt32BE(1024,20);
  const {d,events}=fixture({send:async()=>({generationId:null,
    body:{data:[{b64_json:b.toString("base64"),media_type:"image/png"}],usage:{cost:0.0075}}})});
  await assert.rejects(()=>runModelTrial(1,image,d));
  assert.equal(events.includes("settle"),false);
});

test("media transport parsing rejects provider errors and oversized or malformed JSON without leaking bodies",async()=>{
  for(const response of [
    new Response("private-provider-diagnostic",{status:401}),
    new Response("<html>private-provider-diagnostic</html>",{headers:{"content-type":"text/html"}}),
    new Response("{",{headers:{"content-type":"application/json"}}),
    new Response(" ".repeat(18*1024*1024+1),{headers:{"content-type":"application/json"}}),
  ]) await assert.rejects(()=>readTrialResponse(response),error=>
    error instanceof Error&&!error.message.includes("private-provider-diagnostic"));
  assert.deepEqual(await readTrialResponse(new Response('{"text":"OK"}',
    {headers:{"content-type":"application/json"}})),{text:"OK"});
});
