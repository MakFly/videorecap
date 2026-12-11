import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { dataDir, ROOT } from "./config.ts";

export interface ReportType {
  id: string;
  label: string;
  body: string;
}

const prompt = (name: string, language: string) =>
  readFileSync(join(ROOT, "prompts", name), "utf8").replaceAll("{{language}}", language);

export const systemPrompt = (language: string) => prompt("system.md", language);
export const notesPrompt = (language: string) => prompt("notes.md", language);
export const visionPrompt = () => prompt("vision.md", "");

/** Built-in types, then the user's own files in <data>/types/ (same id wins). */
export function listTypes(): ReportType[] {
  const byId = new Map<string, ReportType>();
  for (const dir of [join(ROOT, "prompts", "types"), join(dataDir(), "types")]) {
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".md"))) {
      const text = readFileSync(join(dir, file), "utf8");
      const id = file.slice(0, -3);
      const label = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? id;
      byId.set(id, { id, label, body: text.replace(/^#\s+.+\n/, "").trim() });
    }
  }
  return [...byId.values()].sort((a, b) =>
    a.id === "generique" ? -1 : b.id === "generique" ? 1 : a.label.localeCompare(b.label),
  );
}

export function findType(id: string): ReportType | undefined {
  return listTypes().find((t) => t.id === id);
}
