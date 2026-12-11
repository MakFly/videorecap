import asyncio
import time
from typing import Any

from ..config import load_settings
from ..logger import log
from ..pipeline.run import Deps, real_deps, run_job
from .store import Job, list_jobs, read_job, save_job


class Queue:
    """One job at a time (one GPU), in arrival order. State lives in each job.json."""

    def __init__(self, deps: Deps | None = None) -> None:
        self.deps = deps or real_deps()
        self._waiting: list[str] = []
        self._current: str | None = None
        self._running: asyncio.Task[None] | None = None
        self._stopping: str | None = None
        self._pump: asyncio.Task[None] | None = None

    def recover(self) -> None:
        """After a restart nothing is running: mark what was in flight as interrupted."""
        for job in list_jobs():
            if job.status in ("running", "queued"):
                log.warning(
                    "traitement interrompu par un arrêt", job=job.id, title=job.title, step=job.step
                )
                save_job(job.with_(status="interrupted", progress=None))

    def is_busy(self, job_id: str) -> bool:
        return self._current == job_id or job_id in self._waiting

    def enqueue(self, job: Job) -> None:
        save_job(job.with_(status="queued", error=None, progress=None))
        self._waiting.append(job.id)
        log.info(
            "traitement en file",
            job=job.id,
            title=job.title,
            type=job.type,
            images=job.images,
            waiting=len(self._waiting),
        )
        if self._pump is None or self._pump.done():
            self._pump = asyncio.create_task(self._run())

    def stop(self, job_id: str) -> bool:
        """A waiting job leaves the queue; the running one has its process or request killed."""
        if self._current == job_id and self._running is not None:
            self._stopping = job_id
            self._running.cancel()
            return True
        if job_id not in self._waiting:
            return False
        self._waiting.remove(job_id)
        job = read_job(job_id)
        if job:
            save_job(job.with_(status="stopped", progress=None))
        log.info("traitement retiré de la file", job=job_id)
        return True

    async def drained(self) -> None:
        """Returns when the queue is empty (tests and the CLI wait on it)."""
        if self._pump is not None:
            await self._pump

    async def _run(self) -> None:
        while self._waiting:
            job_id = self._waiting.pop(0)
            self._current = job_id
            try:
                await self._run_one(job_id)
            finally:
                self._current = None
                self._running = None
                self._stopping = None

    async def _run_one(self, job_id: str) -> None:
        job = read_job(job_id)
        if job is None:
            return
        state = {"job": job.with_(status="running")}
        save_job(state["job"])
        started = time.monotonic()
        log.info("traitement démarré", job=job_id, title=job.title)

        def update(**patch: Any) -> None:
            state["job"] = state["job"].with_(**patch)
            save_job(state["job"])

        self._running = asyncio.create_task(
            run_job(state["job"], load_settings(), update, self.deps)
        )
        try:
            await self._running
        except asyncio.CancelledError:
            if self._stopping != job_id:
                raise
            log.info("traitement arrêté", job=job_id, step=state["job"].step)
            save_job(state["job"].with_(status="stopped", progress=None, error=None))
            return
        except Exception as error:
            log.error("traitement en échec", job=job_id, step=state["job"].step, reason=str(error))
            save_job(state["job"].with_(status="failed", progress=None, error=str(error)))
            return
        save_job(state["job"].with_(status="done", step=None, progress=None))
        log.info("traitement fini", job=job_id, s=round(time.monotonic() - started))
