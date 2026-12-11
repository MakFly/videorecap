import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Settings } from "../config.ts";
import { type Engine, EngineError } from "./index.ts";

interface ResultEvent {
  type: "result";
  subtype?: string;
  is_error?: boolean;
  result?: string;
}

/**
 * Claude Code in print mode with the user's own login: no tools, no user settings, no saved
 * session. Stream-json input carries the images for screen reading.
 */
export function claudeCodeEngine(settings: Settings, bin = "claude"): Engine {
  const label = `Claude Code ${settings.anthropicModel}`;
  return {
    label,
    contextTokens: null,
    async complete({ system, text, images = [], signal }) {
      const message = {
        type: "user",
        message: {
          role: "user",
          content: [
            ...images.map((img) => ({
              type: "image",
              source: { type: "base64", media_type: img.mediaType, data: img.data },
            })),
            { type: "text", text },
          ],
        },
      };
      // An empty folder: no CLAUDE.md or project settings get loaded.
      const cwd = mkdtempSync(join(tmpdir(), "videorecap-claude-"));
      try {
        let proc: Bun.Subprocess<"pipe", "pipe", "pipe">;
        try {
          proc = Bun.spawn(
            [
              bin,
              "-p",
              "--model",
              settings.anthropicModel,
              "--effort",
              settings.effort,
              "--tools",
              "",
              "--setting-sources",
              "project",
              "--no-session-persistence",
              "--system-prompt",
              system,
              "--input-format",
              "stream-json",
              "--output-format",
              "stream-json",
              "--verbose",
            ],
            {
              cwd,
              stdin: "pipe",
              stdout: "pipe",
              stderr: "pipe",
              timeout: 30 * 60 * 1000,
              signal,
            },
          );
        } catch (error) {
          throw new EngineError(`${label} : claude introuvable (${(error as Error).message})`);
        }
        proc.stdin.write(`${JSON.stringify(message)}\n`);
        await proc.stdin.end();
        const [out, err, code] = await Promise.all([
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
          proc.exited,
        ]);
        signal?.throwIfAborted();
        const result = out
          .split("\n")
          .map((line) => {
            try {
              return JSON.parse(line) as { type?: string };
            } catch {
              return null;
            }
          })
          .find((event): event is ResultEvent => event?.type === "result");
        if (!result) {
          const tail = err.trim().split("\n").slice(-2).join(" ");
          throw new EngineError(`${label} : ${tail || `code ${code}`}`);
        }
        if (result.is_error) {
          throw new EngineError(`${label} : ${result.result || result.subtype || "erreur"}`);
        }
        const answer = result.result?.trim();
        if (!answer) throw new EngineError(`${label} : réponse vide`);
        return answer;
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    },
  };
}
