import csv
import io
from collections.abc import Iterable
from dataclasses import dataclass
from difflib import SequenceMatcher
from typing import Any

from myscribe_be.models.transcript_segment import TranscriptSegment
from myscribe_be.schemas.item import ExportFormat

_CLOSING_PUNCTUATION_QUOTES = "\"')]}”’»"


@dataclass(frozen=True, slots=True)
class ExportOptions:
    """Configuration for re-segmenting and exporting a Transcript."""

    max_words: int
    max_duration: float
    max_chars: int
    sentence_aware: bool = True


@dataclass(frozen=True, slots=True)
class ExportWord:
    """Single word with start and end timestamps in seconds."""

    word: str
    start: float
    end: float


@dataclass(frozen=True, slots=True)
class ExportSegment:
    """Re-segmented Transcript block for export rendering."""

    start: float
    end: float
    text: str


def realign_segment_words(
    old_words: list[dict[str, Any]],
    new_text: str,
    *,
    segment_start: float,
    segment_end: float,
) -> list[dict[str, float | str]]:
    """Preserve original Whisper timings for unchanged words and distribute edited spans."""
    new_tokens = new_text.split()
    if not new_tokens:
        return []

    old_entries = [entry for entry in old_words if str(entry.get("word", "")).strip()]
    old_tokens = [str(entry["word"]).strip() for entry in old_entries]

    opcodes = SequenceMatcher(a=old_tokens, b=new_tokens, autojunk=False).get_opcodes()
    aligned: list[dict[str, float | str]] = []

    for idx, (tag, i1, _i2, j1, j2) in enumerate(opcodes):
        if tag == "equal":
            for offset in range(j2 - j1):
                entry = old_entries[i1 + offset]
                aligned.append(
                    {
                        "word": new_tokens[j1 + offset],
                        "start": float(entry["start"]),
                        "end": float(entry["end"]),
                    }
                )
        elif tag in ("replace", "insert"):
            raw_start = float(aligned[-1]["end"]) if aligned else segment_start
            next_anchor_start = segment_end
            for next_tag, ni1, _ni2, _nj1, _nj2 in opcodes[idx + 1 :]:
                if next_tag == "equal":
                    next_anchor_start = float(old_entries[ni1]["start"])
                    break

            window_start = max(segment_start, min(raw_start, segment_end))
            window_end = max(window_start, min(next_anchor_start, segment_end))

            span_words = new_tokens[j1:j2]
            weights = [max(1, len(word)) for word in span_words]
            total_weight = sum(weights)
            duration = window_end - window_start
            cursor = window_start

            for offset, (word, weight) in enumerate(zip(span_words, weights, strict=True)):
                if offset == len(span_words) - 1:
                    word_end = window_end
                else:
                    word_end = round(cursor + duration * (weight / total_weight), 6)
                    word_end = max(cursor, min(word_end, window_end))
                aligned.append({"word": word, "start": cursor, "end": word_end})
                cursor = word_end

    return aligned


def _ends_sentence(word: str) -> bool:
    stripped = word.rstrip(_CLOSING_PUNCTUATION_QUOTES)
    return stripped.endswith((".", "?", "!"))


def _format_timestamp(seconds: float, *, ms_separator: str) -> str:
    total_ms = max(0, round(seconds * 1000))
    hours, rem = divmod(total_ms, 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    secs, ms = divmod(rem, 1_000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d}{ms_separator}{ms:03d}"


def resegment_words(
    words: list[ExportWord],
    options: ExportOptions,
) -> list[ExportSegment]:
    """Group word-level timings into export Segments respecting ExportOptions limits."""
    if not words:
        return []

    segments: list[ExportSegment] = []
    current_words: list[ExportWord] = []
    current_chars = 0
    current_start = 0.0

    for word in words:
        if not current_words:
            current_words = [word]
            current_start = word.start
            current_chars = len(word.word)
            continue

        should_break = (
            (options.sentence_aware and _ends_sentence(current_words[-1].word))
            or (len(current_words) + 1 > options.max_words)
            or ((word.end - current_start) > options.max_duration)
            or (current_chars + 1 + len(word.word) > options.max_chars)
        )
        if should_break:
            segments.append(
                ExportSegment(
                    start=current_start,
                    end=current_words[-1].end,
                    text=" ".join(entry.word for entry in current_words),
                )
            )
            current_words = [word]
            current_start = word.start
            current_chars = len(word.word)
        else:
            current_words.append(word)
            current_chars += 1 + len(word.word)

    if current_words:
        segments.append(
            ExportSegment(
                start=current_start,
                end=current_words[-1].end,
                text=" ".join(entry.word for entry in current_words),
            )
        )

    return segments


def render_export(segments: list[ExportSegment], fmt: ExportFormat) -> tuple[bytes, str]:
    """Render export Segments into encoded bytes and Content-Type for TXT, CSV, or SRT."""
    if fmt == "txt":
        body = "\n\n".join(seg.text for seg in segments)
        return body.encode("utf-8"), "text/plain; charset=utf-8"

    if fmt == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf, lineterminator="\n")
        writer.writerow(["Start", "End", "Text"])
        for seg in segments:
            writer.writerow(
                [
                    _format_timestamp(seg.start, ms_separator="."),
                    _format_timestamp(seg.end, ms_separator="."),
                    seg.text,
                ]
            )
        return buf.getvalue().encode("utf-8"), "text/csv; charset=utf-8"

    blocks = [
        (
            f"{idx}\n"
            f"{_format_timestamp(seg.start, ms_separator=',')} --> "
            f"{_format_timestamp(seg.end, ms_separator=',')}\n"
            f"{seg.text}"
        )
        for idx, seg in enumerate(segments, start=1)
    ]
    body = ("\n\n".join(blocks) + "\n") if blocks else ""
    return body.encode("utf-8"), "application/x-subrip; charset=utf-8"


def export_transcript(
    stored_segments: Iterable[TranscriptSegment],
    fmt: ExportFormat,
    options: ExportOptions,
) -> tuple[bytes, str]:
    """Extract words from stored TranscriptSegments, re-segment, and render to fmt."""
    words: list[ExportWord] = []
    for seg in stored_segments:
        for entry in seg.words:
            word_text = str(entry.get("word", "")).strip()
            if not word_text:
                continue
            words.append(
                ExportWord(
                    word=word_text,
                    start=float(entry["start"]),
                    end=float(entry["end"]),
                )
            )

    export_segments = resegment_words(words, options)
    return render_export(export_segments, fmt)
