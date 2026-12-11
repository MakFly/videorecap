/** About 3.5 characters per token for French and English text. */
const CHARS_PER_TOKEN = 3.5;

/** Max transcript characters one request may carry: half the context, the rest for prompt and answer. */
export function chunkChars(contextTokens: number): number {
  return Math.floor(contextTokens * 0.5 * CHARS_PER_TOKEN);
}

/** Splits on line boundaries; a single line longer than the limit becomes its own chunk. */
export function splitLines(text: string, maxChars: number): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    if (current && current.length + line.length + 1 > maxChars) {
      chunks.push(current);
      current = "";
    }
    current += `${line}\n`;
  }
  if (current) chunks.push(current);
  return chunks;
}
