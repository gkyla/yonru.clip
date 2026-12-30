// @vitest-environment nuxt
import { describe, it, expect, beforeEach } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import EditorActionRail from '../../app/components/editor/EditorActionRail.vue';
import { useClipperState } from '../../app/composables/useClipperState';
import { useSnappingGuides } from '../../app/composables/useSnappingGuides';
import { afterEach } from 'vitest';

enableAutoUnmount(afterEach);

describe('EditorActionRail Component', () => {
  beforeEach(() => {
    const state = useClipperState();
    state.activeHook.value = {
      id: 'test-hook-1',
      start: 10,
      end: 40,
      title: 'Test Hook',
      virality_score: 85,
      curation_reason: 'Viral hook test'
    } as any;
    state.activeSafeZone.value = 'none';
    state.safeZoneOpacity.value = 100;
    state.safeZoneColor.value = '#000000';
    state.renderStatus.value = 'idle';
  });

  it('renders snapping magnet button and toggles snapping state when clicked', async () => {
    const snapping = useSnappingGuides();
    snapping.isSnappingEnabled.value = true;

    const wrapper = mount(EditorActionRail, {
      props: {
        isPanelOpen: false,
        editorTab: 'edit'
      },
      global: {
        stubs: {
          Icon: true,
          Teleport: true
        }
      }
    });

    const snapBtn = wrapper.find('[data-testid="snapping-toggle-btn"]');
    expect(snapBtn.exists()).toBe(true);

    expect(snapping.isSnappingEnabled.value).toBe(true);
    expect(snapBtn.classes()).toContain('text-cyan-400');

    await snapBtn.trigger('click');
    expect(snapping.isSnappingEnabled.value).toBe(false);
    expect(snapBtn.classes()).toContain('text-slate-500');

    await snapBtn.trigger('click');
    expect(snapping.isSnappingEnabled.value).toBe(true);
    expect(snapBtn.classes()).toContain('text-cyan-400');
  });

  it('displays tooltip with guide bypass explanation when hovered', async () => {
    const snapping = useSnappingGuides();
    snapping.isSnappingEnabled.value = true;

    const wrapper = mount(EditorActionRail, {
      props: {
        isPanelOpen: false,
        editorTab: 'edit'
      },
      global: {
        stubs: {
          Icon: true,
          Teleport: {
            template: '<div class="teleport-stub"><slot /></div>'
          }
        }
      }
    });

    const snapBtn = wrapper.find('[data-testid="snapping-toggle-btn"]');
    await snapBtn.trigger('mouseenter');

    expect(wrapper.text()).toContain(
      'Snapping Guides (ON - Hold Alt to bypass)'
    );

    snapping.isSnappingEnabled.value = false;
    await nextTick();
    expect(wrapper.text()).toContain('Snapping Guides (OFF)');
  });

  it('opens Safe Zone popover from 5th rail button, updates platform/opacity/color, and dismisses with Escape restoring focus', async () => {
    const state = useClipperState();
    const wrapper = mount(EditorActionRail, {
      attachTo: document.body,
      props: {
        isPanelOpen: false,
        editorTab: 'edit'
      },
      global: {
        stubs: {
          Icon: true,
          Teleport: {
            template: '<div class="teleport-stub"><slot /></div>'
          }
        }
      }
    });

    expect(wrapper.find('[role="separator"]').exists()).toBe(true);

    const szBtn = wrapper.find('[data-testid="safe-zone-toggle-btn"]');
    expect(szBtn.exists()).toBe(true);
    expect(szBtn.attributes('aria-expanded')).toBe('false');
    expect(wrapper.find('[data-testid="safe-zone-popover"]').exists()).toBe(
      false
    );

    await szBtn.trigger('click');
    await nextTick();
    expect(szBtn.attributes('aria-expanded')).toBe('true');
    const popover = wrapper.find('[data-testid="safe-zone-popover"]');
    expect(popover.exists()).toBe(true);
    expect(
      popover.find('[data-testid="safe-zone-opacity-slider"]').exists()
    ).toBe(false);

    // Select TikTok -> highlights rail button with accent and reveals opacity + color controls
    await popover
      .find('[data-testid="safe-zone-option-tiktok"]')
      .trigger('click');
    await nextTick();
    expect(state.activeSafeZone.value).toBe('tiktok');
    expect(szBtn.classes()).toContain('text-accent-400');

    const freshPopover = wrapper.find('[data-testid="safe-zone-popover"]');
    const opacitySlider = freshPopover.find(
      '[data-testid="safe-zone-opacity-slider"]'
    );
    expect(opacitySlider.exists()).toBe(true);
    await opacitySlider.setValue('65');
    expect(state.safeZoneOpacity.value).toBe(65);

    await freshPopover
      .find('[data-testid="safe-zone-color-1"]')
      .trigger('click');
    expect(state.safeZoneColor.value).toBe('#ef4444');

    // Escape closes popover and restores focus to the rail button
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await nextTick();
    expect(wrapper.find('[data-testid="safe-zone-popover"]').exists()).toBe(
      false
    );
    expect(document.activeElement).toBe(szBtn.element);

    // Re-open and dismiss with outside pointerdown
    await szBtn.trigger('click');
    await nextTick();
    expect(wrapper.find('[data-testid="safe-zone-popover"]').exists()).toBe(
      true
    );
    document.body.dispatchEvent(
      new PointerEvent('pointerdown', { bubbles: true })
    );
    await nextTick();
    expect(wrapper.find('[data-testid="safe-zone-popover"]').exists()).toBe(
      false
    );
  });
});
