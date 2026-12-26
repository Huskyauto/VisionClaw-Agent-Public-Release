/**
 * Admission for the pre-model owner-chat shortcut: the message must open with a
 * request to build the weekly recap. A message that only mentions the recap
 * (maintenance, questions, reports) falls through to ordinary chat.
 */
export function hasAffirmativeBwbWeeklyCreationIntent(content: string): boolean {
  const text = content.normalize("NFKC").replace(/[‘’]/g, "'").trim().toLowerCase();
  if (!text || text.length > 6000) return false;

  // The action and its exact weekly source/task must be adjacent, at the start
  // of the user's own request, not words gathered across unrelated clauses.
  const request = text.replace(/^(?:felix[,:\s]+)?(?:please\s+)?(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?/, "");
  const action = "(?:build|make|create|generate|render|produce|run|start)";
  const article = "(?:(?:the|my|our|a)\\s+)?";
  const week = "(?:(?:this|last|past)\\s+week(?:'s)?\\s+)?";
  const brand = "(?:(?:weekly\\s+)?(?:built with bob|bwb))";
  const recap = "(?:(?:weekly|video)\\s+){0,2}(?:recap|week in review)";
  const target = `(?:${article}${week}${brand}\\s+${recap}|${article}${week}${recap}\\s+for\\s+${brand})`;
  const match = request.match(new RegExp(`^${action}\\s+${target}(?=$|[.!?;,:—–\\n]|\\s+(?:for|using|with|from|covering|week|now)\\b)`));
  if (!match) return false;
  // Bob's ruling (December 26): he is the only user, so once his message opens
  // with the command, whatever follows is his to word. Only an explicit
  // call-off or a follow-up question holds it back.
  const remainder = request.slice(match[0].length);
  if (/\b(?:do not|don't|dont|never)\s+(?:actually\s+)?(?:build|make|create|generate|render|produce|run|start)\b(?!\s+up\b)/.test(remainder)
    || /\bactually,?\s+(?:don't|do not|no)\b|\b(?:cancel|stop) (?:the|this|that|it)\b|\bhold off\b|\b(?:discussion only|just discussing|for discussion|not authorization|not a request|resume|vj_[a-z0-9_]+)/.test(remainder)) return false;
  if (remainder.includes("?")) {
    return /^(?:felix[,:\s]+)?(?:please\s+)?(?:can|could|would)\s+you\b/.test(text)
      && remainder.trim() === "?";
  }
  return true;
}

/** A delegated-task prompt whose instructions open with the same request. */
export function isDelegatedBwbRecapRequest(content: string): boolean {
  if (!content.includes("executing a delegated task")) return false;
  const instructions = content.split(/\nINSTRUCTIONS \([^\n]*\):\n/)[1]?.split("\nEXECUTION PROTOCOL:")[0];
  return !!instructions && hasAffirmativeBwbWeeklyCreationIntent(instructions.slice(0, 6000));
}
