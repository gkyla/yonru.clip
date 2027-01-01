// useClipperJob.ts - Reactive bridge delegating to IngestionJobCoordinator
import { markRaw } from 'vue';
import {
  DEFAULT_FACECAM_MODE,
  DEFAULT_FACECAM_POSITION,
  normalizeFacecamMode,
  normalizeFacecamPosition,
  normalizeGamingVerticalY
} from '@yonru/remotion';
import { useTimelineState } from './useTimelineState';
import { useAppNotifier } from './useAppNotifier';
import { mapThumbnailOverlays } from '../utils/thumbnailHelpers';
import { CoverCompositionCoordinator } from '../utils/coverEngine';
import {
  createDefaultTimelineTracks,
  findVideoTrack,
  normalizeTimelineTracks
} from '../utils/timelineHelpers';
import { reconcileTracksWithImageLibrary } from '../utils/imageLayerHelpers';
import {
  deriveHookCutBounds,
  hooksHaveSameBounds,
  resolveCanonicalActiveHook
} from '../utils/hookClipMatcher';
import { getDefaultPresetIdForMode } from '../utils/promptPresets';
import { DEFAULT_TRANSCRIPTION_ENGINE } from '../utils/transcriptionEngines';
import { DEFAULT_WHISPER_MODEL } from '../utils/whisperModels';
import {
  isAnalysisStatus,
  resetPipelineTelemetryRefs,
  resolveSourceThumbnailUrl
} from '../utils/pipelineStatus';
import {
  IngestionJobCoordinator,
  extractPipelineRequestError,
  type HydratedClipBundle,
  type JobUpdateCallbacks,
  type PollingPhase,
  type PollingStopReason
} from '../utils/jobCoordinator';
import {
  CATALOG_KEYS,
  CATALOG_TTLS,
  buildSavedHooksCacheKey,
  getWorkspaceCatalogCache
} from '../utils/workspaceCatalogCache';
import type {
  ContentMode,
  CoverPanelTab,
  CropMapPoint,
  FacecamBox,
  FacecamMode,
  FacecamPosition,
  GameplayMode,
  Hook,
  HookExtractOptions,
  ImageLibraryItem,
  JobApiResponse,
  LastAccessedClip,
  TranscriptSegment,
  ThumbnailTextOverlay,
  SubtitleStyleSettings,
  VideoLayoutMode,
  HookExtractionMode,
  HookIntentPreset,
  CachedVideo,
  CachedAnalysisOptions,
  LastAnalysisRequest,
  PipelineErrorDetail,
  PipelineStageTelemetry,
  PromptTemplate,
  TimelineTrackItem,
  TranscriptionEngineId,
  HydratedClipSessionRef
} from '../types/clipper';

export type { HydratedClipSessionRef } from '../types/clipper';

export interface ClipperJobDependencies {
  timeline?: ReturnType<typeof useTimelineState>;
  notifier?: ReturnType<typeof useAppNotifier>;
  autoCleanupOnUnmount?: boolean;
}

export const useClipperJob = (deps: ClipperJobDependencies = {}) => {
  const API_BASE = resolveApiBase();
  const timeline = deps.timeline ?? useTimelineState();
  const notifier = deps.notifier ?? useAppNotifier();
  const coordinator = new IngestionJobCoordinator(API_BASE, undefined, 2000);

  // Ingestion global states (shared via useState keys)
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
  const isSwitchingClip = useState<boolean>('isSwitchingClip', () => false);
  const clipSwitchGeneration = useState<number>(
    'clipSwitchGeneration',
    () => 0
  );
  const isCachedAnalysis = useState<boolean>('isCachedAnalysis', () => false);
  const openingCachedVideoId = useState<string | null>(
    'openingCachedVideoId',
    () => null
  );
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
  const hydratedSession = useState<HydratedClipSessionRef | null>(
    'hydratedSession',
    () => null
  );
  const clipReadyVersion = useState<number>('clipReadyVersion', () => 0);
  const lastAccessedClip = useState<LastAccessedClip | null>(
    'lastAccessedClip',
    () => null
  );

  let readyClipLoadSeq = 0;
  let pendingSwitchClipId: string | null = null;
  let pendingExtractOptions: {
    hook: Hook;
    options: HookExtractOptions;
  } | null = null;
  let cachedOpenInFlight = false;

  function canStartClipSwitch(): boolean {
    return (
      Boolean(videoUrl.value) &&
      Boolean(clipId.value) &&
      !isNavigatingToEditor.value &&
      jobStatus.value === 'ready'
    );
  }

  function beginClipSwitch(targetClipId?: string) {
    isSwitchingClip.value = true;
    pendingSwitchClipId = targetClipId ?? null;
    clipSwitchGeneration.value += 1;
  }

  function cancelClipSwitch(invalidateInFlight = false) {
    if (invalidateInFlight) {
      readyClipLoadSeq += 1;
      timeline.isSavingLocked.value = false;
    }
    isSwitchingClip.value = false;
    pendingSwitchClipId = null;
  }

  // Shared state references needed by polling and actions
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
  const hooks = useState<Hook[]>('hooks', () => []);
  const savedHooks = useState<Hook[]>('savedHooks', () => []);
  const activeHook = useState<Hook | null>('activeHook', () => null);
  const folderName = useState<string | null>('folderName', () => null);
  const clipId = useState<string | null>('clipId', () => null);
  const fullTranscript = useState<TranscriptSegment[]>(
    'fullTranscript',
    () => []
  );
  const isPlaying = useState<boolean>('isPlaying', () => false);
  const currentTime = useState<number>('currentTime', () => 0);

  // Settings/prompts
  const promptsList = useState<PromptTemplate[]>('promptsList', () => []);
  const selectedPrompt = useState<string>(
    'selectedPrompt',
    () => 'prompt.json'
  );
  const contentMode = useState<ContentMode>('contentMode', () => 'podcast');
  const extractionMode = useState<HookExtractionMode>(
    'extractionMode',
    () => 'preset'
  );
  const selectedPresetId = useState<HookIntentPreset>(
    'selectedPresetId',
    () => 'auto'
  );
  const focusTopic = useState<string>('focusTopic', () => '');
  const minDuration = useState<number>('minDuration', () => 30);
  const maxDuration = useState<number>('maxDuration', () => 180);
  const youtubeUrl = useState<string>('youtubeUrl', () => '');
  const language = useState<string>('language', () => 'auto');
  const transcriptionEngine = useState<TranscriptionEngineId>(
    'transcriptionEngine',
    () => DEFAULT_TRANSCRIPTION_ENGINE
  );
  const whisperModel = useState<string>(
    'whisperModel',
    () => DEFAULT_WHISPER_MODEL
  );
  const startSafetyBuffer = useState<number>('startSafetyBuffer', () => 2.0);

  // Subtitle positions / styling
  const videoLayout = useState<VideoLayoutMode>(
    'videoLayout',
    () => 'vertical'
  );
  const gamingSplitRatio = useState<number>('gamingSplitRatio', () => 0.35);
  const facecamPosition = useState<FacecamPosition>(
    'facecamPosition',
    () => DEFAULT_FACECAM_POSITION
  );
  const facecamMode = useState<FacecamMode>(
    'facecamMode',
    () => DEFAULT_FACECAM_MODE
  );
  const gameplayMode = useState<GameplayMode>('gameplayMode', () => 'fill');
  const gameplayPanX = useState<number>('gameplayPanX', () => 50);
  const facecamVerticalY = useState<number | null>(
    'facecamVerticalY',
    () => null
  );
  const gameplayVerticalY = useState<number | null>(
    'gameplayVerticalY',
    () => null
  );
  const facecamBox = useState<FacecamBox | null>('facecamBox', () => null);
  const sourceFacecamBox = useState<FacecamBox | null>(
    'sourceFacecamBox',
    () => null
  );
  const hydratedSourceFacecamFolder = useState<string | null>(
    'hydratedSourceFacecamFolder',
    () => null
  );
  const autoAdaptiveSubtitles = useState<boolean>(
    'autoAdaptiveSubtitles',
    () => true
  );
  const landscapeBackground = useState<'black' | 'blur'>(
    'landscapeBackground',
    () => 'black'
  );
  const landscapeBlurRadius = useState<number>('landscapeBlurRadius', () => 25);
  const landscapeDarkness = useState<number>('landscapeDarkness', () => 35);
  const subtitlePosition = useState<string>('subtitlePosition', () => 'center');
  const subtitleOffset = useState<number>('subtitleOffset', () => 50);
  const subtitleSyncOffset = useState<number>('subtitleSyncOffset', () => 150);
  const subtitlesEnabled = useState<boolean>('subtitlesEnabled', () => true);
  const font = useState<string>('font', () => 'Montserrat');
  const fontSize = useState<number>('fontSize', () => 50);
  const cropMode = useState<string>('cropMode', () => 'face_tracking');
  const cropMap = useState<CropMapPoint[]>('cropMap', () => markRaw([]));
  const cropPercentX = useState<number>('cropPercentX', () => 50);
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

  // Cover & Thumbnail states (kept in sync for full compatibility)
  const coverEnabled = useState<boolean>('coverEnabled', () => false);
  const coverUrl = useState<string | null>('coverUrl', () => null);
  const coverDuration = useState<number>('coverDuration', () => 1.0);
  const coverScreenshotTime = useState<number>('coverScreenshotTime', () => 0);
  const coverTextOverlays = useState<ThumbnailTextOverlay[]>(
    'coverTextOverlays',
    () => []
  );
  const coverEditMode = useState<boolean>('coverEditMode', () => false);
  const coverXOffset = useState<number>('coverXOffset', () => 50);
  const coverBackgroundDim = useState<number>('coverBackgroundDim', () => 0);
  const coverBackgroundBlur = useState<number>('coverBackgroundBlur', () => 0);
  const activeCoverTextId = useState<string | null>(
    'activeCoverTextId',
    () => null
  );
  const activeCoverPanelTab = useState<CoverPanelTab>(
    'activeCoverPanelTab',
    () => 'cover'
  );
  const isPickingCoverFrame = useState<boolean>(
    'isPickingCoverFrame',
    () => false
  );

  const outputUrl = useState<string | null>('outputUrl', () => null);
  const renderStatus = useState<string>('renderStatus', () => 'idle');

  function applySubtitleStyles(styles: Partial<SubtitleStyleSettings>) {
    if (styles.videoLayout) videoLayout.value = styles.videoLayout;
    if (styles.gamingSplitRatio !== undefined)
      gamingSplitRatio.value = styles.gamingSplitRatio;
    facecamPosition.value = normalizeFacecamPosition(styles.facecamPosition);
    facecamMode.value = normalizeFacecamMode(styles.facecamMode);
    if (styles.gameplayMode) gameplayMode.value = styles.gameplayMode;
    if (styles.gameplayPanX !== undefined)
      gameplayPanX.value = styles.gameplayPanX;
    facecamVerticalY.value = normalizeGamingVerticalY(styles.facecamVerticalY);
    gameplayVerticalY.value = normalizeGamingVerticalY(
      styles.gameplayVerticalY
    );
    if (styles.facecamBox !== undefined)
      facecamBox.value = styles.facecamBox ?? null;
    if (styles.autoAdaptiveSubtitles !== undefined)
      autoAdaptiveSubtitles.value = styles.autoAdaptiveSubtitles;
    if (styles.landscapeBackground)
      landscapeBackground.value = styles.landscapeBackground;
    if (styles.landscapeBlurRadius !== undefined)
      landscapeBlurRadius.value = styles.landscapeBlurRadius;
    if (styles.landscapeDarkness !== undefined)
      landscapeDarkness.value = styles.landscapeDarkness;
    if (styles.subtitlePosition)
      subtitlePosition.value = styles.subtitlePosition;
    if (styles.subtitleOffset !== undefined)
      subtitleOffset.value = styles.subtitleOffset;
    if (styles.subtitleSyncOffset !== undefined)
      subtitleSyncOffset.value = styles.subtitleSyncOffset;
    if (styles.font) font.value = styles.font;
    if (styles.fontSize !== undefined) fontSize.value = styles.fontSize;
    if (styles.cropMode) cropMode.value = styles.cropMode;
    if (styles.cropPercentX !== undefined)
      cropPercentX.value = styles.cropPercentX;
    if (styles.cropPercentXTop !== undefined)
      cropPercentXTop.value = styles.cropPercentXTop;
    if (styles.cropPercentXBottom !== undefined)
      cropPercentXBottom.value = styles.cropPercentXBottom;
    if (styles.splitZoomTop !== undefined)
      splitZoomTop.value = styles.splitZoomTop;
    if (styles.splitZoomBottom !== undefined)
      splitZoomBottom.value = styles.splitZoomBottom;
    if (styles.splitOffsetXTop !== undefined)
      splitOffsetXTop.value = styles.splitOffsetXTop;
    if (styles.splitOffsetYTop !== undefined)
      splitOffsetYTop.value = styles.splitOffsetYTop;
    if (styles.splitOffsetXBottom !== undefined)
      splitOffsetXBottom.value = styles.splitOffsetXBottom;
    if (styles.splitOffsetYBottom !== undefined)
      splitOffsetYBottom.value = styles.splitOffsetYBottom;
    if (styles.subtitleMode) subtitleMode.value = styles.subtitleMode;
    if (styles.subtitleAnimation)
      subtitleAnimation.value = styles.subtitleAnimation;
    if (styles.subtitleHighlightMode)
      subtitleHighlightMode.value = styles.subtitleHighlightMode;
    if (styles.subtitleHighlightColor)
      subtitleHighlightColor.value = styles.subtitleHighlightColor;
    if (styles.subtitleTextColor)
      subtitleTextColor.value = styles.subtitleTextColor;
    if (styles.subtitleStrokeColor)
      subtitleStrokeColor.value = styles.subtitleStrokeColor;
    if (styles.subtitleStrokeWidth !== undefined)
      subtitleStrokeWidth.value = styles.subtitleStrokeWidth;
    if (styles.subtitleFontWeight !== undefined)
      subtitleFontWeight.value = styles.subtitleFontWeight;
    if (styles.subtitleTextTransform)
      subtitleTextTransform.value = styles.subtitleTextTransform;
    if (styles.subtitleBackground)
      subtitleBackground.value = styles.subtitleBackground;
    if (styles.subtitleBackgroundOpacity !== undefined)
      subtitleBackgroundOpacity.value = styles.subtitleBackgroundOpacity;
    if (styles.subtitleWordSpacing !== undefined)
      subtitleWordSpacing.value = styles.subtitleWordSpacing;
    if (styles.subtitlePreset) subtitlePreset.value = styles.subtitlePreset;
    if (styles.subtitlesEnabled !== undefined)
      subtitlesEnabled.value = styles.subtitlesEnabled;
  }

  function resetTimelineTracksState() {
    if (typeof timeline.resetTimeline === 'function') {
      timeline.resetTimeline();
      return;
    }
    const defaults = createDefaultTimelineTracks();
    if (typeof timeline.hydrateTimelineTracks === 'function') {
      timeline.hydrateTimelineTracks(defaults);
    } else {
      timeline.timelineTracks.value = defaults;
    }
    if (timeline.selectedTimelineItem) {
      timeline.selectedTimelineItem.value = null;
    }
    if (timeline.activeTrackIds) {
      timeline.activeTrackIds.value = {
        text: 'text',
        image: 'image',
        audio: 'audio'
      };
    }
    timeline.resetHistory?.();
  }

  function syncTimelineUiSelectionAfterHydration() {
    if (timeline.selectedTimelineItem) {
      timeline.selectedTimelineItem.value = null;
    }
    if (timeline.activeTrackIds) {
      const tracks = timeline.timelineTracks.value;
      const resolveDefaultActive = (type: 'text' | 'image' | 'audio') =>
        tracks.find(t => t.id === type && t.type === type)?.id ??
        tracks.find(t => t.type === type)?.id ??
        type;
      timeline.activeTrackIds.value = {
        text: resolveDefaultActive('text'),
        image: resolveDefaultActive('image'),
        audio: resolveDefaultActive('audio')
      };
    }
  }

  function resetThumbnailState(keepLocked = false) {
    if (!keepLocked) {
      timeline.isSavingLocked.value = true;
    }
    coverEnabled.value = false;
    coverUrl.value = null;
    coverDuration.value = 1.0;
    coverScreenshotTime.value = 0;
    coverXOffset.value = 50;
    coverBackgroundDim.value = 0;
    coverBackgroundBlur.value = 0;
    coverTextOverlays.value = [];
    activeCoverTextId.value = null;
    activeCoverPanelTab.value = 'cover';
    coverEditMode.value = false;
    isPickingCoverFrame.value = false;
    if (!keepLocked) {
      nextTick(() => {
        timeline.isSavingLocked.value = false;
      });
    }
  }

  function applyHydratedClipBundle(bundle: HydratedClipBundle) {
    if (bundle.sourceFacecamBox !== undefined) {
      sourceFacecamBox.value = bundle.sourceFacecamBox ?? null;
      hydratedSourceFacecamFolder.value =
        bundle.folderName ?? folderName.value ?? null;
    }
    if (bundle.videoFps) videoFps.value = bundle.videoFps;
    if (bundle.videoDuration) videoDuration.value = bundle.videoDuration;
    if (bundle.folderName) folderName.value = bundle.folderName;
    if (bundle.clipId) clipId.value = bundle.clipId;
    if (bundle.assetUrl) videoUrl.value = bundle.assetUrl;

    if (Array.isArray(bundle.transcript)) {
      fullTranscript.value = bundle.transcript;
    }

    if (bundle.styleSettings) {
      applySubtitleStyles(bundle.styleSettings);
    }

    if (Array.isArray(bundle.cropMap)) {
      cropMap.value = markRaw(bundle.cropMap);
    }

    const createDefaultMainVideoItem = (
      duration: number
    ): TimelineTrackItem => ({
      id: 'main-video',
      name: 'Main Video',
      start: 0,
      mediaStart: 0,
      duration,
      volume: 1
    });

    if (Array.isArray(bundle.timelineTracks)) {
      const cachedLibrary = useState<ImageLibraryItem[]>(
        'imageLibrary',
        () => []
      );
      const nextTracks = reconcileTracksWithImageLibrary(
        normalizeTimelineTracks(bundle.timelineTracks),
        cachedLibrary.value
      );
      const videoTrack = findVideoTrack(nextTracks);
      if (videoTrack && videoTrack.items.length === 0) {
        videoTrack.items = [
          createDefaultMainVideoItem(
            bundle.videoDuration || videoDuration.value
          )
        ];
      }
      if (typeof timeline.hydrateTimelineTracks === 'function') {
        timeline.hydrateTimelineTracks(nextTracks);
      } else {
        timeline.timelineTracks.value = nextTracks;
      }
    } else {
      const currentTracks = timeline.timelineTracks.value;
      const videoTrack = findVideoTrack(currentTracks);
      if (videoTrack && videoTrack.items.length === 0) {
        const defaultVideoItems = [
          createDefaultMainVideoItem(
            bundle.videoDuration || videoDuration.value
          )
        ];
        if (typeof timeline.hydrateTimelineTracks === 'function') {
          timeline.hydrateTimelineTracks(
            currentTracks.map(t =>
              t === videoTrack ? { ...t, items: defaultVideoItems } : t
            )
          );
        } else {
          videoTrack.items = defaultVideoItems;
        }
      }
    }
    syncTimelineUiSelectionAfterHydration();

    if (bundle.thumbnailConfig) {
      const enabled = bundle.thumbnailConfig.enabled ?? false;
      const duration = CoverCompositionCoordinator.clampCoverDuration(
        bundle.thumbnailConfig.duration ?? 1.0
      );
      const screenshotTime = bundle.thumbnailConfig.screenshotTime ?? 0;
      const xOffset = CoverCompositionCoordinator.clampCoverXOffset(
        bundle.thumbnailConfig.xOffset ?? 50
      );
      const backgroundDim = CoverCompositionCoordinator.clampCoverDim(
        bundle.thumbnailConfig.backgroundDim ?? 0
      );
      const backgroundBlur = CoverCompositionCoordinator.clampCoverBlur(
        bundle.thumbnailConfig.backgroundBlur ?? 0
      );
      const overlays = mapThumbnailOverlays(
        bundle.thumbnailConfig.textOverlays
      );
      const resolvedCoverUrl = bundle.coverUrl
        ? bundle.coverUrl.startsWith('http')
          ? bundle.coverUrl
          : `${API_BASE}${bundle.coverUrl}?t=${Date.now()}`
        : null;

      coverEnabled.value = enabled;
      coverDuration.value = duration;
      coverScreenshotTime.value = screenshotTime;
      coverXOffset.value = xOffset;
      coverBackgroundDim.value = backgroundDim;
      coverBackgroundBlur.value = backgroundBlur;
      coverTextOverlays.value = overlays;
      activeCoverTextId.value = overlays[0]?.id ?? null;
      activeCoverPanelTab.value = 'cover';
      coverUrl.value = resolvedCoverUrl;
      isPickingCoverFrame.value = false;
    } else {
      coverEnabled.value = false;
      coverUrl.value = null;
      coverBackgroundDim.value = 0;
      coverBackgroundBlur.value = 0;
      activeCoverTextId.value = null;
      activeCoverPanelTab.value = 'cover';
      isPickingCoverFrame.value = false;
    }

    if (bundle.savedHooks && bundle.savedHooks.length > 0) {
      savedHooks.value = bundle.savedHooks;
    }

    if (bundle.hooks && bundle.hooks.length > 0) {
      hooks.value = bundle.hooks;
    }

    const resolvedActiveHook = resolveCanonicalActiveHook({
      incomingHook: bundle.activeHook,
      currentActiveHook: activeHook.value,
      clipId: bundle.clipId,
      hooks: hooks.value,
      savedHooks: savedHooks.value,
      safetyBuffer: startSafetyBuffer.value
    });
    if (resolvedActiveHook) {
      activeHook.value = resolvedActiveHook;
    }

    if (bundle.history) {
      timeline.loadHistoryFromResponse(bundle.history);
    }

    const resolvedStatus = bundle.status ?? jobStatus.value;
    if (
      bundle.folderName &&
      bundle.clipId &&
      resolvedStatus === 'ready' &&
      Boolean(bundle.assetUrl || videoUrl.value)
    ) {
      hydratedSession.value = {
        folderName: bundle.folderName,
        clipId: bundle.clipId,
        jobId: jobId.value
      };
    }
  }

  function clearHydratedSession() {
    hydratedSession.value = null;
  }

  const createJobCallbacks = (): JobUpdateCallbacks => ({
    onJobIdAssigned: nextJobId => {
      jobId.value = nextJobId;
    },
    onStatusChange: status => {
      const previousStatus = jobStatus.value;
      jobStatus.value = status;
      if (status === 'ready' && isAnalysisStatus(previousStatus)) {
        getWorkspaceCatalogCache().invalidate(CATALOG_KEYS.cachedVideosPrefix);
      }
    },
    onDownloadProgress: percent => {
      downloadPercent.value = percent;
    },
    onFetchTelemetry: telemetry => {
      if (telemetry.etaSeconds !== undefined) {
        fetchEtaSeconds.value = telemetry.etaSeconds;
      }
      if (telemetry.fromCache !== undefined) {
        fetchFromCache.value = telemetry.fromCache;
      }
    },
    onVideoMetadata: meta => {
      if (meta.videoId !== undefined) videoId.value = meta.videoId;
      if (meta.title) videoTitle.value = meta.title;
      if (meta.channel) videoChannel.value = meta.channel;
      if (meta.duration) videoDuration.value = meta.duration;
      if (meta.thumbnailUrl) videoThumbnailUrl.value = meta.thumbnailUrl;
      if (meta.fps) videoFps.value = meta.fps;
      if (meta.hasHeatmap !== undefined) hasHeatmap.value = meta.hasHeatmap;
      if (meta.hasLocalVideo !== undefined)
        hasLocalVideo.value = meta.hasLocalVideo;
      if (meta.videoUrl && (!clipId.value || !videoUrl.value))
        videoUrl.value = meta.videoUrl;
      if (
        meta.folderName &&
        (!folderName.value || folderName.value !== meta.folderName)
      ) {
        folderName.value = meta.folderName;
      }
      if (!isCachedAnalysis.value && meta.folderName) {
        getWorkspaceCatalogCache().invalidate(CATALOG_KEYS.cachedVideosPrefix);
      }
    },
    onStageProgress: (nextStages, startedAt) => {
      pipelineStages.value = markRaw(nextStages);
      if (startedAt !== undefined) {
        pipelineStartedAt.value = startedAt ?? null;
      }
    },
    onHooksDiscovered: (discoveredHooks, firstHook) => {
      hooks.value = discoveredHooks;
      if (firstHook && !activeHook.value) {
        activeHook.value = firstHook;
      }
    },
    onSavedHooksDiscovered: saved => {
      savedHooks.value = markRaw(saved);
    },
    onClipReady: bundle => {
      const wasLocked = timeline.isSavingLocked.value;
      if (!wasLocked) {
        timeline.isSavingLocked.value = true;
      }
      try {
        applyHydratedClipBundle(bundle);
      } finally {
        isMediaLoading.value = false;
        if (!wasLocked) {
          nextTick(() => {
            timeline.isSavingLocked.value = false;
          });
        }
      }
      pendingExtractOptions = null;
      const cache = getWorkspaceCatalogCache();
      cache.invalidate(CATALOG_KEYS.readyClips);
      if (bundle.folderName) {
        if (bundle.savedHooks && bundle.savedHooks.length > 0) {
          cache.prime<Hook[]>(
            buildSavedHooksCacheKey(bundle.folderName),
            markRaw([...bundle.savedHooks]),
            CATALOG_TTLS.savedHooks
          );
        } else if (bundle.replacedClipId) {
          cache.invalidate(buildSavedHooksCacheKey(bundle.folderName));
        }
      }
      if (
        bundle.replacedClipId &&
        lastAccessedClip.value &&
        lastAccessedClip.value.folder === bundle.folderName &&
        lastAccessedClip.value.clip_id === bundle.replacedClipId
      ) {
        lastAccessedClip.value = null;
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem('yonru_last_clip');
        }
      }
      clipReadyVersion.value += 1;
    },
    onSelfHeal: async (selfHealFolder, selfHealClipId) => {
      await loadReadyClipIntoEditor(selfHealFolder, selfHealClipId);
    },
    onError: (err, detail) => {
      clearHydratedSession();
      setJobError(err, detail ?? null);
      isMediaLoading.value = false;
    },
    onPollingStopped: reason => {
      lastPollingStopReason.value = reason;
    }
  });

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
        hooks.value.length > 0 || savedHooks.value.length > 0
          ? 'ready'
          : 'idle';
    }
  }

  const canRetryLastAnalysis = computed(() => {
    const last = lastAnalysisRequest.value;
    if (!last) return false;
    if (last.type === 'cached') {
      return Boolean(last.videoId && last.videoId.trim().length > 0);
    }
    return Boolean(last.url && last.url.trim().length > 0);
  });

  function createDeferredAnalysisCallbacks(
    baseCallbacks: JobUpdateCallbacks,
    onCommit: () => void,
    options?: {
      onErrorOverride?: JobUpdateCallbacks['onError'];
      shouldPreserveUncommittedError?: () => boolean;
    }
  ): JobUpdateCallbacks {
    return {
      ...baseCallbacks,
      onDownloadProgress: percent => {
        onCommit();
        baseCallbacks.onDownloadProgress?.(percent);
      },
      onVideoMetadata: meta => {
        onCommit();
        baseCallbacks.onVideoMetadata?.(meta);
      },
      onHooksDiscovered: (discovered, firstHook) => {
        onCommit();
        baseCallbacks.onHooksDiscovered?.(discovered, firstHook);
      },
      onSavedHooksDiscovered: saved => {
        onCommit();
        baseCallbacks.onSavedHooksDiscovered?.(saved);
      },
      onStageProgress: (nextStages, startedAt) => {
        onCommit();
        baseCallbacks.onStageProgress?.(nextStages, startedAt);
      },
      onJobIdAssigned: nextJobId => {
        onCommit();
        baseCallbacks.onJobIdAssigned?.(nextJobId);
      },
      onStatusChange: status => {
        if (status === 'error') {
          if (options?.shouldPreserveUncommittedError?.()) {
            return;
          }
        } else {
          onCommit();
        }
        baseCallbacks.onStatusChange?.(status);
      },
      onError: (err, detail) => {
        if (options?.onErrorOverride) {
          options.onErrorOverride(err, detail);
          return;
        }
        if (options?.shouldPreserveUncommittedError?.()) {
          setJobError(err, detail ?? null);
          isMediaLoading.value = false;
          return;
        }
        baseCallbacks.onError?.(err, detail);
      }
    };
  }

  function applyAnalysisRejectionError(
    message: string,
    errorDetail: PipelineErrorDetail | null,
    nextRequest: LastAnalysisRequest,
    preserveStatus: boolean,
    prevStatus: typeof jobStatus.value
  ) {
    jobStatus.value = preserveStatus ? prevStatus : 'error';
    if (errorDetail?.retryable === false) {
      setJobError(message, errorDetail, { clearRetryTarget: true });
    } else {
      lastAnalysisRequest.value = nextRequest;
      setJobError(message, errorDetail);
    }
  }

  async function analyzeUrl(force = false) {
    if (!youtubeUrl.value) return;

    const targetUrl = youtubeUrl.value;
    const nextRequest: LastAnalysisRequest = {
      type: 'url',
      url: targetUrl,
      force
    };
    const prevStatus = jobStatus.value;
    const hadExistingGallery =
      prevStatus !== 'idle' &&
      (hooks.value.length > 0 || savedHooks.value.length > 0);
    let committed = false;

    function commitUrlAnalysisStart() {
      if (committed) return;
      committed = true;
      pendingExtractOptions = null;
      clearHydratedSession();
      lastAnalysisRequest.value = nextRequest;
      isCachedAnalysis.value = false;
      downloadPercent.value = 0;
      fetchEtaSeconds.value = null;
      fetchFromCache.value = null;
      videoId.value = null;
      hasLocalVideo.value = false;
      lastPollingStopReason.value = null;
      setJobError(null);
      resetPipelineTelemetryRefs({
        videoTitle,
        videoChannel,
        videoDuration,
        videoThumbnailUrl,
        pipelineStages,
        pipelineStartedAt
      });
      hooks.value = [];
      savedHooks.value = [];
      folderName.value = null;
      videoUrl.value = null;
      outputUrl.value = null;
      activeHook.value = null;
      clipId.value = null;
      timeline.isSavingLocked.value = true;
      fullTranscript.value = [];
      cropMap.value = markRaw([]);
      resetTimelineTracksState();
      resetThumbnailState(true);
      nextTick(() => {
        timeline.isSavingLocked.value = false;
      });
    }

    const baseCallbacks = createJobCallbacks();
    const callbacks: JobUpdateCallbacks = createDeferredAnalysisCallbacks(
      baseCallbacks,
      commitUrlAnalysisStart,
      {
        shouldPreserveUncommittedError: () => !committed && hadExistingGallery
      }
    );

    try {
      const currentPrompt = promptsList.value.find(
        p => p.id === selectedPrompt.value
      );
      const newJobId = await coordinator.analyzeUrl(
        {
          url: targetUrl,
          language: language.value,
          contentMode: contentMode.value,
          promptFile: selectedPrompt.value,
          numHooks: currentPrompt?.numHooks ?? 10,
          autoHooks: currentPrompt?.autoHooks ?? false,
          extractionMode: extractionMode.value,
          presetId: selectedPresetId.value,
          focusTopic: focusTopic.value ? focusTopic.value.trim() : null,
          minDuration: minDuration.value,
          maxDuration: maxDuration.value,
          force
        },
        callbacks
      );
      jobId.value = newJobId;
      getWorkspaceCatalogCache().invalidate(CATALOG_KEYS.cachedVideosPrefix);
    } catch (e: unknown) {
      const { message, errorDetail } = extractPipelineRequestError(
        e,
        'Failed to start analysis'
      );
      applyAnalysisRejectionError(
        message,
        errorDetail,
        nextRequest,
        !committed && hadExistingGallery,
        prevStatus
      );
    }
  }

  async function analyzeCached(
    targetVideoId: string,
    force = false,
    options?: CachedAnalysisOptions
  ) {
    if (!targetVideoId) return;
    if (!force && cachedOpenInFlight) return;

    const nextRequest: LastAnalysisRequest = {
      type: 'cached',
      videoId: targetVideoId,
      force,
      options
    };
    const prevStatus = jobStatus.value;
    const hadExistingGallery =
      prevStatus !== 'idle' &&
      (hooks.value.length > 0 || savedHooks.value.length > 0);
    let committed = false;
    function commitCachedAnalysisStart() {
      if (committed) return;
      committed = true;
      pendingExtractOptions = null;
      clearHydratedSession();
      lastAnalysisRequest.value = nextRequest;
      isCachedAnalysis.value = true;
      downloadPercent.value = 0;
      fetchEtaSeconds.value = null;
      fetchFromCache.value = null;
      videoId.value = targetVideoId;
      hasLocalVideo.value = false;
      lastPollingStopReason.value = null;
      setJobError(null);
      resetPipelineTelemetryRefs({
        videoTitle,
        videoChannel,
        videoDuration,
        videoThumbnailUrl,
        pipelineStages,
        pipelineStartedAt
      });
      hooks.value = [];
      savedHooks.value = [];
      folderName.value = null;
      videoUrl.value = null;
      outputUrl.value = null;
      activeHook.value = null;
      clipId.value = null;
      timeline.isSavingLocked.value = true;
      fullTranscript.value = [];
      cropMap.value = markRaw([]);
      resetTimelineTracksState();
      resetThumbnailState(true);

      const cachedVideos = useState<CachedVideo[]>('cachedVideos', () => []);
      const cached = cachedVideos.value.find(v => v.video_id === targetVideoId);
      if (cached) {
        if (cached.title) videoTitle.value = cached.title;
        if (cached.channel) videoChannel.value = cached.channel;
        if (cached.duration) videoDuration.value = cached.duration;
        const resolvedThumb = resolveSourceThumbnailUrl(
          cached.thumbnail_url || cached.thumbnail,
          API_BASE
        );
        if (resolvedThumb) {
          videoThumbnailUrl.value = resolvedThumb;
        }
        if (cached.fps) videoFps.value = cached.fps;
        if (cached.folder_name) folderName.value = cached.folder_name;
        if (cached.has_heatmap !== undefined)
          hasHeatmap.value = cached.has_heatmap;
        if (cached.has_local_video !== undefined)
          hasLocalVideo.value = cached.has_local_video;
      }
    }

    if (!force) {
      cachedOpenInFlight = true;
      openingCachedVideoId.value = targetVideoId;
    }

    const baseCallbacks = createJobCallbacks();
    const callbacks: JobUpdateCallbacks = createDeferredAnalysisCallbacks(
      baseCallbacks,
      commitCachedAnalysisStart,
      {
        shouldPreserveUncommittedError: () => !committed && hadExistingGallery,
        ...(force
          ? {}
          : {
              onErrorOverride: () => {
                // Instant Load Hooks failures without structured error_detail stay on the library view via toast.
              }
            })
      }
    );

    try {
      const currentPrompt = promptsList.value.find(
        p => p.id === (options?.promptFile ?? selectedPrompt.value)
      );
      const effectiveMode =
        options?.contentMode ?? (force ? contentMode.value : undefined);
      const newJobId = await coordinator.analyzeCached(
        {
          videoId: targetVideoId,
          force,
          contentMode: effectiveMode,
          extractionMode:
            options?.extractionMode ?? extractionMode.value ?? 'preset',
          presetId:
            options?.presetId ??
            selectedPresetId.value ??
            getDefaultPresetIdForMode(effectiveMode),
          promptFile:
            options?.promptFile ?? selectedPrompt.value ?? 'prompt.json',
          focusTopic:
            options?.focusTopic ??
            (focusTopic.value ? focusTopic.value.trim() : null),
          minDuration: options?.minDuration ?? minDuration.value,
          maxDuration: options?.maxDuration ?? maxDuration.value,
          autoHooks: options?.autoHooks ?? currentPrompt?.autoHooks ?? true
        },
        callbacks,
        baseCallbacks
      );
      jobId.value = newJobId;
    } catch (e: unknown) {
      const { message, errorDetail } = extractPipelineRequestError(
        e,
        'Failed to analyze cached video'
      );
      if (force || errorDetail) {
        applyAnalysisRejectionError(
          message,
          errorDetail,
          nextRequest,
          !committed && hadExistingGallery,
          prevStatus
        );
      } else {
        notifier.showToast(message, 'error');
      }
    } finally {
      if (!force) {
        cachedOpenInFlight = false;
        openingCachedVideoId.value = null;
      }
      if (committed) {
        nextTick(() => {
          timeline.isSavingLocked.value = false;
        });
      }
    }
  }

  function startPolling(phase?: PollingPhase) {
    if (!jobId.value) return;
    lastPollingStopReason.value = null;
    coordinator.startPolling(
      jobId.value,
      { folderName: folderName.value, clipId: clipId.value, phase },
      createJobCallbacks()
    );
  }

  async function refreshJobStatus(): Promise<JobApiResponse | null> {
    if (!jobId.value) return null;
    try {
      return await coordinator.refreshJob(jobId.value, createJobCallbacks());
    } catch (err: unknown) {
      const httpErr = err as { status?: number } | null | undefined;
      if (httpErr?.status === 404) {
        jobStatus.value = 'error';
        setJobError('Job session expired. Please re-analyze the video.');
        lastPollingStopReason.value = 'not_found';
      }
      return null;
    }
  }

  function stopPolling() {
    coordinator.stopPolling();
  }

  function isPolling() {
    return coordinator.isPolling();
  }

  function isPollingJob(targetJobId: string, phase?: PollingPhase) {
    return coordinator.isPollingJob(targetJobId, phase);
  }

  function getPollingPhase() {
    return coordinator.getPollingPhase();
  }

  async function extractClip(hook: Hook, options?: HookExtractOptions) {
    if (!jobId.value) return;

    let resolvedOptions: HookExtractOptions | undefined;
    if (options !== undefined) {
      resolvedOptions = options;
      pendingExtractOptions =
        options.replaceClipId || options.hookBoundsUpdate
          ? { hook: { ...hook }, options }
          : null;
    } else if (
      pendingExtractOptions &&
      hooksHaveSameBounds(pendingExtractOptions.hook, hook) &&
      pendingExtractOptions.hook.theme === hook.theme
    ) {
      resolvedOptions = pendingExtractOptions.options;
    } else {
      pendingExtractOptions = null;
    }

    cancelClipSwitch(true);

    timeline.isSavingLocked.value = true;
    clearHydratedSession();
    isPlaying.value = false;
    currentTime.value = 0;
    activeHook.value = hook;
    clipId.value = null;
    videoUrl.value = null;
    outputUrl.value = null;
    renderStatus.value = 'idle';
    fullTranscript.value = [];
    cropMap.value = markRaw([]);
    resetTimelineTracksState();
    resetThumbnailState(true);
    nextTick(() => {
      timeline.isSavingLocked.value = false;
    });

    isMediaLoading.value = true;
    jobStatus.value = 'idle';
    lastPollingStopReason.value = null;

    const cutBounds = deriveHookCutBounds(hook, startSafetyBuffer.value);
    const startTime = cutBounds
      ? cutBounds.start
      : Math.max(0, Math.floor(hook.start - startSafetyBuffer.value));
    const endTime = cutBounds ? cutBounds.end : Math.ceil(hook.end);

    try {
      await coordinator.extractClip(
        {
          jobId: jobId.value,
          startTime,
          endTime,
          theme: hook.theme,
          whisperModel: whisperModel.value,
          transcriptionEngine: transcriptionEngine.value,
          initialStatus: hasLocalVideo.value ? 'cutting' : 'fetching',
          replaceClipId: resolvedOptions?.replaceClipId ?? undefined,
          hookBoundsUpdate: resolvedOptions?.hookBoundsUpdate ?? undefined
        },
        createJobCallbacks()
      );
    } catch (e: unknown) {
      setJobError(
        e instanceof Error ? e.message : 'Failed to start extraction',
        null,
        { clearRetryTarget: true }
      );
    }
  }

  function buildFallbackHookFromClipId(folder: string, id: string): Hook {
    let start_time = 0;
    let end_time = 0;
    let theme = 'Ready Clip';
    const parts = id.split('_');
    if (parts.length >= 2) {
      start_time = parseFloat(parts[0] || '0') || 0;
      end_time = parseFloat(parts[1] || '0') || 0;
      if (parts.length >= 3) {
        theme = parts.slice(2).join(' ').replace(/_/g, ' ');
      } else {
        const formatSec = (s: number) => {
          const m = Math.floor(s / 60);
          const sec = Math.floor(s % 60);
          return `${m.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`;
        };
        theme = `Clip ${formatSec(start_time)} - ${formatSec(end_time)}`;
      }
    }

    const calculatedThumb =
      folder && id ? `/assets/clips/${folder}/${id}/thumbnail.jpg` : undefined;
    return {
      theme,
      start: start_time,
      end: end_time,
      duration: end_time - start_time,
      thumbnail_url: calculatedThumb
    };
  }

  function resetPerClipSessionState(
    folder: string,
    id: string,
    fallbackHook: Hook
  ) {
    clearHydratedSession();
    currentTime.value = 0;
    activeHook.value = fallbackHook;
    clipId.value = id;
    folderName.value = folder;
    videoUrl.value = null;
    outputUrl.value = null;
    renderStatus.value = 'idle';
    fullTranscript.value = [];
    cropMap.value = markRaw([]);
    facecamPosition.value = DEFAULT_FACECAM_POSITION;
    facecamMode.value = DEFAULT_FACECAM_MODE;
    facecamVerticalY.value = null;
    gameplayVerticalY.value = null;
    facecamBox.value = null;

    resetTimelineTracksState();
    resetThumbnailState(true);
  }

  async function loadReadyClipIntoEditor(folder: string, id: string) {
    const seq = ++readyClipLoadSeq;

    const isInEditorClipSwitch = canStartClipSwitch();

    isPlaying.value = false;
    // Lock saving immediately during state initialization and fetch
    timeline.isSavingLocked.value = true;
    if (jobStatus.value === 'error') {
      jobStatus.value = 'idle';
    }
    setJobError(null);
    lastPollingStopReason.value = null;

    const fallbackHook = buildFallbackHookFromClipId(folder, id);

    if (isInEditorClipSwitch) {
      if (!isSwitchingClip.value || pendingSwitchClipId !== id) {
        beginClipSwitch(id);
      }
      isMediaLoading.value = true;
    } else {
      cancelClipSwitch(false);
      resetPerClipSessionState(folder, id, fallbackHook);
      isMediaLoading.value = true;
    }

    try {
      const bundle = await coordinator.loadReadyClip(
        folder,
        id,
        whisperModel.value,
        transcriptionEngine.value
      );
      if (seq !== readyClipLoadSeq) return;

      if (isInEditorClipSwitch) {
        // Apply incoming clip state in one synchronous tick so preview and timeline
        // stay populated while the fetch is in flight and swap cleanly together.
        resetPerClipSessionState(folder, id, fallbackHook);
      }

      jobId.value = coordinator.getActiveJobId();
      jobStatus.value = bundle.status || 'ready';

      applyHydratedClipBundle(bundle);
      cancelClipSwitch(false);

      if (jobStatus.value !== 'ready') {
        startPolling('extracting_clip');
      } else {
        isMediaLoading.value = false;
      }
    } catch (e: unknown) {
      if (seq !== readyClipLoadSeq) return;
      cancelClipSwitch(false);
      isMediaLoading.value = false;
      jobStatus.value = 'error';
      setJobError(
        e instanceof Error ? e.message : 'Failed to load clip',
        null,
        { clearRetryTarget: true }
      );
    } finally {
      if (seq === readyClipLoadSeq) {
        const unlockSeq = seq;
        nextTick(() => {
          if (unlockSeq === readyClipLoadSeq) {
            timeline.isSavingLocked.value = false;
          }
        });
      }
    }
  }

  async function retryLastAnalysis() {
    const last = lastAnalysisRequest.value;
    if (!last) return;
    if (last.type === 'cached' && last.videoId) {
      await analyzeCached(last.videoId, last.force, last.options);
      return;
    }
    if (last.type === 'url' && last.url) {
      youtubeUrl.value = last.url;
      await analyzeUrl(last.force);
    }
  }

  // Cleanup polling on composable unmount unless instantiated inside the global state singleton
  if (deps.autoCleanupOnUnmount !== false && getCurrentInstance()) {
    onBeforeUnmount(() => {
      stopPolling();
    });
  }

  return {
    jobId,
    isMediaLoading,
    jobStatus,
    jobError,
    jobErrorDetail,
    lastAnalysisRequest,
    canRetryLastAnalysis,
    setJobError,
    clearJobError,
    isNavigatingToEditor,
    isSwitchingClip,
    clipSwitchGeneration,
    canStartClipSwitch,
    beginClipSwitch,
    cancelClipSwitch,
    analyzeUrl,
    analyzeCached,
    retryLastAnalysis,
    startPolling,
    stopPolling,
    refreshJobStatus,
    extractClip,
    loadReadyClipIntoEditor,
    applyHydratedClipBundle,
    hydratedSession,
    clipReadyVersion,
    clearHydratedSession,
    isPolling,
    isPollingJob,
    getPollingPhase,
    startSafetyBuffer,
    isCachedAnalysis,
    openingCachedVideoId,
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
  };
};
