# 0039. Single-Pass Censored Audio Mixdown & Unified Workspace Media Library

Date: 2026-12-06

## Status

Accepted (Refines headless mixdown in [ADR 0018](0018-frame-locked-audio-censorship-and-acoustic-word-map.md), cleanup indexing in [ADR 0030](0030-workspace-audio-library-and-safe-reference-cleanup.md), and image header probing/staging in [ADR 0036](0036-timeline-image-layers-and-hybrid-preview-compositing.md))

## Context

Three coupled inefficiencies spanned headless export and workspace media management:
1. **Per-Segment Headless Censorship Process Fan-Out**: Under [ADR 0018](0018-frame-locked-audio-censorship-and-acoustic-word-map.md), headless Remotion splits the main video audio at every muted frame gap and spawns an independent `Audio` track per bleep (`2N + 1` audio FFmpeg pre-process spawns across `N` censored words, or `K + 2N` across jump-cut **Timeline Video Segments**), while leaving interactive **Preview Projection** untouched.
2. **Duplicated Media Repositories & Circular Coupling**: `AudioLibraryRepository` and `ImageLibraryRepository` duplicated catalog I/O, filename sanitization, duplicate handling, and delete cleanup while coupling circularly with `ClipSessionStore` and executing full `O(C × M)` `os.walk` file reads under lock on delete.
3. **Render Staging Redundancy & Eager OpenCV Loading**: `StagedRenderContext` bypassed the libraries, duplicated path resolution, staged duplicate `idx`-suffixed hardlinks for repeated assets, omitted `realpath` symlink checks on `timeline_audio_items`, and called `cv2.imdecode` on every Timeline Image Layer item during render staging.

## Decision

1. **Unified Pure-Leaf `WorkspaceMediaLibrary` (`backend/core/media_library.py`)**:
   - Consolidates audio (`temp_assets/audio_library/`) and image (`temp_assets/image_library/`) catalogs, stat-cached reads, pure-Python stdlib header probing (PNG `IHDR`, JPEG `SOF` + TIFF/EXIF Orientation rotation swap, static WebP `VP8`/`VP8L`/`VP8X` with animated WebP rejection and zero `cv2`/`numpy` imports), unified `realpath` symlink confinement (`resolve_asset`), and 2-phase unlocked `delete_item`.
   - Removes hypothetical single-adapter `ABC`/`Protocol` wrappers (`AudioLibraryStore`, `ImageLibraryStore`, `AudioLibraryStorePort`) and retires `audio_library_repository.py` and `image_library_repository.py`.
2. **Acyclic `ClipSessionStore` Reference Index (`backend/core/clip_session_store.py`)**:
   - `ClipSessionStore` accepts `media_library` one-way and exposes `is_library_asset_referenced` backed by a write-through inverted index `(kind, filename) -> set[manifest_path]` refreshed with `(st_mtime_ns, st_size)` checks (reading 0 bytes for unchanged manifests while detecting external in-place overwrites).
3. **Single-Pass FFmpeg Censored Audio Mixdown (`backend/core/media_transcoder.py`)**:
   - When `censored_segments` is non-empty, `MediaTranscoder.render_censored_audio_track` executes a pure mix plan (`build_censored_audio_mix_plan`) over `timeline_video_items` jump cuts and gaps, using `asetnsamples=n=48` (1 ms frames at 48 kHz), balanced binary-tree ducking expressions matching the 15 ms linear micro-envelope and 5 ms segment merging, `aloop=loop=-1` bleep looping, and `amix=...:duration=first:dropout_transition=0:normalize=0` into `audio_censored_<out>.wav`.
   - Global **Timeline Audio Layers** (`timelineAudioItems`, anchored at `0.0s` per [ADR 0028](0028-global-span-audio-and-cover-intro-anchoring.md)) stay outside the pre-mix and benefit from `(bucket, realpath)` staging deduplication.
4. **1-Prop Remotion Seam & Graceful Fallback (`shared/remotion/src/`)**:
   - `YonruClipProps` adds optional `premixedMainAudioSrc?: string` and `HeadlessOffthreadDriver` passes `muted={volume === 0}` to `<OffthreadVideo>`.
   - During headless rendering (`isRendering && premixedMainAudioSrc`), `Composition.tsx` mutes `MainVideo` (`volume={0}`), mounts one `<Audio src={resolvedPremixedMainAudioSrc} volume={1} />`, and omits all `Bleep-*` sequences. Interactive preview (`!isRendering`) and unsupported fallback paths (remote `http(s)` bleeps or FFmpeg errors) remain completely unchanged.

## Consequences

### Positive
- Collapses headless censorship FFmpeg audio spawns from `2N + 1` to `1` single-pass mixdown (or `0` for mute-only on silent sources).
- Eliminates circular dependencies, `cv2`/`numpy` imports during library/render metadata probing, and `O(C × M)` manifest reads under lock on delete.
- Preserves HTTP API paths, response shapes, ADR-0028 Cover Slide anchoring, and ADR-0018 interactive preview behavior unchanged.

### Negative / Trade-offs
- Adds a temporary 48 kHz stereo `pcm_s16le` WAV in `.bundle/public/` (`audio_censored_*.wav`, ignored by bundle hashing and removed on context exit) when exporting censored clips.
