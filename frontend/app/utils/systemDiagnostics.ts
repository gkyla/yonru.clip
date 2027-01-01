/**
 * System Diagnostics: pure-function extraction from useSystemDiagnostics composable.
 */

import type { TranscriptionEngineId } from '../types/clipper';

export interface DependencyStatus {
  status: string;
  engine?: TranscriptionEngineId;
  model?: string;
  thinking_level?: string;
  configured?: boolean;
  [key: string]: unknown;
}

export interface SystemHealth {
  ffmpeg?: DependencyStatus;
  node?: DependencyStatus;
  python_env?: DependencyStatus;
  exporter_browser?: DependencyStatus;
  gemini_api?: DependencyStatus;
  transcription_engine?: DependencyStatus;
  whisper?: DependencyStatus;
  cookies?: DependencyStatus;
  [key: string]: DependencyStatus | undefined;
}

export const SYSTEM_TOOL_HEALTH_KEYS = [
  'ffmpeg',
  'node',
  'python_env',
  'exporter_browser'
] as const;

export function hasMissingSystemTools(
  health: SystemHealth | null | undefined,
  options: { requireCoreKeys?: boolean } = {}
): boolean {
  if (!health || typeof health !== 'object') return false;
  const requireCoreKeys = Boolean(options.requireCoreKeys);
  return SYSTEM_TOOL_HEALTH_KEYS.some(key => {
    const item = health[key];
    if (!item) {
      return requireCoreKeys && key !== 'exporter_browser';
    }
    return item.status !== 'OK';
  });
}

export function isPrerequisiteMissing(
  health: SystemHealth | null | undefined
): boolean {
  if (!health) return false;
  if (hasMissingSystemTools(health)) return true;
  return Boolean(
    health.gemini_api && health.gemini_api.status !== 'Configured'
  );
}
