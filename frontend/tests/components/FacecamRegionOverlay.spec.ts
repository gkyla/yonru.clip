// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import FacecamRegionOverlay from '../../app/components/editor/FacecamRegionOverlay.vue';
import { useClipperState } from '../../app/composables/useClipperState';

enableAutoUnmount(afterEach);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('FacecamRegionOverlay', () => {
  beforeEach(() => {
    const state = useClipperState();
    state.videoLayout.value = 'gaming_split';
    state.folderName.value = 'Gaming_VOD_12345678901';
    useState<string | null>('hydratedSourceFacecamFolder', () => null).value =
      'Gaming_VOD_12345678901';
    state.sourceFacecamBox.value = { x: 0.02, y: 0.02, w: 0.25, h: 0.25 };
    state.facecamBox.value = null;
    state.facecamMode.value = 'fill';
    state.gamingSplitRatio.value = 0.35;
    state.coverEditMode.value = false;
    state.renderStatus.value = 'idle';
    state.outputUrl.value = null;
    state.resetFacecamRegionHudPosition();
    state.enterFacecamRegionMode(1920, 1080);
  });

  function mountOverlay() {
    return mount(FacecamRegionOverlay, {
      attachTo: document.body,
      props: { sourceWidth: 1920, sourceHeight: 1080 },
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
  }

  it('positions the stage to the exact 16:9 contain-fit rect inside 9:16 and snaps corner presets', async () => {
    const wrapper = mountOverlay();
    const stage = wrapper.find('[data-testid="facecam-region-stage"]');
    expect(stage.exists()).toBe(true);
    const style = stage.attributes('style') || '';
    expect(style).toContain('34.1797%');
    expect(style).toContain('31.6406%');

    const trBtn = wrapper.find('[data-testid="facecam-corner-tr"]');
    expect(trBtn.exists()).toBe(true);
    await trBtn.trigger('click');
    await nextTick();

    const state = useClipperState();
    expect(state.facecamRegionDraft.value!.x).toBeCloseTo(0.75, 4);
    expect(state.facecamRegionDraft.value!.y).toBe(0);
    expect(state.activeCornerPreset.value).toBe('tr');
    expect(trBtn.attributes('aria-pressed')).toBe('true');
    expect(wrapper.find('[aria-live="polite"]').text()).toContain('top right');
    expect(wrapper.text()).not.toContain('16:9 Cam');
    expect(wrapper.find('[data-testid="facecam-ratio-badge"]').text()).toBe(
      '16:9'
    );
    expect(wrapper.text()).not.toContain('—');
  });

  it('supports flush corner snaps preserving custom non-16:9 width and height', async () => {
    const state = useClipperState();
    state.facecamRegionDraft.value = { x: 0.2, y: 0.2, w: 0.14, h: 0.26 };
    const wrapper = mountOverlay();

    await wrapper.find('[data-testid="facecam-corner-bl"]').trigger('click');
    await nextTick();
    expect(state.facecamRegionDraft.value).toEqual({
      x: 0,
      y: 0.74,
      w: 0.14,
      h: 0.26
    });

    await wrapper.find('[data-testid="facecam-corner-tr"]').trigger('click');
    await nextTick();
    expect(state.facecamRegionDraft.value).toEqual({
      x: 0.86,
      y: 0,
      w: 0.14,
      h: 0.26
    });
  });

  it('supports keyboard Arrow move, +/- resize, and Escape cancel on the focal frame box', async () => {
    const wrapper = mountOverlay();
    const state = useClipperState();
    const box = wrapper.find('[data-testid="facecam-region-box"]');
    const startX = state.facecamRegionDraft.value!.x;
    const startW = state.facecamRegionDraft.value!.w;

    await box.trigger('keydown', { key: 'ArrowRight' });
    expect(state.facecamRegionDraft.value!.x).toBeGreaterThan(startX);

    await box.trigger('keydown', { key: '+' });
    expect(state.facecamRegionDraft.value!.w).toBeGreaterThan(startW);

    await box.trigger('keydown', { key: 'Escape' });
    expect(state.facecamRegionEditMode.value).toBe(false);
  });

  it('renders Width and Height sliders in Free mode down to 8%, single Size slider when locked, nudge buttons, save scope toggle, and inline error display', async () => {
    const state = useClipperState();
    const saveSpy = vi
      .spyOn(state, 'saveFacecamRegion')
      .mockResolvedValueOnce(false);
    const wrapper = mountOverlay();

    // Free mode default shows Width and Height sliders with 8% min
    const widthSlider = wrapper.find('[data-testid="facecam-width-slider"]');
    const heightSlider = wrapper.find('[data-testid="facecam-height-slider"]');
    expect(widthSlider.exists()).toBe(true);
    expect(heightSlider.exists()).toBe(true);
    expect(widthSlider.attributes('min')).toBe('8');
    expect(heightSlider.attributes('min')).toBe('8');
    expect(wrapper.find('[data-testid="facecam-size-slider"]').exists()).toBe(
      false
    );

    await widthSlider.setValue('12');
    await heightSlider.setValue('22');
    expect(state.facecamRegionDraft.value!.w).toBeCloseTo(0.12, 2);
    expect(state.facecamRegionDraft.value!.h).toBeCloseTo(0.22, 2);

    // Switching to 16:9 preset switches to single proportional Size slider
    await wrapper.find('[data-testid="facecam-aspect-16-9"]').trigger('click');
    await nextTick();
    const sizeSlider = wrapper.find('[data-testid="facecam-size-slider"]');
    expect(sizeSlider.exists()).toBe(true);
    expect(wrapper.find('[data-testid="facecam-width-slider"]').exists()).toBe(
      false
    );
    await sizeSlider.setValue('35');
    expect(state.facecamRegionDraft.value!.w).toBeCloseTo(0.35, 2);
    expect(state.facecamRegionDraft.value!.h).toBeCloseTo(0.35, 2);

    const beforeY = state.facecamRegionDraft.value!.y;
    await wrapper.find('[data-testid="facecam-nudge-down"]').trigger('click');
    expect(state.facecamRegionDraft.value!.y).toBeGreaterThan(beforeY);

    await wrapper.find('[data-testid="facecam-scope-clip"]').trigger('click');
    expect(state.facecamRegionSaveScope.value).toBe('clip');

    await wrapper.find('[data-testid="facecam-save-btn"]').trigger('click');
    expect(saveSpy).toHaveBeenCalledWith({ scope: 'clip' });

    state.facecamRegionSaveError.value = 'Could not reach backend';
    await nextTick();
    expect(wrapper.find('[role="alert"]').text()).toContain(
      'Could not reach backend'
    );
    saveSpy.mockRestore();
  });

  it('toggles Match Pane vs 1:1 aspect presets and renders inner dashed Pane Crop Guide when aspect differs', async () => {
    const state = useClipperState();
    state.gamingSplitRatio.value = 0.35;
    const wrapper = mountOverlay();

    // Match Pane hides inner crop guide and sets exact top pane pixel ratio
    await wrapper.find('[data-testid="facecam-aspect-pane"]').trigger('click');
    await nextTick();
    expect(state.facecamRegionAspectPreset.value).toBe('pane');
    const matched = state.facecamRegionDraft.value!;
    expect((matched.w * 1920) / (matched.h * 1080)).toBeCloseTo(1080 / 672, 2);
    expect(
      wrapper.find('[data-testid="facecam-pane-crop-guide"]').exists()
    ).toBe(false);

    // 1:1 shows inner dashed crop guide with vertical cover-crop insets and live 1:1 badge
    await wrapper.find('[data-testid="facecam-aspect-1-1"]').trigger('click');
    await nextTick();
    expect(wrapper.find('[data-testid="facecam-ratio-badge"]').text()).toBe(
      '1:1'
    );
    const guide = wrapper.find('[data-testid="facecam-pane-crop-guide"]');
    expect(guide.exists()).toBe(true);
    expect(guide.attributes('style')).toContain('top:');
    expect(guide.attributes('aria-hidden')).toBe('true');
  });

  it('handles freeform corner drag, Shift-locked corner drag, and edge handle drags that switch back to Free', async () => {
    const state = useClipperState();
    const wrapper = mountOverlay();
    const stageEl = wrapper.find('[data-testid="facecam-region-stage"]')
      .element as HTMLElement;
    vi.spyOn(stageEl, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 225,
      right: 400,
      bottom: 225,
      x: 0,
      y: 0,
      toJSON: () => ({})
    });

    const box = wrapper.find('[data-testid="facecam-region-box"]');
    const startX = state.facecamRegionDraft.value!.x;
    await box.trigger('pointerdown', {
      pointerId: 1,
      button: 0,
      clientX: 50,
      clientY: 50
    });
    await box.trigger('pointermove', {
      pointerId: 1,
      clientX: 150,
      clientY: 95
    });
    await box.trigger('pointerup', { pointerId: 1 });
    expect(state.facecamRegionDraft.value!.x).toBeGreaterThan(startX);
    expect(
      state.facecamRegionDraft.value!.x + state.facecamRegionDraft.value!.w
    ).toBeLessThanOrEqual(1);

    // Freeform se corner drag changes width and height independently
    const seHandle = wrapper.find('[data-testid="facecam-handle-se"]');
    const beforeFree = { ...state.facecamRegionDraft.value! };
    await seHandle.trigger('pointerdown', {
      pointerId: 2,
      button: 0,
      clientX: 200,
      clientY: 100
    });
    await seHandle.trigger('pointermove', {
      pointerId: 2,
      clientX: 280,
      clientY: 100
    });
    await seHandle.trigger('pointerup', { pointerId: 2 });
    const afterFree = state.facecamRegionDraft.value!;
    expect(afterFree.w).toBeGreaterThan(beforeFree.w + 0.15);
    expect(afterFree.h).toBeCloseTo(beforeFree.h, 3);

    // Shift-drag on se corner preserves starting pixel aspect ratio
    const ratioStart = (afterFree.w * 1920) / (afterFree.h * 1080);
    await seHandle.trigger('pointerdown', {
      pointerId: 3,
      button: 0,
      clientX: 280,
      clientY: 100
    });
    await seHandle.trigger('pointermove', {
      pointerId: 3,
      clientX: 220,
      clientY: 100,
      shiftKey: true
    });
    await seHandle.trigger('pointerup', { pointerId: 3 });
    const afterShift = state.facecamRegionDraft.value!;
    expect((afterShift.w * 1920) / (afterShift.h * 1080)).toBeCloseTo(
      ratioStart,
      2
    );

    // Lock to 16:9, then drag east edge handle -> switches back to Free and changes only width
    await wrapper.find('[data-testid="facecam-aspect-16-9"]').trigger('click');
    await nextTick();
    expect(state.facecamRegionAspectPreset.value).toBe('16:9');
    const lockedBox = { ...state.facecamRegionDraft.value! };
    const eHandle = wrapper.find('[data-testid="facecam-handle-e"]');
    expect(eHandle.exists()).toBe(true);
    await eHandle.trigger('pointerdown', {
      pointerId: 4,
      button: 0,
      clientX: 200,
      clientY: 100
    });
    await eHandle.trigger('pointermove', {
      pointerId: 4,
      clientX: 160,
      clientY: 140
    });
    await eHandle.trigger('pointerup', { pointerId: 4 });
    expect(state.facecamRegionAspectPreset.value).toBe('free');
    expect(state.facecamRegionDraft.value!.w).toBeLessThan(lockedBox.w);
    expect(state.facecamRegionDraft.value!.h).toBeCloseTo(lockedBox.h, 3);
    expect(state.facecamRegionDraft.value!.x).toBeCloseTo(lockedBox.x, 3);

    // All 4 edge handles exist
    expect(wrapper.find('[data-testid="facecam-handle-n"]').exists()).toBe(
      true
    );
    expect(wrapper.find('[data-testid="facecam-handle-s"]').exists()).toBe(
      true
    );
    expect(wrapper.find('[data-testid="facecam-handle-w"]').exists()).toBe(
      true
    );
  });

  it('preserves freeform non-16:9 draft across non-16:9 source dimensions and locks preset ratio on change', async () => {
    const state = useClipperState();
    state.enterFacecamRegionMode();
    expect(state.facecamRegionDraft.value!.h).toBeCloseTo(0.25, 4);

    const wrapper = mount(FacecamRegionOverlay, {
      attachTo: document.body,
      props: { sourceWidth: 1440, sourceHeight: 1080 },
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await nextTick();

    // Freeform default preserves normalized coordinates without snapping to 16:9
    expect(state.facecamRegionDraft.value!.w).toBeCloseTo(0.25, 4);
    expect(state.facecamRegionDraft.value!.h).toBeCloseTo(0.25, 4);

    // Switching to 16:9 adapts height for 1440x1080 (h = w * 0.75)
    await wrapper.find('[data-testid="facecam-aspect-16-9"]').trigger('click');
    await nextTick();
    expect(state.facecamRegionDraft.value!.w).toBeCloseTo(0.25, 4);
    expect(state.facecamRegionDraft.value!.h).toBeCloseTo(0.1875, 4);
  });

  it('supports locked 16:9 vertical-only se resize and non-16:9 nw corner resize pinned to opposite corner', async () => {
    const state = useClipperState();
    const wrapper16x9 = mountOverlay();
    await wrapper16x9
      .find('[data-testid="facecam-aspect-16-9"]')
      .trigger('click');
    await nextTick();
    state.facecamRegionDraft.value = { x: 0.02, y: 0.02, w: 0.25, h: 0.25 };
    const stage16x9 = wrapper16x9.find('[data-testid="facecam-region-stage"]')
      .element as HTMLElement;
    vi.spyOn(stage16x9, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 225,
      right: 400,
      bottom: 225,
      x: 0,
      y: 0,
      toJSON: () => ({})
    });

    const startBox = { ...state.facecamRegionDraft.value! };
    const seHandle = wrapper16x9.find('[data-testid="facecam-handle-se"]');
    await seHandle.trigger('pointerdown', {
      pointerId: 3,
      button: 0,
      clientX: 100,
      clientY: 100
    });
    await seHandle.trigger('pointermove', {
      pointerId: 3,
      clientX: 100,
      clientY: 145
    });
    await seHandle.trigger('pointerup', { pointerId: 3 });

    const resizedSe = state.facecamRegionDraft.value!;
    expect(resizedSe.w).toBeCloseTo(0.45, 3);
    expect(resizedSe.h).toBeCloseTo(0.45, 3);
    expect(resizedSe.x).toBeCloseTo(startBox.x, 4);
    expect(resizedSe.y).toBeCloseTo(startBox.y, 4);
    wrapper16x9.unmount();

    // Non-16:9 (1440x1080) nw drag past top-left edge keeps bottom-right corner pinned
    state.enterFacecamRegionMode(1440, 1080);
    state.facecamRegionDraft.value = { x: 0.1, y: 0.1, w: 0.25, h: 0.1875 };
    const anchorRight = 0.35;
    const anchorBottom = 0.2875;

    const wrapper4x3 = mount(FacecamRegionOverlay, {
      attachTo: document.body,
      props: { sourceWidth: 1440, sourceHeight: 1080 },
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await wrapper4x3
      .find('[data-testid="facecam-aspect-16-9"]')
      .trigger('click');
    await nextTick();
    state.facecamRegionDraft.value = { x: 0.1, y: 0.1, w: 0.25, h: 0.1875 };
    const stage4x3 = wrapper4x3.find('[data-testid="facecam-region-stage"]')
      .element as HTMLElement;
    vi.spyOn(stage4x3, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 300,
      right: 400,
      bottom: 300,
      x: 0,
      y: 0,
      toJSON: () => ({})
    });

    const nwHandle = wrapper4x3.find('[data-testid="facecam-handle-nw"]');
    await nwHandle.trigger('pointerdown', {
      pointerId: 4,
      button: 0,
      clientX: 40,
      clientY: 30
    });
    await nwHandle.trigger('pointermove', {
      pointerId: 4,
      clientX: -100,
      clientY: -100
    });
    await nwHandle.trigger('pointerup', { pointerId: 4 });

    const resizedNw = state.facecamRegionDraft.value!;
    expect(resizedNw.x).toBeGreaterThanOrEqual(0);
    expect(resizedNw.y).toBeGreaterThanOrEqual(0);
    expect(resizedNw.x + resizedNw.w).toBeCloseTo(anchorRight, 4);
    expect(resizedNw.y + resizedNw.h).toBeCloseTo(anchorBottom, 4);
    expect(resizedNw.h / resizedNw.w).toBeCloseTo(0.75, 3);
  });

  it('renders Re-detect control with loading state, notice banner, live announcement, and no em dashes', async () => {
    const state = useClipperState();
    let resolveRedetect!: (
      val: { x: number; y: number; w: number; h: number } | null
    ) => void;
    const redetectSpy = vi
      .spyOn(state, 'redetectFacecamRegion')
      .mockImplementation(
        () =>
          new Promise(resolve => {
            resolveRedetect = resolve;
          })
      );

    const wrapper = mountOverlay();
    const redetectBtn = wrapper.find('[data-testid="facecam-redetect-btn"]');
    expect(redetectBtn.exists()).toBe(true);
    expect(redetectBtn.text()).toContain('Re-detect');

    await redetectBtn.trigger('click');
    state.isRedetectingFacecamBox.value = true;
    await nextTick();
    expect(redetectSpy).toHaveBeenCalledWith(1920, 1080);
    expect(redetectBtn.attributes('aria-busy')).toBe('true');
    expect(redetectBtn.attributes('disabled')).toBeDefined();
    expect(redetectBtn.text()).toContain('Detecting...');

    state.isRedetectingFacecamBox.value = false;
    state.facecamRegionNotice.value =
      'No corner facecam detected. Drag the frame or pick a corner preset.';
    resolveRedetect(null);
    await flushPromises();
    await nextTick();

    const notice = wrapper.find('[data-testid="facecam-redetect-notice"]');
    expect(notice.exists()).toBe(true);
    expect(notice.text()).toContain('No corner facecam detected');
    expect(wrapper.find('[aria-live="polite"]').text()).toContain(
      'No corner facecam detected'
    );
    expect(wrapper.text()).not.toContain('—');
    redetectSpy.mockRestore();
  });

  it('wires Re-detect button end-to-end through $fetch without spying out redetectFacecamRegion', async () => {
    const state = useClipperState();
    const detectedBox = { x: 0.72, y: 0.71, w: 0.26, h: 0.26 };
    state.clipId.value = '0_12_ace';
    state.facecamBox.value = { x: 0.7, y: 0.7, w: 0.25, h: 0.25 };
    state.enterFacecamRegionMode(1920, 1080);

    let resolveFetch!: (val: {
      status: string;
      folder_name: string;
      facecam_box: { x: number; y: number; w: number; h: number };
      detected: boolean;
    }) => void;
    const fetchSpy = vi.fn(
      () =>
        new Promise<{
          status: string;
          folder_name: string;
          facecam_box: { x: number; y: number; w: number; h: number };
          detected: boolean;
        }>(resolve => {
          resolveFetch = resolve;
        })
    );
    vi.stubGlobal('$fetch', fetchSpy);

    const wrapper = mountOverlay();
    const redetectBtn = wrapper.find('[data-testid="facecam-redetect-btn"]');
    await redetectBtn.trigger('click');
    await nextTick();

    expect(redetectBtn.attributes('aria-busy')).toBe('true');
    expect(redetectBtn.attributes('disabled')).toBeDefined();
    expect(redetectBtn.text()).toContain('Detecting...');

    resolveFetch({
      status: 'ok',
      folder_name: 'Gaming_VOD_12345678901',
      facecam_box: detectedBox,
      detected: true
    });
    await flushPromises();
    await nextTick();

    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        '/api/cached/Gaming_VOD_12345678901/facecam-box/redetect'
      ),
      expect.objectContaining({
        method: 'POST',
        body: { clip_id: '0_12_ace' }
      })
    );
    expect(state.sourceFacecamBox.value).toEqual(detectedBox);
    expect(state.facecamBox.value).toBeNull();
    expect(state.facecamRegionDraft.value).toEqual(detectedBox);

    const notice = wrapper.find('[data-testid="facecam-redetect-notice"]');
    expect(notice.exists()).toBe(true);
    expect(notice.text()).toContain('Detected facecam region');
    expect(wrapper.find('[aria-live="polite"]').text()).toContain(
      'Facecam region updated from auto-detection'
    );
    expect(wrapper.text()).not.toContain('—');
  });

  it('keeps locked aspect preset when an edge handle is clicked or released with zero movement', async () => {
    const state = useClipperState();
    const wrapper = mountOverlay();
    const stageEl = wrapper.find('[data-testid="facecam-region-stage"]')
      .element as HTMLElement;
    vi.spyOn(stageEl, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 400,
      height: 225,
      right: 400,
      bottom: 225,
      x: 0,
      y: 0,
      toJSON: () => ({})
    });

    await wrapper.find('[data-testid="facecam-aspect-16-9"]').trigger('click');
    await nextTick();
    expect(state.facecamRegionAspectPreset.value).toBe('16:9');
    const draftBefore = { ...state.facecamRegionDraft.value! };

    const eHandle = wrapper.find('[data-testid="facecam-handle-e"]');
    await eHandle.trigger('pointerdown', {
      pointerId: 10,
      button: 0,
      clientX: 200,
      clientY: 100
    });
    await eHandle.trigger('pointermove', {
      pointerId: 10,
      clientX: 200,
      clientY: 100
    });
    await eHandle.trigger('pointerup', { pointerId: 10 });
    expect(state.facecamRegionAspectPreset.value).toBe('16:9');
    expect(state.facecamRegionDraft.value).toEqual(draftBefore);

    const nHandle = wrapper.find('[data-testid="facecam-handle-n"]');
    await nHandle.trigger('pointerdown', {
      pointerId: 11,
      button: 0,
      clientX: 150,
      clientY: 50
    });
    await nHandle.trigger('pointerup', { pointerId: 11 });
    expect(state.facecamRegionAspectPreset.value).toBe('16:9');
    expect(state.facecamRegionDraft.value).toEqual(draftBefore);
  });

  it('re-centers Match Pane box when gamingSplitRatio changes', async () => {
    const state = useClipperState();
    state.gamingSplitRatio.value = 0.35;
    state.facecamRegionDraft.value = { x: 0.3, y: 0.3, w: 0.2, h: 0.2 };
    const wrapper = mountOverlay();

    await wrapper.find('[data-testid="facecam-aspect-pane"]').trigger('click');
    await nextTick();
    const initial = state.facecamRegionDraft.value!;
    const centerX = initial.x + initial.w / 2;
    const centerY = initial.y + initial.h / 2;

    state.gamingSplitRatio.value = 0.5;
    await nextTick();

    const updated = state.facecamRegionDraft.value!;
    expect(state.facecamRegionAspectPreset.value).toBe('pane');
    expect((updated.w * 1920) / (updated.h * 1080)).toBeCloseTo(1080 / 960, 2);
    expect(updated.x + updated.w / 2).toBeCloseTo(centerX, 2);
    expect(updated.y + updated.h / 2).toBeCloseTo(centerY, 2);
    expect(
      wrapper.find('[data-testid="facecam-pane-crop-guide"]').exists()
    ).toBe(false);
  });

  it('toggles Facecam Framing Fill/Fit inside the HUD and immediately hides or restores the dashed Pane Crop Guide', async () => {
    const state = useClipperState();
    state.gamingSplitRatio.value = 0.35;
    state.facecamMode.value = 'fill';
    const wrapper = mountOverlay();

    // Put draft into 1:1 square so Fill mode displays the dashed Pane Crop Guide
    await wrapper.find('[data-testid="facecam-aspect-1-1"]').trigger('click');
    await nextTick();
    expect(
      wrapper.find('[data-testid="facecam-pane-crop-guide"]').exists()
    ).toBe(true);

    const fillBtn = wrapper.find('[data-testid="facecam-framing-fill"]');
    const fitBtn = wrapper.find('[data-testid="facecam-framing-fit"]');
    expect(fillBtn.exists()).toBe(true);
    expect(fitBtn.exists()).toBe(true);
    expect(fillBtn.element.closest('[role="group"]')).not.toBeNull();
    expect(fillBtn.attributes('aria-pressed')).toBe('true');
    expect(fitBtn.attributes('aria-pressed')).toBe('false');

    // Switch to Fit -> hides dashed guide and announces
    await fitBtn.trigger('click');
    await nextTick();
    expect(state.facecamMode.value).toBe('fit');
    expect(fillBtn.attributes('aria-pressed')).toBe('false');
    expect(fitBtn.attributes('aria-pressed')).toBe('true');
    expect(
      wrapper.find('[data-testid="facecam-pane-crop-guide"]').exists()
    ).toBe(false);
    expect(wrapper.find('[aria-live="polite"]').text()).toContain('Fit');
    expect(wrapper.text()).not.toContain('—');

    // Switch back to Fill -> restores dashed guide immediately
    await fillBtn.trigger('click');
    await nextTick();
    expect(state.facecamMode.value).toBe('fill');
    expect(fillBtn.attributes('aria-pressed')).toBe('true');
    expect(fitBtn.attributes('aria-pressed')).toBe('false');
    expect(
      wrapper.find('[data-testid="facecam-pane-crop-guide"]').exists()
    ).toBe(true);
  });

  it('reverts facecamMode on Cancel button click and Escape key', async () => {
    const state = useClipperState();
    state.facecamMode.value = 'fill';
    const wrapper = mountOverlay();

    await wrapper.find('[data-testid="facecam-framing-fit"]').trigger('click');
    await nextTick();
    expect(state.facecamMode.value).toBe('fit');

    await wrapper.find('[data-testid="facecam-cancel-btn"]').trigger('click');
    await nextTick();
    expect(state.facecamRegionEditMode.value).toBe(false);
    expect(state.facecamMode.value).toBe('fill');

    // Re-enter and press Escape on box
    state.enterFacecamRegionMode(1920, 1080);
    await nextTick();
    await wrapper.find('[data-testid="facecam-framing-fit"]').trigger('click');
    await nextTick();
    expect(state.facecamMode.value).toBe('fit');

    await wrapper
      .find('[data-testid="facecam-region-box"]')
      .trigger('keydown', { key: 'Escape' });
    await nextTick();
    expect(state.facecamRegionEditMode.value).toBe(false);
    expect(state.facecamMode.value).toBe('fill');

    // Toggling Fit -> Fill in gameplayMode = 'fit' re-projects vertical positions and Cancel restores both
    state.gameplayMode.value = 'fit';
    state.facecamMode.value = 'fit';
    state.gamingSplitRatio.value = 0.35;
    state.facecamVerticalY.value = 0;
    state.gameplayVerticalY.value = 90;
    state.enterFacecamRegionMode(1920, 1080);
    await nextTick();

    await wrapper.find('[data-testid="facecam-framing-fill"]').trigger('click');
    await nextTick();
    expect(state.facecamMode.value).toBe('fill');
    expect(state.gameplayVerticalY.value).not.toBe(90);

    await wrapper.find('[data-testid="facecam-cancel-btn"]').trigger('click');
    await nextTick();
    expect(state.facecamMode.value).toBe('fit');
    expect(state.facecamVerticalY.value).toBe(0);
    expect(state.gameplayVerticalY.value).toBe(90);
  });
});
