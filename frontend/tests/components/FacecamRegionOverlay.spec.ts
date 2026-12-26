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
    expect(
      state.facecamRegionDraft.value!.x + state.facecamRegionDraft.value!.w
    ).toBeGreaterThan(0.95);
    expect(state.activeCornerPreset.value).toBe('tr');
    expect(trBtn.attributes('aria-pressed')).toBe('true');
    expect(wrapper.find('[aria-live="polite"]').text()).toContain('top right');
    expect(wrapper.text()).not.toContain('—');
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

  it('supports single-pointer size slider, nudge buttons, save scope toggle, and inline error display', async () => {
    const state = useClipperState();
    const saveSpy = vi
      .spyOn(state, 'saveFacecamRegion')
      .mockResolvedValueOnce(false);
    const wrapper = mountOverlay();

    const sizeSlider = wrapper.find('[data-testid="facecam-size-slider"]');
    expect(sizeSlider.exists()).toBe(true);
    await sizeSlider.setValue('35');
    expect(state.facecamRegionDraft.value!.w).toBeCloseTo(0.35, 2);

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

  it('handles pointer drag-move and corner drag-resize clamped to [0..1] with locked 16:9 ratio', async () => {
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

    const seHandle = wrapper.find('[data-testid="facecam-handle-se"]');
    const wBefore = state.facecamRegionDraft.value!.w;
    await seHandle.trigger('pointerdown', {
      pointerId: 2,
      button: 0,
      clientX: 200,
      clientY: 100
    });
    await seHandle.trigger('pointermove', {
      pointerId: 2,
      clientX: 260,
      clientY: 130
    });
    await seHandle.trigger('pointerup', { pointerId: 2 });
    const draft = state.facecamRegionDraft.value!;
    expect(draft.w).toBeGreaterThan(wBefore);
    expect(draft.w).toBeCloseTo(draft.h, 3);
    expect(draft.x + draft.w).toBeLessThanOrEqual(1);
    expect(draft.y + draft.h).toBeLessThanOrEqual(1);
  });

  it('re-clamps draft to actual non-16:9 source dimensions when entered without dimensions', async () => {
    const state = useClipperState();
    state.enterFacecamRegionMode();
    expect(state.facecamRegionDraft.value!.h).toBeCloseTo(0.25, 4);

    mount(FacecamRegionOverlay, {
      attachTo: document.body,
      props: { sourceWidth: 1440, sourceHeight: 1080 },
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
    await nextTick();

    const draft = state.facecamRegionDraft.value!;
    expect(draft.w).toBeCloseTo(0.25, 4);
    expect(draft.h).toBeCloseTo(0.1875, 4);
  });

  it('supports vertical-only se resize and non-16:9 nw corner resize pinned to opposite corner', async () => {
    const state = useClipperState();
    const wrapper16x9 = mountOverlay();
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
});
