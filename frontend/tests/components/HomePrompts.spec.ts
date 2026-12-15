// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { ref } from 'vue';
import HomePrompts from '../../app/components/HomePrompts.vue';
import PromptDetailCanvas from '../../app/components/prompts/PromptDetailCanvas.vue';

const mockPromptsList = ref<any[]>([
  {
    id: 'prompt.json::0',
    name: 'Podcast Hooks',
    description: 'Candid banter and bold podcast moments',
    prompt: 'Podcast prompt {num_hooks}',
    numHooks: 5,
    autoHooks: false
  },
  {
    id: 'prompt.json::1',
    name: 'Education Explainer',
    description: 'Clear health facts and science myth busting',
    prompt: 'Explainer prompt {duration_constraint}',
    numHooks: 10,
    autoHooks: true
  }
]);
const mockSelectedPrompt = ref('prompt.json::0');
const mockFetchPrompts = vi.fn().mockResolvedValue({});
const mockCreatePrompt = vi.fn(
  async (
    _name: string,
    _description: string,
    _prompt: string,
    _numHooks?: number,
    _autoHooks?: boolean,
    options?: { onCreated?: (id?: string) => void }
  ) => {
    options?.onCreated?.('prompt.json::created');
    return true;
  }
);
const mockEditPrompt = vi.fn().mockResolvedValue(true);
const mockDeletePrompt = vi.fn().mockResolvedValue(true);
const mockShowToast = vi.fn();

vi.mock('../../app/composables/useWorkspaceShell', () => ({
  useWorkspaceShell: () => ({
    promptsList: mockPromptsList,
    selectedPrompt: mockSelectedPrompt,
    fetchPrompts: mockFetchPrompts,
    createPrompt: mockCreatePrompt,
    editPrompt: mockEditPrompt,
    deletePrompt: mockDeletePrompt,
    showToast: mockShowToast
  })
}));

describe('HomePrompts Component', () => {
  beforeEach(() => {
    mockPromptsList.value = [
      {
        id: 'prompt.json::0',
        name: 'Podcast Hooks',
        description: 'Candid banter and bold podcast moments',
        prompt: 'Podcast prompt {num_hooks}',
        numHooks: 5,
        autoHooks: false
      },
      {
        id: 'prompt.json::1',
        name: 'Education Explainer',
        description: 'Clear health facts and science myth busting',
        prompt: 'Explainer prompt {duration_constraint}',
        numHooks: 10,
        autoHooks: true
      }
    ];
    mockSelectedPrompt.value = 'prompt.json::0';
    mockFetchPrompts.mockClear();
    mockCreatePrompt.mockClear();
    mockEditPrompt.mockClear();
    mockDeletePrompt.mockClear();
    mockShowToast.mockClear();
  });

  it('renders search input and available prompts list', () => {
    const wrapper = mount(HomePrompts, {
      global: {
        stubs: {
          Icon: true,
          PromptEditor: true
        }
      }
    });

    // Search input should be present
    const searchInput = wrapper.find('input[placeholder*="Search prompts"]');
    expect(searchInput.exists()).toBe(true);

    // Should contain prompt names in the list
    const text = wrapper.text();
    expect(text).toContain('Podcast Hooks');
    expect(text).toContain('Education Explainer');
  });

  it('filters prompts list by text search', async () => {
    const wrapper = mount(HomePrompts, {
      global: {
        stubs: {
          Icon: true,
          PromptEditor: true
        }
      }
    });

    // Initially, both prompts should be in the list
    expect(wrapper.text()).toContain('Podcast Hooks');
    expect(wrapper.text()).toContain('Education Explainer');

    // Search for 'Podcast'
    const searchInput = wrapper.find('input[placeholder*="Search prompts"]');
    await searchInput.setValue('Podcast');
    await wrapper.vm.$nextTick();

    expect(wrapper.text()).toContain('Podcast Hooks');
    expect(wrapper.text()).not.toContain('Education Explainer');
  });

  it('switches editor detail pane on prompt card click and displays empty state when deselected', async () => {
    const wrapper = mount(HomePrompts, {
      global: {
        stubs: {
          Icon: true,
          PromptEditor: true
        }
      }
    });

    // Click on 'Education Explainer' card to edit
    const explainerCard = wrapper
      .findAll('button')
      .find(d => d.text().includes('Education Explainer'));
    expect(explainerCard).toBeDefined();
    await explainerCard!.trigger('click');
    await wrapper.vm.$nextTick();

    // Editor should load the prompt details
    expect((wrapper.vm as any).promptName).toBe('Education Explainer');
    expect((wrapper.vm as any).autoHooks).toBe(true);

    // Action bar shows Revert button when editing
    const revertBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Revert'));
    expect(revertBtn).toBeDefined();

    // Start New Prompt to test Cancel button
    const createBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Create New'));
    expect(createBtn).toBeDefined();
    await createBtn!.trigger('click');
    await wrapper.vm.$nextTick();

    // Click "Cancel" in new template form to deselect
    const cancelBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Cancel'));
    expect(cancelBtn).toBeDefined();
    await cancelBtn!.trigger('click');
    await wrapper.vm.$nextTick();

    // Editor should show empty state
    expect((wrapper.vm as any).editingId).toBeNull();
    expect((wrapper.vm as any).isCreatingNew).toBe(false);
  });

  it('edits content text directly and saves with natural AI defaults', async () => {
    const wrapper = mount(HomePrompts, {
      global: {
        stubs: {
          Icon: true,
          // Use real prompt editor slot/text-area or stub it
          PromptEditor: {
            props: ['modelValue'],
            template:
              '<textarea data-testid="prompt-editor-stub" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />'
          }
        }
      }
    });

    // Select a prompt to open editor
    const firstCard = wrapper
      .findAll('button')
      .find(d => d.text().includes('Podcast Hooks'));
    await firstCard!.trigger('click');
    await wrapper.vm.$nextTick();

    const textarea = wrapper.find('[data-testid="prompt-editor-stub"]');
    expect(textarea.exists()).toBe(true);

    // Set updated prompt text
    await textarea.setValue('Updated archetype criteria for podcast');
    await wrapper.vm.$nextTick();

    expect((wrapper.vm as any).promptText).toBe(
      'Updated archetype criteria for podcast'
    );

    // Click Update Prompt
    const saveBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Update Prompt'));
    expect(saveBtn).toBeDefined();
    await saveBtn!.trigger('click');
    await wrapper.vm.$nextTick();

    expect(mockEditPrompt).toHaveBeenCalledWith(
      'prompt.json::0',
      'Podcast Hooks',
      'Candid banter and bold podcast moments',
      'Updated archetype criteria for podcast',
      10,
      true
    );
  });

  it('displays delete confirmation modal and executes deletion on confirm', async () => {
    const wrapper = mount(HomePrompts, {
      global: {
        stubs: {
          Icon: true,
          PromptEditor: true
        }
      }
    });

    // Click on 'Podcast Hooks' card to edit
    const firstCard = wrapper
      .findAll('button')
      .find(d => d.text().includes('Podcast Hooks'));
    await firstCard!.trigger('click');
    await wrapper.vm.$nextTick();

    // Delete button should be visible in editing mode
    const deleteBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Delete'));
    expect(deleteBtn).toBeDefined();
    expect(deleteBtn!.exists()).toBe(true);

    // Initially, showDeleteModal should be false
    expect((wrapper.vm as any).showDeleteModal).toBe(false);
    expect(wrapper.text()).not.toContain('Delete Prompt Template?');

    // Click Delete button
    await deleteBtn!.trigger('click');
    await wrapper.vm.$nextTick();

    // Modal should be open
    expect((wrapper.vm as any).showDeleteModal).toBe(true);
    expect(wrapper.text()).toContain('Delete Prompt Template?');

    // Find and click 'Cancel' inside modal
    const cancelModalBtn = wrapper
      .findAll('button')
      .find(
        b => b.text() === 'Cancel' && b.attributes('class')?.includes('flex-1')
      );
    expect(cancelModalBtn).toBeDefined();
    await cancelModalBtn!.trigger('click');
    await wrapper.vm.$nextTick();

    // Modal should be closed, no deletion executed
    expect((wrapper.vm as any).showDeleteModal).toBe(false);
    expect(mockDeletePrompt).not.toHaveBeenCalled();

    // Click Delete button again
    await deleteBtn!.trigger('click');
    await wrapper.vm.$nextTick();
    expect((wrapper.vm as any).showDeleteModal).toBe(true);

    // Find and click 'Confirm Delete' inside modal
    const confirmBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Confirm Delete'));
    expect(confirmBtn).toBeDefined();
    await confirmBtn!.trigger('click');
    await wrapper.vm.$nextTick();

    // Deletion should be executed, editor reset, and modal closed
    expect(mockDeletePrompt).toHaveBeenCalledWith('prompt.json::0');
    expect((wrapper.vm as any).showDeleteModal).toBe(false);
    expect((wrapper.vm as any).editingId).toBeNull();
  });

  it('renders max-w-5xl container and simplified info callout banner', () => {
    const wrapper = mount(HomePrompts, {
      global: {
        stubs: {
          Icon: true,
          PromptEditor: true
        }
      }
    });

    // Root container must have max-w-5xl
    expect(wrapper.find('.max-w-5xl').exists()).toBe(true);

    // Callout banner should be removed
    expect(wrapper.text()).toContain('Prompt Templates');
    expect(wrapper.text()).not.toContain('Kustomisasi Gaya Prompt');
    expect(wrapper.text()).not.toContain('Scoped Archetype Directives');
    expect(wrapper.text()).not.toContain('100% Natural AI Detection');
  });

  it('displays descriptions in list cards, filters by description, and tracks description dirty/revert/save state', async () => {
    const wrapper = mount(HomePrompts, {
      global: {
        stubs: {
          Icon: true,
          PromptEditor: true
        }
      }
    });

    await wrapper.vm.$nextTick();

    // Sidebar displays description and filters by it
    expect(wrapper.text()).toContain('Candid banter and bold podcast moments');
    const searchInput = wrapper.find('input[placeholder*="Search prompts"]');
    await searchInput.setValue('science myth');
    await wrapper.vm.$nextTick();
    expect(wrapper.text()).toContain('Education Explainer');
    expect(wrapper.text()).not.toContain('Podcast Hooks');

    await searchInput.setValue('');
    await wrapper.vm.$nextTick();

    // Editing description shows Unsaved indicator and UI Revert restores baseline
    const descInput = wrapper.find('[data-testid="prompt-description-input"]');
    expect(descInput.exists()).toBe(true);
    await descInput.setValue('  Revised description text  ');
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="prompt-unsaved-status"]').exists()).toBe(
      true
    );

    const revertBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Revert'));
    expect(revertBtn).toBeDefined();
    await revertBtn!.trigger('click');
    await wrapper.vm.$nextTick();

    const confirmRevertBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Yes, Revert'));
    expect(confirmRevertBtn).toBeDefined();
    await confirmRevertBtn!.trigger('click');
    await wrapper.vm.$nextTick();

    expect(wrapper.find('[data-testid="prompt-unsaved-status"]').exists()).toBe(
      false
    );
    expect((descInput.element as HTMLTextAreaElement).value).toBe(
      'Candid banter and bold podcast moments'
    );

    // Edit again and save trimmed description
    await descInput.setValue('  Revised description text  ');
    await wrapper.vm.$nextTick();
    const saveBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Update Prompt'));
    await saveBtn!.trigger('click');
    await flushPromises();

    expect(mockEditPrompt).toHaveBeenCalledWith(
      'prompt.json::0',
      'Podcast Hooks',
      'Revised description text',
      'Podcast prompt {num_hooks}',
      10,
      true
    );
  });

  it('triggers Unsaved Changes modal when switching templates with unsaved modifications', async () => {
    const wrapper = mount(HomePrompts, {
      global: {
        stubs: {
          Icon: true,
          PromptEditor: true
        }
      }
    });

    // Click on 'Podcast Hooks' to edit
    const podcastCard = wrapper
      .findAll('button')
      .find(d => d.text().includes('Podcast Hooks'));
    await podcastCard!.trigger('click');
    await wrapper.vm.$nextTick();

    expect((wrapper.vm as any).isDirty).toBe(false);
    expect((wrapper.vm as any).showUnsavedModal).toBe(false);

    // Modify promptName
    const nameInput = wrapper.find(
      'input[placeholder*="Comedy Podcast Hooks"]'
    );
    await nameInput.setValue('Modified Podcast Hooks');
    await wrapper.vm.$nextTick();

    // Should now be dirty
    expect((wrapper.vm as any).isDirty).toBe(true);

    // Try to click 'Education Explainer' card
    const explainerCard = wrapper
      .findAll('button')
      .find(d => d.text().includes('Education Explainer'));
    await explainerCard!.trigger('click');
    await wrapper.vm.$nextTick();

    // Unsaved Changes modal should open instead of switching immediately
    expect((wrapper.vm as any).showUnsavedModal).toBe(true);
    expect(wrapper.text()).toContain('Unsaved Changes Detected');
    expect((wrapper.vm as any).editingId).toBe('prompt.json::0');

    // Test 'Keep Editing / Cancel'
    const cancelModalBtn = wrapper
      .findAll('button')
      .find(b => b.text() === 'Cancel' && (wrapper.vm as any).showUnsavedModal);
    await (wrapper.vm as any).keepEditing();
    await wrapper.vm.$nextTick();

    expect((wrapper.vm as any).showUnsavedModal).toBe(false);
    expect((wrapper.vm as any).editingId).toBe('prompt.json::0');

    // Trigger switch again and Discard
    await explainerCard!.trigger('click');
    await wrapper.vm.$nextTick();
    expect((wrapper.vm as any).showUnsavedModal).toBe(true);

    // Click Discard
    await (wrapper.vm as any).confirmDiscardAndProceed();
    await wrapper.vm.$nextTick();

    expect((wrapper.vm as any).showUnsavedModal).toBe(false);
    expect((wrapper.vm as any).editingId).toBe('prompt.json::1');
  });

  it('navigates to target route when discard is confirmed during route leave interception', async () => {
    const wrapper = mount(HomePrompts, {
      global: {
        stubs: {
          Icon: true,
          PromptEditor: true
        }
      }
    });

    // Click on 'Podcast Hooks' to edit
    const podcastCard = wrapper
      .findAll('button')
      .find(d => d.text().includes('Podcast Hooks'));
    await podcastCard!.trigger('click');
    await wrapper.vm.$nextTick();

    // Modify promptName to make it dirty
    const nameInput = wrapper.find(
      'input[placeholder*="Comedy Podcast Hooks"]'
    );
    await nameInput.setValue('Modified Podcast Hooks');
    await wrapper.vm.$nextTick();
    expect((wrapper.vm as any).isDirty).toBe(true);

    // Trigger route leave guard
    const shouldLeave = (wrapper.vm as any).handleRouteLeave(
      { fullPath: '/editor' },
      {}
    );
    expect(shouldLeave).toBe(false);
    expect((wrapper.vm as any).showUnsavedModal).toBe(true);
    expect((wrapper.vm as any).pendingActionDescription).toBe(
      'Navigate to /editor'
    );

    // Confirm discard
    await (wrapper.vm as any).confirmDiscardAndProceed();
    await wrapper.vm.$nextTick();

    expect((wrapper.vm as any).showUnsavedModal).toBe(false);
    expect((wrapper.vm as any).editingId).toBeNull();
    expect((wrapper.vm as any).isDirty).toBe(false);
  });

  it('reverts modified template draft back to saved baseline snapshot without closing editor', async () => {
    const wrapper = mount(HomePrompts, {
      global: {
        stubs: {
          Icon: true,
          PromptEditor: true
        }
      }
    });

    // Click on 'Podcast Hooks' to edit
    const podcastCard = wrapper
      .findAll('button')
      .find(d => d.text().includes('Podcast Hooks'));
    await podcastCard!.trigger('click');
    await wrapper.vm.$nextTick();

    // Find Revert button - should be disabled when clean
    const revertBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Revert'));
    expect(revertBtn).toBeDefined();
    expect(revertBtn!.attributes('disabled')).toBeDefined();

    // Modify promptName
    const nameInput = wrapper.find(
      'input[placeholder*="Comedy Podcast Hooks"]'
    );
    await nameInput.setValue('Modified Podcast Hooks');
    await wrapper.vm.$nextTick();

    expect((wrapper.vm as any).isDirty).toBe(true);
    expect(revertBtn!.attributes('disabled')).toBeUndefined();

    // Click Revert button -> opens showRevertModal
    await revertBtn!.trigger('click');
    await wrapper.vm.$nextTick();

    expect((wrapper.vm as any).showRevertModal).toBe(true);
    expect(wrapper.text()).toContain('Revert Template Changes?');

    // Execute revert
    await (wrapper.vm as any).executeRevertPrompt();
    await wrapper.vm.$nextTick();

    expect((wrapper.vm as any).showRevertModal).toBe(false);
    expect((nameInput.element as HTMLInputElement).value).toBe('Podcast Hooks');
    expect((wrapper.vm as any).isDirty).toBe(false);
    expect((wrapper.vm as any).editingId).toBe('prompt.json::0');
  });

  it('opens Discard New Template modal when canceling an unsaved new template draft', async () => {
    const wrapper = mount(HomePrompts, {
      global: {
        stubs: {
          Icon: true,
          PromptEditor: true
        }
      }
    });

    // Click + Create New Template
    const createBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('+ Create New Template'));
    await createBtn!.trigger('click');
    await wrapper.vm.$nextTick();

    expect((wrapper.vm as any).isCreatingNew).toBe(true);
    expect((wrapper.vm as any).isDirty).toBe(false);

    // Type name in new template
    const nameInput = wrapper.find(
      'input[placeholder*="Comedy Podcast Hooks"]'
    );
    await nameInput.setValue('Brand New Archetype');
    await wrapper.vm.$nextTick();

    expect((wrapper.vm as any).isDirty).toBe(true);

    // Click Cancel in action bar
    const cancelBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Cancel'));
    await cancelBtn!.trigger('click');
    await wrapper.vm.$nextTick();

    expect((wrapper.vm as any).showDiscardNewModal).toBe(true);
    expect(wrapper.text()).toContain('Discard New Template Draft?');

    // Confirm discard
    await (wrapper.vm as any).confirmDiscardNew();
    await wrapper.vm.$nextTick();

    expect((wrapper.vm as any).showDiscardNewModal).toBe(false);
    expect((wrapper.vm as any).isCreatingNew).toBe(false);
    expect((wrapper.vm as any).editingId).toBeNull();
  });

  it('automatically selects the first prompt template on mount', async () => {
    const wrapper = mount(HomePrompts, {
      global: {
        stubs: {
          Icon: true,
          PromptEditor: true
        }
      }
    });

    await wrapper.vm.$nextTick();

    // The first template should be auto-selected
    expect((wrapper.vm as any).editingId).toBe('prompt.json::0');
    expect((wrapper.vm as any).promptName).toBe('Podcast Hooks');
  });

  it('creates new prompts via state.createPrompt without direct $fetch calls', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('$fetch', fetchSpy);

    const wrapper = mount(HomePrompts, {
      global: {
        stubs: {
          Icon: true,
          PromptEditor: {
            props: ['modelValue'],
            template:
              '<textarea data-testid="prompt-editor-stub" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />'
          }
        }
      }
    });
    await wrapper.vm.$nextTick();

    const createBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Create New'));
    expect(createBtn).toBeDefined();
    await createBtn!.trigger('click');
    await wrapper.vm.$nextTick();

    const nameInput = wrapper.find(
      'input[placeholder*="Comedy Podcast Hooks"]'
    );
    await nameInput.setValue('New Viral Hook');
    const textarea = wrapper.find('[data-testid="prompt-editor-stub"]');
    await textarea.setValue('Focus on dramatic tension.');
    await wrapper.vm.$nextTick();

    const saveBtn = wrapper
      .findAll('button')
      .find(b => b.text().trim() === 'Save Prompt');
    expect(saveBtn).toBeDefined();
    await saveBtn!.trigger('click');
    await flushPromises();

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(mockCreatePrompt).toHaveBeenCalledWith(
      'New Viral Hook',
      '',
      'Focus on dramatic tension.',
      10,
      true,
      expect.objectContaining({ onCreated: expect.any(Function) })
    );
    expect(wrapper.text()).toContain('Modify Prompt Template');
    expect(wrapper.text()).not.toContain('New Prompt Configuration');
    expect(wrapper.find('[data-testid="prompt-unsaved-status"]').exists()).toBe(
      false
    );
    const updateBtn = wrapper
      .findAll('button')
      .find(b => b.text().trim() === 'Update Prompt');
    expect(updateBtn).toBeDefined();
    const revertBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Revert'));
    expect(revertBtn?.attributes('disabled')).toBeDefined();
  });

  it('enables canvas transition after mount, bumps transitionKey on template switch, and preserves it on new-prompt save', async () => {
    const wrapper = mount(HomePrompts, {
      global: {
        stubs: {
          Icon: true,
          PromptEditor: {
            props: ['modelValue'],
            template:
              '<textarea data-testid="prompt-editor-stub" :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />'
          }
        }
      }
    });

    await flushPromises();

    const canvas = wrapper.findComponent(PromptDetailCanvas);
    expect(canvas.exists()).toBe(true);
    expect(canvas.props('enableTransition')).toBe(true);
    const initialKey = canvas.props('transitionKey');

    const explainerCard = wrapper
      .findAll('button')
      .find(b => b.text().includes('Education Explainer'));
    expect(explainerCard).toBeDefined();
    await explainerCard!.trigger('click');
    await wrapper.vm.$nextTick();

    const switchedKey = canvas.props('transitionKey');
    expect(switchedKey).toBe((initialKey as number) + 1);

    const createBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Create New'));
    await createBtn!.trigger('click');
    await wrapper.vm.$nextTick();

    const createKey = canvas.props('transitionKey');
    expect(createKey).toBe((switchedKey as number) + 1);

    await wrapper
      .find('input[placeholder*="Comedy Podcast Hooks"]')
      .setValue('Smooth Prompt');
    await wrapper
      .find('[data-testid="prompt-editor-stub"]')
      .setValue('Keep focus smooth.');
    await wrapper.vm.$nextTick();

    const saveBtn = wrapper
      .findAll('button')
      .find(b => b.text().trim() === 'Save Prompt');
    await saveBtn!.trigger('click');
    await flushPromises();

    expect(canvas.props('transitionKey')).toBe(createKey);
  });

  it('renders selected template and switches prompts with real Transition without errors', async () => {
    const errors: string[] = [];
    const wrapper = mount(HomePrompts, {
      global: {
        config: {
          errorHandler: err => {
            errors.push(err instanceof Error ? err.message : String(err));
          }
        },
        stubs: {
          Icon: true,
          PromptEditor: true,
          transition: false
        }
      }
    });

    await flushPromises();
    await vi.waitFor(() => {
      expect(errors).toEqual([]);
      const input = wrapper.find('input[name="promptName"]');
      expect(input.exists()).toBe(true);
      expect((input.element as HTMLInputElement).value).toBe('Podcast Hooks');
    });

    const explainerCard = wrapper
      .findAll('button')
      .find(b => b.text().includes('Education Explainer'));
    expect(explainerCard).toBeDefined();
    await explainerCard!.trigger('click');
    await flushPromises();
    await vi.waitFor(() => {
      expect(errors).toEqual([]);
      const input = wrapper.find('input[name="promptName"]');
      expect(input.exists()).toBe(true);
      expect((input.element as HTMLInputElement).value).toBe(
        'Education Explainer'
      );
    });

    wrapper.unmount();
  });
});
