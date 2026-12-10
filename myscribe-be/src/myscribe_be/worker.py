from __future__ import annotations

import asyncio
import logging
import threading
import uuid
from collections.abc import Iterable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from sqlalchemy import delete, select, update
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from myscribe_be.models.item import Item
from myscribe_be.models.transcript_segment import TranscriptSegment
from myscribe_be.schemas.item import ItemLanguage
from myscribe_be.transcription import (
    TranscribedSegment,
    Transcriber,
    TranscriptionCancelledError,
)

logger = logging.getLogger(__name__)

MAX_ERROR_MESSAGE_LENGTH = 500


def _format_error_message(exc: Exception) -> str:
    detail = str(exc).strip() or exc.__class__.__name__
    if len(detail) > MAX_ERROR_MESSAGE_LENGTH:
        return detail[: MAX_ERROR_MESSAGE_LENGTH - 3].rstrip() + "..."
    return detail


class TranscriptionWorker:
    """Lifespan-managed single-concurrency (concurrency=1) background transcription worker."""

    def __init__(
        self,
        *,
        session_factory: async_sessionmaker[AsyncSession],
        media_storage_dir: Path,
        transcriber: Transcriber,
    ) -> None:
        self._session_factory = session_factory
        self._media_storage_dir = media_storage_dir
        self._transcriber = transcriber
        self._queue: asyncio.Queue[uuid.UUID] = asyncio.Queue()
        self._queued_ids: set[uuid.UUID] = set()
        self._cancelled_ids: set[uuid.UUID] = set()
        self._active_item_id: uuid.UUID | None = None
        self._active_cancel_event: threading.Event | None = None
        self._worker_task: asyncio.Task[None] | None = None
        self._executor = ThreadPoolExecutor(
            max_workers=1,
            thread_name_prefix="myscribe-transcription",
        )
        self._stopping = False

    async def start(self) -> None:
        if self._worker_task is not None and not self._worker_task.done():
            return
        self._stopping = False
        await self._recover_unfinished_items()
        self._worker_task = asyncio.create_task(self._run_loop(), name="transcription-worker")

    async def _recover_unfinished_items(self) -> None:
        try:
            async with self._session_factory() as session:
                stmt = (
                    select(Item.id)
                    .where(Item.status.in_(("queued", "transcribing")))
                    .order_by(Item.created_at.asc(), Item.id.asc())
                )
                unfinished_ids = list((await session.execute(stmt)).scalars().all())
                if not unfinished_ids:
                    return

                await session.execute(
                    delete(TranscriptSegment).where(TranscriptSegment.item_id.in_(unfinished_ids))
                )
                await session.execute(
                    update(Item)
                    .where(Item.id.in_(unfinished_ids))
                    .values(status="queued", progress=0, error_message=None)
                )
                await session.commit()
        except (SQLAlchemyError, OSError):
            logger.warning(
                "Skipping startup transcription recovery because the database is unavailable.",
                exc_info=True,
            )
            return

        for item_id in unfinished_ids:
            self.enqueue(item_id)

    async def stop(self) -> None:
        self._stopping = True
        if self._active_cancel_event is not None:
            self._active_cancel_event.set()
        if self._worker_task is not None:
            self._worker_task.cancel()
            try:
                await self._worker_task
            except asyncio.CancelledError:
                pass
            self._worker_task = None
        self._executor.shutdown(wait=True)

    def enqueue(self, item_id: uuid.UUID) -> None:
        if self._stopping:
            return
        self._cancelled_ids.discard(item_id)
        if item_id in self._queued_ids or item_id == self._active_item_id:
            return
        self._queued_ids.add(item_id)
        self._queue.put_nowait(item_id)

    def cancel_items(self, item_ids: Iterable[uuid.UUID]) -> None:
        ids = set(item_ids)
        if not ids:
            return
        relevant = {
            item_id
            for item_id in ids
            if item_id in self._queued_ids or item_id == self._active_item_id
        }
        self._cancelled_ids.update(relevant)
        if self._active_item_id in ids and self._active_cancel_event is not None:
            self._active_cancel_event.set()

    async def _run_loop(self) -> None:
        while not self._stopping:
            item_id = await self._queue.get()
            self._active_item_id = item_id
            self._queued_ids.discard(item_id)
            try:
                if item_id in self._cancelled_ids:
                    self._cancelled_ids.discard(item_id)
                    continue
                await self._process_item(item_id)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Unexpected error in transcription worker loop for %s", item_id)
            finally:
                self._active_item_id = None
                self._active_cancel_event = None
                self._cancelled_ids.discard(item_id)
                self._queue.task_done()

    async def _update_progress(self, item_id: uuid.UUID, progress: int) -> None:
        clamped = min(99, max(0, progress))
        try:
            async with self._session_factory() as session:
                await session.execute(
                    update(Item)
                    .where(
                        Item.id == item_id,
                        Item.status == "transcribing",
                        Item.progress < clamped,
                    )
                    .values(progress=clamped)
                )
                await session.commit()
        except Exception:
            logger.debug("Failed to persist progress update for Item %s", item_id, exc_info=True)

    async def _process_item(self, item_id: uuid.UUID) -> None:
        async with self._session_factory() as session:
            item = await session.get(Item, item_id)
            if item is None or item.status != "queued":
                return

            await session.execute(
                delete(TranscriptSegment).where(TranscriptSegment.item_id == item_id)
            )
            item.status = "transcribing"
            item.progress = 0
            item.error_message = None
            await session.commit()

            audio_path = (self._media_storage_dir / item.audio_storage_path).resolve()
            language: ItemLanguage = item.language  # type: ignore[assignment]
            duration_seconds = item.duration_seconds

        cancel_event = threading.Event()
        self._active_cancel_event = cancel_event
        if item_id in self._cancelled_ids or self._stopping:
            cancel_event.set()
            return

        loop = asyncio.get_running_loop()
        pending_progress_tasks: set[asyncio.Task[None]] = set()
        last_reported_progress = 0

        def on_progress(pct: int) -> None:
            nonlocal last_reported_progress
            clamped = min(99, max(0, pct))
            if clamped <= last_reported_progress or cancel_event.is_set():
                return
            last_reported_progress = clamped

            def _schedule() -> None:
                if cancel_event.is_set() or self._stopping:
                    return
                task = loop.create_task(self._update_progress(item_id, clamped))
                pending_progress_tasks.add(task)
                task.add_done_callback(pending_progress_tasks.discard)

            loop.call_soon_threadsafe(_schedule)

        try:
            segments: list[TranscribedSegment] = await loop.run_in_executor(
                self._executor,
                lambda: self._transcriber.transcribe(
                    audio_path,
                    language=language,
                    duration_seconds=duration_seconds,
                    cancel_event=cancel_event,
                    on_progress=on_progress,
                ),
            )
        except TranscriptionCancelledError:
            await self._drain_progress_tasks(pending_progress_tasks)
            return
        except asyncio.CancelledError:
            cancel_event.set()
            await self._drain_progress_tasks(pending_progress_tasks)
            raise
        except Exception as exc:
            await self._drain_progress_tasks(pending_progress_tasks)
            if cancel_event.is_set() or item_id in self._cancelled_ids:
                return
            logger.exception("Transcription failed for Item %s", item_id)
            await self._mark_failed(item_id, _format_error_message(exc))
            return
        finally:
            self._active_item_id = None
            self._active_cancel_event = None
            self._cancelled_ids.discard(item_id)

        await self._drain_progress_tasks(pending_progress_tasks)
        if cancel_event.is_set() or self._stopping:
            return

        await self._mark_completed(item_id, segments)

    async def _drain_progress_tasks(self, tasks: set[asyncio.Task[None]]) -> None:
        if not tasks:
            return
        await asyncio.gather(*list(tasks), return_exceptions=True)

    async def _mark_completed(
        self,
        item_id: uuid.UUID,
        segments: list[TranscribedSegment],
    ) -> None:
        async with self._session_factory() as session:
            item = await session.get(Item, item_id)
            if item is None:
                return

            await session.execute(
                delete(TranscriptSegment).where(TranscriptSegment.item_id == item_id)
            )

            position = 0
            for seg in segments:
                trimmed_text = seg.text.strip()
                if not trimmed_text:
                    continue
                start_time = max(0.0, float(seg.start_time))
                end_time = max(start_time, float(seg.end_time))
                session.add(
                    TranscriptSegment(
                        item_id=item_id,
                        position=position,
                        start_time=start_time,
                        end_time=end_time,
                        text=trimmed_text,
                        words=[word.to_dict() for word in seg.words],
                    )
                )
                position += 1

            item.status = "completed"
            item.progress = 100
            item.error_message = None
            await session.commit()

    async def _mark_failed(self, item_id: uuid.UUID, error_message: str) -> None:
        async with self._session_factory() as session:
            await session.execute(
                delete(TranscriptSegment).where(TranscriptSegment.item_id == item_id)
            )
            item = await session.get(Item, item_id)
            if item is None:
                await session.commit()
                return
            item.status = "failed"
            item.error_message = error_message
            await session.commit()
