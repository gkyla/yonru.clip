<template>
  <div class="space-y-4">
    <!-- Video Layout Mode (Target Ratio) -->
    <div>
      <h2
        class="text-[10px] uppercase tracking-widest text-slate-500 font-bold mb-1.5 flex items-center justify-between"
      >
        <span>Video Layout Mode</span>
        <Icon name="ri:aspect-ratio-line" class="text-slate-400" />
      </h2>
      <div class="grid grid-cols-2 gap-1.5">
        <button
          class="bg-surface-dark/50 border border-surface-border rounded-lg p-1.5 text-center text-[9px] font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-1 hover:bg-surface-card cursor-pointer"
          :class="
            (state.videoLayout?.value || 'vertical') === 'vertical'
              ? 'border-accent-500 text-accent-500 bg-accent-500/5 shadow-[inset_0_0_8px_rgba(255,215,0,0.1)]'
              : 'text-slate-400 hover:border-accent-500/40 hover:text-white'
          "
          @click="
            state.videoLayout ? (state.videoLayout.value = 'vertical') : null
          "
        >
          <Icon name="ri:smartphone-line" class="text-xs shrink-0" />
          <span>Vertical (9:16)</span>
        </button>
        <button
          class="bg-surface-dark/50 border border-surface-border rounded-lg p-1.5 text-center text-[9px] font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-1 hover:bg-surface-card cursor-pointer"
          :class="
            state.videoLayout?.value === 'landscape'
              ? 'border-accent-500 text-accent-500 bg-accent-500/5 shadow-[inset_0_0_8px_rgba(255,215,0,0.1)]'
              : 'text-slate-400 hover:border-accent-500/40 hover:text-white'
          "
          @click="
            state.videoLayout ? (state.videoLayout.value = 'landscape') : null
          "
        >
          <Icon name="ri:landscape-line" class="text-xs shrink-0" />
          <span>Landscape (Fit)</span>
        </button>
      </div>
    </div>

    <!-- Landscape Background Treatment (Landscape Only) -->
    <Transition
      :css="false"
      @enter="onCropEnter"
      @after-enter="onCropAfterEnter"
      @leave="onCropLeave"
    >
      <div v-if="state.videoLayout?.value === 'landscape'" class="space-y-3">
        <hr class="border-surface-border/40" />
        <div>
          <h2
            class="text-[10px] uppercase tracking-widest text-slate-500 font-bold mb-1.5 flex items-center justify-between"
          >
            <span>Background Treatment</span>
            <Icon name="ri:drop-line" class="text-slate-400" />
          </h2>
          <div class="grid grid-cols-2 gap-1.5">
            <button
              class="bg-surface-dark/50 border border-surface-border rounded-lg p-1.5 text-center text-[9px] font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-1 hover:bg-surface-card cursor-pointer"
              :class="
                (state.landscapeBackground?.value || 'black') === 'black'
                  ? 'border-accent-500 text-accent-500 bg-accent-500/5 shadow-[inset_0_0_8px_rgba(255,215,0,0.1)]'
                  : 'text-slate-400 hover:border-accent-500/40 hover:text-white'
              "
              @click="
                state.landscapeBackground
                  ? (state.landscapeBackground.value = 'black')
                  : null
              "
            >
              <Icon name="ri:contrast-drop-line" class="text-xs shrink-0" />
              <span>Solid Black</span>
            </button>
            <button
              class="bg-surface-dark/50 border border-surface-border rounded-lg p-1.5 text-center text-[9px] font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-1 hover:bg-surface-card cursor-pointer"
              :class="
                state.landscapeBackground?.value === 'blur'
                  ? 'border-accent-500 text-accent-500 bg-accent-500/5 shadow-[inset_0_0_8px_rgba(255,215,0,0.1)]'
                  : 'text-slate-400 hover:border-accent-500/40 hover:text-white'
              "
              @click="
                state.landscapeBackground
                  ? (state.landscapeBackground.value = 'blur')
                  : null
              "
            >
              <Icon name="ri:blur-off-line" class="text-xs shrink-0" />
              <span>Blurred Video</span>
            </button>
          </div>
        </div>

        <!-- Blurred Video Fine-Tuning Sliders -->
        <div
          v-if="state.landscapeBackground?.value === 'blur'"
          class="space-y-2.5 pt-1 border-t border-surface-border/30"
        >
          <!-- Blur Radius Slider -->
          <div>
            <div
              class="flex items-center justify-between text-[9px] uppercase tracking-wider font-bold mb-1"
            >
              <span class="text-slate-400">Blur Radius</span>
              <span class="text-accent-500 font-mono"
                >{{ state.landscapeBlurRadius?.value ?? 25 }}px</span
              >
            </div>
            <input
              v-if="state.landscapeBlurRadius"
              v-model.number="state.landscapeBlurRadius.value"
              type="range"
              min="5"
              max="50"
              step="1"
              class="w-full h-1 bg-surface-dark rounded-lg appearance-none cursor-pointer accent-accent-500"
            />
          </div>

          <!-- Overlay Dimming / Darkness Slider -->
          <div>
            <div
              class="flex items-center justify-between text-[9px] uppercase tracking-wider font-bold mb-1"
            >
              <span class="text-slate-400">Dimming Overlay</span>
              <span class="text-accent-500 font-mono"
                >{{ state.landscapeDarkness?.value ?? 35 }}%</span
              >
            </div>
            <input
              v-if="state.landscapeDarkness"
              v-model.number="state.landscapeDarkness.value"
              type="range"
              min="0"
              max="80"
              step="5"
              class="w-full h-1 bg-surface-dark rounded-lg appearance-none cursor-pointer accent-accent-500"
            />
          </div>
        </div>
      </div>
    </Transition>

    <!-- Crop Mode (Vertical Only) -->
    <Transition
      :css="false"
      @enter="onCropEnter"
      @after-enter="onCropAfterEnter"
      @leave="onCropLeave"
    >
      <div
        v-if="(state.videoLayout?.value || 'vertical') === 'vertical'"
        class="space-y-3"
      >
        <hr class="border-surface-border/40" />
        <div>
          <h2
            class="text-[10px] uppercase tracking-widest text-slate-500 font-bold mb-1.5 flex items-center justify-between"
          >
            <span>Crop Mode</span>
            <Icon name="ri:crop-line" class="text-slate-400" />
          </h2>
          <div class="grid grid-cols-2 gap-1.5">
            <button
              class="bg-surface-dark/50 border border-surface-border rounded-lg p-1.5 text-center text-[9px] font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-1 hover:bg-surface-card cursor-pointer"
              :class="
                state.cropMode?.value === 'face_tracking'
                  ? 'border-accent-500 text-accent-500 bg-accent-500/5 shadow-[inset_0_0_8px_rgba(255,215,0,0.1)]'
                  : 'text-slate-400 hover:border-accent-500/40 hover:text-white'
              "
              @click="state.cropMode.value = 'face_tracking'"
            >
              <Icon name="ri:scan-line" class="text-xs shrink-0" />
              <span>Face Track</span>
            </button>
            <button
              class="bg-surface-dark/50 border border-surface-border rounded-lg p-1.5 text-center text-[9px] font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-1 hover:bg-surface-card cursor-pointer"
              :class="
                state.cropMode?.value === 'manual'
                  ? 'border-accent-500 text-accent-500 bg-accent-500/5 shadow-[inset_0_0_8px_rgba(255,215,0,0.1)]'
                  : 'text-slate-400 hover:border-accent-500/40 hover:text-white'
              "
              @click="state.cropMode.value = 'manual'"
            >
              <Icon name="ri:drag-move-2-line" class="text-xs shrink-0" />
              <span>Manual Pan</span>
            </button>
          </div>
        </div>

        <Transition
          :css="false"
          @enter="onSlideEnter"
          @after-enter="onSlideAfterEnter"
          @leave="onSlideLeave"
        >
          <div
            v-if="state.cropMode?.value === 'manual'"
            class="overflow-hidden space-y-2"
          >
            <div
              class="bg-surface-dark/50 border border-surface-border rounded-xl p-2 mt-2"
            >
              <label
                class="text-[9px] text-slate-400 flex justify-between uppercase font-bold tracking-wider mb-1"
              >
                <span>Horizontal Position</span>
                <span class="mono text-accent-500 font-bold"
                  >{{ Math.round(state.cropPercentX?.value ?? 50) }}%</span
                >
              </label>
              <input
                v-if="state.cropPercentX"
                v-model.number="state.cropPercentX.value"
                type="range"
                min="0"
                max="100"
                step="1"
                class="w-full accent-accent-500 h-1 bg-surface-border rounded-lg appearance-none cursor-pointer"
              />
              <div
                class="flex justify-between text-[8px] text-slate-500 mt-0.5 mono font-bold"
              >
                <span>LEFT</span>
                <span>CENTER</span>
                <span>RIGHT</span>
              </div>
            </div>
          </div>
        </Transition>

        <Transition :css="false" @enter="onFadeEnter" @leave="onFadeLeave">
          <div
            v-if="state.cropMode?.value === 'face_tracking'"
            class="overflow-hidden space-y-2 mt-2"
          >
            <div
              v-if="isCurrentSplit || hasAnySplit"
              data-testid="split-framing-summary-card"
              class="bg-surface-dark/70 border border-surface-border p-2.5 space-y-2"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-semibold text-white">
                  Split Speaker Framing
                </span>
                <span
                  data-testid="split-framing-status-tag"
                  class="text-[11px] font-medium"
                  :class="isCurrentSplit ? 'text-accent-400' : 'text-slate-400'"
                >
                  {{
                    isCurrentSplit ? 'Split active' : 'Applies to split shots'
                  }}
                </span>
              </div>

              <div class="space-y-0.5">
                <p
                  data-testid="split-zoom-summary"
                  class="text-xs font-mono-numbers text-slate-200 font-medium"
                >
                  {{ splitZoomSummaryLabel }}
                </p>
                <p
                  v-if="hasSplitOffsetAdjustment"
                  data-testid="split-offset-summary"
                  class="text-[11px] text-slate-400"
                >
                  Offset adjusted
                </p>
              </div>

              <div class="flex items-center gap-1.5 pt-0.5">
                <button
                  type="button"
                  data-testid="adjust-split-framing-btn"
                  class="flex-1 cursor-pointer py-1.5 px-2.5 text-xs font-semibold border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                  :class="
                    isSplitFramingActive
                      ? 'bg-surface-panel border-accent-500 text-accent-400 hover:bg-surface-card active:bg-surface-dark active:border-accent-400'
                      : 'bg-accent-500 border-accent-500 text-surface-dark hover:bg-accent-400 active:bg-accent-600'
                  "
                  @click="toggleSplitFramingMode"
                >
                  {{
                    isSplitFramingActive ? 'Finish Framing' : 'Adjust on Canvas'
                  }}
                </button>
                <button
                  v-if="hasCustomSplitFraming"
                  type="button"
                  data-testid="reset-split-framing-btn"
                  title="Reset All Zoom & Framing"
                  class="cursor-pointer py-1.5 px-2.5 text-xs font-medium border border-surface-border bg-surface-card text-slate-300 hover:text-white hover:border-white/30 active:bg-surface-panel active:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                  @click="handleResetSplitFraming"
                >
                  Reset
                </button>
              </div>
            </div>

            <p v-else class="text-xs text-slate-400 leading-relaxed">
              Face Track follows the active speaker automatically. Split framing
              unlocks when two speakers appear in wide shots.
            </p>
          </div>
        </Transition>
      </div>
    </Transition>

    <hr class="border-surface-border/40" />

    <!-- Safe Zone Overlay -->
    <div>
      <h2
        class="text-[10px] uppercase tracking-widest text-slate-500 font-bold mb-2 flex items-center justify-between"
      >
        <span>Safe Zone Overlay</span>
        <Icon name="ri:layout-grid-line" class="text-slate-400" />
      </h2>
      <div class="space-y-2.5">
        <!-- Platform Selector Grid -->
        <div class="grid grid-cols-4 gap-1.5">
          <button
            v-for="platform in [
              { id: 'none', label: 'None', icon: 'ri:eye-off-line' },
              { id: 'tiktok', label: 'TikTok', icon: 'ri:tiktok-fill' },
              {
                id: 'reels',
                label: 'Reels',
                icon: 'ri:instagram-line'
              },
              {
                id: 'shorts',
                label: 'Shorts',
                icon: 'ri:youtube-fill'
              }
            ]"
            :key="platform.id"
            class="bg-surface-dark/50 border border-surface-border rounded-lg py-1.5 px-1 text-center text-[8.5px] font-bold uppercase tracking-wider transition-all grid place-items-center gap-1 hover:bg-surface-card cursor-pointer"
            :class="
              activeSafeZone === platform.id
                ? 'border-accent-500 text-accent-500 bg-accent-500/5 shadow-[inset_0_0_8px_rgba(255,215,0,0.1)]'
                : 'text-slate-400 hover:border-accent-500/40 hover:text-white'
            "
            @click="activeSafeZone = platform.id"
          >
            <Icon :name="platform.icon" class="text-xs" />
            <span>{{ platform.label }}</span>
          </button>
        </div>

        <!-- Customizations (only visible if platform is selected) -->
        <div
          v-if="activeSafeZone !== 'none'"
          class="space-y-2.5 pt-2 border-t border-surface-border/30 animate-in fade-in duration-150"
        >
          <div>
            <label
              class="text-[9px] text-slate-400 flex justify-between mb-1 font-bold uppercase tracking-wider"
            >
              <span>Overlay Opacity</span>
              <span class="mono text-accent-500 bg-accent-500/10 px-1 rounded"
                >{{ safeZoneOpacity }}%</span
              >
            </label>
            <input
              v-model.number="safeZoneOpacity"
              type="range"
              min="10"
              max="100"
              step="5"
              class="w-full accent-accent-500 h-1 bg-surface-border rounded-lg appearance-none cursor-pointer"
            />
          </div>

          <div>
            <label
              class="text-[9px] text-slate-400 flex items-center justify-between mb-1 font-bold uppercase tracking-wider"
            >
              <span>Overlay Color</span>
              <div
                class="w-3 h-3 rounded border border-white/20"
                :style="{ background: safeZoneColor }"
              ></div>
            </label>
            <div class="flex gap-1.5 flex-wrap">
              <button
                v-for="c in [
                  '#000000',
                  '#ef4444',
                  '#3b82f6',
                  '#10b981',
                  '#f59e0b'
                ]"
                :key="'sz-color-' + c"
                class="w-5 h-5 rounded-md border-2 transition-all hover:scale-110 cursor-pointer"
                :class="
                  safeZoneColor === c
                    ? 'border-accent-500 scale-110'
                    : 'border-transparent'
                "
                :style="{ background: c }"
                @click="safeZoneColor = c"
              ></button>
              <input
                v-model="safeZoneColor"
                type="color"
                class="w-5 h-5 rounded-md border-0 cursor-pointer bg-transparent"
                title="Custom color"
              />
            </div>
          </div>
        </div>
      </div>
    </div>

    <hr class="border-surface-border/40" />

    <!-- Positioning & Y-Offset -->
    <div class="space-y-2.5">
      <h2
        class="text-[10px] uppercase tracking-widest text-slate-500 font-bold flex items-center justify-between"
      >
        <span>Subtitle Positioning</span>
        <Icon name="ri:align-center" class="text-slate-400" />
      </h2>

      <div class="grid grid-cols-3 gap-1.5">
        <button
          v-for="pos in ['top', 'center', 'bottom']"
          :key="pos"
          :disabled="state.renderStatus?.value === 'rendering'"
          class="bg-surface-dark/50 border border-surface-border rounded-lg p-1.5 text-center text-[9px] font-bold tracking-wider transition-all flex items-center justify-center capitalize hover:bg-surface-card disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          :class="
            state.subtitlePosition?.value === pos
              ? 'border-accent-500 text-accent-500 bg-accent-500/5 shadow-[inset_0_0_8px_rgba(255,215,0,0.1)]'
              : 'text-slate-400 hover:border-accent-500/40 hover:text-white'
          "
          @click="state.subtitlePosition.value = pos"
        >
          {{ pos }}
        </button>
      </div>

      <!-- Auto-Adaptive Subtitle Placement Toggle -->
      <div
        class="bg-surface-dark/40 border border-surface-border/80 rounded-xl p-2.5 space-y-1.5"
      >
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-1.5">
            <Icon name="ri:magic-line" class="text-accent-500 text-xs" />
            <span class="text-[10px] text-slate-300 font-bold"
              >Auto-Adaptive Subtitle</span
            >
          </div>
          <button
            type="button"
            class="w-8 h-4 rounded-full transition-colors relative flex items-center p-0.5 cursor-pointer"
            :class="
              (state.autoAdaptiveSubtitles?.value ?? true)
                ? 'bg-accent-500'
                : 'bg-surface-border'
            "
            @click="toggleAutoAdaptiveSubtitles"
          >
            <div
              class="w-3 h-3 rounded-full bg-black shadow-md transition-transform transform"
              :class="
                (state.autoAdaptiveSubtitles?.value ?? true)
                  ? 'translate-x-4'
                  : 'translate-x-0'
              "
            ></div>
          </button>
        </div>
        <p class="text-[10.5px] text-slate-400 leading-tight">
          {{
            (state.autoAdaptiveSubtitles?.value ?? true)
              ? 'Automatically positions to center when in split mode.'
              : 'Fixed to custom position presets regardless of video framing.'
          }}
        </p>
      </div>

      <div
        class="bg-surface-dark/40 border border-surface-border/80 rounded-xl p-2 space-y-1"
      >
        <div class="flex justify-between items-center">
          <span
            class="text-[9px] text-slate-400 font-bold uppercase tracking-wider"
            >Y-Offset (Vertical)</span
          >
          <span
            class="mono text-[9px] text-accent-500 font-bold bg-accent-500/10 px-1 rounded"
            >{{ state.subtitleOffset?.value }}px</span
          >
        </div>
        <input
          v-if="state.subtitleOffset"
          v-model.number="state.subtitleOffset.value"
          :disabled="state.renderStatus?.value === 'rendering'"
          type="range"
          min="0"
          max="500"
          class="w-full accent-accent-500 h-1 bg-surface-border rounded-lg appearance-none cursor-pointer disabled:opacity-30"
        />
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, useAttrs } from 'vue';
import { useClipperState } from '../../composables/useClipperState';
import {
  areSplitZoomsEqual,
  isDefaultSplitZoom
} from '../../composables/useSplitFramingMode';
import {
  hasSplitFramingInCropMap,
  isSplitFramingAtTimelineTime
} from '../../utils/timelineHelpers';

const props = defineProps({
  clipperState: {
    type: Object,
    default: null
  }
});

const attrs = useAttrs();

let defaultState = null;
try {
  defaultState = useClipperState();
} catch {
  // Graceful fallback for test environments
}

const state = props.clipperState || attrs.state || defaultState;

const activeSafeZone = state?.activeSafeZone;
const safeZoneOpacity = state?.safeZoneOpacity;
const safeZoneColor = state?.safeZoneColor;

const isCurrentSplit = computed(() => {
  if (!state?.cropMap?.value || state.cropMap.value.length === 0) return false;
  const coverActive = Boolean(
    state.coverEnabled?.value ?? state.thumbnailEnabled?.value ?? false
  );
  const coverDur = Math.max(
    0,
    Number(state.coverDuration?.value ?? state.thumbnailDuration?.value) || 0
  );
  return isSplitFramingAtTimelineTime(
    state.cropMap.value,
    state.currentTime?.value || 0,
    coverActive,
    coverDur,
    state.timelineTracks?.value ?? []
  );
});

const hasAnySplit = computed(() => {
  return hasSplitFramingInCropMap(state?.cropMap?.value);
});

function toggleAutoAdaptiveSubtitles() {
  if (state?.autoAdaptiveSubtitles) {
    state.autoAdaptiveSubtitles.value = !state.autoAdaptiveSubtitles.value;
  }
}

const splitZoomTopVal = computed(() => state?.splitZoomTop?.value ?? 1.0);
const splitZoomBottomVal = computed(() => state?.splitZoomBottom?.value ?? 1.0);

const hasSplitOffsetAdjustment = computed(() =>
  Boolean(state?.hasSplitOffsetAdjustment?.value)
);

const hasCustomSplitFraming = computed(() =>
  Boolean(state?.hasCustomSplitFraming?.value)
);

const splitZoomSummaryLabel = computed(() => {
  const top = splitZoomTopVal.value;
  const bottom = splitZoomBottomVal.value;
  if (isDefaultSplitZoom(top) && isDefaultSplitZoom(bottom)) {
    return 'Default (1.00x)';
  }
  if (areSplitZoomsEqual(top, bottom)) {
    return `Both ${top.toFixed(2)}x`;
  }
  return `Top ${top.toFixed(2)}x / Bottom ${bottom.toFixed(2)}x`;
});

const isSplitFramingActive = computed(() =>
  Boolean(state?.splitFramingMode?.value)
);

function toggleSplitFramingMode() {
  if (isSplitFramingActive.value) {
    state?.exitSplitFramingMode?.();
    return;
  }
  state?.enterSplitFramingMode?.();
}

function handleResetSplitFraming() {
  state?.resetSplitFraming?.('all');
}

function onCropEnter(el, done) {
  el.style.height = '0px';
  el.style.opacity = '0';
  el.style.overflow = 'hidden';
  el.style.marginTop = '0px';
  void el.offsetHeight; // trigger reflow

  const targetHeight = el.scrollHeight;
  el.style.transition =
    'height 0.3s cubic-bezier(0.32, 0.72, 0, 1), opacity 0.25s ease-out, margin-top 0.3s cubic-bezier(0.32, 0.72, 0, 1)';
  el.style.height = `${targetHeight}px`;
  el.style.opacity = '1';
  el.style.marginTop = '';

  let finished = false;
  const handleEnd = e => {
    if (e && e.target !== el) return;
    if (!finished) {
      finished = true;
      el.removeEventListener('transitionend', handleEnd);
      done();
    }
  };
  el.addEventListener('transitionend', handleEnd);
  setTimeout(() => handleEnd(), 350);
}

function onCropAfterEnter(el) {
  el.style.height = '';
  el.style.opacity = '';
  el.style.overflow = '';
  el.style.marginTop = '';
  el.style.transition = '';
}

function onCropLeave(el, done) {
  el.style.height = `${el.offsetHeight}px`;
  el.style.opacity = '1';
  el.style.overflow = 'hidden';
  void el.offsetHeight; // trigger reflow

  el.style.transition =
    'height 0.28s cubic-bezier(0.32, 0.72, 0, 1), opacity 0.22s ease-in, margin-top 0.28s cubic-bezier(0.32, 0.72, 0, 1)';
  el.style.height = '0px';
  el.style.opacity = '0';
  el.style.marginTop = '0px';

  let finished = false;
  const handleEnd = e => {
    if (e && e.target !== el) return;
    if (!finished) {
      finished = true;
      el.removeEventListener('transitionend', handleEnd);
      done();
    }
  };
  el.addEventListener('transitionend', handleEnd);
  setTimeout(() => handleEnd(), 330);
}

function onSlideEnter(el, done) {
  el.style.height = '0px';
  el.style.opacity = '0';
  el.style.overflow = 'hidden';
  void el.offsetHeight; // trigger reflow

  const targetHeight = el.scrollHeight;
  el.style.transition =
    'height 0.3s cubic-bezier(0.32, 0.72, 0, 1), opacity 0.25s ease-out';
  el.style.height = `${targetHeight}px`;
  el.style.opacity = '1';

  let finished = false;
  const handleEnd = e => {
    if (e && e.target !== el) return;
    if (!finished) {
      finished = true;
      el.removeEventListener('transitionend', handleEnd);
      done();
    }
  };
  el.addEventListener('transitionend', handleEnd);
  setTimeout(() => handleEnd(), 350);
}

function onSlideAfterEnter(el) {
  el.style.height = '';
  el.style.opacity = '';
  el.style.overflow = '';
  el.style.transition = '';
}

function onSlideLeave(el, done) {
  el.style.height = `${el.offsetHeight}px`;
  el.style.opacity = '1';
  el.style.overflow = 'hidden';
  void el.offsetHeight; // trigger reflow

  el.style.transition =
    'height 0.25s cubic-bezier(0.32, 0.72, 0, 1), opacity 0.2s ease-in';
  el.style.height = '0px';
  el.style.opacity = '0';

  let finished = false;
  const handleEnd = e => {
    if (e && e.target !== el) return;
    if (!finished) {
      finished = true;
      el.removeEventListener('transitionend', handleEnd);
      done();
    }
  };
  el.addEventListener('transitionend', handleEnd);
  setTimeout(() => handleEnd(), 300);
}

function onFadeEnter(el, done) {
  el.style.height = '0px';
  el.style.opacity = '0';
  el.style.overflow = 'hidden';
  void el.offsetHeight;

  const targetHeight = el.scrollHeight;
  el.style.transition =
    'height 0.25s cubic-bezier(0.32, 0.72, 0, 1), opacity 0.22s ease-out';
  el.style.height = `${targetHeight}px`;
  el.style.opacity = '1';

  let finished = false;
  const handleEnd = () => {
    if (!finished) {
      finished = true;
      el.removeEventListener('transitionend', handleEnd);
      done();
    }
  };
  el.addEventListener('transitionend', handleEnd);
  setTimeout(handleEnd, 300);
}

function onFadeLeave(el, done) {
  el.style.height = `${el.offsetHeight}px`;
  el.style.opacity = '1';
  el.style.overflow = 'hidden';
  void el.offsetHeight;

  el.style.transition =
    'height 0.2s cubic-bezier(0.32, 0.72, 0, 1), opacity 0.15s ease-in';
  el.style.height = '0px';
  el.style.opacity = '0';

  let finished = false;
  const handleEnd = () => {
    if (!finished) {
      finished = true;
      el.removeEventListener('transitionend', handleEnd);
      done();
    }
  };
  el.addEventListener('transitionend', handleEnd);
  setTimeout(handleEnd, 250);
}
</script>
