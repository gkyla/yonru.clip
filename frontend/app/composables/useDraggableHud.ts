// useDraggableHud.ts - Viewport-clamped draggable and dockable HUD mechanics
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  watch,
  type ComputedRef,
  type Ref,
  type WatchSource
} from 'vue';
import type { SplitFramingHudPosition } from '../types/clipper';

export const HUD_VIEWPORT_MARGIN = 8;
export const HUD_DRAG_THRESHOLD_PX = 3;
export const HUD_DEFAULT_FLOATING_WIDTH = 312;
export const HUD_MIN_FLOATING_WIDTH = 268;
export const HUD_MAX_FLOATING_WIDTH = 356;
export const HUD_KEYBOARD_STEP_PX = 16;
export const HUD_KEYBOARD_SHIFT_STEP_PX = 48;

export function getArrowKeyDelta(
  key: string,
  step: number
): { dx: number; dy: number } | null {
  switch (key) {
    case 'ArrowLeft':
      return { dx: -step, dy: 0 };
    case 'ArrowRight':
      return { dx: step, dy: 0 };
    case 'ArrowUp':
      return { dx: 0, dy: -step };
    case 'ArrowDown':
      return { dx: 0, dy: step };
    default:
      return null;
  }
}

export interface UseDraggableHudOptions {
  hudRef: Ref<HTMLElement | null>;
  dragHandleRef: Ref<HTMLElement | null>;
  position: ComputedRef<SplitFramingHudPosition | null>;
  setPosition: (position: SplitFramingHudPosition | null) => void;
  resetPosition: () => void;
  reclampTriggers?: ReadonlyArray<WatchSource<unknown>>;
}

export function useDraggableHud(options: UseDraggableHudOptions) {
  const {
    hudRef,
    dragHandleRef,
    position,
    setPosition,
    resetPosition,
    reclampTriggers = []
  } = options;

  const isDraggingHud = ref(false);
  const isHudFloating = computed<boolean>(() => position.value !== null);
  const hudFloatingStyle = computed(() =>
    position.value
      ? {
          left: `${position.value.x}px`,
          top: `${position.value.y}px`,
          width: `${position.value.width}px`
        }
      : undefined
  );

  let isPointerDragTracking = false;
  let activePointerId: number | null = null;
  let dragStartClientX = 0;
  let dragStartClientY = 0;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragWidth = HUD_DEFAULT_FLOATING_WIDTH;
  let dragHeight = 0;
  let hasBodyDragStyles = false;

  function getViewportBounds(): { width: number; height: number } {
    if (typeof window === 'undefined') {
      return { width: 1280, height: 720 };
    }
    return {
      width: window.innerWidth > 0 ? window.innerWidth : 1280,
      height: window.innerHeight > 0 ? window.innerHeight : 720
    };
  }

  function resolveFloatingWidth(measuredWidth: number): number {
    const viewport = getViewportBounds();
    const maxAllowed = Math.max(200, viewport.width - HUD_VIEWPORT_MARGIN * 2);
    const baseWidth =
      measuredWidth > 0
        ? Math.max(
            HUD_MIN_FLOATING_WIDTH,
            Math.min(HUD_MAX_FLOATING_WIDTH, Math.round(measuredWidth))
          )
        : HUD_DEFAULT_FLOATING_WIDTH;
    return Math.min(baseWidth, maxAllowed);
  }

  function clampHudPosition(
    x: number,
    y: number,
    width: number,
    height: number
  ): { x: number; y: number } {
    const viewport = getViewportBounds();
    const maxViewportW = Math.max(0, viewport.width - HUD_VIEWPORT_MARGIN * 2);
    const maxViewportH = Math.max(0, viewport.height - HUD_VIEWPORT_MARGIN * 2);
    const effectiveW = Math.min(
      width > 0 ? width : HUD_DEFAULT_FLOATING_WIDTH,
      maxViewportW
    );
    const effectiveH = height > 0 ? Math.min(height, maxViewportH) : 0;

    const minX = HUD_VIEWPORT_MARGIN;
    const maxX = Math.max(
      minX,
      viewport.width - effectiveW - HUD_VIEWPORT_MARGIN
    );
    const minY = HUD_VIEWPORT_MARGIN;
    const maxY = Math.max(
      minY,
      viewport.height - effectiveH - HUD_VIEWPORT_MARGIN
    );

    return {
      x: Math.round(Math.max(minX, Math.min(maxX, x))),
      y: Math.round(Math.max(minY, Math.min(maxY, y)))
    };
  }

  function getHudGeometrySnapshot(): SplitFramingHudPosition & {
    height: number;
  } {
    const rect = hudRef.value?.getBoundingClientRect();
    const current = position.value;
    return {
      x: current?.x ?? rect?.left ?? 0,
      y: current?.y ?? rect?.top ?? 0,
      width: current?.width ?? resolveFloatingWidth(rect?.width ?? 0),
      height: rect?.height ?? 0
    };
  }

  function clampFloatingPositionToViewport(): void {
    const current = position.value;
    if (!current) return;
    const snapshot = getHudGeometrySnapshot();
    const resolvedWidth = resolveFloatingWidth(current.width);
    const clamped = clampHudPosition(
      current.x,
      current.y,
      resolvedWidth,
      snapshot.height
    );
    if (
      clamped.x !== current.x ||
      clamped.y !== current.y ||
      resolvedWidth !== current.width
    ) {
      setPosition({
        x: clamped.x,
        y: clamped.y,
        width: resolvedWidth
      });
    }
  }

  function onHudPointerMove(e: PointerEvent): void {
    if (!isPointerDragTracking) return;
    if (
      activePointerId !== null &&
      typeof e.pointerId === 'number' &&
      e.pointerId !== activePointerId
    ) {
      return;
    }

    const dx = e.clientX - dragStartClientX;
    const dy = e.clientY - dragStartClientY;
    if (!isDraggingHud.value) {
      if (Math.hypot(dx, dy) < HUD_DRAG_THRESHOLD_PX) {
        return;
      }
      isDraggingHud.value = true;
      if (typeof document !== 'undefined') {
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'grabbing';
        hasBodyDragStyles = true;
      }
    }

    const rect = hudRef.value?.getBoundingClientRect();
    const liveHeight = rect && rect.height > 0 ? rect.height : dragHeight;
    const clamped = clampHudPosition(
      dragStartX + dx,
      dragStartY + dy,
      dragWidth,
      liveHeight
    );
    setPosition({
      x: clamped.x,
      y: clamped.y,
      width: dragWidth
    });
  }

  function onHudPointerEnd(e: PointerEvent): void {
    if (!isPointerDragTracking) return;
    if (
      activePointerId !== null &&
      typeof e.pointerId === 'number' &&
      e.pointerId !== activePointerId
    ) {
      return;
    }
    stopHudDrag();
  }

  function stopHudDrag(): void {
    isPointerDragTracking = false;
    activePointerId = null;
    isDraggingHud.value = false;
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointermove', onHudPointerMove);
      window.removeEventListener('pointerup', onHudPointerEnd);
      window.removeEventListener('pointercancel', onHudPointerEnd);
      window.removeEventListener('blur', stopHudDrag);
    }
    if (hasBodyDragStyles && typeof document !== 'undefined') {
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    }
    hasBodyDragStyles = false;
  }

  function startHudDrag(e: PointerEvent): void {
    if (
      typeof e.button === 'number' &&
      e.button !== 0 &&
      (e.pointerType === 'mouse' || !e.pointerType)
    ) {
      return;
    }
    stopHudDrag();
    e.preventDefault();
    e.stopPropagation();

    const snapshot = getHudGeometrySnapshot();
    isPointerDragTracking = true;
    activePointerId = typeof e.pointerId === 'number' ? e.pointerId : null;
    dragStartClientX = e.clientX;
    dragStartClientY = e.clientY;
    dragStartX = snapshot.x;
    dragStartY = snapshot.y;
    dragWidth = snapshot.width;
    dragHeight = snapshot.height;

    if (typeof window !== 'undefined') {
      window.addEventListener('pointermove', onHudPointerMove);
      window.addEventListener('pointerup', onHudPointerEnd);
      window.addEventListener('pointercancel', onHudPointerEnd);
      window.addEventListener('blur', stopHudDrag);
    }
  }

  function resetHudPosition(): void {
    stopHudDrag();
    resetPosition();
  }

  async function restoreHandleFocus(): Promise<void> {
    await nextTick();
    dragHandleRef.value?.focus();
  }

  async function onHandleKeydown(e: KeyboardEvent): Promise<void> {
    if (e.key === 'Enter' || e.key === ' ' || e.code === 'Space') {
      e.preventDefault();
      e.stopPropagation();
      if (isHudFloating.value) {
        resetHudPosition();
      } else {
        const snapshot = getHudGeometrySnapshot();
        const clamped = clampHudPosition(
          snapshot.x,
          snapshot.y,
          snapshot.width,
          snapshot.height
        );
        setPosition({
          x: clamped.x,
          y: clamped.y,
          width: snapshot.width
        });
      }
      await restoreHandleFocus();
      return;
    }

    if (e.key === '0' || e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      const wasFloating = isHudFloating.value;
      resetHudPosition();
      if (wasFloating) {
        await restoreHandleFocus();
      }
      return;
    }

    const step = e.shiftKey ? HUD_KEYBOARD_SHIFT_STEP_PX : HUD_KEYBOARD_STEP_PX;
    const delta = getArrowKeyDelta(e.key, step);
    if (!delta) return;

    e.preventDefault();
    e.stopPropagation();

    const wasFloating = isHudFloating.value;
    const snapshot = getHudGeometrySnapshot();
    const clamped = clampHudPosition(
      snapshot.x + delta.dx,
      snapshot.y + delta.dy,
      snapshot.width,
      snapshot.height
    );
    setPosition({
      x: clamped.x,
      y: clamped.y,
      width: snapshot.width
    });

    if (!wasFloating) {
      await restoreHandleFocus();
    }
  }

  if (reclampTriggers.length > 0) {
    watch(reclampTriggers, () => {
      if (isHudFloating.value) {
        void nextTick(clampFloatingPositionToViewport);
      }
    });
  }

  onMounted(() => {
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', clampFloatingPositionToViewport);
    }
    if (isHudFloating.value) {
      void nextTick(clampFloatingPositionToViewport);
    }
  });

  onUnmounted(() => {
    stopHudDrag();
    if (typeof window !== 'undefined') {
      window.removeEventListener('resize', clampFloatingPositionToViewport);
    }
  });

  return {
    isHudFloating,
    isDraggingHud,
    hudFloatingStyle,
    startHudDrag,
    resetHudPosition,
    onHandleKeydown
  };
}
