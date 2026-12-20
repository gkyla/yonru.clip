import type {
  PipelineStageStatus,
  PipelineStepperStage
} from '../types/clipper';

export interface ResolvedRetryInfo {
  attempts: string[];
  waitNote: string | null;
  timeoutCapNote: string | null;
  thinkingStepDownNote: string | null;
}

export interface ResolvedStageTelemetry {
  id: string;
  name: string;
  description: string;
  icon: string;
  state: PipelineStageStatus;
  percent: number;
  displayPercent: number;
  etaSeconds: number | null;
  isEstimated: boolean;
  isOvertime: boolean;
  isParallelActive: boolean;
  retryBadge: string | null;
  retryInfo: ResolvedRetryInfo | null;
  statusText: string;
  timingLabel: string;
}

export interface PipelineOverallSummary {
  resolvedStages: ResolvedStageTelemetry[];
  overallPercent: number;
  overallEtaSeconds: number | null;
  isOverallEtaEstimated: boolean;
  isOvertime: boolean;
  elapsedSeconds: number | null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function formatCompactDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0s';
  const total = Math.round(seconds);
  if (total < 60) {
    return `${total}s`;
  }
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours}h ${String(mins).padStart(2, '0')}m`;
  }
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function formatClockDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function resolveStageTelemetry(
  stage: PipelineStepperStage,
  allStages: readonly PipelineStepperStage[],
  nowEpochSeconds: number
): ResolvedStageTelemetry {
  const isEstimated = Boolean(stage.isEstimated);
  const parallelGroup = stage.parallelGroup ?? null;
  const isParallelActive = Boolean(
    stage.state === 'active' &&
    parallelGroup &&
    allStages.filter(
      s => s.state === 'active' && (s.parallelGroup ?? null) === parallelGroup
    ).length > 1
  );

  const isAnalysisRetryActive =
    stage.id === 'analysis' &&
    stage.state === 'active' &&
    typeof stage.attempt === 'number' &&
    typeof stage.maxAttempts === 'number' &&
    stage.attempt > 1 &&
    stage.maxAttempts > 1;

  const retryBadge = isAnalysisRetryActive
    ? `Retry ${stage.attempt}/${stage.maxAttempts}`
    : null;

  const retryInfo: ResolvedRetryInfo | null = isAnalysisRetryActive
    ? {
        attempts: (stage.retryTriggers ?? [])
          .filter(
            trigger =>
              typeof trigger.attempt === 'number' &&
              trigger.attempt < (stage.attempt ?? 0) &&
              typeof trigger.summary === 'string' &&
              trigger.summary.trim().length > 0
          )
          .slice()
          .sort((a, b) => a.attempt - b.attempt)
          .slice(0, 2)
          .map(trigger => {
            const statusSuffix =
              typeof trigger.statusCode === 'number' &&
              Number.isFinite(trigger.statusCode)
                ? ` (${trigger.statusCode})`
                : '';
            return `Attempt ${trigger.attempt}: ${trigger.summary.trim()}${statusSuffix}`;
          }),
        waitNote:
          typeof stage.retryDelaySeconds === 'number' &&
          Number.isFinite(stage.retryDelaySeconds) &&
          stage.retryDelaySeconds > 0
            ? `Waiting ${formatCompactDuration(stage.retryDelaySeconds)} before next try`
            : null,
        timeoutCapNote: stage.retryTimeoutCapped
          ? `Capped at ${stage.maxAttempts} attempts after timeout`
          : null,
        thinkingStepDownNote: stage.thinkingLevelSteppedDown
          ? 'Thinking Level stepped down from Auto to Low'
          : null
      }
    : null;

  const rawDescription =
    stage.detail ||
    (stage.state === 'active' &&
    typeof stage.completedItems === 'number' &&
    typeof stage.totalItems === 'number'
      ? `Extracted ${stage.completedItems}/${stage.totalItems} thumbnails`
      : stage.description);

  if (stage.state === 'completed') {
    const doneSuffix =
      typeof stage.durationSeconds === 'number' &&
      Number.isFinite(stage.durationSeconds)
        ? ` ${formatCompactDuration(stage.durationSeconds)}`
        : '';
    return {
      id: stage.id,
      name: stage.name,
      description: rawDescription,
      icon: stage.icon,
      state: 'completed',
      percent: 100,
      displayPercent: 100,
      etaSeconds: 0,
      isEstimated,
      isOvertime: false,
      isParallelActive: false,
      retryBadge: null,
      retryInfo: null,
      statusText: `Done${doneSuffix}`,
      timingLabel: '100%'
    };
  }

  if (stage.state === 'error') {
    return {
      id: stage.id,
      name: stage.name,
      description: rawDescription,
      icon: stage.icon,
      state: 'error',
      percent: clamp(stage.percent ?? 0, 0, 100),
      displayPercent: Math.round(clamp(stage.percent ?? 0, 0, 100)),
      etaSeconds: null,
      isEstimated,
      isOvertime: false,
      isParallelActive: false,
      retryBadge: null,
      retryInfo: null,
      statusText: 'Failed',
      timingLabel: 'Failed'
    };
  }

  if (stage.state === 'pending') {
    return {
      id: stage.id,
      name: stage.name,
      description: rawDescription,
      icon: stage.icon,
      state: 'pending',
      percent: 0,
      displayPercent: 0,
      etaSeconds: null,
      isEstimated,
      isOvertime: false,
      isParallelActive: false,
      retryBadge: null,
      retryInfo: null,
      statusText: 'Waiting',
      timingLabel: 'Waiting'
    };
  }

  // Active stage
  const elapsed =
    typeof stage.startedAt === 'number' && Number.isFinite(stage.startedAt)
      ? Math.max(0, nowEpochSeconds - stage.startedAt)
      : 0;

  let resolvedPercent = clamp(stage.percent ?? 0, 0, 100);
  let resolvedEta: number | null =
    typeof stage.etaSeconds === 'number' && Number.isFinite(stage.etaSeconds)
      ? Math.max(0, stage.etaSeconds)
      : null;
  let isOvertime = false;

  if (isEstimated) {
    const est = Math.max(1, stage.estimatedSeconds ?? stage.etaSeconds ?? 15);
    const curvePercent =
      elapsed <= est
        ? (elapsed / est) * 88
        : 88 + 7 * (1 - Math.exp(-(elapsed - est) / Math.max(1, est * 0.8)));

    resolvedPercent = Math.min(95, Math.max(resolvedPercent, curvePercent));

    if (elapsed > est) {
      isOvertime = true;
      resolvedEta = null;
    } else {
      isOvertime = false;
      resolvedEta = Math.max(0, Math.ceil(est - elapsed));
    }
  } else {
    resolvedPercent = clamp(resolvedPercent, 0, 99.9);
  }

  let timingLabel = '--';
  let statusText = 'In progress';
  if (isOvertime) {
    const clock = formatClockDuration(elapsed);
    timingLabel = `In progress (${clock})`;
    statusText = timingLabel;
  } else if (resolvedEta !== null) {
    const prefix = isEstimated ? '~' : '';
    const formatted = formatCompactDuration(resolvedEta);
    timingLabel = `${prefix}${formatted}`;
    statusText = `${timingLabel} left`;
  }

  return {
    id: stage.id,
    name: stage.name,
    description: rawDescription,
    icon: stage.icon,
    state: 'active',
    percent: Number(resolvedPercent.toFixed(1)),
    displayPercent: Math.round(resolvedPercent),
    etaSeconds: resolvedEta,
    isEstimated,
    isOvertime,
    isParallelActive,
    retryBadge,
    retryInfo,
    statusText,
    timingLabel
  };
}

function getStageWeights(
  stages: readonly PipelineStepperStage[]
): Record<string, number> {
  const hasPreviewDownload = stages.some(s => s.id === 'preview_download');
  if (hasPreviewDownload) {
    return {
      ingestion: 10,
      preview_download: 35,
      analysis: 40,
      previews: 15
    };
  }
  if (stages.some(s => s.id === 'ingestion')) {
    return {
      ingestion: 15,
      analysis: 70,
      previews: 15
    };
  }
  if (stages.some(s => s.id === 'cache_lookup')) {
    return {
      cache_lookup: 10,
      analysis: 70,
      previews: 20
    };
  }
  return {};
}

export function resolvePipelineOverallSummary(
  stages: readonly PipelineStepperStage[],
  fallbackProgressPercent: number,
  pipelineStartedAtEpochSeconds: number | null,
  nowEpochSeconds: number
): PipelineOverallSummary {
  const resolvedStages = stages.map(s =>
    resolveStageTelemetry(s, stages, nowEpochSeconds)
  );

  const elapsedSeconds =
    typeof pipelineStartedAtEpochSeconds === 'number' &&
    Number.isFinite(pipelineStartedAtEpochSeconds)
      ? Math.max(0, Math.floor(nowEpochSeconds - pipelineStartedAtEpochSeconds))
      : null;

  let overallPercent = Math.round(clamp(fallbackProgressPercent, 0, 100));
  const hasTelemetryProgress = stages.some(
    s =>
      s.state === 'completed' &&
      (typeof s.percent === 'number' ||
        typeof s.durationSeconds === 'number' ||
        Boolean(s.isEstimated))
  )
    ? stages.some(
        s =>
          s.state === 'active' &&
          (typeof s.percent === 'number' || Boolean(s.isEstimated))
      ) || stages.every(s => s.state === 'completed')
    : stages.some(s => typeof s.percent === 'number' || Boolean(s.isEstimated));

  if (resolvedStages.length > 0 && hasTelemetryProgress) {
    const weightMap = getStageWeights(stages);
    let weightedSum = 0;
    let totalWeight = 0;
    for (const s of resolvedStages) {
      const weight = weightMap[s.id] ?? 100 / resolvedStages.length;
      weightedSum += weight * s.percent;
      totalWeight += weight;
    }
    const computedPct = totalWeight > 0 ? weightedSum / totalWeight : 0;
    const allCompleted = resolvedStages.every(s => s.state === 'completed');
    overallPercent = allCompleted
      ? 100
      : Math.min(99, Math.round(clamp(computedPct, 0, 99)));
  }

  const activeStages = resolvedStages.filter(s => s.state === 'active');
  const pendingStages = stages.filter(s => s.state === 'pending');

  const isOvertime = activeStages.some(s => s.isOvertime);
  let overallEtaSeconds: number | null = null;
  let isOverallEtaEstimated = false;

  if (!isOvertime) {
    const groupMax = new Map<string, number>();
    let totalEta = 0;
    let hasConcreteEta = false;

    for (const stage of activeStages) {
      const rawStage = stages.find(s => s.id === stage.id);
      const group = rawStage?.parallelGroup ?? null;
      if (stage.etaSeconds !== null) {
        hasConcreteEta = true;
        if (stage.isEstimated) {
          isOverallEtaEstimated = true;
        }
        if (group) {
          const prev = groupMax.get(group) ?? 0;
          if (stage.etaSeconds > prev) {
            groupMax.set(group, stage.etaSeconds);
          }
        } else {
          totalEta += stage.etaSeconds;
        }
      }
    }

    for (const groupEta of groupMax.values()) {
      totalEta += groupEta;
    }

    if (hasConcreteEta) {
      for (const pending of pendingStages) {
        if (
          typeof pending.estimatedSeconds === 'number' &&
          Number.isFinite(pending.estimatedSeconds) &&
          pending.estimatedSeconds > 0
        ) {
          totalEta += pending.estimatedSeconds;
          isOverallEtaEstimated = true;
        }
      }
      overallEtaSeconds = Math.max(0, Math.round(totalEta));
    }
  }

  return {
    resolvedStages,
    overallPercent,
    overallEtaSeconds,
    isOverallEtaEstimated,
    isOvertime,
    elapsedSeconds
  };
}
