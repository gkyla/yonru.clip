# Changelog

All notable changes to this project will be documented in this file.

## [0.5.0] - 2026-11-29

### Features

- **Hooks**: Find more viral moments across full transcripts with accurate quote slicing, cleaner boundaries, and Gemini 4 Hydrogen as the default Hook Discovery Model (#356)
- **Home**: Redesign the Ready Clips Library modal with infinite load and direct clip selection (#354)
- **Analysis**: Show clear Error Origin details for Hook Discovery and Gemini API failures with short retries for transient outages (#352)
- **Settings**: Add a Hook Discovery Model selector and replace `gemini-2.5-flash` with newer Gemini models (#350)

### Improvements

- **Editor**: Isolate the timeline playhead clock and remove the unused dual-decoder preview path — up to **210× faster** timeline ticks, **94× faster** preview ticks, and **28× faster** ruler scrubbing (#343) (#344)
- **Remotion**:
  - Downscale landscape background blur to a cached 1/8 canvas (**58× faster** blur, **281× faster** cut overlaps) and stop unnecessary per-frame root re-renders (#346)
  - Unify headless landscape blur onto a single video stream (`2×` → `1×` decode), scope timeline text layers cleanly, and align censorship ducking and bleep audio (#369)
- **Render**: Manage render subprocesses directly, clean up on cancel or disconnect, and enable hardware GPU encoding on macOS and NVIDIA CUDA (#347) (#348)
- **Backend**: Save source media specs in metadata for **655× faster** cold library loads (`1.24 s` → `1.9 ms`), make cached hook reads non-blocking (`0.12 ms`), and batch-extract hook thumbnails in parallel (**1.4× faster**) (#362)
- **Clip**: Extract clip video, frame-0 thumbnail (**1.58× faster**), and temp audio in one FFmpeg pass (**1.19× faster**, `0 B` leftover WAV), lock face tracking per clip, and shrink session manifests by **44%** (#361)
- **Face Tracking**: Run single-pass streaming face tracking (**1.62× faster**) alongside Whisper transcription (**1.45× faster** end-to-end clip prep) (#340)
- **Transcriber**: Add lazy startup (**40.7× faster** import), a single-slot Whisper model cache (**35% lower** peak RAM with automatic unloading), and hardware-guided CUDA setup (#371)
- **Pipeline**: Reuse `yt-dlp` extraction (`4` → `1` lookup per video) and overlap hook discovery with 360p source download (#367)
- **Frontend**: Split workspace shell and editor bundles and unify UI and editor font loading (#372)
- **Safety**: Keep the word-filter pattern cache warm and decouple safety scans from subtitle style sliders for lag-free slider dragging (#365) (#366)
- **Settings**: Merge the System tab, clean up copy, and polish preference cards (#357)
- **Prompts**: Align the Prompt Templates UI with Settings and clean up page headers (#358)

### Bug Fixes

- **Frontend**: Pre-bundle lazy editor dependencies in Vite dev and stop the 0% HD overlay flash when opening ready clips (#373)
- **Clipper**: Stop unbounded job polling and duplicate clip hydration when opening `/editor` (#364)
- **Editor**: Hide timeline text outline and shadow when disabled (#360)
- **Timeline**: Keep the right split segment duration intact when cutting a clip (#342)

## [0.4.0] - 2026-11-20

### Features

- **Updater**: Add supervised one-click self-update workflow so you can update Yonru Clip directly from the app (#322)
- **Changelog**: Add hybrid changelog with remote GitHub release discovery and update indicators (#320)

### Improvements

- **Render**: Cache Remotion bundle across renders and stage media files with hardlinks instead of full copies (#332)
- **Remotion**: Pre-index framing, segment, and subtitle lookups for faster frame evaluation (#335)
- **Preview**: Replace the preview bridge with slice-based Preview Projection (#329)
- **Session**: Unify clip session loading and saving into a single flow (#328)
- **Media**: Cache video probe metadata and remove duplicate `ffprobe` calls

### Bug Fixes

- **API**: Unblock the FastAPI event loop and split clip session queries from background healing (#339)
- **Session**: Coalesce clip session saves behind one scheduler and strip `cropMap` from subtitle styles (#337)
- **Job Store**: Redesign `JobStore` to stop full-store rewrites and disk I/O storms (#333) (#334)
- **Frontend**: Resolve `nuxi typecheck` errors and enforce the pre-push verification gate (#331)
- **Launcher**:
  - Ignore package metadata edits and align Bun installs with `package-lock.json` (#326)
  - Clear stale Vite and npm lock caches after package installation (#324)

## [0.3.0] - 2026-11-13

### Features

- **Timeline**:
  - Add multi-track audio and text layers with NLE stacking (#318)
  - Streamline canvas and decouple subtitle editing (#314)
  - Global span audio track and fix drag/undo lag (#311) (#312)
- **Editor**:
  - Add workspace audio library and precision playhead placement (#315) (#316)
  - Align timeline text inspector and drag snapping with cover slide design (#307) (#308)

### Bug Fixes

- **Timeline**: Align text layer block width and inspector with ruler (#310)

## [0.2.0] - 2026-11-02

### Features

- **Editor**:
  - Show custom preset indicator and sync studio preview with text case (#306)
  - Integrate PresetStudioViewport into modal grid and sidebar pane (#304)
  - Add PresetStudioViewport with kinetic animation engine (#303)
  - Deferred render autoplay, studio control deck, and workspace preview isolation (#295)

### Bug Fixes

- **Preview**: Hide timeline text layers and overlays during rendered video preview (#299)
- **Remotion**: Fix timeline segment cuts and face tracking render parity (#297)
- **Home**: Show skeleton loading during initial load of ready clips

## [0.1.0] - 2026-10-21

### Features

- feat: AI Hook Discovery Engine
- feat: Smart Face Tracking & Auto-Reframe
- feat: Multi-Track Studio Timeline
- feat: Dynamic Subtitle Styling & Presets
- feat: Word-Level Audio Censorship
- feat: Platform Safe Zone Overlays
- feat: Creator Cover Slide Studio
- feat: Local Whisper Transcription

### Bug Fixes

- fix: Video playback desynchronization during backward timeline scrubbing
- fix: Subtitle timestamp lead-time clamping
- fix: Canvas letterbox clipping
