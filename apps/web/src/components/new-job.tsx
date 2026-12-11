import { Upload, X } from "lucide-react";
import { type DragEvent, type FormEvent, type ReactNode, useId, useState } from "react";
import { api, type ReportTypeView } from "../api.ts";
import { NewArticle } from "./new-article.tsx";
import { Button } from "./ui/button.tsx";
import { Checkbox } from "./ui/checkbox.tsx";
import { Input } from "./ui/input.tsx";
import { Label } from "./ui/label.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select.tsx";
import { Tabs, TabsList, TabsTrigger } from "./ui/tabs.tsx";
import { Textarea } from "./ui/textarea.tsx";

const fileKey = (f: File) => `${f.name}-${f.size}-${f.lastModified}`;

type Mode = "video" | "article";

/** What to process: a video (transcribed, then reported) or an article (transformed). */
export function NewJob(props: {
  types: ReportTypeView[];
  actions: ReportTypeView[];
  onCreated: (ids: string[]) => void;
}) {
  const [mode, setMode] = useState<Mode>("video");
  const switcher = (
    <Tabs value={mode} onValueChange={(v) => setMode(v as Mode)}>
      <TabsList variant="line" aria-label="Que traiter" className="rounded-none border-b p-0">
        <TabsTrigger value="video" className="flex-none px-3">
          Vidéo
        </TabsTrigger>
        <TabsTrigger value="article" className="flex-none px-3">
          Article
        </TabsTrigger>
      </TabsList>
    </Tabs>
  );
  return mode === "video" ? (
    <NewVideo types={props.types} switcher={switcher} onCreated={props.onCreated} />
  ) : (
    <NewArticle actions={props.actions} switcher={switcher} onCreated={props.onCreated} />
  );
}

function NewVideo(props: {
  types: ReportTypeView[];
  switcher: ReactNode;
  onCreated: (ids: string[]) => void;
}) {
  const ids = useId();
  const [files, setFiles] = useState<File[]>([]);
  const [urls, setUrls] = useState("");
  const [type, setType] = useState("generique");
  const [images, setImages] = useState(false);
  const [hint, setHint] = useState("");
  const [dragging, setDragging] = useState(false);
  const [sending, setSending] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  const urlList = urls
    .split("\n")
    .map((u) => u.trim())
    .filter(Boolean);
  const count = files.length + urlList.length;

  const addFiles = (list: FileList | null) => {
    if (!list) return;
    setFiles((prev) => {
      const seen = new Set(prev.map(fileKey));
      return [...prev, ...Array.from(list).filter((f) => !seen.has(fileKey(f)))];
    });
  };
  const onDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragging(false);
    addFiles(e.dataTransfer.files);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (count === 0 || sending) return;
    const created: string[] = [];
    const failed: string[] = [];
    for (const url of urlList) {
      setSending(url);
      try {
        created.push((await api.createUrl(url, type, images, hint)).id);
      } catch (err) {
        failed.push(`${url} : ${(err as Error).message}`);
      }
    }
    for (const file of files) {
      setSending(file.name);
      try {
        created.push((await api.createFile(file, type, images, hint)).id);
      } catch (err) {
        failed.push(`${file.name} : ${(err as Error).message}`);
      }
    }
    setSending(null);
    setErrors(failed);
    if (failed.length === 0) {
      setFiles([]);
      setUrls("");
    }
    if (created.length) props.onCreated(created);
  };

  const hintText = "text-[12px] text-muted-foreground";
  return (
    <form
      onSubmit={submit}
      aria-labelledby={`${ids}-title`}
      className="mx-auto max-w-[640px] space-y-6 px-5 py-8 md:px-8 md:py-12"
    >
      {props.switcher}
      <header className="space-y-1">
        <h1 id={`${ids}-title`} className="text-[17px] font-medium">
          Nouveau compte rendu
        </h1>
        <p className="text-text">
          Transcription locale avec Whisper, puis rédaction par le moteur choisi dans les réglages.
          Les vidéos passent une par une, dans l'ordre d'arrivée.
        </p>
      </header>

      <div className="space-y-2">
        <label
          htmlFor={`${ids}-files`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`flex cursor-pointer items-center gap-3 rounded-lg border border-dashed px-4 py-5 transition-colors duration-[140ms] ${
            dragging ? "border-info bg-info-soft" : "border-faint bg-card hover:border-text"
          }`}
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-fill text-text">
            <Upload aria-hidden="true" className="size-4" />
          </span>
          <span>
            <span className="block font-medium">Déposer des vidéos ou des transcriptions</span>
            <span className={`block ${hintText}`}>
              Cliquer pour choisir, plusieurs à la fois. Un fichier .txt de lignes [mm:ss] saute la
              transcription.
            </span>
          </span>
          <input
            id={`${ids}-files`}
            type="file"
            multiple
            accept="video/*,audio/*,.txt,text/plain"
            className="sr-only"
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </label>
        {files.length > 0 && (
          <ul className="space-y-px" aria-label="Fichiers choisis">
            {files.map((f) => (
              <li
                key={fileKey(f)}
                className="flex h-8 items-center justify-between gap-2 rounded-md px-2 hover:bg-wash"
              >
                <span className="truncate text-text" title={f.name}>
                  {f.name}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Retirer ${f.name}`}
                  onClick={() => setFiles((prev) => prev.filter((g) => fileKey(g) !== fileKey(f)))}
                >
                  <X aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${ids}-urls`}>URL de vidéos</Label>
        <Textarea
          id={`${ids}-urls`}
          name="urls"
          rows={3}
          value={urls}
          onChange={(e) => setUrls(e.target.value)}
          placeholder="https://www.youtube.com/watch?v=..."
          spellCheck={false}
          className="min-h-20 font-mono text-[12px]"
        />
        <p className={hintText}>Une URL par ligne.</p>
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-type`}>Type de compte rendu</Label>
          <Select value={type} onValueChange={setType}>
            <SelectTrigger id={`${ids}-type`} className="h-9 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {props.types.map((t) => (
                <SelectItem key={t.id} value={t.id}>
                  {t.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-hint`}>Noms propres attendus</Label>
          <Input
            id={`${ids}-hint`}
            name="hint"
            value={hint}
            onChange={(e) => setHint(e.target.value)}
            maxLength={500}
            autoComplete="off"
            placeholder="Kévin, Bun, faster-whisper"
            className="h-9"
          />
          <p className={hintText}>Facultatif : aide Whisper à les écrire juste.</p>
        </div>
      </div>

      <div className="flex items-start gap-2.5">
        <Checkbox
          id={`${ids}-images`}
          checked={images}
          onCheckedChange={(v) => setImages(v === true)}
          className="mt-px"
        />
        <div className="space-y-1">
          <Label htmlFor={`${ids}-images`}>Lire les images</Label>
          <p className={hintText}>Diapositives et code à l'écran, 60 images au plus par vidéo.</p>
        </div>
      </div>

      <div className="flex items-center gap-3 border-t pt-5">
        <Button type="submit" disabled={count === 0 || sending !== null}>
          {sending
            ? "Envoi en cours"
            : count > 1
              ? `Lancer ${count} comptes rendus`
              : "Lancer le compte rendu"}
        </Button>
        <p role="status" className={`min-w-0 truncate ${hintText}`}>
          {sending
            ? `Envoi de ${sending}`
            : count === 0
              ? "Ajoutez un fichier ou une URL pour lancer."
              : ""}
        </p>
      </div>
      {errors.length > 0 && (
        <ul
          role="alert"
          className="space-y-1 rounded-md bg-destructive-soft px-3 py-2 text-[12px] text-destructive"
        >
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
    </form>
  );
}
