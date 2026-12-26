<template>
  <div
    data-testid="facecam-region-overlay"
    class="facecam-overlay-root absolute inset-0 z-[49] pointer-events-none select-none"
  >
    <!-- Live polite screen-reader announcement for snaps, moves, and resizes -->
    <div class="sr-only" aria-live="polite" aria-atomic="true">
      {{ liveAnnouncement }}
    </div>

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

      <!-- Locked 16:9 Focal Frame Drag Box -->
      <div
        ref="boxRef"
        data-testid="facecam-region-box"
        role="application"
        tabindex="0"
        aria-label="Facecam region selector. Drag or use arrow keys to move. Press plus or minus to resize. Press Escape to cancel."
        class="absolute border border-accent-500 touch-none select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400"
        :class="activeDragMode === 'move' ? 'cursor-grabbing' : 'cursor-grab'"
        :style="boxStyle"
        @pointerdown="startBoxDrag($event, 'move')"
        @pointermove="onBoxPointerMove"
        @pointerup="endBoxDrag"
        @pointercancel="endBoxDrag"
        @keydown="onBoxKeydown"
      >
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
          class="absolute top-1 left-1 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider bg-[#09090B]/90 text-accent-400 border border-accent-500/60 pointer-events-none"
        >
          16:9 Cam
        </span>

        <!-- Corner Resize Handles (pointer-capture, locked 16:9 pixel aspect) -->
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
        ></button>
      </div>
    </div>

    <!-- Unscaled Dockable Control HUD -->
    <Teleport to="body" :disabled="!isHudFloating">
      <div
        ref="hudRef"
        data-testid="facecam-region-hud"
        role="region"
        aria-label="Facecam Region Controls"
        class="facecam-hud-panel pointer-events-auto bg-[#09090B]/95 backdrop-blur-md border shadow-[0_14px_32px_rgba(0,0,0,0.75)] text-slate-200 flex flex-col overflow-hidden"
        :class="
          isHudFloating
            ? [
                'fixed z-[70] max-w-[calc(100vw-16px)] max-h-[calc(100vh-16px)]',
                isDraggingHud ? 'border-accent-500/80' : 'border-surface-border'
              ]
            : 'absolute bottom-2 left-1/2 -translate-x-1/2 z-[60] w-[calc(100%-12px)] max-w-[356px] max-h-[calc(100%-16px)] border-surface-border'
        "
        :style="hudFloatingStyle"
        @mousedown.stop
        @touchstart.stop
        @wheel.stop
      >
        <!-- Drag Handle Strip -->
        <div
          class="shrink-0 flex items-center justify-between gap-2 px-2.5 py-1.5 border-b select-none transition-colors motion-reduce:transition-none"
          :class="
            isDraggingHud
              ? 'border-accent-500/70 bg-surface-panel'
              : 'border-surface-border bg-surface-card/90 hover:bg-surface-panel/80'
          "
        >
          <button
            ref="dragHandleRef"
            type="button"
            data-testid="facecam-hud-handle"
            aria-roledescription="draggable handle"
            aria-label="Move facecam controls. Drag or use arrow keys to move, press Enter or Space to toggle float and dock, double-click or press 0 to dock."
            class="flex-1 min-w-0 flex items-center gap-1.5 py-0.5 text-left touch-none active:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
            :class="isDraggingHud ? 'cursor-grabbing' : 'cursor-grab'"
            @pointerdown="startHudDrag"
            @dblclick.stop="resetHudPosition"
            @keydown="onHandleKeydown"
          >
            <Icon
              name="ri:draggable"
              aria-hidden="true"
              class="text-xs shrink-0"
              :class="isDraggingHud ? 'text-accent-400' : 'text-slate-400'"
            />
            <span
              class="text-[10px] font-semibold uppercase tracking-wider text-slate-300 truncate"
            >
              Facecam Region
            </span>
          </button>

          <button
            v-if="isHudFloating"
            type="button"
            data-testid="facecam-hud-dock-btn"
            class="cursor-pointer shrink-0 px-2 py-1 text-[10px] font-medium border border-surface-border bg-surface-panel text-slate-300 hover:text-white hover:border-accent-500/60 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
            @click="resetHudPosition"
          >
            Dock
          </button>
        </div>

        <div class="p-2.5 space-y-2 overflow-y-auto">
          <!-- Corner Snap Presets -->
          <div class="flex items-center justify-between gap-2">
            <span
              class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold"
            >
              Corner
            </span>
            <div
              role="group"
              aria-label="Quick-snap corner presets"
              class="grid grid-cols-4 gap-1 flex-1"
            >
              <button
                v-for="preset in CORNER_PRESETS"
                :key="preset.id"
                type="button"
                :data-testid="`facecam-corner-${preset.id}`"
                :aria-pressed="activeCorner === preset.id"
                :aria-label="`Snap facecam to ${preset.name}`"
                class="cursor-pointer py-1 px-1.5 text-[11px] font-semibold border transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                :class="
                  activeCorner === preset.id
                    ? 'bg-accent-500 border-accent-500 text-surface-dark'
                    : 'bg-surface-card border-surface-border text-slate-300 hover:text-white hover:border-white/30'
                "
                @click="snapCorner(preset.id, preset.name)"
              >
                {{ preset.label }}
              </button>
            </div>
          </div>

          <!-- Size Slider + Nudge Controls (WCAG 2.2 AA single-pointer alternative) -->
          <div class="flex items-center gap-2">
            <label
              for="facecam-size-slider"
              class="text-[11px] text-slate-300 font-medium shrink-0"
            >
              Size
            </label>
            <input
              id="facecam-size-slider"
              data-testid="facecam-size-slider"
              type="range"
              :min="Math.round(FACECAM_MIN_WIDTH * 100)"
              :max="Math.round(FACECAM_MAX_WIDTH * 100)"
              step="1"
              :value="Math.round(draft.w * 100)"
              :aria-valuetext="`Facecam width ${Math.round(draft.w * 100)} percent`"
              class="flex-1 h-1.5 bg-surface-border accent-accent-500 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              @input="onSizeSliderInput"
            />
            <span
              class="font-mono-numbers text-[11px] font-semibold text-accent-400 w-9 text-right shrink-0"
            >
              {{ Math.round(draft.w * 100) }}%
            </span>
          </div>

          <div class="flex items-center justify-between gap-2">
            <span
              class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold"
            >
              Nudge
            </span>
            <div
              class="flex items-center gap-1"
              role="group"
              aria-label="Nudge facecam position"
            >
              <button
                type="button"
                data-testid="facecam-nudge-left"
                aria-label="Move facecam left"
                class="cursor-pointer w-7 h-7 flex items-center justify-center border border-surface-border bg-surface-card text-slate-200 hover:text-white hover:border-white/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                @click="nudge(-0.02, 0, 'left')"
              >
                <Icon
                  name="ri:arrow-left-s-line"
                  aria-hidden="true"
                  class="text-sm"
                />
              </button>
              <button
                type="button"
                data-testid="facecam-nudge-up"
                aria-label="Move facecam up"
                class="cursor-pointer w-7 h-7 flex items-center justify-center border border-surface-border bg-surface-card text-slate-200 hover:text-white hover:border-white/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                @click="nudge(0, -0.02, 'up')"
              >
                <Icon
                  name="ri:arrow-up-s-line"
                  aria-hidden="true"
                  class="text-sm"
                />
              </button>
              <button
                type="button"
                data-testid="facecam-nudge-down"
                aria-label="Move facecam down"
                class="cursor-pointer w-7 h-7 flex items-center justify-center border border-surface-border bg-surface-card text-slate-200 hover:text-white hover:border-white/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                @click="nudge(0, 0.02, 'down')"
              >
                <Icon
                  name="ri:arrow-down-s-line"
                  aria-hidden="true"
                  class="text-sm"
                />
              </button>
              <button
                type="button"
                data-testid="facecam-nudge-right"
                aria-label="Move facecam right"
                class="cursor-pointer w-7 h-7 flex items-center justify-center border border-surface-border bg-surface-card text-slate-200 hover:text-white hover:border-white/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                @click="nudge(0.02, 0, 'right')"
              >
                <Icon
                  name="ri:arrow-right-s-line"
                  aria-hidden="true"
                  class="text-sm"
                />
              </button>
            </div>
            <span class="font-mono-numbers text-[10px] text-slate-400">
              {{ Math.round(draft.x * 100) }}%, {{ Math.round(draft.y * 100) }}%
            </span>
          </div>

          <!-- Save Scope Selector -->
          <div
            role="group"
            aria-label="Save scope"
            class="grid grid-cols-2 border border-surface-border bg-surface-card p-0.5"
          >
            <button
              type="button"
              data-testid="facecam-scope-source"
              :aria-pressed="saveScope === 'source'"
              class="cursor-pointer py-1 px-2 text-[10.5px] font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              :class="
                saveScope === 'source'
                  ? 'bg-accent-500 text-surface-dark'
                  : 'text-slate-300 hover:text-white hover:bg-surface-panel'
              "
              @click="setScope('source')"
            >
              Save to Source Video
            </button>
            <button
              type="button"
              data-testid="facecam-scope-clip"
              :aria-pressed="saveScope === 'clip'"
              class="cursor-pointer py-1 px-2 text-[10.5px] font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              :class="
                saveScope === 'clip'
                  ? 'bg-accent-500 text-surface-dark'
                  : 'text-slate-300 hover:text-white hover:bg-surface-panel'
              "
              @click="setScope('clip')"
            >
              This Clip Only
            </button>
          </div>

          <!-- Inline Error Alert -->
          <p
            v-if="saveError"
            role="alert"
            class="text-[11px] text-red-300 bg-red-950/60 border border-red-500/40 px-2 py-1 leading-snug"
          >
            {{ saveError }}
          </p>

          <!-- Detection Status Notice -->
          <p
            v-else-if="noticeMessage"
            data-testid="facecam-redetect-notice"
            role="status"
            class="text-[11px] text-amber-200 bg-amber-950/50 border border-amber-500/40 px-2 py-1 leading-snug"
          >
            {{ noticeMessage }}
          </p>

          <!-- Footer Actions -->
          <div
            class="flex items-center justify-between gap-2 pt-1 border-t border-surface-border/70"
          >
            <button
              type="button"
              data-testid="facecam-redetect-btn"
              :disabled="isRedetecting || isSaving || !canRedetect"
              :aria-busy="isRedetecting"
              class="cursor-pointer inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-surface-border bg-surface-card text-slate-200 hover:text-white hover:border-white/30 active:bg-surface-panel disabled:opacity-50 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              @click="handleRedetect"
            >
              <Icon
                :name="isRedetecting ? 'ri:loader-4-line' : 'ri:focus-3-line'"
                aria-hidden="true"
                class="text-xs shrink-0"
                :class="{
                  'animate-spin motion-reduce:animate-none': isRedetecting
                }"
              />
              <span>{{ isRedetecting ? 'Detecting...' : 'Re-detect' }}</span>
            </button>
            <div class="flex items-center gap-1.5">
              <button
                type="button"
                data-testid="facecam-cancel-btn"
                class="cursor-pointer px-2.5 py-1 text-[11px] font-medium border border-surface-border bg-surface-card text-slate-300 hover:text-white hover:border-white/30 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                @click="handleCancel"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="facecam-save-btn"
                :disabled="isSaving || isRedetecting"
                class="cursor-pointer px-3 py-1 text-[11px] font-semibold bg-accent-500 text-surface-dark hover:bg-accent-400 active:bg-accent-600 disabled:opacity-50 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400"
                @click="handleSave"
              >
                {{ isSaving ? 'Saving...' : 'Save' }}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { DEFAULT_FACECAM_BOX } from '@yonru/remotion';
import { useClipperState } from '../../composables/useClipperState';
import { useDraggableHud } from '../../composables/useDraggableHud';
import {
  FACECAM_MAX_WIDTH,
  FACECAM_MIN_WIDTH,
  FACECAM_TARGET_ASPECT,
  areFacecamBoxesEqual,
  buildCornerPresetFacecamBox,
  clampFacecamBox,
  computeFacecamHeightForWidth
} from '../../composables/useFacecamRegionMode';
import type {
  FacecamBox,
  FacecamCornerPreset,
  FacecamSaveScope
} from '../../types/clipper';

interface Props {
  sourceWidth?: number;
  sourceHeight?: number;
}

type DragHandleId = 'move' | 'nw' | 'ne' | 'sw' | 'se';

const props = withDefaults(defineProps<Props>(), {
  sourceWidth: 1920,
  sourceHeight: 1080
});

const state = useClipperState();
const stageRef = ref<HTMLElement | null>(null);
const boxRef = ref<HTMLElement | null>(null);
const hudRef = ref<HTMLElement | null>(null);
const dragHandleRef = ref<HTMLElement | null>(null);
const liveAnnouncement = ref('');

const CORNER_PRESETS: ReadonlyArray<{
  id: FacecamCornerPreset;
  label: string;
  name: string;
}> = [
  { id: 'tl', label: 'TL', name: 'top left' },
  { id: 'tr', label: 'TR', name: 'top right' },
  { id: 'bl', label: 'BL', name: 'bottom left' },
  { id: 'br', label: 'BR', name: 'bottom right' }
];

const CORNER_HANDLES: ReadonlyArray<{
  id: Exclude<DragHandleId, 'move'>;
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

const draft = computed<FacecamBox>(
  () =>
    state.facecamRegionDraft?.value ??
    state.effectiveFacecamBox?.value ??
    DEFAULT_FACECAM_BOX
);

const saveScope = computed<FacecamSaveScope>(
  () => state.facecamRegionSaveScope?.value ?? 'source'
);
const isSaving = computed<boolean>(() =>
  Boolean(state.isSavingSourceFacecamBox?.value)
);
const isRedetecting = computed<boolean>(() =>
  Boolean(state.isRedetectingFacecamBox?.value)
);
const canRedetect = computed<boolean>(() => Boolean(state.folderName?.value));
const saveError = computed<string | null>(
  () => state.facecamRegionSaveError?.value ?? null
);
const noticeMessage = computed<string | null>(
  () => state.facecamRegionNotice?.value ?? null
);

watch(
  [() => props.sourceWidth, () => props.sourceHeight],
  ([srcW, srcH]) => {
    const currentDraft = state.facecamRegionDraft?.value;
    if (!state.facecamRegionEditMode?.value || !currentDraft) return;
    const clamped = clampFacecamBox(currentDraft, srcW, srcH);
    if (!areFacecamBoxesEqual(currentDraft, clamped, 0.0001)) {
      state.updateFacecamRegionDraft?.(clamped, srcW, srcH);
    }
  },
  { immediate: true }
);
const activeCorner = computed<FacecamCornerPreset | null>(() => {
  const current = draft.value;
  const corners: FacecamCornerPreset[] = ['tl', 'tr', 'bl', 'br'];
  for (const corner of corners) {
    const preset = buildCornerPresetFacecamBox(
      corner,
      current.w,
      props.sourceWidth,
      props.sourceHeight
    );
    if (areFacecamBoxesEqual(current, preset)) {
      return corner;
    }
  }
  return null;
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

const {
  isHudFloating,
  isDraggingHud,
  hudFloatingStyle,
  startHudDrag,
  resetHudPosition,
  onHandleKeydown
} = useDraggableHud({
  hudRef,
  dragHandleRef,
  position: computed(() => state.facecamRegionHudPosition?.value ?? null),
  setPosition: pos => state.setFacecamRegionHudPosition?.(pos),
  resetPosition: () => state.resetFacecamRegionHudPosition?.(),
  reclampTriggers: [saveError, noticeMessage, saveScope]
});

const activeDragMode = ref<DragHandleId | null>(null);
let activePointerId: number | null = null;
let dragStartX = 0;
let dragStartY = 0;
let dragStartBox: FacecamBox | null = null;
let dragStageWidth = 1;
let dragStageHeight = 1;

function announce(message: string) {
  liveAnnouncement.value = message;
}

function startBoxDrag(event: PointerEvent, mode: DragHandleId) {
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

  if (activeDragMode.value === 'move') {
    state.updateFacecamRegionDraft?.(
      {
        x: dragStartBox.x + dx,
        y: dragStartBox.y + dy,
        w: dragStartBox.w,
        h: dragStartBox.h
      },
      srcW,
      srcH
    );
    return;
  }

  const mode = activeDragMode.value;
  const isRight = mode === 'ne' || mode === 'se';
  const isBottom = mode === 'sw' || mode === 'se';
  const anchorX = isRight ? dragStartBox.x : dragStartBox.x + dragStartBox.w;
  const anchorY = isBottom ? dragStartBox.y : dragStartBox.y + dragStartBox.h;
  const safeSrcW = srcW > 0 ? srcW : 1920;
  const safeSrcH = srcH > 0 ? srcH : 1080;
  const aspectFactor = safeSrcW / safeSrcH / FACECAM_TARGET_ASPECT;
  const maxWByX = isRight ? 1 - anchorX : anchorX;
  const maxHByY = isBottom ? 1 - anchorY : anchorY;
  const maxWByY = aspectFactor > 0 ? maxHByY / aspectFactor : 1;
  const edgeMaxW = Math.max(
    FACECAM_MIN_WIDTH,
    Math.min(FACECAM_MAX_WIDTH, maxWByX, maxWByY)
  );
  const deltaFromX = isRight ? dx : -dx;
  const deltaFromY =
    aspectFactor > 0 ? (isBottom ? dy : -dy) / aspectFactor : 0;
  const dominantDelta =
    Math.abs(deltaFromX) >= Math.abs(deltaFromY) ? deltaFromX : deltaFromY;
  const nextW = dragStartBox.w + dominantDelta;
  const clampedW = Math.max(FACECAM_MIN_WIDTH, Math.min(edgeMaxW, nextW));
  const clampedH = computeFacecamHeightForWidth(clampedW, srcW, srcH);

  const nextX = isRight ? anchorX : anchorX - clampedW;
  const nextY = isBottom ? anchorY : anchorY - clampedH;

  state.updateFacecamRegionDraft?.(
    { x: nextX, y: nextY, w: clampedW, h: clampedH },
    srcW,
    srcH
  );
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
    announce(`Facecam resized to ${Math.round(draft.value.w * 100)} percent`);
  } else if (event.key === '-' || event.key === '_') {
    event.preventDefault();
    state.resizeFacecamRegionDraft?.(
      draft.value.w - step,
      props.sourceWidth,
      props.sourceHeight
    );
    announce(`Facecam resized to ${Math.round(draft.value.w * 100)} percent`);
  } else if (event.key === 'Escape') {
    event.preventDefault();
    handleCancel();
  }
}

function snapCorner(corner: FacecamCornerPreset, label: string) {
  state.applyFacecamCornerPreset?.(
    corner,
    props.sourceWidth,
    props.sourceHeight
  );
  announce(`Facecam snapped to ${label} corner`);
}

function onSizeSliderInput(event: Event) {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  const pct = Number(input.value);
  if (!Number.isFinite(pct)) return;
  state.resizeFacecamRegionDraft?.(
    pct / 100,
    props.sourceWidth,
    props.sourceHeight
  );
  announce(`Facecam resized to ${Math.round(pct)} percent`);
}

function nudge(dx: number, dy: number, direction: string) {
  state.moveFacecamRegionDraft?.(dx, dy, props.sourceWidth, props.sourceHeight);
  announce(`Moved facecam ${direction}`);
}

function setScope(scope: FacecamSaveScope) {
  state.setFacecamRegionSaveScope?.(scope);
}

function handleCancel() {
  state.cancelFacecamRegionMode?.();
}

async function handleSave() {
  await state.saveFacecamRegion?.({ scope: saveScope.value });
}

async function handleRedetect() {
  const detected = await state.redetectFacecamRegion?.(
    props.sourceWidth,
    props.sourceHeight
  );
  if (detected) {
    announce('Facecam region updated from auto-detection');
  } else if (state.facecamRegionSaveError?.value) {
    announce('Facecam detection failed');
  } else {
    announce('No corner facecam detected');
  }
}
</script>
