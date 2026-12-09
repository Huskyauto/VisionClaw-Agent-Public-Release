import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import sharp from "sharp";
import { once } from "node:events";
import { registerModelTrialRoutes } from "../../server/routes/model-trials";
import { currentTenantId } from "../../server/lib/tenant-context";

test("real HTTP trial handlers require owner, refuse unsafe input and bind trusted execution scope",async()=>{
  const png=await sharp({create:{width:1024,height:1024,channels:3,background:"#336633"}}).png().toBuffer();
  const app=express();app.use(express.json());
  let sends=0;
  const attempted=new Set<string>();
  registerModelTrialRoutes(app,{
    auth:(req,res,next)=>{if(req.headers["x-fixture-auth"]!=="yes"){res.sendStatus(401);return;}next();},
    requireOwner:(req,res)=>{if(req.headers["x-fixture-owner"]!=="yes"){res.sendStatus(403);return false;}return true;},
    tenantFor:req=>Number(req.headers["x-fixture-tenant"])||null,
    status:async()=>({available:true,paidPaused:false}),
    runtime:()=>({
      authorize:async()=>{assert.equal(currentTenantId(),1);},
      reserve:async a=>{
        if(attempted.has(a.attemptKey))throw new Error("Attempt already used");
        attempted.add(a.attemptKey);return {id:1,attemptKey:a.attemptKey};
      },settle:async()=>true,overrun:async()=>{},
      record:async()=>true,
      send:async()=>{
        sends++;
        return {generationId:null,body:{data:[{b64_json:png.toString("base64"),media_type:"image/png"}],usage:{cost:0.0075}}};
      },
    }),
  });
  const server=app.listen(0,"127.0.0.1");await once(server,"listening");
  const base=`http://127.0.0.1:${(server.address() as any).port}/api/admin/model-trials`;
  const headers={"content-type":"application/json","x-fixture-auth":"yes","x-fixture-owner":"yes","x-fixture-tenant":"1"};
  try {
    assert.equal((await fetch(base)).status,401);
    assert.equal((await fetch(base,{headers:{...headers,"x-fixture-owner":"no"}})).status,403);
    assert.equal((await fetch(base,{headers:{...headers,"x-fixture-tenant":"2"}})).status,403);
    const status=await fetch(base,{headers});assert.equal(status.status,200);
    assert.equal(status.headers.get("cache-control"),"private, no-store");
    const input={kind:"image",requestId:"11111111-1111-4111-8111-111111111111",prompt:"Tree",quality:"low"};
    assert.equal((await fetch(base,{method:"POST",headers,body:JSON.stringify({...input,url:"http://127.0.0.1"})})).status,400);
    assert.equal(sends,0);
    const result=await fetch(base,{method:"POST",headers,body:JSON.stringify(input)});
    assert.equal(result.status,200);
    const body=await result.json() as any;
    assert.equal(body.servedModel,null);
    assert.equal(body.requestedModel,"black-forest-labs/flux-3-1-image");
    assert.equal(sends,1);
    assert.equal((await fetch(base,{method:"POST",headers,body:JSON.stringify(input)})).status,503);
    assert.equal(sends,1,"HTTP retries must pass durable admission, not bypass it");
  } finally {server.close();await once(server,"close");}
});
