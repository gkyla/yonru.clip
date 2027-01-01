<template>
  <Transition
    enter-active-class="transition duration-300 ease-out"
    enter-from-class="opacity-0"
    enter-to-class="opacity-100"
    leave-active-class="transition duration-200 ease-in"
    leave-from-class="opacity-100"
    leave-to-class="opacity-0"
  >
    <div
      v-show="isOverlayVisible"
      data-testid="clip-preparation-overlay"
      class="absolute inset-0 z-[70] bg-[#060608]/95 backdrop-blur-md flex flex-col items-center justify-center text-center p-4 sm:p-6 select-none overflow-hidden"
    >
      <div
        v-if="state.jobStatus.value === 'error'"
        role="alert"
        aria-live="assertive"
        class="w-full max-w-md flex flex-col items-center justify-center"
      >
        <div
          class="w-20 h-20 rounded-full border-2 border-rose-500/40 bg-rose-500/10 flex items-center justify-center mb-6"
        >
          <Icon
            name="ri:error-warning-fill"
            class="text-3xl text-rose-400"
            aria-hidden="true"
          />
        </div>

        <h2
          class="text-xl sm:text-2xl font-bold tracking-tight text-white mb-2"
        >
          Extraction Failed
        </h2>
        <p class="text-slate-400 text-sm max-w-md mb-8 px-2 leading-relaxed">
          {{
            state.jobError.value ||
            'An unexpected error occurred during clip preparation.'
          }}
        </p>

        <div class="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            class="min-h-[44px] sm:min-h-[40px] px-5 py-2 rounded-none border border-surface-border bg-surface-dark hover:bg-white/[0.06] active:bg-white/[0.1] text-xs font-semibold text-slate-300 hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/80 focus-visible:ring-offset-2 focus-visible:ring-offset-[#060608]"
            @click="emit('error-back')"
          >
            Go Back
          </button>
          <button
            v-if="state.activeHook.value"
            type="button"
            class="min-h-[44px] sm:min-h-[40px] px-5 py-2 rounded-none bg-rose-600 hover:bg-rose-500 active:bg-rose-700 text-white text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#060608]"
            @click="emit('error-retry')"
          >
            <Icon name="ri:refresh-line" class="text-sm" aria-hidden="true" />
            <span>{{
              state.hasLocalVideo?.value ? 'Retry Cut' : 'Retry Fetch'
            }}</span>
          </button>
        </div>
      </div>

      <div
        v-else
        role="status"
        aria-live="polite"
        class="w-full max-w-md flex flex-col items-center justify-center"
      >
        <!-- Centerpiece indicator -->
        <div class="w-20 h-20 mb-6 relative flex items-center justify-center">
          <div
            v-if="isReadyComplete"
            class="w-20 h-20 rounded-full border-2 border-accent-500/60 bg-accent-500/10 flex items-center justify-center"
          >
            <Icon
              name="ri:check-double-fill"
              class="text-3xl text-accent-400"
              aria-hidden="true"
            />
          </div>
          <div
            v-else
            class="w-20 h-20 rounded-full border-2 border-white/10 bg-surface-card/60 relative flex items-center justify-center"
          >
            <div
              class="overlay-spinner-arc absolute inset-[-2px] rounded-full border-2 border-transparent border-t-accent-500"
              aria-hidden="true"
            ></div>
            <Icon
              :name="activeStageIcon"
              class="text-2xl text-accent-400"
              aria-hidden="true"
            />
          </div>
        </div>

        <!-- Title & subtitle -->
        <h2
          class="text-xl sm:text-2xl font-bold tracking-tight text-white mb-2"
        >
          {{ statusHeading }}
        </h2>
        <p class="text-slate-400 text-sm max-w-sm mb-8 leading-relaxed">
          {{ statusDescription }}
        </p>

        <div
          v-if="props.pipelineStep === 'fetching' && !isReadyComplete"
          data-testid="fetch-progress-bar"
          class="w-full max-w-xs h-1.5 bg-white/10 rounded-full overflow-hidden -mt-4 mb-6"
        >
          <div
            class="h-full bg-accent-500 transition-all duration-300"
            :style="{ width: `${fetchProgressPercent}%` }"
          ></div>
        </div>

        <!-- Connected 3-stage pill stepper -->
        <ol
          aria-label="Clip preparation stages"
          class="flex items-center justify-center gap-2 sm:gap-2.5 mt-0 mx-0 mb-10 flex-nowrap list-none p-0"
        >
          <template v-for="(stage, idx) in preparationStages" :key="stage.id">
            <li
              data-testid="pipeline-stepper-stage"
              :aria-current="
                getStageState(idx) === 'active' ? 'step' : undefined
              "
              class="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border text-xs font-semibold tracking-wide transition-colors duration-300 whitespace-nowrap"
              :class="stagePillClasses(getStageState(idx))"
            >
              <Icon
                :name="
                  getStageState(idx) === 'completed'
                    ? 'ri:check-line'
                    : stage.icon
                "
                class="text-sm"
                :class="
                  getStageState(idx) === 'completed' ? 'text-accent-400' : ''
                "
                aria-hidden="true"
              />
              <span>{{ stage.label }}</span>
            </li>
            <li
              v-if="idx < preparationStages.length - 1"
              aria-hidden="true"
              class="w-6 sm:w-8 h-px transition-colors duration-300"
              :class="
                idx < pipelineStepIdx
                  ? 'bg-accent-500/45'
                  : 'bg-surface-border/70'
              "
            ></li>
          </template>
        </ol>

        <!-- Processing Hook metadata card -->
        <div
          v-if="state?.activeHook?.value"
          data-testid="processing-hook-card"
          class="w-full max-w-sm bg-surface-card border border-surface-border rounded-none px-5 py-3.5 text-center"
        >
          <p class="text-[11px] font-medium text-slate-400 mb-1">
            Processing Hook
          </p>
          <p class="text-white font-semibold text-sm truncate">
            {{ state?.activeHook?.value?.theme || 'Untitled Hook' }}
          </p>
          <p class="text-slate-400 text-xs mt-1 font-mono tabular-nums">
            {{ state?.formatDuration(state?.activeHook?.value?.start) }} -
            {{ state?.formatDuration(state?.activeHook?.value?.end) }}
          </p>
        </div>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { formatCompactDuration } from '../../utils/pipelineProgress';
import {
  isTinyASREngine,
  TINYASR_BADGE_LABEL
} from '../../utils/transcriptionEngines';

type StageState = 'active' | 'completed' | 'pending';

const props = defineProps<{
  pipelineStep: string;
  pipelineStepIdx: number;
}>();

const emit = defineEmits<{
  (e: 'error-back' | 'error-retry'): void;
}>();

const state = useClipperState();
const isOverlayVisible = useState<boolean>('isOverlayVisible', () => false);

const isFetchingFlow = computed(
  () =>
    props.pipelineStep === 'fetching' ||
    (!state.hasLocalVideo?.value && props.pipelineStep !== 'cutting')
);

const preparationStages = computed(() => [
  isFetchingFlow.value
    ? { id: 'fetch', label: 'Fetch', icon: 'ri:download-cloud-2-line' }
    : { id: 'cut', label: 'Cut', icon: 'ri:scissors-cut-line' },
  { id: 'transcribe', label: 'Transcribe', icon: 'ri:mic-ai-line' },
  { id: 'ready', label: 'Ready', icon: 'ri:check-double-line' }
]);

const fetchProgressPercent = computed(() =>
  Math.min(100, Math.max(0, Math.round(state.downloadPercent?.value ?? 0)))
);

const isFetchFromCache = computed(() => state.fetchFromCache?.value === true);

const formattedFetchEta = computed(() => {
  if (isFetchFromCache.value) return null;
  const raw = state.fetchEtaSeconds?.value;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return null;
  }
  return formatCompactDuration(raw);
});

const isReadyComplete = computed(
  () => state.jobStatus.value === 'ready' && !state.isMediaLoading?.value
);

const isTinyASR = computed(() =>
  isTinyASREngine(state.transcriptionEngine?.value)
);

const whisperModelLabel = computed(() =>
  (state.whisperModel?.value || '').trim().toUpperCase()
);

const activeTranscriberLabel = computed(() =>
  isTinyASR.value ? TINYASR_BADGE_LABEL : whisperModelLabel.value
);

const activeStageIcon = computed(() => {
  if (props.pipelineStep === 'fetching') return 'ri:download-cloud-2-fill';
  if (props.pipelineStep === 'cutting') return 'ri:scissors-cut-fill';
  if (props.pipelineStep === 'transcribing') return 'ri:mic-ai-fill';
  return 'ri:movie-2-fill';
});

const statusHeading = computed(() => {
  if (props.pipelineStep === 'fetching') return 'Fetching Clip';
  if (props.pipelineStep === 'cutting') return 'Cutting Hook';
  if (props.pipelineStep === 'transcribing') {
    return activeTranscriberLabel.value
      ? `Transcribing (${activeTranscriberLabel.value})`
      : 'Transcribing';
  }
  if (state.isMediaLoading?.value) return 'Loading Media...';
  return 'Ready!';
});

const statusDescription = computed(() => {
  if (props.pipelineStep === 'fetching') {
    if (isFetchFromCache.value) {
      return 'Preparing clip from cached stream...';
    }
    if (fetchProgressPercent.value > 0) {
      return formattedFetchEta.value
        ? `Downloading clip segment (${fetchProgressPercent.value}%, ~${formattedFetchEta.value} left)...`
        : `Downloading clip segment (${fetchProgressPercent.value}%)...`;
    }
    return 'Downloading clip segment...';
  }
  if (props.pipelineStep === 'cutting') {
    return 'Extracting clip from cached 1080p video via local FFmpeg...';
  }
  if (props.pipelineStep === 'transcribing') {
    if (isTinyASR.value) {
      const tinyEst =
        state.hardwareProfile?.value?.engine_estimates?.tinyasr
          ?.estimated_seconds;
      return tinyEst
        ? `Running TinyASR (~${tinyEst}s/60s) for word-level timestamps...`
        : 'Running TinyASR for word-level timestamps...';
    }
    return whisperModelLabel.value
      ? `Running Whisper ${whisperModelLabel.value} for word-level timestamps...`
      : 'Running Whisper for word-level timestamps...';
  }
  if (state.isMediaLoading?.value) {
    return 'Synchronizing assets and buffering video stream...';
  }
  return 'Finalizing assets and preparing editor...';
});

function getStageState(idx: number): StageState {
  if (idx < 2 && props.pipelineStepIdx > idx) return 'completed';
  if (idx === 2 ? props.pipelineStepIdx >= 2 : props.pipelineStepIdx === idx) {
    return 'active';
  }
  return 'pending';
}

function stagePillClasses(stageState: StageState): string {
  if (stageState === 'active') {
    return 'bg-accent-500/15 border-accent-500/70 text-accent-400';
  }
  if (stageState === 'completed') {
    return 'bg-surface-card border-white/15 text-slate-200';
  }
  return 'bg-surface-dark/60 border-surface-border/70 text-slate-400';
}
</script>

<style scoped>
@keyframes overlaySpin {
  to {
    transform: rotate(360deg);
  }
}

.overlay-spinner-arc {
  animation: overlaySpin 1s linear infinite;
}

@media (prefers-reduced-motion: reduce) {
  .overlay-spinner-arc {
    animation-duration: 6s;
  }
}
</style>
