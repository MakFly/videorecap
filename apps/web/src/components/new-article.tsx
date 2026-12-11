import { FileText, X } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { api, type ReportTypeView } from "../api.ts";
import { t } from "../i18n.ts";
import { Button } from "./ui/button.tsx";
import { Input } from "./ui/input.tsx";
import { Label } from "./ui/label.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select.tsx";
import { Textarea } from "./ui/textarea.tsx";

const fileKey = (f: File) => `${f.name}-${f.size}-${f.lastModified}`;

/** Articles by URL, pasted text or .md/.txt files: one job each, with one action. */
export function NewArticle(props: {
  actions: ReportTypeView[];
  switcher: ReactNode;
  onCreated: (ids: string[]) => void;
}) {
  const ids = useId();
  const [urls, setUrls] = useState("");
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [action, setAction] = useState("traduire");
  const [language, setLanguage] = useState("");
  const [sending, setSending] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  const urlList = urls
    .split("\n")
    .map((u) => u.trim())
    .filter(Boolean);
  const hasText = text.trim() !== "";
  const count = urlList.length + files.length + (hasText ? 1 : 0);
  const actionLabel = props.actions.find((a) => a.id === action)?.label ?? action;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (count === 0 || sending) return;
    const target = language.trim();
    const created: string[] = [];
    const failed: string[] = [];
    const send = async (name: string, fn: () => Promise<{ id: string }>) => {
      setSending(name);
      try {
        created.push((await fn()).id);
      } catch (err) {
        failed.push(t.itemError(name, (err as Error).message));
      }
    };
    for (const url of urlList) await send(url, () => api.createArticleUrl(url, action, target));
    if (hasText) await send(t.pastedText, () => api.createArticleText(text, action, target));
    for (const file of files)
      await send(file.name, () => api.createArticleFile(file, action, target));
    setSending(null);
    setErrors(failed);
    if (failed.length === 0) {
      setUrls("");
      setText("");
      setFiles([]);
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
          {t.newArticle}
        </h1>
        <p className="text-text">{t.newArticleIntro}</p>
      </header>

      <div className="space-y-1.5">
        <Label htmlFor={`${ids}-urls`}>{t.articleUrls}</Label>
        <Textarea
          id={`${ids}-urls`}
          name="urls"
          rows={3}
          value={urls}
          onChange={(e) => setUrls(e.target.value)}
          placeholder={t.articleUrlPlaceholder}
          spellCheck={false}
          className="min-h-20 font-mono text-[12px]"
        />
        <p className={hintText}>{t.articleUrlsHint}</p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${ids}-text`}>{t.articleText}</Label>
        <Textarea
          id={`${ids}-text`}
          name="text"
          rows={5}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={t.articleTextPlaceholder}
          className="min-h-28 text-[13px]"
        />
      </div>

      <div className="space-y-2">
        <label
          htmlFor={`${ids}-files`}
          className="flex cursor-pointer items-center gap-3 rounded-lg border border-dashed border-faint bg-card px-4 py-4 transition-colors duration-[140ms] hover:border-text"
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-fill text-text">
            <FileText aria-hidden="true" className="size-4" />
          </span>
          <span>
            <span className="block font-medium">{t.articleFiles}</span>
            <span className={`block ${hintText}`}>{t.pickSeveral}</span>
          </span>
          <input
            id={`${ids}-files`}
            type="file"
            multiple
            accept=".md,.txt,text/markdown,text/plain"
            className="sr-only"
            onChange={(e) => {
              const list = Array.from(e.target.files ?? []);
              setFiles((prev) => {
                const seen = new Set(prev.map(fileKey));
                return [...prev, ...list.filter((f) => !seen.has(fileKey(f)))];
              });
              e.target.value = "";
            }}
          />
        </label>
        {files.length > 0 && (
          <ul className="space-y-px" aria-label={t.chosenFiles}>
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
                  aria-label={t.removeFile(f.name)}
                  onClick={() => setFiles((prev) => prev.filter((g) => fileKey(g) !== fileKey(f)))}
                >
                  <X aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-action`}>{t.action}</Label>
          <Select value={action} onValueChange={setAction}>
            <SelectTrigger id={`${ids}-action`} className="h-9 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {props.actions.map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className={hintText}>{t.actionHint}</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${ids}-language`}>{t.outputLanguage}</Label>
          <Input
            id={`${ids}-language`}
            name="language"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            maxLength={40}
            placeholder={t.automatic}
            autoComplete="off"
            className="h-9"
          />
          <p className={hintText}>{t.outputLanguageHint}</p>
        </div>
      </div>

      <div className="flex items-center gap-3 border-t pt-5">
        <Button type="submit" disabled={count === 0 || sending !== null || !props.actions.length}>
          {sending ? t.sending : count > 1 ? t.actionOnArticles(actionLabel, count) : actionLabel}
        </Button>
        <p role="status" className={`min-w-0 truncate ${hintText}`}>
          {sending ? t.sendingItem(sending) : count === 0 ? t.addArticle : ""}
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
