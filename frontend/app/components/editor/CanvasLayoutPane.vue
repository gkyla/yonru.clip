<template>
  <div class="space-y-4">
    <!-- Video Layout Mode (Primary 3-tile selector) -->
    <div>
      <h2
        class="text-[10px] uppercase tracking-widest text-slate-400 font-bold mb-1.5 flex items-center justify-between"
      >
        <span>Video Layout Mode</span>
        <Icon
          name="ri:aspect-ratio-line"
          aria-hidden="true"
          class="text-slate-400"
        />
      </h2>
      <div
        role="group"
        aria-label="Video layout mode"
        class="grid grid-cols-3 gap-1.5"
      >
        <button
          v-for="option in VIDEO_LAYOUT_OPTIONS"
          :key="option.id"
          type="button"
          :aria-pressed="
            isModeOptionActive('videoLayout', option.id, 'vertical')
          "
          :class="getModeTileClasses('videoLayout', option.id, 'vertical')"
          @click="selectModeOption('videoLayout', option.id)"
        >
          <Icon
            :name="option.icon"
            aria-hidden="true"
            class="text-base shrink-0"
          />
          <span>{{ option.label }}</span>
        </button>
      </div>
    </div>

    <!-- Gaming Split Summary Card (Gaming Split Only) -->
    <Transition
      :css="false"
      @enter="onCropEnter"
      @after-enter="onCropAfterEnter"
      @leave="onCropLeave"
    >
      <div v-if="state.videoLayout?.value === 'gaming_split'" class="space-y-3">
        <hr class="border-surface-border/40" />

        <div
          data-testid="gaming-split-summary-card"
          class="bg-surface-dark/60 border border-surface-border rounded-xl p-3 space-y-2.5"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-semibold text-white"> Gaming Split </span>
            <span
              data-testid="gaming-split-status-tag"
              class="text-[11px] font-medium"
              :class="
                isGamingFramingActive || hasClipFacecamOverride
                  ? 'text-accent-400'
                  : 'text-slate-400'
              "
            >
              {{ gamingSplitStatusLabel }}
            </span>
          </div>

          <p
            data-testid="gaming-split-summary-text"
            class="text-xs font-mono-numbers text-slate-200 leading-relaxed"
          >
            {{ gamingSplitSummaryLabel }}
          </p>

          <div class="flex items-center gap-1.5 pt-0.5">
            <button
              type="button"
              data-testid="adjust-gaming-framing-btn"
              class="flex-1 cursor-pointer rounded-lg py-1.5 px-2.5 text-xs font-semibold border transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              :class="
                isGamingFramingActive
                  ? 'bg-surface-panel border-accent-500 text-accent-400 hover:bg-surface-card'
                  : 'bg-accent-500 border-accent-500 text-surface-dark hover:bg-accent-400 active:bg-accent-600'
              "
              @click="toggleGamingFramingMode"
            >
              {{
                isGamingFramingActive ? 'Finish Framing' : 'Adjust on Canvas'
              }}
            </button>
            <button
              v-if="hasCustomGamingFraming"
              type="button"
              data-testid="reset-gaming-framing-btn"
              title="Reset Gaming Split layout and clip override"
              class="cursor-pointer rounded-lg py-1.5 px-2.5 text-xs font-medium border border-surface-border bg-surface-card text-slate-300 hover:text-white hover:border-white/30 active:bg-surface-panel transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              @click="handleResetGamingFraming"
            >
              Reset
            </button>
          </div>
        </div>
      </div>
    </Transition>

    <!-- Landscape Background Treatment (Standalone Landscape Fit Only) -->
    <Transition
      :css="false"
      @enter="onCropEnter"
      @after-enter="onCropAfterEnter"
      @leave="onCropLeave"
    >
      <div v-if="showBackgroundTreatment" class="space-y-3">
        <hr class="border-surface-border/40" />
        <div>
          <h2
            class="text-[10px] uppercase tracking-widest text-slate-400 font-bold mb-1.5 flex items-center justify-between"
          >
            <span>Background Treatment</span>
            <Icon
              name="ri:drop-line"
              aria-hidden="true"
              class="text-slate-400"
            />
          </h2>
          <div
            role="group"
            aria-label="Background treatment"
            class="grid grid-cols-2 gap-1 rounded-xl border border-surface-border bg-surface-dark/60 p-1"
          >
            <button
              v-for="option in LANDSCAPE_BACKGROUND_OPTIONS"
              :key="option.id"
              type="button"
              :aria-pressed="
                isModeOptionActive('landscapeBackground', option.id, 'black')
              "
              :class="
                getSegmentClasses('landscapeBackground', option.id, 'black')
              "
              @click="selectModeOption('landscapeBackground', option.id)"
            >
              <Icon
                :name="option.icon"
                aria-hidden="true"
                class="text-sm shrink-0"
              />
              <span>{{ option.label }}</span>
            </button>
          </div>
        </div>

        <!-- Blurred Video Fine-Tuning Sliders -->
        <div
          v-if="state.landscapeBackground?.value === 'blur'"
          class="bg-surface-dark/50 border border-surface-border rounded-xl p-2.5 space-y-2.5"
        >
          <!-- Blur Radius Slider -->
          <div>
            <div
              class="flex items-center justify-between text-[9px] uppercase tracking-wider font-bold mb-1"
            >
              <label for="landscape-blur-radius-slider" class="text-slate-300"
                >Blur Radius</label
              >
              <span
                class="text-accent-400 font-mono-numbers bg-accent-500/10 px-1.5 py-0.5 rounded"
                >{{ state.landscapeBlurRadius?.value ?? 25 }}px</span
              >
            </div>
            <input
              v-if="state.landscapeBlurRadius"
              id="landscape-blur-radius-slider"
              v-model.number="state.landscapeBlurRadius.value"
              type="range"
              min="5"
              max="50"
              step="1"
              class="w-full h-1.5 bg-surface-border rounded-lg appearance-none cursor-pointer accent-accent-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
            />
          </div>

          <!-- Overlay Dimming / Darkness Slider -->
          <div>
            <div
              class="flex items-center justify-between text-[9px] uppercase tracking-wider font-bold mb-1"
            >
              <label for="landscape-dimming-slider" class="text-slate-300"
                >Dimming Overlay</label
              >
              <span
                class="text-accent-400 font-mono-numbers bg-accent-500/10 px-1.5 py-0.5 rounded"
                >{{ state.landscapeDarkness?.value ?? 35 }}%</span
              >
            </div>
            <input
              v-if="state.landscapeDarkness"
              id="landscape-dimming-slider"
              v-model.number="state.landscapeDarkness.value"
              type="range"
              min="0"
              max="80"
              step="5"
              class="w-full h-1.5 bg-surface-border rounded-lg appearance-none cursor-pointer accent-accent-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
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
            class="text-[10px] uppercase tracking-widest text-slate-400 font-bold mb-1.5 flex items-center justify-between"
          >
            <span>Crop Mode</span>
            <Icon
              name="ri:crop-line"
              aria-hidden="true"
              class="text-slate-400"
            />
          </h2>
          <div
            role="group"
            aria-label="Crop mode"
            class="grid grid-cols-2 gap-1 rounded-xl border border-surface-border bg-surface-dark/60 p-1"
          >
            <button
              v-for="option in CROP_MODE_OPTIONS"
              :key="option.id"
              type="button"
              :aria-pressed="isModeOptionActive('cropMode', option.id)"
              :class="getSegmentClasses('cropMode', option.id)"
              @click="selectModeOption('cropMode', option.id)"
            >
              <Icon
                :name="option.icon"
                aria-hidden="true"
                class="text-sm shrink-0"
              />
              <span>{{ option.label }}</span>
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
              class="bg-surface-dark/50 border border-surface-border rounded-xl p-2.5 mt-1"
            >
              <label
                for="vertical-crop-pan-slider"
                class="text-[9px] text-slate-300 flex justify-between uppercase font-bold tracking-wider mb-1.5"
              >
                <span>Horizontal Position</span>
                <span class="font-mono-numbers text-accent-400 font-bold"
                  >{{ Math.round(state.cropPercentX?.value ?? 50) }}%</span
                >
              </label>
              <input
                v-if="state.cropPercentX"
                id="vertical-crop-pan-slider"
                v-model.number="state.cropPercentX.value"
                type="range"
                min="0"
                max="100"
                step="1"
                class="w-full accent-accent-500 h-1.5 bg-surface-border rounded-lg appearance-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              />
              <div
                class="flex justify-between text-[8px] text-slate-400 mt-1 font-mono-numbers font-bold"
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
            class="overflow-hidden space-y-2 mt-1"
          >
            <div
              v-if="isCurrentSplit || hasAnySplit"
              data-testid="split-framing-summary-card"
              class="bg-surface-dark/60 border border-surface-border rounded-xl p-3 space-y-2.5"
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
                  class="flex-1 cursor-pointer rounded-lg py-1.5 px-2.5 text-xs font-semibold border transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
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
                  class="cursor-pointer rounded-lg py-1.5 px-2.5 text-xs font-medium border border-surface-border bg-surface-card text-slate-300 hover:text-white hover:border-white/30 active:bg-surface-panel active:text-white transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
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

    <!-- Subtitle Positioning & Y-Offset -->
    <div class="space-y-2.5">
      <h2
        class="text-[10px] uppercase tracking-widest text-slate-400 font-bold flex items-center justify-between"
      >
        <span>Subtitle Positioning</span>
        <Icon
          name="ri:align-center"
          aria-hidden="true"
          class="text-slate-400"
        />
      </h2>

      <div
        role="group"
        aria-label="Subtitle position"
        class="grid grid-cols-3 gap-1 rounded-xl border border-surface-border bg-surface-dark/60 p-1"
      >
        <button
          v-for="pos in ['top', 'center', 'bottom']"
          :key="pos"
          type="button"
          :disabled="state.renderStatus?.value === 'rendering'"
          :aria-pressed="state.subtitlePosition?.value === pos"
          class="rounded-lg py-1.5 px-2 text-center text-[11px] font-semibold transition-colors motion-reduce:transition-none flex items-center justify-center capitalize disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
          :class="
            state.subtitlePosition?.value === pos
              ? 'bg-accent-500 text-surface-dark'
              : 'text-slate-300 hover:bg-surface-card hover:text-white'
          "
          @click="state.subtitlePosition.value = pos"
        >
          {{ pos }}
        </button>
      </div>

      <!-- Auto-Adaptive Subtitle Placement Toggle -->
      <div
        class="bg-surface-dark/50 border border-surface-border rounded-xl p-2.5 space-y-1.5"
      >
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5">
            <Icon
              name="ri:align-vertically"
              aria-hidden="true"
              class="text-accent-400 text-sm"
            />
            <span class="text-[11px] text-slate-200 font-semibold"
              >Auto-Adaptive Subtitle</span
            >
          </div>
          <button
            type="button"
            role="switch"
            :aria-checked="state.autoAdaptiveSubtitles?.value ?? true"
            aria-label="Toggle auto-adaptive subtitle placement"
            class="w-8 h-4 rounded-full transition-colors motion-reduce:transition-none relative flex items-center p-0.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
            :class="
              (state.autoAdaptiveSubtitles?.value ?? true)
                ? 'bg-accent-500'
                : 'bg-surface-border'
            "
            @click="toggleAutoAdaptiveSubtitles"
          >
            <span
              class="w-3 h-3 rounded-full bg-black shadow-md transition-transform motion-reduce:transition-none transform"
              :class="
                (state.autoAdaptiveSubtitles?.value ?? true)
                  ? 'translate-x-4'
                  : 'translate-x-0'
              "
            ></span>
          </button>
        </div>
        <p class="text-[11px] text-slate-400 leading-snug">
          {{ autoAdaptiveSubtitleHint }}
        </p>
      </div>

      <div
        class="bg-surface-dark/50 border border-surface-border rounded-xl p-2.5 space-y-1.5"
      >
        <div class="flex justify-between items-center">
          <label
            for="subtitle-y-offset-slider"
            class="text-[9px] text-slate-300 font-bold uppercase tracking-wider"
            >Y-Offset (Vertical)</label
          >
          <span
            class="font-mono-numbers text-[10px] text-accent-400 font-bold bg-accent-500/10 px-1.5 py-0.5 rounded"
            >{{ state.subtitleOffset?.value }}px</span
          >
        </div>
        <input
          v-if="state.subtitleOffset"
          id="subtitle-y-offset-slider"
          v-model.number="state.subtitleOffset.value"
          :disabled="state.renderStatus?.value === 'rendering'"
          type="range"
          min="0"
          max="500"
          class="w-full accent-accent-500 h-1.5 bg-surface-border rounded-lg appearance-none cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
        />
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, useAttrs } from 'vue';
import {
  DEFAULT_FACECAM_MODE,
  DEFAULT_FACECAM_POSITION,
  GAMEPLAY_PAN_X_DEFAULT,
  GAMING_SPLIT_RATIO_DEFAULT,
  clampGamingSplitRatio
} from '@yonru/remotion';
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

const MODE_TILE_BASE_CLASS =
  'border rounded-xl py-2 px-1.5 min-h-[44px] text-center text-[9px] font-bold uppercase tracking-wider leading-tight transition-colors motion-reduce:transition-none flex flex-col items-center justify-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-offset-1 focus-visible:ring-offset-surface-dark';

const MODE_TILE_ACTIVE_CLASS =
  'border-accent-500 text-accent-400 bg-accent-500/10 hover:bg-accent-500/15';

const MODE_TILE_INACTIVE_CLASS =
  'bg-surface-dark/50 border-surface-border text-slate-300 hover:bg-surface-card hover:border-white/30 hover:text-white';

const SEGMENT_BASE_CLASS =
  'rounded-lg py-1.5 px-2 min-h-[32px] text-[11px] font-semibold transition-colors motion-reduce:transition-none flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500';

const SEGMENT_ACTIVE_CLASS = 'bg-accent-500 text-surface-dark';

const SEGMENT_INACTIVE_CLASS =
  'text-slate-300 hover:bg-surface-card hover:text-white';

const VIDEO_LAYOUT_OPTIONS = [
  { id: 'vertical', label: 'Vertical (9:16)', icon: 'ri:smartphone-line' },
  { id: 'landscape', label: 'Landscape (Fit)', icon: 'ri:tv-2-line' },
  { id: 'gaming_split', label: 'Gaming Split', icon: 'ri:layout-top-2-line' }
];

const CROP_MODE_OPTIONS = [
  { id: 'face_tracking', label: 'Face Track', icon: 'ri:body-scan-line' },
  { id: 'manual', label: 'Manual Pan', icon: 'ri:expand-left-right-line' }
];

const LANDSCAPE_BACKGROUND_OPTIONS = [
  { id: 'black', label: 'Solid Black', icon: 'ri:square-fill' },
  { id: 'blur', label: 'Blurred Video', icon: 'ri:mist-line' }
];

function isModeOptionActive(stateKey, optionId, fallbackId = null) {
  return (state?.[stateKey]?.value || fallbackId) === optionId;
}

function getModeTileClasses(stateKey, optionId, fallbackId = null) {
  return isModeOptionActive(stateKey, optionId, fallbackId)
    ? [MODE_TILE_BASE_CLASS, MODE_TILE_ACTIVE_CLASS]
    : [MODE_TILE_BASE_CLASS, MODE_TILE_INACTIVE_CLASS];
}

function getSegmentClasses(stateKey, optionId, fallbackId = null) {
  return isModeOptionActive(stateKey, optionId, fallbackId)
    ? [SEGMENT_BASE_CLASS, SEGMENT_ACTIVE_CLASS]
    : [SEGMENT_BASE_CLASS, SEGMENT_INACTIVE_CLASS];
}

function selectModeOption(stateKey, optionId) {
  if (state?.[stateKey]) {
    state[stateKey].value = optionId;
  }
}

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

// Standalone Landscape (Fit) keeps Background Treatment inline; Gaming Split moves it into the HUD
const showBackgroundTreatment = computed(
  () => (state?.videoLayout?.value || 'vertical') === 'landscape'
);

const isGamingFramingActive = computed(
  () =>
    Boolean(state?.gamingFramingMode?.value) ||
    Boolean(state?.facecamRegionEditMode?.value)
);

const hasClipFacecamOverride = computed(() =>
  Boolean(state?.hasClipFacecamOverride?.value ?? state?.facecamBox?.value)
);

const gamingSplitRatioPercent = computed(() =>
  Math.round(clampGamingSplitRatio(state?.gamingSplitRatio?.value) * 100)
);

const facecamPositionVal = computed(() =>
  state?.facecamPosition?.value === 'bottom' ? 'bottom' : 'top'
);
const facecamModeVal = computed(() =>
  state?.facecamMode?.value === 'fit' ? 'fit' : 'fill'
);
const gameplayModeVal = computed(() =>
  state?.gameplayMode?.value === 'fit' ? 'fit' : 'fill'
);

const gamingSplitStatusLabel = computed(() => {
  if (isGamingFramingActive.value) return 'Editing';
  if (hasClipFacecamOverride.value) return 'Clip override';
  return 'From source';
});

const gamingSplitSummaryLabel = computed(() => {
  const pos = facecamPositionVal.value === 'bottom' ? 'Bottom' : 'Top';
  const ratio =
    facecamPositionVal.value === 'bottom'
      ? `${100 - gamingSplitRatioPercent.value}/${gamingSplitRatioPercent.value}`
      : `${gamingSplitRatioPercent.value}/${100 - gamingSplitRatioPercent.value}`;
  const cam = facecamModeVal.value === 'fit' ? 'Cam Fit' : 'Cam Fill';
  const game = gameplayModeVal.value === 'fit' ? 'Game Fit' : 'Game Fill';
  const parts = [`${pos} ${ratio}`, cam, game];
  if (facecamModeVal.value === 'fit' || gameplayModeVal.value === 'fit') {
    parts.push(state?.landscapeBackground?.value === 'blur' ? 'Blur' : 'Black');
  }
  return parts.join(' \u00b7 ');
});

const hasCustomGamingFraming = computed(() => {
  if (state?.hasCustomGamingFraming !== undefined) {
    return Boolean(state.hasCustomGamingFraming.value);
  }
  if (
    Math.abs(
      clampGamingSplitRatio(state?.gamingSplitRatio?.value) -
        GAMING_SPLIT_RATIO_DEFAULT
    ) > 0.001
  ) {
    return true;
  }
  if (facecamPositionVal.value !== DEFAULT_FACECAM_POSITION) return true;
  if (facecamModeVal.value !== DEFAULT_FACECAM_MODE) return true;
  if (gameplayModeVal.value !== 'fill') return true;
  if (
    Math.round(state?.gameplayPanX?.value ?? GAMEPLAY_PAN_X_DEFAULT) !==
    GAMEPLAY_PAN_X_DEFAULT
  ) {
    return true;
  }
  if (
    state?.facecamVerticalY?.value !== null &&
    state?.facecamVerticalY?.value !== undefined &&
    Math.abs(state.facecamVerticalY.value - 50) > 0.1
  ) {
    return true;
  }
  if (
    state?.gameplayVerticalY?.value !== null &&
    state?.gameplayVerticalY?.value !== undefined &&
    Math.abs(state.gameplayVerticalY.value - 50) > 0.1
  ) {
    return true;
  }
  if (state?.landscapeBackground?.value === 'blur') return true;
  if (
    state?.landscapeBlurRadius?.value !== undefined &&
    state.landscapeBlurRadius.value !== 25
  ) {
    return true;
  }
  if (
    state?.landscapeDarkness?.value !== undefined &&
    state.landscapeDarkness.value !== 35
  ) {
    return true;
  }
  return hasClipFacecamOverride.value;
});

const autoAdaptiveSubtitleHint = computed(() => {
  if (!(state?.autoAdaptiveSubtitles?.value ?? true)) {
    return 'Fixed to custom position presets regardless of video framing.';
  }
  if (state?.videoLayout?.value === 'gaming_split') {
    if (gameplayModeVal.value === 'fit') {
      return 'Centers subtitles on the seam or inside any vertical gap between frames.';
    }
    return 'Automatically anchors subtitles on the Gaming Split seam.';
  }
  return 'Automatically positions to center when in split mode.';
});

function toggleGamingFramingMode() {
  if (isGamingFramingActive.value) {
    state?.commitGamingFramingMode?.();
    return;
  }
  state?.enterGamingFramingMode?.({
    view: 'layout',
    sourceWidth: state?.videoSourceWidth?.value,
    sourceHeight: state?.videoSourceHeight?.value
  });
}

function handleResetGamingFraming() {
  state?.resetGamingFraming?.(
    state?.videoSourceWidth?.value,
    state?.videoSourceHeight?.value
  );
}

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
  void el.offsetHeight;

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
  void el.offsetHeight;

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
  void el.offsetHeight;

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
  void el.offsetHeight;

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
