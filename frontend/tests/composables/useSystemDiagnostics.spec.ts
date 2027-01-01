// @vitest-environment nuxt
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  invalidateSystemHealthCache,
  useSystemDiagnostics
} from '../../app/composables/useSystemDiagnostics';
import type { SystemHealth } from '../../app/utils/systemDiagnostics';
import {
  CATALOG_KEYS,
  getWorkspaceCatalogCache
} from '../../app/utils/workspaceCatalogCache';

describe('useSystemDiagnostics Composable', () => {
  beforeEach(() => {
    localStorage.clear();
    const diagnostics = useSystemDiagnostics();
    diagnostics.systemHealth.value = null;
    diagnostics.checkingHealth.value = false;
    diagnostics.healthError.value = null;
    diagnostics.whisperModel.value = 'medium';
    diagnostics.whisperModelSyncVersion.value = 0;
    diagnostics.hardwareProfile.value = null;
    diagnostics.detectingHardware.value = false;
    useState<boolean>('hardwareAutoScanAttempted', () => false).value = false;
    useState<number>('activeHealthChecks', () => 0).value = 0;
    useState<number | null>('inFlightHealthWhisperVersion', () => null).value =
      null;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('hydrates whisperModel when /api/system-health reports a configured whisper model', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({
        ffmpeg: { status: 'OK', path: '/usr/bin/ffmpeg' },
        node: { status: 'OK', path: '/usr/bin/node' },
        python_env: { status: 'OK', active: true },
        gemini_api: {
          status: 'Configured',
          has_key: true,
          model: 'gemini-4-hydrogen'
        },
        whisper: { status: 'Configured', model: 'medium', configured: true },
        cookies: { status: 'Not Configured', exists: false }
      })
    );

    const diagnostics = useSystemDiagnostics();
    await diagnostics.checkSystemHealth();

    expect(diagnostics.whisperModel.value).toBe('medium');
  });

  it('preserves existing whisperModel when /api/system-health reports whisper is using default', async () => {
    const diagnostics = useSystemDiagnostics();
    diagnostics.whisperModel.value = 'large-v3';

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({
        ffmpeg: { status: 'OK', path: '/usr/bin/ffmpeg' },
        node: { status: 'OK', path: '/usr/bin/node' },
        python_env: { status: 'OK', active: true },
        gemini_api: {
          status: 'Configured',
          has_key: true,
          model: 'gemini-4-hydrogen'
        },
        whisper: { status: 'Default', model: 'medium', configured: false },
        cookies: { status: 'Not Configured', exists: false }
      })
    );

    await diagnostics.checkSystemHealth();

    expect(diagnostics.whisperModel.value).toBe('large-v3');
  });

  it('ignores stale /api/system-health whisper response when whisperModelSyncVersion changes mid-flight', async () => {
    const diagnostics = useSystemDiagnostics();

    let resolveHealth!: (val: SystemHealth) => void;
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation(
        () =>
          new Promise<SystemHealth>(resolve => {
            resolveHealth = resolve;
          })
      )
    );

    const pendingCheck = diagnostics.checkSystemHealth();

    // Simulate a newer local Whisper selection while health check is in flight
    diagnostics.whisperModelSyncVersion.value += 1;
    diagnostics.whisperModel.value = 'large-v3';

    resolveHealth({
      ffmpeg: { status: 'OK', path: '/usr/bin/ffmpeg' },
      node: { status: 'OK', path: '/usr/bin/node' },
      python_env: { status: 'OK', active: true },
      gemini_api: {
        status: 'Configured',
        has_key: true,
        model: 'gemini-4-hydrogen'
      },
      whisper: { status: 'Configured', model: 'tiny', configured: true },
      cookies: { status: 'Not Configured', exists: false }
    });
    await pendingCheck;

    expect(diagnostics.whisperModel.value).toBe('large-v3');
  });

  it('deduplicates concurrent checkSystemHealth calls and reuses 30s TTL cache until forced or invalidated', async () => {
    const diagnostics = useSystemDiagnostics();
    let resolveHealth!: (val: SystemHealth) => void;
    const mockFetch = vi.fn().mockImplementationOnce(
      () =>
        new Promise<SystemHealth>(resolve => {
          resolveHealth = resolve;
        })
    );
    vi.stubGlobal('$fetch', mockFetch);

    const p1 = diagnostics.checkSystemHealth();
    const p2 = diagnostics.checkSystemHealth();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(diagnostics.checkingHealth.value).toBe(true);

    resolveHealth({
      ffmpeg: { status: 'OK', path: '/usr/bin/ffmpeg' },
      node: { status: 'OK', path: '/usr/bin/node' },
      python_env: { status: 'OK', active: true }
    });
    await Promise.all([p1, p2]);
    expect(diagnostics.checkingHealth.value).toBe(false);

    // Fresh hit within 30s does not call $fetch
    await diagnostics.checkSystemHealth();
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Forced call triggers a new $fetch
    mockFetch.mockResolvedValueOnce({
      ffmpeg: { status: 'OK', path: '/custom/ffmpeg' },
      node: { status: 'OK', path: '/usr/bin/node' },
      python_env: { status: 'OK', active: true }
    });
    await diagnostics.checkSystemHealth({ force: true });
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(diagnostics.systemHealth.value?.ffmpeg?.path).toBe('/custom/ffmpeg');

    // Explicit invalidation clears cache so next unforced call re-fetches
    invalidateSystemHealthCache();
    expect(getWorkspaceCatalogCache().hasFresh(CATALOG_KEYS.systemHealth)).toBe(
      false
    );
    mockFetch.mockResolvedValueOnce({
      ffmpeg: { status: 'OK', path: '/invalidated/ffmpeg' },
      node: { status: 'OK', path: '/usr/bin/node' },
      python_env: { status: 'OK', active: true }
    });
    await diagnostics.checkSystemHealth();
    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(diagnostics.systemHealth.value?.ffmpeg?.path).toBe(
      '/invalidated/ffmpeg'
    );
  });

  it('never caches rejected or invalid payloads and retries on subsequent checkSystemHealth calls', async () => {
    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    const diagnostics = useSystemDiagnostics();
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce({ unexpected: true })
      .mockRejectedValueOnce(new Error('Service down'))
      .mockResolvedValueOnce({
        ffmpeg: { status: 'OK', path: '/usr/bin/ffmpeg' },
        node: { status: 'OK', path: '/usr/bin/node' },
        python_env: { status: 'OK', active: true }
      });
    vi.stubGlobal('$fetch', mockFetch);

    // 1. Invalid payload sets error and does not cache
    await diagnostics.checkSystemHealth();
    expect(diagnostics.healthError.value).toContain(
      'Could not check system tools'
    );
    expect(getWorkspaceCatalogCache().hasFresh(CATALOG_KEYS.systemHealth)).toBe(
      false
    );

    // 2. Network rejection sets error and does not cache
    await diagnostics.checkSystemHealth();
    expect(diagnostics.healthError.value).toContain(
      'Could not check system tools'
    );
    expect(getWorkspaceCatalogCache().hasFresh(CATALOG_KEYS.systemHealth)).toBe(
      false
    );

    // 3. Recovery succeeds and clears error
    await diagnostics.checkSystemHealth();
    expect(mockFetch).toHaveBeenCalledTimes(3);
    expect(diagnostics.healthError.value).toBeNull();
    expect(diagnostics.systemHealth.value?.ffmpeg?.status).toBe('OK');

    consoleErrorSpy.mockRestore();
  });

  it('shares activeHealthChecks and checkingHealth across multiple useSystemDiagnostics() calls without leaking cache subscribers', async () => {
    const cache = getWorkspaceCatalogCache();
    const subscribeSpy = vi.spyOn(cache, 'subscribe');

    let resolveInitial!: (val: SystemHealth) => void;
    let resolveForced!: (val: SystemHealth) => void;
    const mockFetch = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<SystemHealth>(resolve => {
            resolveInitial = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise<SystemHealth>(resolve => {
            resolveForced = resolve;
          })
      );
    vi.stubGlobal('$fetch', mockFetch);

    const d1 = useSystemDiagnostics();
    const d2 = useSystemDiagnostics();
    expect(subscribeSpy).not.toHaveBeenCalled();
    expect(typeof d1.invalidateSystemHealthCache).toBe('function');

    const p1 = d1.checkSystemHealth();
    const p2 = d2.checkSystemHealth({ force: true });
    expect(d1.checkingHealth.value).toBe(true);
    expect(d2.checkingHealth.value).toBe(true);

    resolveInitial({
      ffmpeg: { status: 'Missing', path: '' },
      node: { status: 'OK', path: '/usr/bin/node' },
      python_env: { status: 'OK', active: true }
    });
    await p1;

    // Forced request is still pending, so shared checkingHealth stays true
    expect(d1.checkingHealth.value).toBe(true);
    expect(d2.checkingHealth.value).toBe(true);

    resolveForced({
      ffmpeg: { status: 'OK', path: '/usr/bin/ffmpeg' },
      node: { status: 'OK', path: '/usr/bin/node' },
      python_env: { status: 'OK', active: true }
    });
    await p2;

    expect(d1.checkingHealth.value).toBe(false);
    expect(d2.checkingHealth.value).toBe(false);
    expect(d1.systemHealth.value?.ffmpeg?.status).toBe('OK');

    subscribeSpy.mockRestore();
  });

  it('does not overwrite systemHealth, geminiModel, or whisperModel when a fenced older fetch resolves before a forced refetch', async () => {
    const diagnostics = useSystemDiagnostics();
    diagnostics.geminiModel.value = 'gemini-3.8-flash';
    diagnostics.whisperModel.value = 'medium';

    let resolveOlder!: (val: SystemHealth) => void;
    let resolveForced!: (val: SystemHealth) => void;
    const mockFetch = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<SystemHealth>(resolve => {
            resolveOlder = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise<SystemHealth>(resolve => {
            resolveForced = resolve;
          })
      );
    vi.stubGlobal('$fetch', mockFetch);

    const pOlder = diagnostics.checkSystemHealth();
    diagnostics.whisperModelSyncVersion.value += 1;
    diagnostics.whisperModel.value = 'large-v3';
    const pForced = diagnostics.checkSystemHealth({ force: true });

    resolveOlder({
      ffmpeg: { status: 'Missing', path: '' },
      node: { status: 'Missing', path: '' },
      python_env: { status: 'OK', active: true },
      gemini_api: {
        status: 'Configured',
        has_key: true,
        model: 'gemini-3.6-flash'
      },
      whisper: { status: 'Configured', model: 'medium', configured: true }
    });
    await pOlder;

    // Fenced older fetch must not overwrite current state or read forced whisper version
    expect(diagnostics.systemHealth.value).toBeNull();
    expect(diagnostics.geminiModel.value).toBe('gemini-3.8-flash');
    expect(diagnostics.whisperModel.value).toBe('large-v3');

    resolveForced({
      ffmpeg: { status: 'OK', path: '/usr/bin/ffmpeg' },
      node: { status: 'OK', path: '/usr/bin/node' },
      python_env: { status: 'OK', active: true },
      gemini_api: {
        status: 'Configured',
        has_key: true,
        model: 'gemini-4-hydrogen'
      },
      whisper: { status: 'Configured', model: 'large-v3', configured: true }
    });
    await pForced;

    expect(diagnostics.systemHealth.value?.ffmpeg?.status).toBe('OK');
    expect(diagnostics.geminiModel.value).toBe('gemini-4-hydrogen');
    expect(diagnostics.whisperModel.value).toBe('large-v3');
  });

  it('hydrates and fences geminiThinkingLevel normalized against the active model', async () => {
    const diagnostics = useSystemDiagnostics();
    diagnostics.geminiModel.value = 'gemini-4-hydrogen';
    diagnostics.geminiThinkingLevel.value = 'medium';

    let resolveOlder!: (val: SystemHealth) => void;
    let resolveForced!: (val: SystemHealth) => void;
    const mockFetch = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<SystemHealth>(resolve => {
            resolveOlder = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise<SystemHealth>(resolve => {
            resolveForced = resolve;
          })
      );
    vi.stubGlobal('$fetch', mockFetch);

    const pOlder = diagnostics.checkSystemHealth();
    const pForced = diagnostics.checkSystemHealth({ force: true });

    resolveOlder({
      ffmpeg: { status: 'OK', path: '/usr/bin/ffmpeg' },
      node: { status: 'OK', path: '/usr/bin/node' },
      python_env: { status: 'OK', active: true },
      gemini_api: {
        status: 'Configured',
        has_key: true,
        model: 'gemini-3.6-flash',
        thinking_level: 'minimal'
      }
    });
    await pOlder;

    expect(diagnostics.geminiThinkingLevel.value).toBe('medium');

    resolveForced({
      ffmpeg: { status: 'OK', path: '/usr/bin/ffmpeg' },
      node: { status: 'OK', path: '/usr/bin/node' },
      python_env: { status: 'OK', active: true },
      gemini_api: {
        status: 'Configured',
        has_key: true,
        model: 'gemini-4-hydrogen',
        thinking_level: 'minimal'
      }
    });
    await pForced;

    // Unsupported 'minimal' on gemini-4-hydrogen normalizes to 'auto'
    expect(diagnostics.geminiThinkingLevel.value).toBe('auto');

    mockFetch.mockResolvedValueOnce({
      ffmpeg: { status: 'OK', path: '/usr/bin/ffmpeg' },
      node: { status: 'OK', path: '/usr/bin/node' },
      python_env: { status: 'OK', active: true },
      gemini_api: {
        status: 'Configured',
        has_key: true,
        model: 'gemini-3.6-flash',
        thinking_level: 'minimal'
      }
    });
    await diagnostics.checkSystemHealth({ force: true });
    expect(diagnostics.geminiThinkingLevel.value).toBe('minimal');
  });

  it('auto-scans hardware once on first bootup via ensureHardwareProfileDetected and skips once cached', async () => {
    const profilePayload = {
      cpu: { brand: 'Intel i7', arch: 'x86_64', cores: 8, os: 'Windows' },
      memory: { total_gb: 16 },
      gpu: {
        type: 'cuda' as const,
        name: 'NVIDIA RTX 2060',
        vram_gb: 6,
        cuda_available: true
      },
      recommended_option: 'large-v3' as const,
      recommended_model: 'large-v3' as const,
      recommended_engine: 'faster-whisper' as const,
      recommendation_reason: 'RTX 2060 supports Large-v3',
      model_estimates: {
        medium: { estimated_seconds: 4, display_text: '~4s / 60s clip' },
        'large-v3': { estimated_seconds: 9, display_text: '~9s / 60s clip' }
      },
      model_capacities: {
        medium: { status: 'supported' as const },
        'large-v3': { status: 'optimal' as const }
      }
    };
    const mockFetch = vi.fn().mockResolvedValue(profilePayload);
    vi.stubGlobal('$fetch', mockFetch);

    const diagnostics = useSystemDiagnostics();
    await diagnostics.ensureHardwareProfileDetected();
    await diagnostics.ensureHardwareProfileDetected();

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(diagnostics.hardwareProfile.value?.recommended_option).toBe(
      'large-v3'
    );
    expect(localStorage.getItem('yonru_hardware_profile')).toContain(
      'cuda_available'
    );
  });
});
