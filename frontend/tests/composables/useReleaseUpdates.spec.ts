import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  useReleaseUpdates,
  type ReleasesApiResponse
} from '../../app/composables/useReleaseUpdates';
import pkg from '../../package.json';

describe('useReleaseUpdates Composable', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    try {
      (globalThis as { clearNuxtState?: () => void }).clearNuxtState?.();
    } catch {
      // ignore if outside Nuxt context
    }
    const state = useReleaseUpdates();
    state.installedVersion.value = '0.3.0';
    state.remoteReleases.value = [];
    state.hasCheckedUpdates.value = false;
    state.isCheckingUpdates.value = false;
    state.remoteOffline.value = false;
    state.remoteError.value = null;
  });

  it('checks /api/releases once unless forced and identifies newer stable updates', async () => {
    const fetcher = vi
      .fn<() => Promise<ReleasesApiResponse>>()
      .mockResolvedValue({
        currentVersion: '0.3.0',
        cached: true,
        stale: false,
        offline: false,
        releases: [
          {
            version: '0.5.0-rc.1',
            title: 'RC Release',
            date: '2026-11-20',
            prerelease: true
          },
          {
            version: '0.4.0',
            title: 'Hybrid Changelog',
            date: '2026-11-18',
            body: '### Features\n\n- Remote checks',
            githubReleaseUrl:
              'https://github.com/gkyla/yonru.clip/releases/tag/v0.4.0'
          },
          {
            version: '0.3.0',
            title: 'Current Release',
            date: '2026-11-13'
          }
        ]
      });

    const updates = useReleaseUpdates();
    await updates.checkForUpdates({
      apiBase: 'http://localhost:8765',
      fetcher
    });

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith('http://localhost:8765/api/releases');
    expect(updates.installedVersion.value).toBe('0.3.0');
    expect(updates.hasAvailableUpdate.value).toBe(true);
    expect(updates.latestAvailableVersion.value).toBe('0.4.0');
    expect(updates.availableUpdates.value.map(r => r.version)).toEqual([
      '0.4.0'
    ]);

    // Subsequent non-forced call in same session skips duplicate request
    await updates.checkForUpdates({
      apiBase: 'http://localhost:8765',
      fetcher
    });
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Forced call triggers ?force=true
    await updates.checkForUpdates({
      force: true,
      apiBase: 'http://localhost:8765',
      fetcher
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenLastCalledWith(
      'http://localhost:8765/api/releases?force=true'
    );
  });

  it('handles offline or failing backend gracefully without throwing', async () => {
    const fetcher = vi
      .fn<() => Promise<ReleasesApiResponse>>()
      .mockRejectedValue(new Error('Network down'));

    const updates = useReleaseUpdates();
    await updates.checkForUpdates({
      apiBase: 'http://localhost:8765',
      fetcher
    });

    expect(updates.remoteOffline.value).toBe(true);
    expect(updates.remoteError.value).toBeTruthy();
    expect(updates.hasAvailableUpdate.value).toBe(false);
    expect(updates.installedVersion.value).toBe(pkg.version);
  });

  it('prevents stale earlier check from overwriting a newer forced check', async () => {
    let resolveSlowInitial!: (value: ReleasesApiResponse) => void;
    const slowInitialPromise = new Promise<ReleasesApiResponse>(resolve => {
      resolveSlowInitial = resolve;
    });

    let callCount = 0;
    const fetcher = vi.fn(() => {
      callCount += 1;
      if (callCount === 1) {
        return slowInitialPromise;
      }
      return Promise.resolve({
        currentVersion: '0.3.0',
        releases: [
          {
            version: '0.4.0',
            title: 'Fresh Release',
            date: '2026-11-18'
          }
        ]
      });
    });

    const updates = useReleaseUpdates();
    const initialRun = updates.checkForUpdates({
      apiBase: 'http://localhost:8765',
      fetcher
    });
    const forcedRun = updates.checkForUpdates({
      force: true,
      apiBase: 'http://localhost:8765',
      fetcher
    });

    await forcedRun;
    expect(updates.latestAvailableVersion.value).toBe('0.4.0');

    // Slow initial request resolves offline afterwards and must NOT overwrite newer forced result
    resolveSlowInitial({
      currentVersion: '0.3.0',
      offline: true,
      error: 'Stale timeout',
      releases: []
    });
    await initialRun;

    expect(updates.latestAvailableVersion.value).toBe('0.4.0');
    expect(updates.remoteOffline.value).toBe(false);
    expect(updates.remoteError.value).toBeNull();
  });

  it('returns typed up_to_date, update_available, and skipped results across check scenarios', async () => {
    const fetcher = vi
      .fn<() => Promise<ReleasesApiResponse>>()
      .mockResolvedValueOnce({
        currentVersion: '0.3.0',
        releases: [
          {
            version: '0.4.0',
            title: 'Available Release',
            date: '2026-11-18'
          }
        ]
      })
      .mockResolvedValueOnce({
        currentVersion: '0.5.0',
        releases: [
          {
            version: '0.5.0',
            title: 'Current Release',
            date: '2026-12-01'
          },
          {
            version: '0.6.0-rc.1',
            title: 'Prerelease Should Be Ignored',
            date: '2026-12-02',
            prerelease: true
          }
        ]
      })
      .mockResolvedValueOnce({
        currentVersion: '0.5.0',
        releases: []
      })
      .mockResolvedValueOnce({
        currentVersion: '0.6.0',
        releases: [
          {
            version: '0.5.0',
            title: 'Older Remote Release',
            date: '2026-12-01'
          }
        ]
      });

    const updates = useReleaseUpdates();

    const availableResult = await updates.checkForUpdates({
      apiBase: 'http://localhost:8765',
      fetcher
    });
    expect(availableResult).toEqual({
      status: 'update_available',
      installedVersion: '0.3.0',
      latestVersion: '0.4.0'
    });

    const skippedResult = await updates.checkForUpdates({
      apiBase: 'http://localhost:8765',
      fetcher
    });
    expect(skippedResult).toEqual({ status: 'skipped' });
    expect(fetcher).toHaveBeenCalledTimes(1);

    const exactMatchResult = await updates.checkForUpdates({
      force: true,
      apiBase: 'http://localhost:8765',
      fetcher
    });
    expect(exactMatchResult).toEqual({
      status: 'up_to_date',
      installedVersion: '0.5.0'
    });

    const emptyReleasesResult = await updates.checkForUpdates({
      force: true,
      apiBase: 'http://localhost:8765',
      fetcher
    });
    expect(emptyReleasesResult).toEqual({
      status: 'up_to_date',
      installedVersion: '0.5.0'
    });

    const aheadOfRemoteResult = await updates.checkForUpdates({
      force: true,
      apiBase: 'http://localhost:8765',
      fetcher
    });
    expect(aheadOfRemoteResult).toEqual({
      status: 'up_to_date',
      installedVersion: '0.6.0'
    });
  });

  it('returns offline on offline payload (even with stale cached releases) and network failures, and returns superseded for stale checks', async () => {
    const offlineWithStaleFetcher = vi
      .fn<() => Promise<ReleasesApiResponse>>()
      .mockResolvedValueOnce({
        currentVersion: '0.3.0',
        offline: true,
        stale: true,
        error: 'Rate limited (403)',
        releases: [
          {
            version: '0.4.0',
            title: 'Stale Cached Update',
            date: '2026-11-18'
          }
        ]
      })
      .mockRejectedValueOnce(new Error('Network down'));

    const updates = useReleaseUpdates();

    expect(
      await updates.checkForUpdates({
        force: true,
        apiBase: 'http://localhost:8765',
        fetcher: offlineWithStaleFetcher
      })
    ).toEqual({ status: 'offline' });

    expect(
      await updates.checkForUpdates({
        force: true,
        apiBase: 'http://localhost:8765',
        fetcher: offlineWithStaleFetcher
      })
    ).toEqual({ status: 'offline' });

    let resolveSlow!: (value: ReleasesApiResponse) => void;
    let rejectSlow!: (reason?: unknown) => void;
    const slowResolvePromise = new Promise<ReleasesApiResponse>(resolve => {
      resolveSlow = resolve;
    });
    const slowRejectPromise = new Promise<ReleasesApiResponse>((_, reject) => {
      rejectSlow = reject;
    });

    let seq = 0;
    const raceFetcher = vi.fn(() => {
      seq += 1;
      if (seq === 1) return slowResolvePromise;
      if (seq === 2) {
        return Promise.resolve({
          currentVersion: '0.3.0',
          releases: [
            {
              version: '0.4.0',
              title: 'Newer Release',
              date: '2026-11-18'
            }
          ]
        });
      }
      if (seq === 3) return slowRejectPromise;
      return Promise.resolve({
        currentVersion: '0.3.0',
        releases: []
      });
    });

    const slowResolveRun = updates.checkForUpdates({
      force: true,
      apiBase: 'http://localhost:8765',
      fetcher: raceFetcher
    });
    const winningResolveRun = updates.checkForUpdates({
      force: true,
      apiBase: 'http://localhost:8765',
      fetcher: raceFetcher
    });

    expect(await winningResolveRun).toEqual({
      status: 'update_available',
      installedVersion: '0.3.0',
      latestVersion: '0.4.0'
    });
    resolveSlow({
      currentVersion: '0.3.0',
      releases: []
    });
    expect(await slowResolveRun).toEqual({ status: 'superseded' });

    const slowRejectRun = updates.checkForUpdates({
      force: true,
      apiBase: 'http://localhost:8765',
      fetcher: raceFetcher
    });
    const winningUpToDateRun = updates.checkForUpdates({
      force: true,
      apiBase: 'http://localhost:8765',
      fetcher: raceFetcher
    });

    expect(await winningUpToDateRun).toEqual({
      status: 'up_to_date',
      installedVersion: '0.3.0'
    });
    rejectSlow(new Error('Stale network failure'));
    expect(await slowRejectRun).toEqual({ status: 'superseded' });
  });
});
