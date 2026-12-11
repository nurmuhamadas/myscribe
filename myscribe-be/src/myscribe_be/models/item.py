import uuid
from datetime import UTC, datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    Text,
    Uuid,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from myscribe_be.db import Base


class Item(Base):
    __tablename__ = "items"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
    )
    folder_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    audio_storage_path: Mapped[str] = mapped_column(String(512), nullable=False)
    audio_original_extension: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    audio_content_type: Mapped[str | None] = mapped_column(String(255), nullable=True)
    duration_seconds: Mapped[float] = mapped_column(Float, nullable=False)
    language: Mapped[str] = mapped_column(String(8), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="queued")
    progress: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(UTC),
        server_default=func.now(),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(UTC),
        server_default=func.now(),
        onupdate=func.now(),
    )

    __table_args__ = (
        ForeignKeyConstraint(
            ["project_id", "folder_id"],
            ["folders.project_id", "folders.id"],
            ondelete="CASCADE",
            name="fk_items_folder_same_project",
        ),
        CheckConstraint("language IN ('id', 'en')", name="language_valid"),
        CheckConstraint(
            "status IN ('queued', 'transcribing', 'completed', 'failed')",
            name="status_valid",
        ),
        CheckConstraint("progress >= 0 AND progress <= 100", name="progress_range"),
        CheckConstraint("duration_seconds >= 0", name="duration_non_negative"),
        Index("ix_items_project_id_folder_id", "project_id", "folder_id"),
        Index("ix_items_status_created_at", "status", "created_at"),
        Index(
            "uq_items_root_lower_name",
            project_id,
            func.lower(name),
            unique=True,
            postgresql_where=folder_id.is_(None),
        ),
        Index(
            "uq_items_folder_lower_name",
            project_id,
            folder_id,
            func.lower(name),
            unique=True,
            postgresql_where=folder_id.is_not(None),
        ),
    )
