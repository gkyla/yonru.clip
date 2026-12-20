# 0045. Streamed 720p Hook Preview and On-Demand 1080p Clip Downloading

Date: 2026-12-18

## Status

Accepted — partially superseded by [ADR-0046](0046-1080p-streamed-preview-and-preview-stream-cache.md) (720p zero-disk preview replaced by up-to-1080p preview with **Preview Stream Cache**; no-`full.mp4`, HTTP Range proxy, and storyboard thumbnail decisions remain in force). Amended by [ADR-0047](0047-progressive-720p-hook-thumbnails.md) (storyboard thumbnails upgraded progressively to 720p HTTP Range keyframes). Tracked in [Issue #457](https://github.com/gkyla/yonru.clip/issues/457).

## Context

Previously, `ClipWorkflowCoordinator.run_full_analysis` downloaded every YouTube **Source Video** twice:

1. A full 360p `preview.mp4` downloaded during AI analysis only to power the **Cinematic Hook Preview Modal** and extract static `thumb_{start}.jpg` frames via FFmpeg.
2. A full 1080p `full.mp4` prefetched in the background immediately after hooks finished (`run_source_download`), even if the creator only edited one or two short **Hooks**.

On metered or slower connections, downloading both full-length video files per URL exhausted bandwidth quota, slowed down hook discovery, and consumed large amounts of local disk space.

## Considered Options

1. **YouTube IFrame Embed (`youtube.com/embed` / `youtube-nocookie.com`) vs. FastAPI HTTP Range Stream Proxy**:
   - Embedding an official YouTube iframe (directly or wrapped by Plyr / Vidstack) cannot guarantee ad-free playback, fails on videos with embedding disabled (`Error 101` / `150`), and displays YouTube branding and pause overlays instead of the **Studio Playback Control Deck**.
   - Proxying resolved direct stream URLs through FastAPI HTTP `Range` endpoints (`GET/HEAD /api/stream/{video_id}/{track}`) delivers ad-free playback under Yonru Clip's own **Studio Playback Control Deck**, writes zero video bytes to disk, works with `cookies.txt` and embed-disabled videos, and streams only the seconds watched.
2. **Muxed 360p Proxy vs. Always-720p HD DASH Paired Preview (No Quality Toggle)**:
   - Proxying the legacy muxed 360p stream (`itag=18`) looks blurry inside the half-modal viewport and fullscreen mode.
   - Pairing a 720p video stream (`<video muted>`) with its matching audio stream (`<audio>`) via HTTP `Range` proxying (falling back to muxed when separate DASH streams are unavailable) cuts bandwidth roughly 60% compared to 1080p while keeping preview playback crisp without quality toggle clutter.
3. **Full 1080p Background Prefetch vs. Pure On-Demand 1080p Segment Fetching**:
   - Retaining optional or deferred full-video downloads still leaves unused gigabytes fetched for unchosen hooks.
   - Fetching only the chosen `[start, end]` 1080p interval directly from YouTube streams into `ClipSessionStore.create_clip_from_streams` (falling back to `yt-dlp` `download_ranges` when needed) reduces transfer size to tens of megabytes per edited **Ready Clip** while showing live percentage telemetry in the **Clip Preparation Overlay** (`Fetch -> Transcribe -> Ready`).
4. **Thumbnail Extraction & Legacy Catalog Handling**:
   - Slicing per-Hook `thumb_{start}.jpg` from YouTube storyboard sprite sheets (prefetched during `AI Analysis` and falling back to cover `thumb.jpg`) removes the need to download video streams during initial analysis, while keeping a zero-byte 1080p format pre-check (`validate_download_format`) before Gemini inference.
   - Redefining **Source Video / Cached Video** to persist metadata, cover thumbnails, transcripts, and hooks without requiring a local MP4 lets analyzed videos appear immediately in the **Cached Video Library**. Auto-pruning obsolete `preview.mp4` files reclaims disk space while preserving any existing legacy `full.mp4` for transparent local previewing and local cutting.

## Decision

1. Retire `preview.mp4` generation, background full-video `run_source_download`, `HD Ready` / `Caching HD Source...` badges, and the modal `SD/HD` toggle.
2. Run initial URL analysis as three linear stages in the **Pipeline Progress Stepper**: `Ingestion` (transcript + metadata + zero-byte 1080p format pre-check + persistent source entry) -> `AI Analysis` (Gemini hook discovery + parallel YouTube storyboard prefetch) -> `Visual Previews` (storyboard thumbnail extraction).
3. Serve **Streamed Hook Preview** via FastAPI HTTP `Range` proxy endpoints (`GET /api/stream/{video_id}/info` and `GET/HEAD /api/stream/{video_id}/{track}`) with automatic 403/410 stream URL refresh, paired with a reusable `StudioPlaybackControlDeck` component shared cleanly between `VideoPreview.vue` and `CinematicHookPreviewModal.vue`.
4. Provision uncached **Hooks** on demand via single-pass 1080p stream fetching and bundle extraction (`extract_clip_bundle_from_streams`, with `download_clip_segment` fallback), updating the **Clip Preparation Overlay** to `Fetch -> Transcribe -> Ready` for stream-backed sources while keeping `Cut -> Transcribe -> Ready` when a legacy local `full.mp4` exists.
5. Update `AssetRepository` to catalog metadata-backed source folders and auto-prune legacy `preview.mp4` files at startup and scan time while leaving legacy `full.mp4` files intact.

## Consequences

### Positive
- Eliminates redundant 360p and unused full-1080p video downloads per analyzed YouTube URL, dramatically cutting bandwidth quota and disk usage.
- Removes ads, embed restrictions, and third-party overlays from hook inspection while unifying preview controls around Yonru Clip's **Studio Playback Control Deck**.
- Keeps fail-fast 1080p format validation before spending Gemini quota and preserves seamless backwards compatibility for legacy local `full.mp4` sources.

### Negative / Trade-offs
- Browser preview in the modal keeps `<video>` and `<audio>` synchronized in JavaScript for DASH playback, adding a thin client lockstep layer and automatic drift correction.
- Editing a Hook requires a brief on-demand 1080p slice fetch (`Fetch`) before transcription unless that Hook has already been prepared as a **Ready Clip** or backed by a legacy `full.mp4`.
