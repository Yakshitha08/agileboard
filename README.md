# AgileBoard

A small agile project management tool for teams of up to 10 people.
Work is organised as **Project → User Story → Task**.

## Live Demo
- **Frontend Application:** https://frontend-liart-six-tw7zwv6eas.vercel.app/
- **Backend API (Base URL):** https://agileboard-production.up.railway.app
- **Interactive API Documentation (Swagger UI):** https://agileboard-production.up.railway.app/docs
- **Alternative API Documentation (ReDoc):** https://agileboard-production.up.railway.app/redoc

## Features
- Register (with a shared team code), log in, log out
- Create, view, edit and delete projects, stories and tasks
- Status for stories and tasks, priority for stories, assignee and due date for tasks
- Filter tasks by status
- Progress report generated in the background, with retries

## Setup
Requirements: Python 3.11+ and Node.js 22.12+.

### Backend
```bash
cd backend
python -m venv .venv
source .venv/bin/activate          # Windows PowerShell: .venv\Scripts\Activate.ps1
pip install -r requirements.txt
export TEAM_CODE=choose-a-secret   # Windows PowerShell: $env:TEAM_CODE="choose-a-secret"
uvicorn app.main:app --reload
```
The API runs at http://localhost:8000.

### Frontend (second terminal)
```bash
cd frontend
npm install
npm run dev
```
Open http://localhost:5173 and register using your team code.

### Tests
```bash
cd backend
python -m pytest -q
```

### Configuration
| Variable | Default | Purpose |
|---|---|---|
| `TEAM_CODE` | none (required) | Code needed to register |
| `DATABASE_URL` | `sqlite:///./agile.db` | Database location |
| `CORS_ORIGINS` | `http://localhost:5173` | Allowed frontend origins, comma separated |
| `VITE_API_URL` | `http://localhost:8000` | API address used by the frontend |

## Architecture
```
React (Vite)  --REST/JSON-->  FastAPI  --SQLAlchemy-->  SQLite
                                 |                        ^
                                 +--> worker thread ------+
                                      (report_jobs table as queue)
```
| File | Responsibility |
|---|---|
| `backend/app/main.py` | Routes |
| `backend/app/models.py` | Tables |
| `backend/app/schemas.py` | Validation and response shapes |
| `backend/app/auth.py` | Password hashing and tokens |
| `backend/app/worker.py` | Background jobs |
| `frontend/src/App.jsx` | User interface |

## API documentation
Interactive docs: http://localhost:8000/docs (click **Authorize** and paste a token).
All routes except register and login need `Authorization: Bearer <token>`.

| Method | Path | Purpose |
|---|---|---|
| POST | `/auth/register`, `/auth/login` | Get a token |
| POST | `/auth/logout` | Revoke the token |
| GET | `/users` | Team members |
| GET, POST | `/projects` | List or create projects |
| GET | `/projects/{id}` | Full tree: project, stories, tasks |
| PATCH, DELETE | `/projects/{id}` | Update or delete |
| POST | `/projects/{id}/stories` | Create a story |
| PATCH, DELETE | `/stories/{id}` | Update or delete |
| POST | `/stories/{id}/tasks` | Create a task |
| PATCH, DELETE | `/tasks/{id}` | Update or delete |
| POST | `/projects/{id}/reports` | Queue a report (returns 202) |
| GET | `/reports/{id}` | Job status and result |

Errors: 401 not logged in, 403 not allowed, 404 not found, 409 duplicate, 422 invalid input, 429 too many login attempts.

## Database schema
| Table | Columns |
|---|---|
| `users` | id, username (unique), password_hash |
| `sessions` | token_hash (PK), user_id → users, expires_at |
| `projects` | id, name, description, created_at |
| `stories` | id, project_id → projects, title, description, status, priority, created_at |
| `tasks` | id, story_id → stories, title, description, status, assignee_id → users, due_date, created_at |
| `report_jobs` | id, project_id → projects, status, attempts, run_after, result (JSON), error, created_at |

Deleting a project removes its stories, tasks and report jobs. Deleting a user would leave their tasks unassigned.
Times are stored in UTC.

## Background workflow
1. `POST /projects/{id}/reports` saves a `pending` job and returns immediately.
2. A worker thread picks it up and marks it `running`.
3. On success the job becomes `done` with the result.
4. On failure it is retried after 2s, then 4s. After 3 attempts it is `failed`.
5. Jobs left `running` by a crash are recovered at startup.

The frontend polls the job once a second until it finishes.

## Design decisions and tradeoffs
- **SQLite:** no server to install and enough for 10 users. PostgreSQL would be the next step for more concurrency.
- **Database-backed queue instead of Celery/Redis:** fewer moving parts, and jobs survive restarts. It assumes a single API process.
- **One shared workspace:** every member can see and edit every project, which suits a small trusted team. There are no roles.
- **Opaque tokens instead of JWT:** logout revokes a token immediately, at the cost of a database lookup per request.
- **No migrations:** tables are created at startup. Schema changes would need Alembic.
- **Independent statuses:** finishing all tasks does not automatically close the story; the team decides.

## Security considerations
- Passwords hashed with scrypt and a random salt
- Only a SHA-256 hash of each token is stored; tokens expire after 12 hours
- Registration needs a team code and is capped at 10 users
- Temporary lockout after 5 failed logins per username
- Input validated with length limits; unknown fields rejected
- SQLAlchemy parameterised queries; React escapes output
- CORS limited to configured origins
- Internal errors are logged, not shown to users

**Known limits:** run behind HTTPS in any real deployment. The lockout is held in memory and can be used to lock someone out on purpose. There is no per-IP rate limit. The token is kept in `sessionStorage`, so an XSS bug could read it.

## AI usage
I used Claude (an AI assistant) to generate the initial code, tests and documentation.

## What I would improve next
- Roles and per-project membership
- Editing descriptions in the UI (the API already supports them)
- Drag-and-drop board view and sprints
- Email reminders for overdue tasks
- Alembic migrations, PostgreSQL, Docker and CI
- A separate worker process
