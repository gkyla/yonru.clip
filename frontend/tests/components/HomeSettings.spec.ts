// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { enableAutoUnmount, mount, flushPromises } from '@vue/test-utils';
import { computed, nextTick, ref } from 'vue';
import HomeSettings from '../../app/components/HomeSettings.vue';
import { HOOK_DISCOVERY_MODELS } from '../../app/utils/hookDiscoveryModels';
import { isPrerequisiteMissing } from '../../app/utils/systemDiagnostics';
import {
  CATALOG_KEYS,
  getWorkspaceCatalogCache
} from '../../app/utils/workspaceCatalogCache';
import { useRouter, useRoute } from '#imports';
import type { PipelineErrorDetail } from '../../app/types/clipper';

// Mock useClipperState
const mockSettingsScrollTarget = ref<string | null>(null);
const mockSystemHealth = ref<any>({});
const mockHealthError = ref<string | null>(null);
const mockHardwareProfile = ref<any>(null);
const mockDetectingHardware = ref(false);
const mockHardwareError = ref<string | null>(null);
const mockDetectHardwareProfile = vi.fn();
const mockTranscriptionEngine = ref<'faster-whisper' | 'tinyasr'>(
  'faster-whisper'
);
const mockWhisperModel = ref('base');
const mockGeminiModel = ref('gemini-3.5-flash-lite');
const mockGeminiThinkingLevel = ref('auto');
const mockShowToast = vi.fn();
const mockCheckSystemHealth = vi.fn();
const mockJobErrorDetail = ref<PipelineErrorDetail | null>(null);
const mockClearJobError = vi.fn();
const mockInvalidateSystemHealthCache = vi.fn(() => {
  getWorkspaceCatalogCache().invalidate(CATALOG_KEYS.systemHealth);
});

vi.mock('../../app/composables/useWorkspaceShell', () => ({
  useWorkspaceShell: () => ({
    systemHealth: mockSystemHealth,
    checkingHealth: ref(false),
    healthError: mockHealthError,
    isAnyPrerequisiteMissing: computed(() =>
      isPrerequisiteMissing(mockSystemHealth.value)
    ),
    settingsScrollTarget: mockSettingsScrollTarget,
    hardwareProfile: mockHardwareProfile,
    detectingHardware: mockDetectingHardware,
    hardwareError: mockHardwareError,
    detectHardwareProfile: mockDetectHardwareProfile,
    transcriptionEngine: mockTranscriptionEngine,
    whisperModel: mockWhisperModel,
    geminiModel: mockGeminiModel,
    geminiThinkingLevel: mockGeminiThinkingLevel,
    hookDiscoveryModels: HOOK_DISCOVERY_MODELS,
    language: ref('auto'),
    whisperModels: [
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
    ],
    showToast: mockShowToast,
    jobErrorDetail: mockJobErrorDetail,
    clearJobError: mockClearJobError,
    checkSystemHealth: mockCheckSystemHealth,
    invalidateSystemHealthCache: mockInvalidateSystemHealthCache
  })
}));

describe('HomeSettings Component', () => {
  enableAutoUnmount(afterEach);
  let mockEnvConfig = 'key_1, key_2';

  beforeEach(async () => {
    localStorage.clear();
    await useRouter().replace({ query: {} });
    useState<number>('transcriptionEngineSyncVersion', () => 0).value = 0;
    useState<number>('whisperModelSyncVersion', () => 0).value = 0;
    mockEnvConfig = 'key_1, key_2';
    mockSettingsScrollTarget.value = null;
    mockSystemHealth.value = {};
    mockHealthError.value = null;
    mockHardwareError.value = null;
    mockTranscriptionEngine.value = 'faster-whisper';
    mockWhisperModel.value = 'base';
    mockGeminiModel.value = 'gemini-3.5-flash-lite';
    mockGeminiThinkingLevel.value = 'auto';
    mockShowToast.mockClear();
    mockJobErrorDetail.value = null;
    mockClearJobError.mockClear();
    mockCheckSystemHealth.mockClear();
    mockInvalidateSystemHealthCache.mockClear();

    // Mock global $fetch to return mock settings
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (urlStr.includes('/api/system-settings')) {
          return Promise.resolve({
            settings: {
              GEMINI_API_KEY: mockEnvConfig,
              FFMPEG_PATH: '',
              NODE_PATH: ''
            }
          });
        }
        if (urlStr.includes('/api/cookies-status')) {
          return Promise.resolve({
            exists: false,
            size_bytes: 0,
            last_modified: null
          });
        }
        return Promise.resolve({});
      })
    );
  });

  it('populates keysList from plain comma-separated string on mount', async () => {
    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();

    const vm = wrapper.vm as any;
    expect(vm.keysList).toBeDefined();
    expect(vm.keysList.length).toBe(2);
    expect(vm.keysList[0].value).toBe('key_1');
    expect(vm.keysList[0].title).toBe('');
    expect(vm.keysList[1].value).toBe('key_2');
  });

  it('populates keysList from JSON formatted key configuration', async () => {
    mockEnvConfig =
      '[{"title":"Work Key","value":"key_work"},{"title":"Home Key","value":"key_home"}]';
    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();
    const vm = wrapper.vm as any;

    expect(vm.keysList.length).toBe(2);
    expect(vm.keysList[0].value).toBe('key_work');
    expect(vm.keysList[0].title).toBe('Work Key');
    expect(vm.keysList[1].value).toBe('key_home');
    expect(vm.keysList[1].title).toBe('Home Key');
  });

  it('can dynamically add and remove fallback keys', async () => {
    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();
    const vm = wrapper.vm as any;

    expect(vm.keysList.length).toBe(2);

    // Add key
    vm.addKey();
    expect(vm.keysList.length).toBe(3);
    expect(vm.keysList[2].value).toBe('');
    expect(vm.keysList[2].title).toBe('');

    // Remove key
    vm.removeKey(0);
    expect(vm.keysList.length).toBe(2);
    expect(vm.keysList[0].value).toBe('key_2');
  });

  it('can reorder keys dynamically using moveKey and triggers activeFlash animation states', async () => {
    mockEnvConfig =
      '[{"title":"First","value":"k1"},{"title":"Second","value":"k2"},{"title":"Third","value":"k3"}]';
    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();
    const vm = wrapper.vm as any;

    expect(vm.keysList[0].value).toBe('k1');
    expect(vm.keysList[1].value).toBe('k2');

    vi.useFakeTimers();

    // Move second key up
    vm.moveKey(1, -1);
    expect(vm.keysList[0].value).toBe('k2');
    expect(vm.keysList[0].title).toBe('Second');
    expect(vm.keysList[0].activeFlash).toBe(true);
    expect(vm.keysList[1].value).toBe('k1');
    expect(vm.keysList[1].title).toBe('First');
    expect(vm.keysList[1].activeFlash).toBe(true);

    // Fast-forward cooldown timers
    vi.advanceTimersByTime(600);
    expect(vm.keysList[0].activeFlash).toBe(false);
    expect(vm.keysList[1].activeFlash).toBe(false);

    // Move first key down
    vm.moveKey(0, 1);
    expect(vm.keysList[0].value).toBe('k1');
    expect(vm.keysList[1].value).toBe('k2');

    vi.useRealTimers();
  });

  it('supports drag-and-drop interactions to reorder keys', async () => {
    mockEnvConfig =
      '[{"title":"First","value":"k1"},{"title":"Second","value":"k2"}]';
    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();
    const vm = wrapper.vm as any;

    expect(vm.draggedIndex).toBeNull();
    expect(vm.keysList[0].value).toBe('k1');
    expect(vm.keysList[1].value).toBe('k2');

    // Simulate dragstart
    const mockDataTransfer = {
      effectAllowed: '',
      setData: vi.fn()
    };
    const dragStartEvent = {
      dataTransfer: mockDataTransfer
    } as unknown as DragEvent;

    vm.dragStart(0, dragStartEvent);
    expect(vm.draggedIndex).toBe(0);
    expect(mockDataTransfer.effectAllowed).toBe('move');
    expect(mockDataTransfer.setData).toHaveBeenCalledWith('text/plain', '0');

    vi.useFakeTimers();

    // Simulate dragenter on index 1 (swapping index 0 and 1)
    vm.dragEnter(1);
    expect(vm.keysList[0].value).toBe('k2');
    expect(vm.keysList[1].value).toBe('k1');
    expect(vm.draggedIndex).toBe(1);
    expect(vm.keysList[0].activeFlash).toBe(true);
    expect(vm.keysList[1].activeFlash).toBe(true);

    // Fast-forward cooldown timers
    vi.advanceTimersByTime(600);
    expect(vm.keysList[0].activeFlash).toBe(false);
    expect(vm.keysList[1].activeFlash).toBe(false);

    // Simulate dragenter on the same index (should do nothing)
    vm.dragEnter(1);
    expect(vm.keysList[0].value).toBe('k2');
    expect(vm.keysList[1].value).toBe('k1');

    // Simulate dragend
    vm.dragEnd();
    expect(vm.draggedIndex).toBeNull();

    vi.useRealTimers();
  });

  it('tracks hasUnsavedChanges when keys list is modified, added, or saved', async () => {
    mockEnvConfig = '[{"title":"First","value":"k1"}]';
    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();
    const vm = wrapper.vm as any;

    // Initial state: no unsaved changes
    expect(vm.hasUnsavedChanges).toBe(false);

    // Add key: has unsaved changes
    vm.addKey();
    expect(vm.hasUnsavedChanges).toBe(true);

    // Remove the added key: back to no unsaved changes
    vm.removeKey(1);
    expect(vm.hasUnsavedChanges).toBe(false);

    // Modify existing key value: has unsaved changes
    vm.keysList[0].value = 'k1_modified';
    expect(vm.hasUnsavedChanges).toBe(true);

    // Save: back to no unsaved changes
    await vm.saveApiKeys();
    expect(vm.hasUnsavedChanges).toBe(false);
  });

  it('prevents rapid double-swap glitch loops of the same elements', async () => {
    mockEnvConfig =
      '[{"title":"First","value":"k1"},{"title":"Second","value":"k2"}]';
    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();
    const vm = wrapper.vm as any;

    vi.useFakeTimers();

    // Start drag on index 0
    vm.dragStart(0, {
      dataTransfer: { effectAllowed: '', setData: vi.fn() }
    } as any);

    // First swap: enter index 1
    vm.dragEnter(1);
    expect(vm.keysList[0].value).toBe('k2');
    expect(vm.keysList[1].value).toBe('k1');

    // Rapid swap back: immediate dragenter on index 0 (within 50ms)
    vi.advanceTimersByTime(50);
    vm.dragEnter(0);
    // Should NOT swap back yet due to the rapid-swap cooldown
    expect(vm.keysList[0].value).toBe('k2');
    expect(vm.keysList[1].value).toBe('k1');

    // Swap back after cooldown: dragenter on index 0 after 200ms total (50ms + 150ms)
    vi.advanceTimersByTime(150);
    vm.dragEnter(0);
    // Should now successfully swap back
    expect(vm.keysList[0].value).toBe('k1');
    expect(vm.keysList[1].value).toBe('k2');

    vi.useRealTimers();
  });

  it('initializes default active tab to api, handles switchTab, and normalizes legacy tabs to system', async () => {
    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    const vm = wrapper.vm as any;
    expect(vm.activeTab).toBe('api');
    expect(vm.sections.map((s: any) => s.id)).toEqual([
      'api',
      'whisper',
      'cookies',
      'system'
    ]);

    expect(vm.normalizeTab('health')).toBe('system');
    expect(vm.normalizeTab('env')).toBe('system');
    expect(vm.normalizeTab('settings-health')).toBe('system');
    expect(vm.normalizeTab('settings-env')).toBe('system');
    expect(vm.normalizeTab('transcription')).toBe('whisper');

    vm.switchTab('whisper');
    expect(vm.activeTab).toBe('whisper');

    vm.switchTab('cookies');
    expect(vm.activeTab).toBe('cookies');

    vm.switchTab('system');
    expect(vm.activeTab).toBe('system');
  });

  it('syncs active tab when settingsScrollTarget changes including legacy health/env targets', async () => {
    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    const vm = wrapper.vm as any;
    expect(vm.activeTab).toBe('api');

    mockSettingsScrollTarget.value = 'settings-health';
    await wrapper.vm.$nextTick();
    await flushPromises();
    expect(vm.activeTab).toBe('system');
    expect(mockSettingsScrollTarget.value).toBeNull();

    mockSettingsScrollTarget.value = 'settings-env';
    await wrapper.vm.$nextTick();
    await flushPromises();
    expect(vm.activeTab).toBe('system');

    mockSettingsScrollTarget.value = 'settings-whisper';
    await wrapper.vm.$nextTick();
    await flushPromises();
    expect(vm.activeTab).toBe('whisper');
  });

  it('routes missing prerequisite alert banner to system or api and ignores missing cookies', async () => {
    mockSystemHealth.value = {
      ffmpeg: { status: 'OK', path: '/usr/bin/ffmpeg' },
      node: { status: 'OK', path: '/usr/bin/node' },
      python_env: { status: 'OK', active: true },
      gemini_api: { status: 'Configured', has_key: true },
      cookies: { status: 'Not Configured', exists: false }
    };

    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });
    await flushPromises();

    // Optional cookies never trigger alert banner
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);

    // Missing Gemini API Key routes to AI Model tab
    mockSystemHealth.value = {
      ...mockSystemHealth.value,
      gemini_api: { status: 'Missing', has_key: false }
    };
    await wrapper.vm.$nextTick();
    const apiBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Configure API Key'));
    expect(apiBtn).toBeDefined();
    await apiBtn!.trigger('click');
    expect((wrapper.vm as any).activeTab).toBe('api');

    // Missing local tool routes to System tab
    mockSystemHealth.value = {
      ...mockSystemHealth.value,
      ffmpeg: { status: 'Missing', path: '' }
    };
    await wrapper.vm.$nextTick();
    const sysBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Review System Tools'));
    expect(sysBtn).toBeDefined();
    await sysBtn!.trigger('click');
    expect((wrapper.vm as any).activeTab).toBe('system');
  });

  it('tests API keys against /api/validate-gemini-key and updates status correctly', async () => {
    mockEnvConfig =
      '[{"title":"Main","value":"AIzaSy_valid_key"},{"title":"Alt","value":"AIzaSy_invalid_key"}]';

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (urlStr.includes('/api/system-settings')) {
          return Promise.resolve({
            settings: {
              GEMINI_API_KEY: mockEnvConfig,
              FFMPEG_PATH: '',
              NODE_PATH: ''
            }
          });
        }
        if (urlStr.includes('/api/cookies-status')) {
          return Promise.resolve({
            exists: false,
            size_bytes: 0,
            last_modified: null
          });
        }
        if (urlStr.includes('/api/validate-gemini-key')) {
          return Promise.resolve({
            status: 'invalid',
            results: [
              {
                key: 'AIzaSy_valid_key',
                status: 'valid',
                error: null,
                raw_error: null
              },
              {
                key: 'AIzaSy_invalid_key',
                status: 'invalid',
                error: 'Permission Denied (403): Project access is denied.',
                raw_error: '403 PERMISSION_DENIED: project 123'
              }
            ]
          });
        }
        return Promise.resolve({});
      })
    );

    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();
    const vm = wrapper.vm as any;

    expect(vm.keysList.length).toBe(2);
    expect(vm.keysList[0].status).toBe('idle');
    expect(vm.keysList[1].status).toBe('idle');

    await vm.testApiKeys();

    expect(vm.keysList[0].status).toBe('valid');
    expect(vm.keysList[0].error).toBe('');
    expect(vm.keysList[1].status).toBe('invalid');
    expect(vm.keysList[1].error).toContain('Permission Denied');
    expect(vm.keysList[1].raw_error).toContain('403 PERMISSION_DENIED');
    expect(vm.keysList[1].showRawError).toBe(false);

    // Toggle details
    vm.keysList[1].showRawError = true;
    expect(vm.keysList[1].showRawError).toBe(true);

    expect(vm.testResult.status).toBe('invalid');
  });

  it('marks key status as unavailable (Service Busy) instead of invalid when Gemini returns 503', async () => {
    mockEnvConfig = '[{"title":"Main","value":"AIzaSy_healthy_key"}]';

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation(url => {
        const urlStr = String(url);
        if (urlStr.includes('/api/system-settings')) {
          return Promise.resolve({
            settings: {
              GEMINI_API_KEY: mockEnvConfig,
              FFMPEG_PATH: '',
              NODE_PATH: ''
            }
          });
        }
        if (urlStr.includes('/api/cookies-status')) {
          return Promise.resolve({
            exists: false,
            size_bytes: 0,
            last_modified: null
          });
        }
        if (urlStr.includes('/api/validate-gemini-key')) {
          return Promise.resolve({
            status: 'unavailable',
            results: [
              {
                key: 'AIzaSy_healthy_key',
                status: 'unavailable',
                error:
                  'Gemini is experiencing high demand (503) for Gemini 3.5 Flash-Lite.',
                raw_error: '503 UNAVAILABLE'
              }
            ]
          });
        }
        return Promise.resolve({});
      })
    );

    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();

    const aiModelTabBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('AI Model'));
    expect(aiModelTabBtn).toBeDefined();
    await aiModelTabBtn!.trigger('click');
    await flushPromises();

    const testConnectionsBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Test Connections'));
    expect(testConnectionsBtn).toBeDefined();
    await testConnectionsBtn!.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Service Busy');
    expect(wrapper.text()).toContain('Gemini service temporarily unavailable');
    expect(wrapper.text()).not.toContain('Connection check failed');
    expect(wrapper.html()).toContain('bg-amber-500/10');
  });

  it('marks key status as unavailable instead of invalid when validate-gemini-key fails with a network error', async () => {
    mockEnvConfig = '[{"title":"Main","value":"AIzaSy_healthy_key"}]';

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation(url => {
        const urlStr = String(url);
        if (urlStr.includes('/api/system-settings')) {
          return Promise.resolve({
            settings: {
              GEMINI_API_KEY: mockEnvConfig,
              FFMPEG_PATH: '',
              NODE_PATH: ''
            }
          });
        }
        if (urlStr.includes('/api/cookies-status')) {
          return Promise.resolve({
            exists: false,
            size_bytes: 0,
            last_modified: null
          });
        }
        if (urlStr.includes('/api/validate-gemini-key')) {
          return Promise.reject(new Error('Network timeout'));
        }
        return Promise.resolve({});
      })
    );

    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();

    const aiModelTabBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('AI Model'));
    expect(aiModelTabBtn).toBeDefined();
    await aiModelTabBtn!.trigger('click');
    await flushPromises();

    const testConnectionsBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Test Connections'));
    expect(testConnectionsBtn).toBeDefined();
    await testConnectionsBtn!.trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Service Busy');
    expect(wrapper.text()).toContain('Gemini service temporarily unavailable');
    expect(wrapper.text()).not.toContain('Connection check failed');
    expect(wrapper.text()).not.toContain('Invalid');
  });

  function stubProgressiveSettingsFetch(
    onValidate: (keyValue: string) => Promise<unknown>
  ) {
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (urlStr.includes('/api/system-settings')) {
          return Promise.resolve({
            settings: {
              GEMINI_API_KEY: mockEnvConfig,
              FFMPEG_PATH: '',
              NODE_PATH: ''
            }
          });
        }
        if (urlStr.includes('/api/cookies-status')) {
          return Promise.resolve({
            exists: false,
            size_bytes: 0,
            last_modified: null
          });
        }
        if (urlStr.includes('/api/validate-gemini-key')) {
          const body = options?.body as { api_key?: string } | undefined;
          const parsed = JSON.parse(String(body?.api_key ?? '[]')) as Array<{
            value: string;
          }>;
          expect(parsed).toHaveLength(1);
          return onValidate(parsed[0]?.value ?? '');
        }
        return Promise.resolve({});
      })
    );
  }

  function stubConnectionCheckFetch(config: {
    model: string;
    keyValue?: string;
    onPut?: () => Promise<unknown>;
    onValidate?: () => Promise<unknown>;
  }) {
    const keyVal = config.keyValue ?? 'AIzaSy_valid_key';
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (
          urlStr.includes('/api/system-settings') &&
          options?.method === 'PUT'
        ) {
          return config.onPut
            ? config.onPut()
            : Promise.resolve({ status: 'ok' });
        }
        if (urlStr.includes('/api/system-settings')) {
          return Promise.resolve({
            settings: {
              GEMINI_API_KEY: JSON.stringify([
                { title: 'Main', value: keyVal }
              ]),
              GEMINI_MODEL: config.model,
              FFMPEG_PATH: '',
              NODE_PATH: ''
            }
          });
        }
        if (urlStr.includes('/api/cookies-status')) {
          return Promise.resolve({
            exists: false,
            size_bytes: 0,
            last_modified: null
          });
        }
        if (urlStr.includes('/api/validate-gemini-key')) {
          return config.onValidate
            ? config.onValidate()
            : Promise.resolve({
                status: 'valid',
                results: [
                  {
                    key: keyVal,
                    status: 'valid',
                    error: null,
                    raw_error: null
                  }
                ]
              });
        }
        return Promise.resolve({});
      })
    );
  }

  async function clickTestConnections(
    wrapper: ReturnType<typeof mount<typeof HomeSettings>>
  ) {
    const btn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Test Connections'));
    expect(btn).toBeDefined();
    await btn!.trigger('click');
    await flushPromises();
    return btn!;
  }

  it('updates each key status immediately as its response returns instead of waiting for all keys', async () => {
    mockEnvConfig =
      '[{"title":"Slow Key","value":"AIzaSy_slow_valid"},{"title":"Fast Key","value":"AQ.Ab8RN_fast_bad"}]';

    const pendingByKey = new Map<string, (val: unknown) => void>();
    const validatedKeys: string[] = [];

    stubProgressiveSettingsFetch(keyValue => {
      validatedKeys.push(keyValue);
      return new Promise(resolve => {
        pendingByKey.set(keyValue, resolve);
      });
    });

    const wrapper = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();

    await clickTestConnections(wrapper);

    expect(validatedKeys).toEqual(['AIzaSy_slow_valid', 'AQ.Ab8RN_fast_bad']);
    const initialCards = wrapper.findAll('[draggable="true"]');
    expect(initialCards[0]?.text()).toContain('Testing...');
    expect(initialCards[1]?.text()).toContain('Testing...');

    // Fast key finishes first and shows Invalid immediately while slow key is still Testing...
    pendingByKey.get('AQ.Ab8RN_fast_bad')!({
      status: 'invalid',
      results: [
        {
          key: 'AQ.Ab8RN_fast_bad',
          status: 'invalid',
          error: 'Your Gemini API key contains unsupported characters.',
          raw_error:
            'API key contains non-ASCII characters: U+00E5 at position 10.'
        }
      ]
    });
    await flushPromises();

    const midCards = wrapper.findAll('[draggable="true"]');
    expect(midCards[1]?.text()).toContain('Invalid');
    expect(midCards[1]?.text()).toContain('unsupported characters');
    expect(midCards[0]?.text()).toContain('Testing...');

    // Now the slower key finishes.
    pendingByKey.get('AIzaSy_slow_valid')!({
      status: 'valid',
      results: [
        {
          key: 'AIzaSy_slow_valid',
          status: 'valid',
          error: null,
          raw_error: null
        }
      ]
    });
    await flushPromises();

    const finalCards = wrapper.findAll('[draggable="true"]');
    expect(finalCards[0]?.text()).toContain('Valid');
    expect(finalCards[0]?.text()).not.toContain('Testing...');
    expect(wrapper.text()).toContain('Connection check failed');
  });

  it('isolates per-key network failures without failing valid keys', async () => {
    mockEnvConfig =
      '[{"title":"Main","value":"AIzaSy_ok_key"},{"title":"Backup","value":"AIzaSy_timeout_key"}]';

    stubProgressiveSettingsFetch(keyValue => {
      if (keyValue === 'AIzaSy_ok_key') {
        return Promise.resolve({
          status: 'valid',
          results: [
            {
              key: 'AIzaSy_ok_key',
              status: 'valid',
              error: null,
              raw_error: null
            }
          ]
        });
      }
      return Promise.reject(new Error('Network timeout'));
    });

    const wrapper = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();

    await clickTestConnections(wrapper);

    const cards = wrapper.findAll('[draggable="true"]');
    expect(cards[0]?.text()).toContain('Valid');
    expect(cards[1]?.text()).toContain('Service Busy');
    expect(cards[1]?.text()).toContain('Network timeout');
    expect(wrapper.text()).toContain('Gemini service temporarily unavailable');
  });

  it('resets an edited key to Not Tested and excludes its stale result when edited mid-flight', async () => {
    mockEnvConfig =
      '[{"title":"Main","value":"AIzaSy_valid_first"},{"title":"Backup","value":"AIzaSy_edited_key"}]';

    let resolveEdited!: (val: unknown) => void;
    stubProgressiveSettingsFetch(keyValue => {
      if (keyValue === 'AIzaSy_valid_first') {
        return Promise.resolve({
          status: 'valid',
          results: [
            {
              key: 'AIzaSy_valid_first',
              status: 'valid',
              error: null,
              raw_error: null
            }
          ]
        });
      }
      return new Promise(resolve => {
        resolveEdited = resolve;
      });
    });

    const wrapper = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();

    await clickTestConnections(wrapper);

    const midCards = wrapper.findAll('[draggable="true"]');
    expect(midCards[0]?.text()).toContain('Valid');
    expect(midCards[1]?.text()).toContain('Testing...');

    await wrapper
      .find('input[name="key_value_1"]')
      .setValue('AIzaSy_replacement_key');

    resolveEdited({
      status: 'invalid',
      results: [
        {
          key: 'AIzaSy_edited_key',
          status: 'invalid',
          error: 'Stale invalid error'
        }
      ]
    });
    await flushPromises();

    const finalCards = wrapper.findAll('[draggable="true"]');
    expect(finalCards[1]?.text()).toContain('Not Tested');
    expect(finalCards[1]?.text()).not.toContain('Testing...');
    expect(finalCards[1]?.text()).not.toContain('Invalid');
    expect(wrapper.text()).not.toContain('Stale invalid error');
    expect(wrapper.text()).toContain('Gemini API keys verified successfully');
  });

  it('resets a fast-failing row to Not Tested if edited before slower keys finish', async () => {
    mockEnvConfig =
      '[{"title":"Fast Bad","value":"AIzaSy_fast_bad"},{"title":"Slow Valid","value":"AIzaSy_slow_valid"}]';

    let resolveSlow!: (val: unknown) => void;
    stubProgressiveSettingsFetch(keyValue => {
      if (keyValue === 'AIzaSy_fast_bad') {
        return Promise.resolve({
          status: 'invalid',
          results: [
            {
              key: 'AIzaSy_fast_bad',
              status: 'invalid',
              error: 'Bad key error'
            }
          ]
        });
      }
      return new Promise(resolve => {
        resolveSlow = resolve;
      });
    });

    const wrapper = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();

    await clickTestConnections(wrapper);

    const midCards = wrapper.findAll('[draggable="true"]');
    expect(midCards[0]?.text()).toContain('Invalid');
    expect(midCards[0]?.text()).toContain('Bad key error');
    expect(midCards[1]?.text()).toContain('Testing...');

    await wrapper
      .find('input[name="key_value_0"]')
      .setValue('AIzaSy_fixed_key');

    resolveSlow({
      status: 'valid',
      results: [
        {
          key: 'AIzaSy_slow_valid',
          status: 'valid',
          error: null,
          raw_error: null
        }
      ]
    });
    await flushPromises();

    const finalCards = wrapper.findAll('[draggable="true"]');
    expect(finalCards[0]?.text()).toContain('Not Tested');
    expect(finalCards[0]?.text()).not.toContain('Invalid');
    expect(finalCards[0]?.text()).not.toContain('Bad key error');
    expect(finalCards[1]?.text()).toContain('Valid');
    expect(wrapper.text()).toContain('Gemini API keys verified successfully');
  });

  it('deduplicates identical keys into a single validation request and updates all matching rows', async () => {
    mockEnvConfig =
      '[{"title":"Main","value":"AIzaSy_dup_key"},{"title":"Mirror","value":"AIzaSy_dup_key"}]';

    const validatedKeys: string[] = [];
    stubProgressiveSettingsFetch(keyValue => {
      validatedKeys.push(keyValue);
      return Promise.resolve({
        status: 'valid',
        results: [
          {
            key: 'AIzaSy_dup_key',
            status: 'valid',
            error: null,
            raw_error: null
          }
        ]
      });
    });

    const wrapper = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();

    await clickTestConnections(wrapper);

    expect(validatedKeys).toEqual(['AIzaSy_dup_key']);
    const cards = wrapper.findAll('[draggable="true"]');
    expect(cards[0]?.text()).toContain('Valid');
    expect(cards[1]?.text()).toContain('Valid');
  });

  it('shows zero-quota verification summary with the tested Hook Discovery Model label while keeping the concise Valid badge', async () => {
    stubConnectionCheckFetch({ model: 'gemini-3.8-flash' });

    const wrapper = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();

    await clickTestConnections(wrapper);

    const cards = wrapper.findAll('[draggable="true"]');
    expect(cards[0]?.text()).toContain('Valid');
    expect(wrapper.text()).toContain('Gemini API keys verified successfully');
    expect(wrapper.text()).toContain(
      'Key authentication and access to Gemini 3.8 Flash verified without using generation quota. Daily rate limits are checked when Hook Discovery runs.'
    );
  });

  it('resets tested key statuses to Not Tested and clears the banner when switching Hook Discovery Model succeeds', async () => {
    stubConnectionCheckFetch({ model: 'gemini-4-hydrogen' });

    const wrapper = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();

    await clickTestConnections(wrapper);

    const validatedCards = wrapper.findAll('[draggable="true"]');
    expect(validatedCards[0]?.text()).toContain('Valid');
    expect(wrapper.text()).toContain('Gemini API keys verified successfully');
    expect(wrapper.text()).toContain('Gemini 4 Hydrogen');

    await wrapper
      .find('#hook-discovery-model-select')
      .setValue('gemini-3.8-flash');
    await flushPromises();

    const resetCards = wrapper.findAll('[draggable="true"]');
    expect(resetCards[0]?.text()).toContain('Not Tested');
    expect(resetCards[0]?.text()).not.toContain('Valid');
    expect(wrapper.text()).not.toContain(
      'Gemini API keys verified successfully'
    );
  });

  it('ignores stale in-flight key validation responses after switching Hook Discovery Model', async () => {
    let resolveValidation!: (val: unknown) => void;
    stubConnectionCheckFetch({
      model: 'gemini-4-hydrogen',
      keyValue: 'AIzaSy_slow_key',
      onValidate: () =>
        new Promise(resolve => {
          resolveValidation = resolve;
        })
    });

    const wrapper = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();

    await clickTestConnections(wrapper);

    expect(wrapper.findAll('[draggable="true"]')[0]?.text()).toContain(
      'Testing...'
    );

    await wrapper
      .find('#hook-discovery-model-select')
      .setValue('gemini-3.8-flash');
    await flushPromises();

    expect(wrapper.findAll('[draggable="true"]')[0]?.text()).toContain(
      'Not Tested'
    );
    const reenabledBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Test Connections'));
    expect(reenabledBtn).toBeDefined();
    expect(reenabledBtn!.attributes('disabled')).toBeUndefined();

    resolveValidation({
      status: 'valid',
      results: [
        {
          key: 'AIzaSy_slow_key',
          status: 'valid',
          error: null,
          raw_error: null
        }
      ]
    });
    await flushPromises();

    const finalCards = wrapper.findAll('[draggable="true"]');
    expect(finalCards[0]?.text()).toContain('Not Tested');
    expect(finalCards[0]?.text()).not.toContain('Valid');
    expect(wrapper.text()).not.toContain(
      'Gemini API keys verified successfully'
    );
  });

  it('preserves tested key statuses and banner when switching Hook Discovery Model fails', async () => {
    stubConnectionCheckFetch({
      model: 'gemini-3.6-flash',
      onPut: () =>
        Promise.reject({ data: { detail: 'Unsupported Hook Discovery Model' } })
    });

    const wrapper = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();

    await clickTestConnections(wrapper);

    expect(wrapper.findAll('[draggable="true"]')[0]?.text()).toContain('Valid');
    expect(wrapper.text()).toContain('Gemini 3.6 Flash');

    await wrapper
      .find('#hook-discovery-model-select')
      .setValue('gemini-3.8-flash');
    await flushPromises();

    const preservedCards = wrapper.findAll('[draggable="true"]');
    expect(preservedCards[0]?.text()).toContain('Valid');
    expect(preservedCards[0]?.text()).not.toContain('Not Tested');
    expect(wrapper.text()).toContain('Gemini API keys verified successfully');
    expect(wrapper.text()).toContain('Gemini 3.6 Flash');
  });

  it('disables Test Connections while a Hook Discovery Model switch is saving', async () => {
    let resolvePut!: (val: unknown) => void;
    let validateCalls = 0;
    stubConnectionCheckFetch({
      model: 'gemini-4-hydrogen',
      onPut: () =>
        new Promise(resolve => {
          resolvePut = resolve;
        }),
      onValidate: () => {
        validateCalls += 1;
        return Promise.resolve({ status: 'valid', results: [] });
      }
    });

    const wrapper = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();

    await wrapper
      .find('#hook-discovery-model-select')
      .setValue('gemini-3.8-flash');
    await flushPromises();

    const testBtnDuringSave = wrapper
      .findAll('button')
      .find(b => b.text().includes('Test Connections'));
    expect(testBtnDuringSave).toBeDefined();
    expect(testBtnDuringSave!.attributes('disabled')).toBeDefined();
    await testBtnDuringSave!.trigger('click');
    await flushPromises();
    expect(validateCalls).toBe(0);

    resolvePut({ status: 'ok' });
    await flushPromises();

    const testBtnAfterSave = wrapper
      .findAll('button')
      .find(b => b.text().includes('Test Connections'));
    expect(testBtnAfterSave).toBeDefined();
    expect(testBtnAfterSave!.attributes('disabled')).toBeUndefined();
  });

  it('renders YouTube Cookies active card, handles replace toggle and delete action', async () => {
    let deletedCalled = false;
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (urlStr.includes('/api/cookies-status')) {
          return Promise.resolve({
            exists: true,
            size_bytes: 5120,
            last_modified: '2026-08-25T08:00:00Z'
          });
        }
        if (urlStr.includes('/api/delete-cookies')) {
          deletedCalled = true;
          return Promise.resolve({ status: 'ok', message: 'Cookies deleted' });
        }
        return Promise.resolve({ settings: { GEMINI_API_KEY: '[]' } });
      })
    );

    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();
    const vm = wrapper.vm as any;

    vm.switchTab('cookies');
    await wrapper.vm.$nextTick();

    expect(vm.cookiesStatus.exists).toBe(true);
    expect(wrapper.text()).toContain('cookies.txt');
    expect(wrapper.text()).toContain('Active');
    expect(wrapper.text()).toContain('Delete');
    expect(wrapper.text()).toContain('Replace');
    expect(wrapper.text()).toContain('Saved in the app');

    // Test delete cookies
    await vm.deleteCookies();
    expect(deletedCalled).toBe(true);
  });

  it('renders YouTube Cookies dropzone with expanded collapsible export guide when unconfigured', async () => {
    mockSystemHealth.value = {
      ffmpeg: { status: 'OK', path: '/opt/homebrew/bin/ffmpeg' },
      node: { status: 'OK', path: '/opt/homebrew/bin/node' },
      python_env: { status: 'OK', active: true },
      gemini_api: { status: 'Configured', has_key: true },
      cookies: { status: 'Missing', exists: false }
    };

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({
        exists: false,
        size_bytes: 0,
        last_modified: null
      })
    );

    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();
    const vm = wrapper.vm as any;

    vm.switchTab('cookies');
    await wrapper.vm.$nextTick();

    expect(vm.cookiesStatus.exists).toBe(false);
    expect(wrapper.text()).not.toContain('No cookies configured');
    expect(wrapper.text()).toContain('How to export cookies.txt');
    const guide = wrapper.find('details.cookies-guide');
    expect(guide.exists()).toBe(true);
    expect((guide.element as HTMLDetailsElement).open).toBe(true);
    expect(wrapper.text()).toContain('Official yt-dlp Cookies Wiki');
    expect(wrapper.text()).toContain('Chrome / Edge / Brave');
    expect(wrapper.text()).toContain('Firefox');
    expect(wrapper.text()).toContain('youtube.com');
  });

  it('renders merged System tab with local tools, detected paths, and re-check action', async () => {
    mockSystemHealth.value = {
      ffmpeg: { status: 'OK', path: '/opt/homebrew/bin/ffmpeg' },
      node: { status: 'OK', path: '/opt/homebrew/bin/node' },
      python_env: { status: 'OK', active: true },
      gemini_api: { status: 'Configured', has_key: true },
      cookies: { status: 'Not Configured', exists: false }
    };

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation(url => {
        const urlStr = String(url);
        if (urlStr.includes('/api/system-settings')) {
          return Promise.resolve({
            settings: {
              GEMINI_API_KEY: '[]',
              FFMPEG_PATH: '',
              NODE_PATH: ''
            }
          });
        }
        return Promise.resolve({
          exists: false,
          size_bytes: 0,
          last_modified: null
        });
      })
    );

    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();
    const vm = wrapper.vm as any;

    vm.switchTab('system');
    await wrapper.vm.$nextTick();

    const systemPanel = wrapper.find('#settings-system');
    expect(systemPanel.exists()).toBe(true);
    expect(systemPanel.text()).toContain('System');
    expect(systemPanel.text()).toContain('FFmpeg');
    expect(systemPanel.text()).toContain('Node.js');
    expect(systemPanel.text()).toContain('Python Environment');
    expect(systemPanel.text()).toContain('/opt/homebrew/bin/ffmpeg');
    expect(systemPanel.text()).toContain('/opt/homebrew/bin/node');
    expect(systemPanel.text()).toContain('Ready');
    expect(systemPanel.text()).not.toContain('Gemini');
    expect(systemPanel.text()).not.toContain('Cookies');
    expect(wrapper.text()).not.toContain('.env');
    expect(systemPanel.text()).not.toContain('FastAPI');
    expect(systemPanel.text()).not.toContain('Backend');

    const recheckBtn = systemPanel
      .findAll('button')
      .find(b => b.text().includes('Re-check'));
    expect(recheckBtn).toBeDefined();
    await recheckBtn!.trigger('click');
    expect(mockCheckSystemHealth).toHaveBeenCalled();
  });

  it('validates and saves FFmpeg and Node.js paths independently and handles reset to default', async () => {
    const savedPayloads: any[] = [];
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (
          urlStr.includes('/api/system-settings') &&
          options?.method === 'PUT'
        ) {
          savedPayloads.push(options.body);
          return Promise.resolve({ status: 'ok' });
        }
        if (urlStr.includes('/api/system-settings')) {
          return Promise.resolve({
            settings: {
              GEMINI_API_KEY: '[]',
              FFMPEG_PATH: '',
              NODE_PATH: '/saved/bin/node'
            }
          });
        }
        if (urlStr.includes('/api/validate-binary-path')) {
          const body = options?.body as any;
          if (
            body?.path === '/custom/bin/ffmpeg' ||
            (body?.tool === 'node' && body?.path === '')
          ) {
            return Promise.resolve({
              valid: true,
              detected_path: body?.path || '/opt/homebrew/bin/node',
              message: 'Valid binary location.'
            });
          }
          return Promise.resolve({
            valid: false,
            detected_path: '',
            message: 'Path does not exist on this machine.'
          });
        }
        return Promise.resolve({
          exists: false,
          size_bytes: 0,
          last_modified: null
        });
      })
    );

    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();
    const vm = wrapper.vm as any;

    vm.switchTab('system');
    await wrapper.vm.$nextTick();

    // 1. Enter valid custom path for FFmpeg and an invalid path for Node.js
    vm.ffmpegPath = '/custom/bin/ffmpeg';
    vm.nodePath = '/invalid/nonexistent/dir';

    // Saving FFmpeg succeeds independently without being blocked by Node.js
    await vm.saveBinaryPath('ffmpeg');
    expect(vm.ffmpegValidation.tested).toBe(true);
    expect(vm.ffmpegValidation.valid).toBe(true);
    expect(vm.savedFfmpegPath).toBe('/custom/bin/ffmpeg');
    expect(savedPayloads).toEqual([{ FFMPEG_PATH: '/custom/bin/ffmpeg' }]);

    // 2. Saving invalid Node.js path is blocked
    await vm.saveBinaryPath('node');
    expect(vm.nodeValidation.tested).toBe(true);
    expect(vm.nodeValidation.valid).toBe(false);
    expect(savedPayloads.length).toBe(1);

    // 3. Reset Node.js override clears input and persists empty NODE_PATH
    await vm.resetBinaryPath('node');
    expect(vm.nodePath).toBe('');
    expect(vm.savedNodePath).toBe('');
    expect(vm.nodeValidation.tested).toBe(false);
    expect(savedPayloads[1]).toEqual({ NODE_PATH: '' });
  });

  it('filters out default template placeholder your_gemini_api_key_here and shows empty state', async () => {
    mockEnvConfig = 'your_gemini_api_key_here';

    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();
    const vm = wrapper.vm as any;
    vm.switchTab('api');
    await wrapper.vm.$nextTick();

    expect(vm.keysList).toEqual([]);
    expect(wrapper.text()).toContain('No API keys configured');
  });

  it('filters out placeholder keys from JSON array config', async () => {
    mockEnvConfig = JSON.stringify([
      { title: 'Dummy Key', value: 'your_gemini_api_key_here' },
      { title: 'Real Key', value: 'AIzaSyValidToken123456789' }
    ]);

    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();
    const vm = wrapper.vm as any;

    expect(vm.keysList.length).toBe(1);
    expect(vm.keysList[0].title).toBe('Real Key');
    expect(vm.keysList[0].value).toBe('AIzaSyValidToken123456789');
  });

  it('renders hardware capability assistant card on Whisper tab in unscanned state', async () => {
    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();
    const vm = wrapper.vm as any;
    vm.switchTab('whisper');
    await flushPromises();

    expect(wrapper.text()).toContain('Transcription');
    expect(wrapper.text()).toContain(
      'Scan hardware to check CUDA 12 GPU support'
    );
    expect(wrapper.text()).toContain('Calculate Speed');
  });

  it('triggers detectHardwareProfile on button click and renders specs, CUDA status, and unified 3 cards', async () => {
    const fakeProfile = {
      cpu: { brand: 'Apple M3', arch: 'arm64', cores: 8, os: 'Darwin' },
      memory: { total_gb: 16.0 },
      gpu: {
        type: 'apple_silicon',
        name: 'Apple M3 (Unified Memory)',
        vram_gb: 16.0,
        cuda_available: false
      },
      recommended_option: 'tinyasr',
      recommended_model: 'medium',
      recommended_engine: 'tinyasr',
      recommendation_reason: 'TinyASR is recommended on Apple M3.',
      engine_estimates: {
        tinyasr: { estimated_seconds: 4, display_text: '~4s / 60s clip' }
      },
      model_estimates: {
        medium: { estimated_seconds: 22, display_text: '~22s / 60s clip' },
        'large-v3': { estimated_seconds: 45, display_text: '~45s / 60s clip' }
      },
      model_capacities: {
        medium: { status: 'supported' },
        'large-v3': { status: 'heavy', warning: 'Requires ~6 GB VRAM.' }
      }
    };
    mockDetectHardwareProfile.mockImplementation(async () => {
      mockHardwareProfile.value = fakeProfile;
      return fakeProfile;
    });

    vi.stubGlobal(
      '$fetch',
      vi.fn(async (url: string) => {
        if (String(url).includes('/api/whisper/models')) {
          return {
            models: {
              medium: {
                model_id: 'medium',
                repo_id: 'Systran/faster-whisper-medium',
                downloaded: true,
                size_bytes: 1_530_000_000,
                estimated_size_bytes: 1_530_000_000
              },
              'large-v3': {
                model_id: 'large-v3',
                repo_id: 'Systran/faster-whisper-large-v3',
                downloaded: true,
                size_bytes: 3_090_000_000,
                estimated_size_bytes: 3_090_000_000
              }
            },
            active_download: {
              status: 'idle',
              model_id: null,
              downloaded_bytes: 0,
              total_bytes: 0,
              percent: 0,
              current_file: null,
              error: null
            }
          };
        }
        return {};
      })
    );

    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();
    const vm = wrapper.vm as any;
    vm.switchTab('whisper');
    await flushPromises();

    const detectBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Calculate Speed'));
    expect(detectBtn).toBeDefined();
    await detectBtn!.trigger('click');
    await flushPromises();

    expect(mockDetectHardwareProfile).toHaveBeenCalled();
    expect(wrapper.text()).toContain('Apple M3');
    expect(wrapper.text()).toContain('16 GB RAM');
    expect(wrapper.text()).toContain('Re-scan');
    expect(wrapper.text()).toContain('TinyASR');
    expect(wrapper.text()).toContain('Whisper Medium');
    expect(wrapper.text()).toContain('Whisper Large-v3');
    expect(wrapper.text()).toContain('~4s / 60s clip');
    expect(wrapper.text()).toContain('~22s / 60s clip');
    expect(wrapper.text()).toContain('~45s / 60s clip');

    // Click Whisper Medium (cached) to activate it
    const mediumCard = wrapper
      .find('[aria-label="Transcription engine"]')
      .findAll('button[role="radio"]')
      .find(b => b.text().includes('Whisper Medium'));
    expect(mediumCard).toBeDefined();
    await mediumCard!.trigger('click');
    await flushPromises();

    expect(mockWhisperModel.value).toBe('medium');

    // Click Whisper Large-v3 (cached) to activate it
    const largeCard = wrapper
      .find('[aria-label="Transcription engine"]')
      .findAll('button[role="radio"]')
      .find(b => b.text().includes('Whisper Large-v3'));
    expect(largeCard).toBeDefined();
    await largeCard!.trigger('click');
    await flushPromises();

    expect(mockWhisperModel.value).toBe('large-v3');
  });

  it('displays warning badge on heavy model cards', async () => {
    mockHardwareProfile.value = {
      cpu: { brand: 'Intel Core i3', arch: 'x86_64', cores: 2, os: 'Linux' },
      memory: { total_gb: 4.0 },
      gpu: { type: 'cpu', name: 'Standard CPU', vram_gb: null },
      recommended_model: 'tiny',
      recommendation_reason: 'System has 4GB RAM.',
      model_capacities: {
        tiny: { status: 'optimal' },
        base: { status: 'supported' },
        small: {
          status: 'heavy',
          warning: 'May cause delays on low-RAM systems.'
        },
        medium: {
          status: 'heavy',
          warning:
            'Requires ~5 GB free memory; may be slow or cause lag on your PC.'
        },
        'large-v3': {
          status: 'heavy',
          warning:
            'Requires ~10 GB free memory; likely slow on standard systems.'
        }
      }
    };

    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();
    const vm = wrapper.vm as any;
    vm.switchTab('whisper');
    await flushPromises();

    expect(wrapper.text()).toContain(
      'Requires ~5 GB free memory; may be slow or cause lag on your PC.'
    );
    expect(wrapper.text()).toContain(
      'Requires ~10 GB free memory; likely slow on standard systems.'
    );
  });

  it('renames api tab to AI Model with Required badge when unconfigured and model pill once configured', async () => {
    mockEnvConfig = '';

    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();
    const vm = wrapper.vm as any;

    let apiSection = vm.sections.find((s: any) => s.id === 'api');
    expect(apiSection.label).toBe('AI Model');
    expect(apiSection.badgeType).toBe('warning');
    expect(apiSection.badgeText).toBe('Required');

    // Warning status renders dot without bordered box; neutral values render plain text without dot or border
    let statusIndicators = wrapper.findAll('[data-testid="section-status"]');
    expect(statusIndicators.length).toBe(4);
    expect(statusIndicators[0]?.text()).toBe('Required');
    expect(statusIndicators[0]?.classes()).not.toContain('border');
    expect(statusIndicators[0]?.find('span.rounded-full').exists()).toBe(true);
    expect(statusIndicators[1]?.text()).toBe('Base');
    expect(statusIndicators[1]?.classes()).not.toContain('border');
    expect(statusIndicators[1]?.find('span.rounded-full').exists()).toBe(false);
    expect(statusIndicators[2]?.text()).toBe('Optional');
    expect(statusIndicators[2]?.find('span.rounded-full').exists()).toBe(false);
    expect(statusIndicators[3]?.text()).toBe('OK');
    expect(statusIndicators[3]?.classes()).not.toContain('border');
    expect(statusIndicators[3]?.find('span.rounded-full').exists()).toBe(true);

    mockSystemHealth.value = { gemini_api: { has_key: true } };
    await wrapper.vm.$nextTick();

    apiSection = vm.sections.find((s: any) => s.id === 'api');
    expect(apiSection.badgeType).toBe('neutral');
    expect(apiSection.badgeText).toBe('Helium');

    statusIndicators = wrapper.findAll('[data-testid="section-status"]');
    expect(statusIndicators[0]?.text()).toBe('Helium');
    expect(statusIndicators[0]?.classes()).not.toContain('border');
    expect(statusIndicators[0]?.find('span.rounded-full').exists()).toBe(false);
  });

  it('hydrates GEMINI_MODEL (normalizing legacy 2.5), auto-saves selection changes, and sends model_name on key validation', async () => {
    let putBodies: any[] = [];
    let validateBody: any = null;

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (
          urlStr.includes('/api/system-settings') &&
          options?.method === 'PUT'
        ) {
          putBodies.push(options.body);
          return Promise.resolve({ status: 'ok' });
        }
        if (urlStr.includes('/api/system-settings')) {
          return Promise.resolve({
            settings: {
              GEMINI_API_KEY: 'AIzaSy_test_key',
              GEMINI_MODEL: 'gemini-2.5-flash',
              FFMPEG_PATH: '',
              NODE_PATH: ''
            }
          });
        }
        if (urlStr.includes('/api/validate-gemini-key')) {
          validateBody = options?.body;
          return Promise.resolve({
            status: 'valid',
            results: [
              {
                key: 'AIzaSy_test_key',
                status: 'valid',
                error: null,
                raw_error: null
              }
            ]
          });
        }
        return Promise.resolve({});
      })
    );

    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();
    const vm = wrapper.vm as any;
    expect(vm.selectedGeminiModel).toBe('gemini-helium');

    vm.switchTab('api');
    await wrapper.vm.$nextTick();

    const select = wrapper.find('#hook-discovery-model-select');
    expect(select.exists()).toBe(true);
    expect(select.find('option[value="gemini-helium"]').exists()).toBe(true);
    expect(select.find('option[value="gemini-4-hydrogen"]').exists()).toBe(
      true
    );
    await select.setValue('gemini-3.8-flash');
    await flushPromises();

    expect(putBodies).toEqual([{ GEMINI_MODEL: 'gemini-3.8-flash' }]);
    expect(mockGeminiModel.value).toBe('gemini-3.8-flash');
    expect(mockShowToast).toHaveBeenCalledWith(
      'Hook Discovery Model switched to Gemini 3.8 Flash.',
      'success'
    );

    await vm.testApiKeys();
    expect(validateBody).toMatchObject({ model_name: 'gemini-3.8-flash' });
  });

  it('rolls back selectedGeminiModel and displays error alert if PUT fails', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (
          urlStr.includes('/api/system-settings') &&
          options?.method === 'PUT'
        ) {
          return Promise.reject({
            data: { detail: 'Unsupported Hook Discovery Model' }
          });
        }
        if (urlStr.includes('/api/system-settings')) {
          return Promise.resolve({
            settings: {
              GEMINI_API_KEY: 'AIzaSy_test_key',
              GEMINI_MODEL: 'gemini-3.6-flash',
              FFMPEG_PATH: '',
              NODE_PATH: ''
            }
          });
        }
        return Promise.resolve({});
      })
    );

    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();
    const vm = wrapper.vm as any;
    vm.switchTab('api');
    await wrapper.vm.$nextTick();

    expect(vm.selectedGeminiModel).toBe('gemini-3.6-flash');

    const select = wrapper.find('#hook-discovery-model-select');
    await select.setValue('gemini-3.8-flash');
    await flushPromises();

    expect(vm.selectedGeminiModel).toBe('gemini-3.6-flash');
    expect(mockGeminiModel.value).toBe('gemini-3.6-flash');
    expect(wrapper.find('[role="alert"]').text()).toContain(
      'Unsupported Hook Discovery Model'
    );
    expect(mockShowToast).toHaveBeenCalledWith(
      expect.stringContaining('Failed to switch Hook Discovery Model'),
      'error'
    );
  });

  it('supports selecting paid-only gemini-4-carbon, updates sidebar badge, and passes it to validation', async () => {
    const putBodies: unknown[] = [];
    let validateBody: unknown = null;

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (
          urlStr.includes('/api/system-settings') &&
          options?.method === 'PUT'
        ) {
          putBodies.push(options.body);
          return Promise.resolve({ status: 'ok' });
        }
        if (urlStr.includes('/api/system-settings')) {
          return Promise.resolve({
            settings: {
              GEMINI_API_KEY: 'AIzaSy_test_key',
              GEMINI_MODEL: 'gemini-4-hydrogen',
              FFMPEG_PATH: '',
              NODE_PATH: ''
            }
          });
        }
        if (urlStr.includes('/api/validate-gemini-key')) {
          validateBody = options?.body;
          return Promise.resolve({
            status: 'valid',
            results: [
              {
                key: 'AIzaSy_test_key',
                status: 'valid',
                error: null,
                raw_error: null
              }
            ]
          });
        }
        return Promise.resolve({});
      })
    );

    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();

    const apiTabButton = wrapper
      .findAll('nav button')
      .find(b => b.text().includes('AI Model'));
    expect(apiTabButton).toBeDefined();
    await apiTabButton!.trigger('click');
    await wrapper.vm.$nextTick();

    const select = wrapper.find('#hook-discovery-model-select');
    await select.setValue('gemini-4-carbon');
    await flushPromises();

    expect(putBodies).toEqual([{ GEMINI_MODEL: 'gemini-4-carbon' }]);
    expect(mockGeminiModel.value).toBe('gemini-4-carbon');
    expect(apiTabButton!.text()).toContain('4 Carbon');
    expect(mockShowToast).toHaveBeenCalledWith(
      'Hook Discovery Model switched to Gemini 4 Carbon.',
      'success'
    );

    const testConnectionsBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Test Connections'));
    expect(testConnectionsBtn).toBeDefined();
    await testConnectionsBtn!.trigger('click');
    await flushPromises();
    expect(validateBody).toMatchObject({ model_name: 'gemini-4-carbon' });
    expect(wrapper.text()).toContain(
      'Key authentication and access to Gemini 4 Carbon verified without using generation quota. Paid billing access and rate limits are checked when Hook Discovery runs.'
    );
  });

  it('hydrates, auto-saves, rolls back Thinking Level, and resets unsupported level on model switch', async () => {
    const putBodies: unknown[] = [];
    let shouldFailThinkingSave = false;
    let shouldFailModelSwitch = false;

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (
          urlStr.includes('/api/system-settings') &&
          options?.method === 'PUT'
        ) {
          putBodies.push(options.body);
          if (shouldFailThinkingSave) {
            return Promise.reject({
              data: { detail: 'Unsupported Thinking Level' }
            });
          }
          if (shouldFailModelSwitch) {
            return Promise.reject({
              data: { detail: 'Failed to save model' }
            });
          }
          return Promise.resolve({ status: 'ok' });
        }
        if (urlStr.includes('/api/system-settings')) {
          return Promise.resolve({
            settings: {
              GEMINI_API_KEY: 'AIzaSy_test_key',
              GEMINI_MODEL: 'gemini-3.6-flash',
              GEMINI_THINKING_LEVEL: 'minimal',
              FFMPEG_PATH: '',
              NODE_PATH: ''
            }
          });
        }
        return Promise.resolve({});
      })
    );

    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();
    const apiTabButton = wrapper
      .findAll('nav button')
      .find(b => b.text().includes('AI Model'));
    expect(apiTabButton).toBeDefined();
    await apiTabButton!.trigger('click');
    await wrapper.vm.$nextTick();

    expect(mockGeminiThinkingLevel.value).toBe('minimal');

    const getThinkingBtn = (label: string) =>
      wrapper
        .find('[role="group"][aria-labelledby="thinking-level-label"]')
        .findAll('button')
        .find(btn => btn.text().trim() === label);

    // 1. Auto-save explicit thinking level click
    await getThinkingBtn('Low')!.trigger('click');
    await flushPromises();
    expect(putBodies).toEqual([{ GEMINI_THINKING_LEVEL: 'low' }]);
    expect(mockGeminiThinkingLevel.value).toBe('low');
    expect(mockShowToast).toHaveBeenCalledWith(
      'Thinking Level set to Low.',
      'success'
    );

    // 2. Rollback + alert when Thinking Level save fails
    shouldFailThinkingSave = true;
    await getThinkingBtn('High')!.trigger('click');
    await flushPromises();
    expect(mockGeminiThinkingLevel.value).toBe('low');
    expect(wrapper.find('[role="alert"]').text()).toContain(
      'Unsupported Thinking Level'
    );
    shouldFailThinkingSave = false;

    // 3. Keeping supported level across model switch (3.6 Flash low -> 4 Hydrogen low)
    const select = wrapper.find('#hook-discovery-model-select');
    await select.setValue('gemini-4-hydrogen');
    await flushPromises();
    expect(mockGeminiModel.value).toBe('gemini-4-hydrogen');
    expect(mockGeminiThinkingLevel.value).toBe('low');

    // 4. Switch back to 3.6 Flash and select minimal
    await select.setValue('gemini-3.6-flash');
    await flushPromises();
    await getThinkingBtn('Minimal')!.trigger('click');
    await flushPromises();
    expect(mockGeminiThinkingLevel.value).toBe('minimal');

    // 5. Failed switch to 4 Hydrogen rolls back both model and minimal thinking level
    shouldFailModelSwitch = true;
    await select.setValue('gemini-4-hydrogen');
    await flushPromises();
    expect(mockGeminiModel.value).toBe('gemini-3.6-flash');
    expect(mockGeminiThinkingLevel.value).toBe('minimal');

    // 6. Successful switch to 4 Hydrogen resets unsupported 'minimal' to 'auto'
    shouldFailModelSwitch = false;
    await select.setValue('gemini-4-hydrogen');
    await flushPromises();
    expect(mockGeminiModel.value).toBe('gemini-4-hydrogen');
    expect(mockGeminiThinkingLevel.value).toBe('auto');
    expect(putBodies.at(-1)).toEqual({ GEMINI_MODEL: 'gemini-4-hydrogen' });
  });

  function buildSystemSettingsResponse(whisperModel: string) {
    return {
      settings: {
        GEMINI_API_KEY: 'AIzaSy_test_key',
        GEMINI_MODEL: 'gemini-4-hydrogen',
        WHISPER_MODEL: whisperModel,
        FFMPEG_PATH: '',
        NODE_PATH: ''
      }
    };
  }

  async function openTranscriptionTab(
    wrapper: ReturnType<typeof mount<typeof HomeSettings>>
  ) {
    const tabBtn = wrapper
      .findAll('nav[aria-label="Settings sections"] button')
      .find(b => b.text().includes('Transcription'));
    expect(tabBtn).toBeDefined();
    await tabBtn!.trigger('click');
    await flushPromises();
  }

  async function selectWhisperCard(
    wrapper: ReturnType<typeof mount<typeof HomeSettings>>,
    modelName: string
  ) {
    const card = wrapper
      .findAll('button[role="radio"]')
      .find(b => b.text().includes(modelName));
    expect(card).toBeDefined();
    await card!.trigger('click');
  }

  it('hydrates WHISPER_MODEL from GET /api/system-settings and preserves local selection when unset', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation(url => {
        if (String(url).includes('/api/system-settings')) {
          return Promise.resolve(buildSystemSettingsResponse('medium'));
        }
        return Promise.resolve({});
      })
    );

    const wrapper1 = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();

    expect(mockWhisperModel.value).toBe('medium');
    expect(localStorage.getItem('yonru_model')).toBe('medium');
    wrapper1.unmount();

    mockWhisperModel.value = 'small';
    localStorage.setItem('yonru_model', 'small');
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation(url => {
        if (String(url).includes('/api/system-settings')) {
          return Promise.resolve(buildSystemSettingsResponse(''));
        }
        return Promise.resolve({});
      })
    );

    const wrapper2 = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();

    expect(mockWhisperModel.value).toBe('small');
    expect(localStorage.getItem('yonru_model')).toBe('small');
  });

  function buildWhisperModelsStatus(
    downloaded: Array<'medium' | 'large-v3'> = ['medium', 'large-v3'],
    activeDownload?: Record<string, unknown>
  ) {
    return {
      models: {
        medium: {
          model_id: 'medium',
          repo_id: 'Systran/faster-whisper-medium',
          downloaded: downloaded.includes('medium'),
          size_bytes: downloaded.includes('medium') ? 1_530_000_000 : 0,
          estimated_size_bytes: 1_530_000_000
        },
        'large-v3': {
          model_id: 'large-v3',
          repo_id: 'Systran/faster-whisper-large-v3',
          downloaded: downloaded.includes('large-v3'),
          size_bytes: downloaded.includes('large-v3') ? 3_090_000_000 : 0,
          estimated_size_bytes: 3_090_000_000
        }
      },
      active_download: activeDownload ?? {
        status: 'idle',
        model_id: null,
        downloaded_bytes: 0,
        total_bytes: 0,
        percent: 0,
        current_file: null,
        error: null
      }
    };
  }

  it('persists selected cached Whisper model via PUT /api/system-settings, updates localStorage, shows toast, and refreshes health', async () => {
    const putBodies: unknown[] = [];

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (urlStr.includes('/api/whisper/models')) {
          return Promise.resolve(
            buildWhisperModelsStatus(['medium', 'large-v3'])
          );
        }
        if (
          urlStr.includes('/api/system-settings') &&
          options?.method === 'PUT'
        ) {
          putBodies.push(options.body);
          return Promise.resolve({ status: 'ok' });
        }
        if (urlStr.includes('/api/system-settings')) {
          return Promise.resolve(buildSystemSettingsResponse('medium'));
        }
        return Promise.resolve({});
      })
    );

    mockTranscriptionEngine.value = 'tinyasr';
    mockWhisperModel.value = 'medium';
    const wrapper = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();

    await openTranscriptionTab(wrapper);
    mockCheckSystemHealth.mockClear();

    await selectWhisperCard(wrapper, 'Whisper Large-v3');
    await flushPromises();

    expect(putBodies).toEqual([
      { TRANSCRIPTION_ENGINE: 'faster-whisper', WHISPER_MODEL: 'large-v3' }
    ]);
    expect(mockTranscriptionEngine.value).toBe('faster-whisper');
    expect(mockWhisperModel.value).toBe('large-v3');
    expect(localStorage.getItem('yonru_model')).toBe('large-v3');
    expect(mockShowToast).toHaveBeenCalledWith(
      'Transcription switched to Whisper Large-v3.',
      'success'
    );
    expect(mockCheckSystemHealth).toHaveBeenCalledTimes(1);
  });

  it('rolls back Whisper model and localStorage when PUT /api/system-settings fails', async () => {
    localStorage.setItem('yonru_model', 'medium');
    mockTranscriptionEngine.value = 'faster-whisper';
    mockWhisperModel.value = 'medium';

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (urlStr.includes('/api/whisper/models')) {
          return Promise.resolve(
            buildWhisperModelsStatus(['medium', 'large-v3'])
          );
        }
        if (
          urlStr.includes('/api/system-settings') &&
          options?.method === 'PUT'
        ) {
          return Promise.reject({
            data: { detail: 'Unsupported Whisper model' }
          });
        }
        if (urlStr.includes('/api/system-settings')) {
          return Promise.resolve(buildSystemSettingsResponse('medium'));
        }
        return Promise.resolve({});
      })
    );

    const wrapper = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();
    expect(mockWhisperModel.value).toBe('medium');

    await openTranscriptionTab(wrapper);
    await selectWhisperCard(wrapper, 'Whisper Large-v3');
    await flushPromises();

    expect(mockWhisperModel.value).toBe('medium');
    expect(localStorage.getItem('yonru_model')).toBe('medium');
    expect(mockShowToast).toHaveBeenCalledWith(
      expect.stringContaining('Failed to switch transcription model'),
      'error'
    );
  });

  it('keeps latest Whisper selection when an earlier in-flight PUT fails after a newer PUT succeeds', async () => {
    let rejectLarge!: (err: unknown) => void;
    let resolveMedium!: (val: unknown) => void;
    mockTranscriptionEngine.value = 'tinyasr';
    mockWhisperModel.value = 'medium';

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (urlStr.includes('/api/whisper/models')) {
          return Promise.resolve(
            buildWhisperModelsStatus(['medium', 'large-v3'])
          );
        }
        if (
          urlStr.includes('/api/system-settings') &&
          options?.method === 'PUT'
        ) {
          if (options.body?.WHISPER_MODEL === 'large-v3') {
            return new Promise((_resolve, reject) => {
              rejectLarge = reject;
            });
          }
          if (options.body?.WHISPER_MODEL === 'medium') {
            return new Promise(resolve => {
              resolveMedium = resolve;
            });
          }
        }
        if (urlStr.includes('/api/system-settings')) {
          return Promise.resolve(buildSystemSettingsResponse('medium'));
        }
        return Promise.resolve({});
      })
    );

    const wrapper = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();

    await openTranscriptionTab(wrapper);
    await selectWhisperCard(wrapper, 'Whisper Large-v3');
    await selectWhisperCard(wrapper, 'Whisper Medium');

    resolveMedium({ status: 'ok' });
    await flushPromises();

    rejectLarge({ data: { detail: 'Transient network error' } });
    await flushPromises();

    expect(mockWhisperModel.value).toBe('medium');
    expect(localStorage.getItem('yonru_model')).toBe('medium');
    expect(mockShowToast).not.toHaveBeenCalledWith(
      expect.stringContaining('Failed to switch transcription model'),
      'error'
    );
  });

  it('rolls back to the newest server-confirmed Whisper model when an earlier rapid PUT succeeded before a newer PUT failed', async () => {
    let resolveLarge!: (val: unknown) => void;
    let rejectMedium!: (err: unknown) => void;
    mockTranscriptionEngine.value = 'tinyasr';
    mockWhisperModel.value = 'medium';

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (urlStr.includes('/api/whisper/models')) {
          return Promise.resolve(
            buildWhisperModelsStatus(['medium', 'large-v3'])
          );
        }
        if (
          urlStr.includes('/api/system-settings') &&
          options?.method === 'PUT'
        ) {
          if (options.body?.WHISPER_MODEL === 'large-v3') {
            return new Promise(resolve => {
              resolveLarge = resolve;
            });
          }
          if (options.body?.WHISPER_MODEL === 'medium') {
            return new Promise((_resolve, reject) => {
              rejectMedium = reject;
            });
          }
        }
        if (urlStr.includes('/api/system-settings')) {
          return Promise.resolve(buildSystemSettingsResponse('medium'));
        }
        return Promise.resolve({});
      })
    );

    const wrapper = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();

    await openTranscriptionTab(wrapper);
    await selectWhisperCard(wrapper, 'Whisper Large-v3');
    await selectWhisperCard(wrapper, 'Whisper Medium');

    resolveLarge({ status: 'ok' });
    await flushPromises();

    rejectMedium({ data: { detail: 'Failed to save medium' } });
    await flushPromises();

    expect(mockWhisperModel.value).toBe('large-v3');
    expect(localStorage.getItem('yonru_model')).toBe('large-v3');
  });

  it('syncs UI and localStorage when an earlier PUT resolves after the newer PUT already failed', async () => {
    let resolveLarge!: (val: unknown) => void;
    let rejectMedium!: (err: unknown) => void;
    mockTranscriptionEngine.value = 'tinyasr';
    mockWhisperModel.value = 'medium';

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (urlStr.includes('/api/whisper/models')) {
          return Promise.resolve(
            buildWhisperModelsStatus(['medium', 'large-v3'])
          );
        }
        if (
          urlStr.includes('/api/system-settings') &&
          options?.method === 'PUT'
        ) {
          if (options.body?.WHISPER_MODEL === 'large-v3') {
            return new Promise(resolve => {
              resolveLarge = resolve;
            });
          }
          if (options.body?.WHISPER_MODEL === 'medium') {
            return new Promise((_resolve, reject) => {
              rejectMedium = reject;
            });
          }
        }
        if (urlStr.includes('/api/system-settings')) {
          return Promise.resolve(buildSystemSettingsResponse('medium'));
        }
        return Promise.resolve({});
      })
    );

    const wrapper = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();

    await openTranscriptionTab(wrapper);
    await selectWhisperCard(wrapper, 'Whisper Large-v3');
    await selectWhisperCard(wrapper, 'Whisper Medium');

    rejectMedium({ data: { detail: 'Failed to save medium' } });
    await flushPromises();
    expect(mockWhisperModel.value).toBe('medium');

    resolveLarge({ status: 'ok' });
    await flushPromises();

    expect(mockWhisperModel.value).toBe('large-v3');
    expect(localStorage.getItem('yonru_model')).toBe('large-v3');
  });

  it('does not let a stale GET /api/system-settings response overwrite a newer Whisper selection', async () => {
    let resolveSettingsGet!: (val: unknown) => void;
    mockTranscriptionEngine.value = 'tinyasr';
    mockWhisperModel.value = 'medium';

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (urlStr.includes('/api/whisper/models')) {
          return Promise.resolve(
            buildWhisperModelsStatus(['medium', 'large-v3'])
          );
        }
        if (
          urlStr.includes('/api/system-settings') &&
          options?.method === 'PUT'
        ) {
          return Promise.resolve({ status: 'ok' });
        }
        if (urlStr.includes('/api/system-settings')) {
          return new Promise(resolve => {
            resolveSettingsGet = resolve;
          });
        }
        return Promise.resolve({});
      })
    );

    const wrapper = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await openTranscriptionTab(wrapper);
    await selectWhisperCard(wrapper, 'Whisper Large-v3');
    await flushPromises();

    expect(mockWhisperModel.value).toBe('large-v3');

    resolveSettingsGet(buildSystemSettingsResponse('medium'));
    await flushPromises();

    expect(mockWhisperModel.value).toBe('large-v3');
    expect(localStorage.getItem('yonru_model')).toBe('large-v3');
  });

  it('calls unforced checkSystemHealth on mount and invalidates cache + force-refreshes on recheck and settings mutations via DOM controls', async () => {
    const cache = getWorkspaceCatalogCache();
    const primeHealthCache = () => {
      cache.prime(CATALOG_KEYS.systemHealth, {
        ffmpeg: { status: 'OK', path: '/usr/bin/ffmpeg' },
        node: { status: 'OK', path: '/usr/bin/node' },
        python_env: { status: 'OK', active: true }
      });
    };

    let cookiesUploaded = false;
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (
          urlStr.includes('/api/system-settings') &&
          options?.method === 'PUT'
        ) {
          return Promise.resolve({ status: 'ok' });
        }
        if (urlStr.includes('/api/system-settings')) {
          return Promise.resolve({
            settings: {
              GEMINI_API_KEY: 'AIzaSy_key_1',
              GEMINI_MODEL: 'gemini-4-hydrogen',
              WHISPER_MODEL: 'base',
              FFMPEG_PATH: '',
              NODE_PATH: '/custom/node'
            }
          });
        }
        if (urlStr.includes('/api/whisper/models')) {
          return Promise.resolve(
            buildWhisperModelsStatus(['medium', 'large-v3'])
          );
        }
        if (urlStr.includes('/api/validate-gemini-key')) {
          return Promise.resolve({
            status: 'valid',
            results: [{ key: 'AIzaSy_key_1', status: 'valid', error: null }]
          });
        }
        if (urlStr.includes('/api/validate-binary-path')) {
          return Promise.resolve({
            valid: true,
            detected_path: '/custom/ffmpeg',
            message: 'OK'
          });
        }
        if (urlStr.includes('/api/upload-cookies')) {
          cookiesUploaded = true;
          return Promise.resolve({ status: 'ok', message: 'Uploaded' });
        }
        if (urlStr.includes('/api/delete-cookies')) {
          cookiesUploaded = false;
          return Promise.resolve({ status: 'ok', message: 'Deleted' });
        }
        if (urlStr.includes('/api/cookies-status')) {
          return Promise.resolve({
            exists: cookiesUploaded,
            size_bytes: cookiesUploaded ? 128 : 0,
            last_modified: null
          });
        }
        return Promise.resolve({});
      })
    );

    const wrapper = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();

    // Initial mount uses unforced cacheable checkSystemHealth()
    expect(mockCheckSystemHealth).toHaveBeenCalledTimes(1);
    expect(mockCheckSystemHealth).toHaveBeenCalledWith();
    expect(mockInvalidateSystemHealthCache).not.toHaveBeenCalled();

    const clickSidebarTab = async (label: string) => {
      const navBtn = wrapper
        .findAll('nav[aria-label="Settings sections"] button')
        .find(b => b.text().includes(label));
      expect(navBtn).toBeDefined();
      await navBtn!.trigger('click');
      await flushPromises();
    };

    const assertInvalidatedAndForced = async (action: () => Promise<void>) => {
      primeHealthCache();
      mockCheckSystemHealth.mockClear();
      mockInvalidateSystemHealthCache.mockClear();
      await action();
      await vi.waitFor(() => {
        expect(mockCheckSystemHealth).toHaveBeenCalledWith({ force: true });
      });
      expect(mockInvalidateSystemHealthCache).toHaveBeenCalledTimes(1);
      expect(cache.hasFresh(CATALOG_KEYS.systemHealth)).toBe(false);
    };

    // 1. Read-only Test Connections on AI Model tab must NOT invalidate or force-refresh systemHealth
    await clickSidebarTab('AI Model');
    primeHealthCache();
    mockCheckSystemHealth.mockClear();
    mockInvalidateSystemHealthCache.mockClear();
    const testBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Test Connections'));
    expect(testBtn).toBeDefined();
    await testBtn!.trigger('click');
    await flushPromises();
    expect(mockInvalidateSystemHealthCache).not.toHaveBeenCalled();
    expect(cache.hasFresh(CATALOG_KEYS.systemHealth)).toBe(true);
    expect(mockCheckSystemHealth).toHaveBeenCalledTimes(1);
    expect(mockCheckSystemHealth).toHaveBeenCalledWith();

    // 2. Selecting a Gemini model invalidates and force-refreshes
    await assertInvalidatedAndForced(async () => {
      await wrapper
        .find('#hook-discovery-model-select')
        .setValue('gemini-3.8-flash');
      await flushPromises();
    });

    // 3. Clicking Save Keys invalidates and force-refreshes
    const saveKeysBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Save Keys'));
    expect(saveKeysBtn).toBeDefined();
    await assertInvalidatedAndForced(async () => {
      await saveKeysBtn!.trigger('click');
      await flushPromises();
    });

    // 4. Selecting a cached Whisper model in Transcription tab invalidates and force-refreshes
    await clickSidebarTab('Transcription');
    const largeCard = wrapper
      .findAll('button[role="radio"]')
      .find(b => b.text().includes('Whisper Large-v3'));
    expect(largeCard).toBeDefined();
    await assertInvalidatedAndForced(async () => {
      await largeCard!.trigger('click');
      await flushPromises();
    });

    // 5. Uploading and deleting cookies in YouTube Cookies tab invalidates and force-refreshes
    await clickSidebarTab('YouTube Cookies');
    const cookieInput = wrapper.find('#settings-cookies input[type="file"]');
    expect(cookieInput.exists()).toBe(true);
    const cookieFile = new File(
      ['# Netscape HTTP Cookie File'],
      'cookies.txt',
      { type: 'text/plain' }
    );
    Object.defineProperty(cookieInput.element, 'files', {
      value: [cookieFile],
      configurable: true
    });
    await assertInvalidatedAndForced(async () => {
      await cookieInput.trigger('change');
      await flushPromises();
    });

    await flushPromises();
    const deleteCookiesBtn = wrapper.find('[data-testid="delete-cookies-btn"]');
    expect(deleteCookiesBtn.exists()).toBe(true);
    await assertInvalidatedAndForced(async () => {
      await deleteCookiesBtn.trigger('click');
      await flushPromises();
    });

    // 6. Saving FFmpeg path, resetting Node.js path, and clicking Re-check in System tab
    await clickSidebarTab('System');
    const ffmpegCustomBtn = wrapper.find(
      'button[aria-controls="ffmpeg-override-panel"]'
    );
    expect(ffmpegCustomBtn.exists()).toBe(true);
    await ffmpegCustomBtn.trigger('click');
    await flushPromises();

    await wrapper.find('#ffmpeg-path-input').setValue('/custom/ffmpeg');
    await assertInvalidatedAndForced(async () => {
      await wrapper.find('#ffmpeg-override-panel').trigger('submit');
      await flushPromises();
    });

    const resetNodeBtn = wrapper
      .find('#node-override-panel')
      .findAll('button')
      .find(b => b.text().includes('Reset to default'));
    expect(resetNodeBtn).toBeDefined();
    await assertInvalidatedAndForced(async () => {
      await resetNodeBtn!.trigger('click');
      await flushPromises();
    });

    const recheckBtn = wrapper
      .find('#settings-system')
      .findAll('button')
      .find(b => b.text().includes('Re-check'));
    expect(recheckBtn).toBeDefined();
    await assertInvalidatedAndForced(async () => {
      await recheckBtn!.trigger('click');
      await flushPromises();
    });
  });

  it('triggers Download now for missing exporter_browser, refreshes health, and surfaces backend errors', async () => {
    mockSystemHealth.value = {
      ffmpeg: { status: 'OK', path: '/usr/bin/ffmpeg' },
      node: { status: 'OK', path: '/usr/bin/node' },
      python_env: { status: 'OK', active: true },
      exporter_browser: { status: 'Missing', installed: false },
      gemini_api: { status: 'Configured', has_key: true },
      cookies: { status: 'Not Configured', exists: false }
    };

    let failDownload = false;
    const ensureCalls: unknown[] = [];

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (urlStr.includes('/api/system-settings')) {
          return Promise.resolve({
            settings: {
              GEMINI_API_KEY: mockEnvConfig,
              FFMPEG_PATH: '',
              NODE_PATH: ''
            }
          });
        }
        if (urlStr.includes('/api/cookies-status')) {
          return Promise.resolve({
            exists: false,
            size_bytes: 0,
            last_modified: null
          });
        }
        if (urlStr.includes('/api/system/ensure-exporter-browser')) {
          ensureCalls.push(options);
          if (failDownload) {
            return Promise.reject({
              data: {
                detail: 'No internet connection during browser download.'
              }
            });
          }
          return Promise.resolve({
            status: 'ok',
            message: 'Video Exporter Browser downloaded and ready.'
          });
        }
        return Promise.resolve({});
      })
    );

    const wrapper = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();

    // Missing exporter_browser triggers alert banner + System badge
    expect(wrapper.find('[role="alert"]').exists()).toBe(true);
    const sysNav = wrapper
      .findAll('nav[aria-label="Settings sections"] button')
      .find(b => b.text().includes('System'));
    expect(sysNav?.text()).toContain('Needs fix');

    await sysNav!.trigger('click');
    await flushPromises();

    // 1. Success flow calls POST /api/system/ensure-exporter-browser and refreshes health
    const downloadBtn = wrapper
      .find('[data-testid="system-tool-exporter-browser"]')
      .findAll('button')
      .find(b => b.text().includes('Download now'));
    expect(downloadBtn).toBeDefined();
    mockCheckSystemHealth.mockClear();
    mockInvalidateSystemHealthCache.mockClear();
    await downloadBtn!.trigger('click');
    await flushPromises();

    expect(ensureCalls).toHaveLength(1);
    expect((ensureCalls[0] as { method?: string })?.method).toBe('POST');
    expect(mockInvalidateSystemHealthCache).toHaveBeenCalled();
    expect(mockCheckSystemHealth).toHaveBeenCalledWith({ force: true });
    expect(mockShowToast).toHaveBeenCalledWith(
      'Video Exporter Browser downloaded and ready.',
      'success'
    );

    // 2. Failure flow surfaces backend detail inline and toast
    failDownload = true;
    const downloadBtnRetry = wrapper
      .find('[data-testid="system-tool-exporter-browser"]')
      .findAll('button')
      .find(b => b.text().includes('Download now'));
    await downloadBtnRetry!.trigger('click');
    await flushPromises();

    const browserRow = wrapper.find(
      '[data-testid="system-tool-exporter-browser"]'
    );
    expect(browserRow.find('[role="alert"]').text()).toContain(
      'No internet connection during browser download.'
    );
    expect(mockShowToast).toHaveBeenCalledWith(
      'No internet connection during browser download.',
      'error'
    );
  });

  it('allows saving empty API keys list after removing all keys or clearing key values and clears stale validation banner', async () => {
    mockEnvConfig = '[{"title":"Main","value":"k1"}]';
    const putBodies: Array<Record<string, unknown>> = [];

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (urlStr.includes('/api/system-settings')) {
          if (options?.method === 'PUT') {
            putBodies.push((options.body as Record<string, unknown>) ?? {});
            return Promise.resolve({ status: 'ok' });
          }
          return Promise.resolve({
            settings: {
              GEMINI_API_KEY: mockEnvConfig,
              FFMPEG_PATH: '',
              NODE_PATH: ''
            }
          });
        }
        if (urlStr.includes('/api/validate-gemini-key')) {
          return Promise.resolve({
            status: 'valid',
            results: [{ key: 'k1', status: 'valid', error: null }]
          });
        }
        if (urlStr.includes('/api/cookies-status')) {
          return Promise.resolve({
            exists: false,
            size_bytes: 0,
            last_modified: null
          });
        }
        return Promise.resolve({});
      })
    );

    const wrapper = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();

    const apiNav = wrapper
      .findAll('nav[aria-label="Settings sections"] button')
      .find(b => b.text().includes('AI Model'));
    expect(apiNav).toBeDefined();
    await apiNav!.trigger('click');
    await flushPromises();

    // Verify key first so a validation banner is visible
    const testBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Test Connections'));
    expect(testBtn).toBeDefined();
    await testBtn!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Gemini API keys verified successfully');

    // Remove the last key
    const removeBtn = wrapper.find('button[aria-label="Remove key 1"]');
    expect(removeBtn.exists()).toBe(true);
    await removeBtn.trigger('click');
    await flushPromises();

    expect(wrapper.text()).not.toContain(
      'Gemini API keys verified successfully'
    );
    expect(wrapper.text()).toContain('Unsaved changes');
    const saveChangesBtn = wrapper.find('[data-testid="save-api-keys-btn"]');
    expect(saveChangesBtn.exists()).toBe(true);
    expect(saveChangesBtn.text()).toContain('Save Changes');
    expect(
      wrapper.findAll('button').find(b => b.text().includes('Test Connections'))
    ).toBeUndefined();

    // Save the empty list
    mockCheckSystemHealth.mockClear();
    mockInvalidateSystemHealthCache.mockClear();
    mockShowToast.mockClear();

    await saveChangesBtn.trigger('click');
    await flushPromises();

    expect(putBodies[0]).toEqual({ GEMINI_API_KEY: '' });
    expect(wrapper.find('[data-testid="save-api-keys-btn"]').exists()).toBe(
      false
    );
    expect(wrapper.text()).not.toContain('Unsaved changes');
    expect(mockShowToast).toHaveBeenCalledWith(
      'API Keys cleared successfully!',
      'success'
    );
    expect(mockInvalidateSystemHealthCache).toHaveBeenCalledTimes(1);
    expect(mockCheckSystemHealth).toHaveBeenCalledWith({ force: true });

    // Adding a key, saving it, then clearing its input to whitespace and saving should prune the blank row
    const addBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Add API Key'));
    expect(addBtn).toBeDefined();
    await addBtn!.trigger('click');
    await flushPromises();

    await wrapper
      .find('input[aria-label="Gemini API key value 1"]')
      .setValue('k2');
    await wrapper.find('[data-testid="save-api-keys-btn"]').trigger('click');
    await flushPromises();
    expect(putBodies[1]).toEqual({
      GEMINI_API_KEY: JSON.stringify([{ title: '', value: 'k2' }])
    });

    const testBtn2 = wrapper
      .findAll('button')
      .find(b => b.text().includes('Test Connections'));
    expect(testBtn2).toBeDefined();
    await testBtn2!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Gemini API keys verified successfully');

    await wrapper
      .find('input[aria-label="Gemini API key value 1"]')
      .setValue('   ');
    await flushPromises();
    expect(wrapper.text()).not.toContain(
      'Gemini API keys verified successfully'
    );

    await wrapper.find('[data-testid="save-api-keys-btn"]').trigger('click');
    await flushPromises();

    expect(putBodies[2]).toEqual({ GEMINI_API_KEY: '' });
    expect(
      wrapper.find('input[aria-label="Gemini API key value 1"]').exists()
    ).toBe(false);
    expect(wrapper.find('[data-testid="save-api-keys-btn"]').exists()).toBe(
      false
    );
    expect(wrapper.text()).not.toContain('Unsaved changes');
  });

  it('auto-adds a single key row, opens setup guide, focuses input, and reuses empty row on repeat Configure API Key clicks', async () => {
    await useRouter().replace({ query: {} });
    mockEnvConfig = '';
    mockSystemHealth.value = {
      ffmpeg: { status: 'OK', path: '/usr/bin/ffmpeg' },
      node: { status: 'OK', path: '/usr/bin/node' },
      python_env: { status: 'OK', active: true },
      gemini_api: { status: 'Missing', has_key: false },
      cookies: { status: 'Not Configured', exists: false }
    };

    const scrollIntoViewSpy = vi.fn();
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollIntoViewSpy;
    const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus');

    let wrapper: ReturnType<typeof mount<typeof HomeSettings>> | null = null;
    try {
      wrapper = mount(HomeSettings, {
        attachTo: document.body,
        global: {
          stubs: {
            Icon: true,
            NuxtIcon: true
          }
        }
      });
      await flushPromises();

      expect(wrapper.find('#settings-api').exists()).toBe(true);
      expect(wrapper.findAll('input[name^="key_value_"]')).toHaveLength(0);
      expect(wrapper.find('[data-testid="api-key-guide-hint"]').exists()).toBe(
        false
      );

      const guide = wrapper.find('[data-testid="gemini-key-guide"]');
      const guideEl = guide.element as HTMLDetailsElement;
      expect(guideEl.open).toBe(false);

      // Clicking the banner container itself must not trigger the action
      await wrapper.find('[role="alert"]').trigger('click');
      await flushPromises();
      expect(wrapper.findAll('input[name^="key_value_"]')).toHaveLength(0);
      expect(wrapper.find('[data-testid="api-key-guide-hint"]').exists()).toBe(
        false
      );
      expect(guideEl.open).toBe(false);

      const actionBtn = wrapper.find('[data-testid="prerequisite-action-btn"]');
      expect(actionBtn.exists()).toBe(true);
      expect(actionBtn.text()).toContain('Configure API Key');
      expect(actionBtn.classes()).toContain('active:bg-amber-500/40');

      await actionBtn.trigger('click');
      await flushPromises();
      await nextTick();

      const keyInputsAfterFirst = wrapper.findAll('input[name^="key_value_"]');
      expect(keyInputsAfterFirst).toHaveLength(1);
      expect((keyInputsAfterFirst[0]!.element as HTMLInputElement).value).toBe(
        ''
      );
      expect(wrapper.text()).toContain('Unsaved changes');

      expect(wrapper.find('[data-testid="api-key-guide-hint"]').exists()).toBe(
        false
      );
      expect(wrapper.text()).not.toContain(
        'Paste your Gemini API key into the field below, then click Save Keys.'
      );
      expect(guideEl.open).toBe(true);
      expect(
        wrapper.find('[data-testid="gemini-api-keys-section"]').classes()
      ).toContain('gemini-keys-spotlight');
      expect(scrollIntoViewSpy).toHaveBeenCalledTimes(1);

      const firstKeyInput = keyInputsAfterFirst[0]!.element as HTMLInputElement;
      expect(document.activeElement).toBe(firstKeyInput);
      expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });

      // Move focus away and click Configure API Key again: must reuse empty row
      (actionBtn.element as HTMLButtonElement).focus();
      await actionBtn.trigger('click');
      await flushPromises();
      await nextTick();

      expect(wrapper.findAll('input[name^="key_value_"]')).toHaveLength(1);
      expect(document.activeElement).toBe(firstKeyInput);
      expect(scrollIntoViewSpy).toHaveBeenCalledTimes(2);
    } finally {
      wrapper?.unmount();
      focusSpy.mockRestore();
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it('switches from System tab via Configure API Key, opens setup guide, handles async mount focus, and stays closed without re-focusing on normal tab switches', async () => {
    await useRouter().replace({ query: { tab: 'system' } });
    mockEnvConfig = '';
    mockSystemHealth.value = {
      ffmpeg: { status: 'OK', path: '/usr/bin/ffmpeg' },
      node: { status: 'OK', path: '/usr/bin/node' },
      python_env: { status: 'OK', active: true },
      gemini_api: { status: 'Missing', has_key: false },
      cookies: { status: 'Not Configured', exists: false }
    };

    const scrollIntoViewSpy = vi.fn();
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollIntoViewSpy;
    const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus');

    let wrapper: ReturnType<typeof mount<typeof HomeSettings>> | null = null;
    try {
      wrapper = mount(HomeSettings, {
        attachTo: document.body,
        global: {
          stubs: {
            Icon: true,
            NuxtIcon: true
          }
        }
      });
      await flushPromises();

      expect(wrapper.find('#settings-system').exists()).toBe(true);
      expect(wrapper.find('#settings-api').exists()).toBe(false);

      await wrapper
        .find('[data-testid="prerequisite-action-btn"]')
        .trigger('click');
      await flushPromises();
      await nextTick();
      await flushPromises();

      expect(wrapper.find('#settings-api').exists()).toBe(true);
      const firstInput = wrapper.find('input[name="key_value_0"]');
      expect(firstInput.exists()).toBe(true);
      expect(wrapper.find('[data-testid="api-key-guide-hint"]').exists()).toBe(
        false
      );
      expect(
        (
          wrapper.find('[data-testid="gemini-key-guide"]')
            .element as HTMLDetailsElement
        ).open
      ).toBe(true);
      expect(
        wrapper.find('[data-testid="gemini-api-keys-section"]').classes()
      ).toContain('gemini-keys-spotlight');
      expect(scrollIntoViewSpy).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(firstInput.element);
      expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });

      scrollIntoViewSpy.mockClear();
      focusSpy.mockClear();

      const navButtons = wrapper.findAll(
        'nav[aria-label="Settings sections"] button'
      );
      const whisperNav = navButtons.find(b =>
        b.text().includes('Transcription')
      );
      const apiNav = navButtons.find(b => b.text().includes('AI Model'));
      expect(whisperNav).toBeDefined();
      expect(apiNav).toBeDefined();

      await whisperNav!.trigger('click');
      await flushPromises();
      await nextTick();
      await flushPromises();
      expect(wrapper.find('#settings-whisper').exists()).toBe(true);

      (apiNav!.element as HTMLButtonElement).focus();
      focusSpy.mockClear();

      await apiNav!.trigger('click');
      await flushPromises();
      await nextTick();
      await flushPromises();

      expect(wrapper.find('#settings-api').exists()).toBe(true);
      expect(wrapper.find('[data-testid="api-key-guide-hint"]').exists()).toBe(
        false
      );
      expect(
        (
          wrapper.find('[data-testid="gemini-key-guide"]')
            .element as HTMLDetailsElement
        ).open
      ).toBe(false);
      expect(scrollIntoViewSpy).not.toHaveBeenCalled();
      expect(
        wrapper.find('[data-testid="gemini-api-keys-section"]').classes()
      ).not.toContain('gemini-keys-spotlight');
      const remountedInput = wrapper.find('input[name="key_value_0"]').element;
      expect(document.activeElement).not.toBe(remountedInput);
      expect(focusSpy).not.toHaveBeenCalled();
    } finally {
      wrapper?.unmount();
      focusSpy.mockRestore();
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it('focuses Save Keys for unsaved non-empty key, collapses setup guide on save, and keeps guide closed after clearing back to 0 keys', async () => {
    await useRouter().replace({ query: {} });
    mockEnvConfig = '';
    mockSystemHealth.value = {
      ffmpeg: { status: 'OK', path: '/usr/bin/ffmpeg' },
      node: { status: 'OK', path: '/usr/bin/node' },
      python_env: { status: 'OK', active: true },
      gemini_api: { status: 'Missing', has_key: false },
      cookies: { status: 'Not Configured', exists: false }
    };

    const putBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (urlStr.includes('/api/system-settings')) {
          if (options?.method === 'PUT') {
            putBodies.push((options.body as Record<string, unknown>) ?? {});
            return Promise.resolve({ status: 'ok' });
          }
          return Promise.resolve({
            settings: {
              GEMINI_API_KEY: mockEnvConfig,
              FFMPEG_PATH: '',
              NODE_PATH: ''
            }
          });
        }
        if (urlStr.includes('/api/cookies-status')) {
          return Promise.resolve({
            exists: false,
            size_bytes: 0,
            last_modified: null
          });
        }
        return Promise.resolve({});
      })
    );

    const scrollIntoViewSpy = vi.fn();
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollIntoViewSpy;
    const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus');

    let wrapper: ReturnType<typeof mount<typeof HomeSettings>> | null = null;
    try {
      wrapper = mount(HomeSettings, {
        attachTo: document.body,
        global: {
          stubs: {
            Icon: true,
            NuxtIcon: true
          }
        }
      });
      await flushPromises();

      const actionBtn = wrapper.find('[data-testid="prerequisite-action-btn"]');
      const guideEl = () =>
        wrapper!.find('[data-testid="gemini-key-guide"]')
          .element as HTMLDetailsElement;

      // 1. Start guided flow with empty row -> opens guide, no inline hint
      expect(guideEl().open).toBe(false);
      await actionBtn.trigger('click');
      await flushPromises();
      await nextTick();

      expect(wrapper.find('[data-testid="api-key-guide-hint"]').exists()).toBe(
        false
      );
      expect(wrapper.text()).not.toContain(
        'Paste your Gemini API key into the field below, then click Save Keys.'
      );
      expect(guideEl().open).toBe(true);

      await wrapper
        .find('input[name="key_value_0"]')
        .setValue('AIzaSyUnsavedKey1');
      await nextTick();

      // 2. Clicking Configure API Key with unsaved non-empty key focuses Save Keys
      (actionBtn.element as HTMLButtonElement).focus();
      await actionBtn.trigger('click');
      await flushPromises();
      await nextTick();

      const saveBtn = wrapper.find('[data-testid="save-api-keys-btn"]');
      expect(wrapper.findAll('input[name^="key_value_"]')).toHaveLength(1);
      expect(document.activeElement).toBe(saveBtn.element);
      expect(guideEl().open).toBe(true);

      // 3. Saving non-empty key collapses setup guide
      await wrapper.find('[data-testid="save-api-keys-btn"]').trigger('click');
      await flushPromises();
      await nextTick();

      expect(putBodies[0]).toEqual({
        GEMINI_API_KEY: JSON.stringify([
          { title: '', value: 'AIzaSyUnsavedKey1' }
        ])
      });
      expect(guideEl().open).toBe(false);

      // 4. Removing all keys and saving empty list keeps setup guide closed
      await wrapper.find('button[aria-label="Remove key 1"]').trigger('click');
      await nextTick();
      await wrapper.find('[data-testid="save-api-keys-btn"]').trigger('click');
      await flushPromises();
      await nextTick();

      expect(putBodies[1]).toEqual({ GEMINI_API_KEY: '' });
      expect(guideEl().open).toBe(false);

      // 5. Clicking Configure API Key again opens the setup guide
      await actionBtn.trigger('click');
      await flushPromises();
      await nextTick();
      expect(guideEl().open).toBe(true);
    } finally {
      wrapper?.unmount();
      focusSpy.mockRestore();
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it('does not flash setup guide open before fetchSettings completes when saved keys exist', async () => {
    await useRouter().replace({ query: {} });
    mockSystemHealth.value = {
      ffmpeg: { status: 'OK', path: '/usr/bin/ffmpeg' },
      node: { status: 'OK', path: '/usr/bin/node' },
      python_env: { status: 'OK', active: true },
      gemini_api: { status: 'Configured', has_key: true },
      cookies: { status: 'Not Configured', exists: false }
    };

    let resolveSettings!: (val: unknown) => void;
    const deferredSettings = new Promise(resolve => {
      resolveSettings = resolve;
    });

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation(url => {
        const urlStr = String(url);
        if (urlStr.includes('/api/system-settings')) {
          return deferredSettings;
        }
        if (urlStr.includes('/api/cookies-status')) {
          return Promise.resolve({
            exists: false,
            size_bytes: 0,
            last_modified: null
          });
        }
        return Promise.resolve({});
      })
    );

    let wrapper: ReturnType<typeof mount<typeof HomeSettings>> | null = null;
    try {
      wrapper = mount(HomeSettings, {
        global: {
          stubs: {
            Icon: true,
            NuxtIcon: true
          }
        }
      });
      await nextTick();

      const guideEl = wrapper.find('[data-testid="gemini-key-guide"]')
        .element as HTMLDetailsElement;
      expect(guideEl.open).toBe(false);

      resolveSettings({
        settings: {
          GEMINI_API_KEY: '[{"title":"Main","value":"AIzaSySavedKey"}]',
          FFMPEG_PATH: '',
          NODE_PATH: ''
        }
      });
      await flushPromises();
      await nextTick();

      expect(guideEl.open).toBe(false);
      expect(wrapper.find('input[name="key_value_0"]').exists()).toBe(true);
    } finally {
      wrapper?.unmount();
    }
  });

  it('keeps Review System Tools scoped to System tab without adding a key row or opening the setup guide', async () => {
    await useRouter().replace({ query: {} });
    mockEnvConfig = '';
    mockSystemHealth.value = {
      ffmpeg: { status: 'Missing', path: '' },
      node: { status: 'OK', path: '/usr/bin/node' },
      python_env: { status: 'OK', active: true },
      gemini_api: { status: 'Missing', has_key: false },
      cookies: { status: 'Not Configured', exists: false }
    };

    const scrollIntoViewSpy = vi.fn();
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollIntoViewSpy;

    let wrapper: ReturnType<typeof mount<typeof HomeSettings>> | null = null;
    try {
      wrapper = mount(HomeSettings, {
        global: {
          stubs: {
            Icon: true,
            NuxtIcon: true
          }
        }
      });
      await flushPromises();

      const actionBtn = wrapper.find('[data-testid="prerequisite-action-btn"]');
      expect(actionBtn.text()).toContain('Review System Tools');

      await actionBtn.trigger('click');
      await flushPromises();
      await nextTick();

      expect(wrapper.find('#settings-system').exists()).toBe(true);

      const apiNav = wrapper
        .findAll('nav[aria-label="Settings sections"] button')
        .find(b => b.text().includes('AI Model'));
      await apiNav!.trigger('click');
      await flushPromises();
      await nextTick();

      expect(wrapper.findAll('input[name^="key_value_"]')).toHaveLength(0);
      expect(wrapper.find('[data-testid="api-key-guide-hint"]').exists()).toBe(
        false
      );
      expect(
        (
          wrapper.find('[data-testid="gemini-key-guide"]')
            .element as HTMLDetailsElement
        ).open
      ).toBe(false);
      expect(scrollIntoViewSpy).not.toHaveBeenCalled();
    } finally {
      wrapper?.unmount();
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it('clears pending guided focus when switching away to whisper before GeminiKeysPane mounts', async () => {
    await useRouter().replace({ query: { tab: 'system' } });
    mockEnvConfig = '';
    mockSystemHealth.value = {
      ffmpeg: { status: 'OK', path: '/usr/bin/ffmpeg' },
      node: { status: 'OK', path: '/usr/bin/node' },
      python_env: { status: 'OK', active: true },
      gemini_api: { status: 'Missing', has_key: false },
      cookies: { status: 'Not Configured', exists: false }
    };

    const scrollIntoViewSpy = vi.fn();
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollIntoViewSpy;
    const focusSpy = vi.spyOn(HTMLElement.prototype, 'focus');

    let wrapper: ReturnType<typeof mount<typeof HomeSettings>> | null = null;
    try {
      wrapper = mount(HomeSettings, {
        attachTo: document.body,
        global: {
          stubs: {
            Icon: true,
            NuxtIcon: true
          }
        }
      });
      await flushPromises();

      const actionBtn = wrapper.find('[data-testid="prerequisite-action-btn"]')
        .element as HTMLButtonElement;
      const navButtons = wrapper.findAll(
        'nav[aria-label="Settings sections"] button'
      );
      const whisperNav = navButtons.find(b =>
        b.text().includes('Transcription')
      );
      const apiNav = navButtons.find(b => b.text().includes('AI Model'));
      expect(whisperNav).toBeDefined();
      expect(apiNav).toBeDefined();

      // Trigger guided action from System, then cancel immediately before GeminiKeysPane mounts
      actionBtn.click();
      (whisperNav!.element as HTMLButtonElement).click();
      await flushPromises();
      await nextTick();
      await flushPromises();

      expect(wrapper.find('#settings-whisper').exists()).toBe(true);
      expect(scrollIntoViewSpy).not.toHaveBeenCalled();

      focusSpy.mockClear();
      await apiNav!.trigger('click');
      await flushPromises();
      await nextTick();
      await flushPromises();

      expect(wrapper.find('#settings-api').exists()).toBe(true);
      expect(scrollIntoViewSpy).not.toHaveBeenCalled();
      expect(
        wrapper.find('[data-testid="gemini-api-keys-section"]').classes()
      ).not.toContain('gemini-keys-spotlight');
      expect(
        (
          wrapper.find('[data-testid="gemini-key-guide"]')
            .element as HTMLDetailsElement
        ).open
      ).toBe(false);
      const inputEl = wrapper.find('input[name="key_value_0"]').element;
      expect(document.activeElement).not.toBe(inputEl);
      expect(focusSpy).not.toHaveBeenCalled();
    } finally {
      wrapper?.unmount();
      focusSpy.mockRestore();
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it('preserves guided empty row if Configure API Key is clicked before deferred fetchSettings resolves empty', async () => {
    await useRouter().replace({ query: {} });
    mockSystemHealth.value = {
      ffmpeg: { status: 'OK', path: '/usr/bin/ffmpeg' },
      node: { status: 'OK', path: '/usr/bin/node' },
      python_env: { status: 'OK', active: true },
      gemini_api: { status: 'Missing', has_key: false },
      cookies: { status: 'Not Configured', exists: false }
    };

    let resolveSettings!: (val: unknown) => void;
    const deferredSettings = new Promise(resolve => {
      resolveSettings = resolve;
    });

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation(url => {
        const urlStr = String(url);
        if (urlStr.includes('/api/system-settings')) {
          return deferredSettings;
        }
        if (urlStr.includes('/api/cookies-status')) {
          return Promise.resolve({
            exists: false,
            size_bytes: 0,
            last_modified: null
          });
        }
        return Promise.resolve({});
      })
    );

    let wrapper: ReturnType<typeof mount<typeof HomeSettings>> | null = null;
    try {
      wrapper = mount(HomeSettings, {
        global: {
          stubs: {
            Icon: true,
            NuxtIcon: true
          }
        }
      });
      await nextTick();

      await wrapper
        .find('[data-testid="prerequisite-action-btn"]')
        .trigger('click');
      await nextTick();

      expect(wrapper.findAll('input[name^="key_value_"]')).toHaveLength(1);
      expect(wrapper.find('[data-testid="api-key-guide-hint"]').exists()).toBe(
        false
      );
      expect(
        (
          wrapper.find('[data-testid="gemini-key-guide"]')
            .element as HTMLDetailsElement
        ).open
      ).toBe(true);

      resolveSettings({
        settings: {
          GEMINI_API_KEY: '',
          FFMPEG_PATH: '',
          NODE_PATH: ''
        }
      });
      await flushPromises();
      await nextTick();

      expect(wrapper.findAll('input[name^="key_value_"]')).toHaveLength(1);
      expect(wrapper.find('[data-testid="api-key-guide-hint"]').exists()).toBe(
        false
      );
      expect(
        (
          wrapper.find('[data-testid="gemini-key-guide"]')
            .element as HTMLDetailsElement
        ).open
      ).toBe(true);
      expect(wrapper.text()).toContain('Unsaved changes');
    } finally {
      wrapper?.unmount();
    }
  });

  it('keeps setup guide closed when fetchSettings fails and healthData lacks gemini_api', async () => {
    await useRouter().replace({ query: {} });
    mockSystemHealth.value = {
      ffmpeg: { status: 'OK', path: '/usr/bin/ffmpeg' },
      node: { status: 'OK', path: '/usr/bin/node' },
      python_env: { status: 'OK', active: true },
      cookies: { status: 'Not Configured', exists: false }
    };

    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation(url => {
        const urlStr = String(url);
        if (urlStr.includes('/api/system-settings')) {
          return Promise.reject(new Error('Network error'));
        }
        if (urlStr.includes('/api/cookies-status')) {
          return Promise.resolve({
            exists: false,
            size_bytes: 0,
            last_modified: null
          });
        }
        return Promise.resolve({});
      })
    );

    let wrapper: ReturnType<typeof mount<typeof HomeSettings>> | null = null;
    try {
      wrapper = mount(HomeSettings, {
        global: {
          stubs: {
            Icon: true,
            NuxtIcon: true
          }
        }
      });
      await flushPromises();
      await nextTick();

      const guideEl = wrapper.find('[data-testid="gemini-key-guide"]')
        .element as HTMLDetailsElement;
      expect(guideEl.open).toBe(false);
    } finally {
      wrapper?.unmount();
      consoleErrorSpy.mockRestore();
    }
  });

  it('auto-clears active config PipelineErrorCard only when saving at least one usable Gemini API key', async () => {
    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });
    await flushPromises();
    const vm = wrapper.vm as any;

    // 1. Valid non-placeholder key clears origin === 'config' error
    mockJobErrorDetail.value = {
      origin: 'config',
      code: 'missing_api_key',
      title: 'Gemini API key not configured',
      message: 'Add a key',
      hint: 'Open Settings > AI Model.',
      retryable: false
    };
    vm.keysList = [{ title: 'Primary', value: 'AIzaSyValidKey123456' }];
    await vm.saveApiKeys();
    expect(mockClearJobError).toHaveBeenCalledTimes(1);

    // 2. Clearing keys does NOT clear config error
    mockClearJobError.mockClear();
    vm.keysList = [];
    await vm.saveApiKeys();
    expect(mockClearJobError).not.toHaveBeenCalled();

    // 3. Only placeholder / whitespace / non-ASCII keys do NOT clear config error
    vm.keysList = [
      { title: 'Placeholder', value: 'your_gemini_api_key_here' },
      { title: 'Space', value: 'AIza bad key' },
      { title: 'Unicode', value: 'AQ.bad\u00e5' }
    ];
    await vm.saveApiKeys();
    expect(mockClearJobError).not.toHaveBeenCalled();

    // 4. Non-config error (e.g. youtube) is NOT cleared by saving a valid key
    mockJobErrorDetail.value = {
      origin: 'youtube',
      code: 'youtube_download_error',
      title: 'YouTube error',
      message: 'Failed',
      hint: 'Try again later.',
      retryable: true
    };
    vm.keysList = [{ title: 'Primary', value: 'AIzaSyValidKey123456' }];
    await vm.saveApiKeys();
    expect(mockClearJobError).not.toHaveBeenCalled();
  });

  it('hydrates and saves TRANSCRIPTION_ENGINE, rolls back on error, updates sidebar badge, and clears TinyASR cache', async () => {
    let shouldFailPut = false;
    const putBodies: Array<Record<string, unknown>> = [];
    let deleteCacheCalled = false;
    let getCacheCalls = 0;

    vi.stubGlobal(
      '$fetch',
      vi.fn(
        async (
          url: string,
          options?: { method?: string; body?: Record<string, unknown> }
        ) => {
          if (
            url.includes('/api/system-settings') &&
            (!options?.method || options.method === 'GET')
          ) {
            return {
              settings: {
                GEMINI_API_KEY: '',
                GEMINI_MODEL: 'gemini-3.5-flash-lite',
                GEMINI_THINKING_LEVEL: 'auto',
                TRANSCRIPTION_ENGINE: 'tinyasr',
                WHISPER_MODEL: 'medium',
                FFMPEG_PATH: '',
                NODE_PATH: ''
              }
            };
          }
          if (url.includes('/api/whisper/models')) {
            return {
              models: {
                medium: {
                  model_id: 'medium',
                  repo_id: 'Systran/faster-whisper-medium',
                  downloaded: false,
                  size_bytes: 0,
                  estimated_size_bytes: 1_530_000_000
                },
                'large-v3': {
                  model_id: 'large-v3',
                  repo_id: 'Systran/faster-whisper-large-v3',
                  downloaded: false,
                  size_bytes: 0,
                  estimated_size_bytes: 3_090_000_000
                }
              },
              active_download: {
                status: 'idle',
                model_id: null,
                downloaded_bytes: 0,
                total_bytes: 0,
                percent: 0,
                current_file: null,
                error: null
              }
            };
          }
          if (
            url.includes('/api/system-settings') &&
            options?.method === 'PUT'
          ) {
            putBodies.push(options.body ?? {});
            if (shouldFailPut) throw new Error('Backend rejected');
            return { status: 'ok' };
          }
          if (
            url.includes('/api/tinyasr/cache') &&
            options?.method === 'DELETE'
          ) {
            deleteCacheCalled = true;
            return {
              status: 'ok',
              deleted_count: 1,
              cache_dir: '/cache/rev-0b8ad96c026b',
              revision: '0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239',
              packs: [],
              pack_count: 0,
              total_size_bytes: 0
            };
          }
          if (url.includes('/api/tinyasr/cache')) {
            getCacheCalls += 1;
            return {
              cache_dir: '/cache/rev-0b8ad96c026b',
              revision: '0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239',
              packs: [
                {
                  file: 'id-ms.tzf.gz',
                  label: 'Indonesian, Malay',
                  kind: 'language',
                  size_bytes: 31307736
                }
              ],
              pack_count: 1,
              total_size_bytes: 31307736
            };
          }
          if (url.includes('/api/cookies-status')) {
            return { exists: false, size_bytes: 0, last_modified: null };
          }
          return {};
        }
      )
    );

    const wrapper = mount(HomeSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          Transition: false
        }
      }
    });
    await flushPromises();

    expect(mockTranscriptionEngine.value).toBe('tinyasr');
    expect(mockWhisperModel.value).toBe('medium');
    const vm = wrapper.vm as unknown as {
      switchTab: (tab: string) => void;
      updateTranscriptionEngine: (
        engine: 'faster-whisper' | 'tinyasr'
      ) => Promise<void>;
      clearTinyasrCache: () => Promise<void>;
      sections: Array<{ id: string; badgeText: string }>;
      tinyasrCache: { pack_count: number } | null;
    };

    const transcriptionNav = vm.sections.find(s => s.id === 'whisper');
    expect(transcriptionNav?.badgeText).toBe('TinyASR');

    vm.switchTab('whisper');
    await flushPromises();
    expect(vm.tinyasrCache?.pack_count).toBe(1);
    expect(getCacheCalls).toBe(1);

    await vm.clearTinyasrCache();
    expect(deleteCacheCalled).toBe(true);
    expect(vm.tinyasrCache?.pack_count).toBe(0);

    // Rollback on PUT failure
    putBodies.length = 0;
    shouldFailPut = true;
    await vm.updateTranscriptionEngine('faster-whisper');
    expect(putBodies[0]).toEqual({ TRANSCRIPTION_ENGINE: 'faster-whisper' });
    expect(mockTranscriptionEngine.value).toBe('tinyasr');
    expect(mockShowToast).toHaveBeenCalledWith(
      expect.stringContaining('Failed to switch transcription engine'),
      'error'
    );
  });

  it('starts background download for uncached Whisper, reconnects safely without cancelling on unmount, cancels cleanly, and reverts to TinyASR on active delete', async () => {
    const calledUrls: string[] = [];
    let isDownloading = false;
    let isDownloaded = true;
    mockTranscriptionEngine.value = 'tinyasr';
    mockWhisperModel.value = 'medium';

    vi.stubGlobal('EventSource', undefined);
    vi.stubGlobal(
      '$fetch',
      vi.fn(async (url: string, options?: { method?: string }) => {
        const u = String(url);
        calledUrls.push(`${options?.method ?? 'GET'} ${u}`);
        if (u.includes('/api/system-settings')) {
          return {
            settings: {
              GEMINI_API_KEY: '',
              GEMINI_MODEL: 'gemini-3.5-flash-lite',
              GEMINI_THINKING_LEVEL: 'auto',
              TRANSCRIPTION_ENGINE: 'tinyasr',
              WHISPER_MODEL: 'medium',
              FFMPEG_PATH: '',
              NODE_PATH: ''
            }
          };
        }
        if (
          u.includes('/api/whisper/models/medium/download') &&
          options?.method === 'POST'
        ) {
          isDownloading = true;
          return {
            models: {
              medium: {
                model_id: 'medium',
                repo_id: 'Systran/faster-whisper-medium',
                downloaded: false,
                size_bytes: 0,
                estimated_size_bytes: 1_530_000_000
              },
              'large-v3': {
                model_id: 'large-v3',
                repo_id: 'Systran/faster-whisper-large-v3',
                downloaded: isDownloaded,
                size_bytes: isDownloaded ? 3_090_000_000 : 0,
                estimated_size_bytes: 3_090_000_000
              }
            },
            active_download: {
              status: 'downloading',
              model_id: 'medium',
              downloaded_bytes: 150_000_000,
              total_bytes: 1_530_000_000,
              percent: 10,
              current_file: 'model.bin',
              error: null
            }
          };
        }
        if (
          u.includes('/api/whisper/models/download/cancel') &&
          options?.method === 'POST'
        ) {
          isDownloading = false;
          return {
            status: 'ok',
            active_download: {
              status: 'cancelled',
              model_id: 'medium',
              downloaded_bytes: 150_000_000,
              total_bytes: 1_530_000_000,
              percent: 10,
              current_file: null,
              error: null
            }
          };
        }
        if (
          u.includes('/api/whisper/models/large-v3') &&
          options?.method === 'DELETE'
        ) {
          isDownloaded = false;
          return {
            status: 'ok',
            freed_bytes: 3_090_000_000,
            switched_to_tinyasr: true,
            models: {
              medium: {
                model_id: 'medium',
                repo_id: 'Systran/faster-whisper-medium',
                downloaded: false,
                size_bytes: 0,
                estimated_size_bytes: 1_530_000_000
              },
              'large-v3': {
                model_id: 'large-v3',
                repo_id: 'Systran/faster-whisper-large-v3',
                downloaded: false,
                size_bytes: 0,
                estimated_size_bytes: 3_090_000_000
              }
            },
            active_download: {
              status: 'idle',
              model_id: null,
              downloaded_bytes: 0,
              total_bytes: 0,
              percent: 0,
              current_file: null,
              error: null
            }
          };
        }
        if (u.includes('/api/whisper/models')) {
          return {
            models: {
              medium: {
                model_id: 'medium',
                repo_id: 'Systran/faster-whisper-medium',
                downloaded: false,
                size_bytes: 0,
                estimated_size_bytes: 1_530_000_000
              },
              'large-v3': {
                model_id: 'large-v3',
                repo_id: 'Systran/faster-whisper-large-v3',
                downloaded: isDownloaded,
                size_bytes: isDownloaded ? 3_090_000_000 : 0,
                estimated_size_bytes: 3_090_000_000
              }
            },
            active_download: isDownloading
              ? {
                  status: 'downloading',
                  model_id: 'medium',
                  downloaded_bytes: 400_000_000,
                  total_bytes: 1_530_000_000,
                  percent: 26,
                  current_file: 'model.bin',
                  error: null
                }
              : {
                  status: 'idle',
                  model_id: null,
                  downloaded_bytes: 0,
                  total_bytes: 0,
                  percent: 0,
                  current_file: null,
                  error: null
                }
          };
        }
        if (u.includes('/api/tinyasr/cache')) {
          return {
            cache_dir: '/cache/rev-abc',
            revision: '0b8ad96c',
            packs: [],
            pack_count: 0,
            total_size_bytes: 0
          };
        }
        return {};
      })
    );

    const wrapper = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();
    const tabBtn1 = wrapper
      .findAll('nav[aria-label="Settings sections"] button')
      .find(b => b.text().includes('Transcription'));
    await tabBtn1!.trigger('click');
    await flushPromises();

    // 1. Click uncached Whisper Medium -> starts background download while TinyASR stays active
    const medCard = wrapper
      .find('[aria-label="Transcription engine"]')
      .findAll('button[role="radio"]')
      .find(b => b.text().includes('Whisper Medium'));
    expect(medCard).toBeDefined();
    await medCard!.trigger('click');
    await flushPromises();

    expect(
      calledUrls.some(c => c.includes('/api/whisper/models/medium/download'))
    ).toBe(true);
    expect(mockTranscriptionEngine.value).toBe('tinyasr');
    expect(
      wrapper.find('[data-testid="download-progress-medium"]').exists()
    ).toBe(true);

    // 2. Unmount does NOT call /cancel
    wrapper.unmount();
    expect(calledUrls.some(c => c.includes('/download/cancel'))).toBe(false);

    // 3. Remounting reconnects to the in-progress download
    const wrapper2 = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();
    const tabBtn2 = wrapper2
      .findAll('nav[aria-label="Settings sections"] button')
      .find(b => b.text().includes('Transcription'));
    await tabBtn2!.trigger('click');
    await flushPromises();
    expect(
      wrapper2.find('[data-testid="download-progress-medium"]').text()
    ).toContain('26%');

    // 4. Cancel keeps TinyASR active
    const cancelBtn = wrapper2
      .find('[data-testid="download-progress-medium"]')
      .findAll('button')
      .find(b => b.text().trim() === 'Cancel');
    await cancelBtn!.trigger('click');
    await flushPromises();
    expect(
      calledUrls.some(c => c.includes('/api/whisper/models/download/cancel'))
    ).toBe(true);
    expect(mockTranscriptionEngine.value).toBe('tinyasr');

    // 5. Deleting active Whisper model reverts engine back to TinyASR
    mockTranscriptionEngine.value = 'faster-whisper';
    mockWhisperModel.value = 'large-v3';
    await flushPromises();
    await wrapper2
      .find('[data-testid="delete-whisper-large-v3"]')
      .trigger('click');
    await flushPromises();
    expect(
      calledUrls.some(
        c => c.includes('DELETE') && c.includes('/api/whisper/models/large-v3')
      )
    ).toBe(true);
    expect(mockTranscriptionEngine.value).toBe('tinyasr');
  });

  it('consumes ?downloadModel=medium by stripping query and starting download when uncached', async () => {
    const calledUrls: string[] = [];
    mockTranscriptionEngine.value = 'tinyasr';
    mockWhisperModel.value = 'medium';

    vi.stubGlobal('EventSource', undefined);
    vi.stubGlobal(
      '$fetch',
      vi.fn(async (url: string, options?: { method?: string }) => {
        const u = String(url);
        calledUrls.push(`${options?.method ?? 'GET'} ${u}`);
        if (u.includes('/api/system-settings')) {
          return {
            settings: {
              GEMINI_API_KEY: '',
              GEMINI_MODEL: 'gemini-3.5-flash-lite',
              GEMINI_THINKING_LEVEL: 'auto',
              TRANSCRIPTION_ENGINE: 'tinyasr',
              WHISPER_MODEL: 'medium',
              FFMPEG_PATH: '',
              NODE_PATH: ''
            }
          };
        }
        if (
          u.includes('/api/whisper/models/medium/download') &&
          options?.method === 'POST'
        ) {
          return buildWhisperModelsStatus([], {
            status: 'downloading',
            model_id: 'medium',
            downloaded_bytes: 120_000_000,
            total_bytes: 1_530_000_000,
            percent: 8,
            current_file: 'Downloading model weights...',
            error: null
          });
        }
        if (u.includes('/api/whisper/models')) {
          return buildWhisperModelsStatus([]);
        }
        if (u.includes('/api/tinyasr/cache')) {
          return {
            cache_dir: '/cache/rev-abc',
            revision: '0b8ad96c',
            packs: [],
            pack_count: 0,
            total_size_bytes: 0
          };
        }
        return {};
      })
    );

    await useRouter().replace({
      query: { tab: 'whisper', downloadModel: 'medium' }
    });
    const wrapper = mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();
    await vi.waitFor(() => {
      expect(useRoute().query.downloadModel).toBeUndefined();
    });
    expect(
      calledUrls.some(
        c =>
          c.startsWith('POST ') &&
          c.includes('/api/whisper/models/medium/download')
      )
    ).toBe(true);
    expect(mockTranscriptionEngine.value).toBe('tinyasr');
    expect(
      wrapper.find('[data-testid="download-progress-medium"]').exists()
    ).toBe(true);
    await useRouter().replace({ query: {} });
  });

  it('consumes ?downloadModel=medium by activating inline when already cached', async () => {
    const calledUrls: string[] = [];
    const putBodies: unknown[] = [];
    mockTranscriptionEngine.value = 'tinyasr';
    mockWhisperModel.value = 'medium';

    vi.stubGlobal('EventSource', undefined);
    vi.stubGlobal(
      '$fetch',
      vi.fn(
        async (url: string, options?: { method?: string; body?: unknown }) => {
          const u = String(url);
          calledUrls.push(`${options?.method ?? 'GET'} ${u}`);
          if (u.includes('/api/system-settings') && options?.method === 'PUT') {
            putBodies.push(options.body);
            return { status: 'ok' };
          }
          if (u.includes('/api/system-settings')) {
            return {
              settings: {
                GEMINI_API_KEY: '',
                GEMINI_MODEL: 'gemini-3.5-flash-lite',
                GEMINI_THINKING_LEVEL: 'auto',
                TRANSCRIPTION_ENGINE: 'tinyasr',
                WHISPER_MODEL: 'medium',
                FFMPEG_PATH: '',
                NODE_PATH: ''
              }
            };
          }
          if (u.includes('/api/whisper/models')) {
            return buildWhisperModelsStatus(['medium']);
          }
          if (u.includes('/api/tinyasr/cache')) {
            return {
              cache_dir: '/cache/rev-abc',
              revision: '0b8ad96c',
              packs: [],
              pack_count: 0,
              total_size_bytes: 0
            };
          }
          return {};
        }
      )
    );

    await useRouter().replace({
      query: { tab: 'whisper', downloadModel: 'medium' }
    });
    mount(HomeSettings, {
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await flushPromises();
    await vi.waitFor(() => {
      expect(useRoute().query.downloadModel).toBeUndefined();
    });
    expect(putBodies).toEqual([
      { TRANSCRIPTION_ENGINE: 'faster-whisper', WHISPER_MODEL: 'medium' }
    ]);
    expect(calledUrls.some(c => c.includes('/download'))).toBe(false);
    expect(mockTranscriptionEngine.value).toBe('faster-whisper');
    await useRouter().replace({ query: {} });
  });
});
