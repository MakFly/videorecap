import { loadSettings } from "../config.ts";
import { log } from "../logger.ts";
import { type Deps, type Patch, realDeps, runJob } from "../pipeline/run.ts";
import { type Job, listJobs, readJob, saveJob } from "./store.ts";

/** One job at a time (one GPU), in arrival order. State lives in each job.json. */
export class Queue {
  private waiting: string[] = [];
  private current: string | null = null;
  private abort: AbortController | null = null;
  private idle: Promise<void> = Promise.resolve();

  constructor(private deps: Deps = realDeps) {}

  /** After a restart nothing is running: mark what was in flight as interrupted. */
  async recover(): Promise<void> {
    for (const job of await listJobs()) {
      if (job.status === "running" || job.status === "queued") {
        log.warn(
          { job: job.id, title: job.title, step: job.step },
          "traitement interrompu par un arrêt",
        );
        await saveJob({ ...job, status: "interrupted", progress: null });
      }
    }
  }

  isBusy(id: string): boolean {
    return this.current === id || this.waiting.includes(id);
  }

  async enqueue(job: Job): Promise<void> {
    await saveJob({ ...job, status: "queued", error: null, progress: null });
    this.waiting.push(job.id);
    log.info(
      {
        job: job.id,
        title: job.title,
        type: job.type,
        images: job.images,
        waiting: this.waiting.length,
      },
      "traitement en file",
    );
    if (this.current === null) this.idle = this.pump();
  }

  /** Stops a job: a waiting one leaves the queue, the running one has its process or request killed. */
  async stop(id: string): Promise<boolean> {
    if (this.current === id) {
      this.abort?.abort();
      return true;
    }
    const at = this.waiting.indexOf(id);
    if (at < 0) return false;
    this.waiting.splice(at, 1);
    const job = await readJob(id);
    if (job) await saveJob({ ...job, status: "stopped", progress: null });
    log.info({ job: id }, "traitement retiré de la file");
    return true;
  }

  /** Resolves when the queue is empty (tests and the CLI wait on it). */
  drained(): Promise<void> {
    return this.idle;
  }

  private async pump(): Promise<void> {
    for (let id = this.waiting.shift(); id; id = this.waiting.shift()) {
      this.current = id;
      this.abort = new AbortController();
      const { signal } = this.abort;
      let job = await readJob(id);
      if (!job) continue;
      job = { ...job, status: "running" };
      await saveJob(job);
      const started = performance.now();
      log.info({ job: id, title: job.title }, "traitement démarré");
      let writes = Promise.resolve();
      const update = (patch: Patch) => {
        job = { ...(job as Job), ...patch };
        const snapshot = job;
        writes = writes.then(() => saveJob(snapshot));
        return writes;
      };
      try {
        await runJob(job, await loadSettings(), update, this.deps, signal);
        await update({});
        await writes;
        await saveJob({ ...job, status: "done", step: null, progress: null });
        log.info(
          { job: id, s: Math.round((performance.now() - started) / 1000) },
          "traitement fini",
        );
      } catch (error) {
        await writes;
        if (signal.aborted) {
          log.info({ job: id, step: job.step }, "traitement arrêté");
          await saveJob({ ...job, status: "stopped", progress: null, error: null });
          continue;
        }
        log.error(
          { job: id, step: job.step, reason: (error as Error).message },
          "traitement en échec",
        );
        await saveJob({
          ...job,
          status: "failed",
          progress: null,
          error: (error as Error).message,
        });
      }
    }
    this.current = null;
    this.abort = null;
  }
}
