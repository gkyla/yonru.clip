# 0047. Progressive 720p Hook Thumbnails via HTTP Range Keyframe Extraction

Date: 2026-12-19

## Status

Accepted — amends [ADR-0045](0045-streamed-hook-preview-and-on-demand-segment-clipping.md) and [ADR-0046](0046-1080p-streamed-preview-and-preview-stream-cache.md) (replaces storyboard-only **Hook Thumbnails** with progressive 720p keyframe extraction while preserving the no-`full.mp4` architecture). Tracked in [Issue #461](https://github.com/gkyla/yonru.clip/issues/461).

## Context

Under ADR-0045 and ADR-0046, full source videos (`full.mp4` and `preview.mp4`) are no longer downloaded during analysis. Stage 3 (`Visual Previews`) slices per-hook `thumb_<start>.jpg` frames from YouTube storyboard sprite sheets, which YouTube commonly serves at `160x90` or `320x180` (at most `480x270`). Inside wide `aspect-video` **Hook Result Cards** (~350–450 CSS px / 700–900 physical px on High-DPI displays), these low-resolution storyboard **Hook Thumbnails** render noticeably blurry.

Meanwhile, Stage 2 (`AI Analysis`) sends only transcript text to Gemini, and resolved **Ready Clips** already store a native 1080p frame-0 **Clip Thumbnail** (`thumbnail.jpg`). We want crisp HD card thumbnails with zero impact on AI Analysis speed or quota and without blocking initial gallery display.

## Considered Options

1. **Lazy upgrade only on hover/clip cut**: Leaves untouched **Hook Result Cards** blurry in the gallery.
2. **Client/server upscaling of storyboard images**: Adds model weight/CPU cost without recovering true visual detail.
3. **Seeking via the 1080p `PreviewStreamCache` loopback proxy**: Consumes roughly 2–3x more bandwidth and slower decode just to produce card thumbnails.
4. **Two-phase progressive 720p HTTP Range extraction + Ready Clip reuse (Chosen)**: Keeps Stage 3 instant using storyboard frames, then extracts bounded 720p keyframes asynchronously in the background.

## Decision

1. **Dedicated 720p video-only DASH resolver**: Add `YouTubeClient.resolve_thumbnail_stream` (`max_height=720`, preferring H.264 MP4 video-only DASH with `<=720p` muxed fallback) reusing the warm `_ie_cache` populated during Stage 1 with zero extra YouTube metadata calls on fresh analyses.
2. **Progressive two-phase delivery (unified fresh & cached)**:
   - Stage 3 (`Visual Previews`) completes immediately using storyboard **Hook Thumbnails** (zero delay to `ready`).
   - A background worker extracts missing or low-resolution (`max(width, height) < 640`) `thumb_<start>.jpg` frames at `hook.start` via bounded FFmpeg HTTP Range seeks (`max_workers=3`, fast input `-ss` before `-i`), writing atomically through a sibling `*.tmp.jpg` file.
   - Overwritten thumbnails receive millisecond mtime cache-busting query tokens (`?v=<mtime_ms>`) persisted to `hooks.json` and streamed live through `JobStore` (`thumbnail_upgrade_pending`) during the frontend `thumbnail_backfill` poll loop.
3. **Ready Clip 1080p reuse**: **Hook Result Cards** prefer a matching **Ready Clip**'s 1080p **Clip Thumbnail** (`thumbnail.jpg`) when present (falling back cleanly to the **Hook Thumbnail** on load error), and backend background upgrades skip hooks that already match a **Ready Clip** on disk.
4. **Safety & loop guards**: Skip HD upgrades when local `full.mp4` exists on disk, when known source dimensions are `< 640px`, or when an upgrade attempt already ran or failed for the same video during the current backend session. Retry once with `force_refresh=True` on FFmpeg HTTP `403`/`410` errors, otherwise fall back silently to existing storyboard or cover thumbnails.

## Consequences

### Positive
- **Hook Result Cards** display sharp 720p (or Ready Clip 1080p) frames within seconds of gallery display for both new analyses and **Cached Video Library** loads.
- Zero extra wait on Stage 2 (`AI Analysis`) or Stage 3 (`Visual Previews`), zero `full.mp4` downloads, and automatic silent fallback when streams expire or fail.

### Negative / Trade-offs
- Adds a small, bounded burst of 720p keyframe HTTP Range requests right after a gallery opens until the video's `thumb_<start>.jpg` files on disk reach `>= 640px`.
- Appends `?v=<mtime_ms>` cache-busting tokens to upgraded `thumbnail_url` entries so browsers refresh atomically overwritten JPEGs immediately.
