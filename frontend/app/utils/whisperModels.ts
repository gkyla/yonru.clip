import type { WhisperModelId, WhisperModelOption } from '../types/clipper';

export const DEFAULT_WHISPER_MODEL: WhisperModelId = 'medium';

export const LEGACY_WHISPER_MODELS = ['tiny', 'base', 'small'] as const;

export const WHISPER_MODELS = [
  {
    id: 'medium',
    name: 'Medium',
    speed: 'Fast on GPU',
    acc: 'High',
    estimatedSizeLabel: '~1.5 GB',
    desc: 'Strong multilingual accuracy with low GPU VRAM use (~4 GB VRAM).'
  },
  {
    id: 'large-v3',
    name: 'Large-v3',
    speed: 'Best on 6+ GB GPU',
    acc: 'Highest',
    estimatedSizeLabel: '~3.0 GB',
    desc: 'Maximum transcription precision for accents, code-switching, and noisy dialogue.'
  }
] as const satisfies readonly WhisperModelOption[];

function cleanWhisperModel(rawModel: string | null | undefined): string {
  if (!rawModel) return '';
  return rawModel
    .trim()
    .replace(/^["']|["']$/g, '')
    .toLowerCase();
}

export function isLegacyWhisperModel(
  rawModel: string | null | undefined
): boolean {
  const cleaned = cleanWhisperModel(rawModel);
  return (LEGACY_WHISPER_MODELS as readonly string[]).includes(cleaned);
}

export function isWhisperModelId(value: unknown): value is WhisperModelId {
  return typeof value === 'string' && WHISPER_MODELS.some(m => m.id === value);
}

/**
 * Parses an optional Whisper model string into a canonical WhisperModelId, or null if empty/invalid/legacy.
 */
export function parseWhisperModel(
  rawModel: string | null | undefined
): WhisperModelId | null {
  const cleaned = cleanWhisperModel(rawModel);
  if (!cleaned) return null;
  return isWhisperModelId(cleaned) ? cleaned : null;
}

/**
 * Normalizes an optional Whisper model string, falling back to DEFAULT_WHISPER_MODEL ('medium').
 */
export function normalizeWhisperModel(
  rawModel: string | null | undefined
): WhisperModelId {
  return parseWhisperModel(rawModel) ?? DEFAULT_WHISPER_MODEL;
}

/**
 * Returns the catalog metadata entry for a Whisper model ID, falling back to Medium.
 */
export function getWhisperModelOption(
  rawModel: string | null | undefined
): WhisperModelOption {
  const normalized = normalizeWhisperModel(rawModel);
  return WHISPER_MODELS.find(m => m.id === normalized) ?? WHISPER_MODELS[0];
}
