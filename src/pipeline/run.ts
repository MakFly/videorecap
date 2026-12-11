import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Settings } from "../config.ts";
import { type Engine, makeEngine } from "../engines/index.ts";
import { writeAtomic } from "../files.ts";
import { isStepDone, type Job, jobDir, type StepName, stepOutput, stepsOf } from "../jobs/store.ts";
import { log } from "../logger.ts";
import { findType, notesPrompt, systemPrompt, visionPrompt } from "../prompts.ts";
import { chunkChars, splitLines } from "./chunks.ts";
import { downloadUrl, extractFrames, type Frame, parseReadings } from "./media.ts";
import { formatStamp, snapStamps, transcriptStamps } from "./timestamps.ts";
import { transcribe, type WhisperEvent } from "./whisper.ts";

/** Side effects the pipeline needs; tests swap them for fakes. */
export interface Deps {
  download: typeof downloadUrl;
  transcribe: typeof transcribe;
  extractFrames: typeof extractFrames;
  engine: (settings: Settings, purpose: "text" | "vision") => Engine;
}

export const realDeps: Deps = {
  download: downloadUrl,
  transcribe,
  extractFrames,
  engine: makeEngine,
};

export type Patch = Partial<Pick<Job, "title" | "step" | "progress" | "device" | "language">>;

const VISION_BATCH = 6;

function sourcePath(job: Job): string {
  const file = stepOutput(job.id, "source");
  if (!file) throw new Error("source absente");
  return join(jobDir(job.id), file);
}

function sourceLabel(job: Job): string {
  return job.source.kind === "url" ? `${job.title} (${job.source.url})` : job.title;
}

async function runStep(
  step: StepName,
  job: Job,
  settings: Settings,
  deps: Deps,
  update: (patch: Patch) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  const dir = jobDir(job.id);
  switch (step) {
    case "source": {
      if (job.source.kind !== "url") throw new Error("fichier source absent");
      const title = await deps.download(job.source.url, dir, job.images, signal);
      await update({ title });
      return;
    }
    case "transcript": {
      let duration = 0;
      let last = 0;
      await deps.transcribe(
        sourcePath(job),
        join(dir, "transcript.txt"),
        settings.whisperModel,
        job.hint ?? "",
        (e: WhisperEvent) => {
          if (e.event === "start") {
            duration = e.duration;
            log.info(
              { job: job.id, device: e.device, model: e.model, audioS: Math.round(e.duration) },
              "transcription",
            );
            void update({ device: `${e.device} (${e.model})` });
          } else if (e.event === "progress" && duration > 0 && Date.now() - last > 1000) {
            last = Date.now();
            void update({ progress: Math.min(1, e.t / duration) });
          } else if (e.event === "done") {
            void update({ language: e.language });
          }
        },
        signal,
      );
      return;
    }
    case "frames": {
      await deps.extractFrames(sourcePath(job), dir, signal);
      return;
    }
    case "vision": {
      const frames = JSON.parse(readFileSync(join(dir, "frames", "index.json"), "utf8")) as Frame[];
      const engine = deps.engine(settings, "vision");
      const readings: { t: number; file: string; text: string }[] = [];
      for (let i = 0; i < frames.length; i += VISION_BATCH) {
        const batch = frames.slice(i, i + VISION_BATCH);
        const answer = await engine.complete({
          system: visionPrompt(),
          text: `Images, dans l'ordre : ${batch.map((f) => formatStamp(f.t)).join(" ")}`,
          images: batch.map((f) => ({
            mediaType: "image/jpeg" as const,
            data: readFileSync(join(dir, "frames", f.file)).toString("base64"),
          })),
          signal,
        });
        readings.push(...parseReadings(answer, batch));
        await update({ progress: Math.min(1, (i + batch.length) / frames.length) });
      }
      await writeAtomic(join(dir, "frames.json"), JSON.stringify(readings));
      return;
    }
    case "report": {
      const type = findType(job.type);
      if (!type) throw new Error(`type de compte rendu inconnu : ${job.type}`);
      const engine = deps.engine(settings, "text");
      const transcript = readFileSync(join(dir, "transcript.txt"), "utf8");
      const screen = existsSync(join(dir, "frames.json"))
        ? (
            JSON.parse(readFileSync(join(dir, "frames.json"), "utf8")) as {
              t: number;
              text: string;
            }[]
          )
            .map((r) => `${formatStamp(r.t)} (écran) ${r.text}`)
            .join("\n")
        : "";
      let body = transcript;
      const max = engine.contextTokens
        ? chunkChars(engine.contextTokens)
        : Number.POSITIVE_INFINITY;
      if (transcript.length + screen.length > max) {
        // Too long for one request on this engine: notes per chunk, each kept on disk for resume.
        mkdirSync(join(dir, "notes"), { recursive: true });
        const chunks = splitLines(transcript, max);
        const notes: string[] = [];
        for (const [i, chunk] of chunks.entries()) {
          const path = join(dir, "notes", `${String(i + 1).padStart(2, "0")}.md`);
          if (!existsSync(path)) {
            const out = await engine.complete({
              system: notesPrompt(settings.language),
              text: chunk,
              signal,
            });
            await writeAtomic(path, out);
          }
          notes.push(readFileSync(path, "utf8"));
          await update({ progress: (i + 1) / (chunks.length + 1) });
        }
        body = `Notes horodatées, morceau par morceau :\n\n${notes.join("\n\n")}`;
      }
      const answer = await engine.complete({
        system: `${systemPrompt(settings.language)}\n\n${type.body}`,
        text: [
          `Source : ${sourceLabel(job)}`,
          `Transcription :\n${body}`,
          screen && `Lectures d'écran :\n${screen}`,
        ]
          .filter(Boolean)
          .join("\n\n"),
        signal,
      });
      const report = snapStamps(
        answer.replace(/^```(?:markdown)?\n([\s\S]*)\n```$/, "$1"),
        transcriptStamps(transcript),
      );
      await writeAtomic(join(dir, "report.md"), `${report.trim()}\n`);
      return;
    }
  }
}

/** Wraps the engine so each call logs its size and duration (never its content). */
function loggedEngine(deps: Deps, jobId: string): Deps["engine"] {
  return (settings, purpose) => {
    const engine = deps.engine(settings, purpose);
    return {
      ...engine,
      async complete(input) {
        const started = performance.now();
        const out = await engine.complete(input);
        log.info(
          {
            job: jobId,
            engine: engine.label,
            purpose,
            inChars: input.text.length,
            images: input.images?.length ?? 0,
            outChars: out.length,
            s: Math.round((performance.now() - started) / 1000),
          },
          "appel moteur",
        );
        return out;
      },
    };
  };
}

/** Runs every step whose output file is missing, in order. Throws on the first failure. */
export async function runJob(
  job: Job,
  settings: Settings,
  update: (patch: Patch) => Promise<void>,
  deps: Deps = realDeps,
  signal?: AbortSignal,
): Promise<void> {
  let current = job;
  const track = async (patch: Patch) => {
    current = { ...current, ...patch };
    await update(patch);
  };
  for (const step of stepsOf(job)) {
    signal?.throwIfAborted();
    if (isStepDone(job.id, step)) {
      log.debug({ job: job.id, step }, "étape déjà faite, sautée");
      continue;
    }
    await track({ step, progress: null });
    const started = performance.now();
    log.info({ job: job.id, step }, "étape démarrée");
    await runStep(
      step,
      current,
      settings,
      { ...deps, engine: loggedEngine(deps, job.id) },
      track,
      signal,
    );
    log.info(
      { job: job.id, step, s: Math.round((performance.now() - started) / 1000) },
      "étape finie",
    );
  }
  await track({ step: null, progress: null });
}
