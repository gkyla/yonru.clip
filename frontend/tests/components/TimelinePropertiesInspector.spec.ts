import { describe, it, expect, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import TimelinePropertiesInspector from '../../app/components/editor/TimelinePropertiesInspector.vue';
import { ref, reactive } from 'vue';
import {
  createInitialTrackRevisions,
  createTimelineMutationEngine
} from '../../app/utils/timelineMutationEngine';
import type {
  AudioLibraryItem,
  TimelineTrack,
  TimelineTrackItem,
  TimelineTrackType
} from '../../app/types/clipper';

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

    const closeBtn = wrapper.find('button[aria-label="Close"]');
    expect(closeBtn.exists()).toBe(true);
    expect(closeBtn.classes()).toEqual(
      expect.arrayContaining(['text-slate-400', 'focus-visible:ring-2'])
    );
    expect(closeBtn.classes()).not.toContain('text-slate-600');
    expect(closeBtn.classes()).not.toContain('rounded-lg');

    // Close button stays the rightmost button in the header
    const headerBtns = wrapper.findAll('div.border-b button');
    const closeIconBtn = headerBtns[headerBtns.length - 1];
    expect(closeIconBtn?.attributes('aria-label')).toBe('Close');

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

  it('emits delete event when header Delete Text button is clicked', async () => {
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

    const header = wrapper.find('div.border-b');
    const deleteBtn = header.find('[data-testid="inspector-delete-btn"]');
    expect(deleteBtn.exists()).toBe(true);
    expect(deleteBtn.attributes('aria-label')).toBe('Delete Text');
    expect(deleteBtn.attributes('title')).toBe('Delete Text');

    const footer = wrapper.find('[data-testid="inspector-footer"]');
    expect(footer.exists()).toBe(true);
    expect(footer.find('[data-testid="inspector-delete-btn"]').exists()).toBe(
      false
    );

    await deleteBtn.trigger('click');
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

      // Uniform 500px shell with rounded-2xl and compact p-3 body
      const shell = wrapper.find('div.fixed');
      expect(shell.classes()).toContain('w-[500px]');
      expect(shell.classes()).toContain('rounded-2xl');
      expect(shell.classes()).not.toContain('w-[460px]');

      const body = wrapper.find('div.custom-scrollbar');
      expect(body.classes()).toContain('p-3');
      expect(body.classes()).not.toContain('p-4');

      // Modern header shows fixed violet identity dot and text snippet
      const headerBar = wrapper.find('div.border-b');
      const violetDot = headerBar.find('div.bg-violet-400.rounded-full');
      expect(violetDot.exists()).toBe(true);
      expect(violetDot.classes()).toEqual(
        expect.arrayContaining(['w-2.5', 'h-2.5', 'shrink-0'])
      );
      expect(violetDot.attributes('style')).toBeUndefined();
      expect(wrapper.text()).toContain('Text');
      expect(wrapper.text()).toContain('"Cover Style Text"');

      // Sharp LINKED/CUSTOM button in header
      const linkBtn = headerBar
        .findAll('button')
        .find(b => b.text().includes('LINKED'));
      expect(linkBtn).toBeDefined();
      expect(linkBtn!.attributes('type')).toBe('button');
      expect(linkBtn!.attributes('aria-pressed')).toBe('true');
      expect(linkBtn!.classes()).not.toContain('rounded-lg');

      // Four sharp segmented violet tabs with accessible roles
      const tabList = wrapper.find('[data-testid="text-inspector-tabs"]');
      expect(tabList.exists()).toBe(true);
      expect(tabList.attributes('role')).toBe('tablist');
      expect(tabList.classes()).not.toContain('rounded-xl');

      const tabButtons = wrapper.findAll('[role="tab"]');
      expect(tabButtons).toHaveLength(4);
      expect(tabButtons.map(b => b.text().trim())).toEqual([
        'Text',
        'Style',
        'Box',
        'Layout'
      ]);
      expect(tabButtons[0]!.attributes('aria-selected')).toBe('true');
      expect(tabButtons[0]!.attributes('tabindex')).toBe('0');
      expect(tabButtons[0]!.classes()).toEqual(
        expect.arrayContaining([
          'bg-violet-500/20',
          'text-violet-200',
          'border-violet-400/50',
          'font-extrabold'
        ])
      );
      expect(tabButtons[0]!.classes()).not.toContain('after:border-b-2');
      expect(tabButtons[0]!.classes()).not.toContain('after:border-violet-400');
      expect(tabButtons[0]!.classes()).not.toContain('rounded-lg');
      expect(tabButtons[0]!.classes()).not.toContain('rounded-xl');
      expect(tabButtons[1]!.attributes('aria-selected')).toBe('false');
      expect(tabButtons[1]!.attributes('tabindex')).toBe('-1');

      // Default active tab is 'text' with Content and Timing cards
      expect(wrapper.text()).toContain('Capitalization');
      expect(wrapper.text()).toContain('Timing');
      expect(wrapper.text()).not.toContain('Timeline Timing');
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
      const tabButtons = wrapper.findAll('[role="tab"]');
      expect(tabButtons.length).toBe(4);

      // Keyboard roving navigation (ArrowRight -> End -> Home -> ArrowLeft)
      await tabButtons[0]?.trigger('keydown', { key: 'ArrowRight' });
      expect(tabButtons[1]?.attributes('aria-selected')).toBe('true');
      await tabButtons[1]?.trigger('keydown', { key: 'End' });
      expect(tabButtons[3]?.attributes('aria-selected')).toBe('true');
      await tabButtons[3]?.trigger('keydown', { key: 'Home' });
      expect(tabButtons[0]?.attributes('aria-selected')).toBe('true');
      await tabButtons[0]?.trigger('keydown', { key: 'ArrowLeft' });
      expect(tabButtons[3]?.attributes('aria-selected')).toBe('true');

      // Switch to Style tab (index 1)
      await tabButtons[1]?.trigger('click');
      expect(wrapper.text()).toContain('Typography');
      expect(wrapper.text()).toContain('Font Family');
      expect(wrapper.text()).toContain('Color & Fill');
      expect(wrapper.text()).toContain('Text Color');
      expect(wrapper.text()).toContain('Outline');
      expect(wrapper.text()).toContain('Shadow');

      const outlineToggle = wrapper.find('[data-testid="text-outline-toggle"]');
      expect(outlineToggle.exists()).toBe(true);
      expect(outlineToggle.text().trim()).toBe('OFF');
      expect(outlineToggle.attributes('aria-pressed')).toBe('false');
      await outlineToggle.trigger('click');
      expect(outlineToggle.text().trim()).toBe('ON');
      expect(outlineToggle.attributes('aria-pressed')).toBe('true');
      expect(wrapper.text()).toContain('Outline Color');

      const shadowToggle = wrapper.find('[data-testid="text-shadow-toggle"]');
      expect(shadowToggle.exists()).toBe(true);
      expect(shadowToggle.text().trim()).toBe('OFF');
      expect(shadowToggle.attributes('aria-pressed')).toBe('false');
      await shadowToggle.trigger('click');
      expect(shadowToggle.text().trim()).toBe('ON');
      expect(shadowToggle.attributes('aria-pressed')).toBe('true');
      expect(wrapper.text()).toContain('Shadow Color');

      // Switch to Box tab (index 2)
      await tabButtons[2]?.trigger('click');
      expect(wrapper.text()).toContain('Background Box');
      const boxToggle = wrapper.find('[data-testid="text-box-toggle"]');
      expect(boxToggle.exists()).toBe(true);
      expect(boxToggle.text().trim()).toBe('OFF');
      expect(boxToggle.attributes('aria-pressed')).toBe('false');
      await boxToggle.trigger('click');
      expect(boxToggle.text().trim()).toBe('ON');
      expect(boxToggle.attributes('aria-pressed')).toBe('true');
      expect(wrapper.text()).toContain('Box Color');

      // Switch to Layout tab (index 3)
      await tabButtons[3]?.trigger('click');
      expect(wrapper.text()).toContain('Text Alignment');
      expect(wrapper.text()).toContain('Canvas Position');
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
      it('renders dedicated audio header, flat Timing section only, and Delete Audio button', async () => {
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

        // Flat Timing section exists with range readout, sharp card shell, and zero collapsible chrome
        expect(wrapper.text()).toContain('Timing');
        expect(wrapper.text()).toContain('0.0s to 10.0s');
        expect(wrapper.text()).not.toContain('Timing & Spacing');
        expect(wrapper.text()).toContain('Start (s)');
        expect(wrapper.text()).toContain('Duration (s)');

        const timingSection = wrapper.find(
          '[data-testid="media-timing-section"]'
        );
        expect(timingSection.exists()).toBe(true);

        const volumeSection = wrapper.find(
          '[data-testid="media-volume-section"]'
        );
        expect(volumeSection.exists()).toBe(true);
        expect(timingSection.classes()).toEqual(
          expect.arrayContaining([
            'border',
            'border-white/10',
            'bg-black/25',
            'p-3',
            'space-y-2'
          ])
        );
        expect(timingSection.classes()).not.toContain('rounded-xl');
        const timingButtons = timingSection.findAll('button');
        expect(timingButtons).toHaveLength(2);
        expect(timingButtons[0]?.attributes('data-testid')).toBe(
          'timing-fit-next-btn'
        );
        expect(timingButtons[1]?.attributes('data-testid')).toBe(
          'timing-fit-end-btn'
        );
        expect(timingSection.html()).not.toContain('ri:arrow-down-s-line');
        expect(timingSection.html()).not.toContain('grid-rows-');

        const timeIcon = timingSection.find('.text-xs[aria-hidden="true"]');
        expect(timeIcon.exists()).toBe(true);
        expect(timeIcon.classes()).toContain('text-emerald-400');

        const startLabel = timingSection.find('label[for="audio-prop-start"]');
        const durationLabel = timingSection.find(
          'label[for="audio-prop-duration"]'
        );
        expect(startLabel.exists()).toBe(true);
        expect(durationLabel.exists()).toBe(true);

        const startInput = timingSection.find('input#audio-prop-start');
        const durationInput = timingSection.find('input#audio-prop-duration');
        expect(startInput.exists()).toBe(true);
        expect(durationInput.exists()).toBe(true);
        for (const input of [startInput, durationInput]) {
          expect(input.classes()).toEqual(
            expect.arrayContaining([
              'bg-black/50',
              'border-white/15',
              'px-2.5',
              'py-1.5',
              'focus-visible:outline-none',
              'focus-visible:border-emerald-400'
            ])
          );
          expect(input.classes()).not.toContain('rounded-lg');
        }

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

        // Header Delete button says 'Delete Audio' and footer is hidden
        const deleteBtn = wrapper
          .find('div.border-b')
          .find('[data-testid="inspector-delete-btn"]');
        expect(deleteBtn.exists()).toBe(true);
        expect(deleteBtn.attributes('aria-label')).toBe('Delete Audio');
        expect(deleteBtn.attributes('title')).toBe('Delete Audio');
        expect(wrapper.find('[data-testid="inspector-footer"]').exists()).toBe(
          false
        );

        await deleteBtn.trigger('click');
        expect(wrapper.emitted('delete')).toBeTruthy();
      });

      it('immune to legacy content property and treats audio as pure Timing', () => {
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

        expect(wrapper.text()).toContain('Timing');
        expect(wrapper.text()).not.toContain('Timing & Spacing');
        expect(wrapper.find('textarea').exists()).toBe(false);
        expect(wrapper.text()).not.toContain('Typography');
        expect(wrapper.text()).not.toContain('Colors & Borders');
        expect(
          wrapper
            .find('[data-testid="inspector-delete-btn"]')
            .attributes('aria-label')
        ).toBe('Delete Audio');
        expect(wrapper.find('[data-testid="inspector-footer"]').exists()).toBe(
          false
        );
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
        expect(
          textWrapper
            .find('[data-testid="inspector-delete-btn"]')
            .attributes('aria-label')
        ).toBe('Delete Text');
        expect(
          textWrapper.find('[data-testid="inspector-footer"]').exists()
        ).toBe(true);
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
        expect(
          audioWrapper
            .find('[data-testid="inspector-delete-btn"]')
            .attributes('aria-label')
        ).toBe('Delete Audio');
        expect(
          audioWrapper.find('[data-testid="inspector-footer"]').exists()
        ).toBe(false);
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
          const imgDeleteBtn = wrapper
            .find('div.border-b')
            .find('[data-testid="inspector-delete-btn"]');
          expect(imgDeleteBtn.exists()).toBe(true);
          expect(imgDeleteBtn.attributes('aria-label')).toBe('Delete Image');
          expect(imgDeleteBtn.attributes('title')).toBe('Delete Image');
          expect(
            wrapper.find('[data-testid="inspector-footer"]').exists()
          ).toBe(false);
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

      it('makes the Asset Preview thumbnail a focusable button that emits open-preview without committing undo history and disables when src is empty', async () => {
        const commitSpy = vi.fn();
        const imageItem = reactive({
          id: 'img-preview-1',
          assetId: 'asset-preview-1',
          type: 'image' as const,
          name: 'product_shot.png',
          src: 'http://localhost:8000/assets/image_library/product_shot.png',
          start: 0,
          duration: 4,
          x: 100,
          y: 200,
          width: 400,
          height: 300,
          naturalWidth: 800,
          naturalHeight: 600,
          opacity: 0.5
        });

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

          const trigger = wrapper.find('[data-testid="image-preview-trigger"]');
          expect(trigger.exists()).toBe(true);
          expect(trigger.element.tagName).toBe('BUTTON');
          expect(trigger.attributes('type')).toBe('button');
          expect(trigger.attributes('aria-label')).toBe(
            'Inspect full-size image'
          );
          expect(trigger.attributes('title')).toBe('Inspect full-size image');
          expect(trigger.classes()).toContain('image-checkerboard');
          expect(trigger.attributes('disabled')).toBeUndefined();

          await trigger.trigger('click');
          expect(wrapper.emitted('open-preview')?.[0]?.[0]).toEqual(imageItem);
          expect(commitSpy).not.toHaveBeenCalled();
          expect(wrapper.emitted('close')).toBeUndefined();
          expect(wrapper.emitted('update:modelValue')).toBeUndefined();

          // Empty src disables the thumbnail trigger and blocks emission
          imageItem.src = '';
          await wrapper.vm.$nextTick();

          expect(trigger.attributes('disabled')).toBeDefined();
          expect(trigger.attributes('title')).toBeUndefined();
          await trigger.trigger('click');
          expect(wrapper.emitted('open-preview')).toHaveLength(1);
        } finally {
          mockClipperState.value = null;
        }
      });
    });
  });

  describe('Unified Image-Matching Font Styling', () => {
    const legacyClassPattern =
      /(?:class="[^"]*(?:\b(?:text-\[(?:7|8|11)px\]|tracking-widest|tracking-\[0\.15em\]|italic)\b|(?<!font-)\bmono\b)[^"]*")/;

    it('matches Image font and flat Timing section styling for Main Video properties', async () => {
      const videoItem = reactive({
        id: 'video-seg-1',
        type: 'video' as const,
        name: 'Main Video',
        start: 0,
        duration: 5.5,
        mediaStart: 0
      });

      const wrapper = mount(TimelinePropertiesInspector, {
        props: {
          modelValue: videoItem,
          trackId: 'video'
        },
        global: globalMountOptions
      });

      const headerSpans = wrapper
        .findAll('span')
        .filter(s => s.text().trim() === 'Main Video');
      expect(headerSpans).toHaveLength(1);
      const headerTitle = headerSpans[0];
      expect(headerTitle).toBeDefined();
      expect(headerTitle!.classes()).toEqual(
        expect.arrayContaining([
          'text-xs',
          'font-extrabold',
          'text-white',
          'tracking-wide'
        ])
      );
      expect(wrapper.text()).not.toContain('Properties');

      const headerBar = wrapper.find('div.border-b');
      const blueDot = headerBar.find('div.bg-blue-400.rounded-full');
      expect(blueDot.exists()).toBe(true);
      expect(blueDot.classes()).toEqual(
        expect.arrayContaining(['w-2.5', 'h-2.5', 'shrink-0'])
      );
      expect(blueDot.classes()).not.toContain('animate-pulse');
      expect(headerBar.find('div.bg-red-500').exists()).toBe(false);

      expect(wrapper.text()).not.toContain('Timing & Spacing');

      const timingSection = wrapper.find(
        '[data-testid="media-timing-section"]'
      );
      expect(timingSection.exists()).toBe(true);
      expect(timingSection.classes()).toEqual(
        expect.arrayContaining([
          'border',
          'border-white/10',
          'bg-black/25',
          'p-3',
          'space-y-2'
        ])
      );
      expect(timingSection.classes()).not.toContain('rounded-xl');
      const timingButtons = timingSection.findAll('button');
      expect(timingButtons).toHaveLength(2);
      expect(timingButtons[0]?.attributes('data-testid')).toBe(
        'timing-fit-next-btn'
      );
      expect(timingButtons[1]?.attributes('data-testid')).toBe(
        'timing-fit-end-btn'
      );
      expect(timingSection.html()).not.toContain('ri:arrow-down-s-line');
      expect(timingSection.html()).not.toContain('grid-rows-');

      const timingTitle = timingSection
        .findAll('span')
        .find(s => s.text().trim() === 'Timing');
      expect(timingTitle).toBeDefined();
      expect(timingTitle!.classes()).toEqual(
        expect.arrayContaining([
          'text-[9px]',
          'font-bold',
          'uppercase',
          'tracking-wider',
          'text-slate-300'
        ])
      );

      const timeIcon = timingSection.find('.text-xs[aria-hidden="true"]');
      expect(timeIcon.exists()).toBe(true);
      expect(timeIcon.classes()).toContain('text-blue-400');

      const rangeReadout = timingSection
        .findAll('span')
        .find(s => s.text().includes('0.0s to 5.5s'));
      expect(rangeReadout).toBeDefined();
      expect(rangeReadout!.classes()).toEqual(
        expect.arrayContaining([
          'text-[10px]',
          'font-mono',
          'tabular-nums',
          'text-slate-300'
        ])
      );

      const startLabel = timingSection.find('label[for="video-prop-start"]');
      const durationLabel = timingSection.find(
        'label[for="video-prop-duration"]'
      );
      expect(startLabel.exists()).toBe(true);
      expect(durationLabel.exists()).toBe(true);
      for (const label of [startLabel, durationLabel]) {
        expect(label.classes()).toEqual(
          expect.arrayContaining([
            'text-[9px]',
            'font-bold',
            'uppercase',
            'tracking-wider',
            'text-slate-400'
          ])
        );
      }

      const startInput = timingSection.find('input#video-prop-start');
      const durationInput = timingSection.find('input#video-prop-duration');
      expect(startInput.exists()).toBe(true);
      expect(durationInput.exists()).toBe(true);
      for (const input of [startInput, durationInput]) {
        expect(input.classes()).toEqual(
          expect.arrayContaining([
            'bg-black/50',
            'border-white/15',
            'px-2.5',
            'py-1.5',
            'text-xs',
            'text-white',
            'font-mono',
            'tabular-nums',
            'focus-visible:outline-none',
            'focus-visible:border-blue-400'
          ])
        );
        expect(input.classes()).not.toContain('rounded-lg');
      }

      const divider = headerBar.find('div.w-px.bg-white\\/10');
      expect(divider.exists()).toBe(true);

      const videoDeleteBtn = headerBar.find(
        '[data-testid="inspector-delete-btn"]'
      );
      expect(videoDeleteBtn.exists()).toBe(true);
      expect(videoDeleteBtn.attributes('aria-label')).toBe(
        'Delete Video Segment'
      );
      expect(videoDeleteBtn.attributes('title')).toBe('Delete Video Segment');
      expect(videoDeleteBtn.classes()).toEqual(
        expect.arrayContaining([
          'text-slate-400',
          'hover:text-red-400',
          'hover:bg-red-500/10',
          'focus-visible:ring-2'
        ])
      );
      expect(wrapper.find('[data-testid="inspector-footer"]').exists()).toBe(
        false
      );

      expect(wrapper.html()).not.toMatch(legacyClassPattern);

      await videoDeleteBtn.trigger('click');
      expect(wrapper.emitted('delete')).toBeTruthy();
    });

    it('matches Image font styling for Audio properties without italic preview', () => {
      const audioItem = reactive({
        id: 'audio-font-1',
        type: 'audio' as const,
        name: 'voiceover.mp3',
        start: 1.0,
        duration: 4.0
      });

      const wrapper = mount(TimelinePropertiesInspector, {
        props: {
          modelValue: audioItem,
          trackId: 'audio'
        },
        global: globalMountOptions
      });

      const nameSpan = wrapper
        .findAll('span')
        .find(s => s.text().includes('voiceover.mp3'));
      expect(nameSpan).toBeDefined();
      expect(nameSpan!.classes()).toEqual(
        expect.arrayContaining(['text-[10px]', 'text-slate-300'])
      );
      expect(nameSpan!.classes()).not.toContain('italic');

      const timingSection = wrapper.find(
        '[data-testid="media-timing-section"]'
      );
      expect(timingSection.exists()).toBe(true);
      expect(timingSection.classes()).not.toContain('rounded-xl');
      const timingButtons = timingSection.findAll('button');
      expect(timingButtons).toHaveLength(2);
      expect(timingButtons[0]?.attributes('data-testid')).toBe(
        'timing-fit-next-btn'
      );
      expect(timingButtons[1]?.attributes('data-testid')).toBe(
        'timing-fit-end-btn'
      );

      const timeIcon = timingSection.find('.text-xs[aria-hidden="true"]');
      expect(timeIcon.exists()).toBe(true);
      expect(timeIcon.classes()).toContain('text-emerald-400');

      const rangeReadout = timingSection
        .findAll('span')
        .find(s => s.text().includes('1.0s to 5.0s'));
      expect(rangeReadout).toBeDefined();
      expect(rangeReadout!.classes()).toEqual(
        expect.arrayContaining([
          'text-[10px]',
          'font-mono',
          'tabular-nums',
          'text-slate-300'
        ])
      );

      const labels = wrapper.findAll('label');
      for (const label of labels) {
        expect(label.classes()).toEqual(
          expect.arrayContaining([
            'text-[9px]',
            'font-bold',
            'uppercase',
            'tracking-wider',
            'text-slate-400'
          ])
        );
      }

      const numberInputs = wrapper.findAll('input[type="number"]');
      expect(numberInputs.length).toBe(2);
      for (const input of numberInputs) {
        expect(input.classes()).toEqual(
          expect.arrayContaining([
            'bg-black/50',
            'border-white/15',
            'px-2.5',
            'py-1.5',
            'text-xs',
            'text-white',
            'font-mono',
            'tabular-nums',
            'focus-visible:outline-none',
            'focus-visible:border-emerald-400'
          ])
        );
        expect(input.classes()).not.toContain('rounded-lg');
      }

      expect(wrapper.find('[data-testid="inspector-footer"]').exists()).toBe(
        false
      );
      expect(wrapper.html()).not.toMatch(legacyClassPattern);
    });

    it('matches Image font styling across all Text Track tabs and header states', async () => {
      const textItem = reactive({
        id: 'text-font-1',
        type: 'text' as const,
        content: 'Styled Title',
        start: 0,
        duration: 3.0,
        font: 'Inter',
        fontSize: 80,
        fontWeight: 900,
        lineHeight: 1.1,
        letterSpacing: 0,
        color: '#ffffff',
        opacity: 1,
        showStroke: true,
        strokeColor: '#000000',
        strokeWidth: 5,
        shadowBlur: 10,
        shadowColor: '#000000',
        shadowOpacity: 0.5,
        shadowOffsetX: 5,
        shadowOffsetY: 5,
        showBackground: true,
        backgroundColor: '#000000',
        backgroundOpacity: 0.7,
        backgroundPadding: 10,
        align: 'center',
        x: 540,
        y: 960,
        linkToGlobal: true
      });

      const wrapper = mount(TimelinePropertiesInspector, {
        props: {
          modelValue: textItem,
          trackId: 'text'
        },
        global: globalMountOptions
      });

      // Header snippet is upright
      const snippetSpan = wrapper
        .findAll('span')
        .find(s => s.text().includes('"Styled Title"'));
      expect(snippetSpan).toBeDefined();
      expect(snippetSpan!.classes()).toEqual(
        expect.arrayContaining(['text-[10px]', 'text-slate-300'])
      );
      expect(snippetSpan!.classes()).not.toContain('italic');

      // LINKED/CUSTOM sharp button uses text-[9px] and aria-pressed
      const linkBtn = wrapper
        .findAll('button')
        .find(b => b.text().includes('LINKED'));
      expect(linkBtn).toBeDefined();
      expect(linkBtn!.attributes('type')).toBe('button');
      expect(linkBtn!.attributes('aria-pressed')).toBe('true');
      expect(linkBtn!.classes()).not.toContain('rounded-lg');
      expect(linkBtn!.classes()).toEqual(
        expect.arrayContaining([
          'text-[9px]',
          'font-bold',
          'uppercase',
          'tracking-wider'
        ])
      );

      // Boxed Content & Timing cards (flat single-level, sharp corners)
      const contentSection = wrapper.find(
        '[data-testid="text-content-section"]'
      );
      expect(contentSection.exists()).toBe(true);
      expect(contentSection.classes()).toEqual(
        expect.arrayContaining([
          'border',
          'border-white/10',
          'bg-black/25',
          'p-3'
        ])
      );
      expect(contentSection.classes()).not.toContain('rounded-xl');

      const textarea = wrapper.find('#text-prop-content');
      expect(textarea.exists()).toBe(true);
      expect(textarea.classes()).toEqual(
        expect.arrayContaining([
          'bg-black/50',
          'border-white/15',
          'focus-visible:outline-none',
          'focus-visible:border-violet-400'
        ])
      );
      expect(textarea.classes()).not.toContain('focus-visible:outline-1');
      expect(textarea.classes()).not.toContain('rounded-xl');

      const capButtons = contentSection.findAll('button');
      expect(capButtons).toHaveLength(4);
      for (const btn of capButtons) {
        expect(btn.classes()).not.toContain('rounded-lg');
      }

      const timingSection = wrapper.find('[data-testid="text-timing-section"]');
      expect(timingSection.exists()).toBe(true);
      expect(timingSection.classes()).toEqual(
        expect.arrayContaining([
          'border',
          'border-white/10',
          'bg-black/25',
          'p-3',
          'space-y-2'
        ])
      );
      expect(timingSection.classes()).not.toContain('rounded-xl');

      // Timing range readout matches Image/Main Video/Audio (no duplicate badges)
      const rangeSpan = timingSection
        .findAll('span')
        .find(s => s.text().includes('0.0s to'));
      expect(rangeSpan).toBeDefined();
      expect(rangeSpan!.classes()).toEqual(
        expect.arrayContaining([
          'text-[10px]',
          'font-mono',
          'tabular-nums',
          'text-slate-300'
        ])
      );
      expect(
        timingSection.findAll('span').find(s => s.text() === '0.0s')
      ).toBeUndefined();

      const startLabel = timingSection.find('label[for="text-prop-start"]');
      const durationLabel = timingSection.find(
        'label[for="text-prop-duration"]'
      );
      expect(startLabel.text()).toBe('Start (s)');
      expect(durationLabel.text()).toBe('Duration (s)');

      // Text tab labels & sharp violet-focused number inputs
      for (const label of wrapper.findAll('label')) {
        const expectedColor =
          label.text() === 'Content' ? 'text-slate-300' : 'text-slate-400';
        expect(label.classes()).toEqual(
          expect.arrayContaining([
            'text-[9px]',
            'font-bold',
            'uppercase',
            'tracking-wider',
            expectedColor
          ])
        );
      }
      for (const input of wrapper.findAll('input[type="number"]')) {
        expect(input.classes()).toEqual(
          expect.arrayContaining([
            'text-xs',
            'text-white',
            'font-mono',
            'tabular-nums',
            'bg-black/50',
            'border-white/15',
            'focus-visible:outline-none',
            'focus-visible:border-violet-400'
          ])
        );
        expect(input.classes()).not.toContain('focus-visible:outline-1');
        expect(input.classes()).not.toContain('rounded-xl');
      }
      expect(wrapper.html()).not.toMatch(legacyClassPattern);

      // Check Style, Box, and Layout tabs for sharp boxed cards, violet filled sliders, and zero legacy classes
      const tabButtons = wrapper.findAll('[role="tab"]');
      await tabButtons[1]!.trigger('click');
      for (const cardId of [
        'text-typography-section',
        'text-color-section',
        'text-outline-section',
        'text-shadow-section'
      ]) {
        const card = wrapper.find(`[data-testid="${cardId}"]`);
        expect(card.exists()).toBe(true);
        expect(card.classes()).toEqual(
          expect.arrayContaining([
            'border',
            'border-white/10',
            'bg-black/25',
            'p-3'
          ])
        );
        expect(card.classes()).not.toContain('rounded-xl');
      }
      const styleSliders = wrapper.findAll('input[type="range"]');
      expect(styleSliders).toHaveLength(8);
      for (const slider of styleSliders) {
        expect(slider.classes()).toContain('inspector-range-slider');
        expect(slider.attributes('style')).toContain(
          '--slider-fill-color: #a78bfa'
        );
        expect(slider.attributes('style')).toContain('--slider-progress:');
        expect(slider.attributes('aria-valuetext')).toBeTruthy();
      }
      const styleChips = wrapper
        .find('[data-testid="text-typography-section"]')
        .findAll('span.font-mono');
      expect(styleChips.length).toBeGreaterThan(0);
      for (const chip of styleChips) {
        expect(chip.classes()).toEqual(
          expect.arrayContaining([
            'text-[10px]',
            'font-mono',
            'font-bold',
            'tabular-nums',
            'text-violet-300',
            'bg-violet-500/10',
            'border-violet-400/25'
          ])
        );
        expect(chip.classes()).not.toContain('rounded');
      }
      expect(wrapper.html()).not.toMatch(legacyClassPattern);

      await tabButtons[2]!.trigger('click');
      const boxCard = wrapper.find('[data-testid="text-box-section"]');
      expect(boxCard.exists()).toBe(true);
      expect(boxCard.classes()).toEqual(
        expect.arrayContaining([
          'border',
          'border-white/10',
          'bg-black/25',
          'p-3'
        ])
      );
      expect(
        boxCard
          .find('[data-testid="text-box-toggle"]')
          .attributes('aria-pressed')
      ).toBe('true');
      const boxSliders = boxCard.findAll('input[type="range"]');
      expect(boxSliders).toHaveLength(2);
      for (const slider of boxSliders) {
        expect(slider.classes()).toContain('inspector-range-slider');
        expect(slider.attributes('style')).toContain(
          '--slider-fill-color: #a78bfa'
        );
        expect(slider.attributes('aria-valuetext')).toBeTruthy();
      }
      expect(wrapper.html()).not.toMatch(legacyClassPattern);

      await tabButtons[3]!.trigger('click');
      const alignCard = wrapper.find('[data-testid="text-alignment-section"]');
      const positionCard = wrapper.find(
        '[data-testid="text-position-section"]'
      );
      expect(alignCard.exists()).toBe(true);
      expect(positionCard.exists()).toBe(true);
      const centerAlignBtn = alignCard
        .findAll('button')
        .find(b => b.text().toLowerCase().includes('center'));
      expect(centerAlignBtn).toBeDefined();
      expect(centerAlignBtn!.attributes('aria-pressed')).toBe('true');
      expect(centerAlignBtn!.classes()).toEqual(
        expect.arrayContaining([
          'bg-violet-500/20',
          'text-violet-200',
          'border-violet-400/50'
        ])
      );
      expect(centerAlignBtn!.classes()).not.toContain('rounded-lg');

      const coordsSpan = positionCard
        .findAll('span')
        .find(s => s.text() === '(X: 540, Y: 960)');
      expect(coordsSpan).toBeDefined();
      expect(coordsSpan!.classes()).toEqual(
        expect.arrayContaining(['font-mono', 'tabular-nums', 'text-violet-300'])
      );
      expect(wrapper.html()).not.toMatch(legacyClassPattern);

      // Empty content fallback in header is also upright
      textItem.content = '';
      await wrapper.vm.$nextTick();
      const emptySpan = wrapper.findAll('span').find(s => s.text() === 'Empty');
      expect(emptySpan).toBeDefined();
      expect(emptySpan!.classes()).toEqual(
        expect.arrayContaining(['text-[10px]', 'text-slate-400'])
      );
      expect(emptySpan!.classes()).not.toContain('italic');

      const headerDeleteBtn = wrapper
        .find('div.border-b')
        .find('[data-testid="inspector-delete-btn"]');
      expect(headerDeleteBtn.exists()).toBe(true);
      expect(headerDeleteBtn.attributes('aria-label')).toBe('Delete Text');
      expect(headerDeleteBtn.classes()).not.toContain('rounded-lg');

      const footer = wrapper.find('[data-testid="inspector-footer"]');
      expect(footer.exists()).toBe(true);
      expect(footer.classes()).toContain('p-3');
      const saveDefaultBtn = footer.find(
        '[data-testid="inspector-save-default-btn"]'
      );
      expect(saveDefaultBtn.exists()).toBe(true);
      expect(saveDefaultBtn.text()).toContain('Save as Default Style');
      expect(saveDefaultBtn.classes()).toEqual(
        expect.arrayContaining([
          'bg-violet-500/15',
          'text-violet-300',
          'border-violet-400/40'
        ])
      );
      expect(saveDefaultBtn.classes()).not.toContain('rounded-lg');
      expect(saveDefaultBtn.classes()).not.toContain('bg-red-600/15');

      textItem.linkToGlobal = false;
      await wrapper.vm.$nextTick();
      const resetGlobalBtn = footer.find(
        '[data-testid="inspector-reset-global-btn"]'
      );
      expect(resetGlobalBtn.exists()).toBe(true);
      expect(resetGlobalBtn.classes()).toEqual(
        expect.arrayContaining([
          'bg-white/5',
          'border-white/15',
          'text-slate-200'
        ])
      );
      expect(resetGlobalBtn.classes()).not.toContain('rounded-lg');

      expect(footer.find('[data-testid="inspector-delete-btn"]').exists()).toBe(
        false
      );
    });

    it('frames range slider drags as inspector gestures and routes discrete inspector edits through patchTimelineItem', async () => {
      const textItem: TimelineTrackItem = reactive({
        id: 'txt-insp-seam',
        type: 'text',
        content: 'Initial',
        start: 0,
        duration: 4,
        font: 'Outfit',
        fontSize: 80,
        fontWeight: 900,
        color: '#ffffff',
        showStroke: false,
        linkToGlobal: true
      });
      const timelineTracks = ref<TimelineTrack[]>([
        {
          id: 'text',
          name: 'Text 1',
          type: 'text',
          items: [textItem]
        },
        { id: 'image', name: 'Image 1', type: 'image', items: [] },
        { id: 'video', name: 'Main Video', type: 'video', items: [] },
        { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
      ]);
      const selectedTimelineItem = ref<TimelineTrackItem | null>(textItem);
      const trackRevisions = ref(createInitialTrackRevisions());
      const persistenceRevision = ref(0);
      const engine = createTimelineMutationEngine({
        timelineTracks,
        selectedTimelineItem,
        trackRevisions,
        persistenceRevision,
        canvasGestureActive: ref(false),
        isDraggingTimelineItem: ref(false),
        activeGestures: ref([]),
        nextGestureId: ref(0)
      });

      mockClipperState.value = {
        timelineTracks,
        selectedTimelineItem,
        beginTimelineGesture: engine.beginGesture,
        patchTimelineItem: engine.patchItem,
        commitTimelineGesture: engine.commitGesture,
        cancelTimelineGesture: engine.cancelGesture
      } as unknown as typeof mockClipperState.value;

      try {
        const wrapper = mount(TimelinePropertiesInspector, {
          props: {
            trackId: 'text'
          },
          global: globalMountOptions
        });

        // Switch to Style tab where fontSize range slider lives
        const tabButtons = wrapper.findAll('[role="tab"]');
        await tabButtons[1]!.trigger('click');

        const sizeSlider = wrapper.find('input[type="range"]');
        const startRev = trackRevisions.value.text;
        const startPersistRev = persistenceRevision.value;

        await sizeSlider.trigger('pointerdown');
        for (const nextVal of ['85', '90', '95', '100', '105']) {
          (sizeSlider.element as HTMLInputElement).value = nextVal;
          await sizeSlider.trigger('input');
        }

        expect(textItem.fontSize).toBe(105);
        expect(textItem.linkToGlobal).toBe(false);
        expect(trackRevisions.value.text).toBe(startRev + 5);
        expect(persistenceRevision.value).toBe(startPersistRev);

        await sizeSlider.trigger('pointerup');
        expect(persistenceRevision.value).toBe(startPersistRev + 1);

        // Discrete toggle button bumps persistence immediately once
        const beforeTogglePersist = persistenceRevision.value;
        const outlineBtn = wrapper.find('[data-testid="text-outline-toggle"]');
        expect(outlineBtn.exists()).toBe(true);
        await outlineBtn.trigger('click');
        expect(textItem.showStroke).toBe(true);
        expect(persistenceRevision.value).toBe(beforeTogglePersist + 1);
      } finally {
        mockClipperState.value = null;
      }
    });

    it('keeps <input type="color"> gestures coalesced across pointerup, mouseup, and focusout until change', async () => {
      const textItem: TimelineTrackItem = reactive({
        id: 'txt-color-seam',
        type: 'text',
        content: 'Initial',
        start: 0,
        duration: 4,
        font: 'Outfit',
        fontSize: 80,
        fontWeight: 900,
        color: '#ffffff',
        showStroke: false,
        linkToGlobal: true
      });
      const timelineTracks = ref<TimelineTrack[]>([
        {
          id: 'text',
          name: 'Text 1',
          type: 'text',
          items: [textItem]
        },
        { id: 'image', name: 'Image 1', type: 'image', items: [] },
        { id: 'video', name: 'Main Video', type: 'video', items: [] },
        { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
      ]);
      const selectedTimelineItem = ref<TimelineTrackItem | null>(textItem);
      const trackRevisions = ref(createInitialTrackRevisions());
      const persistenceRevision = ref(0);
      const engine = createTimelineMutationEngine({
        timelineTracks,
        selectedTimelineItem,
        trackRevisions,
        persistenceRevision,
        canvasGestureActive: ref(false),
        isDraggingTimelineItem: ref(false),
        activeGestures: ref([]),
        nextGestureId: ref(0)
      });

      mockClipperState.value = {
        timelineTracks,
        selectedTimelineItem,
        beginTimelineGesture: engine.beginGesture,
        patchTimelineItem: engine.patchItem,
        commitTimelineGesture: engine.commitGesture,
        cancelTimelineGesture: engine.cancelGesture
      } as unknown as typeof mockClipperState.value;

      try {
        const wrapper = mount(TimelinePropertiesInspector, {
          props: {
            trackId: 'text'
          },
          global: globalMountOptions
        });

        const tabButtons = wrapper.findAll('[role="tab"]');
        await tabButtons[1]!.trigger('click');

        const colorInput = wrapper.find('input[type="color"]');
        expect(colorInput.exists()).toBe(true);

        const startPersistRev = persistenceRevision.value;
        await colorInput.trigger('pointerdown');
        await colorInput.trigger('mousedown');
        await colorInput.trigger('pointerup');
        await colorInput.trigger('mouseup');
        await colorInput.trigger('focusout');

        for (const hex of ['#ff0000', '#00ff00', '#0000ff']) {
          (colorInput.element as HTMLInputElement).value = hex;
          await colorInput.trigger('input');
        }

        expect(textItem.color).toBe('#0000ff');
        expect(textItem.linkToGlobal).toBe(false);
        expect(persistenceRevision.value).toBe(startPersistRev);

        await colorInput.trigger('change');
        expect(persistenceRevision.value).toBe(startPersistRev + 1);
      } finally {
        mockClipperState.value = null;
      }
    });

    it('renders Volume controls below Timing for Audio and Main Video with mute memory, Track Muted notice, and gesture-coalesced Undo/Redo', async () => {
      const videoItem: TimelineTrackItem = reactive({
        id: 'vid-vol-1',
        type: 'video',
        name: 'Main Video',
        start: 0,
        duration: 6,
        volume: 0.65
      });
      const timelineTracks = ref<TimelineTrack[]>([
        { id: 'text', name: 'Text 1', type: 'text', items: [] },
        { id: 'image', name: 'Image 1', type: 'image', items: [] },
        {
          id: 'video',
          name: 'Main Video',
          type: 'video',
          muted: true,
          items: [videoItem]
        },
        { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
      ]);
      const selectedTimelineItem = ref<TimelineTrackItem | null>(videoItem);
      const trackRevisions = ref(createInitialTrackRevisions());
      const persistenceRevision = ref(0);
      const engine = createTimelineMutationEngine({
        timelineTracks,
        selectedTimelineItem,
        trackRevisions,
        persistenceRevision,
        canvasGestureActive: ref(false),
        isDraggingTimelineItem: ref(false),
        activeGestures: ref([]),
        nextGestureId: ref(0)
      });
      const commitSpy = vi.fn();

      mockClipperState.value = {
        timelineTracks,
        selectedTimelineItem,
        beginTimelineGesture: engine.beginGesture,
        patchTimelineItem: engine.patchItem,
        commitTimelineGesture: engine.commitGesture,
        cancelTimelineGesture: engine.cancelGesture,
        commitToHistory: commitSpy
      } as unknown as typeof mockClipperState.value;

      try {
        const wrapper = mount(TimelinePropertiesInspector, {
          props: {
            trackId: 'video'
          },
          global: globalMountOptions
        });

        const volumeSection = wrapper.find(
          '[data-testid="media-volume-section"]'
        );
        expect(volumeSection.exists()).toBe(true);
        expect(
          volumeSection.find('[data-testid="media-volume-readout"]').text()
        ).toBe('65%');
        expect(
          volumeSection.find('[data-testid="media-track-muted-badge"]').text()
        ).toBe('Track Muted');

        const slider = volumeSection.find(
          'input[data-testid="media-prop-volume"]'
        );
        expect(slider.classes()).toContain('inspector-range-slider');
        expect(slider.attributes('min')).toBe('0');
        expect(slider.attributes('max')).toBe('100');
        expect(slider.attributes('step')).toBe('1');
        expect(slider.attributes('aria-valuetext')).toContain('65%');
        expect(slider.attributes('aria-valuetext')).toContain('Track muted');

        // Scrubbing slider coalesces persistence updates via ADR-0040 gesture seam
        const startRev = trackRevisions.value.video;
        const startPersist = persistenceRevision.value;
        await slider.trigger('pointerdown');
        for (const pct of ['55', '45', '35']) {
          (slider.element as HTMLInputElement).value = pct;
          await slider.trigger('input');
        }
        expect(videoItem.volume).toBe(0.35);
        expect(trackRevisions.value.video).toBe(startRev + 3);
        expect(persistenceRevision.value).toBe(startPersist);

        await slider.trigger('pointerup');
        expect(persistenceRevision.value).toBe(startPersist + 1);

        // Mute toggle remembers last non-zero level (0.35 -> 0 -> 0.35)
        const muteBtn = volumeSection.find(
          'button[data-testid="media-volume-mute-btn"]'
        );
        await muteBtn.trigger('click');
        expect(videoItem.volume).toBe(0);
        expect(
          volumeSection.find('[data-testid="media-volume-readout"]').text()
        ).toBe('0%');
        expect(muteBtn.attributes('aria-pressed')).toBe('true');

        await muteBtn.trigger('click');
        expect(videoItem.volume).toBe(0.35);
        expect(
          volumeSection.find('[data-testid="media-volume-readout"]').text()
        ).toBe('35%');
        expect(muteBtn.attributes('aria-pressed')).toBe('false');
        expect(commitSpy).toHaveBeenCalled();

        // Typography check stays compliant
        expect(wrapper.html()).not.toMatch(legacyClassPattern);

        // Item starting at 0 unmutes back to 100%
        const silentAudio: TimelineTrackItem = reactive({
          id: 'aud-zero',
          type: 'audio',
          name: 'silent.mp3',
          start: 0,
          duration: 3,
          volume: 0
        });
        timelineTracks.value[3]!.items.push(silentAudio);
        selectedTimelineItem.value = silentAudio;
        await wrapper.vm.$nextTick();

        expect(
          wrapper.find('[data-testid="media-track-muted-badge"]').exists()
        ).toBe(false);
        expect(
          wrapper.find('[data-testid="media-volume-readout"]').text()
        ).toBe('0%');
        await wrapper
          .find('button[data-testid="media-volume-mute-btn"]')
          .trigger('click');
        expect(silentAudio.volume).toBe(1);
        expect(
          wrapper.find('[data-testid="media-volume-readout"]').text()
        ).toBe('100%');
      } finally {
        mockClipperState.value = null;
      }
    });

    interface QuickEndFixtureOptions {
      trackType: TimelineTrackType;
      tracks: {
        text?: TimelineTrackItem[];
        image?: TimelineTrackItem[];
        video?: TimelineTrackItem[];
        audio?: TimelineTrackItem[];
      };
      selectedItem: TimelineTrackItem;
      timelineDuration: number;
      videoDuration: number;
      coverEnabled?: boolean;
      coverDuration?: number;
      audioLibrary?: ReturnType<typeof ref<AudioLibraryItem[]>>;
      fetchAudioLibrary?: ReturnType<typeof vi.fn>;
    }

    function mountQuickEndInspector(opts: QuickEndFixtureOptions) {
      const timelineTracks = ref<TimelineTrack[]>([
        {
          id: 'text',
          name: 'Text 1',
          type: 'text',
          items: opts.tracks.text ?? []
        },
        {
          id: 'image',
          name: 'Image 1',
          type: 'image',
          items: opts.tracks.image ?? []
        },
        {
          id: 'video',
          name: 'Main Video',
          type: 'video',
          items: opts.tracks.video ?? []
        },
        {
          id: 'audio',
          name: 'Audio 1',
          type: 'audio',
          items: opts.tracks.audio ?? []
        }
      ]);
      const selectedTimelineItem = ref<TimelineTrackItem | null>(
        opts.selectedItem
      );
      const trackRevisions = ref(createInitialTrackRevisions());
      const persistenceRevision = ref(0);
      const engine = createTimelineMutationEngine({
        timelineTracks,
        selectedTimelineItem,
        trackRevisions,
        persistenceRevision,
        canvasGestureActive: ref(false),
        isDraggingTimelineItem: ref(false),
        activeGestures: ref([]),
        nextGestureId: ref(0)
      });
      const commitSpy = vi.fn();

      mockClipperState.value = {
        timelineTracks,
        selectedTimelineItem,
        timelineDuration: ref(opts.timelineDuration),
        videoDuration: ref(opts.videoDuration),
        coverEnabled: ref(opts.coverEnabled ?? false),
        coverDuration: ref(opts.coverDuration ?? 0),
        audioLibrary: opts.audioLibrary,
        fetchAudioLibrary: opts.fetchAudioLibrary,
        beginTimelineGesture: engine.beginGesture,
        patchTimelineItem: engine.patchItem,
        commitTimelineGesture: engine.commitGesture,
        cancelTimelineGesture: engine.cancelGesture,
        commitToHistory: commitSpy
      } as unknown as typeof mockClipperState.value;

      const wrapper = mount(TimelinePropertiesInspector, {
        props: {
          trackId: opts.trackType
        },
        global: globalMountOptions
      });

      return {
        wrapper,
        timelineTracks,
        selectedTimelineItem,
        trackRevisions,
        persistenceRevision,
        commitSpy,
        cleanup: () => {
          mockClipperState.value = null;
        }
      };
    }

    it('renders To Next Item / To End quick-fit controls for Text layer with Cover Slide offset, disables blocked To End, and routes clicks through patchTimelineItem', async () => {
      const textItem: TimelineTrackItem = reactive({
        id: 'txt-fit-1',
        type: 'text',
        content: 'First Title',
        start: 2,
        duration: 3
      });
      const nextSibling: TimelineTrackItem = reactive({
        id: 'txt-fit-2',
        type: 'text',
        content: 'Second Title',
        start: 10,
        duration: 5
      });

      const ctx = mountQuickEndInspector({
        trackType: 'text',
        tracks: { text: [textItem, nextSibling] },
        selectedItem: textItem,
        timelineDuration: 23,
        videoDuration: 20,
        coverEnabled: true,
        coverDuration: 3
      });

      try {
        const toNextBtn = ctx.wrapper.find(
          '[data-testid="timing-fit-next-btn"]'
        );
        const toEndBtn = ctx.wrapper.find('[data-testid="timing-fit-end-btn"]');
        expect(toNextBtn.exists()).toBe(true);
        expect(toEndBtn.exists()).toBe(true);
        expect(toNextBtn.text()).toContain('To Next Item');
        expect(toEndBtn.text()).toContain('To End');

        // Cover Slide offset 3.0s + next relative start 10.0s = 13.0s global target end
        expect(toNextBtn.attributes('aria-disabled')).toBe('false');
        expect(toNextBtn.classes()).not.toContain('rounded-xl');
        expect(toNextBtn.classes()).toContain('hover:text-violet-300');
        expect(toNextBtn.classes()).toContain(
          'focus-visible:outline-violet-400'
        );
        expect(
          toNextBtn.find('[data-testid="timing-fit-next-value"]').text()
        ).toBe('13.0s');
        expect(
          toNextBtn.find('[data-testid="timing-fit-next-value"]').classes()
        ).toContain('text-violet-300');
        expect(toNextBtn.attributes('title')).toContain('13.0s');

        // To End is blocked by nextSibling and remains focusable via aria-disabled
        expect(toEndBtn.attributes('aria-disabled')).toBe('true');
        expect(toEndBtn.attributes('disabled')).toBeUndefined();
        expect(toEndBtn.classes()).toContain('cursor-not-allowed');
        expect(toEndBtn.attributes('title')).toBe(
          'Blocked by a later item on this track'
        );
        expect(toEndBtn.attributes('aria-description')).toBe(
          'Blocked by a later item on this track'
        );
        expect(
          toEndBtn.find('[data-testid="timing-fit-end-value"]').exists()
        ).toBe(false);

        // Clicking disabled To End is a no-op with zero history commits
        await toEndBtn.trigger('click');
        expect(textItem.duration).toBe(3);
        expect(ctx.commitSpy).not.toHaveBeenCalled();

        // Clicking To Next commits history once and routes mutation through engine
        const revBefore = ctx.trackRevisions.value.text;
        const persistBefore = ctx.persistenceRevision.value;
        await toNextBtn.trigger('click');

        expect(ctx.commitSpy).toHaveBeenCalledTimes(1);
        expect(textItem.duration).toBe(8);
        expect(ctx.trackRevisions.value.text).toBe(revBefore + 1);
        expect(ctx.persistenceRevision.value).toBe(persistBefore + 1);
        expect(toNextBtn.attributes('aria-disabled')).toBe('true');
        expect(toNextBtn.attributes('title')).toBe(
          'Already meets next item on this track'
        );
        expect(ctx.wrapper.html()).not.toMatch(legacyClassPattern);
      } finally {
        ctx.cleanup();
      }
    });

    it('renders cyan quick-fit controls for Image layer and extends to timeline end with live range update', async () => {
      const imageItem: TimelineTrackItem = reactive({
        id: 'img-fit-1',
        type: 'image',
        name: 'overlay.png',
        src: 'http://localhost:8000/assets/image_library/overlay.png',
        start: 2,
        duration: 4,
        x: 100,
        y: 100,
        width: 400,
        height: 400,
        naturalWidth: 800,
        naturalHeight: 800
      });

      const ctx = mountQuickEndInspector({
        trackType: 'image',
        tracks: {
          image: [imageItem],
          video: [{ id: 'vid-1', start: 0, duration: 15, mediaStart: 0 }]
        },
        selectedItem: imageItem,
        timelineDuration: 15,
        videoDuration: 15
      });

      try {
        const toNextBtn = ctx.wrapper.find(
          '[data-testid="timing-fit-next-btn"]'
        );
        const toEndBtn = ctx.wrapper.find('[data-testid="timing-fit-end-btn"]');

        expect(toNextBtn.attributes('aria-disabled')).toBe('true');
        expect(toEndBtn.attributes('aria-disabled')).toBe('false');
        expect(toEndBtn.classes()).toContain('hover:text-cyan-300');
        expect(
          toEndBtn.find('[data-testid="timing-fit-end-value"]').classes()
        ).toContain('text-cyan-300');
        expect(
          toEndBtn.find('[data-testid="timing-fit-end-value"]').text()
        ).toBe('15.0s');

        await toEndBtn.trigger('click');

        expect(ctx.commitSpy).toHaveBeenCalledTimes(1);
        expect(imageItem.duration).toBe(13);
        expect(ctx.wrapper.text()).toContain('2.0s to 15.0s');
        expect(toEndBtn.attributes('aria-disabled')).toBe('true');
        expect(toEndBtn.attributes('title')).toBe('Already at timeline end');
        expect(ctx.wrapper.html()).not.toMatch(legacyClassPattern);
      } finally {
        ctx.cleanup();
      }
    });

    it('renders blue quick-fit controls for Main Video segment, caps partial extend at videoDuration - mediaStart, and disables at source limit', async () => {
      const videoItem: TimelineTrackItem = reactive({
        id: 'vid-fit-1',
        type: 'video',
        name: 'Main Video',
        start: 1,
        duration: 3,
        mediaStart: 4
      });

      // videoDuration = 10s, mediaStart = 4s -> max playable = 6s (end at 1.0 + 6.0 = 7.0s)
      const ctx = mountQuickEndInspector({
        trackType: 'video',
        tracks: {
          text: [{ id: 'txt-long', start: 0, duration: 20 }],
          video: [videoItem]
        },
        selectedItem: videoItem,
        timelineDuration: 20,
        videoDuration: 10
      });

      try {
        const toEndBtn = ctx.wrapper.find('[data-testid="timing-fit-end-btn"]');
        expect(toEndBtn.attributes('aria-disabled')).toBe('false');
        expect(toEndBtn.classes()).toContain('hover:text-blue-300');
        expect(
          toEndBtn.find('[data-testid="timing-fit-end-value"]').classes()
        ).toContain('text-blue-300');
        expect(
          toEndBtn.find('[data-testid="timing-fit-end-value"]').text()
        ).toBe('7.0s');
        expect(toEndBtn.attributes('title')).toBe(
          'Extend end to source media limit (7.0s; timeline ends at 20.0s)'
        );
        expect(toEndBtn.attributes('aria-description')).toBe(
          'Extend end to source media limit (7.0s; timeline ends at 20.0s)'
        );

        await toEndBtn.trigger('click');

        expect(ctx.commitSpy).toHaveBeenCalledTimes(1);
        expect(videoItem.duration).toBe(6);
        expect(toEndBtn.attributes('aria-disabled')).toBe('true');
        expect(toEndBtn.attributes('title')).toBe('At source media limit');
        expect(ctx.wrapper.html()).not.toMatch(legacyClassPattern);
      } finally {
        ctx.cleanup();
      }
    });

    it('lazily fetches Audio Library once, caps Audio extend by normalized src duration, and trims overhanging Audio back to timelineDuration', async () => {
      const audioItem: TimelineTrackItem = reactive({
        id: 'aud-fit-1',
        type: 'audio',
        name: 'bgm.mp3',
        src: '/assets/audio_library/bgm.mp3?t=1700000111',
        start: 1,
        duration: 4
      });
      const audioLibrary = ref<AudioLibraryItem[]>([]);
      const fetchAudioLibrarySpy = vi.fn(async () => {
        audioLibrary.value = [
          {
            id: 'lib-aud-1',
            name: 'bgm.mp3',
            filename: 'bgm.mp3',
            url: '/assets/audio_library/bgm.mp3',
            src: 'http://localhost:8000/assets/audio_library/bgm.mp3?t=1700000999',
            duration: 9,
            size: 2048
          }
        ];
      });

      const ctx = mountQuickEndInspector({
        trackType: 'audio',
        tracks: {
          video: [{ id: 'vid-1', start: 0, duration: 15, mediaStart: 0 }],
          audio: [audioItem]
        },
        selectedItem: audioItem,
        timelineDuration: 18,
        videoDuration: 15,
        coverEnabled: true,
        coverDuration: 3,
        audioLibrary,
        fetchAudioLibrary: fetchAudioLibrarySpy
      });

      try {
        await Promise.resolve();
        await ctx.wrapper.vm.$nextTick();

        expect(fetchAudioLibrarySpy).toHaveBeenCalledTimes(1);

        const toEndBtn = ctx.wrapper.find('[data-testid="timing-fit-end-btn"]');
        expect(toEndBtn.classes()).toContain('hover:text-emerald-300');
        expect(
          toEndBtn.find('[data-testid="timing-fit-end-value"]').classes()
        ).toContain('text-emerald-300');
        // Global start 1.0s + source duration 9.0s = 10.0s capped end
        expect(
          toEndBtn.find('[data-testid="timing-fit-end-value"]').text()
        ).toBe('10.0s');

        await toEndBtn.trigger('click');
        expect(audioItem.duration).toBe(9);
        expect(toEndBtn.attributes('aria-disabled')).toBe('true');

        // Switch to another overhanging audio item whose asset isn't in library (uncapped trim to 18.0s)
        const overhangAudio: TimelineTrackItem = reactive({
          id: 'aud-fit-overhang',
          type: 'audio',
          name: 'custom-sfx.mp3',
          src: 'data:audio/mp3;base64,SUQz',
          start: 11,
          duration: 25
        });
        ctx.timelineTracks.value[3]!.items.push(overhangAudio);
        ctx.selectedTimelineItem.value = overhangAudio;
        await ctx.wrapper.vm.$nextTick();

        // fetchAudioLibrary was already requested once
        expect(fetchAudioLibrarySpy).toHaveBeenCalledTimes(1);

        const toNextBtn = ctx.wrapper.find(
          '[data-testid="timing-fit-next-btn"]'
        );
        expect(toNextBtn.attributes('aria-disabled')).toBe('true');
        expect(toEndBtn.attributes('aria-disabled')).toBe('false');
        expect(
          toEndBtn.find('[data-testid="timing-fit-end-value"]').text()
        ).toBe('18.0s');
        expect(toEndBtn.attributes('title')).toBe(
          'Trim end to timeline end (18.0s)'
        );

        await toEndBtn.trigger('click');
        expect(overhangAudio.duration).toBe(7);
        expect(ctx.wrapper.html()).not.toMatch(legacyClassPattern);
      } finally {
        ctx.cleanup();
      }
    });
  });
});
