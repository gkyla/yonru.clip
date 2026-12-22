import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick, ref } from 'vue';
import CommandPaletteModal from '~/components/CommandPaletteModal.vue';
import { useCommandPalette } from '~/composables/useCommandPalette';

const pushSpy = vi.fn().mockResolvedValue(true);
vi.stubGlobal('useRouter', () => ({
  push: pushSpy
}));

vi.mock('#imports', () => ({
  useRouter: () => ({
    push: pushSpy
  })
}));

const mockActiveSafeZone = ref<'none' | 'tiktok' | 'reels' | 'shorts'>('none');
const mockIsOverlayVisible = ref(false);
const mockShowToast = vi.fn();
const mockCachedVideos = ref<any[]>([
  {
    video_id: 'vid-1',
    title: 'Vue & Nuxt Tutorial',
    duration: 120,
    folder_name: 'vid-1'
  }
]);
const mockSavedHooks = ref<any[]>([
  {
    id: 'hook-1',
    theme: 'Amazing Hook Moment',
    start: 10,
    end: 40,
    virality_score: 95
  }
]);
const mockHooks = ref<any[]>([]);
const mockPromptFolders = ref<any[]>([]);
const mockPromptsList = ref<any[]>([]);

vi.mock('~/composables/useWorkspaceShell', () => ({
  useWorkspaceShell: () => ({
    activeSafeZone: mockActiveSafeZone,
    isOverlayVisible: mockIsOverlayVisible,
    showToast: mockShowToast,
    cachedVideos: mockCachedVideos,
    savedHooks: mockSavedHooks,
    hooks: mockHooks,
    readyClips: ref([]),
    promptFolders: mockPromptFolders,
    promptsList: mockPromptsList,
    activeHook: ref(null),
    extractionMode: ref('preset'),
    selectedPresetId: ref('auto'),
    selectedPrompt: ref('prompt.json'),
    folderName: ref(null),
    jobId: ref(null),
    jobStatus: ref('idle'),
    jobError: ref(null),
    startSafetyBuffer: ref(2.0),
    isNavigatingToEditor: ref(false),
    lastAccessedClip: ref(null),
    openReadyClipInEditor: vi.fn().mockResolvedValue(true),
    extractClip: vi.fn().mockResolvedValue(undefined),
    videoTitle: ref(''),
    videoDuration: ref(0)
  })
}));

describe('CommandPaletteModal Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const palette = useCommandPalette();
    palette.close();
  });

  it('renders nothing when palette is closed', () => {
    const wrapper = mount(CommandPaletteModal, {
      global: {
        stubs: {
          Teleport: true,
          Icon: { template: '<span class="icon-stub" />' },
          NuxtIcon: { template: '<span class="nuxt-icon-stub" />' }
        }
      }
    });

    expect(wrapper.find('input').exists()).toBe(false);
  });

  it('renders modal search input and results when palette is open', async () => {
    const palette = useCommandPalette();
    palette.open();

    const wrapper = mount(CommandPaletteModal, {
      global: {
        stubs: {
          Teleport: true,
          Icon: { template: '<span class="icon-stub" />' },
          NuxtIcon: { template: '<span class="nuxt-icon-stub" />' }
        }
      }
    });

    const input = wrapper.find('input[type="text"]');
    expect(input.exists()).toBe(true);
    expect(wrapper.text()).toContain('Navigation');
    expect(wrapper.text()).toContain('Settings');
    expect(wrapper.text()).toContain('Prompt Template');
    expect(wrapper.text()).toContain('Preset Prompt');
  });

  it('filters results interactively on typing', async () => {
    const palette = useCommandPalette();
    palette.open();

    const wrapper = mount(CommandPaletteModal, {
      global: {
        stubs: {
          Teleport: true,
          Icon: { template: '<span class="icon-stub" />' },
          NuxtIcon: { template: '<span class="nuxt-icon-stub" />' }
        }
      }
    });

    const input = wrapper.find('input[type="text"]');
    await input.setValue('Whisper');

    expect(wrapper.text()).toContain('Transcription');
    expect(wrapper.text()).not.toContain('AI Prompts Library');
  });

  it('shows empty state when no results match', async () => {
    const palette = useCommandPalette();
    palette.open();

    const wrapper = mount(CommandPaletteModal, {
      global: {
        stubs: {
          Teleport: true,
          Icon: { template: '<span class="icon-stub" />' },
          NuxtIcon: { template: '<span class="nuxt-icon-stub" />' }
        }
      }
    });

    const input = wrapper.find('input[type="text"]');
    await input.setValue('xyz non existing query 12345');

    expect(wrapper.text()).toContain('No matching results found');
  });

  it('executes item when clicked and triggers navigation', async () => {
    const palette = useCommandPalette();
    palette.open();

    const wrapper = mount(CommandPaletteModal, {
      global: {
        stubs: {
          Teleport: true,
          Icon: { template: '<span class="icon-stub" />' },
          NuxtIcon: { template: '<span class="nuxt-icon-stub" />' }
        }
      }
    });

    const navItem = wrapper
      .findAll('[data-item-id]')
      .find(el => el.text().includes('System Settings'));
    expect(navItem).toBeDefined();

    await navItem!.trigger('click');
    expect(pushSpy).toHaveBeenCalledWith('/settings');
    expect(palette.isOpen.value).toBe(false);
  });

  it('highlights hovered items via selectItemById and scrolls CSS-special IDs safely without DOMException', async () => {
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    try {
      mockHooks.value = [
        {
          theme: 'He said "Wait!" [Shocking] \\ test',
          start: 15,
          end: 45,
          virality_score: 91
        }
      ];

      const palette = useCommandPalette();
      palette.open();

      const wrapper = mount(CommandPaletteModal, {
        global: {
          stubs: {
            Teleport: true,
            Icon: { template: '<span class="icon-stub" />' },
            NuxtIcon: { template: '<span class="nuxt-icon-stub" />' }
          }
        }
      });

      const specialId = 'hook-clip-15-45-He said "Wait!" [Shocking] \\ test';
      const specialRow = wrapper
        .findAll('[data-item-id]')
        .find(el => el.attributes('data-item-id') === specialId);
      expect(specialRow).toBeDefined();

      // Hovering moves selection to the item and renders the active accent pill without querySelector crash
      await specialRow!.trigger('mouseenter');
      await nextTick();
      await nextTick();

      expect(specialRow!.classes()).toContain('bg-white/[0.08]');
      expect(scrollSpy).toHaveBeenCalled();
      const scrolledEl = scrollSpy.mock.contexts[0] as HTMLElement;
      expect(scrolledEl.getAttribute('data-item-id')).toBe(specialId);
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView;
      mockHooks.value = [];
    }
  });

  it('shows canonical preset names, folder badges on custom prompts, and indexes folder names', async () => {
    mockPromptFolders.value = [{ id: 'f-podcast', name: 'Podcast' }];
    mockPromptsList.value = [
      {
        id: 'p-1',
        name: 'DR tirta v2',
        description: 'Blunt health myth busting',
        folderId: 'f-podcast'
      }
    ];

    try {
      const palette = useCommandPalette();
      palette.open();

      const wrapper = mount(CommandPaletteModal, {
        global: {
          stubs: {
            Teleport: true,
            Icon: { template: '<span class="icon-stub" />' },
            NuxtIcon: { template: '<span class="nuxt-icon-stub" />' }
          }
        }
      });

      expect(wrapper.text()).toContain('Virality');
      expect(wrapper.text()).toContain('Educational & Debunk');
      expect(wrapper.text()).not.toContain('Auto AI Viral Hook Detector');

      const input = wrapper.find('input[type="text"]');
      await input.setValue('Podcast');
      await nextTick();

      expect(wrapper.text()).toContain('DR tirta v2');
      expect(wrapper.text()).toContain('Podcast');
    } finally {
      mockPromptFolders.value = [];
      mockPromptsList.value = [];
    }
  });
});
