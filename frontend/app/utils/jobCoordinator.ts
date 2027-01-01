// jobCoordinator.ts - Ingestion Job Coordinator domain engine
import { resolveApiBase } from './apiBase';
import { resolveSourceThumbnailUrl } from './pipelineStatus';
import {
  ClipSessionClient,
  executeSessionFetch,
  type ClipSessionData,
  type HttpFetchOptions,
  type HttpFetcher
} from './clipSessionClient';
import { normalizeTimelineTracks } from './timelineHelpers';
import {
  DEFAULT_SUBTITLE_STYLES,
  SubtitleStyleCoordinator
} from './subtitleStyleCoordinator';
import {
  CATALOG_TTLS,
  buildSavedHooksCacheKey,
  getWorkspaceCatalogCache
} from './workspaceCatalogCache';
import {
  getDefaultDurationBoundsForMode,
  getDefaultPresetIdForMode,
  normalizeContentMode
} from './promptPresets';
import type {
  ContentMode,
  Hook,
  HookBoundsPersistencePayload,
  TranscriptSegment,
  SubtitleStyleSettings,
  ThumbnailConfig,
  JobApiResponse,
  PipelineErrorCode,
  PipelineErrorDetail,
  PipelineErrorOrigin,
  PipelineStageTelemetry,
  TimelineTrack,
  HistorySnapshot,
  DownloadProgressTelemetry,
  HookExtractionMode,
  HookIntentPreset,
  TranscriptionEngineId
} from '../types/clipper';

export interface PipelineRequestErrorInfo {
  message: string;
  errorDetail: PipelineErrorDetail | null;
}

const VALID_PIPELINE_ERROR_ORIGINS: Readonly<
  Record<PipelineErrorOrigin, true>
> = {
  provider: true,
  config: true,
  network: true,
  output: true,
  pipeline: true,
  youtube: true
};

const VALID_PIPELINE_ERROR_CODES: Readonly<Record<PipelineErrorCode, true>> = {
  high_demand: true,
  quota_exceeded: true,
  provider_error: true,
  model_unavailable: true,
  missing_api_key: true,
  auth_error: true,
  network_error: true,
  invalid_response: true,
  no_hooks_found: true,
  no_transcript: true,
  pipeline_error: true,
  youtube_forbidden: true,
  youtube_auth_required: true,
  youtube_unavailable: true,
  youtube_download_error: true
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readNonEmptyStringProp(
  obj: Record<string, unknown> | null,
  key: string
): string | null {
  if (!obj) return null;
  const val = obj[key];
  return typeof val === 'string' && val.trim() ? val : null;
}

function isPipelineErrorOrigin(value: unknown): value is PipelineErrorOrigin {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(VALID_PIPELINE_ERROR_ORIGINS, value)
  );
}

function isPipelineErrorCode(value: unknown): value is PipelineErrorCode {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(VALID_PIPELINE_ERROR_CODES, value)
  );
}

function isStructuredPipelineErrorDetail(
  value: unknown
): value is PipelineErrorDetail {
  if (!isRecord(value)) return false;
  return (
    isPipelineErrorOrigin(value.origin) &&
    isPipelineErrorCode(value.code) &&
    typeof value.title === 'string' &&
    typeof value.message === 'string' &&
    typeof value.hint === 'string'
  );
}

/**
 * Extracts a display message and optional structured PipelineErrorDetail from an HTTP error.
 */
export function extractPipelineRequestError(
  error: unknown,
  fallback: string
): PipelineRequestErrorInfo {
  const errObj = isRecord(error) ? error : null;
  const responseObj = isRecord(errObj?.response) ? errObj.response : null;
  const rawPayload = errObj?.data ?? responseObj?._data;
  const payload = isRecord(rawPayload) ? rawPayload : null;

  const errorDetail = isStructuredPipelineErrorDetail(payload?.error_detail)
    ? payload.error_detail
    : null;

  const detailStr = readNonEmptyStringProp(payload, 'detail');
  const errorStr = readNonEmptyStringProp(payload, 'error');
  const detailObjMessage =
    errorDetail && errorDetail.message.trim() ? errorDetail.message : null;
  const errMessage =
    error instanceof Error && error.message.trim() ? error.message : null;

  return {
    message:
      detailStr ?? errorStr ?? detailObjMessage ?? errMessage ?? fallback,
    errorDetail
  };
}

export type PollingPhase =
  'idle' | 'analyzing' | 'thumbnail_backfill' | 'extracting_clip';

export type PollingStopReason =
  | 'thumbnail_backfill_cap'
  | 'consecutive_errors'
  | 'not_found'
  | 'extract_ready_cap';

export interface IngestionJobCoordinatorOptions {
  pollIntervalMs?: number;
  maxThumbnailBackfillPolls?: number;
  maxConsecutiveErrors?: number;
}

export interface PollingContext {
  folderName?: string | null;
  clipId?: string | null;
  phase?: PollingPhase;
  skipInitialSavedHooks?: boolean;
  delayFirstPoll?: boolean;
  initialStatus?: string | null;
  initialHooks?: Hook[] | null;
}

export interface AnalysisSpec {
  url: string;
  language?: string;
  contentMode?: ContentMode;
  promptFile?: string;
  numHooks?: number;
  autoHooks?: boolean;
  extractionMode?: HookExtractionMode;
  presetId?: HookIntentPreset;
  focusTopic?: string | null;
  minDuration?: number;
  maxDuration?: number;
  force?: boolean;
}

export interface CachedAnalysisSpec {
  videoId: string;
  contentMode?: ContentMode;
  promptFile?: string;
  numHooks?: number;
  autoHooks?: boolean;
  extractionMode?: HookExtractionMode;
  presetId?: HookIntentPreset;
  focusTopic?: string | null;
  minDuration?: number;
  maxDuration?: number;
  force?: boolean;
}

export interface ClipExtractSpec {
  jobId: string;
  startTime: number;
  endTime: number;
  theme?: string;
  whisperModel?: string;
  transcriptionEngine?: TranscriptionEngineId;
  initialStatus?: 'fetching' | 'cutting';
  replaceClipId?: string;
  hookBoundsUpdate?: HookBoundsPersistencePayload;
}

export interface HydratedClipBundle {
  folderName: string;
  clipId: string;
  status?: string;
  transcript: TranscriptSegment[];
  styleSettings: Partial<SubtitleStyleSettings>;
  sourceFacecamBox?: import('../types/clipper').FacecamBox | null;
  cropMap: Array<{ time: number; x: number }>;
  timelineTracks: TimelineTrack[];
  thumbnailConfig: ThumbnailConfig | null;
  coverUrl?: string | null;
  history?: {
    undo_stack?: HistorySnapshot[];
    redo_stack?: HistorySnapshot[];
  } | null;
  videoFps?: number;
  videoDuration?: number;
  assetUrl?: string;
  activeHook?: Hook | null;
  hooks?: Hook[];
  savedHooks?: Hook[];
  replacedClipId?: string | null;
}

export interface VideoMetadataUpdate {
  videoId?: string | null;
  title?: string;
  channel?: string | null;
  duration?: number;
  thumbnailUrl?: string | null;
  fps?: number;
  hasHeatmap?: boolean;
  hasLocalVideo?: boolean;
  contentMode?: ContentMode;
  videoUrl?: string | null;
  folderName?: string | null;
}

export interface JobUpdateCallbacks {
  onStatusChange?: (status: string) => void;
  onDownloadProgress?: (percent: number) => void;
  onFetchTelemetry?: (telemetry: DownloadProgressTelemetry) => void;
  onVideoMetadata?: (metadata: VideoMetadataUpdate) => void;
  onStageProgress?: (
    stages: PipelineStageTelemetry[],
    pipelineStartedAt?: number | null
  ) => void;
  onJobIdAssigned?: (jobId: string) => void;
  onHooksDiscovered?: (hooks: Hook[], activeHook?: Hook | null) => void;
  onSavedHooksDiscovered?: (savedHooks: Hook[]) => void;
  onClipReady?: (bundle: HydratedClipBundle) => void;
  onSelfHeal?: (folderName: string, clipId: string) => Promise<void> | void;
  onError?: (error: string, detail?: PipelineErrorDetail | null) => void;
  onPollingStopped?: (reason: PollingStopReason) => void;
}

interface AnalyzeResponse {
  job_id: string;
  status: string;
  fps?: number;
  folder_name?: string;
  pipeline_started_at?: number | null;
  stages?: PipelineStageTelemetry[];
  video?: CachedVideoPayload;
  video_info?: CachedVideoPayload;
  hooks?: Hook[];
  saved_hooks?: Hook[];
  cached?: boolean;
  thumbnail_upgrade_pending?: boolean;
}

interface CachedVideoPayload {
  video_id?: string | null;
  title?: string;
  channel?: string | null;
  duration?: number;
  thumbnail_url?: string | null;
  fps?: number;
  heatmap?: number[];
  has_heatmap?: boolean;
  has_local_video?: boolean;
  content_mode?: ContentMode;
  asset_url?: string | null;
  folder_name?: string;
}

interface ExtractClipResponse {
  status?: string;
  job_id?: string;
}

interface HttpErrorLike {
  status?: number;
  message?: string;
}

const DEFAULT_MAX_THUMBNAIL_BACKFILL_POLLS = 20;
const DEFAULT_MAX_CONSECUTIVE_ERRORS = 3;

export class IngestionJobCoordinator {
  private apiBase: string;
  private fetcher?: HttpFetcher;
  private sessionClient: ClipSessionClient;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private isPollLoopActive = false;
  private pollToken = 0;
  private jobSessionToken = 0;
  private pollingPhase: PollingPhase = 'idle';
  private activeJobId: string | null = null;
  private pollIntervalMs: number;
  private maxThumbnailBackfillPolls: number;
  private maxConsecutiveErrors: number;

  constructor(
    apiBase: string = resolveApiBase(),
    fetcher?: HttpFetcher,
    pollIntervalMsOrOptions: number | IngestionJobCoordinatorOptions = 1000
  ) {
    this.apiBase = apiBase;
    this.fetcher = fetcher;
    this.sessionClient = new ClipSessionClient(this.apiBase, this.fetcher);
    if (typeof pollIntervalMsOrOptions === 'number') {
      this.pollIntervalMs = pollIntervalMsOrOptions;
      this.maxThumbnailBackfillPolls = DEFAULT_MAX_THUMBNAIL_BACKFILL_POLLS;
      this.maxConsecutiveErrors = DEFAULT_MAX_CONSECUTIVE_ERRORS;
    } else {
      this.pollIntervalMs = pollIntervalMsOrOptions.pollIntervalMs ?? 1000;
      this.maxThumbnailBackfillPolls =
        pollIntervalMsOrOptions.maxThumbnailBackfillPolls ??
        DEFAULT_MAX_THUMBNAIL_BACKFILL_POLLS;
      this.maxConsecutiveErrors =
        pollIntervalMsOrOptions.maxConsecutiveErrors ??
        DEFAULT_MAX_CONSECUTIVE_ERRORS;
    }
  }

  public getApiBase(): string {
    return this.apiBase;
  }

  private async executeFetch<T>(
    url: string,
    options?: HttpFetchOptions
  ): Promise<T> {
    return executeSessionFetch<T>(url, options, this.fetcher);
  }

  public isPolling(): boolean {
    return this.isPollLoopActive;
  }

  public getPollingPhase(): PollingPhase {
    return this.pollingPhase;
  }

  public isPollingJob(jobId: string, phase?: PollingPhase): boolean {
    if (!this.isPollLoopActive || this.activeJobId !== jobId) {
      return false;
    }
    return phase ? this.pollingPhase === phase : true;
  }

  public getActiveJobId(): string | null {
    return this.activeJobId;
  }

  /**
   * Stops the active poll timer and phase without cancelling in-flight
   * one-shot requests belonging to the completed job session.
   */
  private haltPollTimer(): void {
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    this.isPollLoopActive = false;
    this.pollingPhase = 'idle';
  }

  public stopPolling(): void {
    this.haltPollTimer();
    this.pollToken += 1;
    this.jobSessionToken += 1;
  }

  private hooksNeedThumbnailBackfill(
    hooks?: Hook[] | null,
    thumbnailUpgradePending?: boolean
  ): boolean {
    if (thumbnailUpgradePending === true) {
      return true;
    }
    return (
      Array.isArray(hooks) &&
      hooks.length > 0 &&
      hooks.some(h => !h.thumbnail_url)
    );
  }

  private buildHooksSignature(hooks: Hook[]): string {
    return JSON.stringify(
      hooks.map(h => [
        h.id ?? h._id ?? '',
        h.start,
        h.end,
        h.theme,
        h.thumbnail_url ?? '',
        h.virality_score ?? null
      ])
    );
  }

  private buildVideoMetaSignature(meta: VideoMetadataUpdate): string {
    return JSON.stringify([
      meta.videoId ?? '',
      meta.title ?? '',
      meta.channel ?? '',
      meta.duration ?? 0,
      meta.thumbnailUrl ?? '',
      meta.fps ?? 0,
      meta.hasHeatmap ?? false,
      meta.hasLocalVideo ?? false,
      meta.contentMode ?? 'podcast',
      meta.videoUrl ?? '',
      meta.folderName ?? ''
    ]);
  }

  private buildVideoMetadataUpdate(
    res: Pick<JobApiResponse, 'video' | 'folder_name'>,
    resolvedFolder?: string | null
  ): VideoMetadataUpdate | null {
    if (!res.video) return null;
    const folder =
      resolvedFolder ?? res.folder_name ?? res.video.folder_name ?? null;
    const hasLocalVideo = Boolean(
      res.video.has_local_video ?? res.video.asset_url
    );
    return {
      videoId: res.video.video_id ?? null,
      title: res.video.title,
      channel: res.video.channel ?? null,
      duration: res.video.duration,
      thumbnailUrl: resolveSourceThumbnailUrl(
        res.video.thumbnail_url,
        this.apiBase
      ),
      fps: res.video.fps,
      hasHeatmap: res.video.has_heatmap || false,
      hasLocalVideo,
      contentMode: normalizeContentMode(res.video.content_mode),
      videoUrl: res.video.asset_url
        ? `${this.apiBase}${res.video.asset_url}`
        : null,
      folderName: folder
    };
  }

  private async applyReadyAnalysisResponse(
    res: AnalyzeResponse,
    fallbackVideoId: string | null,
    sessionToken: number,
    callbacks: JobUpdateCallbacks,
    pollingCallbacks?: JobUpdateCallbacks
  ): Promise<void> {
    callbacks.onDownloadProgress?.(0);
    callbacks.onFetchTelemetry?.({ etaSeconds: null, fromCache: null });
    if (Array.isArray(res.stages)) {
      callbacks.onStageProgress?.(res.stages, res.pipeline_started_at ?? null);
    }

    const videoData = res.video || res.video_info;
    const respFolder = videoData?.folder_name || res.folder_name || null;

    if (videoData) {
      const hasLocalVideo = Boolean(
        videoData.has_local_video ?? videoData.asset_url
      );
      callbacks.onVideoMetadata?.({
        videoId: videoData.video_id ?? fallbackVideoId ?? null,
        title: videoData.title,
        channel: videoData.channel ?? null,
        duration: videoData.duration,
        thumbnailUrl: resolveSourceThumbnailUrl(
          videoData.thumbnail_url,
          this.apiBase
        ),
        fps: videoData.fps || res.fps || 30,
        hasHeatmap: Array.isArray(videoData.heatmap)
          ? videoData.heatmap.length > 0
          : Boolean(videoData.has_heatmap),
        hasLocalVideo,
        contentMode: normalizeContentMode(videoData.content_mode),
        videoUrl:
          hasLocalVideo && videoData.asset_url
            ? `${this.apiBase}${videoData.asset_url}`
            : null,
        folderName: respFolder
      });
    } else {
      callbacks.onVideoMetadata?.({
        videoId: fallbackVideoId ?? null,
        folderName: respFolder
      });
    }

    const discoveredHooks = Array.isArray(res.hooks) ? res.hooks : null;
    if (discoveredHooks) {
      callbacks.onHooksDiscovered?.(
        discoveredHooks,
        discoveredHooks[0] ?? null
      );
    }

    const hasInlineSavedHooks =
      Array.isArray(res.saved_hooks) && res.saved_hooks.length > 0;
    if (hasInlineSavedHooks && res.saved_hooks) {
      if (respFolder) {
        getWorkspaceCatalogCache().prime(
          buildSavedHooksCacheKey(respFolder),
          res.saved_hooks,
          CATALOG_TTLS.savedHooks
        );
      }
      callbacks.onSavedHooksDiscovered?.(res.saved_hooks);
    }

    // Assign jobId and emit ready after metadata/hooks are populated so clicks during saved_hooks fetch use the active jobId.
    callbacks.onJobIdAssigned?.(res.job_id);
    callbacks.onStatusChange?.(res.status);

    if (!hasInlineSavedHooks && respFolder) {
      const saved = await this.fetchSavedHooks(respFolder);
      if (sessionToken !== this.jobSessionToken) {
        return;
      }
      if (saved.length > 0) {
        callbacks.onSavedHooksDiscovered?.(saved);
      }
    }

    if (
      this.hooksNeedThumbnailBackfill(
        discoveredHooks,
        res.thumbnail_upgrade_pending
      )
    ) {
      this.startPolling(
        res.job_id,
        {
          folderName: respFolder,
          phase: 'thumbnail_backfill',
          skipInitialSavedHooks: Boolean(respFolder),
          delayFirstPoll: true,
          initialStatus: res.status,
          initialHooks: discoveredHooks
        },
        pollingCallbacks ?? callbacks
      );
    }
  }

  private handleNonReadyAnalysisResponse(
    res: AnalyzeResponse,
    callbacks: JobUpdateCallbacks
  ): string {
    callbacks.onDownloadProgress?.(0);
    callbacks.onFetchTelemetry?.({ etaSeconds: null, fromCache: null });
    callbacks.onStageProgress?.(
      Array.isArray(res.stages) ? res.stages : [],
      res.pipeline_started_at ?? null
    );
    callbacks.onStatusChange?.(res.status);
    this.startPolling(
      res.job_id,
      { phase: 'analyzing', initialStatus: res.status },
      callbacks
    );
    return res.job_id;
  }

  public async analyzeUrl(
    spec: AnalysisSpec,
    callbacks: JobUpdateCallbacks = {}
  ): Promise<string> {
    this.stopPolling();
    const sessionToken = ++this.jobSessionToken;

    try {
      const forceQuery = spec.force ? '?force=true' : '';
      const modeDefaults = getDefaultDurationBoundsForMode(spec.contentMode);
      const res = await this.executeFetch<AnalyzeResponse>(
        `${this.apiBase}/api/analyze-url${forceQuery}`,
        {
          method: 'POST',
          body: {
            url: spec.url,
            language: spec.language || 'auto',
            content_mode: spec.contentMode ?? 'podcast',
            prompt_file: spec.promptFile || 'prompt.json',
            num_hooks: spec.numHooks ?? 10,
            auto_hooks: spec.autoHooks ?? false,
            extraction_mode: spec.extractionMode || 'preset',
            preset_id:
              spec.presetId ?? getDefaultPresetIdForMode(spec.contentMode),
            focus_topic: spec.focusTopic ? spec.focusTopic.trim() : null,
            min_duration: spec.minDuration ?? modeDefaults.min,
            max_duration: spec.maxDuration ?? modeDefaults.max
          }
        }
      );

      if (sessionToken !== this.jobSessionToken) {
        return res.job_id;
      }

      this.activeJobId = res.job_id;
      if (res.status === 'ready') {
        await this.applyReadyAnalysisResponse(
          res,
          null,
          sessionToken,
          callbacks
        );
        return res.job_id;
      }

      return this.handleNonReadyAnalysisResponse(res, callbacks);
    } catch (e: unknown) {
      const { message, errorDetail } = extractPipelineRequestError(
        e,
        'Failed to start analysis'
      );
      callbacks.onStatusChange?.('error');
      if (errorDetail) {
        callbacks.onError?.(message, errorDetail);
      } else {
        callbacks.onError?.(message);
      }
      throw e;
    }
  }

  public async analyzeCached(
    spec: CachedAnalysisSpec,
    callbacks: JobUpdateCallbacks = {},
    pollingCallbacks?: JobUpdateCallbacks
  ): Promise<string> {
    this.stopPolling();
    const sessionToken = ++this.jobSessionToken;

    try {
      const forceQuery = spec.force ? '?force=true' : '';
      const modeDefaults = getDefaultDurationBoundsForMode(spec.contentMode);
      const res = await this.executeFetch<AnalyzeResponse>(
        `${this.apiBase}/api/analyze-cached/${spec.videoId}${forceQuery}`,
        {
          method: 'POST',
          body: {
            ...(spec.contentMode ? { content_mode: spec.contentMode } : {}),
            prompt_file: spec.promptFile || 'prompt.json',
            num_hooks: spec.numHooks ?? 10,
            auto_hooks: spec.autoHooks ?? false,
            extraction_mode: spec.extractionMode || 'preset',
            preset_id:
              spec.presetId ??
              (spec.contentMode
                ? getDefaultPresetIdForMode(spec.contentMode)
                : 'auto'),
            focus_topic: spec.focusTopic ? spec.focusTopic.trim() : null,
            min_duration: spec.minDuration ?? modeDefaults.min,
            max_duration: spec.maxDuration ?? modeDefaults.max
          }
        }
      );

      if (sessionToken !== this.jobSessionToken) {
        return res.job_id;
      }

      this.activeJobId = res.job_id;
      if (res.status === 'ready') {
        await this.applyReadyAnalysisResponse(
          res,
          spec.videoId ?? null,
          sessionToken,
          callbacks,
          pollingCallbacks
        );
        return res.job_id;
      }

      return this.handleNonReadyAnalysisResponse(res, callbacks);
    } catch (e: unknown) {
      const { message, errorDetail } = extractPipelineRequestError(
        e,
        'Failed to analyze cached video'
      );
      if (spec.force) {
        callbacks.onStatusChange?.('error');
      }
      if (errorDetail) {
        callbacks.onError?.(message, errorDetail);
      } else {
        callbacks.onError?.(message);
      }
      throw e;
    }
  }

  public async extractClip(
    spec: ClipExtractSpec,
    callbacks: JobUpdateCallbacks = {}
  ): Promise<ExtractClipResponse> {
    this.stopPolling();
    const sessionToken = ++this.jobSessionToken;
    const optimisticStatus = spec.initialStatus || 'fetching';
    callbacks.onStatusChange?.(optimisticStatus);
    callbacks.onDownloadProgress?.(0);
    callbacks.onFetchTelemetry?.({ etaSeconds: null, fromCache: null });

    try {
      const requestBody: Record<string, unknown> = {
        job_id: spec.jobId,
        start_time: spec.startTime,
        end_time: spec.endTime,
        theme: spec.theme,
        whisper_model: spec.whisperModel || 'medium',
        ...(spec.transcriptionEngine
          ? { transcription_engine: spec.transcriptionEngine }
          : {})
      };
      if (spec.replaceClipId) {
        requestBody.replace_clip_id = spec.replaceClipId;
      }
      if (spec.hookBoundsUpdate) {
        const updatePayload: Record<string, unknown> = {
          previous_start: spec.hookBoundsUpdate.previousStart,
          previous_end: spec.hookBoundsUpdate.previousEnd,
          start: spec.hookBoundsUpdate.start,
          end: spec.hookBoundsUpdate.end,
          original_start: spec.hookBoundsUpdate.originalStart,
          original_end: spec.hookBoundsUpdate.originalEnd
        };
        if (spec.hookBoundsUpdate.hookId) {
          updatePayload.hook_id = spec.hookBoundsUpdate.hookId;
        }
        requestBody.hook_bounds_update = updatePayload;
      }

      const res = await this.executeFetch<ExtractClipResponse>(
        `${this.apiBase}/api/extract-clip`,
        {
          method: 'POST',
          body: requestBody
        }
      );

      if (sessionToken !== this.jobSessionToken) {
        return res;
      }

      const confirmedStatus = res?.status || optimisticStatus;
      if (confirmedStatus !== optimisticStatus) {
        callbacks.onStatusChange?.(confirmedStatus);
      }

      this.activeJobId = spec.jobId;
      this.startPolling(
        spec.jobId,
        {
          phase: 'extracting_clip',
          initialStatus: confirmedStatus === 'ready' ? null : confirmedStatus
        },
        callbacks
      );
      return res;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to extract clip';
      callbacks.onStatusChange?.('error');
      callbacks.onError?.(msg);
      throw e;
    }
  }

  public startPolling(
    jobId: string,
    context: PollingContext = {},
    callbacks: JobUpdateCallbacks = {}
  ): void {
    this.stopPolling();
    this.activeJobId = jobId;
    this.isPollLoopActive = true;
    const token = ++this.pollToken;
    const sessionToken = ++this.jobSessionToken;

    this.pollingPhase =
      context.phase && context.phase !== 'idle'
        ? context.phase
        : context.clipId
          ? 'extracting_clip'
          : 'analyzing';

    let lastStatus: string | null = context.initialStatus ?? null;
    let lastDownloadPercent: number | null = null;
    let lastFetchTelemetrySig: string | null = null;
    let lastVideoMetaSig: string | null = null;
    let lastStagesSig: string | null = null;
    let lastHooksSig: string | null = Array.isArray(context.initialHooks)
      ? this.buildHooksSignature(context.initialHooks)
      : null;
    let lastSavedHooksSig: string | null = null;
    let savedHooksFetchedFolder: string | null =
      context.skipInitialSavedHooks && context.folderName
        ? context.folderName
        : null;
    let thumbnailBackfillTicks = 0;
    let stagnantExtractReadyTicks = 0;
    let consecutiveErrors = 0;

    const scheduleNextTick = () => {
      if (
        token !== this.pollToken ||
        !this.isPollLoopActive ||
        this.activeJobId !== jobId
      ) {
        return;
      }
      this.pollTimer = setTimeout(() => {
        this.pollTimer = null;
        void poll();
      }, this.pollIntervalMs);
    };

    const poll = async () => {
      if (
        token !== this.pollToken ||
        !this.isPollLoopActive ||
        this.activeJobId !== jobId
      ) {
        return;
      }

      try {
        const res = await this.executeFetch<JobApiResponse>(
          `${this.apiBase}/api/job/${jobId}`
        );

        if (
          token !== this.pollToken ||
          !this.isPollLoopActive ||
          this.activeJobId !== jobId
        ) {
          return;
        }

        if (!res) {
          if (this.pollingPhase === 'thumbnail_backfill') {
            thumbnailBackfillTicks += 1;
            if (thumbnailBackfillTicks >= this.maxThumbnailBackfillPolls) {
              this.haltPollTimer();
              return;
            }
          }
          scheduleNextTick();
          return;
        }

        consecutiveErrors = 0;

        const isReadyClipHydration = Boolean(
          res.status === 'ready' && res.clip && res.clip.asset_url
        );

        if (res.status !== lastStatus && !isReadyClipHydration) {
          lastStatus = res.status;
          callbacks.onStatusChange?.(res.status);
        }

        if (
          res.download_percent !== undefined &&
          res.download_percent !== lastDownloadPercent
        ) {
          lastDownloadPercent = res.download_percent;
          callbacks.onDownloadProgress?.(res.download_percent);
        }

        if (
          res.fetch_eta_seconds !== undefined ||
          res.fetch_from_cache !== undefined
        ) {
          const nextEta = res.fetch_eta_seconds ?? null;
          const nextFromCache = res.fetch_from_cache ?? null;
          const telemetrySig = `${nextEta}|${nextFromCache}`;
          if (telemetrySig !== lastFetchTelemetrySig) {
            lastFetchTelemetrySig = telemetrySig;
            callbacks.onFetchTelemetry?.({
              etaSeconds: nextEta,
              fromCache: nextFromCache
            });
          }
        }

        const respFolder =
          res.folder_name || (res.video ? res.video.folder_name : null);

        const metaPayload = this.buildVideoMetadataUpdate(res, respFolder);
        if (metaPayload) {
          const metaSig = this.buildVideoMetaSignature(metaPayload);
          if (metaSig !== lastVideoMetaSig) {
            lastVideoMetaSig = metaSig;
            callbacks.onVideoMetadata?.(metaPayload);
          }
        }

        if (Array.isArray(res.stages)) {
          const stageSig = JSON.stringify([
            res.pipeline_started_at ?? null,
            res.stages
          ]);
          if (stageSig !== lastStagesSig) {
            lastStagesSig = stageSig;
            callbacks.onStageProgress?.(
              res.stages,
              res.pipeline_started_at ?? null
            );
          }
        }

        if (res.hooks && Array.isArray(res.hooks)) {
          const hooksSig = this.buildHooksSignature(res.hooks);
          if (hooksSig !== lastHooksSig) {
            lastHooksSig = hooksSig;
            callbacks.onHooksDiscovered?.(res.hooks, res.hooks[0] ?? null);
          }
        }

        if (respFolder && respFolder !== savedHooksFetchedFolder) {
          savedHooksFetchedFolder = respFolder;
          void this.fetchSavedHooks(respFolder)
            .then(saved => {
              if (sessionToken !== this.jobSessionToken) {
                return;
              }
              if (saved.length > 0) {
                const savedSig = this.buildHooksSignature(saved);
                if (savedSig !== lastSavedHooksSig) {
                  lastSavedHooksSig = savedSig;
                  callbacks.onSavedHooksDiscovered?.(saved);
                }
              }
            })
            .catch(() => {});
        }

        // Terminal status: error or cancelled
        if (res.status === 'error' || res.status === 'cancelled') {
          this.haltPollTimer();
          if (res.status === 'error') {
            const msg = res.error || 'Job encountered an error';
            if (res.error_detail != null) {
              callbacks.onError?.(msg, res.error_detail);
            } else {
              callbacks.onError?.(msg);
            }
          }
          return;
        }

        // Clip extraction is ready
        if (isReadyClipHydration && res.clip && res.clip.asset_url) {
          const parts = res.clip.asset_url.split('/');
          const clipId = parts.length >= 5 ? (parts[4] ?? null) : null;
          const folder =
            respFolder ||
            context.folderName ||
            (parts.length >= 5 && parts[2] === 'clips' ? (parts[3] ?? '') : '');

          if (folder && clipId) {
            const session = await this.sessionClient
              .loadSession(folder, clipId)
              .catch(() => null);

            if (
              token !== this.pollToken ||
              !this.isPollLoopActive ||
              this.activeJobId !== jobId
            ) {
              return;
            }

            const bundle = this.hydrateBundleFromSession(
              folder,
              clipId,
              session,
              {
                status: res.status,
                fps: res.fps,
                duration: res.clip.duration,
                hooks: res.hooks,
                savedHooks: res.saved_hooks,
                sourceFacecamBox:
                  res.source_facecam_box !== undefined
                    ? res.source_facecam_box
                    : res.video?.facecam_box !== undefined
                      ? res.video.facecam_box
                      : null,
                replacedClipId: res.replaced_clip_id ?? null,
                history: res.history ?? null,
                clip: res.clip
              }
            );
            this.haltPollTimer();
            callbacks.onClipReady?.(bundle);
            if (res.status !== lastStatus) {
              lastStatus = res.status;
              callbacks.onStatusChange?.(res.status);
            }
            return;
          }

          this.haltPollTimer();
          if (res.status !== lastStatus) {
            lastStatus = res.status;
            callbacks.onStatusChange?.(res.status);
          }
          return;
        }

        if (this.pollingPhase !== 'extracting_clip') {
          if (res.status === 'ready') {
            if (
              !this.hooksNeedThumbnailBackfill(
                res.hooks,
                res.thumbnail_upgrade_pending
              )
            ) {
              this.haltPollTimer();
              return;
            }

            if (this.pollingPhase !== 'thumbnail_backfill') {
              this.pollingPhase = 'thumbnail_backfill';
              thumbnailBackfillTicks = 0;
            } else {
              thumbnailBackfillTicks += 1;
              if (thumbnailBackfillTicks >= this.maxThumbnailBackfillPolls) {
                this.haltPollTimer();
                callbacks.onPollingStopped?.('thumbnail_backfill_cap');
                return;
              }
            }
          }
        } else if (res.status === 'ready') {
          // Guard against extracting_clip settling on ready without clip metadata
          stagnantExtractReadyTicks += 1;
          if (stagnantExtractReadyTicks >= 3) {
            this.haltPollTimer();
            callbacks.onPollingStopped?.('extract_ready_cap');
            return;
          }
        }
      } catch (err: unknown) {
        if (
          token !== this.pollToken ||
          !this.isPollLoopActive ||
          this.activeJobId !== jobId
        ) {
          return;
        }

        const httpErr = err as HttpErrorLike | null | undefined;
        if (httpErr?.status === 404) {
          // Self-heal check
          if (context.folderName && context.clipId) {
            console.log(
              '[jobCoordinator] 404 detected — self-healing session for',
              context.folderName,
              context.clipId
            );
            this.haltPollTimer();
            if (callbacks.onSelfHeal) {
              await callbacks.onSelfHeal(context.folderName, context.clipId);
            } else {
              const bundle = await this.loadReadyClip(
                context.folderName,
                context.clipId
              );
              if (token !== this.pollToken) {
                return;
              }
              callbacks.onClipReady?.(bundle);
            }
            return;
          }
          this.haltPollTimer();
          callbacks.onStatusChange?.('error');
          callbacks.onError?.(
            'Job session expired. Please re-analyze the video.'
          );
          callbacks.onPollingStopped?.('not_found');
          return;
        }

        consecutiveErrors += 1;
        if (consecutiveErrors >= this.maxConsecutiveErrors) {
          const msg =
            err instanceof Error
              ? err.message
              : 'Polling failed due to network error';
          this.haltPollTimer();
          callbacks.onStatusChange?.('error');
          callbacks.onError?.(msg);
          callbacks.onPollingStopped?.('consecutive_errors');
          return;
        }
      }

      scheduleNextTick();
    };

    if (context.delayFirstPoll) {
      scheduleNextTick();
    } else {
      void poll();
    }
  }

  public async refreshJob(
    jobId: string,
    callbacks: JobUpdateCallbacks = {}
  ): Promise<JobApiResponse | null> {
    const res = await this.executeFetch<JobApiResponse>(
      `${this.apiBase}/api/job/${jobId}`
    );
    if (!res) {
      return null;
    }

    callbacks.onStatusChange?.(res.status);

    if (res.download_percent !== undefined) {
      callbacks.onDownloadProgress?.(res.download_percent);
    }
    if (
      res.fetch_eta_seconds !== undefined ||
      res.fetch_from_cache !== undefined
    ) {
      callbacks.onFetchTelemetry?.({
        etaSeconds: res.fetch_eta_seconds ?? null,
        fromCache: res.fetch_from_cache ?? null
      });
    }

    const metaPayload = this.buildVideoMetadataUpdate(res);
    if (metaPayload) {
      callbacks.onVideoMetadata?.(metaPayload);
    } else if (res.folder_name) {
      callbacks.onVideoMetadata?.({
        folderName: res.folder_name
      });
    }

    if (Array.isArray(res.hooks)) {
      callbacks.onHooksDiscovered?.(res.hooks, res.hooks[0] ?? null);
    }

    if (Array.isArray(res.stages)) {
      callbacks.onStageProgress?.(res.stages, res.pipeline_started_at ?? null);
    }

    if (res.status === 'error') {
      const msg = res.error || 'Job encountered an error';
      if (res.error_detail != null) {
        callbacks.onError?.(msg, res.error_detail);
      } else {
        callbacks.onError?.(msg);
      }
    }

    return res;
  }

  public async fetchSavedHooks(folderName: string): Promise<Hook[]> {
    try {
      return await getWorkspaceCatalogCache().load<Hook[]>(
        buildSavedHooksCacheKey(folderName),
        async () => {
          const res = await this.executeFetch<{ saved_hooks: Hook[] }>(
            `${this.apiBase}/api/cached/${folderName}/saved_hooks`
          );
          return res.saved_hooks || [];
        },
        { ttlMs: CATALOG_TTLS.savedHooks }
      );
    } catch {
      return [];
    }
  }

  private hydrateBundleFromSession(
    folderName: string,
    clipId: string,
    session: ClipSessionData | null | undefined,
    meta: {
      status?: string;
      fps?: number;
      duration?: number;
      hooks?: Hook[];
      savedHooks?: Hook[];
      sourceFacecamBox?: import('../types/clipper').FacecamBox | null;
      replacedClipId?: string | null;
      history?: {
        undo_stack?: HistorySnapshot[];
        redo_stack?: HistorySnapshot[];
      } | null;
      clip?: {
        duration?: number;
        start?: number;
        end?: number;
        theme?: string;
        transcript_quote?: string;
      };
    } = {}
  ): HydratedClipBundle {
    const safeFolder = encodeURIComponent(folderName);
    const safeClip = encodeURIComponent(clipId);
    const fallbackAssetUrl = `${this.apiBase}/assets/clips/${safeFolder}/${safeClip}/video.mp4`;

    const styleSettings = SubtitleStyleCoordinator.merge(
      { ...DEFAULT_SUBTITLE_STYLES },
      session?.style_settings ?? {}
    );

    const transcript = Array.isArray(session?.transcript)
      ? session.transcript
      : [];
    const cropMap = Array.isArray(session?.crop_map) ? session.crop_map : [];
    const rawTracks = Array.isArray(session?.timeline)
      ? session.timeline
      : null;
    const timelineTracks = normalizeTimelineTracks(rawTracks);
    const assetUrl = session?.asset_url
      ? session.asset_url.startsWith('http')
        ? session.asset_url
        : `${this.apiBase}${session.asset_url}`
      : fallbackAssetUrl;

    const clipMeta = meta.clip;
    const duration = meta.duration ?? clipMeta?.duration ?? 0;

    return {
      folderName: session?.folder_name || folderName,
      clipId: session?.clip_id || clipId,
      status: meta.status,
      transcript,
      styleSettings,
      sourceFacecamBox: meta.sourceFacecamBox ?? null,
      cropMap,
      timelineTracks,
      thumbnailConfig: session?.cover_config ?? null,
      coverUrl: session?.cover_url ?? null,
      history: session?.history ?? meta.history ?? null,
      videoFps: meta.fps || 30,
      videoDuration: duration,
      assetUrl,
      hooks: meta.hooks || [],
      savedHooks: meta.savedHooks || [],
      replacedClipId: meta.replacedClipId ?? null,
      activeHook: clipMeta?.theme
        ? {
            theme: clipMeta.theme,
            start: clipMeta.start || 0,
            end: clipMeta.end || duration || 0,
            duration,
            transcript_quote: clipMeta.transcript_quote || ''
          }
        : undefined
    };
  }

  public async loadReadyClip(
    folderName: string,
    clipId: string,
    whisperModel: string = 'medium',
    transcriptionEngine?: TranscriptionEngineId
  ): Promise<HydratedClipBundle> {
    this.stopPolling();
    const res = await this.executeFetch<{
      job_id?: string;
      status?: string;
      fps?: number;
      clip?: {
        duration?: number;
        start?: number;
        end?: number;
        theme?: string;
        transcript_quote?: string;
      };
      hooks?: Hook[];
      saved_hooks?: Hook[];
      source_facecam_box?: import('../types/clipper').FacecamBox | null;
      history?: {
        undo_stack?: HistorySnapshot[];
        redo_stack?: HistorySnapshot[];
      } | null;
      session?: ClipSessionData;
    }>(`${this.apiBase}/api/load-ready-clip`, {
      method: 'POST',
      body: {
        folder_name: folderName,
        clip_id: clipId,
        whisper_model: whisperModel,
        ...(transcriptionEngine
          ? { transcription_engine: transcriptionEngine }
          : {})
      }
    });

    if (res?.job_id) {
      this.activeJobId = res.job_id;
    }

    return this.hydrateBundleFromSession(folderName, clipId, res?.session, {
      status: res?.status,
      fps: res?.fps,
      duration: res?.clip?.duration,
      hooks: res?.hooks,
      savedHooks: res?.saved_hooks,
      sourceFacecamBox: res?.source_facecam_box ?? null,
      history: res?.history,
      clip: res?.clip
    });
  }
}
