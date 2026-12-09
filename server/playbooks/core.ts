import { createHash, randomUUID } from "node:crypto";
import { redactSecrets } from "../redactor";
import { PLAYBOOK_CONFIG, PLAYBOOK_RUNTIME, PLAYBOOK_EVALUATOR,
  type PlaybookDocument, type Revision, type Check, type Playbook, type Run } from "../../shared/playbooks";

export class PlaybookError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}
export function owner(tenant: number) {
  if (tenant !== 1) throw new PlaybookError("Owner access required", 403);
}
export function uid() { return randomUUID(); }
export function now() { return new Date().toISOString(); }
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, canonical(v)]));
  return value;
}
export const shaBytes = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
export const digest = (value: unknown) => shaBytes(JSON.stringify(canonical(value)));
export const identity = (revisionDigest: string, suiteDigest: string | null, operation = "suite") =>
  digest({ revisionDigest, suiteDigest, operation, runtime: PLAYBOOK_RUNTIME,
    evaluator: PLAYBOOK_EVALUATOR, config: PLAYBOOK_CONFIG });
/** Private notes may contain names; credentials, SSNs and card-like blobs are refused before storage. */
export function safeText(value: unknown, maxBytes = 65536): string {
  if (typeof value !== "string" || Buffer.byteLength(value, "utf8") > maxBytes ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\ufffd]/.test(value))
    throw new PlaybookError("Use bounded UTF-8 plain text without binary characters", 400);
  if (redactSecrets(value) !== value)
    throw new PlaybookError("Remove credentials or sensitive identifiers before importing this text", 400);
  return value;
}
export function safeObject<T>(value: T): T {
  safeText(JSON.stringify(value), 196608);
  return structuredClone(value);
}
export function revise(document: PlaybookDocument): Revision {
  const copy = safeObject(document);
  return { id: uid(), digest: digest(copy), document: copy, createdAt: now() };
}
export function current(book: Playbook) {
  const revision = book.revisions.find(r => r.id === book.currentRevisionId);
  if (!revision) throw new PlaybookError("Revision unavailable", 500);
  const suite = book.suites.find(s => s.id === book.currentSuiteId);
  return { revision, suite };
}
export function currentIdentity(book: Playbook) {
  const { revision, suite } = current(book);
  return suite?.reviewed ? identity(revision.digest, suite.digest) : null;
}
export function verifiedRun(book: Playbook): Run | undefined {
  if (book.archived) return;
  const expected = currentIdentity(book);
  const latest = book.runs.findLast(r => r.operation === "suite" && r.identity === expected);
  return latest?.status === "passed" && completeChecks(book, latest) ? latest : undefined;
}
export function checksFor(output: string, checks: Check[]) {
  return checks.map(c => {
    let passed = false;
    if (c.kind === "contains") passed = output.toLowerCase().includes(c.value.toLowerCase());
    if (c.kind === "excludes") passed = !output.toLowerCase().includes(c.value.toLowerCase());
    if (c.kind === "json_keys") {
      try {
        const json = JSON.parse(output);
        passed = !!json && !Array.isArray(json) && typeof json === "object" &&
          c.value.split(",").map(s => s.trim()).filter(Boolean).every(k =>
            Object.hasOwn(json, k) && Array.isArray(json[k]));
      } catch { passed = false; }
    }
    return { label: `${c.kind}: ${c.value}`, passed };
  });
}
export function completeChecks(book: Playbook, run: Run): boolean {
  const revision = book.revisions.find(r => r.id === run.revisionId);
  const suite = book.suites.find(s => s.id === run.suiteId);
  if (!revision || !suite?.reviewed ||
    run.identity !== identity(revision.digest, suite.digest) || run.operation !== "suite") return false;
  return suite.suite.cases.every(c => revision.document.steps.every(s => {
    const evidence = run.steps.find(e => e.caseId === c.id && e.stepId === s.id && e.phase === "checked");
    return evidence?.output && evidence.receipt && evidence.checks?.length &&
      evidence.checks.every(check => check.passed);
  }));
}
/** Typed handoffs validate contracts only; they cannot dispatch another playbook. */
export function validateHandoff(outputKeys: string[], requiredKeys: string[]) {
  return requiredKeys.length > 0 && requiredKeys.every(k => outputKeys.includes(k));
}
