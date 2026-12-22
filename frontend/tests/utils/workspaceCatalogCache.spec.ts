import { describe, it, expect, vi } from 'vitest';
import {
  CATALOG_KEYS,
  CATALOG_TTLS,
  WorkspaceCatalogCache,
  buildCachedVideosCacheKey,
  buildSavedHooksCacheKey,
  buildStreamInfoCacheKey,
  getWorkspaceCatalogCache,
  resetWorkspaceCatalogCache,
  type CachedVideosCachePayload,
  type CatalogChangeEvent,
  type WorkspaceCatalogLoadResult
} from '../../app/utils/workspaceCatalogCache';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createClock(initialMs = 1_000) {
  let currentMs = initialMs;
  return {
    now: () => currentMs,
    advance: (deltaMs: number) => {
      currentMs += deltaMs;
    }
  };
}

describe('workspaceCatalogCache', () => {
  describe('constants and key builders', () => {
    it('exports canonical catalog keys and TTL defaults', () => {
      expect(CATALOG_KEYS).toEqual({
        readyClips: 'readyClips',
        audioLibrary: 'audioLibrary',
        imageLibrary: 'imageLibrary',
        prompts: 'prompts',
        systemHealth: 'systemHealth',
        cachedVideosPrefix: 'cachedVideos:',
        savedHooksPrefix: 'savedHooks:',
        streamInfoPrefix: 'streamInfo:'
      });

      expect(CATALOG_TTLS).toEqual({
        readyClips: 30_000,
        cachedVideos: 30_000,
        audioLibrary: 60_000,
        imageLibrary: 60_000,
        prompts: 60_000,
        savedHooks: 30_000,
        systemHealth: 30_000,
        streamInfo: 120_000
      });
    });

    it('builds normalized cachedVideos, savedHooks, and streamInfo keys', () => {
      expect(
        buildCachedVideosCacheKey({
          page: 2,
          limit: 24,
          sortBy: 'created_at',
          order: 'desc',
          search: '  hook & intro  '
        })
      ).toBe('cachedVideos:p=2&l=24&s=created_at&o=desc&q=hook%20%26%20intro');

      expect(
        buildCachedVideosCacheKey({
          page: 1,
          limit: 12,
          sortBy: 'title',
          order: 'asc'
        })
      ).toBe('cachedVideos:p=1&l=12&s=title&o=asc&q=');

      expect(buildSavedHooksCacheKey('folder-42')).toBe('savedHooks:folder-42');
      expect(buildStreamInfoCacheKey('  abc123  ')).toBe('streamInfo:abc123');
    });
  });

  describe('TTL caching, peek, and hasFresh', () => {
    it('serves fresh hits without invoking fetcher and refetches once expired', async () => {
      const clock = createClock(10_000);
      const cache = new WorkspaceCatalogCache({
        now: clock.now,
        defaultTtlMs: 30_000
      });
      const fetcher = vi
        .fn<() => Promise<string[]>>()
        .mockResolvedValueOnce(['clip-1'])
        .mockResolvedValueOnce(['clip-2']);

      expect(cache.hasFresh(CATALOG_KEYS.readyClips)).toBe(false);
      expect(cache.peek<string[]>(CATALOG_KEYS.readyClips)).toBeUndefined();

      const first = await cache.load(CATALOG_KEYS.readyClips, fetcher);
      expect(first).toEqual(['clip-1']);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(cache.hasFresh(CATALOG_KEYS.readyClips)).toBe(true);
      expect(cache.peek<string[]>(CATALOG_KEYS.readyClips)).toEqual(['clip-1']);

      clock.advance(29_999);
      const freshHit = await cache.load(CATALOG_KEYS.readyClips, fetcher);
      expect(freshHit).toEqual(['clip-1']);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(cache.hasFresh(CATALOG_KEYS.readyClips)).toBe(true);

      // Strict `<`: exactly at TTL boundary is expired.
      clock.advance(1);
      expect(cache.hasFresh(CATALOG_KEYS.readyClips)).toBe(false);
      expect(cache.peek<string[]>(CATALOG_KEYS.readyClips)).toBeUndefined();

      const refreshed = await cache.load(CATALOG_KEYS.readyClips, fetcher);
      expect(refreshed).toEqual(['clip-2']);
      expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it('respects per-entry and per-call ttlMs overrides including zero TTL', async () => {
      const clock = createClock(5_000);
      const cache = new WorkspaceCatalogCache({
        now: clock.now,
        defaultTtlMs: 30_000
      });
      const fetcher = vi
        .fn<() => Promise<string>>()
        .mockResolvedValueOnce('v1')
        .mockResolvedValueOnce('v2');

      await cache.load(CATALOG_KEYS.audioLibrary, fetcher, { ttlMs: 60_000 });
      clock.advance(45_000);

      expect(cache.hasFresh(CATALOG_KEYS.audioLibrary)).toBe(true);
      expect(cache.peek<string>(CATALOG_KEYS.audioLibrary)).toBe('v1');
      expect(cache.hasFresh(CATALOG_KEYS.audioLibrary, 10_000)).toBe(false);
      expect(
        cache.peek<string>(CATALOG_KEYS.audioLibrary, 10_000)
      ).toBeUndefined();

      await expect(
        cache.load(CATALOG_KEYS.audioLibrary, fetcher, { ttlMs: 0 })
      ).resolves.toBe('v2');
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(cache.hasFresh(CATALOG_KEYS.audioLibrary)).toBe(false);
    });
  });

  describe('single-flight deduplication and force fencing', () => {
    it('deduplicates concurrent non-forced loads per key and cleans up after resolution', async () => {
      const clock = createClock(1_000);
      const cache = new WorkspaceCatalogCache({
        now: clock.now,
        defaultTtlMs: 1_000
      });
      const deferred1 = createDeferred<string>();
      const deferred2 = createDeferred<string>();
      const fetcher1 = vi.fn(() => deferred1.promise);
      const fetcher2 = vi.fn(() => deferred2.promise);

      const p1 = cache.load(CATALOG_KEYS.prompts, fetcher1);
      const p2 = cache.load(CATALOG_KEYS.prompts, fetcher2);
      expect(p1).toBe(p2);
      expect(fetcher1).toHaveBeenCalledTimes(1);
      expect(fetcher2).not.toHaveBeenCalled();

      deferred1.resolve('prompt-a');
      await expect(Promise.all([p1, p2])).resolves.toEqual([
        'prompt-a',
        'prompt-a'
      ]);

      clock.advance(1_000);
      const p3 = cache.load(CATALOG_KEYS.prompts, fetcher2);
      expect(fetcher2).toHaveBeenCalledTimes(1);
      deferred2.resolve('prompt-b');
      await expect(p3).resolves.toBe('prompt-b');
    });

    it('bypasses fresh cache on force: true and fences out slower in-flight GETs', async () => {
      const clock = createClock(1_000);
      const cache = new WorkspaceCatalogCache({ now: clock.now });
      const slowFlight = createDeferred<string[]>();
      const forcedFlight = createDeferred<string[]>();

      const pSlow = cache.load(
        CATALOG_KEYS.readyClips,
        () => slowFlight.promise
      );
      const pForced = cache.load(
        CATALOG_KEYS.readyClips,
        () => forcedFlight.promise,
        { force: true }
      );
      const pJoinedForced = cache.load(CATALOG_KEYS.readyClips, () =>
        Promise.resolve(['should-not-run'])
      );

      expect(pForced).not.toBe(pSlow);
      expect(pJoinedForced).toBe(pForced);

      // Forced completes first, then older slow flight resolves later.
      forcedFlight.resolve(['fresh-forced']);
      await expect(pForced).resolves.toEqual(['fresh-forced']);
      await expect(pJoinedForced).resolves.toEqual(['fresh-forced']);

      slowFlight.resolve(['stale-slow']);
      await expect(pSlow).resolves.toEqual(['fresh-forced']);
      expect(cache.peek<string[]>(CATALOG_KEYS.readyClips)).toEqual([
        'fresh-forced'
      ]);
    });

    it('does not cache a fenced older GET even when it resolves before the forced GET', async () => {
      const clock = createClock(1_000);
      const cache = new WorkspaceCatalogCache({ now: clock.now });
      const slowFlight = createDeferred<string>();
      const forcedFlight = createDeferred<string>();

      const pSlow = cache.load(
        CATALOG_KEYS.systemHealth,
        () => slowFlight.promise
      );
      const pForced = cache.load(
        CATALOG_KEYS.systemHealth,
        () => forcedFlight.promise,
        { force: true }
      );

      slowFlight.resolve('stale-health');
      await expect(pSlow).resolves.toBe('stale-health');
      expect(cache.peek<string>(CATALOG_KEYS.systemHealth)).toBeUndefined();

      // New non-forced caller still joins pForced because pSlow did not clear pForced.
      const pJoined = cache.load(CATALOG_KEYS.systemHealth, () =>
        Promise.resolve('unexpected')
      );
      expect(pJoined).toBe(pForced);

      forcedFlight.resolve('fresh-health');
      await expect(pForced).resolves.toBe('fresh-health');
      expect(cache.peek<string>(CATALOG_KEYS.systemHealth)).toBe(
        'fresh-health'
      );
    });

    it('keeps newer forced flight intact if fenced older GET rejects', async () => {
      const cache = new WorkspaceCatalogCache();
      const slowFlight = createDeferred<string>();
      const forcedFlight = createDeferred<string>();

      const pSlow = cache.load(
        CATALOG_KEYS.imageLibrary,
        () => slowFlight.promise
      );
      const pForced = cache.load(
        CATALOG_KEYS.imageLibrary,
        () => forcedFlight.promise,
        { force: true }
      );

      slowFlight.reject(new Error('old timeout'));
      await expect(pSlow).rejects.toThrow('old timeout');

      const pJoined = cache.load(CATALOG_KEYS.imageLibrary, () =>
        Promise.resolve('should-not-run')
      );
      expect(pJoined).toBe(pForced);

      forcedFlight.resolve('latest-images');
      await expect(pForced).resolves.toBe('latest-images');
      expect(cache.peek<string>(CATALOG_KEYS.imageLibrary)).toBe(
        'latest-images'
      );
    });
  });

  describe('mutation-version fencing', () => {
    it('fences stale in-flight GET against prime', async () => {
      const cache = new WorkspaceCatalogCache();
      const deferred = createDeferred<string[]>();

      const pending = cache.load(
        CATALOG_KEYS.audioLibrary,
        () => deferred.promise
      );
      const primed = cache.prime(CATALOG_KEYS.audioLibrary, ['primed-track']);
      expect(primed).toEqual(['primed-track']);

      deferred.resolve(['stale-track']);
      await expect(pending).resolves.toEqual(['primed-track']);
      expect(cache.peek<string[]>(CATALOG_KEYS.audioLibrary)).toEqual([
        'primed-track'
      ]);
    });

    it('fences stale in-flight GET against patch', async () => {
      const cache = new WorkspaceCatalogCache();
      const deferred = createDeferred<number[]>();

      const pending = cache.load(
        CATALOG_KEYS.readyClips,
        () => deferred.promise
      );
      const patched = cache.patch<number[]>(
        CATALOG_KEYS.readyClips,
        current => [...(current ?? []), 99]
      );
      expect(patched).toEqual([99]);

      deferred.resolve([1, 2]);
      await expect(pending).resolves.toEqual([99]);
      expect(cache.peek<number[]>(CATALOG_KEYS.readyClips)).toEqual([99]);
    });

    it('fences stale in-flight GET against exact invalidate without caching stale result', async () => {
      const cache = new WorkspaceCatalogCache();
      const deferred1 = createDeferred<string>();
      const deferred2 = createDeferred<string>();

      const p1 = cache.load(CATALOG_KEYS.prompts, () => deferred1.promise);
      cache.invalidate(CATALOG_KEYS.prompts);

      deferred1.resolve('stale-prompt');
      await expect(p1).resolves.toBe('stale-prompt');
      expect(cache.peek<string>(CATALOG_KEYS.prompts)).toBeUndefined();
      expect(cache.hasFresh(CATALOG_KEYS.prompts)).toBe(false);

      const p2 = cache.load(CATALOG_KEYS.prompts, () => deferred2.promise);
      deferred2.resolve('fresh-prompt');
      await expect(p2).resolves.toBe('fresh-prompt');
      expect(cache.peek<string>(CATALOG_KEYS.prompts)).toBe('fresh-prompt');
    });

    it('fences stale in-flight GET against prefix invalidate across repeated invalidations', async () => {
      const cache = new WorkspaceCatalogCache();
      const videoKey = buildCachedVideosCacheKey({
        page: 1,
        limit: 20,
        sortBy: 'updated_at',
        order: 'desc'
      });
      const deferred = createDeferred<string>();

      const p1 = cache.load(videoKey, () => deferred.promise);
      cache.invalidate(CATALOG_KEYS.cachedVideosPrefix);
      cache.invalidate(CATALOG_KEYS.cachedVideosPrefix);

      deferred.resolve('stale-page-1');
      await expect(p1).resolves.toBe('stale-page-1');
      expect(cache.peek<string>(videoKey)).toBeUndefined();

      const p2 = cache.load(videoKey, () => Promise.resolve('fresh-page-1'));
      await expect(p2).resolves.toBe('fresh-page-1');
      expect(cache.peek<string>(videoKey)).toBe('fresh-page-1');
    });

    it('fences stale in-flight GET against reset() even though version map clears', async () => {
      const cache = new WorkspaceCatalogCache();
      const deferred = createDeferred<string>();

      const p1 = cache.load(CATALOG_KEYS.readyClips, () => deferred.promise);
      cache.reset();

      deferred.resolve('pre-reset-value');
      await expect(p1).resolves.toBe('pre-reset-value');
      expect(cache.peek<string>(CATALOG_KEYS.readyClips)).toBeUndefined();

      // If a post-reset prime happened before p1 settled, p1 returns the primed value.
      const deferred2 = createDeferred<string>();
      const p2 = cache.load(CATALOG_KEYS.readyClips, () => deferred2.promise);
      cache.reset();
      cache.prime(CATALOG_KEYS.readyClips, 'post-reset-primed');

      deferred2.resolve('pre-second-reset');
      await expect(p2).resolves.toBe('post-reset-primed');
      expect(cache.peek<string>(CATALOG_KEYS.readyClips)).toBe(
        'post-reset-primed'
      );
    });
  });

  describe('error handling', () => {
    it('never caches rejections and allows subsequent load calls to retry', async () => {
      const cache = new WorkspaceCatalogCache();
      const fetcher = vi
        .fn<() => Promise<string>>()
        .mockRejectedValueOnce(new Error('network down'))
        .mockResolvedValueOnce('recovered');

      await expect(
        cache.load(CATALOG_KEYS.systemHealth, fetcher)
      ).rejects.toThrow('network down');
      expect(cache.peek<string>(CATALOG_KEYS.systemHealth)).toBeUndefined();
      expect(cache.hasFresh(CATALOG_KEYS.systemHealth)).toBe(false);

      await expect(
        cache.load(CATALOG_KEYS.systemHealth, fetcher)
      ).resolves.toBe('recovered');
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(cache.peek<string>(CATALOG_KEYS.systemHealth)).toBe('recovered');
    });

    it('preserves existing cached entry if a forced reload rejects', async () => {
      const cache = new WorkspaceCatalogCache();
      cache.prime(CATALOG_KEYS.readyClips, ['existing-clip']);

      await expect(
        cache.load(
          CATALOG_KEYS.readyClips,
          () => Promise.reject(new Error('refresh failed')),
          { force: true }
        )
      ).rejects.toThrow('refresh failed');

      expect(cache.peek<string[]>(CATALOG_KEYS.readyClips)).toEqual([
        'existing-clip'
      ]);
    });

    it('handles synchronous fetcher throws without leaving stuck in-flight entries', async () => {
      const cache = new WorkspaceCatalogCache();
      let calls = 0;
      const fetcher = () => {
        calls += 1;
        if (calls === 1) {
          throw new Error('sync failure');
        }
        return Promise.resolve('ok');
      };

      await expect(cache.load(CATALOG_KEYS.prompts, fetcher)).rejects.toThrow(
        'sync failure'
      );
      await expect(cache.load(CATALOG_KEYS.prompts, fetcher)).resolves.toBe(
        'ok'
      );
      expect(calls).toBe(2);
    });
  });

  describe('prime, patch, prefix invalidate, and bidirectional subscribe', () => {
    it('supports patch on missing and stale entries while preserving TTL unless overridden', () => {
      const clock = createClock(1_000);
      const cache = new WorkspaceCatalogCache({
        now: clock.now,
        defaultTtlMs: 30_000
      });

      const created = cache.patch<string[]>(
        CATALOG_KEYS.audioLibrary,
        current => [...(current ?? []), 'track-1'],
        60_000
      );
      expect(created).toEqual(['track-1']);

      clock.advance(45_000);
      expect(cache.hasFresh(CATALOG_KEYS.audioLibrary)).toBe(true);

      // Advance past 60s expiry, then patch without ttlMs: still sees existing value and keeps 60s TTL.
      clock.advance(20_000);
      expect(cache.hasFresh(CATALOG_KEYS.audioLibrary)).toBe(false);

      const updated = cache.patch<string[]>(
        CATALOG_KEYS.audioLibrary,
        current => [...(current ?? []), 'track-2']
      );
      expect(updated).toEqual(['track-1', 'track-2']);

      clock.advance(45_000);
      expect(cache.hasFresh(CATALOG_KEYS.audioLibrary)).toBe(true);
      expect(cache.peek<string[]>(CATALOG_KEYS.audioLibrary)).toEqual([
        'track-1',
        'track-2'
      ]);
    });

    it('notifies subscribers bidirectionally across exact and prefix keys', () => {
      const cache = new WorkspaceCatalogCache();
      const page1Key = buildCachedVideosCacheKey({
        page: 1,
        limit: 10,
        sortBy: 'created_at',
        order: 'desc'
      });
      const page2Key = buildCachedVideosCacheKey({
        page: 2,
        limit: 10,
        sortBy: 'created_at',
        order: 'desc'
      });
      const hooksKey = buildSavedHooksCacheKey('project-a');

      const exactPage1Events: CatalogChangeEvent[] = [];
      const prefixVideosEvents: CatalogChangeEvent[] = [];
      const exactHooksEvents: CatalogChangeEvent[] = [];

      const unsubPage1 = cache.subscribe(page1Key, event => {
        exactPage1Events.push(event);
      });
      cache.subscribe(CATALOG_KEYS.cachedVideosPrefix, event => {
        prefixVideosEvents.push(event);
      });
      cache.subscribe(hooksKey, event => {
        exactHooksEvents.push(event);
      });

      cache.prime(page1Key, ['p1']);
      cache.patch<string[]>(page2Key, current => [...(current ?? []), 'p2']);
      cache.prime(hooksKey, ['hook-1']);

      // Exact invalidation notifies matching exact and prefix subscribers.
      cache.invalidate(page1Key);
      // Prefix invalidation clears all cachedVideos entries and notifies exact page1 + prefix subscribers.
      cache.invalidate(CATALOG_KEYS.cachedVideosPrefix);

      expect(exactPage1Events).toEqual([
        { type: 'prime', key: page1Key },
        { type: 'invalidate', key: page1Key },
        { type: 'invalidate', key: CATALOG_KEYS.cachedVideosPrefix }
      ]);
      expect(prefixVideosEvents).toEqual([
        { type: 'prime', key: page1Key },
        { type: 'patch', key: page2Key },
        { type: 'invalidate', key: page1Key },
        { type: 'invalidate', key: CATALOG_KEYS.cachedVideosPrefix }
      ]);
      expect(exactHooksEvents).toEqual([{ type: 'prime', key: hooksKey }]);

      expect(cache.peek<string[]>(page1Key)).toBeUndefined();
      expect(cache.peek<string[]>(page2Key)).toBeUndefined();
      expect(cache.peek<string[]>(hooksKey)).toEqual(['hook-1']);

      unsubPage1();
      unsubPage1(); // Idempotent unsubscribe.
      cache.prime(page1Key, ['after-unsub']);
      expect(exactPage1Events).toHaveLength(3);
    });
  });

  describe('reset and singleton helpers', () => {
    it('preserves subscribers by default on reset() and emits reset event', () => {
      const cache = new WorkspaceCatalogCache();
      const events: CatalogChangeEvent[] = [];

      cache.subscribe(CATALOG_KEYS.readyClips, event => {
        events.push(event);
      });
      cache.prime(CATALOG_KEYS.readyClips, ['clip-1']);

      cache.reset();

      expect(cache.peek<string[]>(CATALOG_KEYS.readyClips)).toBeUndefined();
      expect(events).toEqual([
        { type: 'prime', key: CATALOG_KEYS.readyClips },
        { type: 'reset', key: '' }
      ]);

      cache.prime(CATALOG_KEYS.readyClips, ['clip-2']);
      expect(events).toEqual([
        { type: 'prime', key: CATALOG_KEYS.readyClips },
        { type: 'reset', key: '' },
        { type: 'prime', key: CATALOG_KEYS.readyClips }
      ]);
    });

    it('clears subscribers when reset({ clearSubscribers: true }) is called', () => {
      const cache = new WorkspaceCatalogCache();
      const events: CatalogChangeEvent[] = [];

      cache.subscribe(CATALOG_KEYS.prompts, event => {
        events.push(event);
      });
      cache.prime(CATALOG_KEYS.prompts, ['p1']);

      cache.reset({ clearSubscribers: true });
      cache.prime(CATALOG_KEYS.prompts, ['p2']);

      expect(events).toEqual([{ type: 'prime', key: CATALOG_KEYS.prompts }]);
    });

    it('shares a singleton via getWorkspaceCatalogCache and resets entries without detaching subscribers', () => {
      const singleton = getWorkspaceCatalogCache();
      expect(getWorkspaceCatalogCache()).toBe(singleton);

      const events: CatalogChangeEvent[] = [];
      const unsubscribe = singleton.subscribe(
        CATALOG_KEYS.imageLibrary,
        event => {
          events.push(event);
        }
      );

      try {
        singleton.prime(CATALOG_KEYS.imageLibrary, ['img-1']);
        resetWorkspaceCatalogCache();

        expect(
          singleton.peek<string[]>(CATALOG_KEYS.imageLibrary)
        ).toBeUndefined();
        expect(events).toEqual([
          { type: 'prime', key: CATALOG_KEYS.imageLibrary },
          { type: 'reset', key: '' }
        ]);

        singleton.prime(CATALOG_KEYS.imageLibrary, ['img-2']);
        expect(events).toEqual([
          { type: 'prime', key: CATALOG_KEYS.imageLibrary },
          { type: 'reset', key: '' },
          { type: 'prime', key: CATALOG_KEYS.imageLibrary }
        ]);
      } finally {
        unsubscribe();
      }
    });

    it('resets live singleton instances created after vi.resetModules()', async () => {
      vi.resetModules();
      const reloadedModule =
        await import('../../app/utils/workspaceCatalogCache');
      const isolatedSingleton = reloadedModule.getWorkspaceCatalogCache();
      const events: CatalogChangeEvent[] = [];
      const unsubscribe = isolatedSingleton.subscribe(
        CATALOG_KEYS.audioLibrary,
        event => {
          events.push(event);
        }
      );

      try {
        isolatedSingleton.prime(CATALOG_KEYS.audioLibrary, ['track-1']);
        expect(isolatedSingleton.hasFresh(CATALOG_KEYS.audioLibrary)).toBe(
          true
        );

        // Simulate tests/setup.ts calling resetWorkspaceCatalogCache from the
        // pre-reset module instance after @nuxt/test-utils runs vi.resetModules().
        resetWorkspaceCatalogCache();

        expect(isolatedSingleton.hasFresh(CATALOG_KEYS.audioLibrary)).toBe(
          false
        );
        expect(events).toEqual([
          { type: 'prime', key: CATALOG_KEYS.audioLibrary },
          { type: 'reset', key: '' }
        ]);
      } finally {
        unsubscribe();
      }
    });
  });

  describe('loadWithMeta and CachedVideosCachePayload', () => {
    it('returns stale: false on fresh hit and dedupes concurrent load + loadWithMeta calls preserving Promise identity', async () => {
      const clock = createClock(1_000);
      const cache = new WorkspaceCatalogCache({ now: clock.now });
      const key = buildCachedVideosCacheKey({
        page: 1,
        limit: 20,
        sortBy: 'created_at',
        order: 'desc'
      });
      const payload: CachedVideosCachePayload<{ id: string }> = {
        videos: [{ id: 'vid-1' }],
        total: 1,
        hasMore: false
      };
      const deferred =
        createDeferred<CachedVideosCachePayload<{ id: string }>>();
      const fetcher = vi.fn(() => deferred.promise);

      const m1 = cache.loadWithMeta(key, fetcher);
      const m2 = cache.loadWithMeta(key, fetcher);
      const v1 = cache.load(key, fetcher);
      const v2 = cache.load(key, fetcher);

      expect(m1).toBe(m2);
      expect(v1).toBe(v2);
      expect(fetcher).toHaveBeenCalledTimes(1);

      deferred.resolve(payload);

      const expectedResult: WorkspaceCatalogLoadResult<
        CachedVideosCachePayload<{ id: string }>
      > = {
        value: payload,
        stale: false
      };
      await expect(m1).resolves.toEqual(expectedResult);
      await expect(v1).resolves.toEqual(payload);

      clock.advance(5_000);
      await expect(cache.loadWithMeta(key, fetcher)).resolves.toEqual({
        value: payload,
        stale: false
      });
      expect(fetcher).toHaveBeenCalledTimes(1);
    });

    it('reports stale: true when fenced by invalidate without caching stale result', async () => {
      const cache = new WorkspaceCatalogCache();
      const deferred = createDeferred<string>();

      const pending = cache.loadWithMeta(
        CATALOG_KEYS.prompts,
        () => deferred.promise
      );
      cache.invalidate(CATALOG_KEYS.prompts);

      deferred.resolve('stale-prompt');
      await expect(pending).resolves.toEqual({
        value: 'stale-prompt',
        stale: true
      });
      expect(cache.hasFresh(CATALOG_KEYS.prompts)).toBe(false);
      expect(cache.peek<string>(CATALOG_KEYS.prompts)).toBeUndefined();
    });

    it('reports stale: true on older flight and stale: false on forced flight regardless of settlement order', async () => {
      const cache = new WorkspaceCatalogCache();

      // Case 1: forced resolves first
      const slow1 = createDeferred<string>();
      const forced1 = createDeferred<string>();
      const pSlow1 = cache.loadWithMeta(
        CATALOG_KEYS.readyClips,
        () => slow1.promise
      );
      const pForced1 = cache.loadWithMeta(
        CATALOG_KEYS.readyClips,
        () => forced1.promise,
        { force: true }
      );

      forced1.resolve('forced-1');
      await expect(pForced1).resolves.toEqual({
        value: 'forced-1',
        stale: false
      });

      slow1.resolve('slow-1');
      await expect(pSlow1).resolves.toEqual({
        value: 'forced-1',
        stale: true
      });

      // Case 2: older resolves first
      const slow2 = createDeferred<string>();
      const forced2 = createDeferred<string>();
      const pSlow2 = cache.loadWithMeta(
        CATALOG_KEYS.audioLibrary,
        () => slow2.promise
      );
      const pForced2 = cache.loadWithMeta(
        CATALOG_KEYS.audioLibrary,
        () => forced2.promise,
        { force: true }
      );

      slow2.resolve('slow-2');
      await expect(pSlow2).resolves.toEqual({
        value: 'slow-2',
        stale: true
      });
      expect(cache.hasFresh(CATALOG_KEYS.audioLibrary)).toBe(false);

      forced2.resolve('forced-2');
      await expect(pForced2).resolves.toEqual({
        value: 'forced-2',
        stale: false
      });
      expect(cache.peek<string>(CATALOG_KEYS.audioLibrary)).toBe('forced-2');
    });

    it('reports stale: true with newer value when fenced by prime, patch, or reset', async () => {
      const cache = new WorkspaceCatalogCache();

      // prime
      const dPrime = createDeferred<string>();
      const pPrime = cache.loadWithMeta(
        CATALOG_KEYS.imageLibrary,
        () => dPrime.promise
      );
      cache.prime(CATALOG_KEYS.imageLibrary, 'primed-val');
      dPrime.resolve('old-val');
      await expect(pPrime).resolves.toEqual({
        value: 'primed-val',
        stale: true
      });

      // patch
      const dPatch = createDeferred<string[]>();
      const pPatch = cache.loadWithMeta(
        CATALOG_KEYS.readyClips,
        () => dPatch.promise
      );
      cache.patch<string[]>(CATALOG_KEYS.readyClips, current => [
        ...(current ?? []),
        'patched-item'
      ]);
      dPatch.resolve(['old-item']);
      await expect(pPatch).resolves.toEqual({
        value: ['patched-item'],
        stale: true
      });

      // reset without post-reset prime
      const dReset1 = createDeferred<string>();
      const pReset1 = cache.loadWithMeta(
        CATALOG_KEYS.systemHealth,
        () => dReset1.promise
      );
      cache.reset();
      dReset1.resolve('pre-reset');
      await expect(pReset1).resolves.toEqual({
        value: 'pre-reset',
        stale: true
      });
      expect(cache.hasFresh(CATALOG_KEYS.systemHealth)).toBe(false);

      // reset with post-reset prime
      const dReset2 = createDeferred<string>();
      const pReset2 = cache.loadWithMeta(
        CATALOG_KEYS.systemHealth,
        () => dReset2.promise
      );
      cache.reset();
      cache.prime(CATALOG_KEYS.systemHealth, 'post-reset');
      dReset2.resolve('pre-reset-2');
      await expect(pReset2).resolves.toEqual({
        value: 'post-reset',
        stale: true
      });
    });

    it('propagates async rejections and sync throws cleanly without unhandled rejections', async () => {
      const cache = new WorkspaceCatalogCache();

      await expect(
        cache.loadWithMeta(CATALOG_KEYS.systemHealth, () =>
          Promise.reject(new Error('async boom'))
        )
      ).rejects.toThrow('async boom');

      await expect(
        cache.loadWithMeta(CATALOG_KEYS.systemHealth, () => {
          throw new Error('sync boom');
        })
      ).rejects.toThrow('sync boom');

      await expect(
        cache.loadWithMeta(CATALOG_KEYS.systemHealth, () =>
          Promise.resolve('ok')
        )
      ).resolves.toEqual({ value: 'ok', stale: false });
    });
  });

  describe('patchIfFresh', () => {
    it('updates warm fresh entry, preserves TTL, and emits patch event', () => {
      const clock = createClock(1_000);
      const cache = new WorkspaceCatalogCache({
        now: clock.now,
        defaultTtlMs: 30_000
      });
      const events: CatalogChangeEvent[] = [];
      cache.subscribe(CATALOG_KEYS.audioLibrary, event => {
        events.push(event);
      });

      cache.prime(CATALOG_KEYS.audioLibrary, ['a1'], 60_000);
      clock.advance(40_000);

      const updated = cache.patchIfFresh<string[]>(
        CATALOG_KEYS.audioLibrary,
        current => [...current, 'a2']
      );
      expect(updated).toEqual(['a1', 'a2']);
      expect(cache.peek<string[]>(CATALOG_KEYS.audioLibrary)).toEqual([
        'a1',
        'a2'
      ]);

      clock.advance(45_000);
      expect(cache.hasFresh(CATALOG_KEYS.audioLibrary)).toBe(true);
      expect(events).toEqual([
        { type: 'prime', key: CATALOG_KEYS.audioLibrary },
        { type: 'patch', key: CATALOG_KEYS.audioLibrary }
      ]);
    });

    it('invalidates cold missing entry, fences in-flight GET, and returns undefined', async () => {
      const cache = new WorkspaceCatalogCache();
      const events: CatalogChangeEvent[] = [];
      cache.subscribe(CATALOG_KEYS.audioLibrary, event => {
        events.push(event);
      });

      const deferred = createDeferred<string[]>();
      const inFlightLoad = cache.loadWithMeta(
        CATALOG_KEYS.audioLibrary,
        () => deferred.promise
      );
      const updater = vi.fn((current: string[]) => [...current, 'partial']);

      const result = cache.patchIfFresh<string[]>(
        CATALOG_KEYS.audioLibrary,
        updater
      );

      expect(result).toBeUndefined();
      expect(updater).not.toHaveBeenCalled();
      expect(cache.hasFresh(CATALOG_KEYS.audioLibrary)).toBe(false);
      expect(events).toEqual([
        { type: 'invalidate', key: CATALOG_KEYS.audioLibrary }
      ]);

      deferred.resolve(['stale-list']);
      await expect(inFlightLoad).resolves.toEqual({
        value: ['stale-list'],
        stale: true
      });
      expect(cache.hasFresh(CATALOG_KEYS.audioLibrary)).toBe(false);
    });

    it('invalidates expired entry without caching a partial update and returns undefined', () => {
      const clock = createClock(1_000);
      const cache = new WorkspaceCatalogCache({
        now: clock.now,
        defaultTtlMs: 30_000
      });
      const events: CatalogChangeEvent[] = [];
      cache.subscribe(CATALOG_KEYS.imageLibrary, event => {
        events.push(event);
      });

      cache.prime(CATALOG_KEYS.imageLibrary, ['img-1'], 10_000);
      clock.advance(10_000);
      expect(cache.hasFresh(CATALOG_KEYS.imageLibrary)).toBe(false);

      const updater = vi.fn((current: string[]) => [...current, 'img-2']);
      const result = cache.patchIfFresh<string[]>(
        CATALOG_KEYS.imageLibrary,
        updater
      );

      expect(result).toBeUndefined();
      expect(updater).not.toHaveBeenCalled();
      expect(cache.hasFresh(CATALOG_KEYS.imageLibrary)).toBe(false);
      expect(cache.peek<string[]>(CATALOG_KEYS.imageLibrary)).toBeUndefined();
      expect(events).toEqual([
        { type: 'prime', key: CATALOG_KEYS.imageLibrary },
        { type: 'invalidate', key: CATALOG_KEYS.imageLibrary }
      ]);
    });
  });
});
