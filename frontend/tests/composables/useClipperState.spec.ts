// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, nextTick, reactive, ref, watchEffect } from 'vue';
import { useClipperState } from '../../app/composables/useClipperState';
import { useNuxtApp, useState } from '#imports';

describe('useClipperState Composable', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({}));
    const state = useClipperState();
    state.cropMode.value = 'face_tracking';
    state.cropMap.value = [];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does NOT prematurely update lastAccessedClip when background job status becomes ready', async () => {
    const state = useClipperState();

    // Reset state first
    state.resetWorkspace();
    state.lastAccessedClip.value = null;
    await nextTick();

    // Initialize persistence
    state.initPersistence();

    // Simulate active hook
    state.activeHook.value = {
      theme: 'My Active Clip',
      start: 10,
      end: 20,
      duration: 10
    };

    // Set background clip state to ready
    state.folderName.value = 'folderA';
    state.clipId.value = 'clipA';
    state.jobStatus.value = 'ready';

    // Wait for watchers
    await nextTick();

    // Assert that lastAccessedClip remains null because the clip was never explicitly opened into the editor
    expect(state.lastAccessedClip.value).toBeNull();
    expect(localStorage.getItem('yonru_last_clip')).toBeNull();
  });

  it('updates lastAccessedClip when a clip is explicitly opened into the editor (loadReadyClipIntoEditor)', async () => {
    const state = useClipperState();

    state.resetWorkspace();
    state.lastAccessedClip.value = null;
    await nextTick();

    await state.loadReadyClipIntoEditor('folderA', '10_20_clip');

    interface LastClip {
      folder: string;
      clip_id: string;
      title?: string;
    }

    const lastClip = state.lastAccessedClip.value as LastClip | null;
    expect(lastClip?.folder).toBe('folderA');
    expect(lastClip?.clip_id).toBe('10_20_clip');
    expect(localStorage.getItem('yonru_last_clip')).toContain('10_20_clip');
  });

  it('does NOT update lastAccessedClip when loading a cached library video without a clip (repro bug)', async () => {
    const state = useClipperState();

    // Reset and initialize
    state.resetWorkspace();
    state.lastAccessedClip.value = null;
    await nextTick();

    state.initPersistence();

    // 1. Explicitly open a valid clip first
    await state.loadReadyClipIntoEditor('folderA', '10_20_clip');

    interface LastClip {
      folder: string;
      clip_id: string;
      title?: string;
    }

    const firstLastClip = state.lastAccessedClip.value as LastClip | null;
    expect(firstLastClip?.folder).toBe('folderA');
    expect(firstLastClip?.clip_id).toBe('10_20_clip');

    // 2. Simulate loading hooks for a cached library video (which sets jobStatus to queued and clears clipId)
    state.clipId.value = null;
    state.jobStatus.value = 'queued';
    await nextTick();

    // Simulate API poll response returning folderB and ready status (for the cached library hooks)
    state.folderName.value = 'folderB';
    state.jobStatus.value = 'ready';
    await nextTick();

    // Assert that lastAccessedClip was NOT overwritten and still points to the first clip (folderA, 10_20_clip)
    const secondLastClip = state.lastAccessedClip.value as LastClip | null;
    expect(secondLastClip?.folder).toBe('folderA');
    expect(secondLastClip?.clip_id).toBe('10_20_clip');
  });

  it('handles pagination, searching, sorting, and item accumulation in fetchCached', async () => {
    const state = useClipperState();
    state.resetWorkspace();
    await nextTick();

    // Mock fetch resolution for page 1
    const firstPageMock = {
      videos: [
        {
          video_id: 'vid1',
          title: 'Video 1',
          duration: 10,
          folder_name: 'Vid_1'
        },
        {
          video_id: 'vid2',
          title: 'Video 2',
          duration: 20,
          folder_name: 'Vid_2'
        }
      ],
      total: 4,
      has_more: true
    };
    const mockFetch = vi.fn().mockResolvedValue(firstPageMock);
    vi.stubGlobal('$fetch', mockFetch);

    // Set search and sort state
    state.cachedVideosSearch.value = 'test';
    state.cachedVideosSortBy.value = 'title';
    state.cachedVideosSortOrder.value = 'asc';
    state.cachedVideosLimit.value = 2;

    // 1. Initial page 1 fetch
    await state.fetchCached(true);

    expect(state.cachedVideosPage.value).toBe(1);
    expect(state.cachedVideos.value).toHaveLength(2);
    expect(state.cachedVideos.value[0]!.video_id).toBe('vid1');
    expect(state.cachedVideosTotal.value).toBe(4);
    expect(state.cachedVideosHasMore.value).toBe(true);
    expect(mockFetch).toHaveBeenCalledWith(`${resolveApiBase()}/api/cached`, {
      params: {
        page: 1,
        limit: 2,
        sort_by: 'title',
        order: 'asc',
        search: 'test'
      }
    });

    // Mock fetch resolution for page 2
    const secondPageMock = {
      videos: [
        {
          video_id: 'vid3',
          title: 'Video 3',
          duration: 30,
          folder_name: 'Vid_3'
        },
        {
          video_id: 'vid4',
          title: 'Video 4',
          duration: 40,
          folder_name: 'Vid_4'
        }
      ],
      total: 4,
      has_more: false
    };
    mockFetch.mockResolvedValueOnce(secondPageMock);

    // 2. Fetch page 2 (incremental load)
    state.cachedVideosPage.value = 2;
    await state.fetchCached(false);

    expect(state.cachedVideosPage.value).toBe(2);
    expect(state.cachedVideos.value).toHaveLength(4); // Accumulated
    expect(state.cachedVideos.value[2]!.video_id).toBe('vid3');
    expect(state.cachedVideosHasMore.value).toBe(false);
  });

  it('deduplicates concurrent identical-param fetchCached calls via single-flight cache', async () => {
    const state = useClipperState();
    state.resetWorkspace();
    await nextTick();

    let resolveFetch!: (val: unknown) => void;
    const pendingPromise = new Promise(resolve => {
      resolveFetch = resolve;
    });
    const mockFetch = vi.fn().mockReturnValue(pendingPromise);
    vi.stubGlobal('$fetch', mockFetch);

    const runA = state.fetchCached(true);
    const runB = state.fetchCached(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    resolveFetch({
      videos: [
        {
          video_id: 'vidShared',
          title: 'Shared Video',
          duration: 10,
          folder_name: 'Vid_Shared'
        }
      ],
      total: 1,
      has_more: false
    });
    await Promise.all([runA, runB]);

    expect(state.cachedVideos.value).toHaveLength(1);
    expect(state.cachedVideos.value[0]!.video_id).toBe('vidShared');
  });

  it('discards stale/out-of-order fetchCached responses to prevent race conditions (flickering)', async () => {
    const state = useClipperState();
    state.resetWorkspace();
    await nextTick();

    let resolveA!: (val: unknown) => void;
    let resolveB!: (val: unknown) => void;
    const promiseA = new Promise(resolve => {
      resolveA = resolve;
    });
    const promiseB = new Promise(resolve => {
      resolveB = resolve;
    });

    let callCount = 0;
    const mockFetch = vi.fn().mockImplementation(() => {
      callCount++;
      if (callCount === 1) return promiseA;
      return promiseB;
    });
    vi.stubGlobal('$fetch', mockFetch);

    // Trigger request A (first/stale query)
    state.cachedVideosSearch.value = 'alpha';
    const runA = state.fetchCached(true);

    // Trigger request B (second/latest query with distinct params)
    state.cachedVideosSearch.value = 'beta';
    const runB = state.fetchCached(true);

    // Resolve the latest request B first
    resolveB({
      videos: [
        {
          video_id: 'vidB',
          title: 'Latest Video',
          duration: 10,
          folder_name: 'Vid_B'
        }
      ],
      total: 1,
      has_more: false
    });
    await runB;

    expect(state.cachedVideos.value).toHaveLength(1);
    expect(state.cachedVideos.value[0]!.video_id).toBe('vidB');

    // Now resolve the older/stale request A
    resolveA({
      videos: [
        {
          video_id: 'vidA',
          title: 'Stale Video',
          duration: 10,
          folder_name: 'Vid_A'
        }
      ],
      total: 1,
      has_more: false
    });
    await runA;

    // The state must NOT change to vidA, it should remain vidB!
    expect(state.cachedVideos.value[0]!.video_id).toBe('vidB');
  });

  it('retains lastAccessedVideo via fallback cache when cachedVideos is sorted or paginated out', async () => {
    const state = useClipperState();
    state.resetWorkspace();
    await nextTick();

    state.initPersistence();

    // 1. Populate cachedVideos with target video
    const video = {
      video_id: 'target_vid',
      title: 'Target Video',
      duration: 100,
      folder_name: 'target_folder'
    };
    state.cachedVideos.value = [video];

    // Set as last accessed
    state.setLastAccessed('target_vid');
    state.setLastClip('target_folder', 'clip123', 'My Clip');
    await nextTick();

    // Video resolved from cachedVideos
    expect(state.lastAccessedVideo.value).toEqual(video);

    // 2. Clear/sort cachedVideos so it no longer contains target_vid
    state.cachedVideos.value = [
      {
        video_id: 'other_vid',
        title: 'Other Video',
        duration: 50,
        folder_name: 'other_folder'
      }
    ];
    await nextTick();

    // Video must still be resolved via fallback cache
    expect(state.lastAccessedVideo.value).toEqual(video);
  });

  it('does not cause recursive update loops when lastAccessedVideo is used in a reactive effect', async () => {
    const state = useClipperState();
    state.resetWorkspace();
    await nextTick();

    const video = {
      video_id: 'target_vid',
      title: 'Target Video',
      duration: 100,
      folder_name: 'target_folder'
    };
    state.cachedVideos.value = [video];

    const warnSpy = vi.spyOn(console, 'warn');
    const errorSpy = vi.spyOn(console, 'error');

    let evaluations = 0;
    const stop = watchEffect(() => {
      evaluations++;
      const current = state.lastAccessedVideo.value;
      const stored = state.lastAccessedVideoStored.value;
    });

    // Simulate loading a ready clip
    state.setLastClip('target_folder', 'clip123', 'My Clip');
    await nextTick();

    stop();

    const consoleLogs = [...warnSpy.mock.calls, ...errorSpy.mock.calls]
      .map(call => call.join(' '))
      .join('\n');
    expect(consoleLogs).not.toContain('Maximum recursive updates exceeded');
    expect(evaluations).toBeLessThan(10);
  });

  it('sets isCachedLoading to true on sort/reset fetch even if cachedVideos has items', async () => {
    const state = useClipperState();
    state.resetWorkspace();
    await nextTick();

    // Setup initial videos
    state.cachedVideos.value = [
      { video_id: 'vid1', title: 'Video 1', duration: 10, folder_name: 'Vid_1' }
    ];
    expect(state.isCachedLoading.value).toBe(false);

    // Stub mock fetch
    const mockFetch = vi.fn().mockResolvedValue({
      videos: [],
      total: 0,
      has_more: false
    });
    vi.stubGlobal('$fetch', mockFetch);

    // Trigger fetchCached with reset=true
    const runFetch = state.fetchCached(true);

    expect(state.isCachedLoading.value).toBe(true);

    await runFetch;
    expect(state.isCachedLoading.value).toBe(false);
  });

  it('handles isCachedMoreLoading and cachedVideosFetchError for subsequent page fetches', async () => {
    const state = useClipperState();
    state.resetWorkspace();
    await nextTick();

    // 1. Initial page 1 fetch success
    const mockFetch = vi.fn().mockResolvedValue({
      videos: [
        {
          video_id: 'vid1',
          title: 'Video 1',
          duration: 10,
          folder_name: 'Vid_1'
        }
      ],
      total: 2,
      has_more: true
    });
    vi.stubGlobal('$fetch', mockFetch);

    await state.fetchCached(true);
    expect(state.isCachedLoading.value).toBe(false);
    expect(state.isCachedMoreLoading.value).toBe(false);
    expect(state.cachedVideosFetchError.value).toBe(false);

    // 2. Fetch page 2 fails
    mockFetch.mockRejectedValueOnce(new Error('Network error'));
    state.cachedVideosPage.value = 2;

    const runFetch = state.fetchCached(false);
    expect(state.isCachedLoading.value).toBe(false);
    expect(state.isCachedMoreLoading.value).toBe(true);
    expect(state.cachedVideosFetchError.value).toBe(false);

    await runFetch;
    expect(state.isCachedMoreLoading.value).toBe(false);
    expect(state.cachedVideosFetchError.value).toBe(true);

    // 3. Retry succeeds
    mockFetch.mockResolvedValueOnce({
      videos: [
        {
          video_id: 'vid2',
          title: 'Video 2',
          duration: 20,
          folder_name: 'Vid_2'
        }
      ],
      total: 2,
      has_more: false
    });

    const runRetry = state.fetchCached(false);
    expect(state.cachedVideosFetchError.value).toBe(false); // cleared immediately when starting retry
    expect(state.isCachedMoreLoading.value).toBe(true);

    await runRetry;
    expect(state.isCachedMoreLoading.value).toBe(false);
    expect(state.cachedVideosFetchError.value).toBe(false);
    expect(state.cachedVideos.value).toHaveLength(2);
  });

  it('manages videoLayout state and persists videoLayout in saveStyleSettings', async () => {
    const state = useClipperState();
    expect(state.videoLayout.value).toBe('vertical');
    expect(state.landscapeBackground.value).toBe('black');
    expect(state.landscapeBlurRadius.value).toBe(25);
    expect(state.landscapeDarkness.value).toBe(35);

    state.videoLayout.value = 'landscape';
    state.landscapeBackground.value = 'blur';
    state.landscapeBlurRadius.value = 30;
    state.landscapeDarkness.value = 40;
    expect(state.videoLayout.value).toBe('landscape');
    expect(state.landscapeBackground.value).toBe('blur');
    expect(state.landscapeBlurRadius.value).toBe(30);
    expect(state.landscapeDarkness.value).toBe(40);

    const mockFetch = vi.fn().mockResolvedValue({});
    vi.stubGlobal('$fetch', mockFetch);

    state.folderName.value = 'folderX';
    state.clipId.value = 'clipX';

    await state.saveStyleSettings();

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/clip-session/folderX/clipX'),
      expect.objectContaining({
        method: 'PUT',
        body: expect.objectContaining({
          style_settings: expect.objectContaining({
            videoLayout: 'landscape',
            landscapeBackground: 'blur',
            landscapeBlurRadius: 30,
            landscapeDarkness: 40
          })
        })
      })
    );
  });

  it('initializes cropMode to face_tracking by default and exposes cropMap', () => {
    const state = useClipperState();
    expect(state.cropMode.value).toBe('face_tracking');
    expect(state.cropMap.value).toEqual([]);
  });

  it('exposes subtitlesEnabled state defaulting to true and persists it via saveStyleSettings', async () => {
    const state = useClipperState();
    expect(state.subtitlesEnabled.value).toBe(true);

    state.subtitlesEnabled.value = false;
    expect(state.subtitlesEnabled.value).toBe(false);

    const mockFetch = vi.fn().mockResolvedValue({});
    vi.stubGlobal('$fetch', mockFetch);

    state.folderName.value = 'folderSub';
    state.clipId.value = 'clipSub';

    await state.saveStyleSettings();

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/clip-session/folderSub/clipSub'),
      expect.objectContaining({
        method: 'PUT',
        body: expect.objectContaining({
          style_settings: expect.objectContaining({
            subtitlesEnabled: false
          })
        })
      })
    );
  });

  it('delegates applyPreset to subtitleStyle and schedules coalesced style persistence', async () => {
    const state = useClipperState();
    const mockFetch = vi.fn().mockResolvedValue({ status: 'ok' });
    vi.stubGlobal('$fetch', mockFetch);

    state.folderName.value = 'folderPreset';
    state.clipId.value = 'clipPreset';

    state.applyPreset('clean-vlog');

    expect(state.subtitlePreset.value).toBe('clean-vlog');
    expect(state.font.value).toBe('Outfit');
    expect(state.subtitleStrokeWidth.value).toBe(0);

    await state.flushSessionSaves();

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/clip-session/folderPreset/clipPreset'),
      expect.objectContaining({
        method: 'PUT',
        body: expect.objectContaining({
          style_settings: expect.objectContaining({
            subtitlePreset: 'clean-vlog',
            font: 'Outfit'
          })
        })
      })
    );
  });

  it('omits cropMap from saveStyleSettings and saveDefaultStyleSettings even when cropMap is populated', async () => {
    const state = useClipperState();
    const mockFetch = vi.fn().mockResolvedValue({ status: 'ok' });
    vi.stubGlobal('$fetch', mockFetch);

    state.folderName.value = 'folderNoLeak';
    state.clipId.value = 'clipNoLeak';
    state.cropMap.value = [{ time: 0, x: 540 }];

    await state.saveStyleSettings();
    const clipSessionPut = mockFetch.mock.calls.find(
      ([url, opts]) =>
        typeof url === 'string' &&
        url.includes('/api/clip-session/folderNoLeak/clipNoLeak') &&
        opts?.method === 'PUT'
    );
    const clipStyleBody = clipSessionPut?.[1]?.body?.style_settings;
    expect(clipStyleBody).toBeDefined();
    expect(clipStyleBody).not.toHaveProperty('cropMap');

    mockFetch.mockClear();
    await state.saveDefaultStyleSettings();
    const defaultStylePut = mockFetch.mock.calls.find(
      ([url, opts]) =>
        typeof url === 'string' &&
        url.includes('/api/default-style-settings') &&
        opts?.method === 'PUT'
    );
    const defaultStyleBody = defaultStylePut?.[1]?.body?.settings;
    expect(defaultStyleBody).toBeDefined();
    expect(defaultStyleBody).not.toHaveProperty('cropMap');
  });

  it('persists unified session payload atomically to PUT /api/clip-session', async () => {
    const state = useClipperState();
    const mockFetch = vi.fn().mockResolvedValue({ status: 'ok' });
    vi.stubGlobal('$fetch', mockFetch);

    state.folderName.value = 'sessionFolder';
    state.clipId.value = 'sessionClip';
    state.fullTranscript.value = [
      { start: 1.0, duration: 2.0, text: 'Consolidated test caption' }
    ];

    await state.saveClipSession(undefined, true);

    expect(mockFetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/clip-session/sessionFolder/sessionClip'),
      expect.objectContaining({
        method: 'PUT',
        body: expect.objectContaining({
          transcript: [
            { start: 1, duration: 2, text: 'Consolidated test caption' }
          ],
          style_settings: expect.any(Object),
          timeline: expect.any(Array),
          cover_config: expect.any(Object),
          history: expect.any(Object)
        })
      })
    );
  });

  it('builds RenderSpec and orchestrates atomic save before calling exportClip', async () => {
    const state = useClipperState();
    const mock$Fetch = vi.fn().mockResolvedValue({ status: 'ok' });
    vi.stubGlobal('$fetch', mock$Fetch);

    let capturedRenderBody: any = null;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((url: string, opts: any) => {
        if (url.includes('/api/render-stream')) {
          if (opts?.body) {
            try {
              capturedRenderBody = JSON.parse(opts.body);
            } catch {}
          }
          return Promise.resolve({
            ok: true,
            status: 200,
            body: {
              getReader: () => {
                let done = false;
                return {
                  read: () => {
                    if (done)
                      return Promise.resolve({ done: true, value: undefined });
                    done = true;
                    const sse =
                      'data: {"stage":"done","percent":100,"outputUrl":"/test.mp4"}\n\n';
                    return Promise.resolve({
                      done: false,
                      value: new TextEncoder().encode(sse)
                    });
                  }
                };
              }
            }
          });
        }
        return Promise.resolve({ ok: true, status: 200 });
      })
    );

    state.jobId.value = 'job-render-xyz';
    state.folderName.value = 'myFolder';
    state.clipId.value = 'myClip';
    state.fullTranscript.value = [
      { start: 0, duration: 3, text: 'Hello stream' }
    ];
    state.bumpTranscriptRevision();

    await state.renderClip(1, 'Exported Clip');

    // 1. Session save called
    expect(mock$Fetch).toHaveBeenCalledWith(
      expect.stringContaining('/api/clip-session/myFolder/myClip'),
      expect.objectContaining({ method: 'PUT' })
    );

    // 2. Export stream called with RenderSpec mapped data
    expect(capturedRenderBody).not.toBeNull();
    expect(capturedRenderBody.job_id).toBe('job-render-xyz');
    expect(capturedRenderBody.hook_index).toBe(1);
    expect(capturedRenderBody.output_name).toBe('Exported Clip');
    expect(capturedRenderBody.transcript).toEqual([
      { start: 0, duration: 3, text: 'Hello stream' }
    ]);
    expect(state.renderStatus.value).toBe('done');
  });

  describe('Domain Composable Delegation Facade', () => {
    it('delegates toast notification methods and state to useAppNotifier', () => {
      const state = useClipperState();
      expect(state.toast).toBeDefined();
      expect(typeof state.showToast).toBe('function');
      expect(typeof state.dismissToast).toBe('function');

      state.showToast('Test notification', 'info');
      expect(state.toast.value).toEqual({
        message: 'Test notification',
        type: 'info'
      });

      state.dismissToast();
      expect(state.toast.value).toBeNull();
    });

    it('delegates prompt repository state and operations to usePromptRepository', async () => {
      const state = useClipperState();
      expect(state.promptsList).toBeDefined();
      expect(state.selectedPrompt).toBeDefined();
      expect(state.extractionMode).toBeDefined();
      expect(state.selectedPresetId).toBeDefined();
      expect(state.focusTopic).toBeDefined();
      expect(state.minDuration).toBeDefined();
      expect(state.maxDuration).toBeDefined();
      expect(typeof state.fetchPrompts).toBe('function');
      expect(typeof state.createPrompt).toBe('function');
      expect(typeof state.addPrompt).toBe('function');
      expect(typeof state.editPrompt).toBe('function');
      expect(typeof state.deletePrompt).toBe('function');

      vi.stubGlobal(
        '$fetch',
        vi.fn().mockImplementation((url: string, opts?: any) => {
          if (url.includes('/api/prompts/add')) {
            return Promise.resolve({ status: 'ok' });
          }
          if (url.includes('/api/prompts')) {
            return Promise.resolve({
              prompts: [
                {
                  id: 'facade-test.json',
                  name: 'Facade Test',
                  description: 'Test prompt description'
                }
              ]
            });
          }
          return Promise.resolve({});
        })
      );

      await state.fetchPrompts();
      expect(state.promptsList.value.length).toBe(1);
      expect(state.promptsList.value[0]?.id).toBe('facade-test.json');

      const created = await state.createPrompt(
        'New Facade Prompt',
        'Facade test summary',
        'Prompt text'
      );
      expect(created).toBe(true);
      expect(state.toast.value?.message).toBe('Prompt saved successfully');
    });

    it('delegates cached video library state and operations to useCachedLibrary', async () => {
      const state = useClipperState();
      expect(state.cachedVideos).toBeDefined();
      expect(state.isCachedLoading).toBeDefined();
      expect(state.isCachedMoreLoading).toBeDefined();
      expect(state.cachedVideosFetchError).toBeDefined();
      expect(state.cachedVideosTotal).toBeDefined();
      expect(state.cachedVideosPage).toBeDefined();
      expect(state.cachedVideosLimit).toBeDefined();
      expect(state.cachedVideosSearch).toBeDefined();
      expect(state.cachedVideosSortBy).toBeDefined();
      expect(state.cachedVideosSortOrder).toBeDefined();
      expect(state.cachedVideosHasMore).toBeDefined();
      expect(state.lastAccessedVideoId).toBeDefined();
      expect(state.lastAccessedClip).toBeDefined();
      expect(state.lastAccessedVideoStored).toBeDefined();
      expect(state.lastAccessedVideo).toBeDefined();
      expect(state.savedHooks).toBeDefined();
      expect(typeof state.fetchCached).toBe('function');
      expect(typeof state.invalidateReadyClipsCache).toBe('function');
      expect(typeof state.invalidateCachedVideosCache).toBe('function');
      expect(typeof state.invalidateCachedVideoSource).toBe('function');
      expect(typeof state.invalidateSystemHealthCache).toBe('function');
      expect(typeof state.setLastAccessed).toBe('function');
      expect(typeof state.setLastClip).toBe('function');
      expect(typeof state.fetchSavedHooks).toBe('function');
      expect(typeof state.saveHook).toBe('function');
      expect(typeof state.deleteSavedHook).toBe('function');

      const mockSavedHooks = [{ start: 1, end: 10, theme: 'Facade Hook' }];
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockImplementation((url: string) => {
          if (url.includes('/api/cached/saved_hooks')) {
            return Promise.resolve({ saved_hooks: mockSavedHooks });
          }
          if (url.includes('/api/cached')) {
            return Promise.resolve({
              videos: [
                {
                  video_id: 'facade_vid',
                  title: 'Facade Video',
                  duration: 60,
                  folder_name: 'facade_folder'
                }
              ],
              total: 1,
              has_more: false
            });
          }
          return Promise.resolve({});
        })
      );

      await state.fetchCached(true);
      expect(state.cachedVideos.value.length).toBe(1);
      expect(state.cachedVideos.value[0]!.video_id).toBe('facade_vid');

      state.folderName.value = 'facade_folder';
      const saved = await state.saveHook({
        start: 1,
        end: 10,
        theme: 'Facade Hook'
      });
      expect(saved).toBe(true);
      expect(state.savedHooks.value).toEqual(mockSavedHooks);
    });

    it('delegates clip editor session state and operations to useClipEditorSession', async () => {
      const state = useClipperState();
      expect(state.folderName).toBeDefined();
      expect(state.clipId).toBeDefined();
      expect(state.fullTranscript).toBeDefined();
      expect(state.hooks).toBeDefined();
      expect(state.activeHook).toBeDefined();
      expect(state.videoFps).toBeDefined();
      expect(state.cropMode).toBeDefined();
      expect(state.cropMap).toBeDefined();
      expect(state.subtitlesEnabled).toBeDefined();
      expect(state.autoAdaptiveSubtitles).toBeDefined();

      expect(typeof state.loadReadyClipIntoEditor).toBe('function');
      expect(typeof state.saveTranscript).toBe('function');
      expect(typeof state.saveClipSession).toBe('function');
      expect(typeof state.updateHooks).toBe('function');
      expect(typeof state.saveStyleSettings).toBe('function');
      expect(typeof state.saveDefaultStyleSettings).toBe('function');
      expect(typeof state.toggleSubtitles).toBe('function');
      expect(typeof state.applyPreset).toBe('function');
      expect(typeof state.buildRenderSpec).toBe('function');
      expect(typeof state.renderClip).toBe('function');
      expect(typeof state.undo).toBe('function');
      expect(typeof state.redo).toBe('function');

      const mockFetch = vi.fn().mockResolvedValue({ status: 'ok' });
      vi.stubGlobal('$fetch', mockFetch);

      state.folderName.value = 'facadeFolder';
      state.hooks.value = [{ theme: 'Facade Hook Updated', start: 0, end: 10 }];
      await state.updateHooks();

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/hooks'),
        expect.objectContaining({
          method: 'PUT',
          body: {
            folder_name: 'facadeFolder',
            hooks: [{ theme: 'Facade Hook Updated', start: 0, end: 10 }]
          }
        })
      );
      expect(state.toast.value?.message).toBe('Hook names updated');
    });

    it('computes isEditorLocked when overlay visible, rendering, or in render preview', async () => {
      const state = useClipperState();
      state.isOverlayVisible.value = false;
      state.renderStatus.value = 'idle';
      state.outputUrl.value = null;

      expect(state.isEditorLocked.value).toBe(false);

      // Overlay visible locks editor
      state.isOverlayVisible.value = true;
      expect(state.isEditorLocked.value).toBe(true);
      state.isOverlayVisible.value = false;
      expect(state.isEditorLocked.value).toBe(false);

      // Rendering locks editor
      state.renderStatus.value = 'rendering';
      expect(state.isEditorLocked.value).toBe(true);
      state.renderStatus.value = 'done';
      expect(state.isEditorLocked.value).toBe(false);

      // Render preview (outputUrl present) locks editor
      state.outputUrl.value = 'http://localhost:8000/static/output/clip.mp4';
      expect(state.isEditorLocked.value).toBe(true);

      // Back to editor (outputUrl cleared) unlocks editor
      state.outputUrl.value = null;
      expect(state.isEditorLocked.value).toBe(false);
    });

    it('instantiates useTimelineState strictly once when initializing useClipperState', async () => {
      vi.resetModules();
      const timelineFactorySpy = vi.fn();
      vi.doMock('../../app/composables/useTimelineState', async () => {
        const actual = await vi.importActual<
          typeof import('../../app/composables/useTimelineState')
        >('../../app/composables/useTimelineState');
        return {
          ...actual,
          useTimelineState: () => {
            timelineFactorySpy();
            return actual.useTimelineState();
          }
        };
      });

      try {
        const freshModule =
          await import('../../app/composables/useClipperState');
        freshModule.useClipperState();
        expect(timelineFactorySpy).toHaveBeenCalledTimes(1);
      } finally {
        vi.doUnmock('../../app/composables/useTimelineState');
        vi.resetModules();
      }
    });

    it('keeps sub-composable watchers and computeds alive after the first calling component unmounts', async () => {
      vi.resetModules();
      const nuxtApp = useNuxtApp();
      const originalPayloadState = nuxtApp.payload.state;
      nuxtApp.payload.state = reactive({});

      try {
        const { useClipperState: useIsolatedClipperState } =
          await import('../../app/composables/useClipperState');

        let state!: ReturnType<typeof useIsolatedClipperState>;
        const TransientEditor = defineComponent({
          setup() {
            state = useIsolatedClipperState();
            return () => null;
          }
        });

        const wrapper = mount(TransientEditor);
        await nextTick();
        wrapper.unmount();

        // Cover duration watcher from useClipperCover must keep shifting currentTime after unmount
        state.coverEnabled.value = true;
        state.currentTime.value = 5;
        state.coverDuration.value = 3;
        await nextTick();
        expect(state.currentTime.value).toBe(7);

        // Editor lock computed must keep recomputing after unmount
        state.isOverlayVisible.value = true;
        expect(state.isEditorLocked.value).toBe(true);
      } finally {
        nuxtApp.payload.state = originalPayloadState;
        vi.resetModules();
      }
    });
  });
});
