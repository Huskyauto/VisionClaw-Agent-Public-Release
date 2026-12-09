import type { Express, Request, Response, RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import { TRIAL_MODELS, runModelTrial, planModelTrial, type ModelTrialDeps } from "../lib/model-trials";
import { withTenantContext } from "../lib/tenant-context";

export function registerModelTrialRoutes(app:Express, deps:{
  auth:RequestHandler;
  requireOwner(req:Request,res:Response):boolean;
  tenantFor(req:Request):number|null;
  runtime(req:Request):ModelTrialDeps;
  status():Promise<{available:boolean;paidPaused:boolean}>;
}) {
  const limiter=rateLimit({windowMs:60_000,max:4,standardHeaders:true,legacyHeaders:false});
  const owner:RequestHandler=(req,res,next)=>{
    res.setHeader("Cache-Control","private, no-store");
    if(!deps.requireOwner(req,res))return;
    if(deps.tenantFor(req)!==1){res.status(403).json({error:"Platform owner required"});return;}
    next();
  };
  app.get("/api/admin/model-trials",deps.auth,owner,async(_req,res)=>{
    try {res.json({...await deps.status(),models:TRIAL_MODELS});}
    catch {res.status(503).json({error:"Model trial readiness unavailable"});}
  });
  app.post("/api/admin/model-trials",deps.auth,owner,limiter,async(req,res)=>{
    // Reject unknown/unsafe fields before creating any reservation.
    try {planModelTrial(req.body);}
    catch {res.status(400).json({error:"Invalid trial. Use a prompt and low/high quality, or canonical mono 16kHz/16-bit PCM WAV up to five minutes."});return;}
    const requestId=req.body.requestId as string;
    const abort=new AbortController();
    const onClose=()=>{if(!res.writableEnded)abort.abort();};
    res.once("close",onClose);
    const signal=AbortSignal.any([AbortSignal.timeout(90_000),abort.signal]);
    try {
      const result=await withTenantContext({tenantId:1,source:"explicit"},()=>
        runModelTrial(1,req.body,deps.runtime(req),signal));
      res.json(result);
    } catch {
      // Provider/SQL bodies can contain private input or credentials. Return a
      // fixed diagnostic plus the durable operation key, never those bodies.
      if(!res.destroyed)res.status(503).json({requestId,
        error:"Trial did not complete. Do not automatically retry. A hold may remain; reconcile this operation ID before starting another paid trial."});
    } finally {res.off("close",onClose);}
  });
}
