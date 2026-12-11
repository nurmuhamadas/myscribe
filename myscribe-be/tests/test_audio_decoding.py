import subprocess
from pathlib import Path

from faster_whisper.audio import decode_audio


def test_faster_whisper_can_decode_audio_with_installed_pyav(tmp_path: Path) -> None:
    """Guards against faster-whisper / PyAV version drift (e.g. removed `metadata_errors`)."""
    wav = tmp_path / "tone.wav"
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=d=1", str(wav)],
        check=True,
    )

    samples = decode_audio(str(wav))

    assert samples.shape == (16000,)
