"""Background report generation.

The report_jobs table is the queue, so pending work survives a restart.
A failed attempt is retried with exponential backoff, up to MAX_ATTEMPTS.
"""
import logging
import threading
from collections import Counter
from datetime import date, timedelta

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .database import SessionLocal
from .models import Project, ReportJob, utcnow

log = logging.getLogger("worker")
MAX_ATTEMPTS = 3
BACKOFF_SECONDS = 2
POLL_SECONDS = 1


def build_report(db: Session, project_id: int) -> dict:
    project = db.get(Project, project_id)
    if project is None:
        raise ValueError("Project not found")
    tasks = [task for story in project.stories for task in story.tasks]
    done = sum(task.status == "done" for task in tasks)
    overdue = [
        task.title for task in tasks
        if task.due_date and task.due_date < date.today() and task.status != "done"
    ]
    return {
        "generated_at": utcnow().isoformat(timespec="seconds") + "Z",
        "stories_by_status": dict(Counter(s.status for s in project.stories)),
        "tasks_by_status": dict(Counter(t.status for t in tasks)),
        "completion_percent": round(100 * done / len(tasks)) if tasks else 0,
        "overdue_tasks": overdue,
    }


def process_next_job() -> bool:
    """Run one due job. Returns False when there is nothing to do."""
    with SessionLocal() as db:
        job = db.scalar(
            select(ReportJob)
            .where(ReportJob.status == "pending", ReportJob.run_after <= utcnow())
            .order_by(ReportJob.id).limit(1)
        )
        if job is None:
            return False
        job_id, project_id = job.id, job.project_id
        job.status = "running"
        job.attempts += 1
        db.commit()
        try:
            job.result = build_report(db, project_id)
            job.status, job.error = "done", None
            db.commit()
        except Exception:
            log.exception("Report job %s failed", job_id)
            db.rollback()
            job = db.get(ReportJob, job_id)
            if job is None:  # project was deleted while the job ran
                return True
            job.error = "Report generation failed"
            if job.attempts >= MAX_ATTEMPTS:
                job.status = "failed"
            else:
                job.status = "pending"
                job.run_after = utcnow() + timedelta(
                    seconds=BACKOFF_SECONDS * 2 ** (job.attempts - 1))
            db.commit()
    return True


def recover_interrupted_jobs() -> None:
    """Jobs left 'running' by a crash go back to the queue (or fail if exhausted)."""
    with SessionLocal() as db:
        running = ReportJob.status == "running"
        db.execute(update(ReportJob).where(running, ReportJob.attempts >= MAX_ATTEMPTS)
                   .values(status="failed", error="Interrupted by restart"))
        db.execute(update(ReportJob).where(running).values(status="pending"))
        db.commit()


def run_worker(stop: threading.Event) -> None:
    while not stop.is_set():
        try:
            if process_next_job():
                continue
        except Exception:
            log.exception("Worker loop error")
        stop.wait(POLL_SECONDS)
