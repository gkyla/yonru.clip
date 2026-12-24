# Changelog

All notable changes to this project will be documented in this file.

## [0.7.1] - 2026-12-24

### Bug Fixes

- **Self-update**: Add certifi TLS fallback and match modal design (#488)
- **Changelog**: Fetch curated titles from release frontmatter for available updates (with `certifi` TLS fallback)

## [0.7.0] - 2026-12-23

### Features

- **Partial Segment Downloads & Previews**:
  - Replace full 360p `preview.mp4` and full 1080p `full.mp4` downloads with **on-demand `[start, end]` segment downloading**. Fetch only the clips you choose to edit while keeping initial URL analysis at **zero video bytes** (#458)
  - Stream ad-free **up-to-1080p hook previews** through the FastAPI HTTP `Range` proxy with a bounded **Preview Stream Cache** (**2 GiB LRU**, **7-day TTL**) and live fetch ETA telemetry (#458)
- **Prompts**:
  - Add prompt folders, read-only presets, and a plain-text editor (#474)
  - Replace template tags with short descriptions (#450)
- **AI**:
  - Add Gemini Helium as the default Hook Discovery Model (#466)
  - Add a Thinking Level setting and auto-scaled Gemini timeouts (#464)
- **Pipeline**: Redesign the progress stepper with ETA telemetry, fail-fast cancellation, and YouTube 403 recovery (#452)
- **Launcher**:
  - Add a safe instance handoff, runtime parity, and exporter browser recovery (#442) (#443)
  - Add a user-friendly setup screen and pinned ready dashboard (#441)
- **Hooks**: Upgrade hook thumbnails to 720p in the background (#461) (#462)
- **Home**: Add recent analysis sorting to the cached video library (#471) (#472)
- **Editor**: Pause playback during render and show dynamic tab titles (#484) (#485)
- **Settings**: Guide users to the Gemini API Keys section and setup steps (#448)

### Improvements

- **Stream**:
  - Reuse cached **up-to-1080p** preview bytes during FFmpeg clip extraction (**2× → 1×** stream lookup & download, single-flight range coalescing), avoiding double-downloads of previewed hooks and driving Editor **Fetch** wait toward **zero** (#458)
  - Cache `/api/stream/{videoId}/info` responses (**120s TTL** in `WorkspaceCatalogCache`) and simplify hook switching with isolated timeupdate reads (#482)
  - Index the preview stream cache and unblock the stream proxy (#475) (#476)
- **Repository**: Speed up asset pruning and cache the prompt catalog to avoid repeated disk scans (#483)
- **YouTube**: Deduplicate raw extraction and remove OpenCV from storyboard processing (#478)
- **Thumbnails**: Harden background 720p HTTP Range keyframe backfill and `JobStore` live state (#479) (#480)
- **Home**:
  - Show last analyzed dates and match the analyzer icon
  - Cap preset chip width and rename the presets heading
- **Pipeline**: Move the AI Analysis retry chip to a non-shifting slot with trigger info
- **Branding**: Adapt the favicon for light and dark mode and tighten symbol padding

### Bug Fixes

- **Hooks**:
  - Allow re-cutting ready hooks and preserve adjusted bounds (#487)
  - Keep valid hooks when cached video duration is missing or zero (#470)
  - Stream Gemini hook discovery with thinking step-down to prevent 504 stalls (#454)
- **YouTube**:
  - Deduplicate raw extraction and remove OpenCV from storyboards (#478)
  - Prevent wasted Gemini calls on format or 403 download failures (#455) (#456)
- **Launcher**:
  - Prevent pre-push tests from opening browser tabs (#460)
  - Skip Bun install scripts and fall back to npm on failure (#439)
- **Editor**: Guard the `/editor` route and route palette entries cleanly (#468)
- **Settings**: Allow saving an empty Gemini API keys list (#446)

## [0.6.0] - 2026-12-12

### Features

- **Editor**:
  - Add timeline image layers with a workspace image library, crop modal, preview modal, and rotation support (#376) (#377) (#378)
  - Add on-canvas Split Framing Mode with a draggable HUD for multi-speaker framing (#424)
  - Redesign the Cover Slide panel and keep canvas tabs in sync (#425) (#426)
  - Add per-item volume controls for timeline audio and video plus a main video mute toggle (#416)
  - Add quick end-timing fit controls in the Timeline Properties Inspector (#418)
  - Add a `None` option for subtitle animation (#420)
- **Settings**:
  - Group Hook Discovery Models by billing access and update selector copy (#434)
  - Show Gemini API key validation results progressively for each key (#431)
- **API**: Verify Gemini API keys with zero-quota model metadata lookups — **zero generation quota spent** and faster checks (**~150–400 ms** vs multi-second inference) (#432)
- **Self-Update**: Add ZIP release archive self-update support and automatic workspace mode detection (#379)
- **Launcher**: Add OS desktop launchers for macOS, Linux, and Windows and fix the shutdown and update lifecycle (#389)
- **Changelog**: Show toast feedback after manual update checks (#383)
- **Learn**: Rename the `/docs` route to `/learn` and align its header with Settings and Prompts (#437)

### Improvements

- **Editor**:
  - Streamline 60 Hz playback with shared **`O(1)` / `O(log N)`** segment and subtitle lookups, **halve** `CropMapIndex` memory and proxy overhead, and skip unnecessary clones on Undo/Redo (#402)
  - Deepen `ClipSessionSaveScheduler` for **zero redundant saves** and **0 ms** wait (down from 600 ms) on clean clip switches (#407)
  - Polish the Timeline Properties Inspector, text track inspector, layout and crop tiles, clip preparation and render progress overlays, and cover slide badge
- **Timeline**: Introduce a gesture-aware timeline mutation layer with GPU-composited image layers (`translate3d`) — removing deep track watchers, stopping **60 Hz Konva teardown storms**, and collapsing drag edits to **0 mid-gesture writes** and **1 save** on commit (#400)
- **Compositor**: Unify `CompositorEngine` for single-decoder headless MP4 export — cutting split-screen frame bandwidth by **~50%** (`~12.44 MB` → `~6.22 MB` per frame) with exact preview-to-export parity (#396)
- **Render**: Collapse censored audio exports from **`2N + 1` → `1` FFmpeg pass**, replace per-render OpenCV pixel decoding with lightweight header probing, deduplicate staged media assets, and switch library delete checks to an **`O(1)`** reference index (#397) (#398)
- **Remotion**: Drop duplicate `@font-face` CSS, 51 unused italic fonts, and `13.7 MB` of headless sourcemaps (**~14.8 MB lighter** Remotion bundles) and clean up stale bundles (#413)
- **Backend**:
  - Extract `FrontendDelivery` with selective GZip compression (**72–97% smaller** SPA and session transfers) and immutable asset caching, and persist Ready Clip media specs to skip cold `ffprobe` calls (**0 `ffprobe`** on reload) (#406)
  - Tune Whisper CPU threading for Apple Silicon Performance cores with Silero VAD enabled, **halve 60fps face-tracking work** with ~15 Hz striding, and speed up face frame resizing by **3.5×** (#391)
  - Isolate heavy backend adapter imports and sentinel-gate launcher startup — cutting warm boot by **~2 seconds** and saving **~140 MB** of idle backend RAM (#390)
- **Frontend**:
  - Unify workspace catalog fetches behind `WorkspaceCatalogCache` with TTL caching and single-flight request deduplication (#408)
  - Pause off-screen Preset Studio animations, cap gallery hover previews to **1 active `<video>`** (replacing 10–20 eager decoders), replace `O(N²)` hook and palette scans with **`O(1)`** pre-indexed maps, and fix route-change watcher leaks (#414)
- **Changelog**: Redesign release cards with borderless metadata and a sticky release index
- **Sidebar**: Polish sidebar layout, spacing, search band alignment, active indicator, and utility footer

### Bug Fixes

- **API**: Reject non-ASCII and unsupported characters in Gemini API keys (#430)
- **Editor**:
  - Suppress highlight mode when using 1-word subtitle pacing (#422)
  - Keep the active hook card highlighted and sync the last clip after extraction (#412)
  - Sync Ready Clips after hook extraction finishes (#410)
  - Prevent Cutting Hook overlay flicker and add a smooth Clip Switch Transition (#385)
- **Timeline**:
  - Clear all tracks and selection cleanly when switching clips (#387)
  - Keep bleep markers and subtitles synced with Main Video segments (#381)
- **Clipper**: Prevent the 0% HD asset overlay from deadlocking on cached hooks (#394)
- **Settings**: Keep the selected Whisper transcription model saved across sessions (#374) (#375)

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
