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
      v-if="isVisible"
      data-testid="render-overlay"
      class="absolute inset-0 z-[70] bg-[#060608]/95 backdrop-blur-md flex flex-col items-center justify-center text-center p-4 sm:p-6 select-none overflow-hidden"
    >
      <div
        class="w-full max-w-lg flex flex-col items-center justify-center my-auto py-2"
      >
        <Transition
          mode="out-in"
          enter-active-class="transition duration-250 ease-out"
          enter-from-class="opacity-0"
          enter-to-class="opacity-100"
          leave-active-class="transition duration-200 ease-in"
          leave-from-class="opacity-100"
          leave-to-class="opacity-0"
        >
          <!-- State 1: Active Rendering -->
          <div
            v-if="renderStatus === 'rendering'"
            key="rendering"
            role="status"
            aria-live="polite"
            class="w-full flex flex-col items-center justify-center"
          >
            <!-- Centerpiece spinner -->
            <div
              class="w-20 h-20 mb-6 relative flex items-center justify-center"
            >
              <div
                class="w-20 h-20 rounded-full border-2 border-white/10 bg-surface-card/60 relative flex items-center justify-center"
              >
                <div
                  class="overlay-spinner-arc absolute inset-[-2px] rounded-full border-2 border-transparent border-t-accent-500"
                  aria-hidden="true"
                ></div>
                <Icon
                  :name="currentStageIcon"
                  class="text-2xl text-accent-400"
                  aria-hidden="true"
                />
              </div>
            </div>

            <!-- Title & subtitle -->
            <h2
              class="text-xl sm:text-2xl font-bold tracking-tight text-white mb-2"
            >
              {{ currentStageTitle }}
            </h2>
            <p
              class="text-slate-400 text-sm max-w-md mb-8 min-h-[20px] flex items-center justify-center"
            >
              <span class="truncate">{{ currentStatusMessage }}</span>
            </p>

            <!-- Connected 3-stage pill stepper -->
            <ol
              aria-label="Render stages"
              class="flex items-center justify-center gap-2 sm:gap-2.5 mt-0 mx-0 mb-10 flex-nowrap list-none p-0"
            >
              <template v-for="(stage, idx) in PIPELINE_STAGES" :key="stage.id">
                <li
                  data-testid="stepper-stage"
                  :aria-current="idx === activeStageIndex ? 'step' : undefined"
                  class="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border text-xs font-semibold tracking-wide transition-colors duration-300 whitespace-nowrap"
                  :class="stagePillClasses(idx)"
                >
                  <Icon
                    :name="
                      idx < activeStageIndex ? 'ri:check-line' : stage.icon
                    "
                    class="text-sm"
                    :class="idx < activeStageIndex ? 'text-accent-400' : ''"
                    aria-hidden="true"
                  />
                  <span>{{ stage.label }}</span>
                </li>
                <li
                  v-if="idx < PIPELINE_STAGES.length - 1"
                  aria-hidden="true"
                  class="w-6 sm:w-8 h-px transition-colors duration-300"
                  :class="
                    idx < activeStageIndex
                      ? 'bg-accent-500/45'
                      : 'bg-surface-border/70'
                  "
                ></li>
              </template>
            </ol>

            <!-- Telemetry & Progress Deck -->
            <div
              class="w-full bg-surface-card border border-surface-border rounded-none p-4 sm:p-5 mb-3 text-left"
            >
              <div class="flex items-center justify-between gap-3 mb-3">
                <div class="flex items-baseline gap-2.5 min-w-0">
                  <span
                    class="text-lg sm:text-xl font-bold tracking-tight text-accent-400 tabular-nums"
                  >
                    {{ Math.round(effectiveProgress) }}%
                  </span>
                  <span
                    v-if="
                      renderStage === 'rendering' &&
                      renderFrame > 0 &&
                      renderTotalFrames > 0
                    "
                    class="text-xs text-slate-300 tabular-nums truncate"
                  >
                    Frame {{ renderFrame }} / {{ renderTotalFrames }} (30 FPS)
                  </span>
                  <span v-else class="text-xs text-slate-400">
                    Remotion 30 FPS
                  </span>
                </div>

                <div
                  class="flex items-center gap-2.5 text-xs shrink-0 tabular-nums"
                >
                  <div class="flex items-center gap-1 text-slate-300">
                    <Icon
                      name="ri:time-line"
                      class="text-xs text-slate-400"
                      aria-hidden="true"
                    />
                    <span>{{ elapsedFormatted }}</span>
                  </div>
                  <div
                    v-if="etaFormatted"
                    class="flex items-center gap-1 text-slate-300"
                  >
                    <span class="text-surface-border" aria-hidden="true"
                      >|</span
                    >
                    <span class="text-slate-400">ETA</span>
                    <span class="text-accent-400 font-semibold">{{
                      etaFormatted
                    }}</span>
                  </div>
                  <div
                    v-else-if="
                      activeStageIndex === 0 ||
                      (activeStageIndex === 1 && renderFrame === 0)
                    "
                    class="text-slate-400 text-xs"
                  >
                    Preparing...
                  </div>
                </div>
              </div>

              <progress
                data-testid="render-progress-bar"
                :value="Math.round(effectiveProgress)"
                max="100"
                aria-label="Clip render progress"
                class="render-progress block w-full h-1.5 rounded-none"
              ></progress>
            </div>

            <!-- Quiet Pro Tips Strip -->
            <div
              class="w-full bg-surface-dark border border-surface-border rounded-none px-4 py-2.5 flex items-center gap-3 text-left min-h-[52px] sm:h-[52px]"
            >
              <div
                class="w-6 h-6 rounded-none bg-accent-500/10 border border-accent-500/25 flex items-center justify-center shrink-0"
              >
                <Icon
                  name="ri:lightbulb-line"
                  class="text-xs text-accent-400"
                  aria-hidden="true"
                />
              </div>
              <div class="flex-1 min-w-0 flex items-center">
                <Transition
                  mode="out-in"
                  enter-active-class="transition duration-200 ease-out"
                  enter-from-class="opacity-0"
                  leave-active-class="transition duration-150 ease-in"
                  leave-from-class="opacity-100"
                  leave-to-class="opacity-0"
                >
                  <p
                    :key="currentTipIndex"
                    class="text-xs text-slate-300 leading-snug line-clamp-2"
                  >
                    {{ PRO_TIPS[currentTipIndex] }}
                  </p>
                </Transition>
              </div>
            </div>
          </div>

          <!-- State 2: Done -->
          <div
            v-else-if="renderStatus === 'done'"
            key="done"
            role="status"
            aria-live="polite"
            class="w-full flex flex-col items-center justify-center"
          >
            <div
              class="w-20 h-20 rounded-full border-2 border-accent-500/60 bg-accent-500/10 flex items-center justify-center mb-6"
            >
              <Icon
                name="ri:check-double-fill"
                class="text-3xl text-accent-400"
                aria-hidden="true"
              />
            </div>

            <h2
              class="text-xl sm:text-2xl font-bold tracking-tight text-white mb-2"
            >
              Clip Rendered Successfully!
            </h2>
            <p class="text-slate-400 text-sm max-w-md mb-8">
              Rendered in
              <span
                class="text-accent-400 font-semibold font-mono tabular-nums"
                >{{ finalElapsedDuration }}</span
              >, Full HD 1080x1920 MP4
            </p>

            <div class="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                data-testid="preview-close-btn"
                class="min-h-[44px] sm:min-h-[40px] px-5 py-2 rounded-none border border-surface-border bg-surface-dark hover:bg-white/[0.06] active:bg-white/[0.1] text-xs font-semibold text-slate-300 hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/80 focus-visible:ring-offset-2 focus-visible:ring-offset-[#060608]"
                @click="dismissOverlay"
              >
                Preview / Close
              </button>
              <button
                type="button"
                data-testid="open-folder-btn"
                class="min-h-[44px] sm:min-h-[40px] px-5 py-2 rounded-none border border-surface-border bg-surface-card hover:bg-white/[0.08] active:bg-white/[0.12] disabled:opacity-50 disabled:cursor-not-allowed text-xs font-semibold text-slate-200 hover:text-white transition-colors cursor-pointer inline-flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/80 focus-visible:ring-offset-2 focus-visible:ring-offset-[#060608]"
                :disabled="isOpeningFolder"
                @click="handleOpenFolder"
              >
                <Icon
                  name="ri:folder-open-line"
                  class="text-sm text-accent-400"
                  aria-hidden="true"
                />
                <span>Open Folder</span>
              </button>
              <button
                type="button"
                data-testid="download-btn"
                class="min-h-[44px] sm:min-h-[40px] px-5 py-2 rounded-none bg-accent-500 hover:bg-accent-400 active:bg-accent-600 text-black text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#060608]"
                @click="downloadVideo"
              >
                <Icon
                  name="ri:download-2-fill"
                  class="text-sm"
                  aria-hidden="true"
                />
                <span>Download Video</span>
              </button>
            </div>
          </div>

          <!-- State 3: Error -->
          <div
            v-else-if="renderStatus === 'error'"
            key="error"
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
              Render Encountered an Issue
            </h2>
            <p class="text-slate-400 text-sm max-w-md mb-8 leading-relaxed">
              {{
                jobError ||
                'An unexpected error occurred during Remotion video rendering.'
              }}
            </p>

            <div class="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                data-testid="dismiss-error-btn"
                class="min-h-[44px] sm:min-h-[40px] px-5 py-2 rounded-none border border-surface-border bg-surface-dark hover:bg-white/[0.06] active:bg-white/[0.1] text-xs font-semibold text-slate-300 hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/80 focus-visible:ring-offset-2 focus-visible:ring-offset-[#060608]"
                @click="dismissOverlay"
              >
                Dismiss
              </button>
              <button
                type="button"
                data-testid="retry-render-btn"
                class="min-h-[44px] sm:min-h-[40px] px-5 py-2 rounded-none bg-rose-600 hover:bg-rose-500 active:bg-rose-700 text-white text-xs font-semibold transition-colors cursor-pointer inline-flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#060608]"
                @click="retryRender"
              >
                <Icon
                  name="ri:refresh-line"
                  class="text-sm"
                  aria-hidden="true"
                />
                <span>Retry Render</span>
              </button>
            </div>
          </div>
        </Transition>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';

const state = useClipperState();

// 3-Stage Canonical Pipeline Specification (aligned with PipelineOverlay.vue)
const PIPELINE_STAGES = [
  { id: 'bundle', label: 'Bundle', icon: 'ri:code-box-line' },
  { id: 'render', label: 'Render', icon: 'ri:film-line' },
  { id: 'encode', label: 'Encode', icon: 'ri:music-2-line' }
] as const;

const PRO_TIPS = [
  'Bold text with high-contrast outlines makes captions easier to read on mobile feeds.',
  'Short subtitle chunks of 1 to 3 words keep caption pacing crisp and readable.',
  "Check Social Safe Zones so platform UI buttons don't cover your captions.",
  'An Elastic Spring Pop animation adds energetic pacing in the opening 3 seconds.',
  'Automated audio bleeping helps protect clips from profanity mute filters on short-form platforms.',
  "Highlighting active spoken words guides your viewer's eye through every line."
];

// Reactive state references
const renderStatus = computed(() => state?.renderStatus?.value || 'idle');
const renderProgress = computed(() => state?.renderProgress?.value || 0);
const renderStage = computed(() => state?.renderStage?.value || '');
const renderEta = computed(() => state?.renderEta?.value || 0);
const renderFrame = computed(() => state?.renderFrame?.value || 0);
const renderTotalFrames = computed(() => state?.renderTotalFrames?.value || 0);
const jobError = computed(() => state?.jobError?.value || '');
const outputUrl = computed(() => state?.outputUrl?.value || null);

// Visibility
const isVisible = computed(() => {
  return (
    renderStatus.value === 'rendering' ||
    renderStatus.value === 'done' ||
    renderStatus.value === 'error'
  );
});

// Stage Mapping (3 Canonical Pipeline Stages)
const activeStageIndex = computed(() => {
  if (renderStatus.value === 'done') return 3;
  const stage = renderStage.value;
  if (stage === 'starting' || stage === 'bundling') return 0;
  if (stage === 'rendering') return 1;
  if (stage === 'encoding') return 2;
  return 0;
});

const currentStageIcon = computed(() => {
  if (activeStageIndex.value === 0) {
    return renderStage.value === 'starting'
      ? 'ri:folder-video-fill'
      : 'ri:code-box-fill';
  }
  if (activeStageIndex.value === 1) {
    return renderFrame.value === 0 ? 'ri:cpu-fill' : 'ri:film-fill';
  }
  if (activeStageIndex.value === 2) {
    return 'ri:music-2-fill';
  }
  return 'ri:movie-2-fill';
});

function stagePillClasses(idx: number): string {
  if (idx === activeStageIndex.value) {
    return 'bg-accent-500/15 border-accent-500/70 text-accent-400';
  }
  if (idx < activeStageIndex.value) {
    return 'bg-surface-card border-white/15 text-slate-200';
  }
  return 'bg-surface-dark/60 border-surface-border/70 text-slate-400';
}

const currentStageTitle = computed(() => {
  if (activeStageIndex.value === 0) {
    return renderStage.value === 'starting'
      ? 'Preparing Assets'
      : 'Bundling Assets';
  }
  if (activeStageIndex.value === 1) {
    return renderFrame.value === 0 ? 'Preparing Renderer' : 'Rendering Clip...';
  }
  if (activeStageIndex.value === 2) {
    return 'Encoding Clip...';
  }
  return 'Rendering Your Clip';
});

const currentStatusMessage = computed(() => {
  const stage = renderStage.value;
  if (stage === 'starting') {
    return 'Assembling clip timeline, tracks & style configurations...';
  }
  if (stage === 'bundling') {
    return 'Bundling Remotion React animation components...';
  }
  if (stage === 'rendering') {
    if (renderFrame.value === 0) {
      return 'Engine & Canvas Prep: Launching Chromium renderer & hydrating Google Fonts...';
    }
    return renderTotalFrames.value > 0
      ? `Frame Rendering: Processing frame ${renderFrame.value} of ${renderTotalFrames.value}...`
      : 'Frame Rendering: Processing high-fps frames with kinetic typography...';
  }
  if (stage === 'encoding') {
    return 'Encoding: Muxing audio bleeps & encoding final H.264 video...';
  }
  return 'Processing video export...';
});

// ----------------------------------------------------
// PERCEIVED PROGRESS MICRO-CREEP
// ----------------------------------------------------
const microCreepProgress = ref(0);
let microCreepTimer: ReturnType<typeof setInterval> | null = null;

function startMicroCreep() {
  stopMicroCreep();
  microCreepProgress.value = 15;
  microCreepTimer = setInterval(() => {
    if (
      renderStage.value === 'rendering' &&
      renderFrame.value === 0 &&
      microCreepProgress.value < 22
    ) {
      microCreepProgress.value += 0.3;
    }
  }, 400);
}

function stopMicroCreep() {
  if (microCreepTimer) {
    clearInterval(microCreepTimer);
    microCreepTimer = null;
  }
}

watch(
  [() => renderStage.value, () => renderFrame.value],
  ([newStage, newFrame]) => {
    if (newStage === 'rendering' && newFrame === 0) {
      startMicroCreep();
    } else {
      stopMicroCreep();
    }
  },
  { immediate: true }
);

const maxObservedProgress = ref(0);

const rawEffectiveProgress = computed(() => {
  if (renderStatus.value === 'done') return 100;
  let current = renderProgress.value;
  if (renderStage.value === 'rendering' && renderFrame.value === 0) {
    current = Math.max(current, microCreepProgress.value);
  } else if (renderStage.value === 'encoding') {
    current = Math.max(current, 96);
  }
  return current;
});

watch(
  rawEffectiveProgress,
  current => {
    if (current > maxObservedProgress.value) {
      maxObservedProgress.value = current;
    }
  },
  { immediate: true, flush: 'sync' }
);

const effectiveProgress = computed(() =>
  Math.max(rawEffectiveProgress.value, maxObservedProgress.value)
);

// ----------------------------------------------------
// TIMERS: ELAPSED TIME & DYNAMIC ETA
// ----------------------------------------------------
const elapsedMs = ref(0);
const finalElapsedDuration = ref('00:00');
let elapsedTicker: ReturnType<typeof setInterval> | null = null;
let renderStartTime = 0;

// Active countdown ETA ticker
const remainingEtaSeconds = ref<number | null>(null);
let etaTicker: ReturnType<typeof setInterval> | null = null;

function startEtaTicker() {
  stopEtaTicker();
  etaTicker = setInterval(() => {
    if (remainingEtaSeconds.value !== null && remainingEtaSeconds.value > 0) {
      remainingEtaSeconds.value -= 1;
    }
  }, 1000);
}

function stopEtaTicker() {
  if (etaTicker) {
    clearInterval(etaTicker);
    etaTicker = null;
  }
}

watch(
  () => renderEta.value,
  newEta => {
    if (newEta && newEta > 0) {
      remainingEtaSeconds.value = newEta;
    } else if (!newEta || newEta <= 0) {
      if (renderStage.value !== 'rendering' || renderFrame.value === 0) {
        remainingEtaSeconds.value = null;
      }
    }
  },
  { immediate: true }
);

function startElapsedTicker() {
  stopElapsedTicker();
  startEtaTicker();
  maxObservedProgress.value = 0;
  renderStartTime = Date.now();
  elapsedMs.value = 0;
  elapsedTicker = setInterval(() => {
    elapsedMs.value = Date.now() - renderStartTime;
  }, 100);
}

function stopElapsedTicker() {
  if (elapsedTicker) {
    clearInterval(elapsedTicker);
    elapsedTicker = null;
  }
  stopEtaTicker();
}

function formatDurationSeconds(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

const elapsedFormatted = computed(() => {
  return formatDurationSeconds(elapsedMs.value / 1000);
});

const etaFormatted = computed(() => {
  const eta =
    remainingEtaSeconds.value !== null
      ? remainingEtaSeconds.value
      : renderEta.value;
  if (!eta || eta <= 0) return null;
  if (eta >= 60) {
    const mins = Math.floor(eta / 60);
    const secs = eta % 60;
    return `~${mins}m ${secs}s remaining`;
  }
  return `~${eta}s remaining`;
});

watch(
  () => renderStatus.value,
  (newStatus, oldStatus) => {
    if (newStatus === 'rendering') {
      startElapsedTicker();
    } else if (oldStatus === 'rendering') {
      finalElapsedDuration.value = elapsedFormatted.value;
      stopElapsedTicker();
      stopMicroCreep();
    }
  },
  { immediate: true }
);

// ----------------------------------------------------
// ROTATING CREATOR PRO TIPS (4s cycle)
// ----------------------------------------------------
const currentTipIndex = ref(0);
let tipTimer: ReturnType<typeof setInterval> | null = null;

function startTipRotation() {
  stopTipRotation();
  tipTimer = setInterval(() => {
    currentTipIndex.value = (currentTipIndex.value + 1) % PRO_TIPS.length;
  }, 4000);
}

function stopTipRotation() {
  if (tipTimer) {
    clearInterval(tipTimer);
    tipTimer = null;
  }
}

onMounted(() => {
  startTipRotation();
});

onUnmounted(() => {
  stopTipRotation();
  stopElapsedTicker();
  stopMicroCreep();
});

// ----------------------------------------------------
// ACTIONS: DOWNLOAD, DISMISS, RETRY, OPEN FOLDER
// ----------------------------------------------------
const isOpeningFolder = ref(false);

async function handleOpenFolder() {
  if (!outputUrl.value || isOpeningFolder.value) return;
  isOpeningFolder.value = true;
  try {
    if (state?.openRenderFolder) {
      await state.openRenderFolder(outputUrl.value);
    }
  } finally {
    isOpeningFolder.value = false;
  }
}

function downloadVideo() {
  if (!outputUrl.value) return;
  const link = document.createElement('a');
  link.href = outputUrl.value;
  link.download = outputUrl.value.split('/').pop() || 'yonru_clip.mp4';
  link.target = '_blank';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function dismissOverlay() {
  const wasDone = renderStatus.value === 'done';
  if (state?.cancelRender) {
    state.cancelRender();
  }
  if (state?.renderStatus) {
    state.renderStatus.value = 'idle';
  }
  if (wasDone && state?.shouldPlayRendered) {
    state.shouldPlayRendered.value = true;
  }
}

async function retryRender() {
  if (state?.renderClip) {
    await state.renderClip(0);
  }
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

.render-progress {
  appearance: none;
  border: 0 solid;
  border-radius: 0;
  overflow: clip;
  background-color: rgba(255, 255, 255, 0.08);
}

.render-progress::-webkit-progress-bar {
  background-color: transparent;
  border-radius: 0;
}

.render-progress::-webkit-progress-value {
  background-color: #ffd700;
  border-radius: 0;
  transition: inline-size 300ms ease-out;
}

.render-progress::-moz-progress-bar {
  background-color: #ffd700;
  border-radius: 0;
  transition: inline-size 300ms ease-out;
}

@media (prefers-reduced-motion: reduce) {
  .overlay-spinner-arc {
    animation-duration: 6s;
  }

  .render-progress::-webkit-progress-value {
    transition: none;
  }

  .render-progress::-moz-progress-bar {
    transition: none;
  }
}
</style>
