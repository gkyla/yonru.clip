import type {
  TranscriptionEngineId,
  TranscriptionEngineOption
} from '../types/clipper';

export const DEFAULT_TRANSCRIPTION_ENGINE: TranscriptionEngineId = 'tinyasr';

export const TINYASR_ENGINE_ID: TranscriptionEngineId = 'tinyasr';
export const TINYASR_BADGE_LABEL = 'TINYASR';

export const TRANSCRIPTION_ENGINES = [
  {
    id: 'tinyasr',
    name: 'TinyASR',
    shortLabel: 'TinyASR',
    summary: 'Default CPU runtime',
    desc: 'Compact local WASM runtime (~35 MB/pack) with automatic 75-language detection.'
  },
  {
    id: 'faster-whisper',
    name: 'Faster-Whisper',
    shortLabel: 'Whisper',
    summary: '2 optional tiers',
    desc: 'Optional Medium and Large-v3 models for CUDA 12 GPU acceleration.'
  }
] as const satisfies readonly TranscriptionEngineOption[];

export function isTranscriptionEngineId(
  value: unknown
): value is TranscriptionEngineId {
  return (
    typeof value === 'string' && TRANSCRIPTION_ENGINES.some(e => e.id === value)
  );
}

/**
 * Parses an optional engine string into a canonical TranscriptionEngineId, or null if empty/invalid.
 */
export function parseTranscriptionEngine(
  rawEngine: string | null | undefined
): TranscriptionEngineId | null {
  if (!rawEngine) return null;
  const cleaned = rawEngine
    .trim()
    .replace(/^["']|["']$/g, '')
    .toLowerCase();
  return isTranscriptionEngineId(cleaned) ? cleaned : null;
}

/**
 * Normalizes an optional engine string, falling back to DEFAULT_TRANSCRIPTION_ENGINE.
 */
export function normalizeTranscriptionEngine(
  rawEngine: string | null | undefined
): TranscriptionEngineId {
  return parseTranscriptionEngine(rawEngine) ?? DEFAULT_TRANSCRIPTION_ENGINE;
}

/**
 * Returns metadata for a transcription engine ID, falling back to Faster-Whisper.
 */
export function getTranscriptionEngineOption(
  rawEngine: string | null | undefined
): TranscriptionEngineOption {
  const normalized = normalizeTranscriptionEngine(rawEngine);
  return (
    TRANSCRIPTION_ENGINES.find(e => e.id === normalized) ??
    TRANSCRIPTION_ENGINES[0]
  );
}

/**
 * Returns true when the given engine value resolves to TinyASR.
 */
export function isTinyASREngine(rawEngine: string | null | undefined): boolean {
  return normalizeTranscriptionEngine(rawEngine) === TINYASR_ENGINE_ID;
}

/**
 * Formats the compact active transcriber badge label used across pipeline UI surfaces.
 */
export function formatActiveTranscriberBadge(
  engine: string | null | undefined,
  whisperModel: string | null | undefined,
  tinyasrEstimatedSeconds?: number | null
): string {
  if (isTinyASREngine(engine)) {
    return typeof tinyasrEstimatedSeconds === 'number' &&
      Number.isFinite(tinyasrEstimatedSeconds) &&
      tinyasrEstimatedSeconds > 0
      ? `${TINYASR_BADGE_LABEL} (~${tinyasrEstimatedSeconds}s/60s)`
      : TINYASR_BADGE_LABEL;
  }
  const normalizedModel = (whisperModel || 'medium').trim().toUpperCase();
  return normalizedModel || 'MEDIUM';
}

/**
 * Formats byte counts into compact human-readable storage units (B, KB, MB, GB).
 */
export function formatTinyASRBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export const formatStorageBytes = formatTinyASRBytes;
