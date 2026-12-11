import uuid
from difflib import SequenceMatcher
from pathlib import Path
from typing import Annotated, Any

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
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
    cancel_worker_items,
    commit_or_409,
    delete_audio_source_files,
    get_folder_breadcrumbs,
    get_item_or_404,
    get_project_or_404,
)
from myscribe_be.schemas.item import (
    ItemDetail,
    ItemLanguage,
    ItemRead,
    ItemUpdate,
    TranscriptSegmentRead,
    TranscriptUpdate,
)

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

    segments_stmt = (
        select(TranscriptSegment)
        .where(TranscriptSegment.item_id == item.id)
        .order_by(TranscriptSegment.position.asc())
    )
    segments = (await db.execute(segments_stmt)).scalars().all()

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


def _realign_segment_words(
    old_words: list[dict[str, Any]],
    new_text: str,
    *,
    segment_start: float,
    segment_end: float,
) -> list[dict[str, float | str]]:
    """Preserve original Whisper timings for unchanged words and distribute edited spans."""
    new_tokens = new_text.split()
    if not new_tokens:
        return []

    old_entries = [entry for entry in old_words if str(entry.get("word", "")).strip()]
    old_tokens = [str(entry["word"]).strip() for entry in old_entries]

    opcodes = SequenceMatcher(a=old_tokens, b=new_tokens, autojunk=False).get_opcodes()
    aligned: list[dict[str, float | str]] = []

    for idx, (tag, i1, _i2, j1, j2) in enumerate(opcodes):
        if tag == "equal":
            for offset in range(j2 - j1):
                entry = old_entries[i1 + offset]
                aligned.append(
                    {
                        "word": new_tokens[j1 + offset],
                        "start": float(entry["start"]),
                        "end": float(entry["end"]),
                    }
                )
        elif tag in ("replace", "insert"):
            raw_start = float(aligned[-1]["end"]) if aligned else segment_start
            next_anchor_start = segment_end
            for next_tag, ni1, _ni2, _nj1, _nj2 in opcodes[idx + 1 :]:
                if next_tag == "equal":
                    next_anchor_start = float(old_entries[ni1]["start"])
                    break

            window_start = max(segment_start, min(raw_start, segment_end))
            window_end = max(window_start, min(next_anchor_start, segment_end))

            span_words = new_tokens[j1:j2]
            weights = [max(1, len(word)) for word in span_words]
            total_weight = sum(weights)
            duration = window_end - window_start
            cursor = window_start

            for offset, (word, weight) in enumerate(zip(span_words, weights, strict=True)):
                if offset == len(span_words) - 1:
                    word_end = window_end
                else:
                    word_end = round(cursor + duration * (weight / total_weight), 6)
                    word_end = max(cursor, min(word_end, window_end))
                aligned.append({"word": word, "start": cursor, "end": word_end})
                cursor = word_end

    return aligned


@router.patch("/items/{item_id}/transcript", response_model=ItemDetail)
@router.put("/items/{item_id}/transcript", response_model=ItemDetail, include_in_schema=False)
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

    existing_stmt = (
        select(TranscriptSegment)
        .where(TranscriptSegment.item_id == item.id)
        .order_by(TranscriptSegment.position.asc())
    )
    existing_segments = (await db.execute(existing_stmt)).scalars().all()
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
        realigned_words = _realign_segment_words(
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
    audio_path = item.audio_storage_path
    await db.delete(item)
    cancel_worker_items(request, [item.id])
    await db.commit()
    delete_audio_source_files(request, [audio_path])
    return Response(status_code=status.HTTP_204_NO_CONTENT)
