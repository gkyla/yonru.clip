// @vitest-environment nuxt
import { nextTick } from 'vue';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import SplitFramingOverlay from '../../app/components/editor/SplitFramingOverlay.vue';
import { useClipperState } from '../../app/composables/useClipperState';

enableAutoUnmount(afterEach);

describe('SplitFramingOverlay Component', () => {
  beforeEach(() => {
    const state = useClipperState();
    state.videoLayout.value = 'vertical';
    state.cropMode.value = 'face_tracking';
    state.cropMap.value = [
      { time: 0, x: 960, mode: 'single' },
      { time: 6, x: 960, mode: 'split', top_x: 400, bottom_x: 1480 }
    ];
    state.timelineTracks.value = [
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      { id: 'video', name: 'Main Video', type: 'video', items: [] }
    ];
    state.coverEnabled.value = false;
    state.coverDuration.value = 1.0;
    state.coverEditMode.value = false;
    state.isSwitchingClip.value = false;
    state.renderStatus.value = 'idle';
    state.outputUrl.value = null;
    state.isPlaying.value = false;
    state.currentTime.value = 7;

    state.splitZoomTop.value = 1.0;
    state.splitZoomBottom.value = 1.0;
    state.splitOffsetXTop.value = 0;
    state.splitOffsetYTop.value = 0;
    state.splitOffsetXBottom.value = 0;
    state.splitOffsetYBottom.value = 0;
    state.resetSplitFramingHudPosition();
    state.enterSplitFramingMode();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
  });

  function dispatchPointer(
    target: EventTarget,
    type: 'pointerdown' | 'pointermove' | 'pointerup',
    coords: { clientX?: number; clientY?: number; button?: number } = {}
  ) {
    const EventCtor =
      typeof PointerEvent !== 'undefined' ? PointerEvent : MouseEvent;
    target.dispatchEvent(
      new EventCtor(type, {
        bubbles: true,
        cancelable: true,
        clientX: coords.clientX ?? 0,
        clientY: coords.clientY ?? 0,
        button: coords.button ?? 0
      })
    );
  }

  function mountOverlay(isCurrentSplit = true) {
    return mount(SplitFramingOverlay, {
      attachTo: document.body,
      props: { isCurrentSplit },
      global: { stubs: { Icon: true } }
    });
  }

  it('renders viewfinder frames, corner speaker pills, zoom presets, and zero em dashes', () => {
    const wrapper = mountOverlay(true);

    expect(wrapper.find('[data-testid="split-framing-overlay"]').exists()).toBe(
      true
    );
    expect(
      wrapper.find('[data-testid="split-pane-pill-top"]').text()
    ).toContain('Top');
    expect(
      wrapper.find('[data-testid="split-pane-pill-bottom"]').text()
    ).toContain('Bottom');
    expect(wrapper.find('[data-testid="split-zoom-readout"]').text()).toBe(
      '1.00x'
    );
    expect(wrapper.find('[data-testid="zoom-preset-1.25"]').exists()).toBe(
      true
    );
    const zoomLabel = wrapper.find('label[for="split-framing-zoom-slider"]');
    expect(zoomLabel.exists()).toBe(true);
    expect(zoomLabel.classes()).not.toContain('sr-only');
    expect(wrapper.text()).not.toContain('—');
  });

  it('switches Both | Top | Bottom targets, preserves Mixed display, and syncs on zoom change', async () => {
    const state = useClipperState();
    const wrapper = mountOverlay(true);

    await wrapper.find('[data-testid="target-top-btn"]').trigger('click');
    await wrapper.find('[data-testid="zoom-preset-1.5"]').trigger('click');
    expect(state.splitZoomTop.value).toBe(1.5);
    expect(state.splitZoomBottom.value).toBe(1.0);

    // Clicking Both shows Mixed without changing uneven zooms
    await wrapper.find('[data-testid="target-both-btn"]').trigger('click');
    expect(wrapper.find('[data-testid="split-zoom-readout"]').text()).toBe(
      'Mixed'
    );
    expect(state.splitZoomTop.value).toBe(1.5);
    expect(state.splitZoomBottom.value).toBe(1.0);

    // Selecting a preset on Both syncs both halves
    await wrapper.find('[data-testid="zoom-preset-1.25"]').trigger('click');
    expect(state.splitZoomTop.value).toBe(1.25);
    expect(state.splitZoomBottom.value).toBe(1.25);
    expect(wrapper.find('[data-testid="split-zoom-readout"]').text()).toBe(
      '1.25x'
    );

    // Corner pane pill focuses Bottom
    await wrapper
      .find('[data-testid="split-pane-pill-bottom"]')
      .trigger('click');
    expect(state.splitFramingTarget.value).toBe('bottom');
  });

  it('toggles Fine-Tune panel, unlocks X at 1.0x, disables Y at 1.0x, and unlocks Y above 1.0x', async () => {
    const state = useClipperState();
    const wrapper = mountOverlay(true);

    await wrapper.find('[data-testid="target-top-btn"]').trigger('click');
    expect(wrapper.find('[data-testid="fine-tune-panel"]').exists()).toBe(
      false
    );

    await wrapper.find('[data-testid="fine-tune-toggle-btn"]').trigger('click');
    expect(wrapper.find('[data-testid="fine-tune-panel"]').exists()).toBe(true);

    // Horizontal + button works at 1.0x
    await wrapper.find('[data-testid="fine-tune-x-inc-top"]').trigger('click');
    expect(state.splitOffsetXTop.value).toBe(1);

    // Vertical slider/steppers are disabled at 1.0x
    const yIncBtn = wrapper.find('[data-testid="fine-tune-y-inc-top"]');
    expect(yIncBtn.attributes('disabled')).toBeDefined();

    // Zooming to 1.5x unlocks vertical stepper
    await wrapper.find('[data-testid="zoom-preset-1.5"]').trigger('click');
    await nextTick();
    expect(
      wrapper.find('[data-testid="fine-tune-y-inc-top"]').attributes('disabled')
    ).toBeUndefined();
    await wrapper.find('[data-testid="fine-tune-y-inc-top"]').trigger('click');
    expect(state.splitOffsetYTop.value).toBe(1);
  });

  it('shows inline Solo shot banner and jumps to split frame when scrubbing outside split windows', async () => {
    const state = useClipperState();
    state.currentTime.value = 1; // solo segment
    const wrapper = mountOverlay(false);

    expect(
      wrapper.find('[data-testid="split-framing-solo-banner"]').exists()
    ).toBe(true);
    expect(wrapper.find('[data-testid="split-pane-pill-top"]').exists()).toBe(
      false
    );

    await wrapper
      .find('[data-testid="hud-jump-to-split-btn"]')
      .trigger('click');
    expect(state.currentTime.value).toBeCloseTo(6.05, 2);
  });

  it('supports target Reset, Cancel snapshot revert, Done commit, and Escape / Arrow key shortcuts', async () => {
    const state = useClipperState();
    state.splitZoomTop.value = 1.25;
    state.splitZoomBottom.value = 1.5;
    state.splitOffsetXBottom.value = 10;
    state.enterSplitFramingMode();

    const wrapper = mountOverlay(true);

    // Arrow key nudging: 1% default, 5% with Shift on focused Top
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowUp', shiftKey: true })
    );
    await nextTick();
    expect(state.splitOffsetXTop.value).toBe(1);
    expect(state.splitOffsetYTop.value).toBe(-5);

    // Target Reset resets Top without touching Bottom
    await wrapper.find('[data-testid="hud-reset-btn"]').trigger('click');
    expect(state.splitZoomTop.value).toBe(1.0);
    expect(state.splitOffsetXTop.value).toBe(0);
    expect(state.splitZoomBottom.value).toBe(1.5);
    expect(state.splitOffsetXBottom.value).toBe(10);

    // Cancel reverts snapshot and exits
    await wrapper.find('[data-testid="hud-cancel-btn"]').trigger('click');
    expect(state.splitFramingMode.value).toBe(false);
    expect(state.splitZoomTop.value).toBe(1.25);
    wrapper.unmount();

    // Re-enter, verify Spacebar works while range slider has focus, then exit via Escape -> keeps edits
    state.enterSplitFramingMode();
    state.applySplitZoom(1.75);
    state.isPlaying.value = false;
    const wrapper2 = mountOverlay(true);
    const zoomSlider = wrapper2.find('[data-testid="split-zoom-slider"]');
    zoomSlider.element.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true })
    );
    expect(state.isPlaying.value).toBe(true);

    // Escape yields when a modal dialog is open
    const modalStub = document.createElement('div');
    modalStub.setAttribute('aria-modal', 'true');
    document.body.appendChild(modalStub);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await nextTick();
    expect(state.splitFramingMode.value).toBe(true);
    modalStub.remove();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await nextTick();
    expect(state.splitFramingMode.value).toBe(false);
    expect(state.splitZoomTop.value).toBe(1.75);
    wrapper2.unmount();
  });

  it('keeps HUD docked on click under drag threshold and renders Drag to move handle', () => {
    const state = useClipperState();
    const wrapper = mountOverlay(true);

    const handle = wrapper.find('[data-testid="split-framing-hud-handle"]');
    const hud = wrapper.find('[data-testid="split-framing-hud"]');
    expect(handle.exists()).toBe(true);
    expect(handle.text()).toContain('Drag to move');
    expect(wrapper.find('[data-testid="hud-dock-btn"]').exists()).toBe(false);
    expect(wrapper.element.contains(hud.element)).toBe(true);

    // Sub-threshold movement (< 3px) + mouse click keeps the HUD docked
    dispatchPointer(handle.element, 'pointerdown', {
      clientX: 200,
      clientY: 200
    });
    dispatchPointer(window, 'pointermove', { clientX: 201, clientY: 201 });
    dispatchPointer(window, 'pointerup', { clientX: 201, clientY: 201 });
    handle.element.dispatchEvent(new MouseEvent('click', { bubbles: true }));

    expect(state.splitFramingHudPosition.value).toBeNull();
    expect(wrapper.element.contains(hud.element)).toBe(true);
    expect(document.body.style.cursor).toBe('');
  });

  it('teleports HUD to body when dragged past threshold, clamps to viewport, and cleans up styles', async () => {
    const state = useClipperState();
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1280);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(720);

    const wrapper = mountOverlay(true);
    const hudEl = wrapper.find('[data-testid="split-framing-hud"]')
      .element as HTMLElement;
    vi.spyOn(hudEl, 'getBoundingClientRect').mockReturnValue({
      x: 400,
      y: 450,
      left: 400,
      top: 450,
      right: 720,
      bottom: 670,
      width: 320,
      height: 220,
      toJSON: () => ({})
    });

    const handleEl = wrapper.find('[data-testid="split-framing-hud-handle"]')
      .element as HTMLElement;

    dispatchPointer(handleEl, 'pointerdown', { clientX: 450, clientY: 460 });
    dispatchPointer(window, 'pointermove', { clientX: 520, clientY: 260 });
    await nextTick();

    // Dragging detaches HUD into document.body with fixed positioning
    expect(state.splitFramingHudPosition.value).toEqual({
      x: 470,
      y: 250,
      width: 320
    });
    expect(wrapper.element.contains(hudEl)).toBe(false);
    expect(hudEl.parentElement).toBe(document.body);
    expect(hudEl.style.left).toBe('470px');
    expect(hudEl.style.top).toBe('250px');
    expect(document.body.style.cursor).toBe('grabbing');
    expect(document.body.style.userSelect).toBe('none');
    expect(
      document.body.querySelector('[data-testid="hud-dock-btn"]')
    ).not.toBeNull();

    // Dragging beyond viewport edge clamps strictly inside [8..max]
    dispatchPointer(window, 'pointermove', { clientX: 2500, clientY: -200 });
    await nextTick();
    expect(state.splitFramingHudPosition.value).toEqual({
      x: 952, // 1280 - 320 - 8
      y: 8,
      width: 320
    });

    dispatchPointer(window, 'pointerup', { clientX: 2500, clientY: -200 });
    await nextTick();
    expect(document.body.style.cursor).toBe('');
    expect(document.body.style.userSelect).toBe('');
  });

  it('snaps HUD back on double-click or Dock button click and remembers position across remounts', async () => {
    const state = useClipperState();
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1280);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(720);

    // Pre-existing session position clamps on remount
    state.setSplitFramingHudPosition({ x: 1400, y: 800, width: 312 });
    const wrapper = mountOverlay(true);
    await nextTick();

    expect(state.splitFramingHudPosition.value).toEqual({
      x: 960, // 1280 - 312 - 8
      y: 712, // 720 - 0 (jsdom height) - 8
      width: 312
    });
    const dockBtn = document.body.querySelector(
      '[data-testid="hud-dock-btn"]'
    ) as HTMLButtonElement | null;
    expect(dockBtn).not.toBeNull();

    // Clicking Dock returns HUD inside wrapper and resets session position
    dockBtn!.click();
    await nextTick();
    expect(state.splitFramingHudPosition.value).toBeNull();
    expect(
      wrapper.element.contains(
        wrapper.find('[data-testid="split-framing-hud"]').element
      )
    ).toBe(true);

    // Drag again, then double-click handle to snap back
    const handle = wrapper.find('[data-testid="split-framing-hud-handle"]');
    dispatchPointer(handle.element, 'pointerdown', {
      clientX: 100,
      clientY: 100
    });
    dispatchPointer(window, 'pointermove', { clientX: 180, clientY: 160 });
    dispatchPointer(window, 'pointerup', { clientX: 180, clientY: 160 });
    await nextTick();
    expect(state.splitFramingHudPosition.value).not.toBeNull();

    const floatingHandle = document.body.querySelector(
      '[data-testid="split-framing-hud-handle"]'
    );
    expect(floatingHandle).not.toBeNull();
    floatingHandle!.dispatchEvent(
      new MouseEvent('dblclick', { bubbles: true, cancelable: true })
    );
    await nextTick();
    expect(state.splitFramingHudPosition.value).toBeNull();
    expect(
      wrapper.element.contains(
        wrapper.find('[data-testid="split-framing-hud"]').element
      )
    ).toBe(true);
  });

  it('moves floating HUD with Arrow keys on handle without nudging speakers and docks on 0', async () => {
    const state = useClipperState();
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1280);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(720);

    const wrapper = mountOverlay(true);
    const hudEl = wrapper.find('[data-testid="split-framing-hud"]')
      .element as HTMLElement;
    vi.spyOn(hudEl, 'getBoundingClientRect').mockReturnValue({
      x: 400,
      y: 400,
      left: 400,
      top: 400,
      right: 712,
      bottom: 600,
      width: 312,
      height: 200,
      toJSON: () => ({})
    });

    const handle = wrapper.find('[data-testid="split-framing-hud-handle"]');
    (handle.element as HTMLElement).focus();

    await handle.trigger('keydown', { key: 'ArrowRight', shiftKey: true });
    await nextTick();
    expect(state.splitFramingHudPosition.value).toEqual({
      x: 448,
      y: 400,
      width: 312
    });
    // Must not accidentally nudge speaker horizontal offset
    expect(state.splitOffsetXTop.value).toBe(0);
    expect(state.splitOffsetYTop.value).toBe(0);

    const floatingHandle = document.body.querySelector(
      '[data-testid="split-framing-hud-handle"]'
    ) as HTMLElement | null;
    expect(floatingHandle).not.toBeNull();
    expect(document.activeElement).toBe(floatingHandle);

    floatingHandle!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowUp',
        bubbles: true,
        cancelable: true
      })
    );
    await nextTick();
    expect(state.splitFramingHudPosition.value).toEqual({
      x: 448,
      y: 384,
      width: 312
    });

    floatingHandle!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: '0',
        bubbles: true,
        cancelable: true
      })
    );
    await nextTick();
    expect(state.splitFramingHudPosition.value).toBeNull();
    expect(document.activeElement).toBe(
      wrapper.find('[data-testid="split-framing-hud-handle"]').element
    );
  });

  it('uses native button drag handle with Enter/Space float toggle, preserves playback, and bounds docked vs floating HUD height', async () => {
    const state = useClipperState();
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1280);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(720);

    const wrapper = mountOverlay(true);
    const hud = wrapper.find('[data-testid="split-framing-hud"]');
    const hudEl = hud.element as HTMLElement;

    // Docked HUD bounds max-height relative to its preview container instead of 100vh
    expect(hud.classes()).toContain('max-h-[calc(100%-16px)]');
    expect(hud.classes()).not.toContain('max-h-[calc(100vh-16px)]');

    const handle = wrapper.find('[data-testid="split-framing-hud-handle"]');
    expect(handle.element.tagName).toBe('BUTTON');
    expect(handle.attributes('type')).toBe('button');

    vi.spyOn(hudEl, 'getBoundingClientRect').mockReturnValue({
      x: 420,
      y: 440,
      left: 420,
      top: 440,
      right: 732,
      bottom: 640,
      width: 312,
      height: 200,
      toJSON: () => ({})
    });

    (handle.element as HTMLElement).focus();
    state.isPlaying.value = false;

    await handle.trigger('keydown', { key: 'Enter' });
    await nextTick();
    expect(state.splitFramingHudPosition.value).toEqual({
      x: 420,
      y: 440,
      width: 312
    });
    expect(hudEl.parentElement).toBe(document.body);
    expect(hudEl.className).toContain('max-h-[calc(100vh-16px)]');

    const floatingHandle = document.body.querySelector(
      '[data-testid="split-framing-hud-handle"]'
    ) as HTMLElement | null;
    expect(floatingHandle).not.toBeNull();
    expect(document.activeElement).toBe(floatingHandle);

    // Space docks back cleanly without triggering playback
    floatingHandle!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: ' ',
        code: 'Space',
        bubbles: true,
        cancelable: true
      })
    );
    await nextTick();
    expect(state.splitFramingHudPosition.value).toBeNull();
    expect(state.isPlaying.value).toBe(false);
    expect(document.activeElement).toBe(
      wrapper.find('[data-testid="split-framing-hud-handle"]').element
    );
  });
});
