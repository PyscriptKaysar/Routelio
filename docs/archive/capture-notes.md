# Capture notes — salvaged from the Screenpipe era (Jan 2026)

> **Most of this file was deleted.** The Screenpipe capture pipeline it described
> — continuous video chunks, FFmpeg encoding, per-frame OCR — is gone; we rebuilt
> on a UIA-first Rust engine (see [`../architecture.md`](../architecture.md)).
>
> What's kept below is the part recorded nowhere else, and it's about work we
> still haven't done: **audio** and **OCR**. Pairs with the VAD investigation in
> [`understanding.md`](understanding.md).

## Audio capture — how it worked

- Recorded **both** output audio (speakers) and input audio (microphone).
- Segmented into ~30s chunks; chunk files written to `_db/data/` as `.mp4`.
- Transcripts written to an `audio_transcriptions` table with timestamps.
- **Tooling:** capture via **cpal** (Rust audio I/O); chunks written via FFmpeg.
- Relevant flags: `-a` (transcription engine),
  `--enable_realtime_audio_transcription`, VAD settings.

**The blocker:** VAD was disabled, so it captured silence and noise indiscriminately.
Enabling it produced `speech_ratio: 0` on everything and nothing reached the
database. That bug is why audio is parked — the detail is in `understanding.md`
(26 Jan 2026 entries).

## OCR quality — the caution

Windows OCR output is **"word soup"**: noisy, and it loses layout. It also picks up
UI chrome and Routelio's own window.

**Why this still matters:** `../design/vision-layer.md` Path A proposes Windows
OCR via terminator as the OCR route. This is the known catch — plain Windows OCR
gives text with no structure, which is fine for "find this word" and bad for
reading a document. The old plan to fix it was a layout-aware engine
(RapidOCR/PaddleOCR, boxes + text) behind a custom OCR HTTP hook, plus
preprocessing (upscale, binarize) and noise filtering (drop non-focused windows,
drop UI chrome and short tokens). The `companion/tools/rapidocr-server/` FastAPI
service still exists, dormant.
