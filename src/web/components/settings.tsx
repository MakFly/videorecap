import { AlertTriangle, Check as CheckIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useCallback, useEffect, useId, useState } from "react";
import { api, type Check, type Settings } from "../api.ts";
import { Button } from "./ui/button.tsx";

const input =
  "h-9 w-full rounded-md bg-card px-2.5 text-[13px] shadow-card outline-none placeholder:text-muted-foreground";

function Field(props: { id: string; label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[13rem_minmax(0,1fr)] sm:items-start sm:gap-4">
      <label htmlFor={props.id} className="pt-1.5 font-medium">
        {props.label}
      </label>
      <div>
        {props.children}
        {props.hint && <p className="mt-1 text-[12px] text-muted-foreground">{props.hint}</p>}
      </div>
    </div>
  );
}

export function SettingsPage() {
  const ids = useId();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [doctor, setDoctor] = useState<{ checks: Check[]; localModels: string[] } | null>(null);
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  const runDoctor = useCallback(() => {
    setChecking(true);
    api
      .doctor()
      .then(setDoctor, (e: Error) =>
        setDoctor({
          checks: [{ id: "x", label: "Diagnostic", ok: false, detail: e.message }],
          localModels: [],
        }),
      )
      .finally(() => setChecking(false));
  }, []);

  useEffect(() => {
    api.settings().then(setSettings, (e: Error) => setLoadError(e.message));
    runDoctor();
  }, [runDoctor]);

  const set = <K extends keyof Settings>(key: K, value: Settings[K]) =>
    setSettings((s) => (s ? { ...s, [key]: value } : s));

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setNotice(null);
    try {
      setSettings(await api.saveSettings(settings));
      setNotice({
        tone: "ok",
        text: "Réglages enregistrés. Ils servent aux prochains traitements.",
      });
      runDoctor();
    } catch (err) {
      setNotice({ tone: "bad", text: `Enregistrement refusé : ${(err as Error).message}` });
    } finally {
      setSaving(false);
    }
  };

  const models = doctor?.localModels ?? [];

  return (
    <div className="mx-auto max-w-[760px] space-y-10 px-5 py-8 md:px-8 md:py-12">
      <h1 className="text-[17px] font-medium">Réglages</h1>

      <section aria-labelledby={`${ids}-doctor`} className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <h2 id={`${ids}-doctor`} className="text-[15px] font-medium">
            Cette machine
          </h2>
          <Button type="button" variant="outline" size="sm" onClick={runDoctor} disabled={checking}>
            {checking ? "Vérification" : "Vérifier à nouveau"}
          </Button>
        </div>
        {!doctor ? (
          <p aria-busy="true" className="text-muted-foreground">
            Vérification de ffmpeg, yt-dlp, du GPU et du moteur
          </p>
        ) : (
          <ul className="divide-y rounded-lg bg-card shadow-[inset_0_0_0_0.5px_rgb(255_255_255/0.09)]">
            {doctor.checks.map((c) => (
              <li key={c.id} className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-2 px-3.5 py-2.5">
                {c.ok ? (
                  <CheckIcon aria-hidden="true" className="mt-0.5 size-4 text-success" />
                ) : (
                  <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 text-destructive" />
                )}
                <span className="min-w-0">
                  <span className="font-medium">{c.label}</span>
                  <span
                    className={`block break-words text-[12px] ${c.ok ? "text-muted-foreground" : "text-destructive"}`}
                  >
                    {c.detail}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby={`${ids}-form`} className="space-y-4">
        <h2 id={`${ids}-form`} className="text-[15px] font-medium">
          Moteur et transcription
        </h2>
        {loadError && (
          <p role="alert" className="text-destructive">
            Réglages illisibles : {loadError}
          </p>
        )}
        {settings && (
          <form onSubmit={save} className="space-y-4">
            <fieldset className="grid gap-1 sm:grid-cols-[13rem_minmax(0,1fr)] sm:gap-4">
              <legend className="float-left pt-0.5 font-medium sm:contents">
                Moteur de rédaction
              </legend>
              <div className="space-y-2 sm:col-start-2">
                {(
                  [
                    [
                      "anthropic",
                      "API Anthropic",
                      "Clé lue dans ANTHROPIC_API_KEY ou une connexion ant auth login, jamais saisie ici.",
                    ],
                    [
                      "claude-code",
                      "Claude Code",
                      "Lance claude -p avec la connexion de Claude Code, sans outils ni réglages personnels.",
                    ],
                    [
                      "local",
                      "Serveur sur cette machine",
                      "Ollama, LM Studio, llama.cpp ou vLLM, par leur API compatible OpenAI.",
                    ],
                  ] as const
                ).map(([value, label, hint]) => (
                  <label key={value} className="flex items-start gap-2">
                    <input
                      type="radio"
                      name="engine"
                      value={value}
                      checked={settings.engine === value}
                      onChange={() => set("engine", value)}
                      className="mt-1 accent-[var(--color-info)]"
                    />
                    <span>
                      {label}
                      <span className="block text-[12px] text-muted-foreground">{hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            {settings.engine !== "local" ? (
              <>
                <Field id={`${ids}-am`} label="Modèle Claude">
                  <input
                    id={`${ids}-am`}
                    className={input}
                    value={settings.anthropicModel}
                    onChange={(e) => set("anthropicModel", e.target.value)}
                    spellCheck={false}
                  />
                </Field>
                <Field
                  id={`${ids}-ef`}
                  label="Effort"
                  hint="Plus d'effort : rédaction plus soignée, plus lente et plus chère."
                >
                  <select
                    id={`${ids}-ef`}
                    className={input}
                    value={settings.effort}
                    onChange={(e) => set("effort", e.target.value as Settings["effort"])}
                  >
                    <option value="low">Faible</option>
                    <option value="medium">Moyen</option>
                    <option value="high">Élevé</option>
                  </select>
                </Field>
              </>
            ) : (
              <>
                <Field
                  id={`${ids}-lu`}
                  label="Adresse du serveur"
                  hint="Avec /v1 à la fin. Ollama : http://127.0.0.1:11434/v1"
                >
                  <input
                    id={`${ids}-lu`}
                    className={`${input} font-mono`}
                    value={settings.localUrl}
                    onChange={(e) => set("localUrl", e.target.value)}
                    spellCheck={false}
                  />
                </Field>
                <datalist id={`${ids}-models`}>
                  {models.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
                <Field
                  id={`${ids}-lm`}
                  label="Modèle de texte"
                  hint={
                    models.length
                      ? `${models.length} modèle(s) annoncé(s) par le serveur`
                      : "Aucun modèle lu : vérifiez l'adresse puis « Vérifier à nouveau »."
                  }
                >
                  <input
                    id={`${ids}-lm`}
                    list={`${ids}-models`}
                    className={input}
                    value={settings.localModel}
                    onChange={(e) => set("localModel", e.target.value)}
                    spellCheck={false}
                  />
                </Field>
                <Field
                  id={`${ids}-lv`}
                  label="Modèle de vision"
                  hint="Pour « Lire les images ». Vide : l'option est refusée."
                >
                  <input
                    id={`${ids}-lv`}
                    list={`${ids}-models`}
                    className={input}
                    value={settings.localVisionModel}
                    onChange={(e) => set("localVisionModel", e.target.value)}
                    spellCheck={false}
                  />
                </Field>
                <Field
                  id={`${ids}-lc`}
                  label="Contexte (jetons)"
                  hint="Taille réglée côté serveur (Ollama : OLLAMA_CONTEXT_LENGTH). Au-delà, la transcription est découpée."
                >
                  <input
                    id={`${ids}-lc`}
                    type="number"
                    min={2048}
                    step={1024}
                    className={input}
                    value={settings.localContextTokens}
                    onChange={(e) => set("localContextTokens", Number(e.target.value))}
                  />
                </Field>
              </>
            )}

            <Field
              id={`${ids}-wm`}
              label="Modèle Whisper"
              hint="Automatique : large-v3 sur GPU, small sur processeur."
            >
              <select
                id={`${ids}-wm`}
                className={input}
                value={settings.whisperModel}
                onChange={(e) => set("whisperModel", e.target.value)}
              >
                {["auto", "large-v3", "medium", "small", "base"].map((m) => (
                  <option key={m} value={m}>
                    {m === "auto" ? "Automatique" : m}
                  </option>
                ))}
              </select>
            </Field>
            <Field id={`${ids}-lg`} label="Langue du compte rendu">
              <input
                id={`${ids}-lg`}
                className={input}
                value={settings.language}
                onChange={(e) => set("language", e.target.value)}
              />
            </Field>

            <div className="flex items-center gap-3 sm:pl-[calc(13rem+1rem)]">
              <Button type="submit" disabled={saving}>
                {saving ? "Enregistrement" : "Enregistrer les réglages"}
              </Button>
              <p
                role="status"
                className={`text-[12px] ${notice?.tone === "bad" ? "text-destructive" : "text-success"}`}
              >
                {notice?.text}
              </p>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
