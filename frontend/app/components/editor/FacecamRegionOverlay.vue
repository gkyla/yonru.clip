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

      <!-- Flexible Focal Frame Drag Box -->
      <div
        ref="boxRef"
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

          <!-- Aspect Ratio Presets -->
          <div class="flex items-center justify-between gap-2">
            <span
              class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold shrink-0"
            >
              Aspect
            </span>
            <div
              role="group"
              aria-label="Aspect ratio presets"
              class="flex items-center gap-1 flex-1 min-w-0"
            >
              <button
                v-for="preset in ASPECT_PRESETS"
                :key="preset.id"
                type="button"
                :data-testid="`facecam-aspect-${preset.testId}`"
                :aria-pressed="aspectPreset === preset.id"
                class="cursor-pointer flex-1 min-w-0 py-1 px-1 text-[10px] font-semibold whitespace-nowrap border transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                :class="
                  aspectPreset === preset.id
                    ? 'bg-accent-500 border-accent-500 text-surface-dark'
                    : 'bg-surface-card border-surface-border text-slate-300 hover:text-white hover:border-white/30'
                "
                @click="selectAspectPreset(preset.id, preset.label)"
              >
                {{ preset.label }}
              </button>
            </div>
          </div>

          <!-- Framing Mode (Fill / Fit) -->
          <div class="flex items-center justify-between gap-2">
            <span
              class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold shrink-0"
            >
              Framing
            </span>
            <div
              role="group"
              aria-label="Facecam framing"
              class="grid grid-cols-2 gap-1 flex-1 min-w-0"
            >
              <button
                v-for="option in FACECAM_FRAMING_OPTIONS"
                :key="option.id"
                type="button"
                :data-testid="`facecam-framing-${option.id}`"
                :aria-pressed="facecamMode === option.id"
                class="cursor-pointer min-h-[28px] py-1 px-2 text-[10.5px] font-semibold border transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                :class="
                  facecamMode === option.id
                    ? 'bg-accent-500 border-accent-500 text-surface-dark'
                    : 'bg-surface-card border-surface-border text-slate-300 hover:text-white hover:border-white/30'
                "
                @click="selectFacecamMode(option.id)"
              >
                {{ option.label }}
              </button>
            </div>
          </div>

          <!-- Dimension Sliders (WCAG 2.2 AA single-pointer alternative) -->
          <div v-if="aspectPreset === 'free'" class="space-y-1.5">
            <div class="flex items-center gap-2">
              <label
                for="facecam-width-slider"
                class="text-[11px] text-slate-300 font-medium w-10 shrink-0"
              >
                Width
              </label>
              <input
                id="facecam-width-slider"
                data-testid="facecam-width-slider"
                type="range"
                :min="Math.round(FACECAM_MIN_WIDTH * 100)"
                :max="Math.round(FACECAM_MAX_WIDTH * 100)"
                step="1"
                :value="Math.round(draft.w * 100)"
                :aria-valuetext="`Facecam width ${Math.round(draft.w * 100)} percent`"
                class="flex-1 h-1.5 bg-surface-border accent-accent-500 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                @input="onDimensionSliderInput('w', $event)"
              />
              <span
                class="font-mono-numbers text-[11px] font-semibold text-accent-400 w-9 text-right shrink-0"
              >
                {{ Math.round(draft.w * 100) }}%
              </span>
            </div>
            <div class="flex items-center gap-2">
              <label
                for="facecam-height-slider"
                class="text-[11px] text-slate-300 font-medium w-10 shrink-0"
              >
                Height
              </label>
              <input
                id="facecam-height-slider"
                data-testid="facecam-height-slider"
                type="range"
                :min="Math.round(FACECAM_MIN_HEIGHT * 100)"
                :max="Math.round(FACECAM_MAX_HEIGHT * 100)"
                step="1"
                :value="Math.round(draft.h * 100)"
                :aria-valuetext="`Facecam height ${Math.round(draft.h * 100)} percent`"
                class="flex-1 h-1.5 bg-surface-border accent-accent-500 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                @input="onDimensionSliderInput('h', $event)"
              />
              <span
                class="font-mono-numbers text-[11px] font-semibold text-accent-400 w-9 text-right shrink-0"
              >
                {{ Math.round(draft.h * 100) }}%
              </span>
            </div>
          </div>
          <div v-else class="flex items-center gap-2">
            <label
              for="facecam-size-slider"
              class="text-[11px] text-slate-300 font-medium w-10 shrink-0"
            >
              Size
            </label>
            <input
              id="facecam-size-slider"
              data-testid="facecam-size-slider"
              type="range"
              :min="lockedSizeMinPct"
              :max="lockedSizeMaxPct"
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
import {
  DEFAULT_FACECAM_BOX,
  GAMING_SPLIT_RATIO_DEFAULT
} from '@yonru/remotion';
import { useClipperState } from '../../composables/useClipperState';
import { useDraggableHud } from '../../composables/useDraggableHud';
import {
  FACECAM_MAX_HEIGHT,
  FACECAM_MAX_WIDTH,
  FACECAM_MIN_HEIGHT,
  FACECAM_MIN_WIDTH,
  areFacecamBoxesEqual,
  clampFacecamBox,
  computeFacecamPaneCropGuide,
  computeFacecamPixelAspect,
  computeFacecamWidthBoundsForAspect,
  formatFacecamAspectLabel,
  isFacecamEdgeHandle,
  resizeFacecamBoxByHandle,
  resolveFacecamPresetPixelAspect
} from '../../composables/useFacecamRegionMode';
import type {
  FacecamAspectPreset,
  FacecamBox,
  FacecamCornerHandle,
  FacecamCornerPreset,
  FacecamDragMode,
  FacecamEdgeHandle,
  FacecamMode,
  FacecamSaveScope
} from '../../types/clipper';

interface Props {
  sourceWidth?: number;
  sourceHeight?: number;
}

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

const ASPECT_PRESETS: ReadonlyArray<{
  id: FacecamAspectPreset;
  label: string;
  testId: string;
}> = [
  { id: 'free', label: 'Free', testId: 'free' },
  { id: 'pane', label: 'Match Pane', testId: 'pane' },
  { id: '16:9', label: '16:9', testId: '16-9' },
  { id: '4:3', label: '4:3', testId: '4-3' },
  { id: '1:1', label: '1:1', testId: '1-1' }
];

const FACECAM_FRAMING_OPTIONS: ReadonlyArray<{
  id: FacecamMode;
  label: string;
}> = [
  { id: 'fill', label: 'Fill' },
  { id: 'fit', label: 'Fit' }
];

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
const lockedSizeBounds = computed(() => {
  if (activeLockedPixelAspect.value === null) {
    return {
      minW: FACECAM_MIN_WIDTH,
      maxW: FACECAM_MAX_WIDTH,
      aspectFactor: 1
    };
  }
  return computeFacecamWidthBoundsForAspect(
    activeLockedPixelAspect.value,
    props.sourceWidth,
    props.sourceHeight
  );
});
const lockedSizeMinPct = computed(() =>
  Math.ceil(lockedSizeBounds.value.minW * 100)
);
const lockedSizeMaxPct = computed(() =>
  Math.floor(lockedSizeBounds.value.maxW * 100)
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
  [() => props.sourceWidth, () => props.sourceHeight, gamingSplitRatio],
  ([srcW, srcH]) => {
    const currentDraft = state.facecamRegionDraft?.value;
    if (!state.facecamRegionEditMode?.value || !currentDraft) return;
    if (aspectPreset.value === 'pane') {
      state.setFacecamAspectPreset?.('pane', srcW, srcH);
      return;
    }
    const lockedAspect = activeLockedPixelAspect.value;
    const clamped = clampFacecamBox(currentDraft, srcW, srcH, lockedAspect);
    if (!areFacecamBoxesEqual(currentDraft, clamped, 0.0001)) {
      state.updateFacecamRegionDraft?.(clamped, srcW, srcH, lockedAspect);
    }
  },
  { immediate: true }
);
const activeCorner = computed<FacecamCornerPreset | null>(
  () => state.activeCornerPreset?.value ?? null
);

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
  reclampTriggers: [saveError, noticeMessage, saveScope, aspectPreset]
});

const activeDragMode = ref<FacecamDragMode | null>(null);
let activePointerId: number | null = null;
let dragStartX = 0;
let dragStartY = 0;
let dragStartBox: FacecamBox | null = null;
let dragStageWidth = 1;
let dragStageHeight = 1;

function announce(message: string) {
  liveAnnouncement.value = message;
}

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

function selectAspectPreset(preset: FacecamAspectPreset, label: string) {
  state.setFacecamAspectPreset?.(preset, props.sourceWidth, props.sourceHeight);
  announce(`Aspect ratio set to ${label}`);
}

function selectFacecamMode(mode: FacecamMode) {
  state.setFacecamMode?.(mode, {
    sourceWidth: props.sourceWidth,
    sourceHeight: props.sourceHeight,
    facecamBox: draft.value
  });
  announce(
    mode === 'fit'
      ? 'Facecam framing set to Fit. Full cut shown without cropping.'
      : 'Facecam framing set to Fill.'
  );
}

function onDimensionSliderInput(axis: 'w' | 'h', event: Event) {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  const pct = Number(input.value);
  if (!Number.isFinite(pct)) return;
  state.resizeFacecamRegionDimensions?.(
    axis === 'w' ? { w: pct / 100 } : { h: pct / 100 },
    props.sourceWidth,
    props.sourceHeight
  );
  const label = axis === 'w' ? 'width' : 'height';
  announce(`Facecam ${label} set to ${Math.round(pct)} percent`);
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
