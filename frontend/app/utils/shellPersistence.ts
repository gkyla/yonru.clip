/**
 * shellPersistence — Lightweight workspace storage helpers for shell and
 * non-editor pages without pulling editor engines into the global entry bundle.
 */

import { watch, type Ref } from 'vue';
import type {
  HookExtractionMode,
  HookIntentPreset,
  CachedVideo,
  LastAccessedClip
} from '../types/clipper';

export const SHELL_STORAGE_KEYS = {
  PROMPT: 'yonru_prompt',
  EXTRACTION_MODE: 'yonru_extraction_mode',
  PRESET_ID: 'yonru_preset_id',
  FOCUS_TOPIC: 'yonru_focus_topic',
  MIN_DURATION: 'yonru_min_duration',
  MAX_DURATION: 'yonru_max_duration',
  MODEL: 'yonru_model',
  LANGUAGE: 'yonru_language',
  LAST_VIDEO: 'yonru_last_video',
  LAST_VIDEO_STORED: 'yonru_last_video_stored',
  LAST_CLIP: 'yonru_last_clip'
} as const;

export type ShellStorageKey =
  (typeof SHELL_STORAGE_KEYS)[keyof typeof SHELL_STORAGE_KEYS];

const VALID_EXTRACTION_MODES: ReadonlySet<string> = new Set<HookExtractionMode>(
  ['preset', 'custom']
);
const VALID_PRESET_IDS: ReadonlySet<string> = new Set<HookIntentPreset>([
  'auto',
  'humor',
  'educational',
  'storytelling',
  'debate'
]);

function parseExtractionMode(
  raw: string | null
): HookExtractionMode | undefined {
  if (raw && VALID_EXTRACTION_MODES.has(raw)) {
    return raw as HookExtractionMode;
  }
  return undefined;
}

function parsePresetId(raw: string | null): HookIntentPreset | undefined {
  if (raw && VALID_PRESET_IDS.has(raw)) {
    return raw as HookIntentPreset;
  }
  return undefined;
}

export interface ShellSettingsSchema {
  prompt?: string;
  extractionMode?: HookExtractionMode;
  presetId?: HookIntentPreset;
  focusTopic?: string;
  minDuration?: number;
  maxDuration?: number;
  whisperModel?: string;
  language?: string;
  lastVideoId?: string;
  lastVideoStored?: CachedVideo | null;
  lastClip?: LastAccessedClip | null;
}

export interface ShellPromptReactivityContext {
  selectedPrompt?: Ref<string>;
  extractionMode?: Ref<HookExtractionMode>;
  selectedPresetId?: Ref<HookIntentPreset>;
  focusTopic?: Ref<string>;
  minDuration?: Ref<number>;
  maxDuration?: Ref<number>;
}

export interface ShellLibraryReactivityContext {
  whisperModel?: Ref<string>;
  language?: Ref<string>;
  lastAccessedVideoId?: Ref<string | null>;
  lastAccessedVideoStored?: Ref<CachedVideo | null>;
  lastAccessedClip?: Ref<LastAccessedClip | null>;
}

export interface ShellPersistenceContext {
  promptRepo?: ShellPromptReactivityContext;
  library?: ShellLibraryReactivityContext;
  selectedPrompt?: Ref<string>;
  extractionMode?: Ref<HookExtractionMode>;
  selectedPresetId?: Ref<HookIntentPreset>;
  focusTopic?: Ref<string>;
  minDuration?: Ref<number>;
  maxDuration?: Ref<number>;
  whisperModel?: Ref<string>;
  language?: Ref<string>;
  lastAccessedVideoId?: Ref<string | null>;
  lastAccessedVideoStored?: Ref<CachedVideo | null>;
  lastAccessedClip?: Ref<LastAccessedClip | null>;
}

export function parseJsonSetting<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/**
 * Safely loads shell workspace settings from localStorage.
 */
export function loadShellSettings(): ShellSettingsSchema {
  if (typeof window === 'undefined' || !window.localStorage) {
    return {};
  }

  const settings: ShellSettingsSchema = {};

  try {
    const savedPrompt = localStorage.getItem(SHELL_STORAGE_KEYS.PROMPT);
    if (savedPrompt) settings.prompt = savedPrompt;

    const savedMode = parseExtractionMode(
      localStorage.getItem(SHELL_STORAGE_KEYS.EXTRACTION_MODE)
    );
    if (savedMode) settings.extractionMode = savedMode;

    const savedPreset = parsePresetId(
      localStorage.getItem(SHELL_STORAGE_KEYS.PRESET_ID)
    );
    if (savedPreset) settings.presetId = savedPreset;

    const savedTopic = localStorage.getItem(SHELL_STORAGE_KEYS.FOCUS_TOPIC);
    if (savedTopic) settings.focusTopic = savedTopic;

    const savedMinDuration = localStorage.getItem(
      SHELL_STORAGE_KEYS.MIN_DURATION
    );
    if (savedMinDuration) {
      settings.minDuration = parseInt(savedMinDuration, 10) || 30;
    }

    const savedMaxDuration = localStorage.getItem(
      SHELL_STORAGE_KEYS.MAX_DURATION
    );
    if (savedMaxDuration) {
      settings.maxDuration = parseInt(savedMaxDuration, 10) || 180;
    }

    const savedModel = localStorage.getItem(SHELL_STORAGE_KEYS.MODEL);
    if (savedModel) settings.whisperModel = savedModel;

    const savedLanguage = localStorage.getItem(SHELL_STORAGE_KEYS.LANGUAGE);
    if (savedLanguage) settings.language = savedLanguage;

    const savedLastVideo = localStorage.getItem(SHELL_STORAGE_KEYS.LAST_VIDEO);
    if (savedLastVideo) settings.lastVideoId = savedLastVideo;

    const savedLastVideoStored = localStorage.getItem(
      SHELL_STORAGE_KEYS.LAST_VIDEO_STORED
    );
    if (savedLastVideoStored) {
      settings.lastVideoStored =
        parseJsonSetting<CachedVideo>(savedLastVideoStored);
    }

    const savedLastClip = localStorage.getItem(SHELL_STORAGE_KEYS.LAST_CLIP);
    if (savedLastClip) {
      settings.lastClip = parseJsonSetting<LastAccessedClip>(savedLastClip);
    }
  } catch (e) {
    console.warn(
      '[workspace-persistence] Failed to read localStorage settings:',
      e
    );
  }

  return settings;
}

/**
 * Safely writes a single setting into localStorage.
 */
export function saveShellSetting(key: string, value: unknown): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    if (value === null || value === undefined) {
      localStorage.removeItem(key);
    } else if (typeof value === 'object') {
      localStorage.setItem(key, JSON.stringify(value));
    } else {
      localStorage.setItem(key, String(value));
    }
  } catch (e) {
    console.warn(`[workspace-persistence] Failed to save setting "${key}":`, e);
  }
}

function bindPersistedRef<T>(
  sourceRef: Ref<T> | undefined,
  storageKey: ShellStorageKey,
  unwatchList: Array<() => void>
): void {
  if (!sourceRef) return;
  unwatchList.push(watch(sourceRef, val => saveShellSetting(storageKey, val)));
}

/**
 * Hydrates shell state refs from localStorage and registers reactive watchers.
 * Returns an unbind cleanup function.
 */
export function bindShellPersistence(ctx: ShellPersistenceContext): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  const promptRepo: ShellPromptReactivityContext = {
    selectedPrompt: ctx.promptRepo?.selectedPrompt ?? ctx.selectedPrompt,
    extractionMode: ctx.promptRepo?.extractionMode ?? ctx.extractionMode,
    selectedPresetId: ctx.promptRepo?.selectedPresetId ?? ctx.selectedPresetId,
    focusTopic: ctx.promptRepo?.focusTopic ?? ctx.focusTopic,
    minDuration: ctx.promptRepo?.minDuration ?? ctx.minDuration,
    maxDuration: ctx.promptRepo?.maxDuration ?? ctx.maxDuration
  };

  const library: ShellLibraryReactivityContext = {
    whisperModel: ctx.library?.whisperModel ?? ctx.whisperModel,
    language: ctx.library?.language ?? ctx.language,
    lastAccessedVideoId:
      ctx.library?.lastAccessedVideoId ?? ctx.lastAccessedVideoId,
    lastAccessedVideoStored:
      ctx.library?.lastAccessedVideoStored ?? ctx.lastAccessedVideoStored,
    lastAccessedClip: ctx.library?.lastAccessedClip ?? ctx.lastAccessedClip
  };

  const saved = loadShellSettings();
  if (saved.prompt !== undefined && promptRepo.selectedPrompt) {
    promptRepo.selectedPrompt.value = saved.prompt;
  }
  if (saved.extractionMode !== undefined && promptRepo.extractionMode) {
    promptRepo.extractionMode.value = saved.extractionMode;
  }
  if (saved.presetId !== undefined && promptRepo.selectedPresetId) {
    promptRepo.selectedPresetId.value = saved.presetId;
  }
  if (saved.focusTopic !== undefined && promptRepo.focusTopic) {
    promptRepo.focusTopic.value = saved.focusTopic;
  }
  if (saved.minDuration !== undefined && promptRepo.minDuration) {
    promptRepo.minDuration.value = saved.minDuration;
  }
  if (saved.maxDuration !== undefined && promptRepo.maxDuration) {
    promptRepo.maxDuration.value = saved.maxDuration;
  }
  if (saved.whisperModel !== undefined && library.whisperModel) {
    library.whisperModel.value = saved.whisperModel;
  }
  if (saved.language !== undefined && library.language) {
    library.language.value = saved.language;
  }
  if (saved.lastVideoId !== undefined && library.lastAccessedVideoId) {
    library.lastAccessedVideoId.value = saved.lastVideoId;
  }
  if (
    saved.lastVideoStored !== undefined &&
    saved.lastVideoStored !== null &&
    library.lastAccessedVideoStored
  ) {
    library.lastAccessedVideoStored.value = saved.lastVideoStored;
  }
  if (
    saved.lastClip !== undefined &&
    saved.lastClip !== null &&
    library.lastAccessedClip
  ) {
    library.lastAccessedClip.value = saved.lastClip;
  }

  const unwatchList: Array<() => void> = [];
  bindPersistedRef(
    promptRepo.selectedPrompt,
    SHELL_STORAGE_KEYS.PROMPT,
    unwatchList
  );
  bindPersistedRef(
    promptRepo.extractionMode,
    SHELL_STORAGE_KEYS.EXTRACTION_MODE,
    unwatchList
  );
  bindPersistedRef(
    promptRepo.selectedPresetId,
    SHELL_STORAGE_KEYS.PRESET_ID,
    unwatchList
  );
  bindPersistedRef(
    promptRepo.focusTopic,
    SHELL_STORAGE_KEYS.FOCUS_TOPIC,
    unwatchList
  );
  bindPersistedRef(
    promptRepo.minDuration,
    SHELL_STORAGE_KEYS.MIN_DURATION,
    unwatchList
  );
  bindPersistedRef(
    promptRepo.maxDuration,
    SHELL_STORAGE_KEYS.MAX_DURATION,
    unwatchList
  );
  bindPersistedRef(library.whisperModel, SHELL_STORAGE_KEYS.MODEL, unwatchList);
  bindPersistedRef(library.language, SHELL_STORAGE_KEYS.LANGUAGE, unwatchList);

  return () => {
    unwatchList.forEach(unwatch => unwatch());
  };
}
