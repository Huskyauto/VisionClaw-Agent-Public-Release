# Model retirement cleanup — source work, not production activation

Owner request: exclude the retiring models in the supplied December 1 inventory
without sacrificing valid GPT-5.4/GPT-5.6 routes, spending controls or weekly recap
protections. Provider notices were retrieved for this change; an external report
or catalog entry alone is not proof of endpoint compatibility or entitlement.

## Admission and replacement contract

- `shared/model-retirement-policy.ts` covers exact families, dated snapshots,
  known provider prefixes, Claude dot/colon forms and fine-tuned bases.
  Scheduled retirements are excluded immediately. No blanket GPT-5 ban.
- Ordinary legacy GPT text requests normalize to the existing GPT-5.4 route;
  Sonnet legacy requests to supported Sonnet 5, Opus to supported Opus 4.8,
  and old Haiku to still-active Haiku 4.5. Provider/model access checks remain.
  None of these mappings grants premium Sonnet/Opus 5.5, Fable or GPT-6 access.
- Fine-tunes, pro-mode identities and media without a compatible adapter refuse
  with a retirement explanation rather than claim equivalent results.
- The active registry is filtered before use and before accepting runtime
  overlay additions. Shared admission checks lifecycle even on included routes.
  Native Anthropic validates/normalizes before estimating or dispatching; newer
  Claude sampling parameters are removed before the single request.
- `scripts/audit-model-retirements.ts` checks the executable catalog, selected
  runtime override fields and consumed source selections using the TypeScript
  AST. Comments, historical price-map keys and adversarial fixtures are not
  dispatches. This bounded audit supplements, not replaces, runtime guards.

## Per-entry disposition

Grouped IDs below share a disposition; snapshot aliases follow their base unless
noted. Dates are the provider's listed shutdown/retirement, not a claim that
independent third-party hosts stopped serving the same open weights.

| Report entry | Disposition in this application |
|---|---|
| Claude 3.7 Sonnet; 3.5 Sonnet; Sonnet 3, 4 and 4.5, dated/undated/dot/colon forms | Excluded. Ordinary compatibility uses Sonnet 5, not the premium 5.5 grant. Native and routed defaults updated. |
| Claude 3/3.5 Haiku | Excluded; Haiku 4.5 remains supported and is not falsely retired. |
| Claude Opus 3, 4, 4.1, 4.5, including erroneous 20250115 alias | Excluded; compatible ordinary route uses Opus 4.8. Opus 4.5's Jan 22 schedule is excluded now. |
| Claude 1, Instant, 2/2.1 | Excluded; old Sonnet-compatible text aliases normalize. No active default remains. |
| Claude Mythos preview | Excluded as deprecated with date TBA; no new route or replacement entitlement invented. |
| Anthropic sampling/version change | Newer native Sonnet/Opus omit temperature/top-p/top-k before dispatch; API version and approval controls are not loosened. |
| Plain GPT-5, mini, nano and snapshots — Dec 11 | Excluded; compatible ordinary text uses GPT-5.4. Heartbeat source/defaults updated. |
| GPT-5-pro; o3-pro and snapshots — Dec 11 | Refused, not silently downgraded to an ordinary base/reasoning mode. |
| o3 — Dec 11; o1, o3-mini, o4-mini and old GPT-4/turbo/3.5 families | Excluded; ordinary supported text normalization uses GPT-5.4. |
| GPT-4o, mini, GPT-4.1/mini and dated versions — Jan 14 | Excluded now. Safety classifier uses GPT-5.4, the same existing credential/endpoint and original regex/error behavior. |
| GPT-4.1-nano and older GPT-4 snapshots | Excluded; do not confuse these with current GPT-5.4. |
| codex-mini-latest, GPT-5/5.1/5.2 Codex variants and old chat-latest aliases | Excluded; ordinary text normalization uses the existing compatible route. No fine-tuned identity is claimed. |
| GPT-5.1, GPT-5.3 Codex, GPT-5.4-nano — Apr 1 | Excluded. GPT-5.3 Codex Spark is a different ID and is not banned by a prefix. |
| GPT-5.4-cyber, GPT-5.5-cyber-preview | Excluded; no automatic privileged replacement. |
| GPT-3.5 instruct, babbage-002, davinci-002 | Excluded. Unsupported legacy completion identities refuse instead of selecting a premium new model. |
| Fine-tuned models following retired bases, including ft-o4-mini | Excluded; base-model fallback would lose training identity and is refused. Historical records remain. |
| OpenAI computer-use/search/deep-research preview families | Excluded; no automatic substitute implying the same hosted tools. |
| DALL-E 2/3 | Removed from the image cascade and forced selection; no retired last-tier request. |
| GPT-image-1/mini/1.5/chatgpt-image-latest; GPT-image-2 and dated version | Retiring IDs excluded as actual transport models. Existing legacy image-provider selector is a compatibility alias for the documented current Sunburst Images API, not a request to model 2. |
| GPT-image replacement | Generation and reference editing use GPT-image-2.6-sunburst with the existing size/reference jail and response parser. Existing key/organization access remains required; no live entitlement is claimed. |
| tts-1/hd and GPT-4o-mini-TTS — Jan 6 | OpenAI TTS removed from automatic fallback and explicit selection refuses. Existing Fish/ElevenLabs/Edge paths remain; strict voice requests cannot substitute. No Realtime-as-speech shortcut. |
| Old realtime/audio families and preview snapshots — Jan 20 | Excluded. No active streaming replacement or new voice entitlement invented. |
| Whisper-1, GPT-4o transcribe/mini/diarize — Feb 26 | Excluded as actual transport models. The existing file transcription uses documented GPT-transcribe, WebM, bounded file size and nonempty text. No live API success is claimed. |
| /audio/translations → /realtime/translations | No application translation endpoint caller found. Streaming translation is not substituted for file transcription. |
| Videos API / Sora 2/pro | No active OpenAI Videos caller found. Models excluded; generic approved third-party video tools are separate endpoints. |
| Assistants API | No active SDK/HTTP Assistants entrypoint found. No migration necessary. |
| /v1/prompts, Evals/graders, Agent Builder | No active corresponding provider endpoint entrypoint found. Application prompts and internal evaluation tools are not those hosted APIs. |
| Self-service fine-tuning creation — Dec 15 | No active fine-tuning job creation found; no unsupported replacement added. |
| EU fast/priority GPT-5.2/5.4/mini — Jan 11 | Conditional service-tier/residency change, not a global model retirement. No applicable EU-fast configuration established; shared native admission already refuses nonstandard service tiers. GPT-5.4 remains. |
| Gemini 3 Pro preview | Excluded; existing same-family 3.1 Pro preview route retained subject to original paid/owner restrictions. |
| Gemini 2.0 Flash/lite/001 | Excluded; compatible ordinary text alias uses existing Gemini 3 Flash preview. |
| Gemini 2.5 Flash/lite dated previews; computer-use preview | Excluded; no historical preview is made selectable by a new overlay. |
| Gemini 3.1 Flash Lite/preview — May 7 | Scheduled ID excluded now. No unverified replacement entitlement assumed. |
| Gemini 2.5 Flash Image; 3.1 Flash Image preview; 3 Pro Image preview; Imagen 4 previews/001 | Excluded. Google image route is blocked pending a verified Interactions adapter; existing supported image alternatives remain. This is not a completed Google API migration. |
| Veo 2/3.0 GA/preview and 3.1 generate/fast/lite preview | Excluded, including configuration/per-call overrides. Old generateVideos adapter cannot call the new Interactions model by renaming it. Existing optional still-image fallback remains. |
| Omni Flash preview and Omni 1.1 | Excluded. Current official replacement is **Omni 1.2**, not the attachment's 1.1 (Dec 3 shutdown). Interactions migration remains blocked; no Google video entitlement is claimed. |
| text-embedding-004; embedding-2-preview; Gemini-embedding-001 | Excluded. No active replacement/reindexing migration inferred; changing embedding dimensions cannot silently preserve existing vectors. |
| Gemini TTS/live/native-audio previews — Nov 17 | Excluded; no corresponding application default found. |
| Gemini Robotics 1.5/1.6, Antigravity May preview, old Deep Research managed-agent preview | Excluded; no active application endpoint caller found. |
| Gemini 3.5/3.7 Flash autorouting aliases | Not a hard shutdown. Existing app restrictions and routes are preserved; not evidence of newly authorized access. |
| Gemini 2.5 Flash/Pro and Claude Haiku 4.5 | Not falsely retired. Existing-user/provider restrictions still apply. |
| Grok build 0.1 | Excluded: xAI confirms Nov 19 end of life. No assumption that a newer paid Grok lane is newly authorized. |
| Grok 4.1/4 fast, 4-0709, 3, code-fast-1 | Old model selections excluded; benchmark defaults use existing current options, with duplicate replacements removed. |
| Grok image-quality/pro; voice-2.0 / transcribe-1.0 | Excluded retired/deprecated IDs; no new image or voice route assumed. |
| Kimi-latest, K2 previews/thinking/turbo, K2.5, all Moonshot-v1 | Excluded; context-window/pricing keys may remain historical. No fabricated K3 entitlement. |
| DeepSeek own-API chat/reasoner and V4 Flash/vision-exp | Own-API retirement does not prove an independent host's shutdown. Listed stale V4 Flash aliases are conservatively excluded here pending host-specific evidence. OpenRouter R1/V3.2/V4.1 are distinct and not blanket-banned. |
| Mistral Large 2411/2512, NeMo, Medium 3/3.1, OCR 4, Leanstral 1.5 | Listed retiring IDs excluded; active research selection uses existing Large 4. The captured Large 3 primary card confirms deprecation; the attachment's precise Apr 30 date is not used as proof of a third-party hosting shutdown. |
| Mistral-hosted GLM 5.2 | Not this app's GLM host. OpenRouter/Openference GLM 5.2 is not falsely banned by Mistral's notice. |
| Perplexity | No 2026 model retirement identified. Legacy sonar-reasoning absent; current Sonar endpoints not falsely retired by an API branding change. |
| Cohere Embed v2; Aya Expanse/Vision 8B | First-party Apr 4 notice verified. Exact retired IDs excluded; no active application use found. Rerank 3.5 is not retired by that notice. |

## Development data/default migration and rollback

The only schema change is `heartbeat_tasks.model` text default:
`gpt-5-nano` to `gpt-5.4`. No new table, column, FK, index, ownership, role or grant.
The normal development schema command stopped at an unrelated interactive
schema-resolution prompt (despite exit zero); it was not forced. After checking
the exact column/default, a scoped development-only ALTER changed only this
default, and metadata read-back confirmed it. Production remains the owner-
initiated managed Publish flow, never startup/deploy-time custom DDL.

Development inspection found owner-scoped heartbeat selections for 20 mini and
16 nano rows. All 36 were updated with canonical owner tenant, row ID and expected
old model conditions, changing only the selection field. A model-only before/after
receipt was retained for reversal with matching expected-new-value conditions. No full database
backup/copy is created. Historical conversation model fields (including other
tenants' GPT-5.1 selections), messages, costs and results stay unchanged; runtime
normalization supplies a supported current selection without rewriting history.
The global startup backfill to plain GPT-5 was removed.

Source rollback is the task checkpoint. Default-only dev rollback restores its
previous default; explicit scoped model-only data rollback restores selected old
values, which remain non-runnable under the lifecycle guard. Never bulk-overwrite
newer operator choices and never perform this operation against production.

## Verification boundary

Focused offline regressions and the read-only active-use audit are engineering
evidence, not proof of live provider entitlement, generation, delivery or deployed
activation. Mandatory packaged recap verification, scoped review and authenticated
exact-source GitHub checks must complete before release clearance. No paid smoke,
subscription purchase, normal main/public push or production publish is part of
this task. The earlier protected recap/insights quota exclusions remain intact.

The mandatory offline profile passed 356/356 checks without skips, including the
packaged worker and protected quota checks. Independent review exposed lifecycle
alias gaps, an inconsistent classifier identity, a saved-TTS migration deadlock,
silent streamed speech failures and misleading media capability text; source
fixes and focused regressions address them. All 18 development personas received
the current routing/refusal guide; hashes of every non-instruction field,
including permissions, stayed unchanged. Wiring passed with the same 29
orphan-table advisory warnings. Exact-source GitHub verification is still pending;
these local outcomes never imply publication or live provider access.
The active-use audit also runs as a regression against the actual repository,
not only fixture snippets, so a reintroduced source/default selection fails CI.
The first GitHub candidate's build and type checks passed, but regression fixtures
exposed a retired/capability-incomplete failover setup and a missing host-only PDF
text utility. The fixtures now use real current capability-complete registry rows
and the declared PDF parser against the actual generated bytes. All 18 affected
offline checks passed; no model eligibility or artifact-content assertion was
relaxed. The corrected exact-source candidate requires its own GitHub result.

## Primary references

- https://platform.claude.com/docs/en/about-claude/model-deprecations
- https://platform.claude.com/docs/en/about-claude/models/overview
- https://platform.openai.com/docs/deprecations
- https://developers.openai.com/api/docs/guides/image-generation
- https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst
- https://developers.openai.com/api/docs/guides/speech-to-text
- https://ai.google.dev/gemini-api/docs/deprecations
- https://aistudio.google.com/docs/image-generation
- https://aistudio.google.com/docs/models/gemini-3.1-flash-lite-image
- https://aistudio.google.com/docs/omni
- https://docs.x.ai/developers/release-notes
- https://platform.kimi.ai/docs/platform-changelog
- https://api-docs.deepseek.com/news/news260910
- https://docs.mistral.ai/models/mistral-large-3-25-12
- https://docs.cohere.com/changelog/2026-04-04-embed-v2-aya-8b-retirement
