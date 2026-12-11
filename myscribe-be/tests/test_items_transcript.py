import subprocess
import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select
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
    path = tmp_path_factory.mktemp("media_transcript_fixtures") / "sample.wav"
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


async def _upload_item(
    async_client: AsyncClient,
    project_id: str,
    filename: str,
    wav_bytes: bytes,
) -> dict:
    resp = await async_client.post(
        f"/api/projects/{project_id}/items",
        data={"language": "en"},
        files={"file": (filename, wav_bytes, "audio/wav")},
    )
    assert resp.status_code == 201
    return resp.json()


async def test_patch_transcript_rejects_non_completed_item_with_409_and_missing_with_404(
    async_client: AsyncClient,
    db_session: AsyncSession,
    sample_wav_bytes: bytes,
) -> None:
    project = await _create_project(async_client, "Interviews")
    uploaded = await _upload_item(async_client, project["id"], "clip.wav", sample_wav_bytes)
    item_id = uuid.UUID(uploaded["id"])

    for non_completed_status in ("queued", "transcribing", "failed"):
        item_row = await db_session.get(Item, item_id)
        assert item_row is not None
        item_row.status = non_completed_status
        await db_session.commit()

        resp = await async_client.patch(
            f"/api/items/{item_id}/transcript",
            json={"segments": []},
        )
        assert resp.status_code == 409

    missing_resp = await async_client.patch(
        f"/api/items/{uuid.uuid4()}/transcript",
        json={"segments": []},
    )
    assert missing_resp.status_code == 404


async def test_patch_transcript_trims_prunes_empty_segments_reindexes_and_clears_all(
    async_client: AsyncClient,
    db_session: AsyncSession,
    sample_wav_bytes: bytes,
) -> None:
    project = await _create_project(async_client, "Podcasts")
    uploaded = await _upload_item(async_client, project["id"], "ep1.wav", sample_wav_bytes)
    item_id = uuid.UUID(uploaded["id"])

    item_row = await db_session.get(Item, item_id)
    assert item_row is not None
    item_row.status = "completed"
    item_row.progress = 100
    seg0 = TranscriptSegment(
        id=uuid.uuid4(),
        item_id=item_id,
        position=0,
        start_time=0.0,
        end_time=2.0,
        text="Intro noise.",
        words=[
            {"word": "Intro", "start": 0.0, "end": 0.9},
            {"word": "noise.", "start": 1.0, "end": 2.0},
        ],
    )
    seg1 = TranscriptSegment(
        id=uuid.uuid4(),
        item_id=item_id,
        position=1,
        start_time=2.5,
        end_time=5.0,
        text="Um silence",
        words=[
            {"word": "Um", "start": 2.5, "end": 3.0},
            {"word": "silence", "start": 3.2, "end": 5.0},
        ],
    )
    seg2 = TranscriptSegment(
        id=uuid.uuid4(),
        item_id=item_id,
        position=2,
        start_time=5.5,
        end_time=8.0,
        text="Main topic here.",
        words=[
            {"word": "Main", "start": 5.5, "end": 6.1},
            {"word": "topic", "start": 6.2, "end": 7.0},
            {"word": "here.", "start": 7.1, "end": 8.0},
        ],
    )
    db_session.add_all([seg0, seg1, seg2])
    await db_session.commit()

    # Clear seg1 to whitespace, omit seg0 (removed), trim seg2
    resp = await async_client.patch(
        f"/api/items/{item_id}/transcript",
        json={
            "segments": [
                {"id": str(seg1.id), "text": "   \t\n "},
                {"id": str(seg2.id), "text": "  Main topic updated.  "},
            ]
        },
    )
    assert resp.status_code == 200
    detail = resp.json()
    assert len(detail["segments"]) == 1
    assert detail["segments"][0]["id"] == str(seg2.id)
    assert detail["segments"][0]["position"] == 0
    assert detail["segments"][0]["text"] == "Main topic updated."
    assert detail["segments"][0]["start_time"] == 5.5
    assert detail["segments"][0]["end_time"] == 8.0

    # Verify via GET as well
    get_resp = await async_client.get(f"/api/items/{item_id}")
    assert get_resp.status_code == 200
    assert get_resp.json()["segments"] == detail["segments"]

    # Reject unknown segment ID
    bad_resp = await async_client.patch(
        f"/api/items/{item_id}/transcript",
        json={"segments": [{"id": str(uuid.uuid4()), "text": "Unknown"}]},
    )
    assert bad_resp.status_code == 422

    # Remove all remaining segments
    clear_resp = await async_client.patch(
        f"/api/items/{item_id}/transcript",
        json={"segments": []},
    )
    assert clear_resp.status_code == 200
    assert clear_resp.json()["segments"] == []


async def test_patch_transcript_preserves_unchanged_word_timings_and_realigns_edited_spans(
    async_client: AsyncClient,
    db_session: AsyncSession,
    sample_wav_bytes: bytes,
) -> None:
    project = await _create_project(async_client, "Lectures")
    uploaded = await _upload_item(async_client, project["id"], "lecture.wav", sample_wav_bytes)
    item_id = uuid.UUID(uploaded["id"])

    item_row = await db_session.get(Item, item_id)
    assert item_row is not None
    item_row.status = "completed"
    item_row.progress = 100

    seg0 = TranscriptSegment(
        id=uuid.uuid4(),
        item_id=item_id,
        position=0,
        start_time=0.0,
        end_time=4.0,
        text="Hello wrld today",
        words=[
            {"word": "Hello", "start": 0.2, "end": 0.8},
            {"word": "wrld", "start": 1.0, "end": 1.6},
            {"word": "today", "start": 2.0, "end": 2.8},
        ],
    )
    seg1 = TranscriptSegment(
        id=uuid.uuid4(),
        item_id=item_id,
        position=1,
        start_time=5.0,
        end_time=8.0,
        text="Original",
        words=[],
    )
    db_session.add_all([seg0, seg1])
    await db_session.commit()

    resp = await async_client.patch(
        f"/api/items/{item_id}/transcript",
        json={
            "segments": [
                {"id": str(seg0.id), "text": "Hello brave new world today"},
                {"id": str(seg1.id), "text": "One two"},
            ]
        },
    )
    assert resp.status_code == 200

    db_session.expire_all()
    saved_segments = (
        (
            await db_session.execute(
                select(TranscriptSegment)
                .where(TranscriptSegment.item_id == item_id)
                .order_by(TranscriptSegment.position.asc())
            )
        )
        .scalars()
        .all()
    )
    assert len(saved_segments) == 2

    words0 = saved_segments[0].words
    assert [w["word"] for w in words0] == ["Hello", "brave", "new", "world", "today"]
    # Unchanged anchor words keep exact original Whisper timestamps
    assert words0[0] == {"word": "Hello", "start": 0.2, "end": 0.8}
    assert words0[4] == {"word": "today", "start": 2.0, "end": 2.8}
    # Replaced/inserted span ("brave", "new", "world") is distributed monotonically in [0.8, 2.0]
    assert words0[1]["start"] >= 0.8
    assert words0[3]["end"] <= 2.0
    for idx, word in enumerate(words0):
        assert 0.0 <= word["start"] <= word["end"] <= 4.0
        if idx > 0:
            assert words0[idx - 1]["end"] <= word["start"]
    # Proportional to character length: "brave" (5) > "new" (3)
    assert (words0[1]["end"] - words0[1]["start"]) > (words0[2]["end"] - words0[2]["start"])

    words1 = saved_segments[1].words
    assert [w["word"] for w in words1] == ["One", "two"]
    assert words1[0]["start"] == 5.0
    assert words1[1]["end"] == 8.0
    assert words1[0]["end"] <= words1[1]["start"]
