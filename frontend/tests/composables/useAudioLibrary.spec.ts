// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { isReactive } from 'vue';
import { useAudioLibrary } from '../../app/composables/useAudioLibrary';
import { useTimelineState } from '../../app/composables/useTimelineState';
import {
  CATALOG_KEYS,
  CATALOG_TTLS,
  getWorkspaceCatalogCache
} from '../../app/utils/workspaceCatalogCache';

describe('useAudioLibrary Composable & Timeline Audio Duration Clamping', () => {
  beforeEach(() => {
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({ status: 'ok', items: [] })
    );
    const lib = useAudioLibrary();
    lib.audioLibrary.value = [];
  });

  it('fetches audio library items and resolves playable src URLs', async () => {
    const rawItems = [
      {
        id: 'aud-1',
        name: 'whoosh.mp3',
        filename: 'whoosh.mp3',
        url: '/assets/audio_library/whoosh.mp3',
        duration: 1.8,
        size: 12040,
        created_at: 1700000000,
        updated_at: 1700000000
      }
    ];
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({ status: 'ok', items: rawItems })
    );

    const lib = useAudioLibrary();
    await lib.fetchAudioLibrary();

    expect(lib.audioLibrary.value).toHaveLength(1);
    expect(lib.audioLibrary.value[0]?.name).toBe('whoosh.mp3');
    expect(lib.audioLibrary.value[0]?.src).toContain(
      '/assets/audio_library/whoosh.mp3'
    );
  });

  it('uploads audio file and surfaces duplicate confirmation status when backend reports duplicate', async () => {
    const existingItem = {
      id: 'aud-dup',
      name: 'ding.mp3',
      filename: 'ding.mp3',
      url: '/assets/audio_library/ding.mp3',
      duration: 1.2,
      size: 4096,
      created_at: 1700000000,
      updated_at: 1700000000
    };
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
                item: { ...existingItem, duration: 3.4, updated_at: 1700000999 }
              });
            }
          }
          return Promise.resolve({ status: 'ok', items: [existingItem] });
        }
      );
    vi.stubGlobal('$fetch', mockFetch);

    const lib = useAudioLibrary();
    const dummyFile = new File(['audio'], 'ding.mp3', { type: 'audio/mpeg' });

    const promptRes = await lib.uploadAudioFile(dummyFile, 3.4, 'prompt');
    expect(promptRes?.status).toBe('duplicate');
    expect(promptRes?.item.id).toBe('aud-dup');

    const replaceRes = await lib.uploadAudioFile(dummyFile, 3.4, 'replace');
    expect(replaceRes?.status).toBe('replaced');
    expect(replaceRes?.item.duration).toBe(3.4);
  });

  it('deletes audio item from library and updates state list', async () => {
    const lib = useAudioLibrary();
    lib.audioLibrary.value = [
      {
        id: 'aud-del',
        name: 'pop.wav',
        filename: 'pop.wav',
        url: '/assets/audio_library/pop.wav',
        src: 'http://localhost:8000/assets/audio_library/pop.wav',
        duration: 0.5,
        size: 1024,
        created_at: 1700000000
      }
    ];

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({
        status: 'deleted',
        id: 'aud-del',
        file_retained: false
      })
    );

    const ok = await lib.deleteAudioItem('aud-del');
    expect(ok).toBe(true);
    expect(lib.audioLibrary.value).toHaveLength(0);
  });

  it('clamps inserted timeline audio duration to remaining timeline duration when audio is longer than clip', () => {
    const videoDuration = useState<number>('videoDuration', () => 30);
    const currentTime = useState<number>('currentTime', () => 10);
    const coverEnabled = useState<boolean>('coverEnabled', () => false);
    videoDuration.value = 30;
    currentTime.value = 10;
    coverEnabled.value = false;

    const timeline = useTimelineState();
    const videoTrack = timeline.timelineTracks.value.find(
      t => t.id === 'video'
    );
    if (videoTrack) {
      videoTrack.items = [{ id: 'v1', type: 'video', start: 0, duration: 30 }];
    }
    const audioTrack = timeline.timelineTracks.value.find(
      t => t.id === 'audio'
    );
    if (audioTrack) {
      audioTrack.items = [];
    }

    // Add a 180s BGM at 10s on a 30s timeline -> should clamp duration to 20s
    timeline.addTimelineItem('audio', {
      name: 'long_bgm.mp3',
      src: '/assets/audio_library/long_bgm.mp3',
      duration: 180
    });

    const addedBgm = timeline.timelineTracks.value.find(t => t.id === 'audio')
      ?.items[0];
    expect(addedBgm?.start).toBe(10);
    expect(addedBgm?.duration).toBe(20);

    // Add an overlapping 2.5s SFX at 10s -> auto-routes to new Audio 2 track with preserved 2.5s duration
    timeline.addTimelineItem('audio', {
      name: 'short_sfx.mp3',
      src: '/assets/audio_library/short_sfx.mp3',
      duration: 2.5
    });
    const addedSfx = timeline.timelineTracks.value.find(t => t.id === 'audio-2')
      ?.items[0];
    expect(addedSfx?.duration).toBe(2.5);
  });

  it('reuses cached audio library within 60s TTL, bypasses on force, and deduplicates concurrent fetches', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    try {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce({
          status: 'ok',
          items: [
            {
              id: 'aud-ttl-1',
              name: 'whoosh.mp3',
              filename: 'whoosh.mp3',
              url: '/assets/audio_library/whoosh.mp3',
              duration: 1.5,
              size: 1024
            }
          ]
        })
        .mockResolvedValueOnce({
          status: 'ok',
          items: [
            {
              id: 'aud-ttl-2',
              name: 'boom.mp3',
              filename: 'boom.mp3',
              url: '/assets/audio_library/boom.mp3',
              duration: 2.0,
              size: 2048
            }
          ]
        })
        .mockResolvedValueOnce({
          status: 'ok',
          items: [
            {
              id: 'aud-ttl-3',
              name: 'chime.mp3',
              filename: 'chime.mp3',
              url: '/assets/audio_library/chime.mp3',
              duration: 0.8,
              size: 512
            }
          ]
        });
      vi.stubGlobal('$fetch', fetchMock);

      const lib = useAudioLibrary();
      await lib.fetchAudioLibrary();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(isReactive(lib.audioLibrary.value)).toBe(false);
      expect(lib.audioLibrary.value[0]?.id).toBe('aud-ttl-1');

      // Within 60s TTL -> reuses cache without network call
      vi.advanceTimersByTime(CATALOG_TTLS.audioLibrary - 1);
      await lib.fetchAudioLibrary();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(lib.isAudioLibraryLoading.value).toBe(false);

      // Force bypass -> fetches fresh payload immediately
      await lib.fetchAudioLibrary({ force: true });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(lib.audioLibrary.value[0]?.id).toBe('aud-ttl-2');

      // Past 60s TTL -> expires and refetches
      vi.advanceTimersByTime(CATALOG_TTLS.audioLibrary + 1);
      await lib.fetchAudioLibrary();
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(lib.audioLibrary.value[0]?.id).toBe('aud-ttl-3');
    } finally {
      vi.useRealTimers();
    }
  });

  it('deduplicates concurrent cold fetchAudioLibrary calls into a single request', async () => {
    let resolveFetch!: (val: {
      status: string;
      items: Array<Record<string, unknown>>;
    }) => void;
    const fetchMock = vi.fn().mockImplementation(
      () =>
        new Promise(resolve => {
          resolveFetch = resolve;
        })
    );
    vi.stubGlobal('$fetch', fetchMock);

    const lib = useAudioLibrary();
    const p1 = lib.fetchAudioLibrary();
    const p2 = lib.fetchAudioLibrary();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(lib.isAudioLibraryLoading.value).toBe(true);

    resolveFetch({
      status: 'ok',
      items: [
        {
          id: 'aud-sf',
          name: 'single.mp3',
          filename: 'single.mp3',
          url: '/assets/audio_library/single.mp3',
          duration: 1.0,
          size: 500
        }
      ]
    });
    await Promise.all([p1, p2]);

    expect(lib.isAudioLibraryLoading.value).toBe(false);
    expect(lib.audioLibrary.value).toHaveLength(1);
    expect(lib.audioLibrary.value[0]?.id).toBe('aud-sf');
  });

  it('patches cache on audio upload (created/replaced) and delete so subsequent reads avoid extra GETs', async () => {
    const itemA = {
      id: 'aud-a',
      name: 'a.mp3',
      filename: 'a.mp3',
      url: '/assets/audio_library/a.mp3',
      duration: 1.0,
      size: 100
    };
    const itemB = {
      id: 'aud-b',
      name: 'b.mp3',
      filename: 'b.mp3',
      url: '/assets/audio_library/b.mp3',
      duration: 2.0,
      size: 200
    };

    const fetchMock = vi
      .fn()
      .mockImplementation((url: string, opts?: { method?: string }) => {
        if (opts?.method === 'POST') {
          if (fetchMock.mock.calls.length === 2) {
            return Promise.resolve({ status: 'created', item: itemB });
          }
          return Promise.resolve({
            status: 'replaced',
            item: { ...itemB, duration: 4.5, updated_at: 1700000500 }
          });
        }
        if (opts?.method === 'DELETE') {
          return Promise.resolve({ status: 'deleted', id: 'aud-b' });
        }
        expect(url).toContain('/api/audio-library');
        return Promise.resolve({ status: 'ok', items: [itemA] });
      });
    vi.stubGlobal('$fetch', fetchMock);

    const lib = useAudioLibrary();
    await lib.fetchAudioLibrary();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const dummyFile = new File(['audio'], 'b.mp3', { type: 'audio/mpeg' });
    const created = await lib.uploadAudioFile(dummyFile, 2.0, 'prompt');
    expect(created?.status).toBe('created');
    expect(lib.audioLibrary.value.map(i => i.id)).toEqual(['aud-b', 'aud-a']);
    expect(
      getWorkspaceCatalogCache()
        .peek<Array<{ id: string }>>(CATALOG_KEYS.audioLibrary)
        ?.map(i => i.id)
    ).toEqual(['aud-b', 'aud-a']);

    const replaced = await lib.uploadAudioFile(dummyFile, 4.5, 'replace');
    expect(replaced?.status).toBe('replaced');
    expect(lib.audioLibrary.value.find(i => i.id === 'aud-b')?.duration).toBe(
      4.5
    );

    const deleted = await lib.deleteAudioItem('aud-b');
    expect(deleted).toBe(true);
    expect(lib.audioLibrary.value.map(i => i.id)).toEqual(['aud-a']);
    expect(
      getWorkspaceCatalogCache()
        .peek<Array<{ id: string }>>(CATALOG_KEYS.audioLibrary)
        ?.map(i => i.id)
    ).toEqual(['aud-a']);

    // Warm patched cache prevents an extra GET
    const callsBeforeRefetch = fetchMock.mock.calls.length;
    await lib.fetchAudioLibrary();
    expect(fetchMock).toHaveBeenCalledTimes(callsBeforeRefetch);
  });

  it('does not cache fetchAudioLibrary errors and retries on the next call', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('Audio backend unavailable'))
      .mockResolvedValueOnce({
        status: 'ok',
        items: [
          {
            id: 'aud-retry',
            name: 'retry.mp3',
            filename: 'retry.mp3',
            url: '/assets/audio_library/retry.mp3',
            duration: 1.2,
            size: 256
          }
        ]
      });
    vi.stubGlobal('$fetch', fetchMock);

    const lib = useAudioLibrary();
    await lib.fetchAudioLibrary();
    expect(lib.isAudioLibraryLoading.value).toBe(false);
    expect(getWorkspaceCatalogCache().hasFresh(CATALOG_KEYS.audioLibrary)).toBe(
      false
    );
    expect(lib.audioLibrary.value).toHaveLength(0);

    await lib.fetchAudioLibrary();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(lib.audioLibrary.value).toHaveLength(1);
    expect(lib.audioLibrary.value[0]?.id).toBe('aud-retry');
  });

  it('does not create a fresh partial cache on cold upload/delete, fences stale in-flight GETs, and triggers real GET afterward', async () => {
    let resolveColdGet!: (val: {
      status: string;
      items: Array<Record<string, unknown>>;
    }) => void;
    let getCount = 0;

    const itemCreated = {
      id: 'aud-cold-1',
      name: 'cold1.mp3',
      filename: 'cold1.mp3',
      url: '/assets/audio_library/cold1.mp3',
      duration: 1.5,
      size: 120
    };
    const itemServerFull = {
      id: 'aud-server-full',
      name: 'full.mp3',
      filename: 'full.mp3',
      url: '/assets/audio_library/full.mp3',
      duration: 3.0,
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
              item: { ...itemCreated, duration: 2.5, updated_at: 1700000888 }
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
    const lib = useAudioLibrary();

    // Start cold GET while cache is empty
    const coldGetPromise = lib.fetchAudioLibrary();
    expect(lib.isAudioLibraryLoading.value).toBe(true);

    // Upload created on cold cache -> patches nothing, invalidates & fences in-flight GET
    const dummyFile = new File(['audio'], 'cold1.mp3', { type: 'audio/mpeg' });
    const createdRes = await lib.uploadAudioFile(dummyFile, 1.5, 'prompt');
    expect(createdRes?.status).toBe('created');
    expect(cache.hasFresh(CATALOG_KEYS.audioLibrary)).toBe(false);
    expect(lib.audioLibrary.value.map(i => i.id)).toEqual(['aud-cold-1']);

    // Earlier stale cold GET resolves -> must NOT overwrite local list or populate cache
    resolveColdGet({
      status: 'ok',
      items: [
        {
          id: 'aud-stale-from-server',
          name: 'stale.mp3',
          filename: 'stale.mp3',
          url: '/assets/audio_library/stale.mp3',
          duration: 1.0,
          size: 50
        }
      ]
    });
    await coldGetPromise;
    expect(lib.isAudioLibraryLoading.value).toBe(false);
    expect(lib.audioLibrary.value.map(i => i.id)).toEqual(['aud-cold-1']);
    expect(cache.hasFresh(CATALOG_KEYS.audioLibrary)).toBe(false);

    // Replace & delete on cold cache also leave cache non-fresh while updating local ref
    const replacedRes = await lib.uploadAudioFile(dummyFile, 2.5, 'replace');
    expect(replacedRes?.status).toBe('replaced');
    expect(cache.hasFresh(CATALOG_KEYS.audioLibrary)).toBe(false);
    expect(lib.audioLibrary.value[0]?.duration).toBe(2.5);

    const deleted = await lib.deleteAudioItem('aud-cold-1');
    expect(deleted).toBe(true);
    expect(cache.hasFresh(CATALOG_KEYS.audioLibrary)).toBe(false);
    expect(lib.audioLibrary.value).toHaveLength(0);

    // Next fetchAudioLibrary performs a real GET to retrieve full backend list
    await lib.fetchAudioLibrary();
    expect(getCount).toBe(2);
    expect(lib.audioLibrary.value.map(i => i.id)).toEqual(['aud-server-full']);
    expect(cache.hasFresh(CATALOG_KEYS.audioLibrary)).toBe(true);
  });

  it('keeps isAudioLibraryLoading true across overlapping non-fresh/forced loads until the active request settles', async () => {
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

    const libA = useAudioLibrary();
    const libB = useAudioLibrary();

    const firstLoad = libA.fetchAudioLibrary();
    const forcedLoad = libB.fetchAudioLibrary({ force: true });
    expect(libA.isAudioLibraryLoading.value).toBe(true);
    expect(libB.isAudioLibraryLoading.value).toBe(true);

    // Earlier fenced load finishes first -> loading MUST stay true while forced load is still active
    resolveFirst({
      status: 'ok',
      items: [
        {
          id: 'aud-old',
          name: 'old.mp3',
          filename: 'old.mp3',
          url: '/assets/audio_library/old.mp3',
          duration: 1.0,
          size: 50
        }
      ]
    });
    await firstLoad;
    expect(libA.isAudioLibraryLoading.value).toBe(true);
    expect(libA.audioLibrary.value).toHaveLength(0);

    // Forced load finishes -> loading clears and latest list wins
    resolveForced({
      status: 'ok',
      items: [
        {
          id: 'aud-latest',
          name: 'latest.mp3',
          filename: 'latest.mp3',
          url: '/assets/audio_library/latest.mp3',
          duration: 2.0,
          size: 100
        }
      ]
    });
    await forcedLoad;
    expect(libA.isAudioLibraryLoading.value).toBe(false);
    expect(libB.audioLibrary.value.map(i => i.id)).toEqual(['aud-latest']);
  });
});
