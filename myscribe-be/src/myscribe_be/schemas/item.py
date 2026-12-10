import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict

from myscribe_be.schemas.folder import FolderBreadcrumb

ItemLanguage = Literal["id", "en"]
ItemStatus = Literal["queued", "transcribing", "completed", "failed"]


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


class ItemDetail(ItemRead):
    breadcrumbs: list[FolderBreadcrumb]
    segments: list[TranscriptSegmentRead]
