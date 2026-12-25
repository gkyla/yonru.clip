// @vitest-environment nuxt
import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import PromptTemplateList from '../../../app/components/prompts/PromptTemplateList.vue';

describe('PromptTemplateList Component', () => {
  const samplePrompts = [
    {
      id: 'p-1',
      name: 'Podcast Intro Hooks',
      description: 'Candid banter, hot takes, and funny guest stories'
    },
    {
      id: 'p-2',
      name: 'Tutorial Explainer',
      description: ''
    }
  ];

  it('renders search input and prompt items', () => {
    const wrapper = mount(PromptTemplateList, {
      props: {
        prompts: samplePrompts,
        selectedId: 'p-1',
        searchQuery: ''
      },
      global: {
        stubs: {
          Icon: true
        }
      }
    });

    expect(wrapper.find('input[placeholder*="Search prompts"]').exists()).toBe(
      true
    );
    expect(wrapper.text()).toContain('Presets');
    expect(wrapper.text()).toContain('General');
    expect(wrapper.text()).toContain('Podcast Intro Hooks');
    expect(wrapper.text()).toContain('Tutorial Explainer');
    expect(wrapper.text()).toContain('General2');
  });

  it('emits update:searchQuery when typing into search input', async () => {
    const wrapper = mount(PromptTemplateList, {
      props: {
        prompts: samplePrompts,
        selectedId: 'p-1',
        searchQuery: ''
      },
      global: {
        stubs: {
          Icon: true
        }
      }
    });

    const searchInput = wrapper.find('input[placeholder*="Search prompts"]');
    await searchInput.setValue('Tutorial');

    expect(wrapper.emitted('update:searchQuery')).toBeDefined();
    expect(wrapper.emitted('update:searchQuery')![0]).toEqual(['Tutorial']);
  });

  it('filters prompt cards matching either name or description according to searchQuery prop', () => {
    const byName = mount(PromptTemplateList, {
      props: {
        prompts: samplePrompts,
        selectedId: 'p-1',
        searchQuery: 'Tutorial'
      },
      global: {
        stubs: {
          Icon: true
        }
      }
    });

    expect(byName.text()).toContain('Tutorial Explainer');
    expect(byName.text()).not.toContain('Podcast Intro Hooks');
    expect(byName.text()).toContain('General1');

    const byDescription = mount(PromptTemplateList, {
      props: {
        prompts: samplePrompts,
        selectedId: 'p-1',
        searchQuery: 'banter'
      },
      global: {
        stubs: {
          Icon: true
        }
      }
    });

    expect(byDescription.text()).toContain('Podcast Intro Hooks');
    expect(byDescription.text()).not.toContain('Tutorial Explainer');
    expect(byDescription.text()).toContain('General1');
  });

  it('displays empty state message when no prompts match', () => {
    const wrapper = mount(PromptTemplateList, {
      props: {
        prompts: samplePrompts,
        selectedId: 'p-1',
        searchQuery: 'NonExistent'
      },
      global: {
        stubs: {
          Icon: true
        }
      }
    });

    expect(wrapper.text()).toContain(
      'No prompts or folders match your search.'
    );
  });

  it('emits select event when a prompt card is clicked', async () => {
    const wrapper = mount(PromptTemplateList, {
      props: {
        prompts: samplePrompts,
        selectedId: 'p-1',
        searchQuery: ''
      },
      global: {
        stubs: {
          Icon: true
        }
      }
    });

    const secondCard = wrapper
      .findAll('button')
      .find(b => b.text().includes('Tutorial Explainer'));
    expect(secondCard).toBeDefined();

    await secondCard!.trigger('click');
    expect(wrapper.emitted('select')).toBeDefined();
    expect(wrapper.emitted('select')?.[0]?.[0]).toEqual(samplePrompts[1]);
  });

  it('keeps prompt rows single-line at rest and reveals truncated description only when search matches it', () => {
    const idleWrapper = mount(PromptTemplateList, {
      props: {
        prompts: samplePrompts,
        selectedId: 'p-1',
        searchQuery: ''
      },
      global: {
        stubs: {
          Icon: true
        }
      }
    });

    expect(
      idleWrapper.findAll('[data-testid="prompt-search-description"]')
    ).toHaveLength(0);
    expect(idleWrapper.text()).not.toContain('#');

    const titleMatchWrapper = mount(PromptTemplateList, {
      props: {
        prompts: samplePrompts,
        selectedId: 'p-1',
        searchQuery: 'Podcast'
      },
      global: {
        stubs: {
          Icon: true
        }
      }
    });

    expect(
      titleMatchWrapper.findAll('[data-testid="prompt-search-description"]')
    ).toHaveLength(0);

    const descMatchWrapper = mount(PromptTemplateList, {
      props: {
        prompts: samplePrompts,
        selectedId: 'p-1',
        searchQuery: 'banter'
      },
      global: {
        stubs: {
          Icon: true
        }
      }
    });

    const descParagraphs = descMatchWrapper.findAll(
      '[data-testid="prompt-search-description"]'
    );
    expect(descParagraphs).toHaveLength(1);
    expect(descParagraphs[0]!.text()).toBe(
      'Candid banter, hot takes, and funny guest stories'
    );
    expect(descParagraphs[0]!.classes()).toContain('truncate');
    expect(descParagraphs[0]!.classes()).not.toContain('line-clamp-2');
  });

  it('uses flat borderless folder rows, aligned L connectors, unified icons/checkmarks, hover-swap actions, and animates expand/collapse', async () => {
    const wrapper = mount(PromptTemplateList, {
      props: {
        presets: [
          {
            id: 'auto',
            name: 'Virality',
            description: 'Balanced hook finder',
            icon: 'ri:sparkling-line',
            prompt: 'Auto prompt',
            isPreset: true
          },
          {
            id: 'humor',
            name: 'Funny & Relatable',
            description: 'Punchlines and banter',
            icon: 'ri:emotion-laugh-line',
            prompt: 'Humor prompt',
            isPreset: true
          }
        ],
        folders: [
          { id: 'f-podcast', name: 'Podcast' },
          { id: 'f-empty', name: 'Shorts' }
        ],
        prompts: [
          {
            id: 'p-1',
            name: 'Podcast Intro Hooks',
            description: 'Candid banter',
            folderId: 'f-podcast'
          }
        ],
        selectedId: 'p-1',
        selectedPresetId: null,
        searchQuery: ''
      },
      global: {
        stubs: {
          Icon: {
            props: ['name'],
            template: '<span data-testid="icon-stub" :data-icon="name"></span>'
          },
          NuxtIcon: {
            props: ['name'],
            template: '<span data-testid="icon-stub" :data-icon="name"></span>'
          }
        }
      }
    });

    const sidebarCard = wrapper.find('aside > div');
    expect(sidebarCard.classes()).toContain('bg-surface-panel');
    expect(sidebarCard.classes()).not.toContain('bg-surface-dark');
    expect(wrapper.find('.border-t').exists()).toBe(false);

    // Ghost New Folder button (no border)
    const newFolderBtn = wrapper.find('[data-testid="sidebar-new-folder-btn"]');
    expect(newFolderBtn.classes()).toContain('bg-transparent');
    expect(newFolderBtn.classes()).not.toContain('border');

    // Borderless Presets header with subtle rest tint
    const presetsToggle = wrapper.find('[data-testid="folder-toggle-presets"]');
    const presetsPanelId = presetsToggle.attributes('aria-controls');
    expect(presetsToggle.classes()).toContain('min-h-[38px]');
    expect(presetsToggle.classes()).toContain('bg-surface-dark/45');
    expect(presetsToggle.classes()).not.toContain('border');
    expect(presetsPanelId).toBeTruthy();

    const presetsPanel = wrapper.find('[data-testid="folder-panel-presets"]');
    expect(presetsPanel.attributes('id')).toBe(presetsPanelId);
    expect(presetsPanel.classes()).toContain('grid-rows-[1fr]');
    expect(presetsPanel.attributes('aria-hidden')).toBe('false');
    expect(presetsPanel.attributes('inert')).toBeUndefined();
    expect(
      presetsToggle.find('[data-icon="ri:arrow-right-s-line"]').classes()
    ).toContain('rotate-90');

    // Trunk aligned under chevron center (ml-5 = 20px) and 4px gap before active gold bar (pl-4 + w-3)
    const presetList = presetsPanel.find('ul');
    expect(presetList.classes()).toContain('ml-5');
    expect(presetsPanel.find('li').classes()).toContain('pl-4');

    // Multi-item folder (Presets): first item has trunk (-top-1) + title-anchored branch, last item has title-anchored L connector
    const presetTrunks = presetsPanel.findAll(
      '[data-testid="tree-connector-trunk"]'
    );
    const presetBranches = presetsPanel.findAll(
      '[data-testid="tree-connector-branch"]'
    );
    const presetLastConnectors = presetsPanel.findAll(
      '[data-testid="tree-connector-last"]'
    );
    expect(presetTrunks).toHaveLength(1);
    expect(presetTrunks[0]!.classes()).toEqual(
      expect.arrayContaining(['-top-1', 'bg-[#323236]'])
    );
    expect(presetTrunks[0]!.attributes('aria-hidden')).toBe('true');
    expect(presetBranches).toHaveLength(1);
    expect(presetBranches[0]!.classes()).toEqual(
      expect.arrayContaining(['top-[19px]', 'w-[11px]', 'bg-[#323236]'])
    );
    expect(presetBranches[0]!.attributes('aria-hidden')).toBe('true');
    expect(presetLastConnectors).toHaveLength(1);
    expect(presetLastConnectors[0]!.classes()).toEqual(
      expect.arrayContaining([
        'top-0',
        'h-[20px]',
        'w-3',
        'border-l',
        'border-b',
        'border-[#323236]'
      ])
    );
    expect(presetLastConnectors[0]!.attributes('aria-hidden')).toBe('true');

    // Selecting a preset renders the matching gold checkmark icon
    await wrapper.setProps({ selectedId: null, selectedPresetId: 'auto' });
    const selectedPresetItem = wrapper.find('[data-testid="preset-item-auto"]');
    expect(
      selectedPresetItem.find('[data-testid="preset-selected-icon"]').exists()
    ).toBe(true);
    await wrapper.setProps({ selectedId: 'p-1', selectedPresetId: null });

    await presetsToggle.trigger('click');
    await wrapper.vm.$nextTick();

    expect(presetsToggle.attributes('aria-expanded')).toBe('false');
    expect(presetsPanel.classes()).toContain('grid-rows-[0fr]');
    expect(presetsPanel.attributes('aria-hidden')).toBe('true');
    expect(presetsPanel.attributes('inert')).toBeDefined();
    expect(
      presetsToggle.find('[data-icon="ri:arrow-right-s-line"]').classes()
    ).not.toContain('rotate-90');

    // Borderless custom folder header with transparent rest state and hover-swap actions
    const customSection = wrapper.find(
      '[data-testid="custom-folder-section-f-podcast"]'
    );
    const customRow = customSection.find('.folder-row');
    expect(customRow.classes()).toContain('bg-transparent');
    expect(customRow.classes()).not.toContain('border');
    expect(
      customSection.find('[data-testid="folder-actions-f-podcast"]').classes()
    ).toContain('folder-actions');

    const customToggle = wrapper.find(
      '[data-testid="folder-toggle-f-podcast"]'
    );
    const customPanel = wrapper.find('[data-testid="folder-panel-f-podcast"]');
    expect(customToggle.attributes('aria-controls')).toBe(
      customPanel.attributes('id')
    );
    expect(
      customToggle.find('[data-icon="ri:arrow-right-s-line"]').classes()
    ).toContain('rotate-90');
    expect(customPanel.classes()).toContain('grid-rows-[1fr]');

    // Custom prompt has leading ri:file-text-line icon, gold selected checkmark, and hover-reveal Move button
    expect(
      customPanel.find('[data-icon="ri:file-text-line"]').classes()
    ).toContain('text-accent-500');
    expect(
      customPanel.find('[data-testid="prompt-selected-icon"]').classes()
    ).toContain('prompt-selected-check-swappable');
    expect(
      customPanel.find('[data-testid="prompt-move-p-1"]').classes()
    ).toContain('prompt-move-btn');

    // Single-item folder (Podcast): sole item renders title-anchored L connector starting at -top-1 with no trunk
    expect(
      customPanel.findAll('[data-testid="tree-connector-trunk"]')
    ).toHaveLength(0);
    const singleLast = customPanel.findAll(
      '[data-testid="tree-connector-last"]'
    );
    expect(singleLast).toHaveLength(1);
    expect(singleLast[0]!.classes()).toEqual(
      expect.arrayContaining([
        '-top-1',
        'h-[24px]',
        'w-3',
        'border-l',
        'border-b',
        'border-[#323236]'
      ])
    );

    // Empty custom folder (Shorts): empty row renders title-anchored L connector starting at -top-1
    const emptyPanel = wrapper.find('[data-testid="folder-panel-f-empty"]');
    expect(emptyPanel.text()).toContain('No prompts yet');
    const emptyLast = emptyPanel.findAll('[data-testid="tree-connector-last"]');
    expect(emptyLast).toHaveLength(1);
    expect(emptyLast[0]!.classes()).toEqual(
      expect.arrayContaining([
        '-top-1',
        'h-[24px]',
        'w-3',
        'border-l',
        'border-b',
        'border-[#323236]'
      ])
    );

    await customToggle.trigger('click');
    await wrapper.vm.$nextTick();

    expect(customPanel.classes()).toContain('grid-rows-[0fr]');
    expect(customPanel.attributes('aria-hidden')).toBe('true');
    expect(customPanel.attributes('inert')).toBeDefined();
    expect(
      customToggle.find('[data-icon="ri:arrow-right-s-line"]').classes()
    ).not.toContain('rotate-90');
  });

  it('groups read-only presets by Content Mode inside Presets and matches mode labels in search', () => {
    const presets = [
      {
        id: 'auto' as const,
        name: 'Virality',
        description: 'Top moments',
        icon: 'ri:fire-fill',
        prompt: 'Podcast prompt',
        content_mode: 'podcast' as const,
        isPreset: true as const
      },
      {
        id: 'gaming_clutch' as const,
        name: 'Clutch & Big Plays',
        description: '1vX clutches',
        icon: 'ri:trophy-line',
        prompt: 'Gaming prompt',
        content_mode: 'gaming' as const,
        isPreset: true as const
      }
    ];

    const wrapper = mount(PromptTemplateList, {
      props: {
        presets,
        prompts: [],
        selectedId: null,
        searchQuery: ''
      },
      global: { stubs: { Icon: true } }
    });

    expect(
      wrapper.find('[data-testid="preset-mode-group-podcast"]').text()
    ).toContain('Podcast / Talk');
    expect(
      wrapper.find('[data-testid="preset-mode-group-gaming"]').text()
    ).toContain('Gaming');

    const gamingSearch = mount(PromptTemplateList, {
      props: {
        presets,
        prompts: [],
        selectedId: null,
        searchQuery: 'gaming'
      },
      global: { stubs: { Icon: true } }
    });
    expect(
      gamingSearch.find('[data-testid="preset-mode-group-gaming"]').exists()
    ).toBe(true);
    expect(
      gamingSearch.find('[data-testid="preset-mode-group-podcast"]').exists()
    ).toBe(false);
  });
});
