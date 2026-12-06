# 0040. Gesture-Aware Timeline Mutation Seam & GPU Layer Projection

Date: 2026-12-06

## Status

Accepted (Refines preview compositing and Image Library reconciliation in [ADR 0036](0036-timeline-image-layers-and-hybrid-preview-compositing.md) and multi-track reactivity in [ADR 0031](0031-multi-track-timeline-and-nle-stacking.md))

## Context

In-place item mutations across Konva canvas interactions (`useInteractiveImage.ts`, `useInteractiveText.ts`), slider controls (`TimelinePropertiesInspector.vue`), and timeline editing (`TimelineEditor.vue`) created six coupled hot-path inefficiencies:
1. `workspacePersistence.ts` watched `timelineTracks` with `{ deep: true }`, triggering 60–120 Hz deep graph traversals and debounce timer churn during canvas drags, transforms, and inspector slider scrubs.
2. Konva `<v-label>` elements in `VideoPreview.vue` keyed nodes on 10–11 mutable style/content/font properties, tearing down and recreating Konva nodes and Transformers on every edit tick.
3. `useSnappingGuides.ts` assigned fresh guide objects on every pointer pixel even when active guides did not change.
4. `previewProjection.ts` allocated per-item `Map` entries inside `sameItems` and cloned all items across tracks, destroying sibling `===` identity in `timelineImageItems`.
5. `shared/remotion/src/Composition.tsx` positioned `TimelineImageLayerCard` with CSS `left`/`top` layout coordinates and lacked per-slot memoization around `<Sequence>`.
6. `reconcileTracksWithImageLibrary` and `reconcileReplacedImageAsset` in `imageLayerHelpers.ts` rewrote track/item arrays unconditionally, firing spurious `PUT` saves upon opening the **Image Library**.

## Decision

1. **Gesture-Aware Revision Seam (`frontend/app/utils/timelineMutationEngine.ts`)**:
   - All `timelineTracks` mutations route through `createTimelineMutationEngine` (`patchItem`, `beginGesture`, `commitGesture`, `cancelGesture`, `replaceTracks`, `hydrateTracks`, `syncGlobalStylesToTextTracks`), backed by shared Nuxt `useState` refs in `useTimelineState.ts` / `useClipperState.ts`.
   - Exposes per-track monotonic revision counters (`timelineTrackRevisions` for `video`, `image`, `audio`, `text`), one scalar `timelinePersistenceRevision`, and distinct `'canvas'` (`canvasGestureActive`), `'timeline'` (`isDraggingTimelineItem`), and `'inspector'` gesture scopes.
2. **Scalar Persistence Watch & Diff-Only Library Reconciliation (`workspacePersistence.ts`, `imageLayerHelpers.ts`, `useImageLibrary.ts`)**:
   - Deletes `{ deep: true }` on `timelineTracks` and watches `timelinePersistenceRevision` (skipping active drags/canvas gestures and hydration), flushing once on gesture commit.
   - `reconcileTracksWithImageLibrary` and `reconcileReplacedImageAsset` perform single-pass field-diff checks and return the exact original `tracks` reference when nothing changed.
3. **Konva Node & Snapping Guide Stability (`VideoPreview.vue`, `useInteractiveText.ts`, `useInteractiveImage.ts`, `useSnappingGuides.ts`)**:
   - Timeline Text `<v-label>` and Cover Slide `<v-label>` use stable ID keys (`:key="item.id"`, `:key="overlay.id"`), with explicit `fontsLoaded` metric sync (`_setTextData`, `_sync`) and Transformer re-attachment gated outside Konva drag/transform gestures.
   - `useSnappingGuides` preserves frozen `EMPTY_GUIDES` and value-equal `activeGuides` references across unchanged pointer pixels.
4. **Structural Reuse & GPU Compositor Positioning (`previewProjection.ts`, `shared/remotion/src/Composition.tsx`)**:
   - **Preview Projection** replaces `Map`-based `sameItems` with zero-`Map` field equality, gates per-track slices by `timelineTrackRevisions`, preserves `===` sibling item and `crop` references during active `'canvas'` gestures (`rAF` live preview per [ADR 0036](0036-timeline-image-layers-and-hybrid-preview-compositing.md)), and defers only on `isDraggingTimelineItem`.
   - `TimelineImageLayerCard` positions via `left: 0; top: 0; transform: translate3d(x, y, 0)` (with optional `rotate(deg)`), wrapped in `React.memo`-guarded `TimelineImageLayerSlot` so unchanged sibling layers bail out cleanly.

## Consequences

### Positive
- Eliminates `{ deep: true }` track traversal in persistence and `allUsedFonts`, `Map` allocations in `sameItems`, Konva `<v-label>` teardown storms, and spurious saves when opening the **Image Library**.
- Collapses drag/transform/slider persistence to zero mid-gesture writes and one flush on commit while keeping **Timeline Image Layer** `rAF` canvas previews smooth and sibling Remotion cards memoized.

### Negative / Trade-offs
- New timeline mutators in editor components must route through `useTimelineState` / `useClipperState` mutation seam methods (`patchTimelineItem`, `replaceTimelineTracks`, `hydrateTimelineTracks`) to update preview and persistence revisions.
