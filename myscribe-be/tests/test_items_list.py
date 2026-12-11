import subprocess
import uuid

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
    path = tmp_path_factory.mktemp("media_list_fixtures") / "sample.wav"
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


async def test_list_items_scopes_to_project_root_and_folder_and_orders_newest_first(
    async_client: AsyncClient,
    sample_wav_bytes: bytes,
) -> None:
    project = await _create_project(async_client, "Interviews")
    folder = await _create_folder(async_client, project["id"], "Season 1")
    nested_folder = await _create_folder(
        async_client, project["id"], "Bonus", parent_id=folder["id"]
    )

    # Empty initially
    empty_root = await async_client.get(f"/api/projects/{project['id']}/items")
    assert empty_root.status_code == 200
    assert empty_root.json() == []

    empty_folder = await async_client.get(
        f"/api/projects/{project['id']}/items", params={"folder_id": folder["id"]}
    )
    assert empty_folder.status_code == 200
    assert empty_folder.json() == []

    # Upload items in root, folder, and nested folder
    root_first = await _upload_item(async_client, project["id"], "root-first.wav", sample_wav_bytes)
    root_second = await _upload_item(
        async_client, project["id"], "root-second.wav", sample_wav_bytes
    )
    folder_first = await _upload_item(
        async_client,
        project["id"],
        "folder-first.wav",
        sample_wav_bytes,
        folder_id=folder["id"],
    )
    folder_second = await _upload_item(
        async_client,
        project["id"],
        "folder-second.wav",
        sample_wav_bytes,
        folder_id=folder["id"],
    )
    await _upload_item(
        async_client,
        project["id"],
        "nested-only.wav",
        sample_wav_bytes,
        folder_id=nested_folder["id"],
    )

    # Root lists only direct root items, newest first
    root_resp = await async_client.get(f"/api/projects/{project['id']}/items")
    assert root_resp.status_code == 200
    root_items = root_resp.json()
    assert [item["id"] for item in root_items] == [root_second["id"], root_first["id"]]
    assert [item["name"] for item in root_items] == ["root-second", "root-first"]
    assert all(item["folder_id"] is None for item in root_items)

    # Folder lists only direct items inside that folder (excludes root and nested child folder)
    folder_resp = await async_client.get(
        f"/api/projects/{project['id']}/items", params={"folder_id": folder["id"]}
    )
    assert folder_resp.status_code == 200
    folder_items = folder_resp.json()
    assert [item["id"] for item in folder_items] == [
        folder_second["id"],
        folder_first["id"],
    ]
    assert [item["name"] for item in folder_items] == ["folder-second", "folder-first"]
    assert all(item["folder_id"] == folder["id"] for item in folder_items)


async def test_list_items_returns_404_for_missing_project_missing_folder_or_cross_project_folder(
    async_client: AsyncClient,
) -> None:
    project_a = await _create_project(async_client, "Project A")
    project_b = await _create_project(async_client, "Project B")
    folder_b = await _create_folder(async_client, project_b["id"], "Folder B")

    missing_project = await async_client.get(f"/api/projects/{uuid.uuid4()}/items")
    assert missing_project.status_code == 404

    missing_folder = await async_client.get(
        f"/api/projects/{project_a['id']}/items",
        params={"folder_id": str(uuid.uuid4())},
    )
    assert missing_folder.status_code == 404

    cross_project_folder = await async_client.get(
        f"/api/projects/{project_a['id']}/items",
        params={"folder_id": folder_b["id"]},
    )
    assert cross_project_folder.status_code == 404


async def test_project_read_endpoints_compute_item_count_across_root_and_nested_folders(
    async_client: AsyncClient,
    sample_wav_bytes: bytes,
) -> None:
    alpha = await _create_project(async_client, "Alpha Project")
    beta = await _create_project(async_client, "Beta Project")
    assert alpha["item_count"] == 0
    assert beta["item_count"] == 0

    root_folder = await _create_folder(async_client, alpha["id"], "Season 1")
    nested_folder = await _create_folder(
        async_client, alpha["id"], "Episode Extras", parent_id=root_folder["id"]
    )

    # Upload 1 item at root, 1 in root_folder, 1 in nested_folder for Alpha
    await _upload_item(async_client, alpha["id"], "root.wav", sample_wav_bytes)
    await _upload_item(
        async_client,
        alpha["id"],
        "folder.wav",
        sample_wav_bytes,
        folder_id=root_folder["id"],
    )
    await _upload_item(
        async_client,
        alpha["id"],
        "nested.wav",
        sample_wav_bytes,
        folder_id=nested_folder["id"],
    )
    # Upload 1 item in Beta
    await _upload_item(async_client, beta["id"], "beta.wav", sample_wav_bytes)

    list_resp = await async_client.get("/api/projects")
    assert list_resp.status_code == 200
    by_name = {project["name"]: project for project in list_resp.json()}
    assert by_name["Alpha Project"]["folder_count"] == 2
    assert by_name["Alpha Project"]["item_count"] == 3
    assert by_name["Beta Project"]["folder_count"] == 0
    assert by_name["Beta Project"]["item_count"] == 1

    get_resp = await async_client.get(f"/api/projects/{alpha['id']}")
    assert get_resp.status_code == 200
    assert get_resp.json()["folder_count"] == 2
    assert get_resp.json()["item_count"] == 3

    patch_resp = await async_client.patch(
        f"/api/projects/{alpha['id']}",
        json={"description": "Updated description"},
    )
    assert patch_resp.status_code == 200
    assert patch_resp.json()["folder_count"] == 2
    assert patch_resp.json()["item_count"] == 3
