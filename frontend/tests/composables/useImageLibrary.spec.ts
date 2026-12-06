// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { isReactive } from 'vue';
import { useImageLibrary } from '../../app/composables/useImageLibrary';
import { useTimelineState } from '../../app/composables/useTimelineState';
import {
  CATALOG_KEYS,
  CATALOG_TTLS,
  getWorkspaceCatalogCache
} from '../../app/utils/workspaceCatalogCache';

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
    await lib.fetchImageLibrary({ force: true });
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

  it('reuses 60s TTL cache while still reconciling timeline tracks on cache hits and deduplicating concurrent loads', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(2_000_000);
    try {
      const timeline = useTimelineState();
      timeline.hydrateTimelineTracks([
        { id: 'text', name: 'Text 1', type: 'text', items: [] },
        { id: 'image', name: 'Image 1', type: 'image', items: [] },
        { id: 'video', name: 'Main Video', type: 'video', items: [] },
        { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
      ]);

      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce({
          status: 'ok',
          items: [
            {
              id: 'img-hit',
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
        .mockResolvedValueOnce({
          status: 'ok',
          items: [
            {
              id: 'img-hit',
              name: 'banner.png',
              filename: 'banner.png',
              url: '/assets/image_library/banner.png',
              width: 1200,
              height: 600,
              size: 9000,
              updated_at: 3000
            }
          ]
        });
      vi.stubGlobal('$fetch', fetchMock);

      const lib = useImageLibrary();
      // Cold concurrent calls deduplicate to 1 fetch
      await Promise.all([lib.fetchImageLibrary(), lib.fetchImageLibrary()]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(isReactive(lib.imageLibrary.value)).toBe(false);

      // Switch to a clip with stale placed image dimensions while cache is still warm
      timeline.hydrateTimelineTracks([
        { id: 'text', name: 'Text 1', type: 'text', items: [] },
        {
          id: 'image',
          name: 'Image 1',
          type: 'image',
          items: [
            {
              id: 'stale-on-clip-b',
              assetId: 'img-hit',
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
      ]);

      vi.advanceTimersByTime(CATALOG_TTLS.imageLibrary - 1);
      await lib.fetchImageLibrary();

      // Zero extra GETs on cache hit, yet timeline image dimensions were reconciled!
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(lib.isImageLibraryLoading.value).toBe(false);
      const reconciled = timeline.timelineTracks.value[1]?.items[0];
      expect(reconciled?.naturalWidth).toBe(1000);
      expect(reconciled?.naturalHeight).toBe(250);
      expect(reconciled?.height).toBe(135);
      expect(reconciled?.src).toContain('t=2000');

      // Past 60s TTL -> expires and refetches
      vi.advanceTimersByTime(2);
      await lib.fetchImageLibrary();
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(lib.imageLibrary.value[0]?.width).toBe(1200);
    } finally {
      vi.useRealTimers();
    }
  });

  it('patches cache on image upload (created/replaced) and delete without extra GETs', async () => {
    const imgA = {
      id: 'img-a',
      name: 'a.png',
      filename: 'a.png',
      url: '/assets/image_library/a.png',
      width: 400,
      height: 400,
      size: 1024
    };
    const imgB = {
      id: 'img-b',
      name: 'b.png',
      filename: 'b.png',
      url: '/assets/image_library/b.png',
      width: 600,
      height: 300,
      size: 2048
    };

    const fetchMock = vi
      .fn()
      .mockImplementation((_url: string, opts?: { method?: string }) => {
        if (opts?.method === 'POST') {
          if (fetchMock.mock.calls.length === 2) {
            return Promise.resolve({ status: 'created', item: imgB });
          }
          return Promise.resolve({
            status: 'replaced',
            item: { ...imgB, width: 1200, height: 600, updated_at: 1700000999 }
          });
        }
        if (opts?.method === 'DELETE') {
          return Promise.resolve({ status: 'deleted', id: 'img-b' });
        }
        return Promise.resolve({ status: 'ok', items: [imgA] });
      });
    vi.stubGlobal('$fetch', fetchMock);

    const lib = useImageLibrary();
    await lib.fetchImageLibrary();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const dummyFile = new File(['png'], 'b.png', { type: 'image/png' });
    const created = await lib.uploadImageFile(dummyFile, 'prompt');
    expect(created?.status).toBe('created');
    expect(lib.imageLibrary.value.map(i => i.id)).toEqual(['img-b', 'img-a']);
    expect(
      getWorkspaceCatalogCache()
        .peek<Array<{ id: string }>>(CATALOG_KEYS.imageLibrary)
        ?.map(i => i.id)
    ).toEqual(['img-b', 'img-a']);

    const replaced = await lib.uploadImageFile(dummyFile, 'replace');
    expect(replaced?.status).toBe('replaced');
    expect(lib.imageLibrary.value.find(i => i.id === 'img-b')?.width).toBe(
      1200
    );

    const deleted = await lib.deleteImageItem('img-b');
    expect(deleted).toBe(true);
    expect(lib.imageLibrary.value.map(i => i.id)).toEqual(['img-a']);
    expect(
      getWorkspaceCatalogCache()
        .peek<Array<{ id: string }>>(CATALOG_KEYS.imageLibrary)
        ?.map(i => i.id)
    ).toEqual(['img-a']);

    const callsBeforeRefetch = fetchMock.mock.calls.length;
    await lib.fetchImageLibrary();
    expect(fetchMock).toHaveBeenCalledTimes(callsBeforeRefetch);
  });

  it('does not cache fetchImageLibrary errors and retries on subsequent call', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce({ data: { detail: 'Image store offline' } })
      .mockResolvedValueOnce({
        status: 'ok',
        items: [
          {
            id: 'img-ok',
            name: 'ok.png',
            filename: 'ok.png',
            url: '/assets/image_library/ok.png',
            width: 500,
            height: 500,
            size: 512
          }
        ]
      });
    vi.stubGlobal('$fetch', fetchMock);

    const lib = useImageLibrary();
    await lib.fetchImageLibrary();
    expect(lib.imageLibraryError.value).toBe('Image store offline');
    expect(lib.isImageLibraryLoading.value).toBe(false);
    expect(getWorkspaceCatalogCache().hasFresh(CATALOG_KEYS.imageLibrary)).toBe(
      false
    );

    await lib.fetchImageLibrary();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(lib.imageLibraryError.value).toBeNull();
    expect(lib.imageLibrary.value).toHaveLength(1);
    expect(lib.imageLibrary.value[0]?.id).toBe('img-ok');
  });

  it('does not create a fresh partial cache on cold upload/delete, fences stale in-flight GETs, and triggers real GET afterward', async () => {
    const timeline = useTimelineState();
    timeline.hydrateTimelineTracks([
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      { id: 'image', name: 'Image 1', type: 'image', items: [] },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ]);

    let resolveColdGet!: (val: {
      status: string;
      items: Array<Record<string, unknown>>;
    }) => void;
    let getCount = 0;

    const itemCreated = {
      id: 'img-cold-1',
      name: 'cold1.png',
      filename: 'cold1.png',
      url: '/assets/image_library/cold1.png',
      width: 400,
      height: 400,
      size: 120
    };
    const itemServerFull = {
      id: 'img-server-full',
      name: 'full.png',
      filename: 'full.png',
      url: '/assets/image_library/full.png',
      width: 800,
      height: 600,
      size: 300
    };

    const fetchMock = vi
      .fn()
      .mockImplementation((_url: string, opts?: { method?: string }) => {
        if (opts?.method === 'POST') {
          const mode = (opts as { body?: FormData }).body?.get('on_duplicate');
          if (mode === 'replace') {
            return Promise.resolve({
              status: 'replaced',
              item: {
                ...itemCreated,
                width: 1200,
                height: 600,
                updated_at: 1700000888
              }
            });
          }
          return Promise.resolve({ status: 'created', item: itemCreated });
        }
        if (opts?.method === 'DELETE') {
          return Promise.resolve({ status: 'deleted', id: itemCreated.id });
        }
        getCount += 1;
        if (getCount === 1) {
          return new Promise(resolve => {
            resolveColdGet = resolve;
          });
        }
        return Promise.resolve({
          status: 'ok',
          items: [itemServerFull]
        });
      });
    vi.stubGlobal('$fetch', fetchMock);

    const cache = getWorkspaceCatalogCache();
    const lib = useImageLibrary();

    const coldGetPromise = lib.fetchImageLibrary();
    expect(lib.isImageLibraryLoading.value).toBe(true);

    const dummyFile = new File(['png'], 'cold1.png', { type: 'image/png' });
    const createdRes = await lib.uploadImageFile(dummyFile, 'prompt');
    expect(createdRes?.status).toBe('created');
    expect(cache.hasFresh(CATALOG_KEYS.imageLibrary)).toBe(false);
    expect(lib.imageLibrary.value.map(i => i.id)).toEqual(['img-cold-1']);

    // Stale cold GET settles -> fenced out, must NOT overwrite local list or cache
    resolveColdGet({
      status: 'ok',
      items: [
        {
          id: 'img-stale-from-server',
          name: 'stale.png',
          filename: 'stale.png',
          url: '/assets/image_library/stale.png',
          width: 100,
          height: 100,
          size: 50
        }
      ]
    });
    await coldGetPromise;
    expect(lib.isImageLibraryLoading.value).toBe(false);
    expect(lib.imageLibrary.value.map(i => i.id)).toEqual(['img-cold-1']);
    expect(cache.hasFresh(CATALOG_KEYS.imageLibrary)).toBe(false);

    // Replace & delete on cold cache update local ref while keeping cache cold
    const replacedRes = await lib.uploadImageFile(dummyFile, 'replace');
    expect(replacedRes?.status).toBe('replaced');
    expect(cache.hasFresh(CATALOG_KEYS.imageLibrary)).toBe(false);
    expect(lib.imageLibrary.value[0]?.width).toBe(1200);

    const deleted = await lib.deleteImageItem('img-cold-1');
    expect(deleted).toBe(true);
    expect(cache.hasFresh(CATALOG_KEYS.imageLibrary)).toBe(false);
    expect(lib.imageLibrary.value).toHaveLength(0);

    // Next fetchImageLibrary performs a real GET for authoritative list
    await lib.fetchImageLibrary();
    expect(getCount).toBe(2);
    expect(lib.imageLibrary.value.map(i => i.id)).toEqual(['img-server-full']);
    expect(cache.hasFresh(CATALOG_KEYS.imageLibrary)).toBe(true);
  });

  it('keeps isImageLibraryLoading true across overlapping loads and ignores stale resolution for state and track reconciliation', async () => {
    const timeline = useTimelineState();
    timeline.hydrateTimelineTracks([
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      {
        id: 'image',
        name: 'Image 1',
        type: 'image',
        items: [
          {
            id: 'placed-fence',
            assetId: 'img-fence',
            type: 'image',
            name: 'fence.png',
            src: 'http://localhost:8000/assets/image_library/fence.png?t=10',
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
    ]);

    let resolveFirst!: (val: {
      status: string;
      items: Array<Record<string, unknown>>;
    }) => void;
    let resolveForced!: (val: {
      status: string;
      items: Array<Record<string, unknown>>;
    }) => void;

    const fetchMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            resolveFirst = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise(resolve => {
            resolveForced = resolve;
          })
      );
    vi.stubGlobal('$fetch', fetchMock);

    const libA = useImageLibrary();
    const libB = useImageLibrary();

    const firstLoad = libA.fetchImageLibrary();
    const forcedLoad = libB.fetchImageLibrary({ force: true });
    expect(libA.isImageLibraryLoading.value).toBe(true);
    expect(libB.isImageLibraryLoading.value).toBe(true);

    // Earlier fenced response has wrong dimensions (100x100) -> must be ignored cleanly
    resolveFirst({
      status: 'ok',
      items: [
        {
          id: 'img-fence',
          name: 'fence.png',
          filename: 'fence.png',
          url: '/assets/image_library/fence.png',
          width: 100,
          height: 100,
          updated_at: 20
        }
      ]
    });
    await firstLoad;
    expect(libA.isImageLibraryLoading.value).toBe(true);
    expect(libA.imageLibrary.value).toHaveLength(0);
    expect(timeline.timelineTracks.value[1]?.items[0]?.naturalWidth).toBe(500);

    // Forced response settles -> updates library, reconciles tracks, and clears loading
    resolveForced({
      status: 'ok',
      items: [
        {
          id: 'img-fence',
          name: 'fence.png',
          filename: 'fence.png',
          url: '/assets/image_library/fence.png',
          width: 1000,
          height: 250,
          updated_at: 30
        }
      ]
    });
    await forcedLoad;
    expect(libA.isImageLibraryLoading.value).toBe(false);
    expect(libB.imageLibrary.value.map(i => i.id)).toEqual(['img-fence']);
    expect(timeline.timelineTracks.value[1]?.items[0]?.naturalWidth).toBe(1000);
    expect(timeline.timelineTracks.value[1]?.items[0]?.height).toBe(135);
  });
});
