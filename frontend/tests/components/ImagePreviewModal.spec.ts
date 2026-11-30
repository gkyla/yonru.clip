// @vitest-environment nuxt
import { describe, it, expect, afterEach } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import ImagePreviewModal from '../../app/components/editor/ImagePreviewModal.vue';

enableAutoUnmount(afterEach);

function mountPreviewModal(props: Record<string, unknown> = {}) {
  return mount(ImagePreviewModal, {
    props: {
      open: true,
      imageSrc: 'http://localhost:8000/assets/image_library/banner.png',
      imageName: 'banner.png',
      naturalWidth: 1600,
      naturalHeight: 900,
      crop: null,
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

describe('ImagePreviewModal Component', () => {
  it('renders native modal dialog semantics with read-only chrome and closes via close button, cancel, or outside click', async () => {
    const wrapper = mountPreviewModal();
    await wrapper.vm.$nextTick();

    const dialog = wrapper.find('dialog[data-testid="image-preview-modal"]');
    expect(dialog.exists()).toBe(true);
    expect(dialog.attributes('closedby')).toBe('any');
    expect(dialog.attributes('role')).toBeUndefined();
    expect(dialog.attributes('aria-modal')).toBeUndefined();

    const title = dialog.find('h1');
    expect(title.exists()).toBe(true);
    expect(title.text()).toBe('banner.png');
    expect(dialog.attributes('aria-labelledby')).toBe(title.attributes('id'));

    const headerIcon = dialog.find('[name="ri:image-line"]');
    expect(headerIcon.exists()).toBe(true);
    const headerIconParentClass =
      headerIcon.element.parentElement?.className || '';
    expect(headerIconParentClass).not.toMatch(/\bborder\b/);
    expect(headerIconParentClass).not.toMatch(/\bbg-/);

    const dimensions = dialog.find('[data-testid="image-preview-dimensions"]');
    expect(dimensions.exists()).toBe(true);
    expect(dimensions.attributes('class') || '').not.toMatch(/\bborder\b/);
    expect(dimensions.attributes('class') || '').not.toMatch(/\bbg-/);

    const closeBtn = dialog.find('[data-testid="image-preview-close-btn"]');
    expect(closeBtn.exists()).toBe(true);
    expect(closeBtn.attributes('aria-label')).toBe('Close image preview');
    expect(closeBtn.attributes('autofocus')).toBeDefined();

    // Read-only chrome: no crop, delete, zoom, or pan controls
    expect(dialog.text()).not.toContain('Crop Image');
    expect(dialog.text()).not.toContain('Delete');
    expect(dialog.text()).not.toContain('Zoom');

    // Close button emits close once
    await closeBtn.trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(1);

    // Cancel event (Esc) emits close
    await dialog.trigger('cancel');
    expect(wrapper.emitted('close')).toHaveLength(2);

    // Outside backdrop pointerdown + pointerup light-dismisses; inside click does not
    const dialogEl = dialog.element as HTMLDialogElement;
    dialogEl.getBoundingClientRect = () =>
      ({
        left: 100,
        top: 100,
        right: 500,
        bottom: 400,
        width: 400,
        height: 300,
        x: 100,
        y: 100,
        toJSON: () => ({})
      }) as DOMRect;

    dialogEl.dispatchEvent(
      new PointerEvent('pointerdown', { clientX: 250, clientY: 250 })
    );
    dialogEl.dispatchEvent(
      new PointerEvent('pointerup', { clientX: 250, clientY: 250 })
    );
    expect(wrapper.emitted('close')).toHaveLength(2);

    dialogEl.dispatchEvent(
      new PointerEvent('pointerdown', { clientX: 20, clientY: 20 })
    );
    dialogEl.dispatchEvent(
      new PointerEvent('pointerup', { clientX: 20, clientY: 20 })
    );
    expect(wrapper.emitted('close')).toHaveLength(3);
  });

  it('renders uncropped image at 100% opacity over checkerboard without upscaling small dimensions or showing crop toggle', async () => {
    const wrapper = mountPreviewModal({
      imageName: 'badge.png',
      naturalWidth: 120,
      naturalHeight: 80,
      crop: null
    });
    await wrapper.vm.$nextTick();

    expect(
      wrapper.find('[data-testid="image-preview-view-toggle"]').exists()
    ).toBe(false);
    expect(
      wrapper.find('[data-testid="image-preview-dimensions"]').text()
    ).toBe('120 x 80 px');

    const frame = wrapper.find('[data-testid="image-preview-frame"]');
    expect(frame.exists()).toBe(true);
    expect(frame.classes()).toContain('image-checkerboard');
    expect(frame.classes()).toContain('box-content');

    const frameStyle = frame.attributes('style') || '';
    expect(frameStyle).toContain('width: 120px');
    expect(frameStyle).toContain('height: 80px');
    expect(frameStyle).toContain('aspect-ratio: 120 / 80');

    const img = wrapper.find('[data-testid="image-preview-img"]');
    expect(img.exists()).toBe(true);
    expect(img.attributes('src')).toBe(
      'http://localhost:8000/assets/image_library/banner.png'
    );
    expect(img.attributes('alt')).toBe('badge.png');
    expect(img.attributes('width')).toBe('120');
    expect(img.attributes('height')).toBe('80');
    expect(img.classes()).toContain('opacity-100');

    // Large 4000x2000 image scales down to fit viewport while keeping 2:1 aspect ratio
    const largeWrapper = mountPreviewModal({
      imageName: 'hero-4k.png',
      naturalWidth: 4000,
      naturalHeight: 2000,
      crop: null
    });
    await largeWrapper.vm.$nextTick();

    const largeFrame = largeWrapper.find('[data-testid="image-preview-frame"]');
    const largeStyle = largeFrame.attributes('style') || '';
    const wMatch = /width:\s*(\d+)px/.exec(largeStyle);
    const hMatch = /height:\s*(\d+)px/.exec(largeStyle);
    expect(wMatch).not.toBeNull();
    expect(hMatch).not.toBeNull();
    const renderedW = Number(wMatch![1]);
    const renderedH = Number(hMatch![1]);
    expect(renderedW).toBeLessThan(4000);
    expect(renderedH).toBeLessThan(2000);
    expect(renderedW).toBeLessThanOrEqual(Math.round(window.innerWidth * 0.9));
    expect(renderedH).toBeLessThanOrEqual(Math.round(window.innerHeight * 0.9));
    expect(renderedW / renderedH).toBeCloseTo(2, 1);
  });

  it('defaults cropped images to Cropped view, toggles cleanly to unobstructed Original, and resets to Cropped on reopen', async () => {
    const wrapper = mountPreviewModal({
      imageName: 'cropped-banner.png',
      naturalWidth: 1200,
      naturalHeight: 600,
      crop: { x: 0.25, y: 0, width: 0.5, height: 1 }
    });
    await wrapper.vm.$nextTick();

    const toggle = wrapper.find('[data-testid="image-preview-view-toggle"]');
    expect(toggle.exists()).toBe(true);

    const croppedBtn = wrapper.find(
      '[data-testid="image-preview-mode-cropped"]'
    );
    const originalBtn = wrapper.find(
      '[data-testid="image-preview-mode-original"]'
    );
    expect(croppedBtn.attributes('aria-pressed')).toBe('true');
    expect(originalBtn.attributes('aria-pressed')).toBe('false');
    expect(
      wrapper.find('[data-testid="image-preview-dimensions"]').text()
    ).toBe('600 x 600 px');

    const frame = wrapper.find('[data-testid="image-preview-frame"]');
    expect(frame.attributes('style')).toContain('aspect-ratio: 600 / 600');

    const img = wrapper.find('[data-testid="image-preview-img"]');
    expect(img.attributes('style')).toContain('left: -50%');
    expect(img.attributes('style')).toContain('width: 200%');

    // Switch to Original -> unobstructed full frame
    await originalBtn.trigger('click');
    expect(croppedBtn.attributes('aria-pressed')).toBe('false');
    expect(originalBtn.attributes('aria-pressed')).toBe('true');
    expect(
      wrapper.find('[data-testid="image-preview-dimensions"]').text()
    ).toBe('1200 x 600 px');
    expect(
      wrapper.find('[data-testid="image-preview-frame"]').attributes('style')
    ).toContain('aspect-ratio: 1200 / 600');
    expect(
      wrapper.find('[data-testid="image-preview-img"]').attributes('style')
    ).toBeUndefined();

    // Reopen resets to Cropped
    await wrapper.setProps({ open: false });
    await wrapper.vm.$nextTick();
    await wrapper.setProps({ open: true });
    await wrapper.vm.$nextTick();

    expect(
      wrapper
        .find('[data-testid="image-preview-mode-cropped"]')
        .attributes('aria-pressed')
    ).toBe('true');
    expect(
      wrapper.find('[data-testid="image-preview-dimensions"]').text()
    ).toBe('600 x 600 px');
  });

  it('handles empty image source, loading state, and broken image error with Retry recovery', async () => {
    const emptyWrapper = mountPreviewModal({ imageSrc: '' });
    await emptyWrapper.vm.$nextTick();

    expect(
      emptyWrapper.find('[data-testid="image-preview-empty"]').exists()
    ).toBe(true);
    expect(
      emptyWrapper.find('[data-testid="image-preview-empty"]').text()
    ).toContain('No image source available.');
    expect(
      emptyWrapper.find('[data-testid="image-preview-img"]').exists()
    ).toBe(false);

    const wrapper = mountPreviewModal();
    await wrapper.vm.$nextTick();

    expect(wrapper.find('[data-testid="image-preview-loading"]').exists()).toBe(
      true
    );

    await wrapper.find('[data-testid="image-preview-img"]').trigger('load');
    expect(wrapper.find('[data-testid="image-preview-loading"]').exists()).toBe(
      false
    );

    await wrapper.find('[data-testid="image-preview-img"]').trigger('error');
    const errorEl = wrapper.find('[data-testid="image-preview-error"]');
    expect(errorEl.exists()).toBe(true);
    expect(errorEl.attributes('role')).toBe('alert');
    expect(errorEl.text()).toContain('Unable to load this image.');
    expect(wrapper.find('[data-testid="image-preview-img"]').exists()).toBe(
      false
    );

    await wrapper
      .find('[data-testid="image-preview-retry-btn"]')
      .trigger('click');
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-testid="image-preview-error"]').exists()).toBe(
      false
    );
    expect(wrapper.find('[data-testid="image-preview-img"]').exists()).toBe(
      true
    );
    expect(wrapper.find('[data-testid="image-preview-loading"]').exists()).toBe(
      true
    );
  });

  it('preserves dimensions, image, and crop toggle during close transition when parent clears fallback props', async () => {
    const wrapper = mountPreviewModal({
      open: true,
      imageSrc: 'http://localhost:8000/assets/image_library/banner.png',
      imageName: 'banner.png',
      naturalWidth: 1600,
      naturalHeight: 900,
      crop: { x: 0.25, y: 0, width: 0.5, height: 1 }
    });
    await flushPromises();

    let resolveExit: (() => void) | undefined;
    const dialogEl = wrapper.find('dialog[data-testid="image-preview-modal"]')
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
      imageSrc: '',
      imageName: '',
      naturalWidth: 540,
      naturalHeight: 540,
      crop: null
    });
    await wrapper.vm.$nextTick();

    expect(
      wrapper.find('[data-testid="image-preview-dimensions"]').text()
    ).toBe('800 x 900 px');
    expect(wrapper.find('h1').text()).toBe('banner.png');
    expect(wrapper.find('[data-testid="image-preview-empty"]').exists()).toBe(
      false
    );
    expect(
      wrapper.find('[data-testid="image-preview-img"]').attributes('src')
    ).toBe('http://localhost:8000/assets/image_library/banner.png');
    expect(
      wrapper.find('[data-testid="image-preview-view-toggle"]').exists()
    ).toBe(true);

    resolveExit?.();
    await flushPromises();
    expect(
      wrapper.find('[data-testid="image-preview-dimensions"]').exists()
    ).toBe(false);
  });
});
