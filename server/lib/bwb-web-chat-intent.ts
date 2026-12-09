/**
 * Admission for the pre-model, paid owner-chat shortcut, NOT topic detection.
 * Ambiguous text falls through to ordinary chat; no model is asked to approve
 * its own dispatch. Topic-only guards elsewhere must keep their wider scope.
 */
export function hasAffirmativeBwbWeeklyCreationIntent(content: string): boolean {
  const text = content.normalize("NFKC").replace(/[‘’]/g, "'").trim().toLowerCase();
  if (!text || text.length > 6000) return false;

  // Strip nothing: quoted examples, transcripts, code and mixed maintenance/
  // creation requests must not supply either authorization or source facts.
  if (/[`"“”<>]|(?:^|[\s:(])'|'(?:[.!?,;:\s]|$)|\b(?:quoted?|example|prompt|transcript|said|asked)\b/.test(text)) return false;
  if (/\b(?:preserv\w*|inspect\w*|diagnos\w*|debug\w*|investigat\w*|cancel\w*|stop|status|read[- ]only|maintenance|discuss\w*|explain\w*|explanation|talk(?:ing)?|authorization|plan(?:ning)?|hypothetical|existing|failed|failure)\b/.test(text)) return false;
  // Mixed intent is not a safe shortcut, even if a later sentence says build.
  // Do not reject unrelated constraints such as "don't hand-write it".
  const constraints = text.replace(/\b(?:don't|do not)\s+hand[- ]write\s+it\b/g, "");
  if (/\b(?:not|never|don't|dont|cannot|can't|no|without|avoid|refrain|hold off|wait|before|after|if|unless|whether)\b/.test(constraints)) return false;
  if (/\b(?:resume|retry|regenerate|rebuild|rerender|re-render|job[_ -]?id|vj_[a-z0-9_]+)\b/.test(text)) return false;

  // The action and its exact weekly source/task must be adjacent, at the start
  // of the user's own request, not words gathered across unrelated clauses.
  const request = text.replace(/^(?:felix[,:\s]+)?(?:please\s+)?(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?/, "");
  const action = "(?:build|make|create|generate|render|produce|run|start)";
  const article = "(?:(?:the|my|our|a)\\s+)?";
  const week = "(?:(?:this|last|past)\\s+week(?:'s)?\\s+)?";
  const brand = "(?:built with bob|bwb)";
  const recap = "(?:(?:weekly|video)\\s+){0,2}(?:recap|week in review)";
  const target = `(?:${article}${week}${brand}\\s+${recap}|${article}${week}${recap}\\s+for\\s+${brand})`;
  const match = request.match(new RegExp(`^${action}\\s+${target}(?=$|[.!?;?\\n]|\\s+(?:for|using|with|from|covering|week|now)\\b)`));
  if (!match) return false;
  // Accept only bounded source/date/fact fields after the command. Arbitrary
  // prose cannot be made safe with an ever-growing list of negative keywords
  // ("Build ... . I am describing a button label" is not an instruction).
  const remainder = request.slice(match[0].length);
  if (remainder.includes("?")) {
    return /^(?:felix[,:\s]+)?(?:please\s+)?(?:can|could|would)\s+you\b/.test(text)
      && remainder.trim() === "?";
  }
  const clauses = remainder.split(/[;!\n]|\.(?!\d)/).map(s => s.trim()).filter(Boolean);
  const date = "\\d{4}-\\d{2}-\\d{2}";
  const dateWindow = new RegExp(`^(?:(?:week\\s+window|week\\s+of|for|covering)\\s*:?\\s*)?${date}\\s*(?:to|through|thru|[→⇒➔–—]|->|-)\\s*${date}$`);
  const weightFacts = /^(?:weight facts:\s*)?(?:(?:current(?: weight)?|total (?:lost|loss)|start(?:ing weight)?)\s*:?\s*\d+(?:\.\d+)?\s*(?:lbs?|pounds?)?(?:,\s*|$))+$/;
  const builder = "use (?:the )?weekly builder(?: on (?:the )?github render farm)?";
  const discover = "auto-discover my drive daily clips(?:\\s*[—–-]\\s*(?:don't|do not) hand-write it)?";
  const source = new RegExp(`^(?:${builder}(?:,?\\s+${discover})?|${discover}|(?:using|from|with|use) (?:my|the) (?:drive )?daily (?:clips|uploads))$`);
  return clauses.every(clause => clause === "now" || dateWindow.test(clause) || weightFacts.test(clause) || source.test(clause));
}
