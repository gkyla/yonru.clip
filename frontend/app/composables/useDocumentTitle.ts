// Lightweight global composable that keeps the browser tab title in sync with
// render, clip preparation, and home analysis status via shared useState keys.
import { computed, getCurrentScope, onScopeDispose, ref, watch } from 'vue';
import { useHead, useRoute, useState } from '#imports';
import {
  ANALYSIS_ACTIVE_STATUSES,
  CLIP_PREP_STATUSES,
  isProcessingStatus
} from '../utils/pipelineStatus';

type ActiveWorkflow = 'clip' | 'analysis' | null;

const BASE_TITLE = 'Yonru';

function formatTitle(status: string): string {
  return `${BASE_TITLE} | ${status}`;
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.max(0, Math.min(100, value)));
}

function formatRenderStatus(
  stage: string,
  progress: number,
  frame: number
): string {
  if (stage === 'encoding') {
    return 'Encoding...';
  }
  if (stage === 'rendering') {
    const percent = clampPercent(progress);
    if (frame <= 0 || percent <= 0) {
      return 'Preparing Render...';
    }
    return `Rendering ${percent}%`;
  }
  return 'Bundling...';
}

function formatJobStatus(status: string, downloadPercent: number): string {
  switch (status) {
    case 'fetching': {
      const percent = clampPercent(downloadPercent);
      return percent > 0 ? `Fetching ${percent}%` : 'Fetching...';
    }
    case 'cutting':
      return 'Cutting Clip...';
    case 'extracting_video':
      return 'Extracting Frame...';
    case 'queued':
    case 'checking_transcript':
      return 'Starting Analysis...';
    case 'downloading_video':
      return 'Downloading...';
    case 'downloading_ai_models':
      return 'Loading Models...';
    case 'transcribing':
      return 'Transcribing...';
    case 'generating_hooks':
      return 'Analyzing Hooks...';
    case 'extracting_previews':
      return 'Loading Previews...';
    default:
      return '';
  }
}

function resolveWorkflow(
  status: string,
  currentWorkflow: ActiveWorkflow,
  routePath: string
): ActiveWorkflow {
  if (CLIP_PREP_STATUSES.includes(status)) {
    return 'clip';
  }
  if (status === 'transcribing') {
    return (
      currentWorkflow ?? (routePath.startsWith('/editor') ? 'clip' : 'analysis')
    );
  }
  if (ANALYSIS_ACTIVE_STATUSES.includes(status)) {
    return 'analysis';
  }
  return null;
}

export function useDocumentTitle() {
  const route = useRoute();
  const renderStatus = useState<string>('renderStatus', () => 'idle');
  const renderStage = useState<string>('renderStage', () => '');
  const renderProgress = useState<number>('renderProgress', () => 0);
  const renderFrame = useState<number>('renderFrame', () => 0);
  const jobStatus = useState<string>('jobStatus', () => 'idle');
  const downloadPercent = useState<number>('downloadPercent', () => 0);

  const backgroundReadyWorkflow = ref<ActiveWorkflow>(null);
  let activeWorkflow: ActiveWorkflow = resolveWorkflow(
    jobStatus.value,
    null,
    route.path || ''
  );

  watch(
    jobStatus,
    (nextStatus, prevStatus) => {
      const prevWorkflow = activeWorkflow;

      if (isProcessingStatus(nextStatus)) {
        backgroundReadyWorkflow.value = null;
        activeWorkflow = resolveWorkflow(
          nextStatus,
          prevWorkflow,
          route.path || ''
        );
        return;
      }

      if (
        nextStatus === 'ready' &&
        isProcessingStatus(prevStatus) &&
        typeof document !== 'undefined' &&
        document.hidden
      ) {
        const finishedWorkflow =
          prevWorkflow ?? resolveWorkflow(prevStatus, null, route.path || '');
        backgroundReadyWorkflow.value =
          finishedWorkflow === 'clip' ? 'clip' : 'analysis';
      }

      activeWorkflow = null;
    },
    { flush: 'sync' }
  );

  watch(
    renderStatus,
    nextStatus => {
      if (nextStatus === 'rendering') {
        backgroundReadyWorkflow.value = null;
      }
    },
    { flush: 'sync' }
  );

  if (typeof document !== 'undefined') {
    const handleVisibilityChange = () => {
      if (!document.hidden) {
        backgroundReadyWorkflow.value = null;
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    if (getCurrentScope()) {
      onScopeDispose(() => {
        document.removeEventListener(
          'visibilitychange',
          handleVisibilityChange
        );
      });
    }
  }

  const title = computed(() => {
    if (renderStatus.value === 'rendering') {
      return formatTitle(
        formatRenderStatus(
          renderStage.value,
          renderProgress.value,
          renderFrame.value
        )
      );
    }
    if (isProcessingStatus(jobStatus.value)) {
      const label = formatJobStatus(jobStatus.value, downloadPercent.value);
      return label ? formatTitle(label) : BASE_TITLE;
    }
    if (renderStatus.value === 'done') {
      return formatTitle('Render Finished!');
    }
    if (renderStatus.value === 'error') {
      return formatTitle('Render Failed');
    }
    if (backgroundReadyWorkflow.value) {
      return formatTitle(
        backgroundReadyWorkflow.value === 'clip'
          ? 'Clip Ready!'
          : 'Hooks Ready!'
      );
    }
    if (jobStatus.value === 'error') {
      return formatTitle('Failed');
    }
    return BASE_TITLE;
  });

  useHead({ title });

  return { title };
}
