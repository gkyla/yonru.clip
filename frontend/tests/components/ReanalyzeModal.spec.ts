// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import ReanalyzeModal from '../../app/components/home/ReanalyzeModal.vue';
import { ref } from 'vue';

const mockState = {
  promptFolders: ref([
    { id: 'f-podcast', name: 'Podcast' },
    { id: 'f-empty', name: 'Empty Folder' }
  ]),
  promptsList: ref([
    {
      id: 'prompt.json',
      name: 'Standard Viral Hook',
      description: 'Casual podcast conversations and talk shows',
      folderId: 'f-podcast'
    },
    {
      id: 'funny.json',
      name: 'Comedy Punchlines',
      description: 'Rapid standup jokes and candid vlog humor',
      folderId: 'f-podcast'
    }
  ]),
  selectedPrompt: ref('prompt.json'),
  selectedPresetId: ref('auto'),
  contentMode: ref<'podcast' | 'gaming'>('podcast'),
  extractionMode: ref('preset'),
  focusTopic: ref(''),
  minDuration: ref(30),
  maxDuration: ref(180),
  cachedVideos: ref<
    Array<{
      video_id: string;
      title: string;
      duration: number;
      thumbnail_url?: string;
      last_analyzed_at?: number | null;
      has_hooks?: boolean;
      content_mode?: 'podcast' | 'gaming';
    }>
  >([
    {
      video_id: 'vid-123',
      title: 'How to Build AI Agents',
      duration: 420,
      thumbnail_url: '/static/thumbnails/vid-123.jpg',
      last_analyzed_at: Math.floor(Date.now() / 1000) - 300,
      has_hooks: true
    }
  ])
};

vi.mock('../../app/composables/useWorkspaceShell', () => ({
  useWorkspaceShell: () => mockState
}));

describe('HomeReanalyzeModal Component', () => {
  beforeEach(() => {
    mockState.selectedPresetId.value = 'auto';
    mockState.contentMode.value = 'podcast';
    mockState.selectedPrompt.value = 'prompt.json';
    mockState.extractionMode.value = 'preset';
    mockState.focusTopic.value = '';
    mockState.minDuration.value = 30;
    mockState.maxDuration.value = 180;
  });

  it('is hidden initially and opens with target video context', async () => {
    const wrapper = mount(ReanalyzeModal, {
      global: {
        stubs: {
          Icon: true,
          NuxtLink: {
            template: '<a><slot /></a>'
          }
        }
      }
    });

    expect(wrapper.find('.fixed.inset-0').exists()).toBe(false);

    // Call open() with target video ID
    const vm = wrapper.vm as any;
    vm.open('vid-123');
    await wrapper.vm.$nextTick();

    expect(wrapper.find('.fixed.inset-0').exists()).toBe(true);
    expect(wrapper.text()).toContain('Reanalyze Video Hooks');
    expect(wrapper.text()).toContain('How to Build AI Agents');
    expect(wrapper.text()).not.toContain('ID: vid-123');
    expect(wrapper.findAll('[title*="Analyzed on"]')).toHaveLength(1);
    expect(wrapper.text()).toContain('5m ago');
    expect(wrapper.html()).toContain('codicon:search-sparkle');
    expect(wrapper.html()).not.toContain('ri:magic-line');
  });

  it('hides last analyzed timestamp when missing or when has_hooks is false', async () => {
    const original = [...mockState.cachedVideos.value];
    mockState.cachedVideos.value = [
      {
        video_id: 'vid-legacy',
        title: 'Legacy Video',
        duration: 180,
        last_analyzed_at: null,
        has_hooks: true
      },
      {
        video_id: 'vid-no-hooks',
        title: 'Unanalyzed Video',
        duration: 180,
        last_analyzed_at: Math.floor(Date.now() / 1000) - 60,
        has_hooks: false
      }
    ];

    try {
      const wrapper = mount(ReanalyzeModal, {
        global: {
          stubs: {
            Icon: true,
            NuxtLink: { template: '<a><slot /></a>' }
          }
        }
      });

      const vm = wrapper.vm as any;
      vm.open('vid-legacy');
      await wrapper.vm.$nextTick();
      expect(wrapper.findAll('[title*="Analyzed on"]')).toHaveLength(0);
      expect(wrapper.text()).not.toContain('ID: vid-legacy');

      vm.open('vid-no-hooks');
      await wrapper.vm.$nextTick();
      expect(wrapper.findAll('[title*="Analyzed on"]')).toHaveLength(0);
      expect(wrapper.text()).not.toContain('ID: vid-no-hooks');
    } finally {
      mockState.cachedVideos.value = original;
    }
  });

  it('opens unified dropdown, toggles tabs inside popover, and selects custom template', async () => {
    const wrapper = mount(ReanalyzeModal, {
      global: {
        stubs: {
          Icon: true,
          NuxtLink: {
            template: '<a><slot /></a>'
          }
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.open('vid-123');
    await wrapper.vm.$nextTick();

    // Default selection is Virality
    expect(wrapper.text()).toContain('Virality');

    // Open dropdown
    const dropdownTrigger = wrapper.find('button[class*="bg-surface-card"]');
    expect(dropdownTrigger.exists()).toBe(true);
    await dropdownTrigger.trigger('click');

    expect(vm.isDropdownOpen).toBe(true);
    expect(wrapper.text()).toContain('Smart Presets');
    expect(wrapper.text()).toContain('Custom Templates');
    expect(wrapper.text()).toContain('Educational & Debunk');

    // Switch to Custom Templates tab inside popover
    const customTabBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Custom Templates'));
    expect(customTabBtn).toBeDefined();
    await customTabBtn!.trigger('click');

    expect(vm.dropdownTab).toBe('custom');
    expect(wrapper.text()).toContain('Podcast');
    expect(wrapper.text()).not.toContain('Empty Folder');
    expect(wrapper.text()).toContain('Comedy Punchlines');
    expect(wrapper.text()).toContain(
      'Rapid standup jokes and candid vlog humor'
    );

    // Select Comedy Punchlines
    const comedyBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Comedy Punchlines'));
    expect(comedyBtn).toBeDefined();
    await comedyBtn!.trigger('click');

    expect(vm.isDropdownOpen).toBe(false);
    expect(vm.extractionMode).toBe('custom');
    expect(vm.selectedPromptFile).toBe('funny.json');
  });

  it('updates duration preset and topic focus then submits', async () => {
    const wrapper = mount(ReanalyzeModal, {
      global: {
        stubs: {
          Icon: true,
          NuxtLink: {
            template: '<a><slot /></a>'
          }
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.open('vid-123');
    await wrapper.vm.$nextTick();

    // Click 60s - 90s duration preset
    const durationBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('60s - 90s'));
    expect(durationBtn).toBeDefined();
    await durationBtn!.trigger('click');

    // Input topic focus
    const input = wrapper.find('input[placeholder*="mitos air es"]');
    expect(input.exists()).toBe(true);
    await input.setValue('autonomous AI workflows');

    // Click Start Reanalysis
    const submitBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Start Reanalysis'));
    expect(submitBtn).toBeDefined();
    await submitBtn!.trigger('click');

    expect(wrapper.emitted('reanalyze')).toBeDefined();
    const emittedPayload = wrapper.emitted('reanalyze')![0];
    expect(emittedPayload).toEqual([
      'vid-123',
      true,
      {
        contentMode: 'podcast',
        extractionMode: 'preset',
        presetId: 'auto',
        promptFile: undefined,
        focusTopic: 'autonomous AI workflows',
        minDuration: 60,
        maxDuration: 90,
        autoHooks: true
      }
    ]);
  });

  it('falls back to Virality when selected custom prompt was deleted', async () => {
    mockState.extractionMode.value = 'custom';
    mockState.selectedPrompt.value = 'deleted-prompt-id';

    const wrapper = mount(ReanalyzeModal, {
      global: {
        stubs: {
          Icon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.open('vid-123');
    await wrapper.vm.$nextTick();

    expect(vm.extractionMode).toBe('preset');
    expect(vm.selectedPresetId).toBe('auto');
    expect(wrapper.text()).toContain('Virality');
  });

  it('opens gaming videos in gaming mode, filters presets, allows 5s min duration, and emits contentMode', async () => {
    mockState.cachedVideos.value.push({
      video_id: 'gam-999',
      title: 'Valorant 1v5 Ace',
      duration: 240,
      has_hooks: true,
      content_mode: 'gaming'
    });

    const wrapper = mount(ReanalyzeModal, {
      global: {
        stubs: {
          Icon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.open('gam-999');
    await wrapper.vm.$nextTick();

    expect(
      wrapper
        .find('[data-testid="reanalyze-content-mode-gaming"]')
        .attributes('aria-checked')
    ).toBe('true');
    expect(vm.minDuration).toBe(15);
    expect(vm.maxDuration).toBe(60);
    expect(vm.selectedPresetId).toBe('gaming_all');

    const minInput = wrapper.find<HTMLInputElement>(
      '[data-testid="reanalyze-min-duration-input"]'
    );
    const maxInput = wrapper.find<HTMLInputElement>(
      '[data-testid="reanalyze-max-duration-input"]'
    );
    await minInput.setValue('5');
    await minInput.trigger('change');
    expect(vm.minDuration).toBe(5);
    await minInput.setValue('2');
    await minInput.trigger('change');
    expect(vm.minDuration).toBe(5);
    expect(minInput.element.value).toBe('5');
    await maxInput.setValue('3');
    await maxInput.trigger('change');
    expect(vm.maxDuration).toBe(5);
    expect(maxInput.element.value).toBe('5');
    await maxInput.setValue('60');
    await maxInput.trigger('change');

    const submitBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Start Reanalysis'));
    await submitBtn!.trigger('click');

    expect(wrapper.emitted('reanalyze')![0]).toEqual([
      'gam-999',
      true,
      {
        contentMode: 'gaming',
        extractionMode: 'preset',
        presetId: 'gaming_all',
        promptFile: undefined,
        focusTopic: undefined,
        minDuration: 5,
        maxDuration: 60,
        autoHooks: true
      }
    ]);
  });
});
