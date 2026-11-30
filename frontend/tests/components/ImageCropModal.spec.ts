// @vitest-environment nuxt
import { describe, it, expect, afterEach } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import ImageCropModal from '../../app/components/editor/ImageCropModal.vue';

enableAutoUnmount(afterEach);

function mountCropModal(props: Record<string, unknown> = {}) {
  return mount(ImageCropModal, {
    props: {
      open: true,
      mode: 'add',
      imageSrc: 'http://localhost:8000/assets/image_library/banner.png',
      imageName: 'banner.png',
      naturalWidth: 1600,
      naturalHeight: 900,
      initialCrop: null,
      ...props
    },
    global: {
      stubs: {
        Icon: true,
        NuxtIcon: true
      }
    }
  });
}

describe('ImageCropModal Component', () => {
  it('renders native dialog with closedby="any" and no redundant ARIA dialog attributes', () => {
    const addWrapper = mountCropModal({ mode: 'add' });
    const dialog = addWrapper.find('dialog[data-testid="image-crop-modal"]');
    expect(dialog.exists()).toBe(true);
    expect(dialog.attributes('closedby')).toBe('any');
    expect(dialog.attributes('aria-labelledby')).toBe('image-crop-modal-title');
    expect(dialog.attributes('role')).toBeUndefined();
    expect(dialog.attributes('aria-modal')).toBeUndefined();
    expect(
      addWrapper.find('[data-testid="image-crop-apply-btn"]').text()
    ).toContain('Add to Timeline');

    const headerIcon = dialog.find('[name="ri:crop-line"]');
    expect(headerIcon.exists()).toBe(true);
    const headerIconParentClass =
      headerIcon.element.parentElement?.className || '';
    expect(headerIconParentClass).not.toMatch(/\bborder\b/);
    expect(headerIconParentClass).not.toMatch(/\bbg-/);

    const readout = addWrapper.find('[data-testid="crop-pixel-readout"]');
    expect(readout.exists()).toBe(true);
    expect(readout.attributes('class') || '').not.toMatch(/\bborder\b/);
    expect(readout.attributes('class') || '').not.toMatch(/\bbg-/);

    const editWrapper = mountCropModal({ mode: 'edit' });
    expect(
      editWrapper.find('[data-testid="image-crop-apply-btn"]').text()
    ).toContain('Apply Crop');
  });

  it('computes centered 1:1 preset crop on a 1600x900 image and updates pixel readout', async () => {
    const wrapper = mountCropModal({
      naturalWidth: 1600,
      naturalHeight: 900
    });

    await wrapper.find('[data-testid="crop-preset-1-1"]').trigger('click');
    expect(wrapper.find('[data-testid="crop-pixel-readout"]').text()).toContain(
      '900 x 900 px'
    );

    await wrapper.find('[data-testid="image-crop-apply-btn"]').trigger('click');
    const emitted = wrapper.emitted('apply')?.[0]?.[0] as {
      x: number;
      y: number;
      width: number;
      height: number;
    };
    expect(emitted).toBeTruthy();
    expect(emitted.width).toBeCloseTo(900 / 1600, 3);
    expect(emitted.height).toBeCloseTo(1, 3);
    expect(emitted.x).toBeCloseTo((1 - 900 / 1600) / 2, 3);
    expect(emitted.y).toBeCloseTo(0, 3);
  });

  it('resets to uncropped full frame via Reset Crop and emits null on Apply', async () => {
    const wrapper = mountCropModal({
      initialCrop: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 }
    });

    await wrapper.find('[data-testid="crop-reset-btn"]').trigger('click');
    expect(wrapper.find('[data-testid="crop-pixel-readout"]').text()).toContain(
      '1600 x 900 px'
    );

    await wrapper.find('[data-testid="image-crop-apply-btn"]').trigger('click');
    expect(wrapper.emitted('apply')?.[0]).toEqual([null]);
  });

  it('supports numeric crop inputs, keyboard Arrow nudging, and Cancel close', async () => {
    const wrapper = mountCropModal({
      naturalWidth: 1000,
      naturalHeight: 1000
    });

    const wInput = wrapper.find('[data-testid="crop-input-w"]');
    const hInput = wrapper.find('[data-testid="crop-input-h"]');
    await wInput.setValue(50);
    await hInput.setValue(40);

    const cropBox = wrapper.find('[data-testid="crop-selection-box"]');
    await cropBox.trigger('keydown', { key: 'ArrowRight', shiftKey: true });

    await wrapper.find('[data-testid="image-crop-apply-btn"]').trigger('click');
    const emitted = wrapper.emitted('apply')?.[0]?.[0] as {
      x: number;
      y: number;
      width: number;
      height: number;
    };
    expect(emitted.x).toBeCloseTo(0.05, 3);
    expect(emitted.y).toBeCloseTo(0, 3);
    expect(emitted.width).toBeCloseTo(0.5, 3);
    expect(emitted.height).toBeCloseTo(0.4, 3);

    await wrapper
      .find('[data-testid="image-crop-cancel-btn"]')
      .trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(1);
  });

  it('preserves locked preset aspect ratio when dragging below minimum size on portrait images', async () => {
    const wrapper = mountCropModal({
      naturalWidth: 1080,
      naturalHeight: 1920
    });

    await wrapper.find('[data-testid="crop-preset-16-9"]').trigger('click');
    const stage = wrapper.find('.image-checkerboard').element as HTMLElement;
    stage.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 202.5,
        height: 360,
        right: 202.5,
        bottom: 360
      }) as DOMRect;

    const seHandle = wrapper.find(
      'button[aria-label="Resize bottom right corner"]'
    );
    await seHandle.trigger('pointerdown', { clientX: 202.5, clientY: 200 });
    window.dispatchEvent(
      new PointerEvent('pointermove', { clientX: 1, clientY: 1 })
    );
    window.dispatchEvent(new PointerEvent('pointerup'));
    await wrapper.vm.$nextTick();

    await wrapper.find('[data-testid="image-crop-apply-btn"]').trigger('click');
    const emitted = wrapper.emitted('apply')?.[0]?.[0] as {
      x: number;
      y: number;
      width: number;
      height: number;
    };
    expect(emitted).toBeTruthy();
    expect(emitted.width).toBeGreaterThanOrEqual(0.05);
    expect(emitted.height).toBeGreaterThanOrEqual(0.05);
    const actualAspect = (emitted.width * 1080) / (emitted.height * 1920);
    expect(actualAspect).toBeCloseTo(16 / 9, 2);
  });

  it('preserves dimensions, image metadata, and mode during close transition when parent clears fallback props', async () => {
    const wrapper = mountCropModal({
      open: true,
      mode: 'edit',
      imageSrc: 'http://localhost:8000/assets/image_library/banner.png',
      imageName: 'banner.png',
      naturalWidth: 1600,
      naturalHeight: 900,
      initialCrop: { x: 0.25, y: 0, width: 0.5, height: 1 }
    });
    await flushPromises();

    let resolveExit: (() => void) | undefined;
    const dialogEl = wrapper.find('dialog[data-testid="image-crop-modal"]')
      .element as HTMLDialogElement;
    dialogEl.getAnimations = () =>
      [
        {
          finished: new Promise<void>(resolve => {
            resolveExit = resolve;
          })
        } as unknown as Animation
      ] as Animation[];

    await wrapper.setProps({
      open: false,
      mode: 'add',
      imageSrc: '',
      imageName: '',
      naturalWidth: 540,
      naturalHeight: 540,
      initialCrop: null
    });
    await wrapper.vm.$nextTick();

    expect(wrapper.find('[data-testid="crop-pixel-readout"]').text()).toBe(
      '800 x 900 px'
    );
    expect(
      wrapper.find('dialog[data-testid="image-crop-modal"]').text()
    ).toContain('banner.png (1600 x 900 px)');
    expect(wrapper.find('img').attributes('src')).toBe(
      'http://localhost:8000/assets/image_library/banner.png'
    );
    expect(
      wrapper.find('[data-testid="image-crop-apply-btn"]').text()
    ).toContain('Apply Crop');

    resolveExit?.();
    await flushPromises();
    expect(wrapper.find('[data-testid="crop-pixel-readout"]').exists()).toBe(
      false
    );
  });
});
