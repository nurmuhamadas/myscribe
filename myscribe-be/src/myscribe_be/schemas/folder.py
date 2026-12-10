import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, field_validator


def _validate_folder_name(value: str) -> str:
    trimmed = value.strip()
    if not trimmed:
        raise ValueError("Folder name must not be empty.")
    if len(trimmed) > 255:
        raise ValueError("Folder name must be at most 255 characters.")
    return trimmed


class FolderCreate(BaseModel):
    name: str
    parent_id: uuid.UUID | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        return _validate_folder_name(value)


class FolderUpdate(BaseModel):
    name: str | None = None
    parent_id: uuid.UUID | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("Folder name must not be empty.")
        return _validate_folder_name(value)


class FolderRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    project_id: uuid.UUID
    parent_id: uuid.UUID | None
    name: str
    created_at: datetime
    updated_at: datetime


class FolderBreadcrumb(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str


class FolderDetail(FolderRead):
    breadcrumbs: list[FolderBreadcrumb]
    folders: list[FolderRead]
