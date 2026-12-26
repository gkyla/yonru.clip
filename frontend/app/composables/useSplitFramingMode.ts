// useSplitFramingMode.ts - Orchestrates on-canvas Split Framing Mode state, zoom/pan controls, and safe auto-exit lifecycle
import { computed, markRaw, watch } from 'vue';
import {
  findNearestSplitTimelineJumpTime,
  hasSplitFramingInCropMap,
  isSplitFramingAtTimelineTime
} from '../utils/timelineHelpers';
import type {
  CropMapPoint,
  SplitFramingHalf,
  SplitFramingHudPosition,
  SplitFramingSnapshot,
  SplitFramingTarget,
  TimelineTrack,
  TimelineTrackItem,
  VideoLayoutMode
} from '../types/clipper';

export const SPLIT_ZOOM_MIN = 1.0;
export const SPLIT_ZOOM_MAX = 2.5;
export const SPLIT_ZOOM_WHEEL_STEP = 0.05;
export const SPLIT_ZOOM_EPSILON = 0.005;
const OFFSET_MIN = -50;
const OFFSET_MAX = 50;

export function roundSplitZoom(value: number): number {
  const numeric = Number.isFinite(value) ? value : SPLIT_ZOOM_MIN;
  const clamped = Math.max(SPLIT_ZOOM_MIN, Math.min(SPLIT_ZOOM_MAX, numeric));
  return Math.round(clamped * 100) / 100;
}

export function clampSplitOffset(value: number): number {
  const numeric = Number.isFinite(value) ? value : 0;
  return Math.max(OFFSET_MIN, Math.min(OFFSET_MAX, Math.round(numeric)));
}

export function areSplitZoomsEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= SPLIT_ZOOM_EPSILON;
}

export function isDefaultSplitZoom(zoom: number): boolean {
  return areSplitZoomsEqual(zoom, SPLIT_ZOOM_MIN);
}

export interface SplitFramingModeOptions {
  bindAutoExitWatchers?: boolean;
}

export const useSplitFramingMode = (options: SplitFramingModeOptions = {}) => {
  const splitFramingMode = useState<boolean>('splitFramingMode', () => false);
  const splitFramingTarget = useState<SplitFramingTarget>(
    'splitFramingTarget',
    () => 'both'
  );
  const splitFramingSnapshot = useState<SplitFramingSnapshot | null>(
    'splitFramingSnapshot',
    () => null
  );
  const splitFramingHudPosition = useState<SplitFramingHudPosition | null>(
    'splitFramingHudPosition',
    () => null
  );

  const videoLayout = useState<VideoLayoutMode>(
    'videoLayout',
    () => 'vertical'
  );
  const cropMode = useState<string>('cropMode', () => 'face_tracking');
  const cropMap = useState<CropMapPoint[]>('cropMap', () => markRaw([]));
  const timelineTracks = useState<TimelineTrack[]>('timelineTracks', () => []);
  const selectedTimelineItem = useState<TimelineTrackItem | null>(
    'selectedTimelineItem',
    () => null
  );
  const isPlaying = useState<boolean>('isPlaying', () => false);
  const currentTime = useState<number>('currentTime', () => 0);
  const coverEnabled = useState<boolean>('coverEnabled', () => false);
  const coverDuration = useState<number>('coverDuration', () => 1.0);
  const coverEditMode = useState<boolean>('coverEditMode', () => false);
  const clipId = useState<string | null>('clipId', () => null);
  const folderName = useState<string | null>('folderName', () => null);
  const isSwitchingClip = useState<boolean>('isSwitchingClip', () => false);
  const renderStatus = useState<string>('renderStatus', () => 'idle');
  const outputUrl = useState<string | null>('outputUrl', () => null);

  const splitZoomTop = useState<number>('splitZoomTop', () => SPLIT_ZOOM_MIN);
  const splitZoomBottom = useState<number>(
    'splitZoomBottom',
    () => SPLIT_ZOOM_MIN
  );
  const splitOffsetXTop = useState<number>('splitOffsetXTop', () => 0);
  const splitOffsetYTop = useState<number>('splitOffsetYTop', () => 0);
  const splitOffsetXBottom = useState<number>('splitOffsetXBottom', () => 0);
  const splitOffsetYBottom = useState<number>('splitOffsetYBottom', () => 0);

  function getHalfRefs(half: SplitFramingHalf) {
    return half === 'top'
      ? {
          zoom: splitZoomTop,
          offsetX: splitOffsetXTop,
          offsetY: splitOffsetYTop
        }
      : {
          zoom: splitZoomBottom,
          offsetX: splitOffsetXBottom,
          offsetY: splitOffsetYBottom
        };
  }

  function resolveTargetHalves(target: SplitFramingTarget): SplitFramingHalf[] {
    return target === 'both' ? ['top', 'bottom'] : [target];
  }

  const isSplitZoomMixed = computed<boolean>(
    () =>
      !areSplitZoomsEqual(
        splitZoomTop.value ?? SPLIT_ZOOM_MIN,
        splitZoomBottom.value ?? SPLIT_ZOOM_MIN
      )
  );

  const activeSplitZoomValue = computed<number | null>(() => {
    if (splitFramingTarget.value === 'both') {
      return isSplitZoomMixed.value
        ? null
        : roundSplitZoom(splitZoomTop.value ?? SPLIT_ZOOM_MIN);
    }
    const halfRefs = getHalfRefs(splitFramingTarget.value);
    return roundSplitZoom(halfRefs.zoom.value ?? SPLIT_ZOOM_MIN);
  });

  function isHalfOffsetAdjusted(half: SplitFramingHalf): boolean {
    const halfRefs = getHalfRefs(half);
    const zoom = roundSplitZoom(halfRefs.zoom.value ?? SPLIT_ZOOM_MIN);
    return (
      clampSplitOffset(halfRefs.offsetX.value ?? 0) !== 0 ||
      (!isDefaultSplitZoom(zoom) &&
        clampSplitOffset(halfRefs.offsetY.value ?? 0) !== 0)
    );
  }

  function isHalfAtDefault(half: SplitFramingHalf): boolean {
    const zoom = roundSplitZoom(getHalfRefs(half).zoom.value ?? SPLIT_ZOOM_MIN);
    return isDefaultSplitZoom(zoom) && !isHalfOffsetAdjusted(half);
  }

  const hasSplitOffsetAdjustment = computed<boolean>(
    () => isHalfOffsetAdjusted('top') || isHalfOffsetAdjusted('bottom')
  );

  const hasCustomSplitFraming = computed<boolean>(
    () => !isHalfAtDefault('top') || !isHalfAtDefault('bottom')
  );

  const isSplitTargetAtDefault = computed<boolean>(() =>
    resolveTargetHalves(splitFramingTarget.value).every(isHalfAtDefault)
  );

  function canEnterSplitFraming(): boolean {
    if (videoLayout.value !== 'vertical') return false;
    if (cropMode.value !== 'face_tracking') return false;
    if (isSwitchingClip.value) return false;
    if (renderStatus.value === 'rendering' || Boolean(outputUrl.value)) {
      return false;
    }
    return hasSplitFramingInCropMap(cropMap.value);
  }

  function jumpToSplitFrame(): boolean {
    if (!cropMap.value || cropMap.value.length === 0) return false;
    const targetTime = findNearestSplitTimelineJumpTime(
      cropMap.value,
      currentTime.value ?? 0,
      Boolean(coverEnabled.value),
      Number(coverDuration.value) || 0,
      timelineTracks.value ?? []
    );
    if (targetTime === null) return false;
    currentTime.value = Math.max(0, targetTime);
    return true;
  }

  function captureSnapshot(): SplitFramingSnapshot {
    return {
      splitZoomTop: roundSplitZoom(splitZoomTop.value ?? SPLIT_ZOOM_MIN),
      splitZoomBottom: roundSplitZoom(splitZoomBottom.value ?? SPLIT_ZOOM_MIN),
      splitOffsetXTop: clampSplitOffset(splitOffsetXTop.value ?? 0),
      splitOffsetYTop: clampSplitOffset(splitOffsetYTop.value ?? 0),
      splitOffsetXBottom: clampSplitOffset(splitOffsetXBottom.value ?? 0),
      splitOffsetYBottom: clampSplitOffset(splitOffsetYBottom.value ?? 0)
    };
  }

  function enterSplitFramingMode(): boolean {
    if (!canEnterSplitFraming()) return false;

    coverEditMode.value = false;
    isPlaying.value = false;
    selectedTimelineItem.value = null;
    splitFramingSnapshot.value = captureSnapshot();

    const coverActive = Boolean(coverEnabled.value);
    const coverOffset = Math.max(0, Number(coverDuration.value) || 0);
    const isOnSplit = isSplitFramingAtTimelineTime(
      cropMap.value,
      currentTime.value ?? 0,
      coverActive,
      coverOffset,
      timelineTracks.value ?? []
    );

    if (!isOnSplit) {
      jumpToSplitFrame();
    }

    splitFramingTarget.value = isSplitZoomMixed.value ? 'top' : 'both';
    splitFramingMode.value = true;
    return true;
  }

  function exitSplitFramingMode(): void {
    splitFramingMode.value = false;
    splitFramingSnapshot.value = null;
  }

  function cancelSplitFramingMode(): void {
    const snap = splitFramingSnapshot.value;
    if (snap) {
      splitZoomTop.value = snap.splitZoomTop;
      splitZoomBottom.value = snap.splitZoomBottom;
      splitOffsetXTop.value = snap.splitOffsetXTop;
      splitOffsetYTop.value = snap.splitOffsetYTop;
      splitOffsetXBottom.value = snap.splitOffsetXBottom;
      splitOffsetYBottom.value = snap.splitOffsetYBottom;
    }
    exitSplitFramingMode();
  }

  function setSplitFramingTarget(target: SplitFramingTarget): void {
    splitFramingTarget.value = target;
  }

  function applySplitZoom(
    zoom: number,
    explicitTarget?: SplitFramingTarget
  ): void {
    const clampedZoom = roundSplitZoom(zoom);
    const target = explicitTarget ?? splitFramingTarget.value;
    for (const half of resolveTargetHalves(target)) {
      const halfRefs = getHalfRefs(half);
      halfRefs.zoom.value = clampedZoom;
      if (isDefaultSplitZoom(clampedZoom)) {
        halfRefs.offsetY.value = 0;
      }
    }
  }

  function adjustSplitZoomByWheel(
    deltaY: number,
    hoveredHalf: SplitFramingHalf
  ): void {
    if (!Number.isFinite(deltaY) || deltaY === 0) return;
    const step = deltaY < 0 ? SPLIT_ZOOM_WHEEL_STEP : -SPLIT_ZOOM_WHEEL_STEP;

    if (splitFramingTarget.value === 'both') {
      const baseZoom = getHalfRefs(hoveredHalf).zoom.value ?? SPLIT_ZOOM_MIN;
      applySplitZoom(baseZoom + step, 'both');
      return;
    }

    splitFramingTarget.value = hoveredHalf;
    const currentZoom = getHalfRefs(hoveredHalf).zoom.value ?? SPLIT_ZOOM_MIN;
    applySplitZoom(currentZoom + step, hoveredHalf);
  }

  function setSplitOffset(
    half: SplitFramingHalf,
    axis: 'x' | 'y',
    value: number
  ): void {
    const halfRefs = getHalfRefs(half);
    if (axis === 'x') {
      halfRefs.offsetX.value = clampSplitOffset(value);
      return;
    }

    if (isDefaultSplitZoom(roundSplitZoom(halfRefs.zoom.value))) {
      halfRefs.offsetY.value = 0;
      return;
    }
    halfRefs.offsetY.value = clampSplitOffset(value);
  }

  function nudgeSplitOffset(
    dx: number,
    dy: number,
    explicitHalf?: SplitFramingHalf
  ): void {
    const halves = explicitHalf
      ? [explicitHalf]
      : resolveTargetHalves(splitFramingTarget.value);

    for (const half of halves) {
      const halfRefs = getHalfRefs(half);
      if (dx !== 0) {
        setSplitOffset(half, 'x', (halfRefs.offsetX.value ?? 0) + dx);
      }
      if (dy !== 0) {
        setSplitOffset(half, 'y', (halfRefs.offsetY.value ?? 0) + dy);
      }
    }
  }

  function resetSplitFraming(scope: 'target' | 'all' = 'all'): void {
    const halves: SplitFramingHalf[] =
      scope === 'all'
        ? ['top', 'bottom']
        : resolveTargetHalves(splitFramingTarget.value);

    for (const half of halves) {
      const halfRefs = getHalfRefs(half);
      halfRefs.zoom.value = SPLIT_ZOOM_MIN;
      halfRefs.offsetX.value = 0;
      halfRefs.offsetY.value = 0;
    }
  }

  function setSplitFramingHudPosition(
    position: SplitFramingHudPosition | null
  ): void {
    splitFramingHudPosition.value = position
      ? {
          x: Math.round(position.x),
          y: Math.round(position.y),
          width: Math.round(position.width)
        }
      : null;
  }

  function resetSplitFramingHudPosition(): void {
    splitFramingHudPosition.value = null;
  }

  if (options.bindAutoExitWatchers) {
    watch(
      [
        videoLayout,
        cropMode,
        cropMap,
        coverEditMode,
        renderStatus,
        outputUrl,
        isSwitchingClip
      ],
      () => {
        if (!splitFramingMode.value) return;
        const shouldExit =
          videoLayout.value !== 'vertical' ||
          cropMode.value !== 'face_tracking' ||
          !hasSplitFramingInCropMap(cropMap.value) ||
          coverEditMode.value ||
          isSwitchingClip.value ||
          renderStatus.value === 'rendering' ||
          Boolean(outputUrl.value);
        if (shouldExit) {
          exitSplitFramingMode();
        }
      },
      { flush: 'sync' }
    );

    watch(
      [clipId, folderName],
      ([nextClipId, nextFolder], [prevClipId, prevFolder]) => {
        if (
          splitFramingMode.value &&
          (nextClipId !== prevClipId || nextFolder !== prevFolder)
        ) {
          exitSplitFramingMode();
        }
      },
      { flush: 'sync' }
    );
  }

  return {
    splitFramingMode,
    splitFramingTarget,
    splitFramingHudPosition,
    isSplitZoomMixed,
    activeSplitZoomValue,
    hasSplitOffsetAdjustment,
    hasCustomSplitFraming,
    isSplitTargetAtDefault,
    jumpToSplitFrame,
    enterSplitFramingMode,
    exitSplitFramingMode,
    cancelSplitFramingMode,
    setSplitFramingTarget,
    applySplitZoom,
    adjustSplitZoomByWheel,
    setSplitOffset,
    nudgeSplitOffset,
    resetSplitFraming,
    setSplitFramingHudPosition,
    resetSplitFramingHudPosition
  };
};
