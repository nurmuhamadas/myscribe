from __future__ import annotations

import logging
import math
import threading
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

from myscribe_be.schemas.item import ItemLanguage

logger = logging.getLogger(__name__)

DEFAULT_WHISPER_MODEL = "Systran/faster-whisper-large-v3"


@dataclass(frozen=True, slots=True)
class WordTiming:
    word: str
    start: float
    end: float

    def to_dict(self) -> dict[str, float | str]:
        return {
            "word": self.word,
            "start": self.start,
            "end": self.end,
        }


@dataclass(frozen=True, slots=True)
class TranscribedSegment:
    start_time: float
    end_time: float
    text: str
    words: list[WordTiming]


class TranscriptionCancelledError(Exception):
    """Raised when an in-flight transcription is cancelled before completion."""


ProgressCallback = Callable[[int], None]


class Transcriber(Protocol):
    def transcribe(
        self,
        audio_path: Path,
        *,
        language: ItemLanguage,
        duration_seconds: float,
        cancel_event: threading.Event,
        on_progress: ProgressCallback | None = None,
    ) -> list[TranscribedSegment]: ...


def _default_cuda_available() -> bool:
    try:
        import ctranslate2

        return int(ctranslate2.get_cuda_device_count()) > 0
    except Exception:
        return False


def _default_model_factory(
    model_size_or_path: str,
    *,
    device: str,
    compute_type: str,
    local_files_only: bool,
) -> Any:
    from faster_whisper import WhisperModel

    return WhisperModel(
        model_size_or_path,
        device=device,
        compute_type=compute_type,
        local_files_only=local_files_only,
    )


class FasterWhisperTranscriber:
    """Production local Whisper large-v3 adapter backed by faster-whisper (CTranslate2)."""

    def __init__(
        self,
        model_size_or_path: str = DEFAULT_WHISPER_MODEL,
        *,
        model_factory: Callable[..., Any] | None = None,
        cuda_available_fn: Callable[[], bool] | None = None,
    ) -> None:
        self._model_size_or_path = model_size_or_path
        self._model_factory = model_factory or _default_model_factory
        self._cuda_available_fn = cuda_available_fn or _default_cuda_available
        self._model: Any | None = None
        self._device: str | None = None
        self._compute_type: str | None = None
        self._lock = threading.Lock()

    @property
    def device(self) -> str | None:
        return self._device

    @property
    def compute_type(self) -> str | None:
        return self._compute_type

    def _load_with_offline_preference(self, *, device: str, compute_type: str) -> Any:
        try:
            return self._model_factory(
                self._model_size_or_path,
                device=device,
                compute_type=compute_type,
                local_files_only=True,
            )
        except Exception as local_exc:
            logger.info(
                "Local cache load failed for %s on %s (%s): %s; retrying with network lookup.",
                self._model_size_or_path,
                device,
                compute_type,
                local_exc,
            )
            return self._model_factory(
                self._model_size_or_path,
                device=device,
                compute_type=compute_type,
                local_files_only=False,
            )

    def _get_or_load_model(self) -> Any:
        if self._model is not None:
            return self._model

        with self._lock:
            if self._model is not None:
                return self._model

            if self._cuda_available_fn():
                try:
                    model = self._load_with_offline_preference(
                        device="cuda",
                        compute_type="int8_float16",
                    )
                    self._model = model
                    self._device = "cuda"
                    self._compute_type = "int8_float16"
                    logger.info(
                        "Loaded %s on CUDA (int8_float16).",
                        self._model_size_or_path,
                    )
                    return self._model
                except Exception:
                    logger.warning(
                        "Failed to initialize %s on CUDA (int8_float16); falling back to CPU int8.",
                        self._model_size_or_path,
                        exc_info=True,
                    )

            model = self._load_with_offline_preference(
                device="cpu",
                compute_type="int8",
            )
            self._model = model
            self._device = "cpu"
            self._compute_type = "int8"
            logger.info(
                "Loaded %s on CPU (int8).",
                self._model_size_or_path,
            )
            return self._model

    def transcribe(
        self,
        audio_path: Path,
        *,
        language: ItemLanguage,
        duration_seconds: float,
        cancel_event: threading.Event,
        on_progress: ProgressCallback | None = None,
    ) -> list[TranscribedSegment]:
        if cancel_event.is_set():
            raise TranscriptionCancelledError()

        model = self._get_or_load_model()

        if cancel_event.is_set():
            raise TranscriptionCancelledError()

        raw_segments, _info = model.transcribe(
            str(audio_path),
            language=language,
            word_timestamps=True,
        )

        segments: list[TranscribedSegment] = []
        for raw_segment in raw_segments:
            if cancel_event.is_set():
                raise TranscriptionCancelledError()

            raw_end = max(0.0, float(getattr(raw_segment, "end", 0.0)))
            if on_progress is not None and duration_seconds > 0:
                progress_pct = min(99, max(0, math.floor((raw_end / duration_seconds) * 100)))
                on_progress(progress_pct)

            text = str(getattr(raw_segment, "text", "") or "").strip()
            if not text:
                continue

            start_time = max(0.0, float(getattr(raw_segment, "start", 0.0)))
            end_time = max(start_time, raw_end)

            words: list[WordTiming] = []
            for raw_word in getattr(raw_segment, "words", None) or []:
                word_text = str(getattr(raw_word, "word", "") or "").strip()
                if not word_text:
                    continue
                word_start = max(0.0, float(getattr(raw_word, "start", start_time)))
                word_end = max(word_start, float(getattr(raw_word, "end", word_start)))
                words.append(WordTiming(word=word_text, start=word_start, end=word_end))

            segments.append(
                TranscribedSegment(
                    start_time=start_time,
                    end_time=end_time,
                    text=text,
                    words=words,
                )
            )

        if cancel_event.is_set():
            raise TranscriptionCancelledError()

        return segments
