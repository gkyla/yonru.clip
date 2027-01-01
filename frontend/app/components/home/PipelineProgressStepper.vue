<template>
  <section
    aria-label="Video analysis progress"
    class="w-full px-4 sm:px-8 mb-14"
  >
    <div
      data-testid="pipeline-shell"
      class="bg-[#0b0c10] border border-surface-border/60 p-6 sm:p-10 rounded-none shadow-2xl relative w-full flex flex-col items-center"
    >
      <div
        aria-hidden="true"
        class="absolute inset-0 overflow-hidden pointer-events-none"
      >
        <div
          class="absolute inset-0 bg-noise opacity-[0.02] mix-blend-overlay"
        ></div>
      </div>

      <!-- 1. Centered Header -->
      <div
        class="relative z-10 flex flex-col items-center gap-2 text-center mb-8"
      >
        <div
          class="relative w-12 h-12 flex items-center justify-center rounded-full"
        >
          <span
            v-if="allStagesCompleted"
            aria-hidden="true"
            class="absolute inset-0 rounded-full border-2 border-emerald-400"
          ></span>
          <span
            v-else
            aria-hidden="true"
            class="absolute inset-0 rounded-full border-2 border-surface-border border-t-accent-500 border-r-accent-500 animate-spin motion-reduce:animate-none"
          ></span>
          <Icon
            :name="activeHeaderIcon"
            aria-hidden="true"
            class="text-lg"
            :class="allStagesCompleted ? 'text-emerald-400' : 'text-accent-500'"
          />
        </div>

        <h3 class="text-lg sm:text-xl font-bold tracking-tight text-white">
          {{ dynamicHeading }}
        </h3>

        <p
          role="status"
          aria-live="polite"
          aria-atomic="true"
          class="text-xs text-slate-400 min-h-[1.25rem]"
        >
          {{ liveSubtitle }}
        </p>
      </div>

      <!-- 2. Horizontal Connected Stage Stepper Rail -->
      <ol
        data-testid="pipeline-stages-list"
        role="list"
        class="relative z-20 w-full grid gap-y-0 md:gap-x-0 text-left"
        :class="stageGridClass"
      >
        <li
          v-for="(stg, idx) in summary.resolvedStages"
          :key="stg.id"
          :data-stage-id="stg.id"
          :data-stage-state="stg.state"
          :aria-current="stg.state === 'active' ? 'step' : undefined"
          class="relative flex items-start gap-3.5 pb-5 last:pb-0 md:flex-col md:items-center md:text-center md:pb-0 min-w-0"
        >
          <!-- Mobile Vertical Connector Segment -->
          <span
            v-if="idx < summary.resolvedStages.length - 1"
            aria-hidden="true"
            class="md:hidden absolute left-4 top-8 bottom-0 w-[2px] -translate-x-1/2 transition-colors duration-300 motion-reduce:transition-none"
            :class="rightConnectorClass(idx)"
          ></span>

          <!-- Stepper Node & Horizontal Connectors -->
          <div
            class="relative flex items-center justify-center shrink-0 md:w-full h-8"
          >
            <span
              v-if="summary.resolvedStages.length > 1 && idx > 0"
              data-testid="stage-connector-left"
              aria-hidden="true"
              class="hidden md:block absolute left-0 right-1/2 top-1/2 -translate-y-1/2 h-[2px] transition-colors duration-300 motion-reduce:transition-none"
              :class="leftConnectorClass(idx)"
            ></span>
            <span
              v-if="
                summary.resolvedStages.length > 1 &&
                idx < summary.resolvedStages.length - 1
              "
              data-testid="stage-connector-right"
              aria-hidden="true"
              class="hidden md:block absolute left-1/2 right-0 top-1/2 -translate-y-1/2 h-[2px] transition-colors duration-300 motion-reduce:transition-none"
              :class="rightConnectorClass(idx)"
            ></span>

            <div
              class="relative z-10 bg-[#0b0c10] md:px-1.5 flex items-center justify-center"
            >
              <div
                class="w-8 h-8 flex items-center justify-center border shrink-0 rounded-none transition-colors duration-300 motion-reduce:transition-none"
                :class="STAGE_STYLE_BY_STATUS[stg.state].iconBoxClass"
              >
                <Icon
                  :name="
                    STAGE_STYLE_BY_STATUS[stg.state].overrideIcon ?? stg.icon
                  "
                  aria-hidden="true"
                  class="text-sm"
                />
              </div>
            </div>
          </div>

          <!-- Stage Label, Live Detail, Slim Bar, Telemetry & Non-Shifting Badges -->
          <div
            class="relative flex-1 min-w-0 md:w-full md:px-3 md:mt-3 flex flex-col md:items-center"
          >
            <span
              data-testid="stage-title"
              class="text-xs sm:text-sm font-semibold leading-snug"
              :class="stg.state === 'pending' ? 'text-slate-400' : 'text-white'"
            >
              {{ idx + 1 }}. {{ stg.name }}
            </span>

            <p
              data-testid="stage-description"
              class="text-xs text-slate-400 mt-1 line-clamp-2 min-h-[2rem] md:max-w-[24ch] leading-4"
              :title="stg.description"
            >
              {{ stg.description }}
            </p>

            <div
              aria-hidden="true"
              class="w-full md:max-w-[180px] h-1 bg-surface-panel overflow-hidden mt-2.5"
            >
              <div
                class="h-full transition-all duration-300 motion-reduce:transition-none"
                :class="STAGE_STYLE_BY_STATUS[stg.state].fillClass"
                :style="{ width: stageProgressWidth(stg) }"
              ></div>
            </div>

            <div
              class="mt-1.5 flex items-center md:justify-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] font-mono font-mono-numbers"
            >
              <template v-if="stg.state === 'completed'">
                <span class="font-semibold text-emerald-400">100%</span>
                <span class="text-slate-400">{{ stg.statusText }}</span>
              </template>

              <template v-else-if="stg.state === 'active'">
                <span class="font-semibold text-white">
                  {{ stg.displayPercent }}%
                </span>
                <span class="text-slate-400">
                  {{ stg.statusText }}
                </span>
              </template>

              <template v-else-if="stg.state === 'error'">
                <span class="font-semibold text-red-400">Failed</span>
              </template>

              <template v-else>
                <span class="text-slate-400">Waiting</span>
              </template>
            </div>

            <div
              v-if="stg.isParallelActive || stg.retryBadge"
              data-testid="stage-badge-slot"
              class="relative mt-1.5 flex items-center flex-wrap md:flex-nowrap md:justify-center gap-1.5 md:mt-0 md:absolute md:top-full md:left-0 md:right-0 md:pt-2"
            >
              <span
                v-if="stg.isParallelActive"
                class="text-[11px] font-medium whitespace-nowrap shrink-0 px-1.5 py-0.5 leading-none bg-surface-panel border border-accent-500/40 text-accent-400"
              >
                Parallel
              </span>

              <div
                v-if="stg.retryBadge"
                class="inline-flex items-center gap-1 shrink-0"
              >
                <span
                  class="text-[11px] font-mono font-mono-numbers whitespace-nowrap px-1.5 py-0.5 leading-none bg-transparent border border-amber-500/40 text-amber-300"
                >
                  {{ stg.retryBadge }}
                </span>

                <div
                  v-if="hasRetryTooltipContent(stg.retryInfo)"
                  :ref="el => setRetryTooltipContainer(stg.id, el)"
                  data-testid="retry-tooltip-container"
                  class="md:relative inline-flex items-center shrink-0"
                  @mouseenter="openRetryTooltip(stg.id)"
                  @mouseleave="closeRetryTooltipOnHover(stg.id)"
                  @focusin="openRetryTooltip(stg.id)"
                  @focusout="handleRetryTooltipFocusOut($event, stg.id)"
                >
                  <button
                    type="button"
                    :aria-label="`Why ${stg.name} is retrying`"
                    :aria-expanded="
                      isRetryTooltipOpen(stg.id) ? 'true' : 'false'
                    "
                    :aria-controls="
                      isRetryTooltipOpen(stg.id)
                        ? retryTooltipDomId(stg.id)
                        : undefined
                    "
                    class="relative inline-flex items-center justify-center w-[18px] h-[18px] rounded-none border border-amber-500/40 bg-transparent text-amber-300 hover:bg-amber-500/10 hover:border-amber-400/70 hover:text-amber-200 transition-colors duration-150 motion-reduce:transition-none cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400 focus-visible:outline-offset-2 before:content-[''] before:absolute before:-inset-2"
                    @click.stop="toggleRetryTooltipPinned(stg.id)"
                    @keydown.escape.stop="closeRetryTooltip(stg.id)"
                  >
                    <Icon
                      name="ri:information-line"
                      aria-hidden="true"
                      class="text-[11px]"
                    />
                  </button>

                  <div
                    v-if="isRetryTooltipOpen(stg.id) && stg.retryInfo"
                    :id="retryTooltipDomId(stg.id)"
                    role="tooltip"
                    class="absolute top-full left-0 w-full max-w-[18rem] md:left-1/2 md:-translate-x-1/2 md:w-72 md:max-w-none pt-2 z-30 text-left"
                    @keydown.escape.stop="closeRetryTooltip(stg.id)"
                  >
                    <div
                      class="bg-surface-card border border-surface-border/80 shadow-2xl p-3 rounded-none text-xs leading-snug text-slate-200 space-y-1.5"
                    >
                      <p class="font-semibold text-white">Retry history</p>
                      <ul
                        v-if="stg.retryInfo.attempts.length > 0"
                        class="space-y-1 text-slate-200"
                      >
                        <li v-for="line in stg.retryInfo.attempts" :key="line">
                          {{ line }}
                        </li>
                      </ul>
                      <div
                        v-if="hasRetryTooltipNotes(stg.retryInfo)"
                        class="pt-1.5 border-t border-surface-border/60 space-y-1 text-[11px] text-slate-400"
                      >
                        <p v-if="stg.retryInfo.waitNote" class="text-amber-300">
                          {{ stg.retryInfo.waitNote }}
                        </p>
                        <p v-if="stg.retryInfo.timeoutCapNote">
                          {{ stg.retryInfo.timeoutCapNote }}
                        </p>
                        <p v-if="stg.retryInfo.thinkingStepDownNote">
                          {{ stg.retryInfo.thinkingStepDownNote }}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </li>
      </ol>

      <!-- 3. Full-Width Overall Progress Bar -->
      <div
        class="relative z-10 w-full border-t border-surface-border/50 mt-7 md:mt-10 pt-6 mb-7 text-left"
      >
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <div class="flex items-baseline gap-2.5">
            <span
              data-testid="overall-percent"
              class="text-2xl sm:text-3xl font-bold font-mono font-mono-numbers tracking-tight text-white"
            >
              {{ summary.overallPercent }}%
            </span>
            <span class="text-xs text-slate-400">Overall progress</span>
          </div>

          <div
            class="flex items-center gap-2.5 text-xs font-mono font-mono-numbers text-slate-300"
          >
            <span>Elapsed {{ elapsedClock }}</span>
            <template v-if="allStagesCompleted || !summary.isOvertime">
              <span aria-hidden="true" class="text-surface-border">|</span>
              <span v-if="allStagesCompleted" class="text-emerald-400">
                Complete
              </span>
              <span v-else-if="summary.overallEtaSeconds !== null">
                ETA {{ summary.isOverallEtaEstimated ? '~' : ''
                }}{{ formatCompactDuration(summary.overallEtaSeconds) }}
              </span>
              <span v-else class="text-slate-400">Calculating ETA</span>
            </template>
          </div>
        </div>

        <progress
          class="yonru-progress-bar w-full h-2 block mt-3"
          :value="summary.overallPercent"
          max="100"
          aria-label="Overall video analysis progress"
        ></progress>
      </div>

      <!-- 4. Full-Width 2-Column Pipeline Status Card -->
      <div
        data-testid="pipeline-status-card"
        class="relative z-10 w-full bg-surface-card border border-surface-border/60 p-5 rounded-none text-left"
      >
        <div
          data-testid="pipeline-status-grid"
          class="flex flex-col md:flex-row justify-between gap-6"
        >
          <!-- Left Column: Video Metadata or Honest Skeleton -->
          <div
            v-if="hasVideoMetadata"
            class="flex-1 flex items-start gap-4 min-w-0"
          >
            <div
              class="w-28 sm:w-36 aspect-video bg-surface-dark border border-surface-border shrink-0 overflow-hidden relative"
            >
              <img
                v-if="displayThumbnail && !thumbnailLoadError"
                :src="displayThumbnail"
                :alt="displayTitle"
                width="144"
                height="81"
                class="w-full h-full object-cover"
                @error="thumbnailLoadError = true"
              />
              <div
                v-else
                class="w-full h-full flex items-center justify-center text-slate-400 bg-surface-dark"
              >
                <Icon
                  name="ri:movie-2-line"
                  aria-hidden="true"
                  class="text-2xl"
                />
              </div>

              <div
                v-if="displayDuration > 0"
                class="absolute bottom-1 right-1 bg-black/85 px-1.5 py-0.5 text-[10px] text-white font-mono font-mono-numbers font-bold tracking-wider border border-white/10"
              >
                {{ formatDuration(displayDuration) }}
              </div>
            </div>

            <div class="flex-1 min-w-0 flex flex-col justify-center gap-1.5">
              <div class="flex items-center gap-1.5 min-w-0">
                <h4
                  class="font-bold text-white text-sm truncate"
                  :title="displayTitle"
                >
                  {{ displayTitle }}
                </h4>
                <a
                  v-if="sourceVideoLink"
                  :href="sourceVideoLink"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Open original video on YouTube"
                  title="Open original video on YouTube"
                  class="text-slate-400 hover:text-accent-400 transition-colors shrink-0 cursor-pointer inline-flex items-center justify-center min-w-[44px] min-h-[44px] -my-2 -mr-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
                >
                  <Icon
                    name="ri:external-link-line"
                    aria-hidden="true"
                    class="text-sm"
                  />
                </a>
              </div>

              <p
                v-if="displayChannel"
                class="text-xs text-slate-400 flex items-center gap-1.5 truncate"
              >
                <Icon
                  name="ri:user-3-line"
                  aria-hidden="true"
                  class="text-xs text-slate-400 shrink-0"
                />
                <span class="truncate">{{ displayChannel }}</span>
              </p>
            </div>
          </div>

          <div
            v-else
            data-testid="video-metadata-placeholder"
            class="flex-1 flex items-start gap-4 min-w-0 animate-pulse motion-reduce:animate-none"
          >
            <div
              class="w-28 sm:w-36 aspect-video bg-surface-panel border border-surface-border shrink-0 flex items-center justify-center"
            >
              <Icon
                name="ri:movie-2-line"
                aria-hidden="true"
                class="text-slate-400 text-xl"
              />
            </div>
            <div class="flex-1 min-w-0 flex flex-col justify-center gap-2 pt-1">
              <div class="h-4 bg-surface-panel rounded-none w-3/4"></div>
              <p class="text-xs text-slate-400">Fetching video details...</p>
            </div>
          </div>

          <!-- Right Column: Active Configuration (Always Visible) -->
          <div
            data-testid="pipeline-config-column"
            class="flex-1 min-w-0 border-t border-surface-border/60 pt-4 md:border-t-0 md:pt-0 md:border-l md:pl-6 flex flex-col justify-center gap-3"
          >
            <div
              class="flex items-center justify-between gap-3 border-b border-surface-border/40 pb-2.5 min-w-0"
            >
              <span class="text-xs text-slate-400 shrink-0"
                >Prompt Template</span
              >
              <span
                class="text-xs font-semibold text-accent-400 truncate text-right"
                :title="displayPromptTemplate"
              >
                {{ displayPromptTemplate }}
              </span>
            </div>

            <div
              class="flex items-center justify-between gap-3 border-b border-surface-border/40 pb-2.5 min-w-0"
            >
              <span class="text-xs text-slate-400 shrink-0"
                >Hook Discovery Model</span
              >
              <span
                class="text-xs font-mono font-semibold text-slate-100 px-2 py-0.5 bg-surface-dark border border-surface-border/70 truncate"
                :title="displayHookDiscoveryModelTitle"
              >
                {{ displayHookDiscoveryModel }}
              </span>
            </div>

            <div class="flex items-center justify-between gap-3 min-w-0">
              <span class="text-xs text-slate-400 shrink-0">
                {{ isTinyASR ? 'Transcription Engine' : 'Whisper Model' }}
                <span class="font-normal text-slate-400">(for clips)</span>
              </span>
              <span
                class="text-xs font-mono font-semibold text-slate-100 uppercase px-2 py-0.5 bg-surface-dark border border-surface-border/70 shrink-0"
              >
                {{ transcriberBadgeText }}
              </span>
            </div>
          </div>
        </div>
      </div>

      <!-- 5. Return to Library Escape Route -->
      <div
        class="relative z-10 mt-7 flex flex-col items-center gap-2 text-center"
      >
        <button
          data-testid="pipeline-return-btn"
          type="button"
          class="min-h-[44px] px-5 bg-surface-dark border border-surface-border hover:border-red-500/40 hover:text-red-300 active:bg-surface-panel rounded-none cursor-pointer text-xs font-semibold tracking-wide text-slate-200 transition-colors duration-150 inline-flex items-center justify-center gap-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
          @click="$emit('cancel')"
        >
          <Icon name="ri:arrow-left-line" aria-hidden="true" class="text-sm" />
          <span>Return to Library</span>
        </button>
        <p class="text-xs text-slate-400">
          You can safely return to the library while analysis runs.
        </p>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { ComponentPublicInstance } from 'vue';
import type {
  CachedVideo,
  PipelineStageStatus,
  PipelineStepperStage,
  PromptTemplate
} from '../../types/clipper';
import {
  DEFAULT_HOOK_DISCOVERY_THINKING_LEVEL,
  formatHookDiscoveryModelChipLabel,
  getThinkingLevelLabel,
  normalizeHookDiscoveryModel,
  normalizeHookDiscoveryThinkingLevel
} from '../../utils/hookDiscoveryModels';
import {
  formatClockDuration,
  formatCompactDuration,
  resolvePipelineOverallSummary,
  type ResolvedRetryInfo,
  type ResolvedStageTelemetry
} from '../../utils/pipelineProgress';
import { resolveSourceThumbnailUrl } from '../../utils/pipelineStatus';
import { formatPromptPresetLabel } from '../../utils/promptPresets';
import {
  formatActiveTranscriberBadge,
  isTinyASREngine
} from '../../utils/transcriptionEngines';

const props = defineProps<{
  stages: PipelineStepperStage[];
  progressPercent: number;
  loadingLabel: string;
  isReanalyzingCached?: boolean;
  pipelineStartedAt?: number | null;
}>();

defineEmits<{
  (e: 'cancel'): void;
}>();

const state = useWorkspaceShell();
const isTinyASR = computed(() =>
  isTinyASREngine(state.transcriptionEngine?.value)
);
const transcriberBadgeText = computed(() =>
  formatActiveTranscriberBadge(
    state.transcriptionEngine?.value,
    state.whisperModel?.value,
    state.hardwareProfile?.value?.engine_estimates?.tinyasr?.estimated_seconds
  )
);
const API_BASE = resolveApiBase();
const thumbnailLoadError = ref(false);
defineExpose({ thumbnailLoadError });

const mountedAtSec = Date.now() / 1000;
const nowEpochSeconds = ref<number>(mountedAtSec);
let tickerTimer: ReturnType<typeof setInterval> | null = null;
const tooltipInstanceId = useId();
const activeRetryTooltipId = ref<string | null>(null);
const pinnedRetryTooltipId = ref<string | null>(null);
const retryTooltipContainers = new Map<string, HTMLElement>();

function hasRetryTooltipNotes(info: ResolvedRetryInfo | null): boolean {
  return Boolean(
    info && (info.waitNote || info.timeoutCapNote || info.thinkingStepDownNote)
  );
}

function hasRetryTooltipContent(info: ResolvedRetryInfo | null): boolean {
  return Boolean(
    info && (info.attempts.length > 0 || hasRetryTooltipNotes(info))
  );
}

function retryTooltipDomId(stageId: string): string {
  return `${tooltipInstanceId}-retry-tooltip-${stageId}`;
}

function isRetryTooltipOpen(stageId: string): boolean {
  return (
    activeRetryTooltipId.value === stageId ||
    pinnedRetryTooltipId.value === stageId
  );
}

function setRetryTooltipContainer(
  stageId: string,
  el: Element | ComponentPublicInstance | null
): void {
  if (el instanceof HTMLElement) {
    retryTooltipContainers.set(stageId, el);
  } else {
    retryTooltipContainers.delete(stageId);
  }
}

function openRetryTooltip(stageId: string): void {
  activeRetryTooltipId.value = stageId;
}

function closeRetryTooltipOnHover(stageId: string): void {
  if (pinnedRetryTooltipId.value === stageId) return;
  if (activeRetryTooltipId.value === stageId) {
    activeRetryTooltipId.value = null;
  }
}

function handleRetryTooltipFocusOut(event: FocusEvent, stageId: string): void {
  if (pinnedRetryTooltipId.value === stageId) return;
  const current = event.currentTarget;
  const next = event.relatedTarget;
  if (
    current instanceof HTMLElement &&
    next instanceof Node &&
    current.contains(next)
  ) {
    return;
  }
  if (activeRetryTooltipId.value === stageId) {
    activeRetryTooltipId.value = null;
  }
}

function toggleRetryTooltipPinned(stageId: string): void {
  if (pinnedRetryTooltipId.value === stageId) {
    pinnedRetryTooltipId.value = null;
    activeRetryTooltipId.value = null;
  } else {
    pinnedRetryTooltipId.value = stageId;
    activeRetryTooltipId.value = stageId;
  }
}

function closeRetryTooltip(stageId?: string): void {
  if (!stageId || pinnedRetryTooltipId.value === stageId) {
    pinnedRetryTooltipId.value = null;
  }
  if (!stageId || activeRetryTooltipId.value === stageId) {
    activeRetryTooltipId.value = null;
  }
}

function handleDocumentPointerDown(event: Event): void {
  const openId = pinnedRetryTooltipId.value ?? activeRetryTooltipId.value;
  if (!openId) return;
  const container = retryTooltipContainers.get(openId);
  const target = event.target;
  if (container && target instanceof Node && container.contains(target)) {
    return;
  }
  closeRetryTooltip();
}

function handleDocumentKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  if (activeRetryTooltipId.value || pinnedRetryTooltipId.value) {
    closeRetryTooltip();
  }
}

onMounted(() => {
  tickerTimer = setInterval(() => {
    nowEpochSeconds.value = Date.now() / 1000;
  }, 1000);
  document.addEventListener('pointerdown', handleDocumentPointerDown);
  document.addEventListener('keydown', handleDocumentKeydown);
});

onUnmounted(() => {
  if (tickerTimer !== null) {
    clearInterval(tickerTimer);
    tickerTimer = null;
  }
  document.removeEventListener('pointerdown', handleDocumentPointerDown);
  document.removeEventListener('keydown', handleDocumentKeydown);
});

const isEffectiveReanalysis = computed(() =>
  Boolean(props.isReanalyzingCached || state.isCachedAnalysis?.value)
);

const effectiveStartedAt = computed(
  () =>
    props.pipelineStartedAt ?? state.pipelineStartedAt?.value ?? mountedAtSec
);

const summary = computed(() =>
  resolvePipelineOverallSummary(
    props.stages,
    props.progressPercent,
    effectiveStartedAt.value,
    nowEpochSeconds.value
  )
);

watch(
  () => summary.value.resolvedStages,
  stages => {
    const openId = pinnedRetryTooltipId.value ?? activeRetryTooltipId.value;
    if (!openId) return;
    const match = stages.find(stage => stage.id === openId);
    if (
      !match ||
      !match.retryBadge ||
      !hasRetryTooltipContent(match.retryInfo)
    ) {
      closeRetryTooltip(openId);
    }
  }
);

const elapsedClock = computed(() =>
  formatClockDuration(summary.value.elapsedSeconds ?? 0)
);

const allStagesCompleted = computed(
  () =>
    summary.value.resolvedStages.length > 0 &&
    summary.value.resolvedStages.every(s => s.state === 'completed')
);

const activeStages = computed(() =>
  summary.value.resolvedStages.filter(s => s.state === 'active')
);

const dynamicHeading = computed(() => {
  if (isEffectiveReanalysis.value) return 'Re-analyzing Video';
  return 'Analyzing Video';
});

const activeHeaderIcon = computed(() => {
  if (allStagesCompleted.value) return 'ri:check-line';
  return activeStages.value[0]?.icon ?? 'ri:loader-4-line';
});

const liveSubtitle = computed(() => {
  if (allStagesCompleted.value) {
    return 'All pipeline stages finished cleanly.';
  }
  const active = activeStages.value;
  if (active.length > 1) {
    return `${active[0]!.name} and ${active[1]!.name} running in parallel.`;
  }
  if (active.length === 1) {
    return active[0]!.description;
  }
  return props.loadingLabel || 'Preparing video analysis...';
});

const stageGridClass = computed<string>(() => {
  const count = summary.value.resolvedStages.length;
  if (count <= 1) return 'grid-cols-1 max-w-md mx-auto';
  if (count === 2) return 'grid-cols-1 md:grid-cols-2 max-w-2xl mx-auto';
  if (count === 3) return 'grid-cols-1 md:grid-cols-3';
  return 'grid-cols-1 md:grid-cols-4';
});

function connectorSegmentClass(
  left: ResolvedStageTelemetry,
  right: ResolvedStageTelemetry
): string {
  if (left.state === 'error' || right.state === 'error') {
    return 'bg-red-500/50';
  }
  if (left.state === 'completed' && right.state === 'completed') {
    return 'bg-emerald-500/70';
  }
  if (left.isParallelActive && right.isParallelActive) {
    return 'bg-accent-500';
  }
  if (
    (left.state === 'completed' && right.state === 'active') ||
    (left.state === 'active' && right.state === 'completed')
  ) {
    return 'bg-accent-500';
  }
  return 'bg-surface-border';
}

function leftConnectorClass(idx: number): string {
  const prev = summary.value.resolvedStages[idx - 1];
  const curr = summary.value.resolvedStages[idx];
  return prev && curr ? connectorSegmentClass(prev, curr) : 'bg-surface-border';
}

function rightConnectorClass(idx: number): string {
  const curr = summary.value.resolvedStages[idx];
  const next = summary.value.resolvedStages[idx + 1];
  return curr && next ? connectorSegmentClass(curr, next) : 'bg-surface-border';
}

const STAGE_STYLE_BY_STATUS: Record<
  PipelineStageStatus,
  { iconBoxClass: string; fillClass: string; overrideIcon?: string }
> = {
  completed: {
    iconBoxClass: 'border-emerald-500/40 text-emerald-400 bg-emerald-500/10',
    fillClass: 'bg-emerald-500/80',
    overrideIcon: 'ri:check-line'
  },
  active: {
    iconBoxClass: 'border-accent-500/50 text-accent-500 bg-accent-500/10',
    fillClass: 'bg-accent-500'
  },
  error: {
    iconBoxClass: 'border-red-500/50 text-red-400 bg-red-500/10',
    fillClass: 'bg-red-500/80',
    overrideIcon: 'ri:error-warning-line'
  },
  pending: {
    iconBoxClass: 'border-surface-border text-slate-400 bg-surface-panel',
    fillClass: 'bg-transparent'
  }
};

function stageProgressWidth(stg: ResolvedStageTelemetry): string {
  if (stg.state === 'completed') return '100%';
  if (stg.state === 'active') return `${stg.percent}%`;
  if (stg.state === 'error') return `${Math.max(stg.percent, 15)}%`;
  return '0%';
}

const activeGeminiModelId = computed(() =>
  normalizeHookDiscoveryModel(state.geminiModel?.value)
);

const activeGeminiThinkingLevel = computed(() =>
  normalizeHookDiscoveryThinkingLevel(
    state.geminiThinkingLevel?.value,
    activeGeminiModelId.value
  )
);

const displayHookDiscoveryModel = computed(() =>
  formatHookDiscoveryModelChipLabel(
    activeGeminiModelId.value,
    activeGeminiThinkingLevel.value
  )
);

const displayHookDiscoveryModelTitle = computed(() =>
  activeGeminiThinkingLevel.value === DEFAULT_HOOK_DISCOVERY_THINKING_LEVEL
    ? activeGeminiModelId.value
    : `${activeGeminiModelId.value} (Thinking Level: ${getThinkingLevelLabel(activeGeminiThinkingLevel.value)})`
);

function extractYoutubeId(url: string): string | null {
  if (!url) return null;
  const reg =
    /(?:youtube\.com\/(?:[^/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?/ ]{11})/i;
  const match = url.match(reg);
  return match ? (match[1] ?? null) : null;
}

function formatDuration(seconds: number): string {
  if (!seconds || isNaN(seconds)) return '0:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) {
    return `${h}:${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  }
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function formatIntentPreset(preset?: string): string {
  return formatPromptPresetLabel(preset, state.promptPresets?.value);
}

const displayPromptTemplate = computed(() => {
  const activeCachedOptions =
    state.isCachedAnalysis?.value &&
    state.lastAnalysisRequest?.value?.type === 'cached'
      ? state.lastAnalysisRequest.value.options
      : undefined;

  const activeExtractionMode =
    activeCachedOptions?.extractionMode ??
    state.extractionMode?.value ??
    'preset';

  if (activeExtractionMode === 'custom') {
    const activePromptId =
      activeCachedOptions?.promptFile ?? state.selectedPrompt?.value;
    const found = state.promptsList?.value?.find(
      (p: PromptTemplate) => p.id === activePromptId
    );
    if (found?.name) return found.name;
    if (activePromptId) {
      return activePromptId.replace(/\.json$/i, '');
    }
  }

  const activePresetId =
    activeCachedOptions?.presetId ?? state.selectedPresetId?.value;
  return formatIntentPreset(activePresetId);
});

const activeCachedVideo = computed<CachedVideo | null>(() => {
  const cached = state.cachedVideos?.value;
  if (!cached || !cached.length) return null;

  if (state.folderName?.value) {
    const byFolder = cached.find(
      (v: CachedVideo) => v.folder_name === state.folderName.value
    );
    if (byFolder) return byFolder;
  }

  const ytId = extractYoutubeId(state.youtubeUrl?.value || '');
  if (ytId) {
    const byId = cached.find((v: CachedVideo) => v.video_id === ytId);
    if (byId) return byId;
  }

  if (state.videoTitle?.value) {
    const byTitle = cached.find(
      (v: CachedVideo) => v.title === state.videoTitle?.value
    );
    if (byTitle) return byTitle;
  }

  return null;
});

const displayTitle = computed(() => {
  return state.videoTitle?.value || activeCachedVideo.value?.title || '';
});

const displayDuration = computed(() => {
  return state.videoDuration?.value || activeCachedVideo.value?.duration || 0;
});

const displayChannel = computed(() => {
  return state.videoChannel?.value || activeCachedVideo.value?.channel || '';
});

const displayThumbnail = computed(() => {
  const rawThumb = state.videoThumbnailUrl?.value;
  if (rawThumb) {
    return resolveSourceThumbnailUrl(rawThumb, API_BASE);
  }
  if (activeCachedVideo.value?.thumbnail_url) {
    return resolveSourceThumbnailUrl(
      activeCachedVideo.value.thumbnail_url,
      API_BASE
    );
  }
  if (activeCachedVideo.value?.thumbnail) {
    return activeCachedVideo.value.thumbnail;
  }
  const ytId =
    extractYoutubeId(state.youtubeUrl?.value || '') ||
    activeCachedVideo.value?.video_id;
  if (ytId) {
    return `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`;
  }
  return null;
});

watch(displayThumbnail, () => {
  thumbnailLoadError.value = false;
});

const sourceVideoLink = computed(() => {
  if (state.youtubeUrl?.value) return state.youtubeUrl.value;
  const ytId =
    activeCachedVideo.value?.video_id ||
    extractYoutubeId(state.videoUrl?.value || '');
  if (ytId) return `https://youtube.com/watch?v=${ytId}`;
  return null;
});

const hasVideoMetadata = computed(() => {
  return !!displayTitle.value;
});
</script>

<style scoped>
.yonru-progress-bar {
  appearance: none;
  border: 0 solid;
  overflow: clip;
  container-type: inline-size;
  background-color: #1a1a1d;
  --progress-bar-fill: #ffd700;
}

.yonru-progress-bar::-webkit-progress-bar {
  background: transparent;
}

.yonru-progress-bar::-webkit-progress-value {
  background-color: var(--progress-bar-fill);
  transition: inline-size 300ms ease-out;
}

.yonru-progress-bar::-moz-progress-bar {
  background-color: var(--progress-bar-fill);
  transition: inline-size 300ms ease-out;
}

@media (prefers-reduced-motion: reduce) {
  .yonru-progress-bar::-webkit-progress-value {
    transition: none;
  }

  .yonru-progress-bar::-moz-progress-bar {
    transition: none;
  }
}
</style>
