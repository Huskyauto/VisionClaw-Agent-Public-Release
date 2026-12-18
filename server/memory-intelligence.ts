import { storage } from "./storage";
import { logSilentCatch } from "./lib/silent-catch";
import { getClientForModel, replitOpenai } from "./providers";
import { getWorkingJobModelId } from "./chat-model-default";
import { generateEmbedding, cosineSimilarity, keywordSimilarity } from "./embeddings";
import { classifyMemoryCategory, linkRelatedMemories } from "./memory-graph";
import { db } from "./db";
import { sql } from "drizzle-orm";
import { recordMemoryDerivation } from "./memory/forgetting-store";
import { persistTemporalTriple } from "./memory/temporal-triple-store";
import { safeTripleErrorDetails } from "./memory/safe-triple-error";
import { statedToWeight } from "./lib/deterministic-picker";
import {
  createMemoryRelationshipClassifier, MEMORY_RELATION_MODEL, MEMORY_RELATION_PROMPT,
} from "./lib/memory-relationship-classifier";
import type { WorkingContextCapture, WorkingContextService } from "./working-context";

const SIMILARITY_THRESHOLD = 0.82;
const CONTRADICTION_THRESHOLD = 0.55;
const MAX_FACTS_PER_TURN = 4;

interface ExtractedFact {
  fact: string;
  category: string;
  confidence: number;
  wing?: string;
  room?: string;
  supersedes?: string;
}

interface MemoryAction {
  type: "create" | "update" | "skip";
  fact: string;
  category: string;
  wing?: string;
  room?: string;
  existingId?: number;
  reason?: string;
}

async function findSimilarMemories(fact: string, personaId?: number | null, tenantId?: number): Promise<any[]> {
  const allMemories = await storage.getMemoryEntries(personaId ?? undefined, 500, 0, tenantId);
  const active = allMemories.data.filter((m: any) => m.status === "active");
  if (active.length === 0) return [];

  const factEmbedding = await generateEmbedding(fact);

  const scored = active.map((m: any) => {
    let similarity = 0;
    if (factEmbedding && m.embedding) {
      similarity = cosineSimilarity(factEmbedding, m.embedding as number[]);
    } else {
      similarity = keywordSimilarity(fact, m.fact);
    }
    return { ...m, similarity };
  });

  return scored
    .filter((m: any) => m.similarity > 0.3)
    .sort((a: any, b: any) => b.similarity - a.similarity)
    .slice(0, 10);
}

// Cache judgments only, never memory reads/actions. Both callers still select
// current active memories and apply the existing similarity/confidence gates.
const relationshipClassifier = createMemoryRelationshipClassifier(async ({ newFact, existingFact, tenantId }) => {
  const targetModel = getWorkingJobModelId("gpt-5.4");
  const resolved = targetModel === "gpt-5.4"
    ? { client: replitOpenai, actualModelId: "gpt-5.4" }
    : await getClientForModel(targetModel, tenantId);
  const resp = await resolved.client.chat.completions.create({
    model: resolved.actualModelId,
    messages: [
      { role: "system", content: MEMORY_RELATION_PROMPT },
      { role: "user", content: `Existing fact: "${existingFact}"\nNew fact: "${newFact}"` },
    ],
    max_completion_tokens: 80,
    response_format: { type: "json_object" },
  });
  return resp.choices[0]?.message?.content;
}, {
  enabled: () => process.env.MEMORY_RELATION_CACHE_DISABLED !== "1",
  onEvent: event => console.info(`[memory-relations] ${event}`),
});

async function resolveMemoryActions(
  facts: ExtractedFact[],
  personaId?: number | null,
  tenantId?: number
): Promise<MemoryAction[]> {
  const actions: MemoryAction[] = [];

  for (const fact of facts) {
    const similar = await findSimilarMemories(fact.fact, personaId, tenantId);

    if (similar.length === 0) {
      actions.push({ type: "create", fact: fact.fact, category: fact.category, wing: fact.wing, room: fact.room });
      continue;
    }

    const topMatch = similar[0];

    if (topMatch.similarity > SIMILARITY_THRESHOLD) {
      // R107 — Geometry of Consolidation pair-regime gate. Before
      // discarding a candidate fact as a "duplicate" of topMatch, check
      // whether the pair sits in the spread regime relative to the
      // SIMILARITY_THRESHOLD. If it does, dedup would force identity
      // collapse (Vangara & Gopinath 2026); keep both as distinct.
      try {
        const { pairRegime } = await import("./lib/memory-geometry");
        if (topMatch.embedding && (fact as any).embedding) {
          const r = pairRegime((fact as any).embedding, topMatch.embedding, SIMILARITY_THRESHOLD);
          if (r.regime === "spread") {
            actions.push({ type: "create", fact: fact.fact, category: fact.category, wing: fact.wing, room: fact.room });
            continue;
          }
        }
      } catch (_e) { logSilentCatch("server/memory-intelligence.ts", _e); }
      actions.push({
        type: "skip",
        fact: fact.fact,
        category: fact.category,
        existingId: topMatch.id,
        reason: `Duplicate of memory #${topMatch.id} (similarity: ${topMatch.similarity.toFixed(2)})`,
      });
      continue;
    }

    if (topMatch.similarity > CONTRADICTION_THRESHOLD) {
      const classification = await relationshipClassifier.classify({
        newFact: fact.fact, existingFact: topMatch.fact, tenantId, personaId,
      });

      if (classification.relation === "duplicate" && classification.confidence > 0.7) {
        actions.push({
          type: "skip",
          fact: fact.fact,
          category: fact.category,
          existingId: topMatch.id,
          reason: `LLM classified as duplicate of #${topMatch.id}`,
        });
      } else if (
        (classification.relation === "contradiction" || classification.relation === "update") &&
        classification.confidence > 0.6
      ) {
        actions.push({
          type: "update",
          fact: fact.fact,
          category: fact.category,
          wing: fact.wing,
          room: fact.room,
          existingId: topMatch.id,
          reason: `${classification.relation} of memory #${topMatch.id}: "${topMatch.fact}" → "${fact.fact}"`,
        });
      } else {
        actions.push({ type: "create", fact: fact.fact, category: fact.category, wing: fact.wing, room: fact.room });
      }
    } else {
      actions.push({ type: "create", fact: fact.fact, category: fact.category, wing: fact.wing, room: fact.room });
    }
  }

  return actions;
}

export async function intelligentExtractMemory(
  assistantResponse: string,
  userMessage: string,
  personaId?: number | null,
  tenantId?: number,
  sourceMessageId?: number | null,
  workingTurn?: { conversationId: number; assistantMessageId: number },
): Promise<{ created: number; updated: number; skipped: number; actions: MemoryAction[] }> {
  // Fail CLOSED on a missing tenant rather than silently defaulting to tenant 1
  // (the old `= 1` default let a caller omission bleed memory into the admin
  // tenant). Both current callers pass tenantId explicitly.
  if (tenantId == null || !Number.isInteger(tenantId) || tenantId <= 0) {
    throw new Error(`intelligentExtractMemory: tenantId is required (got ${tenantId})`);
  }
  const stats = { created: 0, updated: 0, skipped: 0, actions: [] as MemoryAction[] };
  let workingCapture: WorkingContextCapture | null = null;
  let workingService: WorkingContextService | undefined;
  let localWorkingFallback: { candidate: unknown } | undefined;

  try {
    let workingInstructions = "";
    let workingInput = "";
    if (workingTurn && sourceMessageId) {
      try {
        const working = await import("./working-context");
        if (working.workingContextEnabled()) {
          workingService = await working.getWorkingContextService();
          workingCapture = await workingService.prepareCapture({
            tenantId, personaId: personaId ?? null, conversationId: workingTurn.conversationId,
            userMessageId: sourceMessageId, assistantMessageId: workingTurn.assistantMessageId,
          });
          if (workingCapture) {
            workingInstructions = working.WORKING_CONTEXT_EXTRACTION_INSTRUCTIONS;
            workingInput = "\n\n" + working.workingContextExtractionInput(workingCapture);
          }
        }
      } catch { console.warn("[working-context] capture-unavailable"); }
    }
    if (workingCapture) {
      try {
        const { localMemoryTasks } = await import("./legion/memory-runtime");
        const result = await localMemoryTasks.workingContext(workingCapture);
        if (result.status === "accepted" && workingService) {
          // Live artifacts are immutable per turn: hold this candidate until
          // richer hosted extraction has had the first chance to save.
          localWorkingFallback = { candidate: result.value };
        }
      } catch {
        // Optional local infrastructure must not break legacy fact extraction.
        console.warn("[working-context] local-selection-unavailable");
      }
    }
    const resp = await replitOpenai.chat.completions.create({
      model: "gpt-5.4",
      messages: [
        {
          role: "system",
          content: `You extract durable facts about the user from conversations. Output JSON: {"facts": [{"fact": "...", "category": "...", "stated": "explicit|implied|speculative", "wing": "...", "room": "..."}]}

Categories:
- "identity": name, age, location, job, company, role
- "preference": likes, dislikes, communication style, tool preferences
- "relationship": people they mention, family, colleagues
- "goal": objectives, plans, aspirations, projects
- "context": current situation, recent events, ongoing work
- "skill": things they know, expertise, capabilities

Wing (which project, person, or domain this fact belongs to):
- Use a short lowercase slug like "main-project", "personal", "marketing", "engineering"
- If the fact is general/personal about the user, use "personal"
- If it relates to a specific project or product, use that name

Room (which topic within the wing):
- Use a short lowercase slug like "architecture", "preferences", "team", "goals", "finances", "branding"
- Describes the aspect or subtopic of the wing this fact falls under

Rules:
- Only extract facts that would be useful to remember across future conversations
- Keep facts concise, specific, and third-person ("User lives in Texas" not "I live in Texas")
- Do NOT emit a confidence number. Set "stated" to a category: "explicit" = the user clearly said it, "implied" = reasonably inferable from context, "speculative" = a guess (these are dropped)
- If nothing worth remembering, return {"facts": []}
- Max ${MAX_FACTS_PER_TURN} facts per extraction` + workingInstructions,
        },
        {
          role: "user",
          content: `User said: "${userMessage.slice(0, 500)}"\nAssistant responded: "${assistantResponse.slice(0, 500)}"\n\nExtract durable facts:` + workingInput,
        },
      ],
      max_completion_tokens: workingInstructions ? 900 : 300,
      response_format: { type: "json_object" },
    });

    const content = resp.choices[0]?.message?.content;
    if (!content) return stats;

    const parsed = JSON.parse(content);
    // Do this before the legacy no-facts return: a useful blocker/next step
    // need not be a durable personal fact.
    try {
      if (workingCapture && workingService) {
        const accepted = await workingService.commitCapture(workingCapture, parsed.working_context);
        if (accepted > 0) localWorkingFallback = undefined;
      }
    } catch { console.warn("[working-context] commit-unavailable"); }
    const facts: ExtractedFact[] = (parsed.facts || [])
      .map((f: any) => ({ ...f, confidence: statedToWeight(f.stated) }))
      .filter((f: any) => f.fact && f.fact.length > 5 && f.confidence >= 0.5)
      .slice(0, MAX_FACTS_PER_TURN);

    if (facts.length === 0) return stats;

    const actions = await resolveMemoryActions(facts, personaId, tenantId);
    stats.actions = actions;

    for (const action of actions) {
      try {
        if (action.type === "create") {
          const entry = await storage.createMemoryEntry({
            fact: action.fact,
            category: action.category,
            source: "conversation",
            status: "active",
            personaId: personaId ?? null,
            tenantId,
            wing: action.wing || null,
            room: action.room || null,
          });
          generateEmbedding(action.fact)
            .then((emb) => {
              if (emb) {
                storage.updateMemoryEmbedding(entry.id, emb, entry.tenantId).catch(() => {});
                linkRelatedMemories(entry.id, action.fact, emb, tenantId).catch(() => {});
              }
            })
            .catch(() => {});
          classifyMemoryCategory(action.fact, action.category, tenantId, personaId)
            .then(({ categoryId }) => {
              db.execute(sql`UPDATE memory_entries SET category_id = ${categoryId} WHERE id = ${entry.id} AND tenant_id = ${tenantId}`).catch(() => {});
            })
            .catch(() => {});
          stats.created++;
          console.log(`[memory-intel] Created #${entry.id}: "${action.fact.slice(0, 60)}"`);
        } else if (action.type === "update" && action.existingId) {
          // Create the replacement FIRST so we can record the explicit old→new
          // successor link instead of a bare status flip that orphans the stale
          // fact. Keeps the dominant 'superseded' status (backup/audit/governor
          // retrieval all key off it) but now also sets succeeded_by_id +
          // valid_until so "what replaced this fact?" is answerable and the
          // supersession chain survives in memory snapshots.
          const entry = await storage.createMemoryEntry({
            fact: action.fact,
            category: action.category,
            source: "conversation",
            status: "active",
            personaId: personaId ?? null,
            tenantId,
            wing: action.wing || null,
            room: action.room || null,
          });
          const superseded = await storage.updateMemoryEntry(
            action.existingId,
            { status: "superseded", succeededById: entry.id, validUntil: new Date() },
            tenantId,
          );
          if (!superseded) {
            // Fail LOUD: the replacement now exists but the old row was not flipped
            // (wrong tenant / already non-active) → two active facts. Surface it so
            // a silent duplicate doesn't accumulate.
            console.error(`[memory-intel] supersede no-op: existing #${action.existingId} not updated (tenant ${tenantId}); new #${entry.id} left active — possible duplicate.`);
          }
          generateEmbedding(action.fact)
            .then((emb) => {
              if (emb) {
                storage.updateMemoryEmbedding(entry.id, emb, entry.tenantId).catch(() => {});
                linkRelatedMemories(entry.id, action.fact, emb, tenantId).catch(() => {});
              }
            })
            .catch(() => {});
          classifyMemoryCategory(action.fact, action.category, tenantId, personaId)
            .then(({ categoryId }) => {
              db.execute(sql`UPDATE memory_entries SET category_id = ${categoryId} WHERE id = ${entry.id} AND tenant_id = ${tenantId}`).catch(() => {});
            })
            .catch(() => {});
          stats.updated++;
          console.log(`[memory-intel] Updated #${action.existingId} → #${entry.id}: ${action.reason}`);
        } else if (action.type === "skip") {
          stats.skipped++;
          console.log(`[memory-intel] Skipped: ${action.reason}`);
        }
      } catch (err: any) {
        console.error(`[memory-intel] Action failed:`, err.message);
      }
    }

    extractTriples(userMessage, assistantResponse, tenantId, personaId, sourceMessageId).catch((e) => {
      console.error("[memory-intel] Triple extraction failed", {
        ...safeTripleErrorDetails(e), tenantId,
        sourceMessageId: Number.isSafeInteger(sourceMessageId) ? sourceMessageId : null,
      });
    });

    return stats;
  } catch (err: any) {
    console.error(`[memory-intel] Extraction failed:`, err.message);
    return stats;
  } finally {
    if (workingCapture && workingService && localWorkingFallback) {
      try {
        await workingService.commitCapture(workingCapture, localWorkingFallback.candidate);
      } catch {
        console.warn("[working-context] local-fallback-commit-unavailable");
      }
    }
  }
}

async function extractTriples(
  userMessage: string,
  assistantResponse: string,
  tenantId: number,
  personaId?: number | null,
  sourceMessageId?: number | null,
) {
  const resp = await replitOpenai.chat.completions.create({
    model: "gpt-5.4",
    messages: [
      {
        role: "system",
        content: `Extract entity-relationship facts as temporal triples from conversation. Output JSON:
{"triples": [{"subject": "...", "predicate": "...", "object": "...", "stated": "explicit|implied|speculative", "valid_from": "YYYY-MM-DD or null", "wing": "...", "room": "..."}]}

Triple format: (Subject) —predicate→ (Object). Examples:
- ("Alice", "is CEO of", "Acme Corp")
- ("VisionClaw", "uses", "PostgreSQL 15")
- ("Felix", "has role", "CEO agent")

Rules:
- Only extract clear entity-relationship facts, not opinions or vague statements
- Predicates should be short verb phrases: "is", "uses", "lives in", "works at", "has role", "owns", "created", "manages"
- Subject and object should be specific named entities or values
- Do NOT emit a confidence number. Set "stated" to a category: "explicit" = clearly said, "implied" = inferable, "speculative" = a guess (these are dropped)
- Set valid_from to the date when this fact became true if mentioned, otherwise null
- Wing/room follow Memory Palace convention (wing=project/domain, room=topic)
- If no triples worth extracting, return {"triples": []}
- Max 3 triples per extraction`,
      },
      {
        role: "user",
        content: `User: "${userMessage.slice(0, 400)}"\nAssistant: "${assistantResponse.slice(0, 400)}"\n\nExtract triples:`,
      },
    ],
    max_completion_tokens: 250,
    response_format: { type: "json_object" },
  });

  const content = resp.choices[0]?.message?.content;
  if (!content) return;
  const parsed = JSON.parse(content);
  const triples = (parsed.triples || [])
    .map((t: any) => ({ ...t, confidence: statedToWeight(t.stated) }))
    .filter((t: any) => t.subject && t.predicate && t.object && t.confidence >= 0.5)
    .slice(0, 3);
  if (triples.length === 0) return;

  for (const t of triples) {
    const { assertMemoryValueNotTombstoned } = await import("./memory/tombstones");
    await assertMemoryValueNotTombstoned({
      tenantId,
      source: "knowledge_triples",
      parts: [t.subject, t.predicate, t.object],
    });
    const validFrom = t.valid_from ? new Date(t.valid_from) : new Date();
    if (Number.isNaN(validFrom.getTime())) throw new Error("Invalid triple valid_from date");
    const inserted = await db.transaction(async (tx) => {
      const saved = await persistTemporalTriple(tx, {
        tenantId, subject: t.subject, predicate: t.predicate, object: t.object,
        confidence: t.confidence, source: "conversation", validFrom,
        requestedValidUntil: null, wing: t.wing || null, room: t.room || null,
        personaId: personaId || null, sourceMessageId,
      });
      if (!saved.created) return false;
      // A triple extracted from this concrete durable message has no
      // independent source. Do not write an edge when callers lack the
      // message id; guessing from text or conversation order is unsafe.
      if (Number.isInteger(sourceMessageId) && Number(sourceMessageId) > 0) {
        await recordMemoryDerivation(tx, {
          tenantId,
          parentSource: "messages",
          parentId: Number(sourceMessageId),
          childSource: "knowledge_triples",
          childId: saved.id,
          relationship: "triple_extracted",
          solelyDerived: true,
        });
      }
      return true;
    });
    if (inserted) console.log("[memory-intel] Conversation triple saved");
  }
}

export async function deduplicateMemories(personaId: number | null | undefined, tenantId: number): Promise<{ merged: number; removed: number }> {
  const allMemories = await storage.getMemoryEntries(personaId ?? undefined, 1000, 0, tenantId);
  const active = allMemories.data.filter((m: any) => m.status === "active");
  const stats = { merged: 0, removed: 0 };

  const processed = new Set<number>();

  for (let i = 0; i < active.length; i++) {
    if (processed.has(active[i].id)) continue;

    for (let j = i + 1; j < active.length; j++) {
      if (processed.has(active[j].id)) continue;

      let similarity = 0;
      if (active[i].embedding && active[j].embedding) {
        similarity = cosineSimilarity(
          active[i].embedding as number[],
          active[j].embedding as number[]
        );
      } else {
        similarity = keywordSimilarity(active[i].fact, active[j].fact);
      }

      if (similarity > SIMILARITY_THRESHOLD) {
        const keep = (active[i].accessCount || 0) >= (active[j].accessCount || 0) ? active[i] : active[j];
        const remove = keep.id === active[i].id ? active[j] : active[i];

        await storage.updateMemoryEntry(remove.id, { status: "superseded" }, tenantId);
        processed.add(remove.id);
        stats.merged++;
        stats.removed++;
        console.log(`[memory-intel] Dedup: removed #${remove.id} (dup of #${keep.id}, sim=${similarity.toFixed(2)})`);
      }
    }
  }

  return stats;
}

export async function getMemoryHealth(personaId?: number | null, tenantId?: number): Promise<{
  totalActive: number;
  byCategory: Record<string, number>;
  withEmbeddings: number;
  withoutEmbeddings: number;
  oldestMemory: string | null;
  newestMemory: string | null;
  avgAccessCount: number;
  potentialDuplicates: number;
}> {
  const allMemories = await storage.getMemoryEntries(personaId ?? undefined, 1000, 0, tenantId);
  const active = allMemories.data.filter((m: any) => m.status === "active");

  const byCategory: Record<string, number> = {};
  let withEmbeddings = 0;
  let withoutEmbeddings = 0;
  let totalAccess = 0;

  for (const m of active) {
    byCategory[m.category] = (byCategory[m.category] || 0) + 1;
    if (m.embedding) withEmbeddings++;
    else withoutEmbeddings++;
    totalAccess += m.accessCount || 0;
  }

  let potentialDuplicates = 0;
  for (let i = 0; i < Math.min(active.length, 50); i++) {
    for (let j = i + 1; j < Math.min(active.length, 50); j++) {
      const sim = keywordSimilarity(active[i].fact, active[j].fact);
      if (sim > 0.7) potentialDuplicates++;
    }
  }

  const sorted = [...active].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );

  return {
    totalActive: active.length,
    byCategory,
    withEmbeddings,
    withoutEmbeddings,
    oldestMemory: (sorted[0]?.createdAt?.toISOString?.() || sorted[0]?.createdAt || null) as string | null,
    newestMemory: (sorted[sorted.length - 1]?.createdAt?.toISOString?.() || sorted[sorted.length - 1]?.createdAt || null) as string | null,
    avgAccessCount: active.length > 0 ? Math.round(totalAccess / active.length) : 0,
    potentialDuplicates,
  };
}

export async function findAndResolveContradictions(
  newFact: string,
  category: string,
  personaId?: number | null,
  tenantId?: number
): Promise<{ action: "create" | "update" | "skip"; existingId?: number; reason?: string }> {
  try {
    const similar = await findSimilarMemories(newFact, personaId, tenantId);

    if (similar.length === 0) {
      return { action: "create" };
    }

    const topMatch = similar[0];

    if (topMatch.similarity > SIMILARITY_THRESHOLD) {
      return { action: "skip", existingId: topMatch.id, reason: `Duplicate of memory #${topMatch.id} (similarity: ${topMatch.similarity.toFixed(2)})` };
    }

    if (topMatch.similarity > CONTRADICTION_THRESHOLD) {
      const classification = await relationshipClassifier.classify({
        newFact, existingFact: topMatch.fact, tenantId, personaId,
      });

      if (classification.relation === "duplicate" && classification.confidence > 0.7) {
        return { action: "skip", existingId: topMatch.id, reason: `LLM classified as duplicate of #${topMatch.id}` };
      }

      if ((classification.relation === "contradiction" || classification.relation === "update") && classification.confidence > 0.6) {
        return { action: "update", existingId: topMatch.id, reason: `Supersedes memory #${topMatch.id}: ${classification.relation} (${classification.confidence.toFixed(2)} confidence)` };
      }
    }

    return { action: "create" };
  } catch {
    return { action: "create" };
  }
}
