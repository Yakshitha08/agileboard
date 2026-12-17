import os
import tempfile
import time

os.environ["DATABASE_URL"] = f"sqlite:///{tempfile.mkdtemp()}/test.db"
os.environ["TEAM_CODE"] = "test-code"

import pytest
from fastapi.testclient import TestClient

from app import worker
from app.database import Base, engine
from app.main import app, failed_logins


@pytest.fixture
def client(monkeypatch):
    Base.metadata.drop_all(engine)
    failed_logins.clear()
    # Tests drive the worker by hand so results are predictable.
    monkeypatch.setattr("app.main.run_worker", lambda stop: None)
    with TestClient(app) as c:
        res = c.post("/auth/register", json={
            "username": "love", "password": "password123", "team_code": "test-code"})
        c.headers["Authorization"] = f"Bearer {res.json()['token']}"
        yield c


def make_tree(client):
    project = client.post("/projects", json={"name": "Demo"}).json()
    story = client.post(f"/projects/{project['id']}/stories", json={"title": "Login"}).json()
    task = client.post(f"/stories/{story['id']}/tasks",
                       json={"title": "Form", "due_date": "2000-01-01"}).json()
    return project, story, task


def test_hierarchy_and_update(client):
    project, _, task = make_tree(client)
    assert client.patch(f"/tasks/{task['id']}", json={"status": "done"}).status_code == 200
    tree = client.get(f"/projects/{project['id']}").json()
    assert tree["stories"][0]["tasks"][0]["status"] == "done"


def test_delete_cascades(client):
    project, _, task = make_tree(client)
    assert client.delete(f"/projects/{project['id']}").status_code == 204
    assert client.patch(f"/tasks/{task['id']}", json={"status": "done"}).status_code == 404


def test_validation_and_auth(client):
    _, _, task = make_tree(client)
    url = f"/tasks/{task['id']}"
    assert client.patch(url, json={"status": "nope"}).status_code == 422
    assert client.patch(url, json={"title": None}).status_code == 422
    assert client.patch(url, json={"assignee_id": 999}).status_code == 422
    client.headers.pop("Authorization")
    assert client.get("/projects").status_code == 401
    bad = {"username": "eve", "password": "password123", "team_code": "wrong"}
    assert client.post("/auth/register", json=bad).status_code == 403


def test_login_lockout_and_logout(client):
    wrong = {"username": "love", "password": "nope"}
    codes = [client.post("/auth/login", json=wrong).status_code for _ in range(6)]
    assert codes == [401] * 5 + [429]
    assert client.post("/auth/logout").status_code == 204
    assert client.get("/projects").status_code == 401


def test_report_job(client):
    project, _, _ = make_tree(client)
    res = client.post(f"/projects/{project['id']}/reports")
    assert res.status_code == 202 and res.json()["status"] == "pending"
    assert worker.process_next_job()
    job = client.get(f"/reports/{res.json()['id']}").json()
    assert job["status"] == "done"
    assert job["result"]["overdue_tasks"] == ["Form"]


def test_report_retries_then_fails(client, monkeypatch):
    project, _, _ = make_tree(client)
    job_id = client.post(f"/projects/{project['id']}/reports").json()["id"]

    def broken(*_):
        raise RuntimeError("boom")

    monkeypatch.setattr(worker, "build_report", broken)
    monkeypatch.setattr(worker, "BACKOFF_SECONDS", 0)
    for _ in range(worker.MAX_ATTEMPTS):
        time.sleep(0.01)
        assert worker.process_next_job()
    job = client.get(f"/reports/{job_id}").json()
    assert (job["status"], job["attempts"]) == ("failed", 3)
    assert not worker.process_next_job()

def test_recover_interrupted_jobs(client):
    project, _, _ = make_tree(client)

    # Create two report jobs.
    first_id = client.post(
        f"/projects/{project['id']}/reports"
    ).json()["id"]

    second_id = client.post(
        f"/projects/{project['id']}/reports"
    ).json()["id"]

    # Simulate both jobs being interrupted while running.
    with worker.SessionLocal() as db:
        first = db.get(worker.ReportJob, first_id)
        first.status = "running"
        first.attempts = 1

        second = db.get(worker.ReportJob, second_id)
        second.status = "running"
        second.attempts = worker.MAX_ATTEMPTS

        db.commit()

    # Simulate application startup recovery.
    worker.recover_interrupted_jobs()

    first_job = client.get(f"/reports/{first_id}").json()
    second_job = client.get(f"/reports/{second_id}").json()

    # A job with retries remaining should return to pending.
    assert first_job["status"] == "pending"
    assert first_job["attempts"] == 1

    # A job that exhausted its retries should become failed.
    assert second_job["status"] == "failed"
    assert second_job["attempts"] == worker.MAX_ATTEMPTS

