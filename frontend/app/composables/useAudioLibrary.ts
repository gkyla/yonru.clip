import { markRaw } from 'vue';
import type {
  AudioLibraryItem,
  AudioLibraryUploadResult
} from '../types/clipper';
import { resolveApiBase } from '../utils/apiBase';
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

export const useAudioLibrary = (notifier = useAppNotifier()) => {
  const API_BASE = resolveApiBase();

  const audioLibrary = useState<AudioLibraryItem[]>('audioLibrary', () => []);
  const isAudioLibraryLoading = useState<boolean>(
    'isAudioLibraryLoading',
    () => false
  );
  const activeAudioLibraryLoads = useState<number>(
    'activeAudioLibraryLoads',
    () => 0
  );

  function normalizeItem(raw: Partial<AudioLibraryItem>): AudioLibraryItem {
    const url = raw.url || `/assets/audio_library/${raw.filename || ''}`;
    const cacheBust = raw.updated_at || raw.created_at;
    const baseSrc = url.startsWith('http') ? url : `${API_BASE}${url}`;
    const src = cacheBust ? `${baseSrc}?t=${Math.floor(cacheBust)}` : baseSrc;
    return {
      id: raw.id || '',
      name: raw.name || raw.filename || 'audio.mp3',
      filename: raw.filename || raw.name || 'audio.mp3',
      url,
      src,
      duration: Number(raw.duration || 0),
      size: Number(raw.size || 0),
      sha256: raw.sha256,
      created_at: raw.created_at,
      updated_at: raw.updated_at
    };
  }

  async function fetchAudioLibrary(options?: {
    force?: boolean;
  }): Promise<void> {
    const cache = getWorkspaceCatalogCache();
    const force = options?.force === true;
    const isFreshHit =
      !force &&
      cache.hasFresh(CATALOG_KEYS.audioLibrary, CATALOG_TTLS.audioLibrary);
    if (!isFreshHit) {
      activeAudioLibraryLoads.value += 1;
      isAudioLibraryLoading.value = true;
    }
    try {
      const result = await cache.loadWithMeta<AudioLibraryItem[]>(
        CATALOG_KEYS.audioLibrary,
        async () => {
          const res = await $fetch<{
            status: string;
            items: Partial<AudioLibraryItem>[];
          }>(`${API_BASE}/api/audio-library`);
          return markRaw((res.items || []).map(normalizeItem));
        },
        { ttlMs: CATALOG_TTLS.audioLibrary, force }
      );
      if (result.stale) {
        return;
      }
      audioLibrary.value = markRaw(result.value);
    } catch (e) {
      console.error('Failed to fetch audio library', e);
    } finally {
      if (!isFreshHit) {
        activeAudioLibraryLoads.value = Math.max(
          0,
          activeAudioLibraryLoads.value - 1
        );
        if (activeAudioLibraryLoads.value === 0) {
          isAudioLibraryLoading.value = false;
        }
      }
    }
  }

  async function uploadAudioFile(
    file: File,
    duration: number,
    onDuplicate: 'prompt' | 'replace' | 'use_existing' = 'prompt'
  ): Promise<AudioLibraryUploadResult | null> {
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('duration', String(duration || 0));
      formData.append('on_duplicate', onDuplicate);

      const res = await $fetch<{
        status: 'created' | 'duplicate' | 'existing' | 'replaced';
        item: Partial<AudioLibraryItem>;
      }>(`${API_BASE}/api/audio-library`, {
        method: 'POST',
        body: formData
      });

      const normalized = normalizeItem(res.item);
      const cache = getWorkspaceCatalogCache();

      if (res.status === 'created') {
        const patched = cache.patchIfFresh<AudioLibraryItem[]>(
          CATALOG_KEYS.audioLibrary,
          current => markRaw(upsertCreatedMediaItem(current, normalized)),
          CATALOG_TTLS.audioLibrary
        );
        audioLibrary.value =
          patched ??
          markRaw(upsertCreatedMediaItem(audioLibrary.value, normalized));
      } else if (res.status === 'replaced') {
        const patched = cache.patchIfFresh<AudioLibraryItem[]>(
          CATALOG_KEYS.audioLibrary,
          current => markRaw(upsertReplacedMediaItem(current, normalized)),
          CATALOG_TTLS.audioLibrary
        );
        audioLibrary.value =
          patched ??
          markRaw(upsertReplacedMediaItem(audioLibrary.value, normalized));
      }

      return {
        status: res.status,
        item: normalized
      };
    } catch (e: unknown) {
      const errObj = e as { data?: { detail?: string }; message?: string };
      const msg =
        errObj?.data?.detail ||
        errObj?.message ||
        'Failed to upload audio file.';
      notifier.showToast(msg, 'error');
      return null;
    }
  }

  async function deleteAudioItem(id: string): Promise<boolean> {
    try {
      await $fetch(`${API_BASE}/api/audio-library/${encodeURIComponent(id)}`, {
        method: 'DELETE'
      });
      const cache = getWorkspaceCatalogCache();
      const patched = cache.patchIfFresh<AudioLibraryItem[]>(
        CATALOG_KEYS.audioLibrary,
        current => markRaw(removeMediaItemById(current, id)),
        CATALOG_TTLS.audioLibrary
      );
      audioLibrary.value =
        patched ?? markRaw(removeMediaItemById(audioLibrary.value, id));
      return true;
    } catch {
      notifier.showToast('Failed to remove audio from library.', 'error');
      return false;
    }
  }

  return {
    audioLibrary,
    isAudioLibraryLoading,
    fetchAudioLibrary,
    uploadAudioFile,
    deleteAudioItem
  };
};
