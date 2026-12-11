import subprocess
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession

from myscribe_be.models.item import Item
from myscribe_be.models.transcript_segment import TranscriptSegment

pytestmark = pytest.mark.integration


def _run_ffmpeg(*args: str) -> None:
    subprocess.run(
        ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", *args],
        check=True,
    )


@pytest.fixture(scope="session")
def sample_wav_bytes(tmp_path_factory: pytest.TempPathFactory) -> bytes:
    path = tmp_path_factory.mktemp("media_detail_fixtures") / "sample.wav"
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


async def test_get_item_detail_returns_root_metadata_empty_breadcrumbs_and_ordered_segments(
    async_client: AsyncClient,
    db_session: AsyncSession,
    sample_wav_bytes: bytes,
) -> None:
    project = await _create_project(async_client, "Keynotes")
    uploaded = await _upload_item(
        async_client, project["id"], "Opening Keynote.wav", sample_wav_bytes, language="en"
    )
    item_id = uuid.UUID(uploaded["id"])

    # Mark item completed and insert segments out of position order to verify ORDER BY position ASC
    item_row = await db_session.get(Item, item_id)
    assert item_row is not None
    item_row.status = "completed"
    item_row.progress = 100
    db_session.add_all(
        [
            TranscriptSegment(
                item_id=item_id,
                position=2,
                start_time=3661.4,
                end_time=3665.0,
                text="Closing remarks.",
                words=[{"word": "Closing", "start": 3661.4, "end": 3662.5}],
            ),
            TranscriptSegment(
                item_id=item_id,
                position=0,
                start_time=0.0,
                end_time=4.2,
                text="Welcome everyone.",
                words=[{"word": "Welcome", "start": 0.0, "end": 1.5}],
            ),
            TranscriptSegment(
                item_id=item_id,
                position=1,
                start_time=65.8,
                end_time=70.1,
                text="Let us begin.",
                words=[{"word": "Let", "start": 65.8, "end": 66.2}],
            ),
        ]
    )
    await db_session.commit()
    await db_session.refresh(item_row)

    resp = await async_client.get(f"/api/items/{item_id}")
    assert resp.status_code == 200
    detail = resp.json()

    assert detail["id"] == uploaded["id"]
    assert detail["project_id"] == project["id"]
    assert detail["folder_id"] is None
    assert detail["name"] == "Opening Keynote"
    assert detail["language"] == "en"
    assert detail["status"] == "completed"
    assert detail["progress"] == 100
    assert detail["error_message"] is None
    assert detail["audio_original_extension"] == ".wav"
    assert detail["duration_seconds"] > 0
    assert detail["breadcrumbs"] == []

    assert [seg["position"] for seg in detail["segments"]] == [0, 1, 2]
    assert [seg["text"] for seg in detail["segments"]] == [
        "Welcome everyone.",
        "Let us begin.",
        "Closing remarks.",
    ]
    assert [seg["start_time"] for seg in detail["segments"]] == [0.0, 65.8, 3661.4]
    assert [seg["end_time"] for seg in detail["segments"]] == [4.2, 70.1, 3665.0]
    # Word-level timings stay encapsulated on the backend
    assert all("words" not in seg for seg in detail["segments"])


async def test_get_item_detail_returns_nested_breadcrumbs_empty_segments_without_n_plus_1(
    async_client: AsyncClient,
    db_session: AsyncSession,
    sample_wav_bytes: bytes,
) -> None:
    project = await _create_project(async_client, "Podcasts")
    level_1 = await _create_folder(async_client, project["id"], "Season 1")
    level_2 = await _create_folder(
        async_client, project["id"], "Interviews", parent_id=level_1["id"]
    )
    level_3 = await _create_folder(async_client, project["id"], "Raw", parent_id=level_2["id"])

    uploaded = await _upload_item(
        async_client,
        project["id"],
        "Silent Take.wav",
        sample_wav_bytes,
        folder_id=level_3["id"],
    )
    item_id = uuid.UUID(uploaded["id"])
    item_row = await db_session.get(Item, item_id)
    assert item_row is not None
    item_row.status = "completed"
    item_row.progress = 100
    await db_session.commit()
    await db_session.refresh(item_row)

    executed_queries: list[str] = []

    def _count_queries(_conn, _cursor, statement, _parameters, _context, _executemany) -> None:
        executed_queries.append(statement)

    sync_engine = db_session.bind.sync_engine  # type: ignore[union-attr]
    event.listen(sync_engine, "before_cursor_execute", _count_queries)
    try:
        resp = await async_client.get(f"/api/items/{item_id}")
    finally:
        event.remove(sync_engine, "before_cursor_execute", _count_queries)

    assert resp.status_code == 200
    detail = resp.json()
    assert detail["folder_id"] == level_3["id"]
    assert detail["breadcrumbs"] == [
        {"id": level_1["id"], "name": "Season 1"},
        {"id": level_2["id"], "name": "Interviews"},
        {"id": level_3["id"], "name": "Raw"},
    ]
    assert detail["segments"] == []
    # Constant query count: 1 Item lookup + 1 recursive CTE breadcrumbs + 1 ordered segments query
    assert 0 < len(executed_queries) <= 3


async def test_get_item_detail_returns_404_for_missing_and_422_for_malformed_uuid(
    async_client: AsyncClient,
) -> None:
    missing = await async_client.get(f"/api/items/{uuid.uuid4()}")
    assert missing.status_code == 404

    malformed = await async_client.get("/api/items/not-a-valid-uuid")
    assert malformed.status_code == 422
