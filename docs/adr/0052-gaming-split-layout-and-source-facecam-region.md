# 0052. Gaming Split Layout and Source-Level Facecam Region

Date: 2026-12-25

## Status

Accepted (extends [ADR 0008](0008-precomputed-auto-reframe-and-default-face-tracking.md), [ADR 0038](0038-unified-single-decoder-canvas-compositor.md), and [ADR 0042](0042-on-canvas-split-framing-mode.md))

## Context

Under [ADR 0008](0008-precomputed-auto-reframe-and-default-face-tracking.md), newly prepared vertical **Ready Clips** run full-frame MediaPipe **Face Tracking & Auto-Reframe** (`ensure_crop_map`) at 15 Hz. On gaming footage, full-frame face tracking locks onto in-game NPCs, cutscenes, and HUD portraits, causing erratic framing jumps, while cropping widescreen gameplay to a single 9:16 column hides either the streamer's reaction or the gameplay itself.

In contrast, a streamer's webcam in a given video or VOD stays fixed in a single screen region (either a boxed overlay or a corner green-screen cutout), and **Compositor Engine** ([ADR 0038](0038-unified-single-decoder-canvas-compositor.md)) already blits multiple regions from one video decoder onto identical Canvas 2D surfaces for preview and export.

## Decision

1. **New `Gaming Split` Video Layout Mode**:
   - Add **Gaming Split** (`Facecam + Gameplay`) as a first-class **Video Layout Mode** alongside **Vertical (9:16)** and **Landscape (Fit)**.
   - Render both panes inside **Compositor Engine** from the single video decoder: the cropped **Facecam Region** in the top pane and widescreen gameplay in the bottom pane, guaranteeing exact preview-to-export visual parity.
   - Support an adjustable vertical split ratio (`30/70` to `50/50`, default `35/65` Facecam Top / Gameplay Bottom) and a Gameplay `Fill` (horizontally pannable) vs. `Fit` toggle.
   - Extend **Auto-Adaptive Subtitle Placement** to anchor subtitles over the horizontal split seam in **Gaming Split** (matching **Stacked Multi-Speaker Reframe**), keeping both the streamer's face and central gameplay HUD unobstructed.
2. **Source-Level Static `Facecam Region` (Auto-Detect Once + On-Canvas Override)**:
   - Persist a normalized static **Facecam Region** rectangle on the parent **Source Video** instead of computing per-frame face-tracking keyframes.
   - Auto-detect the persistent corner face region once from sampled frames (handling both boxed cameras and corner green-screens) using a two-stage small-face pipeline: Stage 1 scans full frames at `max_width = 960` with lowered face floor (`w >= 0.018`, `h >= 0.03`), and Stage 2 runs a 4-corner quadrant zoom fallback with stricter confidence/persistence thresholds only when Stage 1 misses so static HUD portraits do not trigger false positives.
   - Frame auto-detected boxes edge-aware and symmetrically with flexible pixel aspect ratios bounded to `[1:1 .. 16:9]` (`8%` size floor) across any source aspect ratio (`16:9`, `4:3`, `21:9`), positioning faces safely inside the central cover-crop band of the default `35/65` upper pane.
   - Provide an interactive 8-handle on-canvas editor (4 corners + 4 edges) defaulting to `Free` (`Shift`-drag on corners preserves ratio; dragging an edge switches to `Free`), with HUD aspect presets (`Free`, `Match Pane`, `16:9`, `4:3`, `1:1`), `Width`/`Height` sliders in `Free` mode (single proportional `Size` slider when locked), flush `TL`/`TR`/`BL`/`BR` corner snaps preserving box size, a live ratio badge, a subtle inner dashed **Pane Crop Guide** when box aspect differs from the active top pane, and a `Re-detect` action, following the direct-manipulation pattern in [ADR 0042](0042-on-canvas-split-framing-mode.md).
   - Keep the upper **Gaming Split** Facecam pane Fill-only (strict center cover-crop inside the **Facecam Region**, no `Fit`/pillarbox mode).
   - Saving the **Facecam Region** on the **Source Video** lets all **Ready Clips** created from the same stream inherit it automatically while still allowing per-clip layout adjustments in the Studio Editor.
3. **Gaming Ready Clip Initialization & Fallback**:
   - When preparing a **Ready Clip** from a `Gaming` **Source Video**, skip podcast `FaceTracker` / `ensure_crop_map` completely so in-game character faces are never tracked and clip preparation stays fast.
   - Auto-initialize the clip to **Gaming Split** (`35/65`, Gameplay `Fill`, seam-anchored subtitles) whenever a **Facecam Region** is detected or saved on the **Source Video**.
   - Fall back to **Landscape (Fit)** when no facecam is detected (no-cam gameplay); creators can still switch to **Vertical (9:16)** or set a **Facecam Region** manually.

## Considered Options

- **Running podcast `FaceTracker` (`ensure_crop_map`) on gaming clips**: Rejected because full-frame MediaPipe tracking chases NPC faces and HUD portraits and adds `1.5–3.5s` of clip-preparation overhead for a stationary webcam.
- **Adding a `Fit`/pillarbox mode for the upper Gaming Split Facecam pane**: Rejected to avoid distracting side bars and extra framing controls; keeping the pane Fill-only with an inner dashed **Pane Crop Guide** in the editor keeps framing predictable while preserving full-bleed exports.
- **Floating Picture-in-Picture (PiP) facecam overlay in v1**: Deferred because stacked **Gaming Split** covers the primary short-form gaming layout cleanly inside the existing dual-pane Canvas 2D compositor without adding free-floating Z-order, border/mask, and subtitle-collision complexity to v1.
- **Per-clip-only facecam box without source inheritance**: Rejected because creators routinely extract 5–20 clips from one stream where the webcam never moves; re-drawing the box per clip creates repetitive friction.

## Consequences

- Gaming **Ready Clips** avoid NPC face-tracking bugs and skip the `1.5–3.5s` MediaPipe pass during clip preparation.
- Streams where the creator changes OBS scene layouts mid-VOD can still be adjusted per clip or re-detected, though v1 assumes one primary **Facecam Region** per **Source Video**.
- **Preview Projection**, **Render Composition**, and **Compositor Engine** carry the **Gaming Split** parameters (`facecamBox`, split ratio, gameplay fit/fill + horizontal pan) end-to-end so headless Remotion exports match the Studio Editor canvas pixel-for-pixel.
