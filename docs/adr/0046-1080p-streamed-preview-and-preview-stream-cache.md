# 0046. 1080p Streamed Hook Preview and Preview Stream Cache

Date: 2026-12-19

## Status

Accepted — partially supersedes [ADR-0045](0045-streamed-hook-preview-and-on-demand-segment-clipping.md) (keeps the no-`full.mp4` rule, HTTP Range proxy architecture, and storyboard thumbnails; replaces the 720p zero-disk preview clause). Amended by [ADR-0047](0047-progressive-720p-hook-thumbnails.md) (adds background 720p HTTP Range keyframe upgrade over storyboard **Hook Thumbnails**). Implemented on branch `feat/issue-457-streamed-hook-preview`.

## Context

Under ADR-0045, **Streamed Hook Preview** ran at 720p with `Cache-Control: private, no-store` and zero disk writes, while entering the Studio Editor resolved a separate 1080p stream and fetched the `[start, end]` slice from YouTube again.

Because our primary goal is cutting wait time when entering the Studio Editor without bringing back full-length `full.mp4` downloads, re-fetching already previewed footage over slower or metered connections adds avoidable delay during the **Fetch** step of the **Clip Preparation Overlay**.

## Considered Options

1. **Keep ADR-0045 (720p zero-disk preview + on-demand 1080p slice fetch)**:
   - Lowest bandwidth when creators skip many hooks and simplest stateless proxy (`stream_proxy.py`), but preview bytes cannot be reused for a 1080p **Ready Clip**, so clicking Edit always re-fetches `[start, end]`.
2. **Progressive full 1080p download promoted to `full.mp4`**:
   - Cuts locally once finished, but brings back gigabyte transfers and disk bloat for unwatched minutes of long videos—the exact regression ADR-0045 eliminated.
3. **1080p preview without caching**:
   - Improves fullscreen sharpness only while making both preview startup and total transfer heavier because Edit still re-downloads `[start, end]`.
4. **Up-to-1080p Streamed Hook Preview + bounded Preview Stream Cache (Chosen)**:
   - Uses the same 1080p stream resolution/selection profile for both preview and clip creation, caches streamed video/audio byte ranges for the active hook window in a size-bounded temporary store, and feeds those cached bytes into the existing FFmpeg re-encode pass when creating a **Ready Clip**.
   - Avoids full-video downloads while driving the **Fetch** network wait toward zero for watched hooks.

## Decision

1. **Unified up-to-1080p stream selection**: Raise **Streamed Hook Preview** from 720p to `max_height=1080` (falling back to the highest available resolution ≤1080p via the existing `_select_stream_bundle` ranking) so preview and clip creation share the exact same YouTube video and audio streams without a second format lookup.
2. **Preview Stream Cache (bounded, temporary, no `full.mp4`)**:
   - Store streamed video and audio byte ranges under `temp_assets/` (separate from **Ready Clips** and legacy `full.mp4`) keyed by `(video_id, track, format_id, filesize)`.
   - Enforce a **2 GB** LRU size cap, delete entries when their parent **Source Video** is removed, and prune stale or orphaned entries at startup.
   - If a `403`/`410` URL refresh resolves to a different `format_id` or `filesize`, cleanly invalidate the mismatched entry and fall back without mixing bytes from two streams.
3. **Passive capture + bounded `[start, end]` prefetch + single-flight reuse**:
   - Capture every byte range naturally streamed by the browser and gently prefetch only the remainder of the active **Hook**'s `[start, end]` window after playback starts (with a short settle delay to skip instant glance-and-close opens).
   - Cancel active prefetch immediately on modal close or hook switch, and only prefetch extended boundaries on committed **Two-Tier Hook Timing Slider** release (never mid-drag).
   - Coalesce concurrent requests across browser playback, background prefetch, and FFmpeg clip extraction (single-flight per missing range) so clicking Edit mid-prefetch waits for and reuses in-flight bytes instead of starting a duplicate YouTube download.
4. **Keep FFmpeg H.264 re-encode for Ready Clips**:
   - Continue running the existing single-pass FFmpeg bundle extraction (`video.mp4` in H.264 `yuv420p` with `-bf 0` where configured, AAC, `+faststart`, frame-0 `thumbnail.jpg`, and 16 kHz mono PCM WAV) over the cached stream bytes rather than using `-c copy`.
   - Preserves frame-accurate `[start, end]` cuts, identical visual quality, and codec predictability across the **Compositor Engine**, Remotion, and Whisper.
5. **Truthful UI labels & fetch ETA**:
   - Show the actual resolved stream height in the **Cinematic Hook Preview Modal** badge (e.g., `1080p Stream`, `720p Stream` on fallback, or `Stream` when unknown) and `"Loading stream..."` while resolving.
   - Update **Hook Results Gallery** copy to resolution-neutral wording (*"Select a hook to stream a preview or cut it for the editor."*).
   - Keep the 3-step **Clip Preparation Overlay** (`Fetch -> Transcribe -> Ready`), showing `"Preparing clip from cached stream..."` when bytes are already local and live `%` + fetch ETA when missing ranges are still being fetched.

## Consequences

### Positive
- Eliminates double-downloading of previewed **Hooks** and skips a duplicate `1080_clip` yt-dlp resolution when entering the Studio Editor.
- Keeps local looping and re-seeking inside the cached hook window instant and preserves **Ready Clip** visual quality and frame-accurate cutting.
- Continues to avoid downloading unwatched portions of long videos into gigabyte `full.mp4` files.

### Negative / Trade-offs
- Adds stateful disk caching complexity (byte-range tracking, single-flight coalescing, mismatch invalidation, LRU/startup pruning) to `StreamProxyService` compared to ADR-0045's stateless proxy.
- Transfers more bytes than 720p preview when creators browse many hooks (roughly 50%+ skipped) before choosing one to edit, and initial uncached 1080p seeks carry ~2–2.5× higher bitrate per second.
- Local FFmpeg re-encoding, Whisper transcription, and parallel `ensure_crop_map` still run after bytes are local, so Editor entry becomes faster on the network step rather than instant.
