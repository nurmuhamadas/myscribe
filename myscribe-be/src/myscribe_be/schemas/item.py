import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, field_validator

from myscribe_be.schemas.folder import FolderBreadcrumb

ItemLanguage = Literal["id", "en"]
ItemStatus = Literal["queued", "transcribing", "completed", "failed"]
ExportFormat = Literal["txt", "csv", "srt"]


def _validate_item_name(value: str) -> str:
    trimmed = value.strip()
    if not trimmed:
        raise ValueError("Item name must not be empty.")
    if len(trimmed) > 255:
        raise ValueError("Item name must be at most 255 characters.")
    return trimmed


class ItemUpdate(BaseModel):
    name: str | None = None

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("Item name must not be empty.")
        return _validate_item_name(value)


class ItemRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    project_id: uuid.UUID
    folder_id: uuid.UUID | None
    name: str
    language: ItemLanguage
    duration_seconds: float
    status: ItemStatus
    progress: int
    error_message: str | None
    audio_original_extension: str
    created_at: datetime
    updated_at: datetime


class TranscriptSegmentRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    position: int
    start_time: float
    end_time: float
    text: str


class TranscriptSegmentUpdate(BaseModel):
    id: uuid.UUID
    text: str


class TranscriptUpdate(BaseModel):
    segments: list[TranscriptSegmentUpdate]


class ItemDetail(ItemRead):
    breadcrumbs: list[FolderBreadcrumb]
    segments: list[TranscriptSegmentRead]
