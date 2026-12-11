# Run Local faster-whisper large-v3 in an In-Process Single-Concurrency Worker

`myscribe-be` transcribes uploaded **Item** **Audio Sources** locally using `faster-whisper` (CTranslate2 `Systran/faster-whisper-large-v3` with `word_timestamps=True`) executed by a lifespan-managed, single-concurrency background worker backed by PostgreSQL state. On the target 4 GB VRAM GPU (RTX 3050 Laptop), `faster-whisper` with `int8_float16` quantization fits comfortably inside ~1.8 GB VRAM (falling back automatically to CPU `int8` when CUDA is unavailable), streams **Segment** timestamps for live percentage progress, and persists word-level timestamps so export-time re-segmentation across `TXT`, `CSV`, and `SRT` runs instantaneously in memory without re-running inference.

## Considered Options

- **PyTorch `openai-whisper` `large-v3`**: official reference implementation, but FP16 weights (~3.1 GB) plus activations risk CUDA out-of-memory failures on a 4 GB VRAM GPU and run significantly slower than CTranslate2 without built-in `int8_float16` quantization.
- **External job queue + broker (Celery / ARQ / Dramatiq + Redis)**: isolates ML workers from the web process, but adds Redis and a separate worker container/process to local operations without increasing throughput because the single 4 GB GPU cannot safely run two `large-v3` jobs concurrently.
- **Re-running Whisper on custom export settings**: avoids storing word-level timestamps, but makes changing export **Segment** limits slow instead of instant and loses manual **Transcript** text edits.

## Consequences

- `myscribe-be` runs as a single application process (`--workers 1`) owning one warm `faster-whisper` model instance in a dedicated background thread/worker loop (`concurrency=1`) so HTTP endpoints stay non-blocking while GPU memory stays bounded.
- Job status and progress live in PostgreSQL; on startup, `myscribe-be` automatically re-queues any **Items** left in `queued` or `transcribing` states from an unclean shutdown, and direct or cascading **Item** deletion cancels any in-flight job and removes stored **Audio Source** files from disk.
- Transcription sits behind an injectable transcriber interface so automated HTTP and database tests run deterministically without loading the 3 GB GPU model.
