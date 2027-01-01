import { computed } from 'vue';
import { isPrerequisiteMissing } from '../utils/systemDiagnostics';
import type { SystemHealth } from '../utils/systemDiagnostics';
import type {
  HardwareProfile,
  HookDiscoveryModelId,
  HookDiscoveryThinkingLevel,
  TranscriptionEngineId,
  WhisperModelId
} from '../types/clipper';
import {
  DEFAULT_HOOK_DISCOVERY_MODEL,
  DEFAULT_HOOK_DISCOVERY_THINKING_LEVEL,
  normalizeHookDiscoveryModel,
  normalizeHookDiscoveryThinkingLevel
} from '../utils/hookDiscoveryModels';
import {
  DEFAULT_TRANSCRIPTION_ENGINE,
  parseTranscriptionEngine
} from '../utils/transcriptionEngines';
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
  const transcriptionEngine = useState<TranscriptionEngineId>(
    'transcriptionEngine',
    () => DEFAULT_TRANSCRIPTION_ENGINE
  );
  const transcriptionEngineSyncVersion = useState<number>(
    'transcriptionEngineSyncVersion',
    () => 0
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
  const hardwareAutoScanAttempted = useState<boolean>(
    'hardwareAutoScanAttempted',
    () => false
  );
  const activeHealthChecks = useState<number>('activeHealthChecks', () => 0);
  const inFlightHealthEngineVersion = useState<number | null>(
    'inFlightHealthEngineVersion',
    () => null
  );
  const inFlightHealthWhisperVersion = useState<number | null>(
    'inFlightHealthWhisperVersion',
    () => null
  );

  const isAnyPrerequisiteMissing = computed(() => {
    return isPrerequisiteMissing(systemHealth.value);
  });

  function isValidCurrentHardwareProfile(
    profile: unknown
  ): profile is HardwareProfile {
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
      return false;
    }
    if (
      !('gpu' in profile) ||
      !profile.gpu ||
      typeof profile.gpu !== 'object'
    ) {
      return false;
    }
    if (
      !('cuda_available' in profile.gpu) ||
      typeof profile.gpu.cuda_available !== 'boolean'
    ) {
      return false;
    }
    if (
      !('recommended_option' in profile) ||
      typeof profile.recommended_option !== 'string'
    ) {
      return false;
    }
    if (
      'model_estimates' in profile &&
      profile.model_estimates &&
      typeof profile.model_estimates === 'object' &&
      'base' in profile.model_estimates
    ) {
      return false;
    }
    return true;
  }

  // Initialize cached hardware profile from localStorage on client (discard stale legacy schemas)
  if (import.meta.client && !hardwareProfile.value) {
    try {
      const cached = localStorage.getItem('yonru_hardware_profile');
      if (cached) {
        const parsed: unknown = JSON.parse(cached);
        if (isValidCurrentHardwareProfile(parsed)) {
          hardwareProfile.value = parsed;
        } else {
          localStorage.removeItem('yonru_hardware_profile');
        }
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
    const engineVersionBeforeCall = transcriptionEngineSyncVersion.value;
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
          inFlightHealthEngineVersion.value =
            transcriptionEngineSyncVersion.value;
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
      const startedEngineVersion =
        inFlightHealthEngineVersion.value ?? engineVersionBeforeCall;
      if (
        res?.transcription_engine?.configured &&
        transcriptionEngineSyncVersion.value === startedEngineVersion
      ) {
        const configuredEngine = parseTranscriptionEngine(
          res.transcription_engine.engine
        );
        if (configuredEngine) {
          transcriptionEngine.value = configuredEngine;
        }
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
        inFlightHealthEngineVersion.value = null;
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

  async function ensureHardwareProfileDetected(): Promise<HardwareProfile | null> {
    if (hardwareProfile.value) return hardwareProfile.value;
    if (detectingHardware.value || hardwareAutoScanAttempted.value) {
      return null;
    }
    hardwareAutoScanAttempted.value = true;
    return detectHardwareProfile();
  }

  return {
    systemHealth,
    checkingHealth,
    healthError,
    settingsScrollTarget,
    geminiModel,
    geminiThinkingLevel,
    transcriptionEngine,
    transcriptionEngineSyncVersion,
    whisperModel,
    whisperModelSyncVersion,
    isAnyPrerequisiteMissing,
    checkSystemHealth,
    invalidateSystemHealthCache,
    hardwareProfile,
    detectingHardware,
    hardwareError,
    detectHardwareProfile,
    ensureHardwareProfileDetected
  };
};
