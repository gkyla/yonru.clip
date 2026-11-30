import type {
  ImageLibraryItem,
  ImageLibraryUploadResult,
  TimelineTrack,
  TimelineTrackItem
} from '../types/clipper';
import { resolveApiBase } from '../utils/apiBase';
import {
  reconcileReplacedImageAsset,
  reconcileTracksWithImageLibrary
} from '../utils/imageLayerHelpers';
import { useAppNotifier } from './useAppNotifier';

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
    const tracksState = useState<TimelineTrack[]>('timelineTracks');
    if (!Array.isArray(tracksState.value)) return;
    const nextTracks = updater(tracksState.value);
    if (nextTracks === tracksState.value) return;
    tracksState.value = nextTracks;
    const selectedState = useState<TimelineTrackItem | null>(
      'selectedTimelineItem'
    );
    if (selectedState.value) {
      const refreshed = nextTracks
        .flatMap(t => t.items)
        .find(i => i.id === selectedState.value?.id);
      if (refreshed) {
        selectedState.value = refreshed;
      }
    }
  }

  async function fetchImageLibrary(): Promise<void> {
    isImageLibraryLoading.value = true;
    imageLibraryError.value = null;
    try {
      const res = await $fetch<{
        status: string;
        items: Partial<ImageLibraryItem>[];
      }>(`${API_BASE}/api/image-library`);
      const nextItems = (res.items || []).map(normalizeItem);
      imageLibrary.value = nextItems;
      applyReconciledTracks(tracks =>
        reconcileTracksWithImageLibrary(tracks, nextItems)
      );
    } catch (e: unknown) {
      imageLibraryError.value = extractErrorMessage(
        e,
        'Failed to load image library.'
      );
      console.error('Failed to fetch image library', e);
    } finally {
      isImageLibraryLoading.value = false;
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

      if (res.status === 'created') {
        imageLibrary.value = [
          normalized,
          ...imageLibrary.value.filter(i => i.id !== normalized.id)
        ];
      } else if (res.status === 'replaced') {
        const idx = imageLibrary.value.findIndex(i => i.id === normalized.id);
        if (idx >= 0) {
          const next = [...imageLibrary.value];
          next[idx] = normalized;
          imageLibrary.value = next;
        } else {
          imageLibrary.value = [normalized, ...imageLibrary.value];
        }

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
      imageLibrary.value = imageLibrary.value.filter(i => i.id !== id);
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
