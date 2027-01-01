// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick, ref } from 'vue';
import PipelineProgressStepper from '../../app/components/home/PipelineProgressStepper.vue';
import type {
  LastAnalysisRequest,
  PipelineStageTelemetry,
  PipelineStepperStage
} from '../../app/types/clipper';

const mockJobStatus = ref('transcribing');
const mockJobId = ref('job-xyz-123');
const mockVideoTitle = ref('');
const mockVideoChannel = ref('');
const mockVideoDuration = ref(0);
const mockVideoThumbnailUrl = ref<string | null>(null);
const mockVideoFps = ref(30);
const mockFolderName = ref<string | null>(null);
const mockYoutubeUrl = ref('');
const mockVideoUrl = ref<string | null>(null);
const mockHasHeatmap = ref(false);
const mockTranscriptionEngine = ref<'faster-whisper' | 'tinyasr'>(
  'faster-whisper'
);
const mockWhisperModel = ref('base');
const mockGeminiModel = ref('gemini-3.5-flash-lite');
const mockGeminiThinkingLevel = ref('auto');
const mockSelectedPrompt = ref('prompt.json');
const mockSelectedPresetId = ref('educational');
const mockExtractionMode = ref('preset');
const mockPromptsList = ref<any[]>([]);
const mockCachedVideos = ref<any[]>([]);
const mockIsCachedAnalysis = ref(false);
const mockLastAnalysisRequest = ref<LastAnalysisRequest | null>(null);
const mockPipelineStages = ref<PipelineStageTelemetry[]>([]);
const mockPipelineStartedAt = ref<number | null>(null);

vi.mock('../../app/composables/useWorkspaceShell', () => ({
  useWorkspaceShell: () => ({
    jobStatus: mockJobStatus,
    jobId: mockJobId,
    videoTitle: mockVideoTitle,
    videoChannel: mockVideoChannel,
    videoDuration: mockVideoDuration,
    videoThumbnailUrl: mockVideoThumbnailUrl,
    videoFps: mockVideoFps,
    folderName: mockFolderName,
    youtubeUrl: mockYoutubeUrl,
    videoUrl: mockVideoUrl,
    hasHeatmap: mockHasHeatmap,
    transcriptionEngine: mockTranscriptionEngine,
    whisperModel: mockWhisperModel,
    geminiModel: mockGeminiModel,
    geminiThinkingLevel: mockGeminiThinkingLevel,
    selectedPrompt: mockSelectedPrompt,
    selectedPresetId: mockSelectedPresetId,
    extractionMode: mockExtractionMode,
    promptsList: mockPromptsList,
    cachedVideos: mockCachedVideos,
    isCachedAnalysis: mockIsCachedAnalysis,
    lastAnalysisRequest: mockLastAnalysisRequest,
    pipelineStages: mockPipelineStages,
    pipelineStartedAt: mockPipelineStartedAt
  })
}));

const defaultStages: PipelineStepperStage[] = [
  {
    id: '1',
    name: 'Ingestion',
    description: 'Checking url',
    icon: 'ri:link',
    state: 'completed'
  },
  {
    id: '2',
    name: 'AI Analysis',
    description: 'Generating hooks',
    icon: 'ri:magic-line',
    state: 'active'
  }
];

const globalStubs = {
  Icon: {
    template: '<span class="icon-stub" :data-name="$attrs.name"></span>'
  },
  NuxtIcon: { template: '<span class="nuxt-icon-stub"></span>' },
  Transition: { template: '<div><slot /></div>' },
  ClientOnly: { template: '<div><slot /></div>' }
};

describe('PipelineProgressStepper Component', () => {
  beforeEach(() => {
    mockJobStatus.value = 'transcribing';
    mockJobId.value = 'job-xyz-123';
    mockVideoTitle.value = '';
    mockVideoChannel.value = '';
    mockVideoDuration.value = 0;
    mockVideoThumbnailUrl.value = null;
    mockVideoFps.value = 30;
    mockFolderName.value = null;
    mockYoutubeUrl.value = '';
    mockVideoUrl.value = null;
    mockHasHeatmap.value = false;
    mockTranscriptionEngine.value = 'faster-whisper';
    mockWhisperModel.value = 'base';
    mockGeminiModel.value = 'gemini-3.5-flash-lite';
    mockGeminiThinkingLevel.value = 'auto';
    mockSelectedPrompt.value = 'prompt.json';
    mockSelectedPresetId.value = 'educational';
    mockExtractionMode.value = 'preset';
    mockPromptsList.value = [];
    mockCachedVideos.value = [];
    mockIsCachedAnalysis.value = false;
    mockLastAnalysisRequest.value = null;
    mockPipelineStages.value = [];
    mockPipelineStartedAt.value = null;
  });

  it('renders clean studio placeholder when video metadata is not yet resolved and still shows config strip', () => {
    const wrapper = mount(PipelineProgressStepper, {
      props: {
        stages: defaultStages,
        progressPercent: 40,
        loadingLabel: 'TRANSCRIBING AUDIO...'
      },
      global: {
        stubs: globalStubs
      }
    });

    expect(
      wrapper.find('[data-testid="video-metadata-placeholder"]').exists()
    ).toBe(true);
    expect(wrapper.text()).toContain('Fetching video details...');
    expect(wrapper.text()).toContain('Prompt Template');
    expect(wrapper.text()).toContain('Hook Discovery Model');
    expect(wrapper.text()).toContain('Whisper Model');
    expect(wrapper.text()).toContain('(for clips)');
    expect(wrapper.text()).not.toContain('PIPELINE STAGE');
    expect(wrapper.text()).not.toContain('SYSTEM METADATA');
    expect(wrapper.text()).not.toContain('Active Task:');
    expect(wrapper.text()).not.toContain('AUTOMATED WORKFLOW');
  });

  it('renders rich source video metadata and config strip without fake Added date or slop chrome', async () => {
    mockVideoTitle.value = 'How to Master Machine Learning';
    mockVideoDuration.value = 754; // 12:34
    mockVideoFps.value = 60;
    mockHasHeatmap.value = true;
    mockYoutubeUrl.value = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
    mockWhisperModel.value = 'base';
    mockSelectedPrompt.value = 'prompt.json';
    mockSelectedPresetId.value = 'educational';
    mockCachedVideos.value = [
      {
        video_id: 'dQw4w9WgXcQ',
        title: 'How to Master Machine Learning',
        duration: 754,
        fps: 60,
        channel: 'Tech Academy',
        thumbnail_url: '/assets/sources/sample/thumb.jpg',
        added_at: 1725710000000,
        has_heatmap: true
      }
    ];

    const wrapper = mount(PipelineProgressStepper, {
      props: {
        stages: defaultStages,
        progressPercent: 75,
        loadingLabel: 'TRANSCRIBING AUDIO...'
      },
      global: {
        stubs: globalStubs
      }
    });

    // Video metadata row
    expect(wrapper.text()).toContain('How to Master Machine Learning');
    expect(wrapper.text()).toContain('Tech Academy');
    expect(wrapper.text()).toContain('12:34');
    expect(wrapper.text()).not.toContain('Added:');

    // Configuration strip
    expect(wrapper.text()).toContain('Hook Discovery Model');
    expect(wrapper.text()).toContain('Gemini 3.5 Flash-Lite');
    expect(wrapper.text()).toContain('Whisper Model');
    expect(wrapper.text()).toContain('(for clips)');
    expect(wrapper.text()).toContain('BASE');
    expect(wrapper.text()).toContain('Prompt Template');
    expect(wrapper.text()).toContain('Educational & Debunk');

    mockTranscriptionEngine.value = 'tinyasr';
    await nextTick();
    expect(wrapper.text()).toContain('Transcription Engine');
    expect(wrapper.text()).toContain('TINYASR');
    mockTranscriptionEngine.value = 'faster-whisper';
    await nextTick();

    // External link to YouTube has accessible name and opens in new tab
    const externalLink = wrapper.find(
      'a[href="https://www.youtube.com/watch?v=dQw4w9WgXcQ"]'
    );
    expect(externalLink.exists()).toBe(true);
    expect(externalLink.attributes('target')).toBe('_blank');
    expect(externalLink.attributes('aria-label')).toBe(
      'Open original video on YouTube'
    );

    // Native progress element present; no bento/violet/gradient/robotic slop
    const progressEl = wrapper.find('progress');
    expect(progressEl.exists()).toBe(true);
    expect(progressEl.attributes('max')).toBe('100');
    expect(progressEl.attributes('aria-label')).toBe(
      'Overall video analysis progress'
    );
    expect(wrapper.html()).not.toContain('violet-');
    expect(wrapper.html()).not.toContain('bg-gradient-to-');
    expect(wrapper.text()).not.toContain('AUTOMATED WORKFLOW');
    expect(wrapper.text()).not.toContain('FPS');
    expect(wrapper.text()).not.toContain('AI Intent');
    expect(wrapper.text()).not.toContain('PIPELINE STAGE');
    expect(wrapper.text()).not.toContain('SYSTEM METADATA');
    expect(wrapper.text()).not.toContain('Active Task:');
    expect(wrapper.text()).not.toContain('Engine Stack:');
    expect(wrapper.text()).not.toContain('job-xyz-123');
  });

  it('renders custom prompt template name when custom extraction mode is active', () => {
    mockVideoTitle.value = 'Podcast Deep Dive Episode 42';
    mockVideoDuration.value = 3600;
    mockExtractionMode.value = 'custom';
    mockSelectedPrompt.value = 'podcast_blak_blakan_v2.json';
    mockPromptsList.value = [
      {
        id: 'podcast_blak_blakan_v2.json',
        name: 'Podcast Blak-Blakan V2 (Deep & Raw)'
      }
    ];
    mockCachedVideos.value = [
      {
        video_id: 'sample-podcast',
        title: 'Podcast Deep Dive Episode 42',
        duration: 3600,
        channel: 'Creator Hub',
        thumbnail_url: '/assets/thumb.jpg',
        added_at: 1725710000000
      }
    ];

    const wrapper = mount(PipelineProgressStepper, {
      props: {
        stages: defaultStages,
        progressPercent: 60,
        loadingLabel: 'ANALYZING...'
      },
      global: {
        stubs: globalStubs
      }
    });

    expect(wrapper.text()).toContain('Prompt Template');
    expect(wrapper.text()).toContain('Podcast Blak-Blakan V2 (Deep & Raw)');
    expect(wrapper.text()).not.toContain('AI Intent');
  });

  it('handles thumbnail error gracefully by setting thumbnailLoadError flag', async () => {
    mockVideoTitle.value = 'Sample Video';
    mockVideoDuration.value = 100;
    mockCachedVideos.value = [
      {
        video_id: 'sample-1',
        title: 'Sample Video',
        duration: 100,
        thumbnail_url: '/invalid/thumb.jpg'
      }
    ];

    const wrapper = mount(PipelineProgressStepper, {
      props: {
        stages: defaultStages,
        progressPercent: 50,
        loadingLabel: 'PROCESSING...'
      },
      global: {
        stubs: globalStubs
      }
    });

    const img = wrapper.find('img');
    expect(img.exists()).toBe(true);
    await img.trigger('error');
    expect((wrapper.vm as any).thumbnailLoadError).toBe(true);
  });

  it('emits cancel event when cancel button is clicked', async () => {
    const wrapper = mount(PipelineProgressStepper, {
      props: {
        stages: defaultStages,
        progressPercent: 50,
        loadingLabel: 'PROCESSING...'
      },
      global: {
        stubs: globalStubs
      }
    });

    const cancelBtn = wrapper.find('[data-testid="pipeline-return-btn"]');
    expect(cancelBtn.exists()).toBe(true);
    expect(cancelBtn.attributes('type')).toBe('button');
    expect(cancelBtn.text()).toContain('Return to Library');
    await cancelBtn.trigger('click');
    expect(wrapper.emitted('cancel')).toBeTruthy();
  });

  it('hydrates early fresh URL metadata directly from shell videoChannel and videoThumbnailUrl refs', () => {
    mockVideoTitle.value = 'Fresh Studio Talk';
    mockVideoChannel.value = 'Design Weekly';
    mockVideoDuration.value = 425;
    mockVideoThumbnailUrl.value =
      'https://img.youtube.com/vi/fresh123456/hqdefault.jpg';
    mockYoutubeUrl.value = 'https://www.youtube.com/watch?v=fresh123456';
    mockCachedVideos.value = [];

    const wrapper = mount(PipelineProgressStepper, {
      props: {
        stages: defaultStages,
        progressPercent: 25,
        loadingLabel: 'CHECKING...'
      },
      global: { stubs: globalStubs }
    });

    expect(wrapper.text()).toContain('Fresh Studio Talk');
    expect(wrapper.text()).toContain('Design Weekly');
    expect(wrapper.text()).toContain('7:05');
    const img = wrapper.find('img');
    expect(img.exists()).toBe(true);
    expect(img.attributes('src')).toBe(
      'https://img.youtube.com/vi/fresh123456/hqdefault.jpg'
    );
    expect(img.attributes('width')).toBe('144');
    expect(img.attributes('height')).toBe('81');
  });

  it('displays per-stage %, ETA, Parallel badge, Retry badge, Done duration, and Waiting state', () => {
    const nowSec = Date.now() / 1000;
    const stages: PipelineStepperStage[] = [
      {
        id: 'ingestion',
        name: 'Ingestion',
        description: 'Verified transcript & metadata',
        icon: 'ri:link-m',
        state: 'completed',
        percent: 100,
        durationSeconds: 3.2
      },
      {
        id: 'preview_download',
        name: 'Fast Preview',
        description: 'Downloading 360p preview',
        icon: 'ri:download-cloud-2-line',
        state: 'active',
        percent: 65,
        etaSeconds: 7,
        isEstimated: false,
        parallelGroup: 'download_and_analyze',
        startedAt: nowSec - 5
      },
      {
        id: 'analysis',
        name: 'AI Analysis',
        description: 'Retrying AI analysis',
        icon: 'ri:file-search-line',
        state: 'active',
        percent: 30,
        etaSeconds: 15,
        estimatedSeconds: 20,
        isEstimated: true,
        parallelGroup: 'download_and_analyze',
        attempt: 2,
        maxAttempts: 3,
        startedAt: nowSec - 5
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

    const wrapper = mount(PipelineProgressStepper, {
      props: {
        stages,
        progressPercent: 45,
        loadingLabel: 'DOWNLOADING...',
        pipelineStartedAt: nowSec - 8
      },
      global: { stubs: globalStubs }
    });

    expect(wrapper.find('h3').text()).toBe('Analyzing Video');
    expect(wrapper.find('[role="status"]').text()).toContain(
      'Fast Preview and AI Analysis running in parallel.'
    );
    expect(wrapper.text()).toContain('Done 3s');
    expect(wrapper.text()).toContain('Parallel');
    expect(wrapper.text()).toContain('Retry 2/3');
    expect(wrapper.text()).toContain('65%');
    expect(wrapper.text()).toContain('7s');
    expect(wrapper.text()).toContain('~15s');
    expect(wrapper.text()).toContain('Waiting');
  });

  it('places Parallel and Retry chips in the non-shifting slot below telemetry with locked 2-line description', () => {
    const nowSec = Date.now() / 1000;
    const stages: PipelineStepperStage[] = [
      {
        id: 'preview_download',
        name: 'Fast Preview',
        description: 'Downloading 360p preview',
        icon: 'ri:download-cloud-2-line',
        state: 'active',
        percent: 50,
        etaSeconds: 10,
        parallelGroup: 'download_and_analyze',
        startedAt: nowSec - 4
      },
      {
        id: 'analysis',
        name: 'AI Analysis',
        description: 'Retrying AI analysis',
        icon: 'ri:file-search-line',
        state: 'active',
        percent: 30,
        etaSeconds: 15,
        estimatedSeconds: 20,
        isEstimated: true,
        parallelGroup: 'download_and_analyze',
        attempt: 2,
        maxAttempts: 3,
        retryTriggers: [
          {
            attempt: 1,
            code: 'high_demand',
            summary: 'Gemini is experiencing high demand',
            statusCode: 503
          }
        ],
        startedAt: nowSec - 4
      }
    ];

    const wrapper = mount(PipelineProgressStepper, {
      props: {
        stages,
        progressPercent: 40,
        loadingLabel: 'ANALYZING...',
        pipelineStartedAt: nowSec - 4
      },
      global: { stubs: globalStubs }
    });

    const shell = wrapper.find('[data-testid="pipeline-shell"]');
    expect(shell.classes()).not.toContain('overflow-hidden');

    const analysisStage = wrapper.find('[data-stage-id="analysis"]');
    const titleEl = analysisStage.find('[data-testid="stage-title"]');
    const descEl = analysisStage.find('[data-testid="stage-description"]');
    const badgeSlot = analysisStage.find('[data-testid="stage-badge-slot"]');
    expect(descEl.classes()).toContain('min-h-[2rem]');
    expect(badgeSlot.exists()).toBe(true);
    expect(badgeSlot.classes()).toContain('md:absolute');
    expect(badgeSlot.text()).toContain('Parallel');
    expect(badgeSlot.text()).toContain('Retry 2/3');

    // Badge slot sits AFTER the description in DOM order (below telemetry), never between title and description.
    expect(titleEl.element.nextElementSibling).toBe(descEl.element);
  });

  it('hides retry chip and info button on attempt 1', () => {
    const nowSec = Date.now() / 1000;
    const stages: PipelineStepperStage[] = [
      {
        id: 'analysis',
        name: 'AI Analysis',
        description: 'Analyzing transcript for hooks',
        icon: 'ri:file-search-line',
        state: 'active',
        percent: 25,
        etaSeconds: 18,
        estimatedSeconds: 20,
        isEstimated: true,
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
        startedAt: nowSec - 3
      }
    ];

    const wrapper = mount(PipelineProgressStepper, {
      props: {
        stages,
        progressPercent: 25,
        loadingLabel: 'ANALYZING...',
        pipelineStartedAt: nowSec - 3
      },
      global: { stubs: globalStubs }
    });

    expect(wrapper.text()).not.toContain('Retry 1/3');
    expect(
      wrapper.find('[aria-label="Why AI Analysis is retrying"]').exists()
    ).toBe(false);
  });

  it('opens and dismisses retry trigger history tooltip on hover, focus, click, Escape, and outside click', async () => {
    const nowSec = Date.now() / 1000;
    const stages: PipelineStepperStage[] = [
      {
        id: 'analysis',
        name: 'AI Analysis',
        description: 'Retrying AI analysis',
        icon: 'ri:file-search-line',
        state: 'active',
        percent: 30,
        etaSeconds: 15,
        estimatedSeconds: 20,
        isEstimated: true,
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
        thinkingLevelSteppedDown: true,
        startedAt: nowSec - 5
      }
    ];

    const wrapper = mount(PipelineProgressStepper, {
      attachTo: document.body,
      props: {
        stages,
        progressPercent: 30,
        loadingLabel: 'ANALYZING...',
        pipelineStartedAt: nowSec - 5
      },
      global: { stubs: globalStubs }
    });

    try {
      const trigger = wrapper.find(
        '[aria-label="Why AI Analysis is retrying"]'
      );
      const container = wrapper.find('[data-testid="retry-tooltip-container"]');
      expect(trigger.exists()).toBe(true);
      expect(trigger.attributes('aria-expanded')).toBe('false');
      expect(wrapper.find('[role="tooltip"]').exists()).toBe(false);

      // Hover opens tooltip with full plain-language context
      await container.trigger('mouseenter');
      expect(trigger.attributes('aria-expanded')).toBe('true');
      const tooltip = wrapper.find('[role="tooltip"]');
      expect(tooltip.exists()).toBe(true);
      expect(tooltip.text()).toContain(
        'Attempt 1: Gemini timed out analyzing transcript (504)'
      );
      expect(tooltip.text()).toContain('Waiting 2s before next try');
      expect(tooltip.text()).toContain('Capped at 2 attempts after timeout');
      expect(tooltip.text()).toContain(
        'Thinking Level stepped down from Auto to Low'
      );

      // Mouseleave closes unpinned hover tooltip
      await container.trigger('mouseleave');
      expect(wrapper.find('[role="tooltip"]').exists()).toBe(false);

      // Focus opens, Escape dismisses
      await container.trigger('focusin');
      expect(wrapper.find('[role="tooltip"]').exists()).toBe(true);
      await trigger.trigger('keydown', { key: 'Escape' });
      expect(wrapper.find('[role="tooltip"]').exists()).toBe(false);

      // Click pins open across mouseleave; outside click dismisses
      await trigger.trigger('click');
      expect(wrapper.find('[role="tooltip"]').exists()).toBe(true);
      await container.trigger('mouseleave');
      expect(wrapper.find('[role="tooltip"]').exists()).toBe(true);
      document.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      await nextTick();
      expect(wrapper.find('[role="tooltip"]').exists()).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it('lists both Attempt 1 and Attempt 2 triggers on Retry 3/3 and hides wait note while running', async () => {
    const nowSec = Date.now() / 1000;
    const stages: PipelineStepperStage[] = [
      {
        id: 'analysis',
        name: 'AI Analysis',
        description: 'Retrying AI analysis',
        icon: 'ri:file-search-line',
        state: 'active',
        percent: 45,
        etaSeconds: 10,
        estimatedSeconds: 20,
        isEstimated: true,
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
        startedAt: nowSec - 8
      }
    ];

    const wrapper = mount(PipelineProgressStepper, {
      props: {
        stages,
        progressPercent: 45,
        loadingLabel: 'ANALYZING...',
        pipelineStartedAt: nowSec - 8
      },
      global: { stubs: globalStubs }
    });

    await wrapper
      .find('[aria-label="Why AI Analysis is retrying"]')
      .trigger('click');
    const tooltip = wrapper.find('[role="tooltip"]');
    expect(tooltip.text()).toContain(
      'Attempt 1: Gemini is experiencing high demand (503)'
    );
    expect(tooltip.text()).toContain(
      'Attempt 2: Gemini returned an unusable response'
    );
    expect(tooltip.text()).not.toContain('before next try');
  });

  it('switches to calm In progress copy past estimate without amber styling or extra header chip', () => {
    const nowSec = Date.now() / 1000;
    mockIsCachedAnalysis.value = true;

    const stages: PipelineStepperStage[] = [
      {
        id: 'cache_lookup',
        name: 'Cache Lookup',
        description: 'Verified cached assets',
        icon: 'ri:database-2-line',
        state: 'completed',
        percent: 100,
        durationSeconds: 1
      },
      {
        id: 'analysis',
        name: 'AI Analysis',
        description: 'Analyzing transcript for hooks',
        icon: 'ri:file-search-line',
        state: 'active',
        percent: 10,
        etaSeconds: 12,
        estimatedSeconds: 12,
        isEstimated: true,
        startedAt: nowSec - 30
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

    const wrapper = mount(PipelineProgressStepper, {
      props: {
        stages,
        progressPercent: 50,
        loadingLabel: 'GEMINI AI ANALYZING...',
        isReanalyzingCached: true,
        pipelineStartedAt: nowSec - 31
      },
      global: { stubs: globalStubs }
    });

    expect(wrapper.find('h3').text()).toBe('Re-analyzing Video');
    expect(wrapper.text()).toContain('In progress (');
    expect(wrapper.text()).not.toContain('Taking longer');
    expect(wrapper.html()).not.toContain('text-amber-300');
    const overallHeader = wrapper.find('[data-testid="overall-percent"]')
      .element.parentElement?.parentElement;
    expect(overallHeader?.textContent).toContain('Elapsed');
    expect(overallHeader?.textContent).not.toContain('|');
    expect(overallHeader?.textContent).not.toContain('Taking longer');
  });

  it('displays updated active Hook Discovery Model when non-default tier is selected', () => {
    mockVideoTitle.value = 'Reasoning Showcase';
    mockVideoDuration.value = 300;
    mockGeminiModel.value = 'gemini-3.8-flash';

    const wrapper = mount(PipelineProgressStepper, {
      props: {
        stages: defaultStages,
        progressPercent: 50,
        loadingLabel: 'ANALYZING...'
      },
      global: {
        stubs: globalStubs
      }
    });

    expect(wrapper.text()).toContain('Hook Discovery Model');
    expect(wrapper.text()).toContain('Gemini 3.8 Flash');
  });

  it('appends Thinking Level suffix on Hook Discovery Model chip only when explicitly overridden', () => {
    mockVideoTitle.value = 'Reasoning Showcase';
    mockVideoDuration.value = 300;
    mockGeminiModel.value = 'gemini-4-hydrogen';
    mockGeminiThinkingLevel.value = 'auto';

    const autoWrapper = mount(PipelineProgressStepper, {
      props: {
        stages: defaultStages,
        progressPercent: 50,
        loadingLabel: 'ANALYZING...'
      },
      global: { stubs: globalStubs }
    });
    expect(autoWrapper.text()).toContain('Gemini 4 Hydrogen');
    expect(autoWrapper.text()).not.toContain('Gemini 4 Hydrogen · Auto');

    mockGeminiThinkingLevel.value = 'high';
    const highWrapper = mount(PipelineProgressStepper, {
      props: {
        stages: defaultStages,
        progressPercent: 50,
        loadingLabel: 'ANALYZING...'
      },
      global: { stubs: globalStubs }
    });
    expect(highWrapper.text()).toContain('Gemini 4 Hydrogen · High');
    expect(highWrapper.html()).toContain(
      'title="gemini-4-hydrogen (Thinking Level: High)"'
    );

    mockGeminiModel.value = 'gemini-3.6-flash';
    mockGeminiThinkingLevel.value = 'minimal';
    const minimalWrapper = mount(PipelineProgressStepper, {
      props: {
        stages: defaultStages,
        progressPercent: 50,
        loadingLabel: 'ANALYZING...'
      },
      global: { stubs: globalStubs }
    });
    expect(minimalWrapper.text()).toContain('Gemini 3.6 Flash · Minimal');

    // Unsupported persisted level normalizes to plain model name (Auto)
    mockGeminiModel.value = 'gemini-4-hydrogen';
    mockGeminiThinkingLevel.value = 'minimal';
    const fallbackWrapper = mount(PipelineProgressStepper, {
      props: {
        stages: defaultStages,
        progressPercent: 50,
        loadingLabel: 'ANALYZING...'
      },
      global: { stubs: globalStubs }
    });
    expect(fallbackWrapper.text()).toContain('Gemini 4 Hydrogen');
    expect(fallbackWrapper.text()).not.toContain('Minimal');
  });

  it('displays Smart Preset name when preset mode is active even if selectedPrompt holds a UUID', () => {
    mockVideoTitle.value = 'Long Podcast';
    mockVideoDuration.value = 1800;
    mockExtractionMode.value = 'preset';
    mockSelectedPresetId.value = 'auto';
    mockSelectedPrompt.value = '78204419-c347-4df2-8a72-bb6cdf2ef134';
    mockPromptsList.value = [
      {
        id: '78204419-c347-4df2-8a72-bb6cdf2ef134',
        name: 'Podcast Blak-Blakan V2 (Deep & Raw)'
      }
    ];

    const wrapper = mount(PipelineProgressStepper, {
      props: {
        stages: defaultStages,
        progressPercent: 50,
        loadingLabel: 'ANALYZING...'
      },
      global: {
        stubs: globalStubs
      }
    });

    expect(wrapper.text()).toContain('Virality');
    expect(wrapper.text()).not.toContain('Podcast Blak-Blakan V2 (Deep & Raw)');
  });

  it('displays the custom template selected in ReanalyzeModal during cached reanalysis', () => {
    mockVideoTitle.value = 'Cached Episode';
    mockVideoDuration.value = 1200;
    mockIsCachedAnalysis.value = true;
    mockExtractionMode.value = 'preset';
    mockSelectedPresetId.value = 'auto';
    mockSelectedPrompt.value = 'uuid-1';
    mockPromptsList.value = [
      { id: 'uuid-1', name: 'Template One' },
      { id: 'uuid-2', name: 'Template Two' }
    ];
    mockLastAnalysisRequest.value = {
      type: 'cached',
      videoId: 'vid-1',
      force: true,
      options: {
        extractionMode: 'custom',
        promptFile: 'uuid-2',
        presetId: 'auto'
      }
    };

    const wrapper = mount(PipelineProgressStepper, {
      props: {
        stages: defaultStages,
        progressPercent: 50,
        loadingLabel: 'ANALYZING...',
        isReanalyzingCached: true
      },
      global: {
        stubs: globalStubs
      }
    });

    expect(wrapper.text()).toContain('Template Two');
    expect(wrapper.text()).not.toContain('Template One');
    expect(wrapper.text()).not.toContain('Virality');
  });

  it('displays the Smart Preset selected in ReanalyzeModal during cached reanalysis even when promptFile is present', () => {
    mockVideoTitle.value = 'Cached Episode';
    mockVideoDuration.value = 1200;
    mockIsCachedAnalysis.value = true;
    mockExtractionMode.value = 'custom';
    mockSelectedPrompt.value = 'uuid-1';
    mockPromptsList.value = [{ id: 'uuid-1', name: 'Template One' }];
    mockLastAnalysisRequest.value = {
      type: 'cached',
      videoId: 'vid-1',
      force: true,
      options: {
        extractionMode: 'preset',
        presetId: 'humor',
        promptFile: 'uuid-1'
      }
    };

    const wrapper = mount(PipelineProgressStepper, {
      props: {
        stages: defaultStages,
        progressPercent: 50,
        loadingLabel: 'ANALYZING...',
        isReanalyzingCached: true
      },
      global: {
        stubs: globalStubs
      }
    });

    expect(wrapper.text()).toContain('Funny & Relatable');
    expect(wrapper.text()).not.toContain('Template One');
  });

  it('shows multi-stage ETA and Re-analyzing Video when cached video runs full discovery without cached hooks', () => {
    mockVideoTitle.value = 'Cached Without Hooks';
    mockVideoDuration.value = 600;
    mockIsCachedAnalysis.value = true;

    const nowSec = Date.now() / 1000;
    const wrapper = mount(PipelineProgressStepper, {
      props: {
        stages: [
          {
            id: 'cache_lookup',
            name: 'Cache Lookup',
            description: 'Verified cached assets',
            icon: 'ri:database-2-line',
            state: 'completed',
            percent: 100,
            durationSeconds: 1
          },
          {
            id: 'analysis',
            name: 'AI Analysis',
            description: 'Analyzing transcript for hooks',
            icon: 'ri:file-search-line',
            state: 'active',
            percent: 25,
            etaSeconds: 14,
            estimatedSeconds: 18,
            isEstimated: true,
            startedAt: nowSec - 4
          },
          {
            id: 'previews',
            name: 'Visual Previews',
            description: 'Waiting',
            icon: 'ri:film-line',
            state: 'pending',
            percent: 0
          }
        ],
        progressPercent: 25,
        loadingLabel: 'GEMINI AI ANALYZING...',
        isReanalyzingCached: false,
        pipelineStartedAt: nowSec - 5
      },
      global: {
        stubs: globalStubs
      }
    });

    expect(wrapper.find('h3').text()).toBe('Re-analyzing Video');
    expect(wrapper.text()).toContain('ETA ~14s');
    expect(wrapper.text()).toContain('Waiting');
  });

  it('renders full-width matte studio shell with in-panel Return to Library control and note', () => {
    const wrapper = mount(PipelineProgressStepper, {
      props: {
        stages: defaultStages,
        progressPercent: 40,
        loadingLabel: 'TRANSCRIBING AUDIO...'
      },
      global: {
        stubs: globalStubs
      }
    });

    const section = wrapper.find('section');
    expect(section.exists()).toBe(true);
    expect(section.classes()).toContain('w-full');
    expect(section.classes()).toContain('px-4');
    expect(section.classes()).toContain('sm:px-8');
    expect(section.classes()).not.toContain('max-w-2xl');

    const shell = wrapper.find('[data-testid="pipeline-shell"]');
    expect(shell.exists()).toBe(true);
    expect(shell.classes()).toContain('bg-[#0b0c10]');

    const cancelBtn = shell.find('button');
    expect(cancelBtn.exists()).toBe(true);
    expect(cancelBtn.attributes('type')).toBe('button');
    expect(cancelBtn.text()).toContain('Return to Library');
    expect(shell.text()).toContain(
      'You can safely return to the library while analysis runs.'
    );
    expect(wrapper.html()).not.toContain('violet-');
    expect(wrapper.html()).not.toContain('bg-gradient-to-');
  });

  it('adapts horizontal stage rail columns (1/2/3/4) and omits dangling connectors for 1 stage', () => {
    const oneStageWrapper = mount(PipelineProgressStepper, {
      props: {
        stages: [
          {
            id: 'cache_lookup',
            name: 'Cache Lookup',
            description: 'Loaded cached video & hooks',
            icon: 'ri:database-2-line',
            state: 'active',
            percent: 40
          }
        ],
        progressPercent: 40,
        loadingLabel: 'LOADING FROM CACHE...'
      },
      global: { stubs: globalStubs }
    });

    const oneList = oneStageWrapper.find(
      '[data-testid="pipeline-stages-list"]'
    );
    expect(oneList.attributes('role')).toBe('list');
    expect(oneList.classes()).toContain('max-w-md');
    expect(
      oneStageWrapper.findAll('[data-testid="stage-connector-left"]')
    ).toHaveLength(0);
    expect(
      oneStageWrapper.findAll('[data-testid="stage-connector-right"]')
    ).toHaveLength(0);

    const twoStageWrapper = mount(PipelineProgressStepper, {
      props: {
        stages: defaultStages,
        progressPercent: 50,
        loadingLabel: 'ANALYZING...'
      },
      global: { stubs: globalStubs }
    });
    const twoList = twoStageWrapper.find(
      '[data-testid="pipeline-stages-list"]'
    );
    expect(twoList.classes()).toContain('md:grid-cols-2');
    expect(twoList.classes()).toContain('max-w-2xl');

    const threeStageWrapper = mount(PipelineProgressStepper, {
      props: {
        stages: [
          {
            id: 'cache_lookup',
            name: 'Cache Lookup',
            description: 'Verified cached assets',
            icon: 'ri:database-2-line',
            state: 'completed',
            percent: 100
          },
          {
            id: 'analysis',
            name: 'AI Analysis',
            description: 'Analyzing transcript',
            icon: 'ri:file-search-line',
            state: 'active',
            percent: 40
          },
          {
            id: 'previews',
            name: 'Visual Previews',
            description: 'Waiting',
            icon: 'ri:film-line',
            state: 'pending',
            percent: 0
          }
        ],
        progressPercent: 40,
        loadingLabel: 'ANALYZING...'
      },
      global: { stubs: globalStubs }
    });

    expect(
      threeStageWrapper.find('[data-testid="pipeline-stages-list"]').classes()
    ).toContain('md:grid-cols-3');

    const fourStageWrapper = mount(PipelineProgressStepper, {
      props: {
        stages: [
          {
            id: 'ingestion',
            name: 'Ingestion',
            description: 'Done',
            icon: 'ri:link-m',
            state: 'completed',
            percent: 100
          },
          {
            id: 'preview_download',
            name: 'Fast Preview',
            description: 'Downloading',
            icon: 'ri:download-cloud-2-line',
            state: 'active',
            percent: 50,
            parallelGroup: 'download_and_analyze'
          },
          {
            id: 'analysis',
            name: 'AI Analysis',
            description: 'Analyzing',
            icon: 'ri:file-search-line',
            state: 'active',
            percent: 25,
            parallelGroup: 'download_and_analyze'
          },
          {
            id: 'previews',
            name: 'Visual Previews',
            description: 'Waiting',
            icon: 'ri:film-line',
            state: 'pending',
            percent: 0
          }
        ],
        progressPercent: 45,
        loadingLabel: 'ANALYZING...'
      },
      global: { stubs: globalStubs }
    });

    expect(
      fourStageWrapper.find('[data-testid="pipeline-stages-list"]').classes()
    ).toContain('md:grid-cols-4');
  });

  it('sets aria-current on active stages, illuminates parallel connectors, and places stage rail above overall progress bar', () => {
    const wrapper = mount(PipelineProgressStepper, {
      props: {
        stages: [
          {
            id: 'ingestion',
            name: 'Ingestion',
            description: 'Verified transcript',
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
            percent: 65,
            etaSeconds: 7,
            parallelGroup: 'download_and_analyze'
          },
          {
            id: 'analysis',
            name: 'AI Analysis',
            description: 'Analyzing transcript',
            icon: 'ri:file-search-line',
            state: 'active',
            percent: 30,
            etaSeconds: 15,
            parallelGroup: 'download_and_analyze'
          },
          {
            id: 'previews',
            name: 'Visual Previews',
            description: 'Waiting',
            icon: 'ri:film-line',
            state: 'pending',
            percent: 0
          }
        ],
        progressPercent: 45,
        loadingLabel: 'DOWNLOADING...'
      },
      global: { stubs: globalStubs }
    });

    const items = wrapper.findAll('[data-testid="pipeline-stages-list"] > li');
    expect(items).toHaveLength(4);
    expect(items[0]?.classes()).not.toContain('md:px-3');
    expect(items[0]?.attributes('aria-current')).toBeUndefined();
    expect(items[1]?.attributes('aria-current')).toBe('step');
    expect(items[2]?.attributes('aria-current')).toBe('step');
    expect(items[3]?.attributes('aria-current')).toBeUndefined();

    // Shared connector between parallel active Fast Preview (idx 1 right) and AI Analysis (idx 2 left) is solid gold
    const previewRight = items[1]?.find(
      '[data-testid="stage-connector-right"]'
    );
    const analysisLeft = items[2]?.find('[data-testid="stage-connector-left"]');
    const analysisRight = items[2]?.find(
      '[data-testid="stage-connector-right"]'
    );
    expect(previewRight?.exists()).toBe(true);
    expect(previewRight?.classes()).toContain('bg-accent-500');
    expect(analysisLeft?.classes()).toContain('bg-accent-500');
    // Connector into pending Visual Previews remains surface-border
    expect(analysisRight?.classes()).toContain('bg-surface-border');

    // Stage rail sits flat on #0b0c10 BEFORE the overall progress bar
    const listEl = wrapper.find('[data-testid="pipeline-stages-list"]').element;
    const progressEl = wrapper.find('progress').element;
    expect(
      Boolean(
        listEl.compareDocumentPosition(progressEl) &
        Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true);
  });

  it('uses a full-width 2-column Pipeline Status Card showing config rows alongside video metadata or skeleton', () => {
    const placeholderWrapper = mount(PipelineProgressStepper, {
      props: {
        stages: defaultStages,
        progressPercent: 20,
        loadingLabel: 'CHECKING...'
      },
      global: { stubs: globalStubs }
    });

    const card = placeholderWrapper.find(
      '[data-testid="pipeline-status-card"]'
    );
    expect(card.exists()).toBe(true);
    expect(card.classes()).toContain('bg-surface-card');

    const grid = card.find('[data-testid="pipeline-status-grid"]');
    expect(grid.exists()).toBe(true);
    expect(grid.classes()).toContain('md:flex-row');
    expect(
      grid.find('[data-testid="video-metadata-placeholder"]').exists()
    ).toBe(true);

    const configCol = grid.find('[data-testid="pipeline-config-column"]');
    expect(configCol.exists()).toBe(true);
    expect(configCol.classes()).toContain('md:border-l');
    expect(configCol.text()).toContain('Prompt Template');
    expect(configCol.text()).toContain('Hook Discovery Model');
    expect(configCol.text()).toContain('Whisper Model');
    expect(configCol.text()).toContain('(for clips)');
  });

  it('renders linear 3-stage layout (ingestion -> analysis -> previews) cleanly in md:grid-cols-3', () => {
    const linearWrapper = mount(PipelineProgressStepper, {
      props: {
        stages: [
          {
            id: 'ingestion',
            name: 'Ingestion',
            description: 'Checking transcript & stream formats',
            icon: 'ri:link-m',
            state: 'completed',
            percent: 100
          },
          {
            id: 'analysis',
            name: 'AI Analysis',
            description: 'Finding viral hooks',
            icon: 'ri:file-search-line',
            state: 'active',
            percent: 50
          },
          {
            id: 'previews',
            name: 'Visual Previews',
            description: 'Extracting hook thumbnails',
            icon: 'ri:film-line',
            state: 'pending',
            percent: 0
          }
        ],
        progressPercent: 50,
        loadingLabel: 'AI ANALYZING...'
      },
      global: { stubs: globalStubs }
    });

    expect(
      linearWrapper.find('[data-testid="pipeline-stages-list"]').classes()
    ).toContain('md:grid-cols-3');
    expect(
      linearWrapper.findAll('[data-testid="pipeline-stages-list"] > li')
    ).toHaveLength(3);
  });
});
