// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { ref } from 'vue';
import editor from '../../app/pages/editor.vue';
import {
  CATALOG_KEYS,
  getWorkspaceCatalogCache,
  type CatalogChangeEvent
} from '../../app/utils/workspaceCatalogCache';

enableAutoUnmount(afterEach);

import { useRouter } from '#imports';

const mockJobStatus = ref('idle');
const mockJobError = ref<string | null>(null);
const mockHasLocalVideo = ref(false);
const mockDownloadPercent = ref(0);
const mockIsMediaLoading = ref(false);
const mockIsPlaying = ref(false);
const mockFlushSessionSaves = vi.fn().mockResolvedValue(undefined);
const mockActiveHook = ref<any>(null);
const mockExtractClip = vi.fn();
const mockSubtitleMode = ref('word');
const mockSubtitlesEnabled = ref(true);
const mockToggleSubtitles = vi.fn();
const mockOutputUrl = ref<string | null>(null);
const mockIsRenderPreviewActive = computed(() => Boolean(mockOutputUrl.value));
const mockIsEditorLocked = computed(
  () => mockIsRenderPreviewActive.value || mockJobStatus.value === 'rendering'
);
const mockFolderName = ref('test_folder');
const mockClipId = ref('');
const mockSavedHooks = ref<any[]>([]);
const mockHooks = ref<any[]>([]);
const mockCachedVideos = ref<any[]>([]);
const mockFetchCached = vi.fn().mockResolvedValue(undefined);
const mockFetchSavedHooks = vi.fn().mockResolvedValue(undefined);
const mockFetchReadyClips = vi.fn().mockResolvedValue([]);
const mockInvalidateReadyClipsCache = vi.fn(() => {
  getWorkspaceCatalogCache().invalidate(CATALOG_KEYS.readyClips);
});
const mockRenderStatus = ref('idle');
let includeFetchReadyClips = true;
const mockStartPolling = vi.fn();
const mockStopPolling = vi.fn();
const mockActivateClipSession = vi
  .fn()
  .mockResolvedValue({ action: 'started_polling' });

// Mock useRoute from #imports but preserve other auto-imports (like useRouter)
vi.mock('#imports', async importOriginal => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    useRoute: () => ({
      query: {
        job_id: 'job-123',
        folder: 'test_folder',
        clip_id: '10_20_test'
      }
    })
  };
});

// Mock useClipperState using relative path
vi.mock('../../app/composables/useClipperState', () => ({
  useClipperState: () => ({
    cachedVideos: mockCachedVideos,
    lastAccessedVideo: { value: null },
    lastAccessedClip: { value: null },
    videoTitle: { value: '' },
    jobStatus: mockJobStatus,
    jobError: mockJobError,
    hasLocalVideo: mockHasLocalVideo,
    downloadPercent: mockDownloadPercent,
    whisperModel: { value: 'base' },
    isNavigatingToEditor: { value: false },
    isMediaLoading: mockIsMediaLoading,
    fetchCached: mockFetchCached,
    fetchSavedHooks: mockFetchSavedHooks,
    ...(includeFetchReadyClips ? { fetchReadyClips: mockFetchReadyClips } : {}),
    invalidateReadyClipsCache: mockInvalidateReadyClipsCache,
    activateClipSession: mockActivateClipSession,
    initPersistence: vi.fn(),
    stopPolling: mockStopPolling,
    startPolling: mockStartPolling,
    isPlaying: mockIsPlaying,
    flushSessionSaves: mockFlushSessionSaves,
    renderStatus: mockRenderStatus,
    outputUrl: mockOutputUrl,
    isRenderPreviewActive: mockIsRenderPreviewActive,
    isEditorLocked: mockIsEditorLocked,
    jobId: { value: '' },
    folderName: mockFolderName,
    clipId: mockClipId,
    savedHooks: mockSavedHooks,
    hooks: mockHooks,
    activeHook: mockActiveHook,
    extractClip: mockExtractClip,
    subtitleMode: mockSubtitleMode,
    subtitlesEnabled: mockSubtitlesEnabled,
    toggleSubtitles: mockToggleSubtitles,
    formatDuration: (sec: number) =>
      `${Math.floor(sec / 60)}:${Math.floor(sec % 60)
        .toString()
        .padStart(2, '0')}`
  })
}));

describe('Editor Page', () => {
  beforeEach(() => {
    mockJobStatus.value = 'idle';
    mockJobError.value = null;
    mockHasLocalVideo.value = false;
    mockDownloadPercent.value = 0;
    mockIsMediaLoading.value = false;
    mockIsPlaying.value = false;
    mockFlushSessionSaves.mockClear();
    mockActiveHook.value = null;
    mockExtractClip.mockReset();
    mockFolderName.value = 'test_folder';
    mockClipId.value = '';
    mockSavedHooks.value = [];
    mockHooks.value = [];
    mockCachedVideos.value = [];
    mockFetchCached.mockClear();
    mockFetchSavedHooks.mockClear();
    mockFetchReadyClips.mockClear();
    mockInvalidateReadyClipsCache.mockClear();
    mockRenderStatus.value = 'idle';
    includeFetchReadyClips = true;
    mockStartPolling.mockClear();
    mockStopPolling.mockClear();
    mockActivateClipSession.mockClear();
    mockActivateClipSession.mockResolvedValue({ action: 'started_polling' });
  });

  it('renders successfully', () => {
    const wrapper = mount(editor, {
      global: {
        stubs: {
          HomeSidebar: true,
          SidebarSettings: true,
          VideoPreview: true,
          TimelinePanel: true,
          TimelineEditor: true,
          BlacklistSettings: true,
          TranscriptEditor: true,
          AuditLogsPanel: true,
          RenderingOverlay: true,
          Icon: true
        }
      }
    });
    expect(wrapper.exists()).toBe(true);
  });

  it('keeps HomeSidebar locked to editor activeView without duplicate router push when navigating away', async () => {
    const router = useRouter();
    const pushSpy = vi.spyOn(router, 'push');

    const wrapper = mount(editor, {
      global: {
        stubs: {
          HomeSidebar: {
            name: 'HomeSidebar',
            props: ['activeView'],
            emits: ['update:activeView'],
            template: '<div data-testid="home-sidebar-stub" />'
          },
          SidebarSettings: true,
          VideoPreview: true,
          TimelinePanel: true,
          TimelineEditor: true,
          BlacklistSettings: true,
          TranscriptEditor: true,
          AuditLogsPanel: true,
          RenderingOverlay: true,
          Icon: true
        }
      }
    });

    await wrapper.vm.$nextTick();

    const homeSidebar = wrapper.findComponent({ name: 'HomeSidebar' });
    expect(homeSidebar.props('activeView')).toBe('editor');

    homeSidebar.vm.$emit('update:activeView', 'prompts');
    await wrapper.vm.$nextTick();

    expect(homeSidebar.props('activeView')).toBe('editor');
    expect(pushSpy).not.toHaveBeenCalled();

    homeSidebar.vm.$emit('update:activeView', 'home');
    await wrapper.vm.$nextTick();
    homeSidebar.vm.$emit('update:activeView', 'changelog');
    await wrapper.vm.$nextTick();

    expect(homeSidebar.props('activeView')).toBe('editor');
    expect(pushSpy).not.toHaveBeenCalled();

    // Trigger keep-alive activated hooks
    const instance = wrapper.vm.$.vnode.component as Record<
      string,
      unknown
    > | null;
    if (instance && Array.isArray(instance.a)) {
      instance.a.forEach((hook: unknown) => {
        if (typeof hook === 'function') {
          hook();
        }
      });
    }

    await wrapper.vm.$nextTick();

    expect(homeSidebar.props('activeView')).toBe('editor');
    pushSpy.mockRestore();
  });

  it('displays the error overlay when jobStatus is error and allows back/retry', async () => {
    mockJobStatus.value = 'error';
    mockJobError.value = 'Failed to extract audio stream';
    mockActiveHook.value = { theme: 'Test Hook Theme', start: 10, end: 20 };

    const router = useRouter();
    const pushSpy = vi.spyOn(router, 'push');

    const wrapper = mount(editor, {
      global: {
        stubs: {
          HomeSidebar: true,
          SidebarSettings: true,
          VideoPreview: true,
          TimelinePanel: true,
          TimelineEditor: true,
          BlacklistSettings: true,
          TranscriptEditor: true,
          AuditLogsPanel: true,
          RenderingOverlay: true,
          Icon: true
        }
      }
    });

    // Check that overlay text matches the error
    expect(wrapper.text()).toContain('Extraction Failed');
    expect(wrapper.text()).toContain('Failed to extract audio stream');

    // Find back & retry buttons
    const buttons = wrapper.findAll('button');
    const backBtn = buttons.find(b => b.text().includes('Go Back'));
    const retryBtn = buttons.find(b => b.text().includes('Retry Fetch'));

    expect(backBtn).toBeDefined();
    expect(retryBtn).toBeDefined();

    // Clicking Go Back resets error states and navigates home
    await backBtn!.trigger('click');
    expect(mockJobStatus.value).toBe('idle');
    expect(mockJobError.value).toBeNull();
    expect(pushSpy).toHaveBeenCalledWith('/');

    // Reset and check retry
    mockJobStatus.value = 'error';
    mockJobError.value = 'Failed to extract audio stream';
    await retryBtn!.trigger('click');
    expect(mockExtractClip).toHaveBeenCalledWith(mockActiveHook.value);
  });

  it('retains the loading overlay visibility for 800ms after job status transitions to ready', async () => {
    vi.useFakeTimers();
    mockJobStatus.value = 'cutting';

    const wrapper = mount(editor, {
      global: {
        stubs: {
          HomeSidebar: true,
          SidebarSettings: true,
          VideoPreview: true,
          TimelinePanel: true,
          TimelineEditor: true,
          BlacklistSettings: true,
          TranscriptEditor: true,
          AuditLogsPanel: true,
          RenderingOverlay: true,
          Icon: true
        }
      }
    });

    // With status 'cutting', the overlay must be visible
    expect(wrapper.find('.bg-\\[\\#060608\\]\\/95').isVisible()).toBe(true);

    // Now transition to ready
    mockJobStatus.value = 'ready';
    await wrapper.vm.$nextTick();

    // Even though it transitioned to ready, the overlay should still be visible because of the 800ms delay
    expect(wrapper.find('.bg-\\[\\#060608\\]\\/95').isVisible()).toBe(true);

    // Advance by 799ms - should still be visible
    vi.advanceTimersByTime(799);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.bg-\\[\\#060608\\]\\/95').isVisible()).toBe(true);

    // Advance to 800ms - should finally trigger timeout and set state to false
    vi.advanceTimersByTime(1);
    await wrapper.vm.$nextTick();

    // Check state value directly
    const isOverlayVisibleState = useState<boolean>('isOverlayVisible');
    expect(isOverlayVisibleState.value).toBe(false);

    vi.useRealTimers();
  });

  it('hides the Ready badge for the active hook while a job is cutting/transcribing/queued', async () => {
    // 1. Set up a hook and a matching ready clip
    const hook = {
      start: 10,
      end: 20,
      theme: 'Test Active Hook',
      transcript_quote: ''
    };
    mockHooks.value = [hook];
    mockFolderName.value = 'test_folder';

    // Set up readyClips to contain a matching clip on disk
    // A matching clip name uses: Math.floor(hook.start - safetyBuffer) or hook.start, etc.
    // By default, safetyBuffer is 2.0. So 10 - 2 = 8.
    const matchingClipId = '8_20_Test_Active_Hook';
    const readyClipsState = useState<any[]>('readyClips', () => []);
    readyClipsState.value = [
      { folder_name: 'test_folder', clip_id: matchingClipId }
    ];

    // 2. Mount the editor page
    const wrapper = mount(editor, {
      global: {
        stubs: {
          HomeSidebar: true,
          SidebarSettings: true,
          VideoPreview: true,
          TimelinePanel: true,
          TimelineEditor: true,
          BlacklistSettings: true,
          TranscriptEditor: true,
          AuditLogsPanel: true,
          RenderingOverlay: true,
          Icon: true
        }
      }
    });

    // Wait for nextTick for state to propagate
    await wrapper.vm.$nextTick();

    // 3. Since jobStatus is 'idle', the hook should be considered rendered/ready (since matching clip is in readyClips)
    const getHookButton = () =>
      wrapper
        .findAll('button')
        .find(b => b.text().includes('Test Active Hook'));
    expect(getHookButton()).toBeDefined();
    expect(getHookButton()!.text()).toContain('Ready');

    // 4. Now, simulate the user running a fetch job for this hook
    mockJobStatus.value = 'fetching';
    mockActiveHook.value = hook;
    mockClipId.value = ''; // Reset when starting job

    await wrapper.vm.$nextTick();

    // 5. The hook is now currently being processed by the active job.
    // The "Ready" badge MUST NOT be displayed!
    expect(getHookButton()!.text()).not.toContain('Ready');

    // Also verify Cutting hides the Ready badge similarly
    mockJobStatus.value = 'cutting';
    await wrapper.vm.$nextTick();
    expect(getHookButton()!.text()).not.toContain('Ready');

    // 6. Once the job transitions to 'ready', the badge should reappear
    mockJobStatus.value = 'ready';
    await wrapper.vm.$nextTick();
    expect(getHookButton()!.text()).toContain('Ready');
  });

  it('renders Floating Subtitle Panel as a 500px far-right overlay and dismisses on ESC key', async () => {
    mockActiveHook.value = {
      theme: 'Test Floating Overlay Hook',
      start: 10,
      end: 25,
      transcript_quote: 'Testing far right overlay panel positioning'
    };

    const wrapper = mount(editor, {
      global: {
        stubs: {
          HomeSidebar: true,
          SidebarSettings: true,
          VideoPreview: true,
          TimelineEditor: true,
          BlacklistSettings: true,
          ContentAuditPanel: true,
          CoverEditor: true,
          Icon: true
        }
      }
    });

    await wrapper.vm.$nextTick();

    // Open Floating Subtitle Panel via action button
    const actionBtn = wrapper
      .findAll('button')
      .find(b => b.html().includes('ri:edit-box-line'));
    if (actionBtn) {
      await actionBtn.trigger('click');
    } else {
      // Fallback: click first button if Icon stub renders differently
      const firstBtn = wrapper.find('button');
      if (firstBtn.exists()) await firstBtn.trigger('click');
    }
    await wrapper.vm.$nextTick();

    // Find Floating Subtitle Panel container
    const panel = wrapper.find('.w-\\[500px\\]');
    expect(panel.exists()).toBe(true);
    expect(panel.classes()).toContain('right-0');
    expect(panel.classes()).toContain('top-0');
    expect(panel.classes()).toContain('bottom-0');
    expect(panel.classes()).toContain('rounded-3xl');
    expect(panel.classes()).toContain('z-40');
    expect(panel.text()).toContain('ON');

    const toggleBtn = panel.find('button[title="Disable Subtitles"]');
    expect(toggleBtn.exists()).toBe(true);
    await toggleBtn.trigger('click');
    expect(mockToggleSubtitles).toHaveBeenCalled();

    mockSubtitlesEnabled.value = false;
    await wrapper.vm.$nextTick();
    expect(panel.text()).toContain('OFF');
    expect(panel.text()).toContain(
      'Subtitles are hidden from preview & export'
    );

    // Simulate ESC key press to dismiss panel
    const escEvent = new KeyboardEvent('keydown', { key: 'Escape' });
    window.dispatchEvent(escEvent);
    await wrapper.vm.$nextTick();

    expect(wrapper.find('.w-\\[500px\\]').exists()).toBe(false);
  });

  it('auto-dismisses floating subtitle panel and dims action rail when preview mode becomes active', async () => {
    mockOutputUrl.value = null;
    const hook = {
      start: 10,
      end: 20,
      theme: 'Test Active Hook',
      transcript_quote: ''
    };
    mockHooks.value = [hook];
    mockActiveHook.value = hook;

    const wrapper = mount(editor, {
      global: {
        stubs: {
          HomeSidebar: true,
          SidebarSettings: true,
          VideoPreview: true,
          TimelineEditor: true,
          EditorPipelineOverlay: true,
          EditorRenderProgressOverlay: true,
          EditorHooksListPanel: true,
          BlacklistSettings: true,
          Icon: true
        }
      }
    });

    await wrapper.vm.$nextTick();

    // Open Floating Subtitle Panel
    const actionBtn = wrapper
      .findAll('button')
      .find(b => b.html().includes('ri:edit-box-line'));
    if (actionBtn) {
      await actionBtn.trigger('click');
    } else {
      const firstBtn = wrapper.find('button');
      if (firstBtn.exists()) await firstBtn.trigger('click');
    }
    await wrapper.vm.$nextTick();

    expect(wrapper.find('.w-\\[500px\\]').exists()).toBe(true);

    // Now activate render preview mode
    mockOutputUrl.value = 'http://localhost:8000/static/output/rendered.mp4';
    await wrapper.vm.$nextTick();

    // Floating panel must be automatically closed
    expect(wrapper.find('.w-\\[500px\\]').exists()).toBe(false);

    // Reset outputUrl
    mockOutputUrl.value = null;
  });

  it('resizes the bottom timeline panel height via accessible drag handle and keyboard arrows within clamped bounds', async () => {
    const wrapper = mount(editor, {
      global: {
        stubs: {
          HomeSidebar: true,
          SidebarSettings: true,
          VideoPreview: true,
          TimelineEditor: true,
          EditorPipelineOverlay: true,
          EditorRenderProgressOverlay: true,
          EditorHooksListPanel: true,
          BlacklistSettings: true,
          Icon: true
        }
      }
    });

    const handle = wrapper.find('[data-testid="timeline-resize-handle"]');
    expect(handle.exists()).toBe(true);
    expect(handle.attributes('type')).toBe('button');

    const panel = wrapper.find('[data-testid="timeline-panel-container"]');
    expect(panel.exists()).toBe(true);

    // Drag upward by 60px -> height increases from 256 to 316
    await handle.trigger('pointerdown', { button: 0, clientY: 600 });
    window.dispatchEvent(new PointerEvent('pointermove', { clientY: 540 }));
    await wrapper.vm.$nextTick();
    expect(panel.attributes('style')).toContain('height: 316px');

    window.dispatchEvent(new PointerEvent('pointerup'));

    // Dragging extreme distances clamps to [180px, min(520px, 60% viewportHeight)]
    const expectedMax = Math.min(520, Math.round(window.innerHeight * 0.6));
    await handle.trigger('pointerdown', { button: 0, clientY: 600 });
    window.dispatchEvent(new PointerEvent('pointermove', { clientY: 0 }));
    await wrapper.vm.$nextTick();
    expect(panel.attributes('style')).toContain(`height: ${expectedMax}px`);
    window.dispatchEvent(new PointerEvent('pointerup'));

    // Keyboard ArrowDown decreases height and dragging down clamps at 180px
    await handle.trigger('keydown.down');
    await wrapper.vm.$nextTick();
    expect(panel.attributes('style')).toContain(
      `height: ${expectedMax - 16}px`
    );

    await handle.trigger('pointerdown', { button: 0, clientY: 200 });
    window.dispatchEvent(new PointerEvent('pointermove', { clientY: 2000 }));
    await wrapper.vm.$nextTick();
    expect(panel.attributes('style')).toContain('height: 180px');
    window.dispatchEvent(new PointerEvent('pointerup'));
  });

  it('pauses playback, detaches global keydown, and flushes pending saves on keepalive deactivation', async () => {
    mockActiveHook.value = {
      theme: 'Keepalive Test Hook',
      start: 10,
      end: 25,
      transcript_quote: 'Testing deactivation cleanup'
    };
    mockIsPlaying.value = true;

    const wrapper = mount(editor, {
      global: {
        stubs: {
          HomeSidebar: true,
          SidebarSettings: true,
          VideoPreview: true,
          TimelineEditor: true,
          BlacklistSettings: true,
          ContentAuditPanel: true,
          CoverEditor: true,
          Icon: true
        }
      }
    });
    await wrapper.vm.$nextTick();

    // Open floating panel
    const actionBtn = wrapper
      .findAll('button')
      .find(b => b.html().includes('ri:edit-box-line'));
    if (actionBtn) {
      await actionBtn.trigger('click');
    } else {
      await wrapper.find('button').trigger('click');
    }
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.w-\\[500px\\]').exists()).toBe(true);

    const instance = wrapper.vm.$.vnode.component as {
      da?: Array<() => void>;
      a?: Array<() => void>;
    } | null;
    expect(instance?.da?.length).toBeGreaterThan(0);

    // Deactivate route -> stops playback, flushes saves, detaches Escape keydown
    instance?.da?.forEach(hook => hook());
    await wrapper.vm.$nextTick();

    expect(mockIsPlaying.value).toBe(false);
    expect(mockFlushSessionSaves).toHaveBeenCalledTimes(1);

    // Escape pressed off-route should NOT close the panel
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.w-\\[500px\\]').exists()).toBe(true);

    // Re-activate route -> Escape listener reattaches cleanly
    instance?.a?.forEach(hook => hook());
    await wrapper.vm.$nextTick();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.w-\\[500px\\]').exists()).toBe(false);
  });

  it('skips redundant polling, ready-clips double fetch, savedHooks, and cached fetch when already hydrated', async () => {
    const router = useRouter();
    await router.replace({
      query: {
        job_id: 'job-123',
        folder: 'test_folder',
        clip_id: '10_20_test'
      }
    });

    mockJobStatus.value = 'ready';
    mockActivateClipSession.mockResolvedValueOnce({
      action: 'already_hydrated'
    });
    mockCachedVideos.value = [
      {
        video_id: 'v1',
        title: 'Existing',
        duration: 60,
        folder_name: 'test_folder'
      }
    ];
    mockSavedHooks.value = [{ start: 10, end: 20, theme: 'Saved Hook' }];

    const wrapper = mount(editor, {
      global: {
        stubs: {
          HomeSidebar: true,
          SidebarSettings: true,
          VideoPreview: true,
          TimelinePanel: true,
          TimelineEditor: true,
          BlacklistSettings: true,
          TranscriptEditor: true,
          AuditLogsPanel: true,
          RenderingOverlay: true,
          Icon: true
        }
      }
    });

    await wrapper.vm.$nextTick();
    await Promise.resolve();

    expect(mockActivateClipSession).toHaveBeenCalledWith({
      jobId: 'job-123',
      folderName: 'test_folder',
      clipId: '10_20_test'
    });
    expect(mockStartPolling).not.toHaveBeenCalled();
    expect(mockFetchReadyClips).toHaveBeenCalledTimes(1);
    expect(mockFetchCached).not.toHaveBeenCalled();
    expect(mockFetchSavedHooks).not.toHaveBeenCalled();

    // Transitioning to ready later forces a refresh once
    mockFetchReadyClips.mockClear();
    mockJobStatus.value = 'cutting';
    await wrapper.vm.$nextTick();
    mockJobStatus.value = 'ready';
    await wrapper.vm.$nextTick();
    expect(mockFetchReadyClips).toHaveBeenCalledTimes(1);
    expect(mockFetchReadyClips).toHaveBeenCalledWith({
      force: true,
      silent: true
    });

    await router.replace({ query: {} });
  });

  it('keeps the floating subtitle panel open when Escape is pressed while a native modal dialog is open', async () => {
    mockActiveHook.value = {
      theme: 'Dialog Escape Guard Hook',
      start: 10,
      end: 25,
      transcript_quote: 'Testing Escape guard when native dialog is open'
    };

    const wrapper = mount(editor, {
      global: {
        stubs: {
          HomeSidebar: true,
          SidebarSettings: true,
          VideoPreview: true,
          TimelineEditor: true,
          BlacklistSettings: true,
          ContentAuditPanel: true,
          CoverEditor: true,
          Icon: true
        }
      }
    });

    await wrapper.vm.$nextTick();

    const actionBtn = wrapper
      .findAll('button')
      .find(b => b.html().includes('ri:edit-box-line'));
    if (actionBtn) {
      await actionBtn.trigger('click');
    } else {
      await wrapper.find('button').trigger('click');
    }
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.w-\\[500px\\]').exists()).toBe(true);

    const openDialog = document.createElement('dialog');
    openDialog.setAttribute('open', '');
    document.body.appendChild(openDialog);

    try {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await wrapper.vm.$nextTick();
      expect(wrapper.find('.w-\\[500px\\]').exists()).toBe(true);
    } finally {
      openDialog.remove();
    }

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await wrapper.vm.$nextTick();
    expect(wrapper.find('.w-\\[500px\\]').exists()).toBe(false);
  });

  it('invalidates readyClips and invokes forced silent fetchReadyClips when renderStatus hits done or jobStatus transitions to ready, with no raw $fetch fallback', async () => {
    const rawFetchSpy = vi.fn().mockResolvedValue({ clips: [] });
    vi.stubGlobal('$fetch', rawFetchSpy);

    const cache = getWorkspaceCatalogCache();
    const events: CatalogChangeEvent[] = [];
    const unsubscribe = cache.subscribe(CATALOG_KEYS.readyClips, event => {
      events.push(event);
    });

    const wrapper = mount(editor, {
      global: {
        stubs: {
          HomeSidebar: true,
          SidebarSettings: true,
          VideoPreview: true,
          TimelinePanel: true,
          TimelineEditor: true,
          BlacklistSettings: true,
          TranscriptEditor: true,
          AuditLogsPanel: true,
          RenderingOverlay: true,
          Icon: true
        }
      }
    });
    await wrapper.vm.$nextTick();
    mockFetchReadyClips.mockClear();
    mockInvalidateReadyClipsCache.mockClear();

    // 1. renderStatus === 'done' invalidates readyClips and forces silent refresh
    cache.prime(CATALOG_KEYS.readyClips, [{ clip_id: 'stale-render' }]);
    mockRenderStatus.value = 'done';
    await wrapper.vm.$nextTick();
    expect(mockInvalidateReadyClipsCache).toHaveBeenCalledTimes(1);
    expect(cache.hasFresh(CATALOG_KEYS.readyClips)).toBe(false);
    expect(mockFetchReadyClips).toHaveBeenCalledWith({
      force: true,
      silent: true
    });

    // 2. jobStatus transitioning to 'ready' invalidates readyClips and forces silent refresh
    mockFetchReadyClips.mockClear();
    mockInvalidateReadyClipsCache.mockClear();
    cache.prime(CATALOG_KEYS.readyClips, [{ clip_id: 'stale-extract' }]);
    mockJobStatus.value = 'cutting';
    await wrapper.vm.$nextTick();
    mockJobStatus.value = 'ready';
    await wrapper.vm.$nextTick();
    expect(mockInvalidateReadyClipsCache).toHaveBeenCalledTimes(1);
    expect(cache.hasFresh(CATALOG_KEYS.readyClips)).toBe(false);
    expect(mockFetchReadyClips).toHaveBeenCalledWith({
      force: true,
      silent: true
    });
    expect(events.filter(e => e.type === 'invalidate')).toHaveLength(2);
    unsubscribe();

    // 3. Even if state.fetchReadyClips is absent, no raw $fetch('/api/ready-clips') fallback runs
    includeFetchReadyClips = false;
    const wrapperWithoutDelegate = mount(editor, {
      global: {
        stubs: {
          HomeSidebar: true,
          SidebarSettings: true,
          VideoPreview: true,
          TimelinePanel: true,
          TimelineEditor: true,
          BlacklistSettings: true,
          TranscriptEditor: true,
          AuditLogsPanel: true,
          RenderingOverlay: true,
          Icon: true
        }
      }
    });
    await wrapperWithoutDelegate.vm.$nextTick();
    mockRenderStatus.value = 'rendering';
    await wrapperWithoutDelegate.vm.$nextTick();
    mockRenderStatus.value = 'done';
    await wrapperWithoutDelegate.vm.$nextTick();

    const readyClipFetchCalls = rawFetchSpy.mock.calls.filter(call =>
      String(call[0]).includes('/api/ready-clips')
    );
    expect(readyClipFetchCalls).toHaveLength(0);
    vi.unstubAllGlobals();
  });

  it('does not re-trigger extractClip when restoring an already-active fetching job', async () => {
    const router = useRouter();
    await router.replace({
      query: {
        job_id: 'job-123',
        folder: 'test_folder',
        hook_index: '0'
      }
    });
    const hook = { start: 10, end: 25, theme: 'Active Hook', score: 9 };
    mockHooks.value = [hook];
    mockJobStatus.value = 'fetching';
    mockActivateClipSession.mockResolvedValueOnce({
      action: 'already_polling'
    });

    const wrapper = mount(editor, {
      global: {
        stubs: {
          HomeSidebar: true,
          SidebarSettings: true,
          VideoPreview: true,
          TimelinePanel: true,
          TimelineEditor: true,
          BlacklistSettings: true,
          TranscriptEditor: true,
          AuditLogsPanel: true,
          RenderingOverlay: true,
          Icon: true
        }
      }
    });

    await flushPromises();

    expect(mockActiveHook.value).toEqual(hook);
    expect(mockExtractClip).not.toHaveBeenCalled();
  });
});
