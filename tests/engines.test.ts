import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SETTINGS } from "../src/config.ts";
import { claudeCodeEngine } from "../src/engines/claude-code.ts";
import { EngineError, makeEngine } from "../src/engines/index.ts";
import { listLocalModels } from "../src/engines/local.ts";

let lastBody: { model: string; messages: { role: string; content: unknown }[] } | null = null;
const fake = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  routes: {
    "/v1/models": () => Response.json({ data: [{ id: "gemma4:26b" }] }),
    "/v1/chat/completions": async (req) => {
      lastBody = await req.json();
      return Response.json({ choices: [{ message: { content: " # Compte rendu " } }] });
    },
  },
});
afterAll(() => fake.stop());
const localUrl = `http://127.0.0.1:${fake.port}/v1`;

test("the local engine sends system, text and images in the OpenAI shape", async () => {
  const engine = makeEngine({ ...DEFAULT_SETTINGS, engine: "local", localUrl, localModel: "m" });
  const out = await engine.complete({
    system: "S",
    text: "T",
    images: [{ mediaType: "image/jpeg", data: "QUJD" }],
  });
  expect(out).toBe("# Compte rendu");
  expect(lastBody?.model).toBe("m");
  expect(lastBody?.messages[0]).toEqual({ role: "system", content: "S" });
  expect(JSON.stringify(lastBody?.messages[1])).toContain("data:image/jpeg;base64,QUJD");
});

test("the local engine names the address when the server is down", async () => {
  const engine = makeEngine({
    ...DEFAULT_SETTINGS,
    engine: "local",
    localUrl: "http://127.0.0.1:9/v1",
    localModel: "m",
  });
  expect(engine.complete({ system: "S", text: "T" })).rejects.toThrow("http://127.0.0.1:9/v1");
});

test("vision on the local engine without a vision model is refused", () => {
  expect(() =>
    makeEngine({ ...DEFAULT_SETTINGS, engine: "local", localModel: "m" }, "vision"),
  ).toThrow(EngineError);
});

test("the local model list comes from /models", async () => {
  expect(await listLocalModels(localUrl)).toEqual(["gemma4:26b"]);
});

test("the Claude Code engine runs claude -p isolated, with images, from an empty folder", async () => {
  const dir = mkdtempSync(join(tmpdir(), "videorecap-fake-claude-"));
  const bin = join(dir, "claude");
  writeFileSync(
    bin,
    `#!/usr/bin/env bash
printf '%s\\n' "$@" > "${dir}/args"
pwd > "${dir}/cwd"
ls -A > "${dir}/files"
cat > "${dir}/stdin"
echo '{"type":"system","subtype":"init"}'
echo '{"type":"result","subtype":"success","is_error":false,"result":" # CR "}'
`,
    { mode: 0o755 },
  );
  const engine = claudeCodeEngine({ ...DEFAULT_SETTINGS, engine: "claude-code" }, bin);
  const out = await engine.complete({
    system: "S",
    text: "T",
    images: [{ mediaType: "image/jpeg", data: "QUJD" }],
  });
  expect(out).toBe("# CR");
  const args = readFileSync(join(dir, "args"), "utf8").split("\n");
  for (const flag of ["-p", "--no-session-persistence", "--input-format", "stream-json"]) {
    expect(args).toContain(flag);
  }
  expect(args[args.indexOf("--tools") + 1]).toBe("");
  expect(args[args.indexOf("--setting-sources") + 1]).toBe("project");
  expect(args[args.indexOf("--system-prompt") + 1]).toBe("S");
  expect(args[args.indexOf("--model") + 1]).toBe(DEFAULT_SETTINGS.anthropicModel);
  expect(readFileSync(join(dir, "files"), "utf8")).toBe("");
  expect(existsSync(readFileSync(join(dir, "cwd"), "utf8").trim())).toBe(false);
  const sent = JSON.parse(readFileSync(join(dir, "stdin"), "utf8"));
  expect(sent.message.content).toEqual([
    { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "QUJD" } },
    { type: "text", text: "T" },
  ]);
});

test("the Claude Code engine reports claude's own error", async () => {
  const dir = mkdtempSync(join(tmpdir(), "videorecap-fake-claude-"));
  const bin = join(dir, "claude");
  writeFileSync(
    bin,
    `#!/usr/bin/env bash
cat > /dev/null
echo '{"type":"result","subtype":"success","is_error":true,"result":"Not logged in"}'
exit 1
`,
    { mode: 0o755 },
  );
  const engine = claudeCodeEngine({ ...DEFAULT_SETTINGS, engine: "claude-code" }, bin);
  await expect(engine.complete({ system: "S", text: "T" })).rejects.toThrow("Not logged in");
});
