import { beforeEach, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { guard, handleApi } from "../src/api.ts";
import { Queue } from "../src/jobs/queue.ts";
import { jobDir } from "../src/jobs/store.ts";
import type { Deps } from "../src/pipeline/run.ts";

const PORT = 4317;
const base = `http://127.0.0.1:${PORT}`;
const idle: Deps = {
  download: async () => new Promise<string>(() => {}),
  transcribe: async () => {},
  extractFrames: async () => [],
  engine: () => ({ label: "x", contextTokens: null, complete: async () => "# ok" }),
};

function req(path: string, init: RequestInit = {}, headers: Record<string, string> = {}) {
  return new Request(`${base}${path}`, {
    ...init,
    headers: { host: `127.0.0.1:${PORT}`, ...headers },
  });
}

beforeEach(() => {
  process.env.VIDEORECAP_DATA = mkdtempSync(join(tmpdir(), "videorecap-"));
  process.env.ANTHROPIC_API_KEY = "test-not-a-real-key";
});

test("a foreign Origin, a foreign Host or a cross-site fetch gets 403 (SC-006)", () => {
  expect(guard(req("/api/jobs", {}, { origin: "https://evil.example" }), PORT)?.status).toBe(403);
  expect(guard(req("/api/jobs", {}, { host: "evil.example:4317" }), PORT)?.status).toBe(403);
  expect(guard(req("/api/jobs", {}, { "sec-fetch-site": "cross-site" }), PORT)?.status).toBe(403);
  expect(guard(req("/api/jobs", {}, { origin: base }), PORT)).toBeNull();
  expect(guard(req("/api/jobs", {}, { host: `localhost:${PORT}` }), PORT)).toBeNull();
});

test("a URL that is not http(s) or starts with a dash is refused", async () => {
  for (const url of ["-o /etc/passwd", "file:///etc/passwd", "javascript:alert(1)"]) {
    const res = await handleApi(
      req(
        "/api/jobs",
        { method: "POST", body: JSON.stringify({ url }) },
        { "content-type": "application/json" },
      ),
      new Queue(idle),
    );
    expect(res.status).toBe(400);
  }
});

test("an unknown type is refused before any work", async () => {
  const res = await handleApi(
    req(
      "/api/jobs",
      { method: "POST", body: JSON.stringify({ url: "https://example.com/v", type: "nope" }) },
      { "content-type": "application/json" },
    ),
    new Queue(idle),
  );
  expect(res.status).toBe(400);
  expect(((await res.json()) as { error: string }).error).toContain("nope");
});

test("an uploaded file streams to source.<ext> and the job is listed", async () => {
  const queue = new Queue(idle);
  const res = await handleApi(
    req("/api/jobs?filename=Ma%20r%C3%A9union.MP4&type=reunion", {
      method: "POST",
      body: "video-bytes",
    }),
    queue,
  );
  expect(res.status).toBe(201);
  const { id } = (await res.json()) as { id: string };
  expect(await Bun.file(join(jobDir(id), "source.mp4")).text()).toBe("video-bytes");
  const list = (await (await handleApi(req("/api/jobs"), queue)).json()) as {
    id: string;
    title: string;
  }[];
  expect(list[0]?.title).toBe("Ma réunion");
});

test("an uploaded .txt becomes the transcript and keeps only the report step", async () => {
  const queue = new Queue(idle);
  const res = await handleApi(
    req("/api/jobs?filename=cours.txt&images=1", { method: "POST", body: "[00:00] bonjour\n" }),
    queue,
  );
  expect(res.status).toBe(201);
  const { id } = (await res.json()) as { id: string };
  expect(await Bun.file(join(jobDir(id), "transcript.txt")).text()).toBe("[00:00] bonjour\n");
  const job = (await (await handleApi(req(`/api/jobs/${id}`), queue)).json()) as {
    images: boolean;
    steps: { name: string }[];
  };
  expect(job.images).toBe(false);
  expect(job.steps.map((s) => s.name)).toEqual(["report"]);
});

test("an empty .txt is refused", async () => {
  const res = await handleApi(
    req("/api/jobs?filename=vide.txt", { method: "POST", body: " \n " }),
    new Queue(idle),
  );
  expect(res.status).toBe(400);
  expect(((await res.json()) as { error: string }).error).toBe("transcription vide");
});

test("the proper nouns hint is kept on the job, trimmed", async () => {
  const queue = new Queue(idle);
  const res = await handleApi(
    req(
      "/api/jobs",
      {
        method: "POST",
        body: JSON.stringify({ url: "https://example.com/v", hint: "  Kévin, Bun  " }),
      },
      { "content-type": "application/json" },
    ),
    queue,
  );
  const { id } = (await res.json()) as { id: string };
  const job = (await (await handleApi(req(`/api/jobs/${id}`), queue)).json()) as { hint: string };
  expect(job.hint).toBe("Kévin, Bun");
});

test("the report downloads with its title as file name; a running job cannot be deleted", async () => {
  const queue = new Queue(idle);
  const res = await handleApi(
    req(
      "/api/jobs",
      { method: "POST", body: JSON.stringify({ url: "https://example.com/v" }) },
      { "content-type": "application/json" },
    ),
    queue,
  );
  const { id } = (await res.json()) as { id: string };
  writeFileSync(join(jobDir(id), "report.md"), "# CR");
  const dl = await handleApi(req(`/api/jobs/${id}/report?download=1`), queue);
  expect(await dl.text()).toBe("# CR");
  expect(dl.headers.get("content-disposition")).toContain(
    "filename*=UTF-8''https-example.com-v.md",
  );
  expect((await handleApi(req(`/api/jobs/${id}`, { method: "DELETE" }), queue)).status).toBe(409);
});

test("a frame name outside tNNNNN.jpg is refused", async () => {
  const queue = new Queue(idle);
  const res = await handleApi(
    req(
      "/api/jobs",
      { method: "POST", body: JSON.stringify({ url: "https://example.com/v" }) },
      { "content-type": "application/json" },
    ),
    queue,
  );
  const { id } = (await res.json()) as { id: string };
  expect((await handleApi(req(`/api/jobs/${id}/frames/..%2Fjob.json`), queue)).status).toBe(404);
});
