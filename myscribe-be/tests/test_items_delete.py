import asyncio
import subprocess
import threading
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

import pytest
from httpx import AsyncClient
from sqlalchemy import delete

from myscribe_be.config import Settings
from myscribe_be.db import create_db_engine, create_session_factory
from myscribe_be.main import create_app
from myscribe_be.models.project import Project
from myscribe_be.transcription import (
    ProgressCallback,
    TranscribedSegment,
    TranscriptionCancelledError,
    WordTiming,
)
from tests.conftest import make_async_client

pytestmark = pytest.mark.integration


def _run_ffmpeg(*args: str) -> None:
    subprocess.run(
        ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *args],
        check=True,
    )


@pytest.fixture(scope="session")
def sample_wav_bytes(tmp_path_factory: pytest.TempPathFactory) -> bytes:
    path = tmp_path_factory.mktemp("media_delete_fixtures") / "sample.wav"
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


async def test_delete_completed_and_failed_items_removes_rows_updates_count_and_unlinks_files(
    migrated_test_database: None,
    test_database_url: str,
    media_storage_dir: Path,
    sample_wav_bytes: bytes,
) -> None:
    call_count = 0

    class CompleteThenFailTranscriber:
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
                return [
                    TranscribedSegment(
                        start_time=0.0,
                        end_time=1.0,
                        text="Completed transcript.",
                        words=[
                            WordTiming(word="Completed", start=0.0, end=0.5),
                            WordTiming(word="transcript.", start=0.5, end=1.0),
                        ],
                    )
                ]
            raise RuntimeError("Simulated transcription error")

    async with _committed_worker_client(
        test_database_url,
        media_storage_dir,
        CompleteThenFailTranscriber(),
    ) as (client, created_project_ids):
        missing_resp = await client.delete(f"/api/items/{uuid.uuid4()}")
        assert missing_resp.status_code == 404

        project_resp = await client.post(
            "/api/projects",
            json={"name": f"DeleteTerminal-{uuid.uuid4()}"},
        )
        assert project_resp.status_code == 201
        project = project_resp.json()
        created_project_ids.append(uuid.UUID(project["id"]))

        first_upload = await client.post(
            f"/api/projects/{project['id']}/items",
            data={"language": "en"},
            files={"file": ("Done.wav", sample_wav_bytes, "audio/wav")},
        )
        assert first_upload.status_code == 201
        completed_item = first_upload.json()
        completed_detail = await _wait_for_item_status(client, completed_item["id"], {"completed"})
        assert len(completed_detail["segments"]) == 1

        second_upload = await client.post(
            f"/api/projects/{project['id']}/items",
            data={"language": "id"},
            files={"file": ("Broken.wav", sample_wav_bytes, "audio/wav")},
        )
        assert second_upload.status_code == 201
        failed_item = second_upload.json()
        await _wait_for_item_status(client, failed_item["id"], {"failed"})

        completed_file = media_storage_dir / f"{completed_item['id']}.wav"
        failed_file = media_storage_dir / f"{failed_item['id']}.wav"
        assert completed_file.is_file()
        assert failed_file.is_file()

        # Delete Completed Item
        del_completed = await client.delete(f"/api/items/{completed_item['id']}")
        assert del_completed.status_code == 204
        assert not completed_file.exists()
        assert failed_file.is_file()

        assert (await client.get(f"/api/items/{completed_item['id']}")).status_code == 404
        project_after_first = (await client.get(f"/api/projects/{project['id']}")).json()
        assert project_after_first["item_count"] == 1

        # Delete Failed Item
        del_failed = await client.delete(f"/api/items/{failed_item['id']}")
        assert del_failed.status_code == 204
        assert not failed_file.exists()

        assert (await client.get(f"/api/items/{failed_item['id']}")).status_code == 404
        project_after_second = (await client.get(f"/api/projects/{project['id']}")).json()
        assert project_after_second["item_count"] == 0
        assert (await client.get(f"/api/projects/{project['id']}/items")).json() == []


async def test_delete_active_and_queued_items_cancels_jobs_frees_worker_and_unlinks_files(
    migrated_test_database: None,
    test_database_url: str,
    media_storage_dir: Path,
    sample_wav_bytes: bytes,
) -> None:
    first_started = threading.Event()
    first_aborted = threading.Event()
    started_stems: list[str] = []
    cancelled_stems: list[str] = []

    class CancellableBlockingTranscriber:
        def transcribe(
            self,
            audio_path: Path,
            *,
            language: str,
            duration_seconds: float,
            cancel_event: threading.Event,
            on_progress: ProgressCallback | None = None,
        ) -> list[TranscribedSegment]:
            stem = audio_path.stem
            started_stems.append(stem)
            if len(started_stems) == 1:
                if on_progress is not None:
                    on_progress(25)
                first_started.set()
                assert cancel_event.wait(timeout=5.0), "Active job was not cancelled on delete"
                cancelled_stems.append(stem)
                first_aborted.set()
                raise TranscriptionCancelledError()
            return [
                TranscribedSegment(
                    start_time=0.0,
                    end_time=1.0,
                    text="Next queued item completed.",
                    words=[
                        WordTiming(word="Next", start=0.0, end=0.3),
                        WordTiming(word="queued", start=0.3, end=0.6),
                        WordTiming(word="item", start=0.6, end=0.8),
                        WordTiming(word="completed.", start=0.8, end=1.0),
                    ],
                )
            ]

    async with _committed_worker_client(
        test_database_url,
        media_storage_dir,
        CancellableBlockingTranscriber(),
    ) as (client, created_project_ids):
        project_resp = await client.post(
            "/api/projects",
            json={"name": f"DeleteInFlight-{uuid.uuid4()}"},
        )
        assert project_resp.status_code == 201
        project = project_resp.json()
        created_project_ids.append(uuid.UUID(project["id"]))

        first_item = (
            await client.post(
                f"/api/projects/{project['id']}/items",
                data={"language": "id"},
                files={"file": ("Active.wav", sample_wav_bytes, "audio/wav")},
            )
        ).json()
        assert await asyncio.to_thread(first_started.wait, 5.0)

        second_item = (
            await client.post(
                f"/api/projects/{project['id']}/items",
                data={"language": "id"},
                files={"file": ("QueuedToDelete.wav", sample_wav_bytes, "audio/wav")},
            )
        ).json()
        third_item = (
            await client.post(
                f"/api/projects/{project['id']}/items",
                data={"language": "en"},
                files={"file": ("QueuedToKeep.wav", sample_wav_bytes, "audio/wav")},
            )
        ).json()

        first_file = media_storage_dir / f"{first_item['id']}.wav"
        second_file = media_storage_dir / f"{second_item['id']}.wav"
        third_file = media_storage_dir / f"{third_item['id']}.wav"
        assert first_file.is_file()
        assert second_file.is_file()
        assert third_file.is_file()

        # Delete queued item before it ever starts
        assert (await client.delete(f"/api/items/{second_item['id']}")).status_code == 204
        assert not second_file.exists()

        # Delete actively transcribing item -> aborts immediately and frees worker
        assert (await client.delete(f"/api/items/{first_item['id']}")).status_code == 204
        assert not first_file.exists()
        assert await asyncio.to_thread(first_aborted.wait, 5.0)

        # Worker proceeds immediately to third item and completes it
        third_done = await _wait_for_item_status(client, third_item["id"], {"completed", "failed"})
        assert third_done["status"] == "completed"
        assert [seg["text"] for seg in third_done["segments"]] == ["Next queued item completed."]
        assert third_file.is_file()

        # Queued-then-deleted second item was never executed
        assert started_stems == [first_item["id"], third_item["id"]]
        assert cancelled_stems == [first_item["id"]]

        # No stale post-delete DB rows or counts
        assert (await client.get(f"/api/items/{first_item['id']}")).status_code == 404
        assert (await client.get(f"/api/items/{second_item['id']}")).status_code == 404
        project_after = (await client.get(f"/api/projects/{project['id']}")).json()
        assert project_after["item_count"] == 1


async def test_delete_folder_cancels_subtree_jobs_and_deletes_nested_audio_files(
    migrated_test_database: None,
    test_database_url: str,
    media_storage_dir: Path,
    sample_wav_bytes: bytes,
) -> None:
    active_started = threading.Event()
    active_aborted = threading.Event()
    started_stems: list[str] = []
    cancelled_stems: list[str] = []

    class CancellableBlockingTranscriber:
        def transcribe(
            self,
            audio_path: Path,
            *,
            language: str,
            duration_seconds: float,
            cancel_event: threading.Event,
            on_progress: ProgressCallback | None = None,
        ) -> list[TranscribedSegment]:
            stem = audio_path.stem
            started_stems.append(stem)
            if len(started_stems) == 1:
                active_started.set()
                assert cancel_event.wait(timeout=5.0), "Folder subtree active job was not cancelled"
                cancelled_stems.append(stem)
                active_aborted.set()
                raise TranscriptionCancelledError()
            return [
                TranscribedSegment(
                    start_time=0.0,
                    end_time=1.0,
                    text="Outside folder item completed.",
                    words=[WordTiming(word="Outside", start=0.0, end=1.0)],
                )
            ]

    async with _committed_worker_client(
        test_database_url,
        media_storage_dir,
        CancellableBlockingTranscriber(),
    ) as (client, created_project_ids):
        project = (
            await client.post(
                "/api/projects",
                json={"name": f"DeleteFolderCascade-{uuid.uuid4()}"},
            )
        ).json()
        created_project_ids.append(uuid.UUID(project["id"]))

        parent_folder = (
            await client.post(
                f"/api/projects/{project['id']}/folders",
                json={"name": "Parent"},
            )
        ).json()
        child_folder = (
            await client.post(
                f"/api/projects/{project['id']}/folders",
                json={"name": "Child", "parent_id": parent_folder["id"]},
            )
        ).json()
        grandchild_folder = (
            await client.post(
                f"/api/projects/{project['id']}/folders",
                json={"name": "Grandchild", "parent_id": child_folder["id"]},
            )
        ).json()

        # Upload active item inside deeply nested Grandchild folder
        active_nested_item = (
            await client.post(
                f"/api/projects/{project['id']}/items",
                data={"language": "id", "folder_id": grandchild_folder["id"]},
                files={"file": ("GrandchildActive.wav", sample_wav_bytes, "audio/wav")},
            )
        ).json()
        assert await asyncio.to_thread(active_started.wait, 5.0)

        # Upload queued items in Parent and Child folders
        parent_item = (
            await client.post(
                f"/api/projects/{project['id']}/items",
                data={"language": "id", "folder_id": parent_folder["id"]},
                files={"file": ("ParentQueued.wav", sample_wav_bytes, "audio/wav")},
            )
        ).json()
        child_item = (
            await client.post(
                f"/api/projects/{project['id']}/items",
                data={"language": "en", "folder_id": child_folder["id"]},
                files={"file": ("ChildQueued.wav", sample_wav_bytes, "audio/wav")},
            )
        ).json()

        # Upload queued item outside the deleted Folder (at Project root)
        root_item = (
            await client.post(
                f"/api/projects/{project['id']}/items",
                data={"language": "en"},
                files={"file": ("RootSurvivor.wav", sample_wav_bytes, "audio/wav")},
            )
        ).json()

        subtree_files = [
            media_storage_dir / f"{active_nested_item['id']}.wav",
            media_storage_dir / f"{parent_item['id']}.wav",
            media_storage_dir / f"{child_item['id']}.wav",
        ]
        root_file = media_storage_dir / f"{root_item['id']}.wav"
        assert all(path.is_file() for path in subtree_files)
        assert root_file.is_file()

        del_resp = await client.delete(f"/api/folders/{parent_folder['id']}")
        assert del_resp.status_code == 204
        assert await asyncio.to_thread(active_aborted.wait, 5.0)

        # All audio files in the deleted folder subtree must be removed from disk
        for path in subtree_files:
            assert not path.exists()

        # Survivor item at Project root completes normally
        root_done = await _wait_for_item_status(client, root_item["id"], {"completed", "failed"})
        assert root_done["status"] == "completed"
        assert root_file.is_file()

        assert started_stems == [active_nested_item["id"], root_item["id"]]
        assert cancelled_stems == [active_nested_item["id"]]

        project_after = (await client.get(f"/api/projects/{project['id']}")).json()
        assert project_after["folder_count"] == 0
        assert project_after["item_count"] == 1


async def test_delete_project_cancels_project_jobs_and_deletes_all_project_audio_files(
    migrated_test_database: None,
    test_database_url: str,
    media_storage_dir: Path,
    sample_wav_bytes: bytes,
) -> None:
    active_started = threading.Event()
    active_aborted = threading.Event()
    started_stems: list[str] = []
    cancelled_stems: list[str] = []

    class CancellableBlockingTranscriber:
        def transcribe(
            self,
            audio_path: Path,
            *,
            language: str,
            duration_seconds: float,
            cancel_event: threading.Event,
            on_progress: ProgressCallback | None = None,
        ) -> list[TranscribedSegment]:
            stem = audio_path.stem
            started_stems.append(stem)
            if len(started_stems) == 1:
                active_started.set()
                assert cancel_event.wait(timeout=5.0), "Project active job was not cancelled"
                cancelled_stems.append(stem)
                active_aborted.set()
                raise TranscriptionCancelledError()
            return [
                TranscribedSegment(
                    start_time=0.0,
                    end_time=1.0,
                    text="Other project item completed.",
                    words=[WordTiming(word="Other", start=0.0, end=1.0)],
                )
            ]

    async with _committed_worker_client(
        test_database_url,
        media_storage_dir,
        CancellableBlockingTranscriber(),
    ) as (client, created_project_ids):
        project_to_delete = (
            await client.post(
                "/api/projects",
                json={"name": f"DeleteProjectTarget-{uuid.uuid4()}"},
            )
        ).json()
        created_project_ids.append(uuid.UUID(project_to_delete["id"]))

        survivor_project = (
            await client.post(
                "/api/projects",
                json={"name": f"DeleteProjectSurvivor-{uuid.uuid4()}"},
            )
        ).json()
        created_project_ids.append(uuid.UUID(survivor_project["id"]))

        nested_folder = (
            await client.post(
                f"/api/projects/{project_to_delete['id']}/folders",
                json={"name": "Nested"},
            )
        ).json()

        active_root_item = (
            await client.post(
                f"/api/projects/{project_to_delete['id']}/items",
                data={"language": "id"},
                files={"file": ("ProjectActive.wav", sample_wav_bytes, "audio/wav")},
            )
        ).json()
        assert await asyncio.to_thread(active_started.wait, 5.0)

        nested_queued_item = (
            await client.post(
                f"/api/projects/{project_to_delete['id']}/items",
                data={"language": "en", "folder_id": nested_folder["id"]},
                files={"file": ("ProjectNestedQueued.wav", sample_wav_bytes, "audio/wav")},
            )
        ).json()

        survivor_item = (
            await client.post(
                f"/api/projects/{survivor_project['id']}/items",
                data={"language": "en"},
                files={"file": ("SurvivorItem.wav", sample_wav_bytes, "audio/wav")},
            )
        ).json()

        deleted_project_files = [
            media_storage_dir / f"{active_root_item['id']}.wav",
            media_storage_dir / f"{nested_queued_item['id']}.wav",
        ]
        survivor_file = media_storage_dir / f"{survivor_item['id']}.wav"
        assert all(path.is_file() for path in deleted_project_files)
        assert survivor_file.is_file()

        del_resp = await client.delete(f"/api/projects/{project_to_delete['id']}")
        assert del_resp.status_code == 204
        assert await asyncio.to_thread(active_aborted.wait, 5.0)

        for path in deleted_project_files:
            assert not path.exists()

        survivor_done = await _wait_for_item_status(
            client, survivor_item["id"], {"completed", "failed"}
        )
        assert survivor_done["status"] == "completed"
        assert survivor_file.is_file()

        assert started_stems == [active_root_item["id"], survivor_item["id"]]
        assert cancelled_stems == [active_root_item["id"]]
        assert (await client.get(f"/api/projects/{project_to_delete['id']}")).status_code == 404
