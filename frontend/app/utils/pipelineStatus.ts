import type { Ref } from 'vue';
import type {
  PipelineStageTelemetry,
  TranscriptionEngineId
} from '../types/clipper';
import {
  DEFAULT_TRANSCRIPTION_ENGINE,
  isTinyASREngine,
  TINYASR_BADGE_LABEL
} from './transcriptionEngines';

export const ANALYSIS_ACTIVE_STATUSES: readonly string[] = [
  'queued',
  'checking_transcript',
  'downloading_video',
  'downloading_ai_models',
  'transcribing',
  'generating_hooks',
  'extracting_previews'
];

export const CLIP_PREP_STATUSES: readonly string[] = [
  'fetching',
  'cutting',
  'extracting_video'
];

export const PIPELINE_PROCESSING_STATUSES: readonly string[] = [
  ...ANALYSIS_ACTIVE_STATUSES,
  ...CLIP_PREP_STATUSES
];

export function isAnalysisStatus(status: string): boolean {
  return ANALYSIS_ACTIVE_STATUSES.includes(status);
}

export function isProcessingStatus(status: string): boolean {
  return PIPELINE_PROCESSING_STATUSES.includes(status);
}

export function formatPipelineStatusLabel(
  status: string,
  whisperModel = 'medium',
  transcriptionEngine: TranscriptionEngineId = DEFAULT_TRANSCRIPTION_ENGINE
): string {
  const transcribingLabel = isTinyASREngine(transcriptionEngine)
    ? `TRANSCRIBING WITH ${TINYASR_BADGE_LABEL}...`
    : `TRANSCRIBING WITH WHISPER (${(whisperModel || 'medium').toUpperCase()})...`;
  const map: Record<string, string> = {
    queued: 'STARTING PIPELINE...',
    checking_transcript: 'VERIFYING TRANSCRIPT ACCESSIBILITY...',
    downloading_video: 'CHECKING STREAM FORMATS...',
    downloading_ai_models: 'FETCHING AI MODELS (FIRST RUN)...',
    transcribing: transcribingLabel,
    generating_hooks: 'GEMINI AI ANALYZING...',
    extracting_previews: 'EXTRACTING HOOK THUMBNAILS...',
    fetching: 'FETCHING 1080p CLIP...',
    cutting: 'CUTTING SEGMENT...',
    extracting_video: 'EXTRACTING VIDEO FRAME...'
  };
  return map[status] || 'PROCESSING...';
}

export function resolveSourceThumbnailUrl(
  rawUrl?: string | null,
  apiBase = ''
): string | null {
  if (!rawUrl) return null;
  if (/^https?:\/\//i.test(rawUrl)) return rawUrl;
  return `${apiBase}${rawUrl}`;
}

export interface PipelineTelemetryRefs {
  videoTitle: Ref<string>;
  videoChannel: Ref<string>;
  videoDuration: Ref<number>;
  videoThumbnailUrl: Ref<string | null>;
  pipelineStages: Ref<PipelineStageTelemetry[]>;
  pipelineStartedAt: Ref<number | null>;
}

export function resetPipelineTelemetryRefs(refs: PipelineTelemetryRefs): void {
  refs.videoTitle.value = '';
  refs.videoChannel.value = '';
  refs.videoDuration.value = 0;
  refs.videoThumbnailUrl.value = null;
  refs.pipelineStages.value = [];
  refs.pipelineStartedAt.value = null;
}
