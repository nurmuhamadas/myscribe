import asyncio
import subprocess
import threading
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

import pytest
from httpx import AsyncClient
from sqlalchemy import delete, select

from myscribe_be.config import Settings
from myscribe_be.db import create_db_engine, create_session_factory
from myscribe_be.main import create_app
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
