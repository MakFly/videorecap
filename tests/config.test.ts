import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SETTINGS, loadSettings, parseSettings, saveSettings } from "../src/config.ts";

test("unknown keys and wrong types fall back to the defaults", () => {
  const s = parseSettings({ engine: "openai", effort: "max", localContextTokens: 12, apiKey: "x" });
  expect(s).toEqual(DEFAULT_SETTINGS);
  expect("apiKey" in s).toBe(false);
});

test("settings survive a reload", async () => {
  process.env.VIDEORECAP_DATA = mkdtempSync(join(tmpdir(), "videorecap-"));
  await saveSettings({ engine: "local", localUrl: "http://127.0.0.1:1234/v1/", localModel: "m" });
  const s = await loadSettings();
  expect(s.engine).toBe("local");
  expect(s.localUrl).toBe("http://127.0.0.1:1234/v1");
});
