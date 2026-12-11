import math
import uuid
from pathlib import Path
from typing import Annotated
from urllib.parse import quote

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    status,
)
from fastapi.responses import FileResponse
from psycopg.errors import UniqueViolation
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from myscribe_be.db import get_db
from myscribe_be.media import MediaValidationError, store_validated_audio_source
from myscribe_be.models.folder import Folder
from myscribe_be.models.item import Item
from myscribe_be.models.transcript_segment import TranscriptSegment
from myscribe_be.routers._common import (
    commit_or_409,
    delete_entity_with_items,
    get_folder_breadcrumbs,
    get_item_or_404,
    get_item_transcript_segments,
    get_project_or_404,
)
from myscribe_be.schemas.item import (
    ExportFormat,
    ItemDetail,
    ItemLanguage,
    ItemRead,
    ItemUpdate,
    TranscriptSegmentRead,
    TranscriptUpdate,
)
from myscribe_be.transcript_ops import ExportOptions, export_transcript, realign_segment_words

router = APIRouter(prefix="/api", tags=["items"])

MAX_ITEM_NAME_LENGTH = 255
DEFAULT_ITEM_NAME = "Untitled"
MAX_NAME_COLLISION_RETRIES = 5
DUPLICATE_ITEM_NAME_DETAIL = "An Item with this name already exists in this location."


def derive_base_item_name(filename: str | None) -> str:
    if not filename:
        return DEFAULT_ITEM_NAME
    basename = Path(filename).name
    stem = Path(basename).stem.strip()
    if not stem:
        return DEFAULT_ITEM_NAME
    truncated = stem[:MAX_ITEM_NAME_LENGTH].strip()
    return truncated or DEFAULT_ITEM_NAME


def choose_unique_sibling_name(base_name: str, existing_lower_names: set[str]) -> str:
    if base_name.lower() not in existing_lower_names:
        return base_name

    counter = 2
    while True:
        suffix = f" ({counter})"
        max_base_len = MAX_ITEM_NAME_LENGTH - len(suffix)
        prefix = base_name[:max_base_len].rstrip() or DEFAULT_ITEM_NAME[:max_base_len]
        candidate = f"{prefix}{suffix}"
        if candidate.lower() not in existing_lower_names:
            return candidate
        counter += 1


async def _get_sibling_item_lower_names(
    db: AsyncSession,
    project_id: uuid.UUID,
    folder_id: uuid.UUID | None,
) -> set[str]:
    stmt = select(func.lower(Item.name)).where(Item.project_id == project_id)
    if folder_id is None:
        stmt = stmt.where(Item.folder_id.is_(None))
    else:
        stmt = stmt.where(Item.folder_id == folder_id)
    result = await db.execute(stmt)
    return set(result.scalars().all())


async def _ensure_folder_in_project(
    db: AsyncSession,
    project_id: uuid.UUID,
    folder_id: uuid.UUID,
) -> Folder:
    folder = await db.get(Folder, folder_id)
    if folder is None or folder.project_id != project_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Folder not found.",
        )
    return folder


@router.get("/projects/{project_id}/items", response_model=list[ItemRead])
async def list_project_items(
    project_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    folder_id: uuid.UUID | None = None,
) -> list[ItemRead]:
    await get_project_or_404(db, project_id)

    stmt = select(Item).where(Item.project_id == project_id)
    if folder_id is None:
        stmt = stmt.where(Item.folder_id.is_(None))
    else:
        await _ensure_folder_in_project(db, project_id, folder_id)
        stmt = stmt.where(Item.folder_id == folder_id)

    stmt = stmt.order_by(Item.created_at.desc(), Item.id.desc())
    result = await db.execute(stmt)
    return [ItemRead.model_validate(item) for item in result.scalars().all()]


@router.get("/items/{item_id}", response_model=ItemDetail)
async def get_item(
    item_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> ItemDetail:
    item = await get_item_or_404(db, item_id)
    breadcrumbs = await get_folder_breadcrumbs(db, item.folder_id)

    segments = await get_item_transcript_segments(db, item.id)

    return ItemDetail(
        **ItemRead.model_validate(item).model_dump(),
        breadcrumbs=breadcrumbs,
        segments=[TranscriptSegmentRead.model_validate(segment) for segment in segments],
    )


@router.post(
    "/projects/{project_id}/items",
    response_model=ItemRead,
    status_code=status.HTTP_201_CREATED,
)
async def upload_item(
    project_id: uuid.UUID,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    file: Annotated[UploadFile, File()],
    language: Annotated[ItemLanguage, Form()],
    folder_id: Annotated[uuid.UUID | None, Form()] = None,
) -> ItemRead:
    await get_project_or_404(db, project_id)

    if folder_id is not None:
        await _ensure_folder_in_project(db, project_id, folder_id)

    item_id = uuid.uuid4()
    media_storage_dir: Path = request.app.state.settings.media_storage_dir

    try:
        stored = await store_validated_audio_source(file, media_storage_dir, item_id)
    except MediaValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    base_name = derive_base_item_name(file.filename)

    try:
        for attempt in range(MAX_NAME_COLLISION_RETRIES):
            existing_names = await _get_sibling_item_lower_names(db, project_id, folder_id)
            resolved_name = choose_unique_sibling_name(base_name, existing_names)

            item = Item(
                id=item_id,
                project_id=project_id,
                folder_id=folder_id,
                name=resolved_name,
                audio_storage_path=stored.relative_path,
                audio_original_extension=stored.original_extension,
                audio_content_type=file.content_type,
                duration_seconds=stored.duration_seconds,
                language=language,
                status="queued",
                progress=0,
                error_message=None,
            )
            db.add(item)
            try:
                await db.commit()
                await db.refresh(item)
                worker = getattr(request.app.state, "transcription_worker", None)
                if worker is not None:
                    worker.enqueue(item.id)
                return ItemRead.model_validate(item)
            except IntegrityError as exc:
                await db.rollback()
                if (
                    isinstance(exc.orig, UniqueViolation)
                    and attempt < MAX_NAME_COLLISION_RETRIES - 1
                ):
                    continue
                raise
    except Exception:
        stored.absolute_path.unlink(missing_ok=True)
        raise

    stored.absolute_path.unlink(missing_ok=True)
    raise HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail="Could not allocate a unique Item name.",
    )


@router.patch("/items/{item_id}", response_model=ItemRead)
async def update_item(
    item_id: uuid.UUID,
    payload: ItemUpdate,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> ItemRead:
    item = await get_item_or_404(db, item_id)

    if "name" in payload.model_fields_set and payload.name is not None:
        item.name = payload.name

    await commit_or_409(db, DUPLICATE_ITEM_NAME_DETAIL)
    await db.refresh(item)
    return ItemRead.model_validate(item)


@router.put("/items/{item_id}/transcript", response_model=ItemDetail)
@router.patch("/items/{item_id}/transcript", response_model=ItemDetail, include_in_schema=False)
async def update_item_transcript(
    item_id: uuid.UUID,
    payload: TranscriptUpdate,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> ItemDetail:
    item = await get_item_or_404(db, item_id)
    if item.status != "completed":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Transcript can only be edited when Item is Completed.",
        )

    existing_segments = await get_item_transcript_segments(db, item.id)
    existing_by_id = {segment.id: segment for segment in existing_segments}

    seen_ids: set[uuid.UUID] = set()
    kept_updates: list[tuple[TranscriptSegment, str]] = []
    for seg_update in payload.segments:
        if seg_update.id in seen_ids:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Duplicate Segment ID in Transcript update.",
            )
        seen_ids.add(seg_update.id)

        existing = existing_by_id.get(seg_update.id)
        if existing is None:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Unknown Segment ID for this Item.",
            )

        trimmed_text = seg_update.text.strip()
        if not trimmed_text:
            continue
        kept_updates.append((existing, trimmed_text))

    await db.execute(delete(TranscriptSegment).where(TranscriptSegment.item_id == item.id))
    await db.flush()

    new_segments: list[TranscriptSegment] = []
    for position, (existing, trimmed_text) in enumerate(kept_updates):
        realigned_words = realign_segment_words(
            existing.words,
            trimmed_text,
            segment_start=existing.start_time,
            segment_end=existing.end_time,
        )
        new_segments.append(
            TranscriptSegment(
                id=existing.id,
                item_id=item.id,
                position=position,
                start_time=existing.start_time,
                end_time=existing.end_time,
                text=trimmed_text,
                words=realigned_words,
            )
        )
    if new_segments:
        db.add_all(new_segments)

    await db.commit()
    await db.refresh(item)

    breadcrumbs = await get_folder_breadcrumbs(db, item.folder_id)
    return ItemDetail(
        **ItemRead.model_validate(item).model_dump(),
        breadcrumbs=breadcrumbs,
        segments=[TranscriptSegmentRead.model_validate(segment) for segment in new_segments],
    )


@router.get("/items/{item_id}/export")
async def export_item_transcript(
    item_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db)],
    format: Annotated[ExportFormat, Query()],
    max_words: Annotated[int, Query(ge=1)],
    max_duration: Annotated[float, Query(gt=0)],
    max_chars: Annotated[int, Query(ge=1)],
    sentence_aware: Annotated[bool, Query()] = True,
) -> Response:
    if not math.isfinite(max_duration):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="max_duration must be a finite positive number.",
        )

    item = await get_item_or_404(db, item_id)
    if item.status != "completed":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Transcript can only be exported when Item is Completed.",
        )

    stored_segments = await get_item_transcript_segments(db, item.id)
    options = ExportOptions(
        max_words=max_words,
        max_duration=max_duration,
        max_chars=max_chars,
        sentence_aware=sentence_aware,
    )
    content, media_type = export_transcript(stored_segments, format, options)

    filename = f"{item.name}.{format}"
    ascii_filename = filename.replace('"', "'")
    content_disposition = (
        f"attachment; filename=\"{ascii_filename}\"; filename*=UTF-8''{quote(filename)}"
    )
    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": content_disposition},
    )


@router.get("/items/{item_id}/audio")
async def download_item_audio(
    item_id: uuid.UUID,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> FileResponse:
    item = await get_item_or_404(db, item_id)
    media_storage_dir: Path = request.app.state.settings.media_storage_dir
    file_path = media_storage_dir / item.audio_storage_path
    if not file_path.is_file():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Audio Source file not found.",
        )

    download_filename = f"{item.name}{item.audio_original_extension}"
    return FileResponse(
        path=file_path,
        media_type=item.audio_content_type or "application/octet-stream",
        filename=download_filename,
        content_disposition_type="attachment",
    )


@router.post("/items/{item_id}/retry", response_model=ItemRead)
async def retry_item(
    item_id: uuid.UUID,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> ItemRead:
    item = await get_item_or_404(db, item_id)
    if item.status != "failed":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Only Failed Items can be retried.",
        )

    await db.execute(delete(TranscriptSegment).where(TranscriptSegment.item_id == item.id))
    item.status = "queued"
    item.progress = 0
    item.error_message = None
    await db.commit()
    await db.refresh(item)

    worker = getattr(request.app.state, "transcription_worker", None)
    if worker is not None:
        worker.enqueue(item.id)

    return ItemRead.model_validate(item)


@router.delete("/items/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_item(
    item_id: uuid.UUID,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
) -> Response:
    item = await get_item_or_404(db, item_id)
    await delete_entity_with_items(
        db,
        request,
        item,
        [(item.id, item.audio_storage_path)],
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
