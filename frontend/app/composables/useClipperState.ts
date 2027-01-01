// Composable for managing the entire clipper state
import { effectScope } from 'vue';
import { useSystemDiagnostics } from './useSystemDiagnostics';
import { useSafetyAuditor } from './useSafetyAuditor';
import {
  DEFAULT_BLACKLIST,
  CATEGORIZED_BLACKLIST
} from '../utils/safetyEngine';
import { useTimelineState } from './useTimelineState';
import { useClipperJob } from './useClipperJob';
import { useClipperCover } from './useClipperCover';
import { useClipperExport } from './useClipperExport';
import type { RenderSpec } from '../types/render';
import { resetPipelineTelemetryRefs } from '../utils/pipelineStatus';
import { useSubtitleStyle } from './useSubtitleStyle';
import { useAppNotifier } from './useAppNotifier';
import { usePromptRepository } from './usePromptRepository';
import { useCachedLibrary } from './useCachedLibrary';
import { useClipEditorSession } from './useClipEditorSession';
import { useAudioLibrary } from './useAudioLibrary';
import { useImageLibrary } from './useImageLibrary';
import { useReleaseUpdates } from './useReleaseUpdates';
import { useSplitFramingMode } from './useSplitFramingMode';
import { useGamingFramingMode } from './useGamingFramingMode';
import {
  useWorkspaceShell,
  getWorkspaceShellSubComposables,
  registerClipperStateBridge
} from './useWorkspaceShell';
import { HOOK_DISCOVERY_MODELS } from '../utils/hookDiscoveryModels';
import {
  DEFAULT_TRANSCRIPTION_ENGINE,
  TRANSCRIPTION_ENGINES
} from '../utils/transcriptionEngines';
import { DEFAULT_WHISPER_MODEL, WHISPER_MODELS } from '../utils/whisperModels';

import fontsManifest from '../../../shared/fonts_manifest.json';
import type {
  Hook,
  CachedVideo,
  LastAccessedClip,
  TranscriptSegment,
  CropMapPoint,
  VideoLayoutMode,
  TranscriptionEngineId
} from '../types/clipper';

export const FONT_OPTIONS = fontsManifest.fonts.map(
  (f: { name: string }) => f.name
);

let cachedState: ReturnType<typeof createClipperState> | null = null;

export const useClipperState = () => {
  if (import.meta.server) {
    return createClipperState();
  }

  if (!cachedState) {
    const scope = effectScope(true);
    try {
      const created = scope.run(() => createClipperState());
      if (!created) {
        scope.stop();
        throw new Error('Failed to initialize clipper state');
      }
      cachedState = created;
    } catch (err) {
      scope.stop();
      throw err;
    }
  }
  return cachedState;
};

function createClipperState() {
  const shell = useWorkspaceShell();
  const shellParts = getWorkspaceShellSubComposables(shell);

  // Reuse shell sub-composables so shell and editor views share one lifecycle
  const diagnostics = shellParts?.diagnostics ?? useSystemDiagnostics();
  const notifier = shellParts?.notifier ?? useAppNotifier();
  const promptRepo = shellParts?.promptRepo ?? usePromptRepository(notifier);
  const library = shellParts?.library ?? useCachedLibrary();
  const releaseUpdates = shellParts?.releaseUpdates ?? useReleaseUpdates();

  // Instantiate editor-only sub-composables
  const auditor = useSafetyAuditor();
  const timeline = useTimelineState();
  const job = useClipperJob({ timeline, autoCleanupOnUnmount: false });
  let editorSessionRef: ReturnType<typeof useClipEditorSession> | null = null;
  const coverState = useClipperCover({
    timeline,
    onSaveCoverConfig: () => editorSessionRef?.saveCoverConfig()
  });
  const thumbnailState = coverState;
  const subtitleStyle = useSubtitleStyle();
  const splitFraming = useSplitFramingMode({ bindAutoExitWatchers: true });
  const gamingFraming = useGamingFramingMode({ bindAutoExitWatchers: true });
  const audioLib = useAudioLibrary(notifier);
  const imageLib = useImageLibrary(notifier);

  const {
    audioLibrary,
    isAudioLibraryLoading,
    fetchAudioLibrary,
    uploadAudioFile,
    deleteAudioItem
  } = audioLib;

  const {
    imageLibrary,
    isImageLibraryLoading,
    imageLibraryError,
    fetchImageLibrary,
    uploadImageFile,
    deleteImageItem
  } = imageLib;

  // Application Notification state delegated from useAppNotifier sub-composable
  const { toast, showToast, dismissToast } = notifier;

  // Prompts & presets state delegated from usePromptRepository sub-composable
  const {
    promptPresets,
    promptFolders,
    promptsList,
    isPromptsLoading,
    promptsError,
    selectedPrompt,
    contentMode,
    setContentMode,
    extractionMode,
    selectedPresetId,
    focusTopic,
    minDuration,
    maxDuration,
    fetchPrompts,
    createPrompt,
    addPrompt,
    editPrompt,
    movePrompt,
    deletePrompt,
    createFolder,
    renameFolder,
    deleteFolder
  } = promptRepo;

  // Cached video library & saved hooks state delegated from useWorkspaceShell sub-composable
  const {
    cachedVideos,
    isCachedLoading,
    isCachedMoreLoading,
    cachedVideosFetchError,
    cachedVideosTotal,
    cachedVideosPage,
    cachedVideosLimit,
    cachedVideosSearch,
    cachedVideosSortBy,
    cachedVideosSortOrder,
    cachedVideosHasMore,
    lastAccessedVideoId,
    lastAccessedClip,
    lastAccessedVideoStored,
    lastAccessedVideo,
    savedHooks,
    readyClips,
    isReadyClipsLoading,
    hasReadyClipsLoaded,
    fetchCached,
    fetchReadyClips,
    invalidateReadyClipsCache,
    invalidateCachedVideosCache,
    invalidateCachedVideoSource,
    setCachedVideosSort,
    restoreCachedSortPreference,
    setLastAccessed,
    setLastClip,
    fetchSavedHooks,
    saveHook,
    deleteSavedHook
  } = library;

  // Job state delegated from useClipperJob sub-composable
  const {
    jobId,
    isMediaLoading,
    jobStatus,
    jobError,
    jobErrorDetail,
    lastAnalysisRequest,
    canRetryLastAnalysis,
    isNavigatingToEditor,
    isSwitchingClip,
    clipSwitchGeneration,
    canStartClipSwitch,
    beginClipSwitch,
    cancelClipSwitch,
    hydratedSession,
    clipReadyVersion,
    startSafetyBuffer,
    isCachedAnalysis,
    downloadPercent,
    fetchEtaSeconds,
    fetchFromCache,
    lastPollingStopReason,
    videoId,
    hasLocalVideo,
    videoChannel,
    videoThumbnailUrl,
    pipelineStages,
    pipelineStartedAt
  } = job;

  // Cover & Thumbnail state delegated from useClipperCover sub-composable
  const {
    coverEnabled,
    coverUrl,
    coverDuration,
    coverScreenshotTime,
    coverTextOverlays,
    coverEditMode,
    coverXOffset,
    coverBackgroundDim,
    coverBackgroundBlur,
    activeCoverTextId,
    activeCoverPanelTab,
    isDeletingCover,
    isCapturingCover,
    isPickingCoverFrame,
    defaultCoverStyle,
    resetCoverState,
    captureScreenshot,
    togglePickFromVideo,
    addCoverText,
    removeCoverText,
    duplicateCoverText,
    centerCoverText,
    toggleCover,
    deleteCover,
    loadDefaultCoverStyle,
    saveDefaultCoverStyle,
    applyDefaultCoverStyle,

    thumbnailEnabled,
    thumbnailUrl,
    thumbnailDuration,
    thumbnailScreenshotTime,
    thumbnailTextOverlays,
    thumbnailEditMode,
    thumbnailXOffset,
    activeThumbnailTextId,
    isDeletingThumbnail,
    isCapturingThumbnail,
    defaultThumbnailStyle,
    resetThumbnailState,
    addThumbnailText,
    removeThumbnailText,
    toggleThumbnail,
    deleteThumbnail,
    loadDefaultThumbnailStyle,
    saveDefaultThumbnailStyle,
    applyDefaultThumbnailStyle
  } = coverState;

  // Export state delegated from useClipperExport sub-composable
  const exportState = useClipperExport();
  const {
    renderStatus,
    renderProgress,
    renderStage,
    renderEta,
    outputUrl,
    isRenderPreviewActive,
    shouldPlayRendered,
    renderFrame,
    renderTotalFrames,
    renderStartTime,
    exportClip,
    cancelRender,
    openRenderFolder
  } = exportState;

  // Clip editor session state delegated from useClipEditorSession sub-composable
  const editorSession = useClipEditorSession({
    notifier,
    library,
    timeline,
    subtitleStyle,
    auditor,
    job,
    coverState,
    exportState
  });
  editorSessionRef = editorSession;

  const {
    folderName,
    clipId,
    fullTranscript,
    transcriptRevision,
    bumpTranscriptRevision,
    hooks,
    activeHook,
    videoFps,
    cropMode,
    cropMap,
    subtitlesEnabled,
    autoAdaptiveSubtitles,
    isSessionSaving,
    scheduleSessionSave,
    flushSessionSaves,
    flushBeforeClipSwitch,
    loadReadyClipIntoEditor,
    isClipSessionHydrated,
    activateClipSession,
    openReadyClipInEditor,
    saveTranscript,
    saveClipSession,
    updateHooks,
    saveStyleSettings,
    saveTimelineTracks,
    saveHistoryToBackend,
    saveCoverConfig,
    saveDefaultStyleSettings,
    toggleSubtitles,
    applyPreset,
    buildRenderSpec,
    renderClip,
    undo,
    redo
  } = editorSession;

  // Video info (videoChannel, videoThumbnailUrl, pipelineStages, pipelineStartedAt delegated from job)
  const videoTitle = useState<string>('videoTitle', () => '');
  const videoDuration = useState<number>('videoDuration', () => 0);
  const hasHeatmap = useState<boolean>('hasHeatmap', () => false);
  const videoUrl = useState<string | null>('videoUrl', () => null);

  const activeSafeZone = useState<'none' | 'tiktok' | 'reels' | 'shorts'>(
    'activeSafeZone',
    () => 'none'
  );
  const safeZoneOpacity = useState<number>('safeZoneOpacity', () => 100);
  const safeZoneColor = useState<string>('safeZoneColor', () => '#000000');
  const isOverlayVisible = useState<boolean>('isOverlayVisible', () => false);
  const isEditorLocked = computed(() =>
    Boolean(
      isOverlayVisible.value ||
      renderStatus.value === 'rendering' ||
      isRenderPreviewActive.value
    )
  );

  const segmentPadding = 2; // Match backend YouTubeParser safe_start buffer

  // Settings
  const youtubeUrl = useState<string>('youtubeUrl', () => '');
  const language = useState<string>('language', () => 'auto');
  const videoLayout = useState<VideoLayoutMode>(
    'videoLayout',
    () => 'vertical'
  );
  const landscapeBackground = useState<'black' | 'blur'>(
    'landscapeBackground',
    () => 'black'
  );
  const landscapeBlurRadius = useState<number>('landscapeBlurRadius', () => 25);
  const landscapeDarkness = useState<number>('landscapeDarkness', () => 35);
  const subtitlePosition = useState<string>('subtitlePosition', () => 'center');
  const subtitleOffset = useState<number>('subtitleOffset', () => 50);
  const subtitleSyncOffset = useState<number>('subtitleSyncOffset', () => 150); // Default 150ms offset
  const font = useState<string>('font', () => 'Montserrat');
  const fontSize = useState<number>('fontSize', () => 50);
  const faceTracking = useState<boolean>('faceTracking', () => false);
  const cropPercentX = useState<number>('cropPercentX', () => 50); // 0=left, 50=center, 100=right
  const cropPercentXTop = useState<number>('cropPercentXTop', () => 50);
  const cropPercentXBottom = useState<number>('cropPercentXBottom', () => 50);
  const splitZoomTop = useState<number>('splitZoomTop', () => 1.0);
  const splitZoomBottom = useState<number>('splitZoomBottom', () => 1.0);
  const splitOffsetXTop = useState<number>('splitOffsetXTop', () => 0);
  const splitOffsetYTop = useState<number>('splitOffsetYTop', () => 0);
  const splitOffsetXBottom = useState<number>('splitOffsetXBottom', () => 0);
  const splitOffsetYBottom = useState<number>('splitOffsetYBottom', () => 0);
  const subtitleMode = useState<'word' | '3_words' | '4_words'>(
    'subtitleMode',
    () => 'word'
  );
  const transcriptionEngine = useState<TranscriptionEngineId>(
    'transcriptionEngine',
    () => DEFAULT_TRANSCRIPTION_ENGINE
  );
  const whisperModel = useState<string>(
    'whisperModel',
    () => DEFAULT_WHISPER_MODEL
  );
  const showIframeDebug = useState<boolean>('showIframeDebug', () => false);

  // Subtitle style
  const subtitleAnimation = useState<string>('subtitleAnimation', () => 'pop');
  const subtitleHighlightMode = useState<string>(
    'subtitleHighlightMode',
    () => 'color'
  );
  const subtitleHighlightColor = useState<string>(
    'subtitleHighlightColor',
    () => '#CFFF50'
  );
  const subtitleTextColor = useState<string>(
    'subtitleTextColor',
    () => '#FFFFFF'
  );
  const subtitleStrokeColor = useState<string>(
    'subtitleStrokeColor',
    () => '#000000'
  );
  const subtitleStrokeWidth = useState<number>('subtitleStrokeWidth', () => 4);
  const subtitleFontWeight = useState<number>('subtitleFontWeight', () => 900);
  const subtitleTextTransform = useState<string>(
    'subtitleTextTransform',
    () => 'uppercase'
  );
  const subtitleBackground = useState<string>(
    'subtitleBackground',
    () => 'none'
  );
  const subtitleBackgroundOpacity = useState<number>(
    'subtitleBackgroundOpacity',
    () => 0.7
  );
  const subtitleWordSpacing = useState<number>('subtitleWordSpacing', () => 0);
  const subtitlePreset = useState<string>(
    'subtitlePreset',
    () => 'bold-podcast'
  );

  // Playback state (Shared Clock)
  const isPlaying = useState<boolean>('isPlaying', () => false);
  const currentTime = useState<number>('currentTime', () => 0);

  let isPersistenceInitialized = false;

  // --- Actions ---
  const {
    analyzeUrl,
    analyzeCached,
    retryLastAnalysis,
    setJobError,
    clearJobError,
    startPolling,
    stopPolling,
    refreshJobStatus,
    isPolling,
    isPollingJob,
    getPollingPhase,
    clearHydratedSession,
    extractClip
  } = job;

  function formatDuration(sec: number) {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  }

  function seekTo(targetTime: number) {
    const sanitized = Math.max(
      0,
      typeof targetTime === 'number' ? targetTime : 0
    );
    currentTime.value = sanitized;
  }

  function initPersistence() {
    if (import.meta.server) return;
    shell.initShellPersistence();
    if (isPersistenceInitialized) return;
    isPersistenceInitialized = true;

    WorkspacePersistenceCoordinator.bindEditorReactivity({
      editorSession,
      auditor,
      timeline,
      thumbnail: {
        loadDefaultThumbnailStyle: thumbnailState.loadDefaultThumbnailStyle
      },
      cover: {
        coverEnabled,
        coverDuration,
        coverScreenshotTime,
        coverTextOverlays,
        coverXOffset,
        coverBackgroundDim,
        coverBackgroundBlur,
        saveCoverConfig
      },
      subtitleStyle
    });
  }

  function resetWorkspace() {
    stopPolling();
    cancelClipSwitch(true);
    clearHydratedSession();
    editorSession.resetSession();
    jobId.value = null;
    jobStatus.value = 'idle';
    clearJobError();
    lastAnalysisRequest.value = null;
    savedHooks.value = [];
    timeline.resetTimeline();
    videoUrl.value = null;
    outputUrl.value = null;
    renderStatus.value = 'idle';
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
    splitFraming.exitSplitFramingMode();
    gamingFraming.resetSourceFacecamState();
    resetThumbnailState();
  }

  function maskFlaggedWords() {
    auditor.maskFlaggedWords();
  }

  function revertMaskedWords() {
    auditor.revertMaskedWords();
  }

  const stateObj = {
    flaggedSegments: auditor.flaggedSegments,
    contentAudit: auditor.contentAudit,
    customBlacklist: auditor.customBlacklist,
    customWhitelist: auditor.customWhitelist,
    safetySensitivity: auditor.safetySensitivity,
    maskingStyle: auditor.maskingStyle,
    audioBleepEnabled: auditor.audioBleepEnabled,
    audioBleepSource: auditor.audioBleepSource,
    customBleepFile: auditor.customBleepFile,
    bleepLibrary: auditor.bleepLibrary,
    selectedBleepAudioId: auditor.selectedBleepAudioId,
    selectBleepAudio: auditor.selectBleepAudio,
    addCustomBleepFile: auditor.addCustomBleepFile,
    removeCustomBleepFile: auditor.removeCustomBleepFile,
    bleepPaddingOffset: auditor.bleepPaddingOffset,
    isWarningIgnored: auditor.isWarningIgnored,
    activeCategories: auditor.activeCategories,
    activePlatformFilters: auditor.activePlatformFilters,
    categorizedBlacklist: auditor.categorizedBlacklist,
    safeZoneVisible: auditor.safeZoneVisible,
    saveBlacklistToStorage: auditor.saveBlacklistToStorage,
    layoutAudit: auditor.layoutAudit,
    readabilityAudit: auditor.readabilityAudit,
    DEFAULT_BLACKLIST,
    CATEGORIZED_BLACKLIST,
    thumbnailEnabled,
    thumbnailUrl,
    thumbnailDuration,
    thumbnailScreenshotTime,
    thumbnailTextOverlays,
    thumbnailEditMode,
    thumbnailXOffset,
    activeThumbnailTextId,
    isCapturingThumbnail,
    defaultThumbnailStyle,
    // Other State
    jobId,
    isMediaLoading,
    jobStatus,
    jobError,
    jobErrorDetail,
    lastAnalysisRequest,
    canRetryLastAnalysis,
    setJobError,
    clearJobError,
    isCachedAnalysis,
    isOverlayVisible,
    isNavigatingToEditor,
    isSwitchingClip,
    clipSwitchGeneration,
    downloadPercent,
    fetchEtaSeconds,
    fetchFromCache,
    lastPollingStopReason,
    startSafetyBuffer,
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
    hooks,
    savedHooks,
    activeHook,
    segmentPadding,
    folderName,
    clipId,
    fullTranscript,
    transcriptRevision,
    bumpTranscriptRevision,
    promptPresets,
    promptFolders,
    promptsList,
    isPromptsLoading,
    promptsError,
    selectedPrompt,
    contentMode,
    setContentMode,
    extractionMode,
    selectedPresetId,
    focusTopic,
    minDuration,
    maxDuration,
    youtubeUrl,
    language,
    videoLayout,
    gamingSplitRatio: subtitleStyle.gamingSplitRatio,
    facecamPosition: subtitleStyle.facecamPosition,
    facecamMode: subtitleStyle.facecamMode,
    gameplayMode: subtitleStyle.gameplayMode,
    gameplayPanX: subtitleStyle.gameplayPanX,
    facecamVerticalY: subtitleStyle.facecamVerticalY,
    gameplayVerticalY: subtitleStyle.gameplayVerticalY,
    setFacecamPosition: subtitleStyle.setFacecamPosition,
    setGamingSplitRatio: subtitleStyle.setGamingSplitRatio,
    setFacecamMode: subtitleStyle.setFacecamMode,
    setGamingVerticalPosition: subtitleStyle.setGamingVerticalPosition,
    resetGamingVerticalPositions: subtitleStyle.resetGamingVerticalPositions,
    videoSourceWidth: subtitleStyle.videoSourceWidth,
    videoSourceHeight: subtitleStyle.videoSourceHeight,
    facecamBox: subtitleStyle.facecamBox,
    gamingFramingMode: gamingFraming.gamingFramingMode,
    gamingFramingView: gamingFraming.gamingFramingView,
    hasCustomGamingFraming: gamingFraming.hasCustomGamingFraming,
    sourceFacecamBox: gamingFraming.sourceFacecamBox,
    effectiveFacecamBox: gamingFraming.effectiveFacecamBox,
    hasClipFacecamOverride: gamingFraming.hasClipFacecamOverride,
    facecamRegionEditMode: gamingFraming.facecamRegionEditMode,
    facecamRegionDraft: gamingFraming.facecamRegionDraft,
    facecamRegionAspectPreset: gamingFraming.facecamRegionAspectPreset,
    facecamRegionSaveScope: gamingFraming.facecamRegionSaveScope,
    isSavingSourceFacecamBox: gamingFraming.isSavingSourceFacecamBox,
    isRedetectingFacecamBox: gamingFraming.isRedetectingFacecamBox,
    facecamRegionSaveError: gamingFraming.facecamRegionSaveError,
    facecamRegionNotice: gamingFraming.facecamRegionNotice,
    facecamRegionHudPosition: gamingFraming.facecamRegionHudPosition,
    landscapeBackground,
    landscapeBlurRadius,
    landscapeDarkness,
    subtitlePosition,
    subtitleOffset,
    subtitleSyncOffset,
    subtitlesEnabled,
    autoAdaptiveSubtitles,
    font,
    fontSize,
    faceTracking,
    cropMode,
    cropMap,
    cropPercentX,
    cropPercentXTop,
    cropPercentXBottom,
    splitZoomTop,
    splitZoomBottom,
    splitOffsetXTop,
    splitOffsetYTop,
    splitOffsetXBottom,
    splitOffsetYBottom,
    splitFramingMode: splitFraming.splitFramingMode,
    splitFramingTarget: splitFraming.splitFramingTarget,
    splitFramingHudPosition: splitFraming.splitFramingHudPosition,
    isSplitZoomMixed: splitFraming.isSplitZoomMixed,
    activeSplitZoomValue: splitFraming.activeSplitZoomValue,
    hasSplitOffsetAdjustment: splitFraming.hasSplitOffsetAdjustment,
    hasCustomSplitFraming: splitFraming.hasCustomSplitFraming,
    isSplitTargetAtDefault: splitFraming.isSplitTargetAtDefault,
    subtitleMode,
    transcriptionEngine,
    whisperModel,
    showIframeDebug,
    transcriptionEngines: TRANSCRIPTION_ENGINES,
    whisperModels: WHISPER_MODELS,
    geminiModel: diagnostics.geminiModel,
    geminiThinkingLevel: diagnostics.geminiThinkingLevel,
    hookDiscoveryModels: HOOK_DISCOVERY_MODELS,
    activeSafeZone,
    safeZoneOpacity,
    safeZoneColor,
    subtitleAnimation,
    subtitleHighlightMode,
    subtitleHighlightColor,
    subtitleTextColor,
    subtitleStrokeColor,
    subtitleStrokeWidth,
    subtitleFontWeight,
    subtitleTextTransform,
    subtitleBackground,
    subtitleBackgroundOpacity,
    subtitleWordSpacing,
    subtitlePreset,
    isPlaying,
    currentTime,
    videoTime: timeline.videoTime,
    isTimelineShifting: timeline.isTimelineShifting,
    isDraggingTimelineItem: timeline.isDraggingTimelineItem,
    canvasGestureActive: timeline.canvasGestureActive,
    timelineTrackRevisions: timeline.timelineTrackRevisions,
    timelinePersistenceRevision: timeline.timelinePersistenceRevision,
    renderStatus,
    renderProgress,
    renderStage,
    renderEta,
    outputUrl,
    isRenderPreviewActive,
    isEditorLocked,
    shouldPlayRendered,
    renderFrame,
    renderTotalFrames,
    renderStartTime,
    readyClips,
    isReadyClipsLoading,
    hasReadyClipsLoaded,
    hydratedSession,
    clipReadyVersion,
    cachedVideos,
    isCachedLoading,
    isCachedMoreLoading,
    cachedVideosFetchError,
    lastAccessedVideoId,
    lastAccessedVideo,
    lastAccessedClip,
    lastAccessedVideoStored,
    cachedVideosTotal,
    cachedVideosPage,
    cachedVideosLimit,
    cachedVideosSearch,
    cachedVideosSortBy,
    cachedVideosSortOrder,
    cachedVideosHasMore,
    timelineTracks: timeline.timelineTracks,
    resetTimeline: timeline.resetTimeline,
    activeTrackIds: timeline.activeTrackIds,
    timelineDuration: timeline.timelineDuration,
    selectedTimelineItem: timeline.selectedTimelineItem,
    defaultTimelineTextStyle: timeline.defaultTimelineTextStyle,
    deepAuditResults: auditor.deepAuditResults,
    isDeepAuditing: auditor.isDeepAuditing,
    bleepMode: auditor.bleepMode,
    systemHealth: diagnostics.systemHealth,
    checkingHealth: diagnostics.checkingHealth,
    healthError: diagnostics.healthError,
    isAnyPrerequisiteMissing: diagnostics.isAnyPrerequisiteMissing,
    settingsScrollTarget: diagnostics.settingsScrollTarget,
    hardwareProfile: diagnostics.hardwareProfile,
    detectingHardware: diagnostics.detectingHardware,
    hardwareError: diagnostics.hardwareError,
    // Actions
    seekTo,
    analyzeUrl,
    analyzeCached,
    retryLastAnalysis,
    extractClip,
    loadReadyClipIntoEditor,
    canStartClipSwitch,
    beginClipSwitch,
    cancelClipSwitch,
    isClipSessionHydrated,
    activateClipSession,
    openReadyClipInEditor,
    renderClip,
    buildRenderSpec,
    exportClip,
    cancelRender,
    startPolling,
    stopPolling,
    refreshJobStatus,
    isPolling,
    isPollingJob,
    getPollingPhase,
    clearHydratedSession,
    checkSystemHealth: diagnostics.checkSystemHealth,
    invalidateSystemHealthCache: diagnostics.invalidateSystemHealthCache,
    detectHardwareProfile: diagnostics.detectHardwareProfile,
    ensureHardwareProfileDetected: diagnostics.ensureHardwareProfileDetected,
    formatDuration,
    fetchPrompts,
    createPrompt,
    addPrompt,
    editPrompt,
    movePrompt,
    deletePrompt,
    createFolder,
    renameFolder,
    deleteFolder,
    fetchSavedHooks,
    saveHook,
    deleteSavedHook,
    saveClipSession,
    saveTranscript,
    saveStyleSettings,
    isSessionSaving,
    scheduleSessionSave,
    flushSessionSaves,
    flushBeforeClipSwitch,
    applyPreset,
    subtitleStyle,
    toggleSubtitles,
    saveDefaultStyleSettings,
    updateHooks,
    runDeepAudit: auditor.runDeepAudit,
    maskFlaggedWords,
    revertMaskedWords,
    fitSubtitlesToSafeZone: auditor.fitSubtitlesToSafeZone,
    fitSubtitlesToReadability: auditor.fitSubtitlesToReadability,
    ignoreSafetyWarnings: auditor.ignoreSafetyWarnings,
    restoreSafetyWarnings: auditor.restoreSafetyWarnings,
    fetchCached,
    fetchReadyClips,
    invalidateReadyClipsCache,
    invalidateCachedVideosCache,
    invalidateCachedVideoSource,
    setCachedVideosSort,
    restoreCachedSortPreference,
    setLastAccessed,
    setLastClip,
    saveTimelineTracks,
    saveHistoryToBackend,
    setActiveTrack: timeline.setActiveTrack,
    canDeleteTrack: timeline.canDeleteTrack,
    addTrack: timeline.addTrack,
    deleteTrack: timeline.deleteTrack,
    toggleTrackMute: timeline.toggleTrackMute,
    toggleTrackVisibility: timeline.toggleTrackVisibility,
    moveTimelineItemToTrack: timeline.moveTimelineItemToTrack,
    addTimelineItem: timeline.addTimelineItem,
    deleteTimelineItem: timeline.deleteTimelineItem,
    updateTimelineItem: timeline.updateTimelineItem,
    saveTimelineTextStyleAsDefault: timeline.saveTimelineTextStyleAsDefault,
    syncGlobalStylesToItem: timeline.syncGlobalStylesToItem,
    syncGlobalStylesToTextTracks: timeline.syncGlobalStylesToTextTracks,
    beginTimelineGesture: timeline.beginTimelineGesture,
    patchTimelineItem: timeline.patchTimelineItem,
    commitTimelineGesture: timeline.commitTimelineGesture,
    cancelTimelineGesture: timeline.cancelTimelineGesture,
    hasDirtyActiveGestures: timeline.hasDirtyActiveGestures,
    commitActiveGestures: timeline.commitActiveGestures,
    replaceTimelineTracks: timeline.replaceTimelineTracks,
    hydrateTimelineTracks: timeline.hydrateTimelineTracks,
    canUndo: timeline.canUndo,
    canRedo: timeline.canRedo,
    commitToHistory: timeline.commitToHistory,
    resetHistory: timeline.resetHistory,
    historyRevision: timeline.historyRevision,
    isSavingHistory: timeline.isSavingHistory,
    hasUnsavedHistory: timeline.hasUnsavedHistory,
    undo,
    redo,
    captureScreenshot,
    addThumbnailText,
    removeThumbnailText,
    saveThumbnailConfig: saveCoverConfig,
    deleteThumbnail,
    toggleThumbnail,
    resetWorkspace,
    openRenderFolder,
    toast,
    showToast,
    dismissToast,
    initPersistence,
    loadDefaultThumbnailStyle,
    saveDefaultThumbnailStyle,
    applyDefaultThumbnailStyle,
    jumpToSplitFrame: splitFraming.jumpToSplitFrame,
    enterSplitFramingMode: splitFraming.enterSplitFramingMode,
    exitSplitFramingMode: splitFraming.exitSplitFramingMode,
    cancelSplitFramingMode: splitFraming.cancelSplitFramingMode,
    setSplitFramingTarget: splitFraming.setSplitFramingTarget,
    applySplitZoom: splitFraming.applySplitZoom,
    adjustSplitZoomByWheel: splitFraming.adjustSplitZoomByWheel,
    setSplitOffset: splitFraming.setSplitOffset,
    nudgeSplitOffset: splitFraming.nudgeSplitOffset,
    resetSplitFraming: splitFraming.resetSplitFraming,
    setSplitFramingHudPosition: splitFraming.setSplitFramingHudPosition,
    resetSplitFramingHudPosition: splitFraming.resetSplitFramingHudPosition,
    enterGamingFramingMode: gamingFraming.enterGamingFramingMode,
    setGamingFramingView: gamingFraming.setGamingFramingView,
    commitGamingFramingMode: gamingFraming.commitGamingFramingMode,
    cancelGamingFramingMode: gamingFraming.cancelGamingFramingMode,
    resetGamingFraming: gamingFraming.resetGamingFraming,
    refreshSourceFacecamBox: gamingFraming.refreshSourceFacecamBox,
    enterFacecamRegionMode: gamingFraming.enterFacecamRegionMode,
    setFacecamAspectPreset: gamingFraming.setFacecamAspectPreset,
    updateFacecamRegionDraft: gamingFraming.updateFacecamRegionDraft,
    moveFacecamRegionDraft: gamingFraming.moveFacecamRegionDraft,
    resizeFacecamRegionDraft: gamingFraming.resizeFacecamRegionDraft,
    setFacecamRegionSaveScope: gamingFraming.setFacecamRegionSaveScope,
    redetectFacecamRegion: gamingFraming.redetectFacecamRegion,
    saveFacecamRegion: gamingFraming.saveFacecamRegion,
    cancelFacecamRegionMode: gamingFraming.cancelFacecamRegionMode,
    resetClipFacecamToSource: gamingFraming.resetClipFacecamToSource,
    setFacecamRegionHudPosition: gamingFraming.setFacecamRegionHudPosition,
    resetFacecamRegionHudPosition: gamingFraming.resetFacecamRegionHudPosition,

    // Canonical Cover Slide API
    coverEnabled,
    coverUrl,
    coverDuration,
    coverScreenshotTime,
    coverTextOverlays,
    coverEditMode,
    coverXOffset,
    coverBackgroundDim,
    coverBackgroundBlur,
    activeCoverTextId,
    activeCoverPanelTab,
    isDeletingCover,
    isCapturingCover,
    isPickingCoverFrame,
    defaultCoverStyle,
    resetCoverState,
    togglePickFromVideo,
    addCoverText,
    removeCoverText,
    duplicateCoverText,
    centerCoverText,
    saveCoverConfig,
    toggleCover,
    deleteCover,
    loadDefaultCoverStyle,
    saveDefaultCoverStyle,
    applyDefaultCoverStyle,

    // Workspace Audio Library API
    audioLibrary,
    isAudioLibraryLoading,
    fetchAudioLibrary,
    uploadAudioFile,
    deleteAudioItem,

    // Workspace Image Library API
    imageLibrary,
    isImageLibraryLoading,
    imageLibraryError,
    fetchImageLibrary,
    uploadImageFile,
    deleteImageItem,

    // Hybrid Changelog & Remote Release Updates API
    installedVersion: releaseUpdates.installedVersion,
    hasAvailableUpdate: releaseUpdates.hasAvailableUpdate,
    latestAvailableVersion: releaseUpdates.latestAvailableVersion,
    checkForUpdates: releaseUpdates.checkForUpdates
  };

  if (!import.meta.server) {
    registerClipperStateBridge(stateObj);
  }

  return stateObj;
}
