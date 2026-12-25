// @vitest-environment nuxt
import { describe, it, expect, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import PromptDetailCanvas from '../../../app/components/prompts/PromptDetailCanvas.vue';

describe('PromptDetailCanvas Component', () => {
  it('renders empty selection state when no template is selected and not creating new', () => {
    const wrapper = mount(PromptDetailCanvas, {
      props: {
        editingId: null,
        isCreatingNew: false,
        promptName: '',
        description: '',
        promptText: '',
        isDirty: false
      },
      global: {
        stubs: {
          Icon: true
        }
      }
    });

    expect(wrapper.text()).toContain('No Template Selected');
    expect(wrapper.text()).toContain('+ Create New Template');
  });

  it('emits start-new event when clicking create new button in empty state', async () => {
    const wrapper = mount(PromptDetailCanvas, {
      props: {
        editingId: null,
        isCreatingNew: false,
        promptName: '',
        description: '',
        promptText: '',
        isDirty: false
      },
      global: {
        stubs: {
          Icon: true
        }
      }
    });

    const createBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('+ Create New Template'));
    expect(createBtn).toBeDefined();

    await createBtn!.trigger('click');
    expect(wrapper.emitted('start-new')).toBeDefined();
  });

  it('renders editing form with name, accessible description input, counter, and action buttons', async () => {
    const wrapper = mount(PromptDetailCanvas, {
      props: {
        editingId: 'prompt-1',
        isCreatingNew: false,
        folders: [{ id: 'f-1', name: 'Podcast' }],
        folderId: 'f-1',
        promptName: 'Comedy Roast',
        description: 'Punchy standup bits and crowd banter',
        promptText: 'Extract punchy roasts',
        isDirty: true
      },
      global: {
        stubs: {
          Icon: true
        }
      }
    });

    expect(wrapper.text()).toContain('Modify Prompt Template');
    expect(wrapper.text()).toContain('Unsaved');
    expect(wrapper.text()).toContain('Description');
    expect(wrapper.text()).toContain('(optional)');
    expect(wrapper.text()).toContain('36 / 160');

    const nameInput = wrapper.find(
      'input[placeholder*="Comedy Podcast Hooks"]'
    );
    expect((nameInput.element as HTMLInputElement).value).toBe('Comedy Roast');

    const folderTrigger = wrapper.find(
      '[data-testid="prompt-folder-select-trigger"]'
    );
    expect(folderTrigger.exists()).toBe(true);
    expect(folderTrigger.element.tagName).toBe('BUTTON');
    expect(folderTrigger.attributes('aria-haspopup')).toBe('listbox');
    expect(folderTrigger.attributes('aria-expanded')).toBe('false');
    expect(folderTrigger.classes()).toContain('min-h-[42px]');
    expect(folderTrigger.text()).toContain('Podcast');
    const folderTriggerId = folderTrigger.attributes('id');
    expect(folderTriggerId).toBeTruthy();
    expect(wrapper.find(`label[for="${folderTriggerId}"]`).text()).toBe(
      'Folder'
    );

    const descInput = wrapper.find('[data-testid="prompt-description-input"]');
    expect(descInput.exists()).toBe(true);
    expect(descInput.attributes('rows')).toBe('1');
    expect(descInput.attributes('maxlength')).toBe('160');
    expect(descInput.classes()).toEqual(
      expect.arrayContaining([
        'whitespace-pre',
        'overflow-x-auto',
        'overflow-y-hidden',
        'resize-none'
      ])
    );
    expect((descInput.element as HTMLTextAreaElement).value).toBe(
      'Punchy standup bits and crowd banter'
    );

    const instructionsInput = wrapper.find(
      '[data-testid="prompt-instructions-input"]'
    );
    expect(instructionsInput.exists()).toBe(true);
    expect(instructionsInput.element.tagName).toBe('TEXTAREA');
    expect(instructionsInput.classes()).toContain('font-sans');
    expect(instructionsInput.classes()).toContain('font-medium');
    expect(instructionsInput.classes()).not.toContain('font-mono');
    const instructionsId = instructionsInput.attributes('id');
    expect(instructionsId).toBeTruthy();
    expect(wrapper.find(`label[for="${instructionsId}"]`).text()).toBe(
      'Prompt Instructions'
    );
    await instructionsInput.setValue('Updated instructions text');
    expect(wrapper.emitted('update:promptText')?.[0]).toEqual([
      'Updated instructions text'
    ]);

    const updateBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Update Prompt'));
    expect(updateBtn).toBeDefined();
    expect(updateBtn!.attributes('disabled')).toBeUndefined();
    await updateBtn!.trigger('click');
    expect(wrapper.emitted('save')).toBeDefined();

    const deleteBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Delete'));
    expect(deleteBtn).toBeDefined();
    await deleteBtn!.trigger('click');
    expect(wrapper.emitted('delete')).toBeDefined();

    const revertBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Revert'));
    expect(revertBtn).toBeDefined();
    await revertBtn!.trigger('click');
    expect(wrapper.emitted('revert')).toBeDefined();
  });

  it('collapses multiline pasted text, limits description to 160 chars, handles Enter safely for IME, and allows saving empty description', async () => {
    const wrapper = mount(PromptDetailCanvas, {
      props: {
        editingId: null,
        isCreatingNew: true,
        folders: [{ id: 'f-1', name: 'Podcast' }],
        folderId: 'f-1',
        promptName: 'New Hook',
        description: '',
        promptText: 'Prompt body',
        isDirty: false
      },
      global: {
        stubs: {
          Icon: true
        }
      }
    });

    const saveBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Save Prompt'));
    expect(saveBtn).toBeDefined();
    expect(saveBtn!.attributes('disabled')).toBeUndefined();

    const descInput = wrapper.find('[data-testid="prompt-description-input"]');
    await descInput.setValue(`Line one\nLine two\r\n${'a'.repeat(170)}`);

    const emitted = wrapper.emitted('update:description');
    expect(emitted).toBeDefined();
    const latestValue = emitted![emitted!.length - 1]![0] as string;
    expect(latestValue).not.toContain('\n');
    expect(latestValue).not.toContain('\r');
    expect(latestValue.startsWith('Line one Line two ')).toBe(true);
    expect(latestValue.length).toBe(160);

    // Direct Enter blocks newline insertion when not composing
    const regularEnter = new KeyboardEvent('keydown', {
      key: 'Enter',
      cancelable: true
    });
    descInput.element.dispatchEvent(regularEnter);
    expect(regularEnter.defaultPrevented).toBe(true);

    // IME composition Enter is not intercepted
    const imeEnter = new KeyboardEvent('keydown', {
      key: 'Enter',
      isComposing: true,
      cancelable: true
    });
    descInput.element.dispatchEvent(imeEnter);
    expect(imeEnter.defaultPrevented).toBe(false);
  });

  it('uses section-fade out-in transition, respects enableTransition, and remounts only when transitionKey changes', async () => {
    const wrapper = mount(PromptDetailCanvas, {
      props: {
        editingId: null,
        isCreatingNew: true,
        promptName: 'New Hook',
        description: '',
        promptText: 'Prompt body',
        isDirty: false,
        transitionKey: 1,
        enableTransition: false
      },
      global: {
        stubs: {
          Icon: true
        }
      }
    });

    const transition = wrapper.findComponent({ name: 'transition' });
    expect(transition.exists()).toBe(true);
    expect(transition.props('name')).toBe('section-fade-instant');
    expect(transition.props('mode')).toBe('out-in');
    expect(transition.props('css')).not.toBe(false);

    await wrapper.setProps({ enableTransition: true });
    expect(transition.props('name')).toBe('section-fade');

    const initialNameEl = wrapper.find(
      'input[placeholder*="Comedy Podcast Hooks"]'
    ).element;

    // Saving a new prompt changes isCreatingNew/editingId without bumping transitionKey -> keeps node mounted
    await wrapper.setProps({
      isCreatingNew: false,
      editingId: 'prompt.json::created'
    });
    expect(
      wrapper.find('input[placeholder*="Comedy Podcast Hooks"]').element
    ).toBe(initialNameEl);

    // Switching templates bumps transitionKey -> replaces editor canvas node for out-in transition
    await wrapper.setProps({ transitionKey: 2 });
    expect(
      wrapper.find('input[placeholder*="Comedy Podcast Hooks"]').element
    ).not.toBe(initialNameEl);
  });

  it('transitions smoothly between empty and editing states with real Transition without crashing', async () => {
    const errors: string[] = [];
    const wrapper = mount(PromptDetailCanvas, {
      props: {
        editingId: null,
        isCreatingNew: false,
        promptName: '',
        description: '',
        promptText: '',
        isDirty: false,
        transitionKey: 0,
        enableTransition: false
      },
      global: {
        config: {
          errorHandler: err => {
            errors.push(err instanceof Error ? err.message : String(err));
          }
        },
        stubs: {
          Icon: true,
          transition: false
        }
      }
    });

    await wrapper.setProps({
      editingId: 'prompt-1',
      promptName: 'First Prompt',
      promptText: 'Body 1',
      transitionKey: 1
    });
    await vi.waitFor(() => {
      expect(errors).toEqual([]);
      expect(wrapper.find('input[name="promptName"]').exists()).toBe(true);
    });
    await flushPromises();

    expect(errors).toEqual([]);
    const firstInput = wrapper.find('input[name="promptName"]');
    expect((firstInput.element as HTMLInputElement).value).toBe('First Prompt');

    await wrapper.setProps({
      enableTransition: true,
      editingId: 'prompt-2',
      promptName: 'Second Prompt',
      promptText: 'Body 2',
      transitionKey: 2
    });
    await vi.waitFor(() => {
      expect(errors).toEqual([]);
      const input = wrapper.find('input[name="promptName"]');
      expect(input.exists()).toBe(true);
      expect((input.element as HTMLInputElement).value).toBe('Second Prompt');
    });

    wrapper.unmount();
  });

  it('uses LibraryDropdown listbox behavior for folders including placeholder and empty state', async () => {
    const wrapper = mount(PromptDetailCanvas, {
      props: {
        editingId: null,
        isCreatingNew: true,
        isDuplicating: true,
        folders: [
          { id: 'f-health', name: 'Health' },
          { id: 'f-podcast', name: 'Podcast' }
        ],
        folderId: '',
        promptName: 'New Copy',
        description: '',
        promptText: 'Body',
        isDirty: false
      },
      global: {
        stubs: {
          Icon: true
        }
      }
    });

    const trigger = wrapper.find(
      '[data-testid="prompt-folder-select-trigger"]'
    );
    // Does not silently fall back to first folder when folderId is empty
    expect(trigger.text()).toContain('Select a folder...');
    expect(trigger.classes()).toContain('border-amber-400/80');

    await trigger.trigger('click');
    expect(trigger.attributes('aria-expanded')).toBe('true');
    const options = wrapper.findAll(
      '[data-testid="prompt-folder-select-option"]'
    );
    expect(options).toHaveLength(2);
    expect(options.every(o => o.attributes('aria-selected') === 'false')).toBe(
      true
    );

    const podcastOption = wrapper.find(
      '[data-testid="prompt-folder-select-option"][data-value="f-podcast"]'
    );
    await podcastOption.trigger('click');
    expect(wrapper.emitted('update:folderId')?.[0]).toEqual(['f-podcast']);
    expect(trigger.attributes('aria-expanded')).toBe('false');

    // Empty custom folders list renders a helpful status message inside the panel
    await wrapper.setProps({ folders: [] });
    await trigger.trigger('click');
    expect(
      wrapper.find('[data-testid="prompt-folder-select-empty"]').text()
    ).toContain('No custom folders yet.');
  });

  it('shows Content Mode badge on read-only preset view', () => {
    const wrapper = mount(PromptDetailCanvas, {
      props: {
        editingId: null,
        isCreatingNew: false,
        selectedPreset: {
          id: 'gaming_all',
          name: 'All Highlights',
          description: 'Best gameplay moments',
          icon: 'ri:gamepad-line',
          prompt: 'Find clutches and fails.',
          content_mode: 'gaming',
          isPreset: true
        },
        promptName: '',
        description: '',
        promptText: '',
        isDirty: false
      },
      global: { stubs: { Icon: true } }
    });

    expect(wrapper.find('[data-testid="preset-readonly-view"]').exists()).toBe(
      true
    );
    expect(
      wrapper.find('[data-testid="preset-content-mode-badge"]').text()
    ).toBe('Gaming');
  });
});
