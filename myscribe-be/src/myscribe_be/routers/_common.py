import uuid
from collections.abc import Iterable
from pathlib import Path

from fastapi import HTTPException, Request, status
from psycopg.errors import UniqueViolation
from sqlalchemy import literal, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from myscribe_be.models.folder import Folder
from myscribe_be.models.item import Item
from myscribe_be.models.project import Project
from myscribe_be.models.transcript_segment import TranscriptSegment
from myscribe_be.schemas.folder import FolderBreadcrumb


async def commit_or_409(db: AsyncSession, detail: str) -> None:
    try:
        await db.commit()
    except IntegrityError as exc:
        await db.rollback()
        if isinstance(exc.orig, UniqueViolation):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=detail,
            ) from exc
        raise


async def get_project_or_404(db: AsyncSession, project_id: uuid.UUID) -> Project:
    project = await db.get(Project, project_id)
    if project is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Project not found.",
        )
    return project


async def get_folder_or_404(db: AsyncSession, folder_id: uuid.UUID) -> Folder:
    folder = await db.get(Folder, folder_id)
    if folder is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Folder not found.",
        )
    return folder


async def get_item_or_404(db: AsyncSession, item_id: uuid.UUID) -> Item:
    item = await db.get(Item, item_id)
    if item is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Item not found.",
        )
    return item


async def get_folder_breadcrumbs(
    db: AsyncSession,
    folder_id: uuid.UUID | None,
) -> list[FolderBreadcrumb]:
    """Return ordered root-to-current Folder breadcrumbs for a Folder in a Project."""
    if folder_id is None:
        return []

    ancestors_cte = (
        select(
            Folder.id,
            Folder.parent_id,
            Folder.name,
            literal(0).label("depth"),
        )
        .where(Folder.id == folder_id)
        .cte(name="ancestors", recursive=True)
    )
    parent_alias = aliased(Folder)
    ancestors_cte = ancestors_cte.union_all(
        select(
            parent_alias.id,
            parent_alias.parent_id,
            parent_alias.name,
            (ancestors_cte.c.depth + 1).label("depth"),
        ).join(ancestors_cte, parent_alias.id == ancestors_cte.c.parent_id)
    )
    breadcrumbs_stmt = select(ancestors_cte.c.id, ancestors_cte.c.name).order_by(
        ancestors_cte.c.depth.desc()
    )
    breadcrumbs_rows = (await db.execute(breadcrumbs_stmt)).all()
    return [FolderBreadcrumb(id=row.id, name=row.name) for row in breadcrumbs_rows]


async def get_item_transcript_segments(
    db: AsyncSession,
    item_id: uuid.UUID,
) -> list[TranscriptSegment]:
    """Return all TranscriptSegments for an Item ordered by position."""
    stmt = (
        select(TranscriptSegment)
        .where(TranscriptSegment.item_id == item_id)
        .order_by(TranscriptSegment.position.asc())
    )
    return list((await db.execute(stmt)).scalars().all())


def cancel_worker_items(request: Request, item_ids: Iterable[uuid.UUID]) -> None:
    ids = list(item_ids)
    if not ids:
        return
    worker = getattr(request.app.state, "transcription_worker", None)
    if worker is not None:
        worker.cancel_items(ids)


def delete_audio_source_files(request: Request, audio_storage_paths: Iterable[str]) -> None:
    media_storage_dir: Path = request.app.state.settings.media_storage_dir
    for relative_path in audio_storage_paths:
        if not relative_path:
            continue
        (media_storage_dir / relative_path).unlink(missing_ok=True)


async def delete_entity_with_items(
    db: AsyncSession,
    request: Request,
    entity: object,
    affected_items: Iterable[tuple[uuid.UUID, str]],
) -> None:
    """Delete an entity, cancel affected worker jobs, commit, and unlink Audio Sources."""
    items_list = list(affected_items)
    await db.delete(entity)
    cancel_worker_items(request, [item_id for item_id, _ in items_list])
    await db.commit()
    delete_audio_source_files(request, [audio_path for _, audio_path in items_list])
