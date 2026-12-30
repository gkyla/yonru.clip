// @vitest-environment nuxt
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ref } from 'vue';
import { useCropDrag } from '../../app/composables/useCropDrag';
import { useClipperState } from '../../app/composables/useClipperState';
import { useSnappingGuides } from '../../app/composables/useSnappingGuides';
import {
  computeGamingVerticalDragUpdate,
  resolveGamingVerticalDragStart
} from '../../app/utils/gamingVerticalDrag';

function createMockContainer() {
  const el = document.createElement('div');
  const rect: DOMRect = {
    top: 0,
    height: 1000,
    left: 0,
    width: 500,
    bottom: 1000,
    right: 500,
    x: 0,
    y: 0,
    toJSON: () => ({})
  };
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(rect);
  return ref<HTMLElement | null>(el);
}

describe('useCropDrag Composable - Canvas Auto-Reframe Override', () => {
  beforeEach(() => {
    const state = useClipperState();
    state.videoLayout.value = 'vertical';
    state.facecamPosition.value = 'top';
    state.cropMode.value = 'face_tracking';
    state.cropPercentX.value = 50;
    state.coverEnabled.value = false;
    state.coverDuration.value = 1.0;
    state.selectedTimelineItem.value = null;
    state.splitFramingMode.value = false;
    state.splitFramingTarget.value = 'both';
    state.splitZoomTop.value = 1.0;
    state.splitZoomBottom.value = 1.0;
    state.splitOffsetXTop.value = 0;
    state.splitOffsetYTop.value = 0;
    state.splitOffsetXBottom.value = 0;
    state.splitOffsetYBottom.value = 0;
  });

  it('locks canvas drag when in face_tracking mode to prevent accidental overrides', () => {
    const previewScale = ref(1.0);
    const maxOffset = ref(1000);
    const hasActiveTextItems = ref(false);

    const state = useClipperState();
    const { startDrag, onDrag, stopDrag, isDragging } = useCropDrag(
      previewScale,
      maxOffset,
      hasActiveTextItems
    );

    expect(state.cropMode.value).toBe('face_tracking');

    // Attempt drag while in face_tracking
    startDrag({ clientX: 100 } as MouseEvent);
    expect(isDragging.value).toBe(false);

    // Movement does not change mode or start drag
    onDrag({ clientX: 120 } as MouseEvent);
    expect(state.cropMode.value).toBe('face_tracking');
    expect(isDragging.value).toBe(false);

    stopDrag();
  });

  it('updates cropPercentX continuously when in manual mode', () => {
    const previewScale = ref(1.0);
    const maxOffset = ref(1000);
    const hasActiveTextItems = ref(false);

    const state = useClipperState();
    state.cropMode.value = 'manual';
    state.cropPercentX.value = 50;

    const { startDrag, onDrag, stopDrag } = useCropDrag(
      previewScale,
      maxOffset,
      hasActiveTextItems
    );

    startDrag({ clientX: 100 } as MouseEvent);
    onDrag({ clientX: 150 } as MouseEvent);

    expect(state.cropPercentX.value).not.toBe(50);
    stopDrag();
  });

  it('does not allow crop dragging when videoLayout is landscape', () => {
    const previewScale = ref(1.0);
    const maxOffset = ref(1000);
    const hasActiveTextItems = ref(false);

    const state = useClipperState();
    state.videoLayout.value = 'landscape';

    const { startDrag, onDrag, isDragging } = useCropDrag(
      previewScale,
      maxOffset,
      hasActiveTextItems
    );

    startDrag({ clientX: 100 } as MouseEvent);
    expect(isDragging.value).toBe(false);
  });

  it('drags top and bottom viewports independently in split mode', () => {
    const previewScale = ref(1.0);
    const maxOffset = ref(1000);
    const hasActiveTextItems = ref(false);

    // Mock container with height 1000 (midpoint at 500)
    const mockContainer = createMockContainer();

    const state = useClipperState();
    state.cropMap.value = [
      { time: 0, x: 500, mode: 'split', top_x: 300, bottom_x: 700 }
    ];
    state.currentTime.value = 0;
    state.cropMode.value = 'manual';
    state.cropPercentXTop.value = 50;
    state.cropPercentXBottom.value = 50;

    const { startDrag, onDrag, stopDrag } = useCropDrag(
      previewScale,
      maxOffset,
      hasActiveTextItems,
      mockContainer
    );

    // Drag upper half (clientY = 200 < 500) -> affects cropPercentXTop
    startDrag({ clientX: 100, clientY: 200 } as MouseEvent);
    onDrag({ clientX: 150, clientY: 200 } as MouseEvent);
    expect(state.cropPercentXTop.value).not.toBe(50);
    expect(state.cropPercentXBottom.value).toBe(50);
    stopDrag();

    // Drag lower half (clientY = 700 >= 500) -> affects cropPercentXBottom
    const prevTop = state.cropPercentXTop.value;
    startDrag({ clientX: 100, clientY: 700 } as MouseEvent);
    onDrag({ clientX: 160, clientY: 700 } as MouseEvent);
    expect(state.cropPercentXBottom.value).not.toBe(50);
    expect(state.cropPercentXTop.value).toBe(prevTop);
    stopDrag();
  });

  it('locks canvas drag in face_tracking mode outside Split Framing Mode even when zoomed > 1.0x', () => {
    const previewScale = ref(1.0);
    const maxOffset = ref(1000);
    const hasActiveTextItems = ref(false);

    const mockContainer = createMockContainer();

    const state = useClipperState();
    state.cropMode.value = 'face_tracking';
    state.cropMap.value = [
      { time: 0, x: 500, mode: 'split', top_x: 300, bottom_x: 700 }
    ];
    state.currentTime.value = 0;
    state.splitZoomTop.value = 1.4;
    state.splitFramingMode.value = false;

    const { startDrag, onDrag, isDragging } = useCropDrag(
      previewScale,
      maxOffset,
      hasActiveTextItems,
      mockContainer
    );

    startDrag({ clientX: 100, clientY: 200 } as MouseEvent);
    expect(isDragging.value).toBe(false);
    onDrag({ clientX: 160, clientY: 240 } as MouseEvent);
    expect(state.splitOffsetXTop.value).toBe(0);
    expect(state.splitOffsetYTop.value).toBe(0);
  });

  it('allows horizontal drag at 1.0x zoom independently per half inside Split Framing Mode while locking Y', () => {
    const previewScale = ref(1.0);
    const maxOffset = ref(1000);
    const hasActiveTextItems = ref(true);

    const mockContainer = createMockContainer();

    const state = useClipperState();
    state.cropMode.value = 'face_tracking';
    state.cropMap.value = [
      { time: 0, x: 500, mode: 'split', top_x: 300, bottom_x: 700 }
    ];
    state.currentTime.value = 0;
    state.splitZoomTop.value = 1.0;
    state.splitZoomBottom.value = 1.0;
    state.splitFramingMode.value = true;
    state.splitFramingTarget.value = 'both';
    state.selectedTimelineItem.value = {
      id: 'txt-1',
      type: 'text',
      start: 0,
      duration: 5
    };

    const { startDrag, onDrag, stopDrag, isDragging } = useCropDrag(
      previewScale,
      maxOffset,
      hasActiveTextItems,
      mockContainer
    );

    // Drag upper half when target is 'both' -> moves splitOffsetXTop, leaves Y = 0 and Bottom = 0
    startDrag({ clientX: 100, clientY: 200 } as MouseEvent);
    expect(isDragging.value).toBe(true);
    onDrag({ clientX: 160, clientY: 260 } as MouseEvent);
    expect(state.splitOffsetXTop.value).toBeGreaterThan(0);
    expect(state.splitOffsetYTop.value).toBe(0);
    expect(state.splitOffsetXBottom.value).toBe(0);
    expect(state.splitFramingTarget.value).toBe('both');
    stopDrag();

    // Drag lower half while target is 'top' -> moves Bottom only, target stays 'top'
    state.splitFramingTarget.value = 'top';
    const topXBefore = state.splitOffsetXTop.value;
    startDrag({ clientX: 100, clientY: 700 } as MouseEvent);
    onDrag({ clientX: 160, clientY: 700 } as MouseEvent);
    expect(state.splitOffsetXBottom.value).toBeGreaterThan(0);
    expect(state.splitOffsetXTop.value).toBe(topXBefore);
    expect(state.splitFramingTarget.value).toBe('top');
    stopDrag();
  });

  it('allows 2D canvas dragging in face_tracking Split Framing Mode when zoom > 1.0x and clamps offsets within [-50, +50]', () => {
    const previewScale = ref(1.0);
    const maxOffset = ref(1000);
    const hasActiveTextItems = ref(false);

    const mockContainer = createMockContainer();

    const state = useClipperState();
    state.cropMode.value = 'face_tracking';
    state.cropMap.value = [
      { time: 0, x: 500, mode: 'split', top_x: 300, bottom_x: 700 }
    ];
    state.currentTime.value = 0;
    state.splitFramingMode.value = true;
    state.splitZoomTop.value = 1.4;
    state.splitOffsetXTop.value = 0;
    state.splitOffsetYTop.value = 0;

    const { startDrag, onDrag, stopDrag, isDragging } = useCropDrag(
      previewScale,
      maxOffset,
      hasActiveTextItems,
      mockContainer
    );

    // Drag top half (clientY = 200 < 500)
    startDrag({ clientX: 100, clientY: 200 } as MouseEvent);
    expect(isDragging.value).toBe(true);

    // Drag right by 50px, down by 30px
    onDrag({ clientX: 150, clientY: 230 } as MouseEvent);
    // dx = 50 -> splitOffsetXTop > 0
    // dy = 30 -> splitOffsetYTop > 0
    expect(state.splitOffsetXTop.value).toBeGreaterThan(0);
    expect(state.splitOffsetYTop.value).toBeGreaterThan(0);

    // Extreme drag to test boundary clamping to +50%
    onDrag({ clientX: 5000, clientY: 5000 } as MouseEvent);
    expect(state.splitOffsetXTop.value).toBe(50);
    expect(state.splitOffsetYTop.value).toBe(50);

    // Extreme negative drag to test boundary clamping to -50%
    onDrag({ clientX: -5000, clientY: -5000 } as MouseEvent);
    expect(state.splitOffsetXTop.value).toBe(-50);
    expect(state.splitOffsetYTop.value).toBe(-50);

    stopDrag();
  });

  it('blocks split dragging during the Cover Slide intro window even when cropMap[0] is split', () => {
    const previewScale = ref(1.0);
    const maxOffset = ref(1000);
    const hasActiveTextItems = ref(false);
    const mockContainer = createMockContainer();

    const state = useClipperState();
    state.cropMode.value = 'face_tracking';
    state.cropMap.value = [
      { time: 0, x: 500, mode: 'split', top_x: 300, bottom_x: 700 }
    ];
    state.coverEnabled.value = true;
    state.coverDuration.value = 2.0;
    state.currentTime.value = 0.5;
    state.splitFramingMode.value = true;

    const { startDrag, onDrag, isDragging } = useCropDrag(
      previewScale,
      maxOffset,
      hasActiveTextItems,
      mockContainer
    );

    startDrag({ clientX: 100, clientY: 200 } as MouseEvent);
    expect(isDragging.value).toBe(false);
    onDrag({ clientX: 180, clientY: 200 } as MouseEvent);
    expect(state.splitOffsetXTop.value).toBe(0);
    expect(state.splitOffsetYTop.value).toBe(0);
  });

  it('locks gaming_split drag outside Gaming Framing Mode and pans gameplayPanX in layout view only', () => {
    const previewScale = ref(1.0);
    const maxOffset = ref(1000);
    const hasActiveTextItems = ref(false);
    const mockContainer = createMockContainer();

    const state = useClipperState();
    state.videoLayout.value = 'gaming_split';
    state.gamingSplitRatio.value = 0.35;
    state.gameplayMode.value = 'fill';
    state.gameplayPanX.value = 50;
    state.gamingFramingMode.value = false;
    state.gamingFramingView.value = 'layout';
    state.facecamRegionEditMode.value = false;

    const { startDrag, onDrag, stopDrag, isDragging } = useCropDrag(
      previewScale,
      maxOffset,
      hasActiveTextItems,
      mockContainer
    );

    // Normal playback must lock canvas drag in gaming_split
    startDrag({ clientX: 200, clientY: 600 } as MouseEvent);
    expect(isDragging.value).toBe(false);

    // Enter Gaming Framing Mode (Layout view)
    state.gamingFramingMode.value = true;
    state.gamingFramingView.value = 'layout';

    // Upper facecam pane (y=100 < 350) must not drag gameplay pan
    startDrag({ clientX: 200, clientY: 100 } as MouseEvent);
    expect(isDragging.value).toBe(false);

    // Lower gameplay pane (y=600 >= 350) drags gameplayPanX horizontally and clamps [0..100]
    startDrag({ clientX: 200, clientY: 600 } as MouseEvent);
    expect(isDragging.value).toBe(true);
    onDrag({ clientX: 100, clientY: 600 } as MouseEvent);
    expect(state.gameplayPanX.value).toBeGreaterThan(50);
    onDrag({ clientX: -5000, clientY: 600 } as MouseEvent);
    expect(state.gameplayPanX.value).toBe(100);
    onDrag({ clientX: 5000, clientY: 600 } as MouseEvent);
    expect(state.gameplayPanX.value).toBe(0);
    stopDrag();

    // Fit mode disables horizontal gameplay panning on empty backdrop clicks
    state.gameplayMode.value = 'fit';
    state.facecamVerticalY.value = null;
    state.gameplayVerticalY.value = null;
    startDrag({ clientX: 200, clientY: 20 } as MouseEvent);
    expect(isDragging.value).toBe(false);

    // Switching to Facecam Region view disables gameplay panning
    state.gameplayMode.value = 'fill';
    state.gamingFramingView.value = 'facecam';
    state.facecamRegionEditMode.value = true;
    startDrag({ clientX: 200, clientY: 600 } as MouseEvent);
    expect(isDragging.value).toBe(false);
  });

  it('drags Gaming Split Fit frames vertically inside Gaming Framing Mode with push-on-contact, center snapping, and Alt bypass', () => {
    const el = document.createElement('div');
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      height: 960,
      left: 0,
      width: 540,
      bottom: 960,
      right: 540,
      x: 0,
      y: 0,
      toJSON: () => ({})
    });
    const mockContainer = ref<HTMLElement | null>(el);
    const sourceDimensions = { width: ref(1920), height: ref(1080) };

    const state = useClipperState();
    const snapping = useSnappingGuides();
    snapping.isSnappingEnabled.value = true;
    snapping.clearGuides();

    state.videoLayout.value = 'gaming_split';
    state.gamingSplitRatio.value = 0.35;
    state.facecamPosition.value = 'top';
    state.facecamMode.value = 'fill';
    state.gameplayMode.value = 'fit';
    state.gameplayPanX.value = 50;
    state.facecamVerticalY.value = null;
    state.gameplayVerticalY.value = null;
    state.facecamBox.value = { x: 0.02, y: 0.02, w: 0.25, h: 0.25 };
    state.gamingFramingMode.value = true;
    state.gamingFramingView.value = 'layout';
    state.facecamRegionEditMode.value = false;

    const { startDrag, onDrag, stopDrag, isDragging } = useCropDrag(
      ref(1.0),
      ref(1000),
      ref(false),
      mockContainer,
      sourceDimensions
    );

    // Non-primary mouse button is ignored
    startDrag({ clientX: 200, clientY: 300, button: 2 } as MouseEvent);
    expect(isDragging.value).toBe(false);

    // Empty blurred backdrop above Facecam (canvas y=100 < 320.25) ignores click
    startDrag({ clientX: 200, clientY: 50, button: 0 } as MouseEvent);
    expect(isDragging.value).toBe(false);

    // Drag Facecam up independently; gameplay stays at 50 and gameplayPanX is untouched
    startDrag({ clientX: 200, clientY: 300, button: 0 } as MouseEvent);
    expect(isDragging.value).toBe(true);
    onDrag({ clientX: 200, clientY: 140, altKey: true } as MouseEvent);
    expect(state.facecamVerticalY.value).toBeLessThan(1);
    expect(state.gameplayVerticalY.value).toBe(50);
    expect(state.gameplayPanX.value).toBe(50);

    // Push-on-contact dragging Facecam down past Gameplay
    onDrag({ clientX: 200, clientY: 420, altKey: true } as MouseEvent);
    expect(state.facecamVerticalY.value).toBeGreaterThan(80);
    expect(state.gameplayVerticalY.value).toBe(state.facecamVerticalY.value);
    stopDrag();

    // Magnetic center snapping on Fit+Fit flush stack centered at y=960
    state.facecamMode.value = 'fit';
    state.facecamVerticalY.value = null;
    state.gameplayVerticalY.value = null;
    startDrag({ clientX: 270, clientY: 300, button: 0 } as MouseEvent);
    expect(isDragging.value).toBe(true);
    onDrag({ clientX: 270, clientY: 304, altKey: false } as MouseEvent);
    expect(state.facecamVerticalY.value).toBe(50);
    expect(state.gameplayVerticalY.value).toBe(50);
    expect(snapping.activeGuides.value.horizontal).toEqual({
      position: 960,
      type: 'frame_center'
    });

    // Alt bypasses magnetic center snapping and clears the guide
    onDrag({ clientX: 270, clientY: 304, altKey: true } as MouseEvent);
    expect(state.facecamVerticalY.value).toBeGreaterThan(50);
    expect(snapping.activeGuides.value.horizontal).toBeUndefined();
    stopDrag();
    expect(snapping.activeGuides.value.horizontal).toBeUndefined();

    // Active facecamRegionEditMode blocks vertical drag
    state.facecamRegionEditMode.value = true;
    startDrag({ clientX: 270, clientY: 300, button: 0 } as MouseEvent);
    expect(isDragging.value).toBe(false);
    state.facecamRegionEditMode.value = false;

    // Inside Gaming Framing Mode, selected overlay items do not block pane drag (Konva is click-through)
    state.selectedTimelineItem.value = {
      type: 'text',
      id: 'txt-1',
      start: 0,
      duration: 5
    };
    const overlayDrag = useCropDrag(
      ref(1.0),
      ref(1000),
      ref(true),
      mockContainer,
      sourceDimensions
    );
    overlayDrag.startDrag({
      clientX: 270,
      clientY: 300,
      button: 0
    } as MouseEvent);
    expect(overlayDrag.isDragging.value).toBe(true);
    overlayDrag.stopDrag();

    // Outside Gaming Framing Mode, vertical drag is locked
    state.gamingFramingMode.value = false;
    overlayDrag.startDrag({
      clientX: 270,
      clientY: 300,
      button: 0
    } as MouseEvent);
    expect(overlayDrag.isDragging.value).toBe(false);
  });

  it('tracks the upper gameplay pane when facecamPosition is bottom and flips back for top', () => {
    const previewScale = ref(1.0);
    const maxOffset = ref(1000);
    const hasActiveTextItems = ref(false);
    const mockContainer = createMockContainer();

    const state = useClipperState();
    state.videoLayout.value = 'gaming_split';
    state.gamingSplitRatio.value = 0.35;
    state.facecamPosition.value = 'bottom';
    state.gameplayMode.value = 'fill';
    state.gameplayPanX.value = 50;
    state.gamingFramingMode.value = true;
    state.gamingFramingView.value = 'layout';
    state.facecamRegionEditMode.value = false;

    const { startDrag, onDrag, stopDrag, isDragging } = useCropDrag(
      previewScale,
      maxOffset,
      hasActiveTextItems,
      mockContainer
    );

    // Lower facecam pane (y=800 > 650) must not drag gameplay pan
    startDrag({ clientX: 200, clientY: 800 } as MouseEvent);
    expect(isDragging.value).toBe(false);

    // Upper gameplay pane (y=300 <= 650) drags gameplayPanX horizontally and clamps [0..100]
    startDrag({ clientX: 200, clientY: 300 } as MouseEvent);
    expect(isDragging.value).toBe(true);
    onDrag({ clientX: 100, clientY: 300 } as MouseEvent);
    expect(state.gameplayPanX.value).toBeGreaterThan(50);
    onDrag({ clientX: -5000, clientY: 300 } as MouseEvent);
    expect(state.gameplayPanX.value).toBe(100);
    onDrag({ clientX: 5000, clientY: 300 } as MouseEvent);
    expect(state.gameplayPanX.value).toBe(0);
    stopDrag();

    // Flipping back to top restores lower-pane gameplay drag
    state.facecamPosition.value = 'top';
    state.gameplayPanX.value = 50;
    startDrag({ clientX: 200, clientY: 100 } as MouseEvent);
    expect(isDragging.value).toBe(false);
    startDrag({ clientX: 200, clientY: 600 } as MouseEvent);
    expect(isDragging.value).toBe(true);
    stopDrag();
  });

  it('computes hit-testing, overlap tie-breaks, center snapping, and guards in gamingVerticalDrag helpers', () => {
    const baseRect = { left: 0, top: 0, width: 540, height: 960 };
    const camBox = { x: 0.02, y: 0.02, w: 0.25, h: 0.25 };

    // Zero container dimensions return null
    expect(
      resolveGamingVerticalDragStart({
        clientX: 270,
        clientY: 300,
        rect: { left: 0, top: 0, width: 0, height: 960 },
        canvasWidth: 1080,
        canvasHeight: 1920,
        sourceWidth: 1920,
        sourceHeight: 1080,
        gamingSplitRatio: 0.35,
        facecamPosition: 'top',
        facecamMode: 'fit',
        gameplayPanX: 50,
        facecamVerticalY: null,
        gameplayVerticalY: null,
        facecamBox: camBox
      })
    ).toBeNull();

    // Zero freeSpace returns null
    expect(
      resolveGamingVerticalDragStart({
        clientX: 270,
        clientY: 300,
        rect: baseRect,
        canvasWidth: 1080,
        canvasHeight: 1920,
        sourceWidth: 540,
        sourceHeight: 1080,
        gamingSplitRatio: 0.5,
        facecamPosition: 'top',
        facecamMode: 'fill',
        gameplayPanX: 50,
        facecamVerticalY: null,
        gameplayVerticalY: null,
        facecamBox: camBox
      })
    ).toBeNull();

    // Empty backdrop click misses both frames
    expect(
      resolveGamingVerticalDragStart({
        clientX: 270,
        clientY: 40,
        rect: baseRect,
        canvasWidth: 1080,
        canvasHeight: 1920,
        sourceWidth: 1920,
        sourceHeight: 1080,
        gamingSplitRatio: 0.35,
        facecamPosition: 'top',
        facecamMode: 'fit',
        gameplayPanX: 50,
        facecamVerticalY: null,
        gameplayVerticalY: null,
        facecamBox: camBox
      })
    ).toBeNull();

    // Exact shared seam overlap prefers upper frame (facecam when top, gameplay when bottom)
    const topTie = resolveGamingVerticalDragStart({
      clientX: 270,
      clientY: 480,
      rect: baseRect,
      canvasWidth: 1080,
      canvasHeight: 1920,
      sourceWidth: 1920,
      sourceHeight: 1080,
      gamingSplitRatio: 0.35,
      facecamPosition: 'top',
      facecamMode: 'fit',
      gameplayPanX: 50,
      facecamVerticalY: null,
      gameplayVerticalY: null,
      facecamBox: camBox
    });
    expect(topTie?.target).toBe('facecam');

    const bottomTie = resolveGamingVerticalDragStart({
      clientX: 270,
      clientY: 480,
      rect: baseRect,
      canvasWidth: 1080,
      canvasHeight: 1920,
      sourceWidth: 1920,
      sourceHeight: 1080,
      gamingSplitRatio: 0.35,
      facecamPosition: 'bottom',
      facecamMode: 'fit',
      gameplayPanX: 50,
      facecamVerticalY: null,
      gameplayVerticalY: null,
      facecamBox: camBox
    });
    expect(bottomTie?.target).toBe('gameplay');

    // Docked pair snaps to 50/50 within threshold, Alt bypasses
    const snapped = computeGamingVerticalDragUpdate({
      session: topTie!,
      deltaY: 4,
      rectHeight: 960,
      canvasHeight: 1920,
      canvasCenterY: 960,
      snapThreshold: 20,
      snappingEnabled: true,
      isAltPressed: false
    });
    expect(snapped).toEqual({
      facecamVerticalY: 50,
      gameplayVerticalY: 50,
      snappedCenterY: 960
    });

    const bypassed = computeGamingVerticalDragUpdate({
      session: topTie!,
      deltaY: 4,
      rectHeight: 960,
      canvasHeight: 1920,
      canvasCenterY: 960,
      snapThreshold: 20,
      snappingEnabled: true,
      isAltPressed: true
    });
    expect(bypassed.snappedCenterY).toBeNull();
    expect(bypassed.facecamVerticalY).toBeGreaterThan(50);

    // Single separated frame snaps its own center to 960
    const singleSession = resolveGamingVerticalDragStart({
      clientX: 270,
      clientY: 200,
      rect: baseRect,
      canvasWidth: 1080,
      canvasHeight: 1920,
      sourceWidth: 1920,
      sourceHeight: 1080,
      gamingSplitRatio: 0.35,
      facecamPosition: 'top',
      facecamMode: 'fit',
      gameplayPanX: 50,
      facecamVerticalY: 0,
      gameplayVerticalY: 100,
      facecamBox: camBox
    });
    expect(singleSession?.target).toBe('facecam');
    // facecam center starts at 303.75; moving +656.25 canvas px (328.125 DOM px) places center at 960
    const singleSnap = computeGamingVerticalDragUpdate({
      session: singleSession!,
      deltaY: 326,
      rectHeight: 960,
      canvasHeight: 1920,
      canvasCenterY: 960,
      snapThreshold: 20,
      snappingEnabled: true,
      isAltPressed: false
    });
    expect(singleSnap.snappedCenterY).toBe(960);
    expect(singleSnap.gameplayVerticalY).toBe(100);
    expect(singleSnap.facecamVerticalY).toBeCloseTo((656.25 / 705) * 100, 1);

    // Zero rectHeight returns session start safely
    expect(
      computeGamingVerticalDragUpdate({
        session: singleSession!,
        deltaY: 50,
        rectHeight: 0,
        canvasHeight: 1920,
        canvasCenterY: 960,
        snapThreshold: 20,
        snappingEnabled: true,
        isAltPressed: false
      })
    ).toEqual({
      facecamVerticalY: 0,
      gameplayVerticalY: 100,
      snappedCenterY: null
    });
  });
});
