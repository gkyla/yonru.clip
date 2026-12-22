import {
  computed,
  effectScope,
  markRaw,
  watch,
  type EffectScope,
  type Ref
} from 'vue';
import type {
  CachedSortValue,
  CachedVideo,
  LastAccessedClip,
  Hook,
  ReadyClip
} from '../types/clipper';
import { resolveApiBase } from '../utils/apiBase';
import {
  CATALOG_KEYS,
  CATALOG_TTLS,
  type CachedVideosCachePayload,
  buildCachedVideosCacheKey,
  buildSavedHooksCacheKey,
  buildStreamInfoCacheKey,
  getWorkspaceCatalogCache
} from '../utils/workspaceCatalogCache';

export interface FetchReadyClipsOptions {
  force?: boolean;
  silent?: boolean;
}

export const CACHED_SORT_STORAGE_KEY = 'yonru_cached_sort';

export const ALLOWED_CACHED_SORT_OPTIONS: readonly CachedSortValue[] = [
  'date:desc',
  'date:asc',
  'analyzed:desc',
  'title:asc',
  'title:desc',
  'duration:desc',
  'duration:asc'
];

function isAllowedCachedSort(value: string): value is CachedSortValue {
  return ALLOWED_CACHED_SORT_OPTIONS.some(opt => opt === value);
}

let lastAccessedSyncScope: EffectScope | null = null;
let boundCachedVideosRef: Ref<CachedVideo[]> | null = null;

export const useCachedLibrary = () => {
  const API_BASE = resolveApiBase();
  const folderName = useState<string | null>('folderName', () => null);

  // Cached Videos State & Pagination & Search & Sort
  const cachedVideos = useState<CachedVideo[]>('cachedVideos', () => []);
  const isCachedLoading = useState<boolean>('isCachedLoading', () => false);
  const isCachedMoreLoading = useState<boolean>(
    'isCachedMoreLoading',
    () => false
  );
  const cachedVideosFetchError = useState<boolean>(
    'cachedVideosFetchError',
    () => false
  );
  const cachedVideosTotal = useState<number>('cachedVideosTotal', () => 0);
  const cachedVideosPage = useState<number>('cachedVideosPage', () => 1);
  const cachedVideosLimit = useState<number>('cachedVideosLimit', () => 6);
  const cachedVideosSearch = useState<string>('cachedVideosSearch', () => '');
  const cachedVideosSortBy = useState<string>(
    'cachedVideosSortBy',
    () => 'date'
  );
  const cachedVideosSortOrder = useState<string>(
    'cachedVideosSortOrder',
    () => 'desc'
  );
  const cachedVideosHasMore = useState<boolean>(
    'cachedVideosHasMore',
    () => false
  );
  const cachedVideosRequestId = useState<number>(
    'cachedVideosRequestId',
    () => 0
  );

  // Last Accessed State & Fallback Cache
  const lastAccessedVideoId = useState<string | null>(
    'lastAccessedVideoId',
    () => null
  );
  const lastAccessedClip = useState<LastAccessedClip | null>(
    'lastAccessedClip',
    () => null
  );
  const lastAccessedVideoStored = useState<CachedVideo | null>(
    'lastAccessedVideoStored',
    () => null
  );

  // Saved Hooks State
  const savedHooks = useState<Hook[]>('savedHooks', () => []);

  // Ready Clips State
  const readyClips = useState<ReadyClip[]>('readyClips', () => []);
  const isReadyClipsLoading = useState<boolean>(
    'isReadyClipsLoading',
    () => false
  );
  const hasReadyClipsLoaded = useState<boolean>(
    'hasReadyClipsLoaded',
    () => false
  );
  const activeReadyClipsLoads = useState<number>(
    'activeReadyClipsLoads',
    () => 0
  );

  function updateStoredVideo(vid: CachedVideo) {
    lastAccessedVideoStored.value = vid;
    if (import.meta.client) {
      localStorage.setItem('yonru_last_video_stored', JSON.stringify(vid));
    }
  }

  const lastAccessedVideo = computed(() => {
    const clip = lastAccessedClip.value;
    // 1. Prioritize parent video of the last accessed clip from cachedVideos
    if (clip && clip.folder) {
      const vid = cachedVideos.value.find(
        v => v.folder_name === clip.folder || v.video_id === clip.folder
      );
      if (vid) {
        return vid;
      }
    }
    // 2. Fallback to stored video matching last accessed clip
    if (clip && clip.folder && lastAccessedVideoStored.value) {
      const stored = lastAccessedVideoStored.value;
      if (
        stored.folder_name === clip.folder ||
        stored.video_id === clip.folder
      ) {
        return stored;
      }
    }
    // 3. Fallback to last accessed video ID from cachedVideos
    if (lastAccessedVideoId.value) {
      const vid = cachedVideos.value.find(
        v => v.video_id === lastAccessedVideoId.value
      );
      if (vid) {
        return vid;
      }
    }
    // 4. Fallback to stored video matching last accessed video ID
    if (lastAccessedVideoStored.value && lastAccessedVideoId.value) {
      const stored = lastAccessedVideoStored.value;
      if (stored.video_id === lastAccessedVideoId.value) {
        return stored;
      }
    }
    return null;
  });

  function syncLastAccessedVideoStored([clip, vidId, videos]: [
    LastAccessedClip | null,
    string | null,
    CachedVideo[]
  ]) {
    if (clip && clip.folder) {
      const vid = videos.find(
        v => v.folder_name === clip.folder || v.video_id === clip.folder
      );
      if (vid) {
        updateStoredVideo(vid);
        return;
      }
    }
    if (vidId) {
      const vid = videos.find(v => v.video_id === vidId);
      if (vid) {
        updateStoredVideo(vid);
      }
    }
  }

  // Isolate singleton watcher inside detached scope so repeated composable calls do not duplicate watchers
  if (import.meta.server) {
    watch(
      [lastAccessedClip, lastAccessedVideoId, cachedVideos],
      syncLastAccessedVideoStored,
      { immediate: true }
    );
  } else if (!lastAccessedSyncScope || boundCachedVideosRef !== cachedVideos) {
    lastAccessedSyncScope?.stop();
    boundCachedVideosRef = cachedVideos;
    lastAccessedSyncScope = effectScope(true);
    lastAccessedSyncScope.run(() => {
      watch(
        [lastAccessedClip, lastAccessedVideoId, cachedVideos],
        syncLastAccessedVideoStored,
        { immediate: true }
      );
    });
  }

  async function fetchCached(reset = false, options?: { force?: boolean }) {
    if (reset) {
      cachedVideosPage.value = 1;
      cachedVideosFetchError.value = false;
      isCachedMoreLoading.value = false;
    }
    const requestedPage = reset ? 1 : cachedVideosPage.value;
    const force = options?.force === true;
    const cache = getWorkspaceCatalogCache();
    const cacheKey = buildCachedVideosCacheKey({
      page: requestedPage,
      limit: cachedVideosLimit.value,
      sortBy: cachedVideosSortBy.value,
      order: cachedVideosSortOrder.value,
      search: cachedVideosSearch.value
    });
    const isFreshHit =
      !force && cache.hasFresh(cacheKey, CATALOG_TTLS.cachedVideos);

    if (requestedPage === 1) {
      if (!isFreshHit) {
        isCachedLoading.value = true;
      }
    } else {
      if (!isFreshHit) {
        isCachedMoreLoading.value = true;
      }
      cachedVideosFetchError.value = false;
    }

    cachedVideosRequestId.value++;
    const reqId = cachedVideosRequestId.value;

    try {
      const result = await cache.loadWithMeta<
        CachedVideosCachePayload<CachedVideo>
      >(
        cacheKey,
        async () => {
          const queryParams: Record<string, string | number> = {
            page: requestedPage,
            limit: cachedVideosLimit.value,
            sort_by: cachedVideosSortBy.value,
            order: cachedVideosSortOrder.value
          };
          if (cachedVideosSearch.value) {
            queryParams.search = cachedVideosSearch.value;
          }

          const res = await $fetch<{
            videos?: CachedVideo[];
            total?: number;
            has_more?: boolean;
          }>(`${API_BASE}/api/cached`, { params: queryParams });

          return {
            videos: markRaw([...(res.videos || [])]),
            total: res.total || 0,
            hasMore: res.has_more || false
          };
        },
        {
          ttlMs: CATALOG_TTLS.cachedVideos,
          force
        }
      );

      if (reqId !== cachedVideosRequestId.value || result.stale) {
        return;
      }

      const cachedPage = result.value;
      if (requestedPage === 1) {
        cachedVideos.value = markRaw([...cachedPage.videos]);
      } else {
        cachedVideos.value = markRaw([
          ...cachedVideos.value,
          ...cachedPage.videos
        ]);
      }
      cachedVideosTotal.value = cachedPage.total;
      cachedVideosHasMore.value = cachedPage.hasMore;
      cachedVideosFetchError.value = false;
    } catch (e) {
      if (reqId !== cachedVideosRequestId.value) {
        return;
      }
      console.error('Failed to fetch cached videos', e);
      if (requestedPage === 1) {
        cachedVideos.value = [];
        cachedVideosTotal.value = 0;
        cachedVideosHasMore.value = false;
      } else {
        cachedVideosFetchError.value = true;
      }
    } finally {
      if (reqId === cachedVideosRequestId.value) {
        isCachedLoading.value = false;
        isCachedMoreLoading.value = false;
      }
    }
  }

  function setLastAccessed(vidId: string) {
    lastAccessedVideoId.value = vidId;
    if (import.meta.client) localStorage.setItem('yonru_last_video', vidId);
  }

  function setLastClip(
    folder: string,
    clipId: string,
    title?: string,
    thumbnailUrl?: string,
    theme?: string,
    videoTitle?: string
  ) {
    const parentVideo = cachedVideos.value.find(
      v => v.folder_name === folder || v.video_id === folder
    );
    const resolvedVideoTitle = videoTitle || parentVideo?.title;
    const resolvedTheme = theme || title || 'Current Clip';
    const resolvedThumbnail =
      thumbnailUrl || `/assets/clips/${folder}/${clipId}/thumbnail.jpg`;

    const payload: LastAccessedClip = {
      folder,
      clip_id: clipId,
      title: resolvedTheme,
      theme: resolvedTheme,
      video_title: resolvedVideoTitle,
      thumbnail_url: resolvedThumbnail
    };
    lastAccessedClip.value = payload;
    if (import.meta.client)
      localStorage.setItem('yonru_last_clip', JSON.stringify(payload));
  }

  async function fetchSavedHooks(
    folder?: string,
    options?: { force?: boolean }
  ) {
    const targetFolder = folder ?? folderName.value;
    if (!targetFolder) return;
    const cache = getWorkspaceCatalogCache();
    const key = buildSavedHooksCacheKey(targetFolder);
    try {
      const result = await cache.loadWithMeta<Hook[]>(
        key,
        async () => {
          const res = await $fetch<{ saved_hooks?: Hook[] }>(
            `${API_BASE}/api/cached/${targetFolder}/saved_hooks`
          );
          return markRaw([...(res.saved_hooks || [])]);
        },
        {
          ttlMs: CATALOG_TTLS.savedHooks,
          force: options?.force === true
        }
      );
      if (result.stale) {
        return;
      }
      if (folder !== undefined || folderName.value === targetFolder) {
        savedHooks.value = markRaw([...result.value]);
      }
    } catch {
      if (folder !== undefined || folderName.value === targetFolder) {
        savedHooks.value = [];
      }
    }
  }

  async function saveHook(hook: Hook, folder?: string) {
    const targetFolder = folder ?? folderName.value;
    if (!targetFolder) return false;
    try {
      const res = await $fetch<{ saved_hooks?: Hook[] }>(
        `${API_BASE}/api/cached/saved_hooks`,
        {
          method: 'POST',
          body: { folder_name: targetFolder, hook }
        }
      );
      const next = markRaw([...(res.saved_hooks || [])]);
      savedHooks.value = next;
      getWorkspaceCatalogCache().prime<Hook[]>(
        buildSavedHooksCacheKey(targetFolder),
        next,
        CATALOG_TTLS.savedHooks
      );
      return true;
    } catch {
      return false;
    }
  }

  async function deleteSavedHook(hookId: string, folder?: string) {
    const targetFolder = folder ?? folderName.value;
    if (!targetFolder) return;
    try {
      const res = await $fetch<{ saved_hooks?: Hook[] }>(
        `${API_BASE}/api/cached/${targetFolder}/saved_hooks/${hookId}`,
        {
          method: 'DELETE'
        }
      );
      const next = markRaw([...(res.saved_hooks || [])]);
      savedHooks.value = next;
      getWorkspaceCatalogCache().prime<Hook[]>(
        buildSavedHooksCacheKey(targetFolder),
        next,
        CATALOG_TTLS.savedHooks
      );
    } catch {}
  }

  function invalidateReadyClipsCache() {
    getWorkspaceCatalogCache().invalidate(CATALOG_KEYS.readyClips);
  }

  function invalidateCachedVideosCache(): void {
    getWorkspaceCatalogCache().invalidate(CATALOG_KEYS.cachedVideosPrefix);
  }

  function resolveStreamInfoVideoId(targetFolder?: string): string | null {
    const folder = targetFolder?.trim();
    if (!folder) {
      return null;
    }
    const matched = cachedVideos.value.find(
      v => v.folder_name === folder || v.video_id === folder
    );
    if (matched?.video_id?.trim()) {
      return matched.video_id.trim();
    }
    const stored = lastAccessedVideoStored.value;
    if (
      stored &&
      (stored.folder_name === folder || stored.video_id === folder) &&
      stored.video_id?.trim()
    ) {
      return stored.video_id.trim();
    }
    return null;
  }

  function invalidateCachedVideoSource(targetFolder?: string): void {
    const cache = getWorkspaceCatalogCache();
    cache.invalidate(CATALOG_KEYS.cachedVideosPrefix);
    cache.invalidate(CATALOG_KEYS.readyClips);
    if (targetFolder) {
      cache.invalidate(buildSavedHooksCacheKey(targetFolder));
    }
    const resolvedVideoId = resolveStreamInfoVideoId(targetFolder);
    if (resolvedVideoId) {
      cache.invalidate(buildStreamInfoCacheKey(resolvedVideoId));
    } else {
      cache.invalidate(CATALOG_KEYS.streamInfoPrefix);
    }
  }

  function applyCachedVideosSort(sortValue: CachedSortValue): void {
    const [by, order] = sortValue.split(':');
    if (by && order) {
      cachedVideosSortBy.value = by;
      cachedVideosSortOrder.value = order;
    }
  }

  function setCachedVideosSort(sortValue: string): boolean {
    if (!isAllowedCachedSort(sortValue)) {
      return false;
    }
    applyCachedVideosSort(sortValue);
    if (import.meta.client && typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(CACHED_SORT_STORAGE_KEY, sortValue);
      } catch {
        // Ignore storage write failures in restricted environments.
      }
    }
    return true;
  }

  function restoreCachedSortPreference(): void {
    if (!import.meta.client || typeof localStorage === 'undefined') {
      return;
    }
    try {
      const saved = localStorage.getItem(CACHED_SORT_STORAGE_KEY);
      if (saved && isAllowedCachedSort(saved)) {
        applyCachedVideosSort(saved);
        return;
      }
    } catch {
      // Fall back to default sort if storage cannot be read.
    }
    applyCachedVideosSort('date:desc');
  }

  async function fetchReadyClips(
    options: FetchReadyClipsOptions = {}
  ): Promise<ReadyClip[]> {
    const cache = getWorkspaceCatalogCache();
    const force = options.force === true;
    const isFreshHit =
      !force &&
      cache.hasFresh(CATALOG_KEYS.readyClips, CATALOG_TTLS.readyClips);

    if (!options.silent && readyClips.value.length === 0 && !isFreshHit) {
      isReadyClipsLoading.value = true;
    }
    if (!isFreshHit) {
      activeReadyClipsLoads.value += 1;
    }

    try {
      const result = await cache.loadWithMeta<ReadyClip[]>(
        CATALOG_KEYS.readyClips,
        async () => {
          const res = await $fetch<{ clips?: ReadyClip[] }>(
            `${API_BASE}/api/ready-clips`
          );
          return markRaw([...(res.clips || [])]);
        },
        {
          ttlMs: CATALOG_TTLS.readyClips,
          force
        }
      );
      if (result.stale) {
        return readyClips.value;
      }
      readyClips.value = markRaw([...result.value]);
      hasReadyClipsLoaded.value = true;
      return readyClips.value;
    } catch (e) {
      if (readyClips.value.length === 0) {
        readyClips.value = [];
      }
      console.error('[yonru] Failed to fetch ready clips:', e);
      return readyClips.value;
    } finally {
      if (!isFreshHit) {
        activeReadyClipsLoads.value = Math.max(
          0,
          activeReadyClipsLoads.value - 1
        );
      }
      if (activeReadyClipsLoads.value === 0) {
        isReadyClipsLoading.value = false;
      }
    }
  }

  return {
    cachedVideos,
    isCachedLoading,
    isCachedMoreLoading,
    cachedVideosFetchError,
    cachedVideosTotal,
    cachedVideosPage,
    cachedVideosLimit,
    cachedVideosSearch,
    cachedVideosSortBy,
    cachedVideosSortOrder,
    cachedVideosHasMore,
    cachedVideosRequestId,
    lastAccessedVideoId,
    lastAccessedClip,
    lastAccessedVideoStored,
    lastAccessedVideo,
    savedHooks,
    readyClips,
    isReadyClipsLoading,
    hasReadyClipsLoaded,
    updateStoredVideo,
    fetchCached,
    setLastAccessed,
    setLastClip,
    fetchSavedHooks,
    saveHook,
    deleteSavedHook,
    fetchReadyClips,
    invalidateReadyClipsCache,
    invalidateCachedVideosCache,
    invalidateCachedVideoSource,
    setCachedVideosSort,
    restoreCachedSortPreference
  };
};
