import { beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CompleteInput, Engine } from "../src/engines/index.ts";
import { Queue } from "../src/jobs/queue.ts";
import { createJob, jobDir, readJob } from "../src/jobs/store.ts";
import { MAX_FRAMES, parseReadings } from "../src/pipeline/media.ts";
import type { Deps } from "../src/pipeline/run.ts";
import { NoSpeechError } from "../src/pipeline/whisper.ts";

const TRANSCRIPT = "[00:00] bonjour\n[00:05] on parle de PRM\n[31:29] deux branches\n";

interface Calls {
  download: number;
  transcribe: number;
  hints: string[];
  frames: number;
  prompts: CompleteInput[];
}

function fakeDeps(
  calls: Calls,
  answer: (input: CompleteInput) => string,
  contextTokens: number | null = null,
): Deps {
  const engine: Engine = {
    label: "faux moteur",
    contextTokens,
    async complete(input) {
      calls.prompts.push(input);
      return answer(input);
    },
  };
  return {
    async download(_url, dir) {
      calls.download++;
      writeFileSync(join(dir, "source.mp4"), "video");
      return "Titre de la vidéo";
    },
    async transcribe(_media, out, _model, hint, onEvent) {
      calls.transcribe++;
      calls.hints.push(hint);
      onEvent({ event: "start", device: "cuda", model: "large-v3", duration: 1900 });
      writeFileSync(out, TRANSCRIPT);
      onEvent({ event: "done", language: "fr", segments: 3 });
    },
    async extractFrames(_source, dir) {
      calls.frames++;
      mkdirSync(join(dir, "frames"), { recursive: true });
      const frames = [{ t: 5, file: "t00005.jpg" }];
      writeFileSync(join(dir, "frames", "t00005.jpg"), "jpg");
      writeFileSync(join(dir, "frames", "index.json"), JSON.stringify(frames));
      return frames;
    },
    engine: () => engine,
  };
}

const newCalls = (): Calls => ({
  download: 0,
  transcribe: 0,
  hints: [],
  frames: 0,
  prompts: [],
});

beforeEach(() => {
  process.env.VIDEORECAP_DATA = mkdtempSync(join(tmpdir(), "videorecap-"));
});

async function run(deps: Deps, images = false, hint?: string) {
  const job = await createJob({
    title: "https://example.com/v",
    source: { kind: "url", url: "https://example.com/v" },
    type: "reunion",
    images,
    hint,
  });
  const queue = new Queue(deps);
  await queue.enqueue(job);
  await queue.drained();
  return (await readJob(job.id)) ?? job;
}

test("a URL job runs every step and writes a report with snapped stamps", async () => {
  const calls = newCalls();
  const job = await run(fakeDeps(calls, () => "# Titre\n\n- [31:31] deux branches"));
  expect(job.status).toBe("done");
  expect(job.title).toBe("Titre de la vidéo");
  expect(job.language).toBe("fr");
  expect(readFileSync(join(jobDir(job.id), "report.md"), "utf8")).toContain(
    "[31:29] deux branches",
  );
  const prompt = calls.prompts[0] as CompleteInput;
  expect(prompt.system).toContain("## Décisions");
  expect(prompt.text).toContain("Source : Titre de la vidéo (https://example.com/v)");
});

test("the job's proper nouns reach Whisper; a job without them sends an empty hint", async () => {
  const calls = newCalls();
  await run(
    fakeDeps(calls, () => "# CR"),
    false,
    "Kévin, Bun",
  );
  await run(fakeDeps(calls, () => "# CR"));
  expect(calls.hints).toEqual(["Kévin, Bun", ""]);
});

test("a transcript job runs only the report step, on the given transcript", async () => {
  const calls = newCalls();
  const job = await createJob({
    title: "cours",
    source: { kind: "transcript", filename: "cours.txt" },
    type: "cours",
    images: false,
  });
  writeFileSync(join(jobDir(job.id), "transcript.txt"), TRANSCRIPT);
  const queue = new Queue(fakeDeps(calls, () => "# CR\n\n- [31:31] deux branches"));
  await queue.enqueue(job);
  await queue.drained();
  expect((await readJob(job.id))?.status).toBe("done");
  expect(calls.download + calls.transcribe).toBe(0);
  expect(readFileSync(join(jobDir(job.id), "report.md"), "utf8")).toContain("[31:29]");
});

test("a failed report resumes without downloading or transcribing again (SC-005)", async () => {
  const calls = newCalls();
  let fail = true;
  const deps = fakeDeps(calls, () => {
    if (fail) throw new Error("moteur injoignable");
    return "# ok";
  });
  const failed = await run(deps);
  expect(failed.status).toBe("failed");
  expect(failed.error).toBe("moteur injoignable");
  const transcript = readFileSync(join(jobDir(failed.id), "transcript.txt"));

  fail = false;
  const queue = new Queue(deps);
  await queue.enqueue(failed);
  await queue.drained();
  expect((await readJob(failed.id))?.status).toBe("done");
  expect(calls.download).toBe(1);
  expect(calls.transcribe).toBe(1);
  expect(readFileSync(join(jobDir(failed.id), "transcript.txt"))).toEqual(transcript);
});

test("a transcript larger than the local context goes through notes, kept on disk", async () => {
  const calls = newCalls();
  const job = await run(
    fakeDeps(calls, (i) => (i.system.includes("notes") ? "- [00:00] note" : "# CR"), 10),
  );
  expect(job.status).toBe("done");
  expect(existsSync(join(jobDir(job.id), "notes", "01.md"))).toBe(true);
  const last = calls.prompts.at(-1) as CompleteInput;
  expect(last.text).toContain("Notes horodatées");
});

test("with images, screen readings reach the writer", async () => {
  const calls = newCalls();
  const job = await run(
    fakeDeps(calls, (i) => (i.images?.length ? "[00:05] PRM 800k" : "# CR")),
    true,
  );
  expect(job.status).toBe("done");
  expect(calls.frames).toBe(1);
  expect((calls.prompts.at(-1) as CompleteInput).text).toContain("[00:05] (écran) PRM 800k");
});

test("no speech fails the job with a clear message and no engine call", async () => {
  const calls = newCalls();
  const deps = fakeDeps(calls, () => "# CR");
  deps.transcribe = async () => {
    throw new NoSpeechError("aucune parole détectée");
  };
  const job = await run(deps);
  expect(job.status).toBe("failed");
  expect(job.error).toBe("aucune parole détectée");
  expect(calls.prompts).toHaveLength(0);
});

test("vision answers keep only known stamps and drop VIDE", () => {
  const frames = [
    { t: 5, file: "t00005.jpg" },
    { t: 65, file: "t00065.jpg" },
  ];
  expect(parseReadings("[00:05] Slide 1\n[01:05] VIDE\n[09:09] inventé", frames)).toEqual([
    { t: 5, file: "t00005.jpg", text: "Slide 1" },
  ]);
  expect(MAX_FRAMES).toBe(60);
});

test("a restart marks in-flight jobs as interrupted", async () => {
  const job = await createJob({
    title: "x",
    source: { kind: "url", url: "https://e.x" },
    type: "generique",
    images: false,
  });
  await new Queue().recover();
  expect((await readJob(job.id))?.status).toBe("interrupted");
});

test("stop kills the running step and marks the job stopped, without a report", async () => {
  const calls = newCalls();
  const deps = fakeDeps(calls, () => "# CR");
  let started: () => void = () => {};
  const running = new Promise<void>((r) => {
    started = r;
  });
  deps.transcribe = (_media, _out, _model, _hint, _onEvent, signal) =>
    new Promise((_resolve, reject) => {
      started();
      signal?.addEventListener("abort", () => reject(signal.reason));
    });
  const job = await createJob({
    title: "x",
    source: { kind: "url", url: "https://example.com/v" },
    type: "generique",
    images: false,
  });
  const queue = new Queue(deps);
  await queue.enqueue(job);
  await running;
  expect(await queue.stop(job.id)).toBe(true);
  await queue.drained();
  const after = await readJob(job.id);
  expect(after?.status).toBe("stopped");
  expect(after?.error).toBeNull();
  expect(existsSync(join(jobDir(job.id), "report.md"))).toBe(false);
  expect(queue.isBusy(job.id)).toBe(false);
});

test("stop takes a waiting job out of the queue; an idle job has nothing to stop", async () => {
  const calls = newCalls();
  const deps = fakeDeps(calls, () => "# CR");
  deps.download = () => new Promise<string>(() => {});
  const make = () =>
    createJob({
      title: "x",
      source: { kind: "url", url: "https://example.com/v" },
      type: "generique",
      images: false,
    });
  const first = await make();
  const second = await make();
  const queue = new Queue(deps);
  await queue.enqueue(first);
  await queue.enqueue(second);
  expect(await queue.stop(second.id)).toBe(true);
  expect((await readJob(second.id))?.status).toBe("stopped");
  expect(queue.isBusy(second.id)).toBe(false);
  expect(await queue.stop(second.id)).toBe(false);
});
