<template>
  <div class="h-screen w-full overflow-hidden bg-[#060608] relative">
    <div v-if="state" class="flex h-screen w-full bg-[#060608] overflow-hidden">
      <!-- Blacklist Settings Modal -->
      <div
        v-if="showBlacklistSettings"
        class="fixed inset-0 z-[110] flex items-center justify-center p-4"
      >
        <div
          class="absolute inset-0 bg-black/80 backdrop-blur-xl"
          @click="showBlacklistSettings = false"
        ></div>
        <div class="relative w-full max-w-2xl z-10">
          <BlacklistSettings @close="showBlacklistSettings = false" />
        </div>
      </div>

      <!-- Navigation Sidebar -->
      <HomeSidebar
        active-view="editor"
        :cached-videos="state.cachedVideos.value"
        :is-processing="isProcessing"
        :processing-title="state.videoTitle.value"
        :processing-status="loadingLabel"
        :last-video="state.lastAccessedVideo.value"
        :last-clip="state.lastAccessedClip.value"
        :API_BASE="API_BASE"
        :default-collapsed="true"
        :is-floating="true"
      />

      <div class="flex-1 flex flex-col overflow-hidden relative">
        <div class="flex-1 flex overflow-hidden">
          <!-- Settings Sidebar -->
          <SidebarSettings />

          <!-- Content / Preview Area -->
          <div
            class="flex-1 flex flex-col items-stretch bg-surface-dark relative"
          >
            <div
              id="previewArea"
              class="flex-1 flex overflow-hidden min-h-0 relative flex-row w-full"
            >
              <div
                class="absolute inset-0 bg-noise opacity-[0.03] pointer-events-none mix-blend-overlay"
              ></div>

              <div
                class="flex items-stretch z-10 w-full max-w-full h-full p-0 overflow-hidden relative"
              >
                <!-- Video Workspace Pane -->
                <div
                  class="flex-1 flex items-center justify-center p-5 relative overflow-hidden"
                >
                  <!-- Clip Preparation Overlay -->
                  <EditorPipelineOverlay
                    :pipeline-step="pipelineStep"
                    :pipeline-step-idx="pipelineStepIdx"
                    @error-back="handleErrorBack"
                    @error-retry="handleErrorRetry"
                  />

                  <!-- Render Progress Overlay -->
                  <EditorRenderProgressOverlay />

                  <!-- Video Preview + Action Rail Group -->
                  <div
                    class="flex justify-center items-start gap-4 relative h-full"
                  >
                    <VideoPreview />
                    <EditorActionRail
                      :is-panel-open="isPanelOpen"
                      :editor-tab="editorTab"
                      class="transition-all duration-300"
                      :class="{
                        'opacity-40 pointer-events-none': isEditorLocked
                      }"
                      @toggle-tab="toggleTab"
                    />
                  </div>
                </div>

                <!-- Hooks Panel -->
                <EditorHooksListPanel
                  v-model:panel-tab="panelTab"
                  :is-current-hook-saved="isCurrentHookSaved"
                  :is-overlay-visible="isEditorLocked"
                  :is-hook-rendered="isHookRendered"
                  :is-active-hook="isActiveHook"
                  @select-hook="selectSidebarHook"
                  @save-current-hook="saveCurrentHook"
                  @remove-current-saved-hook="removeCurrentSavedHook"
                  @open-blacklist-settings="showBlacklistSettings = true"
                />

                <!-- Floating Subtitle / Thumbnail / Quote Panel Overlay -->
                <EditorFloatingPanel
                  :is-panel-open="isPanelOpen"
                  :editor-tab="editorTab"
                  @close="isPanelOpen = false"
                />
              </div>
            </div>
          </div>
        </div>

        <!-- Bottom Timeline -->
        <div
          data-testid="timeline-panel-container"
          class="border-t border-surface-border flex flex-col bg-[#060608] z-40 relative shrink-0"
          :style="{ height: `${timelineHeightPx}px` }"
        >
          <button
            type="button"
            data-testid="timeline-resize-handle"
            aria-label="Resize timeline height. Use Up and Down arrow keys to adjust."
            class="timeline-resize-handle group absolute -top-1.5 left-0 right-0 h-3 z-50 flex items-center justify-center bg-transparent border-0 p-0 cursor-ns-resize focus:outline-none focus-visible:ring-1 focus-visible:ring-accent-500"
            @pointerdown="startTimelineResize"
            @keydown.up.prevent="stepTimelineHeight(16)"
            @keydown.down.prevent="stepTimelineHeight(-16)"
          >
            <span
              class="w-10 h-1 rounded-full bg-white/15 group-hover:bg-accent-500/80 group-focus-visible:bg-accent-500 transition-colors"
              :class="{ 'bg-accent-500': isResizingTimeline }"
            ></span>
          </button>
          <TimelineEditor />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import '@yonru/remotion/editor-fonts.css';
import {
  ref,
  computed,
  watch,
  onMounted,
  nextTick,
  onActivated,
  onDeactivated,
  onUnmounted
} from 'vue';
import type { CachedVideo, Hook, ReadyClip } from '../types/clipper';
import {
  findMatchingClip as matchClipDomain,
  isHookRendered as checkHookRenderedDomain
} from '../utils/hookClipMatcher';

definePageMeta({
  layout: false,
  keepalive: true
});

const state = useClipperState();
const route = useRoute();
const router = useRouter();

const isOverlayVisible = useState<boolean>('isOverlayVisible', () => false);
let overlayTimeout: ReturnType<typeof setTimeout> | null = null;

const isPanelOpen = ref(false);
const editorTab = ref<'edit' | 'quote' | 'thumbnail'>('edit');

const MIN_TIMELINE_HEIGHT = 180;
const MAX_TIMELINE_HEIGHT = 520;
const TIMELINE_HEIGHT_STORAGE_KEY = 'yonru_timeline_height';
const timelineHeightPx = ref(256);
const isResizingTimeline = ref(false);
let timelineResizeStartY = 0;
let timelineResizeStartHeight = 256;

function clampTimelineHeight(height: number): number {
  const maxAllowed =
    typeof window !== 'undefined' && window.innerHeight > 300
      ? Math.min(MAX_TIMELINE_HEIGHT, Math.round(window.innerHeight * 0.6))
      : MAX_TIMELINE_HEIGHT;
  return Math.max(
    MIN_TIMELINE_HEIGHT,
    Math.min(maxAllowed, Math.round(height))
  );
}

function persistTimelineHeight(height: number) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(TIMELINE_HEIGHT_STORAGE_KEY, String(height));
  } catch {
    // Ignore storage failures in restricted contexts
  }
}

function stepTimelineHeight(delta: number) {
  timelineHeightPx.value = clampTimelineHeight(timelineHeightPx.value + delta);
  persistTimelineHeight(timelineHeightPx.value);
}

function handleTimelineResizeMove(e: PointerEvent) {
  if (!isResizingTimeline.value) return;
  const dy = timelineResizeStartY - e.clientY;
  timelineHeightPx.value = clampTimelineHeight(timelineResizeStartHeight + dy);
}

function stopTimelineResize() {
  if (!isResizingTimeline.value) return;
  isResizingTimeline.value = false;
  if (typeof window !== 'undefined') {
    window.removeEventListener('pointermove', handleTimelineResizeMove);
    window.removeEventListener('pointerup', stopTimelineResize);
    window.removeEventListener('pointercancel', stopTimelineResize);
  }
  if (typeof document !== 'undefined') {
    document.body.style.userSelect = '';
    document.body.style.cursor = '';
  }
  persistTimelineHeight(timelineHeightPx.value);
}

function startTimelineResize(e: PointerEvent) {
  if (e.button !== 0) return;
  e.preventDefault();
  isResizingTimeline.value = true;
  timelineResizeStartY = e.clientY;
  timelineResizeStartHeight = timelineHeightPx.value;
  if (typeof window !== 'undefined') {
    window.addEventListener('pointermove', handleTimelineResizeMove);
    window.addEventListener('pointerup', stopTimelineResize);
    window.addEventListener('pointercancel', stopTimelineResize);
  }
  if (typeof document !== 'undefined') {
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'ns-resize';
  }
}

const toggleTab = (tab: 'edit' | 'quote' | 'thumbnail') => {
  if (isPanelOpen.value && editorTab.value === tab) {
    isPanelOpen.value = false;
  } else {
    editorTab.value = tab;
    isPanelOpen.value = true;
  }
};

function handleGlobalKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && isPanelOpen.value) {
    if (
      e.defaultPrevented ||
      (typeof document !== 'undefined' &&
        Boolean(document.querySelector('dialog[open]')))
    ) {
      return;
    }
    isPanelOpen.value = false;
  }
}

let isGlobalKeydownAttached = false;

function attachGlobalKeydown() {
  if (typeof window === 'undefined' || isGlobalKeydownAttached) return;
  window.addEventListener('keydown', handleGlobalKeydown);
  isGlobalKeydownAttached = true;
}

function detachGlobalKeydown() {
  if (typeof window === 'undefined' || !isGlobalKeydownAttached) return;
  window.removeEventListener('keydown', handleGlobalKeydown);
  isGlobalKeydownAttached = false;
}

const showBlacklistSettings = ref(false);
const panelTab = ref<'generated' | 'saved'>(
  (route.query.tab as any) || 'generated'
);
const hasBeenMounted = ref(false);
let isEditorActive = false;

const isRendering = computed(() => state?.renderStatus?.value === 'rendering');
const isEditorLocked = computed(
  () =>
    state?.isEditorLocked?.value ??
    (isOverlayVisible.value ||
      isRendering.value ||
      Boolean(state?.outputUrl?.value))
);

watch(
  () => state?.isRenderPreviewActive?.value || Boolean(state?.outputUrl?.value),
  isActive => {
    if (isActive) {
      isPanelOpen.value = false;
    }
  }
);

const readyClips =
  state.readyClips ?? useState<ReadyClip[]>('readyClips', () => []);
const API_BASE = resolveApiBase();

const isCurrentHookSaved = computed(() => {
  if (!state?.activeHook?.value || !state?.savedHooks?.value?.length)
    return false;
  const active = state.activeHook.value;
  const aStart =
    typeof active.start === 'string' ? parseFloat(active.start) : active.start;
  const aEnd =
    typeof active.end === 'string' ? parseFloat(active.end) : active.end;

  return state.savedHooks.value.some((h: Hook) => {
    const hStart = typeof h.start === 'string' ? parseFloat(h.start) : h.start;
    const hEnd = typeof h.end === 'string' ? parseFloat(h.end) : h.end;
    return Math.abs(aStart - hStart) < 0.1 && Math.abs(aEnd - hEnd) < 0.1;
  });
});

const currentSavedHookId = computed(() => {
  if (!state?.activeHook?.value || !state?.savedHooks?.value?.length)
    return null;
  const active = state.activeHook.value;
  const aStart =
    typeof active.start === 'string' ? parseFloat(active.start) : active.start;
  const aEnd =
    typeof active.end === 'string' ? parseFloat(active.end) : active.end;

  const match = state.savedHooks.value.find((h: Hook) => {
    const hStart = typeof h.start === 'string' ? parseFloat(h.start) : h.start;
    const hEnd = typeof h.end === 'string' ? parseFloat(h.end) : h.end;
    return Math.abs(aStart - hStart) < 0.1 && Math.abs(aEnd - hEnd) < 0.1;
  });
  return match?._id || null;
});

function saveCurrentHook() {
  if (state?.activeHook?.value && state.saveHook) {
    state.saveHook(state.activeHook.value);
  }
}

async function removeCurrentSavedHook() {
  const hookId = currentSavedHookId.value;
  if (hookId && state.deleteSavedHook) {
    await state.deleteSavedHook(hookId);
  }
}

async function fetchReadyClips(
  options: { force?: boolean; silent?: boolean } = { silent: true }
) {
  return (
    state.fetchReadyClips?.({
      force: options.force,
      silent: options.silent ?? true
    }) ?? Promise.resolve(readyClips.value)
  );
}

function findMatchingClip(hook: Hook | null): ReadyClip | undefined {
  return matchClipDomain(
    hook,
    readyClips.value,
    state.folderName.value,
    state.startSafetyBuffer?.value ?? 2.0
  );
}

function isHookRendered(hook: Hook | null): boolean {
  return checkHookRenderedDomain(
    hook,
    readyClips.value,
    state.folderName.value,
    state.jobStatus.value,
    state.activeHook.value,
    state.clipId.value,
    state.startSafetyBuffer?.value ?? 2.0
  );
}

function isActiveHook(hook: Hook) {
  if (!state?.activeHook?.value) return false;
  const active = state.activeHook.value;
  const hStart =
    typeof hook.start === 'string' ? parseFloat(hook.start) : hook.start;
  const hEnd = typeof hook.end === 'string' ? parseFloat(hook.end) : hook.end;
  const aStart =
    typeof active.start === 'string' ? parseFloat(active.start) : active.start;
  const aEnd =
    typeof active.end === 'string' ? parseFloat(active.end) : active.end;

  return Math.abs(aStart - hStart) < 0.1 && Math.abs(aEnd - hEnd) < 0.1;
}

function handleErrorBack() {
  state.jobStatus.value = 'idle';
  state.jobError.value = null;
  state.isMediaLoading.value = false;
  router.push('/');
}

function handleErrorRetry() {
  if (state.activeHook.value) {
    state.extractClip(state.activeHook.value);
  }
}

const isProcessing = computed(() => {
  return [
    'queued',
    'checking_transcript',
    'downloading_video',
    'downloading_ai_models',
    'transcribing',
    'generating_hooks',
    'cutting',
    'extracting_video'
  ].includes(state.jobStatus.value);
});

const loadingLabel = computed(() => {
  const map: Record<string, string> = {
    queued: 'STARTING PIPELINE...',
    checking_transcript: 'VERIFYING TRANSCRIPT ACCESSIBILITY...',
    downloading_video: 'DOWNLOADING 1080p VIDEO...',
    downloading_ai_models: 'FETCHING AI MODELS (FIRST RUN)...',
    transcribing: `TRANSCRIBING WITH WHISPER (${state.whisperModel.value.toUpperCase()})...`,
    generating_hooks: 'GEMINI AI ANALYZING...',
    cutting: 'CUTTING SEGMENT...',
    extracting_video: 'EXTRACTING VIDEO FRAME...'
  };
  return map[state.jobStatus.value] || 'PROCESSING...';
});

let sidebarSwitchSeq = 0;

async function selectSidebarHook(hook: Hook) {
  if (state.jobStatus.value === 'cutting' || isActiveHook(hook)) return;

  const hooksList =
    panelTab.value === 'saved' ? state.savedHooks.value : state.hooks.value;
  const hookIndex = hooksList.indexOf(hook);
  const matchingClip = findMatchingClip(hook);
  const switchSeq = ++sidebarSwitchSeq;
  const wasAlreadySwitching = Boolean(state.isSwitchingClip?.value);
  const shouldStartClipSwitch =
    Boolean(matchingClip) && (state.canStartClipSwitch?.() ?? false);

  if (state.isPlaying) {
    state.isPlaying.value = false;
  }

  if (shouldStartClipSwitch && matchingClip) {
    state.beginClipSwitch?.(matchingClip.clip_id);
  } else {
    state.cancelClipSwitch?.(true);
  }

  const hadActiveClipToSave = Boolean(
    state?.activeHook?.value && state?.clipId?.value
  );
  // Highlight clicked Studio Hook Card immediately; clipId stays on the outgoing
  // clip until atomic swap so flushBeforeClipSwitch persists to the outgoing clip cleanly.
  if (state?.activeHook) {
    state.activeHook.value = hook;
  }

  const incomingTarget =
    matchingClip && state.folderName.value
      ? { folderName: state.folderName.value, clipId: matchingClip.clip_id }
      : null;
  const shouldFlushOutgoing = !wasAlreadySwitching && hadActiveClipToSave;
  if (shouldFlushOutgoing || incomingTarget) {
    try {
      await state.flushBeforeClipSwitch?.(incomingTarget, {
        flushOutgoing: shouldFlushOutgoing
      });
    } catch (e) {
      console.error('[editor] Failed to flush clip state before switching:', e);
    }
  }

  if (switchSeq !== sidebarSwitchSeq) return;

  const query: Record<string, string | number | (string | null)[] | null> = {
    ...(route.query as Record<string, string | number | (string | null)[]>),
    hook_index: hookIndex >= 0 ? hookIndex : 0,
    tab: panelTab.value
  };
  if (matchingClip) {
    query.clip_id = matchingClip.clip_id;
  } else {
    delete query.clip_id;
  }
  router.replace({ query });

  if (matchingClip) {
    console.log(
      '[editor] Hook is already rendered, loading ready clip:',
      matchingClip.clip_id
    );
    state.loadReadyClipIntoEditor(
      state.folderName.value || '',
      matchingClip.clip_id
    );
  } else {
    console.log('[editor] Hook is not rendered, starting extraction...');
    state.extractClip(hook);
  }
}

let restoreQueryWatcher: (() => void) | null = null;

type SessionActivationAction =
  | 'already_hydrated'
  | 'already_polling'
  | 'started_polling'
  | 'loaded_ready_clip'
  | 'noop';

async function restoreStateFromQuery(): Promise<SessionActivationAction> {
  if (restoreQueryWatcher) {
    restoreQueryWatcher();
    restoreQueryWatcher = null;
  }

  const jobId = route.query.job_id as string;
  const folder = route.query.folder as string;
  const clipId = route.query.clip_id as string;
  const hookIndex = parseInt(route.query.hook_index as string);
  const tab: 'generated' | 'saved' =
    (route.query.tab as string) === 'saved' ? 'saved' : 'generated';
  panelTab.value = tab;

  if (!jobId && !(folder && clipId)) {
    return 'noop';
  }

  const targetIndex = Number.isNaN(hookIndex) ? 0 : hookIndex;

  let action: SessionActivationAction = 'noop';
  if (state.activateClipSession) {
    const result = await state.activateClipSession({
      jobId: jobId || null,
      folderName: folder || null,
      clipId: clipId || null
    });
    action = result.action;
  } else if (jobId) {
    if (state.jobId) state.jobId.value = jobId;
    if (state.folderName && folder) state.folderName.value = folder;
    if (state.clipId && clipId) state.clipId.value = clipId;
    state?.startPolling?.('extracting_clip');
    action = 'started_polling';
  } else if (folder && clipId) {
    await state.loadReadyClipIntoEditor(folder, clipId);
    action = 'loaded_ready_clip';
  }

  if (action === 'already_hydrated') {
    const hooksList =
      tab === 'saved' ? state?.savedHooks?.value : state?.hooks?.value;
    const matchedHook = hooksList?.[targetIndex];
    if (matchedHook && state?.activeHook && !state.activeHook.value) {
      state.activeHook.value = matchedHook;
    }
    return action;
  }

  if ((action === 'started_polling' || action === 'already_polling') && jobId) {
    restoreQueryWatcher = watch(
      [
        () => state?.jobStatus?.value,
        () => state?.hooks?.value,
        () => state?.savedHooks?.value
      ],
      () => {
        const status = state?.jobStatus?.value || 'idle';
        const hooksAvailable =
          (state?.hooks?.value?.length || 0) > 0 ||
          (state?.savedHooks?.value?.length || 0) > 0;

        if (
          status === 'ready' ||
          (status === 'hooks_ready' && hooksAvailable)
        ) {
          const hooksList =
            tab === 'saved' ? state?.savedHooks?.value : state?.hooks?.value;
          const targetHook = hooksList?.[targetIndex];
          if (targetHook) {
            console.log('[editor] Restoring hook from index:', targetIndex);
            if (
              state?.activeHook &&
              (!state.activeHook.value || status !== 'ready')
            ) {
              state.activeHook.value = targetHook;
            }
            if (status !== 'ready') {
              state?.extractClip?.(targetHook);
            }
          }
          nextTick(() => {
            if (restoreQueryWatcher) {
              restoreQueryWatcher();
              restoreQueryWatcher = null;
            }
          });
        }
      },
      { immediate: true }
    );
  }

  return action;
}

// Pipeline loading overlay calculations
const pipelineStep = computed(() => {
  const status = state?.jobStatus?.value || 'idle';
  if (
    state?.activeHook?.value &&
    !isHookRendered(state.activeHook.value) &&
    status !== 'ready'
  ) {
    return status === 'transcribing' ? 'transcribing' : 'cutting';
  }
  return status;
});

const pipelineStepIdx = computed(() => {
  const map: Record<string, number> = { cutting: 0, transcribing: 1, ready: 2 };
  return map[pipelineStep.value] ?? 2;
});

const isPreparationStage = computed(() =>
  ['cutting', 'transcribing', 'error'].includes(state?.jobStatus?.value || '')
);

watch(
  [
    isPreparationStage,
    () => state?.isMediaLoading?.value ?? false,
    () => state?.jobStatus?.value
  ],
  ([preparing, mediaLoading, status]) => {
    if (preparing) {
      isOverlayVisible.value = true;
      if (overlayTimeout) {
        clearTimeout(overlayTimeout);
        overlayTimeout = null;
      }
      return;
    }

    if (mediaLoading && isOverlayVisible.value) {
      if (overlayTimeout) {
        clearTimeout(overlayTimeout);
        overlayTimeout = null;
      }
      return;
    }

    if (status === 'ready' && isOverlayVisible.value) {
      if (!overlayTimeout) {
        overlayTimeout = setTimeout(() => {
          isOverlayVisible.value = false;
          overlayTimeout = null;
        }, 800);
      }
      return;
    }

    isOverlayVisible.value = false;
    if (overlayTimeout) {
      clearTimeout(overlayTimeout);
      overlayTimeout = null;
    }
  },
  { immediate: true }
);

watch(
  () => state.renderStatus.value,
  newStatus => {
    if (newStatus === 'done') {
      state.invalidateReadyClipsCache?.();
      void fetchReadyClips({ force: true, silent: true });
    }
  }
);

function recordActiveEditorClip() {
  if (!isEditorActive) return;
  const folder = state.folderName.value;
  const currentClipId = state.clipId.value;
  if (!folder || !currentClipId || state.jobStatus.value !== 'ready') return;

  const existingLastClip = state.lastAccessedClip?.value;
  const isSameLastClip = Boolean(
    existingLastClip &&
    existingLastClip.folder === folder &&
    existingLastClip.clip_id === currentClipId
  );
  if (!isSameLastClip) {
    const parentVideo = state.cachedVideos?.value?.find(
      (v: CachedVideo) => v.folder_name === folder || v.video_id === folder
    );
    const resolvedTheme =
      state.activeHook.value?.theme ||
      state.activeHook.value?.title ||
      'Current Clip';
    const resolvedThumbnail = state.activeHook.value?.thumbnail_url;
    const resolvedVideoTitle = state.videoTitle?.value || parentVideo?.title;

    state.setLastClip?.(
      folder,
      currentClipId,
      resolvedTheme,
      resolvedThumbnail,
      resolvedTheme,
      resolvedVideoTitle
    );
  }

  if (route.query.clip_id !== currentClipId || route.query.folder !== folder) {
    router.replace({
      query: {
        ...route.query,
        folder,
        clip_id: currentClipId
      }
    });
  }
}

watch(
  [() => state.jobStatus.value, () => state.clipReadyVersion?.value ?? 0],
  ([newStatus, newClipReadyVersion], [oldStatus, oldClipReadyVersion]) => {
    const becameReady = newStatus === 'ready' && oldStatus !== 'ready';
    const hydratedReadyClip =
      newClipReadyVersion !== oldClipReadyVersion && newClipReadyVersion > 0;
    if (becameReady || hydratedReadyClip) {
      state.invalidateReadyClipsCache?.();
      void fetchReadyClips({ force: true, silent: true });
      recordActiveEditorClip();
    }
  }
);

watch(
  () => state.jobId.value,
  newJobId => {
    if (newJobId && route.query.job_id !== newJobId) {
      const query = { ...route.query, job_id: newJobId };
      router.replace({ query });
    }
  }
);

async function syncEditorEntryData() {
  const action = await restoreStateFromQuery();
  if (action === 'already_hydrated') {
    recordActiveEditorClip();
  }
  void fetchReadyClips({ silent: true });
  if (state.cachedVideos.value.length === 0) {
    void state.fetchCached();
  }
  if (
    action !== 'already_hydrated' &&
    action !== 'already_polling' &&
    action !== 'started_polling' &&
    state.folderName.value &&
    state.savedHooks.value.length === 0
  ) {
    void state.fetchSavedHooks();
  }
}

onMounted(() => {
  isEditorActive = true;
  console.log('[yonru] Editor mounted (first time)');
  state.isNavigatingToEditor.value = false;

  if (import.meta.client) {
    const saved = localStorage.getItem('yonru_last_video');
    if (saved) state.lastAccessedVideoId.value = saved;
  }

  if (typeof localStorage !== 'undefined') {
    try {
      const savedHeight = Number(
        localStorage.getItem(TIMELINE_HEIGHT_STORAGE_KEY)
      );
      if (Number.isFinite(savedHeight) && savedHeight > 0) {
        timelineHeightPx.value = clampTimelineHeight(savedHeight);
      }
    } catch {
      // Ignore storage errors
    }
  }
  void syncEditorEntryData();
  state.initPersistence();
  attachGlobalKeydown();
  nextTick(() => {
    hasBeenMounted.value = true;
  });
});

onActivated(() => {
  isEditorActive = true;
  attachGlobalKeydown();
  if (hasBeenMounted.value) {
    console.log('[yonru] Editor activated (returned from cache)');
    state.isNavigatingToEditor.value = false;
    void syncEditorEntryData();
  }
});

onDeactivated(() => {
  isEditorActive = false;
  console.log('[yonru] Editor deactivated — stopping background polling');
  if (state?.isPlaying) {
    state.isPlaying.value = false;
  }
  detachGlobalKeydown();
  stopTimelineResize();
  state.stopPolling();
  void state?.flushSessionSaves?.();
  if (restoreQueryWatcher) {
    restoreQueryWatcher();
    restoreQueryWatcher = null;
  }
  if (overlayTimeout) {
    clearTimeout(overlayTimeout);
    overlayTimeout = null;
  }
});

onUnmounted(() => {
  isEditorActive = false;
  stopTimelineResize();
  detachGlobalKeydown();
  if (restoreQueryWatcher) {
    restoreQueryWatcher();
    restoreQueryWatcher = null;
  }
  if (overlayTimeout) {
    clearTimeout(overlayTimeout);
    overlayTimeout = null;
  }
});
</script>

<style scoped>
.timeline-resize-handle {
  touch-action: none;
  -webkit-user-select: none;
  user-select: none;
}
</style>
