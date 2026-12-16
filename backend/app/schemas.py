"""Request and response shapes. Pydantic rejects invalid input with HTTP 422."""
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from typing_extensions import Annotated

Status = Literal["todo", "in_progress", "done"]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Text = Annotated[str, StringConstraints(max_length=5000)]
Priority = Annotated[int, Field(ge=1, le=3)]


class In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Out(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class Patch(In):
    """Partial update: fields may be left out, but required ones cannot be null."""

    @field_validator("name", "title", "description", "status", "priority", check_fields=False)
    @classmethod
    def not_null(cls, value):
        if value is None:
            raise ValueError("cannot be null")
        return value


class RegisterIn(In):
    username: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_]{3,30}$")]
    password: Annotated[str, StringConstraints(min_length=8, max_length=128)]
    team_code: str


class LoginIn(In):
    username: Annotated[str, StringConstraints(max_length=30)]
    password: Annotated[str, StringConstraints(max_length=128)]


class TokenOut(BaseModel):
    token: str
    username: str


class UserOut(Out):
    id: int
    username: str


class ProjectIn(In):
    name: Name
    description: Text = ""


class ProjectPatch(Patch):
    name: Name | None = None
    description: Text | None = None


class ProjectOut(Out):
    id: int
    name: str
    description: str
    created_at: datetime


class StoryIn(In):
    title: Title
    description: Text = ""
    status: Status = "todo"
    priority: Priority = 2


class StoryPatch(Patch):
    title: Title | None = None
    description: Text | None = None
    status: Status | None = None
    priority: Priority | None = None


class TaskIn(In):
    title: Title
    description: Text = ""
    status: Status = "todo"
    assignee_id: int | None = None
    due_date: date | None = None


class TaskPatch(Patch):
    title: Title | None = None
    description: Text | None = None
    status: Status | None = None
    assignee_id: int | None = None
    due_date: date | None = None


class TaskOut(Out):
    id: int
    story_id: int
    title: str
    description: str
    status: Status
    assignee_id: int | None
    due_date: date | None


class StoryOut(Out):
    id: int
    project_id: int
    title: str
    description: str
    status: Status
    priority: int


class StoryTreeOut(StoryOut):
    tasks: list[TaskOut]


class ProjectTreeOut(ProjectOut):
    stories: list[StoryTreeOut]


class JobOut(Out):
    id: int
    project_id: int
    status: str
    attempts: int
    result: dict | None
    error: str | None
    created_at: datetime
