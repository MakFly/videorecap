import { join } from "node:path";
import { ROOT } from "../config.ts";

export type WhisperEvent =
  | { event: "start"; device: string; model: string; duration: number }
  | { event: "progress"; t: number }
  | { event: "done"; language: string; segments: number }
  | { event: "probe"; device: string };

export class NoSpeechError extends Error {}

export function venvPython(): string {
  return process.env.VIDEORECAP_VENV
    ? join(process.env.VIDEORECAP_VENV, "bin", "python")
    : join(ROOT, ".venv", "bin", "python");
}

function workerCmd(args: string[]): string[] {
  return [
    join(ROOT, "scripts", "whisper-env.sh"),
    venvPython(),
    "-I",
    join(ROOT, "worker", "transcribe.py"),
    ...args,
  ];
}

export async function transcribe(
  media: string,
  out: string,
  model: string,
  hint: string,
  onEvent: (e: WhisperEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  // Empty language: Whisper detects it.
  const proc = Bun.spawn(workerCmd([media, out, model, "", hint]), {
    stdout: "pipe",
    stderr: "pipe",
    signal,
  });
  const stderr = new Response(proc.stderr).text();
  let buffer = "";
  for await (const chunk of proc.stdout.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) if (line.trim()) onEvent(JSON.parse(line) as WhisperEvent);
  }
  const code = await proc.exited;
  signal?.throwIfAborted();
  if (code === 3) throw new NoSpeechError("aucune parole détectée");
  if (code !== 0) {
    const tail = (await stderr).trim().split("\n").slice(-3).join(" ");
    throw new Error(`transcription : ${tail || `code ${code}`}`);
  }
}

export async function probeDevice(): Promise<string> {
  const proc = Bun.spawn(workerCmd(["--probe"]), { stdout: "pipe", stderr: "pipe" });
  const out = await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) throw new Error("worker Python introuvable ou cassé");
  return (JSON.parse(out) as { device: string }).device;
}
