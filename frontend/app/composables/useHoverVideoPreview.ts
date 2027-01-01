import {
  onScopeDispose,
  ref,
  toValue,
  watch,
  type MaybeRefOrGetter,
  type Ref
} from 'vue';
import { useDocumentVisibility } from './useViewportVisibility';

export interface UseHoverVideoPreviewOptions {
  videoSrc: MaybeRefOrGetter<string | null | undefined>;
  disabled?: MaybeRefOrGetter<boolean>;
  delayMs?: number;
  segmentStart?: MaybeRefOrGetter<number | undefined>;
  segmentEnd?: MaybeRefOrGetter<number | undefined>;
}

export interface UseHoverVideoPreviewResult {
  hoverVideoRef: Ref<HTMLVideoElement | null>;
  isHoverPreviewMounted: Ref<boolean>;
  isHoverVideoReady: Ref<boolean>;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
  onCanPlay: () => void;
  onTimeUpdate: (event?: Event) => void;
  clear: () => void;
}

const DEFAULT_HOVER_DELAY_MS = 150;
let activeClearPreview: (() => void) | null = null;

function prefersReducedMotion(): boolean {
  if (
    typeof window === 'undefined' ||
    typeof window.matchMedia !== 'function'
  ) {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Pauses a video element, strips its src attribute, and calls load() so
 * browsers immediately abort open HTTP Range media streams.
 */
export function releaseVideoElement(
  videoEl: HTMLVideoElement | null | undefined
): void {
  if (!videoEl) return;
  try {
    videoEl.pause?.();
    videoEl.removeAttribute?.('src');
    videoEl.load?.();
  } catch {
    // Ignore media teardown errors in DOM/test environments
  }
}

/**
 * Coordinates delayed hover-intent video playback, reduced-motion suppression,
 * single-active preview switching, and optional [segmentStart, segmentEnd] looping.
 */
export function useHoverVideoPreview(
  options: UseHoverVideoPreviewOptions
): UseHoverVideoPreviewResult {
  const delayMs = options.delayMs ?? DEFAULT_HOVER_DELAY_MS;
  const isDocumentVisible = useDocumentVisibility();

  const hoverVideoRef = ref<HTMLVideoElement | null>(null);
  const isHoverPreviewMounted = ref(false);
  const isHoverVideoReady = ref(false);
  let hoverTimer: ReturnType<typeof setTimeout> | null = null;

  function clearTimer(): void {
    if (hoverTimer !== null) {
      clearTimeout(hoverTimer);
      hoverTimer = null;
    }
  }

  function clear(): void {
    clearTimer();
    releaseVideoElement(hoverVideoRef.value);
    isHoverPreviewMounted.value = false;
    isHoverVideoReady.value = false;
    if (activeClearPreview === clear) {
      activeClearPreview = null;
    }
  }

  function onPointerEnter(): void {
    const isDisabled = toValue(options.disabled ?? false);
    const src = toValue(options.videoSrc);
    if (
      isDisabled ||
      !src ||
      !isDocumentVisible.value ||
      prefersReducedMotion()
    ) {
      return;
    }

    clearTimer();
    hoverTimer = setTimeout(() => {
      hoverTimer = null;
      const currentDisabled = toValue(options.disabled ?? false);
      const currentSrc = toValue(options.videoSrc);
      if (currentDisabled || !currentSrc || !isDocumentVisible.value) {
        return;
      }
      if (activeClearPreview && activeClearPreview !== clear) {
        activeClearPreview();
      }
      activeClearPreview = clear;
      isHoverPreviewMounted.value = true;
    }, delayMs);
  }

  function onPointerLeave(): void {
    clear();
  }

  function onCanPlay(): void {
    isHoverVideoReady.value = true;
    const videoEl = hoverVideoRef.value;
    if (!videoEl) return;

    const start = toValue(options.segmentStart);
    if (
      start !== undefined &&
      Number.isFinite(start) &&
      videoEl.currentTime < start
    ) {
      try {
        videoEl.currentTime = Math.max(0, start);
      } catch {
        // Ignore seek errors on unready test media elements
      }
    }

    try {
      const playPromise = videoEl.play?.();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {});
      }
    } catch {
      // Ignore autoplay blocks or unready test media elements
    }
  }

  function onTimeUpdate(event?: Event): void {
    const eventTarget = event?.target;
    const videoEl =
      eventTarget instanceof HTMLVideoElement
        ? eventTarget
        : hoverVideoRef.value;
    if (!videoEl) return;

    const rawStart = toValue(options.segmentStart) ?? 0;
    const start = Number.isFinite(rawStart) ? Math.max(0, rawStart) : 0;
    const end = toValue(options.segmentEnd);
    if (end === undefined || !Number.isFinite(end) || end <= start) return;

    if (videoEl.currentTime >= end) {
      try {
        videoEl.currentTime = start;
      } catch {
        // Ignore seek errors
      }
    }
  }

  watch(
    [
      () => toValue(options.disabled ?? false),
      () => toValue(options.videoSrc),
      isDocumentVisible
    ],
    ([isDisabled, src, docVisible], [, prevSrc]) => {
      if (isDisabled || !src || !docVisible || src !== prevSrc) {
        clear();
      }
    }
  );

  onScopeDispose(clear);

  return {
    hoverVideoRef,
    isHoverPreviewMounted,
    isHoverVideoReady,
    onPointerEnter,
    onPointerLeave,
    onCanPlay,
    onTimeUpdate,
    clear
  };
}
