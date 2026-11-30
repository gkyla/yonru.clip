// @vitest-environment nuxt
import { describe, it, expect, afterEach } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import ImageLibraryPopover from '../../app/components/editor/ImageLibraryPopover.vue';
import type {
  DuplicateImagePrompt,
  ImageLibraryItem
} from '../../app/types/clipper';

enableAutoUnmount(afterEach);

const sampleItems: ImageLibraryItem[] = [
  {
    id: 'img-1',
    name: 'channel_badge.png',
    filename: 'channel_badge.png',
    url: '/assets/image_library/channel_badge.png',
    src: 'http://localhost:8000/assets/image_library/channel_badge.png',
    width: 800,
    height: 400,
    mime_type: 'image/png',
    size: 42000,
    created_at: 1700000100
  },
  {
    id: 'img-2',
    name: 'subscribe_arrow.webp',
    filename: 'subscribe_arrow.webp',
    url: '/assets/image_library/subscribe_arrow.webp',
    src: 'http://localhost:8000/assets/image_library/subscribe_arrow.webp',
    width: 512,
    height: 512,
    mime_type: 'image/webp',
    size: 18400,
    created_at: 1700000200
  }
];

function mountPopover(props: Record<string, unknown> = {}) {
  return mount(ImageLibraryPopover, {
    props: {
      modelValue: true,
      items: sampleItems,
      loading: false,
      error: null,
      duplicatePrompt: null,
      ...props
    },
    global: {
      stubs: {
        Icon: true,
        NuxtIcon: true,
        Teleport: true
      }
    }
  });
}

describe('ImageLibraryPopover Component', () => {
  it('renders a 2-column checkerboard thumbnail grid with dimensions and emits insert, crop-and-add, and delete', async () => {
    const wrapper = mountPopover();

    const grid = wrapper.find('[data-testid="image-library-grid"]');
    expect(grid.exists()).toBe(true);
    expect(grid.classes()).toContain('grid-cols-2');

    const cards = wrapper.findAll('[data-testid="image-library-item"]');
    expect(cards).toHaveLength(2);
    expect(cards[0]?.find('.image-checkerboard').exists()).toBe(true);

    const img = cards[0]!.find('img');
    expect(img.attributes('src')).toBe(sampleItems[0]!.src);
    expect(img.attributes('alt')).toBe('channel_badge.png');
    expect(cards[0]!.text()).toContain('channel_badge.png');
    expect(cards[0]!.text()).toContain('800 x 400');

    // Click main tile -> insert
    await cards[0]!
      .find('[data-testid="image-library-insert-btn"]')
      .trigger('click');
    expect(wrapper.emitted('insert')?.[0]).toEqual([sampleItems[0]]);

    // Click Crop & Add -> crop-and-add without another insert
    await cards[1]!
      .find('[data-testid="image-library-crop-add-btn"]')
      .trigger('click');
    expect(wrapper.emitted('insert')?.length).toBe(1);
    expect(wrapper.emitted('crop-and-add')?.[0]).toEqual([sampleItems[1]]);

    // Click Delete -> delete(id)
    await cards[0]!
      .find('[data-testid="image-library-delete-btn"]')
      .trigger('click');
    expect(wrapper.emitted('delete')?.[0]).toEqual(['img-1']);
  });

  it('filters items via search and offers clear-search recovery on zero matches', async () => {
    const wrapper = mountPopover();

    const searchInput = wrapper.find('[data-testid="image-library-search"]');
    await searchInput.setValue('arrow');
    expect(wrapper.findAll('[data-testid="image-library-item"]')).toHaveLength(
      1
    );
    expect(wrapper.text()).toContain('subscribe_arrow.webp');

    await searchInput.setValue('nonexistent');
    expect(wrapper.findAll('[data-testid="image-library-item"]')).toHaveLength(
      0
    );
    expect(wrapper.text()).toContain('nonexistent');

    const clearBtn = wrapper.find(
      '[data-testid="image-library-clear-search-btn"]'
    );
    expect(clearBtn.exists()).toBe(true);
    await clearBtn.trigger('click');
    expect(wrapper.findAll('[data-testid="image-library-item"]')).toHaveLength(
      2
    );
  });

  it('renders loading, error with retry, and empty states cleanly', async () => {
    const loadingWrapper = mountPopover({ loading: true, items: [] });
    expect(loadingWrapper.text()).toContain('Loading image library');

    const errorWrapper = mountPopover({
      loading: false,
      items: [],
      error: 'Could not reach backend.'
    });
    expect(errorWrapper.text()).toContain('Could not reach backend.');
    await errorWrapper
      .find('[data-testid="image-library-retry-btn"]')
      .trigger('click');
    expect(errorWrapper.emitted('retry')).toHaveLength(1);

    const emptyWrapper = mountPopover({
      loading: false,
      items: [],
      error: null
    });
    expect(emptyWrapper.text()).toContain('Image Library is empty');
    await emptyWrapper
      .find('[data-testid="image-library-empty-upload-btn"]')
      .trigger('click');
    expect(emptyWrapper.emitted('trigger-upload')).toHaveLength(1);
  });

  it('renders duplicate prompt actions and handles Escape for prompt cancellation and popover close', async () => {
    const duplicatePrompt: DuplicateImagePrompt = {
      file: new File(['img'], 'channel_badge.png', { type: 'image/png' }),
      existingItem: sampleItems[0]!
    };

    const dupWrapper = mountPopover({ duplicatePrompt });
    const dialog = dupWrapper.find(
      '[data-testid="image-duplicate-confirm-dialog"]'
    );
    expect(dialog.exists()).toBe(true);
    expect(dialog.text()).toContain('channel_badge.png');

    await dupWrapper
      .find('[data-testid="image-duplicate-use-existing-btn"]')
      .trigger('click');
    expect(dupWrapper.emitted('confirm-use-existing')).toHaveLength(1);

    await dupWrapper
      .find('[data-testid="image-duplicate-replace-btn"]')
      .trigger('click');
    expect(dupWrapper.emitted('confirm-replace')).toHaveLength(1);

    await dupWrapper
      .find('[data-testid="image-duplicate-cancel-btn"]')
      .trigger('click');
    expect(dupWrapper.emitted('cancel-duplicate')).toHaveLength(1);

    // Pressing Escape when duplicate prompt is open cancels prompt instead of closing popover
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(dupWrapper.emitted('cancel-duplicate')).toHaveLength(2);
    expect(dupWrapper.emitted('close')).toBeUndefined();

    // Pressing Escape when duplicate prompt is null closes the popover
    await dupWrapper.setProps({ duplicatePrompt: null });
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(dupWrapper.emitted('close')).toHaveLength(1);
  });
});
