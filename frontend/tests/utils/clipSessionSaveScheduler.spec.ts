import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  ClipSessionSaveScheduler,
  DEFAULT_DOMAIN_DELAYS_MS,
  type ClipSessionSaveDomain,
  type ClipSessionTarget
} from '../../app/utils/clipSessionSaveScheduler';
import type { ClipSessionPatch } from '../../app/types/clipper';

function deferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('ClipSessionSaveScheduler', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('coalesces rapid multi-domain edits into a single PUT /api/clip-session payload', async () => {
    let target: ClipSessionTarget | null = {
      folderName: 'folder-1',
      clipId: 'clip-1'
    };
    const pendingStates: boolean[] = [];
    const patchSession = vi.fn().mockResolvedValue({
      status: 'ok',
      folder_name: 'folder-1',
      clip_id: 'clip-1'
    });

    const scheduler = new ClipSessionSaveScheduler({
      client: { patchSession },
      source: {
        getTarget: () => target,
        onPendingStateChange: p => pendingStates.push(p),
        buildDomainPatch: domains => {
          const patch: ClipSessionPatch = {};
          if (domains.has('transcript')) {
            patch.transcript = [{ start: 0, duration: 2, text: 'edited' }];
          }
          if (domains.has('style_settings')) {
            patch.style_settings = { font: 'Outfit', fontSize: 55 };
          }
          if (domains.has('timeline')) {
            patch.timeline = [
              { id: 'text', name: 'Text 1', type: 'text', items: [] }
            ];
          }
          if (domains.has('cover_config')) {
            patch.cover_config = { enabled: true, duration: 1.5, xOffset: 60 };
          }
          if (domains.has('history')) {
            patch.history = { undo_stack: [], redo_stack: [] };
          }
          return patch;
        }
      }
    });

    scheduler.markDirty('style_settings');
    await vi.advanceTimersByTimeAsync(100);
    scheduler.markDirty('timeline');
    await vi.advanceTimersByTimeAsync(100);
    scheduler.markDirty('cover_config'); // shortest delay: 300ms
    scheduler.markDirty('transcript');
    scheduler.markDirty('history');

    expect(scheduler.hasPendingWork()).toBe(true);
    expect(patchSession).not.toHaveBeenCalled();

    // Advance just past shortest dirty domain delay (300ms)
    await vi.advanceTimersByTimeAsync(DEFAULT_DOMAIN_DELAYS_MS.cover_config);

    expect(patchSession).toHaveBeenCalledTimes(1);
    expect(patchSession).toHaveBeenCalledWith('folder-1', 'clip-1', {
      transcript: [{ start: 0, duration: 2, text: 'edited' }],
      style_settings: { font: 'Outfit', fontSize: 55 },
      timeline: [{ id: 'text', name: 'Text 1', type: 'text', items: [] }],
      cover_config: { enabled: true, duration: 1.5, xOffset: 60 },
      history: { undo_stack: [], redo_stack: [] }
    });

    // Advancing longer timers must not emit any trailing PUTs
    await vi.advanceTimersByTimeAsync(2000);
    expect(patchSession).toHaveBeenCalledTimes(1);
    expect(scheduler.hasPendingWork()).toBe(false);
    expect(pendingStates[0]).toBe(true);
    expect(pendingStates[pendingStates.length - 1]).toBe(false);

    target = null;
    scheduler.dispose();
  });

  it('enforces strict single-flight serialization and coalesces mid-flight edits into one follow-up PUT', async () => {
    const firstDeferred = deferred<{
      status: string;
      folder_name: string;
      clip_id: string;
    }>();
    const secondDeferred = deferred<{
      status: string;
      folder_name: string;
      clip_id: string;
    }>();

    let concurrent = 0;
    let maxConcurrent = 0;
    let callCount = 0;

    const patchSession = vi.fn().mockImplementation(async () => {
      concurrent++;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      callCount++;
      try {
        if (callCount === 1) {
          return await firstDeferred.promise;
        }
        return await secondDeferred.promise;
      } finally {
        concurrent--;
      }
    });

    let fontSize = 40;
    const scheduler = new ClipSessionSaveScheduler({
      client: { patchSession },
      source: {
        getTarget: () => ({ folderName: 'f1', clipId: 'c1' }),
        buildDomainPatch: domains => ({
          ...(domains.has('style_settings')
            ? { style_settings: { fontSize } }
            : {}),
          ...(domains.has('timeline')
            ? {
                timeline: [
                  { id: 't1', name: 'Text 1', type: 'text', items: [] }
                ]
              }
            : {})
        })
      }
    });

    // Trigger PUT #1
    const firstSave = scheduler.saveNow(['style_settings']);
    expect(patchSession).toHaveBeenCalledTimes(1);
    expect(scheduler.hasPendingWork()).toBe(true);

    // 20 rapid edits arriving while PUT #1 is still in flight
    for (let i = 1; i <= 20; i++) {
      fontSize = 40 + i;
      scheduler.markDirty(i % 2 === 0 ? 'timeline' : 'style_settings');
      await vi.advanceTimersByTimeAsync(50);
    }

    // Advance past debounce while PUT #1 is STILL in flight — must NOT launch concurrent PUT #2
    await vi.advanceTimersByTimeAsync(1000);
    expect(patchSession).toHaveBeenCalledTimes(1);
    expect(maxConcurrent).toBe(1);

    // Finish PUT #1 -> follow-up PUT #2 starts automatically once with latest state
    firstDeferred.resolve({ status: 'ok', folder_name: 'f1', clip_id: 'c1' });
    await firstSave;
    await Promise.resolve();

    expect(patchSession).toHaveBeenCalledTimes(2);
    expect(patchSession).toHaveBeenNthCalledWith(2, 'f1', 'c1', {
      style_settings: { fontSize: 60 },
      timeline: [{ id: 't1', name: 'Text 1', type: 'text', items: [] }]
    });

    secondDeferred.resolve({ status: 'ok', folder_name: 'f1', clip_id: 'c1' });
    await vi.advanceTimersByTimeAsync(2000);

    expect(patchSession).toHaveBeenCalledTimes(2);
    expect(maxConcurrent).toBe(1);
    expect(scheduler.hasPendingWork()).toBe(false);
    scheduler.dispose();
  });

  it('ignores markDirty when isLocked is true or target is missing', async () => {
    let locked = true;
    let target: ClipSessionTarget | null = { folderName: 'f', clipId: 'c' };
    const patchSession = vi.fn().mockResolvedValue({ status: 'ok' });

    const scheduler = new ClipSessionSaveScheduler({
      client: { patchSession },
      source: {
        getTarget: () => target,
        isLocked: () => locked,
        buildDomainPatch: () => ({ style_settings: { font: 'Inter' } })
      }
    });

    expect(scheduler.markDirty('style_settings')).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(patchSession).not.toHaveBeenCalled();

    locked = false;
    target = null;
    expect(scheduler.markDirty('style_settings')).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(patchSession).not.toHaveBeenCalled();
    scheduler.dispose();
  });

  it('cancels pending debounce timers on flush() and saveNow() without double PUTs', async () => {
    const patchSession = vi.fn().mockResolvedValue({ status: 'ok' });
    let currentFont = 'Montserrat';

    const scheduler = new ClipSessionSaveScheduler({
      client: { patchSession },
      source: {
        getTarget: () => ({ folderName: 'f', clipId: 'c' }),
        buildDomainPatch: domains => ({
          ...(domains.has('style_settings')
            ? { style_settings: { font: currentFont } }
            : {}),
          ...(domains.has('transcript')
            ? { transcript: [{ start: 0, duration: 1, text: 'hello' }] }
            : {})
        })
      }
    });

    currentFont = 'Outfit';
    scheduler.markDirty('style_settings');
    await scheduler.flush();
    expect(patchSession).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(2000);
    expect(patchSession).toHaveBeenCalledTimes(1);

    // Dirty style + immediate saveNow(['transcript']) merges dirty domain & cancels timer
    patchSession.mockClear();
    currentFont = 'Inter';
    scheduler.markDirty('style_settings');
    await scheduler.saveNow(['transcript']);

    expect(patchSession).toHaveBeenCalledTimes(1);
    expect(patchSession).toHaveBeenCalledWith('f', 'c', {
      transcript: [{ start: 0, duration: 1, text: 'hello' }],
      style_settings: { font: 'Inter' }
    });

    await vi.advanceTimersByTimeAsync(2000);
    expect(patchSession).toHaveBeenCalledTimes(1);
    scheduler.dispose();
  });

  it('flushes frozen patch to outgoing target via enqueueFrozenPatch and clears stale timers', async () => {
    let activeTarget: ClipSessionTarget | null = {
      folderName: 'old-folder',
      clipId: 'old-clip'
    };
    const patchSession = vi.fn().mockResolvedValue({ status: 'ok' });

    const scheduler = new ClipSessionSaveScheduler({
      client: { patchSession },
      source: {
        getTarget: () => activeTarget,
        buildDomainPatch: () => ({ style_settings: { font: 'ShouldNotLeak' } })
      }
    });

    scheduler.markDirty('style_settings');
    expect(
      scheduler.hasDirtyDomains({
        folderName: 'old-folder',
        clipId: 'old-clip'
      })
    ).toBe(true);

    // Switch target & enqueue frozen snapshot for outgoing clip
    activeTarget = { folderName: 'new-folder', clipId: 'new-clip' };
    await scheduler.enqueueFrozenPatch(
      { folderName: 'old-folder', clipId: 'old-clip' },
      {
        style_settings: { font: 'OldClipFont' },
        history: { undo_stack: [], redo_stack: [] }
      },
      ['style_settings', 'history']
    );

    expect(patchSession).toHaveBeenCalledTimes(1);
    expect(patchSession).toHaveBeenCalledWith('old-folder', 'old-clip', {
      style_settings: { font: 'OldClipFont' },
      history: { undo_stack: [], redo_stack: [] }
    });

    // Advancing timers must not flush anything against new-folder/new-clip
    await vi.advanceTimersByTimeAsync(3000);
    expect(patchSession).toHaveBeenCalledTimes(1);
    expect(scheduler.hasPendingWork()).toBe(false);
    scheduler.dispose();
  });

  it('recovers cleanly from failed background PUTs and rejects when throwOnError is true', async () => {
    const afterEvents: Array<{
      domains: ClipSessionSaveDomain[];
      ok: boolean;
    }> = [];
    const patchSession = vi
      .fn()
      .mockRejectedValueOnce(new Error('Disk temporarily busy'))
      .mockRejectedValueOnce(new Error('Explicit failure'))
      .mockResolvedValue({ status: 'ok' });

    const scheduler = new ClipSessionSaveScheduler({
      client: { patchSession },
      source: {
        getTarget: () => ({ folderName: 'f', clipId: 'c' }),
        buildDomainPatch: () => ({ timeline: [] }),
        onAfterPatch: (domains, _target, ok) => {
          afterEvents.push({ domains: Array.from(domains), ok });
        }
      }
    });

    // Background debounced failure should not reject or stall queue
    scheduler.markDirty('timeline');
    await vi.advanceTimersByTimeAsync(DEFAULT_DOMAIN_DELAYS_MS.timeline);
    expect(afterEvents[0]).toEqual({ domains: ['timeline'], ok: false });
    expect(scheduler.hasPendingWork()).toBe(false);

    // Explicit throwOnError: true rejects caller promise
    await expect(
      scheduler.saveNow(['timeline'], { throwOnError: true })
    ).rejects.toThrow('Explicit failure');

    // Subsequent save succeeds
    await expect(
      scheduler.saveNow(['timeline'], { throwOnError: true })
    ).resolves.toEqual({ status: 'ok' });
    expect(scheduler.hasPendingWork()).toBe(false);
    scheduler.dispose();
  });

  it('flushBeforeSwitch resolves in 0ms with 0 PUTs when clean and flushes only dirty domains when dirty', async () => {
    const patchSession = vi.fn().mockResolvedValue({
      status: 'ok',
      folder_name: 'f1',
      clip_id: 'c1'
    });
    const scheduler = new ClipSessionSaveScheduler({
      client: { patchSession },
      source: {
        getTarget: () => ({ folderName: 'f1', clipId: 'c1' }),
        buildDomainPatch: domains => ({
          ...(domains.has('style_settings')
            ? { style_settings: { font: 'Outfit' } }
            : {}),
          ...(domains.has('timeline')
            ? {
                timeline: [
                  { id: 't1', name: 'Text 1', type: 'text', items: [] }
                ]
              }
            : {})
        })
      }
    });

    const cleanRes = await scheduler.flushBeforeSwitch(
      { folderName: 'f1', clipId: 'c1' },
      { incomingTarget: { folderName: 'f1', clipId: 'c2' } }
    );
    expect(cleanRes).toEqual({
      flushed: false,
      awaitedInFlight: false,
      domains: []
    });
    expect(patchSession).not.toHaveBeenCalled();

    scheduler.markDirty('style_settings');
    scheduler.markDirty('timeline');
    const dirtyRes = await scheduler.flushBeforeSwitch(
      { folderName: 'f1', clipId: 'c1' },
      { incomingTarget: { folderName: 'f1', clipId: 'c2' } }
    );
    expect(dirtyRes).toEqual({
      flushed: true,
      awaitedInFlight: false,
      domains: ['style_settings', 'timeline'],
      ack: { status: 'ok', folder_name: 'f1', clip_id: 'c1' }
    });
    expect(patchSession).toHaveBeenCalledTimes(1);
    expect(patchSession).toHaveBeenCalledWith('f1', 'c1', {
      style_settings: { font: 'Outfit' },
      timeline: [{ id: 't1', name: 'Text 1', type: 'text', items: [] }]
    });

    await vi.advanceTimersByTimeAsync(3000);
    expect(patchSession).toHaveBeenCalledTimes(1);
    scheduler.dispose();
  });

  it('commits dirty pending source via prepareFlush during flushBeforeSwitch and respects isLocked', async () => {
    let locked = false;
    let dirtyGesture = true;
    const target: ClipSessionTarget = { folderName: 'f1', clipId: 'c1' };
    const patchSession = vi.fn().mockResolvedValue({
      status: 'ok',
      folder_name: 'f1',
      clip_id: 'c1'
    });
    const prepareFlush = vi.fn(
      (): ReadonlyArray<ClipSessionSaveDomain> | undefined => {
        if (!dirtyGesture) return undefined;
        dirtyGesture = false;
        return ['timeline'];
      }
    );

    const scheduler = new ClipSessionSaveScheduler({
      client: { patchSession },
      source: {
        getTarget: () => target,
        isLocked: () => locked,
        hasDirtyPendingSource: () => dirtyGesture,
        prepareFlush,
        buildDomainPatch: domains => ({
          ...(domains.has('timeline')
            ? {
                timeline: [
                  { id: 'text', name: 'Text 1', type: 'text', items: [] }
                ]
              }
            : {})
        })
      }
    });

    locked = true;
    expect(scheduler.hasPendingWork()).toBe(false);
    expect(scheduler.hasDirtyDomains(target)).toBe(false);
    const lockedRes = await scheduler.flushBeforeSwitch(target);
    expect(lockedRes.flushed).toBe(false);
    expect(prepareFlush).not.toHaveBeenCalled();

    locked = false;
    expect(scheduler.hasPendingWork()).toBe(true);
    expect(scheduler.hasDirtyDomains(target)).toBe(true);
    expect(
      scheduler.hasDirtyDomains({ folderName: 'f1', clipId: 'other' })
    ).toBe(false);

    const res = await scheduler.flushBeforeSwitch(target);
    expect(prepareFlush).toHaveBeenCalledTimes(1);
    expect(res).toEqual({
      flushed: true,
      awaitedInFlight: false,
      domains: ['timeline'],
      ack: { status: 'ok', folder_name: 'f1', clip_id: 'c1' }
    });
    expect(patchSession).toHaveBeenCalledTimes(1);
    expect(patchSession).toHaveBeenCalledWith('f1', 'c1', {
      timeline: [{ id: 'text', name: 'Text 1', type: 'text', items: [] }]
    });
    expect(scheduler.hasPendingWork()).toBe(false);
    scheduler.dispose();
  });

  it('flushBeforeSwitch awaits matching outgoing/incoming in-flight and queued jobs without blocking on unrelated target C', async () => {
    const jobCDeferred = deferred<{
      status: string;
      folder_name: string;
      clip_id: string;
    }>();
    const jobADeferred = deferred<{
      status: string;
      folder_name: string;
      clip_id: string;
    }>();
    let activeTarget: ClipSessionTarget = { folderName: 'f1', clipId: 'c3' };

    const patchSession = vi
      .fn()
      .mockImplementation((_f: string, clip: string) => {
        if (clip === 'c3') return jobCDeferred.promise;
        if (clip === 'c1') return jobADeferred.promise;
        return Promise.resolve({
          status: 'ok',
          folder_name: 'f1',
          clip_id: clip
        });
      });

    const scheduler = new ClipSessionSaveScheduler({
      client: { patchSession },
      source: {
        getTarget: () => activeTarget,
        buildDomainPatch: domains => ({
          ...(domains.has('transcript')
            ? { transcript: [{ start: 0, duration: 1, text: 'updated' }] }
            : {}),
          ...(domains.has('style_settings')
            ? { style_settings: { font: 'Inter' } }
            : {})
        })
      }
    });

    // Unrelated target C is in-flight -> clean A->B resolves immediately without blocking on C
    const unrelatedSave = scheduler.saveNow(['style_settings'], {
      targetOverride: { folderName: 'f1', clipId: 'c3' }
    });
    activeTarget = { folderName: 'f1', clipId: 'c1' };

    const nonBlockingRes = await scheduler.flushBeforeSwitch(
      { folderName: 'f1', clipId: 'c1' },
      { incomingTarget: { folderName: 'f1', clipId: 'c2' } }
    );
    expect(nonBlockingRes).toEqual({
      flushed: false,
      awaitedInFlight: false,
      domains: []
    });

    jobCDeferred.resolve({ status: 'ok', folder_name: 'f1', clip_id: 'c3' });
    await unrelatedSave;

    // Matching incoming/outgoing in-flight job on c1 MUST be awaited before resolving
    const inFlightA = scheduler.saveNow(['style_settings'], {
      targetOverride: { folderName: 'f1', clipId: 'c1' }
    });
    let incomingAwaitedResolved = false;
    const pingPongWait = scheduler
      .flushBeforeSwitch(
        { folderName: 'f1', clipId: 'c2' },
        { incomingTarget: { folderName: 'f1', clipId: 'c1' } }
      )
      .then(res => {
        incomingAwaitedResolved = true;
        return res;
      });

    await Promise.resolve();
    expect(incomingAwaitedResolved).toBe(false);

    jobADeferred.resolve({ status: 'ok', folder_name: 'f1', clip_id: 'c1' });
    await inFlightA;
    const awaitedRes = await pingPongWait;
    expect(awaitedRes).toEqual({
      flushed: false,
      awaitedInFlight: true,
      domains: []
    });

    // Queued/in-flight outgoing job + new dirty domain flushes FIFO after prior job
    const jobADeferred2 = deferred<{
      status: string;
      folder_name: string;
      clip_id: string;
    }>();
    patchSession.mockImplementationOnce(() => jobADeferred2.promise);
    const firstPutA = scheduler.saveNow(['style_settings'], {
      targetOverride: { folderName: 'f1', clipId: 'c1' }
    });
    scheduler.markDirty('transcript');

    const flushedAfterInFlight = scheduler.flushBeforeSwitch({
      folderName: 'f1',
      clipId: 'c1'
    });
    expect(patchSession).toHaveBeenCalledTimes(3);

    jobADeferred2.resolve({ status: 'ok', folder_name: 'f1', clip_id: 'c1' });
    await firstPutA;
    const finalRes = await flushedAfterInFlight;
    expect(finalRes).toEqual({
      flushed: true,
      awaitedInFlight: true,
      domains: ['transcript'],
      ack: { status: 'ok', folder_name: 'f1', clip_id: 'c1' }
    });
    expect(patchSession).toHaveBeenCalledTimes(4);
    scheduler.dispose();
  });

  it('flush({ throwOnError: true }) skips PUT when clean and throws on prepareFlush failure', async () => {
    let dirtyGesture = false;
    const patchSession = vi
      .fn()
      .mockRejectedValueOnce(new Error('Flush PUT failed'));

    const scheduler = new ClipSessionSaveScheduler({
      client: { patchSession },
      source: {
        getTarget: () => ({ folderName: 'f1', clipId: 'c1' }),
        hasDirtyPendingSource: () => dirtyGesture,
        prepareFlush: () => {
          if (!dirtyGesture) return;
          dirtyGesture = false;
          return ['timeline'];
        },
        buildDomainPatch: domains => ({
          ...(domains.has('timeline') ? { timeline: [] } : {})
        })
      }
    });

    await expect(
      scheduler.flush({ throwOnError: true })
    ).resolves.toBeUndefined();
    expect(patchSession).not.toHaveBeenCalled();

    dirtyGesture = true;
    await expect(scheduler.flush({ throwOnError: true })).rejects.toThrow(
      'Flush PUT failed'
    );
    expect(patchSession).toHaveBeenCalledTimes(1);
    scheduler.dispose();
  });

  it('does not invoke prepareFlush when dirtyTarget mismatches target and propagates earlier matching throwOnError failure during flushBeforeSwitch', async () => {
    let target: ClipSessionTarget = { folderName: 'f1', clipId: 'c1' };
    const prepareFlush = vi
      .fn<() => ReadonlyArray<ClipSessionSaveDomain> | undefined>()
      .mockReturnValue(['timeline']);
    const patchSession = vi.fn().mockResolvedValue({ status: 'ok' });

    const mismatchScheduler = new ClipSessionSaveScheduler({
      client: { patchSession },
      source: {
        getTarget: () => target,
        hasDirtyPendingSource: () => true,
        prepareFlush,
        buildDomainPatch: domains => ({
          ...(domains.has('style_settings')
            ? { style_settings: { font: 'Inter' } }
            : {}),
          ...(domains.has('timeline') ? { timeline: [] } : {})
        })
      }
    });

    // dirtyTarget is f1/c1; target switches to f1/c2 without clearing dirtyTarget
    mismatchScheduler.markDirty('style_settings');
    target = { folderName: 'f1', clipId: 'c2' };
    await mismatchScheduler.flushBeforeSwitch(target);
    expect(prepareFlush).not.toHaveBeenCalled();
    mismatchScheduler.dispose();

    // Earlier matching throwOnError: true in-flight job rejection propagates in flushBeforeSwitch
    const priorErrDeferred = deferred<{
      status: string;
      folder_name: string;
      clip_id: string;
    }>();
    const patchWithError = vi
      .fn()
      .mockImplementationOnce(() => priorErrDeferred.promise)
      .mockResolvedValue({ status: 'ok', folder_name: 'f1', clip_id: 'c1' });

    const errorScheduler = new ClipSessionSaveScheduler({
      client: { patchSession: patchWithError },
      source: {
        getTarget: () => ({ folderName: 'f1', clipId: 'c1' }),
        buildDomainPatch: domains => ({
          ...(domains.has('transcript')
            ? { transcript: [{ start: 0, duration: 1, text: 'follow-up' }] }
            : {}),
          ...(domains.has('style_settings')
            ? { style_settings: { font: 'Inter' } }
            : {})
        })
      }
    });

    const firstStrictSave = errorScheduler.saveNow(['style_settings'], {
      throwOnError: true
    });
    const suppressUnhandled = firstStrictSave.catch(() => undefined);
    errorScheduler.markDirty('transcript');

    const switchFlush = errorScheduler.flushBeforeSwitch(
      { folderName: 'f1', clipId: 'c1' },
      { throwOnError: true }
    );
    priorErrDeferred.reject(new Error('Earlier in-flight PUT failed'));

    await expect(switchFlush).rejects.toThrow('Earlier in-flight PUT failed');
    await suppressUnhandled;
    errorScheduler.dispose();
  });

  it('rejects flush({ throwOnError: true }) when an already in-flight debounced autosave fails with no newer edits', async () => {
    const inFlightDeferred = deferred<{
      status: string;
      folder_name: string;
      clip_id: string;
    }>();
    const patchSession = vi
      .fn()
      .mockImplementationOnce(() => inFlightDeferred.promise);

    const scheduler = new ClipSessionSaveScheduler({
      client: { patchSession },
      source: {
        getTarget: () => ({ folderName: 'f1', clipId: 'c1' }),
        buildDomainPatch: domains =>
          domains.has('transcript')
            ? { transcript: [{ start: 0, duration: 1, text: 'autosaved' }] }
            : {}
      }
    });

    scheduler.markDirty('transcript');
    await vi.advanceTimersByTimeAsync(DEFAULT_DOMAIN_DELAYS_MS.transcript);
    expect(patchSession).toHaveBeenCalledTimes(1);

    const flushPromise = scheduler.flush({ throwOnError: true });
    inFlightDeferred.reject(new Error('Background autosave disk failure'));

    await expect(flushPromise).rejects.toThrow(
      'Background autosave disk failure'
    );
    expect(patchSession).toHaveBeenCalledTimes(1);
    scheduler.dispose();
  });

  it('rejects flush({ throwOnError: true }) when an earlier in-flight autosave fails while a follow-up edit succeeds', async () => {
    const j1Deferred = deferred<{
      status: string;
      folder_name: string;
      clip_id: string;
    }>();
    const patchSession = vi
      .fn()
      .mockImplementationOnce(() => j1Deferred.promise)
      .mockResolvedValueOnce({
        status: 'ok',
        folder_name: 'f1',
        clip_id: 'c1'
      });

    const scheduler = new ClipSessionSaveScheduler({
      client: { patchSession },
      source: {
        getTarget: () => ({ folderName: 'f1', clipId: 'c1' }),
        buildDomainPatch: domains => ({
          ...(domains.has('style_settings')
            ? { style_settings: { font: 'Inter' } }
            : {}),
          ...(domains.has('transcript')
            ? { transcript: [{ start: 0, duration: 1, text: 'follow-up' }] }
            : {})
        })
      }
    });

    scheduler.markDirty('style_settings');
    await vi.advanceTimersByTimeAsync(DEFAULT_DOMAIN_DELAYS_MS.style_settings);
    expect(patchSession).toHaveBeenCalledTimes(1);

    scheduler.markDirty('transcript');
    const flushPromise = scheduler.flush({ throwOnError: true });

    j1Deferred.reject(new Error('Autosave J1 failed'));
    await expect(flushPromise).rejects.toThrow('Autosave J1 failed');
    expect(patchSession).toHaveBeenCalledTimes(2);
    scheduler.dispose();
  });
});
