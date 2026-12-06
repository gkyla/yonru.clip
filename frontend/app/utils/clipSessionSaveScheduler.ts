import type { ClipSessionClient } from './clipSessionClient';
import type { ClipSessionAck, ClipSessionPatch } from '../types/clipper';

export type ClipSessionSaveDomain =
  'transcript' | 'style_settings' | 'timeline' | 'cover_config' | 'history';

export interface ClipSessionTarget {
  folderName: string;
  clipId: string;
}

export interface ClipSessionFlushResult {
  flushed: boolean;
  awaitedInFlight: boolean;
  domains: ClipSessionSaveDomain[];
  ack?: ClipSessionAck;
}

export interface ClipSessionSaveSource {
  getTarget: () => ClipSessionTarget | null;
  buildDomainPatch: (
    domains: ReadonlySet<ClipSessionSaveDomain>
  ) => ClipSessionPatch;
  isLocked?: () => boolean;
  hasDirtyPendingSource?: () => boolean;
  prepareFlush?: () => ReadonlyArray<ClipSessionSaveDomain> | undefined;
  onPendingStateChange?: (isPendingOrInFlight: boolean) => void;
  onBeforePatch?: (
    domains: ReadonlySet<ClipSessionSaveDomain>,
    target: ClipSessionTarget
  ) => void;
  onAfterPatch?: (
    domains: ReadonlySet<ClipSessionSaveDomain>,
    target: ClipSessionTarget,
    ok: boolean,
    error?: unknown
  ) => void;
}

export interface ClipSessionSaveSchedulerOptions {
  client: Pick<ClipSessionClient, 'patchSession'>;
  source: ClipSessionSaveSource;
  domainDelaysMs?: Partial<Record<ClipSessionSaveDomain, number>>;
}

export const DEFAULT_DOMAIN_DELAYS_MS: Record<ClipSessionSaveDomain, number> = {
  cover_config: 300,
  timeline: 400,
  style_settings: 800,
  transcript: 800,
  history: 1500
};

interface QueuedSaveJob {
  target: ClipSessionTarget;
  domains: Set<ClipSessionSaveDomain>;
  patch: ClipSessionPatch;
  throwOnError: boolean;
  failed?: boolean;
  error?: unknown;
  resolve: (ack?: ClipSessionAck) => void;
  reject: (err: unknown) => void;
  promise: Promise<ClipSessionAck | undefined>;
}

function sameTarget(
  a: ClipSessionTarget | null,
  b: ClipSessionTarget | null
): boolean {
  return (
    a !== null &&
    b !== null &&
    a.folderName === b.folderName &&
    a.clipId === b.clipId
  );
}

/**
 * Single-flight, debounced domain coalescing scheduler for clip session persistence.
 * Accumulates dirty domains (`transcript`, `style_settings`, `timeline`, `cover_config`,
 * `history`) per `(folderName, clipId)` behind one timer and guarantees at most one
 * in-flight `PUT /api/clip-session/{folder}/{clip}` request at any time.
 */
export class ClipSessionSaveScheduler {
  private readonly client: Pick<ClipSessionClient, 'patchSession'>;
  private readonly source: ClipSessionSaveSource;
  private readonly domainDelaysMs: Record<ClipSessionSaveDomain, number>;

  private dirtyDomains = new Set<ClipSessionSaveDomain>();
  private dirtyTarget: ClipSessionTarget | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private queuedJobs: QueuedSaveJob[] = [];
  private inFlightPromise: Promise<void> | null = null;
  private inFlightTarget: ClipSessionTarget | null = null;
  private inFlightJob: QueuedSaveJob | null = null;
  private hasLastDrainError = false;
  private lastDrainError: unknown = undefined;
  private flushRequestedWhileInFlight = false;
  private disposed = false;
  private lastNotifiedPending = false;

  constructor(options: ClipSessionSaveSchedulerOptions) {
    this.client = options.client;
    this.source = options.source;
    this.domainDelaysMs = {
      ...DEFAULT_DOMAIN_DELAYS_MS,
      ...(options.domainDelaysMs || {})
    };
  }

  /**
   * Marks a clip session domain as dirty and (re)arms the shared coalescing timer.
   * Returns false if disposed, saving is locked, or no active clip target exists.
   */
  public markDirty(
    domain: ClipSessionSaveDomain,
    options?: { delayMs?: number }
  ): boolean {
    if (this.disposed || this.source.isLocked?.()) {
      return false;
    }

    const currentTarget = this.normalizeTarget(this.source.getTarget());
    if (!currentTarget) {
      return false;
    }

    if (this.dirtyTarget && !sameTarget(this.dirtyTarget, currentTarget)) {
      this.clearDirtyState();
    }

    this.dirtyTarget = currentTarget;
    this.dirtyDomains.add(domain);
    this.flushRequestedWhileInFlight = false;

    const delayMs =
      options?.delayMs !== undefined
        ? Math.max(0, options.delayMs)
        : this.computeMinDelayMs();

    this.armDebounceTimer(delayMs);
    this.notifyPendingState();
    return true;
  }

  /**
   * Cancels the debounce timer and flushes all currently dirty domains in one
   * coalesced PUT request (or awaits any active in-flight drain).
   */
  public async flush(options?: {
    throwOnError?: boolean;
  }): Promise<ClipSessionAck | undefined> {
    if (this.disposed) {
      return undefined;
    }

    const throwOnError = Boolean(options?.throwOnError);
    const jobsToAwait: QueuedSaveJob[] = [];
    if (this.inFlightJob) {
      jobsToAwait.push(this.inFlightJob);
    }
    jobsToAwait.push(...this.queuedJobs);

    this.clearDebounceTimer();
    this.flushRequestedWhileInFlight = false;
    this.applyPreparedFlush();

    if (this.dirtyDomains.size > 0 && this.dirtyTarget !== null) {
      const newJob = this.enqueueDirtyJob(throwOnError);
      if (newJob) {
        jobsToAwait.push(newJob);
      }
    }

    if (jobsToAwait.length > 0) {
      const ack = await this.awaitSaveJobs(jobsToAwait, throwOnError);
      if (this.inFlightPromise) {
        await this.inFlightPromise;
        if (throwOnError && this.hasLastDrainError) {
          throw this.lastDrainError;
        }
      }
      this.notifyPendingState();
      return ack;
    }

    if (this.inFlightPromise) {
      await this.inFlightPromise;
      if (throwOnError && this.hasLastDrainError) {
        throw this.lastDrainError;
      }
      this.notifyPendingState();
      return undefined;
    }

    this.notifyPendingState();
    return undefined;
  }

  /**
   * Flushes any dirty or in-flight saves relevant to the outgoing or incoming
   * clip before switching, resolving immediately when clean.
   */
  public async flushBeforeSwitch(
    outgoingTarget: ClipSessionTarget | null,
    options?: {
      incomingTarget?: ClipSessionTarget | null;
      throwOnError?: boolean;
    }
  ): Promise<ClipSessionFlushResult> {
    if (this.disposed) {
      return { flushed: false, awaitedInFlight: false, domains: [] };
    }

    const outgoing = this.normalizeTarget(outgoingTarget);
    const incoming = this.normalizeTarget(options?.incomingTarget);

    const matchesRelevant = (t: ClipSessionTarget | null): boolean =>
      (outgoing !== null && sameTarget(t, outgoing)) ||
      (incoming !== null && sameTarget(t, incoming));

    const matchingJobs: QueuedSaveJob[] = [];
    if (this.inFlightJob && matchesRelevant(this.inFlightTarget)) {
      matchingJobs.push(this.inFlightJob);
    }
    for (const queued of this.queuedJobs) {
      if (matchesRelevant(queued.target)) {
        matchingJobs.push(queued);
      }
    }

    const throwOnError = Boolean(options?.throwOnError);

    if (outgoing) {
      this.applyPreparedFlush(outgoing);
      if (
        this.dirtyDomains.size > 0 &&
        sameTarget(this.dirtyTarget, outgoing)
      ) {
        const job = this.enqueueDirtyJob(throwOnError);
        if (job) {
          const ack = await this.awaitSaveJobs(
            [...matchingJobs, job],
            throwOnError
          );
          this.notifyPendingState();
          return {
            flushed: true,
            awaitedInFlight: matchingJobs.length > 0,
            domains: Array.from(job.domains),
            ack
          };
        }
      }
    }

    if (matchingJobs.length === 0) {
      this.notifyPendingState();
      return { flushed: false, awaitedInFlight: false, domains: [] };
    }

    await this.awaitSaveJobs(matchingJobs, throwOnError);
    this.notifyPendingState();
    return {
      flushed: false,
      awaitedInFlight: true,
      domains: []
    };
  }

  /**
   * Synchronously snapshots and enqueues dirty domains (plus any extra domains)
   * for the specified target while cancelling pending timers for the outgoing clip.
   */
  public flushDirtyTargetSync(
    target: ClipSessionTarget,
    extraDomains?: Iterable<ClipSessionSaveDomain>
  ): void {
    const resolvedTarget = this.normalizeTarget(target);
    if (!resolvedTarget) {
      this.cancelPending();
      return;
    }

    const domains = new Set<ClipSessionSaveDomain>();
    if (
      this.dirtyDomains.size > 0 &&
      sameTarget(this.dirtyTarget, resolvedTarget)
    ) {
      for (const domain of this.dirtyDomains) {
        domains.add(domain);
      }
    }

    if (extraDomains) {
      for (const domain of extraDomains) {
        domains.add(domain);
      }
    }

    if (domains.size === 0) {
      this.cancelPending();
      return;
    }

    const patch = this.source.buildDomainPatch(domains);
    this.cancelPending();
    void this.enqueueFrozenPatch(resolvedTarget, patch, domains);
  }

  /**
   * Immediately persists the specified domains (merging any already-dirty domains
   * for the same target) through the single-flight queue and cancels pending timers.
   */
  public saveNow(
    domains: Iterable<ClipSessionSaveDomain>,
    options?: {
      customPatch?: Partial<ClipSessionPatch>;
      targetOverride?: ClipSessionTarget;
      throwOnError?: boolean;
    }
  ): Promise<ClipSessionAck | undefined> {
    if (this.disposed) {
      return Promise.resolve(undefined);
    }

    const resolvedTarget = this.normalizeTarget(
      options?.targetOverride ?? this.source.getTarget()
    );
    if (!resolvedTarget) {
      return Promise.resolve(undefined);
    }

    const mergedDomains = new Set<ClipSessionSaveDomain>(domains);
    const matchesDirtyTarget =
      this.dirtyTarget !== null && sameTarget(this.dirtyTarget, resolvedTarget);

    if (matchesDirtyTarget) {
      this.clearDebounceTimer();
      this.flushRequestedWhileInFlight = false;
      for (const dirtyDomain of this.dirtyDomains) {
        mergedDomains.add(dirtyDomain);
      }
      this.dirtyDomains.clear();
      this.dirtyTarget = null;
    }

    const basePatch =
      mergedDomains.size > 0 ? this.source.buildDomainPatch(mergedDomains) : {};
    const finalPatch: ClipSessionPatch = options?.customPatch
      ? { ...basePatch, ...options.customPatch }
      : basePatch;

    if (Object.keys(finalPatch).length === 0) {
      this.notifyPendingState();
      return Promise.resolve(undefined);
    }

    const job = this.createJob(
      { ...resolvedTarget },
      mergedDomains,
      finalPatch,
      Boolean(options?.throwOnError)
    );
    this.queuedJobs.push(job);
    this.drainQueue();
    return job.promise;
  }

  /**
   * Enqueues a pre-snapshotted patch for a specific target (e.g. flushing an
   * outgoing clip synchronously during clip switching without mixing refs).
   */
  public enqueueFrozenPatch(
    target: ClipSessionTarget,
    patch: ClipSessionPatch,
    domains: Iterable<ClipSessionSaveDomain>,
    options?: { throwOnError?: boolean }
  ): Promise<ClipSessionAck | undefined> {
    if (
      this.disposed ||
      !target.folderName ||
      !target.clipId ||
      Object.keys(patch).length === 0
    ) {
      return Promise.resolve(undefined);
    }

    if (this.dirtyTarget && sameTarget(this.dirtyTarget, target)) {
      this.clearDirtyState();
    }

    const job = this.createJob(
      { ...target },
      new Set(domains),
      patch,
      Boolean(options?.throwOnError)
    );
    this.queuedJobs.push(job);
    this.drainQueue();
    return job.promise;
  }

  public hasPendingWork(): boolean {
    return (
      this.dirtyDomains.size > 0 ||
      this.hasUnlockedPendingSource() ||
      this.queuedJobs.length > 0 ||
      this.inFlightPromise !== null
    );
  }

  public hasDirtyDomains(target?: ClipSessionTarget | null): boolean {
    if (this.dirtyDomains.size > 0) {
      return target ? sameTarget(this.dirtyTarget, target) : true;
    }
    if (this.hasUnlockedPendingSource()) {
      return target ? sameTarget(this.source.getTarget(), target) : true;
    }
    return false;
  }

  private normalizeTarget(
    target?: ClipSessionTarget | null
  ): ClipSessionTarget | null {
    if (!target || !target.folderName || !target.clipId) {
      return null;
    }
    return {
      folderName: target.folderName,
      clipId: target.clipId
    };
  }

  private hasUnlockedPendingSource(): boolean {
    return (
      !this.source.isLocked?.() &&
      Boolean(this.source.hasDirtyPendingSource?.())
    );
  }

  private applyPreparedFlush(expectedTarget?: ClipSessionTarget | null): void {
    if (this.source.isLocked?.()) {
      return;
    }

    const activeTarget = this.normalizeTarget(this.source.getTarget());
    const expected = this.normalizeTarget(expectedTarget);
    if (expectedTarget && (!expected || !sameTarget(activeTarget, expected))) {
      return;
    }

    const target = expected ?? activeTarget;
    if (!target) {
      return;
    }

    if (this.dirtyTarget && !sameTarget(this.dirtyTarget, target)) {
      return;
    }

    const prepared = this.source.prepareFlush?.();
    if (!prepared || prepared.length === 0) {
      return;
    }

    this.dirtyTarget = target;
    for (const domain of prepared) {
      this.dirtyDomains.add(domain);
    }
  }

  public getDirtyTarget(): ClipSessionTarget | null {
    return this.dirtyTarget ? { ...this.dirtyTarget } : null;
  }

  public getDirtyDomains(): ReadonlySet<ClipSessionSaveDomain> {
    return new Set(this.dirtyDomains);
  }

  public cancelPending(): void {
    this.clearDirtyState();
    this.notifyPendingState();
  }

  public dispose(): void {
    this.disposed = true;
    this.cancelPending();
  }

  private computeMinDelayMs(): number {
    let minDelay = Number.POSITIVE_INFINITY;
    for (const domain of this.dirtyDomains) {
      const delay = this.domainDelaysMs[domain];
      if (delay < minDelay) {
        minDelay = delay;
      }
    }
    return Number.isFinite(minDelay) ? minDelay : 400;
  }

  private armDebounceTimer(delayMs: number): void {
    this.clearDebounceTimer();
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.onDebounceElapsed();
    }, delayMs);
  }

  private clearDebounceTimer(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private clearDirtyState(): void {
    this.clearDebounceTimer();
    this.dirtyDomains.clear();
    this.dirtyTarget = null;
    this.flushRequestedWhileInFlight = false;
  }

  private onDebounceElapsed(): void {
    if (this.disposed || this.dirtyDomains.size === 0 || !this.dirtyTarget) {
      this.notifyPendingState();
      return;
    }

    if (this.inFlightPromise !== null) {
      this.flushRequestedWhileInFlight = true;
      return;
    }

    if (!this.enqueueDirtyJob(false)) {
      this.notifyPendingState();
    }
  }

  private enqueueDirtyJob(throwOnError: boolean): QueuedSaveJob | null {
    this.clearDebounceTimer();
    this.flushRequestedWhileInFlight = false;
    const job = this.materializeDirtyJob(throwOnError);
    if (!job) {
      return null;
    }
    this.queuedJobs.push(job);
    this.drainQueue();
    return job;
  }

  private async awaitSaveJobs(
    jobs: ReadonlyArray<QueuedSaveJob>,
    throwOnError: boolean
  ): Promise<ClipSessionAck | undefined> {
    if (jobs.length === 0) {
      return undefined;
    }

    const promises = jobs.map(j => j.promise);
    if (throwOnError) {
      const results = await Promise.all(promises);
      for (const j of jobs) {
        if (j.failed) {
          throw j.error;
        }
      }
      return results[results.length - 1];
    }

    const settled = await Promise.allSettled(promises);
    const last = settled[settled.length - 1];
    return last?.status === 'fulfilled' ? last.value : undefined;
  }

  private materializeDirtyJob(throwOnError = false): QueuedSaveJob | null {
    if (this.dirtyDomains.size === 0 || !this.dirtyTarget) {
      return null;
    }

    const target = { ...this.dirtyTarget };
    const domains = new Set(this.dirtyDomains);
    this.dirtyDomains.clear();
    this.dirtyTarget = null;
    this.flushRequestedWhileInFlight = false;

    const patch = this.source.buildDomainPatch(domains);
    if (Object.keys(patch).length === 0) {
      return null;
    }

    return this.createJob(target, domains, patch, throwOnError);
  }

  private createJob(
    target: ClipSessionTarget,
    domains: Set<ClipSessionSaveDomain>,
    patch: ClipSessionPatch,
    throwOnError: boolean
  ): QueuedSaveJob {
    let resolveFn!: (ack?: ClipSessionAck) => void;
    let rejectFn!: (err: unknown) => void;
    const promise = new Promise<ClipSessionAck | undefined>(
      (resolve, reject) => {
        resolveFn = resolve;
        rejectFn = reject;
      }
    );

    return {
      target,
      domains,
      patch,
      throwOnError,
      resolve: resolveFn,
      reject: rejectFn,
      promise
    };
  }

  private drainQueue(): Promise<void> {
    if (this.inFlightPromise) {
      this.notifyPendingState();
      return this.inFlightPromise;
    }

    this.hasLastDrainError = false;
    this.lastDrainError = undefined;

    const run = async (): Promise<void> => {
      try {
        while (
          this.queuedJobs.length > 0 ||
          (this.flushRequestedWhileInFlight &&
            this.dirtyDomains.size > 0 &&
            this.dirtyTarget !== null)
        ) {
          const nextJob =
            this.queuedJobs.shift() ?? this.materializeDirtyJob(false);
          if (!nextJob) {
            continue;
          }
          await this.executeJob(nextJob);
        }
      } finally {
        this.inFlightPromise = null;
        this.notifyPendingState();
      }
    };

    this.inFlightPromise = run();
    this.notifyPendingState();
    return this.inFlightPromise;
  }

  private async executeJob(job: QueuedSaveJob): Promise<void> {
    this.inFlightJob = job;
    this.inFlightTarget = { ...job.target };
    try {
      this.source.onBeforePatch?.(job.domains, job.target);
      const ack = await this.client.patchSession(
        job.target.folderName,
        job.target.clipId,
        job.patch
      );
      this.hasLastDrainError = false;
      this.lastDrainError = undefined;
      job.failed = false;
      job.error = undefined;
      this.source.onAfterPatch?.(job.domains, job.target, true);
      job.resolve(ack);
    } catch (error) {
      job.failed = true;
      job.error = error;
      this.hasLastDrainError = true;
      this.lastDrainError = error;
      this.source.onAfterPatch?.(job.domains, job.target, false, error);
      if (job.throwOnError) {
        job.reject(error);
      } else {
        job.resolve(undefined);
      }
    } finally {
      if (this.inFlightJob === job) {
        this.inFlightJob = null;
        this.inFlightTarget = null;
      }
    }
  }

  private notifyPendingState(): void {
    const isPending = this.hasPendingWork();
    if (isPending !== this.lastNotifiedPending) {
      this.lastNotifiedPending = isPending;
      this.source.onPendingStateChange?.(isPending);
    }
  }
}
