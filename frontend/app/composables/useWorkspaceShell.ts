// Lightweight shell composable for global chrome, home, settings, and prompts views.
// Keeps editor-only engines (Konva, timeline, safety auditor, subtitle styles, session autosave)
// out of the global entry bundle and loads them dynamically only on editor entry/actions.
import { computed, effectScope } from 'vue';
import { useAppNotifier } from './useAppNotifier';
import { useSystemDiagnostics } from './useSystemDiagnostics';
import { usePromptRepository } from './usePromptRepository';
import { useCachedLibrary } from './useCachedLibrary';
import { useReleaseUpdates } from './useReleaseUpdates';
import { HOOK_DISCOVERY_MODELS } from '../utils/hookDiscoveryModels';
import {
  DEFAULT_TRANSCRIPTION_ENGINE,
  TRANSCRIPTION_ENGINES
} from '../utils/transcriptionEngines';
import { DEFAULT_WHISPER_MODEL, WHISPER_MODELS } from '../utils/whisperModels';
import { bindShellPersistence } from '../utils/shellPersistence';
import { isClipSessionHydratedMatch } from '../utils/clipSessionHydration';
import { resetPipelineTelemetryRefs } from '../utils/pipelineStatus';
import type {
  Hook,
  HookExtractOptions,
  JobApiResponse,
  CachedAnalysisOptions,
  LastAnalysisRequest,
  PipelineErrorDetail,
  PipelineStageTelemetry,
  TranscriptionEngineId
} from '../types/clipper';
import type { HydratedClipSessionRef } from './useClipperJob';
import type { PollingPhase, PollingStopReason } from '../utils/jobCoordinator';
import type {
  OpenReadyClipInput,
  OpenReadyClipOptions,
  EditorRouterLike,
  LoadReadyClipMeta
} from './useClipEditorSession';

export interface ClipperStateBridge {
  openReadyClipInEditor: (
    clip: OpenReadyClipInput,
    router: EditorRouterLike,
    options?: OpenReadyClipOptions
  ) => Promise<boolean>;
  loadReadyClipIntoEditor: (
    folder: string,
    clipId: string,
    meta?: LoadReadyClipMeta
  ) => Promise<void>;
  analyzeUrl: (force?: boolean) => Promise<void>;
  analyzeCached: (
    videoId: string,
    force?: boolean,
    options?: CachedAnalysisOptions
  ) => Promise<void>;
  retryLastAnalysis: () => Promise<void>;
  extractClip: (hook: Hook, options?: HookExtractOptions) => Promise<void>;
  startPolling: (phase?: PollingPhase) => void;
  stopPolling: () => void;
  refreshJobStatus?: () => Promise<JobApiResponse | null>;
  isPolling: () => boolean;
  resetWorkspace: () => void;
}

export interface WorkspaceShellSubComposables {
  notifier: ReturnType<typeof useAppNotifier>;
  diagnostics: ReturnType<typeof useSystemDiagnostics>;
  promptRepo: ReturnType<typeof usePromptRepository>;
  library: ReturnType<typeof useCachedLibrary>;
  releaseUpdates: ReturnType<typeof useReleaseUpdates>;
}

let cachedShell: ReturnType<typeof createWorkspaceShell> | null = null;
let loadedClipperState: ClipperStateBridge | null = null;
const shellPartsRegistry = new WeakMap<object, WorkspaceShellSubComposables>();

export function registerClipperStateBridge(
  bridge: ClipperStateBridge | null
): void {
  loadedClipperState = bridge;
}

export function getWorkspaceShellSubComposables(
  shell: object
): WorkspaceShellSubComposables | undefined {
  return shellPartsRegistry.get(shell);
}

export const useWorkspaceShell = () => {
  if (import.meta.server) {
    return createWorkspaceShell();
  }

  if (!cachedShell) {
    const scope = effectScope(true);
    try {
      const created = scope.run(() => createWorkspaceShell());
      if (!created) {
        scope.stop();
        throw new Error('Failed to initialize workspace shell state');
      }
      cachedShell = created;
    } catch (err) {
      scope.stop();
      throw err;
    }
  }
  return cachedShell;
};

function createWorkspaceShell() {
  const notifier = useAppNotifier();
  const diagnostics = useSystemDiagnostics();
  const promptRepo = usePromptRepository(notifier);
  const library = useCachedLibrary();
  const releaseUpdates = useReleaseUpdates();

  // Shared Nuxt useState keys mirrored with useClipperState / useClipperJob / useClipEditorSession
  const jobId = useState<string | null>('jobId', () => null);
  const isMediaLoading = useState<boolean>('isMediaLoading', () => false);
  const jobStatus = useState<string>('jobStatus', () => 'idle');
  const jobError = useState<string | null>('jobError', () => null);
  const jobErrorDetail = useState<PipelineErrorDetail | null>(
    'jobErrorDetail',
    () => null
  );
  const lastAnalysisRequest = useState<LastAnalysisRequest | null>(
    'lastAnalysisRequest',
    () => null
  );
  const isNavigatingToEditor = useState<boolean>(
    'isNavigatingToEditor',
    () => false
  );
  const hydratedSession = useState<HydratedClipSessionRef | null>(
    'hydratedSession',
    () => null
  );
  const startSafetyBuffer = useState<number>('startSafetyBuffer', () => 2.0);
  const isCachedAnalysis = useState<boolean>('isCachedAnalysis', () => false);
  const openingCachedVideoId = useState<string | null>(
    'openingCachedVideoId',
    () => null
  );
  let shellOpenCachedInFlight = false;
  const downloadPercent = useState<number>('downloadPercent', () => 0);
  const fetchEtaSeconds = useState<number | null>(
    'fetchEtaSeconds',
    () => null
  );
  const fetchFromCache = useState<boolean | null>('fetchFromCache', () => null);
  const lastPollingStopReason = useState<PollingStopReason | null>(
    'lastPollingStopReason',
    () => null
  );

  const videoTitle = useState<string>('videoTitle', () => '');
  const videoChannel = useState<string>('videoChannel', () => '');
  const videoDuration = useState<number>('videoDuration', () => 0);
  const videoThumbnailUrl = useState<string | null>(
    'videoThumbnailUrl',
    () => null
  );
  const pipelineStages = useState<PipelineStageTelemetry[]>(
    'pipelineStages',
    () => []
  );
  const pipelineStartedAt = useState<number | null>(
    'pipelineStartedAt',
    () => null
  );
  const videoId = useState<string | null>('videoId', () => null);
  const hasHeatmap = useState<boolean>('hasHeatmap', () => false);
  const hasLocalVideo = useState<boolean>('hasLocalVideo', () => false);
  const videoUrl = useState<string | null>('videoUrl', () => null);
  const videoFps = useState<number>('videoFps', () => 30);

  const folderName = useState<string | null>('folderName', () => null);
  const clipId = useState<string | null>('clipId', () => null);
  const hooks = useState<Hook[]>('hooks', () => []);
  const activeHook = useState<Hook | null>('activeHook', () => null);

  const youtubeUrl = useState<string>('youtubeUrl', () => '');
  const language = useState<string>('language', () => 'id');
  const transcriptionEngine = useState<TranscriptionEngineId>(
    'transcriptionEngine',
    () => DEFAULT_TRANSCRIPTION_ENGINE
  );
  const whisperModel = useState<string>(
    'whisperModel',
    () => DEFAULT_WHISPER_MODEL
  );

  const canRetryLastAnalysis = computed(() => {
    const last = lastAnalysisRequest.value;
    if (!last) return false;
    if (last.type === 'cached') {
      return Boolean(last.videoId && last.videoId.trim().length > 0);
    }
    return Boolean(last.url && last.url.trim().length > 0);
  });

  let isShellPersistenceInitialized = false;
  let pollingCancelled = false;

  function formatDuration(sec: number) {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  function setJobError(
    message: string | null,
    detail: PipelineErrorDetail | null = null,
    options?: { clearRetryTarget?: boolean }
  ) {
    jobError.value = message;
    jobErrorDetail.value = detail;
    if (options?.clearRetryTarget) {
      lastAnalysisRequest.value = null;
    }
  }

  function clearJobError() {
    jobError.value = null;
    jobErrorDetail.value = null;
    if (jobStatus.value === 'error') {
      jobStatus.value =
        hooks.value.length > 0 || library.savedHooks.value.length > 0
          ? 'ready'
          : 'idle';
    }
  }

  function clearHydratedSession() {
    hydratedSession.value = null;
  }

  function initShellPersistence() {
    if (import.meta.server || isShellPersistenceInitialized) return;
    isShellPersistenceInitialized = true;

    bindShellPersistence({
      promptRepo,
      library: {
        transcriptionEngine,
        whisperModel,
        language,
        lastAccessedVideoId: library.lastAccessedVideoId,
        lastAccessedVideoStored: library.lastAccessedVideoStored,
        lastAccessedClip: library.lastAccessedClip
      }
    });
  }

  async function loadEditorState(): Promise<ClipperStateBridge> {
    if (loadedClipperState) {
      return loadedClipperState;
    }
    const mod = await import('./useClipperState');
    const editorState = mod.useClipperState();
    loadedClipperState = editorState;
    return editorState;
  }

  function isReadyClipHydrated(folder: string, targetClipId: string): boolean {
    return isClipSessionHydratedMatch(
      {
        hydratedSession: hydratedSession.value,
        jobStatus: jobStatus.value,
        isMediaLoading: isMediaLoading.value,
        jobId: jobId.value,
        videoUrl: videoUrl.value
      },
      { folderName: folder, clipId: targetClipId }
    );
  }

  async function openReadyClipInEditor(
    clip: OpenReadyClipInput,
    router: EditorRouterLike,
    options?: OpenReadyClipOptions
  ): Promise<boolean> {
    const folder = clip.folder_name || clip.folder || '';
    if (!folder || !clip.clip_id) {
      return false;
    }

    const alreadyHydrated = isReadyClipHydrated(folder, clip.clip_id);
    if (!alreadyHydrated) {
      isNavigatingToEditor.value = true;
    }
    try {
      const editorState = await loadEditorState();
      const opened = await editorState.openReadyClipInEditor(
        clip,
        router,
        options
      );
      if (!opened) {
        isNavigatingToEditor.value = false;
      }
      return opened;
    } catch (e) {
      console.error('[yonru] Failed to load ready clip:', e);
      isNavigatingToEditor.value = false;
      notifier.showToast('Failed to load clip data', 'error');
      return false;
    }
  }

  async function loadReadyClipIntoEditor(
    folder: string,
    id: string,
    meta?: LoadReadyClipMeta
  ) {
    const editorState = await loadEditorState();
    return editorState.loadReadyClipIntoEditor(folder, id, meta);
  }

  async function analyzeUrl(force = false) {
    const editorState = await loadEditorState();
    return editorState.analyzeUrl(force);
  }

  async function analyzeCached(
    videoId: string,
    force = false,
    options?: CachedAnalysisOptions
  ) {
    if (!force) {
      if (shellOpenCachedInFlight) return;
      shellOpenCachedInFlight = true;
      openingCachedVideoId.value = videoId;
    }
    try {
      const editorState = await loadEditorState();
      return await editorState.analyzeCached(videoId, force, options);
    } finally {
      if (!force) {
        shellOpenCachedInFlight = false;
        openingCachedVideoId.value = null;
      }
    }
  }

  async function retryLastAnalysis() {
    const editorState = await loadEditorState();
    return editorState.retryLastAnalysis();
  }

  async function extractClip(hook: Hook, options?: HookExtractOptions) {
    const editorState = await loadEditorState();
    return options !== undefined
      ? editorState.extractClip(hook, options)
      : editorState.extractClip(hook);
  }

  function startPolling(phase?: PollingPhase) {
    pollingCancelled = false;
    lastPollingStopReason.value = null;
    if (loadedClipperState) {
      loadedClipperState.startPolling(phase);
      return;
    }
    void loadEditorState().then(editorState => {
      if (pollingCancelled || !jobId.value) return;
      editorState.startPolling(phase);
    });
  }

  function stopPolling() {
    pollingCancelled = true;
    loadedClipperState?.stopPolling();
  }

  async function refreshJobStatus(): Promise<JobApiResponse | null> {
    if (!jobId.value) return null;
    const editorState = await loadEditorState();
    return (await editorState.refreshJobStatus?.()) ?? null;
  }

  function isPolling() {
    return loadedClipperState?.isPolling() ?? false;
  }

  function resetWorkspace() {
    pollingCancelled = true;
    if (loadedClipperState) {
      loadedClipperState.resetWorkspace();
      return;
    }
    clearHydratedSession();
    folderName.value = null;
    clipId.value = null;
    hooks.value = [];
    activeHook.value = null;
    jobId.value = null;
    jobStatus.value = 'idle';
    clearJobError();
    lastAnalysisRequest.value = null;
    library.savedHooks.value = [];
    videoUrl.value = null;
    isMediaLoading.value = false;
    isCachedAnalysis.value = false;
    downloadPercent.value = 0;
    fetchEtaSeconds.value = null;
    fetchFromCache.value = null;
    videoId.value = null;
    hasLocalVideo.value = false;
    lastPollingStopReason.value = null;
    resetPipelineTelemetryRefs({
      videoTitle,
      videoChannel,
      videoDuration,
      videoThumbnailUrl,
      pipelineStages,
      pipelineStartedAt
    });
  }

  const shellState = {
    // Notifications
    toast: notifier.toast,
    showToast: notifier.showToast,
    dismissToast: notifier.dismissToast,

    // System diagnostics & configuration catalogs
    systemHealth: diagnostics.systemHealth,
    checkingHealth: diagnostics.checkingHealth,
    healthError: diagnostics.healthError,
    isAnyPrerequisiteMissing: diagnostics.isAnyPrerequisiteMissing,
    settingsScrollTarget: diagnostics.settingsScrollTarget,
    geminiModel: diagnostics.geminiModel,
    geminiThinkingLevel: diagnostics.geminiThinkingLevel,
    hardwareProfile: diagnostics.hardwareProfile,
    detectingHardware: diagnostics.detectingHardware,
    hardwareError: diagnostics.hardwareError,
    checkSystemHealth: diagnostics.checkSystemHealth,
    invalidateSystemHealthCache: diagnostics.invalidateSystemHealthCache,
    detectHardwareProfile: diagnostics.detectHardwareProfile,
    ensureHardwareProfileDetected: diagnostics.ensureHardwareProfileDetected,
    transcriptionEngineSyncVersion: diagnostics.transcriptionEngineSyncVersion,
    whisperModelSyncVersion: diagnostics.whisperModelSyncVersion,
    transcriptionEngines: TRANSCRIPTION_ENGINES,
    whisperModels: WHISPER_MODELS,
    hookDiscoveryModels: HOOK_DISCOVERY_MODELS,

    // Prompts repository
    promptPresets: promptRepo.promptPresets,
    promptFolders: promptRepo.promptFolders,
    promptsList: promptRepo.promptsList,
    isPromptsLoading: promptRepo.isPromptsLoading,
    promptsError: promptRepo.promptsError,
    selectedPrompt: promptRepo.selectedPrompt,
    contentMode: promptRepo.contentMode,
    setContentMode: promptRepo.setContentMode,
    extractionMode: promptRepo.extractionMode,
    selectedPresetId: promptRepo.selectedPresetId,
    focusTopic: promptRepo.focusTopic,
    minDuration: promptRepo.minDuration,
    maxDuration: promptRepo.maxDuration,
    fetchPrompts: promptRepo.fetchPrompts,
    createPrompt: promptRepo.createPrompt,
    addPrompt: promptRepo.addPrompt,
    editPrompt: promptRepo.editPrompt,
    movePrompt: promptRepo.movePrompt,
    deletePrompt: promptRepo.deletePrompt,
    createFolder: promptRepo.createFolder,
    renameFolder: promptRepo.renameFolder,
    deleteFolder: promptRepo.deleteFolder,

    // Cached library & saved hooks
    cachedVideos: library.cachedVideos,
    isCachedLoading: library.isCachedLoading,
    isCachedMoreLoading: library.isCachedMoreLoading,
    cachedVideosFetchError: library.cachedVideosFetchError,
    cachedVideosTotal: library.cachedVideosTotal,
    cachedVideosPage: library.cachedVideosPage,
    cachedVideosLimit: library.cachedVideosLimit,
    cachedVideosSearch: library.cachedVideosSearch,
    cachedVideosSortBy: library.cachedVideosSortBy,
    cachedVideosSortOrder: library.cachedVideosSortOrder,
    cachedVideosHasMore: library.cachedVideosHasMore,
    lastAccessedVideoId: library.lastAccessedVideoId,
    lastAccessedClip: library.lastAccessedClip,
    lastAccessedVideoStored: library.lastAccessedVideoStored,
    lastAccessedVideo: library.lastAccessedVideo,
    savedHooks: library.savedHooks,
    readyClips: library.readyClips,
    isReadyClipsLoading: library.isReadyClipsLoading,
    hasReadyClipsLoaded: library.hasReadyClipsLoaded,
    fetchCached: library.fetchCached,
    fetchReadyClips: library.fetchReadyClips,
    invalidateReadyClipsCache: library.invalidateReadyClipsCache,
    invalidateCachedVideosCache: library.invalidateCachedVideosCache,
    invalidateCachedVideoSource: library.invalidateCachedVideoSource,
    setCachedVideosSort: library.setCachedVideosSort,
    restoreCachedSortPreference: library.restoreCachedSortPreference,
    setLastAccessed: library.setLastAccessed,
    setLastClip: library.setLastClip,
    fetchSavedHooks: library.fetchSavedHooks,
    saveHook: library.saveHook,
    deleteSavedHook: library.deleteSavedHook,

    // Release updates
    installedVersion: releaseUpdates.installedVersion,
    hasAvailableUpdate: releaseUpdates.hasAvailableUpdate,
    latestAvailableVersion: releaseUpdates.latestAvailableVersion,
    checkForUpdates: releaseUpdates.checkForUpdates,

    // Shared job / home / navigation state refs
    jobId,
    isMediaLoading,
    jobStatus,
    jobError,
    jobErrorDetail,
    lastAnalysisRequest,
    canRetryLastAnalysis,
    isNavigatingToEditor,
    hydratedSession,
    startSafetyBuffer,
    isCachedAnalysis,
    openingCachedVideoId,
    downloadPercent,
    fetchEtaSeconds,
    fetchFromCache,
    lastPollingStopReason,
    videoId,
    videoTitle,
    videoChannel,
    videoDuration,
    videoThumbnailUrl,
    pipelineStages,
    pipelineStartedAt,
    hasHeatmap,
    hasLocalVideo,
    videoUrl,
    videoFps,
    folderName,
    clipId,
    hooks,
    activeHook,
    youtubeUrl,
    language,
    transcriptionEngine,
    whisperModel,

    // Pure shell helpers
    formatDuration,
    setJobError,
    clearJobError,
    clearHydratedSession,
    initShellPersistence,
    initPersistence: initShellPersistence,

    // Lazy-bridged actions
    openReadyClipInEditor,
    loadReadyClipIntoEditor,
    analyzeUrl,
    analyzeCached,
    retryLastAnalysis,
    extractClip,
    startPolling,
    stopPolling,
    refreshJobStatus,
    isPolling,
    resetWorkspace
  };

  shellPartsRegistry.set(shellState, {
    notifier,
    diagnostics,
    promptRepo,
    library,
    releaseUpdates
  });

  return shellState;
}
