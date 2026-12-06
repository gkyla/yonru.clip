// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useImageLibrary } from '../../app/composables/useImageLibrary';
import { useTimelineState } from '../../app/composables/useTimelineState';

describe('useImageLibrary Composable & Asset Replacement Reconciliation', () => {
  beforeEach(() => {
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({ status: 'ok', items: [] })
    );
    const lib = useImageLibrary();
    lib.imageLibrary.value = [];
    lib.imageLibraryError.value = null;
  });

  it('fetches image library items, resolves cache-busted src URLs, and records fetch errors cleanly', async () => {
    const rawItems = [
      {
        id: 'img-1',
        name: 'badge.png',
        filename: 'badge.png',
        url: '/assets/image_library/badge.png',
        width: 800,
        height: 400,
        mime_type: 'image/png',
        size: 12040,
        created_at: 1700000000,
        updated_at: 1700000100
      }
    ];
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({ status: 'ok', items: rawItems })
    );

    const lib = useImageLibrary();
    await lib.fetchImageLibrary();

    expect(lib.imageLibraryError.value).toBeNull();
    expect(lib.imageLibrary.value).toHaveLength(1);
    expect(lib.imageLibrary.value[0]?.name).toBe('badge.png');
    expect(lib.imageLibrary.value[0]?.width).toBe(800);
    expect(lib.imageLibrary.value[0]?.height).toBe(400);
    expect(lib.imageLibrary.value[0]?.src).toContain(
      '/assets/image_library/badge.png?t='
    );

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockRejectedValue(new Error('Network offline'))
    );
    await lib.fetchImageLibrary();
    expect(lib.imageLibraryError.value).toContain(
      'Failed to load image library'
    );
  });

  it('handles duplicate detection and reconciles timeline image aspect ratios when an existing asset is replaced', async () => {
    const existingItem = {
      id: 'img-dup',
      name: 'logo.png',
      filename: 'logo.png',
      url: '/assets/image_library/logo.png',
      width: 400,
      height: 400,
      size: 4096,
      created_at: 1700000000,
      updated_at: 1700000000
    };

    const timeline = useTimelineState();
    timeline.timelineTracks.value = [
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      {
        id: 'image',
        name: 'Image 1',
        type: 'image',
        items: [
          {
            id: 'placed-1',
            assetId: 'img-dup',
            type: 'image',
            name: 'logo.png',
            src: 'http://localhost:8000/assets/image_library/logo.png?t=1700000000',
            start: 0,
            duration: 5,
            x: 340,
            y: 760,
            width: 400,
            height: 400,
            naturalWidth: 400,
            naturalHeight: 400
          }
        ]
      },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ];

    const mockFetch = vi
      .fn()
      .mockImplementation(
        (_url: string, opts?: { method?: string; body?: FormData }) => {
          if (opts?.method === 'POST' && opts.body) {
            const mode = opts.body.get('on_duplicate');
            if (mode === 'prompt') {
              return Promise.resolve({
                status: 'duplicate',
                item: existingItem
              });
            }
            if (mode === 'replace') {
              return Promise.resolve({
                status: 'replaced',
                item: {
                  ...existingItem,
                  width: 1200,
                  height: 600,
                  updated_at: 1700000999
                }
              });
            }
          }
          return Promise.resolve({ status: 'ok', items: [existingItem] });
        }
      );
    vi.stubGlobal('$fetch', mockFetch);

    const lib = useImageLibrary();
    const dummyFile = new File(['png'], 'logo.png', { type: 'image/png' });

    const promptRes = await lib.uploadImageFile(dummyFile, 'prompt');
    expect(promptRes?.status).toBe('duplicate');
    expect(promptRes?.item.id).toBe('img-dup');

    const replaceRes = await lib.uploadImageFile(dummyFile, 'replace');
    expect(replaceRes?.status).toBe('replaced');
    expect(replaceRes?.item.width).toBe(1200);
    expect(replaceRes?.item.height).toBe(600);

    // Existing timeline layer keeps stored width (400) and recomputes height -> 200 cleanly
    const updatedItem = timeline.timelineTracks.value
      .find(t => t.id === 'image')
      ?.items.find(i => i.id === 'placed-1');
    expect(updatedItem?.naturalWidth).toBe(1200);
    expect(updatedItem?.naturalHeight).toBe(600);
    expect(updatedItem?.width).toBe(400);
    expect(updatedItem?.height).toBe(200);
    expect(updatedItem?.src).toContain('t=1700000999');
  });

  it('deletes image item from library and updates state list', async () => {
    const lib = useImageLibrary();
    lib.imageLibrary.value = [
      {
        id: 'img-del',
        name: 'sticker.webp',
        filename: 'sticker.webp',
        url: '/assets/image_library/sticker.webp',
        src: 'http://localhost:8000/assets/image_library/sticker.webp',
        width: 200,
        height: 200,
        size: 1024,
        created_at: 1700000000
      }
    ];

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({
        status: 'deleted',
        id: 'img-del',
        file_retained: false
      })
    );

    const ok = await lib.deleteImageItem('img-del');
    expect(ok).toBe(true);
    expect(lib.imageLibrary.value).toHaveLength(0);
  });

  it('reconciles outdated timeline image dimensions automatically during fetchImageLibrary', async () => {
    const timeline = useTimelineState();
    timeline.timelineTracks.value = [
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      {
        id: 'image',
        name: 'Image 1',
        type: 'image',
        items: [
          {
            id: 'stale-img',
            assetId: 'img-refreshed',
            type: 'image',
            name: 'banner.png',
            src: 'http://localhost:8000/assets/image_library/banner.png?t=100',
            start: 0,
            duration: 5,
            x: 270,
            y: 690,
            width: 540,
            height: 540,
            naturalWidth: 500,
            naturalHeight: 500
          }
        ]
      },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ];

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({
        status: 'ok',
        items: [
          {
            id: 'img-refreshed',
            name: 'banner.png',
            filename: 'banner.png',
            url: '/assets/image_library/banner.png',
            width: 1000,
            height: 250,
            size: 8192,
            updated_at: 2000
          }
        ]
      })
    );

    const lib = useImageLibrary();
    const startImageRev = timeline.timelineTrackRevisions.value.image;
    const startPersistRev = timeline.timelinePersistenceRevision.value;
    await lib.fetchImageLibrary();

    const updated = timeline.timelineTracks.value[1]?.items[0];
    expect(updated?.naturalWidth).toBe(1000);
    expect(updated?.naturalHeight).toBe(250);
    expect(updated?.width).toBe(540);
    expect(updated?.height).toBe(135);
    expect(updated?.src).toContain('t=2000');
    expect(timeline.timelineTrackRevisions.value.image).toBe(startImageRev + 1);
    expect(timeline.timelinePersistenceRevision.value).toBe(
      startPersistRev + 1
    );
  });

  it('causes zero persistence or track revision bumps when fetchImageLibrary finds nothing to reconcile', async () => {
    const timeline = useTimelineState();
    const initialTracks = [
      { id: 'text', name: 'Text 1', type: 'text' as const, items: [] },
      { id: 'image', name: 'Image 1', type: 'image' as const, items: [] },
      { id: 'video', name: 'Main Video', type: 'video' as const, items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio' as const, items: [] }
    ];
    timeline.hydrateTimelineTracks(initialTracks);
    const tracksBeforeOpen = timeline.timelineTracks.value;
    const startImageRev = timeline.timelineTrackRevisions.value.image;
    const startPersistRev = timeline.timelinePersistenceRevision.value;

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({
        status: 'ok',
        items: [
          {
            id: 'img-unused',
            name: 'unused.png',
            filename: 'unused.png',
            url: '/assets/image_library/unused.png',
            width: 800,
            height: 600,
            updated_at: 1700000500
          }
        ]
      })
    );

    const lib = useImageLibrary();
    await lib.fetchImageLibrary();

    expect(timeline.timelineTracks.value).toBe(tracksBeforeOpen);
    expect(timeline.timelineTrackRevisions.value.image).toBe(startImageRev);
    expect(timeline.timelinePersistenceRevision.value).toBe(startPersistRev);
  });
});
