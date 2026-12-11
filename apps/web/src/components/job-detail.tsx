import {
  AlertTriangle,
  Check,
  CircleDashed,
  Copy,
  Download,
  FileDown,
  LoaderCircle,
  RotateCcw,
  Square,
  Trash2,
} from "lucide-react";
import {
  type ComponentProps,
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import Markdown, { type Components } from "react-markdown";
import SyntaxHighlighter from "react-syntax-highlighter";
import { atomOneDark } from "react-syntax-highlighter/dist/esm/styles/hljs";
import remarkGfm from "remark-gfm";
import {
  api,
  formatBytes,
  formatDate,
  isArticle,
  type JobView,
  type Reading,
  type ReportTypeView,
  STATUS_LABELS,
  STEP_LABELS,
} from "../api.ts";
import type { Navigate } from "../app.tsx";
import { MermaidDiagram } from "./mermaid-diagram.tsx";
import { Badge } from "./ui/badge.tsx";
import { Button } from "./ui/button.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select.tsx";
import { Skeleton } from "./ui/skeleton.tsx";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs.tsx";

const STATUS_BADGE = {
  queued: "default",
  running: "info",
  done: "success",
  failed: "destructive",
  interrupted: "warning",
  stopped: "warning",
} as const;

/** report, transcript, images; for an article, original and out:<action>. */
type Tab = string;
type Loaded =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ok"; text: string };

function useText(id: string, kind: string, ready: boolean): Loaded | null {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    if (!ready) {
      setLoaded(null);
      return;
    }
    let stale = false;
    setLoaded({ state: "loading" });
    api.text(id, kind).then(
      (text) => !stale && setLoaded({ state: "ok", text }),
      (e: Error) => !stale && setLoaded({ state: "error", message: e.message }),
    );
    return () => {
      stale = true;
    };
  }, [id, kind, ready]);
  return loaded;
}

type StepView = {
  icon: typeof Check;
  tone: string;
  status: string;
  bar: string;
  /** Bar width in %, or null for a step that runs without a measurable percentage. */
  fill: number | null;
};

function stepView(job: JobView, step: JobView["steps"][number]): StepView {
  if (step.state === "done")
    return { icon: Check, tone: "text-success", status: "Fini", bar: "bg-success", fill: 100 };
  if (step.state === "failed")
    return {
      icon: AlertTriangle,
      tone: "text-destructive",
      status: "Échec",
      bar: "bg-destructive",
      fill: 100,
    };
  if (step.state === "running") {
    const pct = job.progress !== null ? Math.round(job.progress * 100) : null;
    return {
      icon: LoaderCircle,
      tone: "text-info",
      status: pct !== null ? `En cours, ${pct} %` : "En cours",
      bar: "bg-info",
      fill: pct,
    };
  }
  if (job.step === step.name && (job.status === "stopped" || job.status === "interrupted"))
    return {
      icon: Square,
      tone: "text-warning",
      status: job.status === "stopped" ? "Arrêté ici" : "Interrompu ici",
      bar: "bg-warning",
      fill: 0,
    };
  return { icon: CircleDashed, tone: "text-faint", status: "À venir", bar: "", fill: 0 };
}

/** The pipeline as one strip: a cell per step, its state in words, a bar that fills as it runs. */
function Steps({ job }: { job: JobView }) {
  return (
    <ol
      aria-label="Étapes du traitement"
      className="grid gap-px overflow-hidden rounded-lg bg-border shadow-[inset_0_0_0_0.5px_rgb(255_255_255/0.09)] sm:auto-cols-fr sm:grid-flow-col"
    >
      {job.steps.map((step) => {
        const v = stepView(job, step);
        const Icon = v.icon;
        const running = step.state === "running";
        return (
          <li
            key={step.name}
            aria-current={running ? "step" : undefined}
            className={`relative px-3.5 pt-3 pb-3.5 ${running ? "bg-raise" : "bg-card"}`}
          >
            <div className="flex items-center gap-2">
              <Icon
                aria-hidden="true"
                className={`size-3.5 shrink-0 ${v.tone} ${running ? "animate-spin [animation-duration:1.6s]" : ""} ${v.icon === Square ? "fill-current" : ""}`}
              />
              <span
                className={`truncate font-medium ${step.state === "pending" && v.icon === CircleDashed ? "text-muted-foreground" : "text-foreground"}`}
              >
                {STEP_LABELS[step.name]}
              </span>
            </div>
            <p className={`mt-1 pl-[22px] text-[12px] ${v.tone}`}>{v.status}</p>
            <span
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 h-[2px] overflow-hidden"
            >
              {v.fill === null ? (
                <span className={`step-indeterminate block h-full w-1/3 ${v.bar}`} />
              ) : (
                <span
                  className={`block h-full transition-[width] duration-500 ease-out-quint ${v.bar}`}
                  style={{ width: `${v.fill}%` }}
                />
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Turns [mm:ss] into links to the transcript line, outside code blocks (a diagram stays intact). */
const linkStamps = (md: string) =>
  md
    .split(/(```[\s\S]*?```)/)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(/\[(\d+:\d{2})\](?!\()/g, "[$1](#t-$1)")))
    .join("");

/** Text of a fenced block when its language is mermaid, read from the Markdown tree. */
function fencedCode(node: unknown): { language: string | null; text: string } | null {
  const code = (
    node as {
      children?: {
        tagName?: string;
        properties?: { className?: unknown };
        children?: { value?: string }[];
      }[];
    }
  )?.children?.[0];
  if (code?.tagName !== "code") return null;
  const classes = code.properties?.className;
  const tag = Array.isArray(classes)
    ? classes.find((c): c is string => typeof c === "string" && c.startsWith("language-"))
    : undefined;
  return {
    language: tag ? tag.slice("language-".length) : null,
    text: (code.children?.map((c) => c.value ?? "").join("") ?? "").replace(/\n$/, ""),
  };
}

/** Theme colors on the report's own code background; highlight.js guesses an unnamed language. */
const CODE_STYLE = {
  background: "var(--color-card)",
  padding: "0.75rem 1rem",
  margin: "0 0 0.9rem",
  borderRadius: 4,
};

const CodeBlock = memo(function CodeBlock(props: { language: string | null; code: string }) {
  return (
    <SyntaxHighlighter
      language={props.language ?? undefined}
      style={atomOneDark}
      customStyle={CODE_STYLE}
    >
      {props.code}
    </SyntaxHighlighter>
  );
});

/** Turns article citations [§3] or [§3, §5] into links #3, #5 to the original's blocks. */
const linkParas = (md: string) =>
  md
    .split(/(```[\s\S]*?```)/)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(/\[(§\d+(?:,\s*§\d+)*)\](?!\()/g, (_all, list: string) =>
            list
              .split(/,\s*/)
              .map((p) => `[#${p.slice(1)}](#p-${p.slice(1)})`)
              .join(" "),
          ),
    )
    .join("");

/**
 * Opens the transcript at a timestamp (t-mm:ss) or the original article at a block (p-n); read
 * by the link buttons inside the Markdown.
 */
const AnchorContext = createContext<(anchor: string) => void>(() => {});

function StampLink({ href, children }: ComponentProps<"a">) {
  const onAnchor = useContext(AnchorContext);
  return href?.startsWith("#t-") || href?.startsWith("#p-") ? (
    <button type="button" className="stamp" onClick={() => onAnchor(href.slice(1))}>
      {children}
    </button>
  ) : (
    <a href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  );
}

/*
 * Defined once, outside any render: react-markdown compares component types, so a fresh object on
 * each render (the job list refreshes every few seconds) remounted the diagram and made it flash.
 */
const MARKDOWN_COMPONENTS: Components = {
  table: ({ children }) => (
    <div className="table-wrap">
      <table>{children}</table>
    </div>
  ),
  pre: ({ node, children }) => {
    const code = fencedCode(node);
    if (code === null) return <pre>{children}</pre>;
    if (code.language === "mermaid") return <MermaidDiagram code={code.text} />;
    return <CodeBlock language={code.language} code={code.text} />;
  },
  a: StampLink,
};
const REMARK_PLUGINS = [remarkGfm];

const ReportView = memo(function ReportView(props: {
  text: string;
  article: boolean;
  onAnchor: (anchor: string) => void;
}) {
  return (
    <AnchorContext.Provider value={props.onAnchor}>
      <article className="report">
        <Markdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
          {props.article ? linkParas(props.text) : linkStamps(props.text)}
        </Markdown>
      </article>
    </AnchorContext.Provider>
  );
});

/** Blocks separated by a blank line, a fenced code block kept whole: the API numbers the same. */
function splitBlocks(md: string): string[] {
  const blocks: string[] = [];
  let current: string[] = [];
  let fenced = false;
  for (const line of md.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      if (fenced && current.length) {
        blocks.push(current.join("\n"));
        current = [];
      }
      if (!fenced) {
        blocks.push([...current, line].join("\n"));
        current = [];
        continue;
      }
    }
    if (!fenced && !line.trim()) {
      if (current.length) blocks.push(current.join("\n"));
      current = [];
      continue;
    }
    current.push(line);
  }
  if (current.length) blocks.push(current.join("\n"));
  return blocks;
}

/** The extracted article, block by block with its number, so a [§n] citation can land on it. */
const OriginalView = memo(function OriginalView(props: { text: string; target: string | null }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (props.target && ref.current) {
      ref.current.scrollIntoView({ block: "center" });
      ref.current.focus();
    }
  }, [props.target]);
  return (
    <div className="report">
      {splitBlocks(props.text).map((block, i) => {
        const n = String(i + 1);
        const isTarget = n === props.target;
        return (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: blocks are static, numbered by position
            key={i}
            ref={isTarget ? ref : undefined}
            tabIndex={isTarget ? -1 : undefined}
            className={`grid grid-cols-[3rem_minmax(0,1fr)] rounded-md ${isTarget ? "bg-info-soft" : ""}`}
          >
            <span className="pt-[0.35em] font-mono text-[12px] text-info">#{n}</span>
            <div className="min-w-0">
              <Markdown remarkPlugins={REMARK_PLUGINS} components={MARKDOWN_COMPONENTS}>
                {block}
              </Markdown>
            </div>
          </div>
        );
      })}
    </div>
  );
});

function TranscriptView(props: { text: string; target: string | null }) {
  const ref = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    if (props.target && ref.current) {
      ref.current.scrollIntoView({ block: "center" });
      ref.current.focus();
    }
  }, [props.target]);
  const seen = new Set<string>();
  return (
    <ol className="space-y-1 text-[14px] leading-relaxed text-text">
      {props.text
        .split("\n")
        .filter(Boolean)
        .map((line, i) => {
          const stamp = /^\[(\d+:\d{2})\]/.exec(line)?.[1] ?? "";
          const first = stamp && !seen.has(stamp);
          if (first) seen.add(stamp);
          const isTarget = first && stamp === props.target;
          return (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: transcript lines are static and may repeat
              key={i}
              ref={isTarget ? ref : undefined}
              tabIndex={isTarget ? -1 : undefined}
              className={`grid grid-cols-[4.5rem_minmax(0,1fr)] rounded-md px-1.5 ${isTarget ? "bg-info-soft" : ""}`}
            >
              <span className="font-mono text-[12px] leading-7 text-info">{stamp}</span>
              <span>{line.replace(/^\[\d+:\d{2}\]\s*/, "")}</span>
            </li>
          );
        })}
    </ol>
  );
}

function ImagesView({ id }: { id: string }) {
  const [readings, setReadings] = useState<Reading[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.frames(id).then(setReadings, (e: Error) => setError(e.message));
  }, [id]);
  if (error)
    return (
      <p role="alert" className="text-destructive">
        Images indisponibles : {error}
      </p>
    );
  if (!readings)
    return (
      <p aria-busy="true" className="text-muted-foreground">
        Chargement des images
      </p>
    );
  if (readings.length === 0)
    return (
      <p className="text-muted-foreground">
        Aucune image avec du texte utile n'a été retenue pour cette vidéo.
      </p>
    );
  return (
    <ul className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">
      {readings.map((r) => (
        <li key={r.file}>
          <figure>
            <img
              src={`/api/jobs/${id}/frames/${r.file}`}
              alt={`Écran à ${r.t} s : ${r.text.slice(0, 120)}`}
              loading="lazy"
              className="aspect-video w-full rounded-lg bg-card object-contain shadow-card"
            />
            <figcaption className="mt-2 text-text">
              <span className="font-mono text-[12px] text-info">
                {String(Math.floor(r.t / 60)).padStart(2, "0")}:{String(r.t % 60).padStart(2, "0")}
              </span>{" "}
              {r.text}
            </figcaption>
          </figure>
        </li>
      ))}
    </ul>
  );
}

export function JobDetail(props: {
  job: JobView;
  types: ReportTypeView[];
  actions: ReportTypeView[];
  onChange: () => void;
  go: Navigate;
}) {
  const { job } = props;
  const article = isArticle(job);
  const ids = useId();
  const [tab, setTab] = useState<Tab>(() =>
    !article
      ? "report"
      : job.outputs.includes(job.type) || job.outputs.length === 0
        ? `out:${job.type}`
        : `out:${job.outputs[0]}`,
  );
  const [target, setTarget] = useState<string | null>(null);
  const [redoType, setRedoType] = useState(job.type);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);

  const openAnchor = useCallback((anchor: string) => {
    setTarget(anchor.slice(2));
    setTab(anchor.startsWith("p-") ? "original" : "transcript");
  }, []);

  const [pdfBusy, setPdfBusy] = useState(false);
  /** Builds the PDF in the browser (react-pdf) and downloads it as soon as it is ready. */
  const exportPdf = async () => {
    if (report?.state !== "ok") return;
    setPdfBusy(true);
    setNotice(null);
    try {
      const { downloadReportPdf } = await import("../lib/report-pdf.tsx");
      await downloadReportPdf(
        shownAction ? `${job.title} (${actionLabel(shownAction)})` : job.title,
        report.text,
      );
      setNotice({ tone: "ok", text: "PDF téléchargé" });
    } catch (e) {
      setNotice({ tone: "bad", text: `PDF impossible : ${(e as Error).message}` });
    } finally {
      setPdfBusy(false);
    }
  };

  const done = (name: string) => job.steps.some((s) => s.name === name && s.state === "done");
  const actionLabel = (id: string) => props.actions.find((a) => a.id === id)?.label ?? id;
  /** For an article: the action whose result is on screen (or the last one, on Original). */
  const shownAction = article
    ? tab.startsWith("out:")
      ? tab.slice(4)
      : (job.outputs.at(-1) ?? null)
    : null;
  const reportReady = article
    ? shownAction !== null && job.outputs.includes(shownAction)
    : done("report");
  const report = useText(job.id, shownAction ? `outputs/${shownAction}` : "report", reportReady);
  const articleReady = article && (job.source.kind === "text" || done("text"));
  const original = useText(job.id, "article", articleReady && tab === "original");
  const transcript = useText(job.id, "transcript", done("transcript") && tab === "transcript");
  const active = job.status === "queued" || job.status === "running";
  const typeLabel = article
    ? actionLabel(job.type)
    : (props.types.find((t) => t.id === job.type)?.label ?? job.type);
  const outputTabs = article
    ? props.actions.map((a) => a.id).filter((id) => id === job.type || job.outputs.includes(id))
    : [];

  const act = async (fn: () => Promise<unknown>, success: string) => {
    setBusy(true);
    setNotice(null);
    try {
      await fn();
      setNotice({ tone: "ok", text: success });
      props.onChange();
    } catch (e) {
      setNotice({ tone: "bad", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const tabs: { id: Tab; label: string }[] = article
    ? [
        ...outputTabs.map((id) => ({ id: `out:${id}`, label: actionLabel(id) })),
        { id: "original", label: "Original" },
      ]
    : [
        { id: "report", label: "Compte rendu" },
        { id: "transcript", label: "Transcription" },
        ...(job.images ? [{ id: "images" as Tab, label: "Images" }] : []),
      ];

  const stats: { label: string; value: string }[] = article
    ? [
        { label: "Action", value: typeLabel },
        { label: "Langue du résultat", value: job.targetLanguage ?? "français" },
        { label: "Créé", value: formatDate(job.createdAt) },
        { label: "Disque", value: formatBytes(job.sizeBytes) },
      ]
    : [
        { label: "Type", value: typeLabel },
        {
          label: "Transcription",
          value: job.device
            ? `${job.device.replace(/^cuda\b/, "GPU").replace(/^cpu\b/, "processeur")}${job.language ? `, ${job.language}` : ""}`
            : job.source.kind === "transcript"
              ? "fournie (.txt)"
              : "pas encore",
        },
        { label: "Créé", value: formatDate(job.createdAt) },
        { label: "Disque", value: formatBytes(job.sizeBytes) },
      ];
  const choices = article ? props.actions : props.types;

  return (
    <div className="mx-auto max-w-[1320px] space-y-6 px-5 py-6 md:px-10 md:py-8 print:max-w-none print:p-0">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 print:hidden">
        <div className="min-w-0 space-y-1">
          <h1 className="max-w-[72ch] text-[17px] font-medium text-balance break-words">
            {job.title}
          </h1>
          <p className="min-w-0 truncate text-[12px] text-muted-foreground">
            {(job.source.kind === "url" || job.source.kind === "page") &&
            job.source.url === job.title ? (
              "Titre lu au téléchargement"
            ) : job.source.kind === "url" || job.source.kind === "page" ? (
              <a
                href={job.source.url}
                target="_blank"
                rel="noreferrer noopener"
                className="hover:text-text hover:underline"
              >
                {job.source.url}
              </a>
            ) : (
              job.source.filename
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Badge variant={STATUS_BADGE[job.status]}>{STATUS_LABELS[job.status]}</Badge>
          {active && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => act(() => api.stop(job.id), "Arrêt demandé")}
            >
              <Square aria-hidden="true" className="size-3.5 fill-current" />
              Arrêter
            </Button>
          )}
        </div>
      </header>

      <dl className="grid grid-cols-2 gap-2 lg:grid-cols-4 print:hidden">
        {stats.map((s) => (
          <div
            key={s.label}
            className="min-w-0 rounded-lg bg-card px-3.5 py-3 shadow-[inset_0_0_0_0.5px_rgb(255_255_255/0.09)]"
          >
            <dt className="text-[12px] text-muted-foreground">{s.label}</dt>
            <dd className="truncate text-[15px] font-medium" title={s.value}>
              {s.value}
            </dd>
          </div>
        ))}
      </dl>

      <section aria-label="Avancement" className="space-y-3 print:hidden">
        <Steps job={job} />
        {job.status === "failed" && job.error && (
          <div
            role="alert"
            className="flex max-w-[72ch] items-start gap-2.5 rounded-md bg-destructive-soft px-3 py-2 text-destructive"
          >
            <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0 flex-1 break-words">{job.error}</span>
          </div>
        )}
        {job.status === "interrupted" && (
          <p className="text-text">
            L'app s'est arrêtée pendant ce traitement. Il reprendra à la première étape non finie.
          </p>
        )}
        {job.status === "stopped" && (
          <p className="text-text">
            Arrêté à votre demande. « Reprendre » repart de la première étape non finie, sans
            refaire les étapes déjà faites.
          </p>
        )}
      </section>

      <div className="flex flex-wrap items-center gap-2 print:hidden">
        {(job.status === "failed" || job.status === "interrupted" || job.status === "stopped") && (
          <Button
            type="button"
            disabled={busy}
            onClick={() => act(() => api.resume(job.id), "Traitement relancé")}
          >
            <RotateCcw aria-hidden="true" />
            Reprendre
          </Button>
        )}
        {reportReady && (
          <>
            <Button asChild>
              <a
                href={
                  shownAction
                    ? `/api/jobs/${job.id}/outputs/${shownAction}?download=1`
                    : `/api/jobs/${job.id}/report?download=1`
                }
              >
                <Download aria-hidden="true" />
                Télécharger le .md
              </a>
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={report?.state !== "ok"}
              onClick={() =>
                report?.state === "ok" &&
                navigator.clipboard.writeText(report.text).then(
                  () =>
                    setNotice({
                      tone: "ok",
                      text: shownAction
                        ? `${actionLabel(shownAction)} copié`
                        : "Compte rendu copié",
                    }),
                  () => setNotice({ tone: "bad", text: "Copie refusée par le navigateur" }),
                )
              }
            >
              <Copy aria-hidden="true" />
              Copier
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={report?.state !== "ok" || pdfBusy}
              onClick={exportPdf}
            >
              {pdfBusy ? (
                <LoaderCircle aria-hidden="true" className="animate-spin" />
              ) : (
                <FileDown aria-hidden="true" />
              )}
              {pdfBusy ? "Préparation du PDF" : "Exporter en PDF"}
            </Button>
          </>
        )}
        {done("transcript") && (
          <Button asChild variant="secondary">
            <a href={`/api/jobs/${job.id}/transcript?download=1`}>
              <Download aria-hidden="true" />
              Transcription .txt
            </a>
          </Button>
        )}
        {articleReady && (
          <Button asChild variant="secondary">
            <a href={`/api/jobs/${job.id}/article?download=1`}>
              <Download aria-hidden="true" />
              Original .md
            </a>
          </Button>
        )}
        {(article ? articleReady : done("transcript")) && !active && (
          <span className="flex items-center gap-1.5">
            <Select value={redoType} onValueChange={setRedoType}>
              <SelectTrigger
                id={`${ids}-redo`}
                aria-label={article ? "Action à lancer" : "Type pour refaire le compte rendu"}
                className="h-9 rounded-full py-0"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {choices.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() =>
                act(
                  async () => {
                    await api.redo(job.id, redoType);
                    if (article) setTab(`out:${redoType}`);
                  },
                  article
                    ? "Action lancée, sans relire la page"
                    : "Rédaction relancée, sans retranscrire",
                )
              }
            >
              {article
                ? job.outputs.includes(redoType)
                  ? "Refaire cette action"
                  : "Lancer cette action"
                : "Refaire le compte rendu"}
            </Button>
          </span>
        )}
        {!active &&
          (confirmDelete ? (
            <span className="ml-auto flex items-center gap-1.5">
              <Button
                type="button"
                variant="destructive"
                disabled={busy}
                onClick={() =>
                  act(async () => {
                    await api.remove(job.id);
                    props.go("/");
                  }, "Traitement supprimé")
                }
              >
                Supprimer ({formatBytes(job.sizeBytes)})
              </Button>
              <Button type="button" variant="ghost" onClick={() => setConfirmDelete(false)}>
                Annuler
              </Button>
            </span>
          ) : (
            <Button
              type="button"
              variant="ghost"
              onClick={() => setConfirmDelete(true)}
              className="ml-auto hover:text-destructive"
            >
              <Trash2 aria-hidden="true" />
              Supprimer
            </Button>
          ))}
      </div>
      <p
        role="status"
        className={`-mt-3 min-h-5 text-[12px] print:hidden ${notice?.tone === "bad" ? "text-destructive" : "text-success"}`}
      >
        {notice?.text}
      </p>

      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="gap-5">
        <TabsList
          variant="line"
          aria-label="Contenu du traitement"
          className="w-full justify-start rounded-none border-b p-0 print:hidden"
        >
          {tabs.map((t) => (
            <TabsTrigger key={t.id} value={t.id} className="flex-none px-3">
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
        {outputTabs.map((id) => (
          <TabsContent key={id} value={`out:${id}`} className="pb-16">
            {!job.outputs.includes(id) ? (
              <p className="max-w-[60ch] text-text">
                {active && job.type === id
                  ? "Le résultat s'affichera ici à la fin de la rédaction. Les étapes ci-dessus avancent pendant ce temps."
                  : "Pas encore de résultat pour cette action. Reprenez le traitement ou lancez l'action."}
              </p>
            ) : shownAction === id && report?.state === "ok" ? (
              <ReportView text={report.text} article onAnchor={openAnchor} />
            ) : report?.state === "error" ? (
              <p role="alert" className="text-destructive">
                Résultat illisible : {report.message}
              </p>
            ) : (
              <div aria-busy="true" className="max-w-[72ch] space-y-3">
                <Skeleton className="h-7 w-2/3" />
                <Skeleton className="h-4" />
                <Skeleton className="h-4 w-5/6" />
              </div>
            )}
          </TabsContent>
        ))}
        {article && (
          <TabsContent value="original" className="pb-16">
            {!articleReady ? (
              <p className="text-text">L'article n'est pas encore extrait de la page.</p>
            ) : original?.state === "ok" ? (
              <OriginalView text={original.text} target={target} />
            ) : original?.state === "error" ? (
              <p role="alert" className="text-destructive">
                Article illisible : {original.message}
              </p>
            ) : (
              <p aria-busy="true" className="text-muted-foreground">
                Chargement de l'article
              </p>
            )}
          </TabsContent>
        )}
        <TabsContent value="report" className="pb-16">
          {!done("report") ? (
            <p className="max-w-[60ch] text-text">
              {active
                ? "Le compte rendu s'affichera ici à la fin de la rédaction. Les étapes ci-dessus avancent pendant ce temps."
                : "Pas de compte rendu pour ce traitement. Reprenez-le ou refaites la rédaction."}
            </p>
          ) : report?.state === "ok" ? (
            <ReportView text={report.text} article={false} onAnchor={openAnchor} />
          ) : report?.state === "error" ? (
            <p role="alert" className="text-destructive">
              Compte rendu illisible : {report.message}
            </p>
          ) : (
            <div aria-busy="true" className="max-w-[72ch] space-y-3">
              <Skeleton className="h-7 w-2/3" />
              <Skeleton className="h-4" />
              <Skeleton className="h-4 w-5/6" />
            </div>
          )}
        </TabsContent>
        <TabsContent value="transcript" className="pb-16">
          {!done("transcript") ? (
            <p className="text-text">La transcription n'est pas encore prête.</p>
          ) : transcript?.state === "ok" ? (
            <TranscriptView text={transcript.text} target={target} />
          ) : transcript?.state === "error" ? (
            <p role="alert" className="text-destructive">
              Transcription illisible : {transcript.message}
            </p>
          ) : (
            <p aria-busy="true" className="text-muted-foreground">
              Chargement de la transcription
            </p>
          )}
        </TabsContent>
        {job.images && (
          <TabsContent value="images" className="pb-16">
            {done("vision") ? (
              <ImagesView id={job.id} />
            ) : (
              <p className="text-text">La lecture des images n'est pas encore faite.</p>
            )}
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
