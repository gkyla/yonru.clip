import { markRaw } from 'vue';
import type {
  ImageLibraryItem,
  ImageLibraryUploadResult,
  TimelineTrack
} from '../types/clipper';
import { resolveApiBase } from '../utils/apiBase';
import {
  reconcileReplacedImageAsset,
  reconcileTracksWithImageLibrary
} from '../utils/imageLayerHelpers';
import {
  removeMediaItemById,
  upsertCreatedMediaItem,
  upsertReplacedMediaItem
} from '../utils/mediaLibraryCacheHelpers';
import {
  CATALOG_KEYS,
  CATALOG_TTLS,
  getWorkspaceCatalogCache
} from '../utils/workspaceCatalogCache';
import { useAppNotifier } from './useAppNotifier';
import { useTimelineState } from './useTimelineState';

function extractErrorMessage(
  err: unknown,
  fallback: string,
  includeMessage = false
): string {
  if (typeof err !== 'object' || err === null) return fallback;
  if ('data' in err && typeof err.data === 'object' && err.data !== null) {
    if (
      'detail' in err.data &&
      typeof err.data.detail === 'string' &&
      err.data.detail
    ) {
      return err.data.detail;
    }
  }
  if (
    includeMessage &&
    'message' in err &&
    typeof err.message === 'string' &&
    err.message
  ) {
    return err.message;
  }
  return fallback;
}

export const useImageLibrary = (notifier = useAppNotifier()) => {
  const API_BASE = resolveApiBase();

  const imageLibrary = useState<ImageLibraryItem[]>('imageLibrary', () => []);
  const isImageLibraryLoading = useState<boolean>(
    'isImageLibraryLoading',
    () => false
  );
  const activeImageLibraryLoads = useState<number>(
    'activeImageLibraryLoads',
    () => 0
  );
  const imageLibraryError = useState<string | null>(
    'imageLibraryError',
    () => null
  );

  function normalizeItem(raw: Partial<ImageLibraryItem>): ImageLibraryItem {
    const filename = raw.filename || raw.name || 'image.png';
    const url = raw.url || `/assets/image_library/${filename}`;
    const cacheBust = raw.updated_at || raw.created_at;
    const baseSrc = url.startsWith('http') ? url : `${API_BASE}${url}`;
    const src = cacheBust ? `${baseSrc}?t=${Math.floor(cacheBust)}` : baseSrc;
    return {
      id: raw.id || '',
      name: raw.name || filename,
      filename,
      url,
      src,
      width: Number(raw.width || 0),
      height: Number(raw.height || 0),
      mime_type: raw.mime_type,
      size: Number(raw.size || 0),
      sha256: raw.sha256,
      created_at: raw.created_at,
      updated_at: raw.updated_at
    };
  }

  function applyReconciledTracks(
    updater: (tracks: TimelineTrack[]) => TimelineTrack[]
  ): void {
    const timeline = useTimelineState();
    const currentTracks = timeline.timelineTracks.value;
    if (!Array.isArray(currentTracks)) return;
    const nextTracks = updater(currentTracks);
    if (nextTracks === currentTracks) return;
    timeline.replaceTimelineTracks(nextTracks, { affectedTypes: ['image'] });
  }

  async function fetchImageLibrary(options?: {
    force?: boolean;
  }): Promise<void> {
    const cache = getWorkspaceCatalogCache();
    const force = options?.force === true;
    const isFreshHit =
      !force &&
      cache.hasFresh(CATALOG_KEYS.imageLibrary, CATALOG_TTLS.imageLibrary);
    if (!isFreshHit) {
      activeImageLibraryLoads.value += 1;
      isImageLibraryLoading.value = true;
    }
    imageLibraryError.value = null;
    try {
      const result = await cache.loadWithMeta<ImageLibraryItem[]>(
        CATALOG_KEYS.imageLibrary,
        async () => {
          const res = await $fetch<{
            status: string;
            items: Partial<ImageLibraryItem>[];
          }>(`${API_BASE}/api/image-library`);
          return markRaw((res.items || []).map(normalizeItem));
        },
        { ttlMs: CATALOG_TTLS.imageLibrary, force }
      );
      if (result.stale) {
        return;
      }
      imageLibraryError.value = null;
      imageLibrary.value = markRaw(result.value);
      applyReconciledTracks(tracks =>
        reconcileTracksWithImageLibrary(tracks, result.value)
      );
    } catch (e: unknown) {
      imageLibraryError.value = extractErrorMessage(
        e,
        'Failed to load image library.'
      );
      console.error('Failed to fetch image library', e);
    } finally {
      if (!isFreshHit) {
        activeImageLibraryLoads.value = Math.max(
          0,
          activeImageLibraryLoads.value - 1
        );
        if (activeImageLibraryLoads.value === 0) {
          isImageLibraryLoading.value = false;
        }
      }
    }
  }

  async function uploadImageFile(
    file: File,
    onDuplicate: 'prompt' | 'replace' | 'use_existing' = 'prompt'
  ): Promise<ImageLibraryUploadResult | null> {
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('on_duplicate', onDuplicate);

      const res = await $fetch<{
        status: 'created' | 'duplicate' | 'existing' | 'replaced';
        item: Partial<ImageLibraryItem>;
      }>(`${API_BASE}/api/image-library`, {
        method: 'POST',
        body: formData
      });

      const normalized = normalizeItem(res.item);
      const cache = getWorkspaceCatalogCache();

      if (res.status === 'created') {
        const patched = cache.patchIfFresh<ImageLibraryItem[]>(
          CATALOG_KEYS.imageLibrary,
          current => markRaw(upsertCreatedMediaItem(current, normalized)),
          CATALOG_TTLS.imageLibrary
        );
        imageLibrary.value =
          patched ??
          markRaw(upsertCreatedMediaItem(imageLibrary.value, normalized));
      } else if (res.status === 'replaced') {
        const patched = cache.patchIfFresh<ImageLibraryItem[]>(
          CATALOG_KEYS.imageLibrary,
          current => markRaw(upsertReplacedMediaItem(current, normalized)),
          CATALOG_TTLS.imageLibrary
        );
        imageLibrary.value =
          patched ??
          markRaw(upsertReplacedMediaItem(imageLibrary.value, normalized));

        applyReconciledTracks(tracks =>
          reconcileReplacedImageAsset(tracks, normalized)
        );
      }

      return {
        status: res.status,
        item: normalized
      };
    } catch (e: unknown) {
      const msg = extractErrorMessage(e, 'Failed to upload image file.', true);
      notifier.showToast(msg, 'error');
      return null;
    }
  }

  async function deleteImageItem(id: string): Promise<boolean> {
    try {
      await $fetch(`${API_BASE}/api/image-library/${encodeURIComponent(id)}`, {
        method: 'DELETE'
      });
      const cache = getWorkspaceCatalogCache();
      const patched = cache.patchIfFresh<ImageLibraryItem[]>(
        CATALOG_KEYS.imageLibrary,
        current => markRaw(removeMediaItemById(current, id)),
        CATALOG_TTLS.imageLibrary
      );
      imageLibrary.value =
        patched ?? markRaw(removeMediaItemById(imageLibrary.value, id));
      return true;
    } catch {
      notifier.showToast('Failed to remove image from library.', 'error');
      return false;
    }
  }

  return {
    imageLibrary,
    isImageLibraryLoading,
    imageLibraryError,
    fetchImageLibrary,
    uploadImageFile,
    deleteImageItem
  };
};
