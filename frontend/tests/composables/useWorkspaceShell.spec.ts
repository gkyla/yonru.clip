// @vitest-environment nuxt
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, nextTick, onMounted, reactive } from 'vue';
import {
  useWorkspaceShell,
  registerClipperStateBridge,
  type ClipperStateBridge
} from '../../app/composables/useWorkspaceShell';

function makeBridgeStub(
  overrides: Partial<ClipperStateBridge> = {}
): ClipperStateBridge {
  return {
    openReadyClipInEditor: vi.fn().mockResolvedValue(true),
    loadReadyClipIntoEditor: vi.fn().mockResolvedValue(undefined),
    analyzeUrl: vi.fn().mockResolvedValue(undefined),
    analyzeCached: vi.fn().mockResolvedValue(undefined),
    retryLastAnalysis: vi.fn().mockResolvedValue(undefined),
    extractClip: vi.fn().mockResolvedValue(undefined),
    startPolling: vi.fn(),
    stopPolling: vi.fn(),
    isPolling: vi.fn(() => false),
    resetWorkspace: vi.fn(),
    ...overrides
  };
}

describe('useWorkspaceShell Composable', () => {
  beforeEach(() => {
    localStorage.clear();
    registerClipperStateBridge(null);
    const shell = useWorkspaceShell();
    shell.resetWorkspace();
    shell.isNavigatingToEditor.value = false;
    shell.dismissToast();
  });

  afterEach(() => {
    registerClipperStateBridge(null);
    vi.restoreAllMocks();
  });

  it('exposes shell state refs, catalog metadata, and pure helper actions', () => {
    const shell = useWorkspaceShell();

    expect(shell.whisperModels.length).toBeGreaterThan(0);
    expect(shell.hookDiscoveryModels.length).toBeGreaterThan(0);
    expect(shell.formatDuration(125)).toBe('2:05');

    shell.lastAnalysisRequest.value = {
      type: 'url',
      force: false,
      url: 'https://youtube.com/watch?v=dQw4w9WgXcQ'
    };
    expect(shell.canRetryLastAnalysis.value).toBe(true);

    shell.setJobError('Network timeout', {
      origin: 'pipeline',
      code: 'network_error',
      title: 'Network Timeout',
      message: 'Network timeout',
      hint: 'Check connection',
      retryable: true
    });
    expect(shell.jobError.value).toBe('Network timeout');
    expect(shell.jobErrorDetail.value?.code).toBe('network_error');

    shell.jobStatus.value = 'error';
    shell.clearJobError();
    expect(shell.jobError.value).toBeNull();
    expect(shell.jobErrorDetail.value).toBeNull();
    expect(shell.jobStatus.value).toBe('idle');

    shell.hydratedSession.value = {
      folderName: 'f1',
      clipId: 'c1',
      jobId: 'j1'
    };
    shell.clearHydratedSession();
    expect(shell.hydratedSession.value).toBeNull();
  });

  it('keeps initShellPersistence idempotent across repeated calls', () => {
    const shell = useWorkspaceShell();
    localStorage.setItem('yonru_model', 'small');

    shell.initShellPersistence();
    expect(shell.whisperModel.value).toBe('small');

    localStorage.setItem('yonru_model', 'tiny');
    shell.initShellPersistence();
    expect(shell.whisperModel.value).toBe('small');
  });

  it('executes stopPolling, isPolling, and resetWorkspace synchronously without loading editor state when unregistered', () => {
    const shell = useWorkspaceShell();
    shell.jobId.value = 'job-99';
    shell.jobStatus.value = 'ready';
    shell.hooks.value = [{ start: 0, end: 10, duration: 10, theme: 'Test' }];
    shell.videoUrl.value = 'http://localhost:8765/video.mp4';
    shell.isMediaLoading.value = true;
    shell.downloadPercent.value = 50;
    shell.hdReady.value = true;

    expect(shell.isPolling()).toBe(false);
    shell.stopPolling();

    shell.resetWorkspace();
    expect(shell.jobId.value).toBeNull();
    expect(shell.jobStatus.value).toBe('idle');
    expect(shell.hooks.value).toEqual([]);
    expect(shell.videoUrl.value).toBeNull();
    expect(shell.isMediaLoading.value).toBe(false);
    expect(shell.downloadPercent.value).toBe(0);
    expect(shell.hdReady.value).toBe(false);
  });

  it('delegates polling, resetWorkspace, analyzeCached, and openReadyClipInEditor to registered editor bridge', async () => {
    const shell = useWorkspaceShell();
    const stopPolling = vi.fn();
    const isPolling = vi.fn(() => true);
    const resetWorkspace = vi.fn();
    const analyzeCached = vi.fn().mockResolvedValue(undefined);
    const openReadyClipInEditor = vi.fn().mockResolvedValue(true);

    registerClipperStateBridge(
      makeBridgeStub({
        stopPolling,
        isPolling,
        resetWorkspace,
        analyzeCached,
        openReadyClipInEditor
      })
    );

    expect(shell.isPolling()).toBe(true);
    shell.stopPolling();
    expect(stopPolling).toHaveBeenCalledTimes(1);

    shell.resetWorkspace();
    expect(resetWorkspace).toHaveBeenCalledTimes(1);

    await shell.analyzeCached('vid-1', false);
    expect(analyzeCached).toHaveBeenCalledWith('vid-1', false, undefined);

    const clip = { folder_name: 'f1', clip_id: 'c1' };
    const router = { push: vi.fn() };
    const ok = await shell.openReadyClipInEditor(clip, router);
    expect(ok).toBe(true);
    expect(openReadyClipInEditor).toHaveBeenCalledWith(clip, router, undefined);
  });

  it('sets isNavigatingToEditor on openReadyClipInEditor and recovers on false return, incomplete clip, or thrown error', async () => {
    const shell = useWorkspaceShell();
    const router = { push: vi.fn() };

    // Incomplete clip returns false immediately without latching overlay
    const incompleteOk = await shell.openReadyClipInEditor(
      { folder_name: '', clip_id: '' },
      router
    );
    expect(incompleteOk).toBe(false);
    expect(shell.isNavigatingToEditor.value).toBe(false);

    // Bridge returning false clears overlay cleanly
    registerClipperStateBridge(
      makeBridgeStub({
        openReadyClipInEditor: vi.fn().mockResolvedValue(false)
      })
    );
    const falseOk = await shell.openReadyClipInEditor(
      { folder_name: 'f1', clip_id: 'c1' },
      router
    );
    expect(falseOk).toBe(false);
    expect(shell.isNavigatingToEditor.value).toBe(false);

    // Bridge throwing error clears overlay and shows error toast
    let seenNavigatingFlag = false;
    registerClipperStateBridge(
      makeBridgeStub({
        openReadyClipInEditor: vi.fn().mockImplementation(async () => {
          seenNavigatingFlag = shell.isNavigatingToEditor.value;
          throw new Error('Clip load failed');
        })
      })
    );

    const throwOk = await shell.openReadyClipInEditor(
      { folder_name: 'f1', clip_id: 'c1' },
      router
    );

    expect(seenNavigatingFlag).toBe(true);
    expect(throwOk).toBe(false);
    expect(shell.isNavigatingToEditor.value).toBe(false);
    expect(shell.toast.value?.type).toBe('error');
    expect(shell.toast.value?.message).toBe('Failed to load clip data');
  });

  it('leaves hdReady false when openReadyClipInEditor receives incomplete clip metadata', async () => {
    const shell = useWorkspaceShell();
    const router = { push: vi.fn() };

    const incompleteOk = await shell.openReadyClipInEditor(
      { folder_name: '', clip_id: '' },
      router
    );
    expect(incompleteOk).toBe(false);
    expect(shell.hdReady.value).toBe(false);
  });

  it('sets hdReady synchronously before lazy-loading editor state on cold start', async () => {
    const shell = useWorkspaceShell();
    const router = { push: vi.fn() };
    expect(shell.hdReady.value).toBe(false);
    expect(shell.downloadPercent.value).toBe(0);

    let resolveDeferred!: (val: boolean) => void;
    const deferredBridgeOpen = vi.fn(
      () =>
        new Promise<boolean>(resolve => {
          resolveDeferred = resolve;
        })
    );
    vi.doMock('../../app/composables/useClipperState', () => ({
      useClipperState: () =>
        makeBridgeStub({
          openReadyClipInEditor: deferredBridgeOpen
        })
    }));

    try {
      const pendingOpen = shell.openReadyClipInEditor(
        { folder_name: 'f1', clip_id: 'c1' },
        router
      );
      expect(shell.isNavigatingToEditor.value).toBe(true);
      expect(shell.hdReady.value).toBe(true);

      await vi.waitFor(() => {
        expect(deferredBridgeOpen).toHaveBeenCalledTimes(1);
      });
      resolveDeferred(true);
      expect(await pendingOpen).toBe(true);
      expect(shell.hdReady.value).toBe(true);
    } finally {
      vi.doUnmock('../../app/composables/useClipperState');
      registerClipperStateBridge(null);
    }
  });

  it('restores hdReady to false when openReadyClipInEditor returns false or throws', async () => {
    const shell = useWorkspaceShell();
    const router = { push: vi.fn() };

    registerClipperStateBridge(
      makeBridgeStub({
        openReadyClipInEditor: vi.fn().mockResolvedValue(false)
      })
    );
    expect(
      await shell.openReadyClipInEditor(
        { folder_name: 'f1', clip_id: 'c1' },
        router
      )
    ).toBe(false);
    expect(shell.hdReady.value).toBe(false);
    expect(shell.isNavigatingToEditor.value).toBe(false);

    registerClipperStateBridge(
      makeBridgeStub({
        openReadyClipInEditor: vi
          .fn()
          .mockRejectedValue(new Error('Clip load failed'))
      })
    );
    expect(
      await shell.openReadyClipInEditor(
        { folder_name: 'f1', clip_id: 'c1' },
        router
      )
    ).toBe(false);
    expect(shell.hdReady.value).toBe(false);
    expect(shell.isNavigatingToEditor.value).toBe(false);
  });

  it('preserves pre-existing hdReady true when openReadyClipInEditor fails', async () => {
    const shell = useWorkspaceShell();
    const router = { push: vi.fn() };
    shell.hdReady.value = true;

    registerClipperStateBridge(
      makeBridgeStub({
        openReadyClipInEditor: vi.fn().mockResolvedValue(false)
      })
    );
    expect(
      await shell.openReadyClipInEditor(
        { folder_name: 'f1', clip_id: 'c1' },
        router
      )
    ).toBe(false);
    expect(shell.hdReady.value).toBe(true);
    expect(shell.isNavigatingToEditor.value).toBe(false);
  });

  it('cancels pending startPolling cleanly if stopPolling runs before lazy load completes', async () => {
    const shell = useWorkspaceShell();
    shell.jobId.value = 'job-race';

    const startPollingSpy = vi.fn();
    vi.doMock('../../app/composables/useClipperState', () => ({
      useClipperState: () =>
        makeBridgeStub({
          startPolling: startPollingSpy
        })
    }));

    try {
      shell.startPolling('analyzing');
      shell.stopPolling();
      await Promise.resolve();
      await Promise.resolve();
      expect(startPollingSpy).not.toHaveBeenCalled();
    } finally {
      vi.doUnmock('../../app/composables/useClipperState');
    }
  });

  it('keeps shell persistence watchers alive after the initializing child component unmounts', async () => {
    vi.resetModules();
    localStorage.clear();
    const nuxtApp = useNuxtApp();
    const originalPayloadState = nuxtApp.payload.state;
    nuxtApp.payload.state = reactive({});

    try {
      const { useWorkspaceShell: useIsolatedWorkspaceShell } =
        await import('../../app/composables/useWorkspaceShell');
      const shell = useIsolatedWorkspaceShell();

      const TransientPage = defineComponent({
        setup() {
          onMounted(() => {
            shell.initPersistence();
          });
          return () => null;
        }
      });

      const wrapper = mount(TransientPage);
      await nextTick();
      wrapper.unmount();

      // Subsequent call from root app.vue is a no-op because initialization is latched
      shell.initPersistence();
      shell.whisperModel.value = 'medium';
      await nextTick();

      expect(localStorage.getItem('yonru_model')).toBe('medium');
    } finally {
      nuxtApp.payload.state = originalPayloadState;
    }
  });

  it('keeps shell computeds and notifier watchers alive after the first calling page component unmounts', async () => {
    vi.resetModules();
    vi.useFakeTimers();
    const nuxtApp = useNuxtApp();
    const originalPayloadState = nuxtApp.payload.state;
    nuxtApp.payload.state = reactive({});

    try {
      const { useWorkspaceShell: useIsolatedWorkspaceShell } =
        await import('../../app/composables/useWorkspaceShell');

      let shell!: ReturnType<typeof useIsolatedWorkspaceShell>;
      const TransientHomePage = defineComponent({
        setup() {
          shell = useIsolatedWorkspaceShell();
          return () => null;
        }
      });

      const wrapper = mount(TransientHomePage);
      await nextTick();
      expect(shell.canRetryLastAnalysis.value).toBe(false);

      wrapper.unmount();

      shell.lastAnalysisRequest.value = {
        type: 'url',
        force: false,
        url: 'https://youtube.com/watch?v=scope123'
      };
      expect(shell.canRetryLastAnalysis.value).toBe(true);

      shell.lastAnalysisRequest.value = null;
      expect(shell.canRetryLastAnalysis.value).toBe(false);

      shell.showToast('Survives shell unmount');
      vi.advanceTimersByTime(3000);
      expect(shell.toast.value).toBeNull();
    } finally {
      vi.useRealTimers();
      nuxtApp.payload.state = originalPayloadState;
    }
  });

  it('leaves isNavigatingToEditor false while setting hdReady true when opening an already-hydrated clip', async () => {
    const shell = useWorkspaceShell();
    const router = { push: vi.fn() };
    const bridgeOpen = vi.fn().mockResolvedValue(true);

    shell.hydratedSession.value = {
      folderName: 'f1',
      clipId: 'c1',
      jobId: 'job-hyd'
    };
    shell.jobId.value = 'job-hyd';
    shell.jobStatus.value = 'ready';
    shell.isMediaLoading.value = false;
    shell.videoUrl.value = '/assets/clips/f1/c1/video.mp4';
    shell.hdReady.value = false;
    shell.isNavigatingToEditor.value = false;

    let navigatingDuringBridgeCall: boolean | null = null;
    registerClipperStateBridge(
      makeBridgeStub({
        openReadyClipInEditor: bridgeOpen.mockImplementation(async () => {
          navigatingDuringBridgeCall = shell.isNavigatingToEditor.value;
          return true;
        })
      })
    );

    const ok = await shell.openReadyClipInEditor(
      { folder_name: 'f1', clip_id: 'c1' },
      router
    );

    expect(ok).toBe(true);
    expect(shell.hdReady.value).toBe(true);
    expect(navigatingDuringBridgeCall).toBe(false);
    expect(shell.isNavigatingToEditor.value).toBe(false);
  });
});
