// @vitest-environment nuxt
import { nextTick } from 'vue';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import type { CoverTextOverlay, Hook } from '../../app/types/clipper';
import CoverEditor from '../../app/components/CoverEditor.vue';
import { useClipperState } from '../../app/composables/useClipperState';

enableAutoUnmount(afterEach);

function makeOverlay(
  id: string,
  overrides: Partial<CoverTextOverlay> = {}
): CoverTextOverlay {
  return {
    id,
    text: 'SAMPLE OVERLAY',
    fontFamily: 'Montserrat',
    fontSize: 100,
    fontWeight: 900,
    color: '#ffffff',
    x: 540,
    y: 500,
    ...overrides
  };
}

const globalMountOptions = {
  stubs: {
    Icon: true,
    NuxtIcon: true
  }
};

function resetCoverEditorTestState() {
  const state = useClipperState();
  state.folderName.value = 'test-folder';
  state.clipId.value = 'test-clip';
  const activeHook: Hook = {
    start: 0,
    end: 15,
    theme: 'Cover Hook'
  };
  state.activeHook.value = activeHook;
  state.coverEnabled.value = true;
  state.coverUrl.value = '/assets/clips/test-folder/test-clip/cover.jpg';
  state.coverDuration.value = 1.5;
  state.coverScreenshotTime.value = 12.5;
  state.coverXOffset.value = 50;
  state.coverBackgroundDim.value = 0;
  state.coverBackgroundBlur.value = 0;
  state.coverTextOverlays.value = [];
  state.activeCoverTextId.value = null;
  state.defaultCoverStyle.value = null;
  state.coverEditMode.value = false;
  state.isPickingCoverFrame.value = false;
  state.isCapturingCover.value = false;
  state.activeCoverPanelTab.value = 'cover';
  state.isSessionSaving.value = false;
  state.currentTime.value = 0.5;
  state.timelineTracks.value = [
    {
      id: 'video',
      name: 'Main Video',
      type: 'video',
      items: [{ id: 'v1', start: 0, duration: 15 }]
    }
  ];
  return state;
}

describe('CoverEditor Component', () => {
  beforeEach(() => {
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({ status: 'ok' }));
    resetCoverEditorTestState();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders header with emerald status dot, ON/OFF toggle, borderless auto-save status, close button, and Cover | Styling tabs', async () => {
    const state = useClipperState();
    const toggleSpy = vi.spyOn(state, 'toggleCover').mockResolvedValue();

    const wrapper = mount(CoverEditor, { global: globalMountOptions });

    expect(wrapper.text()).toContain('Cover Slide');
    expect(wrapper.text()).not.toContain('Save Config');
    expect(wrapper.text()).not.toContain('More save options');

    const statusDot = wrapper.find('[data-testid="cover-status-dot"]');
    expect(statusDot.exists()).toBe(true);
    expect(statusDot.classes()).toContain('bg-emerald-400');

    const toggleBtn = wrapper.find('[data-testid="cover-enabled-toggle"]');
    expect(toggleBtn.exists()).toBe(true);
    expect(toggleBtn.attributes('role')).toBe('switch');
    expect(toggleBtn.attributes('aria-checked')).toBe('true');
    expect(toggleBtn.attributes('aria-pressed')).toBeUndefined();
    expect(toggleBtn.attributes('title')).toBe('Disable Cover Slide');
    expect(toggleBtn.text().trim()).toBe('');
    expect(toggleBtn.classes()).toContain('rounded-full');
    expect(toggleBtn.classes()).toContain('bg-emerald-500');

    const thumb = toggleBtn.find('[data-testid="cover-enabled-switch-thumb"]');
    expect(thumb.exists()).toBe(true);
    expect(thumb.classes()).toContain('translate-x-3.5');
    expect(thumb.classes()).not.toContain('translate-x-0');

    const statusBadge = wrapper.find('[data-testid="cover-autosave-status"]');
    expect(statusBadge.exists()).toBe(true);
    expect(statusBadge.text()).toContain('Saved');
    expect(statusBadge.classes()).not.toContain('border');

    state.isSessionSaving.value = true;
    await nextTick();
    expect(statusBadge.text()).toContain('Saving...');

    await toggleBtn.trigger('click');
    expect(toggleSpy).toHaveBeenCalledTimes(1);

    const closeBtn = wrapper.find('[data-testid="cover-close-btn"]');
    expect(closeBtn.exists()).toBe(true);
    await closeBtn.trigger('click');
    expect(wrapper.emitted('close')).toBeTruthy();
  });

  it('renders disabled empty state with emerald CTA when coverEnabled is false', async () => {
    const state = useClipperState();
    state.coverEnabled.value = false;
    const toggleSpy = vi.spyOn(state, 'toggleCover').mockResolvedValue();

    const wrapper = mount(CoverEditor, { global: globalMountOptions });

    const toggleBtn = wrapper.find('[data-testid="cover-enabled-toggle"]');
    expect(toggleBtn.attributes('role')).toBe('switch');
    expect(toggleBtn.attributes('aria-checked')).toBe('false');
    expect(toggleBtn.attributes('title')).toBe('Enable Cover Slide');
    expect(toggleBtn.classes()).toContain('bg-white/20');

    const thumb = toggleBtn.find('[data-testid="cover-enabled-switch-thumb"]');
    expect(thumb.exists()).toBe(true);
    expect(thumb.classes()).toContain('translate-x-0');
    expect(thumb.classes()).not.toContain('translate-x-3.5');

    expect(wrapper.text()).toContain('Cover Slide Disabled');
    expect(
      wrapper.find('[data-testid="cover-status-dot"]').classes()
    ).toContain('bg-slate-600');
    expect(wrapper.find('[data-testid="cover-main-tabs"]').exists()).toBe(
      false
    );

    const enableBtn = wrapper.find('[data-testid="cover-enable-cta"]');
    expect(enableBtn.exists()).toBe(true);
    expect(enableBtn.text()).toContain('Enable Cover Slide');
    expect(enableBtn.classes()).toContain('border-emerald-400/40');
    expect(enableBtn.classes()).toContain('text-emerald-300');

    await enableBtn.trigger('click');
    expect(toggleSpy).toHaveBeenCalledTimes(1);
  });

  it('defaults to Cover tab with neutral capture strip, emerald Current Frame pick highlight, unified Duration, and Horizontal Position', async () => {
    const state = useClipperState();
    state.coverDuration.value = 3.0;
    state.currentTime.value = 0.5;
    state.coverXOffset.value = 72;
    const captureSpy = vi.spyOn(state, 'captureScreenshot').mockResolvedValue();
    const deleteSpy = vi.spyOn(state, 'deleteCover').mockResolvedValue();

    const wrapper = mount(CoverEditor, { global: globalMountOptions });

    const coverTab = wrapper.find('#cover-main-tab-cover');
    const stylingTab = wrapper.find('#cover-main-tab-styling');
    expect(coverTab.attributes('aria-selected')).toBe('true');
    expect(coverTab.classes()).toContain('border-emerald-400/50');
    expect(stylingTab.attributes('aria-selected')).toBe('false');
    expect(wrapper.find('[data-testid="cover-add-text-btn"]').exists()).toBe(
      false
    );

    const coverPanel = wrapper.find('#cover-main-panel-cover');
    const previewCard = coverPanel.find(
      '[data-testid="cover-frame-preview-card"]'
    );
    const frameTimingSection = coverPanel.find(
      '[data-testid="cover-frame-timing-section"]'
    );
    expect(previewCard.exists()).toBe(true);
    expect(frameTimingSection.exists()).toBe(true);
    expect(previewCard.element.nextElementSibling).toBe(
      frameTimingSection.element
    );

    const previewFrame = previewCard.find(
      '[data-testid="cover-frame-preview-frame"]'
    );
    expect(previewFrame.exists()).toBe(true);
    expect(previewFrame.element.tagName).toBe('DIV');
    expect(previewFrame.classes()).not.toContain('cursor-pointer');
    expect(previewFrame.classes()).toContain('w-14');
    expect(previewFrame.classes()).toContain('aspect-[9/16]');

    const previewImg = previewCard.find(
      '[data-testid="cover-frame-preview-image"]'
    );
    expect(previewImg.exists()).toBe(true);
    expect(previewImg.attributes('src')).toBe(
      '/assets/clips/test-folder/test-clip/cover.jpg'
    );
    expect(previewImg.attributes('alt')).toBe('Captured cover frame');
    expect(previewImg.attributes('width')).toBe('56');
    expect(previewImg.attributes('height')).toBe('100');

    expect(previewCard.text()).toContain('Cover Frame');
    expect(previewCard.text()).toContain('Captured at 12.5s');
    expect(previewCard.find('[data-testid="cover-reset-btn"]').exists()).toBe(
      true
    );
    expect(frameTimingSection.text()).not.toContain('Captured at');
    expect(
      frameTimingSection.find('[data-testid="cover-reset-btn"]').exists()
    ).toBe(false);

    const pickBtn = wrapper.find('[data-testid="cover-pick-frame-btn"]');
    const currentBtn = wrapper.find('[data-testid="cover-current-frame-btn"]');
    expect(pickBtn.exists()).toBe(true);
    expect(currentBtn.classes()).toContain('bg-white/5');
    expect(currentBtn.classes()).not.toContain('bg-emerald-400');

    // Pick from Video seeks playhead and highlights Current Frame in emerald
    await pickBtn.trigger('click');
    expect(state.isPickingCoverFrame.value).toBe(true);
    expect(state.currentTime.value).toBe(3.0);
    expect(pickBtn.text()).toContain('Cancel Pick');
    expect(currentBtn.classes()).toContain('bg-emerald-400');
    expect(currentBtn.classes()).toContain('text-black');

    await pickBtn.trigger('click');
    expect(state.isPickingCoverFrame.value).toBe(false);
    expect(currentBtn.classes()).toContain('bg-white/5');
    expect(currentBtn.classes()).not.toContain('bg-emerald-400');

    await wrapper
      .find('[data-testid="cover-random-frame-btn"]')
      .trigger('click');
    expect(captureSpy).toHaveBeenCalledWith();

    await currentBtn.trigger('click');
    expect(captureSpy).toHaveBeenCalledWith(state.videoTime.value);

    const resetBtn = wrapper.find('[data-testid="cover-reset-btn"]');
    expect(resetBtn.exists()).toBe(true);
    expect(resetBtn.text().trim()).toBe('Reset');
    expect(resetBtn.classes()).toContain('hover:text-red-400');
    await resetBtn.trigger('click');
    expect(deleteSpy).toHaveBeenCalledTimes(1);

    // Unified Duration min/max/step and emerald slider fill
    const durInput = wrapper.find('#cover-duration-input');
    const durRange = wrapper.find('#cover-duration-range');
    expect(durInput.attributes('min')).toBe('0.5');
    expect(durInput.attributes('max')).toBe('5');
    expect(durInput.attributes('step')).toBe('0.1');
    expect(durRange.attributes('style')).toContain('#34d399');

    await durInput.setValue('0.1');
    await durInput.trigger('change');
    expect(state.coverDuration.value).toBe(0.5);

    await durInput.setValue('8.4');
    await durInput.trigger('change');
    expect(state.coverDuration.value).toBe(5);

    const xInput = wrapper.find('#cover-xoffset-input');
    if (!(xInput.element instanceof HTMLInputElement)) {
      throw new Error('Expected HTMLInputElement');
    }
    xInput.element.value = '';
    await xInput.trigger('input');
    expect(state.coverXOffset.value).toBe(72);
    await xInput.setValue('145');
    await xInput.trigger('blur');
    expect(state.coverXOffset.value).toBe(100);

    const centerPosBtn = wrapper.find(
      '[data-testid="cover-xoffset-center-btn"]'
    );
    expect(centerPosBtn.exists()).toBe(true);
    await centerPosBtn.trigger('click');
    expect(state.coverXOffset.value).toBe(50);
  });

  it('shows empty Cover Frame state and disables Horizontal Position when coverUrl is null', () => {
    const state = useClipperState();
    state.coverUrl.value = null;

    const wrapper = mount(CoverEditor, { global: globalMountOptions });

    const previewCard = wrapper.find(
      '[data-testid="cover-frame-preview-card"]'
    );
    expect(previewCard.exists()).toBe(true);
    expect(
      previewCard.find('[data-testid="cover-frame-preview-image"]').exists()
    ).toBe(false);
    expect(
      previewCard.find('[data-testid="cover-frame-preview-empty"]').text()
    ).toContain('No Frame');
    expect(
      previewCard.find('[data-testid="cover-frame-preview-title"]').text()
    ).toBe('No Cover Frame');
    expect(
      previewCard.find('[data-testid="cover-frame-preview-hint"]').text()
    ).toBe('Capture a frame below to start');
    expect(
      previewCard.find('[data-testid="cover-frame-preview-chips"]').exists()
    ).toBe(false);
    expect(wrapper.text()).not.toContain('No frame captured');
    const xRangeEl = wrapper.find('#cover-xoffset-range').element;
    const xInputEl = wrapper.find('#cover-xoffset-input').element;
    if (
      !(xRangeEl instanceof HTMLInputElement) ||
      !(xInputEl instanceof HTMLInputElement)
    ) {
      throw new Error('Expected HTMLInputElement');
    }
    expect(xRangeEl.disabled).toBe(true);
    expect(xInputEl.disabled).toBe(true);
    expect(wrapper.find('[data-testid="cover-reset-btn"]').exists()).toBe(
      false
    );
  });

  it('controls Backdrop Dimming (0-80%), Blur (0-20px), Reset Backdrop button with emerald inspector pills', async () => {
    const state = useClipperState();
    const wrapper = mount(CoverEditor, { global: globalMountOptions });

    const backdropSection = wrapper.find(
      '[data-testid="cover-backdrop-section"]'
    );
    expect(backdropSection.exists()).toBe(true);
    expect(backdropSection.html()).toContain('text-emerald-300');
    expect(
      wrapper.find('[data-testid="cover-backdrop-reset-btn"]').exists()
    ).toBe(false);

    const dimSlider = wrapper.find('[data-testid="cover-dim-range"]');
    const blurSlider = wrapper.find('[data-testid="cover-blur-range"]');
    expect(dimSlider.attributes('min')).toBe('0');
    expect(dimSlider.attributes('max')).toBe('80');
    expect(blurSlider.attributes('min')).toBe('0');
    expect(blurSlider.attributes('max')).toBe('20');

    await dimSlider.setValue('45');
    await blurSlider.setValue('12');

    expect(state.coverBackgroundDim.value).toBe(45);
    expect(state.coverBackgroundBlur.value).toBe(12);
    expect(backdropSection.text()).toContain('45%');
    expect(backdropSection.text()).toContain('12px');

    const resetBtn = wrapper.find('[data-testid="cover-backdrop-reset-btn"]');
    expect(resetBtn.exists()).toBe(true);
    await resetBtn.trigger('click');
    expect(state.coverBackgroundDim.value).toBe(0);
    expect(state.coverBackgroundBlur.value).toBe(0);
  });

  it('renders Text-Track-like unwrapped cards, boxed Text|Style|Box|Layout tabs, compact overlay switcher, shared sub-tab, and full style parity without Quick Style Presets', async () => {
    const state = useClipperState();
    const duplicateSpy = vi.spyOn(state, 'duplicateCoverText');
    const centerSpy = vi.spyOn(state, 'centerCoverText');

    const wrapper = mount(CoverEditor, { global: globalMountOptions });

    // Top-level keyboard navigation from Cover -> Styling
    const mainCoverTab = wrapper.find('#cover-main-tab-cover');
    const mainStylingTab = wrapper.find('#cover-main-tab-styling');
    await mainCoverTab.trigger('keydown', { key: 'ArrowRight' });
    await nextTick();
    expect(mainStylingTab.attributes('aria-selected')).toBe('true');

    // Emerald empty overlays CTA
    const addFirstBtn = wrapper.find('[data-testid="cover-add-first-btn"]');
    expect(addFirstBtn.classes()).toContain('border-emerald-400/40');
    expect(addFirstBtn.classes()).toContain('text-emerald-300');
    await addFirstBtn.trigger('click');
    await nextTick();
    expect(state.coverTextOverlays.value.length).toBe(1);
    expect(mainStylingTab.text()).toContain('(1)');

    const overlay1Id = state.coverTextOverlays.value[0]!.id;
    state.coverTextOverlays.value[0]!.text = 'hello cover';
    state.coverTextOverlays.value[0]!.x = 540;
    state.coverTextOverlays.value[0]!.y = 960;
    await nextTick();

    // Redundant Text Overlays / Text 1 wrapper heading and Quick Style Presets must be gone
    expect(wrapper.text()).not.toContain('Text Overlays');
    expect(wrapper.text()).not.toContain('Quick Style Presets');
    expect(wrapper.find('[data-testid="cover-quick-presets"]').exists()).toBe(
      false
    );

    // Pinned Styling chrome holds overlay switcher + Add + Duplicate/Delete + 4-tab bar outside scroll area
    const stylingPanel = wrapper.find('#cover-main-panel-styling');
    const pinnedHeader = stylingPanel.find(
      '[data-testid="cover-styling-pinned-header"]'
    );
    const scrollArea = stylingPanel.find('.cover-editor-scroll');
    expect(pinnedHeader.exists()).toBe(true);
    expect(scrollArea.exists()).toBe(true);
    expect(
      pinnedHeader.find('[data-testid="cover-overlay-switcher"]').exists()
    ).toBe(true);
    expect(
      pinnedHeader.find('[data-testid="cover-overlay-tabs"]').exists()
    ).toBe(true);
    expect(
      scrollArea.find('[data-testid="cover-overlay-switcher"]').exists()
    ).toBe(false);
    expect(scrollArea.find('[data-testid="cover-overlay-tabs"]').exists()).toBe(
      false
    );

    const switcher = wrapper.find('[data-testid="cover-overlay-switcher"]');
    expect(switcher.exists()).toBe(true);
    const singleLabel = switcher.find(
      '[data-testid="cover-overlay-single-label"]'
    );
    expect(singleLabel.exists()).toBe(true);
    expect(singleLabel.text()).toContain('#1');
    expect(singleLabel.text()).toContain('hello cover');
    expect(
      switcher.find('[data-testid="cover-overlay-selector-trigger"]').exists()
    ).toBe(false);
    expect(switcher.find('[data-testid="cover-overlay-count"]').exists()).toBe(
      false
    );

    const dupBtn = switcher.find('[data-testid="cover-duplicate-overlay-btn"]');
    const delBtn = switcher.find('[data-testid="cover-delete-overlay-btn"]');
    expect(dupBtn.attributes('aria-label')).toBe('Duplicate Text Overlay');
    expect(dupBtn.attributes('title')).toBe('Duplicate Text Overlay');
    expect(dupBtn.text().trim()).toBe('');
    expect(delBtn.attributes('aria-label')).toBe('Delete Text Overlay');
    expect(delBtn.attributes('title')).toBe('Delete Text Overlay');
    expect(delBtn.text().trim()).toBe('');

    // Boxed 4-tab bar (Text | Style | Box | Layout)
    const subTabList = wrapper.find('[data-testid="cover-overlay-tabs"]');
    expect(subTabList.classes()).toContain('grid-cols-4');
    expect(subTabList.classes()).toContain('bg-black/30');
    expect(subTabList.classes()).toContain('border');
    expect(subTabList.classes()).not.toContain('border-b');

    const textTab = wrapper.find('#cover-tab-text');
    expect(textTab.text().trim()).toBe('Text');
    expect(textTab.attributes('aria-selected')).toBe('true');
    expect(textTab.classes()).toContain('border-emerald-400/50');
    expect(wrapper.find('[data-testid="cover-content-section"]').exists()).toBe(
      true
    );

    // Keyboard ArrowRight from Text -> Style
    await textTab.trigger('keydown', { key: 'ArrowRight' });
    await nextTick();
    const styleTab = wrapper.find('#cover-tab-style');
    expect(styleTab.text().trim()).toBe('Style');
    expect(styleTab.attributes('aria-selected')).toBe('true');

    // Style tab renders 4 independent cards and zero Quick Style Presets
    expect(wrapper.find('[data-testid="cover-quick-presets"]').exists()).toBe(
      false
    );
    expect(
      wrapper.find('[data-testid="cover-typography-section"]').exists()
    ).toBe(true);
    expect(wrapper.find('[data-testid="cover-color-section"]').exists()).toBe(
      true
    );
    expect(wrapper.find('[data-testid="cover-outline-section"]').exists()).toBe(
      true
    );
    expect(wrapper.find('[data-testid="cover-shadow-section"]').exists()).toBe(
      true
    );

    // Line Height, Letter Spacing, and Fill Opacity bind cleanly
    await wrapper.find('#cover-overlay-line-height').setValue('1.65');
    await wrapper.find('#cover-overlay-letter-spacing').setValue('8');
    await wrapper.find('#cover-overlay-opacity').setValue('0.45');
    expect(state.coverTextOverlays.value[0]?.lineHeight).toBe(1.65);
    expect(state.coverTextOverlays.value[0]?.letterSpacing).toBe(8);
    expect(state.coverTextOverlays.value[0]?.opacity).toBe(0.45);

    // Outline width supports 0..30px
    expect(wrapper.find('#cover-overlay-stroke-width').attributes('max')).toBe(
      '30'
    );

    // Shadow defaults ON -> toggle OFF writes shadowBlur: 0 -> toggle ON restores defaults
    const shadowToggle = wrapper.find('[data-testid="cover-shadow-toggle"]');
    expect(shadowToggle.text().trim()).toBe('ON');
    expect(wrapper.find('#cover-overlay-shadow-blur').exists()).toBe(true);
    expect(wrapper.find('#cover-overlay-shadow-offset-x').exists()).toBe(true);
    expect(wrapper.find('#cover-overlay-shadow-offset-y').exists()).toBe(true);

    await wrapper.find('#cover-overlay-shadow-blur').setValue('22');
    await wrapper.find('#cover-overlay-shadow-opacity').setValue('0.85');
    await wrapper.find('#cover-overlay-shadow-offset-x').setValue('-3');
    await wrapper.find('#cover-overlay-shadow-offset-y').setValue('7');
    expect(state.coverTextOverlays.value[0]?.shadowBlur).toBe(22);
    expect(state.coverTextOverlays.value[0]?.shadowOpacity).toBe(0.85);
    expect(state.coverTextOverlays.value[0]?.shadowOffsetX).toBe(-3);
    expect(state.coverTextOverlays.value[0]?.shadowOffsetY).toBe(7);

    await shadowToggle.trigger('click');
    await nextTick();
    expect(shadowToggle.text().trim()).toBe('OFF');
    expect(state.coverTextOverlays.value[0]?.shadowBlur).toBe(0);
    expect(wrapper.find('#cover-overlay-shadow-blur').exists()).toBe(false);

    await shadowToggle.trigger('click');
    await nextTick();
    expect(shadowToggle.text().trim()).toBe('ON');
    expect(state.coverTextOverlays.value[0]?.shadowBlur).toBe(15);

    // Duplicate overlay while on Style tab -> stays on Style tab and unlocks interactive dropdown selector
    await dupBtn.trigger('click');
    await nextTick();
    expect(duplicateSpy).toHaveBeenCalledWith(overlay1Id);
    expect(state.coverTextOverlays.value.length).toBe(2);
    expect(wrapper.find('#cover-tab-style').attributes('aria-selected')).toBe(
      'true'
    );
    const selectorTrigger = switcher.find(
      '[data-testid="cover-overlay-selector-trigger"]'
    );
    expect(selectorTrigger.exists()).toBe(true);
    expect(
      switcher.find('[data-testid="cover-overlay-single-label"]').exists()
    ).toBe(false);
    expect(
      selectorTrigger.find('[data-testid="cover-overlay-count"]').text()
    ).toBe('2/2');

    const dupId = state.coverTextOverlays.value[1]!.id;

    // Jump to Layout via End key
    await wrapper.find('#cover-tab-style').trigger('keydown', { key: 'End' });
    await nextTick();
    const layoutTab = wrapper.find('#cover-tab-layout');
    expect(layoutTab.text().trim()).toBe('Layout');
    expect(layoutTab.attributes('aria-selected')).toBe('true');

    // Layout has Text Alignment, Rotation, Canvas Position (no Blank Zone Snap)
    expect(
      wrapper.find('[data-testid="cover-alignment-section"]').exists()
    ).toBe(true);
    expect(
      wrapper.find('[data-testid="cover-rotation-section"]').exists()
    ).toBe(true);
    expect(
      wrapper.find('[data-testid="cover-position-section"]').exists()
    ).toBe(true);
    expect(wrapper.text()).not.toContain('Blank Zone Snap');

    await wrapper.find('[data-testid="cover-align-left"]').trigger('click');
    expect(state.coverTextOverlays.value[1]?.align).toBe('left');

    const centerOverlayBtn = wrapper.find(
      '[data-testid="cover-center-overlay-btn"]'
    );
    await centerOverlayBtn.trigger('click');
    expect(centerSpy).toHaveBeenCalledWith(dupId);

    // Open dropdown selector to switch back to #1 -> closes listbox and keeps sub-tab on Layout
    await selectorTrigger.trigger('click');
    await nextTick();
    const listbox = wrapper.find('[data-testid="cover-overlay-listbox"]');
    expect(listbox.exists()).toBe(true);
    const overlayOptions = listbox.findAll(
      '[data-testid="cover-overlay-option"]'
    );
    expect(overlayOptions).toHaveLength(2);
    await overlayOptions[0]!.trigger('click');
    await nextTick();
    expect(wrapper.find('[data-testid="cover-overlay-listbox"]').exists()).toBe(
      false
    );
    expect(state.activeCoverTextId.value).toBe(overlay1Id);
    expect(wrapper.find('#cover-tab-layout').attributes('aria-selected')).toBe(
      'true'
    );

    // Delete #1 removes overlay and returns to quiet single-overlay label
    await delBtn.trigger('click');
    await nextTick();
    expect(state.coverTextOverlays.value.length).toBe(1);
    expect(state.coverTextOverlays.value[0]?.id).toBe(dupId);
    expect(
      switcher.find('[data-testid="cover-overlay-single-label"]').exists()
    ).toBe(true);
    expect(
      switcher.find('[data-testid="cover-overlay-selector-trigger"]').exists()
    ).toBe(false);

    // ArrowLeft on main Styling tab returns to Cover tab
    await mainStylingTab.trigger('keydown', { key: 'ArrowLeft' });
    await nextTick();
    expect(mainCoverTab.attributes('aria-selected')).toBe('true');
  });

  it('scopes Default Cover Style footer to Styling tab with emerald Save as Default Style CTA', async () => {
    const state = useClipperState();
    state.coverTextOverlays.value = [
      {
        id: 'ov-a',
        text: 'FIRST',
        fontFamily: 'Montserrat',
        fontSize: 80,
        fontWeight: 900,
        color: '#ffffff',
        x: 100,
        y: 200
      },
      {
        id: 'ov-b',
        text: 'SECOND',
        fontFamily: 'Outfit',
        fontSize: 100,
        fontWeight: 700,
        color: '#ffd700',
        x: 120,
        y: 500
      }
    ];
    state.activeCoverTextId.value = 'ov-b';
    const saveDefaultSpy = vi
      .spyOn(state, 'saveDefaultCoverStyle')
      .mockResolvedValue();
    const applyDefaultSpy = vi
      .spyOn(state, 'applyDefaultCoverStyle')
      .mockImplementation(() => {});

    const wrapper = mount(CoverEditor, { global: globalMountOptions });

    expect(
      wrapper.find('[data-testid="cover-default-style-footer"]').exists()
    ).toBe(false);

    await wrapper.find('#cover-main-tab-styling').trigger('click');
    await nextTick();

    const footer = wrapper.find('[data-testid="cover-default-style-footer"]');
    expect(footer.exists()).toBe(true);
    expect(
      wrapper.find('[data-testid="cover-apply-default-btn"]').exists()
    ).toBe(false);

    const saveDefaultBtn = wrapper.find(
      '[data-testid="cover-save-default-btn"]'
    );
    expect(saveDefaultBtn.classes()).toContain('border-emerald-400/40');
    expect(saveDefaultBtn.classes()).toContain('text-emerald-300');
    await saveDefaultBtn.trigger('click');
    expect(saveDefaultSpy).toHaveBeenCalledWith('ov-b');

    state.defaultCoverStyle.value = { color: '#ffd700' };
    await nextTick();

    const applyBtn = wrapper.find('[data-testid="cover-apply-default-btn"]');
    expect(applyBtn.exists()).toBe(true);
    await applyBtn.trigger('click');
    expect(applyDefaultSpy).toHaveBeenCalledWith('ov-b');
  });

  it('resets coverEditMode and isPickingCoverFrame when CoverEditor unmounts', async () => {
    const state = useClipperState();
    const wrapper = mount(CoverEditor, { global: globalMountOptions });
    expect(state.coverEditMode.value).toBe(true);

    state.isPickingCoverFrame.value = true;
    wrapper.unmount();
    await nextTick();

    expect(state.coverEditMode.value).toBe(false);
    expect(state.isPickingCoverFrame.value).toBe(false);
  });

  it('exercises Capitalization, Font Family Fixed Weight, Outline toggle, Box step 0.05 & padding, and Rotation Reset', async () => {
    const state = useClipperState();
    state.coverTextOverlays.value = [
      {
        id: 'ov-1',
        text: 'hello world',
        fontFamily: 'Montserrat',
        fontSize: 80,
        fontWeight: 900,
        color: '#ffffff',
        strokeColor: '#000000',
        strokeWidth: 4,
        showStroke: true,
        textTransform: 'none',
        rotation: 0,
        showBackground: false,
        backgroundColor: '#000000',
        backgroundOpacity: 0.7,
        backgroundPadding: 20,
        x: 100,
        y: 200
      },
      {
        id: 'ov-2',
        text: 'second',
        fontFamily: 'Outfit',
        fontSize: 90,
        fontWeight: 700,
        color: '#ffd700',
        x: 200,
        y: 400
      }
    ];
    state.activeCoverTextId.value = 'ov-1';

    const wrapper = mount(CoverEditor, { global: globalMountOptions });

    await wrapper.find('#cover-main-tab-styling').trigger('click');
    await nextTick();

    await wrapper
      .find('[data-testid="cover-overlay-selector-trigger"]')
      .trigger('click');
    await nextTick();
    const ov2Opt = wrapper
      .findAll('[data-testid="cover-overlay-option"]')
      .find(b => b.text().includes('#2'));
    expect(ov2Opt).toBeDefined();
    await ov2Opt!.trigger('click');
    await nextTick();
    expect(state.activeCoverTextId.value).toBe('ov-2');

    await wrapper
      .find('[data-testid="cover-overlay-selector-trigger"]')
      .trigger('click');
    await nextTick();
    const ov1Opt = wrapper
      .findAll('[data-testid="cover-overlay-option"]')
      .find(b => b.text().includes('#1'));
    expect(ov1Opt).toBeDefined();
    await ov1Opt!.trigger('click');
    await nextTick();
    expect(state.activeCoverTextId.value).toBe('ov-1');
    const upperBtn = wrapper.find('button[aria-label="AA (Uppercase)"]');
    await upperBtn.trigger('click');
    expect(state.coverTextOverlays.value[0]?.text).toBe('HELLO WORLD');

    await wrapper.find('#cover-tab-style').trigger('click');
    await nextTick();
    await wrapper.find('#cover-overlay-font').setValue('Bebas Neue');
    await nextTick();
    expect(wrapper.text()).toContain('Fixed Weight');

    const outlineToggle = wrapper.find('[data-testid="cover-outline-toggle"]');
    expect(outlineToggle.text().trim()).toBe('ON');
    await outlineToggle.trigger('click');
    expect(outlineToggle.text().trim()).toBe('OFF');
    expect(wrapper.find('#cover-overlay-stroke-width').exists()).toBe(false);

    await wrapper.find('#cover-tab-box').trigger('click');
    await nextTick();
    const boxToggle = wrapper.find('[data-testid="cover-box-toggle"]');
    expect(boxToggle.text().trim()).toBe('OFF');
    await boxToggle.trigger('click');
    expect(boxToggle.text().trim()).toBe('ON');
    expect(wrapper.find('#cover-overlay-box-opacity').attributes('step')).toBe(
      '0.05'
    );
    await wrapper.find('#cover-overlay-box-padding').setValue('42');
    expect(state.coverTextOverlays.value[0]?.backgroundPadding).toBe(42);

    await wrapper.find('#cover-tab-layout').trigger('click');
    await nextTick();
    await wrapper.find('#cover-overlay-rotation').setValue('15');
    expect(state.coverTextOverlays.value[0]?.rotation).toBe(15);
    await wrapper.find('button[aria-label="Reset rotation"]').trigger('click');
    expect(state.coverTextOverlays.value[0]?.rotation).toBe(0);
  });

  it('treats legacy overlay missing shadowBlur as Shadow ON without snapping blur slider', async () => {
    const state = useClipperState();
    state.coverTextOverlays.value = [
      {
        id: 'ov-legacy',
        text: 'LEGACY',
        fontFamily: 'Montserrat',
        fontSize: 100,
        fontWeight: 900,
        color: '#ffffff',
        x: 540,
        y: 960
      }
    ];
    state.activeCoverTextId.value = 'ov-legacy';

    const wrapper = mount(CoverEditor, { global: globalMountOptions });
    await wrapper.find('#cover-main-tab-styling').trigger('click');
    await nextTick();
    await wrapper.find('#cover-tab-style').trigger('click');
    await nextTick();

    const shadowToggle = wrapper.find('[data-testid="cover-shadow-toggle"]');
    expect(shadowToggle.text().trim()).toBe('ON');
    const blurInput = wrapper.find('#cover-overlay-shadow-blur').element;
    if (!(blurInput instanceof HTMLInputElement)) {
      throw new Error('Expected HTMLInputElement');
    }
    expect(blurInput.value).toBe('15');
  });

  it('renders 5+ overlays in a full-width max-h-60 scrollable vertical listbox with collapsed previews and Empty text fallback', async () => {
    const state = useClipperState();
    state.coverTextOverlays.value = [
      makeOverlay('ov-1', { text: 'WATCH THIS BEFORE 2026', y: 300 }),
      makeOverlay('ov-2', {
        text: 'LINE ONE\nLINE TWO',
        fontSize: 90,
        fontWeight: 800,
        color: '#34d399'
      }),
      makeOverlay('ov-3', {
        text: '   ',
        fontSize: 80,
        fontWeight: 700,
        color: '#ffd700',
        y: 700
      }),
      makeOverlay('ov-4', {
        text: 'PART FOUR HIGHLIGHTS',
        fontSize: 80,
        fontWeight: 700,
        color: '#38bdf8',
        y: 900
      }),
      makeOverlay('ov-5', {
        text: 'SUBSCRIBE FOR MORE',
        fontSize: 80,
        fontWeight: 700,
        color: '#f472b6',
        y: 1100
      })
    ];
    state.activeCoverTextId.value = 'ov-2';

    const wrapper = mount(CoverEditor, { global: globalMountOptions });
    await wrapper.find('#cover-main-tab-styling').trigger('click');
    await nextTick();

    const trigger = wrapper.find(
      '[data-testid="cover-overlay-selector-trigger"]'
    );
    expect(trigger.exists()).toBe(true);
    expect(trigger.text()).toContain('#2');
    expect(trigger.text()).toContain('LINE ONE LINE TWO');
    expect(trigger.find('[data-testid="cover-overlay-count"]').text()).toBe(
      '2/5'
    );

    await trigger.trigger('click');
    await nextTick();

    const listbox = wrapper.find('[data-testid="cover-overlay-listbox"]');
    expect(listbox.exists()).toBe(true);
    expect(listbox.attributes('role')).toBe('listbox');
    expect(listbox.classes()).toContain('left-0');
    expect(listbox.classes()).toContain('right-0');
    expect(listbox.find('.max-h-60.custom-scrollbar').exists()).toBe(true);

    const options = listbox.findAll('[data-testid="cover-overlay-option"]');
    expect(options).toHaveLength(5);
    expect(options[0]!.text()).toContain('WATCH THIS BEFORE 2026');
    expect(options[1]!.attributes('aria-selected')).toBe('true');
    expect(options[1]!.classes()).toContain('bg-emerald-500/15');
    expect(options[1]!.text()).toContain('LINE ONE LINE TWO');
    expect(options[2]!.text()).toContain('Empty text');

    await options[4]!.trigger('click');
    await nextTick();

    expect(state.activeCoverTextId.value).toBe('ov-5');
    expect(wrapper.find('[data-testid="cover-overlay-listbox"]').exists()).toBe(
      false
    );
    expect(trigger.find('[data-testid="cover-overlay-count"]').text()).toBe(
      '5/5'
    );
    expect(trigger.text()).toContain('SUBSCRIBE FOR MORE');
  });

  it('renders single-overlay indicator as a quiet non-interactive div without tabindex', async () => {
    const state = useClipperState();
    state.coverTextOverlays.value = [
      makeOverlay('ov-only', { text: 'SOLO HEADING' })
    ];
    state.activeCoverTextId.value = 'ov-only';

    const wrapper = mount(CoverEditor, { global: globalMountOptions });
    await wrapper.find('#cover-main-tab-styling').trigger('click');
    await nextTick();

    const singleLabel = wrapper.find(
      '[data-testid="cover-overlay-single-label"]'
    );
    expect(singleLabel.exists()).toBe(true);
    expect(singleLabel.element.tagName).toBe('DIV');
    expect(singleLabel.attributes('tabindex')).toBeUndefined();
    expect(singleLabel.text()).toContain('#1');
    expect(singleLabel.text()).toContain('SOLO HEADING');
  });

  it('keeps active main tab on Cover when activeCoverTextId changes from canvas selection', async () => {
    const state = useClipperState();
    state.coverTextOverlays.value = [
      makeOverlay('ov-1', { text: 'ONE' }),
      makeOverlay('ov-2', { text: 'TWO' })
    ];
    state.activeCoverTextId.value = 'ov-1';

    const wrapper = mount(CoverEditor, { global: globalMountOptions });
    expect(
      wrapper.find('#cover-main-tab-cover').attributes('aria-selected')
    ).toBe('true');

    state.activeCoverTextId.value = 'ov-2';
    await nextTick();

    expect(
      wrapper.find('#cover-main-tab-cover').attributes('aria-selected')
    ).toBe('true');
    expect(
      wrapper.find('#cover-main-tab-styling').attributes('aria-selected')
    ).toBe('false');
  });

  it('supports keyboard navigation, Space selection, Escape, and Tab dismissal in the overlay listbox', async () => {
    const state = useClipperState();
    state.coverTextOverlays.value = [
      makeOverlay('ov-1', { text: 'FIRST HOOK', y: 300 }),
      makeOverlay('ov-2', { text: 'SECOND HOOK', color: '#34d399', y: 600 }),
      makeOverlay('ov-3', { text: 'THIRD HOOK', color: '#ffd700', y: 900 })
    ];
    state.activeCoverTextId.value = 'ov-1';

    const wrapper = mount(CoverEditor, {
      attachTo: document.body,
      global: globalMountOptions
    });
    await wrapper.find('#cover-main-tab-styling').trigger('click');
    await nextTick();

    const trigger = wrapper.find(
      '[data-testid="cover-overlay-selector-trigger"]'
    );
    if (!(trigger.element instanceof HTMLButtonElement)) {
      throw new Error('Expected HTMLButtonElement for selector trigger');
    }

    // ArrowDown opens listbox and focuses active option
    trigger.element.focus();
    await trigger.trigger('keydown', { key: 'ArrowDown' });
    await nextTick();

    const listbox = wrapper.find('[data-testid="cover-overlay-listbox"]');
    const getOptions = () =>
      wrapper.findAll('[data-testid="cover-overlay-option"]');
    expect(trigger.attributes('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(getOptions()[0]!.element);

    // ArrowDown -> End -> Home -> ArrowUp wrap -> Space selects ov-3 & restores trigger focus
    await listbox.trigger('keydown', { key: 'ArrowDown' });
    await nextTick();
    expect(document.activeElement).toBe(getOptions()[1]!.element);

    await listbox.trigger('keydown', { key: 'End' });
    await nextTick();
    expect(document.activeElement).toBe(getOptions()[2]!.element);

    await listbox.trigger('keydown', { key: 'Home' });
    await nextTick();
    expect(document.activeElement).toBe(getOptions()[0]!.element);

    await listbox.trigger('keydown', { key: 'ArrowUp' });
    await nextTick();
    expect(document.activeElement).toBe(getOptions()[2]!.element);

    await listbox.trigger('keydown', { key: ' ' });
    await nextTick();
    expect(state.activeCoverTextId.value).toBe('ov-3');
    expect(wrapper.find('[data-testid="cover-overlay-listbox"]').exists()).toBe(
      false
    );
    expect(document.activeElement).toBe(trigger.element);

    // ArrowUp reopens listbox; ArrowUp -> Enter selects ov-2
    await trigger.trigger('keydown', { key: 'ArrowUp' });
    await nextTick();
    await wrapper
      .find('[data-testid="cover-overlay-listbox"]')
      .trigger('keydown', { key: 'ArrowUp' });
    await nextTick();
    await wrapper
      .find('[data-testid="cover-overlay-listbox"]')
      .trigger('keydown', { key: 'Enter' });
    await nextTick();
    expect(state.activeCoverTextId.value).toBe('ov-2');
    expect(wrapper.find('[data-testid="cover-overlay-listbox"]').exists()).toBe(
      false
    );

    // ArrowUp reopens listbox; Escape inside listbox restores trigger focus
    await trigger.trigger('keydown', { key: 'ArrowUp' });
    await nextTick();
    await wrapper
      .find('[data-testid="cover-overlay-listbox"]')
      .trigger('keydown', { key: 'Escape' });
    await nextTick();
    expect(wrapper.find('[data-testid="cover-overlay-listbox"]').exists()).toBe(
      false
    );
    expect(document.activeElement).toBe(trigger.element);

    // Clicking trigger then pressing Tab or Escape on trigger closes listbox
    await trigger.trigger('click');
    await nextTick();
    expect(wrapper.find('[data-testid="cover-overlay-listbox"]').exists()).toBe(
      true
    );
    await trigger.trigger('keydown', { key: 'Tab' });
    await nextTick();
    expect(wrapper.find('[data-testid="cover-overlay-listbox"]').exists()).toBe(
      false
    );

    await trigger.trigger('click');
    await nextTick();
    await trigger.trigger('keydown', { key: 'Escape' });
    await nextTick();
    expect(wrapper.find('[data-testid="cover-overlay-listbox"]').exists()).toBe(
      false
    );
  });

  it('auto-closes overlay listbox on outside click, Add, Duplicate, Delete, sub-tab change, main tab change, and cover disable', async () => {
    const state = useClipperState();
    state.coverTextOverlays.value = [
      makeOverlay('ov-1', { text: 'FIRST HOOK' }),
      makeOverlay('ov-2', { text: 'SECOND HOOK' }),
      makeOverlay('ov-3', { text: 'THIRD HOOK' })
    ];
    state.activeCoverTextId.value = 'ov-1';

    const wrapper = mount(CoverEditor, {
      attachTo: document.body,
      global: globalMountOptions
    });
    await wrapper.find('#cover-main-tab-styling').trigger('click');
    await nextTick();

    const trigger = () =>
      wrapper.find('[data-testid="cover-overlay-selector-trigger"]');

    // Outside click
    await trigger().trigger('click');
    await nextTick();
    const outsidePointerDown =
      typeof PointerEvent !== 'undefined'
        ? new PointerEvent('pointerdown', { bubbles: true })
        : new Event('pointerdown', { bubbles: true });
    document.body.dispatchEvent(outsidePointerDown);
    await nextTick();
    expect(wrapper.find('[data-testid="cover-overlay-listbox"]').exists()).toBe(
      false
    );

    // Add
    await trigger().trigger('click');
    await nextTick();
    await wrapper.find('[data-testid="cover-add-text-btn"]').trigger('click');
    await nextTick();
    expect(wrapper.find('[data-testid="cover-overlay-listbox"]').exists()).toBe(
      false
    );
    expect(state.coverTextOverlays.value).toHaveLength(4);

    // Duplicate
    await trigger().trigger('click');
    await nextTick();
    await wrapper
      .find('[data-testid="cover-duplicate-overlay-btn"]')
      .trigger('click');
    await nextTick();
    expect(wrapper.find('[data-testid="cover-overlay-listbox"]').exists()).toBe(
      false
    );
    expect(state.coverTextOverlays.value).toHaveLength(5);

    // Delete
    await trigger().trigger('click');
    await nextTick();
    await wrapper
      .find('[data-testid="cover-delete-overlay-btn"]')
      .trigger('click');
    await nextTick();
    expect(wrapper.find('[data-testid="cover-overlay-listbox"]').exists()).toBe(
      false
    );
    expect(state.coverTextOverlays.value).toHaveLength(4);

    // Sub-tab switch (Text -> Style)
    await trigger().trigger('click');
    await nextTick();
    await wrapper.find('#cover-tab-style').trigger('click');
    await nextTick();
    expect(wrapper.find('[data-testid="cover-overlay-listbox"]').exists()).toBe(
      false
    );

    // Main tab switch (Styling -> Cover -> Styling)
    await trigger().trigger('click');
    await nextTick();
    await wrapper.find('#cover-main-tab-cover').trigger('click');
    await nextTick();
    await wrapper.find('#cover-main-tab-styling').trigger('click');
    await nextTick();
    expect(wrapper.find('[data-testid="cover-overlay-listbox"]').exists()).toBe(
      false
    );

    // Cover disabled -> re-enabled
    await trigger().trigger('click');
    await nextTick();
    state.coverEnabled.value = false;
    await nextTick();
    state.coverEnabled.value = true;
    await nextTick();
    expect(wrapper.find('[data-testid="cover-overlay-listbox"]').exists()).toBe(
      false
    );
  });

  it('syncs live preview objectPosition, proportional blur, dimming overlay, conditional chips, excludes overlays, and scopes card to Cover tab', async () => {
    const state = useClipperState();
    state.coverXOffset.value = 50;
    state.coverBackgroundDim.value = 0;
    state.coverBackgroundBlur.value = 0;

    const wrapper = mount(CoverEditor, { global: globalMountOptions });

    const getPreviewImg = () => {
      const el = wrapper.find(
        '[data-testid="cover-frame-preview-image"]'
      ).element;
      if (!(el instanceof HTMLImageElement)) {
        throw new Error('Expected HTMLImageElement for preview image');
      }
      return el;
    };

    // Default neutral state: no filter/transform, no dim scrim, no adjustment chips
    const defaultImg = getPreviewImg();
    expect(defaultImg.style.objectPosition).toBe('50% center');
    expect(defaultImg.style.filter).toBe('');
    expect(defaultImg.style.transform).toBe('');
    expect(
      wrapper.find('[data-testid="cover-frame-preview-dim"]').exists()
    ).toBe(false);
    expect(
      wrapper.find('[data-testid="cover-frame-preview-chips"]').exists()
    ).toBe(false);

    // Adjusted Shift, Dimming, Blur
    state.coverXOffset.value = 72;
    state.coverBackgroundDim.value = 45;
    state.coverBackgroundBlur.value = 12;
    await nextTick();

    const adjustedImg = getPreviewImg();
    expect(adjustedImg.style.objectPosition).toBe('72% center');
    expect(adjustedImg.style.filter).toBe('blur(1.44px)');
    expect(adjustedImg.style.filter).not.toBe('blur(12px)');
    expect(adjustedImg.style.transform).toBe('scale(1.0864)');

    const dimOverlay = wrapper.find('[data-testid="cover-frame-preview-dim"]');
    expect(dimOverlay.exists()).toBe(true);
    expect(dimOverlay.attributes('style')).toContain('rgba(0, 0, 0, 0.45)');

    const chips = wrapper
      .findAll('[data-testid="cover-frame-preview-chip"]')
      .map(c => c.text().trim());
    expect(chips).toEqual(['Dim 45%', 'Blur 12px']);

    // Low blur floor (1px raw -> 0.5px miniature blur + 1.03 edge scale)
    state.coverBackgroundBlur.value = 1;
    await nextTick();
    const lowBlurImg = getPreviewImg();
    expect(lowBlurImg.style.filter).toBe('blur(0.5px)');
    expect(lowBlurImg.style.transform).toBe('scale(1.03)');

    // Text overlays never render inside miniature preview card
    state.coverTextOverlays.value = [
      makeOverlay('ov-1', { text: 'DO NOT SHOW IN MINI' })
    ];
    await nextTick();
    expect(
      wrapper.find('[data-testid="cover-frame-preview-card"]').text()
    ).not.toContain('DO NOT SHOW IN MINI');

    // Scoped strictly to Cover tab (hidden on Styling tab)
    await wrapper.find('#cover-main-tab-styling').trigger('click');
    await nextTick();
    expect(
      wrapper.find('[data-testid="cover-frame-preview-card"]').exists()
    ).toBe(false);
    expect(wrapper.find('img').exists()).toBe(false);
  });

  it('shows capturing loading state, keeps calm border in pick mode, and renders recoverable error state on image error', async () => {
    const state = useClipperState();
    const wrapper = mount(CoverEditor, { global: globalMountOptions });

    const previewFrame = wrapper.find(
      '[data-testid="cover-frame-preview-frame"]'
    );
    expect(previewFrame.attributes('aria-busy')).toBe('false');
    expect(previewFrame.classes()).toContain('rounded-none');
    expect(
      wrapper.find('[data-testid="cover-frame-preview-loading"]').exists()
    ).toBe(false);

    // Capturing state
    state.isCapturingCover.value = true;
    await nextTick();

    const loadingOverlay = wrapper.find(
      '[data-testid="cover-frame-preview-loading"]'
    );
    expect(loadingOverlay.exists()).toBe(true);
    expect(loadingOverlay.attributes('role')).toBe('status');
    expect(loadingOverlay.attributes('aria-label')).toBe(
      'Capturing cover frame'
    );
    expect(previewFrame.attributes('aria-busy')).toBe('true');

    const resetBtnEl = wrapper.find('[data-testid="cover-reset-btn"]').element;
    if (!(resetBtnEl instanceof HTMLButtonElement)) {
      throw new Error('Expected HTMLButtonElement for Reset button');
    }
    expect(resetBtnEl.disabled).toBe(true);

    // Pick mode keeps calm neutral frame border
    state.isCapturingCover.value = false;
    state.isPickingCoverFrame.value = true;
    await nextTick();

    expect(previewFrame.classes()).toContain('border-white/15');
    expect(previewFrame.classes()).not.toContain('border-emerald-400');

    // Broken image renders distinct error state without losing ability to recover
    await wrapper
      .find('[data-testid="cover-frame-preview-image"]')
      .trigger('error');
    await nextTick();

    expect(state.coverUrl.value).toBeNull();
    expect(
      wrapper.find('[data-testid="cover-frame-preview-error"]').text()
    ).toContain('Load Error');
    expect(previewFrame.classes()).toContain('border-red-400/35');
    expect(
      wrapper.find('[data-testid="cover-frame-preview-title"]').text()
    ).toBe('Frame Unavailable');
    const errorMsg = wrapper.find(
      '[data-testid="cover-frame-preview-error-message"]'
    );
    expect(errorMsg.attributes('role')).toBe('alert');
    expect(errorMsg.text()).toBe(
      'Could not load frame. Capture a new frame below.'
    );
    expect(wrapper.find('[data-testid="cover-reset-btn"]').exists()).toBe(
      false
    );

    // Capturing/setting a new frame clears error state and restores calm preview
    state.coverUrl.value = '/assets/clips/test-folder/test-clip/cover-2.jpg';
    await nextTick();

    expect(previewFrame.classes()).toContain('border-white/15');
    expect(
      wrapper.find('[data-testid="cover-frame-preview-error"]').exists()
    ).toBe(false);
    expect(
      wrapper.find('[data-testid="cover-frame-preview-image"]').exists()
    ).toBe(true);
    expect(
      wrapper.find('[data-testid="cover-frame-preview-title"]').text()
    ).toBe('Cover Frame');
  });

  it('syncs active tab bidirectionally with shared activeCoverPanelTab while preserving inner Styling sub-tab', async () => {
    const state = useClipperState();
    state.coverTextOverlays.value = [makeOverlay('ov-1', { text: 'HEADLINE' })];
    state.activeCoverTextId.value = 'ov-1';
    state.activeCoverPanelTab.value = 'cover';

    const wrapper = mount(CoverEditor, { global: globalMountOptions });

    const coverTab = wrapper.find('#cover-main-tab-cover');
    const stylingTab = wrapper.find('#cover-main-tab-styling');

    expect(coverTab.attributes('aria-selected')).toBe('true');
    expect(stylingTab.attributes('aria-selected')).toBe('false');
    expect(
      wrapper.find('[data-testid="cover-frame-preview-card"]').exists()
    ).toBe(true);

    // External state switch to styling updates UI
    state.activeCoverPanelTab.value = 'styling';
    await nextTick();
    expect(stylingTab.attributes('aria-selected')).toBe('true');
    expect(coverTab.attributes('aria-selected')).toBe('false');
    expect(
      wrapper.find('[data-testid="cover-styling-pinned-header"]').exists()
    ).toBe(true);

    // Switch inner sub-tab to Box
    await wrapper.find('#cover-tab-box').trigger('click');
    await nextTick();
    expect(wrapper.find('#cover-tab-box').attributes('aria-selected')).toBe(
      'true'
    );

    // External state switch to cover updates UI
    state.activeCoverPanelTab.value = 'cover';
    await nextTick();
    expect(coverTab.attributes('aria-selected')).toBe('true');

    // External switch back to styling preserves inner Box sub-tab
    state.activeCoverPanelTab.value = 'styling';
    await nextTick();
    expect(stylingTab.attributes('aria-selected')).toBe('true');
    expect(wrapper.find('#cover-tab-box').attributes('aria-selected')).toBe(
      'true'
    );

    // Clicking Cover tab updates shared activeCoverPanelTab
    await coverTab.trigger('click');
    expect(state.activeCoverPanelTab.value).toBe('cover');
  });

  it('closes the overlay selector listbox when tab or activeCoverTextId changes externally', async () => {
    const state = useClipperState();
    state.coverTextOverlays.value = [
      makeOverlay('ov-1', { text: 'FIRST LINE' }),
      makeOverlay('ov-2', { text: 'SECOND LINE' })
    ];
    state.activeCoverTextId.value = 'ov-1';
    state.activeCoverPanelTab.value = 'styling';

    const wrapper = mount(CoverEditor, { global: globalMountOptions });

    // Open overlay switcher popover
    await wrapper
      .find('[data-testid="cover-overlay-selector-trigger"]')
      .trigger('click');
    await nextTick();
    expect(wrapper.find('[data-testid="cover-overlay-listbox"]').exists()).toBe(
      true
    );

    // Switching back to cover tab externally closes the popover
    state.activeCoverPanelTab.value = 'cover';
    await nextTick();
    expect(wrapper.find('[data-testid="cover-overlay-listbox"]').exists()).toBe(
      false
    );

    // Reopen on styling tab, then simulate external canvas selection changing activeCoverTextId
    state.activeCoverPanelTab.value = 'styling';
    await nextTick();
    await wrapper
      .find('[data-testid="cover-overlay-selector-trigger"]')
      .trigger('click');
    await nextTick();
    expect(wrapper.find('[data-testid="cover-overlay-listbox"]').exists()).toBe(
      true
    );

    state.activeCoverTextId.value = 'ov-2';
    await nextTick();
    expect(wrapper.find('[data-testid="cover-overlay-listbox"]').exists()).toBe(
      false
    );
  });

  it('aligns scroll containers and styling footer to flush-right p-3 layout matching TimelinePropertiesInspector', async () => {
    const state = useClipperState();
    state.coverEnabled.value = true;
    state.coverTextOverlays.value = [makeOverlay('ov-1', { text: 'HEADLINE' })];
    state.activeCoverTextId.value = 'ov-1';
    state.activeCoverPanelTab.value = 'cover';

    const wrapper = mount(CoverEditor, { global: globalMountOptions });

    const coverScroll = wrapper.find(
      '#cover-main-panel-cover.cover-editor-scroll'
    );
    expect(coverScroll.exists()).toBe(true);
    expect(coverScroll.classes()).toContain('overflow-y-auto');
    expect(coverScroll.classes()).toContain('custom-scrollbar');
    expect(coverScroll.classes()).toContain('p-3');
    expect(coverScroll.classes()).not.toContain('pr-1');

    state.activeCoverPanelTab.value = 'styling';
    await nextTick();

    const stylingScroll = wrapper.find(
      '#cover-main-panel-styling .cover-editor-scroll'
    );
    expect(stylingScroll.exists()).toBe(true);
    expect(stylingScroll.classes()).toContain('overflow-y-auto');
    expect(stylingScroll.classes()).toContain('custom-scrollbar');
    expect(stylingScroll.classes()).toContain('p-3');
    expect(stylingScroll.classes()).not.toContain('pr-1');

    const footer = wrapper.find('[data-testid="cover-default-style-footer"]');
    expect(footer.exists()).toBe(true);
    expect(footer.classes()).toContain('p-3');

    state.coverEnabled.value = false;
    await nextTick();
    const disabledScroll = wrapper.find('.cover-editor-scroll');
    expect(disabledScroll.exists()).toBe(true);
    expect(disabledScroll.classes()).toContain('overflow-y-auto');
    expect(disabledScroll.classes()).toContain('custom-scrollbar');
    expect(disabledScroll.classes()).toContain('p-3');
    expect(disabledScroll.classes()).not.toContain('pr-1');
  });
});
