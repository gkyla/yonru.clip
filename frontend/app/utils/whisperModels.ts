import type { WhisperModelId, WhisperModelOption } from '../types/clipper';

export const DEFAULT_WHISPER_MODEL: WhisperModelId = 'base';

export const WHISPER_MODELS = [
  {
    id: 'tiny',
    name: 'Tiny',
    speed: 'Ultra Fast',
    acc: 'Basic',
    desc: 'Minimal accuracy, best for quick testing on weak hardware.'
  },
  {
    id: 'base',
    name: 'Base',
    speed: 'Very Fast',
    acc: 'Good',
    desc: 'Great balance for clear audio. Default choice.'
  },
  {
    id: 'small',
    name: 'Small',
    speed: 'Fast',
    acc: 'Better',
    desc: 'Significantly better for non-English or noisy audio.'
  },
  {
    id: 'medium',
    name: 'Medium',
    speed: 'Moderate',
    acc: 'Excellent',
    desc: 'High precision. Requires decent hardware (~5GB VRAM).'
  },
  {
    id: 'large-v3',
    name: 'Large-v3',
    speed: 'Slow',
    acc: 'State-of-the-Art',
    desc: 'Highest accuracy possible. Best for complex dialogue.'
  }
] as const satisfies readonly WhisperModelOption[];

export function isWhisperModelId(value: unknown): value is WhisperModelId {
  return typeof value === 'string' && WHISPER_MODELS.some(m => m.id === value);
}

/**
 * Parses an optional Whisper model string into a canonical WhisperModelId, or null if empty/invalid.
 */
export function parseWhisperModel(
  rawModel: string | null | undefined
): WhisperModelId | null {
  if (!rawModel) return null;
  const cleaned = rawModel
    .trim()
    .replace(/^["']|["']$/g, '')
    .toLowerCase();
  return isWhisperModelId(cleaned) ? cleaned : null;
}

/**
 * Normalizes an optional Whisper model string, falling back to DEFAULT_WHISPER_MODEL ('base').
 */
export function normalizeWhisperModel(
  rawModel: string | null | undefined
): WhisperModelId {
  return parseWhisperModel(rawModel) ?? DEFAULT_WHISPER_MODEL;
}

/**
 * Returns the catalog metadata entry for a Whisper model ID, falling back to Base.
 */
export function getWhisperModelOption(
  rawModel: string | null | undefined
): WhisperModelOption {
  const normalized = normalizeWhisperModel(rawModel);
  return WHISPER_MODELS.find(m => m.id === normalized) ?? WHISPER_MODELS[1];
}
