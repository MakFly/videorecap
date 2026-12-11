import threading

from videorecap.jobs.store import (
    UrlSource,
    create_job,
    delete_job,
    job_dir,
    list_jobs,
    read_job,
    save_job,
    view_job,
)


def make():
    return create_job(
        title="t", source=UrlSource(url="https://example.com/v"), type="generique", images=False
    )


def test_a_job_is_written_listed_viewed_with_its_steps_then_deleted():
    job = make()
    (job_dir(job.id) / "source.m4a").write_text("x")
    (job_dir(job.id) / "transcript.txt.part").write_text("half")
    view = view_job(read_job(job.id) or job)
    assert [f"{s['name']}:{s['state']}" for s in view["steps"]] == [
        "source:done",
        "transcript:pending",
        "report:pending",
    ]
    assert [j.id for j in list_jobs()] == [job.id]
    delete_job(job.id)
    assert read_job(job.id) is None


def test_an_id_with_a_path_separator_is_refused():
    assert read_job("../etc") is None
    assert read_job("abc\n") is None


def test_the_job_json_keeps_the_camel_case_keys_and_omits_a_missing_hint():
    job = make()
    raw = (job_dir(job.id) / "job.json").read_text()
    assert '"createdAt"' in raw
    assert '"hint"' not in raw


def test_a_job_json_replaced_while_being_read_comes_back_whole():
    job = make()
    done = threading.Event()

    def writer():
        i = 0
        while not done.is_set():
            save_job(job.with_(status="queued" if i % 2 else "running", title="t" * (i % 50)))
            i += 1

    thread = threading.Thread(target=writer)
    thread.start()
    try:
        for _ in range(200):
            assert read_job(job.id) is not None
    finally:
        done.set()
        thread.join()
