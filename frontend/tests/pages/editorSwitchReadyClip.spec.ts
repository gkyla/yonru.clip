// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { nextTick, reactive, watch } from 'vue';
import { useState } from '#app';
import editor from '../../app/pages/editor.vue';
import { useClipperState } from '../../app/composables/useClipperState';
import type { Hook, ReadyClip, TimelineTrack } from '../../app/types/clipper';

enableAutoUnmount(afterEach);

const mockRouteQuery = reactive<Record<string, string>>({
  folder: 'test_folder',
  clip_id: '8_25_Hook_A',
  hook_index: '0',
  tab: 'generated'
});

const mockRouter = {
  push: vi.fn().mockResolvedValue(undefined),
  replace: vi.fn((loc: { query?: Record<string, unknown> }) => {
    if (loc?.query) {
      for (const key of Object.keys(mockRouteQuery)) {
        if (!(key in loc.query)) {
          Reflect.deleteProperty(mockRouteQuery, key);
        }
      }
      for (const [k, v] of Object.entries(loc.query)) {
        if (v !== undefined && v !== null) {
          mockRouteQuery[k] = String(v);
        }
      }
    }
    return Promise.resolve();
  })
};

vi.mock('#imports', async importOriginal => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useRoute: () => ({ query: mockRouteQuery }),
    useRouter: () => mockRouter
  };
});

vi.mock('#app/composables/router', async importOriginal => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useRoute: () => ({ query: mockRouteQuery }),
    useRouter: () => mockRouter
  };
});

interface SnapshotRecord {
  phase: 'sync' | 'post';
  isOverlayVisible: boolean;
  jobStatus: string;
  isMediaLoading: boolean;
  clipId: string | null;
  overlayDisplayStyle: string | undefined;
  overlayHeading: string | null;
  overlayHasCuttingHook: boolean;
  hookBHasReadyBadge: boolean;
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function mountEditorWithRealHooksAndOverlay() {
  return mount(editor, {
    global: {
      stubs: {
        HomeSidebar: true,
        SidebarSettings: true,
        EditorRenderProgressOverlay: true,
        VideoPreview: true,
        EditorActionRail: true,
        EditorFloatingPanel: true,
        TimelineEditor: true,
        BlacklistSettings: true,
        ContentAuditPanel: true,
        Icon: true,
        NuxtIcon: true
      }
    }
  });
}

describe('Editor ready-clip switching & Clip Preparation Overlay lifecycle', () => {
  const hookA: Hook = {
    start: 10,
    end: 25,
    theme: 'Hook A',
    transcript_quote: 'Quote A',
    virality_score: 90
  };

  const hookB: Hook = {
    start: 30,
    end: 45,
    theme: 'Hook B',
    transcript_quote: 'Quote B',
    virality_score: 85
  };

  const hookC: Hook = {
    start: 60,
    end: 80,
    theme: 'Hook C',
    transcript_quote: 'Quote C',
    virality_score: 82
  };

  const readyClipsFixture: ReadyClip[] = [
    {
      folder_name: 'test_folder',
      clip_id: '8_25_Hook_A',
      duration: 15,
      created_at: '2026-01-01T00:00:00Z'
    },
    {
      folder_name: 'test_folder',
      clip_id: '28_45_Hook_B',
      duration: 17,
      created_at: '2026-01-01T00:00:01Z'
    }
  ];

  let fetchHandler: (
    url: string,
    opts?: { method?: string; body?: Record<string, unknown> }
  ) => Promise<unknown>;

  beforeEach(() => {
    localStorage.clear();
    mockRouter.push.mockClear();
    mockRouter.replace.mockClear();
    for (const key of Object.keys(mockRouteQuery)) {
      Reflect.deleteProperty(mockRouteQuery, key);
    }
    mockRouteQuery.folder = 'test_folder';
    mockRouteQuery.clip_id = '8_25_Hook_A';
    mockRouteQuery.hook_index = '0';
    mockRouteQuery.tab = 'generated';

    fetchHandler = async (url: string, opts?: { method?: string }) => {
      if (url.includes('/api/clip-session/') && opts?.method === 'PUT') {
        return {
          status: 'ok',
          folder_name: 'test_folder',
          clip_id: '8_25_Hook_A'
        };
      }
      if (url.includes('/api/ready-clips')) {
        return { clips: [...readyClipsFixture] };
      }
      if (url.includes('/api/cached/') && url.includes('/saved_hooks')) {
        return { saved_hooks: [] };
      }
      if (url.includes('/api/cached')) {
        return {
          videos: [
            {
              video_id: 'vid-1',
              title: 'Source Video',
              duration: 120,
              folder_name: 'test_folder'
            }
          ],
          total: 1,
          has_more: false
        };
      }
      if (url.includes('/api/load-ready-clip')) {
        return {
          job_id: 'job-2',
          status: 'ready',
          clip: {
            asset_url: '/assets/clips/test_folder/28_45_Hook_B/video.mp4',
            duration: 17,
            start: 28,
            end: 45,
            theme: 'Hook B',
            transcript_quote: 'Quote B'
          },
          session: {
            folder_name: 'test_folder',
            clip_id: '28_45_Hook_B',
            transcript: [],
            style_settings: {},
            timeline: [],
            history: { undo_stack: [], redo_stack: [] },
            cover_config: { enabled: false },
            crop_map: [],
            asset_url: '/assets/clips/test_folder/28_45_Hook_B/video.mp4'
          }
        };
      }
      return { status: 'ok' };
    };

    vi.stubGlobal(
      '$fetch',
      vi.fn((url: string, opts?: { method?: string }) =>
        fetchHandler(String(url), opts)
      )
    );

    const state = useClipperState();
    state.stopPolling();
    state.clearHydratedSession();
    state.invalidateReadyClipsCache();

    const isOverlayVisible = useState<boolean>('isOverlayVisible', () => false);
    const readyClips = useState<ReadyClip[]>('readyClips', () => []);
    const hydratedSession = useState<{
      folderName: string;
      clipId: string;
      jobId?: string | null;
    } | null>('hydratedSession', () => null);

    isOverlayVisible.value = false;
    readyClips.value = [...readyClipsFixture];
    state.folderName.value = 'test_folder';
    state.clipId.value = '8_25_Hook_A';
    state.jobId.value = 'job-1';
    state.jobStatus.value = 'ready';
    state.jobError.value = null;
    state.isMediaLoading.value = false;
    state.isSwitchingClip.value = false;
    state.isNavigatingToEditor.value = false;
    state.isPlaying.value = false;
    state.videoUrl.value = '/assets/clips/test_folder/8_25_Hook_A/video.mp4';
    state.hooks.value = [hookA, hookB, hookC];
    state.savedHooks.value = [];
    state.activeHook.value = hookA;
    hydratedSession.value = {
      folderName: 'test_folder',
      clipId: '8_25_Hook_A',
      jobId: 'job-1'
    };
  });

  afterEach(async () => {
    const state = useClipperState();
    state.stopPolling();
    await flushPromises();
    await nextTick();
    vi.useRealTimers();
  });

  it('never opens Clip Preparation Overlay or flashes Cutting Hook or drops Ready badge when switching between ready hooks', async () => {
    const deferredLoad = createDeferred<Record<string, unknown>>();
    const baseHandler = fetchHandler;
    fetchHandler = (url, opts) => {
      if (url.includes('/api/load-ready-clip')) {
        return deferredLoad.promise;
      }
      return baseHandler(url, opts);
    };

    const state = useClipperState();
    const isOverlayVisible = useState<boolean>('isOverlayVisible', () => false);
    const wrapper = mountEditorWithRealHooksAndOverlay();

    await nextTick();
    await nextTick();

    const timeline: SnapshotRecord[] = [];
    const findHookBButton = () =>
      wrapper.findAll('button').find(btn => btn.text().includes('Hook B'));

    const recordSnapshot = (phase: 'sync' | 'post') => {
      const overlayEl = wrapper.find(
        '[data-testid="clip-preparation-overlay"]'
      );
      const headingEl = overlayEl.exists() ? overlayEl.find('h2') : null;
      const overlayText = overlayEl.exists() ? overlayEl.text() : '';
      const hookBBtn = findHookBButton();
      timeline.push({
        phase,
        isOverlayVisible: isOverlayVisible.value,
        jobStatus: state.jobStatus.value,
        isMediaLoading: state.isMediaLoading.value,
        clipId: state.clipId.value,
        overlayDisplayStyle: overlayEl.exists()
          ? overlayEl.attributes('style')
          : undefined,
        overlayHeading:
          headingEl && headingEl.exists() ? headingEl.text().trim() : null,
        overlayHasCuttingHook: overlayText.includes('Cutting Hook'),
        hookBHasReadyBadge: Boolean(hookBBtn?.text().includes('Ready'))
      });
    };

    const stopSync = watch(
      [
        isOverlayVisible,
        () => state.jobStatus.value,
        () => state.isMediaLoading.value,
        () => state.clipId.value,
        () => state.activeHook.value
      ],
      () => recordSnapshot('sync'),
      { flush: 'sync', immediate: true }
    );

    const stopPost = watch(
      [
        isOverlayVisible,
        () => state.jobStatus.value,
        () => state.isMediaLoading.value,
        () => state.clipId.value,
        () => state.activeHook.value
      ],
      () => recordSnapshot('post'),
      { flush: 'post', immediate: true }
    );

    const buildHookBReadyPayload = () => ({
      job_id: 'job-2',
      status: 'ready',
      clip: {
        asset_url: '/assets/clips/test_folder/28_45_Hook_B/video.mp4',
        duration: 17,
        start: 28,
        end: 45,
        theme: 'Hook B',
        transcript_quote: 'Quote B'
      },
      session: {
        folder_name: 'test_folder',
        clip_id: '28_45_Hook_B',
        transcript: [],
        style_settings: {},
        timeline: [],
        history: { undo_stack: [], redo_stack: [] },
        cover_config: { enabled: false },
        crop_map: [],
        asset_url: '/assets/clips/test_folder/28_45_Hook_B/video.mp4'
      }
    });

    try {
      const hookBBtn = findHookBButton();
      expect(hookBBtn).toBeDefined();
      expect(hookBBtn!.text()).toContain('Ready');

      await hookBBtn!.trigger('click');
      await flushPromises();
      await nextTick();

      // While /api/load-ready-clip is still in-flight, overlay stays hidden and Hook B keeps Ready badge
      expect(isOverlayVisible.value).toBe(false);
      expect(findHookBButton()!.text()).toContain('Ready');

      deferredLoad.resolve(buildHookBReadyPayload());

      await flushPromises();
      await nextTick();
      recordSnapshot('post');
    } finally {
      deferredLoad.resolve(buildHookBReadyPayload());
      stopSync();
      stopPost();
    }

    expect(timeline.some(s => s.isOverlayVisible)).toBe(false);
    expect(
      timeline.some(
        s =>
          s.overlayDisplayStyle !== undefined &&
          !s.overlayDisplayStyle.includes('display: none')
      )
    ).toBe(false);
    expect(
      timeline.some(s => s.isOverlayVisible && s.overlayHasCuttingHook)
    ).toBe(false);
    expect(timeline.every(s => s.hookBHasReadyBadge)).toBe(true);
    expect(state.jobStatus.value).toBe('ready');
    expect(state.clipId.value).toBe('28_45_Hook_B');
    expect(state.isMediaLoading.value).toBe(false);
  });

  it('keeps Clip Preparation Overlay hidden when VideoPreview toggles isMediaLoading while jobStatus is ready', async () => {
    vi.useFakeTimers();
    const state = useClipperState();
    const isOverlayVisible = useState<boolean>('isOverlayVisible', () => false);
    mountEditorWithRealHooksAndOverlay();

    await nextTick();
    expect(isOverlayVisible.value).toBe(false);

    // Mirror VideoPreview.vue watcher when videoUrl switches for a ready clip
    state.videoUrl.value = '/assets/clips/test_folder/28_45_Hook_B/video.mp4';
    state.isMediaLoading.value = true;
    await nextTick();
    expect(isOverlayVisible.value).toBe(false);

    state.isMediaLoading.value = false;
    await nextTick();
    expect(isOverlayVisible.value).toBe(false);

    await vi.advanceTimersByTimeAsync(900);
    expect(isOverlayVisible.value).toBe(false);
  });

  it('shows Cutting Hook -> Loading Media... -> Ready! -> hidden after 800ms when extracting an unrendered hook', async () => {
    vi.useFakeTimers();
    let jobPollCount = 0;
    const baseHandler = fetchHandler;
    fetchHandler = (url, opts) => {
      if (url.includes('/api/extract-clip')) {
        return Promise.resolve({ job_id: 'job-1', status: 'cutting' });
      }
      if (url.includes('/api/job/job-1')) {
        jobPollCount += 1;
        if (jobPollCount === 1) {
          return Promise.resolve({ status: 'cutting' });
        }
        return Promise.resolve({
          status: 'ready',
          clip: {
            asset_url: '/assets/clips/test_folder/58_80_Hook_C/video.mp4',
            duration: 22
          }
        });
      }
      if (url.includes('/api/clip-session/test_folder/58_80_Hook_C')) {
        return Promise.resolve({
          status: 'ok',
          session: {
            folder_name: 'test_folder',
            clip_id: '58_80_Hook_C',
            transcript: [],
            style_settings: {},
            timeline: [],
            history: { undo_stack: [], redo_stack: [] },
            cover_config: { enabled: false },
            crop_map: [],
            asset_url: '/assets/clips/test_folder/58_80_Hook_C/video.mp4'
          }
        });
      }
      return baseHandler(url, opts);
    };

    const state = useClipperState();
    const isOverlayVisible = useState<boolean>('isOverlayVisible', () => false);
    const wrapper = mountEditorWithRealHooksAndOverlay();

    // Mirror VideoPreview starting media load when new clip videoUrl arrives
    const stopVideoWatch = watch(
      () => state.videoUrl.value,
      url => {
        if (url) {
          state.isMediaLoading.value = true;
        }
      }
    );

    try {
      await nextTick();
      await nextTick();

      const hookCBtn = wrapper
        .findAll('button')
        .find(btn => btn.text().includes('Hook C'));
      expect(hookCBtn).toBeDefined();
      expect(hookCBtn!.text()).not.toContain('Ready');

      await hookCBtn!.trigger('click');
      await flushPromises();
      await nextTick();

      const overlayEl = wrapper.find(
        '[data-testid="clip-preparation-overlay"]'
      );
      expect(isOverlayVisible.value).toBe(true);
      expect(overlayEl.text()).toContain('Cutting Hook');

      // First polling tick resolves extraction to ready while VideoPreview sets isMediaLoading = true
      await vi.advanceTimersByTimeAsync(2000);
      await flushPromises();
      await nextTick();

      expect(state.jobStatus.value).toBe('ready');
      expect(state.isMediaLoading.value).toBe(true);
      expect(isOverlayVisible.value).toBe(true);
      expect(overlayEl.text()).toContain('Loading Media...');

      // Media finishes loading -> displays Ready! and dismisses after 800ms
      state.isMediaLoading.value = false;
      await nextTick();
      expect(isOverlayVisible.value).toBe(true);
      expect(overlayEl.text()).toContain('Ready!');

      await vi.advanceTimersByTimeAsync(799);
      await nextTick();
      expect(isOverlayVisible.value).toBe(true);

      await vi.advanceTimersByTimeAsync(1);
      await nextTick();
      expect(isOverlayVisible.value).toBe(false);
    } finally {
      stopVideoWatch();
    }
  });

  it('opens Clip Preparation Overlay with Extraction Failed and clears isMediaLoading when ready-clip load rejects', async () => {
    const baseHandler = fetchHandler;
    fetchHandler = (url, opts) => {
      if (url.includes('/api/load-ready-clip')) {
        return Promise.reject(new Error('Failed to load clip from disk'));
      }
      return baseHandler(url, opts);
    };

    const state = useClipperState();
    const isOverlayVisible = useState<boolean>('isOverlayVisible', () => false);
    const wrapper = mountEditorWithRealHooksAndOverlay();

    await nextTick();
    await nextTick();

    const hookBBtn = wrapper
      .findAll('button')
      .find(btn => btn.text().includes('Hook B'));
    await hookBBtn!.trigger('click');

    await flushPromises();
    await nextTick();

    expect(state.jobStatus.value).toBe('error');
    expect(state.isMediaLoading.value).toBe(false);
    expect(isOverlayVisible.value).toBe(true);
    const overlayEl = wrapper.find('[data-testid="clip-preparation-overlay"]');
    expect(overlayEl.text()).toContain('Extraction Failed');
    expect(overlayEl.text()).toContain('Failed to load clip from disk');
  });

  it('starts Clip Switch Transition immediately on ready hook click, pauses playback, and swaps media/timeline atomically', async () => {
    const deferredSave = createDeferred<Record<string, unknown>>();
    const deferredLoad = createDeferred<Record<string, unknown>>();
    const baseHandler = fetchHandler;

    fetchHandler = (url, opts) => {
      if (url.includes('/api/clip-session/') && opts?.method === 'PUT') {
        return deferredSave.promise;
      }
      if (url.includes('/api/load-ready-clip')) {
        return deferredLoad.promise;
      }
      return baseHandler(url, opts);
    };

    const state = useClipperState();
    const isOverlayVisible = useState<boolean>('isOverlayVisible', () => false);
    state.isPlaying.value = true;
    state.fullTranscript.value = [{ text: 'Outgoing', start: 0, duration: 1 }];
    state.timelineTracks.value = [
      {
        id: 'video',
        name: 'Main Video',
        type: 'video',
        items: [
          {
            id: 'main-video',
            name: 'Main Video',
            start: 0,
            mediaStart: 0,
            duration: 15
          }
        ]
      }
    ];

    const wrapper = mountEditorWithRealHooksAndOverlay();
    await nextTick();
    await nextTick();

    const hookBBtn = wrapper
      .findAll('button')
      .find(btn => btn.text().includes('Hook B'));
    expect(hookBBtn).toBeDefined();

    try {
      await hookBBtn!.trigger('click');

      // Immediately on click (even while PUT save is still pending):
      // playback pauses, Clip Switch Transition starts, Clip Preparation Overlay stays closed,
      // and outgoing media/timeline remain intact.
      expect(state.isPlaying.value).toBe(false);
      expect(state.isSwitchingClip.value).toBe(true);
      expect(isOverlayVisible.value).toBe(false);
      expect(state.clipId.value).toBe('8_25_Hook_A');
      expect(state.videoUrl.value).toBe(
        '/assets/clips/test_folder/8_25_Hook_A/video.mp4'
      );
      expect(state.fullTranscript.value).toHaveLength(1);
      expect(state.timelineTracks.value[0]?.items).toHaveLength(1);

      deferredSave.resolve({
        status: 'ok',
        folder_name: 'test_folder',
        clip_id: '8_25_Hook_A'
      });
      await flushPromises();
      await nextTick();

      // Still in-flight on /api/load-ready-clip -> curtain remains active, no blank wipe
      expect(state.isSwitchingClip.value).toBe(true);
      expect(isOverlayVisible.value).toBe(false);
      expect(state.clipId.value).toBe('8_25_Hook_A');

      deferredLoad.resolve({
        job_id: 'job-b',
        status: 'ready',
        clip: {
          asset_url: '/assets/clips/test_folder/28_45_Hook_B/video.mp4',
          duration: 17,
          start: 28,
          end: 45,
          theme: 'Hook B',
          transcript_quote: 'Quote B'
        },
        session: {
          folder_name: 'test_folder',
          clip_id: '28_45_Hook_B',
          transcript: [],
          style_settings: {},
          timeline: [],
          history: { undo_stack: [], redo_stack: [] },
          cover_config: { enabled: false },
          crop_map: [],
          asset_url: '/assets/clips/test_folder/28_45_Hook_B/video.mp4'
        }
      });
      await flushPromises();
      await nextTick();

      expect(state.isSwitchingClip.value).toBe(false);
      expect(isOverlayVisible.value).toBe(false);
      expect(state.clipId.value).toBe('28_45_Hook_B');
      expect(state.videoUrl.value).toContain(
        '/assets/clips/test_folder/28_45_Hook_B/video.mp4'
      );
    } finally {
      deferredSave.resolve({
        status: 'ok',
        folder_name: 'test_folder',
        clip_id: '8_25_Hook_A'
      });
      deferredLoad.resolve({
        job_id: 'job-b',
        status: 'ready',
        clip: {
          asset_url: '/assets/clips/test_folder/28_45_Hook_B/video.mp4',
          duration: 17
        },
        session: {
          folder_name: 'test_folder',
          clip_id: '28_45_Hook_B',
          transcript: [],
          style_settings: {},
          timeline: [],
          history: { undo_stack: [], redo_stack: [] },
          cover_config: { enabled: false },
          crop_map: [],
          asset_url: '/assets/clips/test_folder/28_45_Hook_B/video.mp4'
        }
      });
    }
  });

  it('allows rapid Hook B -> Hook C clicks, saves only Hook A, and discards late Hook B response', async () => {
    const hookCRecord: ReadyClip = {
      folder_name: 'test_folder',
      clip_id: '58_80_Hook_C',
      duration: 22,
      created_at: '2026-01-01T00:00:02Z'
    };
    const readyClips = useState<ReadyClip[]>('readyClips');
    readyClips.value = [...readyClipsFixture, hookCRecord];

    const putUrls: string[] = [];
    const deferredLoads = new Map<
      string,
      ReturnType<typeof createDeferred<Record<string, unknown>>>
    >();
    const baseHandler = fetchHandler;

    fetchHandler = (url, opts) => {
      if (url.includes('/api/ready-clips')) {
        return Promise.resolve({ clips: [...readyClipsFixture, hookCRecord] });
      }
      if (url.includes('/api/clip-session/') && opts?.method === 'PUT') {
        putUrls.push(url);
        return Promise.resolve({ status: 'ok' });
      }
      if (url.includes('/api/load-ready-clip')) {
        const targetId = String(opts?.body?.clip_id || '');
        const deferred = createDeferred<Record<string, unknown>>();
        deferredLoads.set(targetId, deferred);
        return deferred.promise;
      }
      return baseHandler(url, opts);
    };

    const state = useClipperState();
    const wrapper = mountEditorWithRealHooksAndOverlay();
    await nextTick();
    await nextTick();

    const hookBBtn = wrapper
      .findAll('button')
      .find(btn => btn.text().includes('Hook B'));
    const hookCBtn = wrapper
      .findAll('button')
      .find(btn => btn.text().includes('Hook C'));

    expect(hookBBtn).toBeDefined();
    expect(hookCBtn).toBeDefined();

    const buildReadyPayload = (
      id: string,
      theme: string,
      duration: number
    ) => ({
      job_id: `job-${id}`,
      status: 'ready',
      clip: {
        asset_url: `/assets/clips/test_folder/${id}/video.mp4`,
        duration,
        theme,
        transcript_quote: `Quote ${theme}`
      },
      session: {
        folder_name: 'test_folder',
        clip_id: id,
        transcript: [],
        style_settings: {},
        timeline: [],
        history: { undo_stack: [], redo_stack: [] },
        cover_config: { enabled: false },
        crop_map: [],
        asset_url: `/assets/clips/test_folder/${id}/video.mp4`
      }
    });

    try {
      await hookBBtn!.trigger('click');
      await flushPromises();
      await nextTick();

      // Hooks Panel remains clickable while Clip Switch Transition is active
      expect(state.isSwitchingClip.value).toBe(true);
      expect(hookCBtn!.attributes('disabled')).toBeUndefined();

      await hookCBtn!.trigger('click');
      await flushPromises();
      await nextTick();

      // Outgoing clip save must ONLY hit Hook A, never Hook B
      expect(putUrls).toHaveLength(1);
      expect(putUrls[0]).toContain('/8_25_Hook_A');
      expect(putUrls.some(u => u.includes('28_45_Hook_B'))).toBe(false);

      // Resolve Hook C first, then let stale Hook B resolve afterward
      deferredLoads
        .get('58_80_Hook_C')
        ?.resolve(buildReadyPayload('58_80_Hook_C', 'Hook C', 22));
      await flushPromises();
      await nextTick();

      expect(state.clipId.value).toBe('58_80_Hook_C');
      expect(state.isSwitchingClip.value).toBe(false);

      deferredLoads
        .get('28_45_Hook_B')
        ?.resolve(buildReadyPayload('28_45_Hook_B', 'Hook B', 17));
      await flushPromises();
      await nextTick();

      expect(state.clipId.value).toBe('58_80_Hook_C');
      expect(state.isSwitchingClip.value).toBe(false);
    } finally {
      for (const [id, deferred] of deferredLoads.entries()) {
        deferred.resolve(buildReadyPayload(id, id, 15));
      }
    }
  });

  it('hands off from Clip Switch Transition to Clip Preparation Overlay when load escalates to transcribing', async () => {
    vi.useFakeTimers();
    const deferredLoad = createDeferred<Record<string, unknown>>();
    const baseHandler = fetchHandler;

    fetchHandler = (url, opts) => {
      if (url.includes('/api/load-ready-clip')) {
        return deferredLoad.promise;
      }
      if (url.includes('/api/job/job-heal')) {
        return Promise.resolve({ status: 'transcribing' });
      }
      return baseHandler(url, opts);
    };

    const state = useClipperState();
    const isOverlayVisible = useState<boolean>('isOverlayVisible', () => false);
    const wrapper = mountEditorWithRealHooksAndOverlay();
    await nextTick();
    await nextTick();

    const buildTranscribingPayload = () => ({
      job_id: 'job-heal',
      status: 'transcribing',
      clip: {
        asset_url: '/assets/clips/test_folder/28_45_Hook_B/video.mp4',
        duration: 17,
        start: 28,
        end: 45,
        theme: 'Hook B',
        transcript_quote: 'Quote B'
      },
      session: {
        folder_name: 'test_folder',
        clip_id: '28_45_Hook_B',
        transcript: [],
        style_settings: {},
        timeline: [],
        history: { undo_stack: [], redo_stack: [] },
        cover_config: { enabled: false },
        crop_map: []
      }
    });

    const hookBBtn = wrapper
      .findAll('button')
      .find(btn => btn.text().includes('Hook B'));

    try {
      await hookBBtn!.trigger('click');
      await flushPromises();
      await nextTick();

      expect(state.isSwitchingClip.value).toBe(true);
      expect(isOverlayVisible.value).toBe(false);

      deferredLoad.resolve(buildTranscribingPayload());
      await flushPromises();
      await nextTick();

      expect(state.isSwitchingClip.value).toBe(false);
      expect(state.jobStatus.value).toBe('transcribing');
      expect(isOverlayVisible.value).toBe(true);
      const overlayEl = wrapper.find(
        '[data-testid="clip-preparation-overlay"]'
      );
      expect(overlayEl.text()).toContain('Transcribing');
    } finally {
      deferredLoad.resolve(buildTranscribingPayload());
    }
  });

  describe('Timeline track clearing on clip switch', () => {
    const createDefaultEmptyTracks = (): TimelineTrack[] => [
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      { id: 'image', name: 'Image 1', type: 'image', items: [] },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ];

    const createMultiTrackFixture = (): TimelineTrack[] => [
      {
        id: 'text-2',
        name: 'Text 2',
        type: 'text',
        items: [{ id: 't2', start: 1, duration: 3, content: 'Extra Text' }]
      },
      {
        id: 'text',
        name: 'Text 1',
        type: 'text',
        items: [{ id: 't1', start: 0, duration: 4, content: 'Clip A Text' }]
      },
      {
        id: 'image-2',
        name: 'Image 2',
        type: 'image',
        items: [{ id: 'img2', start: 2, duration: 3, name: 'Img 2' }]
      },
      {
        id: 'image',
        name: 'Image 1',
        type: 'image',
        items: [{ id: 'img1', start: 0, duration: 5, name: 'Img 1' }]
      },
      {
        id: 'video',
        name: 'Main Video',
        type: 'video',
        items: [
          {
            id: 'main-video',
            name: 'Main Video',
            start: 0,
            mediaStart: 0,
            duration: 15
          }
        ]
      },
      {
        id: 'audio',
        name: 'Audio 1',
        type: 'audio',
        items: [{ id: 'a1', start: 0, duration: 6, name: 'BGM' }]
      },
      {
        id: 'audio-2',
        name: 'Audio 2',
        type: 'audio',
        items: [{ id: 'a2', start: 1, duration: 2, name: 'SFX' }]
      }
    ];

    const createMinimalTrackFixture = (): TimelineTrack[] => [
      {
        id: 'text',
        name: 'Text 1',
        type: 'text',
        items: [{ id: 't1', start: 0, duration: 4, content: 'Clip A Text' }]
      },
      {
        id: 'image',
        name: 'Image 1',
        type: 'image',
        items: [{ id: 'img1', start: 0, duration: 5, name: 'Img 1' }]
      },
      {
        id: 'video',
        name: 'Main Video',
        type: 'video',
        items: [
          {
            id: 'main-video',
            name: 'Main Video',
            start: 0,
            mediaStart: 0,
            duration: 15
          }
        ]
      },
      {
        id: 'audio',
        name: 'Audio 1',
        type: 'audio',
        items: [{ id: 'a1', start: 0, duration: 6, name: 'BGM' }]
      }
    ];

    const snapshotTracks = (tracks: TimelineTrack[]) =>
      tracks.map(t => ({
        id: t.id,
        type: t.type,
        itemIds: t.items.map(i => i.id)
      }));

    const configureUnrenderedHookCMock = () => {
      let jobPollCount = 0;
      const baseHandler = fetchHandler;
      fetchHandler = (url, opts) => {
        if (url.includes('/api/extract-clip')) {
          return Promise.resolve({
            job_id: 'job-1',
            status: 'cutting'
          });
        }
        if (url.includes('/api/job/job-1')) {
          jobPollCount += 1;
          if (jobPollCount === 1) {
            return Promise.resolve({ status: 'cutting' });
          }
          return Promise.resolve({
            status: 'ready',
            clip: {
              asset_url: '/assets/clips/test_folder/58_80_Hook_C/video.mp4',
              duration: 22
            }
          });
        }
        if (url.includes('/api/clip-session/test_folder/58_80_Hook_C')) {
          return Promise.resolve({
            status: 'ok',
            session: {
              folder_name: 'test_folder',
              clip_id: '58_80_Hook_C',
              transcript: [],
              style_settings: {},
              timeline: [],
              history: { undo_stack: [], redo_stack: [] },
              cover_config: { enabled: false },
              crop_map: [],
              asset_url: '/assets/clips/test_folder/58_80_Hook_C/video.mp4'
            }
          });
        }
        return baseHandler(url, opts);
      };
    };

    const assertDefaultEmptyTracks = (
      snap: Array<{ id: string; type: string; itemIds: string[] }>
    ) => {
      expect(snap).toEqual([
        { id: 'text', type: 'text', itemIds: [] },
        { id: 'image', type: 'image', itemIds: [] },
        { id: 'video', type: 'video', itemIds: [] },
        { id: 'audio', type: 'audio', itemIds: [] }
      ]);
    };

    const assertHydratedEmptyOverlayTracks = (
      snap: Array<{ id: string; type: string; itemIds: string[] }>,
      actualVideoDuration: number | undefined,
      expectedDuration: number
    ) => {
      expect(snap).toEqual([
        { id: 'text', type: 'text', itemIds: [] },
        { id: 'image', type: 'image', itemIds: [] },
        { id: 'video', type: 'video', itemIds: ['main-video'] },
        { id: 'audio', type: 'audio', itemIds: [] }
      ]);
      expect(actualVideoDuration).toBe(expectedDuration);
    };

    it('clears multi-track Text, Image, Video, Audio, extra -2 tracks, selectedTimelineItem, and activeTrackIds immediately when switching from Ready Clip to unrendered Hook C', async () => {
      vi.useFakeTimers();
      const putUrls: string[] = [];
      configureUnrenderedHookCMock();
      const unrenderedHandler = fetchHandler;
      fetchHandler = (url, opts) => {
        if (url.includes('/api/clip-session/') && opts?.method === 'PUT') {
          putUrls.push(url);
        }
        return unrenderedHandler(url, opts);
      };

      const state = useClipperState();
      state.timelineTracks.value = createMultiTrackFixture();
      state.selectedTimelineItem.value =
        state.timelineTracks.value[1]!.items[0]!;
      state.activeTrackIds.value = {
        text: 'text-2',
        image: 'image-2',
        audio: 'audio-2'
      };

      try {
        const wrapper = mountEditorWithRealHooksAndOverlay();
        await nextTick();
        await nextTick();

        const hookCBtn = wrapper
          .findAll('button')
          .find(btn => btn.text().includes('Hook C'));
        expect(hookCBtn).toBeDefined();

        await hookCBtn!.trigger('click');
        await flushPromises();
        await nextTick();

        expect(state.jobStatus.value).toBe('cutting');
        assertDefaultEmptyTracks(snapshotTracks(state.timelineTracks.value));
        expect(state.selectedTimelineItem.value).toBeNull();
        expect(state.activeTrackIds.value).toEqual({
          text: 'text',
          image: 'image',
          audio: 'audio'
        });

        await vi.advanceTimersByTimeAsync(2000);
        await flushPromises();
        await nextTick();
        if (state.jobStatus.value !== 'ready') {
          await vi.advanceTimersByTimeAsync(2000);
          await flushPromises();
          await nextTick();
        }

        expect(state.jobStatus.value).toBe('ready');
        expect(putUrls.some(u => u.includes('58_80_Hook_C'))).toBe(false);
        expect(state.selectedTimelineItem.value).toBeNull();
        expect(state.activeTrackIds.value).toEqual({
          text: 'text',
          image: 'image',
          audio: 'audio'
        });

        const afterDuration = state.timelineTracks.value.find(
          t => t.type === 'video'
        )?.items[0]?.duration;
        assertHydratedEmptyOverlayTracks(
          snapshotTracks(state.timelineTracks.value),
          afterDuration,
          22
        );
      } finally {
        state.stopPolling();
        state.timelineTracks.value = createDefaultEmptyTracks();
        state.selectedTimelineItem.value = null;
        state.activeTrackIds.value = {
          text: 'text',
          image: 'image',
          audio: 'audio'
        };
      }
    });

    it('clears primary Text, Image, Video, and Audio tracks immediately and leaves them cleared when /api/extract-clip rejects', async () => {
      const deferredExtract = createDeferred<Record<string, unknown>>();
      const baseHandler = fetchHandler;
      fetchHandler = (url, opts) => {
        if (url.includes('/api/extract-clip')) {
          return deferredExtract.promise;
        }
        return baseHandler(url, opts);
      };

      const state = useClipperState();
      state.timelineTracks.value = createMinimalTrackFixture();
      state.selectedTimelineItem.value =
        state.timelineTracks.value[0]!.items[0]!;

      try {
        const wrapper = mountEditorWithRealHooksAndOverlay();
        await nextTick();
        await nextTick();

        const hookCBtn = wrapper
          .findAll('button')
          .find(btn => btn.text().includes('Hook C'));
        expect(hookCBtn).toBeDefined();

        await hookCBtn!.trigger('click');
        await flushPromises();
        await nextTick();

        assertDefaultEmptyTracks(snapshotTracks(state.timelineTracks.value));
        expect(state.selectedTimelineItem.value).toBeNull();

        deferredExtract.reject(new Error('Extraction failed'));
        await flushPromises();
        await nextTick();

        expect(state.jobStatus.value).toBe('error');
        assertDefaultEmptyTracks(snapshotTracks(state.timelineTracks.value));
        expect(state.selectedTimelineItem.value).toBeNull();
      } finally {
        deferredExtract.reject(new Error('cleanup'));
        await deferredExtract.promise.catch(() => undefined);
        state.stopPolling();
        state.timelineTracks.value = createDefaultEmptyTracks();
        state.selectedTimelineItem.value = null;
        state.activeTrackIds.value = {
          text: 'text',
          image: 'image',
          audio: 'audio'
        };
      }
    });

    it('clears multi-track Text, Image, Audio, extra -2 tracks, selectedTimelineItem, and activeTrackIds when switching from Ready Clip A to Ready Clip B with empty timeline', async () => {
      const state = useClipperState();
      state.timelineTracks.value = createMultiTrackFixture();
      state.selectedTimelineItem.value =
        state.timelineTracks.value[1]!.items[0]!;
      state.activeTrackIds.value = {
        text: 'text-2',
        image: 'image-2',
        audio: 'audio-2'
      };

      try {
        const wrapper = mountEditorWithRealHooksAndOverlay();
        await nextTick();
        await nextTick();

        const hookBBtn = wrapper
          .findAll('button')
          .find(btn => btn.text().includes('Hook B'));
        expect(hookBBtn).toBeDefined();

        await hookBBtn!.trigger('click');
        await flushPromises();
        await nextTick();

        expect(state.clipId.value).toBe('28_45_Hook_B');
        expect(state.selectedTimelineItem.value).toBeNull();
        expect(state.activeTrackIds.value).toEqual({
          text: 'text',
          image: 'image',
          audio: 'audio'
        });
        const afterDuration = state.timelineTracks.value.find(
          t => t.type === 'video'
        )?.items[0]?.duration;
        assertHydratedEmptyOverlayTracks(
          snapshotTracks(state.timelineTracks.value),
          afterDuration,
          17
        );
      } finally {
        state.timelineTracks.value = createDefaultEmptyTracks();
        state.selectedTimelineItem.value = null;
        state.activeTrackIds.value = {
          text: 'text',
          image: 'image',
          audio: 'audio'
        };
      }
    });
  });
});
