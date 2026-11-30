import { describe, it, expect, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import TimelinePropertiesInspector from '../../app/components/editor/TimelinePropertiesInspector.vue';
import { ref, reactive } from 'vue';

const mockClipperState = vi.hoisted(() => ({
  value: null as {
    timelineTracks: {
      value: Array<{
        id: string;
        name: string;
        type: 'text' | 'image' | 'video' | 'audio';
        items: Array<{ id: string; start: number; duration: number }>;
      }>;
    };
  } | null
}));

vi.mock('../../app/composables/useClipperState', async importOriginal => {
  const actual =
    await importOriginal<
      typeof import('../../app/composables/useClipperState')
    >();
  return {
    ...actual,
    useClipperState: () => mockClipperState.value
  };
});

const globalMountOptions = {
  stubs: {
    Icon: true,
    NuxtIcon: true,
    Teleport: true
  }
};

describe('TimelinePropertiesInspector Component', () => {
  it('does not render when item is null', () => {
    const wrapper = mount(TimelinePropertiesInspector, {
      props: {
        modelValue: null
      },
      global: globalMountOptions
    });

    expect(wrapper.find('div.fixed').exists()).toBe(false);
  });

  it('renders properties panel when text item is provided', () => {
    const item = {
      id: 'text-1',
      content: 'Hello World',
      start: 1.5,
      duration: 3.0,
      font: 'Inter',
      fontSize: 80,
      color: '#FFFFFF'
    };

    const wrapper = mount(TimelinePropertiesInspector, {
      props: {
        modelValue: item
      },
      global: globalMountOptions
    });

    expect(wrapper.text()).toContain('Properties');
    expect(wrapper.text()).toContain('Timing & Spacing');
    expect(wrapper.text()).toContain('Typography');
    expect(wrapper.text()).toContain('Colors & Borders');
    expect(wrapper.find('textarea').element.value).toBe('Hello World');
  });

  it('transforms text content to uppercase, lowercase, and title case', async () => {
    const item = {
      id: 'text-1',
      content: 'hello world',
      start: 0,
      duration: 2
    };

    const wrapper = mount(TimelinePropertiesInspector, {
      props: {
        modelValue: item
      },
      global: globalMountOptions
    });

    const buttons = wrapper.findAll('button');
    const upperBtn = buttons.find(b => b.text() === 'UPPER');
    const lowerBtn = buttons.find(b => b.text() === 'lower');
    const titleBtn = buttons.find(b => b.text() === 'Title');

    expect(upperBtn).toBeDefined();
    expect(lowerBtn).toBeDefined();
    expect(titleBtn).toBeDefined();

    await upperBtn!.trigger('click');
    expect(item.content).toBe('HELLO WORLD');

    await lowerBtn!.trigger('click');
    expect(item.content).toBe('hello world');

    await titleBtn!.trigger('click');
    expect(item.content).toBe('Hello World');
  });

  it('emits close event when close button is clicked', async () => {
    const item = {
      id: 'text-1',
      content: 'Test close',
      start: 0,
      duration: 2
    };

    const wrapper = mount(TimelinePropertiesInspector, {
      props: {
        modelValue: item
      },
      global: globalMountOptions
    });

    const closeBtn = wrapper.find(
      'button[aria-label="Close"], button:has(.ri-close-line), button:has(svg)'
    );
    // Find button with close icon
    const headerBtns = wrapper.findAll('div.border-b button');
    const closeIconBtn = headerBtns[headerBtns.length - 1];

    await closeIconBtn?.trigger('click');
    expect(wrapper.emitted('close')).toBeTruthy();
  });

  it('shows blank zone snap buttons only when videoLayout is landscape', async () => {
    const item = {
      id: 'text-1',
      content: 'Snap Test',
      start: 0,
      duration: 2,
      y: 500
    };

    const verticalWrapper = mount(TimelinePropertiesInspector, {
      props: {
        modelValue: item,
        videoLayout: 'vertical'
      },
      global: globalMountOptions
    });

    expect(verticalWrapper.text()).not.toContain('Blank Zone Snap');

    const landscapeWrapper = mount(TimelinePropertiesInspector, {
      props: {
        modelValue: item,
        videoLayout: 'landscape'
      },
      global: globalMountOptions
    });

    expect(landscapeWrapper.text()).toContain('Blank Zone Snap');
    const snapTopBtn = landscapeWrapper
      .findAll('button')
      .find(b => b.text().includes('Snap Top Zone'));
    expect(snapTopBtn).toBeDefined();
    await snapTopBtn!.trigger('click');
    expect(item.y).toBe(328);
  });

  it('handles toggle stroke and background toggles', async () => {
    const item = reactive({
      id: 'text-1',
      content: 'Stroke Test',
      start: 0,
      duration: 2,
      showStroke: false,
      showBackground: false
    });

    const wrapper = mount(TimelinePropertiesInspector, {
      props: {
        modelValue: item
      },
      global: globalMountOptions
    });

    const strokeSpan = wrapper
      .findAll('span')
      .find(s => s.text() === 'Show Stroke');
    expect(strokeSpan).toBeDefined();
    const strokeBtn =
      strokeSpan!.element.parentElement!.querySelector('button');
    expect(strokeBtn).toBeDefined();
    strokeBtn!.click();
    expect(item.showStroke).toBe(true);

    const bgSpan = wrapper
      .findAll('span')
      .find(s => s.text() === 'Show Background');
    expect(bgSpan).toBeDefined();
    const bgBtn = bgSpan!.element.parentElement!.querySelector('button');
    expect(bgBtn).toBeDefined();
    bgBtn!.click();
    expect(item.showBackground).toBe(true);
  });

  it('emits delete event when Delete Text button is clicked', async () => {
    const item = {
      id: 'text-1',
      content: 'Delete Me',
      start: 0,
      duration: 2
    };

    const wrapper = mount(TimelinePropertiesInspector, {
      props: {
        modelValue: item
      },
      global: globalMountOptions
    });

    const deleteBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Delete Text'));
    expect(deleteBtn).toBeDefined();
    await deleteBtn!.trigger('click');
    expect(wrapper.emitted('delete')).toBeTruthy();
  });

  describe('Text Track Cover-Slide Inspired Mode', () => {
    it('renders 4 mini tabs and modern header when trackId is text', () => {
      const item = {
        id: 'text-1',
        type: 'text',
        content: 'Cover Style Text',
        start: 1.0,
        duration: 3.5,
        color: '#fbbf24'
      };

      const wrapper = mount(TimelinePropertiesInspector, {
        props: {
          modelValue: item,
          trackId: 'text'
        },
        global: globalMountOptions
      });

      // Modern header shows text snippet
      expect(wrapper.text()).toContain('Text');
      expect(wrapper.text()).toContain('"Cover Style Text"');

      // Four segmented mini tabs
      expect(wrapper.text()).toContain('Text');
      expect(wrapper.text()).toContain('Style');
      expect(wrapper.text()).toContain('Box');
      expect(wrapper.text()).toContain('Layout');

      // Default active tab is 'text'
      expect(wrapper.text()).toContain('Capitalization');
      expect(wrapper.text()).toContain('Timeline Timing');
      expect(wrapper.find('textarea').element.value).toBe('Cover Style Text');
    });

    it('navigates across tabs and updates style, box, and layout', async () => {
      const item = reactive({
        id: 'text-1',
        type: 'text',
        content: 'Interactive Text',
        start: 2.0,
        duration: 4.0,
        font: 'Inter',
        fontSize: 90,
        showStroke: false,
        strokeWidth: 4,
        showBackground: false,
        backgroundColor: '#000000',
        align: 'center',
        x: 540,
        y: 960
      });

      const wrapper = mount(TimelinePropertiesInspector, {
        props: {
          modelValue: item,
          trackId: 'text',
          videoLayout: 'landscape'
        },
        global: globalMountOptions
      });

      // Tab navigation buttons
      const tabButtons = wrapper.findAll('div.flex.bg-white\\/5 button');
      expect(tabButtons.length).toBe(4);

      // Switch to Style tab (index 1)
      await tabButtons[1]?.trigger('click');
      expect(wrapper.text()).toContain('Font Family');
      expect(wrapper.text()).toContain('Text Color');
      expect(wrapper.text()).toContain('Enable Outline');
      expect(wrapper.text()).toContain('Enable Shadow');

      // Switch to Box tab (index 2)
      await tabButtons[2]?.trigger('click');
      expect(wrapper.text()).toContain('Enable Background Box');

      // Switch to Layout tab (index 3)
      await tabButtons[3]?.trigger('click');
      expect(wrapper.text()).toContain('Text Alignment');
      expect(wrapper.text()).toContain(
        'Drag overlay in video canvas to position'
      );
      expect(wrapper.text()).toContain('Blank Zone Snap');
    });

    it('handles capitalization and text transform in text tab', async () => {
      const item = reactive({
        id: 'text-1',
        type: 'text',
        content: 'quick brown fox',
        textTransform: 'none'
      });

      const wrapper = mount(TimelinePropertiesInspector, {
        props: {
          modelValue: item,
          trackId: 'text'
        },
        global: globalMountOptions
      });

      const buttons = wrapper.findAll('button');
      const uppercaseBtn = buttons.find(b => b.text() === 'AA');
      const capitalizeBtn = buttons.find(b => b.text() === 'Aa');

      expect(uppercaseBtn).toBeDefined();
      expect(capitalizeBtn).toBeDefined();

      await uppercaseBtn!.trigger('click');
      expect(item.textTransform).toBe('uppercase');
      expect(item.content).toBe('QUICK BROWN FOX');

      await capitalizeBtn!.trigger('click');
      expect(item.textTransform).toBe('capitalize');
      expect(item.content).toBe('Quick Brown Fox');
    });

    it('displays and edits global timeline Start offset by Cover Slide duration when active', async () => {
      const layer1 = reactive({
        id: 'text-1',
        type: 'text',
        content: 'Layer 1',
        start: 0,
        duration: 5
      });

      const wrapper = mount(TimelinePropertiesInspector, {
        props: {
          modelValue: layer1,
          trackId: 'text',
          coverEnabled: true,
          coverDuration: 1.5
        },
        global: globalMountOptions
      });

      expect(wrapper.text()).toContain('1.5s to 6.5s');
      const inputs = wrapper.findAll('input[type="number"]');
      expect((inputs[0]!.element as HTMLInputElement).value).toBe('1.5');
      expect((inputs[1]!.element as HTMLInputElement).value).toBe('5');

      // Editing Start on global timeline to 6.5s stores relative start = 5.0s
      await inputs[0]!.setValue('6.5');
      expect(layer1.start).toBe(5);
      expect(wrapper.text()).toContain('6.5s to 11.5s');
    });

    it('permits audio items to reach minimum 0.0s and binds start in absolute global seconds', async () => {
      const audioItem = reactive({
        id: 'audio-1',
        type: 'audio',
        name: 'intro.mp3',
        start: 0,
        duration: 4
      });

      const wrapper = mount(TimelinePropertiesInspector, {
        props: {
          modelValue: audioItem,
          trackId: 'audio',
          coverEnabled: true,
          coverDuration: 3.0
        },
        global: globalMountOptions
      });

      const startInput = wrapper.find('input[type="number"]');
      expect(startInput.exists()).toBe(true);

      // Minimum bound must be 0 for audio items, NOT coverDuration (3.0s)
      expect(startInput.attributes('min')).toBe('0');
      expect((startInput.element as HTMLInputElement).value).toBe('0');

      // Modifying audio start directly persists absolute global timestamp
      await startInput.setValue('1.5');
      expect(audioItem.start).toBe(1.5);

      await startInput.setValue('0');
      expect(audioItem.start).toBe(0);
    });

    describe('Timeline Audio Layer Mode', () => {
      it('renders dedicated audio header, Timing & Spacing only, and Delete Audio button', async () => {
        const audioItem = reactive({
          id: 'audio-1',
          type: 'audio',
          name: 'ambient-music.mp3',
          start: 0,
          duration: 10
        });

        const wrapper = mount(TimelinePropertiesInspector, {
          props: {
            modelValue: audioItem,
            trackId: 'audio',
            videoLayout: 'landscape'
          },
          global: globalMountOptions
        });

        // Header shows emerald audio identity and file name
        expect(wrapper.text()).toContain('Audio');
        expect(wrapper.text()).toContain('"ambient-music.mp3"');
        expect(wrapper.text()).not.toContain('LINKED');
        expect(wrapper.text()).not.toContain('CUSTOM');

        // Timing & Spacing accordion exists with Start and Duration inputs
        expect(wrapper.text()).toContain('Timing & Spacing');
        expect(wrapper.text()).toContain('Start (s)');
        expect(wrapper.text()).toContain('Duration (s)');

        // Text controls are completely suppressed
        expect(wrapper.find('textarea').exists()).toBe(false);
        expect(wrapper.text()).not.toContain('Text Content');
        expect(wrapper.text()).not.toContain('UPPER');
        expect(wrapper.text()).not.toContain('lower');
        expect(wrapper.text()).not.toContain('Title');
        expect(wrapper.text()).not.toContain('Alignment');

        // Blank Zone Snap is suppressed despite videoLayout === landscape
        expect(wrapper.text()).not.toContain('Blank Zone Snap');

        // Styling accordions are suppressed
        expect(wrapper.text()).not.toContain('Typography');
        expect(wrapper.text()).not.toContain('Colors & Borders');
        expect(wrapper.text()).not.toContain('Background Box');
        expect(wrapper.text()).not.toContain('Text Shadows');
        expect(wrapper.text()).not.toContain('Reset to Global Style');
        expect(wrapper.text()).not.toContain('Save as Default Style');

        // Delete button says 'Delete Audio'
        const deleteBtn = wrapper
          .findAll('button')
          .find(b => b.text().includes('Delete Audio'));
        expect(deleteBtn).toBeDefined();

        await deleteBtn!.trigger('click');
        expect(wrapper.emitted('delete')).toBeTruthy();
      });

      it('immune to legacy content property and treats audio as pure Timing & Spacing', () => {
        const legacyAudioItem = reactive({
          id: 'audio-2',
          type: 'audio',
          name: 'beat.wav',
          content: '',
          start: 1.0,
          duration: 5.0
        });

        const wrapper = mount(TimelinePropertiesInspector, {
          props: {
            modelValue: legacyAudioItem,
            trackId: 'audio'
          },
          global: globalMountOptions
        });

        expect(wrapper.find('textarea').exists()).toBe(false);
        expect(wrapper.text()).not.toContain('Typography');
        expect(wrapper.text()).not.toContain('Colors & Borders');
        expect(wrapper.text()).toContain('Delete Audio');
      });

      it('recognizes multi-track text-2 and audio-2 trackIds cleanly', () => {
        const secondaryTextItem = reactive({
          id: 'txt-sec',
          content: 'Upper Track Text',
          start: 0,
          duration: 3
        });

        const textWrapper = mount(TimelinePropertiesInspector, {
          props: {
            modelValue: secondaryTextItem,
            trackId: 'text-2'
          },
          global: globalMountOptions
        });
        expect(textWrapper.text()).toContain('Delete Text');
        expect(textWrapper.text()).toContain('Capitalization');

        const secondaryAudioItem = reactive({
          id: 'aud-sec',
          name: 'sfx-layer.mp3',
          start: 1,
          duration: 2
        });

        const audioWrapper = mount(TimelinePropertiesInspector, {
          props: {
            modelValue: secondaryAudioItem,
            trackId: 'audio-2'
          },
          global: globalMountOptions
        });
        expect(audioWrapper.text()).toContain('Delete Audio');
        expect(audioWrapper.find('textarea').exists()).toBe(false);
      });

      it('prevents editing start or duration to overlap another item on the same track', async () => {
        const firstText = reactive({
          id: 'txt-first',
          type: 'text' as const,
          content: 'First',
          start: 0,
          duration: 2
        });
        const secondText = reactive({
          id: 'txt-second',
          type: 'text' as const,
          content: 'Second',
          start: 3,
          duration: 2
        });
        mockClipperState.value = {
          timelineTracks: ref([
            {
              id: 'text',
              name: 'Text 1',
              type: 'text',
              items: [firstText, secondText]
            },
            { id: 'video', name: 'Main Video', type: 'video', items: [] },
            { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
          ])
        };

        try {
          const wrapper = mount(TimelinePropertiesInspector, {
            props: {
              modelValue: firstText,
              trackId: 'text',
              coverEnabled: false,
              coverDuration: 0
            },
            global: globalMountOptions
          });

          const inputs = wrapper.findAll('input[type="number"]');
          // Moving start to 2.0 (2.0 + 2.0 = 4.0) overlaps [3, 5] -> rejected
          await inputs[0]!.setValue('2');
          expect(firstText.start).toBe(0);

          // Extending duration to 4.0 (0 + 4.0 = 4.0) overlaps [3, 5] -> rejected
          await inputs[1]!.setValue('4');
          expect(firstText.duration).toBe(2);

          // Extending duration to 2.5 (0 + 2.5 = 2.5 < 3) is allowed
          await inputs[1]!.setValue('2.5');
          expect(firstText.duration).toBe(2.5);
        } finally {
          mockClipperState.value = null;
        }
      });
    });

    describe('Timeline Image Layer Inspector Mode', () => {
      it('renders cyan Image header, checkerboard preview, proportional W/H inputs, quick layout actions, crop controls, opacity, and Delete Image', async () => {
        const commitSpy = vi.fn();
        const imageItem = reactive({
          id: 'img-insp-1',
          assetId: 'asset-1',
          type: 'image' as const,
          name: 'promo_badge.png',
          src: 'http://localhost:8000/assets/image_library/promo_badge.png',
          start: 1,
          duration: 5,
          x: 270,
          y: 790,
          width: 540,
          height: 270,
          naturalWidth: 1200,
          naturalHeight: 600,
          opacity: 0.85,
          crop: { x: 0.25, y: 0, width: 0.5, height: 1 } // effective 600x600 => 1:1 ratio!
        });
        // Update height to match cropped 1:1 ratio initially (540x540)
        imageItem.height = 540;

        mockClipperState.value = {
          timelineTracks: ref([
            { id: 'text', name: 'Text 1', type: 'text', items: [] },
            {
              id: 'image',
              name: 'Image 1',
              type: 'image',
              items: [imageItem]
            },
            { id: 'video', name: 'Main Video', type: 'video', items: [] },
            { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
          ]),
          commitToHistory: commitSpy
        } as unknown as typeof mockClipperState.value;

        try {
          const wrapper = mount(TimelinePropertiesInspector, {
            props: {
              modelValue: imageItem,
              trackId: 'image'
            },
            global: globalMountOptions
          });

          expect(wrapper.text()).toContain('Image');
          expect(wrapper.text()).toContain('promo_badge.png');
          expect(wrapper.text()).toContain('1200 x 600 px');
          expect(wrapper.text()).toContain('Cropped');
          expect(wrapper.text()).toContain('85%');
          expect(wrapper.text()).toContain('Delete Image');
          expect(wrapper.text()).not.toContain('LINKED');
          expect(wrapper.text()).not.toContain('Save as Default Style');
          expect(wrapper.find('.image-checkerboard').exists()).toBe(true);

          // Changing Width updates Height proportionally (cropped 1:1 ratio -> 400 x 400)
          const widthInput = wrapper.find('[data-testid="image-prop-width"]');
          await widthInput.setValue(400);
          expect(imageItem.width).toBe(400);
          expect(imageItem.height).toBe(400);

          // Changing Width below 48 clamps to 48
          await widthInput.setValue(10);
          expect(imageItem.width).toBe(48);
          expect(imageItem.height).toBe(48);

          // Changing Height updates Width proportionally
          const heightInput = wrapper.find('[data-testid="image-prop-height"]');
          await heightInput.setValue(300);
          expect(imageItem.width).toBe(300);
          expect(imageItem.height).toBe(300);

          // Fit Width sets width=1080 centered
          await wrapper
            .find('[data-testid="image-fit-width-btn"]')
            .trigger('click');
          expect(imageItem.width).toBe(1080);
          expect(imageItem.height).toBe(1080);
          expect(imageItem.x).toBe(0);
          expect(imageItem.y).toBe(420);

          // Fill Canvas fills 1080x1920
          await wrapper
            .find('[data-testid="image-fill-canvas-btn"]')
            .trigger('click');
          expect(imageItem.width).toBe(1920);
          expect(imageItem.height).toBe(1920);
          expect(imageItem.x).toBe(-420);
          expect(imageItem.y).toBe(0);

          // Center keeps size and centers
          await wrapper
            .find('[data-testid="image-center-btn"]')
            .trigger('click');
          expect(imageItem.x).toBe(-420);
          expect(imageItem.y).toBe(0);

          // Crop Image emits open-crop with active item
          await wrapper.find('[data-testid="image-crop-btn"]').trigger('click');
          expect(wrapper.emitted('open-crop')?.[0]?.[0]).toEqual(imageItem);

          // Reset Crop restores full uncropped dimensions in place and clears crop
          await wrapper
            .find('[data-testid="image-reset-crop-btn"]')
            .trigger('click');
          expect(imageItem.crop).toBeUndefined();
          expect(imageItem.width).toBe(2160);
          expect(imageItem.height).toBe(1080);
          expect(commitSpy).toHaveBeenCalled();
        } finally {
          mockClipperState.value = null;
        }
      });
    });
  });
});
