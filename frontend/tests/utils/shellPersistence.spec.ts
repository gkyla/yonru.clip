import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, nextTick, onMounted, ref } from 'vue';
import {
  SHELL_STORAGE_KEYS,
  loadShellSettings,
  saveShellSetting,
  bindShellPersistence
} from '../../app/utils/shellPersistence';
import type {
  CachedVideo,
  HookIntentPreset,
  LastAccessedClip
} from '../../app/types/clipper';

describe('shellPersistence Unit Tests', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('loads empty settings when localStorage is empty', () => {
    expect(loadShellSettings()).toEqual({});
  });

  it('saves and loads shell storage keys and recovers from corrupt JSON', () => {
    saveShellSetting(SHELL_STORAGE_KEYS.PROMPT, 'viral-prompt.json');
    saveShellSetting(SHELL_STORAGE_KEYS.EXTRACTION_MODE, 'custom');
    saveShellSetting(SHELL_STORAGE_KEYS.PRESET_ID, 'humor');
    saveShellSetting(SHELL_STORAGE_KEYS.FOCUS_TOPIC, 'AI hardware');
    saveShellSetting(SHELL_STORAGE_KEYS.MIN_DURATION, 45);
    saveShellSetting(SHELL_STORAGE_KEYS.MAX_DURATION, 120);
    saveShellSetting(SHELL_STORAGE_KEYS.MODEL, 'large-v3');
    saveShellSetting(SHELL_STORAGE_KEYS.LAST_VIDEO, 'vid-123');
    saveShellSetting(SHELL_STORAGE_KEYS.LAST_VIDEO_STORED, {
      folder_name: 'folder-a',
      video_id: 'vid-123',
      title: 'Demo Video',
      duration: 90,
      has_hooks: true,
      has_transcript: true
    });
    saveShellSetting(SHELL_STORAGE_KEYS.LAST_CLIP, {
      folder: 'folder-a',
      clip_id: 'clip-1',
      title: 'Clip One'
    });

    const settings = loadShellSettings();
    expect(settings.prompt).toBe('viral-prompt.json');
    expect(settings.extractionMode).toBe('custom');
    expect(settings.presetId).toBe('humor');
    expect(settings.focusTopic).toBe('AI hardware');
    expect(settings.minDuration).toBe(45);
    expect(settings.maxDuration).toBe(120);
    expect(settings.whisperModel).toBe('large-v3');
    expect(settings.lastVideoId).toBe('vid-123');
    expect(settings.lastVideoStored?.title).toBe('Demo Video');
    expect(settings.lastClip?.clip_id).toBe('clip-1');

    // Null/undefined removes key
    saveShellSetting(SHELL_STORAGE_KEYS.FOCUS_TOPIC, null);
    expect(localStorage.getItem(SHELL_STORAGE_KEYS.FOCUS_TOPIC)).toBeNull();

    // Corrupt JSON recovers to null rather than throwing
    localStorage.setItem(SHELL_STORAGE_KEYS.LAST_VIDEO_STORED, '{bad-json');
    localStorage.setItem(SHELL_STORAGE_KEYS.LAST_CLIP, '{bad-json');
    const recovered = loadShellSettings();
    expect(recovered.lastVideoStored).toBeNull();
    expect(recovered.lastClip).toBeNull();
  });

  it('hydrates shell refs, persists mutations reactively, and stops on unbind', async () => {
    localStorage.setItem(SHELL_STORAGE_KEYS.PROMPT, 'saved.json');
    localStorage.setItem(SHELL_STORAGE_KEYS.MIN_DURATION, '60');
    localStorage.setItem(SHELL_STORAGE_KEYS.MODEL, 'large-v3');

    const selectedPrompt = ref('prompt.json');
    const extractionMode = ref<'preset' | 'custom'>('preset');
    const selectedPresetId = ref<
      'auto' | 'humor' | 'educational' | 'storytelling' | 'debate'
    >('auto');
    const focusTopic = ref('');
    const minDuration = ref(30);
    const maxDuration = ref(180);
    const whisperModel = ref('medium');
    const lastAccessedVideoId = ref<string | null>(null);
    const lastAccessedVideoStored = ref<CachedVideo | null>(null);
    const lastAccessedClip = ref<LastAccessedClip | null>(null);

    const unbind = bindShellPersistence({
      promptRepo: {
        selectedPrompt,
        extractionMode,
        selectedPresetId,
        focusTopic,
        minDuration,
        maxDuration
      },
      library: {
        whisperModel,
        lastAccessedVideoId,
        lastAccessedVideoStored,
        lastAccessedClip
      }
    });

    expect(selectedPrompt.value).toBe('saved.json');
    expect(minDuration.value).toBe(60);
    expect(whisperModel.value).toBe('large-v3');

    whisperModel.value = 'medium';
    focusTopic.value = 'Compilers';
    await nextTick();

    expect(localStorage.getItem(SHELL_STORAGE_KEYS.MODEL)).toBe('medium');
    expect(localStorage.getItem(SHELL_STORAGE_KEYS.FOCUS_TOPIC)).toBe(
      'Compilers'
    );

    unbind();
    whisperModel.value = 'large-v3';
    await nextTick();
    expect(localStorage.getItem(SHELL_STORAGE_KEYS.MODEL)).toBe('medium');
  });

  it('migrates legacy tiny/base/small localStorage entries to tinyasr + medium and preserves explicit medium/large-v3', () => {
    for (const legacy of ['tiny', 'base', 'small']) {
      localStorage.clear();
      localStorage.setItem(SHELL_STORAGE_KEYS.MODEL, legacy);
      localStorage.setItem(
        SHELL_STORAGE_KEYS.TRANSCRIPTION_ENGINE,
        'faster-whisper'
      );
      const migrated = loadShellSettings();
      expect(migrated.transcriptionEngine).toBe('tinyasr');
      expect(migrated.whisperModel).toBe('medium');
      expect(
        localStorage.getItem(SHELL_STORAGE_KEYS.TRANSCRIPTION_ENGINE)
      ).toBe('tinyasr');
      expect(localStorage.getItem(SHELL_STORAGE_KEYS.MODEL)).toBe('medium');
    }

    localStorage.clear();
    localStorage.setItem(SHELL_STORAGE_KEYS.MODEL, 'large-v3');
    const preserved = loadShellSettings();
    expect(preserved.transcriptionEngine).toBe('faster-whisper');
    expect(preserved.whisperModel).toBe('large-v3');
  });

  it('ignores invalid whisperModel values when loading shell settings', () => {
    localStorage.setItem(SHELL_STORAGE_KEYS.MODEL, 'invalid-model');
    expect(loadShellSettings().whisperModel).toBeUndefined();
  });

  it('keeps shell watchers alive in a detached scope when the caller component unmounts', async () => {
    const whisperModel = ref('base');
    const cleanupFns: Array<() => void> = [];

    const TransientCaller = defineComponent({
      setup() {
        onMounted(() => {
          cleanupFns.push(
            bindShellPersistence({
              library: { whisperModel }
            })
          );
        });
        return () => null;
      }
    });

    const wrapper = mount(TransientCaller);
    await nextTick();
    wrapper.unmount();

    whisperModel.value = 'medium';
    await nextTick();
    expect(localStorage.getItem(SHELL_STORAGE_KEYS.MODEL)).toBe('medium');

    const unbind = cleanupFns[0];
    expect(unbind).toBeTypeOf('function');
    unbind?.();
    whisperModel.value = 'tiny';
    await nextTick();
    expect(localStorage.getItem(SHELL_STORAGE_KEYS.MODEL)).toBe('medium');
  });

  it('persists contentMode, accepts 5s minDuration, and reconciles incompatible preset IDs', async () => {
    localStorage.setItem(SHELL_STORAGE_KEYS.CONTENT_MODE, 'gaming');
    localStorage.setItem(SHELL_STORAGE_KEYS.PRESET_ID, 'humor');
    localStorage.setItem(SHELL_STORAGE_KEYS.MIN_DURATION, '5');
    localStorage.setItem(SHELL_STORAGE_KEYS.MAX_DURATION, '45');

    const loaded = loadShellSettings();
    expect(loaded.contentMode).toBe('gaming');
    expect(loaded.minDuration).toBe(5);
    expect(loaded.maxDuration).toBe(45);

    const contentMode = ref<'podcast' | 'gaming'>('podcast');
    const selectedPresetId = ref<HookIntentPreset>('auto');
    const minDuration = ref(30);
    const maxDuration = ref(180);

    const unbind = bindShellPersistence({
      promptRepo: {
        contentMode,
        selectedPresetId,
        minDuration,
        maxDuration
      }
    });

    expect(contentMode.value).toBe('gaming');
    expect(selectedPresetId.value).toBe('gaming_all');
    expect(minDuration.value).toBe(5);
    expect(maxDuration.value).toBe(45);

    contentMode.value = 'podcast';
    await nextTick();
    expect(localStorage.getItem(SHELL_STORAGE_KEYS.CONTENT_MODE)).toBe(
      'podcast'
    );
    unbind();

    // Reject durations below 5s when loading from storage
    localStorage.setItem(SHELL_STORAGE_KEYS.MIN_DURATION, '3');
    expect(loadShellSettings().minDuration).toBeUndefined();

    // Restoring gaming mode without saved durations applies 15-60s defaults
    localStorage.clear();
    localStorage.setItem(SHELL_STORAGE_KEYS.CONTENT_MODE, 'gaming');
    const gMode = ref<'podcast' | 'gaming'>('podcast');
    const gMin = ref(30);
    const gMax = ref(180);
    const unbindGaming = bindShellPersistence({
      promptRepo: { contentMode: gMode, minDuration: gMin, maxDuration: gMax }
    });
    expect(gMode.value).toBe('gaming');
    expect(gMin.value).toBe(15);
    expect(gMax.value).toBe(60);
    unbindGaming();
  });

  it('ignores legacy yonru_language in localStorage and does not persist it', () => {
    localStorage.setItem('yonru_language', 'id');

    const loaded = loadShellSettings();
    expect('language' in loaded).toBe(false);
    expect('LANGUAGE' in SHELL_STORAGE_KEYS).toBe(false);

    const whisperModel = ref('medium');
    const unbind = bindShellPersistence({
      library: { whisperModel }
    });

    expect(localStorage.getItem('yonru_language')).toBe('id');
    unbind();
  });
});
