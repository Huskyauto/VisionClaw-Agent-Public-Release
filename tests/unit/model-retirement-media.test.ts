import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getProviderFallbackOrder } from "../../server/tts-config";

test("retired OpenAI image overrides are refused before provider access", async () => {
  const originalFetch = globalThis.fetch;
  process.env.CACHE_GATE_DISABLED = "1";
  process.env.OPENAI_API_KEY = "test-key";
  globalThis.fetch = async () => { throw new Error("network access must not happen"); };
  try {
    const { generateImage } = await import("../../server/replit_integrations/image/client");
    await assert.rejects(
      generateImage("test image", { model: "dalle-3" as any }),
      /retirement policy.*Select a supported image model/i,
    );
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.CACHE_GATE_DISABLED;
    delete process.env.OPENAI_API_KEY;
  }
});

test("the legacy OpenAI image lane now sends supported Sunburst model and keeps its image parser", async () => {
  const originalFetch = globalThis.fetch;
  let requestBody: Record<string, unknown> | undefined;
  process.env.CACHE_GATE_DISABLED = "1";
  process.env.OPENAI_API_KEY = "test-key";
  globalThis.fetch = async (_input, init) => {
    requestBody = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ data: [{ b64_json: "aW1hZ2U=" }] }), { status: 200 });
  };
  try {
    const { generateImage } = await import("../../server/replit_integrations/image/client");
    assert.equal(
      await generateImage("sunset", { model: "gpt-image-2", size: "1536x1024" }),
      "data:image/png;base64,aW1hZ2U=",
    );
    assert.equal(requestBody?.model, "gpt-image-2.6-sunburst");
    assert.equal(requestBody?.size, "1536x1024");
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.CACHE_GATE_DISABLED;
    delete process.env.OPENAI_API_KEY;
  }
});

test("Google video model selection refuses retired defaults and overrides before SDK requests", async () => {
  const originalFetch = globalThis.fetch;
  process.env.GEMINI_OMNI_FLASH_ENABLED = "true";
  process.env.GOOGLE_API_KEY = "test-key";
  globalThis.fetch = async () => { throw new Error("network access must not happen"); };
  try {
    const { generateOmniFlashClip } = await import("../../server/video/gemini-omni-flash");
    await assert.rejects(
      generateOmniFlashClip({ prompt: "test" }),
      /Google video is unavailable.*Interactions API contract has not been implemented/i,
    );
    await assert.rejects(
      generateOmniFlashClip({ prompt: "test", modelOverride: "veo-3.1-generate-preview" }),
      /retirement policy.*Select a supported video model/i,
    );
    await assert.rejects(
      generateOmniFlashClip({ prompt: "test", modelOverride: "gemini-omni-1.2" }),
      /Google video migration required.*Interactions, not this adapter's generateVideos endpoint/i,
    );
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.GEMINI_OMNI_FLASH_ENABLED;
    delete process.env.GOOGLE_API_KEY;
  }
});

test("OpenAI TTS is not an automatic fallback", () => {
  assert.deepEqual(getProviderFallbackOrder("elevenlabs"), ["elevenlabs", "edge"]);
  assert.deepEqual(getProviderFallbackOrder("edge"), ["edge", "elevenlabs"]);
  assert.throws(() => getProviderFallbackOrder("openai"), /OpenAI TTS selection is retired.*No voice substitution/i);
});

test("legacy OpenAI TTS selection is rejected with a compatible-lane migration message", async () => {
  const { saveTTSConfig } = await import("../../server/tts-config");
  assert.throws(
    () => saveTTSConfig({ provider: "openai" }),
    /OpenAI TTS model selection is retired.*ElevenLabs or Edge/i,
  );
});

test("persisted OpenAI config stays visible, dispatch refuses it, and supported update persists", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "task270-tts-config-"));
  const configDir = join(cwd, "data");
  await mkdir(configDir, { recursive: true });
  await writeFile(join(configDir, "tts-config.json"), JSON.stringify({
    provider: "openai",
    openai: { model: "gpt-4o-mini-tts", voice: "onyx" },
  }));
  try {
    const moduleUrl = new URL("../../server/tts-config.ts", import.meta.url).href;
    const program = `process.chdir(${JSON.stringify(cwd)}); const {loadTTSConfig,saveTTSConfig,getProviderFallbackOrder}=await import(${JSON.stringify(moduleUrl)}); const legacy=loadTTSConfig(); if(legacy.provider!=="openai") process.exit(2); try { getProviderFallbackOrder(legacy.provider); process.exit(3); } catch (e) { if(!/retired/.test(e.message)) throw e; } const saved=saveTTSConfig({...legacy,provider:"edge"}); if(saved.provider!=="edge" || loadTTSConfig().provider!=="edge") process.exit(4); try { saveTTSConfig({provider:"openai"}); process.exit(5); } catch (e) { if(!/retired/.test(e.message)) throw e; } console.log("legacy visible; active dispatch refused; supported update saved");`;
    const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", program], {
      env: { PATH: process.env.PATH || "", HOME: cwd, OPENAI_API_KEY: "test-key" },
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /legacy visible; active dispatch refused; supported update saved/);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("retired saved TTS config emits streamed error and never normal done", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "task270-tts-stream-"));
  await mkdir(join(cwd, "data"), { recursive: true });
  await writeFile(join(cwd, "data", "tts-config.json"), JSON.stringify({ provider: "openai" }));
  try {
    const moduleUrl = new URL("../../server/voice.ts", import.meta.url).href;
    const program = `process.chdir(${JSON.stringify(cwd)}); const {handleTextToSpeech}=await import(${JSON.stringify(moduleUrl)}); const events=[]; const res={headersSent:false,setHeader(){},write(s){this.headersSent=true;events.push(s)},end(){this.ended=true},status(){return this},json(x){events.push(JSON.stringify(x));this.ended=true}}; const work=handleTextToSpeech({body:{text:"Retired configured speech must produce an error event.",streamed:true}},res); const result=await Promise.race([work.then(()=>true),new Promise(r=>setTimeout(()=>r(false),8000))]); if(!result || !res.ended) process.exit(2); const wire=events.join(""); if(!wire.includes('"type":"error"') || wire.includes('"type":"done"')) process.exit(3); console.log("stream error emitted; no done"); process.exit(0);`;
    const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", program], {
      env: { PATH: process.env.PATH || "", HOME: cwd, OPENAI_API_KEY: "test-key" },
      encoding: "utf8",
      timeout: 15000,
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /stream error emitted; no done/);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("source contract: both voice-stream dispatchers drain failures before normal completion", async () => {
  const source = await readFile(new URL("../../server/voice.ts", import.meta.url), "utf8");
  const chunkStart = source.indexOf("async function ttsSentenceChunk(");
  const voiceStart = source.indexOf("export async function handleVoiceMessage(");
  const voiceEnd = source.indexOf("function cleanTextForSpeech(", voiceStart);
  const textToSpeechStart = source.indexOf("export async function handleTextToSpeech(");
  const listVoicesStart = source.indexOf("export async function handleListVoices(", textToSpeechStart);
  const chunkBody = source.slice(chunkStart, voiceStart);
  const voiceBody = source.slice(voiceStart, voiceEnd);
  const streamedTtsBody = source.slice(textToSpeechStart, listVoicesStart);

  assert.doesNotMatch(chunkBody, /catch\s*\([^)]*\)\s*\{[^}]*return null/s, "provider errors must not masquerade as empty chunks");
  assert.match(voiceBody, /ttsResults\.set\(idx,[\s\S]*?: null\)[\s\S]*?tryEmitInOrder\(\)/);
  assert.match(voiceBody, /await Promise\.allSettled\(pendingTTS\)[\s\S]*?if \(ttsDispatchError\) throw ttsDispatchError[\s\S]*?await allEmitted/);
  assert.match(streamedTtsBody, /catch \(err\) \{\s*firstTtsError \?\?= err;[\s\S]*?readyMap\.set\(idx,[\s\S]*?: null\)/);
  assert.match(streamedTtsBody, /await allDone[\s\S]*?await Promise\.allSettled\(pendingTTS\)[\s\S]*?if \(firstTtsError\) throw firstTtsError[\s\S]*?type: "done"/);
});

test("source contract: live generate_audio handler refuses OpenAI before any provider dispatch", async () => {
  // Evidence-scoped source test rather than executeTool: the public dispatcher
  // performs tenant policy/usage-ledger I/O before reaching this handler.
  const source = await readFile(new URL("../../server/tools.ts", import.meta.url), "utf8");
  const definition = await readFile(new URL("../../server/tools/domains/media/definitions.ts", import.meta.url), "utf8");
  const start = source.indexOf('case "generate_audio": {');
  const end = source.indexOf("// Tools-layer-split S21 (media domain)", start);
  assert.ok(start >= 0 && end > start, "generate_audio must remain in the current legacy dispatch arm");
  const handler = source.slice(start, end);
  assert.match(handler, /if \(provider === "openai"\)[\s\S]*?assertModelNotRetiring\("gpt-4o-mini-tts"\)[\s\S]*?return \{ error:/);
  assert.doesNotMatch(handler, /audio\.speech\.create|tryOpenAIFallback|openai-tool-tts/);
  assert.match(handler, /strictVoice[\s\S]*?cross-provider fallback is disabled/i);
  assert.match(handler, /strictVoice: ElevenLabs failed[\s\S]*?cross-provider fallback is disabled/i);
  assert.match(definition, /name: "generate_audio"[\s\S]*?enum: \["fish", "elevenlabs", "edge"\]/);
});

test("source contract: media UI preserves retired saved selection without offering OpenAI anew", async () => {
  const settings = await readFile(new URL("../../client/src/pages/settings.tsx", import.meta.url), "utf8");
  const mediaDefinitions = await readFile(new URL("../../server/tools/domains/media/definitions.ts", import.meta.url), "utf8");
  assert.match(settings, /SelectItem value="openai" disabled>OpenAI \(retired saved selection\)/);
  assert.match(settings, /OpenAI TTS is retired and will not synthesize/);
  assert.doesNotMatch(settings, /<SelectItem value="openai">OpenAI<\/SelectItem>/);
  assert.doesNotMatch(mediaDefinitions, /DALL-E 3 \/ Gemini cascade|OPT-IN Veo|Google Veo 3\.1 fast video clip|OpenAI: alloy/);
  assert.match(mediaDefinitions, /Google video uses the Interactions API/);
  assert.match(mediaDefinitions, /currently blocked because current Google video models use Interactions/i);
});
