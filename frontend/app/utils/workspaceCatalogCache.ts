/**
 * Shared key constants for workspace catalog cache entries and prefix groups.
 */
export const CATALOG_KEYS = {
  readyClips: 'readyClips',
  audioLibrary: 'audioLibrary',
  imageLibrary: 'imageLibrary',
  prompts: 'prompts',
  systemHealth: 'systemHealth',
  cachedVideosPrefix: 'cachedVideos:',
  savedHooksPrefix: 'savedHooks:',
  streamInfoPrefix: 'streamInfo:'
} as const;

/**
 * Default time-to-live durations (in milliseconds) per catalog resource.
 */
export const CATALOG_TTLS = {
  readyClips: 30_000,
  cachedVideos: 30_000,
  audioLibrary: 60_000,
  imageLibrary: 60_000,
  prompts: 60_000,
  savedHooks: 30_000,
  systemHealth: 30_000,
  streamInfo: 120_000
} as const;

const DEFAULT_TTL_MS = 30_000;

/**
 * Parameters used to build a deterministic cache key for a cached-videos query.
 */
export interface CachedVideosCacheKeyParams {
  page: number;
  limit: number;
  sortBy: string;
  order: string;
  search?: string;
}

/**
 * Canonical payload shape stored under `cachedVideos:*` cache keys.
 */
export interface CachedVideosCachePayload<TVideo = unknown> {
  videos: TVideo[];
  total: number;
  hasMore: boolean;
}

/**
 * Builds a normalized cache key for a paginated/filtered cached-videos query.
 */
export function buildCachedVideosCacheKey({
  page,
  limit,
  sortBy,
  order,
  search
}: CachedVideosCacheKeyParams): string {
  return `${CATALOG_KEYS.cachedVideosPrefix}p=${page}&l=${limit}&s=${sortBy}&o=${order}&q=${encodeURIComponent((search ?? '').trim())}`;
}

/**
 * Builds a cache key for saved hooks scoped to a specific project folder.
 */
export function buildSavedHooksCacheKey(folder: string): string {
  return `${CATALOG_KEYS.savedHooksPrefix}${folder}`;
}

/**
 * Builds a cache key for streamed hook preview metadata scoped to a YouTube video ID.
 */
export function buildStreamInfoCacheKey(videoId: string): string {
  return `${CATALOG_KEYS.streamInfoPrefix}${videoId.trim()}`;
}

/**
 * Discriminator for mutations and lifecycle events emitted by WorkspaceCatalogCache.
 */
export type CatalogChangeEventType = 'prime' | 'patch' | 'invalidate' | 'reset';

/**
 * Event payload delivered to WorkspaceCatalogCache subscribers.
 */
export interface CatalogChangeEvent {
  type: CatalogChangeEventType;
  key: string;
}

/**
 * Callback invoked when a matching catalog entry or prefix changes.
 */
export type CatalogChangeListener = (event: CatalogChangeEvent) => void;

/**
 * Configuration options for WorkspaceCatalogCache.
 */
export interface WorkspaceCatalogCacheOptions {
  now?: () => number;
  defaultTtlMs?: number;
}

/**
 * Per-call options for WorkspaceCatalogCache.load and loadWithMeta.
 */
export interface WorkspaceCatalogLoadOptions {
  ttlMs?: number;
  force?: boolean;
}

/**
 * Result returned by WorkspaceCatalogCache.loadWithMeta, indicating whether the
 * returned value came from a fenced/stale in-flight fetch.
 */
export interface WorkspaceCatalogLoadResult<T> {
  value: T;
  stale: boolean;
}

/**
 * Options for WorkspaceCatalogCache.reset.
 */
export interface WorkspaceCatalogResetOptions {
  clearSubscribers?: boolean;
}

interface CacheEntry {
  value: unknown;
  fetchedAt: number;
  ttlMs: number | undefined;
}

interface InFlightEntry {
  metaPromise: Promise<WorkspaceCatalogLoadResult<unknown>>;
  valuePromise: Promise<unknown>;
}

interface SubscriberRecord {
  pattern: string;
  listener: CatalogChangeListener;
  active: boolean;
}

function doesSubscriptionMatch(pattern: string, eventKey: string): boolean {
  if (!pattern || !eventKey) {
    return false;
  }
  if (pattern === eventKey) {
    return true;
  }
  if (pattern.endsWith(':') && eventKey.startsWith(pattern)) {
    return true;
  }
  if (eventKey.endsWith(':') && pattern.startsWith(eventKey)) {
    return true;
  }
  return false;
}

/**
 * Pure TypeScript TTL cache with single-flight request deduplication,
 * mutation-version fencing against stale in-flight fetches, and prefix-aware
 * invalidation/subscription notifications.
 */
export class WorkspaceCatalogCache {
  private readonly now: () => number;
  private readonly defaultTtlMs: number;
  private readonly entries = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, InFlightEntry>();
  private readonly versions = new Map<string, number>();
  private readonly subscribers = new Set<SubscriberRecord>();
  private resetGeneration = 0;

  constructor(options?: WorkspaceCatalogCacheOptions) {
    this.now = options?.now ?? (() => Date.now());
    this.defaultTtlMs = options?.defaultTtlMs ?? DEFAULT_TTL_MS;
  }

  /**
   * Loads a catalog value by key, returning a fresh cached entry or deduplicating
   * concurrent non-forced requests into a single in-flight fetch. Caller AbortSignals
   * are intentionally not shared across deduplicated callers.
   */
  load<T>(
    key: string,
    fetcher: () => Promise<T>,
    options?: WorkspaceCatalogLoadOptions
  ): Promise<T> {
    const outcome = this.resolveEntryOrStartFlight(key, fetcher, options);
    if (outcome.kind === 'hit') {
      return Promise.resolve(outcome.value);
    }
    return outcome.valuePromise;
  }

  /**
   * Loads a catalog value by key together with a `stale` flag indicating whether
   * an in-flight fetch was fenced out by a concurrent invalidation, mutation, force
   * reload, or reset before settlement.
   */
  loadWithMeta<T>(
    key: string,
    fetcher: () => Promise<T>,
    options?: WorkspaceCatalogLoadOptions
  ): Promise<WorkspaceCatalogLoadResult<T>> {
    const outcome = this.resolveEntryOrStartFlight(key, fetcher, options);
    if (outcome.kind === 'hit') {
      return Promise.resolve({ value: outcome.value, stale: false });
    }
    return outcome.metaPromise;
  }

  /**
   * Returns the cached value for `key` if present and still fresh, or `undefined`.
   */
  peek<T>(key: string, ttlMs?: number): T | undefined {
    const entry = this.entries.get(key);
    if (!entry || !this.isEntryFresh(entry, ttlMs)) {
      return undefined;
    }
    return entry.value as T;
  }

  /**
   * Returns `true` when `key` has a cached entry within its freshness TTL.
   */
  hasFresh(key: string, ttlMs?: number): boolean {
    const entry = this.entries.get(key);
    if (!entry) {
      return false;
    }
    return this.isEntryFresh(entry, ttlMs);
  }

  /**
   * Stores a known value directly in the cache, fences out any earlier in-flight
   * fetch for `key`, and notifies matching subscribers with a `prime` event.
   */
  prime<T>(key: string, value: T, ttlMs?: number): T {
    this.bumpVersion(key);
    this.inFlight.delete(key);
    this.entries.set(key, {
      value,
      fetchedAt: this.now(),
      ttlMs
    });
    this.notifySubscribers({ type: 'prime', key });
    return value;
  }

  /**
   * Transforms an existing cached entry (or `undefined` when absent) synchronously,
   * fences out any earlier in-flight fetch for `key`, stores the updated value,
   * and notifies matching subscribers with a `patch` event.
   */
  patch<T>(
    key: string,
    updater: (current: T | undefined) => T,
    ttlMs?: number
  ): T {
    const existing = this.entries.get(key);
    const current = existing !== undefined ? (existing.value as T) : undefined;
    const next = updater(current);
    return this.writePatchedEntry(key, next, ttlMs ?? existing?.ttlMs);
  }

  /**
   * Transforms an existing fresh cached entry synchronously and notifies matching
   * subscribers with a `patch` event. If the entry is missing or expired,
   * invalidates `key` (fencing any active in-flight fetch) and returns `undefined`
   * without storing a partial value.
   */
  patchIfFresh<T>(
    key: string,
    updater: (current: T) => T,
    ttlMs?: number
  ): T | undefined {
    const existing = this.entries.get(key);
    if (!existing || !this.isEntryFresh(existing, ttlMs)) {
      this.invalidate(key);
      return undefined;
    }
    const next = updater(existing.value as T);
    return this.writePatchedEntry(key, next, ttlMs ?? existing.ttlMs);
  }

  /**
   * Invalidates an exact key or all keys sharing a `:`-terminated prefix across
   * cached entries, in-flight requests, and version counters, then notifies
   * subscribers whose pattern matches `keyOrPrefix`.
   */
  invalidate(keyOrPrefix: string): void {
    if (keyOrPrefix.endsWith(':')) {
      const matchedKeys = new Set<string>();
      for (const key of this.entries.keys()) {
        if (key.startsWith(keyOrPrefix)) {
          matchedKeys.add(key);
        }
      }
      for (const key of this.inFlight.keys()) {
        if (key.startsWith(keyOrPrefix)) {
          matchedKeys.add(key);
        }
      }
      for (const key of this.versions.keys()) {
        if (key.startsWith(keyOrPrefix)) {
          matchedKeys.add(key);
        }
      }
      for (const key of matchedKeys) {
        this.entries.delete(key);
        this.inFlight.delete(key);
        this.bumpVersion(key);
      }
    } else {
      this.entries.delete(keyOrPrefix);
      this.inFlight.delete(keyOrPrefix);
      this.bumpVersion(keyOrPrefix);
    }

    this.notifySubscribers({ type: 'invalidate', key: keyOrPrefix });
  }

  /**
   * Subscribes to cache mutations and invalidations matching `keyOrPrefix`, plus
   * cache resets. Returns an idempotent unsubscribe callback.
   */
  subscribe(keyOrPrefix: string, listener: CatalogChangeListener): () => void {
    const record: SubscriberRecord = {
      pattern: keyOrPrefix,
      listener,
      active: true
    };
    this.subscribers.add(record);

    return () => {
      if (!record.active) {
        return;
      }
      record.active = false;
      this.subscribers.delete(record);
    };
  }

  /**
   * Clears all cached entries, in-flight promises, and version counters, and
   * advances the reset generation. By default, active subscribers stay attached
   * and receive `{ type: 'reset', key: '' }`.
   */
  reset(options?: WorkspaceCatalogResetOptions): void {
    this.entries.clear();
    this.inFlight.clear();
    this.versions.clear();
    this.resetGeneration += 1;

    if (options?.clearSubscribers === true) {
      for (const subscriber of this.subscribers) {
        subscriber.active = false;
      }
      this.subscribers.clear();
      return;
    }

    this.notifySubscribers({ type: 'reset', key: '' });
  }

  private resolveEntryOrStartFlight<T>(
    key: string,
    fetcher: () => Promise<T>,
    options?: WorkspaceCatalogLoadOptions
  ):
    | { kind: 'hit'; value: T }
    | {
        kind: 'flight';
        metaPromise: Promise<WorkspaceCatalogLoadResult<T>>;
        valuePromise: Promise<T>;
      } {
    const force = options?.force === true;
    if (!force) {
      const existing = this.entries.get(key);
      if (existing && this.isEntryFresh(existing, options?.ttlMs)) {
        return { kind: 'hit', value: existing.value as T };
      }

      const activeFlight = this.inFlight.get(key);
      if (activeFlight) {
        return {
          kind: 'flight',
          metaPromise: activeFlight.metaPromise as Promise<
            WorkspaceCatalogLoadResult<T>
          >,
          valuePromise: activeFlight.valuePromise as Promise<T>
        };
      }
    } else {
      this.bumpVersion(key);
      this.inFlight.delete(key);
    }

    return { kind: 'flight', ...this.startFlight(key, fetcher, options) };
  }

  private startFlight<T>(
    key: string,
    fetcher: () => Promise<T>,
    options?: WorkspaceCatalogLoadOptions
  ): {
    metaPromise: Promise<WorkspaceCatalogLoadResult<T>>;
    valuePromise: Promise<T>;
  } {
    const startedVersion = this.getVersion(key);
    const startedResetGen = this.resetGeneration;

    let fetchPromise: Promise<T>;
    try {
      fetchPromise = Promise.resolve(fetcher());
    } catch (error) {
      const rejected = Promise.reject(error);
      return {
        metaPromise: rejected,
        valuePromise: rejected
      };
    }

    let settled = false;
    const metaPromise: Promise<WorkspaceCatalogLoadResult<T>> =
      fetchPromise.then(
        value => {
          settled = true;
          if (this.inFlight.get(key)?.metaPromise === metaPromise) {
            this.inFlight.delete(key);
          }

          if (
            this.getVersion(key) !== startedVersion ||
            this.resetGeneration !== startedResetGen
          ) {
            const newerEntry = this.entries.get(key);
            return {
              value: (newerEntry !== undefined ? newerEntry.value : value) as T,
              stale: true
            };
          }

          this.entries.set(key, {
            value,
            fetchedAt: this.now(),
            ttlMs: options?.ttlMs
          });
          return { value, stale: false };
        },
        error => {
          settled = true;
          if (this.inFlight.get(key)?.metaPromise === metaPromise) {
            this.inFlight.delete(key);
          }
          throw error;
        }
      );

    const valuePromise = metaPromise.then(res => res.value);
    // Attach a noop rejection observer to valuePromise so callers awaiting only
    // metaPromise do not trigger unhandledRejection if the flight rejects.
    valuePromise.catch(() => {});

    if (!settled) {
      this.inFlight.set(key, { metaPromise, valuePromise });
    }

    return { metaPromise, valuePromise };
  }

  private writePatchedEntry<T>(
    key: string,
    next: T,
    ttlMs: number | undefined
  ): T {
    this.bumpVersion(key);
    this.inFlight.delete(key);
    this.entries.set(key, {
      value: next,
      fetchedAt: this.now(),
      ttlMs
    });
    this.notifySubscribers({ type: 'patch', key });
    return next;
  }

  private getVersion(key: string): number {
    return this.versions.get(key) ?? 0;
  }

  private bumpVersion(key: string): number {
    const next = this.getVersion(key) + 1;
    this.versions.set(key, next);
    return next;
  }

  private isEntryFresh(entry: CacheEntry, ttlMs?: number): boolean {
    const effectiveTtlMs = ttlMs ?? entry.ttlMs ?? this.defaultTtlMs;
    return this.now() - entry.fetchedAt < effectiveTtlMs;
  }

  private notifySubscribers(event: CatalogChangeEvent): void {
    const snapshot = Array.from(this.subscribers);
    for (const subscriber of snapshot) {
      if (!subscriber.active) {
        continue;
      }
      if (
        event.type === 'reset' ||
        doesSubscriptionMatch(subscriber.pattern, event.key)
      ) {
        subscriber.listener(event);
      }
    }
  }
}

const RESETTERS_SYMBOL = Symbol.for('yonru.workspaceCatalogCache.resetters');

interface GlobalWithCatalogResetters {
  [RESETTERS_SYMBOL]?: Set<() => void>;
}

function getGlobalResetters(): Set<() => void> {
  const globalRegistry = globalThis as GlobalWithCatalogResetters;
  let resetters = globalRegistry[RESETTERS_SYMBOL];
  if (!resetters) {
    resetters = new Set<() => void>();
    globalRegistry[RESETTERS_SYMBOL] = resetters;
  }
  return resetters;
}

let sharedWorkspaceCatalogCache: WorkspaceCatalogCache | null = null;

const resetOwnWorkspaceCatalogCache = (): void => {
  sharedWorkspaceCatalogCache?.reset();
};

/**
 * Returns the shared singleton WorkspaceCatalogCache instance.
 */
export function getWorkspaceCatalogCache(): WorkspaceCatalogCache {
  if (!sharedWorkspaceCatalogCache) {
    sharedWorkspaceCatalogCache = new WorkspaceCatalogCache();
    getGlobalResetters().add(resetOwnWorkspaceCatalogCache);
  }
  return sharedWorkspaceCatalogCache;
}

/**
 * Resets all live singleton WorkspaceCatalogCache instances (including across
 * Vitest `vi.resetModules()` / Nuxt test environment boundaries) without
 * detaching existing subscribers.
 */
export function resetWorkspaceCatalogCache(): void {
  const resetters = getGlobalResetters();
  if (resetters.size === 0) {
    sharedWorkspaceCatalogCache?.reset();
    return;
  }
  for (const reset of Array.from(resetters)) {
    reset();
  }
}
