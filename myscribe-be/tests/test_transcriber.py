import threading
from pathlib import Path
from types import SimpleNamespace

import pytest

from myscribe_be.transcription import (
    DEFAULT_WHISPER_MODEL,
    FasterWhisperTranscriber,
    TranscriptionCancelledError,
)


class _FakeWhisperModel:
    def __init__(self, segments: list[SimpleNamespace]) -> None:
        self._segments = segments
        self.calls: list[dict] = []

    def transcribe(
        self,
        audio_path: str,
        *,
        language: str,
        word_timestamps: bool,
    ) -> tuple[list[SimpleNamespace], SimpleNamespace]:
        self.calls.append(
            {
                "audio_path": audio_path,
                "language": language,
                "word_timestamps": word_timestamps,
            }
        )
        return self._segments, SimpleNamespace(language=language)


def test_faster_whisper_prefers_cuda_int8_float16_offline_cache_and_reuses_warm_model(
    tmp_path: Path,
) -> None:
    factory_calls: list[dict] = []
    fake_model = _FakeWhisperModel(
        [
            SimpleNamespace(
                start=0.0,
                end=1.0,
                text="  Halo dunia  ",
                words=[
                    SimpleNamespace(word=" Halo", start=0.0, end=0.45),
                    SimpleNamespace(word=" dunia ", start=0.45, end=1.0),
                ],
            ),
            SimpleNamespace(start=1.0, end=1.2, text="   ", words=[]),
            SimpleNamespace(
                start=1.2,
                end=2.0,
                text="Terima kasih.",
                words=[
                    SimpleNamespace(word="Terima", start=1.2, end=1.6),
                    SimpleNamespace(word="kasih.", start=1.6, end=2.0),
                ],
            ),
        ]
    )

    def fake_factory(
        model_id: str,
        *,
        device: str,
        compute_type: str,
        local_files_only: bool,
    ) -> _FakeWhisperModel:
        factory_calls.append(
            {
                "model_id": model_id,
                "device": device,
                "compute_type": compute_type,
                "local_files_only": local_files_only,
            }
        )
        return fake_model

    transcriber = FasterWhisperTranscriber(
        model_factory=fake_factory,
        cuda_available_fn=lambda: True,
    )

    audio_file = tmp_path / "sample.wav"
    audio_file.write_bytes(b"fake")
    progress_updates: list[int] = []

    segments = transcriber.transcribe(
        audio_file,
        language="id",
        duration_seconds=2.0,
        cancel_event=threading.Event(),
        on_progress=progress_updates.append,
    )
    # Second call reuses the warm model instance without reloading
    transcriber.transcribe(
        audio_file,
        language="en",
        duration_seconds=2.0,
        cancel_event=threading.Event(),
    )

    assert factory_calls == [
        {
            "model_id": DEFAULT_WHISPER_MODEL,
            "device": "cuda",
            "compute_type": "int8_float16",
            "local_files_only": True,
        }
    ]
    assert transcriber.device == "cuda"
    assert transcriber.compute_type == "int8_float16"

    assert len(fake_model.calls) == 2
    assert fake_model.calls[0] == {
        "audio_path": str(audio_file),
        "language": "id",
        "word_timestamps": True,
    }
    assert fake_model.calls[1]["language"] == "en"
    assert fake_model.calls[1]["word_timestamps"] is True

    assert [seg.text for seg in segments] == ["Halo dunia", "Terima kasih."]
    assert [w.to_dict() for w in segments[0].words] == [
        {"word": "Halo", "start": 0.0, "end": 0.45},
        {"word": "dunia", "start": 0.45, "end": 1.0},
    ]
    assert progress_updates == [50, 60, 99]


def test_faster_whisper_transcriber_falls_back_to_cpu_int8_when_cuda_unavailable_or_fails(
    tmp_path: Path,
) -> None:
    audio_file = tmp_path / "sample.wav"
    audio_file.write_bytes(b"fake")

    # Case 1: CUDA unavailable
    calls_no_cuda: list[dict] = []
    model_no_cuda = _FakeWhisperModel([])

    def factory_no_cuda(
        model_id: str,
        *,
        device: str,
        compute_type: str,
        local_files_only: bool,
    ) -> _FakeWhisperModel:
        calls_no_cuda.append(
            {
                "model_id": model_id,
                "device": device,
                "compute_type": compute_type,
                "local_files_only": local_files_only,
            }
        )
        return model_no_cuda

    t1 = FasterWhisperTranscriber(
        model_factory=factory_no_cuda,
        cuda_available_fn=lambda: False,
    )
    t1.transcribe(audio_file, language="en", duration_seconds=1.0, cancel_event=threading.Event())
    assert calls_no_cuda == [
        {
            "model_id": DEFAULT_WHISPER_MODEL,
            "device": "cpu",
            "compute_type": "int8",
            "local_files_only": True,
        }
    ]
    assert t1.device == "cpu"
    assert t1.compute_type == "int8"

    # Case 2: CUDA reported available but initialization raises -> falls back to CPU int8
    calls_cuda_error: list[tuple[str, str, bool]] = []
    model_cpu_fallback = _FakeWhisperModel([])

    def factory_cuda_error(
        model_id: str,
        *,
        device: str,
        compute_type: str,
        local_files_only: bool,
    ) -> _FakeWhisperModel:
        calls_cuda_error.append((device, compute_type, local_files_only))
        if device == "cuda":
            raise RuntimeError("CUDA driver version is insufficient")
        if local_files_only:
            raise FileNotFoundError("not in local cache")
        return model_cpu_fallback

    t2 = FasterWhisperTranscriber(
        model_factory=factory_cuda_error,
        cuda_available_fn=lambda: True,
    )
    t2.transcribe(audio_file, language="id", duration_seconds=1.0, cancel_event=threading.Event())
    assert calls_cuda_error == [
        ("cuda", "int8_float16", True),
        ("cuda", "int8_float16", False),
        ("cpu", "int8", True),
        ("cpu", "int8", False),
    ]
    assert t2.device == "cpu"
    assert t2.compute_type == "int8"


def test_faster_whisper_transcriber_aborts_when_cancelled(tmp_path: Path) -> None:
    audio_file = tmp_path / "sample.wav"
    audio_file.write_bytes(b"fake")
    cancel_event = threading.Event()

    def segment_generator():
        yield SimpleNamespace(start=0.0, end=0.5, text="First", words=[])
        cancel_event.set()
        yield SimpleNamespace(start=0.5, end=1.0, text="Second", words=[])

    class _StreamingModel:
        def transcribe(self, *args, **kwargs):
            return segment_generator(), SimpleNamespace()

    transcriber = FasterWhisperTranscriber(
        model_factory=lambda *args, **kwargs: _StreamingModel(),
        cuda_available_fn=lambda: False,
    )

    with pytest.raises(TranscriptionCancelledError):
        transcriber.transcribe(
            audio_file,
            language="en",
            duration_seconds=1.0,
            cancel_event=cancel_event,
        )


def test_faster_whisper_transcriber_handles_zero_duration_and_clamps_progress_to_99(
    tmp_path: Path,
) -> None:
    audio_file = tmp_path / "sample.wav"
    audio_file.write_bytes(b"fake")

    fake_model = _FakeWhisperModel(
        [
            SimpleNamespace(
                start=0.0,
                end=2.5,
                text="Overshooting end timestamp",
                words=[SimpleNamespace(word="Overshooting", start=0.0, end=2.5)],
            )
        ]
    )
    transcriber = FasterWhisperTranscriber(
        model_factory=lambda *args, **kwargs: fake_model,
        cuda_available_fn=lambda: False,
    )

    zero_duration_updates: list[int] = []
    segments_zero = transcriber.transcribe(
        audio_file,
        language="id",
        duration_seconds=0.0,
        cancel_event=threading.Event(),
        on_progress=zero_duration_updates.append,
    )
    assert [seg.text for seg in segments_zero] == ["Overshooting end timestamp"]
    assert zero_duration_updates == []

    overshoot_updates: list[int] = []
    transcriber.transcribe(
        audio_file,
        language="en",
        duration_seconds=2.0,
        cancel_event=threading.Event(),
        on_progress=overshoot_updates.append,
    )
    assert overshoot_updates == [99]
