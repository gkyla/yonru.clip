// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { ref } from 'vue';
import { useState } from '#app';
import PipelineOverlay from '../../app/components/editor/PipelineOverlay.vue';

const mockState = {
  jobStatus: ref('cutting'),
  jobError: ref<string | null>(null),
  hasLocalVideo: ref(true),
  downloadPercent: ref(0),
  fetchEtaSeconds: ref<number | null>(null),
  fetchFromCache: ref<boolean | null>(null),
  transcriptionEngine: ref<'faster-whisper' | 'tinyasr'>('faster-whisper'),
  whisperModel: ref('base'),
  isMediaLoading: ref(false),
  activeHook: ref<{ theme: string; start: number; end: number } | null>({
    theme: 'Viral Hook Intro',
    start: 10,
    end: 45
  }),
  formatDuration: (sec?: number) => {
    const safe = sec ?? 0;
    const mins = Math.floor(safe / 60);
    const secs = Math.floor(safe % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  }
};

vi.mock('../../app/composables/useClipperState', () => ({
  useClipperState: () => mockState
}));

const GLOW_MARKERS = ['blur-[160px]', 'blur-[60px]', 'shadow-[0_0_'];

describe('PipelineOverlay Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useState<boolean>('isOverlayVisible', () => false).value = true;
    mockState.jobStatus.value = 'cutting';
    mockState.jobError.value = null;
    mockState.hasLocalVideo.value = true;
    mockState.downloadPercent.value = 0;
    mockState.fetchEtaSeconds.value = null;
    mockState.fetchFromCache.value = null;
    mockState.transcriptionEngine.value = 'faster-whisper';
    mockState.whisperModel.value = 'base';
    mockState.isMediaLoading.value = false;
    mockState.activeHook.value = {
      theme: 'Viral Hook Intro',
      start: 10,
      end: 45
    };
  });

  it('displays Cutting Hook, active Cut pill, and Hook metadata in cutting state without glows', () => {
    const wrapper = mount(PipelineOverlay, {
      props: { pipelineStep: 'cutting', pipelineStepIdx: 0 },
      global: { stubs: { Icon: true, NuxtIcon: true, Transition: false } }
    });

    const overlay = wrapper.find('[data-testid="clip-preparation-overlay"]');
    expect(overlay.exists()).toBe(true);
    expect(overlay.isVisible()).toBe(true);
    expect(wrapper.text()).toContain('Cutting Hook');
    expect(wrapper.text()).toContain('Viral Hook Intro');
    expect(wrapper.text()).toContain('0:10 - 0:45');

    const stepper = wrapper.find('ol[aria-label="Clip preparation stages"]');
    expect(stepper.exists()).toBe(true);
    expect(stepper.classes()).toContain('mb-10');
    expect(stepper.classes()).not.toContain('m-0');

    const hookCard = wrapper.find('[data-testid="processing-hook-card"]');
    expect(hookCard.exists()).toBe(true);
    expect(hookCard.classes()).toContain('text-center');
    expect(hookCard.classes()).not.toContain('text-left');

    const stages = wrapper.findAll('[data-testid="pipeline-stepper-stage"]');
    expect(stages).toHaveLength(3);
    expect(stages[0]!.attributes('aria-current')).toBe('step');
    expect(stages[0]!.classes()).toContain('border-accent-500/70');
    expect(stages[1]!.attributes('aria-current')).toBeUndefined();
    expect(stages[1]!.classes()).toContain('text-slate-400');
    expect(stages[2]!.attributes('aria-current')).toBeUndefined();

    expect(wrapper.find('.overlay-spinner-arc').exists()).toBe(true);
    for (const marker of GLOW_MARKERS) {
      expect(wrapper.html()).not.toContain(marker);
    }
  });

  it('marks Cut completed and Transcribe active during transcribing state', () => {
    mockState.jobStatus.value = 'transcribing';
    mockState.whisperModel.value = 'small';

    const wrapper = mount(PipelineOverlay, {
      props: { pipelineStep: 'transcribing', pipelineStepIdx: 1 },
      global: { stubs: { Icon: true, NuxtIcon: true, Transition: false } }
    });

    expect(wrapper.text()).toContain('Transcribing (SMALL)');
    const stages = wrapper.findAll('[data-testid="pipeline-stepper-stage"]');
    expect(stages[0]!.attributes('aria-current')).toBeUndefined();
    expect(stages[0]!.classes()).toContain('bg-surface-card');
    expect(stages[0]!.html()).toContain('ri:check-line');
    expect(stages[1]!.attributes('aria-current')).toBe('step');
    expect(stages[1]!.classes()).toContain('border-accent-500/70');
    expect(stages[2]!.attributes('aria-current')).toBeUndefined();
  });

  it('displays TINYASR heading and description during transcribing when TinyASR is active', () => {
    mockState.jobStatus.value = 'transcribing';
    mockState.transcriptionEngine.value = 'tinyasr';

    const wrapper = mount(PipelineOverlay, {
      props: { pipelineStep: 'transcribing', pipelineStepIdx: 1 },
      global: { stubs: { Icon: true, NuxtIcon: true, Transition: false } }
    });

    expect(wrapper.text()).toContain('Transcribing (TINYASR)');
    expect(wrapper.text()).toContain(
      'Running TinyASR for word-level timestamps...'
    );
  });

  it('renders closed Brand Gold check badge and active Ready pill when ready', () => {
    mockState.jobStatus.value = 'ready';
    mockState.isMediaLoading.value = false;

    const wrapper = mount(PipelineOverlay, {
      props: { pipelineStep: 'ready', pipelineStepIdx: 2 },
      global: { stubs: { Icon: true, NuxtIcon: true, Transition: false } }
    });

    expect(wrapper.text()).toContain('Ready!');
    expect(wrapper.find('.overlay-spinner-arc').exists()).toBe(false);
    expect(wrapper.html()).toContain('ri:check-double-fill');

    const stages = wrapper.findAll('[data-testid="pipeline-stepper-stage"]');
    expect(stages[0]!.classes()).toContain('bg-surface-card');
    expect(stages[1]!.classes()).toContain('bg-surface-card');
    expect(stages[2]!.attributes('aria-current')).toBe('step');
    expect(stages[2]!.classes()).toContain('border-accent-500/70');
  });

  it('renders error alert with sharp Go Back and Retry Cut buttons and zero glow classes', async () => {
    mockState.jobStatus.value = 'error';
    mockState.jobError.value = 'FFmpeg cut exited with code 1';

    const wrapper = mount(PipelineOverlay, {
      props: { pipelineStep: 'error', pipelineStepIdx: 2 },
      global: { stubs: { Icon: true, NuxtIcon: true, Transition: false } }
    });

    const alertEl = wrapper.find('[role="alert"]');
    expect(alertEl.exists()).toBe(true);
    expect(wrapper.text()).toContain('Extraction Failed');
    expect(wrapper.text()).toContain('FFmpeg cut exited with code 1');

    const buttons = wrapper.findAll('button');
    const backBtn = buttons.find(b => b.text().includes('Go Back'));
    const retryBtn = buttons.find(b => b.text().includes('Retry Cut'));

    expect(backBtn).toBeDefined();
    expect(retryBtn).toBeDefined();
    expect(backBtn!.attributes('type')).toBe('button');
    expect(retryBtn!.attributes('type')).toBe('button');
    expect(backBtn!.classes()).toContain('rounded-none');
    expect(retryBtn!.classes()).toContain('rounded-none');

    await backBtn!.trigger('click');
    await retryBtn!.trigger('click');
    expect(wrapper.emitted('error-back')).toHaveLength(1);
    expect(wrapper.emitted('error-retry')).toHaveLength(1);

    for (const marker of GLOW_MARKERS) {
      expect(wrapper.html()).not.toContain(marker);
    }
  });

  it('displays Fetch -> Transcribe -> Ready, determinate percentage bar, and Retry Fetch for streamed clips', () => {
    mockState.hasLocalVideo.value = false;
    mockState.jobStatus.value = 'fetching';
    mockState.downloadPercent.value = 45;

    const fetchingWrapper = mount(PipelineOverlay, {
      props: { pipelineStep: 'fetching', pipelineStepIdx: 0 },
      global: { stubs: { Icon: true, NuxtIcon: true, Transition: false } }
    });

    expect(fetchingWrapper.text()).toContain('Fetching Clip');
    expect(fetchingWrapper.text()).toContain(
      'Downloading clip segment (45%)...'
    );
    expect(fetchingWrapper.text()).not.toContain('1080p');
    expect(
      fetchingWrapper.find('[data-testid="fetch-progress-bar"]').exists()
    ).toBe(true);
    const stages = fetchingWrapper.findAll(
      '[data-testid="pipeline-stepper-stage"]'
    );
    expect(stages.map(s => s.text())).toEqual(['Fetch', 'Transcribe', 'Ready']);
    expect(stages[0]!.attributes('aria-current')).toBe('step');

    mockState.jobStatus.value = 'error';
    mockState.jobError.value = 'Segment fetch failed';
    const errorWrapper = mount(PipelineOverlay, {
      props: { pipelineStep: 'error', pipelineStepIdx: 0 },
      global: { stubs: { Icon: true, NuxtIcon: true, Transition: false } }
    });
    expect(errorWrapper.text()).toContain('Retry Fetch');
  });

  it('shows cached stream copy when fetchFromCache is true and live ETA when downloading gaps', () => {
    mockState.hasLocalVideo.value = false;
    mockState.jobStatus.value = 'fetching';
    mockState.downloadPercent.value = 35;
    mockState.fetchFromCache.value = true;
    mockState.fetchEtaSeconds.value = 9;

    const cachedWrapper = mount(PipelineOverlay, {
      props: { pipelineStep: 'fetching', pipelineStepIdx: 0 },
      global: { stubs: { Icon: true, NuxtIcon: true, Transition: false } }
    });
    expect(cachedWrapper.text()).toContain(
      'Preparing clip from cached stream...'
    );
    expect(cachedWrapper.text()).not.toContain('9s left');

    mockState.fetchFromCache.value = false;
    mockState.downloadPercent.value = 60;
    mockState.fetchEtaSeconds.value = 14;
    const etaWrapper = mount(PipelineOverlay, {
      props: { pipelineStep: 'fetching', pipelineStepIdx: 0 },
      global: { stubs: { Icon: true, NuxtIcon: true, Transition: false } }
    });
    expect(etaWrapper.text()).toContain(
      'Downloading clip segment (60%, ~14s left)...'
    );
    expect(etaWrapper.text()).not.toContain('1080p');
  });

  it('keeps fetch progress bar, percent, and ETA visible while isMediaLoading is true during extraction', () => {
    mockState.hasLocalVideo.value = false;
    mockState.jobStatus.value = 'fetching';
    mockState.isMediaLoading.value = true;
    mockState.downloadPercent.value = 42;
    mockState.fetchFromCache.value = false;
    mockState.fetchEtaSeconds.value = 11;

    const fetchingWrapper = mount(PipelineOverlay, {
      props: { pipelineStep: 'fetching', pipelineStepIdx: 0 },
      global: { stubs: { Icon: true, NuxtIcon: true, Transition: false } }
    });

    expect(fetchingWrapper.text()).toContain('Fetching Clip');
    expect(fetchingWrapper.text()).toContain(
      'Downloading clip segment (42%, ~11s left)...'
    );
    expect(fetchingWrapper.text()).not.toContain(
      'Synchronizing assets and buffering video stream...'
    );
    const bar = fetchingWrapper.find('[data-testid="fetch-progress-bar"]');
    expect(bar.exists()).toBe(true);
    expect(bar.find('div').attributes('style')).toContain('width: 42%');

    mockState.jobStatus.value = 'ready';
    const loadingMediaWrapper = mount(PipelineOverlay, {
      props: { pipelineStep: 'ready', pipelineStepIdx: 2 },
      global: { stubs: { Icon: true, NuxtIcon: true, Transition: false } }
    });
    expect(loadingMediaWrapper.text()).toContain('Loading Media...');
    expect(loadingMediaWrapper.text()).toContain(
      'Synchronizing assets and buffering video stream...'
    );
    expect(
      loadingMediaWrapper.find('[data-testid="fetch-progress-bar"]').exists()
    ).toBe(false);
  });
});
