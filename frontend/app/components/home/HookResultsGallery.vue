<template>
  <div
    id="hooks-header"
    class="animate-in fade-in slide-in-from-bottom-4 duration-500 w-full p-8 -mt-8"
  >
    <div class="flex flex-col mb-6">
      <div
        class="flex flex-col md:flex-row gap-4 justify-between items-start md:items-center mb-4"
      >
        <div class="flex flex-col gap-2 shrink-0">
          <h3
            class="text-xl font-bold text-white tracking-tight flex items-center gap-2"
          >
            <Icon name="ri:fire-fill" class="text-accent-500" />
            <span>Generated Hooks</span>
          </h3>
          <p class="text-slate-400 text-xs">
            Select a hook to stream a preview or cut it for the editor.
          </p>
        </div>
        <div
          class="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full md:w-auto"
        >
          <!-- Tab Switcher -->
          <div
            class="flex items-center bg-surface-dark border border-surface-border p-1 rounded-none shrink-0 h-9 select-none"
          >
            <button
              class="px-3 rounded-none transition-colors duration-150 cursor-pointer h-full flex items-center justify-center text-[10px] font-bold uppercase tracking-wider focus:outline-none focus-visible:outline-none focus:ring-0"
              :class="
                activeTab === 'generated'
                  ? 'bg-surface-panel text-white shadow'
                  : 'text-slate-500 hover:text-slate-300'
              "
              @click="activeTab = 'generated'"
            >
              All Hooks ({{ state.hooks.value.length }})
            </button>
            <button
              class="px-3 rounded-none transition-colors duration-150 cursor-pointer h-full flex items-center justify-center text-[10px] font-bold uppercase tracking-wider focus:outline-none focus-visible:outline-none focus:ring-0"
              :class="
                activeTab === 'saved'
                  ? 'bg-surface-panel text-white shadow'
                  : 'text-slate-500 hover:text-slate-300'
              "
              @click="activeTab = 'saved'"
            >
              Saved Hooks ({{ state.savedHooks.value.length }})
            </button>
          </div>

          <!-- Back to Library Button -->
          <button
            class="h-9 px-4 bg-surface-dark border border-surface-border rounded-none cursor-pointer text-xs font-bold uppercase tracking-wider text-slate-300 hover:text-accent-500 hover:border-accent-500 transition-colors duration-150 flex items-center justify-center gap-2 shadow-sm focus:outline-none focus-visible:outline-none focus:ring-0"
            @click="$emit('back-to-library')"
          >
            <Icon name="ri:arrow-left-line" class="text-sm" />
            <span>Back to Library</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Unified Hooks Grid -->
    <Transition name="fade-layout" mode="out-in">
      <div
        :key="activeTab"
        class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4"
      >
        <!-- Empty State -->
        <div
          v-if="displayedHooks.length === 0"
          class="col-span-full py-12 bg-surface-panel/30 border border-surface-border/50 border-dashed rounded-2xl flex flex-col items-center justify-center text-center p-8"
        >
          <div
            class="w-12 h-12 bg-surface-dark border border-surface-border/50 flex items-center justify-center mb-4 text-slate-500 rounded-xl"
          >
            <Icon
              :name="
                activeTab === 'saved' ? 'ri:bookmark-line' : 'ri:fire-line'
              "
              class="text-2xl"
              :class="
                activeTab === 'saved' ? 'text-amber-400/60' : 'text-slate-500'
              "
            />
          </div>
          <h4
            class="text-white font-bold text-xs mb-1 uppercase tracking-wider"
          >
            {{
              activeTab === 'saved'
                ? 'No Saved Hooks Yet'
                : 'No Hooks Extracted'
            }}
          </h4>
          <p
            class="text-slate-400 text-xs max-w-sm normal-case tracking-normal"
          >
            {{
              activeTab === 'saved'
                ? 'Click the bookmark icon on any generated hook to save it here for editing later.'
                : "We couldn't extract any segments from this video. Try adjusting the prompt template or using another URL."
            }}
          </p>
        </div>

        <!-- Consolidated Hook Cards -->
        <HookResultCard
          v-for="card in displayedHookCards"
          :key="card.key"
          :hook="card.hook"
          :index="card.index"
          :active-tab="activeTab"
          :api-base="API_BASE"
          :preview-video-url="cardPreviewVideoUrl"
          :matched-clip-thumbnail-url="card.matchedClipThumbnailUrl"
          :effective-start="card.effectiveStart"
          :duration-label="card.durationLabel"
          :formatted-start="card.formattedStart"
          :formatted-end="card.formattedEnd"
          :is-rendered="card.isRendered"
          :is-saved="card.isSaved"
          :preview-disabled="isModalOpen"
          @select="onHookCardClick"
          @toggle-bookmark="toggleSaveHook"
        />
      </div>
    </Transition>

    <!-- Cinematic Hook Preview Modal Extraction -->
    <CinematicHookPreviewModal
      ref="previewModalRef"
      v-model="isModalOpen"
      v-model:show-adjust-duration="localShowAdjustDuration"
      :hook="selectedModalHook"
      :video-id="state.videoId.value"
      :has-local-video="state.hasLocalVideo.value"
      :video-url="cardPreviewVideoUrl"
      :ready-clips="readyClips"
      :folder-name="state.folderName.value"
      @open-in-editor="onModalOpenInEditor"
      @save-hook="onModalSaveHook"
      @remove-saved-hook="onModalRemoveSavedHook"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import type { Hook, HookExtractOptions, ReadyClip } from '../../types/clipper';
import CinematicHookPreviewModal from './CinematicHookPreviewModal.vue';
import HookResultCard from './HookResultCard.vue';
import {
  HookClipMatcher,
  deriveHookCutBounds,
  findHookByBoundsInIndex,
  indexHooksByBounds
} from '../../utils/hookClipMatcher';

const props = defineProps<{
  previewVideoUrl: string | null;
  readyClips: ReadyClip[];
}>();

const emit = defineEmits<{
  (e: 'select-hook', hook: Hook, options?: HookExtractOptions): void;
  (e: 'back-to-library'): void;
}>();

const state = useWorkspaceShell();
const API_BASE = resolveApiBase();

const activeTab = ref<'generated' | 'saved'>('generated');
const selectedModalHook = ref<Hook | null>(null);

const isModalOpen = computed({
  get: () => selectedModalHook.value !== null,
  set: (val: boolean) => {
    if (!val) selectedModalHook.value = null;
  }
});

const previewModalRef = ref<InstanceType<
  typeof CinematicHookPreviewModal
> | null>(null);

const displayedHooks = computed(() => {
  return activeTab.value === 'saved'
    ? state.savedHooks.value
    : state.hooks.value;
});

const cardPreviewVideoUrl = computed(() => {
  if (props.previewVideoUrl) return props.previewVideoUrl;
  if (state.hasLocalVideo.value && state.videoUrl.value) {
    return state.videoUrl.value;
  }
  if (state.hasLocalVideo.value && state.folderName.value) {
    return `${API_BASE}/assets/sources/${state.folderName.value}/full.mp4`;
  }
  return null;
});

const modalVideoUrl = computed(() => {
  if (
    previewModalRef.value &&
    previewModalRef.value.modalVideoUrl !== undefined
  ) {
    return previewModalRef.value.modalVideoUrl;
  }
  return cardPreviewVideoUrl.value;
});

function onHookCardClick(hook: Hook) {
  if (typeof window !== 'undefined') {
    const sel = window.getSelection();
    if (sel && sel.toString().trim().length > 0) return;
  }
  selectedModalHook.value = hook;
}

function formatHookDuration(start: number, end: number) {
  const diff = Math.abs(end - start);
  if (diff < 60) return `(${Math.floor(diff)}s)`;
  const m = Math.floor(diff / 60);
  const s = Math.floor(diff % 60);
  return s === 0 ? `(${m}m)` : `(${m}m ${s}s)`;
}

const hookClipMatcher = computed(
  () =>
    new HookClipMatcher({
      readyClips: props.readyClips,
      folderName: state.folderName.value,
      safetyBuffer: state.startSafetyBuffer?.value ?? 2.0
    })
);

const savedHookIndex = computed(() =>
  indexHooksByBounds(state.savedHooks.value)
);

function findSavedHookMatch(hook: Hook): Hook | undefined {
  return findHookByBoundsInIndex(savedHookIndex.value, hook);
}

const displayedHookCards = computed(() => {
  const matcher = hookClipMatcher.value;
  const runtime = {
    jobStatus: state.jobStatus.value,
    activeHook: state.activeHook.value,
    clipId: state.clipId.value
  };
  const buffer = state.startSafetyBuffer?.value ?? 2.0;
  return displayedHooks.value.map((hook: Hook, index: number) => {
    const matchedClip = matcher.findMatchingClip(hook);
    const clipThumb = matchedClip?.thumbnail_url;
    const cutBounds = deriveHookCutBounds(hook, buffer);
    const displayStart = cutBounds
      ? cutBounds.start
      : Math.max(0, Number(hook.start) - buffer);
    const displayEnd = cutBounds ? cutBounds.end : Number(hook.end);
    return {
      hook,
      key: hook._id || hook.id || `${index}-${hook.start}-${hook.end}`,
      index,
      isRendered: matcher.isHookRendered(hook, undefined, runtime),
      matchedClipThumbnailUrl:
        clipThumb && !clipThumb.endsWith('/poster.jpg') ? clipThumb : null,
      isSaved: findSavedHookMatch(hook) !== undefined,
      effectiveStart: displayStart,
      durationLabel: formatHookDuration(displayStart, displayEnd),
      formattedStart: state.formatDuration(displayStart),
      formattedEnd: state.formatDuration(displayEnd)
    };
  });
});

function findMatchingClip(hook: Hook | null): ReadyClip | undefined {
  return hookClipMatcher.value.findMatchingClip(hook);
}

async function toggleSaveHook(hook: Hook) {
  const existing = findSavedHookMatch(hook);
  if (existing?._id) {
    await state.deleteSavedHook(existing._id);
  } else {
    await state.saveHook(hook);
  }
}

async function onModalSaveHook(hook: Hook) {
  await state.saveHook(hook);
}

async function onModalRemoveSavedHook(hook: Hook) {
  const existing = findSavedHookMatch(hook);
  if (existing?._id) await state.deleteSavedHook(existing._id);
}

function onModalOpenInEditor(hook: Hook, options?: HookExtractOptions) {
  if (options !== undefined) {
    emit('select-hook', hook, options);
  } else {
    emit('select-hook', hook);
  }
  selectedModalHook.value = null;
}

watch(
  () => state.jobStatus.value,
  newStatus => {
    if (newStatus === 'queued') activeTab.value = 'generated';
  }
);

// Backward compatibility & delegation properties for tests
const localShowAdjustDuration = ref(false);
const showAdjustDuration = computed({
  get: () =>
    previewModalRef.value?.showAdjustDuration ?? localShowAdjustDuration.value,
  set: (val: boolean) => {
    localShowAdjustDuration.value = val;
    if (previewModalRef.value) previewModalRef.value.showAdjustDuration = val;
  }
});

const localModalVideoPlayer = ref<any>(null);
const modalVideoPlayer = computed({
  get: () =>
    previewModalRef.value?.modalVideoPlayer ?? localModalVideoPlayer.value,
  set: (val: any) => {
    localModalVideoPlayer.value = val;
    if (previewModalRef.value) previewModalRef.value.modalVideoPlayer = val;
  }
});

const localStartInputStr = ref('00:00');
const startInputStr = computed({
  get: () => previewModalRef.value?.startInputStr ?? localStartInputStr.value,
  set: (val: string) => {
    localStartInputStr.value = val;
    if (previewModalRef.value) previewModalRef.value.startInputStr = val;
  }
});

const localEndInputStr = ref('00:00');
const endInputStr = computed({
  get: () => previewModalRef.value?.endInputStr ?? localEndInputStr.value,
  set: (val: string) => {
    localEndInputStr.value = val;
    if (previewModalRef.value) previewModalRef.value.endInputStr = val;
  }
});

const activeModalTab = computed({
  get: () => previewModalRef.value?.activeModalTab ?? 'breakdown',
  set: (val: 'breakdown' | 'transcript') => {
    if (previewModalRef.value) previewModalRef.value.activeModalTab = val;
  }
});

const modalHookSliderRef = computed(
  () => previewModalRef.value?.modalHookSliderRef ?? null
);
const dragMode = computed(() => previewModalRef.value?.dragMode ?? null);
const dragInitialStart = computed(
  () => previewModalRef.value?.dragInitialStart ?? 0
);
const dragInitialEnd = computed(
  () => previewModalRef.value?.dragInitialEnd ?? 0
);
const microWindowStart = computed({
  get: () => previewModalRef.value?.microWindowStart ?? 0,
  set: v => {
    if (previewModalRef.value) previewModalRef.value.microWindowStart = v;
  }
});
const microWindowEnd = computed({
  get: () => previewModalRef.value?.microWindowEnd ?? 100,
  set: v => {
    if (previewModalRef.value) previewModalRef.value.microWindowEnd = v;
  }
});
const edgeScrollDirection = computed(
  () => previewModalRef.value?.edgeScrollDirection ?? 0
);

function updateMicroWindow(start: number, end: number, padding = 30) {
  previewModalRef.value?.updateMicroWindow?.(start, end, padding);
}

function startDrag(
  mode: 'start' | 'end',
  initialStart?: number,
  initialEnd?: number
) {
  previewModalRef.value?.startDrag?.(mode, initialStart, initialEnd);
}

function stopDragging() {
  previewModalRef.value?.stopDragging?.();
}

function stepEdgeAutoScroll(timestamp: number) {
  previewModalRef.value?.stepEdgeAutoScroll?.(timestamp);
}

function restoreModalVolume(el: HTMLVideoElement | null) {
  if (previewModalRef.value?.restoreModalVolume) {
    previewModalRef.value.restoreModalVolume(el);
    return;
  }
  if (!el) return;
  if (typeof localStorage !== 'undefined') {
    const savedVolume = localStorage.getItem('yonru_preview_volume');
    const savedMuted = localStorage.getItem('yonru_preview_muted');
    if (savedVolume !== null) el.volume = parseFloat(savedVolume);
    if (savedMuted !== null) el.muted = savedMuted === 'true';
  }
}

defineExpose({
  modalHookSliderRef,
  dragMode,
  dragInitialStart,
  dragInitialEnd,
  microWindowStart,
  microWindowEnd,
  edgeScrollDirection,
  startDrag,
  stopDragging,
  stepEdgeAutoScroll,
  updateMicroWindow,
  selectedModalHook,
  showAdjustDuration,
  modalVideoPlayer,
  startInputStr,
  endInputStr,
  activeModalTab,
  modalVideoUrl,
  restoreModalVolume,
  findMatchingClip
});
</script>

<style scoped>
.fade-layout-enter-active,
.fade-layout-leave-active {
  transition: opacity 200ms ease;
}
.fade-layout-enter-from,
.fade-layout-leave-to {
  opacity: 0;
}

.scale-fade-enter-active,
.scale-fade-leave-active {
  transition:
    opacity 80ms ease,
    transform 80ms ease;
}
.scale-fade-enter-from,
.scale-fade-leave-to {
  opacity: 0;
  transform: scale(0.95);
}
</style>
