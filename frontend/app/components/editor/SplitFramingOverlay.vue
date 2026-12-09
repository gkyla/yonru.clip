<template>
  <div
    data-testid="split-framing-overlay"
    class="framing-overlay-root absolute inset-0 z-[48] pointer-events-none select-none"
  >
    <!-- Live Split Viewport Frames & Direct Target Pills -->
    <template v-if="isCurrentSplit">
      <div
        v-for="pane in paneConfigs"
        :key="pane.half"
        :data-testid="`split-pane-frame-${pane.half}`"
        class="absolute inset-x-0 h-1/2 pointer-events-none transition-colors duration-150"
        :class="[
          pane.half === 'top' ? 'top-0' : 'bottom-0',
          pane.isTargeted
            ? 'border border-accent-500/80'
            : 'border border-white/20 bg-black/20'
        ]"
      >
        <!-- Focal Frame Corner L-Brackets on Targeted Viewport -->
        <template v-if="pane.isTargeted">
          <span
            aria-hidden="true"
            class="absolute top-1 left-1 w-2.5 h-2.5 border-t-2 border-l-2 border-accent-500"
          ></span>
          <span
            aria-hidden="true"
            class="absolute top-1 right-1 w-2.5 h-2.5 border-t-2 border-r-2 border-accent-500"
          ></span>
          <span
            aria-hidden="true"
            class="absolute bottom-1 left-1 w-2.5 h-2.5 border-b-2 border-l-2 border-accent-500"
          ></span>
          <span
            aria-hidden="true"
            class="absolute bottom-1 right-1 w-2.5 h-2.5 border-b-2 border-r-2 border-accent-500"
          ></span>
        </template>

        <!-- Corner Speaker Selector Pill -->
        <button
          type="button"
          :data-testid="`split-pane-pill-${pane.half}`"
          :aria-pressed="currentTarget === pane.half"
          class="pointer-events-auto cursor-pointer absolute top-2 left-2 px-2 py-1 text-[11px] leading-none font-semibold flex items-center gap-1.5 border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
          :class="
            pane.isTargeted
              ? 'bg-[#09090B]/90 text-white border-accent-500/80 hover:bg-surface-card active:bg-surface-panel active:border-accent-400'
              : 'bg-[#09090B]/80 text-slate-300 border-surface-border hover:text-white hover:border-white/40 active:bg-surface-panel active:text-white'
          "
          @mousedown.stop
          @touchstart.stop
          @wheel.stop
          @click.stop="selectTarget(pane.half)"
        >
          <span>{{ pane.label }}</span>
          <span class="font-mono-numbers text-accent-400">{{
            pane.zoomLabel
          }}</span>
        </button>
      </div>

      <!-- Center Seam Alignment Reticle -->
      <div
        aria-hidden="true"
        class="absolute top-1/2 inset-x-0 h-px bg-accent-500/75 pointer-events-none"
      ></div>
    </template>

    <!-- Unscaled Floating Control HUD (Dockable at preview bottom or free-floating) -->
    <Teleport to="body" :disabled="!isHudFloating">
      <div
        ref="hudRef"
        data-testid="split-framing-hud"
        role="region"
        aria-label="Split Speaker Framing Controls"
        class="framing-hud-panel pointer-events-auto bg-[#09090B]/95 backdrop-blur-md border shadow-[0_14px_32px_rgba(0,0,0,0.75)] text-slate-200 flex flex-col overflow-hidden"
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
          class="shrink-0 flex items-center justify-between gap-2 px-2.5 py-1.5 border-b select-none transition-colors"
          :class="
            isDraggingHud
              ? 'border-accent-500/70 bg-surface-panel'
              : 'border-surface-border bg-surface-card/90 hover:bg-surface-panel/80'
          "
        >
          <button
            ref="dragHandleRef"
            type="button"
            data-testid="split-framing-hud-handle"
            aria-roledescription="draggable handle"
            aria-label="Move framing controls. Drag or use arrow keys to move, press Enter or Space to toggle float and dock, double-click or press 0 to dock."
            title="Drag to move (double-click to snap back)"
            class="flex-1 min-w-0 flex items-center gap-1.5 py-0.5 text-left touch-none active:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
            :class="isDraggingHud ? 'cursor-grabbing' : 'cursor-grab'"
            @pointerdown="startHudDrag"
            @dblclick.stop="resetHudPosition"
            @keydown="onHandleKeydown"
          >
            <Icon
              name="ri:draggable"
              aria-hidden="true"
              class="text-xs shrink-0 transition-colors"
              :class="isDraggingHud ? 'text-accent-400' : 'text-slate-400'"
            />
            <span
              class="text-[10px] font-semibold uppercase tracking-wider text-slate-300 truncate"
              >Split Framing</span
            >
            <span
              v-if="!isHudFloating"
              class="ml-auto text-[10px] text-slate-400 shrink-0"
              >Drag to move</span
            >
          </button>

          <button
            v-if="isHudFloating"
            type="button"
            data-testid="hud-dock-btn"
            aria-label="Dock framing controls back to preview"
            title="Snap back to preview"
            class="cursor-pointer shrink-0 px-2 py-1 text-[10px] font-medium border border-surface-border bg-surface-panel text-slate-300 hover:text-white hover:border-accent-500/60 active:bg-surface-dark active:border-accent-500 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
            @click="resetHudPosition"
          >
            Dock
          </button>
        </div>

        <div class="p-2.5 space-y-2 overflow-y-auto">
          <!-- Inline Solo-Shot Banner -->
          <div
            v-if="!isCurrentSplit"
            data-testid="split-framing-solo-banner"
            class="flex items-center justify-between gap-2 px-2 py-1.5 bg-surface-card border border-surface-border text-[11px]"
          >
            <span class="text-slate-300 truncate">Solo shot at playhead</span>
            <button
              type="button"
              data-testid="hud-jump-to-split-btn"
              class="cursor-pointer shrink-0 px-2 py-1 text-[11px] font-semibold bg-accent-500 text-surface-dark hover:bg-accent-400 active:bg-accent-600 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400"
              @click="handleJumpToSplit"
            >
              Jump to Split
            </button>
          </div>

          <!-- Row 1: Speaker Target Segmented Control + Live Zoom Readout -->
          <div class="flex items-center justify-between gap-2">
            <div
              role="group"
              aria-label="Speaker target"
              class="grid grid-cols-3 border border-surface-border bg-surface-card p-0.5 flex-1 min-w-0"
            >
              <button
                v-for="option in TARGET_OPTIONS"
                :key="option.id"
                type="button"
                :data-testid="`target-${option.id}-btn`"
                :aria-pressed="currentTarget === option.id"
                class="cursor-pointer py-1 px-1.5 text-[11px] leading-tight font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                :class="
                  currentTarget === option.id
                    ? 'bg-accent-500 text-surface-dark hover:bg-accent-400 active:bg-accent-600'
                    : 'text-slate-300 hover:text-white hover:bg-surface-panel active:bg-surface-dark active:text-white'
                "
                @click="selectTarget(option.id)"
              >
                {{ option.label }}
              </button>
            </div>

            <span
              data-testid="split-zoom-readout"
              class="font-mono-numbers text-xs font-semibold px-2 py-1 border border-surface-border bg-surface-card shrink-0 min-w-[54px] text-center"
              :class="isBothMixed ? 'text-accent-400' : 'text-white'"
              >{{ zoomReadoutLabel }}</span
            >
          </div>

          <!-- Row 2: Quick Zoom Presets -->
          <div
            class="grid grid-cols-4 gap-1"
            role="group"
            aria-label="Zoom presets"
          >
            <button
              v-for="preset in ZOOM_PRESETS"
              :key="preset.value"
              type="button"
              :data-testid="`zoom-preset-${preset.value}`"
              :aria-pressed="isPresetActive(preset.value)"
              class="cursor-pointer py-1 text-[11px] font-mono-numbers font-medium border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              :class="
                isPresetActive(preset.value)
                  ? 'bg-accent-500/20 border-accent-500 text-accent-400 font-semibold hover:bg-accent-500/30 active:bg-accent-500/40'
                  : 'bg-surface-card border-surface-border text-slate-300 hover:text-white hover:border-white/30 active:bg-surface-panel active:text-white'
              "
              @click="handleZoomPreset(preset.value)"
            >
              {{ preset.label }}
            </button>
          </div>

          <!-- Row 3: Fine Zoom Range Slider -->
          <div class="flex items-center gap-2">
            <label
              for="split-framing-zoom-slider"
              class="text-[11px] text-slate-300 font-medium shrink-0"
              >Zoom</label
            >
            <input
              id="split-framing-zoom-slider"
              data-testid="split-zoom-slider"
              type="range"
              min="1"
              max="2.5"
              step="0.05"
              :value="sliderZoomValue"
              :aria-valuetext="
                isBothMixed
                  ? 'Mixed zoom levels'
                  : `${sliderZoomValue.toFixed(2)}x`
              "
              class="flex-1 h-1.5 bg-surface-border accent-accent-500 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              @input="onZoomSliderInput"
            />
          </div>

          <!-- Collapsible Fine-Tune X / Y Framing Panel -->
          <div
            v-if="showFineTune"
            data-testid="fine-tune-panel"
            class="pt-2 border-t border-surface-border space-y-2"
          >
            <div
              v-for="half in fineTuneHalves"
              :key="half"
              class="bg-surface-card border border-surface-border p-2 space-y-1.5"
            >
              <div
                v-if="fineTuneHalves.length > 1"
                class="flex items-center justify-between text-[11px] font-semibold text-slate-300"
              >
                <span>{{ half === 'top' ? 'Top' : 'Bottom' }}</span>
                <span class="font-mono-numbers text-accent-400"
                  >{{ getHalfZoom(half).toFixed(2) }}x</span
                >
              </div>

              <!-- Horizontal (Left / Right) -->
              <div class="space-y-1">
                <div class="flex items-center justify-between text-[11px]">
                  <label
                    :for="`fine-tune-x-slider-${half}`"
                    class="text-slate-300 font-medium"
                    >Left / Right</label
                  >
                  <span class="font-mono-numbers text-slate-200 font-medium"
                    >{{ getHalfOffset(half, 'x') }}%</span
                  >
                </div>
                <div class="flex items-center gap-1.5">
                  <button
                    type="button"
                    :data-testid="`fine-tune-x-dec-${half}`"
                    :aria-label="`Move ${half} speaker left`"
                    class="cursor-pointer w-7 h-7 flex items-center justify-center border border-surface-border bg-surface-panel text-slate-200 hover:text-white hover:border-white/30 active:bg-surface-card active:border-accent-500/60 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                    @click="nudgeAxis(half, -1, 0)"
                  >
                    -
                  </button>
                  <input
                    :id="`fine-tune-x-slider-${half}`"
                    :data-testid="`fine-tune-x-slider-${half}`"
                    type="range"
                    min="-50"
                    max="50"
                    step="1"
                    :value="getHalfOffset(half, 'x')"
                    class="flex-1 h-1.5 bg-surface-border accent-accent-500 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                    @input="onOffsetSliderInput(half, 'x', $event)"
                  />
                  <button
                    type="button"
                    :data-testid="`fine-tune-x-inc-${half}`"
                    :aria-label="`Move ${half} speaker right`"
                    class="cursor-pointer w-7 h-7 flex items-center justify-center border border-surface-border bg-surface-panel text-slate-200 hover:text-white hover:border-white/30 active:bg-surface-card active:border-accent-500/60 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                    @click="nudgeAxis(half, 1, 0)"
                  >
                    +
                  </button>
                </div>
              </div>

              <!-- Vertical (Up / Down, requires zoom > 1.0x) -->
              <div class="space-y-1">
                <div class="flex items-center justify-between text-[11px]">
                  <label
                    :for="`fine-tune-y-slider-${half}`"
                    class="font-medium"
                    :class="
                      isVerticalLocked(half)
                        ? 'text-slate-400'
                        : 'text-slate-300'
                    "
                    >Up / Down</label
                  >
                  <span
                    class="font-mono-numbers font-medium"
                    :class="
                      isVerticalLocked(half)
                        ? 'text-slate-400'
                        : 'text-slate-200'
                    "
                  >
                    {{
                      isVerticalLocked(half)
                        ? 'Locked (1.0x)'
                        : `${getHalfOffset(half, 'y')}%`
                    }}
                  </span>
                </div>
                <div class="flex items-center gap-1.5">
                  <button
                    type="button"
                    :data-testid="`fine-tune-y-dec-${half}`"
                    :aria-label="`Move ${half} speaker up`"
                    :disabled="isVerticalLocked(half)"
                    class="w-7 h-7 flex items-center justify-center border border-surface-border bg-surface-panel text-slate-200 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                    :class="
                      isVerticalLocked(half)
                        ? 'opacity-45 cursor-not-allowed'
                        : 'cursor-pointer hover:text-white hover:border-white/30 active:bg-surface-card active:border-accent-500/60'
                    "
                    @click="nudgeAxis(half, 0, -1)"
                  >
                    -
                  </button>
                  <input
                    :id="`fine-tune-y-slider-${half}`"
                    :data-testid="`fine-tune-y-slider-${half}`"
                    type="range"
                    min="-50"
                    max="50"
                    step="1"
                    :value="
                      isVerticalLocked(half) ? 0 : getHalfOffset(half, 'y')
                    "
                    :disabled="isVerticalLocked(half)"
                    class="flex-1 h-1.5 bg-surface-border accent-accent-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                    :class="
                      isVerticalLocked(half)
                        ? 'opacity-45 cursor-not-allowed'
                        : 'cursor-pointer'
                    "
                    @input="onOffsetSliderInput(half, 'y', $event)"
                  />
                  <button
                    type="button"
                    :data-testid="`fine-tune-y-inc-${half}`"
                    :aria-label="`Move ${half} speaker down`"
                    :disabled="isVerticalLocked(half)"
                    class="w-7 h-7 flex items-center justify-center border border-surface-border bg-surface-panel text-slate-200 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                    :class="
                      isVerticalLocked(half)
                        ? 'opacity-45 cursor-not-allowed'
                        : 'cursor-pointer hover:text-white hover:border-white/30 active:bg-surface-card active:border-accent-500/60'
                    "
                    @click="nudgeAxis(half, 0, 1)"
                  >
                    +
                  </button>
                </div>
              </div>
            </div>

            <p class="text-[11px] text-slate-400 leading-snug">
              Drag canvas panes or use arrow keys (hold Shift for 5%).
            </p>
          </div>

          <!-- Row 4: Footer Actions -->
          <div
            class="flex items-center justify-between gap-1.5 pt-1 border-t border-surface-border/70"
          >
            <div class="flex items-center gap-1">
              <button
                type="button"
                data-testid="fine-tune-toggle-btn"
                :aria-expanded="showFineTune"
                class="cursor-pointer px-2 py-1 text-[11px] font-medium border border-surface-border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                :class="
                  showFineTune
                    ? 'bg-surface-panel text-white border-white/30 hover:border-white/50 active:bg-surface-dark'
                    : 'bg-surface-card text-slate-300 hover:text-white active:bg-surface-panel'
                "
                @click="showFineTune = !showFineTune"
              >
                Fine-Tune
              </button>
              <button
                type="button"
                data-testid="hud-reset-btn"
                :disabled="isTargetAtDefault"
                class="px-2 py-1 text-[11px] font-medium border border-surface-border bg-surface-card text-slate-300 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                :class="
                  isTargetAtDefault
                    ? 'opacity-45 cursor-not-allowed'
                    : 'cursor-pointer hover:text-white hover:border-white/30 active:bg-surface-panel active:text-white'
                "
                @click="handleReset"
              >
                Reset
              </button>
            </div>

            <div class="flex items-center gap-1">
              <button
                type="button"
                data-testid="hud-cancel-btn"
                class="cursor-pointer px-2 py-1 text-[11px] font-medium border border-surface-border bg-surface-card text-slate-300 hover:text-white hover:border-white/30 active:bg-surface-panel active:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                @click="handleCancel"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="hud-done-btn"
                class="cursor-pointer px-2.5 py-1 text-[11px] font-semibold bg-accent-500 text-surface-dark hover:bg-accent-400 active:bg-accent-600 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400"
                @click="handleDone"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import {
  areSplitZoomsEqual,
  isDefaultSplitZoom
} from '../../composables/useSplitFramingMode';
import {
  getArrowKeyDelta,
  useDraggableHud
} from '../../composables/useDraggableHud';
import { useClipperState } from '../../composables/useClipperState';
import type { SplitFramingHalf, SplitFramingTarget } from '../../types/clipper';

interface Props {
  isCurrentSplit: boolean;
}

const props = defineProps<Props>();

const state = useClipperState();

const showFineTune = ref(false);
const hudRef = ref<HTMLElement | null>(null);
const dragHandleRef = ref<HTMLElement | null>(null);

const TARGET_OPTIONS: ReadonlyArray<{ id: SplitFramingTarget; label: string }> =
  [
    { id: 'both', label: 'Both' },
    { id: 'top', label: 'Top' },
    { id: 'bottom', label: 'Bottom' }
  ];

const ZOOM_PRESETS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 1.0, label: '1.0x' },
  { value: 1.25, label: '1.25x' },
  { value: 1.5, label: '1.5x' },
  { value: 2.0, label: '2.0x' }
];

const currentTarget = computed<SplitFramingTarget>(
  () => state.splitFramingTarget?.value ?? 'both'
);

const isBothMixed = computed<boolean>(
  () => currentTarget.value === 'both' && Boolean(state.isSplitZoomMixed?.value)
);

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
  position: computed(() => state.splitFramingHudPosition?.value ?? null),
  setPosition: pos => state.setSplitFramingHudPosition?.(pos),
  resetPosition: () => state.resetSplitFramingHudPosition?.(),
  reclampTriggers: [showFineTune, currentTarget, () => props.isCurrentSplit]
});

function getHalfZoom(half: SplitFramingHalf): number {
  return half === 'top'
    ? (state.splitZoomTop?.value ?? 1.0)
    : (state.splitZoomBottom?.value ?? 1.0);
}

function getHalfOffset(half: SplitFramingHalf, axis: 'x' | 'y'): number {
  const raw =
    half === 'top'
      ? axis === 'x'
        ? state.splitOffsetXTop?.value
        : state.splitOffsetYTop?.value
      : axis === 'x'
        ? state.splitOffsetXBottom?.value
        : state.splitOffsetYBottom?.value;
  return Math.round(raw ?? 0);
}

function isVerticalLocked(half: SplitFramingHalf): boolean {
  return isDefaultSplitZoom(getHalfZoom(half));
}

const paneConfigs = computed(() =>
  (['top', 'bottom'] as const).map(half => {
    const zoom = getHalfZoom(half);
    return {
      half,
      label: half === 'top' ? 'Top' : 'Bottom',
      zoom,
      zoomLabel: `${zoom.toFixed(2)}x`,
      isTargeted: currentTarget.value === 'both' || currentTarget.value === half
    };
  })
);

const fineTuneHalves = computed<SplitFramingHalf[]>(() =>
  currentTarget.value === 'both' ? ['top', 'bottom'] : [currentTarget.value]
);

const activeZoom = computed<number | null>(() => {
  if (state.activeSplitZoomValue) {
    return state.activeSplitZoomValue.value;
  }
  if (isBothMixed.value) return null;
  return currentTarget.value === 'bottom'
    ? getHalfZoom('bottom')
    : getHalfZoom('top');
});

const zoomReadoutLabel = computed<string>(() =>
  activeZoom.value === null ? 'Mixed' : `${activeZoom.value.toFixed(2)}x`
);

const sliderZoomValue = computed<number>(() => {
  if (activeZoom.value !== null) {
    return activeZoom.value;
  }
  return (
    Math.round(((getHalfZoom('top') + getHalfZoom('bottom')) / 2) * 20) / 20
  );
});

const isTargetAtDefault = computed<boolean>(() =>
  Boolean(state.isSplitTargetAtDefault?.value)
);

function isPresetActive(presetValue: number): boolean {
  if (isBothMixed.value) return false;
  return areSplitZoomsEqual(sliderZoomValue.value, presetValue);
}

function selectTarget(target: SplitFramingTarget) {
  state.setSplitFramingTarget?.(target);
}

function handleZoomPreset(presetZoom: number) {
  state.applySplitZoom?.(presetZoom);
}

function onZoomSliderInput(event: Event) {
  if (!(event.target instanceof HTMLInputElement)) return;
  const parsed = Number(event.target.value);
  if (Number.isFinite(parsed)) {
    state.applySplitZoom?.(parsed);
  }
}

function onOffsetSliderInput(
  half: SplitFramingHalf,
  axis: 'x' | 'y',
  event: Event
) {
  if (!(event.target instanceof HTMLInputElement)) return;
  const parsed = Number(event.target.value);
  if (Number.isFinite(parsed)) {
    state.setSplitOffset?.(half, axis, parsed);
  }
}

function nudgeAxis(half: SplitFramingHalf, dx: number, dy: number) {
  state.nudgeSplitOffset?.(dx, dy, half);
}

function handleJumpToSplit() {
  state.jumpToSplitFrame?.();
}

function handleReset() {
  state.resetSplitFraming?.('target');
}

function handleCancel() {
  state.cancelSplitFramingMode?.();
}

function handleDone() {
  state.exitSplitFramingMode?.();
}

function hasOpenModalOverlay(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector('dialog[open], [aria-modal="true"]'));
}

function onSplitFramingKeydown(e: KeyboardEvent) {
  if (
    e.defaultPrevented ||
    state.isEditorLocked?.value ||
    hasOpenModalOverlay()
  ) {
    return;
  }

  if (e.key === 'Escape') {
    e.preventDefault();
    handleDone();
    return;
  }

  // Allow Spacebar playback even while focus rests on HUD range sliders
  if (
    (e.key === ' ' || e.code === 'Space') &&
    e.target instanceof HTMLInputElement &&
    e.target.type === 'range'
  ) {
    e.preventDefault();
    if (state.isPlaying) {
      state.isPlaying.value = !state.isPlaying.value;
    }
    return;
  }

  if (!props.isCurrentSplit) return;

  if (
    e.target instanceof HTMLInputElement ||
    e.target instanceof HTMLTextAreaElement ||
    e.target instanceof HTMLSelectElement ||
    (e.target instanceof HTMLElement && e.target.isContentEditable)
  ) {
    return;
  }

  const step = e.shiftKey ? 5 : 1;
  const delta = getArrowKeyDelta(e.key, step);
  if (!delta) return;

  e.preventDefault();
  state.nudgeSplitOffset?.(delta.dx, delta.dy);
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onSplitFramingKeydown);
  }
});

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onSplitFramingKeydown);
  }
});
</script>

<style scoped>
@media (pointer: coarse) {
  .framing-overlay-root button,
  .framing-hud-panel button {
    min-height: 44px;
    min-width: 44px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .framing-overlay-root *,
  .framing-hud-panel,
  .framing-hud-panel * {
    transition-duration: 0ms !important;
  }
}
</style>
