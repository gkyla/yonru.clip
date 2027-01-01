// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import UnifiedAnalyzerPanel from '../../app/components/home/UnifiedAnalyzerPanel.vue';
import HookResultsGallery from '../../app/components/home/HookResultsGallery.vue';
import { ref } from 'vue';

const mockRaf = (cb: any) => {
  try {
    cb(Date.now());
  } catch {}
  return 0;
};
(globalThis as any).requestAnimationFrame = mockRaf;
if (typeof window !== 'undefined')
  (window as any).requestAnimationFrame = mockRaf;
if (typeof global !== 'undefined')
  (global as any).requestAnimationFrame = mockRaf;

if (typeof global.history === 'undefined') {
  global.history = {
    pushState: vi.fn(),
    replaceState: vi.fn(),
    go: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    length: 1,
    state: null
  } as any;
}

const mockState = {
  youtubeUrl: ref('https://youtube.com/watch?v=dQw4w9WgXcQ'),
  selectedPrompt: ref('prompt.json'),
  promptFolders: ref([
    { id: 'f-podcast', name: 'Podcast' },
    { id: 'f-empty', name: 'Empty Folder' }
  ]),
  promptsList: ref([
    {
      id: 'prompt.json',
      name: 'Default Viral Short',
      description: 'Balanced viral hooks for casual podcast conversations',
      folderId: 'f-podcast'
    },
    {
      id: 'custom.json',
      name: 'Custom Clip Archetype',
      description: '',
      folderId: 'f-podcast'
    }
  ]),
  extractionMode: ref('preset'),
  contentMode: ref<'podcast' | 'gaming'>('podcast'),
  selectedPresetId: ref('auto'),
  focusTopic: ref(''),
  minDuration: ref(30),
  maxDuration: ref(180),
  language: ref('auto'),
  jobError: ref(null),
  hooks: ref([
    {
      theme: 'High Retention Moment',
      start: 10,
      end: 45,
      transcript_quote: 'This is the most viral part of the conversation.',
      virality_score: 95,
      virality_reason:
        'High energy hook with unexpected twist that maximizes watch time.'
    },
    {
      theme: 'Funny Punchline',
      start: 50,
      end: 80,
      transcript_quote: 'Everyone laughed at this joke.',
      virality_score: 82,
      virality_reason: 'Relatable humor with strong comedic timing.'
    },
    {
      theme: 'Standard Discussion',
      start: 90,
      end: 120,
      transcript_quote: 'Standard topic elaboration.',
      virality_score: 68,
      virality_reason: 'Solid context builder with moderate engagement.'
    }
  ]),
  jobId: ref('job-456'),
  jobStatus: ref('ready'),
  clipId: ref(''),
  savedHooks: ref([]),
  activeHook: ref(null),
  lastAccessedVideoId: ref(null),
  lastAccessedClip: ref(null),
  videoUrl: ref(null),
  outputUrl: ref(null),
  startSafetyBuffer: ref(2.0),
  videoDuration: ref(300),
  folderName: ref('test-folder'),
  isMediaLoading: ref(false),
  isNavigatingToEditor: ref(false),
  isCachedAnalysis: ref(false),
  cachedVideos: ref([]),
  isCachedLoading: ref(false),
  isCachedMoreLoading: ref(false),
  cachedVideosFetchError: ref(false),
  cachedVideosTotal: ref(0),
  cachedVideosPage: ref(1),
  cachedVideosLimit: ref(6),
  cachedVideosSearch: ref(''),
  cachedVideosSortBy: ref('date'),
  downloadPercent: ref(0),
  videoId: ref<string | null>(null),
  hasLocalVideo: ref(false),
  cachedVideosSortOrder: ref('desc'),
  cachedVideosHasMore: ref(false),
  formatDuration: (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  },
  fetchCached: vi.fn().mockResolvedValue({}),
  fetchPrompts: vi.fn().mockResolvedValue({}),
  fetchSavedHooks: vi.fn().mockResolvedValue({}),
  showToast: vi.fn(),
  checkSystemHealth: vi.fn().mockResolvedValue({}),
  systemHealth: ref({}),
  checkingHealth: ref(false),
  isAnyPrerequisiteMissing: ref(false),
  saveTranscript: vi.fn().mockResolvedValue({}),
  saveStyleSettings: vi.fn().mockResolvedValue({}),
  saveDefaultStyleSettings: vi.fn().mockResolvedValue({}),
  updateHooks: vi.fn().mockResolvedValue({}),
  initPersistence: vi.fn(),
  resetWorkspace: vi.fn(),
  analyzeUrl: vi.fn().mockResolvedValue({}),
  extractClip: vi.fn().mockResolvedValue({}),
  loadReadyClipIntoEditor: vi.fn().mockResolvedValue({}),
  renderClip: vi.fn().mockResolvedValue({}),
  startPolling: vi.fn(),
  stopPolling: vi.fn()
};

vi.mock('../../app/composables/useWorkspaceShell', () => ({
  useWorkspaceShell: () => mockState
}));

describe('Unified Analyzer Panel - Modular Presets & Virality Score', () => {
  beforeEach(() => {
    mockState.extractionMode.value = 'preset';
    mockState.contentMode.value = 'podcast';
    mockState.selectedPresetId.value = 'auto';
    mockState.focusTopic.value = '';
    mockState.minDuration.value = 30;
    mockState.maxDuration.value = 180;
  });

  it('renders active preset in chip and opens dropdown with all 5 smart intent presets', async () => {
    const wrapper = mount(UnifiedAnalyzerPanel, {
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: {
            template: '<span class="icon-stub" :data-icon="$attrs.name"></span>'
          },
          NuxtLink: { template: '<a><slot /></a>' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    const vm = wrapper.vm as any;
    expect(vm.currentPresetOption.label).toBe('Virality');

    // Open preset dropdown
    vm.isPresetDropdownOpen = true;
    await wrapper.vm.$nextTick();

    const text = wrapper.text();
    expect(text).toContain("Yonru's Presets");
    expect(text).not.toContain('Smart Intent Presets');
    expect(text).toContain('Virality');
    expect(text).toContain('Funny & Relatable');
    expect(text).toContain('Educational & Debunk');
    expect(text).toContain('Story & Deep Talk');
    expect(text).toContain('Hot Takes');
    expect(text).toContain('Custom Templates');
    // Groups custom templates under non-empty folder headers and hides empty folders
    expect(text).toContain('Podcast');
    expect(text).not.toContain('Empty Folder');

    const presetChipButton = wrapper.find('button[title="Virality"]');
    expect(presetChipButton.exists()).toBe(true);
    const presetChipLabel = presetChipButton.find('span.font-semibold');
    expect(presetChipLabel.exists()).toBe(true);
    expect(presetChipLabel.text()).toBe('Virality');
    expect(presetChipLabel.classes()).toContain('max-w-[128px]');
    expect(presetChipLabel.classes()).toContain('truncate');
  });

  it('switches active preset when user clicks a preset option in dropdown', async () => {
    const wrapper = mount(UnifiedAnalyzerPanel, {
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: {
            template: '<span class="icon-stub" :data-icon="$attrs.name"></span>'
          },
          NuxtLink: { template: '<a><slot /></a>' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.isPresetDropdownOpen = true;
    await wrapper.vm.$nextTick();

    const humorBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Funny & Relatable'));
    expect(humorBtn).toBeDefined();
    await humorBtn!.trigger('click');

    expect(mockState.extractionMode.value).toBe('preset');
    expect(mockState.selectedPresetId.value).toBe('humor');
    expect(vm.isPresetDropdownOpen).toBe(false);
  });

  it('switches to custom prompt mode when custom template is selected in dropdown and renders inline description without hover footer', async () => {
    const wrapper = mount(UnifiedAnalyzerPanel, {
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: {
            template: '<span class="icon-stub" :data-icon="$attrs.name"></span>'
          },
          NuxtLink: { template: '<a><slot /></a>' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.isPresetDropdownOpen = true;
    await wrapper.vm.$nextTick();

    // Renders inline description directly without hover, and omits old Suitable For footer
    expect(wrapper.text()).toContain(
      'Balanced viral hooks for casual podcast conversations'
    );
    expect(wrapper.text()).not.toContain('Suitable For:');

    const customBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Custom Clip Archetype'));
    expect(customBtn).toBeDefined();
    await customBtn!.trigger('click');

    expect(mockState.extractionMode.value).toBe('custom');
    expect(mockState.selectedPrompt.value).toBe('custom.json');
    expect(vm.currentPresetOption.label).toBe('Custom: Custom Clip Archetype');
  });

  it('renders virality score badges with correct color tiers and scores', async () => {
    mockState.jobStatus.value = 'ready';
    mockState.hooks.value = [
      {
        theme: 'High Retention Moment',
        start: 10,
        end: 45,
        transcript_quote: 'This is the most viral part of the conversation.',
        virality_score: 95,
        virality_reason:
          'High energy hook with unexpected twist that maximizes watch time.'
      },
      {
        theme: 'Funny Punchline',
        start: 50,
        end: 80,
        transcript_quote: 'Everyone laughed at this joke.',
        virality_score: 82,
        virality_reason: 'Relatable humor with strong comedic timing.'
      },
      {
        theme: 'Standard Discussion',
        start: 90,
        end: 120,
        transcript_quote: 'Standard topic elaboration.',
        virality_score: 68,
        virality_reason: 'Solid context builder with moderate engagement.'
      }
    ];

    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: null,
        readyClips: []
      },
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: {
            template: '<span class="icon-stub" :data-icon="$attrs.name"></span>'
          },
          NuxtLink: { template: '<a><slot /></a>' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    await wrapper.vm.$nextTick();

    const text = wrapper.text();
    expect(text).toContain('95');
    expect(text).toContain('82');
    expect(text).toContain('68');
    expect(text).toContain('High energy hook with unexpected twist');
    expect(text).toContain('Relatable humor with strong comedic timing');
  });

  it('does not render Spoken Language controls or Active Transcriber pill and ignores language in active filter state', async () => {
    mockState.language.value = 'id';
    const wrapper = mount(UnifiedAnalyzerPanel, {
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: {
            template: '<span class="icon-stub" :data-icon="$attrs.name"></span>'
          },
          NuxtLink: { template: '<a><slot /></a>' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    expect(wrapper.text()).not.toContain('Spoken Language');
    expect(wrapper.text()).not.toContain('Auto Detect');
    expect(wrapper.text()).not.toContain('Indonesian (ID)');
    expect(
      wrapper
        .find(
          'button[aria-label="Speech Transcriber settings and model information"]'
        )
        .exists()
    ).toBe(false);

    const mobileOptionsBtn = wrapper.find('button[title="Analyzer Settings"]');
    expect(mobileOptionsBtn.exists()).toBe(true);
    expect(mobileOptionsBtn.find('span.rounded-full').exists()).toBe(false);

    // Open mobile options via real button click and verify only Target Duration select remains
    await mobileOptionsBtn.trigger('click');

    const selects = wrapper.findAll('select');
    expect(selects).toHaveLength(1);
    expect(selects[0]!.attributes('id')).toBe('mobile-duration-preset');
    expect(wrapper.text()).not.toContain('Indonesian (ID)');
  });

  it('selects target duration preset from duration dropdown chip', async () => {
    const wrapper = mount(UnifiedAnalyzerPanel, {
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: {
            template: '<span class="icon-stub" :data-icon="$attrs.name"></span>'
          },
          NuxtLink: { template: '<a><slot /></a>' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    const vm = wrapper.vm as any;
    expect(vm.currentDurationLabel).toBe('30s - 180s');

    // Open duration dropdown
    vm.isDurationDropdownOpen = true;
    await wrapper.vm.$nextTick();

    const quickBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('< 60s (Quick Bites)'));
    expect(quickBtn).toBeDefined();
    await quickBtn!.trigger('click');

    expect(mockState.minDuration.value).toBe(15);
    expect(mockState.maxDuration.value).toBe(60);
    expect(vm.currentDurationLabel).toBe('< 60s');
    expect(vm.isDurationDropdownOpen).toBe(false);
  });

  it('handles topic focus input, clear action, and mobile options modal', async () => {
    const wrapper = mount(UnifiedAnalyzerPanel, {
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: {
            template: '<span class="icon-stub" :data-icon="$attrs.name"></span>'
          },
          NuxtLink: { template: '<a><slot /></a>' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    const vm = wrapper.vm as any;
    mockState.focusTopic.value = 'Mitos Kopi';
    await wrapper.vm.$nextTick();

    expect(wrapper.text()).toContain('Mitos Kopi');
    expect(vm.hasActiveAdvancedFilters).toBe(true);

    // Open mobile options
    vm.isMobileOptionsOpen = true;
    await wrapper.vm.$nextTick();
    expect(wrapper.text()).toContain('Analyzer Options');
  });

  it('renders paste button with clipboard icon when url is empty and updates url on click', async () => {
    mockState.youtubeUrl.value = '';
    const wrapper = mount(UnifiedAnalyzerPanel, {
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: {
            template: '<span class="icon-stub" :data-icon="$attrs.name"></span>'
          },
          NuxtLink: { template: '<a><slot /></a>' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    const pasteBtn = wrapper.find('button[title="Paste URL from Clipboard"]');
    expect(pasteBtn.exists()).toBe(true);
    expect(pasteBtn.text()).toContain('Paste');

    // Mock clipboard readText
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        readText: vi
          .fn()
          .mockResolvedValue('https://youtube.com/watch?v=pasted123')
      },
      writable: true,
      configurable: true
    });

    await pasteBtn.trigger('click');
    await wrapper.vm.$nextTick();
    expect(mockState.youtubeUrl.value).toBe(
      'https://youtube.com/watch?v=pasted123'
    );
  });

  it('switches to Gaming mode with 15-60s defaults, filters presets, keeps custom templates, and allows 5s min duration', async () => {
    const wrapper = mount(UnifiedAnalyzerPanel, {
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: {
            template: '<span class="icon-stub" :data-icon="$attrs.name"></span>'
          },
          NuxtLink: { template: '<a><slot /></a>' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    await wrapper.find('[data-testid="content-mode-toggle"]').trigger('click');
    await wrapper.find('[data-testid="content-mode-gaming"]').trigger('click');
    expect(mockState.contentMode.value).toBe('gaming');
    expect(
      wrapper
        .find('[data-testid="content-mode-toggle"]')
        .attributes('aria-expanded')
    ).toBe('false');
    expect(mockState.minDuration.value).toBe(15);
    expect(mockState.maxDuration.value).toBe(60);
    expect(mockState.selectedPresetId.value).toBe('gaming_all');

    const vm = wrapper.vm as any;
    vm.isPresetDropdownOpen = true;
    await wrapper.vm.$nextTick();

    const text = wrapper.text();
    expect(text).toContain('All Highlights');
    expect(text).toContain('Clutch & Big Plays');
    expect(text).toContain('Funny & Fails');
    expect(text).toContain('Rage & Reactions');
    expect(text).not.toContain('Educational & Debunk');
    // Custom templates stay available in Gaming mode
    expect(text).toContain('Default Viral Short');

    vm.isPresetDropdownOpen = false;
    vm.isDurationDropdownOpen = true;
    await wrapper.vm.$nextTick();

    const minInput = wrapper.find<HTMLInputElement>(
      '[data-testid="analyzer-min-duration-input"]'
    );
    const maxInput = wrapper.find<HTMLInputElement>(
      '[data-testid="analyzer-max-duration-input"]'
    );
    await minInput.setValue('5');
    await minInput.trigger('change');
    expect(mockState.minDuration.value).toBe(5);
    await minInput.setValue('2');
    await minInput.trigger('change');
    expect(mockState.minDuration.value).toBe(5);
    expect(minInput.element.value).toBe('5');
    await minInput.setValue('');
    await minInput.trigger('change');
    expect(minInput.element.value).toBe('5');
    await maxInput.setValue('3');
    await maxInput.trigger('change');
    expect(mockState.maxDuration.value).toBe(5);
    expect(maxInput.element.value).toBe('5');
  });
});
