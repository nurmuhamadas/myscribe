import subprocess
import uuid
from pathlib import Path

import pytest
from httpx import AsyncClient

pytestmark = pytest.mark.integration


def _run_ffmpeg(*args: str) -> None:
    subprocess.run(
        ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *args],
        check=True,
    )


@pytest.fixture(scope="session")
def sample_wav_bytes(tmp_path_factory: pytest.TempPathFactory) -> bytes:
    path = tmp_path_factory.mktemp("media_actions_fixtures") / "sample.wav"
    _run_ffmpeg(
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=1.0",
        "-ar",
        "16000",
        "-ac",
        "1",
        str(path),
    )
    return path.read_bytes()


async def _create_project(async_client: AsyncClient, name: str) -> dict:
    resp = await async_client.post("/api/projects", json={"name": name})
    assert resp.status_code == 201
    return resp.json()


async def _create_folder(
    async_client: AsyncClient,
    project_id: str,
    name: str,
    parent_id: str | None = None,
) -> dict:
    payload: dict[str, str | None] = {"name": name}
    if parent_id is not None:
        payload["parent_id"] = parent_id
    resp = await async_client.post(f"/api/projects/{project_id}/folders", json=payload)
    assert resp.status_code == 201
    return resp.json()


async def _upload_item(
    async_client: AsyncClient,
    project_id: str,
    filename: str,
    wav_bytes: bytes,
    folder_id: str | None = None,
    language: str = "id",
) -> dict:
    data: dict[str, str] = {"language": language}
    if folder_id is not None:
        data["folder_id"] = folder_id
    resp = await async_client.post(
        f"/api/projects/{project_id}/items",
        data=data,
        files={"file": (filename, wav_bytes, "audio/wav")},
    )
    assert resp.status_code == 201
    return resp.json()


async def test_rename_item_trims_whitespace_keeps_stored_media_and_enforces_sibling_uniqueness(
    async_client: AsyncClient,
    sample_wav_bytes: bytes,
    media_storage_dir: Path,
) -> None:
    project_a = await _create_project(async_client, "Project Alpha")
    project_b = await _create_project(async_client, "Project Beta")
    folder_1 = await _create_folder(async_client, project_a["id"], "Folder 1")
    folder_2 = await _create_folder(async_client, project_a["id"], "Folder 2")

    root_item_1 = await _upload_item(async_client, project_a["id"], "intro.wav", sample_wav_bytes)
    root_item_2 = await _upload_item(async_client, project_a["id"], "outro.wav", sample_wav_bytes)
    folder_1_item_1 = await _upload_item(
        async_client, project_a["id"], "clip-a.wav", sample_wav_bytes, folder_id=folder_1["id"]
    )
    folder_1_item_2 = await _upload_item(
        async_client, project_a["id"], "clip-b.wav", sample_wav_bytes, folder_id=folder_1["id"]
    )
    folder_2_item = await _upload_item(
        async_client, project_a["id"], "other.wav", sample_wav_bytes, folder_id=folder_2["id"]
    )
    project_b_item = await _upload_item(async_client, project_b["id"], "beta.wav", sample_wav_bytes)

    stored_files_before = sorted(p.name for p in media_storage_dir.iterdir())

    # Rename root item with surrounding whitespace -> trimmed
    rename_resp = await async_client.patch(
        f"/api/items/{root_item_1['id']}",
        json={"name": "  Opening Remarks  "},
    )
    assert rename_resp.status_code == 200
    renamed = rename_resp.json()
    assert renamed["id"] == root_item_1["id"]
    assert renamed["name"] == "Opening Remarks"
    assert renamed["status"] == "queued"

    # Stored files on disk are unchanged (not moved or recreated)
    assert sorted(p.name for p in media_storage_dir.iterdir()) == stored_files_before

    # Case-insensitive self-rename (changing casing) succeeds
    recase_resp = await async_client.patch(
        f"/api/items/{root_item_1['id']}",
        json={"name": "opening remarks"},
    )
    assert recase_resp.status_code == 200
    assert recase_resp.json()["name"] == "opening remarks"

    # Case-insensitive duplicate in same Project root -> 409 Conflict
    root_conflict = await async_client.patch(
        f"/api/items/{root_item_2['id']}",
        json={"name": "OPENING REMARKS"},
    )
    assert root_conflict.status_code == 409

    # Case-insensitive duplicate in same Folder -> 409 Conflict
    folder_conflict = await async_client.patch(
        f"/api/items/{folder_1_item_2['id']}",
        json={"name": "CLIP-A"},
    )
    assert folder_conflict.status_code == 409

    # Identical name allowed in a different Folder of the same Project
    diff_folder_resp = await async_client.patch(
        f"/api/items/{folder_2_item['id']}",
        json={"name": "clip-a"},
    )
    assert diff_folder_resp.status_code == 200
    assert diff_folder_resp.json()["name"] == "clip-a"

    # Identical name allowed in a different Project
    diff_project_resp = await async_client.patch(
        f"/api/items/{project_b_item['id']}",
        json={"name": "Opening Remarks"},
    )
    assert diff_project_resp.status_code == 200
    assert diff_project_resp.json()["name"] == "Opening Remarks"

    # Identical name allowed in Folder vs Project root
    root_vs_folder_resp = await async_client.patch(
        f"/api/items/{folder_1_item_1['id']}",
        json={"name": "Opening Remarks"},
    )
    assert root_vs_folder_resp.status_code == 200
    assert root_vs_folder_resp.json()["name"] == "Opening Remarks"

    # Empty, whitespace-only, null, or overly long names -> 422
    for invalid_payload in [
        {"name": ""},
        {"name": "   "},
        {"name": None},
        {"name": "a" * 256},
    ]:
        invalid_resp = await async_client.patch(
            f"/api/items/{root_item_1['id']}",
            json=invalid_payload,
        )
        assert invalid_resp.status_code == 422

    # Missing Item -> 404
    missing_resp = await async_client.patch(
        f"/api/items/{uuid.uuid4()}",
        json={"name": "Valid Name"},
    )
    assert missing_resp.status_code == 404


async def test_download_audio_streams_original_bytes_and_reflects_item_rename(
    async_client: AsyncClient,
    sample_wav_bytes: bytes,
    media_storage_dir: Path,
) -> None:
    project = await _create_project(async_client, "Audio Downloads")
    item = await _upload_item(async_client, project["id"], "initial-clip.wav", sample_wav_bytes)

    # Download immediately after upload (while status is queued)
    download_resp = await async_client.get(
        f"/api/items/{item['id']}/audio",
        headers={"Origin": "http://localhost:5173"},
    )
    assert download_resp.status_code == 200
    assert download_resp.content == sample_wav_bytes
    disposition = download_resp.headers.get("content-disposition", "")
    assert "attachment" in disposition.lower()
    assert 'filename="initial-clip.wav"' in disposition
    expose_headers = download_resp.headers.get("access-control-expose-headers", "")
    assert "content-disposition" in expose_headers.lower()

    # Rename the Item and confirm Download Audio immediately uses the new name
    rename_resp = await async_client.patch(
        f"/api/items/{item['id']}",
        json={"name": "Renamed Keynote"},
    )
    assert rename_resp.status_code == 200

    renamed_download = await async_client.get(f"/api/items/{item['id']}/audio")
    assert renamed_download.status_code == 200
    assert renamed_download.content == sample_wav_bytes
    renamed_disposition = renamed_download.headers.get("content-disposition", "")
    assert "attachment" in renamed_disposition.lower()
    assert (
        'filename="Renamed Keynote.wav"' in renamed_disposition
        or "filename*=utf-8''Renamed%20Keynote.wav" in renamed_disposition
    )

    # Missing Item -> 404
    missing_item_resp = await async_client.get(f"/api/items/{uuid.uuid4()}/audio")
    assert missing_item_resp.status_code == 404

    # Missing file on disk -> 404
    for stored_file in media_storage_dir.iterdir():
        stored_file.unlink()
    missing_file_resp = await async_client.get(f"/api/items/{item['id']}/audio")
    assert missing_file_resp.status_code == 404
