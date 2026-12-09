import test from "node:test";
import assert from "node:assert/strict";
import {
  MINIMAX_M4, prepareMiniMaxM4Request, guardMiniMaxM4Physical,
  createMiniMaxM4Completion, assertMiniMaxM4Access,
} from "../../server/lib/minimax-m4";
import { MODEL_REGISTRY, getMaxOutputTokens, isOwnerOnlyFinalDecisionModel } from "../../server/model-registry";
import { getContextWindow } from "../../server/context-window-guard";
import { verifiedMaximumCompletionCost, estimateCostUsd } from "../../server/agentic/cost-ledger";
import { normalizeModelId, providerLaneCanServeModel, buildPatchedCreate, getClientForModel } from "../../server/providers";
import { withTenantContext } from "../../server/lib/tenant-context";
import { runSharedCompletionBudget } from "../../server/lib/shared-completion-budget";
import { paidStreamRecoveryPolicy } from "../../server/lib/stream-create-timeout";

const request = (extra: any = {}) => ({ model: MINIMAX_M4,
  messages: [{ role: "user", content: "Return the number two." }], max_tokens: 128, ...extra });
const access = (extra: any = {}) => ({ tenantId: 1, trustedTenantId: 1, ownerTenantId: 1,
  explicitOwnerSelection: true, platformAdminVerified: true, meteredOverride: true,
  healthy: true, paidStopped: false, ...extra });
const receipt = () => ({ model: MINIMAX_M4, choices: [{ message: { content: "2" } }],
  usage: { prompt_tokens: 20, completion_tokens: 10 } });

test("M4 is selectable and priced, without changing included, Flash or Kimi selections", () => {
  const models = MODEL_REGISTRY.filter(m => m.id === MINIMAX_M4);
  assert.equal(models.length, 1);
  assert.equal(models[0].provider, "openrouter");
  assert.equal(models[0].costClass, "paid");
  assert.equal(isOwnerOnlyFinalDecisionModel(MINIMAX_M4), true);
  assert.equal(models[0].capabilities?.includes("vision"), false, "initial adapter is text/tools only");
  assert.equal(getMaxOutputTokens(MINIMAX_M4), 32768);
  assert.equal(getContextWindow(MINIMAX_M4), 1_000_000);
  assert.ok(Math.abs(verifiedMaximumCompletionCost(MINIMAX_M4, 1e6, 1e6) - 3.9) < 1e-9);
  assert.ok(Math.abs(estimateCostUsd(MINIMAX_M4, 1e6, 0, 1e6) - 0.05) < 1e-9);
  for (const id of ["openference/minimax-m3", "openference/kimi-k3",
    "minimax/minimax-m3.1-flash:free", "moonshotai/kimi-k3"]) {
    assert.equal(normalizeModelId(id), id);
  }
  assert.equal(MODEL_REGISTRY.filter(m => m.id === "moonshotai/kimi-k3.1-pro").length, 1);
  assert.equal(providerLaneCanServeModel("openference", MINIMAX_M4), false);
  assert.deepEqual(paidStreamRecoveryPolicy(MINIMAX_M4, 1), { creationTimeoutMs: 65000, allowRecovery: false });
});

test("real resolver refuses untrusted M4 before database, Meta substitution or paid dispatch", async () => {
  await withTenantContext({tenantId:2, source:"explicit"}, async () => {
    await assert.rejects(() => getClientForModel(MINIMAX_M4,2,{
      explicitOwnerSelection:true, platformAdminVerified:true, meteredOverride:true,
    }), /explicit trusted owner/);
  });
  await assert.rejects(() => getClientForModel(MINIMAX_M4,1,{
    explicitOwnerSelection:true, platformAdminVerified:true, meteredOverride:true,
  }), /explicit trusted owner/);
});

test("the real owner resolver constructs only guarded M4 chat using the supplied database control",async()=>{
  const {db}=await import("../../server/db");
  const {getClientForModel}=await import("../../server/providers");
  const previousExecute=db.execute;
  const key=process.env.OPENROUTER_API_KEY;
  let reads=0;
  (db as any).execute=async()=>{reads++;return {rows:[]};};
  process.env.OPENROUTER_API_KEY="offline-constructor-only";
  try{
    await withTenantContext({tenantId:1,source:"explicit"},async()=>{
      const resolved=await getClientForModel(MINIMAX_M4,1,{
        explicitOwnerSelection:true,platformAdminVerified:true,meteredOverride:true,
      });
      assert.equal(resolved.actualModelId,MINIMAX_M4);
      assert.equal(typeof resolved.client.chat.completions.create,"function");
      assert.equal((resolved.client as any).responses,undefined);
      assert.equal(reads,1);
    });
  }finally{
    (db as any).execute=previousExecute;
    if(key===undefined)delete process.env.OPENROUTER_API_KEY;else process.env.OPENROUTER_API_KEY=key;
  }
});

test("M4 refuses non-owner, automatic, stopped, substituted and untrusted selections", () => {
  assert.doesNotThrow(() => assertMiniMaxM4Access(access()));
  for (const changes of [{tenantId:2}, {trustedTenantId:2}, {trustedTenantId:null},
    {explicitOwnerSelection:false}, {platformAdminVerified:false}, {meteredOverride:false},
    {healthy:false}, {paidStopped:true}, {providerLane:"profundo"}, {costExemptLane:true},
    {forbidMeteredFallback:true}, {allowMeteredFallback:false}]) {
    assert.throws(() => assertMiniMaxM4Access(access(changes)));
  }
});

test("M4 prepares bounded mandatory reasoning without mutating or accepting routing controls", () => {
  const original = request({max_completion_tokens:128, reasoning_effort:"minimal"});
  const prepared = prepareMiniMaxM4Request(original);
  assert.equal(prepared.max_tokens,128);
  assert.equal(prepared.max_completion_tokens,undefined);
  assert.deepEqual(prepared.reasoning,{effort:"low"});
  assert.equal(original.reasoning,undefined);
  for (const changes of [{model:"minimax/minimax-m3"}, {max_tokens:"128"},
    {max_tokens:NaN}, {max_tokens:32769}, {max_tokens:0}, {max_completion_tokens:129},
    {reasoning:{enabled:false}}, {reasoning_effort:"bogus"}, {provider:{}}, {models:[]},
    {plugins:[]}, {route:"fallback"}, {stream:"true"}, {n:2},
    {messages:[{role:"user",content:[{type:"image_url",image_url:{url:"https://example.com/a"}}]}]}]) {
    assert.throws(() => prepareMiniMaxM4Request(request(changes)));
  }
});

test("M4 actual budgeted path reserves before dispatch and validates identity before settlement", async () => {
  const events:string[]=[];
  const admission: typeof runSharedCompletionBudget = args => runSharedCompletionBudget(args, {
    estimate: async (model,input,output) => verifiedMaximumCompletionCost(model,input,output),
    reserve: async args => { events.push("reserve"); return {id:7,attemptKey:args.attemptKey}; },
    settle: async () => {events.push("settle");},
  });
  const physical = guardMiniMaxM4Physical(async (payload:any,options:any) => {
    events.push("dispatch");
    assert.equal(payload.model,MINIMAX_M4);
    assert.equal(options.maxRetries,0);
    assert.deepEqual(payload.reasoning,{effort:"low"});
    return receipt();
  }, () => {});
  const tracked = buildPatchedCreate(physical,()=>MINIMAX_M4,()=>1,"llm.openrouter",
    async entry => {assert.equal(entry.model,MINIMAX_M4);events.push("ledger");return true;},
    undefined, admission);
  const create = createMiniMaxM4Completion(tracked,()=>{});
  const response = await withTenantContext({tenantId:1, source:"explicit"},()=>create(request()));
  assert.equal(response.model,MINIMAX_M4);
  assert.ok(events.indexOf("reserve")<events.indexOf("dispatch"));
  assert.ok(events.includes("settle") && events.includes("ledger"));
});

test("bad paid receipts retain their hold and never auto-replay on the same client", async () => {
  for (const bad of [{...receipt(),model:"minimax/minimax-m3"},
    {...receipt(),usage:undefined}, {...receipt(),usage:{prompt_tokens:"20",completion_tokens:10}},
    {...receipt(),choices:[]}]) {
    let calls=0, settlements=0;
    const physical=guardMiniMaxM4Physical(async()=>{calls++;return bad;},()=>{});
    const tracked=buildPatchedCreate(physical,()=>MINIMAX_M4,()=>1,"llm.openrouter",async()=>true,
      undefined,args=>runSharedCompletionBudget(args,{
        estimate:async()=>0.01,reserve:async a=>({id:1,attemptKey:a.attemptKey}),
        settle:async()=>{settlements++;},
      }));
    const create=createMiniMaxM4Completion(tracked,()=>{});
    await withTenantContext({tenantId:1,source:"explicit"},async()=>{
      await assert.rejects(()=>create(request()),/identity|usage|output/);
      assert.equal(settlements,0);
      await assert.rejects(()=>create(request()),/before physical dispatch/);
      assert.equal(calls,1);
      assert.equal(settlements,1,"only the second proven-unused hold releases");
    });
  }
});

test("stop during budget admission is rechecked at SDK and releases only unused hold", async () => {
  let stopped=false, calls=0, released=0;
  const check=()=>{if(stopped)throw new Error("owner stopped");};
  const physical=guardMiniMaxM4Physical(async()=>{calls++;return receipt();},check);
  const tracked=buildPatchedCreate(physical,()=>MINIMAX_M4,()=>1,"llm.openrouter",async()=>true,
    undefined,args=>runSharedCompletionBudget(args,{
      estimate:async()=>0.01,reserve:async a=>{stopped=true;return {id:1,attemptKey:a.attemptKey};},
      settle:async a=>{assert.equal(a.actualCostCents,0);released++;},
    }));
  await withTenantContext({tenantId:1,source:"explicit"},async()=>{
    await assert.rejects(()=>createMiniMaxM4Completion(tracked,check)(request()),/before physical dispatch/);
  });
  assert.equal(calls,0);
  assert.equal(released,1);
});

test("M4 forbids SDK overrides, respects cancellation, and never retries a timed out submission", async()=>{
  let calls=0;
  const physical=guardMiniMaxM4Physical(async()=>{calls++;throw new Error("timed out");},()=>{});
  const create=createMiniMaxM4Completion(physical,()=>{});
  await assert.rejects(()=>create(request(),{headers:{authorization:"fixture"}}),/overrides/);
  await assert.rejects(()=>create(request(),{body:{model:"other"}}),/overrides/);
  await assert.rejects(()=>create(request(),{signal:AbortSignal.abort()}));
  assert.equal(calls,0);
  await assert.rejects(()=>create(request()),/timed out/);
  await assert.rejects(()=>create(request()),/before physical dispatch/);
  assert.equal(calls,1);
});

test("stream validation holds usage until exact identity and clean completion are proven",async()=>{
  for(const scenario of ["valid","wrong","missing","interrupted"]){
    let settled=0;
    const physical=guardMiniMaxM4Physical(async()=> (async function*(){
      yield {model:MINIMAX_M4,choices:[{delta:{content:"2"}}]};
      if(scenario!=="missing")yield {model:MINIMAX_M4,choices:[],usage:receipt().usage};
      if(scenario==="wrong")yield {model:"other",choices:[]};
      if(scenario==="interrupted")throw new Error("network interrupted");
    })(),()=>{});
    const tracked=buildPatchedCreate(physical,()=>MINIMAX_M4,()=>1,"llm.openrouter",async()=>true,
      undefined,args=>runSharedCompletionBudget(args,{
        estimate:async()=>0.01,reserve:async a=>({id:1,attemptKey:a.attemptKey}),
        settle:async()=>{settled++;},
      }));
    await withTenantContext({tenantId:1,source:"explicit"},async()=>{
      const consume=async()=>{
        const stream=await createMiniMaxM4Completion(tracked,()=>{})(request({stream:true}));
        for await(const _ of stream){}
      };
      if(scenario==="valid"){await consume();assert.equal(settled,1);}
      else {await assert.rejects(consume,/identity|usage|interrupted/);assert.equal(settled,0);}
    });
  }
});
