import type {
  ContentMode,
  HookIntentPreset,
  PromptFolder,
  PromptPreset,
  PromptTemplate
} from '../types/clipper';

export const DEFAULT_CONTENT_MODE: ContentMode = 'podcast';
export const MIN_HOOK_DURATION_SECONDS = 5;

export const DEFAULT_DURATION_BOUNDS_BY_MODE: Record<
  ContentMode,
  { min: number; max: number }
> = {
  podcast: { min: 30, max: 180 },
  gaming: { min: 15, max: 60 }
};

export interface ContentModeOption {
  id: ContentMode;
  label: string;
  shortLabel: string;
  icon: string;
  description: string;
}

export const CONTENT_MODE_OPTIONS: readonly ContentModeOption[] = [
  {
    id: 'podcast',
    label: 'Podcast / Talk',
    shortLabel: 'Podcast',
    icon: 'ri:mic-line',
    description: 'Conversations, interviews, storytelling, and commentary'
  },
  {
    id: 'gaming',
    label: 'Gaming',
    shortLabel: 'Gaming',
    icon: 'ri:gamepad-line',
    description: 'Gameplay highlights, clutches, funny fails, and reactions'
  }
];

export const MAX_PROMPT_FOLDER_NAME_LENGTH = 40;
export const RESERVED_PROMPT_FOLDER_NAMES = new Set(['presets']);

export const DEFAULT_PROMPT_PRESETS: readonly PromptPreset[] = [
  {
    id: 'auto',
    name: 'Virality',
    description: 'Identifies highest-retention moments across all styles',
    icon: 'ri:fire-fill',
    content_mode: 'podcast',
    prompt:
      'Identify compelling, high-retention podcast moments across all styles.',
    isPreset: true
  },
  {
    id: 'humor',
    name: 'Funny & Relatable',
    description: 'Focuses on punchlines, comedic timing, and humor',
    icon: 'ri:emotion-laugh-line',
    content_mode: 'podcast',
    prompt: 'Prioritize funny, entertaining, and relatable moments.',
    isPreset: true
  },
  {
    id: 'educational',
    name: 'Educational & Debunk',
    description: 'Debunks myths, explains facts, and provides simple analogies',
    icon: 'ri:lightbulb-line',
    content_mode: 'podcast',
    prompt:
      'Prioritize educational breakdowns, medical/scientific revelations, and "MYTHS & FACTS" segments.',
    isPreset: true
  },
  {
    id: 'storytelling',
    name: 'Story & Deep Talk',
    description:
      'Narrative story arcs, turning points, and personal reflections',
    icon: 'ri:mic-line',
    content_mode: 'podcast',
    prompt: 'Prioritize narrative story arcs and personal reflections.',
    isPreset: true
  },
  {
    id: 'debate',
    name: 'Hot Takes',
    description: 'Bold opinions, passionate arguments, and controversial takes',
    icon: 'ri:flashlight-fill',
    content_mode: 'podcast',
    prompt: 'Prioritize controversial, opinionated, and passionate discourse.',
    isPreset: true
  },
  {
    id: 'gaming_all',
    name: 'All Highlights',
    description:
      'Best gameplay moments across clutches, funny plays, fails, and reactions',
    icon: 'ri:gamepad-line',
    content_mode: 'gaming',
    prompt:
      'Identify standout, high-retention gaming moments across all highlight styles.',
    isPreset: true
  },
  {
    id: 'gaming_clutch',
    name: 'Clutch & Big Plays',
    description:
      'High-skill outplays, 1vX clutches, boss kills, and last-second wins',
    icon: 'ri:trophy-line',
    content_mode: 'gaming',
    prompt: 'Prioritize high-skill gameplay mastery and clutch moments.',
    isPreset: true
  },
  {
    id: 'gaming_funny',
    name: 'Funny & Fails',
    description:
      'Comedic timing, absurd glitches, friendly fire, and instant karma',
    icon: 'ri:emotion-laugh-line',
    content_mode: 'gaming',
    prompt: 'Prioritize comedic gameplay moments and memorable fails.',
    isPreset: true
  },
  {
    id: 'gaming_rage',
    name: 'Rage & Reactions',
    description:
      'Explosive outbursts, jump scares, disbelief, and peak emotional hype',
    icon: 'ri:fire-fill',
    content_mode: 'gaming',
    prompt: 'Prioritize peak emotional reactions and explosive gaming energy.',
    isPreset: true
  }
];

const DEFAULT_PRESET_MAP = new Map<string, PromptPreset>(
  DEFAULT_PROMPT_PRESETS.map(p => [p.id, p])
);

export function normalizeContentMode(value?: string | null): ContentMode {
  return typeof value === 'string' && value.trim().toLowerCase() === 'gaming'
    ? 'gaming'
    : 'podcast';
}

export function formatContentModeLabel(mode?: string | null): string {
  return normalizeContentMode(mode) === 'gaming' ? 'Gaming' : 'Podcast / Talk';
}

export function getDefaultPresetIdForMode(
  mode?: ContentMode | null
): HookIntentPreset {
  return normalizeContentMode(mode) === 'gaming' ? 'gaming_all' : 'auto';
}

export function getDefaultDurationBoundsForMode(mode?: ContentMode | null): {
  min: number;
  max: number;
} {
  return { ...DEFAULT_DURATION_BOUNDS_BY_MODE[normalizeContentMode(mode)] };
}

export function clampMinDurationInput(
  raw: number,
  currentMax: number
): { min: number; max: number } {
  const min = Math.max(MIN_HOOK_DURATION_SECONDS, raw);
  return { min, max: Math.max(min, currentMax) };
}

export function clampMaxDurationInput(raw: number, currentMin: number): number {
  return Math.max(Math.max(MIN_HOOK_DURATION_SECONDS, currentMin), raw);
}

export function isValidPromptPresetId(
  value?: string | null
): value is HookIntentPreset {
  if (!value) return false;
  return DEFAULT_PRESET_MAP.has(value.trim().toLowerCase());
}

export function resolvePromptPresets(
  presets?: readonly PromptPreset[] | null,
  contentMode?: ContentMode | null
): readonly PromptPreset[] {
  const source =
    !presets || presets.length === 0 ? DEFAULT_PROMPT_PRESETS : presets;
  const resolved = source.map(preset => {
    const fallback = DEFAULT_PRESET_MAP.get(preset.id);
    const resolvedMode = normalizeContentMode(
      preset.content_mode ?? fallback?.content_mode ?? DEFAULT_CONTENT_MODE
    );
    return {
      id: preset.id,
      name: preset.name || fallback?.name || preset.id,
      description: preset.description || fallback?.description || '',
      icon: preset.icon || fallback?.icon || 'ri:fire-fill',
      prompt: preset.prompt || fallback?.prompt || '',
      content_mode: resolvedMode,
      isPreset: true as const
    };
  });
  if (!contentMode) {
    return resolved;
  }
  const targetMode = normalizeContentMode(contentMode);
  return resolved.filter(preset => preset.content_mode === targetMode);
}

export function isPresetCompatibleWithMode(
  presetId: string | null | undefined,
  mode: ContentMode,
  presets?: readonly PromptPreset[] | null
): boolean {
  if (!presetId) return false;
  const target = presetId.trim().toLowerCase();
  const modePresets = resolvePromptPresets(presets, mode);
  return modePresets.some(p => p.id === target);
}

export interface PresetContentModeGroup {
  mode: ContentMode;
  label: string;
  icon: string;
  presets: PromptPreset[];
}

export function groupPresetsByContentMode(
  presets?: readonly PromptPreset[] | null
): PresetContentModeGroup[] {
  const resolved = resolvePromptPresets(presets);
  return CONTENT_MODE_OPTIONS.map(option => ({
    mode: option.id,
    label: option.label,
    icon: option.icon,
    presets: resolved.filter(
      preset => normalizeContentMode(preset.content_mode) === option.id
    )
  })).filter(group => group.presets.length > 0);
}

export function formatPromptPresetLabel(
  presetId?: string | null,
  presets?: readonly PromptPreset[] | null
): string {
  const catalog = resolvePromptPresets(presets);
  const key = (presetId || 'auto').trim().toLowerCase() as HookIntentPreset;
  const found = catalog.find(p => p.id === key);
  if (found) return found.name;
  if (!presetId) return catalog[0]?.name || 'Virality';
  return presetId.charAt(0).toUpperCase() + presetId.slice(1);
}

export function sortPromptFolders(
  folders: readonly PromptFolder[]
): PromptFolder[] {
  return [...folders].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  );
}

export function buildFolderNameMap(
  folders?: readonly PromptFolder[] | null
): Map<string, string> {
  const map = new Map<string, string>();
  if (!folders) return map;
  for (const folder of folders) {
    if (folder?.id && folder?.name) {
      map.set(folder.id, folder.name);
    }
  }
  return map;
}

export interface PromptFolderGroup {
  folder: PromptFolder;
  prompts: PromptTemplate[];
}

export function groupPromptsByFolder(
  folders: readonly PromptFolder[] | null | undefined,
  prompts: readonly PromptTemplate[] | null | undefined,
  options?: { includeEmptyFolders?: boolean }
): PromptFolderGroup[] {
  const includeEmptyFolders = options?.includeEmptyFolders !== false;
  const sortedFolders = sortPromptFolders(folders ?? []);
  const promptsByFolderId = new Map<string, PromptTemplate[]>();
  const unassigned: PromptTemplate[] = [];

  for (const folder of sortedFolders) {
    promptsByFolderId.set(folder.id, []);
  }

  for (const prompt of prompts ?? []) {
    const bucket = prompt.folderId
      ? promptsByFolderId.get(prompt.folderId)
      : undefined;
    if (bucket) {
      bucket.push(prompt);
    } else {
      unassigned.push(prompt);
    }
  }

  const groups: PromptFolderGroup[] = [];
  for (const folder of sortedFolders) {
    const folderPrompts = promptsByFolderId.get(folder.id) ?? [];
    if (!includeEmptyFolders && folderPrompts.length === 0) {
      continue;
    }
    groups.push({ folder, prompts: folderPrompts });
  }

  if (unassigned.length > 0) {
    groups.push({
      folder: { id: '__unassigned__', name: 'General' },
      prompts: unassigned
    });
  }

  return groups;
}

export function validateFolderNameInput(
  raw: string,
  existingFolders: readonly PromptFolder[],
  excludeFolderId?: string | null
): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) {
    return 'Folder name cannot be empty.';
  }
  if (trimmed.length > MAX_PROMPT_FOLDER_NAME_LENGTH) {
    return `Folder name must be ${MAX_PROMPT_FOLDER_NAME_LENGTH} characters or fewer.`;
  }
  const lowered = trimmed.toLowerCase();
  if (RESERVED_PROMPT_FOLDER_NAMES.has(lowered)) {
    return '"Presets" is a reserved folder name.';
  }
  for (const folder of existingFolders) {
    if (excludeFolderId && folder.id === excludeFolderId) {
      continue;
    }
    if (folder.name.trim().toLowerCase() === lowered) {
      return 'A folder with this name already exists.';
    }
  }
  return null;
}
