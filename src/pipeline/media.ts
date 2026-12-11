import { mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { extname, join } from "node:path";
import { writeAtomic } from "../files.ts";
import { formatStamp } from "./timestamps.ts";

export const MAX_FRAMES = 60;

export interface Frame {
  t: number;
  file: string;
}

async function run(cmd: string[], what: string, signal?: AbortSignal): Promise<string> {
  const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe", signal });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  signal?.throwIfAborted();
  if (code !== 0) throw new Error(`${what} : ${err.trim().split("\n").slice(-3).join(" ")}`);
  return out + err;
}

/** Downloads into dl/ first so yt-dlp's partial and per-stream files never look like a finished source. */
export async function downloadUrl(
  url: string,
  dir: string,
  withVideo: boolean,
  signal?: AbortSignal,
): Promise<string> {
  const dl = join(dir, "dl");
  rmSync(dl, { recursive: true, force: true });
  mkdirSync(dl, { recursive: true });
  const format = withVideo ? "bv*[height<=1080]+ba/b[height<=1080]/b" : "bestaudio/b";
  const out = await run(
    [
      "yt-dlp",
      "-q",
      "--no-warnings",
      "--no-playlist",
      "--no-simulate",
      "--print",
      "title",
      "-f",
      format,
      ...(withVideo ? ["--merge-output-format", "mp4"] : []),
      "-o",
      join(dl, "media.%(ext)s"),
      "--",
      url,
    ],
    "téléchargement",
    signal,
  );
  const file = readdirSync(dl).find((f) => f.startsWith("media.") && !f.endsWith(".part"));
  if (!file) throw new Error("téléchargement : aucun fichier produit");
  renameSync(join(dl, file), join(dir, `source${extname(file)}`));
  rmSync(dl, { recursive: true, force: true });
  return out.split("\n")[0]?.trim() || url;
}

/** Images where the picture changes (plus the first one), capped by keeping an even sample. */
export async function extractFrames(
  source: string,
  dir: string,
  signal?: AbortSignal,
): Promise<Frame[]> {
  const framesDir = join(dir, "frames");
  rmSync(framesDir, { recursive: true, force: true });
  mkdirSync(framesDir, { recursive: true });
  const log = await run(
    [
      "ffmpeg",
      "-hide_banner",
      "-i",
      source,
      "-vf",
      "select='eq(n\\,0)+gt(scene\\,0.05)',showinfo,scale='min(1280\\,iw)':-2",
      "-fps_mode",
      "vfr",
      "-q:v",
      "4",
      join(framesDir, "raw%05d.jpg"),
    ],
    "extraction des images",
    signal,
  );
  const times = [...log.matchAll(/pts_time:\s*([\d.]+)/g)].map((m) => Number(m[1]));
  const raw = readdirSync(framesDir)
    .filter((f) => f.startsWith("raw"))
    .sort();
  let frames: Frame[] = [];
  const seen = new Set<number>();
  raw.forEach((file, i) => {
    const t = Math.floor(times[i] ?? 0);
    if (seen.has(t)) {
      rmSync(join(framesDir, file));
      return;
    }
    seen.add(t);
    const name = `t${String(t).padStart(5, "0")}.jpg`;
    renameSync(join(framesDir, file), join(framesDir, name));
    frames.push({ t, file: name });
  });
  if (frames.length > MAX_FRAMES) {
    const keep = new Set(
      Array.from({ length: MAX_FRAMES }, (_, i) =>
        Math.round((i * (frames.length - 1)) / (MAX_FRAMES - 1)),
      ),
    );
    for (const [i, f] of frames.entries()) if (!keep.has(i)) rmSync(join(framesDir, f.file));
    frames = frames.filter((_, i) => keep.has(i));
  }
  await writeAtomic(join(framesDir, "index.json"), JSON.stringify(frames));
  return frames;
}

/** Parses "[mm:ss] text" answer lines from the vision prompt; VIDE lines are dropped. */
export function parseReadings(
  answer: string,
  frames: Frame[],
): { t: number; file: string; text: string }[] {
  const byStamp = new Map(frames.map((f) => [formatStamp(f.t), f]));
  const out: { t: number; file: string; text: string }[] = [];
  for (const m of answer.matchAll(/^\s*(\[\d+:\d{2}\])\s*(.+)$/gm)) {
    const frame = byStamp.get(m[1] as string);
    const text = (m[2] as string).trim();
    if (frame && text && text !== "VIDE") out.push({ ...frame, text });
  }
  return out;
}
