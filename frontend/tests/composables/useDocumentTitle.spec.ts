// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { effectScope, nextTick, reactive, type ComputedRef } from 'vue';
import { mockNuxtImport } from '@nuxt/test-utils/runtime';
import { useState } from '#imports';
import { useDocumentTitle } from '../../app/composables/useDocumentTitle';

const mockRoute = reactive({ path: '/' });
const mockUseHead = vi.fn();

mockNuxtImport('useRoute', () => () => mockRoute);
mockNuxtImport(
  'useHead',
  () =>
    (...args: unknown[]) =>
      mockUseHead(...args)
);

describe('useDocumentTitle', () => {
  let isHidden = false;
  let activeScope: ReturnType<typeof effectScope> | null = null;

  function setDocumentHidden(hidden: boolean) {
    isHidden = hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  }

  function mountTitle(): { title: ComputedRef<string> } {
    activeScope = effectScope();
    const result = activeScope.run(() => useDocumentTitle());
    if (!result) {
      throw new Error('Expected useDocumentTitle to return title state');
    }
    return result;
  }

  function resetGlobalStates() {
    useState<string>('renderStatus', () => 'idle').value = 'idle';
    useState<string>('renderStage', () => '').value = '';
    useState<number>('renderProgress', () => 0).value = 0;
    useState<number>('renderFrame', () => 0).value = 0;
    useState<string>('jobStatus', () => 'idle').value = 'idle';
    useState<number>('downloadPercent', () => 0).value = 0;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockRoute.path = '/';
    isHidden = false;
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => isHidden
    });
    resetGlobalStates();
  });

  afterEach(() => {
    activeScope?.stop();
    activeScope = null;
  });

  it('defaults to Yonru when idle and passes the reactive title to useHead', () => {
    const { title } = mountTitle();

    expect(title.value).toBe('Yonru');
    expect(mockUseHead).toHaveBeenCalledTimes(1);
    expect(mockUseHead.mock.calls[0]?.[0]?.title).toBe(title);
  });

  it('formats all render export lifecycle stages and clamps percentages', () => {
    const renderStatus = useState<string>('renderStatus');
    const renderStage = useState<string>('renderStage');
    const renderProgress = useState<number>('renderProgress');
    const renderFrame = useState<number>('renderFrame');
    const { title } = mountTitle();

    renderStatus.value = 'rendering';
    renderStage.value = 'starting';
    expect(title.value).toBe('Yonru | Bundling...');

    renderStage.value = 'bundling';
    expect(title.value).toBe('Yonru | Bundling...');

    renderStage.value = 'rendering';
    renderFrame.value = 0;
    renderProgress.value = 0;
    expect(title.value).toBe('Yonru | Preparing Render...');

    // Keep Preparing Render while frame is still 0 even with pre-frame progress
    renderProgress.value = 15;
    expect(title.value).toBe('Yonru | Preparing Render...');

    renderFrame.value = 12;
    renderProgress.value = 42.6;
    expect(title.value).toBe('Yonru | Rendering 43%');

    renderProgress.value = 120;
    expect(title.value).toBe('Yonru | Rendering 100%');

    renderStage.value = 'encoding';
    expect(title.value).toBe('Yonru | Encoding...');

    renderStatus.value = 'done';
    renderStage.value = '';
    expect(title.value).toBe('Yonru | Render Finished!');

    renderStatus.value = 'error';
    expect(title.value).toBe('Yonru | Render Failed');

    renderStatus.value = 'cancelled';
    expect(title.value).toBe('Yonru');
  });

  it('formats clip preparation, home analysis, and shared job statuses', () => {
    const jobStatus = useState<string>('jobStatus');
    const downloadPercent = useState<number>('downloadPercent');
    const { title } = mountTitle();

    jobStatus.value = 'fetching';
    downloadPercent.value = 0;
    expect(title.value).toBe('Yonru | Fetching...');

    downloadPercent.value = 47.4;
    expect(title.value).toBe('Yonru | Fetching 47%');

    downloadPercent.value = 140;
    expect(title.value).toBe('Yonru | Fetching 100%');

    jobStatus.value = 'cutting';
    expect(title.value).toBe('Yonru | Cutting Clip...');

    jobStatus.value = 'extracting_video';
    expect(title.value).toBe('Yonru | Extracting Frame...');

    jobStatus.value = 'queued';
    expect(title.value).toBe('Yonru | Starting Analysis...');

    jobStatus.value = 'checking_transcript';
    expect(title.value).toBe('Yonru | Starting Analysis...');

    jobStatus.value = 'downloading_video';
    expect(title.value).toBe('Yonru | Downloading...');

    jobStatus.value = 'downloading_ai_models';
    expect(title.value).toBe('Yonru | Loading Models...');

    jobStatus.value = 'transcribing';
    expect(title.value).toBe('Yonru | Transcribing...');

    jobStatus.value = 'generating_hooks';
    expect(title.value).toBe('Yonru | Analyzing Hooks...');

    jobStatus.value = 'extracting_previews';
    expect(title.value).toBe('Yonru | Loading Previews...');

    jobStatus.value = 'error';
    expect(title.value).toBe('Yonru | Failed');
  });

  it('shows Clip Ready! or Hooks Ready! only on active-to-ready transitions while hidden', async () => {
    const jobStatus = useState<string>('jobStatus');
    const { title } = mountTitle();

    // Opening an already-ready clip while hidden must not trigger ready alert
    isHidden = true;
    jobStatus.value = 'ready';
    await nextTick();
    expect(title.value).toBe('Yonru');

    // Completing while visible must not trigger ready alert
    isHidden = false;
    jobStatus.value = 'fetching';
    await nextTick();
    jobStatus.value = 'ready';
    await nextTick();
    expect(title.value).toBe('Yonru');

    // Completing clip prep while hidden triggers Clip Ready!
    isHidden = true;
    jobStatus.value = 'cutting';
    await nextTick();
    jobStatus.value = 'ready';
    await nextTick();
    expect(title.value).toBe('Yonru | Clip Ready!');

    // Returning to the tab clears Clip Ready!
    setDocumentHidden(false);
    expect(title.value).toBe('Yonru');

    // Completing home analysis while hidden triggers Hooks Ready!
    isHidden = true;
    jobStatus.value = 'generating_hooks';
    await nextTick();
    jobStatus.value = 'ready';
    await nextTick();
    expect(title.value).toBe('Yonru | Hooks Ready!');

    // Starting a new render clears pending Hooks Ready!
    const renderStatus = useState<string>('renderStatus');
    renderStatus.value = 'rendering';
    await nextTick();
    renderStatus.value = 'idle';
    await nextTick();
    expect(title.value).toBe('Yonru');
  });

  it('disambiguates transcribing workflow using prior status and route fallback', async () => {
    const jobStatus = useState<string>('jobStatus');
    const { title } = mountTitle();

    // Prior clip prep status sticks through transcribing even on '/'
    isHidden = true;
    mockRoute.path = '/';
    jobStatus.value = 'cutting';
    await nextTick();
    jobStatus.value = 'transcribing';
    await nextTick();
    jobStatus.value = 'ready';
    await nextTick();
    expect(title.value).toBe('Yonru | Clip Ready!');

    setDocumentHidden(false);

    // Direct transcribing on '/editor' maps to Clip Ready!
    mockRoute.path = '/editor';
    isHidden = true;
    jobStatus.value = 'transcribing';
    await nextTick();
    jobStatus.value = 'ready';
    await nextTick();
    expect(title.value).toBe('Yonru | Clip Ready!');

    setDocumentHidden(false);

    // Direct transcribing on '/' maps to Hooks Ready!
    mockRoute.path = '/';
    isHidden = true;
    jobStatus.value = 'transcribing';
    await nextTick();
    jobStatus.value = 'ready';
    await nextTick();
    expect(title.value).toBe('Yonru | Hooks Ready!');
  });

  it('applies agreed priority order across overlapping states and persists Render Finished!', async () => {
    const renderStatus = useState<string>('renderStatus');
    const renderStage = useState<string>('renderStage');
    const jobStatus = useState<string>('jobStatus');
    const { title } = mountTitle();

    // Set up a pending background ready alert
    isHidden = true;
    jobStatus.value = 'fetching';
    await nextTick();
    jobStatus.value = 'ready';
    await nextTick();
    expect(title.value).toBe('Yonru | Clip Ready!');

    // Unacknowledged render done beats pending background ready
    renderStatus.value = 'done';
    await nextTick();
    expect(title.value).toBe('Yonru | Render Finished!');

    // Returning to tab keeps Render Finished! until renderStatus resets
    setDocumentHidden(false);
    expect(title.value).toBe('Yonru | Render Finished!');

    // Active job prep beats unacknowledged render done
    jobStatus.value = 'fetching';
    await nextTick();
    expect(title.value).toBe('Yonru | Fetching...');

    // Active render beats active job prep
    renderStatus.value = 'rendering';
    renderStage.value = 'encoding';
    await nextTick();
    expect(title.value).toBe('Yonru | Encoding...');

    // When render finishes and job is error, unacknowledged render error beats job error
    renderStatus.value = 'error';
    jobStatus.value = 'error';
    await nextTick();
    expect(title.value).toBe('Yonru | Render Failed');

    // Once render outcome is dismissed, job error surfaces
    renderStatus.value = 'idle';
    await nextTick();
    expect(title.value).toBe('Yonru | Failed');
  });

  it('clears background ready alert when starting a new job', async () => {
    const jobStatus = useState<string>('jobStatus');
    const { title } = mountTitle();

    isHidden = true;
    jobStatus.value = 'generating_hooks';
    await nextTick();
    jobStatus.value = 'ready';
    await nextTick();
    expect(title.value).toBe('Yonru | Hooks Ready!');

    jobStatus.value = 'queued';
    await nextTick();
    jobStatus.value = 'idle';
    await nextTick();
    expect(title.value).toBe('Yonru');
  });

  it('removes the registered visibility listener on dispose while a ready alert is active', async () => {
    const addSpy = vi.spyOn(document, 'addEventListener');
    const removeSpy = vi.spyOn(document, 'removeEventListener');
    try {
      const jobStatus = useState<string>('jobStatus');
      const { title } = mountTitle();
      const registeredListener = addSpy.mock.calls.find(
        ([event]) => event === 'visibilitychange'
      )?.[1];
      expect(registeredListener).toBeTypeOf('function');

      isHidden = true;
      jobStatus.value = 'generating_hooks';
      await nextTick();
      jobStatus.value = 'ready';
      await nextTick();
      expect(title.value).toBe('Yonru | Hooks Ready!');

      activeScope?.stop();
      activeScope = null;
      expect(removeSpy).toHaveBeenCalledWith(
        'visibilitychange',
        registeredListener
      );

      setDocumentHidden(false);
      expect(title.value).toBe('Yonru | Hooks Ready!');
    } finally {
      addSpy.mockRestore();
      removeSpy.mockRestore();
    }
  });
});
