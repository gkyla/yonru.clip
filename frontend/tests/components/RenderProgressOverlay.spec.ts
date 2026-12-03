import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import RenderProgressOverlay from '../../app/components/editor/RenderProgressOverlay.vue';
import { ref } from 'vue';

const mockState = {
  renderStatus: ref('idle'),
  renderProgress: ref(0),
  renderStage: ref(''),
  renderEta: ref(0),
  outputUrl: ref<string | null>(null),
  renderFrame: ref(0),
  renderTotalFrames: ref(0),
  renderStartTime: ref<number | null>(null),
  jobError: ref(''),
  selectedHookIndex: ref(0),
  shouldPlayRendered: ref(false),
  openRenderFolder: vi.fn(),
  showToast: vi.fn(),
  renderClip: vi.fn()
};

vi.mock('../../app/composables/useClipperState', () => ({
  useClipperState: () => mockState
}));

describe('RenderProgressOverlay Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.renderStatus.value = 'idle';
    mockState.renderProgress.value = 0;
    mockState.renderStage.value = '';
    mockState.renderEta.value = 0;
    mockState.outputUrl.value = null;
    mockState.renderFrame.value = 0;
    mockState.renderTotalFrames.value = 0;
    mockState.renderStartTime.value = null;
    mockState.jobError.value = '';
  });

  it('remains hidden when renderStatus is idle', () => {
    const wrapper = mount(RenderProgressOverlay, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    const overlay = wrapper.find('[data-testid="render-overlay"]');
    expect(overlay.exists()).toBe(false);
  });

  it('renders HUD overlay with 3-stage pipeline stepper during rendering', () => {
    mockState.renderStatus.value = 'rendering';
    mockState.renderStage.value = 'bundling';
    mockState.renderProgress.value = 12;

    const wrapper = mount(RenderProgressOverlay, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });

    expect(wrapper.find('[data-testid="render-overlay"]').exists()).toBe(true);
    const stepper = wrapper.find('ol[aria-label="Render stages"]');
    expect(stepper.exists()).toBe(true);
    expect(stepper.classes()).toContain('mb-10');
    expect(stepper.classes()).not.toContain('m-0');

    const stages = wrapper.findAll('[data-testid="stepper-stage"]');
    expect(stages.length).toBe(3);
  });

  it('correctly maps engine prep stage before first frame is emitted and frame rendering stage afterwards', async () => {
    mockState.renderStatus.value = 'rendering';
    mockState.renderStage.value = 'rendering';
    mockState.renderProgress.value = 15;
    mockState.renderFrame.value = 0;
    mockState.renderTotalFrames.value = 300;

    const wrapper = mount(RenderProgressOverlay, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });

    // During engine prep (frame = 0)
    expect(wrapper.text()).toContain('Engine & Canvas Prep');

    // After frame 1 is emitted
    mockState.renderFrame.value = 45;
    mockState.renderProgress.value = 30;
    await wrapper.vm.$nextTick();

    expect(wrapper.text()).toContain('Frame 45 / 300');
    expect(wrapper.text()).toContain('Frame Rendering');
  });

  it('renders in-overlay celebration screen when renderStatus is done', async () => {
    mockState.renderStatus.value = 'done';
    mockState.outputUrl.value =
      'http://localhost:8000/static/output/sample.mp4';

    const wrapper = mount(RenderProgressOverlay, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });

    expect(wrapper.find('[data-testid="render-overlay"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Clip Rendered Successfully!');
    expect(wrapper.find('[data-testid="download-btn"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="open-folder-btn"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="preview-close-btn"]').exists()).toBe(
      true
    );

    // Clicking open folder calls openRenderFolder
    await wrapper.find('[data-testid="open-folder-btn"]').trigger('click');
    expect(mockState.openRenderFolder).toHaveBeenCalledWith(
      'http://localhost:8000/static/output/sample.mp4'
    );

    // Clicking close resets renderStatus to idle and activates shouldPlayRendered
    await wrapper.find('[data-testid="preview-close-btn"]').trigger('click');
    expect(mockState.renderStatus.value).toBe('idle');
    expect(mockState.shouldPlayRendered.value).toBe(true);
  });

  it('renders in-overlay error diagnostics when renderStatus is error and allows retry', async () => {
    mockState.renderStatus.value = 'error';
    mockState.jobError.value = 'Remotion exited with code 1: Font missing';

    const wrapper = mount(RenderProgressOverlay, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });

    expect(wrapper.find('[data-testid="render-overlay"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('Render Encountered an Issue');
    expect(wrapper.text()).toContain(
      'Remotion exited with code 1: Font missing'
    );

    const retryBtn = wrapper.find('[data-testid="retry-render-btn"]');
    expect(retryBtn.exists()).toBe(true);
    await retryBtn.trigger('click');
    expect(mockState.renderClip).toHaveBeenCalled();

    const dismissBtn = wrapper.find('[data-testid="dismiss-error-btn"]');
    expect(dismissBtn.attributes('type')).toBe('button');
    expect(dismissBtn.classes()).toContain('rounded-none');
    expect(retryBtn.attributes('type')).toBe('button');
    expect(retryBtn.classes()).toContain('rounded-none');
    expect(wrapper.find('[role="alert"]').exists()).toBe(true);
    for (const marker of ['blur-[160px]', 'blur-[60px]', 'shadow-[0_0_']) {
      expect(wrapper.html()).not.toContain(marker);
    }
  });

  it('renders native progress element, accessible stepper pills, and zero glows during rendering', () => {
    mockState.renderStatus.value = 'rendering';
    mockState.renderStage.value = 'rendering';
    mockState.renderProgress.value = 48;
    mockState.renderFrame.value = 120;
    mockState.renderTotalFrames.value = 250;

    const wrapper = mount(RenderProgressOverlay, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });

    const progress = wrapper.find('[data-testid="render-progress-bar"]');
    expect(progress.exists()).toBe(true);
    expect(progress.element.tagName).toBe('PROGRESS');
    expect(progress.attributes('value')).toBe('48');
    expect(progress.attributes('max')).toBe('100');
    expect(progress.attributes('aria-label')).toBe('Clip render progress');

    const stepper = wrapper.find('ol[aria-label="Render stages"]');
    expect(stepper.exists()).toBe(true);
    expect(stepper.classes()).toContain('mb-10');
    expect(stepper.classes()).not.toContain('m-0');

    const stages = wrapper.findAll('[data-testid="stepper-stage"]');
    expect(stages).toHaveLength(3);
    expect(stages[0]!.attributes('aria-current')).toBeUndefined();
    expect(stages[0]!.classes()).toContain('bg-surface-card');
    expect(stages[1]!.attributes('aria-current')).toBe('step');
    expect(stages[1]!.classes()).toContain('border-accent-500/70');
    expect(stages[2]!.attributes('aria-current')).toBeUndefined();
    expect(stages[2]!.classes()).toContain('text-slate-400');

    for (const marker of [
      'blur-[160px]',
      'blur-[60px]',
      'shadow-[0_0_',
      'via-emerald-400',
      'animate-shimmer-wave'
    ]) {
      expect(wrapper.html()).not.toContain(marker);
    }
  });

  it('omits stepper pills and renders sharp action buttons without glows in done state', () => {
    mockState.renderStatus.value = 'done';
    mockState.outputUrl.value =
      'http://localhost:8000/static/output/sample.mp4';

    const wrapper = mount(RenderProgressOverlay, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });

    expect(wrapper.findAll('[data-testid="stepper-stage"]')).toHaveLength(0);
    for (const testId of [
      'preview-close-btn',
      'open-folder-btn',
      'download-btn'
    ]) {
      const btn = wrapper.find(`[data-testid="${testId}"]`);
      expect(btn.attributes('type')).toBe('button');
      expect(btn.classes()).toContain('rounded-none');
    }

    for (const marker of ['blur-[160px]', 'blur-[60px]', 'shadow-[0_0_']) {
      expect(wrapper.html()).not.toContain(marker);
    }
  });
});
