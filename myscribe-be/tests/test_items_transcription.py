import asyncio
import subprocess
import threading
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from httpx import AsyncClient
from sqlalchemy import delete, select

from myscribe_be.config import Settings
from myscribe_be.db import create_db_engine, create_session_factory
from myscribe_be.main import create_app
from myscribe_be.models.item import Item
from myscribe_be.models.project import Project
from myscribe_be.models.transcript_segment import TranscriptSegment
from myscribe_be.transcription import ProgressCallback, TranscribedSegment, WordTiming
from tests.conftest import make_async_client

pytestmark = pytest.mark.integration


def _run_ffmpeg(*args: str) -> None:
    subprocess.run(
        ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *args],
        check=True,
    )


@pytest.fixture(scope="session")
def sample_wav_bytes(tmp_path_factory: pytest.TempPathFactory) -> bytes:
    path = tmp_path_factory.mktemp("media_transcription_fixtures") / "sample.wav"
    _run_ffmpeg(
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=2.0",
        "-ar",
        "16000",
        "-ac",
        "1",
        str(path),
    )
    return path.read_bytes()


async def test_get_item_detail_returns_metadata_breadcrumbs_and_segments_or_404(
    async_client: AsyncClient,
    sample_wav_bytes: bytes,
) -> None:
    missing = await async_client.get(f"/api/items/{uuid.uuid4()}")
    assert missing.status_code == 404

    project_resp = await async_client.post("/api/projects", json={"name": "Podcasts"})
    assert project_resp.status_code == 201
    project = project_resp.json()

    parent_resp = await async_client.post(
        f"/api/projects/{project['id']}/folders",
        json={"name": "Season 1"},
    )
    assert parent_resp.status_code == 201
    parent_folder = parent_resp.json()

    child_resp = await async_client.post(
        f"/api/projects/{project['id']}/folders",
        json={"name": "Raw", "parent_id": parent_folder["id"]},
    )
    assert child_resp.status_code == 201
    child_folder = child_resp.json()

    root_upload = await async_client.post(
        f"/api/projects/{project['id']}/items",
        data={"language": "id"},
        files={"file": ("Intro.wav", sample_wav_bytes, "audio/wav")},
    )
    assert root_upload.status_code == 201
    root_item = root_upload.json()

    nested_upload = await async_client.post(
        f"/api/projects/{project['id']}/items",
        data={"language": "en", "folder_id": child_folder["id"]},
        files={"file": ("Episode 1.wav", sample_wav_bytes, "audio/wav")},
    )
    assert nested_upload.status_code == 201
    nested_item = nested_upload.json()

    root_detail_resp = await async_client.get(f"/api/items/{root_item['id']}")
    assert root_detail_resp.status_code == 200
    root_detail = root_detail_resp.json()
    assert root_detail["id"] == root_item["id"]
    assert root_detail["name"] == "Intro"
    assert root_detail["breadcrumbs"] == []
    assert root_detail["segments"] == []

    nested_detail_resp = await async_client.get(f"/api/items/{nested_item['id']}")
    assert nested_detail_resp.status_code == 200
    nested_detail = nested_detail_resp.json()
    assert nested_detail["id"] == nested_item["id"]
    assert nested_detail["name"] == "Episode 1"
    assert nested_detail["breadcrumbs"] == [
        {"id": parent_folder["id"], "name": "Season 1"},
        {"id": child_folder["id"], "name": "Raw"},
    ]
    assert nested_detail["segments"] == []


@asynccontextmanager
async def _committed_worker_client(
    test_database_url: str,
    media_storage_dir: Path,
    transcriber: object,
) -> AsyncIterator[tuple[AsyncClient, list[uuid.UUID]]]:
    """Yield an AsyncClient backed by real committed Postgres transactions with explicit cleanup."""
    created_project_ids: list[uuid.UUID] = []
    app = create_app(
        Settings(
            database_url=test_database_url,
            media_storage_dir=media_storage_dir,
        ),
        transcriber=transcriber,
    )
    try:
        async with make_async_client(app) as client:
            yield client, created_project_ids
    finally:
        if created_project_ids:
            engine = create_db_engine(test_database_url)
            try:
                session_factory = create_session_factory(engine)
                async with session_factory() as session:
                    await session.execute(
                        delete(Project).where(Project.id.in_(created_project_ids))
                    )
                    await session.commit()
            finally:
                await engine.dispose()


async def _wait_for_item_status(
    client: AsyncClient,
    item_id: str,
    expected_statuses: set[str],
    *,
    timeout: float = 5.0,
) -> dict:
    deadline = asyncio.get_running_loop().time() + timeout
    last_body: dict | None = None
    while asyncio.get_running_loop().time() < deadline:
        resp = await client.get(f"/api/items/{item_id}")
        assert resp.status_code == 200
        body = resp.json()
        last_body = body
        if body["status"] in expected_statuses:
            return body
        await asyncio.sleep(0.05)
    raise AssertionError(
        f"Timed out waiting for item {item_id} to reach {expected_statuses}; last={last_body}"
    )


async def test_worker_transcribes_uploaded_item_persists_ordered_segments_and_word_timings(
    migrated_test_database: None,
    test_database_url: str,
    media_storage_dir: Path,
    sample_wav_bytes: bytes,
) -> None:
    recorded_calls: list[dict] = []

    class RecordingTranscriber:
        def transcribe(
            self,
            audio_path: Path,
            *,
            language: str,
            duration_seconds: float,
            cancel_event: threading.Event,
            on_progress: ProgressCallback | None = None,
        ) -> list[TranscribedSegment]:
            recorded_calls.append(
                {
                    "audio_path": audio_path,
                    "exists": audio_path.is_file(),
                    "language": language,
                    "duration_seconds": duration_seconds,
                }
            )
            if on_progress is not None:
                on_progress(50)
            return [
                TranscribedSegment(
                    start_time=0.0,
                    end_time=0.9,
                    text="  Hello world  ",
                    words=[
                        WordTiming(word="Hello", start=0.0, end=0.4),
                        WordTiming(word="world", start=0.4, end=0.9),
                    ],
                ),
                TranscribedSegment(
                    start_time=0.9,
                    end_time=1.0,
                    text="   ",
                    words=[],
                ),
                TranscribedSegment(
                    start_time=1.0,
                    end_time=1.9,
                    text="Second sentence.",
                    words=[
                        WordTiming(word="Second", start=1.0, end=1.3),
                        WordTiming(word="sentence.", start=1.3, end=1.9),
                    ],
                ),
            ]

    async with _committed_worker_client(
        test_database_url,
        media_storage_dir,
        RecordingTranscriber(),
    ) as (client, created_project_ids):
        project_resp = await client.post("/api/projects", json={"name": f"Worker-{uuid.uuid4()}"})
        assert project_resp.status_code == 201
        project = project_resp.json()
        created_project_ids.append(uuid.UUID(project["id"]))

        upload_resp = await client.post(
            f"/api/projects/{project['id']}/items",
            data={"language": "en"},
            files={"file": ("Lecture.wav", sample_wav_bytes, "audio/wav")},
        )
        assert upload_resp.status_code == 201
        uploaded = upload_resp.json()
        assert uploaded["status"] == "queued"

        detail = await _wait_for_item_status(client, uploaded["id"], {"completed", "failed"})
        assert detail["status"] == "completed"
        assert detail["progress"] == 100
        assert detail["error_message"] is None

        assert len(recorded_calls) == 1
        assert recorded_calls[0]["exists"] is True
        assert recorded_calls[0]["language"] == "en"
        assert recorded_calls[0]["duration_seconds"] == pytest.approx(2.0, abs=0.2)

        segments = detail["segments"]
        assert len(segments) == 2
        assert [seg["position"] for seg in segments] == [0, 1]
        assert [seg["text"] for seg in segments] == ["Hello world", "Second sentence."]
        assert segments[0]["start_time"] == pytest.approx(0.0)
        assert segments[0]["end_time"] == pytest.approx(0.9)
        assert segments[1]["start_time"] == pytest.approx(1.0)
        assert segments[1]["end_time"] == pytest.approx(1.9)
        # Word-level timings stay encapsulated on the backend
        assert all("words" not in seg for seg in segments)

        # Verify word-level timing tokens are persisted in PostgreSQL
        engine = create_db_engine(test_database_url)
        try:
            session_factory = create_session_factory(engine)
            async with session_factory() as session:
                rows = (
                    (
                        await session.execute(
                            select(TranscriptSegment)
                            .where(TranscriptSegment.item_id == uuid.UUID(uploaded["id"]))
                            .order_by(TranscriptSegment.position.asc())
                        )
                    )
                    .scalars()
                    .all()
                )
                assert len(rows) == 2
                assert rows[0].words == [
                    {"word": "Hello", "start": 0.0, "end": 0.4},
                    {"word": "world", "start": 0.4, "end": 0.9},
                ]
                assert rows[1].words == [
                    {"word": "Second", "start": 1.0, "end": 1.3},
                    {"word": "sentence.", "start": 1.3, "end": 1.9},
                ]
        finally:
            await engine.dispose()


async def test_worker_processes_queued_items_sequentially_without_blocking_http(
    migrated_test_database: None,
    test_database_url: str,
    media_storage_dir: Path,
    sample_wav_bytes: bytes,
) -> None:
    first_started = threading.Event()
    release_first = threading.Event()
    lock = threading.Lock()
    active_count = 0
    max_concurrent = 0
    execution_order: list[str] = []

    class BlockingSequentialTranscriber:
        def transcribe(
            self,
            audio_path: Path,
            *,
            language: str,
            duration_seconds: float,
            cancel_event: threading.Event,
            on_progress: ProgressCallback | None = None,
        ) -> list[TranscribedSegment]:
            nonlocal active_count, max_concurrent
            with lock:
                active_count += 1
                max_concurrent = max(max_concurrent, active_count)
                call_index = len(execution_order)
                execution_order.append(audio_path.name)

            try:
                if call_index == 0:
                    first_started.set()
                    assert release_first.wait(timeout=5.0), "First job was not released in time"
                return [
                    TranscribedSegment(
                        start_time=0.0,
                        end_time=1.0,
                        text=f"Transcript {call_index + 1}",
                        words=[WordTiming(word=f"Transcript{call_index + 1}", start=0.0, end=1.0)],
                    )
                ]
            finally:
                with lock:
                    active_count -= 1

    async with _committed_worker_client(
        test_database_url,
        media_storage_dir,
        BlockingSequentialTranscriber(),
    ) as (client, created_project_ids):
        project_resp = await client.post("/api/projects", json={"name": f"Seq-{uuid.uuid4()}"})
        assert project_resp.status_code == 201
        project = project_resp.json()
        created_project_ids.append(uuid.UUID(project["id"]))

        first_resp = await client.post(
            f"/api/projects/{project['id']}/items",
            data={"language": "id"},
            files={"file": ("First.wav", sample_wav_bytes, "audio/wav")},
        )
        assert first_resp.status_code == 201
        first_item = first_resp.json()

        # Wait until the first job is actively running inside the worker thread
        assert await asyncio.to_thread(first_started.wait, 5.0)

        # Upload a second item while the first is blocked in Whisper inference:
        # HTTP must remain non-blocking and accept the upload immediately.
        second_resp = await client.post(
            f"/api/projects/{project['id']}/items",
            data={"language": "en"},
            files={"file": ("Second.wav", sample_wav_bytes, "audio/wav")},
        )
        assert second_resp.status_code == 201
        second_item = second_resp.json()

        health_resp = await client.get("/health")
        assert health_resp.status_code == 200

        # Confirm first is transcribing while second remains queued
        first_mid = await client.get(f"/api/items/{first_item['id']}")
        second_mid = await client.get(f"/api/items/{second_item['id']}")
        assert first_mid.json()["status"] == "transcribing"
        assert second_mid.json()["status"] == "queued"

        # Release the first job and verify both finish sequentially
        release_first.set()

        first_done = await _wait_for_item_status(client, first_item["id"], {"completed", "failed"})
        second_done = await _wait_for_item_status(
            client, second_item["id"], {"completed", "failed"}
        )

        assert first_done["status"] == "completed"
        assert second_done["status"] == "completed"
        assert max_concurrent == 1
        assert len(execution_order) == 2
        assert execution_order[0].startswith(first_item["id"])
        assert execution_order[1].startswith(second_item["id"])
        assert first_done["segments"][0]["text"] == "Transcript 1"
        assert second_done["segments"][0]["text"] == "Transcript 2"


async def test_worker_isolates_transcription_errors_clears_partial_segments_and_continues_queue(
    migrated_test_database: None,
    test_database_url: str,
    media_storage_dir: Path,
    sample_wav_bytes: bytes,
) -> None:
    call_count = 0
    first_started = threading.Event()
    release_failure = threading.Event()
    engine = create_db_engine(test_database_url)
    session_factory = create_session_factory(engine)

    class FailThenSucceedTranscriber:
        def transcribe(
            self,
            audio_path: Path,
            *,
            language: str,
            duration_seconds: float,
            cancel_event: threading.Event,
            on_progress: ProgressCallback | None = None,
        ) -> list[TranscribedSegment]:
            nonlocal call_count
            call_count += 1
            if call_count == 1:
                first_started.set()
                assert release_failure.wait(timeout=5.0), "Failure trigger was not released"
                raise RuntimeError("CUDA out of memory during decode")
            return [
                TranscribedSegment(
                    start_time=0.0,
                    end_time=1.2,
                    text="Recovered next item",
                    words=[
                        WordTiming(word="Recovered", start=0.0, end=0.4),
                        WordTiming(word="next", start=0.4, end=0.8),
                        WordTiming(word="item", start=0.8, end=1.2),
                    ],
                )
            ]

    try:
        async with _committed_worker_client(
            test_database_url,
            media_storage_dir,
            FailThenSucceedTranscriber(),
        ) as (client, created_project_ids):
            project_resp = await client.post(
                "/api/projects",
                json={"name": f"FailureIsolation-{uuid.uuid4()}"},
            )
            assert project_resp.status_code == 201
            project = project_resp.json()
            created_project_ids.append(uuid.UUID(project["id"]))

            first_resp = await client.post(
                f"/api/projects/{project['id']}/items",
                data={"language": "id"},
                files={"file": ("Failing.wav", sample_wav_bytes, "audio/wav")},
            )
            assert first_resp.status_code == 201
            first_item = first_resp.json()
            first_item_id = uuid.UUID(first_item["id"])

            # Wait until first item is transcribing, then seed a partial segment row
            assert await asyncio.to_thread(first_started.wait, 5.0)
            async with session_factory() as session:
                session.add(
                    TranscriptSegment(
                        item_id=first_item_id,
                        position=0,
                        start_time=0.0,
                        end_time=0.5,
                        text="Partial stale segment",
                        words=[{"word": "Partial", "start": 0.0, "end": 0.5}],
                    )
                )
                await session.commit()

            # Upload second item while first is running, then let first fail
            second_resp = await client.post(
                f"/api/projects/{project['id']}/items",
                data={"language": "en"},
                files={"file": ("Healthy.wav", sample_wav_bytes, "audio/wav")},
            )
            assert second_resp.status_code == 201
            second_item = second_resp.json()

            release_failure.set()

            first_done = await _wait_for_item_status(
                client, first_item["id"], {"completed", "failed"}
            )
            second_done = await _wait_for_item_status(
                client, second_item["id"], {"completed", "failed"}
            )

            assert first_done["status"] == "failed"
            assert first_done["error_message"] == "CUDA out of memory during decode"
            assert first_done["segments"] == []

            assert second_done["status"] == "completed"
            assert second_done["progress"] == 100
            assert second_done["error_message"] is None
            assert [seg["text"] for seg in second_done["segments"]] == ["Recovered next item"]

            # Verify partial segment was cleaned up in PostgreSQL
            async with session_factory() as session:
                remaining = (
                    (
                        await session.execute(
                            select(TranscriptSegment).where(
                                TranscriptSegment.item_id == first_item_id
                            )
                        )
                    )
                    .scalars()
                    .all()
                )
                assert remaining == []
    finally:
        await engine.dispose()


async def _wait_for_item_progress(
    client: AsyncClient,
    item_id: str,
    expected_progress: int,
    *,
    timeout: float = 5.0,
) -> dict:
    deadline = asyncio.get_running_loop().time() + timeout
    last_body: dict | None = None
    while asyncio.get_running_loop().time() < deadline:
        resp = await client.get(f"/api/items/{item_id}")
        assert resp.status_code == 200
        body = resp.json()
        last_body = body
        if body["status"] == "transcribing" and body["progress"] == expected_progress:
            return body
        await asyncio.sleep(0.03)
    raise AssertionError(
        f"Timed out waiting for item {item_id} progress={expected_progress}; last={last_body}"
    )


async def test_worker_persists_incremental_progress_updates_while_transcribing_and_completes_at_100(
    migrated_test_database: None,
    test_database_url: str,
    media_storage_dir: Path,
    sample_wav_bytes: bytes,
) -> None:
    step1_release = threading.Event()
    step2_release = threading.Event()
    step3_release = threading.Event()

    class SteppedProgressTranscriber:
        def transcribe(
            self,
            audio_path: Path,
            *,
            language: str,
            duration_seconds: float,
            cancel_event: threading.Event,
            on_progress: ProgressCallback | None = None,
        ) -> list[TranscribedSegment]:
            assert on_progress is not None
            on_progress(25)
            assert step1_release.wait(timeout=5.0), "Step 1 was not released"
            on_progress(75)
            assert step2_release.wait(timeout=5.0), "Step 2 was not released"
            # Attempting to report >= 100 while still transcribing must clamp at 99%
            on_progress(100)
            assert step3_release.wait(timeout=5.0), "Step 3 was not released"
            return [
                TranscribedSegment(
                    start_time=0.0,
                    end_time=2.0,
                    text="Streamed transcript",
                    words=[
                        WordTiming(word="Streamed", start=0.0, end=1.0),
                        WordTiming(word="transcript", start=1.0, end=2.0),
                    ],
                )
            ]

    async with _committed_worker_client(
        test_database_url,
        media_storage_dir,
        SteppedProgressTranscriber(),
    ) as (client, created_project_ids):
        project_resp = await client.post("/api/projects", json={"name": f"Progress-{uuid.uuid4()}"})
        assert project_resp.status_code == 201
        project = project_resp.json()
        created_project_ids.append(uuid.UUID(project["id"]))

        upload_resp = await client.post(
            f"/api/projects/{project['id']}/items",
            data={"language": "id"},
            files={"file": ("Streaming.wav", sample_wav_bytes, "audio/wav")},
        )
        assert upload_resp.status_code == 201
        item = upload_resp.json()

        at_25 = await _wait_for_item_progress(client, item["id"], 25)
        assert at_25["status"] == "transcribing"
        assert at_25["progress"] == 25

        # Also verify the Items list endpoint surfaces the live percentage
        list_resp = await client.get(f"/api/projects/{project['id']}/items")
        assert list_resp.status_code == 200
        assert list_resp.json()[0]["progress"] == 25

        step1_release.set()
        at_75 = await _wait_for_item_progress(client, item["id"], 75)
        assert at_75["status"] == "transcribing"
        assert at_75["progress"] == 75

        step2_release.set()
        at_99 = await _wait_for_item_progress(client, item["id"], 99)
        assert at_99["status"] == "transcribing"
        assert at_99["progress"] == 99

        step3_release.set()
        done = await _wait_for_item_status(client, item["id"], {"completed", "failed"})
        assert done["status"] == "completed"
        assert done["progress"] == 100
        assert [seg["text"] for seg in done["segments"]] == ["Streamed transcript"]


async def test_startup_recovery_resets_interrupted_items_clears_partial_segments_and_runs_fifo(
    migrated_test_database: None,
    test_database_url: str,
    media_storage_dir: Path,
    sample_wav_bytes: bytes,
) -> None:
    project_id = uuid.uuid4()
    interrupted_transcribing_id = uuid.uuid4()
    interrupted_queued_id = uuid.uuid4()
    completed_id = uuid.uuid4()
    failed_id = uuid.uuid4()

    # Write real audio files for the seeded items
    for item_id in (interrupted_transcribing_id, interrupted_queued_id, completed_id, failed_id):
        (media_storage_dir / f"{item_id}.wav").write_bytes(sample_wav_bytes)

    base_time = datetime(2026, 4, 1, 10, 0, 0, tzinfo=UTC)
    engine = create_db_engine(test_database_url)
    session_factory = create_session_factory(engine)
    try:
        async with session_factory() as session:
            session.add(Project(id=project_id, name=f"Recovery-{project_id}"))
            await session.flush()

            session.add_all(
                [
                    Item(
                        id=interrupted_transcribing_id,
                        project_id=project_id,
                        folder_id=None,
                        name="Interrupted Transcribing",
                        audio_storage_path=f"{interrupted_transcribing_id}.wav",
                        audio_original_extension=".wav",
                        audio_content_type="audio/wav",
                        duration_seconds=2.0,
                        language="id",
                        status="transcribing",
                        progress=62,
                        error_message="stale error",
                        created_at=base_time,
                        updated_at=base_time,
                    ),
                    Item(
                        id=interrupted_queued_id,
                        project_id=project_id,
                        folder_id=None,
                        name="Interrupted Queued",
                        audio_storage_path=f"{interrupted_queued_id}.wav",
                        audio_original_extension=".wav",
                        audio_content_type="audio/wav",
                        duration_seconds=2.0,
                        language="en",
                        status="queued",
                        progress=15,
                        error_message=None,
                        created_at=base_time + timedelta(seconds=10),
                        updated_at=base_time + timedelta(seconds=10),
                    ),
                    Item(
                        id=completed_id,
                        project_id=project_id,
                        folder_id=None,
                        name="Already Completed",
                        audio_storage_path=f"{completed_id}.wav",
                        audio_original_extension=".wav",
                        audio_content_type="audio/wav",
                        duration_seconds=2.0,
                        language="id",
                        status="completed",
                        progress=100,
                        error_message=None,
                        created_at=base_time + timedelta(seconds=20),
                        updated_at=base_time + timedelta(seconds=20),
                    ),
                    Item(
                        id=failed_id,
                        project_id=project_id,
                        folder_id=None,
                        name="Already Failed",
                        audio_storage_path=f"{failed_id}.wav",
                        audio_original_extension=".wav",
                        audio_content_type="audio/wav",
                        duration_seconds=2.0,
                        language="en",
                        status="failed",
                        progress=0,
                        error_message="previous decode error",
                        created_at=base_time + timedelta(seconds=30),
                        updated_at=base_time + timedelta(seconds=30),
                    ),
                ]
            )
            await session.flush()

            # Seed partial segments on interrupted items and a real segment on the completed item
            session.add_all(
                [
                    TranscriptSegment(
                        item_id=interrupted_transcribing_id,
                        position=0,
                        start_time=0.0,
                        end_time=0.5,
                        text="Partial interrupted segment",
                        words=[{"word": "Partial", "start": 0.0, "end": 0.5}],
                    ),
                    TranscriptSegment(
                        item_id=interrupted_queued_id,
                        position=0,
                        start_time=0.0,
                        end_time=0.4,
                        text="Stale queued segment",
                        words=[{"word": "Stale", "start": 0.0, "end": 0.4}],
                    ),
                    TranscriptSegment(
                        item_id=completed_id,
                        position=0,
                        start_time=0.0,
                        end_time=1.0,
                        text="Preserved completed segment",
                        words=[{"word": "Preserved", "start": 0.0, "end": 1.0}],
                    ),
                ]
            )
            await session.commit()

        first_started = threading.Event()
        release_first = threading.Event()
        execution_order: list[str] = []

        class RecoveryTranscriber:
            def transcribe(
                self,
                audio_path: Path,
                *,
                language: str,
                duration_seconds: float,
                cancel_event: threading.Event,
                on_progress: ProgressCallback | None = None,
            ) -> list[TranscribedSegment]:
                execution_order.append(audio_path.stem)
                if len(execution_order) == 1:
                    first_started.set()
                    assert release_first.wait(timeout=5.0), "First recovered job not released"
                return [
                    TranscribedSegment(
                        start_time=0.0,
                        end_time=1.5,
                        text=f"Recovered {audio_path.stem}",
                        words=[WordTiming(word="Recovered", start=0.0, end=1.5)],
                    )
                ]

        async with _committed_worker_client(
            test_database_url,
            media_storage_dir,
            RecoveryTranscriber(),
        ) as (client, created_project_ids):
            created_project_ids.append(project_id)

            # First recovered item (oldest created_at) should start immediately on app startup
            assert await asyncio.to_thread(first_started.wait, 5.0)

            first_mid = (await client.get(f"/api/items/{interrupted_transcribing_id}")).json()
            second_mid = (await client.get(f"/api/items/{interrupted_queued_id}")).json()
            completed_mid = (await client.get(f"/api/items/{completed_id}")).json()
            failed_mid = (await client.get(f"/api/items/{failed_id}")).json()

            assert first_mid["status"] == "transcribing"
            assert first_mid["progress"] == 0
            assert first_mid["error_message"] is None
            assert first_mid["segments"] == []

            assert second_mid["status"] == "queued"
            assert second_mid["progress"] == 0
            assert second_mid["segments"] == []

            assert completed_mid["status"] == "completed"
            assert completed_mid["progress"] == 100
            assert [s["text"] for s in completed_mid["segments"]] == ["Preserved completed segment"]

            assert failed_mid["status"] == "failed"
            assert failed_mid["error_message"] == "previous decode error"

            # Release the first recovered job and verify FIFO completion
            release_first.set()

            first_done = await _wait_for_item_status(
                client, str(interrupted_transcribing_id), {"completed", "failed"}
            )
            second_done = await _wait_for_item_status(
                client, str(interrupted_queued_id), {"completed", "failed"}
            )

            assert first_done["status"] == "completed"
            assert first_done["progress"] == 100
            assert [s["text"] for s in first_done["segments"]] == [
                f"Recovered {interrupted_transcribing_id}"
            ]

            assert second_done["status"] == "completed"
            assert second_done["progress"] == 100
            assert [s["text"] for s in second_done["segments"]] == [
                f"Recovered {interrupted_queued_id}"
            ]

            assert execution_order == [
                str(interrupted_transcribing_id),
                str(interrupted_queued_id),
            ]
    finally:
        async with session_factory() as session:
            await session.execute(delete(Project).where(Project.id == project_id))
            await session.commit()
        await engine.dispose()


async def test_retry_failed_item_resets_status_retranscribes_and_returns_409_for_non_failed(
    migrated_test_database: None,
    test_database_url: str,
    media_storage_dir: Path,
    sample_wav_bytes: bytes,
) -> None:
    attempts = 0
    second_attempt_started = threading.Event()
    release_second_attempt = threading.Event()

    class FailOnceThenBlockTranscriber:
        def transcribe(
            self,
            audio_path: Path,
            *,
            language: str,
            duration_seconds: float,
            cancel_event: threading.Event,
            on_progress: ProgressCallback | None = None,
        ) -> list[TranscribedSegment]:
            nonlocal attempts
            attempts += 1
            if attempts == 1:
                raise RuntimeError("Transient GPU failure")
            if attempts == 2:
                second_attempt_started.set()
                assert release_second_attempt.wait(timeout=5.0), "Second attempt not released"
            return [
                TranscribedSegment(
                    start_time=0.0,
                    end_time=1.8,
                    text="Retried transcript succeeded",
                    words=[
                        WordTiming(word="Retried", start=0.0, end=0.6),
                        WordTiming(word="transcript", start=0.6, end=1.2),
                        WordTiming(word="succeeded", start=1.2, end=1.8),
                    ],
                )
            ]

    async with _committed_worker_client(
        test_database_url,
        media_storage_dir,
        FailOnceThenBlockTranscriber(),
    ) as (client, created_project_ids):
        missing_resp = await client.post(f"/api/items/{uuid.uuid4()}/retry")
        assert missing_resp.status_code == 404

        project_resp = await client.post("/api/projects", json={"name": f"Retry-{uuid.uuid4()}"})
        assert project_resp.status_code == 201
        project = project_resp.json()
        created_project_ids.append(uuid.UUID(project["id"]))

        upload_resp = await client.post(
            f"/api/projects/{project['id']}/items",
            data={"language": "id"},
            files={"file": ("Flaky.wav", sample_wav_bytes, "audio/wav")},
        )
        assert upload_resp.status_code == 201
        item = upload_resp.json()

        failed = await _wait_for_item_status(client, item["id"], {"completed", "failed"})
        assert failed["status"] == "failed"
        assert failed["error_message"] == "Transient GPU failure"

        # Retry the Failed Item
        retry_resp = await client.post(f"/api/items/{item['id']}/retry")
        assert retry_resp.status_code == 200
        retried = retry_resp.json()
        assert retried["id"] == item["id"]
        assert retried["status"] == "queued"
        assert retried["progress"] == 0
        assert retried["error_message"] is None

        # Wait until retry is actively transcribing, then verify 409 on transcribing & queued items
        assert await asyncio.to_thread(second_attempt_started.wait, 5.0)
        transcribing_retry = await client.post(f"/api/items/{item['id']}/retry")
        assert transcribing_retry.status_code == 409

        queued_upload = await client.post(
            f"/api/projects/{project['id']}/items",
            data={"language": "en"},
            files={"file": ("Waiting.wav", sample_wav_bytes, "audio/wav")},
        )
        assert queued_upload.status_code == 201
        queued_item = queued_upload.json()
        queued_retry = await client.post(f"/api/items/{queued_item['id']}/retry")
        assert queued_retry.status_code == 409

        release_second_attempt.set()

        completed = await _wait_for_item_status(client, item["id"], {"completed", "failed"})
        assert completed["status"] == "completed"
        assert completed["progress"] == 100
        assert completed["error_message"] is None
        assert [seg["text"] for seg in completed["segments"]] == ["Retried transcript succeeded"]

        # Retrying a Completed Item must also return 409 Conflict
        completed_retry = await client.post(f"/api/items/{item['id']}/retry")
        assert completed_retry.status_code == 409

        # Wait for the second queued item to complete cleanly before teardown
        queued_done = await _wait_for_item_status(
            client, queued_item["id"], {"completed", "failed"}
        )
        assert queued_done["status"] == "completed"
