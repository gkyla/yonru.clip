// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import GamingFramingOverlay from '../../app/components/editor/GamingFramingOverlay.vue';
import { useClipperState } from '../../app/composables/useClipperState';

enableAutoUnmount(afterEach);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GamingFramingOverlay', () => {
  beforeEach(() => {
    const state = useClipperState();
    state.videoLayout.value = 'gaming_split';
    state.folderName.value = 'Gaming_VOD_12345678901';
    useState<string | null>('hydratedSourceFacecamFolder', () => null).value =
      'Gaming_VOD_12345678901';
    state.sourceFacecamBox.value = { x: 0.02, y: 0.02, w: 0.25, h: 0.25 };
    state.facecamBox.value = null;
    state.facecamPosition.value = 'top';
    state.facecamMode.value = 'fill';
    state.gameplayMode.value = 'fill';
    state.gameplayPanX.value = 50;
    state.facecamVerticalY.value = null;
    state.gameplayVerticalY.value = null;
    state.landscapeBackground.value = 'black';
    state.landscapeBlurRadius.value = 25;
    state.landscapeDarkness.value = 35;
    state.gamingSplitRatio.value = 0.35;
    state.coverEditMode.value = false;
    state.renderStatus.value = 'idle';
    state.outputUrl.value = null;
    state.resetFacecamRegionHudPosition();
  });

  function mountLayoutView() {
    const state = useClipperState();
    state.enterGamingFramingMode({
      view: 'layout',
      sourceWidth: 1920,
      sourceHeight: 1080
    });
    return mount(GamingFramingOverlay, {
      attachTo: document.body,
      props: { sourceWidth: 1920, sourceHeight: 1080 },
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
  }

  function mountFacecamView(sourceWidth = 1920, sourceHeight = 1080) {
    const state = useClipperState();
    state.enterGamingFramingMode({
      view: 'facecam',
      sourceWidth,
      sourceHeight
    });
    return mount(GamingFramingOverlay, {
      attachTo: document.body,
      props: { sourceWidth, sourceHeight },
      global: { stubs: { Icon: true, NuxtIcon: true } }
    });
  }

  describe('Layout View', () => {
    it('opens in Layout view with compact toggles, ratio chips + slider, and mutually exclusive Position / Backdrop drawers', async () => {
      const state = useClipperState();
      const wrapper = mountLayoutView();

      expect(
        wrapper
          .find('[data-testid="gaming-view-layout-btn"]')
          .attributes('aria-pressed')
      ).toBe('true');
      expect(
        wrapper.find('[data-testid="facecam-region-stage"]').exists()
      ).toBe(false);
      expect(
        wrapper.find('[data-testid="gaming-split-seam-handle"]').exists()
      ).toBe(true);
      expect(
        wrapper.find('[data-testid="gaming-drawer-backdrop-btn"]').exists()
      ).toBe(false);
      expect(wrapper.text()).not.toContain('—');

      // Ratio quick chips update ratio immediately
      await wrapper
        .find('[data-testid="gaming-ratio-chip-40"]')
        .trigger('click');
      await nextTick();
      expect(state.gamingSplitRatio.value).toBeCloseTo(0.4, 2);
      expect(
        wrapper.find('[data-testid="gaming-hud-ratio-readout"]').text()
      ).toBe('40/60');

      // Position drawer opens Gameplay Pan in Fill mode
      await wrapper
        .find('[data-testid="gaming-drawer-position-btn"]')
        .trigger('click');
      await nextTick();
      expect(
        wrapper.find('[data-testid="gaming-hud-pan-slider"]').exists()
      ).toBe(true);
      await wrapper
        .find('[data-testid="gaming-hud-pan-slider"]')
        .setValue('72');
      expect(state.gameplayPanX.value).toBe(72);

      // Switching Gameplay to Fit reveals Backdrop drawer and swaps Position drawer to Vertical sliders
      await wrapper
        .find('[data-testid="gaming-hud-gameplay-fit"]')
        .trigger('click');
      await nextTick();
      expect(
        wrapper.find('[data-testid="gaming-drawer-backdrop-btn"]').exists()
      ).toBe(true);
      expect(
        wrapper
          .find('[data-testid="gaming-hud-facecam-vertical-slider"]')
          .exists()
      ).toBe(true);
      expect(
        wrapper.find('[data-testid="gaming-facecam-edge-handle"]').exists()
      ).toBe(true);

      // Opening Backdrop closes Position (mutually exclusive)
      await wrapper
        .find('[data-testid="gaming-drawer-backdrop-btn"]')
        .trigger('click');
      await nextTick();
      expect(
        wrapper.find('[data-testid="gaming-drawer-position-panel"]').exists()
      ).toBe(false);
      expect(
        wrapper.find('[data-testid="gaming-drawer-backdrop-panel"]').exists()
      ).toBe(true);

      await wrapper.find('[data-testid="gaming-hud-bg-blur"]').trigger('click');
      await nextTick();
      expect(state.landscapeBackground.value).toBe('blur');
      expect(
        wrapper.find('[data-testid="gaming-hud-blur-slider"]').exists()
      ).toBe(true);
      expect(
        wrapper.find('[data-testid="gaming-hud-darkness-slider"]').exists()
      ).toBe(true);

      // Returning both panes to Fill hides Backdrop button and closes its panel
      await wrapper
        .find('[data-testid="gaming-hud-gameplay-fill"]')
        .trigger('click');
      await nextTick();
      expect(
        wrapper.find('[data-testid="gaming-drawer-backdrop-btn"]').exists()
      ).toBe(false);
      expect(
        wrapper.find('[data-testid="gaming-drawer-backdrop-panel"]').exists()
      ).toBe(false);
    });

    it('drags full-width dividing seam in Fill mode and facing-edge resize handle in Fit mode', async () => {
      const state = useClipperState();
      const wrapper = mountLayoutView();
      const overlayEl = wrapper.find('[data-testid="gaming-framing-overlay"]')
        .element as HTMLElement;
      vi.spyOn(overlayEl, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        width: 540,
        height: 960,
        right: 540,
        bottom: 960,
        x: 0,
        y: 0,
        toJSON: () => ({})
      });

      const seam = wrapper.find('[data-testid="gaming-split-seam-handle"]');
      await seam.trigger('pointerdown', {
        pointerId: 1,
        button: 0,
        clientX: 270,
        clientY: 336
      });
      await seam.trigger('pointermove', {
        pointerId: 1,
        clientX: 270,
        clientY: 432
      });
      await seam.trigger('pointerup', { pointerId: 1 });
      expect(state.gamingSplitRatio.value).toBeCloseTo(0.45, 2);

      // Switch to Bottom + Fit and drag facing edge upward to increase Facecam ratio
      state.setFacecamPosition('bottom');
      state.gameplayMode.value = 'fit';
      await nextTick();
      const edgeHandle = wrapper.find(
        '[data-testid="gaming-facecam-edge-handle"]'
      );
      expect(edgeHandle.exists()).toBe(true);
      await edgeHandle.trigger('pointerdown', {
        pointerId: 2,
        button: 0,
        clientX: 270,
        clientY: 500
      });
      await edgeHandle.trigger('pointermove', {
        pointerId: 2,
        clientX: 270,
        clientY: 452
      });
      await edgeHandle.trigger('pointerup', { pointerId: 2 });
      expect(state.gamingSplitRatio.value).toBeCloseTo(0.5, 2);
    });

    it('switches smoothly between Layout and Facecam Region, resets defaults, cancels on Escape, and commits on Done', async () => {
      const state = useClipperState();
      const wrapper = mountLayoutView();

      await wrapper
        .find('[data-testid="gaming-view-facecam-btn"]')
        .trigger('click');
      await nextTick();
      expect(state.gamingFramingView.value).toBe('facecam');
      expect(state.facecamRegionEditMode.value).toBe(true);
      expect(
        wrapper.find('[data-testid="facecam-region-stage"]').exists()
      ).toBe(true);

      await wrapper
        .find('[data-testid="gaming-view-layout-btn"]')
        .trigger('click');
      await nextTick();
      expect(state.gamingFramingView.value).toBe('layout');
      expect(state.facecamRegionEditMode.value).toBe(false);

      // Reset restores defaults without closing mode
      await wrapper
        .find('[data-testid="gaming-ratio-chip-50"]')
        .trigger('click');
      await nextTick();
      await wrapper
        .find('[data-testid="gaming-hud-reset-btn"]')
        .trigger('click');
      await nextTick();
      expect(state.gamingSplitRatio.value).toBe(0.35);
      expect(state.gamingFramingMode.value).toBe(true);

      // Cancel rolls back edits
      await wrapper
        .find('[data-testid="gaming-ratio-chip-40"]')
        .trigger('click');
      await wrapper
        .find('[data-testid="gaming-hud-cancel-btn"]')
        .trigger('click');
      await nextTick();
      expect(state.gamingFramingMode.value).toBe(false);
      expect(state.gamingSplitRatio.value).toBe(0.35);

      // Done commits edits
      state.enterGamingFramingMode({ view: 'layout' });
      await nextTick();
      await wrapper
        .find('[data-testid="gaming-ratio-chip-40"]')
        .trigger('click');
      await wrapper
        .find('[data-testid="gaming-hud-done-btn"]')
        .trigger('click');
      await flushPromises();
      expect(state.gamingFramingMode.value).toBe(false);
      expect(state.gamingSplitRatio.value).toBeCloseTo(0.4, 2);
    });
  });

  describe('Facecam Region View', () => {
    it('positions the stage to the exact 16:9 contain-fit rect inside 9:16 and hides removed HUD controls', () => {
      const wrapper = mountFacecamView();
      const stage = wrapper.find('[data-testid="facecam-region-stage"]');
      expect(stage.exists()).toBe(true);
      const style = stage.attributes('style') || '';
      expect(style).toContain('34.1797%');
      expect(style).toContain('31.6406%');
      expect(wrapper.find('[data-testid="facecam-ratio-badge"]').text()).toBe(
        '16:9'
      );
      expect(wrapper.find('[data-testid^="facecam-corner-"]').exists()).toBe(
        false
      );
      expect(wrapper.find('[data-testid^="facecam-nudge-"]').exists()).toBe(
        false
      );
      expect(
        wrapper.find('[data-testid="facecam-width-slider"]').exists()
      ).toBe(false);
      expect(
        wrapper.find('[data-testid="facecam-height-slider"]').exists()
      ).toBe(false);
      expect(wrapper.find('[data-testid="facecam-size-slider"]').exists()).toBe(
        false
      );
      expect(wrapper.find('[data-testid^="facecam-framing-"]').exists()).toBe(
        false
      );
      expect(wrapper.text()).not.toContain('—');
    });

    it('supports keyboard Arrow move, +/- resize, and Escape cancel on the focal frame box', async () => {
      const wrapper = mountFacecamView();
      const state = useClipperState();
      const box = wrapper.find('[data-testid="facecam-region-box"]');
      const startX = state.facecamRegionDraft.value!.x;
      const startW = state.facecamRegionDraft.value!.w;

      await box.trigger('keydown', { key: 'ArrowRight' });
      expect(state.facecamRegionDraft.value!.x).toBeGreaterThan(startX);

      await box.trigger('keydown', { key: '+' });
      expect(state.facecamRegionDraft.value!.w).toBeGreaterThan(startW);

      await box.trigger('keydown', { key: 'Escape' });
      expect(state.gamingFramingMode.value).toBe(false);
      expect(state.facecamRegionEditMode.value).toBe(false);
    });

    it('renders streamlined Aspect presets, single-row Save to toggle, and inline error display', async () => {
      const state = useClipperState();
      const saveSpy = vi
        .spyOn(state, 'commitGamingFramingMode')
        .mockResolvedValueOnce(false);
      const wrapper = mountFacecamView();

      await wrapper
        .find('[data-testid="facecam-aspect-16-9"]')
        .trigger('click');
      await nextTick();
      expect(state.facecamRegionAspectPreset.value).toBe('16:9');
      expect(wrapper.find('[aria-live="polite"]').text()).toContain('16:9');

      expect(wrapper.find('[data-testid="facecam-scope-source"]').text()).toBe(
        'Source Video'
      );
      expect(wrapper.find('[data-testid="facecam-scope-clip"]').text()).toBe(
        'This Clip'
      );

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
      const wrapper = mountFacecamView();

      await wrapper
        .find('[data-testid="facecam-aspect-pane"]')
        .trigger('click');
      await nextTick();
      expect(state.facecamRegionAspectPreset.value).toBe('pane');
      const matched = state.facecamRegionDraft.value!;
      expect((matched.w * 1920) / (matched.h * 1080)).toBeCloseTo(
        1080 / 672,
        2
      );
      expect(
        wrapper.find('[data-testid="facecam-pane-crop-guide"]').exists()
      ).toBe(false);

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
      const wrapper = mountFacecamView();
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

      await wrapper
        .find('[data-testid="facecam-aspect-16-9"]')
        .trigger('click');
      await nextTick();
      const lockedBox = { ...state.facecamRegionDraft.value! };
      const eHandle = wrapper.find('[data-testid="facecam-handle-e"]');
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
    });

    it('re-detects end-to-end through $fetch and displays notice banner', async () => {
      const state = useClipperState();
      const detectedBox = { x: 0.72, y: 0.71, w: 0.26, h: 0.26 };
      state.clipId.value = '0_12_ace';
      state.facecamBox.value = { x: 0.7, y: 0.7, w: 0.25, h: 0.25 };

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

      const wrapper = mountFacecamView();
      const redetectBtn = wrapper.find('[data-testid="facecam-redetect-btn"]');
      await redetectBtn.trigger('click');
      await nextTick();
      expect(redetectBtn.attributes('aria-busy')).toBe('true');

      resolveFetch({
        status: 'ok',
        folder_name: 'Gaming_VOD_12345678901',
        facecam_box: detectedBox,
        detected: true
      });
      await flushPromises();
      await nextTick();

      expect(state.sourceFacecamBox.value).toEqual(detectedBox);
      expect(state.facecamBox.value).toBeNull();
      expect(state.facecamRegionDraft.value).toEqual(detectedBox);
      expect(
        wrapper.find('[data-testid="facecam-redetect-notice"]').text()
      ).toContain('Detected facecam region');
    });

    it('re-centers Match Pane box when gamingSplitRatio changes', async () => {
      const state = useClipperState();
      state.gamingSplitRatio.value = 0.35;
      const wrapper = mountFacecamView();
      state.facecamRegionDraft.value = { x: 0.3, y: 0.3, w: 0.2, h: 0.2 };

      await wrapper
        .find('[data-testid="facecam-aspect-pane"]')
        .trigger('click');
      await nextTick();
      const initial = state.facecamRegionDraft.value!;
      const centerX = initial.x + initial.w / 2;
      const centerY = initial.y + initial.h / 2;

      state.gamingSplitRatio.value = 0.5;
      await nextTick();

      const updated = state.facecamRegionDraft.value!;
      expect((updated.w * 1920) / (updated.h * 1080)).toBeCloseTo(
        1080 / 960,
        2
      );
      expect(updated.x + updated.w / 2).toBeCloseTo(centerX, 2);
      expect(updated.y + updated.h / 2).toBeCloseTo(centerY, 2);
    });

    it('syncs Pane Crop Guide with Layout view Facecam Fill/Fit and reverts facecamMode on Cancel and Escape', async () => {
      const state = useClipperState();
      const wrapper = mountFacecamView();

      await wrapper.find('[data-testid="facecam-aspect-1-1"]').trigger('click');
      await nextTick();
      expect(
        wrapper.find('[data-testid="facecam-pane-crop-guide"]').exists()
      ).toBe(true);

      await wrapper
        .find('[data-testid="gaming-view-layout-btn"]')
        .trigger('click');
      await nextTick();
      await wrapper
        .find('[data-testid="gaming-hud-facecam-fit"]')
        .trigger('click');
      await nextTick();
      expect(state.facecamMode.value).toBe('fit');

      await wrapper
        .find('[data-testid="gaming-view-facecam-btn"]')
        .trigger('click');
      await nextTick();
      expect(
        wrapper.find('[data-testid="facecam-pane-crop-guide"]').exists()
      ).toBe(false);

      await wrapper.find('[data-testid="facecam-cancel-btn"]').trigger('click');
      await nextTick();
      expect(state.gamingFramingMode.value).toBe(false);
      expect(state.facecamMode.value).toBe('fill');

      state.enterGamingFramingMode({ view: 'layout' });
      await nextTick();
      await wrapper
        .find('[data-testid="gaming-hud-facecam-fit"]')
        .trigger('click');
      await nextTick();
      await wrapper
        .find('[data-testid="gaming-view-facecam-btn"]')
        .trigger('click');
      await nextTick();
      await wrapper
        .find('[data-testid="facecam-region-box"]')
        .trigger('keydown', { key: 'Escape' });
      await nextTick();
      expect(state.gamingFramingMode.value).toBe(false);
      expect(state.facecamMode.value).toBe('fill');
    });
  });
});
