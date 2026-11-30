// @vitest-environment nuxt
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSystemDiagnostics } from '../../app/composables/useSystemDiagnostics';
import type { SystemHealth } from '../../app/utils/systemDiagnostics';

describe('useSystemDiagnostics Composable', () => {
  beforeEach(() => {
    localStorage.clear();
    const diagnostics = useSystemDiagnostics();
    diagnostics.systemHealth.value = null;
    diagnostics.checkingHealth.value = false;
    diagnostics.healthError.value = null;
    diagnostics.whisperModel.value = 'base';
    diagnostics.whisperModelSyncVersion.value = 0;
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
    diagnostics.whisperModel.value = 'small';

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
        whisper: { status: 'Default', model: 'base', configured: false },
        cookies: { status: 'Not Configured', exists: false }
      })
    );

    await diagnostics.checkSystemHealth();

    expect(diagnostics.whisperModel.value).toBe('small');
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
});
