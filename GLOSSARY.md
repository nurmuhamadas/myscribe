# MyScribe

A personal workspace for organizing audio sources and generating and managing their transcripts.

## Language

**Project**:
A top-level container with a unique name that groups **Folders** and **Items**.
_Avoid_: Workspace, collection

**Folder**:
A named container inside a **Project** or another **Folder** that organizes **Items** and nested **Folders** within that **Project**.
_Avoid_: Directory, group

**Item**:
A unit of work located at a **Project** root or inside a **Folder** that bundles an **Audio Source**, its **Transcript**, and related artifacts.
_Avoid_: File, recording, document, entry

**Audio Source**:
The uploaded media belonging to an **Item** from which its **Transcript** is produced.
_Avoid_: Audio file, media file, recording, track

**Transcript**:
The editable written representation of speech in an **Item**'s **Audio Source**, structured into timestamped **Segments**.
_Avoid_: Transcription, captions, subtitles

**Segment**:
A contiguous, time-bounded span of speech within a **Transcript** with a start time, an end time, and text.
_Avoid_: Chunk, line, block, cue
