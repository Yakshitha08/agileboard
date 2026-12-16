"""REST API for Project -> User Story -> Task."""
import hmac
import os
import threading
import time
from contextlib import asynccontextmanager

from fastapi import APIRouter, Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from . import auth, schemas
from .database import Base, engine, get_db
from .models import AuthSession, Project, ReportJob, Story, Task, User
from .worker import recover_interrupted_jobs, run_worker

MAX_USERS = 10
MAX_LOGIN_FAILURES = 5
LOCKOUT_SECONDS = 60
failed_logins: dict[str, list[float]] = {}


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if not os.getenv("TEAM_CODE"):
        raise RuntimeError("Set the TEAM_CODE environment variable before starting")
    Base.metadata.create_all(engine)
    recover_interrupted_jobs()
    stop = threading.Event()
    thread = threading.Thread(target=run_worker, args=(stop,), daemon=True)
    thread.start()
    yield
    stop.set()
    thread.join(timeout=5)


app = FastAPI(title="AgileBoard API", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("CORS_ORIGINS", "http://localhost:5173").split(","),
    allow_methods=["*"],
    allow_headers=["Authorization", "Content-Type"],
)


def get_or_404(db: Session, model, item_id: int):
    item = db.get(model, item_id)
    if item is None:
        raise HTTPException(404, f"{model.__name__} not found")
    return item


def save(db: Session, item):
    db.add(item)
    db.commit()
    return item


def apply_patch(db: Session, item, data: schemas.Patch):
    for key, value in data.model_dump(exclude_unset=True).items():
        setattr(item, key, value)
    return save(db, item)


def check_assignee(db: Session, user_id: int | None):
    if user_id is not None and db.get(User, user_id) is None:
        raise HTTPException(422, "Assignee does not exist")


# ---------- Auth ----------
@app.post("/auth/register", response_model=schemas.TokenOut, status_code=201, tags=["auth"])
def register(data: schemas.RegisterIn, db: Session = Depends(get_db)):
    if not hmac.compare_digest(data.team_code.encode(), os.environ["TEAM_CODE"].encode()):
        raise HTTPException(403, "Wrong team code")
    if len(db.scalars(select(User.id)).all()) >= MAX_USERS:
        raise HTTPException(403, "Team is full")
    user = User(username=data.username.lower(),
                password_hash=auth.hash_password(data.password))
    try:
        save(db, user)
    except IntegrityError:
        raise HTTPException(409, "Username already taken")
    return {"token": auth.create_session(db, user), "username": user.username}


@app.post("/auth/login", response_model=schemas.TokenOut, tags=["auth"])
def login(data: schemas.LoginIn, db: Session = Depends(get_db)):
    username = data.username.lower()
    now = time.monotonic()
    recent = [t for t in failed_logins.get(username, []) if now - t < LOCKOUT_SECONDS]
    if len(recent) >= MAX_LOGIN_FAILURES:
        raise HTTPException(429, "Too many attempts. Try again in a minute.")
    user = db.scalar(select(User).where(User.username == username))
    if user is None or not auth.verify_password(data.password, user.password_hash):
        failed_logins[username] = recent + [now]
        raise HTTPException(401, "Wrong username or password")
    failed_logins.pop(username, None)
    return {"token": auth.create_session(db, user), "username": user.username}


# Every route below needs a valid token.
api = APIRouter(dependencies=[Depends(auth.current_session)])


@api.post("/auth/logout", status_code=204, tags=["auth"])
def logout(session: AuthSession = Depends(auth.current_session),
           db: Session = Depends(get_db)):
    db.delete(db.merge(session))
    db.commit()


@api.get("/users", response_model=list[schemas.UserOut], tags=["users"])
def list_users(db: Session = Depends(get_db)):
    return db.scalars(select(User).order_by(User.username)).all()


# ---------- Projects ----------
@api.get("/projects", response_model=list[schemas.ProjectOut], tags=["projects"])
def list_projects(db: Session = Depends(get_db)):
    return db.scalars(select(Project).order_by(Project.id)).all()


@api.post("/projects", response_model=schemas.ProjectOut, status_code=201, tags=["projects"])
def create_project(data: schemas.ProjectIn, db: Session = Depends(get_db)):
    return save(db, Project(**data.model_dump()))


@api.get("/projects/{project_id}", response_model=schemas.ProjectTreeOut, tags=["projects"])
def get_project_tree(project_id: int, db: Session = Depends(get_db)):
    project = db.scalar(
        select(Project).where(Project.id == project_id)
        .options(selectinload(Project.stories).selectinload(Story.tasks))
    )
    if project is None:
        raise HTTPException(404, "Project not found")
    return project


@api.patch("/projects/{project_id}", response_model=schemas.ProjectOut, tags=["projects"])
def update_project(project_id: int, data: schemas.ProjectPatch, db: Session = Depends(get_db)):
    return apply_patch(db, get_or_404(db, Project, project_id), data)


@api.delete("/projects/{project_id}", status_code=204, tags=["projects"])
def delete_project(project_id: int, db: Session = Depends(get_db)):
    db.delete(get_or_404(db, Project, project_id))
    db.commit()


# ---------- Stories ----------
@api.post("/projects/{project_id}/stories", response_model=schemas.StoryOut,
          status_code=201, tags=["stories"])
def create_story(project_id: int, data: schemas.StoryIn, db: Session = Depends(get_db)):
    get_or_404(db, Project, project_id)
    return save(db, Story(project_id=project_id, **data.model_dump()))


@api.patch("/stories/{story_id}", response_model=schemas.StoryOut, tags=["stories"])
def update_story(story_id: int, data: schemas.StoryPatch, db: Session = Depends(get_db)):
    return apply_patch(db, get_or_404(db, Story, story_id), data)


@api.delete("/stories/{story_id}", status_code=204, tags=["stories"])
def delete_story(story_id: int, db: Session = Depends(get_db)):
    db.delete(get_or_404(db, Story, story_id))
    db.commit()


# ---------- Tasks ----------
@api.post("/stories/{story_id}/tasks", response_model=schemas.TaskOut,
          status_code=201, tags=["tasks"])
def create_task(story_id: int, data: schemas.TaskIn, db: Session = Depends(get_db)):
    get_or_404(db, Story, story_id)
    check_assignee(db, data.assignee_id)
    return save(db, Task(story_id=story_id, **data.model_dump()))


@api.patch("/tasks/{task_id}", response_model=schemas.TaskOut, tags=["tasks"])
def update_task(task_id: int, data: schemas.TaskPatch, db: Session = Depends(get_db)):
    task = get_or_404(db, Task, task_id)
    check_assignee(db, data.assignee_id)
    return apply_patch(db, task, data)


@api.delete("/tasks/{task_id}", status_code=204, tags=["tasks"])
def delete_task(task_id: int, db: Session = Depends(get_db)):
    db.delete(get_or_404(db, Task, task_id))
    db.commit()


# ---------- Background reports ----------
@api.post("/projects/{project_id}/reports", response_model=schemas.JobOut,
          status_code=202, tags=["reports"])
def request_report(project_id: int, db: Session = Depends(get_db)):
    get_or_404(db, Project, project_id)
    return save(db, ReportJob(project_id=project_id))


@api.get("/reports/{job_id}", response_model=schemas.JobOut, tags=["reports"])
def get_report(job_id: int, db: Session = Depends(get_db)):
    return get_or_404(db, ReportJob, job_id)


app.include_router(api)
