# 0053. On-Canvas Gaming Framing Mode and Canvas Layout Simplification

Date: 2026-12-30

## Status

Accepted (Extends [ADR 0042](./0042-on-canvas-split-framing-mode.md); supersedes inline **Canvas Layout** Gaming Split controls, always-on Gaming Split canvas drag, and redundant **Facecam Region** HUD controls in [ADR 0052](./0052-gaming-split-layout-and-source-facecam-region.md))

## Context

Under [ADR 0052](./0052-gaming-split-layout-and-source-facecam-region.md), **Gaming Split** exposed every framing adjustment inline inside the `300px`-wide **Canvas Layout** tab (`CanvasLayoutPane.vue`): **Facecam Position**, split ratio, Facecam `Fill`/`Fit`, the **Facecam Region** summary card, Gameplay `Fill`/`Fit`, Gameplay Pan (or dual Facecam/Gameplay vertical sliders in `Fit`), and **Landscape Background Treatment** (`Solid Black` / `Blurred Video`, blur radius, and dimming), stacked above **Platform Safe Zone Overlay** and Subtitle Positioning.

In practice, that produced three usability problems:
1. **Sidebar overload and visual hierarchy drift**: **Canvas Layout** grew to 10+ stacked blocks and up to 7 sliders in **Gaming Split**, mixing sharp `0px`-radius summary cards with rounded cards and oversized `44px` icon tiles on every binary toggle.
2. **Split mental model across two canvases**: Creators had to jump between inline sidebar sliders (for live `9:16` layout), direct background canvas drag (which collided with **Timeline Text Layer** / **Timeline Image Layer** manipulation during normal playback), and a separate `16:9` source-frame **Facecam Region** overlay (`FacecamRegionOverlay`) without being able to preview unsaved box changes in `9:16` before committing.
3. **Preview-only chrome mixed into clip layout**: **Platform Safe Zone Overlay** does not affect exported media, yet occupied the middle of **Canvas Layout** while **Canvas Snapping Guides** (the other preview-only guide) lived on the preview action rail (`EditorActionRail`).

## Decision

1. **Unified Two-View On-Canvas `Gaming Framing Mode` (mirroring [ADR 0042](./0042-on-canvas-split-framing-mode.md))**:
   - Collapse all **Gaming Split** framing controls in **Canvas Layout** (`CanvasLayoutPane.vue`) down to a single compact summary card (matching `Split Speaker Framing`), showing a live status summary (e.g., `Top 35/65 · Cam Fill · Game Fit · Blur`), `Adjust on Canvas`, and `Reset` when customized.
   - Update the bottom preview trigger pill on `VideoPreview.vue` to **`Gaming Split | Adjust Framing`**, matching `Split View | Adjust Framing`.
   - Unify live `9:16` **Gaming Split** framing and `16:9` source **Facecam Region** editing under a single dockable/draggable viewfinder HUD (~`356px` wide) with a top `Layout` | `Facecam Region` mode switcher opening in `Layout` view by default.
   - Keep the `Layout` HUD compact so it never obscures the preview: **3 always-visible primary rows** (`Layout` | `Facecam Region` switcher, compact `Cam Position` + `Cam`/`Game` `Fill`/`Fit` toggles, and `Split Ratio` quick chips `35/65 · 40/60 · 50/50` + slim slider) plus **two mutually exclusive collapsible footer drawers**:
     - **`Position`**: `Gameplay Pan` (`Fill`) or `Facecam Vertical` + `Gameplay Vertical` + `Reset` (`Fit`).
     - **`Backdrop`** (shown only when Facecam or Gameplay is `Fit`): **Landscape Background Treatment** (`Solid Black` / `Blurred Video`, `Blur Radius`, `Dimming Overlay`). Standalone **Landscape (Fit)** retains inline **Landscape Background Treatment** inside **Canvas Layout**.
   - Keep the `Facecam Region` view HUD equally minimal by relying on direct on-canvas box dragging and 8 corner/edge handles (`Shift`-drag on corners to preserve aspect; keyboard Arrow / `+` / `-` / `Escape` shortcuts and the live ratio badge stay on the box) and removing redundant HUD controls (`Corner` snaps, `Nudge` arrows + `x%, y%` readout, `Width`/`Height`/`Size` sliders, and the duplicate `Framing` `Fill`/`Fit` toggle that already lives in `Layout`). The `Facecam Region` HUD body keeps only **2 compact rows** (`Aspect` presets `Free` | `Match Pane` | `16:9` | `4:3` | `1:1`, and a single-row `Save to` segmented control `Source Video` | `This Clip`) above the `Re-detect` | `Cancel` | `Done` footer; the dashed **Pane Crop Guide** on the `16:9` stage continues tracking the active `Facecam` `Fill`/`Fit` mode automatically.
   - Run **Gaming Framing Mode** as **one unified draft session**: switching `Layout` ↔ `Facecam Region` is live and lossless so unsaved **Facecam Region** edits preview immediately in `9:16`; `Done` commits clip layout changes and persists any modified **Facecam Region** to the chosen `Save Scope` (`Source Video` or `This Clip`); `Cancel` (`Escape`) rolls back the entire session; layout/clip/cover/render transitions safely auto-exit matching [ADR 0042](./0042-on-canvas-split-framing-mode.md).
   - **`Reset` semantics**: clicking `Reset` (from **Canvas Layout** or the HUD footer) restores clip **Gaming Split** defaults (`Top`, `35/65`, `Cam Fill`, `Game Fill`, centered pan/vertical, default blur/dimming) and clears any clip-only **Facecam Region** override back to the **Source Video**'s saved **Facecam Region**, without ever deleting the **Source Video**'s saved box (`Re-detect` stays inside the `Facecam Region` view).
2. **Direct On-Canvas Manipulation & Normal-Playback Drag Isolation**:
   - Lock direct background video dragging in **Gaming Split** during normal playback so **Timeline Text Layers** and **Timeline Image Layers** never collide with frame panning/repositioning.
   - Inside **Gaming Framing Mode** (`Layout` view), make Konva timeline overlays click-through and enable both **direct ratio dragging** (full-width draggable dividing seam handle in `Gameplay = Fill`; draggable facing-edge resize handle on the Facecam frame in `Gameplay = Fit`) and **direct pane dragging** (`Gameplay Pan` in `Fill`; independent non-overlapping vertical drag with magnetic center snapping in `Fit`).
3. **Relocate `Platform Safe Zone Overlay` to `EditorActionRail` & Unify `Canvas Layout` Visual Grammar**:
   - Move **Platform Safe Zone Overlay** (`None` / `TikTok` / `Reels` / `Shorts`, `Opacity`, `Color`) out of **Canvas Layout** to a 5th icon button on `EditorActionRail.vue` (visually grouped with **Canvas Snapping Guides** below a subtle divider) toggling a compact anchored popover with an active accent indicator on the rail button.
   - Keep Subtitle Positioning inside **Canvas Layout** (because **Auto-Adaptive Subtitle Placement** directly tracks split layouts) and unify **Canvas Layout**'s styling with the rounded **Studio Settings Sidebar** grammar (`Presets`/`Text`), replacing oversized binary icon tiles (`Face Track`/`Manual Pan`, `Solid Black`/`Blurred Video`) with compact segmented controls while keeping on-canvas HUDs in the crisp viewfinder style of `SplitFramingOverlay`.

## Considered Options

- **Structured inline sidebar inspector (keeping all Gaming Split controls in `Canvas Layout`)**: Rejected because even with collapsible accordions, a `300px` sidebar still forces scrolling across layout, framing, position, and backdrop controls and duplicates the mental model already solved on-canvas by [ADR 0042](./0042-on-canvas-split-framing-mode.md).
- **Two separate on-canvas modes (`Adjust Layout` vs. `Edit Facecam`)**: Rejected because keeping them separate creates two competing entry buttons/pills and forces creators to save a `16:9` box blind before checking how it composes in `9:16`.
- **Keeping normal-playback canvas drag enabled in Gaming Split**: Rejected because accidental background frame drags collide with **Timeline Text Layer** / **Timeline Image Layer** dragging; isolating direct manipulation inside **Gaming Framing Mode** matches [ADR 0042](./0042-on-canvas-split-framing-mode.md).
- **Moving Subtitle Positioning out of `Canvas Layout` alongside Safe Zone**: Rejected because **Auto-Adaptive Subtitle Placement** reacts directly to **Video Layout Mode** and split seams, making **Canvas Layout** its natural home once Gaming Split and Safe Zone clutter are removed.
- **Keeping legacy `Facecam Region` HUD controls (`Corner`, `Nudge`, `Width`/`Height`/`Size` sliders, duplicate `Fill`/`Fit`)**: Rejected because direct 8-handle mouse manipulation on the `16:9` stage plus keyboard box shortcuts already cover positioning and sizing, and `Facecam` `Fill`/`Fit` is one click away in the unified `Layout` tab.

## Consequences

### Positive
- **Canvas Layout** shrinks to three clean, consistent sections (`Video Layout Mode`, mode-specific framing or summary card, and `Subtitle Positioning`) matching the `Presets` and `Text` tabs in the **Studio Settings Sidebar**.
- Creators can adjust `Facecam Region`, `Split Ratio`, framing, positioning, and backdrop in one lossless live-preview workflow without leaving the canvas.
- Zero regressions to [ADR 0052](./0052-gaming-split-layout-and-source-facecam-region.md) capabilities, saved clip sessions, **Preview Projection**, **Render Composition**, or headless **Compositor Engine** parity.

### Negative / Trade-offs
- Adjusting **Gaming Split** framing now requires one extra click (entering **Gaming Framing Mode**) instead of dragging directly on the canvas during normal playback, trading accidental-drag risk for intentional mode isolation.
- Unifying clip-scoped layout edits with `Source Video` / `This Clip` **Facecam Region** persistence inside one draft session requires careful rollback and async save error handling on `Done`.
