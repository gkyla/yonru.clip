// useCropDrag.ts - Encapsulates crop dragging and bounds calculation logic
import { ref } from 'vue';
import { clampGamingSplitRatio } from '@yonru/remotion';
import { useClipperState } from './useClipperState';
import { resolveActiveFacecamBox } from './useFacecamRegionMode';
import { clampSplitOffset } from './useSplitFramingMode';
import {
  CANVAS_CENTER_Y,
  CANVAS_HEIGHT,
  CANVAS_WIDTH,
  SNAP_THRESHOLD,
  useSnappingGuides
} from './useSnappingGuides';
import { calculateCropPercent } from '../utils/cropHelpers';
import {
  computeGamingVerticalDragUpdate,
  resolveGamingVerticalDragStart,
  type GamingVerticalDragTarget
} from '../utils/gamingVerticalDrag';
import {
  isSplitFramingAtTimelineTime,
  resolveSplitPointerHalf
} from '../utils/timelineHelpers';

const DRAG_OFFSET_SENSITIVITY = 0.35;

export const useCropDrag = (
  previewScale: { value: number },
  maxOffset: { value: number },
  hasActiveOverlayItems: { value: boolean },
  container?: { value: HTMLElement | null },
  sourceDimensions?: { width: { value: number }; height: { value: number } }
) => {
  const state = useClipperState();
  const snapping = useSnappingGuides();
  const isDragging = ref(false);
  const dragStartX = ref(0);
  const dragStartPercent = ref(50);
  const dragStartY = ref(0);
  const dragStartOffsetX = ref(0);
  const dragStartOffsetY = ref(0);
  const dragStartGameplayPanX = ref(50);
  const gamingVerticalSession = ref<GamingVerticalDragTarget | null>(null);
  const dragTargetHalf = ref<
    | 'single'
    | 'top'
    | 'bottom'
    | 'gameplay'
    | 'gaming_facecam'
    | 'gaming_gameplay'
  >('single');

  function getActiveMode(): 'single' | 'split' {
    if (!state.cropMap.value || state.cropMap.value.length === 0)
      return 'single';
    const coverActive = Boolean(
      state.coverEnabled?.value ?? state.thumbnailEnabled?.value ?? false
    );
    const coverDur = Math.max(
      0,
      Number(state.coverDuration?.value ?? state.thumbnailDuration?.value) || 0
    );
    const isSplit = isSplitFramingAtTimelineTime(
      state.cropMap.value,
      state.currentTime.value,
      coverActive,
      coverDur,
      state.timelineTracks?.value ?? []
    );
    return isSplit ? 'split' : 'single';
  }

  function canDragInFaceTracking(half: 'single' | 'top' | 'bottom'): boolean {
    if (!state.splitFramingMode?.value) return false;
    if (getActiveMode() !== 'split') return false;
    return half === 'top' || half === 'bottom';
  }

  function determineTargetHalf(clientY: number): 'single' | 'top' | 'bottom' {
    if (getActiveMode() !== 'split' || !container?.value) return 'single';
    return resolveSplitPointerHalf(container.value, clientY);
  }

  function isPointerInGamingGameplayPane(clientY: number): boolean {
    if (!container?.value) return false;
    const rect = container.value.getBoundingClientRect();
    if (rect.height <= 0) return false;
    const splitRatio = clampGamingSplitRatio(state.gamingSplitRatio?.value);
    const facecamPosition = state.facecamPosition?.value || 'top';
    if (facecamPosition === 'bottom') {
      return clientY <= rect.top + rect.height * (1 - splitRatio);
    }
    return clientY >= rect.top + rect.height * splitRatio;
  }

  function beginPointerDrag(clientX: number, clientY: number) {
    if (state.videoLayout?.value === 'landscape') return;

    if (state.videoLayout?.value === 'gaming_split') {
      const isGamingLayoutFraming =
        Boolean(state.gamingFramingMode?.value) &&
        (state.gamingFramingView?.value ?? 'layout') === 'layout' &&
        !state.facecamRegionEditMode?.value;
      if (!isGamingLayoutFraming) return;

      const activeFacecamBox = resolveActiveFacecamBox({
        gamingFramingMode: state.gamingFramingMode?.value,
        facecamRegionDraft: state.facecamRegionDraft?.value,
        facecamBox: state.facecamBox?.value,
        sourceFacecamBox: state.sourceFacecamBox?.value
      });

      if ((state.gameplayMode?.value || 'fill') === 'fit') {
        if (!container?.value) return;
        const rect = container.value.getBoundingClientRect();
        const session = resolveGamingVerticalDragStart({
          clientX,
          clientY,
          rect,
          canvasWidth: CANVAS_WIDTH,
          canvasHeight: CANVAS_HEIGHT,
          sourceWidth: sourceDimensions?.width.value || 1920,
          sourceHeight: sourceDimensions?.height.value || 1080,
          gamingSplitRatio: state.gamingSplitRatio?.value,
          facecamPosition: state.facecamPosition?.value,
          facecamMode: state.facecamMode?.value,
          gameplayPanX: state.gameplayPanX?.value,
          facecamVerticalY: state.facecamVerticalY?.value,
          gameplayVerticalY: state.gameplayVerticalY?.value,
          facecamBox: activeFacecamBox
        });
        if (!session) return;

        isDragging.value = true;
        dragStartX.value = clientX;
        dragStartY.value = clientY;
        gamingVerticalSession.value = session;
        dragTargetHalf.value =
          session.target === 'facecam' ? 'gaming_facecam' : 'gaming_gameplay';
        return;
      }

      if (!isPointerInGamingGameplayPane(clientY)) return;

      isDragging.value = true;
      dragStartX.value = clientX;
      dragStartY.value = clientY;
      dragStartGameplayPanX.value = state.gameplayPanX?.value ?? 50;
      dragTargetHalf.value = 'gameplay';
      return;
    }

    const isSplitFaceFraming =
      state.cropMode.value === 'face_tracking' &&
      Boolean(state.splitFramingMode?.value);

    // Outside Split Framing Mode, yield to active timeline overlay selection
    if (!isSplitFaceFraming) {
      const selectedType = state.selectedTimelineItem.value?.type;
      if (
        (selectedType === 'text' || selectedType === 'image') &&
        hasActiveOverlayItems.value
      ) {
        return;
      }
    }

    const targetHalf = determineTargetHalf(clientY);
    if (state.cropMode.value === 'face_tracking') {
      if (!canDragInFaceTracking(targetHalf)) return;
    }

    isDragging.value = true;
    dragStartX.value = clientX;
    dragStartY.value = clientY;
    dragTargetHalf.value = targetHalf;

    if (state.cropMode.value === 'face_tracking') {
      if (dragTargetHalf.value === 'top') {
        dragStartOffsetX.value = state.splitOffsetXTop?.value ?? 0;
        dragStartOffsetY.value = state.splitOffsetYTop?.value ?? 0;
      } else if (dragTargetHalf.value === 'bottom') {
        dragStartOffsetX.value = state.splitOffsetXBottom?.value ?? 0;
        dragStartOffsetY.value = state.splitOffsetYBottom?.value ?? 0;
      }
      return;
    }

    if (dragTargetHalf.value === 'top') {
      dragStartPercent.value = state.cropPercentXTop.value ?? 50;
    } else if (dragTargetHalf.value === 'bottom') {
      dragStartPercent.value = state.cropPercentXBottom.value ?? 50;
    } else {
      dragStartPercent.value = state.cropPercentX.value ?? 50;
    }
  }

  function applyPointerDrag(
    clientX: number,
    clientY: number,
    isAltPressed = false
  ) {
    if (!isDragging.value) return;
    const dx = clientX - dragStartX.value;
    const dy = clientY - dragStartY.value;

    if (
      dragTargetHalf.value === 'gaming_facecam' ||
      dragTargetHalf.value === 'gaming_gameplay'
    ) {
      const session = gamingVerticalSession.value;
      const rectHeight = container?.value?.getBoundingClientRect().height || 0;
      if (!session || rectHeight <= 0) return;

      const update = computeGamingVerticalDragUpdate({
        session,
        deltaY: dy,
        rectHeight,
        canvasHeight: CANVAS_HEIGHT,
        canvasCenterY: CANVAS_CENTER_Y,
        snapThreshold: SNAP_THRESHOLD,
        snappingEnabled: snapping.isSnappingEnabled.value,
        isAltPressed
      });

      if (update.snappedCenterY !== null) {
        snapping.setHorizontalGuide(update.snappedCenterY, 'frame_center');
      } else {
        snapping.clearGuides();
      }

      if (state.facecamVerticalY) {
        state.facecamVerticalY.value = update.facecamVerticalY;
      }
      if (state.gameplayVerticalY) {
        state.gameplayVerticalY.value = update.gameplayVerticalY;
      }
      return;
    }

    if (dragTargetHalf.value === 'gameplay') {
      const containerWidth =
        container?.value?.getBoundingClientRect().width || 300;
      const deltaPercent = (-dx / containerWidth) * 100;
      const next = Math.max(
        0,
        Math.min(100, Math.round(dragStartGameplayPanX.value + deltaPercent))
      );
      if (state.gameplayPanX) {
        state.gameplayPanX.value = next;
      }
      return;
    }

    if (state.cropMode.value === 'face_tracking') {
      const newOffsetX = clampSplitOffset(
        dragStartOffsetX.value + dx * DRAG_OFFSET_SENSITIVITY
      );
      const newOffsetY = clampSplitOffset(
        dragStartOffsetY.value + dy * DRAG_OFFSET_SENSITIVITY
      );

      if (dragTargetHalf.value === 'top' || dragTargetHalf.value === 'bottom') {
        state.setSplitOffset?.(dragTargetHalf.value, 'x', newOffsetX);
        state.setSplitOffset?.(dragTargetHalf.value, 'y', newOffsetY);
      }
      return;
    }

    if (state.cropMode.value === 'manual' && maxOffset.value !== 0) {
      const newPercent = calculateCropPercent(
        dx,
        dragStartPercent.value,
        previewScale.value,
        maxOffset.value
      );
      if (dragTargetHalf.value === 'top') {
        state.cropPercentXTop.value = newPercent;
      } else if (dragTargetHalf.value === 'bottom') {
        state.cropPercentXBottom.value = newPercent;
      } else {
        state.cropPercentX.value = newPercent;
      }
    }
  }

  function startDrag(e: MouseEvent) {
    if (typeof e.button === 'number' && e.button !== 0) return;
    beginPointerDrag(e.clientX, e.clientY);
  }

  function onDrag(e: MouseEvent) {
    applyPointerDrag(e.clientX, e.clientY, Boolean(e.altKey));
  }

  function stopDrag() {
    if (
      dragTargetHalf.value === 'gaming_facecam' ||
      dragTargetHalf.value === 'gaming_gameplay'
    ) {
      snapping.clearGuides();
    }
    gamingVerticalSession.value = null;
    isDragging.value = false;
  }

  function startDragTouch(e: TouchEvent) {
    const touch = e.touches[0];
    if (!touch) return;
    beginPointerDrag(touch.clientX, touch.clientY);
  }

  function onDragTouch(e: TouchEvent) {
    if (!isDragging.value) return;
    const touch = e.touches[0];
    if (!touch) return;
    applyPointerDrag(touch.clientX, touch.clientY);
  }

  return {
    isDragging,
    startDrag,
    onDrag,
    stopDrag,
    startDragTouch,
    onDragTouch
  };
};
