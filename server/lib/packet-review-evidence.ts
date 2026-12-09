import { createHash } from "node:crypto";

export const DAILY_REVIEW_ROOT = "1DIoxMTB5BY-QAVBKELwO3k9s0L8K5cKA";
export const PACKET_RUBRIC = ["Real problem", "Beginner-completable", "Tangible artifact", "Time to first value",
  "Transferable skill", "Messy-input realism", "Failure handling"] as const;
const plain = (text: string) => text.replace(/[*_`|]/g, "").replace(/[–—]/g, "-");
const rubricLines = (text: string, scores = false) => PACKET_RUBRIC.every((name, i) =>
  new RegExp(`\\bV${i + 1}\\s*(?:[-:.]\\s*)?${name}\\b${scores ? '[^\\n]*\\b(?:PASS|WEAK|FAIL)\\b[^\\n]*["“][^"”\\n]{3,}["”]' : ""}`, "i").test(plain(text)));
export function isPacketReviewObjective(objective: string): boolean {
  return /\b(?:packets?|playbooks?)\b/i.test(objective) &&
    /review|value.verif/i.test(objective) && /drive|folder|SKILL\.md/i.test(objective);
}

/** Technical filing receipts cannot replace the separate content judge. */
export function packetReviewQualityIssues(completion: {
  verdict: string; stopConditionMet?: boolean; invariantsIntact?: boolean;
  evaluatorDegraded?: boolean; evaluatorDistinctnessCollision?: boolean;
} | null): string[] {
  if (!completion || completion.evaluatorDegraded || completion.evaluatorDistinctnessCollision)
    return ["Independent packet content verification is unavailable or not independent; retain the filing as UNVERIFIED, not done."];
  if (completion.verdict !== "done" || completion.stopConditionMet !== true || completion.invariantsIntact !== true)
    return ["Independent packet content evaluation did not establish the requested outcome."];
  return [];
}

type Tool = { name?: string; input?: Record<string, any>; output?: Record<string, any> };
const localPath = (value: unknown) => typeof value === "string"
  ? value.replace(/^.*?\/uploads\//, "uploads/").replace(/^\.\//, "") : "";

/** Deterministic source/filing evidence, NOT an independent quality judgment.
 * Never consumes model prose or tool-name-only telemetry as a receipt. */
export class PacketReviewEvidence {
  private expected = new Map<number, { folderId: string; slug: string }>();
  private downloads = new Map<string, { id: string; size: number }>();
  private reads = new Map<string, { id: string; sha256: string; content: string }>();
  private folders = new Map<string, { ids: Set<string>; names: Map<string, string>; seenAt: Map<string, number>; next?: string; complete: boolean }>();
  // Presence in the destination is not an exhaustive source inventory. Filtered
  // listings may prove a native receipt's file ID exists, never source coverage.
  private destinationSeenAt = new Map<string, number>();
  private filings: { fileId: string; folderId: string; sha256: string; packets: number[] }[] = [];
  private uncertainFilings: { artifactId?: number; fileId?: string; folderId?: string }[] = [];
  private reportBodies = new Map<string, string>();
  private rubricRead = false;
  private manifestConflict = false;
  private retainedChars = 0;
  private overflow = false;
  private event = 0;
  private uploadedAt = new Map<string, number>();
  /** Complete per-packet files/report blocks; large governing manifests are not
   * redundantly sent to every judge. No source is silently excerpted. */
  judgeContent(): string[] | undefined {
    if (this.overflow || !this.expected.size || !this.rubricRead || !this.filings.length) return undefined;
    const chunks: string[] = [];
    let group: unknown[] = [];
    for (const [number, packet] of this.expected) {
      const folder = this.folders.get(packet.folderId);
      if (!folder?.complete) return undefined;
      const sources = [...folder.ids].map(id => {
        const read = [...this.reads.values()].find(r => r.id === id);
        return read && { ...read, name: folder.names.get(id) };
      });
      if (sources.some(s => !s)) return undefined;
      const reports = this.filings.flatMap(f => this.packetBlocks(f.fileId)
        .filter(block => block.number === number && this.validBlock(block, packet.slug))
        .map(block => ({ fileId: f.fileId, sha256: f.sha256, content: block.text })));
      if (!reports.length) return undefined;
      const value = { number, ...packet, rubric: PACKET_RUBRIC, sources, reports };
      if (JSON.stringify([value]).length > 46_000) return undefined;
      if (JSON.stringify([...group, value]).length > 46_000) {
        chunks.push(JSON.stringify(group));
        group = [];
      }
      group.push(value);
    }
    if (group.length) chunks.push(JSON.stringify(group));
    return chunks.length <= 50 ? chunks : undefined;
  }
  private packetBlocks(fileId: string) {
    return [...(this.reportBodies.get(fileId) || "").matchAll(/^## Packet (\d+)\b([^\n]*)\n([\s\S]*?)(?=^## Packet \d+\b|(?![\s\S]))/gm)]
      .map(m => ({ number: +m[1], heading: m[2], text: m[0] }));
  }
  private validBlock(block: { heading: string; text: string }, slug: string) {
    return plain(block.heading).split(/[\s—–]+/).includes(slug) && rubricLines(block.text, true) &&
      /\bVerdict[^\n]*\b(?:SHIP|FIX|KILL)\b/i.test(block.text) &&
      /simulated customer/i.test(block.text) && /messy input/i.test(block.text) && /produced artifact/i.test(block.text) &&
      (/^\s*\d+\.\s+\S/m.test(block.text) || /\bChanges:\s*None\b/i.test(block.text));
  }
  private range: [number, number] | undefined;
  constructor(private readonly objective: string) {
    const range = objective.match(/\bpackets?\s+(\d+)\s*(?:-|–|through|to)\s*(\d+)/i);
    if (range && +range[1] > 0 && +range[2] >= +range[1] && +range[2] <= 150) this.range = [+range[1], +range[2]];
  }
  record(tools: Tool[] | undefined): void {
    for (const tool of tools || []) {
      this.event++;
      const input = tool?.input || {}, output = tool?.output || {};
      if (tool.name === "google_drive" && input.command === "upload" && output.requiresReconciliation === true) {
        this.uncertainFilings.push({
          artifactId: Number.isSafeInteger(output.artifactId) && output.artifactId > 0 ? output.artifactId : undefined,
          fileId: typeof output.fileId === "string" ? output.fileId : undefined,
          folderId: typeof input.folderId === "string" ? input.folderId : undefined,
        });
      }
      if (output.success !== true || output.error) continue;
      if (tool.name === "google_drive" && input.command === "list" && typeof input.folderId === "string") {
        if (input.folderId === DAILY_REVIEW_ROOT && output.incompleteSearch !== true) {
          for (const file of output.files || []) {
            if (typeof file.id === "string" && file.mimeType !== "application/vnd.google-apps.folder")
              this.destinationSeenAt.set(file.id, this.event);
          }
        }
        if (input.query || input.namePattern || input.mimeType) continue;
        const prior = this.folders.get(input.folderId);
        if (input.pageToken && (!prior || prior.next !== input.pageToken)) continue;
        const folder = input.pageToken ? prior! : { ids: new Set<string>(), names: new Map<string, string>(), seenAt: new Map<string, number>(), complete: false, next: undefined as string | undefined };
        for (const file of output.files || []) {
          if (typeof file.id === "string" && file.mimeType !== "application/vnd.google-apps.folder") {
            folder.ids.add(file.id);
            folder.names.set(file.id, typeof file.name === "string" ? file.name : "");
            folder.seenAt.set(file.id, this.event);
          }
        }
        folder.next = output.nextPageToken;
        folder.complete = output.complete === true && !output.nextPageToken && output.incompleteSearch !== true;
        this.folders.set(input.folderId, folder);
      }
      if (tool.name === "google_drive" && input.command === "download" &&
          typeof input.fileId === "string" && Number.isSafeInteger(output.size) && output.size > 0) {
        this.downloads.set(localPath(output.path), { id: input.fileId, size: output.size });
      }
      if (tool.name === "read_file" && typeof output.content === "string" && output.truncated === false) {
        const path = localPath(input.path || output.path);
        const source = this.downloads.get(path);
        if (!source || Buffer.byteLength(output.content) !== source.size) continue;
        if (!this.reads.has(path)) {
          this.retainedChars += output.content.length;
          if (this.retainedChars > 2_000_000) { this.overflow = true; continue; }
        }
        this.reads.set(path, { id: source.id, sha256: createHash("sha256").update(output.content).digest("hex"), content: output.content });
        // Only a source explicitly named in the owner's objective may define
        // coverage. Packet text cannot silently enroll a different manifest.
        if (this.objective.includes(source.id)) {
          this.rubricRead ||= rubricLines(output.content);
          const rows = [
            /^\s*(\d+)\.\s+.+?—\s+`([a-z0-9-]+)`\s+—\s+folder\s+`([A-Za-z0-9_-]{20,180})`/gm,
            /^\s*\|\s*(\d+)\s*\|[^|\n]+\|\s*`([a-z0-9-]+)`\s*\|\s*`([A-Za-z0-9_-]{20,180})`\s*\|/gm,
          ];
          for (const match of rows.flatMap(row => [...output.content.matchAll(row)])) {
            const n = +match[1];
            if (n > 0 && n <= 150 && (!this.range || n >= this.range[0] && n <= this.range[1])) {
              const old = this.expected.get(n);
              if (old && (old.folderId !== match[3] || old.slug !== match[2])) this.manifestConflict = true;
              this.expected.set(n, { folderId: match[3], slug: match[2] });
            }
          }
        }
      }
      if (tool.name === "google_drive" && input.command === "upload") {
        const receipt = output.verifiedFiling;
        if (!receipt || receipt.privacy !== "no-public-or-domain-permissions" || input.share !== false || receipt.folderId !== DAILY_REVIEW_ROOT ||
            input.folderId !== receipt.folderId || typeof input.fileData !== "string" ||
            typeof receipt.fileId !== "string" || !/^[a-f0-9]{64}$/.test(receipt.sha256)) continue;
        if (input.fileEncoding !== undefined && input.fileEncoding !== "base64" && input.fileEncoding !== "utf8") continue;
        const bytes = Buffer.from(input.fileData, input.fileEncoding === "utf8" ? "utf8" : "base64");
        if (bytes.length !== receipt.size || createHash("sha256").update(bytes).digest("hex") !== receipt.sha256) continue;
        const text = bytes.toString("utf8");
        if (this.reportBodies.has(receipt.fileId) && this.reportBodies.get(receipt.fileId) !== text) this.overflow = true;
        if (!this.reportBodies.has(receipt.fileId)) {
          this.retainedChars += text.length;
          if (this.retainedChars > 2_000_000) { this.overflow = true; continue; }
          this.reportBodies.set(receipt.fileId, text);
          this.uploadedAt.set(receipt.fileId, this.event);
          this.filings.push({ fileId: receipt.fileId, folderId: receipt.folderId, sha256: receipt.sha256, packets: [] });
        }
      }
    }
  }
  summary() {
    const issues: string[] = [];
    if (this.manifestConflict) issues.push("Conflicting packet identities in the supplied source manifests.");
    if (!this.rubricRead) issues.push("The exact Value Verification Protocol rubric was not read from a supplied governing source.");
    if (this.overflow) issues.push("Complete review evidence exceeds the bounded verifier; preserve work and use smaller explicitly scoped batches.");
    if (!this.expected.size || this.range && this.expected.size !== this.range[1] - this.range[0] + 1) issues.push("Full requested packet manifest was not read from the exact supplied source.");
    for (const filing of this.filings) {
      const blocks = this.packetBlocks(filing.fileId);
      filing.packets = blocks.filter(b => this.expected.has(b.number) && this.validBlock(b, this.expected.get(b.number)!.slug)).map(b => b.number);
      if (new Set(blocks.map(b => b.number)).size !== blocks.length || blocks.some(b => !this.expected.has(b.number)))
        issues.push("Filing includes duplicate or out-of-scope packet blocks.");
      if ((this.destinationSeenAt.get(filing.fileId) || 0) <= (this.uploadedAt.get(filing.fileId) || 0))
        issues.push("Filing was not found by listing the requested destination after upload.");
    }
    const readIds = new Set([...this.reads.values()].map(r => r.id));
    const filed = new Set(this.filings.flatMap(f => f.packets));
    const sourceComplete: number[] = [];
    for (const [n, { folderId }] of this.expected) {
      const folder = this.folders.get(folderId);
      const names = [...folder?.names.values() || []];
      const required = ["SKILL.md", "worked-example.md", "practice-input.md", "verification-fix-log.md"];
      const requiredPresent = required.every(name => names.some(n => n === name || n.endsWith(`__${name}`))) &&
        names.some(n => /\.md$/i.test(n) && !required.some(name => n === name || n.endsWith(`__${name}`)));
      if (folder?.complete && requiredPresent && [...folder.ids].every(id => readIds.has(id))) sourceComplete.push(n);
      else issues.push(`Packet ${n}: full folder enumeration and all source-file bytes are not verified.`);
      if (!filed.has(n)) issues.push(`Packet ${n}: no verified, structurally complete review filing in the requested root.`);
    }
    if (!this.objective.includes(DAILY_REVIEW_ROOT) || !this.filings.length) issues.push("No verified filing in the exact requested Daily AI Insights root.");
    if (this.uncertainFilings.length) issues.push("An original filing has an uncertain outcome; reconcile its existing receipt before any retry.");
    return {
      checks: "source-and-filing-only", simulationQuality: "Requires independent content evaluation, not proved by headers or scores.",
      sourceComplete, filings: this.filings, sources: [...this.reads.values()].map(({ content: _content, ...receipt }) => receipt), issues,
      requiresReconciliation: this.uncertainFilings.length > 0, uncertainFilings: this.uncertainFilings,
      contentEvidenceReady: !!this.judgeContent(),
    };
  }
}
