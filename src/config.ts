import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { writeAtomic } from "./files.ts";

export type Engine = "anthropic" | "local" | "claude-code";
export type Effort = "low" | "medium" | "high";

export interface Settings {
  engine: Engine;
  anthropicModel: string;
  effort: Effort;
  localUrl: string;
  localModel: string;
  localVisionModel: string;
  localContextTokens: number;
  whisperModel: string;
  language: string;
}

export const DEFAULT_SETTINGS: Settings = {
  engine: "anthropic",
  anthropicModel: "claude-opus-5-5",
  effort: "medium",
  localUrl: "http://127.0.0.1:11434/v1",
  localModel: "",
  localVisionModel: "",
  localContextTokens: 8192,
  whisperModel: "auto",
  language: "français",
};

export const ROOT = join(import.meta.dir, "..");

export function dataDir(): string {
  const dir =
    process.env.VIDEORECAP_DATA ??
    join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "videorecap");
  mkdirSync(join(dir, "jobs"), { recursive: true });
  return dir;
}

const EFFORTS: Effort[] = ["low", "medium", "high"];

/** Keeps only known keys with the right type; anything else falls back to the default. */
export function parseSettings(input: unknown): Settings {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const str = (key: keyof Settings) =>
    typeof raw[key] === "string" ? (raw[key] as string).trim() : (DEFAULT_SETTINGS[key] as string);
  const tokens = Number(raw.localContextTokens);
  return {
    engine: raw.engine === "local" || raw.engine === "claude-code" ? raw.engine : "anthropic",
    anthropicModel: str("anthropicModel") || DEFAULT_SETTINGS.anthropicModel,
    effort: EFFORTS.includes(raw.effort as Effort)
      ? (raw.effort as Effort)
      : DEFAULT_SETTINGS.effort,
    localUrl: str("localUrl").replace(/\/+$/, "") || DEFAULT_SETTINGS.localUrl,
    localModel: str("localModel"),
    localVisionModel: str("localVisionModel"),
    localContextTokens:
      Number.isInteger(tokens) && tokens >= 2048 ? tokens : DEFAULT_SETTINGS.localContextTokens,
    whisperModel: str("whisperModel") || "auto",
    language: str("language") || DEFAULT_SETTINGS.language,
  };
}

export async function loadSettings(): Promise<Settings> {
  // Not Bun.file: it keeps the size exists() saw and cuts a file replaced in between.
  const path = join(dataDir(), "settings.json");
  return parseSettings(existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {});
}

export async function saveSettings(input: unknown): Promise<Settings> {
  const settings = parseSettings(input);
  const path = join(dataDir(), "settings.json");
  await writeAtomic(path, JSON.stringify(settings, null, 2));
  return settings;
}
