/**
 * shellPersistence — Lightweight workspace storage helpers for shell and
 * non-editor pages without pulling editor engines into the global entry bundle.
 */

import { effectScope, watch, type Ref } from 'vue';
import {
  MIN_HOOK_DURATION_SECONDS,
  getDefaultDurationBoundsForMode,
  getDefaultPresetIdForMode,
  isPresetCompatibleWithMode,
  isValidPromptPresetId
} from './promptPresets';
import { parseTranscriptionEngine } from './transcriptionEngines';
import {
  DEFAULT_WHISPER_MODEL,
  isLegacyWhisperModel,
  parseWhisperModel
} from './whisperModels';
import type {
  ContentMode,
  HookExtractionMode,
  HookIntentPreset,
  CachedVideo,
  LastAccessedClip,
  TranscriptionEngineId
} from '../types/clipper';

export const SHELL_STORAGE_KEYS = {
  PROMPT: 'yonru_prompt',
  CONTENT_MODE: 'yonru_content_mode',
  EXTRACTION_MODE: 'yonru_extraction_mode',
  PRESET_ID: 'yonru_preset_id',
  FOCUS_TOPIC: 'yonru_focus_topic',
  MIN_DURATION: 'yonru_min_duration',
  MAX_DURATION: 'yonru_max_duration',
  TRANSCRIPTION_ENGINE: 'yonru_transcription_engine',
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

function parseContentMode(raw: string | null): ContentMode | undefined {
  if (raw === 'podcast' || raw === 'gaming') {
    return raw;
  }
  return undefined;
}

function parseExtractionMode(
  raw: string | null
): HookExtractionMode | undefined {
  if (raw && VALID_EXTRACTION_MODES.has(raw)) {
    return raw as HookExtractionMode;
  }
  return undefined;
}

function parsePresetId(raw: string | null): HookIntentPreset | undefined {
  const normalized = raw?.trim().toLowerCase();
  if (isValidPromptPresetId(normalized)) {
    return normalized;
  }
  return undefined;
}

export interface ShellSettingsSchema {
  prompt?: string;
  contentMode?: ContentMode;
  extractionMode?: HookExtractionMode;
  presetId?: HookIntentPreset;
  focusTopic?: string;
  minDuration?: number;
  maxDuration?: number;
  transcriptionEngine?: TranscriptionEngineId;
  whisperModel?: string;
  language?: string;
  lastVideoId?: string;
  lastVideoStored?: CachedVideo | null;
  lastClip?: LastAccessedClip | null;
}

export interface ShellPromptReactivityContext {
  selectedPrompt?: Ref<string>;
  contentMode?: Ref<ContentMode>;
  extractionMode?: Ref<HookExtractionMode>;
  selectedPresetId?: Ref<HookIntentPreset>;
  focusTopic?: Ref<string>;
  minDuration?: Ref<number>;
  maxDuration?: Ref<number>;
}

export interface ShellLibraryReactivityContext {
  transcriptionEngine?: Ref<TranscriptionEngineId>;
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
  contentMode?: Ref<ContentMode>;
  extractionMode?: Ref<HookExtractionMode>;
  selectedPresetId?: Ref<HookIntentPreset>;
  focusTopic?: Ref<string>;
  minDuration?: Ref<number>;
  maxDuration?: Ref<number>;
  transcriptionEngine?: Ref<TranscriptionEngineId>;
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

    const savedContentMode = parseContentMode(
      localStorage.getItem(SHELL_STORAGE_KEYS.CONTENT_MODE)
    );
    if (savedContentMode) settings.contentMode = savedContentMode;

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
      const parsedMin = parseInt(savedMinDuration, 10);
      if (
        Number.isFinite(parsedMin) &&
        parsedMin >= MIN_HOOK_DURATION_SECONDS
      ) {
        settings.minDuration = parsedMin;
      }
    }

    const savedMaxDuration = localStorage.getItem(
      SHELL_STORAGE_KEYS.MAX_DURATION
    );
    if (savedMaxDuration) {
      const parsedMax = parseInt(savedMaxDuration, 10);
      if (
        Number.isFinite(parsedMax) &&
        parsedMax >= MIN_HOOK_DURATION_SECONDS
      ) {
        settings.maxDuration = parsedMax;
      }
    }

    const rawEngine = localStorage.getItem(
      SHELL_STORAGE_KEYS.TRANSCRIPTION_ENGINE
    );
    const savedEngine = parseTranscriptionEngine(rawEngine);
    const rawModel = localStorage.getItem(SHELL_STORAGE_KEYS.MODEL);
    const savedModel = parseWhisperModel(rawModel);

    if (isLegacyWhisperModel(rawModel)) {
      if (!savedEngine || savedEngine === 'faster-whisper') {
        settings.transcriptionEngine = 'tinyasr';
        localStorage.setItem(
          SHELL_STORAGE_KEYS.TRANSCRIPTION_ENGINE,
          'tinyasr'
        );
      } else {
        settings.transcriptionEngine = savedEngine;
      }
      settings.whisperModel = DEFAULT_WHISPER_MODEL;
      localStorage.setItem(SHELL_STORAGE_KEYS.MODEL, DEFAULT_WHISPER_MODEL);
    } else if (!savedEngine && savedModel) {
      // Preserve explicit power-user medium/large-v3 choices when engine key was absent.
      settings.transcriptionEngine = 'faster-whisper';
      settings.whisperModel = savedModel;
    } else {
      if (savedEngine) settings.transcriptionEngine = savedEngine;
      if (savedModel) settings.whisperModel = savedModel;
    }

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
  storageKey: ShellStorageKey
): void {
  if (!sourceRef) return;
  watch(sourceRef, val => saveShellSetting(storageKey, val));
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
    contentMode: ctx.promptRepo?.contentMode ?? ctx.contentMode,
    extractionMode: ctx.promptRepo?.extractionMode ?? ctx.extractionMode,
    selectedPresetId: ctx.promptRepo?.selectedPresetId ?? ctx.selectedPresetId,
    focusTopic: ctx.promptRepo?.focusTopic ?? ctx.focusTopic,
    minDuration: ctx.promptRepo?.minDuration ?? ctx.minDuration,
    maxDuration: ctx.promptRepo?.maxDuration ?? ctx.maxDuration
  };

  const library: ShellLibraryReactivityContext = {
    transcriptionEngine:
      ctx.library?.transcriptionEngine ?? ctx.transcriptionEngine,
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
  if (saved.contentMode !== undefined && promptRepo.contentMode) {
    promptRepo.contentMode.value = saved.contentMode;
  }
  if (saved.extractionMode !== undefined && promptRepo.extractionMode) {
    promptRepo.extractionMode.value = saved.extractionMode;
  }
  if (saved.presetId !== undefined && promptRepo.selectedPresetId) {
    promptRepo.selectedPresetId.value = saved.presetId;
  }
  if (promptRepo.contentMode && promptRepo.selectedPresetId) {
    const mode = promptRepo.contentMode.value;
    if (!isPresetCompatibleWithMode(promptRepo.selectedPresetId.value, mode)) {
      promptRepo.selectedPresetId.value = getDefaultPresetIdForMode(mode);
    }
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
  if (
    saved.contentMode === 'gaming' &&
    saved.minDuration === undefined &&
    saved.maxDuration === undefined
  ) {
    const defaults = getDefaultDurationBoundsForMode('gaming');
    if (promptRepo.minDuration) promptRepo.minDuration.value = defaults.min;
    if (promptRepo.maxDuration) promptRepo.maxDuration.value = defaults.max;
  }
  if (saved.transcriptionEngine !== undefined && library.transcriptionEngine) {
    library.transcriptionEngine.value = saved.transcriptionEngine;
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

  const scope = effectScope(true);
  scope.run(() => {
    bindPersistedRef(promptRepo.selectedPrompt, SHELL_STORAGE_KEYS.PROMPT);
    bindPersistedRef(promptRepo.contentMode, SHELL_STORAGE_KEYS.CONTENT_MODE);
    bindPersistedRef(
      promptRepo.extractionMode,
      SHELL_STORAGE_KEYS.EXTRACTION_MODE
    );
    bindPersistedRef(promptRepo.selectedPresetId, SHELL_STORAGE_KEYS.PRESET_ID);
    bindPersistedRef(promptRepo.focusTopic, SHELL_STORAGE_KEYS.FOCUS_TOPIC);
    bindPersistedRef(promptRepo.minDuration, SHELL_STORAGE_KEYS.MIN_DURATION);
    bindPersistedRef(promptRepo.maxDuration, SHELL_STORAGE_KEYS.MAX_DURATION);
    bindPersistedRef(
      library.transcriptionEngine,
      SHELL_STORAGE_KEYS.TRANSCRIPTION_ENGINE
    );
    bindPersistedRef(library.whisperModel, SHELL_STORAGE_KEYS.MODEL);
    bindPersistedRef(library.language, SHELL_STORAGE_KEYS.LANGUAGE);
  });

  return () => {
    scope.stop();
  };
}
