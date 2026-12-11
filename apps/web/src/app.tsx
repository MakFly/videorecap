import { Plus, Settings2 } from "lucide-react";
import { type MouseEvent, type ReactNode, useCallback, useEffect, useState } from "react";
import { api, type JobView, type ReportTypeView } from "./api.ts";
import { JobDetail } from "./components/job-detail.tsx";
import { JobList } from "./components/job-list.tsx";
import { NewJob } from "./components/new-job.tsx";
import { SettingsPage } from "./components/settings.tsx";
import { type Locale, locale, setLocale, t } from "./i18n.ts";

export type Navigate = (to: string) => void;

function usePath(): [string, Navigate] {
  const [path, setPath] = useState(() => window.location.pathname);
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const go = useCallback((to: string) => {
    if (to !== window.location.pathname) window.history.pushState(null, "", to);
    setPath(to);
  }, []);
  return [path, go];
}

export function Link(props: {
  to: string;
  go: Navigate;
  className?: string;
  children: ReactNode;
  current?: boolean;
}) {
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    props.go(props.to);
  };
  return (
    <a
      href={props.to}
      onClick={onClick}
      className={props.className}
      aria-current={props.current ? "page" : undefined}
    >
      {props.children}
    </a>
  );
}

/** Polls the job list: every 1.5 s while something runs, every 6 s otherwise. */
function useJobs() {
  const [jobs, setJobs] = useState<JobView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    void tick;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ctrl = new AbortController();
    const load = async () => {
      try {
        const list = await api.jobs(ctrl.signal);
        if (stopped) return;
        setJobs(list);
        setError(null);
        const active = list.some((j) => j.status === "queued" || j.status === "running");
        timer = setTimeout(load, active ? 1500 : 6000);
      } catch (e) {
        if (stopped) return;
        setError(t.listUnavailable((e as Error).message));
        timer = setTimeout(load, 4000);
      }
    };
    void load();
    return () => {
      stopped = true;
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [tick]);
  const refresh = useCallback(() => setTick((n) => n + 1), []);
  return { jobs, error, refresh };
}

const LANGUAGES: { id: Locale; label: string }[] = [
  { id: "en", label: "English" },
  { id: "fr", label: "Français" },
];

/** Two radios styled as a segmented control; each language is named in itself. */
function LanguageSwitch(props: { value: Locale; onChange: (next: Locale) => void }) {
  return (
    <fieldset className="mt-2 flex items-center justify-between gap-2 border-t px-1.5 pt-2">
      <legend className="float-left text-[12.5px] text-faint">{t.language}</legend>
      <div className="flex rounded-md bg-fill p-0.5">
        {LANGUAGES.map((l) => (
          <label
            key={l.id}
            lang={l.id}
            className="cursor-pointer rounded-[5px] px-2 py-0.5 text-[12px] text-muted-foreground transition-colors duration-[140ms] hover:text-foreground has-[:checked]:bg-card has-[:checked]:text-foreground has-[:checked]:shadow-card has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring"
          >
            <input
              type="radio"
              name="ui-language"
              value={l.id}
              checked={props.value === l.id}
              onChange={() => props.onChange(l.id)}
              className="sr-only"
            />
            {l.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function App() {
  const [path, go] = usePath();
  const { jobs, error, refresh } = useJobs();
  const [types, setTypes] = useState<ReportTypeView[]>([]);
  const [actions, setActions] = useState<ReportTypeView[]>([]);
  const [lang, setLang] = useState(locale);
  const switchLang = (next: Locale) => {
    setLocale(next);
    setLang(next);
  };
  useEffect(() => {
    void lang; // built-in labels are translated on load
    api.types().then(setTypes, () => setTypes([]));
    api.actions().then(setActions, () => setActions([]));
  }, [lang]);

  const jobId = /^\/jobs\/([\w-]+)$/.exec(path)?.[1] ?? null;
  const job = jobId ? (jobs?.find((j) => j.id === jobId) ?? null) : null;

  useEffect(() => {
    void lang;
    document.title =
      path === "/settings"
        ? `${t.settings} · videorecap`
        : job
          ? `${job.title} · videorecap`
          : "videorecap";
  }, [path, job, lang]);

  let main: ReactNode;
  if (path === "/settings") main = <SettingsPage />;
  else if (jobId && jobs && !job)
    main = (
      <p className="px-8 py-10 text-text">
        {t.jobGone}{" "}
        <Link to="/" go={go} className="text-info underline">
          {t.startNewReport}
        </Link>
      </p>
    );
  else if (job)
    main = (
      <JobDetail
        key={job.id}
        job={job}
        types={types}
        actions={actions}
        onChange={refresh}
        go={go}
      />
    );
  else
    main = (
      <NewJob
        types={types}
        actions={actions}
        onCreated={(ids) => {
          refresh();
          if (ids[0]) go(`/jobs/${ids[0]}`);
        }}
      />
    );

  const nav =
    "flex h-8 items-center gap-2 rounded-md px-2 text-text transition-colors duration-[140ms] hover:bg-wash hover:text-foreground aria-[current=page]:bg-fill aria-[current=page]:font-medium aria-[current=page]:text-foreground [&_svg]:size-4 [&_svg]:text-muted-foreground";

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[248px_minmax(0,1fr)] print:block">
      <aside className="flex flex-col border-b bg-sidebar p-2 md:sticky md:top-0 md:h-dvh md:border-r md:border-b-0 print:hidden">
        <Link
          to="/"
          go={go}
          className="mb-3 flex h-9 items-center gap-2 rounded-md px-1.5 text-[14px] font-medium"
        >
          <span
            aria-hidden="true"
            className="grid size-5 place-items-center rounded-[5px] bg-primary text-[11px] font-semibold text-primary-foreground"
          >
            v
          </span>
          videorecap
        </Link>
        <nav aria-label={t.mainNav} className="space-y-px">
          <Link to="/" go={go} current={path === "/"} className={nav}>
            <Plus aria-hidden="true" />
            {t.newReport}
          </Link>
          <Link to="/settings" go={go} current={path === "/settings"} className={nav}>
            <Settings2 aria-hidden="true" />
            {t.settings}
          </Link>
        </nav>
        <JobList jobs={jobs} error={error} selectedId={jobId} go={go} />
        <LanguageSwitch value={lang} onChange={switchLang} />
      </aside>
      <main className="min-w-0">{main}</main>
    </div>
  );
}
