import { computed } from 'vue';
import { isPrerequisiteMissing } from '../utils/systemDiagnostics';
import type { SystemHealth } from '../utils/systemDiagnostics';
import type {
  HardwareProfile,
  HookDiscoveryModelId,
  HookDiscoveryThinkingLevel,
  WhisperModelId
} from '../types/clipper';
import {
  DEFAULT_HOOK_DISCOVERY_MODEL,
  DEFAULT_HOOK_DISCOVERY_THINKING_LEVEL,
  normalizeHookDiscoveryModel,
  normalizeHookDiscoveryThinkingLevel
} from '../utils/hookDiscoveryModels';
import {
  DEFAULT_WHISPER_MODEL,
  parseWhisperModel
} from '../utils/whisperModels';
import { resolveApiBase } from '../utils/apiBase';
import {
  CATALOG_KEYS,
  CATALOG_TTLS,
  getWorkspaceCatalogCache
} from '../utils/workspaceCatalogCache';

/**
 * Invalidates the cached system health entry so the next check re-fetches.
 */
export function invalidateSystemHealthCache(): void {
  getWorkspaceCatalogCache().invalidate(CATALOG_KEYS.systemHealth);
}

export const useSystemDiagnostics = () => {
  const API_BASE = resolveApiBase();
  const cache = getWorkspaceCatalogCache();

  const systemHealth = useState<SystemHealth | null>(
    'systemHealth',
    () => null
  );
  const checkingHealth = useState<boolean>('checkingHealth', () => false);
  const healthError = useState<string | null>('healthError', () => null);
  const settingsScrollTarget = useState<string | null>(
    'settingsScrollTarget',
    () => null
  );
  const geminiModel = useState<HookDiscoveryModelId>(
    'geminiModel',
    () => DEFAULT_HOOK_DISCOVERY_MODEL
  );
  const geminiThinkingLevel = useState<HookDiscoveryThinkingLevel>(
    'geminiThinkingLevel',
    () => DEFAULT_HOOK_DISCOVERY_THINKING_LEVEL
  );
  const whisperModel = useState<WhisperModelId>(
    'whisperModel',
    () => DEFAULT_WHISPER_MODEL
  );
  const whisperModelSyncVersion = useState<number>(
    'whisperModelSyncVersion',
    () => 0
  );

  const hardwareProfile = useState<HardwareProfile | null>(
    'hardwareProfile',
    () => null
  );
  const detectingHardware = useState<boolean>('detectingHardware', () => false);
  const hardwareError = useState<string | null>('hardwareError', () => null);
  const activeHealthChecks = useState<number>('activeHealthChecks', () => 0);
  const inFlightHealthWhisperVersion = useState<number | null>(
    'inFlightHealthWhisperVersion',
    () => null
  );

  const isAnyPrerequisiteMissing = computed(() => {
    return isPrerequisiteMissing(systemHealth.value);
  });

  // Initialize cached hardware profile from localStorage on client
  if (import.meta.client && !hardwareProfile.value) {
    try {
      const cached = localStorage.getItem('yonru_hardware_profile');
      if (cached) {
        hardwareProfile.value = JSON.parse(cached);
      }
    } catch {
      // ignore JSON parse or storage errors
    }
  }

  async function checkSystemHealth(options?: {
    force?: boolean;
  }): Promise<void> {
    const force = options?.force === true;
    const isFreshHit =
      !force &&
      cache.hasFresh(CATALOG_KEYS.systemHealth, CATALOG_TTLS.systemHealth);
    const whisperVersionBeforeCall = whisperModelSyncVersion.value;

    if (!isFreshHit) {
      checkingHealth.value = true;
      activeHealthChecks.value += 1;
    }
    healthError.value = null;

    try {
      const result = await cache.loadWithMeta<SystemHealth>(
        CATALOG_KEYS.systemHealth,
        async () => {
          inFlightHealthWhisperVersion.value = whisperModelSyncVersion.value;
          const payload = await $fetch<SystemHealth>(
            `${API_BASE}/api/system-health`
          );
          if (
            !payload ||
            typeof payload !== 'object' ||
            !('ffmpeg' in payload) ||
            !('python_env' in payload)
          ) {
            throw new Error('Invalid system health payload');
          }
          return payload;
        },
        {
          ttlMs: CATALOG_TTLS.systemHealth,
          force
        }
      );

      if (result.stale) {
        return;
      }

      const res = result.value;
      healthError.value = null;
      systemHealth.value = res;
      if (res?.gemini_api?.model) {
        geminiModel.value = normalizeHookDiscoveryModel(res.gemini_api.model);
      }
      if (res?.gemini_api?.thinking_level !== undefined) {
        geminiThinkingLevel.value = normalizeHookDiscoveryThinkingLevel(
          res.gemini_api.thinking_level,
          res.gemini_api.model ?? geminiModel.value
        );
      }
      const startedWhisperVersion =
        inFlightHealthWhisperVersion.value ?? whisperVersionBeforeCall;
      if (
        res?.whisper?.configured &&
        whisperModelSyncVersion.value === startedWhisperVersion
      ) {
        const configuredWhisper = parseWhisperModel(res.whisper.model);
        if (configuredWhisper) {
          whisperModel.value = configuredWhisper;
        }
      }
    } catch (e) {
      console.error('Failed to fetch system health', e);
      healthError.value =
        'Could not check system tools right now. Make sure the local app service is running and try again.';
    } finally {
      if (!isFreshHit) {
        activeHealthChecks.value = Math.max(0, activeHealthChecks.value - 1);
      }
      if (activeHealthChecks.value === 0) {
        checkingHealth.value = false;
        inFlightHealthWhisperVersion.value = null;
      }
    }
  }

  async function detectHardwareProfile(): Promise<HardwareProfile | null> {
    detectingHardware.value = true;
    hardwareError.value = null;
    try {
      const res = await $fetch<HardwareProfile>(
        `${API_BASE}/api/system/hardware-profile`
      );
      hardwareProfile.value = res;
      if (import.meta.client) {
        localStorage.setItem('yonru_hardware_profile', JSON.stringify(res));
      }
      return res;
    } catch (e) {
      console.error('Failed to detect hardware profile', e);
      hardwareError.value =
        'Could not detect hardware capabilities right now. Make sure the local app service is running and try again.';
      return null;
    } finally {
      detectingHardware.value = false;
    }
  }

  return {
    systemHealth,
    checkingHealth,
    healthError,
    settingsScrollTarget,
    geminiModel,
    geminiThinkingLevel,
    whisperModel,
    whisperModelSyncVersion,
    isAnyPrerequisiteMissing,
    checkSystemHealth,
    invalidateSystemHealthCache,
    hardwareProfile,
    detectingHardware,
    hardwareError,
    detectHardwareProfile
  };
};
