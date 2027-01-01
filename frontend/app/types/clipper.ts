import type {
  AnimationType,
  FacecamBox,
  FacecamMode,
  FacecamPosition,
  GameplayMode,
  ImageCropRect,
  VideoLayoutMode
} from '@yonru/remotion';
export type {
  AnimationType,
  FacecamBox,
  FacecamMode,
  FacecamPosition,
  GameplayMode,
  ImageCropRect,
  VideoLayoutMode
};

export type FacecamAspectPreset = 'free' | 'pane' | '16:9' | '4:3' | '1:1';
export type FacecamSaveScope = 'source' | 'clip';
export type FacecamCornerHandle = 'nw' | 'ne' | 'sw' | 'se';
export type FacecamEdgeHandle = 'n' | 's' | 'e' | 'w';
export type FacecamResizeHandle = FacecamCornerHandle | FacecamEdgeHandle;
export type FacecamDragMode = 'move' | FacecamResizeHandle;

export interface FacecamHandleResizeParams {
  startBox: FacecamBox;
  handle: FacecamResizeHandle;
  dx: number;
  dy: number;
  sourceWidth?: number;
  sourceHeight?: number;
  lockedPixelAspect?: number | null;
}

export interface FacecamPaneCropGuide {
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
}

export type ContentMode = 'podcast' | 'gaming';
export type HookIntentPreset =
  | 'auto'
  | 'humor'
  | 'educational'
  | 'storytelling'
  | 'debate'
  | 'gaming_all'
  | 'gaming_clutch'
  | 'gaming_funny'
  | 'gaming_rage';
export type HookExtractionMode = 'preset' | 'custom';

export interface Hook {
  id?: string;
  _id?: string;
  theme: string;
  title?: string;
  start: number;
  end: number;
  duration?: number;
  transcript_quote?: string;
  originalStart?: number;
  originalEnd?: number;
  thumbnail_url?: string;
  virality_score?: number;
  virality_reason?: string;
  signal_badges?: string[];
  score?: number;
  saved?: boolean;
}

export interface LastAccessedClip {
  folder: string;
  clip_id: string;
  title?: string;
  theme?: string;
  video_title?: string;
  thumbnail_url?: string;
  poster_url?: string;
}

export type CommandPaletteCategory =
  'navigation' | 'settings' | 'prompts' | 'videos' | 'clips';

export interface CommandPaletteItem {
  id: string;
  title: string;
  subtitle?: string;
  category: CommandPaletteCategory;
  subcategory?: string;
  groupLabel?: string;
  icon: string;
  badge?: string;
  actionLabel?: string;
  keywords?: string[];
  handler: () => void | Promise<void>;
}

export interface CommandPaletteSubGroup {
  key: string;
  label: string;
  items: CommandPaletteItem[];
}

export interface CommandPaletteGroup {
  key: string;
  category: CommandPaletteCategory;
  label: string;
  items: CommandPaletteItem[];
  subgroups?: CommandPaletteSubGroup[];
}

export type CachedSortValue =
  | 'date:desc'
  | 'date:asc'
  | 'analyzed:desc'
  | 'title:asc'
  | 'title:desc'
  | 'duration:desc'
  | 'duration:asc';

export interface CachedVideo {
  video_id: string;
  title: string;
  duration: number;
  folder_name: string;
  channel?: string;
  added_at?: number;
  last_analyzed_at?: number | null;
  has_hooks?: boolean;
  mtime?: number;
  has_heatmap?: boolean;
  has_local_video?: boolean;
  content_mode?: ContentMode;
  facecam_box?: FacecamBox | null;
  fps?: number;
  asset_url?: string;
  thumbnail?: string;
  thumbnail_url?: string;
}

export interface StreamPreviewInfo {
  video_id: string;
  mode: 'dash' | 'muxed';
  video_url: string;
  audio_url: string | null;
  video_mime?: string;
  audio_mime?: string | null;
  width?: number | null;
  height?: number | null;
  duration?: number | null;
}

export interface ThumbnailTextOverlay {
  id: string;
  text: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: string | number;
  color: string;
  opacity?: number;
  lineHeight?: number;
  letterSpacing?: number;
  align?: 'left' | 'center' | 'right';
  x: number;
  y: number;
  rotation?: number;
  textTransform?: string;
  showStroke?: boolean;
  strokeColor?: string;
  strokeWidth?: number;
  shadowBlur?: number;
  shadowColor?: string;
  shadowOpacity?: number;
  shadowOffsetX?: number;
  shadowOffsetY?: number;
  showBackground?: boolean;
  backgroundColor?: string;
  backgroundOpacity?: number;
  backgroundPadding?: number;
}

export type TimelineTrackType = 'video' | 'audio' | 'text' | 'image';

export type TimelineGestureSource = 'canvas' | 'timeline' | 'inspector';

export interface TimelineTrackRevisions {
  video: number;
  image: number;
  audio: number;
  text: number;
}

export interface TimelineTrackItem {
  id: string;
  assetId?: string;
  name?: string;
  start: number;
  mediaStart?: number;
  duration: number;
  content?: string;
  font?: string;
  fontSize?: number;
  fontWeight?: string | number;
  textTransform?: string;
  align?: 'left' | 'center' | 'right';
  color?: string;
  opacity?: number;
  strokeColor?: string;
  strokeWidth?: number;
  showStroke?: boolean;
  showBackground?: boolean;
  backgroundColor?: string;
  backgroundOpacity?: number;
  backgroundPadding?: number;
  letterSpacing?: number;
  wordSpacing?: number;
  lineHeight?: number;
  shadowBlur?: number;
  shadowColor?: string;
  shadowOpacity?: number;
  shadowOffsetX?: number;
  shadowOffsetY?: number;
  linkToGlobal?: boolean;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  rotation?: number;
  naturalWidth?: number;
  naturalHeight?: number;
  crop?: ImageCropRect;
  src?: string | ArrayBuffer | null;
  type?: TimelineTrackType;
  volume?: number;
}

export interface TimelineTrack {
  id: string;
  name: string;
  type: TimelineTrackType;
  items: TimelineTrackItem[];
  muted?: boolean;
  hidden?: boolean;
}

export interface TranscriptWord {
  text: string;
  start: number;
  mediaStart?: number;
  duration: number;
  end?: number;
  rawText?: string;
  isMasked?: boolean;
}

export interface TranscriptSegment {
  id?: string;
  text: string;
  start: number;
  mediaStart?: number;
  duration: number;
  words?: TranscriptWord[];
  rawText?: string;
}

export interface DeepAuditResult {
  riskLevel: string;
  violations: string[];
  suggestions: string;
}

export interface PromptFolder {
  id: string;
  name: string;
}

export interface PromptPreset {
  id: HookIntentPreset;
  name: string;
  description: string;
  icon: string;
  prompt: string;
  content_mode?: ContentMode;
  isPreset: true;
}

export interface PromptTemplate {
  id: string;
  name: string;
  description: string;
  prompt?: string;
  numHooks?: number;
  autoHooks?: boolean;
  folderId?: string;
}

export interface PromptCatalogPayload {
  presets: PromptPreset[];
  folders: PromptFolder[];
  prompts: PromptTemplate[];
}

export interface HistorySnapshot {
  tracks: TimelineTrack[];
  transcript: TranscriptSegment[];
  selectedId: string | null;
}

export interface CropMapPoint {
  time: number;
  x: number;
  mode?: 'single' | 'split';
  top_x?: number;
  bottom_x?: number;
}

export type SplitFramingTarget = 'both' | 'top' | 'bottom';

export type SplitFramingHalf = 'top' | 'bottom';

export interface SplitFramingSnapshot {
  splitZoomTop: number;
  splitZoomBottom: number;
  splitOffsetXTop: number;
  splitOffsetYTop: number;
  splitOffsetXBottom: number;
  splitOffsetYBottom: number;
}

export interface SplitFramingHudPosition {
  x: number;
  y: number;
  width: number;
}

export type GamingFramingView = 'layout' | 'facecam';

export type GamingFramingDrawer = 'position' | 'backdrop' | null;

export type SafeZonePlatform = 'none' | 'tiktok' | 'reels' | 'shorts';

export type LandscapeBackgroundMode = 'black' | 'blur';

export interface GamingFramingSnapshot {
  gamingSplitRatio: number;
  facecamPosition: FacecamPosition;
  facecamMode: FacecamMode;
  gameplayMode: GameplayMode;
  gameplayPanX: number;
  facecamVerticalY: number | null;
  gameplayVerticalY: number | null;
  landscapeBackground: LandscapeBackgroundMode;
  landscapeBlurRadius: number;
  landscapeDarkness: number;
  facecamBox: FacecamBox | null;
  initialDraftBox: FacecamBox;
}

export interface SubtitleStyleSettings {
  videoLayout?: VideoLayoutMode;
  gamingSplitRatio?: number;
  facecamPosition?: FacecamPosition;
  facecamMode?: FacecamMode;
  gameplayMode?: GameplayMode;
  gameplayPanX?: number;
  facecamVerticalY?: number | null;
  gameplayVerticalY?: number | null;
  facecamBox?: FacecamBox | null;
  landscapeBackground?: 'black' | 'blur';
  landscapeBlurRadius?: number;
  landscapeDarkness?: number;
  subtitlePosition?: string;
  subtitleOffset?: number;
  subtitleSyncOffset?: number;
  autoAdaptiveSubtitles?: boolean;
  font?: string;
  fontSize?: number;
  cropMode?: string;
  cropPercentX?: number;
  cropPercentXTop?: number;
  cropPercentXBottom?: number;
  splitZoomTop?: number;
  splitZoomBottom?: number;
  splitOffsetXTop?: number;
  splitOffsetYTop?: number;
  splitOffsetXBottom?: number;
  splitOffsetYBottom?: number;

  subtitleMode?: 'word' | '3_words' | '4_words';
  subtitleAnimation?: string;
  subtitleHighlightMode?: string;
  subtitleHighlightColor?: string;
  subtitleTextColor?: string;
  subtitleStrokeColor?: string;
  subtitleStrokeWidth?: number;
  subtitleFontWeight?: number;
  subtitleTextTransform?: string;
  subtitleBackground?: string;
  subtitleBackgroundOpacity?: number;
  subtitleWordSpacing?: number;
  subtitlePreset?: string;
  subtitlesEnabled?: boolean;
}

export type TranscriptionEngineId = 'faster-whisper' | 'tinyasr';

export interface TranscriptionEngineOption {
  id: TranscriptionEngineId;
  name: string;
  shortLabel: string;
  summary: string;
  desc: string;
}

export interface TinyASRCachePack {
  file: string;
  label: string;
  kind: 'runtime' | 'language';
  size_bytes: number;
}

export interface TinyASRCacheStatus {
  cache_dir: string;
  revision: string;
  packs: TinyASRCachePack[];
  pack_count: number;
  total_size_bytes: number;
}

export type WhisperModelId = 'medium' | 'large-v3';

export interface WhisperModelOption {
  id: WhisperModelId;
  name: string;
  speed: string;
  acc: string;
  desc: string;
  estimatedSizeLabel: string;
}

export interface WhisperModelCacheEntry {
  model_id: WhisperModelId;
  repo_id: string;
  downloaded: boolean;
  size_bytes: number;
  estimated_size_bytes: number;
}

export type WhisperDownloadStatus =
  'idle' | 'downloading' | 'activating' | 'completed' | 'cancelled' | 'error';

export interface WhisperModelDownloadState {
  status: WhisperDownloadStatus;
  model_id: WhisperModelId | null;
  downloaded_bytes: number;
  total_bytes: number;
  percent: number;
  current_file: string | null;
  error: string | null;
  updated_at?: number;
}

export interface WhisperModelsStatus {
  models: Record<WhisperModelId, WhisperModelCacheEntry>;
  active_download: WhisperModelDownloadState;
}

export interface HardwareModelCapacity {
  status: 'optimal' | 'supported' | 'heavy';
  warning?: string | null;
}

export interface HardwareModelEstimate {
  estimated_seconds: number;
  display_text: string;
}

export interface HardwareIntentTier {
  model: WhisperModelId;
  label: string;
  tag: string;
  estimated_seconds: number;
  display_time: string;
  desc: string;
}

export interface HardwareTopIntents {
  fastest: HardwareIntentTier;
  balanced: HardwareIntentTier;
  accurate: HardwareIntentTier;
}

export interface HardwareProfile {
  cpu: {
    brand: string;
    arch: string;
    cores: number;
    os: string;
  };
  memory: {
    total_gb: number;
  };
  gpu: {
    type: 'apple_silicon' | 'cuda' | 'cpu';
    name: string;
    vram_gb?: number | null;
    compute_cap?: number | null;
    cuda_available?: boolean;
    cuda_unavailable_reason?: string | null;
  };
  recommended_option?: 'tinyasr' | WhisperModelId;
  recommended_model: WhisperModelId;
  recommendation_reason: string;
  recommended_engine?: TranscriptionEngineId;
  engine_recommendation_reason?: string;
  engine_estimates?: Partial<
    Record<TranscriptionEngineId, HardwareModelEstimate>
  >;
  top_intents?: HardwareTopIntents;
  model_estimates?: Record<WhisperModelId, HardwareModelEstimate>;
  model_capacities: Record<WhisperModelId, HardwareModelCapacity>;
}

export interface ReadyClip {
  folder_name: string;
  clip_id: string;
  title?: string;
  channel?: string | null;
  duration?: number;
  mtime?: number;
  created_at?: string;
  video_id?: string;
  theme?: string;
  start_time?: number;
  end_time?: number;
  asset_url?: string;
  thumbnail_url?: string;
  cover_url?: string;
  poster_url?: string;
}

export interface ThumbnailConfig {
  enabled?: boolean;
  duration?: number;
  screenshotTime?: number;
  textOverlays?: ThumbnailTextOverlay[];
  xOffset?: number;
  backgroundDim?: number;
  backgroundBlur?: number;
}

export type CoverTextOverlay = ThumbnailTextOverlay;
export type CoverConfig = ThumbnailConfig;

export interface ClipSessionHistoryPayload {
  undo_stack?: HistorySnapshot[];
  redo_stack?: HistorySnapshot[];
}

export interface ClipSessionData {
  folder_name: string;
  clip_id: string;
  transcript: TranscriptSegment[];
  style_settings: Partial<SubtitleStyleSettings>;
  timeline: TimelineTrack[];
  history: ClipSessionHistoryPayload;
  cover_config: CoverConfig | null;
  crop_map: CropMapPoint[] | null;
  asset_url: string | null;
  thumbnail_url: string | null;
  cover_url: string | null;
}

export interface ClipSessionPatch {
  transcript?: TranscriptSegment[];
  style_settings?: Partial<SubtitleStyleSettings>;
  timeline?: TimelineTrack[];
  history?: ClipSessionHistoryPayload;
  cover_config?: CoverConfig;
  crop_map?: CropMapPoint[];
}

export interface ClipSessionAck {
  status: string;
  folder_name: string;
  clip_id: string;
}

export type PipelineErrorOrigin =
  'provider' | 'config' | 'network' | 'output' | 'pipeline' | 'youtube';

export type PipelineErrorCode =
  | 'high_demand'
  | 'quota_exceeded'
  | 'provider_error'
  | 'model_unavailable'
  | 'missing_api_key'
  | 'auth_error'
  | 'network_error'
  | 'invalid_response'
  | 'no_hooks_found'
  | 'no_transcript'
  | 'pipeline_error'
  | 'youtube_forbidden'
  | 'youtube_auth_required'
  | 'youtube_unavailable'
  | 'youtube_download_error';

export interface PipelineErrorDetail {
  origin: PipelineErrorOrigin;
  code: PipelineErrorCode;
  title: string;
  message: string;
  hint: string;
  model?: string | null;
  raw_error?: string | null;
  retryable?: boolean;
}

export type GeminiKeyValidationStatus =
  'idle' | 'valid' | 'invalid' | 'unavailable' | 'testing';

export type GeminiKeyTestResultStatus = Exclude<
  GeminiKeyValidationStatus,
  'testing'
>;

export interface CachedAnalysisOptions {
  contentMode?: ContentMode;
  extractionMode?: HookExtractionMode;
  presetId?: HookIntentPreset;
  promptFile?: string;
  focusTopic?: string;
  minDuration?: number;
  maxDuration?: number;
  autoHooks?: boolean;
}

export interface LastAnalysisRequest {
  type: 'url' | 'cached';
  force: boolean;
  url?: string;
  videoId?: string;
  options?: CachedAnalysisOptions;
}

export type PipelineStageStatus = 'pending' | 'active' | 'completed' | 'error';

export interface PipelineRetryTriggerTelemetry {
  attempt: number;
  code: string;
  summary: string;
  status_code?: number | null;
}

export interface PipelineRetryTrigger {
  attempt: number;
  code: string;
  summary: string;
  statusCode?: number | null;
}

export interface PipelineStageTelemetry {
  id: string;
  label: string;
  status: PipelineStageStatus;
  percent: number;
  eta_seconds?: number | null;
  estimated_seconds?: number | null;
  is_estimated?: boolean;
  parallel_group?: string | null;
  detail?: string | null;
  attempt?: number;
  max_attempts?: number;
  retry_triggers?: PipelineRetryTriggerTelemetry[];
  retry_delay_seconds?: number | null;
  retry_timeout_capped?: boolean;
  thinking_level_stepped_down?: boolean;
  completed_items?: number;
  total_items?: number;
  started_at?: number | null;
  completed_at?: number | null;
  duration_seconds?: number | null;
}

export interface PipelineStepperStage {
  id: string;
  name: string;
  description: string;
  icon: string;
  state: PipelineStageStatus;
  percent?: number;
  etaSeconds?: number | null;
  estimatedSeconds?: number | null;
  isEstimated?: boolean;
  parallelGroup?: string | null;
  detail?: string | null;
  attempt?: number;
  maxAttempts?: number;
  retryTriggers?: PipelineRetryTrigger[];
  retryDelaySeconds?: number | null;
  retryTimeoutCapped?: boolean;
  thinkingLevelSteppedDown?: boolean;
  completedItems?: number;
  totalItems?: number;
  startedAt?: number | null;
  completedAt?: number | null;
  durationSeconds?: number | null;
}

export interface DownloadProgressTelemetry {
  etaSeconds?: number | null;
  fromCache?: boolean | null;
}

export interface JobApiResponse {
  job_id?: string;
  status: string;
  folder_name?: string;
  fps?: number;
  source_facecam_box?: FacecamBox | null;
  error?: string;
  error_detail?: PipelineErrorDetail | null;
  download_percent?: number;
  fetch_eta_seconds?: number | null;
  fetch_from_cache?: boolean | null;
  pipeline_started_at?: number | null;
  stages?: PipelineStageTelemetry[];
  video?: {
    video_id?: string | null;
    title?: string;
    channel?: string | null;
    duration?: number;
    thumbnail_url?: string | null;
    fps?: number;
    has_heatmap?: boolean;
    has_local_video?: boolean;
    content_mode?: ContentMode;
    facecam_box?: FacecamBox | null;
    asset_url?: string | null;
    folder_name?: string;
  };
  clip?: {
    asset_url?: string;
    duration?: number;
    transcript?: TranscriptSegment[];
    theme?: string;
    start?: number;
    end?: number;
    transcript_quote?: string;
  };
  hooks?: Hook[];
  saved_hooks?: Hook[];
  replaced_clip_id?: string | null;
  thumbnail_upgrade_pending?: boolean;
  history?: {
    undo_stack?: HistorySnapshot[];
    redo_stack?: HistorySnapshot[];
  };
}

export type DefaultThumbnailStyle = Partial<ThumbnailTextOverlay> & {
  thumbnailDuration?: number;
};

export type DefaultCoverStyle = DefaultThumbnailStyle;

export type CoverPanelTab = 'cover' | 'styling';

export interface AudioLibraryItem {
  id: string;
  name: string;
  filename: string;
  url: string;
  src: string;
  duration: number;
  size: number;
  sha256?: string;
  created_at?: number;
  updated_at?: number;
}

export interface AudioLibraryUploadResult {
  status: 'created' | 'duplicate' | 'existing' | 'replaced';
  item: AudioLibraryItem;
}

export interface DuplicateAudioPrompt {
  file: File;
  duration: number;
  existingItem: AudioLibraryItem;
}

export interface ImageLibraryItem {
  id: string;
  name: string;
  filename: string;
  url: string;
  src: string;
  width: number;
  height: number;
  mime_type?: string;
  size: number;
  sha256?: string;
  created_at?: number;
  updated_at?: number;
}

export interface ImageLibraryUploadResult {
  status: 'created' | 'duplicate' | 'existing' | 'replaced';
  item: ImageLibraryItem;
}

export interface DuplicateImagePrompt {
  file: File;
  existingItem: ImageLibraryItem;
}

export interface AnchorRect {
  top: number;
  left: number;
  bottom: number;
  right: number;
  width: number;
  height: number;
}

export type HookDiscoveryProviderId = 'gemini';

export type HookDiscoveryBillingAccess = 'free_and_paid' | 'paid_only';

export type HookDiscoveryExplicitThinkingLevel =
  'minimal' | 'low' | 'medium' | 'high';

export type HookDiscoveryThinkingLevel =
  'auto' | HookDiscoveryExplicitThinkingLevel;

export interface HookDiscoveryThinkingLevelOption {
  id: HookDiscoveryThinkingLevel;
  label: string;
  hint: string;
}

export type HookDiscoveryModelId =
  | 'gemini-3.5-flash-lite'
  | 'gemini-3.6-flash'
  | 'gemini-3.8-flash'
  | 'gemini-helium'
  | 'gemini-4-hydrogen'
  | 'gemini-4-carbon'
  | 'gemini-4-neon';

export interface HookDiscoveryModelOption {
  id: HookDiscoveryModelId;
  provider: HookDiscoveryProviderId;
  providerLabel: string;
  name: string;
  shortLabel: string;
  tier: string;
  billingAccess: HookDiscoveryBillingAccess;
  capabilityNote: string;
  speedNote: string;
  desc: string;
  supportedThinkingLevels: readonly HookDiscoveryExplicitThinkingLevel[];
}

export interface HookDiscoveryModelGroup {
  billingAccess: HookDiscoveryBillingAccess;
  label: string;
  options: readonly HookDiscoveryModelOption[];
}

export interface HydratedClipSessionRef {
  folderName: string;
  clipId: string;
  jobId: string | null;
}

export interface ClipSessionActivationTarget {
  jobId?: string | null;
  folderName?: string | null;
  clipId?: string | null;
}

export interface QuickEndTargetOption {
  enabled: boolean;
  targetDuration: number | null;
  displayTargetEnd: number | null;
  tooltip: string;
}

export interface QuickEndTargetsResult {
  toNext: QuickEndTargetOption;
  toEnd: QuickEndTargetOption;
}

export interface HookBoundsPersistencePayload {
  previousStart: number;
  previousEnd: number;
  start: number;
  end: number;
  originalStart: number;
  originalEnd: number;
  hookId?: string;
}

export interface HookExtractOptions {
  replaceClipId?: string | null;
  hookBoundsUpdate?: HookBoundsPersistencePayload | null;
}

export interface QuickEndTargetParams {
  item: Pick<TimelineTrackItem, 'id' | 'start' | 'duration' | 'mediaStart'>;
  track?: Pick<TimelineTrack, 'items'> | null;
  isAudio: boolean;
  timelineDuration: number;
  coverOffsetSec: number;
  sourceDuration?: number | null;
}
