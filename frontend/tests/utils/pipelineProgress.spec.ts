import { describe, it, expect } from 'vitest';
import type { PipelineStepperStage } from '../../app/types/clipper';
import {
  formatCompactDuration,
  formatClockDuration,
  resolveStageTelemetry,
  resolvePipelineOverallSummary
} from '../../app/utils/pipelineProgress';

describe('pipelineProgress telemetry helpers', () => {
  it('formats compact durations and clock durations predictably', () => {
    expect(formatCompactDuration(0)).toBe('0s');
    expect(formatCompactDuration(6.4)).toBe('6s');
    expect(formatCompactDuration(65)).toBe('1m 05s');
    expect(formatCompactDuration(3725)).toBe('1h 02m');

    expect(formatClockDuration(0)).toBe('00:00');
    expect(formatClockDuration(18)).toBe('00:18');
    expect(formatClockDuration(65)).toBe('01:05');
    expect(formatClockDuration(3725)).toBe('1:02:05');
  });

  it('caps estimated active stage at 95% and switches to calm In progress copy past estimate', () => {
    const analysisStage: PipelineStepperStage = {
      id: 'analysis',
      name: 'AI Analysis',
      description: 'Analyzing transcript',
      icon: 'ri:file-search-line',
      state: 'active',
      percent: 0,
      etaSeconds: 20,
      estimatedSeconds: 20,
      isEstimated: true,
      startedAt: 1000
    };

    const midway = resolveStageTelemetry(analysisStage, [analysisStage], 1010);
    expect(midway.percent).toBeGreaterThan(35);
    expect(midway.percent).toBeLessThan(89);
    expect(midway.etaSeconds).toBe(10);
    expect(midway.timingLabel).toBe('~10s');
    expect(midway.isOvertime).toBe(false);

    const farOvertime = resolveStageTelemetry(
      analysisStage,
      [analysisStage],
      1120
    );
    expect(farOvertime.percent).toBeLessThanOrEqual(95);
    expect(farOvertime.percent).toBeGreaterThan(90);
    expect(farOvertime.isOvertime).toBe(true);
    expect(farOvertime.timingLabel).toBe('In progress (02:00)');
    expect(farOvertime.timingLabel).not.toContain('Taking longer');
  });

  it('keeps real telemetry exact, formats Retry badge, Done duration, and Waiting state', () => {
    const previewStage: PipelineStepperStage = {
      id: 'preview_download',
      name: 'Fast Preview',
      description: 'Downloading 360p preview',
      icon: 'ri:download-cloud-2-line',
      state: 'active',
      percent: 64.5,
      etaSeconds: 7.2,
      isEstimated: false,
      parallelGroup: 'download_and_analyze',
      startedAt: 1000
    };
    const analysisStage: PipelineStepperStage = {
      id: 'analysis',
      name: 'AI Analysis',
      description: 'Retrying AI analysis (2/3)',
      icon: 'ri:file-search-line',
      state: 'active',
      percent: 40,
      etaSeconds: 12,
      estimatedSeconds: 20,
      isEstimated: true,
      parallelGroup: 'download_and_analyze',
      attempt: 2,
      maxAttempts: 3,
      startedAt: 1000
    };
    const ingestionDone: PipelineStepperStage = {
      id: 'ingestion',
      name: 'Ingestion',
      description: 'Verified',
      icon: 'ri:link-m',
      state: 'completed',
      percent: 100,
      etaSeconds: 0,
      durationSeconds: 3.4
    };
    const previewsPending: PipelineStepperStage = {
      id: 'previews',
      name: 'Visual Previews',
      description: 'Waiting',
      icon: 'ri:film-line',
      state: 'pending',
      percent: 0,
      etaSeconds: null
    };

    const allStages = [
      ingestionDone,
      previewStage,
      analysisStage,
      previewsPending
    ];
    const resolvedPreview = resolveStageTelemetry(
      previewStage,
      allStages,
      1005
    );
    const resolvedAnalysis = resolveStageTelemetry(
      analysisStage,
      allStages,
      1005
    );
    const resolvedDone = resolveStageTelemetry(ingestionDone, allStages, 1005);
    const resolvedPending = resolveStageTelemetry(
      previewsPending,
      allStages,
      1005
    );

    expect(resolvedPreview.displayPercent).toBe(65);
    expect(resolvedPreview.timingLabel).toBe('7s');
    expect(resolvedPreview.isParallelActive).toBe(true);

    expect(resolvedAnalysis.isParallelActive).toBe(true);
    expect(resolvedAnalysis.retryBadge).toBe('Retry 2/3');

    expect(resolvedDone.displayPercent).toBe(100);
    expect(resolvedDone.statusText).toBe('Done 3s');

    expect(resolvedPending.displayPercent).toBe(0);
    expect(resolvedPending.timingLabel).toBe('Waiting');
  });

  it('resolves AI Analysis retry trigger history and notes starting at attempt 2 only', () => {
    const attemptOneStage: PipelineStepperStage = {
      id: 'analysis',
      name: 'AI Analysis',
      description: 'Analyzing transcript for hooks',
      icon: 'ri:file-search-line',
      state: 'active',
      attempt: 1,
      maxAttempts: 3,
      retryTriggers: [
        {
          attempt: 1,
          code: 'high_demand',
          summary: 'Gemini is experiencing high demand',
          statusCode: 503
        }
      ],
      retryDelaySeconds: 2
    };
    const resolvedAttemptOne = resolveStageTelemetry(
      attemptOneStage,
      [attemptOneStage],
      1005
    );
    expect(resolvedAttemptOne.retryBadge).toBeNull();
    expect(resolvedAttemptOne.retryInfo).toBeNull();

    const nonAnalysisStage: PipelineStepperStage = {
      id: 'ingestion',
      name: 'Ingestion',
      description: 'Retrying',
      icon: 'ri:link-m',
      state: 'active',
      attempt: 2,
      maxAttempts: 3,
      retryTriggers: [
        {
          attempt: 1,
          code: 'network_error',
          summary: 'Could not reach Gemini servers',
          statusCode: null
        }
      ]
    };
    const resolvedIngestion = resolveStageTelemetry(
      nonAnalysisStage,
      [nonAnalysisStage],
      1005
    );
    expect(resolvedIngestion.retryBadge).toBeNull();
    expect(resolvedIngestion.retryInfo).toBeNull();

    const waitingRetryStage: PipelineStepperStage = {
      id: 'analysis',
      name: 'AI Analysis',
      description: 'Retrying AI analysis',
      icon: 'ri:file-search-line',
      state: 'active',
      attempt: 2,
      maxAttempts: 2,
      retryTriggers: [
        {
          attempt: 1,
          code: 'provider_error',
          summary: 'Gemini timed out analyzing transcript',
          statusCode: 504
        }
      ],
      retryDelaySeconds: 2,
      retryTimeoutCapped: true,
      thinkingLevelSteppedDown: true
    };
    const resolvedWaiting = resolveStageTelemetry(
      waitingRetryStage,
      [waitingRetryStage],
      1005
    );
    expect(resolvedWaiting.retryBadge).toBe('Retry 2/2');
    expect(resolvedWaiting.retryInfo).toEqual({
      attempts: ['Attempt 1: Gemini timed out analyzing transcript (504)'],
      waitNote: 'Waiting 2s before next try',
      timeoutCapNote: 'Capped at 2 attempts after timeout',
      thinkingStepDownNote: 'Thinking Level stepped down from Auto to Low'
    });

    const runningThirdAttempt: PipelineStepperStage = {
      id: 'analysis',
      name: 'AI Analysis',
      description: 'Retrying AI analysis',
      icon: 'ri:file-search-line',
      state: 'active',
      attempt: 3,
      maxAttempts: 3,
      retryTriggers: [
        {
          attempt: 1,
          code: 'high_demand',
          summary: 'Gemini is experiencing high demand',
          statusCode: 503
        },
        {
          attempt: 2,
          code: 'invalid_response',
          summary: 'Gemini returned an unusable response',
          statusCode: null
        }
      ],
      retryDelaySeconds: null,
      retryTimeoutCapped: false,
      thinkingLevelSteppedDown: false
    };
    const resolvedThird = resolveStageTelemetry(
      runningThirdAttempt,
      [runningThirdAttempt],
      1005
    );
    expect(resolvedThird.retryBadge).toBe('Retry 3/3');
    expect(resolvedThird.retryInfo).toEqual({
      attempts: [
        'Attempt 1: Gemini is experiencing high demand (503)',
        'Attempt 2: Gemini returned an unusable response'
      ],
      waitNote: null,
      timeoutCapNote: null,
      thinkingStepDownNote: null
    });
  });

  it('uses max remaining ETA across parallel stages instead of summing them', () => {
    const stages: PipelineStepperStage[] = [
      {
        id: 'ingestion',
        name: 'Ingestion',
        description: 'Done',
        icon: 'ri:link-m',
        state: 'completed',
        percent: 100,
        durationSeconds: 2
      },
      {
        id: 'preview_download',
        name: 'Fast Preview',
        description: 'Downloading 360p preview',
        icon: 'ri:download-cloud-2-line',
        state: 'active',
        percent: 50,
        etaSeconds: 6,
        isEstimated: false,
        parallelGroup: 'download_and_analyze',
        startedAt: 1000
      },
      {
        id: 'analysis',
        name: 'AI Analysis',
        description: 'Analyzing transcript',
        icon: 'ri:file-search-line',
        state: 'active',
        percent: 10,
        etaSeconds: 18,
        estimatedSeconds: 20,
        isEstimated: true,
        parallelGroup: 'download_and_analyze',
        startedAt: 1000
      },
      {
        id: 'previews',
        name: 'Visual Previews',
        description: 'Waiting',
        icon: 'ri:film-line',
        state: 'pending',
        percent: 0
      }
    ];

    const summary = resolvePipelineOverallSummary(stages, 0, 998, 1004);
    // Max of parallel branch (6s vs ~16s remaining) -> not sum (22s)
    expect(summary.overallEtaSeconds).toBe(16);
    expect(summary.isOverallEtaEstimated).toBe(true);
    expect(summary.elapsedSeconds).toBe(6);
    expect(summary.overallPercent).toBeGreaterThan(25);
    expect(summary.overallPercent).toBeLessThan(60);
  });

  it('weights the linear 3-stage pipeline (ingestion 15%, analysis 70%, previews 15%) accurately', () => {
    const stages: PipelineStepperStage[] = [
      {
        id: 'ingestion',
        name: 'Ingestion',
        description: 'Done',
        icon: 'ri:link-m',
        state: 'completed',
        percent: 100,
        durationSeconds: 3
      },
      {
        id: 'analysis',
        name: 'AI Analysis',
        description: 'Finding viral hooks',
        icon: 'ri:file-search-line',
        state: 'active',
        percent: 50,
        etaSeconds: 10,
        estimatedSeconds: 20,
        isEstimated: false,
        startedAt: 1000
      },
      {
        id: 'previews',
        name: 'Visual Previews',
        description: 'Waiting',
        icon: 'ri:film-line',
        state: 'pending',
        percent: 0
      }
    ];

    const summary = resolvePipelineOverallSummary(stages, 0, 997, 1007);
    expect(summary.overallPercent).toBe(50);
    expect(summary.overallEtaSeconds).toBe(10);
  });
});
