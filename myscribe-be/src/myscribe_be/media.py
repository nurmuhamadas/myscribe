import asyncio
import json
import math
import os
import uuid
from dataclasses import dataclass
from pathlib import Path

from fastapi import UploadFile

UPLOAD_CHUNK_SIZE = 1024 * 1024  # 1 MiB
MAX_EXTENSION_LENGTH = 32


class MediaValidationError(Exception):
    """Raised when an uploaded file fails ffprobe audio validation."""


@dataclass(frozen=True)
class StoredAudioSource:
    relative_path: str
    absolute_path: Path
    original_extension: str
    duration_seconds: float


def extract_original_extension(filename: str | None) -> str:
    if not filename:
        return ""
    basename = Path(filename).name
    suffix = Path(basename).suffix.lower()
    if len(suffix) > MAX_EXTENSION_LENGTH:
        return ""
    return suffix


def _parse_non_negative_float(raw: object) -> float | None:
    if raw is None:
        return None
    try:
        value = float(str(raw))
    except (TypeError, ValueError):
        return None
    if not math.isfinite(value) or value < 0:
        return None
    return value


async def probe_audio_duration(file_path: Path) -> float:
    """Run ffprobe to verify at least one audio stream and return duration in seconds."""
    process = await asyncio.create_subprocess_exec(
        "ffprobe",
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(file_path),
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    stdout, _stderr = await process.communicate()
    if process.returncode != 0:
        raise MediaValidationError("Uploaded file could not be read as valid audio or video media.")

    try:
        payload = json.loads(stdout.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise MediaValidationError(
            "Uploaded file could not be read as valid audio or video media."
        ) from exc

    streams = payload.get("streams")
    if not isinstance(streams, list):
        raise MediaValidationError("Uploaded file does not contain an audio stream.")

    audio_streams = [
        stream
        for stream in streams
        if isinstance(stream, dict) and stream.get("codec_type") == "audio"
    ]
    if not audio_streams:
        raise MediaValidationError("Uploaded file does not contain an audio stream.")

    format_info = payload.get("format")
    duration: float | None = None
    if isinstance(format_info, dict):
        duration = _parse_non_negative_float(format_info.get("duration"))
    if duration is None:
        for stream in audio_streams:
            duration = _parse_non_negative_float(stream.get("duration"))
            if duration is not None:
                break

    if duration is None:
        raise MediaValidationError(
            "Unable to determine a valid audio duration from the uploaded file."
        )

    return duration


async def store_validated_audio_source(
    upload: UploadFile,
    media_storage_dir: Path,
    item_id: uuid.UUID,
) -> StoredAudioSource:
    """Stream upload to disk, validate with ffprobe, and persist untouched under item_id."""
    media_storage_dir.mkdir(parents=True, exist_ok=True)
    extension = extract_original_extension(upload.filename)
    temp_path = media_storage_dir / f".tmp-{uuid.uuid4()}{extension}"
    final_filename = f"{item_id}{extension}"
    final_path = media_storage_dir / final_filename

    try:
        total_bytes = 0
        with temp_path.open("wb") as handle:
            while True:
                chunk = await upload.read(UPLOAD_CHUNK_SIZE)
                if not chunk:
                    break
                handle.write(chunk)
                total_bytes += len(chunk)

        if total_bytes == 0:
            raise MediaValidationError("Uploaded file is empty.")

        duration_seconds = await probe_audio_duration(temp_path)
        os.replace(temp_path, final_path)
    except Exception:
        temp_path.unlink(missing_ok=True)
        final_path.unlink(missing_ok=True)
        raise

    return StoredAudioSource(
        relative_path=final_filename,
        absolute_path=final_path,
        original_extension=extension,
        duration_seconds=duration_seconds,
    )
