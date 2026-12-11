import { type JobView, STATUS_LABELS, STEP_LABELS } from "../api.ts";
import { Link, type Navigate } from "../app.tsx";
import { Skeleton } from "./ui/skeleton.tsx";

function statusLine(job: JobView): string {
  if (job.status === "running" && job.step) {
    const pct = job.progress !== null ? ` ${Math.round(job.progress * 100)} %` : "";
    return `${STEP_LABELS[job.step]}${pct}`;
  }
  return STATUS_LABELS[job.status] ?? job.status;
}

/** Status dot: color carries the state, the line under the title says it in words. */
const DOT: Record<string, string> = {
  queued: "border border-faint",
  running: "bg-info animate-pulse",
  done: "bg-success",
  failed: "bg-destructive",
  interrupted: "border border-warning",
  stopped: "bg-warning",
};

export function JobList(props: {
  jobs: JobView[] | null;
  error: string | null;
  selectedId: string | null;
  go: Navigate;
}) {
  const { jobs, error } = props;
  const waiting = jobs?.filter((j) => j.status === "queued").length ?? 0;
  return (
    <section aria-labelledby="queue-title" className="mt-4 flex min-h-0 flex-1 flex-col">
      <div className="flex h-6 items-center justify-between px-1.5">
        <h2 id="queue-title" className="text-[12.5px] font-normal text-faint">
          File et historique
        </h2>
        {waiting > 0 && (
          <span className="text-[12px] text-muted-foreground">{waiting} en attente</span>
        )}
      </div>
      {error && (
        <p
          role="alert"
          className="mx-1.5 mt-1 rounded-md bg-destructive-soft px-2.5 py-2 text-[12px] text-destructive"
        >
          {error}
        </p>
      )}
      {jobs === null && !error && (
        <ul aria-busy="true" aria-label="Chargement de la file" className="mt-1 space-y-1 px-1.5">
          {[0, 1, 2].map((i) => (
            <li key={i}>
              <Skeleton className="h-9" />
            </li>
          ))}
        </ul>
      )}
      {jobs?.length === 0 && (
        <p className="px-1.5 pt-1 text-[12px] text-muted-foreground">
          Aucun traitement. Le premier apparaîtra ici dès son lancement.
        </p>
      )}
      {jobs && jobs.length > 0 && (
        <ul className="-mx-0.5 mt-0.5 max-h-52 min-h-0 flex-1 space-y-px overflow-y-auto px-0.5 pb-2 md:max-h-none">
          {jobs.map((job) => (
            <li key={job.id}>
              <Link
                to={`/jobs/${job.id}`}
                go={props.go}
                current={job.id === props.selectedId}
                className="grid grid-cols-[0.5rem_minmax(0,1fr)] items-start gap-x-2 rounded-md px-1.5 py-1.5 text-text transition-colors duration-[140ms] hover:bg-wash hover:text-foreground aria-[current=page]:bg-fill aria-[current=page]:text-foreground"
              >
                <span
                  aria-hidden="true"
                  className={`mt-[6px] size-2 rounded-full ${DOT[job.status] ?? ""}`}
                />
                <span className="min-w-0">
                  <span className="block truncate leading-5" title={job.title}>
                    {job.title}
                  </span>
                  <span
                    className={`block truncate text-[12px] leading-4 ${job.status === "failed" ? "text-destructive" : "text-muted-foreground"}`}
                  >
                    {statusLine(job)}
                    {job.status === "failed" && job.error ? ` : ${job.error}` : ""}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
