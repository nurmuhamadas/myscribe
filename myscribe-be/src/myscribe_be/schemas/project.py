import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, field_validator


def _validate_project_name(value: str) -> str:
    trimmed = value.strip()
    if not trimmed:
        raise ValueError("Project name must not be empty.")
    if len(trimmed) > 255:
        raise ValueError("Project name must be at most 255 characters.")
    return trimmed


def _normalize_description(value: str | None) -> str | None:
    if value is None:
        return None
    trimmed = value.strip()
    return trimmed or None


class ProjectCreate(BaseModel):
    name: str
    description: str | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        return _validate_project_name(value)

    @field_validator("description")
    @classmethod
    def normalize_description(cls, value: str | None) -> str | None:
        return _normalize_description(value)


class ProjectUpdate(BaseModel):
    name: str | None = None
    description: str | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("Project name must not be empty.")
        return _validate_project_name(value)

    @field_validator("description")
    @classmethod
    def normalize_description(cls, value: str | None) -> str | None:
        return _normalize_description(value)


class ProjectRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    description: str | None
    folder_count: int = 0
    item_count: int = 0
    created_at: datetime
    updated_at: datetime
