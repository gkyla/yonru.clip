# 0042. On-Canvas Split Framing Mode

Date: 2026-12-09

## Status

Accepted (Supersedes Decisions #7 and #10 of [ADR 0013](./0013-responsive-face-tracking-and-stacked-multi-speaker-reframe.md))

## Context

Under [ADR 0013](./0013-responsive-face-tracking-and-stacked-multi-speaker-reframe.md), creators adjusted **Face-Anchored Viewport Zoom** and **Face-Relative Framing Offset** through six separate range sliders in the Layout sidebar (`splitZoomTop`, `splitZoomBottom`, and four offset sliders hidden until zoom exceeded `1.0x`), paired with a `1.0x` canvas drag lock and a vertical pan formula whose negative sweep only reached half of `extraH`. That setup created three usability problems:
1. Creators struggled to find and connect sidebar sliders to the stacked Top and Bottom video viewports.
2. Horizontal composition at `1.0x` zoom already has lateral source width (`videoDisplayW * 0.5 > 1080px` on 16:9 sources), yet dragging and offset sliders were unnecessarily blocked until zoom exceeded `1.0x`.
3. The original vertical pan formula (`-extraH * 0.25 + (offset / 100) * (extraH * 0.5)`) left the lower half `[-extraH, -0.5 * extraH)` unreachable even at `-50%`.

## Considered Options

1. **Dedicated On-Canvas Split Framing Mode vs Always-On Hover Overlays**: Always-on interactive canvas overlays collide with **Timeline Text Layer** / **Timeline Image Layer** Konva hitboxes and clutter normal playback. Moving adjustments into an explicit **Split Framing Mode** isolates drag, scroll-wheel zoom, and arrow-key nudges cleanly and makes Konva layers click-through while editing.
2. **Explicit `Both | Top | Bottom` Selector vs Chain-Link Icon**: A chain-link icon leaves ambiguity when Top and Bottom hold different values or when dragging on canvas. An explicit `Both | Top | Bottom` segmented control communicates target scope clearly, displays `Mixed` without altering uneven zooms until adjusted, and keeps canvas dragging independent per half.
3. **Clip-Wide Storage vs Per-Segment Overrides**: Keeping existing clip-wide style fields (`splitZoomTop`, `splitZoomBottom`, `splitOffsetXTop`, `splitOffsetYTop`, `splitOffsetXBottom`, `splitOffsetYBottom`) preserves 100% compatibility with saved clips, Remotion **Compositor Engine**, and backend headless export.
4. **On-Canvas HUD vs Sidebar Mini-Preview**: Editing directly over the scaled live preview canvas gives immediate spatial feedback across both panes instead of shrinking controls into a cramped sidebar thumbnail.

## Decision

1. **Dedicated Split Framing Mode (`useSplitFramingMode`, `SplitFramingOverlay`)**:
   - Enter from two discovery paths when `cropMode === 'face_tracking'` and `hasAnySplit`: a clickable `Split View / Adjust Framing` pill on `VideoPreview.vue` (active only on split frames) and a compact **Split Speaker Framing** summary card in `CanvasLayoutPane.vue` replacing the six inline sliders.
   - On entry, pause playback, close active Konva/cover selections, jump to the nearest split window when currently on a solo frame or **Cover Slide**, snapshot all six split values for `Cancel` rollback, and default target selection to `Both` (or `Top` when top/bottom zooms differ).
   - Render an unscaled bottom HUD over `VideoPreview` (so typography and controls stay crisp regardless of canvas CSS scale) with `Both | Top | Bottom` target switching (`Mixed` preserved until edited), zoom presets (`1.0x`, `1.25x`, `1.5x`, `2.0x`), fine zoom slider (`1.00x–2.50x`), collapsible `Fine-Tune` X/Y controls with single-pointer `-`/`+` buttons, scroll-wheel zoom, arrow-key nudging (`1%` / `5%` with `Shift`), `Reset`, `Cancel`, and `Done` (`Escape`). The HUD starts docked at the bottom of `VideoPreview` and can be dragged freely across the viewport via its top handle (clamped to viewport bounds, persisted for the session, with double-click / `Dock` snap-back).
   - Keep Spacebar playback and timeline scrubbing enabled during **Split Framing Mode**, showing an inline `Solo shot` banner with `Jump to Split` if scrubbed onto a solo frame.
   - Outside **Split Framing Mode**, canvas drag remains disabled in `face_tracking` mode (`manual` keeps normal horizontal drag). Auto-exit safely (keeping edits) when switching to `landscape`, `manual`, **Cover Slide** edit mode, another **Ready Clip**, or video export/preview.
2. **Unlock 1.0x Horizontal Framing & Full Vertical Safe Range (`TimelineFramingIndex`)**:
   - Unlock horizontal **Face-Relative Framing Offset** at `1.0x` zoom in both canvas drag and `Fine-Tune` controls while keeping vertical offset disabled at `0%` until zoom `> 1.0x`.
   - Use piecewise linear vertical pan mapping in `computeSplitTranslateY(extraH, offsetY)` so `0%` preserves the `-0.25 * extraH` natural headroom anchor, `+50%` reaches `0`, and `-50%` reaches `-extraH`, clamped strictly to `[-extraH, 0]` so black voids remain impossible.

## Consequences

### Positive
- Creators adjust Top and Bottom framing directly on the live preview with instant spatial feedback, keyboard support, and lossless `Cancel` rollback.
- Full safe vertical range `[-extraH, 0]` and `1.0x` horizontal reframing work identically in both Studio preview and headless FFmpeg/Remotion export.
- Zero changes to backend APIs, Python render schema, or saved clip session files.

### Negative / Trade-offs
- Adding a modal-like canvas editing state introduces lifecycle transitions that must safely auto-exit across layout, crop mode, cover edit, clip switch, and render state changes.
