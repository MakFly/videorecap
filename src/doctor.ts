import type { Settings } from "./config.ts";
import { hasAnthropicCredentials } from "./engines/anthropic.ts";
import { listLocalModels } from "./engines/local.ts";
import { probeDevice } from "./pipeline/whisper.ts";

export interface Check {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

async function version(cmd: string[]): Promise<string> {
  const proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
  const out = await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) throw new Error("erreur");
  return out.split("\n")[0]?.trim() ?? "";
}

async function check(
  id: string,
  label: string,
  fn: () => Promise<string>,
  hint: string,
): Promise<Check> {
  try {
    return { id, label, ok: true, detail: await fn() };
  } catch {
    return { id, label, ok: false, detail: hint };
  }
}

export async function runDoctor(
  settings: Settings,
): Promise<{ checks: Check[]; localModels: string[] }> {
  let localModels: string[] = [];
  const checks = await Promise.all([
    check(
      "ffmpeg",
      "ffmpeg",
      () => version(["ffmpeg", "-version"]),
      "introuvable : installer ffmpeg",
    ),
    check(
      "ytdlp",
      "yt-dlp",
      () => version(["yt-dlp", "--version"]),
      "introuvable : installer yt-dlp (URL seulement)",
    ),
    check(
      "whisper",
      "Transcription",
      async () =>
        (await probeDevice()) === "cuda" ? "GPU NVIDIA" : "processeur (pas de GPU NVIDIA vu)",
      "environnement absent : lancer scripts/install-whisper.sh",
    ),
    settings.engine === "claude-code"
      ? check(
          "engine",
          `Moteur : Claude Code ${settings.anthropicModel}`,
          () => version(["claude", "--version"]),
          "introuvable : installer Claude Code et s'y connecter (claude), puis relancer l'app",
        )
      : settings.engine === "anthropic"
        ? check(
            "engine",
            `Moteur : Anthropic ${settings.anthropicModel}`,
            async () => {
              if (!hasAnthropicCredentials()) throw new Error();
              return "clé trouvée dans l'environnement";
            },
            "aucune clé : définir ANTHROPIC_API_KEY ou lancer ant auth login, puis relancer l'app",
          )
        : check(
            "engine",
            `Moteur : serveur local ${settings.localUrl}`,
            async () => {
              localModels = await listLocalModels(settings.localUrl);
              return `${localModels.length} modèle(s) annoncé(s)`;
            },
            `injoignable : démarrer le serveur (Ollama, LM Studio...) sur ${settings.localUrl}`,
          ),
  ]);
  return { checks, localModels };
}
