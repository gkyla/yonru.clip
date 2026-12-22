import type {
  HookIntentPreset,
  PromptFolder,
  PromptPreset,
  PromptTemplate
} from '../types/clipper';

export const MAX_PROMPT_FOLDER_NAME_LENGTH = 40;
export const RESERVED_PROMPT_FOLDER_NAMES = new Set(['presets']);

export const DEFAULT_PROMPT_PRESETS: readonly PromptPreset[] = [
  {
    id: 'auto',
    name: 'Virality',
    description: 'Identifies highest-retention moments across all styles',
    icon: 'ri:fire-fill',
    prompt:
      'Identify compelling, high-retention podcast moments across all styles.',
    isPreset: true
  },
  {
    id: 'humor',
    name: 'Funny & Relatable',
    description: 'Focuses on punchlines, comedic timing, and humor',
    icon: 'ri:emotion-laugh-line',
    prompt: 'Prioritize funny, entertaining, and relatable moments.',
    isPreset: true
  },
  {
    id: 'educational',
    name: 'Educational & Debunk',
    description: 'Debunks myths, explains facts, and provides simple analogies',
    icon: 'ri:lightbulb-line',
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
    prompt: 'Prioritize narrative story arcs and personal reflections.',
    isPreset: true
  },
  {
    id: 'debate',
    name: 'Hot Takes',
    description: 'Bold opinions, passionate arguments, and controversial takes',
    icon: 'ri:flashlight-fill',
    prompt: 'Prioritize controversial, opinionated, and passionate discourse.',
    isPreset: true
  }
];

const DEFAULT_PRESET_MAP = new Map<string, PromptPreset>(
  DEFAULT_PROMPT_PRESETS.map(p => [p.id, p])
);

export function resolvePromptPresets(
  presets?: readonly PromptPreset[] | null
): readonly PromptPreset[] {
  if (!presets || presets.length === 0) {
    return DEFAULT_PROMPT_PRESETS;
  }
  return presets.map(preset => {
    const fallback = DEFAULT_PRESET_MAP.get(preset.id);
    return {
      id: preset.id,
      name: preset.name || fallback?.name || preset.id,
      description: preset.description || fallback?.description || '',
      icon: preset.icon || fallback?.icon || 'ri:fire-fill',
      prompt: preset.prompt || fallback?.prompt || '',
      isPreset: true
    };
  });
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
