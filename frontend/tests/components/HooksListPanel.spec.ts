// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import HooksListPanel from '../../app/components/editor/HooksListPanel.vue';
import { ref } from 'vue';

enableAutoUnmount(afterEach);

const mockHooks = [
  {
    start: 10,
    end: 45,
    theme: 'AI Startup Breakthrough',
    transcript_quote:
      'We discovered a new workflow that saves hours every day.',
    virality_score: 95
  },
  {
    start: 60,
    end: 90,
    theme: 'Secret Marketing Framework',
    transcript_quote: 'The framework revolves around hook consistency.',
    virality_score: 80
  }
];

const mockSavedHooks = [
  {
    _id: 'saved-1',
    start: 10,
    end: 45,
    theme: 'AI Startup Breakthrough',
    transcript_quote:
      'We discovered a new workflow that saves hours every day.',
    virality_score: 95
  }
];

const mockState = {
  hooks: ref(mockHooks),
  savedHooks: ref(mockSavedHooks),
  activeHook: ref(mockHooks[0]),
  formatDuration: (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
};

vi.mock('../../app/composables/useClipperState', () => ({
  useClipperState: () => mockState
}));

describe('HooksListPanel Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.hooks.value = [...mockHooks];
    mockState.savedHooks.value = [...mockSavedHooks];
    mockState.activeHook.value = mockHooks[0];
  });

  it('renders panel header and segmented tabs with counts', () => {
    const wrapper = mount(HooksListPanel, {
      props: {
        panelTab: 'generated',
        isCurrentHookSaved: false,
        isOverlayVisible: false,
        isHookRendered: () => false,
        isActiveHook: h => h.start === mockHooks[0]!.start
      },
      global: {
        stubs: { Icon: true, NuxtIcon: true, ContentAuditPanel: true }
      }
    });

    expect(wrapper.text()).toContain('Hooks Panel');
    expect(wrapper.text()).toContain('Generated');
    expect(wrapper.text()).toContain('(2)');
    expect(wrapper.text()).toContain('Saved');
    expect(wrapper.text()).toContain('(1)');
  });

  it('emits update:panelTab when tab button is clicked', async () => {
    const wrapper = mount(HooksListPanel, {
      props: {
        panelTab: 'generated',
        isCurrentHookSaved: false,
        isOverlayVisible: false,
        isHookRendered: () => false,
        isActiveHook: () => false
      },
      global: {
        stubs: { Icon: true, NuxtIcon: true, ContentAuditPanel: true }
      }
    });

    const buttons = wrapper.findAll('button.tab-btn');
    expect(buttons.length).toBe(2);

    // Click 'Saved' tab
    await buttons[1]!.trigger('click');
    expect(wrapper.emitted('update:panelTab')?.[0]).toEqual(['saved']);
  });

  it('renders active hook card with accent styling and emits select-hook on inactive card click', async () => {
    const wrapper = mount(HooksListPanel, {
      props: {
        panelTab: 'generated',
        isCurrentHookSaved: false,
        isOverlayVisible: false,
        isHookRendered: () => false,
        isActiveHook: h => h.start === mockHooks[0]!.start
      },
      global: {
        stubs: { Icon: true, NuxtIcon: true, ContentAuditPanel: true }
      }
    });

    expect(wrapper.text()).toContain('HOOK 01');
    expect(wrapper.text()).toContain('AI Startup Breakthrough');
    expect(wrapper.text()).toContain('HOOK 02');
    expect(wrapper.text()).toContain('Secret Marketing Framework');

    // Find cards (buttons in list)
    const hookButtons = wrapper
      .findAll('button')
      .filter(b => b.text().includes('HOOK 02'));
    expect(hookButtons.length).toBe(1);

    await hookButtons[0]!.trigger('click');
    expect(wrapper.emitted('select-hook')?.[0]).toEqual([mockHooks[1]]);
  });

  it('emits save-current-hook when Save Current button is clicked', async () => {
    const wrapper = mount(HooksListPanel, {
      props: {
        panelTab: 'generated',
        isCurrentHookSaved: false,
        isOverlayVisible: false,
        isHookRendered: () => false,
        isActiveHook: () => true
      },
      global: {
        stubs: { Icon: true, NuxtIcon: true, ContentAuditPanel: true }
      }
    });

    const saveBtn = wrapper
      .findAll('button')
      .find(b => b.text().trim() === 'Save' || b.text().includes('Save'));
    expect(saveBtn?.exists()).toBe(true);

    await saveBtn?.trigger('click');
    expect(wrapper.emitted('save-current-hook')).toBeTruthy();
  });

  it('emits remove-current-saved-hook when Remove Saved button is clicked', async () => {
    const wrapper = mount(HooksListPanel, {
      props: {
        panelTab: 'generated',
        isCurrentHookSaved: true,
        isOverlayVisible: false,
        isHookRendered: () => false,
        isActiveHook: () => true
      },
      global: {
        stubs: { Icon: true, NuxtIcon: true, ContentAuditPanel: true }
      }
    });

    const removeBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Remove Saved'));
    expect(removeBtn?.exists()).toBe(true);

    await removeBtn?.trigger('click');
    expect(wrapper.emitted('remove-current-saved-hook')).toBeTruthy();
  });

  it('dims and disables content safety audit and header controls when isOverlayVisible is true', () => {
    const wrapper = mount(HooksListPanel, {
      props: {
        panelTab: 'generated',
        isCurrentHookSaved: false,
        isOverlayVisible: true,
        isHookRendered: () => false,
        isActiveHook: () => false
      },
      global: {
        stubs: { Icon: true, NuxtIcon: true, ContentAuditPanel: true }
      }
    });

    const auditPanel = wrapper.findComponent({ name: 'ContentAuditPanel' });
    expect(auditPanel.classes()).toContain('opacity-40');
    expect(auditPanel.classes()).toContain('pointer-events-none');

    const header = wrapper.find('[data-testid="hooks-panel-header"]');
    expect(header.classes()).toContain('opacity-40');
    expect(header.classes()).toContain('pointer-events-none');
  });

  it('does not re-trigger scrollIntoView when hooks array reference changes without active identity change', async () => {
    vi.useFakeTimers();
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    const wrapper = mount(HooksListPanel, {
      props: {
        panelTab: 'generated',
        isCurrentHookSaved: false,
        isOverlayVisible: false,
        isHookRendered: () => false,
        isActiveHook: h => h.start === mockState.activeHook.value?.start
      },
      global: {
        stubs: { Icon: true, NuxtIcon: true, ContentAuditPanel: true }
      }
    });

    await wrapper.vm.$nextTick();
    await vi.advanceTimersByTimeAsync(120);
    expect(scrollSpy).toHaveBeenCalledTimes(1);

    scrollSpy.mockClear();
    // Simulate poll tick emitting a new array with identical hook data
    mockState.hooks.value = mockHooks.map(h => ({ ...h }));
    await wrapper.vm.$nextTick();
    await vi.advanceTimersByTimeAsync(200);
    expect(scrollSpy).not.toHaveBeenCalled();

    // Switching activeHook triggers scrollIntoView once
    mockState.activeHook.value = mockHooks[1]!;
    await wrapper.vm.$nextTick();
    await vi.advanceTimersByTimeAsync(120);
    expect(scrollSpy).toHaveBeenCalledTimes(1);

    // Unmounting clears pending scroll timer
    scrollSpy.mockClear();
    mockState.activeHook.value = mockHooks[0]!;
    await wrapper.vm.$nextTick();
    wrapper.unmount();
    await vi.advanceTimersByTimeAsync(200);
    expect(scrollSpy).not.toHaveBeenCalled();

    vi.useRealTimers();
  });

  it('evaluates isActiveHook and isHookRendered at most once per hook and skips re-evaluation on unrelated panel toggles', async () => {
    const isActiveHookSpy = vi.fn(
      (h: { start: number }) => h.start === mockState.activeHook.value?.start
    );
    const isHookRenderedSpy = vi.fn(() => false);

    const wrapper = mount(HooksListPanel, {
      props: {
        panelTab: 'generated',
        isCurrentHookSaved: false,
        isOverlayVisible: false,
        isHookRendered: isHookRenderedSpy,
        isActiveHook: isActiveHookSpy
      },
      global: {
        stubs: { Icon: true, NuxtIcon: true, ContentAuditPanel: true }
      }
    });

    expect(isActiveHookSpy).toHaveBeenCalledTimes(2);
    expect(isHookRenderedSpy).toHaveBeenCalledTimes(2);

    isActiveHookSpy.mockClear();
    isHookRenderedSpy.mockClear();

    // Toggling audit accordion must not re-evaluate hook row predicates
    wrapper
      .findComponent({ name: 'ContentAuditPanel' })
      .vm.$emit('toggle-expand');
    await wrapper.vm.$nextTick();

    expect(isActiveHookSpy).not.toHaveBeenCalled();
    expect(isHookRenderedSpy).not.toHaveBeenCalled();

    // Changing activeHook updates the active card classes reactively
    mockState.activeHook.value = mockHooks[1]!;
    await wrapper.vm.$nextTick();

    const activeCards = wrapper.findAll('.hook-item-active');
    expect(activeCards).toHaveLength(1);
    expect(activeCards[0]?.text()).toContain('HOOK 02');
  });

  it('displays derived cut bounds and duration on both Generated and Saved Studio Hook Cards', async () => {
    const editedHook = {
      _id: 'saved-edited',
      start: 2620,
      end: 2629,
      theme: 'Debat 26 Jam',
      transcript_quote: 'Shortened hook quote.',
      virality_score: 95
    };
    mockState.hooks.value = [editedHook];
    mockState.savedHooks.value = [editedHook];
    mockState.activeHook.value = editedHook;

    const generatedWrapper = mount(HooksListPanel, {
      props: {
        panelTab: 'generated',
        isCurrentHookSaved: true,
        isOverlayVisible: false,
        isHookRendered: () => true,
        isActiveHook: () => true
      },
      global: {
        stubs: { Icon: true, NuxtIcon: true, ContentAuditPanel: true }
      }
    });

    expect(generatedWrapper.text()).toContain('11s');
    expect(generatedWrapper.text()).toContain('43:38');
    expect(generatedWrapper.text()).toContain('43:49');

    const savedWrapper = mount(HooksListPanel, {
      props: {
        panelTab: 'saved',
        isCurrentHookSaved: true,
        isOverlayVisible: false,
        isHookRendered: () => true,
        isActiveHook: () => true
      },
      global: {
        stubs: { Icon: true, NuxtIcon: true, ContentAuditPanel: true }
      }
    });

    expect(savedWrapper.text()).toContain('11s');
    expect(savedWrapper.text()).toContain('43:38');
    expect(savedWrapper.text()).toContain('43:49');

    generatedWrapper.unmount();
    savedWrapper.unmount();
  });
});
