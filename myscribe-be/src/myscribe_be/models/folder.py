import uuid
from datetime import datetime

from sqlalchemy import (
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from myscribe_be.db import Base


class Folder(Base):
    __tablename__ = "folders"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    project_id: Mapped[uuid.UUID] = mapped_column(
        Uuid,
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
    )
    parent_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    __table_args__ = (
        UniqueConstraint("project_id", "id", name="uq_folders_project_id_id"),
        ForeignKeyConstraint(
            ["project_id", "parent_id"],
            ["folders.project_id", "folders.id"],
            ondelete="CASCADE",
            name="fk_folders_parent_same_project",
        ),
        Index("ix_folders_project_id_parent_id", "project_id", "parent_id"),
        Index(
            "uq_folders_root_lower_name",
            project_id,
            func.lower(name),
            unique=True,
            postgresql_where=parent_id.is_(None),
        ),
        Index(
            "uq_folders_child_lower_name",
            project_id,
            parent_id,
            func.lower(name),
            unique=True,
            postgresql_where=parent_id.is_not(None),
        ),
    )
