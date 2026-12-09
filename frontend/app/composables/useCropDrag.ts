// useCropDrag.ts - Encapsulates crop dragging and bounds calculation logic
import { ref } from 'vue';
import { useClipperState } from './useClipperState';
import { clampSplitOffset } from './useSplitFramingMode';
import { calculateCropPercent } from '../utils/cropHelpers';
import {
  isSplitFramingAtTimelineTime,
  resolveSplitPointerHalf
} from '../utils/timelineHelpers';

const DRAG_OFFSET_SENSITIVITY = 0.35;

export const useCropDrag = (
  previewScale: { value: number },
  maxOffset: { value: number },
  hasActiveOverlayItems: { value: boolean },
  container?: { value: HTMLElement | null }
) => {
  const state = useClipperState();
  const isDragging = ref(false);
  const dragStartX = ref(0);
  const dragStartPercent = ref(50);
  const dragStartY = ref(0);
  const dragStartOffsetX = ref(0);
  const dragStartOffsetY = ref(0);
  const dragTargetHalf = ref<'single' | 'top' | 'bottom'>('single');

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

  function beginPointerDrag(clientX: number, clientY: number) {
    if (state.videoLayout?.value === 'landscape') return;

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

  function applyPointerDrag(clientX: number, clientY: number) {
    if (!isDragging.value) return;
    const dx = clientX - dragStartX.value;
    const dy = clientY - dragStartY.value;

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
    beginPointerDrag(e.clientX, e.clientY);
  }

  function onDrag(e: MouseEvent) {
    applyPointerDrag(e.clientX, e.clientY);
  }

  function stopDrag() {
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
