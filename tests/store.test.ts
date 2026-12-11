import { beforeEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createJob,
  deleteJob,
  jobDir,
  listJobs,
  readJob,
  saveJob,
  viewJob,
} from "../src/jobs/store.ts";

beforeEach(() => {
  process.env.VIDEORECAP_DATA = mkdtempSync(join(tmpdir(), "videorecap-"));
});

test("a job is written, listed, viewed with its steps, then deleted", async () => {
  const job = await createJob({
    title: "t",
    source: { kind: "url", url: "https://example.com/v" },
    type: "generique",
    images: false,
  });
  writeFileSync(join(jobDir(job.id), "source.m4a"), "x");
  writeFileSync(join(jobDir(job.id), "transcript.txt.part"), "half");
  const view = viewJob((await readJob(job.id)) ?? job);
  expect(view.steps.map((s) => `${s.name}:${s.state}`)).toEqual([
    "source:done",
    "transcript:pending",
    "report:pending",
  ]);
  expect((await listJobs()).map((j) => j.id)).toEqual([job.id]);
  deleteJob(job.id);
  expect(await readJob(job.id)).toBeNull();
});

test("an id with a path separator is refused", async () => {
  expect(await readJob("../etc")).toBeNull();
});

test("a job.json replaced by a longer one while being read comes back whole", async () => {
  const job = await createJob({
    title: "t",
    source: { kind: "url", url: "https://example.com/v" },
    type: "generique",
    images: false,
  });
  // The old read stat'ed the file in exists(), then read that many bytes of the new file.
  for (let i = 0; i < 200; i++) {
    const read = readJob(job.id);
    await saveJob({ ...job, status: i % 2 ? "queued" : "running" });
    expect(await read).not.toBeNull();
  }
});
