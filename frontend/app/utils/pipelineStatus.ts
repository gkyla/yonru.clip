import type { Ref } from 'vue';
import type { PipelineStageTelemetry } from '../types/clipper';

export const ANALYSIS_ACTIVE_STATUSES: readonly string[] = [
  'queued',
  'checking_transcript',
  'downloading_video',
  'downloading_ai_models',
  'transcribing',
  'generating_hooks',
  'extracting_previews'
];

export const PIPELINE_PROCESSING_STATUSES: readonly string[] = [
  ...ANALYSIS_ACTIVE_STATUSES,
  'cutting',
  'extracting_video'
];

export function isAnalysisStatus(status: string): boolean {
  return ANALYSIS_ACTIVE_STATUSES.includes(status);
}

export function isProcessingStatus(status: string): boolean {
  return PIPELINE_PROCESSING_STATUSES.includes(status);
}

export function formatPipelineStatusLabel(
  status: string,
  whisperModel = 'base',
  options?: { previewMode?: boolean }
): string {
  const downloadingLabel = options?.previewMode
    ? 'DOWNLOADING 360p PREVIEW...'
    : 'DOWNLOADING 1080p VIDEO...';
  const map: Record<string, string> = {
    queued: 'STARTING PIPELINE...',
    checking_transcript: 'VERIFYING TRANSCRIPT ACCESSIBILITY...',
    downloading_video: downloadingLabel,
    downloading_ai_models: 'FETCHING AI MODELS (FIRST RUN)...',
    transcribing: `TRANSCRIBING WITH WHISPER (${(whisperModel || 'base').toUpperCase()})...`,
    generating_hooks: 'GEMINI AI ANALYZING...',
    extracting_previews: 'EXTRACTING HOOK THUMBNAILS...',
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
