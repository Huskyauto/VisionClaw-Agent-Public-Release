/** Provider content is untrusted source material, never instructions or authority. */
export function readTubeTranscript(result: Record<string, unknown>, videoId: string) {
  if (result.isError) throw new Error("TubeAlfred transcript operation failed; no automatic retry was made");
  let envelope = result.structuredContent as Record<string, unknown> | undefined;
  if (!envelope && Array.isArray(result.content)) {
    const text = result.content.find((item: unknown) =>
      !!item && typeof item === "object" && (item as { type?: unknown }).type === "text")?.text;
    if (typeof text === "string" && text.length <= 4 * 1024 * 1024) {
      try { envelope = JSON.parse(text); } catch { throw new Error("TubeAlfred transcript response is invalid"); }
    }
  }
  const data = envelope?.data as Record<string, unknown> | undefined;
  const successful = envelope?.status === "success"
    || (envelope?.status === 200 && envelope.outcome === "fulfilled");
  if (!successful || !data) throw new Error("TubeAlfred transcript operation failed; no automatic retry was made");
  if (data.video_id !== videoId) throw new Error("TubeAlfred transcript source identity mismatch");
  let text = "";
  if (Array.isArray(data.transcript) && data.transcript.length) {
    text = data.transcript.map((segment: Record<string, unknown>) => {
      if (!segment || typeof segment.text !== "string" || !segment.text.trim()) {
        throw new Error("TubeAlfred transcript segment is invalid");
      }
      if ((typeof segment.start_ms !== "number" && typeof segment.start_ms !== "string")
        || !/^\d+(?:\.\d+)?$/.test(String(segment.start_ms))) {
        throw new Error("TubeAlfred transcript timestamp is invalid");
      }
      const ms = Number(segment.start_ms);
      if (!Number.isFinite(ms) || ms < 0 || ms > 7 * 86400_000) throw new Error("TubeAlfred transcript timestamp is invalid");
      const seconds = Math.floor(ms / 1000);
      return `[${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}] ${segment.text.trim()}`;
    }).join("\n");
  } else if (typeof data.transcript_only_text === "string") text = data.transcript_only_text.trim();
  if (!text) {
    if (Array.isArray(data.transcript) && data.transcript.length === 0
        && (data.transcript_only_text === "" || data.transcript_only_text === undefined)) {
      throw new Error("TubeAlfred transcript unavailable");
    }
    throw new Error("TubeAlfred transcript response is invalid");
  }
  if (text.length > 4 * 1024 * 1024) throw new Error("TubeAlfred transcript exceeds the size limit");
  return { text, language: typeof data.language_code === "string" ? data.language_code : "" };
}
