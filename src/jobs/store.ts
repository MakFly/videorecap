import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { dataDir } from "../config.ts";
import { writeAtomic } from "../files.ts";

export type StepName = "source" | "transcript" | "frames" | "vision" | "report";
export type JobStatus = "queued" | "running" | "done" | "failed" | "interrupted" | "stopped";
export type StepState = "pending" | "running" | "done" | "failed";

export type JobSource =
  | { kind: "url"; url: string }
  | { kind: "file"; filename: string }
  /** A ready "[mm:ss] text" transcript: only the report step runs. */
  | { kind: "transcript"; filename: string };

export interface Job {
  id: string;
  createdAt: string;
  title: string;
  source: JobSource;
  type: string;
  images: boolean;
  /** Proper nouns given to Whisper as initial prompt; absent in jobs made before it existed. */
  hint?: string;
  status: JobStatus;
  step: StepName | null;
  /** 0 to 1 for the running step when known. */
  progress: number | null;
  error: string | null;
  device: string | null;
  language: string | null;
}

export interface JobView extends Job {
  steps: { name: StepName; state: StepState }[];
  sizeBytes: number;
}

export function jobDir(id: string): string {
  return join(dataDir(), "jobs", id);
}

export function stepsOf(job: Pick<Job, "images" | "source">): StepName[] {
  if (job.source.kind === "transcript") return ["report"];
  return job.images
    ? ["source", "transcript", "frames", "vision", "report"]
    : ["source", "transcript", "report"];
}

/** The file whose presence means the step finished. */
export function stepOutput(id: string, step: StepName): string | null {
  const dir = jobDir(id);
  switch (step) {
    case "source":
      return readdirSync(dir).find((f) => f.startsWith("source.") && !f.endsWith(".part")) ?? null;
    case "transcript":
      return "transcript.txt";
    case "frames":
      return "frames/index.json";
    case "vision":
      return "frames.json";
    case "report":
      return "report.md";
  }
}

export function isStepDone(id: string, step: StepName): boolean {
  const out = stepOutput(id, step);
  return out !== null && existsSync(join(jobDir(id), out));
}

function newId(): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  return `${stamp}-${crypto.randomUUID().slice(0, 4)}`;
}

export async function createJob(
  fields: Pick<Job, "title" | "source" | "type" | "images" | "hint">,
) {
  const job: Job = {
    id: newId(),
    createdAt: new Date().toISOString(),
    status: "queued",
    step: null,
    progress: null,
    error: null,
    device: null,
    language: null,
    ...fields,
  };
  await saveJob(job);
  return job;
}

export async function saveJob(job: Job): Promise<void> {
  await writeAtomic(join(jobDir(job.id), "job.json"), JSON.stringify(job, null, 2));
}

export async function readJob(id: string): Promise<Job | null> {
  if (!/^[\w-]+$/.test(id)) return null;
  // readFileSync reads to the end; a BunFile keeps the size exists() saw, so a job.json
  // replaced in between (queue writes) came back cut short.
  const path = join(jobDir(id), "job.json");
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Job) : null;
}

export async function listJobs(): Promise<Job[]> {
  const ids = readdirSync(join(dataDir(), "jobs"));
  const jobs = await Promise.all(ids.map(readJob));
  return jobs
    .filter((j): j is Job => j !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function sizeOf(path: string): number {
  const st = statSync(path);
  if (!st.isDirectory()) return st.size;
  return readdirSync(path).reduce((sum, f) => sum + sizeOf(join(path, f)), 0);
}

export function viewJob(job: Job): JobView {
  const steps = stepsOf(job).map((name) => {
    let state: StepState = isStepDone(job.id, name) ? "done" : "pending";
    if (state === "pending" && job.step === name) {
      state = job.status === "running" ? "running" : job.status === "failed" ? "failed" : state;
    }
    return { name, state };
  });
  return { ...job, steps, sizeBytes: sizeOf(jobDir(job.id)) };
}

export function deleteJob(id: string): void {
  rmSync(jobDir(id), { recursive: true, force: true });
}
