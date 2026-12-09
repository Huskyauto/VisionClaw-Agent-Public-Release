/** Packet reviews must receive complete evidence, never an unmarked excerpt. */
export const PACKET_REVIEW_DEPENDENCY_LIMIT = 96_000;
export const PACKET_REVIEW_TOOLS = ["google_drive", "read_file", "introspect_tools"] as const;

/** Every packet worker/recovery call gets the same restrictive host-owned menu. */
export function packetReviewWorkerOptions<T extends { depth?: number }>(opts: T) {
  return { ...opts, source: "subagent:ceo-orchestrator", enableTools: true,
    depth: typeof opts.depth === "number" && Number.isFinite(opts.depth) ? Math.max(1, opts.depth) : 1,
    toolFilter: [...PACKET_REVIEW_TOOLS], leanContext: false, strictToolFilter: true as const };
}

export function packetReviewDependencies(
  dependsOn: readonly number[],
  warRoom: Record<number, string>,
): string {
  let result = "";
  for (const id of dependsOn) {
    const text = warRoom[id];
    if (typeof text !== "string" || !text.trim()) {
      throw new Error(`Packet review dependency ${id} is missing; retain prior work and do not dispatch a reviewer with incomplete evidence.`);
    }
    const sanitized = text.replace(/<\/?untrusted_step_output[^>]*>/gi, "[fence-stripped]");
    result += `\n\n<untrusted_step_output step="${id}">\n${sanitized}\n</untrusted_step_output>`;
    if (result.length > PACKET_REVIEW_DEPENDENCY_LIMIT) {
      throw new Error(`Packet review dependency evidence exceeds ${PACKET_REVIEW_DEPENDENCY_LIMIT} characters; retain the complete source and split the work explicitly. No truncated review was dispatched.`);
    }
  }
  return result;
}
