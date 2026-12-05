# 0038. Unified Single-Decoder Canvas Compositor for Headless Export

Date: 2026-12-06

## Status

Accepted (Supersedes [ADR 0015](./0015-single-video-canvas-compositor.md) §2)

## Context

Under [ADR 0015](./0015-single-video-canvas-compositor.md), interactive editor preview used a single-decoder HTML5 `<Video>` + Canvas 2D compositor (`CanvasVideoCompositor`), whereas headless MP4 export (`isRendering === true`) fell back to CSS-transformed DOM viewports backed by native `<OffthreadVideo>` (`HeadlessMediaViewports`). That split originally existed because HTML5 `<video>` texture reads in Puppeteer stalled or dropped frames.

However, keeping `HeadlessMediaViewports` separate created significant runtime and maintenance costs:
1. **Duplicate Decoder Proxy Traffic in Split Scenes**: Whenever **Stacked Multi-Speaker Reframe** activated, `HeadlessMediaViewports` mounted a second `<OffthreadVideo volume={0}>`, doubling FFmpeg BMP frame extraction and HTTP proxy transfers per frame (~12.44 MB/frame vs ~6.22 MB/frame at 1080p) and triggering dynamic mount/unmount `delayRender` churn on single ↔ split cuts.
2. **Duplicate Rendering Code & Visual Drift**: Landscape contain-fit placement, 1/8-scale landscape blur background rendering, vertical crop clamping, and the center dividing seam lived in two parallel codepaths. Notably, headless export rendered a CSS `boxShadow` under the split seam whereas editor preview painted a crisp `2px` bar directly on canvas.
3. **Leaked Viewport & Segment Boilerplate**: `YonruClip` (`shared/remotion/src/Composition.tsx`) had to derive 8 viewport scalars, precompute `segmentVolumes`, and branch on `useRemotionEnvironment()` to pick between two shallow wrappers.

Verified inspection of Remotion `4.0.451` internals (`Img.js` + `OffthreadVideoForRendering.js`) confirmed that `<OffthreadVideo onVideoFrame={cb}>` invokes `cb(img)` synchronously inside the image `onComplete` handler immediately **before** resolving `continueRender`, guaranteeing deterministic Canvas 2D paints in Puppeteer without HTML5 `<video>` race conditions or extra `delayRender` handles.

## Decision

We unify interactive preview and headless MP4 rendering behind one deep module, `CompositorEngine` (`shared/remotion/src/CompositorEngine.tsx`), paired with a shared stateless Canvas 2D blitter (`shared/remotion/src/compositorBlit.ts`):

1. **Viewport Derivation Inside `TimelineFramingIndex`**:
   - `TimelineFramingIndex` derives and exposes `readonly viewport: CompositorViewport` once per clip edit, removing all 8 viewport dimension scalars and manual aspect math from `Composition.tsx`.
2. **Volume & Segment Ownership Inside `CompositorEngine`**:
   - `CompositorEngine` accepts a single `MainVideoVolume` (`number | ((mainVideoFrame: number) => number)`) and shifts each active **Timeline Video Segment** window offset internally, keeping `RenderAssetManager` audio ducking intact with a single audio producer per active segment.
3. **Single-Decoder Headless Driver (`HeadlessOffthreadDriver`)**:
   - Always mounts **1×** `<OffthreadVideo>` per active Timeline Video Segment (even during **Stacked Multi-Speaker Reframe**), sized `1px × 1px` at `opacity: 0.001; zIndex: -1` so Chromium skips full-resolution DOM layer rasterization while preserving natural decoded pixel dimensions (`naturalWidth`/`naturalHeight`).
   - Passes a referentially stable `onVideoFrame` callback (`useCallback(..., [])`) reading current `{ mediaTime, framingIndex, landscape* }` from a synchronously updated render ref so Remotion's `Img.js` decode `useLayoutEffect` never re-runs due to callback churn.
   - Synchronously blits single-speaker cover crops, split top/bottom panels, crisp `2px` `rgba(0, 0, 0, 0.85)` seam divider (no shadow, matching Studio Editor preview), and 1/8-scale landscape blur backgrounds onto `<canvas data-testid="compositor-canvas">`.
   - Enforces cover-fit minimum scale floors on portrait/square sources and contain-fit bounds in landscape mode to prevent out-of-bounds source rectangle clamping.
4. **Preview Driver Continuity (`PreviewVideoDriver`)**:
   - Retains single-decoder `<Video>`, `requestVideoFrameCallback` PTS authority, seeking guards, premount 1-frame gating, cut-boundary `TimelineFrameRetention`, and `PreviewMediaContext` telemetry unchanged behind the same `CompositorEngine` outer seam.

## Considered Options

- **Keep dual `<OffthreadVideo>` DOM viewports**: Rejected; retains 2× BMP transfers in split mode and dual rendering codebases that visually diverge.
- **Public Ports & Adapters (`FrameCompositor` + `FrameSourceAdapter`)**: Rejected; `requestVideoFrameCallback` / seeking / premount / retention lifecycles differ fundamentally from synchronous `onVideoFrame` blitting, forcing a leaky shared port.
- **Unified `CompositorEngine` with Private Mode Drivers & Shared Blitter (Chosen)**: Concentrates all video presentation complexity behind one module seam while keeping both browser-preview and headless-offthread lifecycles clean and explicit.

## Consequences

### Positive
- **~50% Headless BMP Bandwidth Reduction in Split Scenes**: Only one `<OffthreadVideo>` decodes per frame regardless of single vs split framing, with zero conditional bottom viewport mount/unmount thrash.
- **True Preview-to-Export Parity**: Both Studio Editor preview and headless MP4 export execute the exact same `blitVideoFrameToCanvas` math and paint the exact crisp `2px` seam bar with zero shadow drift.
- **Deeper Composition Module**: Retires `CanvasVideoCompositor.tsx` (including its dead headless `delayRender` code) and removes `HeadlessMediaViewports`, `PreviewVideoSegmentSlot`, and viewport scalars from `Composition.tsx`.

### Trade-offs & Constraints
- **Callback Stability Requirement**: Future edits to `HeadlessOffthreadDriver` must preserve an empty dependency array on `onVideoFrame` so `Img.js` does not re-fetch decoded BMP frames on React re-renders.
- **Dimension Resolution Order**: `resolveCanvasSourceDimensions` must inspect `videoWidth`/`naturalWidth` before CSS box `width`/`height` because the hidden headless `<img>` uses a `1px × 1px` layout box.
