<template>
  <!-- Stage positioned strictly over the contain-fit source video rect inside the 9:16 canvas -->
  <div
    ref="stageRef"
    data-testid="facecam-region-stage"
    class="absolute pointer-events-auto"
    :style="stageStyle"
    @mousedown.stop
    @touchstart.stop
    @wheel.stop
  >
    <!-- Outer Dark Scrim (4 rects around active box so the facecam stays fully lit) -->
    <div
      aria-hidden="true"
      class="absolute left-0 right-0 top-0 bg-black/60 pointer-events-none"
      :style="scrimTopStyle"
    ></div>
    <div
      aria-hidden="true"
      class="absolute left-0 right-0 bottom-0 bg-black/60 pointer-events-none"
      :style="scrimBottomStyle"
    ></div>
    <div
      aria-hidden="true"
      class="absolute left-0 bg-black/60 pointer-events-none"
      :style="scrimLeftStyle"
    ></div>
    <div
      aria-hidden="true"
      class="absolute right-0 bg-black/60 pointer-events-none"
      :style="scrimRightStyle"
    ></div>

    <!-- Flexible Focal Frame Drag Box -->
    <div
      data-testid="facecam-region-box"
      role="application"
      tabindex="0"
      aria-label="Facecam region selector. Drag or use arrow keys to move. Press plus or minus to resize. Hold Shift on a corner handle to preserve ratio. Press Escape to cancel."
      class="absolute border border-accent-500 touch-none select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400"
      :class="activeDragMode === 'move' ? 'cursor-grabbing' : 'cursor-grab'"
      :style="boxStyle"
      @pointerdown="startBoxDrag($event, 'move')"
      @pointermove="onBoxPointerMove"
      @pointerup="endBoxDrag"
      @pointercancel="endBoxDrag"
      @lostpointercapture="endBoxDrag"
      @keydown="onBoxKeydown"
    >
      <!-- Subtle inner dashed guide showing exact center cover-crop for the active Facecam pane -->
      <div
        v-if="paneCropGuide"
        data-testid="facecam-pane-crop-guide"
        aria-hidden="true"
        class="absolute border border-dashed border-white/75 shadow-[0_0_0_1px_rgba(9,9,11,0.65)] pointer-events-none"
        :style="paneCropGuideStyle"
      ></div>

      <!-- Focal Frame corner L-brackets -->
      <span
        aria-hidden="true"
        class="absolute -top-0.5 -left-0.5 w-3 h-3 border-t-2 border-l-2 border-accent-500 pointer-events-none"
      ></span>
      <span
        aria-hidden="true"
        class="absolute -top-0.5 -right-0.5 w-3 h-3 border-t-2 border-r-2 border-accent-500 pointer-events-none"
      ></span>
      <span
        aria-hidden="true"
        class="absolute -bottom-0.5 -left-0.5 w-3 h-3 border-b-2 border-l-2 border-accent-500 pointer-events-none"
      ></span>
      <span
        aria-hidden="true"
        class="absolute -bottom-0.5 -right-0.5 w-3 h-3 border-b-2 border-r-2 border-accent-500 pointer-events-none"
      ></span>

      <span
        data-testid="facecam-ratio-badge"
        class="absolute px-1.5 py-0.5 text-[9px] font-bold font-mono-numbers whitespace-nowrap bg-[#09090B]/90 text-accent-400 border border-accent-500/60 pointer-events-none"
        :class="draft.y >= 0.08 ? '-top-5 left-0' : 'top-1 left-1'"
      >
        {{ aspectBadgeLabel }}
      </span>

      <!-- Corner Resize Handles (freeform by default, Shift or preset locks aspect) -->
      <button
        v-for="handle in CORNER_HANDLES"
        :key="handle.id"
        type="button"
        :data-testid="`facecam-handle-${handle.id}`"
        :aria-label="`Resize facecam region from ${handle.label} corner`"
        class="absolute w-3.5 h-3.5 bg-accent-500 border border-[#09090B] touch-none select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        :class="[handle.positionClass, handle.cursorClass]"
        @pointerdown.stop="startBoxDrag($event, handle.id)"
        @pointermove.stop="onBoxPointerMove"
        @pointerup.stop="endBoxDrag"
        @pointercancel.stop="endBoxDrag"
        @lostpointercapture.stop="endBoxDrag"
      ></button>

      <!-- Edge Resize Handles (1-axis resize; switches locked presets to Free) -->
      <button
        v-for="handle in EDGE_HANDLES"
        :key="handle.id"
        type="button"
        :data-testid="`facecam-handle-${handle.id}`"
        :aria-label="`Resize facecam region from ${handle.label} edge`"
        class="absolute bg-accent-500 border border-[#09090B] touch-none select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        :class="[handle.sizeClass, handle.positionClass, handle.cursorClass]"
        @pointerdown.stop="startBoxDrag($event, handle.id)"
        @pointermove.stop="onBoxPointerMove"
        @pointerup.stop="endBoxDrag"
        @pointercancel.stop="endBoxDrag"
        @lostpointercapture.stop="endBoxDrag"
      ></button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  DEFAULT_FACECAM_BOX,
  GAMING_SPLIT_RATIO_DEFAULT
} from '@yonru/remotion';
import { useClipperState } from '../../composables/useClipperState';
import {
  computeFacecamPaneCropGuide,
  computeFacecamPixelAspect,
  formatFacecamAspectLabel,
  isFacecamEdgeHandle,
  resizeFacecamBoxByHandle,
  resolveFacecamPresetPixelAspect
} from '../../composables/useFacecamRegionMode';
import type {
  FacecamAspectPreset,
  FacecamBox,
  FacecamCornerHandle,
  FacecamDragMode,
  FacecamEdgeHandle,
  FacecamMode
} from '../../types/clipper';

interface Props {
  sourceWidth?: number;
  sourceHeight?: number;
}

const props = withDefaults(defineProps<Props>(), {
  sourceWidth: 1920,
  sourceHeight: 1080
});

const emit = defineEmits<{
  (e: 'announce', message: string): void;
  (e: 'cancel'): void;
}>();

const state = useClipperState();
const stageRef = ref<HTMLElement | null>(null);

const CORNER_HANDLES: ReadonlyArray<{
  id: FacecamCornerHandle;
  label: string;
  positionClass: string;
  cursorClass: string;
}> = [
  {
    id: 'nw',
    label: 'top left',
    positionClass: '-top-1.5 -left-1.5',
    cursorClass: 'cursor-nwse-resize'
  },
  {
    id: 'ne',
    label: 'top right',
    positionClass: '-top-1.5 -right-1.5',
    cursorClass: 'cursor-nesw-resize'
  },
  {
    id: 'sw',
    label: 'bottom left',
    positionClass: '-bottom-1.5 -left-1.5',
    cursorClass: 'cursor-nesw-resize'
  },
  {
    id: 'se',
    label: 'bottom right',
    positionClass: '-bottom-1.5 -right-1.5',
    cursorClass: 'cursor-nwse-resize'
  }
];

const EDGE_HANDLES: ReadonlyArray<{
  id: FacecamEdgeHandle;
  label: string;
  sizeClass: string;
  positionClass: string;
  cursorClass: string;
}> = [
  {
    id: 'n',
    label: 'top',
    sizeClass: 'w-6 h-2',
    positionClass: '-top-1 left-1/2 -translate-x-1/2',
    cursorClass: 'cursor-ns-resize'
  },
  {
    id: 's',
    label: 'bottom',
    sizeClass: 'w-6 h-2',
    positionClass: '-bottom-1 left-1/2 -translate-x-1/2',
    cursorClass: 'cursor-ns-resize'
  },
  {
    id: 'w',
    label: 'left',
    sizeClass: 'w-2 h-6',
    positionClass: 'top-1/2 -left-1 -translate-y-1/2',
    cursorClass: 'cursor-ew-resize'
  },
  {
    id: 'e',
    label: 'right',
    sizeClass: 'w-2 h-6',
    positionClass: 'top-1/2 -right-1 -translate-y-1/2',
    cursorClass: 'cursor-ew-resize'
  }
];

const draft = computed<FacecamBox>(
  () =>
    state.facecamRegionDraft?.value ??
    state.effectiveFacecamBox?.value ??
    DEFAULT_FACECAM_BOX
);

const aspectPreset = computed<FacecamAspectPreset>(
  () => state.facecamRegionAspectPreset?.value ?? 'free'
);
const gamingSplitRatio = computed<number>(
  () => state.gamingSplitRatio?.value ?? GAMING_SPLIT_RATIO_DEFAULT
);
const activeLockedPixelAspect = computed<number | null>(() =>
  resolveFacecamPresetPixelAspect(aspectPreset.value, gamingSplitRatio.value)
);
const aspectBadgeLabel = computed<string>(() =>
  formatFacecamAspectLabel(draft.value, props.sourceWidth, props.sourceHeight)
);
const facecamMode = computed<FacecamMode>(
  () => state.facecamMode?.value ?? 'fill'
);
const paneCropGuide = computed(() => {
  if (facecamMode.value === 'fit') return null;
  return computeFacecamPaneCropGuide(
    draft.value,
    gamingSplitRatio.value,
    props.sourceWidth,
    props.sourceHeight
  );
});
const paneCropGuideStyle = computed(() => {
  const guide = paneCropGuide.value;
  if (!guide) return {};
  return {
    left: `${guide.leftPct.toFixed(4)}%`,
    top: `${guide.topPct.toFixed(4)}%`,
    width: `${guide.widthPct.toFixed(4)}%`,
    height: `${guide.heightPct.toFixed(4)}%`
  };
});

const stageRectPercent = computed(() => {
  const srcW = props.sourceWidth > 0 ? props.sourceWidth : 1920;
  const srcH = props.sourceHeight > 0 ? props.sourceHeight : 1080;
  const canvasW = 1080;
  const canvasH = 1920;
  const scale = Math.min(canvasW / srcW, canvasH / srcH);
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  return {
    left: ((canvasW - drawW) / 2 / canvasW) * 100,
    top: ((canvasH - drawH) / 2 / canvasH) * 100,
    width: (drawW / canvasW) * 100,
    height: (drawH / canvasH) * 100
  };
});

const stageStyle = computed(() => ({
  left: `${stageRectPercent.value.left.toFixed(4)}%`,
  top: `${stageRectPercent.value.top.toFixed(4)}%`,
  width: `${stageRectPercent.value.width.toFixed(4)}%`,
  height: `${stageRectPercent.value.height.toFixed(4)}%`
}));

const boxStyle = computed(() => ({
  left: `${(draft.value.x * 100).toFixed(4)}%`,
  top: `${(draft.value.y * 100).toFixed(4)}%`,
  width: `${(draft.value.w * 100).toFixed(4)}%`,
  height: `${(draft.value.h * 100).toFixed(4)}%`
}));

const scrimTopStyle = computed(() => ({
  height: `${(draft.value.y * 100).toFixed(4)}%`
}));

const scrimBottomStyle = computed(() => ({
  height: `${Math.max(0, (1 - draft.value.y - draft.value.h) * 100).toFixed(4)}%`
}));

const scrimLeftStyle = computed(() => ({
  top: `${(draft.value.y * 100).toFixed(4)}%`,
  height: `${(draft.value.h * 100).toFixed(4)}%`,
  width: `${(draft.value.x * 100).toFixed(4)}%`
}));

const scrimRightStyle = computed(() => ({
  top: `${(draft.value.y * 100).toFixed(4)}%`,
  height: `${(draft.value.h * 100).toFixed(4)}%`,
  width: `${Math.max(0, (1 - draft.value.x - draft.value.w) * 100).toFixed(4)}%`
}));

const activeDragMode = ref<FacecamDragMode | null>(null);
let activePointerId: number | null = null;
let dragStartX = 0;
let dragStartY = 0;
let dragStartBox: FacecamBox | null = null;
let dragStageWidth = 1;
let dragStageHeight = 1;

function startBoxDrag(event: PointerEvent, mode: FacecamDragMode) {
  if (event.button !== 0) return;
  const stageEl = stageRef.value;
  if (!stageEl) return;
  const rect = stageEl.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  activeDragMode.value = mode;
  activePointerId = event.pointerId;
  dragStartX = event.clientX;
  dragStartY = event.clientY;
  dragStartBox = { ...draft.value };
  dragStageWidth = rect.width;
  dragStageHeight = rect.height;

  const target = event.currentTarget;
  if (target instanceof HTMLElement) {
    target.setPointerCapture?.(event.pointerId);
  }
}

function onBoxPointerMove(event: PointerEvent) {
  if (!activeDragMode.value || !dragStartBox) return;
  if (activePointerId !== null && event.pointerId !== activePointerId) return;

  const dx = (event.clientX - dragStartX) / dragStageWidth;
  const dy = (event.clientY - dragStartY) / dragStageHeight;
  const srcW = props.sourceWidth;
  const srcH = props.sourceHeight;
  const mode = activeDragMode.value;

  if (mode === 'move') {
    state.updateFacecamRegionDraft?.(
      {
        x: dragStartBox.x + dx,
        y: dragStartBox.y + dy,
        w: dragStartBox.w,
        h: dragStartBox.h
      },
      srcW,
      srcH,
      null
    );
    return;
  }

  if (isFacecamEdgeHandle(mode)) {
    if (dx === 0 && dy === 0) return;
    if (aspectPreset.value !== 'free') {
      state.setFacecamAspectPreset?.('free', srcW, srcH);
    }
    const nextBox = resizeFacecamBoxByHandle({
      startBox: dragStartBox,
      handle: mode,
      dx,
      dy,
      sourceWidth: srcW,
      sourceHeight: srcH,
      lockedPixelAspect: null
    });
    state.updateFacecamRegionDraft?.(nextBox, srcW, srcH, null);
    return;
  }

  const lockedAspect =
    activeLockedPixelAspect.value ??
    (event.shiftKey
      ? computeFacecamPixelAspect(dragStartBox, srcW, srcH)
      : null);
  const nextBox = resizeFacecamBoxByHandle({
    startBox: dragStartBox,
    handle: mode,
    dx,
    dy,
    sourceWidth: srcW,
    sourceHeight: srcH,
    lockedPixelAspect: lockedAspect
  });
  state.updateFacecamRegionDraft?.(nextBox, srcW, srcH, lockedAspect);
}

function endBoxDrag(event: PointerEvent) {
  if (activePointerId !== null && event.pointerId !== activePointerId) return;
  const target = event.currentTarget;
  if (target instanceof HTMLElement) {
    target.releasePointerCapture?.(event.pointerId);
  }
  activeDragMode.value = null;
  activePointerId = null;
  dragStartBox = null;
}

function nudge(dx: number, dy: number, direction: string) {
  state.moveFacecamRegionDraft?.(dx, dy, props.sourceWidth, props.sourceHeight);
  emit('announce', `Moved facecam ${direction}`);
}

function onBoxKeydown(event: KeyboardEvent) {
  const step = event.shiftKey ? 0.05 : 0.02;
  if (event.key === 'ArrowLeft') {
    event.preventDefault();
    nudge(-step, 0, 'left');
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    nudge(step, 0, 'right');
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    nudge(0, -step, 'up');
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    nudge(0, step, 'down');
  } else if (event.key === '+' || event.key === '=') {
    event.preventDefault();
    state.resizeFacecamRegionDraft?.(
      draft.value.w + step,
      props.sourceWidth,
      props.sourceHeight
    );
    emit(
      'announce',
      `Facecam resized to ${Math.round(draft.value.w * 100)} percent`
    );
  } else if (event.key === '-' || event.key === '_') {
    event.preventDefault();
    state.resizeFacecamRegionDraft?.(
      draft.value.w - step,
      props.sourceWidth,
      props.sourceHeight
    );
    emit(
      'announce',
      `Facecam resized to ${Math.round(draft.value.w * 100)} percent`
    );
  } else if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    emit('cancel');
  }
}
</script>
