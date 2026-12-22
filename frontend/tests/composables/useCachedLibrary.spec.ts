// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { isProxy, isReactive, nextTick, watchEffect } from 'vue';
import { useCachedLibrary } from '../../app/composables/useCachedLibrary';
import type { CachedVideo, Hook } from '../../app/types/clipper';
import { resolveApiBase } from '../../app/utils/apiBase';
import {
  CATALOG_KEYS,
  CATALOG_TTLS,
  buildSavedHooksCacheKey,
  buildStreamInfoCacheKey,
  getWorkspaceCatalogCache
} from '../../app/utils/workspaceCatalogCache';

describe('useCachedLibrary Composable', () => {
  const API_BASE = resolveApiBase();

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({ videos: [], total: 0, has_more: false })
    );
    const library = useCachedLibrary();
    library.cachedVideos.value = [];
    library.isCachedLoading.value = false;
    library.isCachedMoreLoading.value = false;
    library.cachedVideosFetchError.value = false;
    library.cachedVideosTotal.value = 0;
    library.cachedVideosPage.value = 1;
    library.cachedVideosLimit.value = 6;
    library.cachedVideosSearch.value = '';
    library.cachedVideosSortBy.value = 'date';
    library.cachedVideosSortOrder.value = 'desc';
    library.cachedVideosHasMore.value = false;
    library.cachedVideosRequestId.value = 0;
    library.lastAccessedVideoId.value = null;
    library.lastAccessedClip.value = null;
    library.lastAccessedVideoStored.value = null;
    library.savedHooks.value = [];
    library.readyClips.value = [];
    library.isReadyClipsLoading.value = false;
    library.hasReadyClipsLoaded.value = false;
    useState<number>('activeReadyClipsLoads', () => 0).value = 0;
    library.invalidateReadyClipsCache();
    const folderState = useState<string | null>('folderName', () => null);
    folderState.value = null;
  });

  describe('initialization', () => {
    it('initializes with default query parameters and reactive state', () => {
      const library = useCachedLibrary();

      expect(library.cachedVideos.value).toEqual([]);
      expect(library.isCachedLoading.value).toBe(false);
      expect(library.isCachedMoreLoading.value).toBe(false);
      expect(library.cachedVideosFetchError.value).toBe(false);
      expect(library.cachedVideosTotal.value).toBe(0);
      expect(library.cachedVideosPage.value).toBe(1);
      expect(library.cachedVideosLimit.value).toBe(6);
      expect(library.cachedVideosSearch.value).toBe('');
      expect(library.cachedVideosSortBy.value).toBe('date');
      expect(library.cachedVideosSortOrder.value).toBe('desc');
      expect(library.cachedVideosHasMore.value).toBe(false);
      expect(library.lastAccessedVideoId.value).toBeNull();
      expect(library.lastAccessedClip.value).toBeNull();
      expect(library.lastAccessedVideo.value).toBeNull();
      expect(library.savedHooks.value).toEqual([]);
    });
  });

  describe('fetchCached pagination, search, and sorting', () => {
    it('fetches page 1 with query parameters and updates collection', async () => {
      const library = useCachedLibrary();
      const mockVideos: CachedVideo[] = [
        {
          video_id: 'vid1',
          title: 'Video 1',
          duration: 120,
          folder_name: 'v1'
        },
        { video_id: 'vid2', title: 'Video 2', duration: 180, folder_name: 'v2' }
      ];
      const mockFetch = vi.fn().mockResolvedValue({
        videos: mockVideos,
        total: 10,
        has_more: true
      });
      vi.stubGlobal('$fetch', mockFetch);

      library.cachedVideosSearch.value = 'query';
      library.cachedVideosSortBy.value = 'title';
      library.cachedVideosSortOrder.value = 'asc';
      library.cachedVideosLimit.value = 2;

      await library.fetchCached(true);

      expect(library.cachedVideosPage.value).toBe(1);
      expect(library.cachedVideos.value).toEqual(mockVideos);
      expect(library.cachedVideosTotal.value).toBe(10);
      expect(library.cachedVideosHasMore.value).toBe(true);
      expect(mockFetch).toHaveBeenCalledWith(`${API_BASE}/api/cached`, {
        params: {
          page: 1,
          limit: 2,
          sort_by: 'title',
          order: 'asc',
          search: 'query'
        }
      });
    });

    it('omits search query parameter when search is empty or cleared', async () => {
      const library = useCachedLibrary();
      const mockFetch = vi.fn().mockResolvedValue({
        videos: [],
        total: 0,
        has_more: false
      });
      vi.stubGlobal('$fetch', mockFetch);

      library.cachedVideosSearch.value = '';
      library.cachedVideosSortBy.value = 'date';
      library.cachedVideosSortOrder.value = 'desc';

      await library.fetchCached(true);

      expect(mockFetch).toHaveBeenCalledWith(`${API_BASE}/api/cached`, {
        params: {
          page: 1,
          limit: 6,
          sort_by: 'date',
          order: 'desc'
        }
      });
    });

    it('handles sorting options changes in isolation', async () => {
      const library = useCachedLibrary();
      const mockFetch = vi.fn().mockResolvedValue({
        videos: [],
        total: 0,
        has_more: false
      });
      vi.stubGlobal('$fetch', mockFetch);

      // Sort by duration ascending
      library.cachedVideosSortBy.value = 'duration';
      library.cachedVideosSortOrder.value = 'asc';
      await library.fetchCached(true);

      expect(mockFetch).toHaveBeenLastCalledWith(`${API_BASE}/api/cached`, {
        params: {
          page: 1,
          limit: 6,
          sort_by: 'duration',
          order: 'asc'
        }
      });

      // Toggle order to desc
      library.cachedVideosSortOrder.value = 'desc';
      await library.fetchCached(true);

      expect(mockFetch).toHaveBeenLastCalledWith(`${API_BASE}/api/cached`, {
        params: {
          page: 1,
          limit: 6,
          sort_by: 'duration',
          order: 'desc'
        }
      });
    });

    it('persists and restores valid sort preferences and falls back to date:desc for invalid values', () => {
      const library = useCachedLibrary();

      expect(library.setCachedVideosSort('analyzed:desc')).toBe(true);
      expect(library.cachedVideosSortBy.value).toBe('analyzed');
      expect(library.cachedVideosSortOrder.value).toBe('desc');
      expect(localStorage.getItem('yonru_cached_sort')).toBe('analyzed:desc');

      // Invalid values are ignored without overwriting stored valid value
      expect(library.setCachedVideosSort('analyzed:asc')).toBe(false);
      expect(library.setCachedVideosSort('bogus:desc')).toBe(false);
      expect(library.cachedVideosSortBy.value).toBe('analyzed');
      expect(library.cachedVideosSortOrder.value).toBe('desc');
      expect(localStorage.getItem('yonru_cached_sort')).toBe('analyzed:desc');

      // Reset state in memory and restore from localStorage
      library.cachedVideosSortBy.value = 'date';
      library.cachedVideosSortOrder.value = 'desc';
      library.restoreCachedSortPreference();
      expect(library.cachedVideosSortBy.value).toBe('analyzed');
      expect(library.cachedVideosSortOrder.value).toBe('desc');

      // Corrupted or unsupported persisted values fall back to date:desc
      localStorage.setItem('yonru_cached_sort', 'invalid:value');
      library.restoreCachedSortPreference();
      expect(library.cachedVideosSortBy.value).toBe('date');
      expect(library.cachedVideosSortOrder.value).toBe('desc');

      // Missing key falls back to date:desc
      localStorage.removeItem('yonru_cached_sort');
      library.cachedVideosSortBy.value = 'title';
      library.cachedVideosSortOrder.value = 'asc';
      library.restoreCachedSortPreference();
      expect(library.cachedVideosSortBy.value).toBe('date');
      expect(library.cachedVideosSortOrder.value).toBe('desc');
    });

    it('accumulates videos on subsequent page loads without reset', async () => {
      const library = useCachedLibrary();
      const page1Videos: CachedVideo[] = [
        { video_id: 'vid1', title: 'Video 1', duration: 100, folder_name: 'v1' }
      ];
      const page2Videos: CachedVideo[] = [
        { video_id: 'vid2', title: 'Video 2', duration: 200, folder_name: 'v2' }
      ];

      const mockFetch = vi.fn().mockResolvedValueOnce({
        videos: page1Videos,
        total: 2,
        has_more: true
      });
      vi.stubGlobal('$fetch', mockFetch);

      await library.fetchCached(true);
      expect(library.cachedVideos.value).toEqual(page1Videos);

      mockFetch.mockResolvedValueOnce({
        videos: page2Videos,
        total: 2,
        has_more: false
      });

      library.cachedVideosPage.value = 2;
      await library.fetchCached(false);

      expect(library.cachedVideosPage.value).toBe(2);
      expect(library.cachedVideos.value).toEqual([
        ...page1Videos,
        ...page2Videos
      ]);
      expect(library.cachedVideosHasMore.value).toBe(false);
    });

    it('manages loading states for initial and subsequent fetches', async () => {
      const library = useCachedLibrary();
      let resolvePromise: any;
      const fetchPromise = new Promise(resolve => {
        resolvePromise = resolve;
      });
      vi.stubGlobal('$fetch', vi.fn().mockReturnValue(fetchPromise));

      const runPage1 = library.fetchCached(true);
      expect(library.isCachedLoading.value).toBe(true);
      expect(library.isCachedMoreLoading.value).toBe(false);

      resolvePromise({ videos: [], total: 0, has_more: false });
      await runPage1;
      expect(library.isCachedLoading.value).toBe(false);

      // Subsequent page fetch
      library.cachedVideosPage.value = 2;
      const fetchPromise2 = new Promise(resolve => {
        resolvePromise = resolve;
      });
      vi.stubGlobal('$fetch', vi.fn().mockReturnValue(fetchPromise2));

      const runPage2 = library.fetchCached(false);
      expect(library.isCachedLoading.value).toBe(false);
      expect(library.isCachedMoreLoading.value).toBe(true);

      resolvePromise({ videos: [], total: 0, has_more: false });
      await runPage2;
      expect(library.isCachedMoreLoading.value).toBe(false);
    });

    it('handles fetch errors on page 1 and subsequent pages', async () => {
      const library = useCachedLibrary();
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockRejectedValue(new Error('Network error'))
      );

      // Error on page 1
      await library.fetchCached(true);
      expect(library.cachedVideos.value).toEqual([]);
      expect(library.cachedVideosTotal.value).toBe(0);
      expect(library.cachedVideosHasMore.value).toBe(false);
      expect(library.cachedVideosFetchError.value).toBe(false);

      // Error on subsequent page
      library.cachedVideos.value = [
        { video_id: 'v1', title: 'V1', duration: 10, folder_name: 'f1' }
      ];
      library.cachedVideosPage.value = 2;

      await library.fetchCached(false);
      expect(library.cachedVideos.value).toHaveLength(1);
      expect(library.cachedVideosFetchError.value).toBe(true);
    });
  });

  describe('race condition cancellation', () => {
    it('deduplicates concurrent identical-param fetchCached(true) calls into a single request', async () => {
      const library = useCachedLibrary();

      let resolveFetch!: (val: unknown) => void;
      const pendingFetch = new Promise(resolve => {
        resolveFetch = resolve;
      });
      const mockFetch = vi.fn().mockReturnValue(pendingFetch);
      vi.stubGlobal('$fetch', mockFetch);

      const p1 = library.fetchCached(true);
      const p2 = library.fetchCached(true);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      resolveFetch({
        videos: [
          {
            video_id: 'v_dedup',
            title: 'Deduped',
            duration: 15,
            folder_name: 'fn_dedup'
          }
        ],
        total: 1,
        has_more: false
      });
      await Promise.all([p1, p2]);

      expect(library.cachedVideos.value).toHaveLength(1);
      expect(library.cachedVideos.value[0]?.video_id).toBe('v_dedup');
    });

    it('discards stale responses when newer fetch with distinct query or force is initiated', async () => {
      const library = useCachedLibrary();

      let resolveOlder!: (val: unknown) => void;
      let resolveNewer!: (val: unknown) => void;
      const olderPromise = new Promise(resolve => {
        resolveOlder = resolve;
      });
      const newerPromise = new Promise(resolve => {
        resolveNewer = resolve;
      });

      let callCount = 0;
      const mockFetch = vi.fn().mockImplementation(() => {
        callCount++;
        return callCount === 1 ? olderPromise : newerPromise;
      });
      vi.stubGlobal('$fetch', mockFetch);

      library.cachedVideosSearch.value = 'older';
      const runOlder = library.fetchCached(true);

      library.cachedVideosSearch.value = 'newer';
      const runNewer = library.fetchCached(true);

      // Newer resolves first
      resolveNewer({
        videos: [
          {
            video_id: 'v_newer',
            title: 'Newer',
            duration: 10,
            folder_name: 'fn_newer'
          }
        ],
        total: 1,
        has_more: false
      });
      await runNewer;

      expect(library.cachedVideos.value[0]?.video_id).toBe('v_newer');

      // Older resolves later
      resolveOlder({
        videos: [
          {
            video_id: 'v_older',
            title: 'Older',
            duration: 10,
            folder_name: 'fn_older'
          }
        ],
        total: 1,
        has_more: false
      });
      await runOlder;

      // Must NOT be overwritten by older request
      expect(library.cachedVideos.value[0]?.video_id).toBe('v_newer');

      // Also verify out-of-order discard when same params are forced
      let resolveForcedOlder!: (val: unknown) => void;
      let resolveForcedNewer!: (val: unknown) => void;
      const forcedOlder = new Promise(resolve => {
        resolveForcedOlder = resolve;
      });
      const forcedNewer = new Promise(resolve => {
        resolveForcedNewer = resolve;
      });
      mockFetch
        .mockReturnValueOnce(forcedOlder)
        .mockReturnValueOnce(forcedNewer);

      const pForceOlder = library.fetchCached(true, { force: true });
      const pForceNewer = library.fetchCached(true, { force: true });

      resolveForcedNewer({
        videos: [
          {
            video_id: 'v_forced_newer',
            title: 'Forced Newer',
            duration: 20,
            folder_name: 'fn_forced_newer'
          }
        ],
        total: 1,
        has_more: false
      });
      await pForceNewer;

      resolveForcedOlder({
        videos: [
          {
            video_id: 'v_forced_older',
            title: 'Forced Older',
            duration: 20,
            folder_name: 'fn_forced_older'
          }
        ],
        total: 1,
        has_more: false
      });
      await pForceOlder;

      expect(library.cachedVideos.value[0]?.video_id).toBe('v_forced_newer');
    });
  });

  describe('lastAccessedVideo multi-tier resolution and fallback cache', () => {
    it('resolves lastAccessedVideo prioritizing clip folder over video id', async () => {
      const library = useCachedLibrary();
      const videoA: CachedVideo = {
        video_id: 'vidA',
        title: 'Video A',
        duration: 10,
        folder_name: 'folderA'
      };
      const videoB: CachedVideo = {
        video_id: 'vidB',
        title: 'Video B',
        duration: 20,
        folder_name: 'folderB'
      };

      library.cachedVideos.value = [videoA, videoB];

      library.setLastAccessed('vidB');
      expect(library.lastAccessedVideo.value).toEqual(videoB);

      library.setLastClip('folderA', 'clip1', 'Clip Title');
      await nextTick();

      // Clip folder has higher priority than lastAccessedVideoId
      expect(library.lastAccessedVideo.value).toEqual(videoA);
    });

    it('falls back to lastAccessedVideoStored when target video is paginated out', async () => {
      const library = useCachedLibrary();
      const targetVideo: CachedVideo = {
        video_id: 'vid_target',
        title: 'Target Video',
        duration: 300,
        folder_name: 'folder_target'
      };

      library.cachedVideos.value = [targetVideo];
      library.setLastAccessed('vid_target');
      await nextTick();

      expect(library.lastAccessedVideo.value).toEqual(targetVideo);

      // Now video is paginated out of cachedVideos list
      library.cachedVideos.value = [
        {
          video_id: 'vid_other',
          title: 'Other Video',
          duration: 100,
          folder_name: 'folder_other'
        }
      ];
      await nextTick();

      // Fallback cache should still resolve target video
      expect(library.lastAccessedVideo.value).toEqual(targetVideo);
    });

    it('retains lastAccessedVideo via fallback cache when items are sorted out of the active list', async () => {
      const library = useCachedLibrary();
      const sortedOutVideo: CachedVideo = {
        video_id: 'vid_sorted_out',
        title: 'A Sorted Out Video',
        duration: 150,
        folder_name: 'folder_sorted'
      };

      library.cachedVideos.value = [sortedOutVideo];
      library.setLastClip('folder_sorted', 'clip_101', 'Sorted Clip');
      await nextTick();

      expect(library.lastAccessedVideo.value).toEqual(sortedOutVideo);

      // Simulate sorting reversing order such that only different videos are present
      library.cachedVideos.value = [
        {
          video_id: 'vid_z',
          title: 'Z Video',
          duration: 400,
          folder_name: 'folder_z'
        }
      ];
      await nextTick();

      // Fallback cache preserves the clip parent video
      expect(library.lastAccessedVideo.value).toEqual(sortedOutVideo);
    });

    it('resolves lastAccessedVideo when clip folder matches video_id', async () => {
      const library = useCachedLibrary();
      const videoById: CachedVideo = {
        video_id: 'youtube_id_123',
        title: 'YouTube ID Video',
        duration: 250,
        folder_name: 'different_folder_name'
      };

      library.cachedVideos.value = [videoById];
      library.setLastClip('youtube_id_123', 'clip_abc', 'YouTube Clip');
      await nextTick();

      expect(library.lastAccessedVideo.value).toEqual(videoById);
    });

    it('persists setLastAccessed and setLastClip to localStorage', () => {
      const library = useCachedLibrary();

      library.setLastAccessed('my_video_123');
      expect(localStorage.getItem('yonru_last_video')).toBe('my_video_123');

      library.setLastClip(
        'folderX',
        'clipY',
        'My Clip Title',
        '/thumb.jpg',
        'My Theme',
        'Parent Title'
      );
      const storedClip = JSON.parse(
        localStorage.getItem('yonru_last_clip') || '{}'
      );
      expect(storedClip).toEqual({
        folder: 'folderX',
        clip_id: 'clipY',
        title: 'My Theme',
        theme: 'My Theme',
        video_title: 'Parent Title',
        thumbnail_url: '/thumb.jpg'
      });
    });

    it('does not cause recursive update loops during reactive observation', async () => {
      const library = useCachedLibrary();
      const video: CachedVideo = {
        video_id: 'vid1',
        title: 'Vid 1',
        duration: 10,
        folder_name: 'f1'
      };
      library.cachedVideos.value = [video];

      let count = 0;
      const stop = watchEffect(() => {
        count++;
        const _v = library.lastAccessedVideo.value;
        const _s = library.lastAccessedVideoStored.value;
      });

      library.setLastClip('f1', 'c1', 'Test Clip');
      await nextTick();

      stop();
      expect(count).toBeLessThan(10);
    });
  });

  describe('saved hooks management', () => {
    it('fetches saved hooks for a folder from shared state and updates state', async () => {
      const folderState = useState<string | null>('folderName', () => null);
      folderState.value = 'my_folder';
      const library = useCachedLibrary();

      const mockHooks: Hook[] = [
        { start: 0, end: 10, theme: 'Hook 1' },
        { start: 15, end: 30, theme: 'Hook 2' }
      ];
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockResolvedValue({ saved_hooks: mockHooks })
      );

      await library.fetchSavedHooks();

      expect(library.savedHooks.value).toEqual(mockHooks);
      expect($fetch).toHaveBeenCalledWith(
        `${API_BASE}/api/cached/my_folder/saved_hooks`
      );
    });

    it('allows overriding target folder in fetchSavedHooks', async () => {
      const library = useCachedLibrary();
      const mockHooks: Hook[] = [
        { start: 5, end: 20, theme: 'Direct Folder Hook' }
      ];
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockResolvedValue({ saved_hooks: mockHooks })
      );

      await library.fetchSavedHooks('explicit_folder');

      expect(library.savedHooks.value).toEqual(mockHooks);
      expect($fetch).toHaveBeenCalledWith(
        `${API_BASE}/api/cached/explicit_folder/saved_hooks`
      );
    });

    it('handles saved hooks fetch failure gracefully', async () => {
      const library = useCachedLibrary();
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockRejectedValue(new Error('Fetch failed'))
      );

      await library.fetchSavedHooks('failing_folder');

      expect(library.savedHooks.value).toEqual([]);
    });

    it('saves a hook and updates savedHooks collection', async () => {
      const folderState = useState<string | null>('folderName', () => null);
      folderState.value = 'folder_for_save';
      const library = useCachedLibrary();

      const newHook: Hook = { start: 10, end: 25, theme: 'Newly Saved' };
      const updatedList: Hook[] = [newHook];

      const mockFetch = vi.fn().mockResolvedValue({ saved_hooks: updatedList });
      vi.stubGlobal('$fetch', mockFetch);

      const success = await library.saveHook(newHook);

      expect(success).toBe(true);
      expect(library.savedHooks.value).toEqual(updatedList);
      expect(mockFetch).toHaveBeenCalledWith(
        `${API_BASE}/api/cached/saved_hooks`,
        {
          method: 'POST',
          body: { folder_name: 'folder_for_save', hook: newHook }
        }
      );
    });

    it('returns false when saveHook is called without folder or on network failure', async () => {
      const library = useCachedLibrary();
      const hook: Hook = { start: 1, end: 5, theme: 'Test' };

      // No folder available
      const noFolderResult = await library.saveHook(hook);
      expect(noFolderResult).toBe(false);

      // Network error with explicit folder
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockRejectedValue(new Error('Save error'))
      );
      const errorResult = await library.saveHook(hook, 'folder_with_error');
      expect(errorResult).toBe(false);
    });

    it('deletes a saved hook and updates savedHooks', async () => {
      const library = useCachedLibrary();
      const remainingHooks: Hook[] = [
        { start: 0, end: 10, theme: 'Remaining' }
      ];
      const mockFetch = vi
        .fn()
        .mockResolvedValue({ saved_hooks: remainingHooks });
      vi.stubGlobal('$fetch', mockFetch);

      await library.deleteSavedHook('hook_to_delete', 'target_folder');

      expect(library.savedHooks.value).toEqual(remainingHooks);
      expect(mockFetch).toHaveBeenCalledWith(
        `${API_BASE}/api/cached/target_folder/saved_hooks/hook_to_delete`,
        { method: 'DELETE' }
      );
    });

    it('caches savedHooks per folder, never caches errors, and patches cache on save/delete', async () => {
      const library = useCachedLibrary();
      const initialHooks: Hook[] = [
        { start: 0, end: 10, theme: 'Cached Hook' }
      ];
      const savedList: Hook[] = [
        { id: 'h1', start: 0, end: 10, theme: 'Cached Hook' },
        { id: 'h2', start: 12, end: 22, theme: 'Added Hook' }
      ];
      const afterDeleteList: Hook[] = [
        { id: 'h2', start: 12, end: 22, theme: 'Added Hook' }
      ];

      const mockFetch = vi
        .fn()
        .mockRejectedValueOnce(new Error('temporary error'))
        .mockResolvedValueOnce({ saved_hooks: initialHooks })
        .mockResolvedValueOnce({ saved_hooks: savedList })
        .mockResolvedValueOnce({ saved_hooks: afterDeleteList });
      vi.stubGlobal('$fetch', mockFetch);

      // Failed fetch must not be cached; retry should hit network
      await library.fetchSavedHooks('folder_cache');
      expect(library.savedHooks.value).toEqual([]);

      await library.fetchSavedHooks('folder_cache');
      expect(library.savedHooks.value).toEqual(initialHooks);
      expect(mockFetch).toHaveBeenCalledTimes(2);

      // Cached hit within 30s TTL makes 0 additional GETs
      await library.fetchSavedHooks('folder_cache');
      expect(mockFetch).toHaveBeenCalledTimes(2);

      // saveHook patches cache so next fetchSavedHooks returns patched data without GET
      await library.saveHook(
        { id: 'h2', start: 12, end: 22, theme: 'Added Hook' },
        'folder_cache'
      );
      expect(
        getWorkspaceCatalogCache().peek<Hook[]>(
          buildSavedHooksCacheKey('folder_cache')
        )
      ).toEqual(savedList);

      await library.fetchSavedHooks('folder_cache');
      expect(library.savedHooks.value).toEqual(savedList);
      expect(mockFetch).toHaveBeenCalledTimes(3);

      // deleteSavedHook patches cache too
      await library.deleteSavedHook('h1', 'folder_cache');
      await library.fetchSavedHooks('folder_cache');
      expect(library.savedHooks.value).toEqual(afterDeleteList);
      expect(mockFetch).toHaveBeenCalledTimes(4);
    });
  });

  describe('ready clips single-flight cache', () => {
    it('deduplicates concurrent fetchReadyClips calls and reuses fresh results until forced', async () => {
      const library = useCachedLibrary();
      let resolveFetch!: (value: unknown) => void;
      const pendingPromise = new Promise(resolve => {
        resolveFetch = resolve;
      });
      const mockFetch = vi.fn().mockReturnValue(pendingPromise);
      vi.stubGlobal('$fetch', mockFetch);

      const p1 = library.fetchReadyClips();
      const p2 = library.fetchReadyClips();
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(library.isReadyClipsLoading.value).toBe(true);

      resolveFetch({
        clips: [{ folder_name: 'f1', clip_id: '10_20_clip', theme: 'Clip 1' }]
      });
      const [r1, r2] = await Promise.all([p1, p2]);
      expect(r1).toHaveLength(1);
      expect(r2).toHaveLength(1);
      expect(library.isReadyClipsLoading.value).toBe(false);
      expect(library.hasReadyClipsLoaded.value).toBe(true);

      // Fresh call within 30s window reuses cache without hitting network
      const r3 = await library.fetchReadyClips();
      expect(r3).toHaveLength(1);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      // Forced call bypasses freshness window
      mockFetch.mockResolvedValueOnce({
        clips: [
          { folder_name: 'f1', clip_id: '10_20_clip', theme: 'Clip 1' },
          { folder_name: 'f1', clip_id: '30_45_clip', theme: 'Clip 2' }
        ]
      });
      const r4 = await library.fetchReadyClips({ force: true });
      expect(r4).toHaveLength(2);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it('keeps hasReadyClipsLoaded false when fetchReadyClips fails and recovers on retry', async () => {
      const library = useCachedLibrary();
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const mockFetch = vi
        .fn()
        .mockRejectedValueOnce(new Error('ready clips down'))
        .mockResolvedValueOnce({
          clips: [{ folder_name: 'f1', clip_id: 'c1', theme: 'Recovered' }]
        });
      vi.stubGlobal('$fetch', mockFetch);

      const failed = await library.fetchReadyClips();
      expect(failed).toEqual([]);
      expect(library.isReadyClipsLoading.value).toBe(false);
      expect(library.hasReadyClipsLoaded.value).toBe(false);
      expect(getWorkspaceCatalogCache().hasFresh(CATALOG_KEYS.readyClips)).toBe(
        false
      );

      const recovered = await library.fetchReadyClips();
      expect(recovered).toHaveLength(1);
      expect(library.hasReadyClipsLoaded.value).toBe(true);
      expect(library.isReadyClipsLoading.value).toBe(false);
      expect(mockFetch).toHaveBeenCalledTimes(2);
      consoleErrorSpy.mockRestore();
    });

    it('marks fetched cachedVideos, readyClips, and savedHooks arrays with markRaw', async () => {
      const library = useCachedLibrary();
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockImplementation((url: string) => {
          if (url.includes('/api/ready-clips')) {
            return Promise.resolve({
              clips: [{ folder_name: 'f1', clip_id: 'c1', theme: 'Clip' }]
            });
          }
          if (url.includes('/saved_hooks')) {
            return Promise.resolve({
              saved_hooks: [{ start: 0, end: 5, theme: 'Saved' }]
            });
          }
          return Promise.resolve({
            videos: [
              {
                video_id: 'v1',
                title: 'Video 1',
                duration: 10,
                folder_name: 'f1'
              }
            ],
            total: 1,
            has_more: false
          });
        })
      );

      await library.fetchCached(true);
      await library.fetchReadyClips();
      await library.fetchSavedHooks('f1');

      expect(isReactive(library.cachedVideos.value)).toBe(false);
      expect(isProxy(library.cachedVideos.value)).toBe(false);
      expect(isReactive(library.readyClips.value)).toBe(false);
      expect(isProxy(library.readyClips.value)).toBe(false);
      expect(isReactive(library.savedHooks.value)).toBe(false);
      expect(isProxy(library.savedHooks.value)).toBe(false);
    });

    it('ignores in-flight fetchReadyClips result when invalidated before resolution without overwriting readyClips or latching hasReadyClipsLoaded', async () => {
      const library = useCachedLibrary();
      let resolveFetch!: (value: unknown) => void;
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockImplementation(
          () =>
            new Promise(resolve => {
              resolveFetch = resolve;
            })
        )
      );

      const pending = library.fetchReadyClips();
      expect(library.isReadyClipsLoading.value).toBe(true);

      library.invalidateReadyClipsCache();

      resolveFetch({
        clips: [{ folder_name: 'f1', clip_id: 'stale_clip', theme: 'Stale' }]
      });
      await pending;

      expect(library.readyClips.value).toEqual([]);
      expect(library.hasReadyClipsLoaded.value).toBe(false);
      expect(library.isReadyClipsLoading.value).toBe(false);
    });

    it('ignores in-flight fetchSavedHooks result when invalidated before resolution', async () => {
      const library = useCachedLibrary();
      let resolveFetch!: (value: unknown) => void;
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockImplementation(
          () =>
            new Promise(resolve => {
              resolveFetch = resolve;
            })
        )
      );

      const pending = library.fetchSavedHooks('folder_stale');
      library.invalidateCachedVideoSource('folder_stale');

      resolveFetch({
        saved_hooks: [{ start: 0, end: 10, theme: 'Stale Hook' }]
      });
      await pending;

      expect(library.savedHooks.value).toEqual([]);
    });

    it('invalidates only matching streamInfo cache entry when folder maps to a known video_id and falls back to prefix invalidation otherwise', () => {
      const library = useCachedLibrary();
      const cache = getWorkspaceCatalogCache();
      const keyA = buildStreamInfoCacheKey('vid-a');
      const keyB = buildStreamInfoCacheKey('vid-b');

      library.cachedVideos.value = [
        {
          folder_name: 'folder-a',
          video_id: 'vid-a',
          title: 'A'
        } as CachedVideo
      ];
      cache.prime(
        keyA,
        { video_id: 'vid-a', mode: 'muxed', video_url: '/a' },
        CATALOG_TTLS.streamInfo
      );
      cache.prime(
        keyB,
        { video_id: 'vid-b', mode: 'muxed', video_url: '/b' },
        CATALOG_TTLS.streamInfo
      );

      library.invalidateCachedVideoSource('folder-a');

      expect(cache.hasFresh(keyA, CATALOG_TTLS.streamInfo)).toBe(false);
      expect(cache.hasFresh(keyB, CATALOG_TTLS.streamInfo)).toBe(true);

      // Unknown folder falls back to invalidating all streamInfo:* entries
      cache.prime(
        keyA,
        { video_id: 'vid-a', mode: 'muxed', video_url: '/a' },
        CATALOG_TTLS.streamInfo
      );
      library.invalidateCachedVideoSource('unloaded-folder');

      expect(cache.hasFresh(keyA, CATALOG_TTLS.streamInfo)).toBe(false);
      expect(cache.hasFresh(keyB, CATALOG_TTLS.streamInfo)).toBe(false);

      // Omitted folder also invalidates all streamInfo:* entries
      cache.prime(
        keyA,
        { video_id: 'vid-a', mode: 'muxed', video_url: '/a' },
        CATALOG_TTLS.streamInfo
      );
      cache.prime(
        keyB,
        { video_id: 'vid-b', mode: 'muxed', video_url: '/b' },
        CATALOG_TTLS.streamInfo
      );
      library.invalidateCachedVideoSource();

      expect(cache.hasFresh(keyA, CATALOG_TTLS.streamInfo)).toBe(false);
      expect(cache.hasFresh(keyB, CATALOG_TTLS.streamInfo)).toBe(false);
    });

    it('shares activeReadyClipsLoads and isReadyClipsLoading across multiple useCachedLibrary() instances', async () => {
      const libA = useCachedLibrary();
      const libB = useCachedLibrary();

      let resolveInitial!: (value: unknown) => void;
      let resolveForced!: (value: unknown) => void;
      const mockFetch = vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise(resolve => {
              resolveInitial = resolve;
            })
        )
        .mockImplementationOnce(
          () =>
            new Promise(resolve => {
              resolveForced = resolve;
            })
        );
      vi.stubGlobal('$fetch', mockFetch);

      const pA = libA.fetchReadyClips();
      const pB = libB.fetchReadyClips({ force: true });

      expect(libA.isReadyClipsLoading.value).toBe(true);
      expect(libB.isReadyClipsLoading.value).toBe(true);

      resolveInitial({
        clips: [{ folder_name: 'f1', clip_id: 'old_clip', theme: 'Old' }]
      });
      await pA;

      expect(libA.isReadyClipsLoading.value).toBe(true);
      expect(libB.isReadyClipsLoading.value).toBe(true);
      expect(libA.readyClips.value).toEqual([]);

      resolveForced({
        clips: [{ folder_name: 'f1', clip_id: 'new_clip', theme: 'New' }]
      });
      await pB;

      expect(libA.isReadyClipsLoading.value).toBe(false);
      expect(libB.isReadyClipsLoading.value).toBe(false);
      expect(libA.readyClips.value.map(c => c.clip_id)).toEqual(['new_clip']);
    });

    it('preserves fresh readyClips and cache when invalidateReadyClipsCache is followed by refresh across settlement orders', async () => {
      const library = useCachedLibrary();
      const cache = getWorkspaceCatalogCache();
      const clipA = { folder_name: 'f1', clip_id: 'clip_a', theme: 'Clip A' };
      const clipB = { folder_name: 'f1', clip_id: 'clip_b', theme: 'Clip B' };
      const clipC = { folder_name: 'f1', clip_id: 'clip_c', theme: 'Clip C' };

      const createDeferred = <T>() => {
        let resolve!: (value: T) => void;
        const promise = new Promise<T>(res => {
          resolve = res;
        });
        return { promise, resolve };
      };

      // Case 1: invalidate + forced silent refresh resolves before fenced initial flight
      const staleFlight1 = createDeferred<{ clips: unknown[] }>();
      const freshFlight1 = createDeferred<{ clips: unknown[] }>();
      const mockFetch = vi
        .fn()
        .mockReturnValueOnce(staleFlight1.promise)
        .mockReturnValueOnce(freshFlight1.promise);
      vi.stubGlobal('$fetch', mockFetch);

      const p1 = library.fetchReadyClips();
      library.invalidateReadyClipsCache();
      const p2 = library.fetchReadyClips({ force: true, silent: true });
      expect(mockFetch).toHaveBeenCalledTimes(2);

      freshFlight1.resolve({ clips: [clipA, clipB, clipC] });
      await p2;

      staleFlight1.resolve({ clips: [clipA, clipB] });
      await p1;

      expect(library.readyClips.value.map(c => c.clip_id)).toEqual([
        'clip_a',
        'clip_b',
        'clip_c'
      ]);
      expect(library.hasReadyClipsLoaded.value).toBe(true);
      expect(library.isReadyClipsLoading.value).toBe(false);
      expect(
        cache
          .peek<Array<{ clip_id: string }>>(CATALOG_KEYS.readyClips)
          ?.map(c => c.clip_id)
      ).toEqual(['clip_a', 'clip_b', 'clip_c']);

      // Case 2: fenced flight settles first, then forced refresh resolves; plus non-forced post-invalidation call starts fresh flight
      cache.reset();
      library.readyClips.value = [];
      library.hasReadyClipsLoaded.value = false;

      const staleFlight2 = createDeferred<{ clips: unknown[] }>();
      const freshFlight2 = createDeferred<{ clips: unknown[] }>();
      mockFetch.mockReset();
      mockFetch
        .mockReturnValueOnce(staleFlight2.promise)
        .mockReturnValueOnce(freshFlight2.promise);

      const p3 = library.fetchReadyClips();
      library.invalidateReadyClipsCache();
      const p4 = library.fetchReadyClips({ force: true, silent: true });

      staleFlight2.resolve({ clips: [clipA, clipB] });
      await p3;
      expect(library.readyClips.value).toEqual([]);
      expect(library.hasReadyClipsLoaded.value).toBe(false);

      freshFlight2.resolve({ clips: [clipA, clipB, clipC] });
      await p4;
      expect(library.readyClips.value.map(c => c.clip_id)).toEqual([
        'clip_a',
        'clip_b',
        'clip_c'
      ]);
      expect(library.hasReadyClipsLoaded.value).toBe(true);
      expect(library.isReadyClipsLoading.value).toBe(false);

      // Non-forced fetchReadyClips after invalidateReadyClipsCache starts a new flight instead of joining fenced flight
      cache.reset();
      library.readyClips.value = [];
      library.hasReadyClipsLoaded.value = false;
      const staleFlight3 = createDeferred<{ clips: unknown[] }>();
      const nonForcedFlight3 = createDeferred<{ clips: unknown[] }>();
      mockFetch.mockReset();
      mockFetch
        .mockReturnValueOnce(staleFlight3.promise)
        .mockReturnValueOnce(nonForcedFlight3.promise);

      const p5 = library.fetchReadyClips();
      library.invalidateReadyClipsCache();
      const p6 = library.fetchReadyClips({ silent: true });
      expect(mockFetch).toHaveBeenCalledTimes(2);

      staleFlight3.resolve({ clips: [clipA] });
      nonForcedFlight3.resolve({ clips: [clipA, clipB, clipC] });
      await Promise.all([p5, p6]);

      expect(library.readyClips.value.map(c => c.clip_id)).toEqual([
        'clip_a',
        'clip_b',
        'clip_c'
      ]);
      expect(library.hasReadyClipsLoaded.value).toBe(true);
      expect(library.isReadyClipsLoading.value).toBe(false);
    });
  });
});
