import subprocess
import uuid

import pytest
from httpx import AsyncClient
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
    path = tmp_path_factory.mktemp("media_export_fixtures") / "sample.wav"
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


async def test_export_rejects_non_completed_409_missing_404_and_invalid_params_422(
    async_client: AsyncClient,
    db_session: AsyncSession,
    sample_wav_bytes: bytes,
) -> None:
    project = await _create_project(async_client, "Exports")
    uploaded = await _upload_item(async_client, project["id"], "clip.wav", sample_wav_bytes)
    item_id = uuid.UUID(uploaded["id"])

    valid_params = {
        "format": "txt",
        "max_words": 8,
        "max_duration": 10.0,
        "max_chars": 80,
        "sentence_aware": True,
    }

    for non_completed_status in ("queued", "transcribing", "failed"):
        item_row = await db_session.get(Item, item_id)
        assert item_row is not None
        item_row.status = non_completed_status
        await db_session.commit()

        resp = await async_client.get(f"/api/items/{item_id}/export", params=valid_params)
        assert resp.status_code == 409

    missing_resp = await async_client.get(
        f"/api/items/{uuid.uuid4()}/export",
        params=valid_params,
    )
    assert missing_resp.status_code == 404

    item_row = await db_session.get(Item, item_id)
    assert item_row is not None
    item_row.status = "completed"
    await db_session.commit()

    invalid_param_cases = [
        {**valid_params, "format": "docx"},
        {**valid_params, "max_words": 0},
        {**valid_params, "max_words": -3},
        {**valid_params, "max_duration": 0},
        {**valid_params, "max_duration": -1.5},
        {**valid_params, "max_chars": 0},
        {**valid_params, "max_chars": -10},
    ]
    for bad_params in invalid_param_cases:
        resp = await async_client.get(f"/api/items/{item_id}/export", params=bad_params)
        assert resp.status_code == 422


async def test_export_empty_transcript_returns_expected_bodies_and_headers(
    async_client: AsyncClient,
    db_session: AsyncSession,
    sample_wav_bytes: bytes,
) -> None:
    project = await _create_project(async_client, "Exports")
    uploaded = await _upload_item(async_client, project["id"], "Silent Clip.wav", sample_wav_bytes)
    item_id = uuid.UUID(uploaded["id"])

    item_row = await db_session.get(Item, item_id)
    assert item_row is not None
    item_row.status = "completed"
    await db_session.commit()

    base_params = {
        "max_words": 8,
        "max_duration": 10.0,
        "max_chars": 80,
        "sentence_aware": True,
    }

    txt_resp = await async_client.get(
        f"/api/items/{item_id}/export",
        params={**base_params, "format": "txt"},
    )
    assert txt_resp.status_code == 200
    assert txt_resp.text == ""
    assert 'filename="Silent Clip.txt"' in txt_resp.headers["content-disposition"]
    assert txt_resp.headers["content-type"].startswith("text/plain")

    csv_resp = await async_client.get(
        f"/api/items/{item_id}/export",
        params={**base_params, "format": "csv"},
    )
    assert csv_resp.status_code == 200
    assert csv_resp.text == "Start,End,Text\n"
    assert 'filename="Silent Clip.csv"' in csv_resp.headers["content-disposition"]
    assert csv_resp.headers["content-type"].startswith("text/csv")

    srt_resp = await async_client.get(
        f"/api/items/{item_id}/export",
        params={**base_params, "format": "srt"},
    )
    assert srt_resp.status_code == 200
    assert srt_resp.text == ""
    assert 'filename="Silent Clip.srt"' in srt_resp.headers["content-disposition"]
    assert "subrip" in srt_resp.headers["content-type"]


async def test_export_resegments_by_limits_and_sentence_awareness_across_formats(
    async_client: AsyncClient,
    db_session: AsyncSession,
    sample_wav_bytes: bytes,
) -> None:
    project = await _create_project(async_client, "Exports")
    uploaded = await _upload_item(async_client, project["id"], "Interview.wav", sample_wav_bytes)
    item_id = uuid.UUID(uploaded["id"])

    item_row = await db_session.get(Item, item_id)
    assert item_row is not None
    item_row.status = "completed"
    db_session.add(
        TranscriptSegment(
            item_id=item_id,
            position=0,
            start_time=0.0,
            end_time=6.5,
            text='Hello, world! "Really?" Yes.',
            words=[
                {"word": "Hello,", "start": 0.0, "end": 0.8},
                {"word": "world!", "start": 0.9, "end": 1.5},
                {"word": '"Really?"', "start": 1.6, "end": 2.4},
                {"word": "Yes.", "start": 2.5, "end": 3.0},
                {"word": "Superlongword", "start": 3.1, "end": 6.5},
            ],
        )
    )
    await db_session.commit()

    # 1. Sentence-aware=True with generous limits breaks after world!, "Really?", Yes.
    txt_sentence = await async_client.get(
        f"/api/items/{item_id}/export",
        params={
            "format": "txt",
            "max_words": 8,
            "max_duration": 10.0,
            "max_chars": 80,
            "sentence_aware": True,
        },
    )
    assert txt_sentence.status_code == 200
    assert txt_sentence.text == 'Hello, world!\n\n"Really?"\n\nYes.\n\nSuperlongword'

    # 2. Sentence-aware=False + max_words=3 groups first 3 words, then remaining 2 words
    csv_no_sentence = await async_client.get(
        f"/api/items/{item_id}/export",
        params={
            "format": "csv",
            "max_words": 3,
            "max_duration": 10.0,
            "max_chars": 100,
            "sentence_aware": False,
        },
    )
    assert csv_no_sentence.status_code == 200
    assert csv_no_sentence.text == (
        "Start,End,Text\n"
        '00:00:00.000,00:00:02.400,"Hello, world! ""Really?"""\n'
        "00:00:02.500,00:00:06.500,Yes. Superlongword\n"
    )

    # 3. max_duration=2.0 + max_chars=10 (Superlongword emits as a single-word segment)
    srt_limits = await async_client.get(
        f"/api/items/{item_id}/export",
        params={
            "format": "srt",
            "max_words": 8,
            "max_duration": 2.0,
            "max_chars": 10,
            "sentence_aware": False,
        },
    )
    assert srt_limits.status_code == 200
    assert srt_limits.text == (
        "1\n"
        "00:00:00,000 --> 00:00:00,800\n"
        "Hello,\n\n"
        "2\n"
        "00:00:00,900 --> 00:00:01,500\n"
        "world!\n\n"
        "3\n"
        "00:00:01,600 --> 00:00:02,400\n"
        '"Really?"\n\n'
        "4\n"
        "00:00:02,500 --> 00:00:03,000\n"
        "Yes.\n\n"
        "5\n"
        "00:00:03,100 --> 00:00:06,500\n"
        "Superlongword\n"
    )


async def test_export_resegments_edited_and_saved_transcript(
    async_client: AsyncClient,
    db_session: AsyncSession,
    sample_wav_bytes: bytes,
) -> None:
    project = await _create_project(async_client, "Exports")
    uploaded = await _upload_item(async_client, project["id"], "Edited.wav", sample_wav_bytes)
    item_id = uuid.UUID(uploaded["id"])
    seg_id = uuid.uuid4()

    item_row = await db_session.get(Item, item_id)
    assert item_row is not None
    item_row.status = "completed"
    db_session.add(
        TranscriptSegment(
            id=seg_id,
            item_id=item_id,
            position=0,
            start_time=0.0,
            end_time=4.0,
            text="One two three four",
            words=[
                {"word": "One", "start": 0.0, "end": 1.0},
                {"word": "two", "start": 1.0, "end": 2.0},
                {"word": "three", "start": 2.0, "end": 3.0},
                {"word": "four", "start": 3.0, "end": 4.0},
            ],
        )
    )
    await db_session.commit()

    patch_resp = await async_client.patch(
        f"/api/items/{item_id}/transcript",
        json={"segments": [{"id": str(seg_id), "text": "One beta. three four"}]},
    )
    assert patch_resp.status_code == 200

    export_resp = await async_client.get(
        f"/api/items/{item_id}/export",
        params={
            "format": "txt",
            "max_words": 8,
            "max_duration": 10.0,
            "max_chars": 80,
            "sentence_aware": True,
        },
    )
    assert export_resp.status_code == 200
    assert export_resp.text == "One beta.\n\nthree four"
