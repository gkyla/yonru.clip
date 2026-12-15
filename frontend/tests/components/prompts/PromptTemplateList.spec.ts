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
    expect(wrapper.text()).toContain('Podcast Intro Hooks');
    expect(wrapper.text()).toContain('Tutorial Explainer');
    expect(wrapper.text()).toContain('2 items');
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
    expect(byName.text()).toContain('1 items');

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
    expect(byDescription.text()).toContain('1 items');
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

    expect(wrapper.text()).toContain('No templates match your search.');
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

  it('renders single-row truncated description when present and omits it cleanly when empty', () => {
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

    const descParagraphs = wrapper.findAll('p');
    expect(descParagraphs).toHaveLength(1);
    expect(descParagraphs[0]!.text()).toBe(
      'Candid banter, hot takes, and funny guest stories'
    );
    expect(descParagraphs[0]!.classes()).toContain('truncate');
    expect(descParagraphs[0]!.classes()).not.toContain('line-clamp-2');
    expect(wrapper.text()).not.toContain('#');
  });
});
