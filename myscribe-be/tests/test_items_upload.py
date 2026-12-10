import subprocess
import uuid
from pathlib import Path

import pytest
from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from myscribe_be.models.item import Item

pytestmark = pytest.mark.integration


def _run_ffmpeg(*args: str) -> None:
    subprocess.run(
        ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *args],
        check=True,
    )


@pytest.fixture(scope="session")
def sample_wav_bytes(tmp_path_factory: pytest.TempPathFactory) -> bytes:
    path = tmp_path_factory.mktemp("media_fixtures") / "sample.wav"
    _run_ffmpeg(
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=1.5",
        "-ar",
        "16000",
        "-ac",
        "1",
        str(path),
    )
    return path.read_bytes()


@pytest.fixture(scope="session")
def sample_mp4_with_audio_bytes(tmp_path_factory: pytest.TempPathFactory) -> bytes:
    path = tmp_path_factory.mktemp("media_fixtures") / "with_audio.mp4"
    _run_ffmpeg(
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=64x64:d=1.2",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=1.2",
        "-c:v",
        "libx264",
        "-c:a",
        "aac",
        "-shortest",
        str(path),
    )
    return path.read_bytes()


@pytest.fixture(scope="session")
def silent_mp4_video_only_bytes(tmp_path_factory: pytest.TempPathFactory) -> bytes:
    path = tmp_path_factory.mktemp("media_fixtures") / "video_only.mp4"
    _run_ffmpeg(
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=64x64:d=1.0",
        "-c:v",
        "libx264",
        "-an",
        str(path),
    )
    return path.read_bytes()


async def _create_project(async_client: AsyncClient, name: str = "Interviews") -> dict:
    resp = await async_client.post("/api/projects", json={"name": name})
    assert resp.status_code == 201
    return resp.json()


async def _create_folder(
    async_client: AsyncClient,
    project_id: str,
    name: str = "Session 1",
) -> dict:
    resp = await async_client.post(f"/api/projects/{project_id}/folders", json={"name": name})
    assert resp.status_code == 201
    return resp.json()


async def test_upload_audio_source_at_project_root_creates_queued_item_and_stores_original_file(
    async_client: AsyncClient,
    media_storage_dir: Path,
    sample_wav_bytes: bytes,
) -> None:
    project = await _create_project(async_client)

    resp = await async_client.post(
        f"/api/projects/{project['id']}/items",
        data={"language": "id"},
        files={"file": ("Customer Interview.wav", sample_wav_bytes, "audio/wav")},
    )

    assert resp.status_code == 201
    item = resp.json()
    assert item["project_id"] == project["id"]
    assert item["folder_id"] is None
    assert item["name"] == "Customer Interview"
    assert item["language"] == "id"
    assert item["status"] == "queued"
    assert item["progress"] == 0
    assert item["error_message"] is None
    assert item["audio_original_extension"] == ".wav"
    assert item["duration_seconds"] == pytest.approx(1.5, abs=0.15)
    assert item["created_at"]
    assert item["updated_at"]

    stored_files = list(media_storage_dir.iterdir())
    assert len(stored_files) == 1
    assert stored_files[0].read_bytes() == sample_wav_bytes


async def test_upload_mp4_with_audio_inside_folder_with_english_language(
    async_client: AsyncClient,
    media_storage_dir: Path,
    sample_mp4_with_audio_bytes: bytes,
) -> None:
    project = await _create_project(async_client)
    folder = await _create_folder(async_client, project["id"], name="Field Recordings")

    resp = await async_client.post(
        f"/api/projects/{project['id']}/items",
        data={"language": "en", "folder_id": folder["id"]},
        files={"file": ("Demo Video.MP4", sample_mp4_with_audio_bytes, "video/mp4")},
    )

    assert resp.status_code == 201
    item = resp.json()
    assert item["project_id"] == project["id"]
    assert item["folder_id"] == folder["id"]
    assert item["name"] == "Demo Video"
    assert item["language"] == "en"
    assert item["status"] == "queued"
    assert item["progress"] == 0
    assert item["audio_original_extension"] == ".mp4"
    assert item["duration_seconds"] == pytest.approx(1.2, abs=0.2)

    stored_files = list(media_storage_dir.iterdir())
    assert len(stored_files) == 1
    assert stored_files[0].read_bytes() == sample_mp4_with_audio_bytes


async def test_upload_returns_404_for_missing_project_missing_folder_or_cross_project_folder(
    async_client: AsyncClient,
    media_storage_dir: Path,
    sample_wav_bytes: bytes,
) -> None:
    project_a = await _create_project(async_client, name="Project A")
    project_b = await _create_project(async_client, name="Project B")
    folder_b = await _create_folder(async_client, project_b["id"], name="Folder B")

    missing_project_resp = await async_client.post(
        f"/api/projects/{uuid.uuid4()}/items",
        data={"language": "id"},
        files={"file": ("clip.wav", sample_wav_bytes, "audio/wav")},
    )
    assert missing_project_resp.status_code == 404

    missing_folder_resp = await async_client.post(
        f"/api/projects/{project_a['id']}/items",
        data={"language": "id", "folder_id": str(uuid.uuid4())},
        files={"file": ("clip.wav", sample_wav_bytes, "audio/wav")},
    )
    assert missing_folder_resp.status_code == 404

    cross_project_resp = await async_client.post(
        f"/api/projects/{project_a['id']}/items",
        data={"language": "id", "folder_id": folder_b["id"]},
        files={"file": ("clip.wav", sample_wav_bytes, "audio/wav")},
    )
    assert cross_project_resp.status_code == 404

    assert list(media_storage_dir.iterdir()) == []


@pytest.mark.parametrize(
    ("filename", "content_type", "payload_kind"),
    [
        ("silent.mp4", "video/mp4", "silent_mp4"),
        ("corrupt.mp3", "audio/mpeg", "corrupt"),
        ("notes.txt", "text/plain", "text"),
        ("empty.wav", "audio/wav", "empty"),
    ],
)
async def test_upload_rejects_invalid_or_silent_media_without_db_row_or_orphan_file(
    async_client: AsyncClient,
    db_session: AsyncSession,
    media_storage_dir: Path,
    silent_mp4_video_only_bytes: bytes,
    filename: str,
    content_type: str,
    payload_kind: str,
) -> None:
    project = await _create_project(async_client)

    payloads = {
        "silent_mp4": silent_mp4_video_only_bytes,
        "corrupt": b"\x00\xff\xfe\xfdnot-valid-audio-bytes" * 20,
        "text": b"just some plain text notes\n",
        "empty": b"",
    }

    resp = await async_client.post(
        f"/api/projects/{project['id']}/items",
        data={"language": "id"},
        files={"file": (filename, payloads[payload_kind], content_type)},
    )

    assert resp.status_code == 400
    body = resp.json()
    assert isinstance(body["detail"], str) and body["detail"].strip()

    item_count = await db_session.scalar(select(func.count()).select_from(Item))
    assert item_count == 0
    assert list(media_storage_dir.iterdir()) == []


async def test_upload_rejects_unsupported_language(
    async_client: AsyncClient,
    media_storage_dir: Path,
    sample_wav_bytes: bytes,
) -> None:
    project = await _create_project(async_client)

    resp = await async_client.post(
        f"/api/projects/{project['id']}/items",
        data={"language": "fr"},
        files={"file": ("clip.wav", sample_wav_bytes, "audio/wav")},
    )

    assert resp.status_code == 422
    assert list(media_storage_dir.iterdir()) == []


async def test_upload_auto_names_and_suffixes_case_insensitive_siblings(
    async_client: AsyncClient,
    sample_wav_bytes: bytes,
) -> None:
    project = await _create_project(async_client)
    folder = await _create_folder(async_client, project["id"], name="Calls")

    first = await async_client.post(
        f"/api/projects/{project['id']}/items",
        data={"language": "id"},
        files={"file": ("  Standup Sync  .wav", sample_wav_bytes, "audio/wav")},
    )
    second = await async_client.post(
        f"/api/projects/{project['id']}/items",
        data={"language": "id"},
        files={"file": ("standup sync.wav", sample_wav_bytes, "audio/wav")},
    )
    third = await async_client.post(
        f"/api/projects/{project['id']}/items",
        data={"language": "id"},
        files={"file": ("STANDUP SYNC.wav", sample_wav_bytes, "audio/wav")},
    )

    assert first.status_code == 201
    assert second.status_code == 201
    assert third.status_code == 201
    assert first.json()["name"] == "Standup Sync"
    assert second.json()["name"] == "standup sync (2)"
    assert third.json()["name"] == "STANDUP SYNC (3)"

    # Same name in a different container (Folder) does not collide with Project root
    in_folder_1 = await async_client.post(
        f"/api/projects/{project['id']}/items",
        data={"language": "id", "folder_id": folder["id"]},
        files={"file": ("Standup Sync.wav", sample_wav_bytes, "audio/wav")},
    )
    in_folder_2 = await async_client.post(
        f"/api/projects/{project['id']}/items",
        data={"language": "id", "folder_id": folder["id"]},
        files={"file": ("standup sync.wav", sample_wav_bytes, "audio/wav")},
    )
    assert in_folder_1.status_code == 201
    assert in_folder_2.status_code == 201
    assert in_folder_1.json()["name"] == "Standup Sync"
    assert in_folder_2.json()["name"] == "standup sync (2)"

    # Empty stem after trimming falls back to "Untitled", and repeats suffix cleanly
    untitled_1 = await async_client.post(
        f"/api/projects/{project['id']}/items",
        data={"language": "id"},
        files={"file": ("   .wav", sample_wav_bytes, "audio/wav")},
    )
    untitled_2 = await async_client.post(
        f"/api/projects/{project['id']}/items",
        data={"language": "id"},
        files={"file": ("   .wav", sample_wav_bytes, "audio/wav")},
    )
    assert untitled_1.status_code == 201
    assert untitled_2.status_code == 201
    assert untitled_1.json()["name"] == "Untitled"
    assert untitled_2.json()["name"] == "Untitled (2)"

    # Long filename (>255 chars) truncates safely and still auto-suffixes within 255 chars
    long_stem = "a" * 270
    long_1 = await async_client.post(
        f"/api/projects/{project['id']}/items",
        data={"language": "id"},
        files={"file": (f"{long_stem}.wav", sample_wav_bytes, "audio/wav")},
    )
    long_2 = await async_client.post(
        f"/api/projects/{project['id']}/items",
        data={"language": "id"},
        files={"file": (f"{long_stem}.wav", sample_wav_bytes, "audio/wav")},
    )
    assert long_1.status_code == 201
    assert long_2.status_code == 201
    assert len(long_1.json()["name"]) == 255
    assert len(long_2.json()["name"]) == 255
    assert long_2.json()["name"].endswith(" (2)")
