import type { Request } from "express";
import { db } from "../db";
import { getTenantFromRequest, isPlatformAdmin, ADMIN_TENANT_ID } from "../auth";
import { currentTenantId } from "./tenant-context";
import { paidRequestsPaused } from "./project-recovery-control";
import { isProviderHealthy } from "../provider-recovery";
import { reserveAggregateAiSpend, settleAggregateAiSpend, retainAggregateAiObservedOverrun } from "../agentic/aggregate-ai-spend-budget";
import { recordCost } from "../agentic/cost-ledger";
import type { ModelTrialDeps } from "./model-trials";

export async function readTrialResponse(response: Response) {
  if (!response.ok) throw new Error(`Model trial provider HTTP ${response.status}; outcome requires reconciliation`);
  if (!response.headers.get("content-type")?.includes("application/json") || !response.body) {
    throw new Error("Model trial provider returned an invalid response");
  }
  const reader=response.body.getReader();
  const chunks:Uint8Array[]=[];
  let size=0;
  try {
    while(true){
      const next=await reader.read();
      if(next.done)break;
      size+=next.value.byteLength;
      if(size>18*1024*1024) throw new Error("Model trial provider response exceeds limit");
      chunks.push(next.value);
    }
  } catch(error) {await reader.cancel().catch(()=>{});throw error;}
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function modelTrialRuntime(req: Request):ModelTrialDeps {
  const authorize=async()=>{
    if (!isPlatformAdmin(req) || getTenantFromRequest(req)!==ADMIN_TENANT_ID ||
      currentTenantId()!==ADMIN_TENANT_ID || !process.env.OPENROUTER_API_KEY?.trim() ||
      !isProviderHealthy("openrouter")) throw new Error("Verified owner and healthy configured OpenRouter required");
    if(await paidRequestsPaused(db))throw new Error("Owner paused paid requests");
  };
  return {
    authorize, reserve:reserveAggregateAiSpend, settle:settleAggregateAiSpend,
    overrun:retainAggregateAiObservedOverrun,
    record:entry=>recordCost({...entry,toolName:"media.owner-model-trial",operation:"owner_model_trial"}),
    send:async(path,payload,signal)=>{
      if(!["/images","/audio/transcriptions"].includes(path))throw new Error("Invalid model trial route");
      await authorize();
      signal?.throwIfAborted();
      const response=await fetch(`https://openrouter.ai/api/v1${path}`,{
        method:"POST",redirect:"error",signal,
        headers:{"Content-Type":"application/json",Authorization:`Bearer ${process.env.OPENROUTER_API_KEY!.trim()}`},
        body:JSON.stringify(payload),
      });
      const generation=response.headers.get("x-generation-id");
      const generationId=generation && /^[A-Za-z0-9_.:-]{1,180}$/.test(generation)?generation:null;
      return {body:await readTrialResponse(response),generationId};
    },
  };
}

export async function modelTrialStatus() {
  return {available:!!process.env.OPENROUTER_API_KEY?.trim() && isProviderHealthy("openrouter"),
    paidPaused:await paidRequestsPaused(db)};
}
