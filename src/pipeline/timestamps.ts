const STAMP = /\[(\d+):(\d{2})\]/g;

export function formatStamp(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `[${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}]`;
}

/** Seconds of every line-leading [mm:ss] stamp in a transcript, sorted and unique. */
export function transcriptStamps(transcript: string): number[] {
  const out = new Set<number>();
  for (const m of transcript.matchAll(/^\[(\d+):(\d{2})\]/gm)) {
    out.add(Number(m[1]) * 60 + Number(m[2]));
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * Models sometimes round a stamp ([31:31] for [31:29]). Each stamp that is not a
 * transcript line moves to the closest earlier line (the first one if none).
 */
export function snapStamps(text: string, known: number[]): string {
  if (known.length === 0) return text;
  const set = new Set(known);
  return text.replace(STAMP, (_all, m: string, s: string) => {
    const t = Number(m) * 60 + Number(s);
    if (set.has(t)) return formatStamp(t);
    let best = known[0] as number;
    for (const k of known) if (k <= t) best = k;
    return formatStamp(best);
  });
}
