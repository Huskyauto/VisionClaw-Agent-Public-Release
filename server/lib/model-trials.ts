import sharp from "sharp";

export const TRIAL_MODELS = [
  {id:"black-forest-labs/flux-3-1-image",label:"FLUX 3.1 Image",kind:"image"},
  {id:"microsoft/mai-transcribe-2.5",label:"MAI Transcribe 2.5",kind:"transcription"},
] as const;

function base64(value: unknown, maximum: number): Buffer {
  if (typeof value !== "string" || !value.length || value.length > Math.ceil(maximum/3)*4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error("Canonical inline base64 required");
  const bytes = Buffer.from(value,"base64");
  if (bytes.length > maximum || bytes.toString("base64") !== value) throw new Error("Invalid base64 size or encoding");
  return bytes;
}

/** Deliberately narrow PCM envelope: duration cannot be forged independently of
 * the bytes submitted. Compressed, extensible, chunked and remote audio refuse. */
export function canonicalWavSeconds(value: unknown): number {
  const b=base64(value,44+32000*300);
  if (b.length <= 44 || b.toString("ascii",0,4)!=="RIFF" ||
      b.readUInt32LE(4)!==b.length-8 || b.toString("ascii",8,16)!=="WAVEfmt " ||
      b.readUInt32LE(16)!==16 || b.readUInt16LE(20)!==1 || b.readUInt16LE(22)!==1 ||
      b.readUInt32LE(24)!==16000 || b.readUInt32LE(28)!==32000 ||
      b.readUInt16LE(32)!==2 || b.readUInt16LE(34)!==16 ||
      b.toString("ascii",36,40)!=="data" || b.readUInt32LE(40)!==b.length-44 ||
      (b.length-44)%2) throw new Error("Use canonical PCM WAV: 16 kHz, mono, 16-bit, at most five minutes");
  return (b.length-44)/32000;
}

export function planModelTrial(input: any) {
  if (!input || !["image","transcription"].includes(input.kind) ||
      typeof input.requestId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.requestId)) {
    throw new Error("Exact trial kind and UUID operation ID required");
  }
  const image = input.kind === "image";
  const fields = image ? ["kind","requestId","prompt","quality"] : ["kind","requestId","audio"];
  if (Object.keys(input).some(k=>!fields.includes(k))) throw new Error("Unsupported trial fields or route override");
  if (image) {
    if (typeof input.prompt !== "string" || !input.prompt.trim() || input.prompt.length>4000 ||
        !["low","high"].includes(input.quality)) throw new Error("Image needs a bounded prompt and low/high quality");
    return {kind:input.kind as "image", model:TRIAL_MODELS[0].id, maximumCostCents:3,
      path:"/images", requestId:input.requestId as string, seconds:0,
      payload:{model:TRIAL_MODELS[0].id,prompt:input.prompt,quality:input.quality,
        resolution:"1K",aspect_ratio:"1:1",n:1,output_format:"png",response_format:"b64_json",
        provider:{only:["black-forest-labs"],allow_fallbacks:false}}};
  }
  const seconds=canonicalWavSeconds(input.audio);
  return {kind:input.kind as "transcription", model:TRIAL_MODELS[1].id, maximumCostCents:1,
    path:"/audio/transcriptions",requestId:input.requestId as string,seconds,
    payload:{model:TRIAL_MODELS[1].id,input_audio:{data:input.audio as string,format:"wav"},
      response_format:"verbose_json",timestamp_granularities:["word"],
      provider:{only:["azure"],allow_fallbacks:false}}};
}

type Hold = {id:number;attemptKey:string};
export interface ModelTrialDeps {
  authorize(): Promise<void>;
  reserve(args:{tenantId:number;attemptKey:string;maximumCostCents:number}):Promise<Hold>;
  settle(args:{tenantId:number;reservationId:number;attemptKey:string;actualCostCents:number}):Promise<unknown>;
  overrun(args:{tenantId:number;reservationId:number;attemptKey:string;observedCostCents:number}):Promise<unknown>;
  record(entry:{tenantId:number;model:string;costUsd:number;idempotencyKey:string}):Promise<boolean>;
  send(path:string,payload:any,signal?:AbortSignal):Promise<{body:any;generationId:string|null}>;
}

export async function runModelTrial(tenantId:number,input:any,d:ModelTrialDeps,signal?:AbortSignal) {
  if (tenantId!==1) throw new Error("Owner trial scope required");
  const plan=planModelTrial(input);
  await d.authorize();
  signal?.throwIfAborted();
  const held=await d.reserve({tenantId,attemptKey:`owner-model-trial:${plan.requestId}`,
    maximumCostCents:plan.maximumCostCents});
  const identity={tenantId,reservationId:held.id,attemptKey:held.attemptKey};
  try {await d.authorize();signal?.throwIfAborted();}
  catch(error) {await d.settle({...identity,actualCostCents:0});throw error;}
  // No retry/rejection fallback. A lost HTTP response may already be billed.
  const {body,generationId}=await d.send(plan.path,plan.payload,signal);
  if (body?.model !== undefined && body.model !== plan.model) throw new Error("Trial served identity mismatch; hold retained");
  const cost=body?.usage?.cost;
  if (typeof cost!=="number" || !Number.isFinite(cost) || cost<0) throw new Error("Trial cost missing or invalid; hold retained");
  if (cost>plan.maximumCostCents/100) {
    await d.overrun({...identity,observedCostCents:Math.ceil(cost*100)});
    throw new Error("Trial exceeded its verified bound; overrun retained for reconciliation");
  }
  let output:{imageDataUrl?:string;text?:string};
  if(plan.kind==="image") {
    if(!Array.isArray(body.data)||body.data.length!==1||body.data[0].media_type!=="image/png") {
      throw new Error("Trial expected exactly one inline PNG; hold retained");
    }
    const bytes=base64(body.data[0].b64_json,12*1024*1024);
    if(bytes.length<33 || !bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ||
        bytes.toString("ascii",12,16)!=="IHDR" || bytes.readUInt32BE(16)!==1024 || bytes.readUInt32BE(20)!==1024) {
      throw new Error("Trial PNG identity or dimensions invalid; hold retained");
    }
    // A plausible IHDR is not a usable image: force bounded, complete decoding
    // before recording/settling. Decoder failure retains the uncertain hold.
    const decoded=await sharp(bytes,{limitInputPixels:1024*1024,failOn:"warning"})
      .png().toBuffer({resolveWithObject:true});
    if(decoded.info.width!==1024||decoded.info.height!==1024) throw new Error("Trial PNG decode rejected; hold retained");
    // Return the decoded/re-encoded static PNG, not ancillary chunks/animations.
    output={imageDataUrl:`data:image/png;base64,${decoded.data.toString("base64")}`};
  } else {
    if(typeof body.text!=="string" || !body.text.trim() || body.text.length>100_000 ||
      typeof body.usage.seconds!=="number" || !Number.isFinite(body.usage.seconds) ||
      body.usage.seconds<=0 || body.usage.seconds>Math.ceil(plan.seconds)+1) {
      throw new Error("Trial transcript or duration evidence invalid; hold retained");
    }
    output={text:body.text};
  }
  let billingStatus:"settled"|"held"="held";
  try {
    if(!await d.record({tenantId,model:plan.model,costUsd:cost,
      idempotencyKey:`owner-model-trial:${plan.requestId}`})) throw new Error("Trial ledger refused");
    const settled=await d.settle({...identity,actualCostCents:Math.ceil(cost*100)});
    if(settled===false) throw new Error("Trial settlement refused");
    billingStatus="settled";
  } catch {
    // Preserve the received output even if durable accounting is unavailable.
    console.warn("[model-trials] Accounting incomplete; retained hold and returned received output");
  }
  return {kind:plan.kind,requestedModel:plan.model,servedModel:null,generationId,
    requestId:plan.requestId,costUsd:cost,billingStatus,...output};
}
