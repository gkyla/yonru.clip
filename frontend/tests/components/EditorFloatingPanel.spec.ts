// @vitest-environment nuxt
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { nextTick, ref } from 'vue';
import EditorFloatingPanel from '../../app/components/editor/EditorFloatingPanel.vue';
import { SubtitleLayoutEngine } from '../../app/utils/subtitleChunker';

const mockCurrentTime = ref(0);
const mockSubtitleMode = ref('word');
const mockSubtitleSyncOffset = ref(0);
const mockSubtitlesEnabled = ref(true);
const mockThumbnailEnabled = ref(false);
const mockThumbnailDuration = ref(0);
const mockIsSessionSaving = ref(false);
const mockTimelineTracks = ref<any[] | undefined>(undefined);
const mockTranscriptRevision = ref(0);
const mockBumpTranscriptRevision = vi.fn(() => {
  mockTranscriptRevision.value += 1;
});
const mockScheduleSessionSave = vi.fn();
const mockSeekTo = vi.fn();
const mockActiveHook = ref<any>({
  start: 0,
  end: 10,
  theme: 'Hook Theme',
  transcript_quote: 'Hello world from Yonru'
});
const mockFullTranscript = ref([
  { text: 'hello', start: 0, duration: 1 },
  { text: 'world', start: 1, duration: 1 },
  { text: 'clip', start: 2, duration: 1 }
]);

vi.mock('../../app/composables/useClipperState', () => ({
  useClipperState: () => ({
    currentTime: mockCurrentTime,
    subtitleMode: mockSubtitleMode,
    subtitleSyncOffset: mockSubtitleSyncOffset,
    subtitlesEnabled: mockSubtitlesEnabled,
    thumbnailEnabled: mockThumbnailEnabled,
    thumbnailDuration: mockThumbnailDuration,
    isSessionSaving: mockIsSessionSaving,
    timelineTracks: mockTimelineTracks,
    activeHook: mockActiveHook,
    fullTranscript: mockFullTranscript,
    transcriptRevision: mockTranscriptRevision,
    bumpTranscriptRevision: mockBumpTranscriptRevision,
    hooks: ref([mockActiveHook.value]),
    savedHooks: ref([]),
    seekTo: mockSeekTo,
    toggleSubtitles: vi.fn(),
    scheduleSessionSave: mockScheduleSessionSave
  })
}));

describe('EditorFloatingPanel Gating & Local State Persistence', () => {
  beforeEach(() => {
    mockCurrentTime.value = 0;
    mockTimelineTracks.value = undefined;
    mockTranscriptRevision.value = 0;
    mockBumpTranscriptRevision.mockClear();
    mockScheduleSessionSave.mockClear();
    mockSeekTo.mockClear();
    mockFullTranscript.value = [
      { text: 'hello', start: 0, duration: 1 },
      { text: 'world', start: 1, duration: 1 },
      { text: 'clip', start: 2, duration: 1 }
    ];
  });

  it('performs 0 findChunkIndexAt scans while closed or on quote/thumbnail tabs and preserves auto-scroll toggle', async () => {
    const findSpy = vi.spyOn(
      SubtitleLayoutEngine.prototype,
      'findChunkIndexAt'
    );

    const wrapper = mount(EditorFloatingPanel, {
      props: {
        isPanelOpen: false,
        editorTab: 'edit'
      },
      global: {
        stubs: {
          Icon: true,
          CoverEditor: true,
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    // Closed panel: ticking currentTime does ZERO chunk lookups
    for (const t of [0.2, 1.4, 2.3]) {
      mockCurrentTime.value = t;
      await nextTick();
    }
    expect(findSpy).toHaveBeenCalledTimes(0);

    // Open on quote tab: ticking currentTime does ZERO chunk lookups
    await wrapper.setProps({ isPanelOpen: true, editorTab: 'quote' });
    mockCurrentTime.value = 0.5;
    await nextTick();
    mockCurrentTime.value = 1.5;
    await nextTick();
    expect(findSpy).toHaveBeenCalledTimes(0);

    // Open on thumbnail tab: ticking currentTime does ZERO chunk lookups
    await wrapper.setProps({ isPanelOpen: true, editorTab: 'thumbnail' });
    mockCurrentTime.value = 2.5;
    await nextTick();
    expect(findSpy).toHaveBeenCalledTimes(0);

    // Open on edit tab: active chunk lookup activates and highlights active segment
    await wrapper.setProps({ isPanelOpen: true, editorTab: 'edit' });
    mockCurrentTime.value = 1.5;
    await nextTick();
    expect(findSpy).toHaveBeenCalled();

    const seg1 = wrapper.find('#seg-1');
    expect(seg1.exists()).toBe(true);
    expect(seg1.classes().join(' ')).toContain('border-accent-500/60');

    // Toggle Auto-Scroll OFF, close panel, reopen -> local toggle state persists
    const autoScrollBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Auto-Scroll'));
    expect(autoScrollBtn).toBeDefined();
    await autoScrollBtn!.trigger('click');
    expect(wrapper.text()).toContain('Auto-Scroll OFF');

    await wrapper.setProps({ isPanelOpen: false });
    await nextTick();
    await wrapper.setProps({ isPanelOpen: true });
    await nextTick();
    expect(wrapper.text()).toContain('Auto-Scroll OFF');

    findSpy.mockRestore();
  });

  it('does not highlight segments on blank timeline gaps and jumps into moved Main Video block coordinates', async () => {
    mockTimelineTracks.value = [
      {
        id: 'video',
        name: 'Main Video',
        type: 'video',
        items: [{ id: 'v1', start: 4, duration: 10, mediaStart: 0 }]
      }
    ];
    mockCurrentTime.value = 1.0;

    const wrapper = mount(EditorFloatingPanel, {
      props: {
        isPanelOpen: true,
        editorTab: 'edit'
      },
      global: {
        stubs: {
          Icon: true,
          CoverEditor: true,
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    await nextTick();
    // Blank timeline at 1.0s (< 4.0s): no active highlight
    expect(wrapper.findAll('.border-accent-500\\/60')).toHaveLength(0);

    // Move playhead to 5.5s (media 1.5s) -> #seg-1 ('world', 1..2s) highlighted
    mockCurrentTime.value = 5.5;
    await nextTick();
    const seg1 = wrapper.find('#seg-1');
    expect(seg1.exists()).toBe(true);
    expect(seg1.classes().join(' ')).toContain('border-accent-500/60');

    // Clicking play on #seg-1 seeks to 4 + 1 = 5.0s
    const playBtn = seg1.find('button[title="Play from this segment start"]');
    expect(playBtn.exists()).toBe(true);
    await playBtn.trigger('click');
    expect(mockSeekTo).toHaveBeenCalledWith(5);
  });

  it('routes inline text, start, and end edits through SubtitleLayoutEngine and bumps transcriptRevision without circular refs', async () => {
    mockCurrentTime.value = 0.5;

    const wrapper = mount(EditorFloatingPanel, {
      props: {
        isPanelOpen: true,
        editorTab: 'edit'
      },
      global: {
        stubs: {
          Icon: true,
          CoverEditor: true,
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    await nextTick();
    expect(wrapper.find('#seg-0').classes().join(' ')).toContain(
      'border-accent-500/60'
    );

    const textarea = wrapper.find('#seg-0 textarea');
    await textarea.setValue('updated');

    expect(mockFullTranscript.value[0]!.text).toBe('updated');
    expect(mockBumpTranscriptRevision).toHaveBeenCalledTimes(1);
    expect(mockScheduleSessionSave).toHaveBeenCalledWith('transcript');

    const startInput = wrapper.find('#seg-0 input[title="Start time (sec)"]');
    await startInput.setValue('0.2');
    await nextTick();

    expect(mockFullTranscript.value[0]!.start).toBeCloseTo(0.2, 5);
    expect(mockBumpTranscriptRevision).toHaveBeenCalledTimes(2);
    expect(mockScheduleSessionSave).toHaveBeenCalledTimes(2);

    const endInput = wrapper.find('#seg-0 input[title="End time (sec)"]');
    await endInput.setValue('0.4'); // duration becomes 0.2 -> [0.2..0.4), no longer covers 0.5s
    await nextTick();

    expect(mockFullTranscript.value[0]!.duration).toBeCloseTo(0.2, 5);
    expect(mockBumpTranscriptRevision).toHaveBeenCalledTimes(3);
    expect(wrapper.find('#seg-0').classes().join(' ')).not.toContain(
      'border-accent-500/60'
    );

    // Master transcript stays clean of circular flatWords/originalSegment properties
    expect(Object.keys(mockFullTranscript.value[0]!)).not.toContain(
      'flatWords'
    );
    expect(() => JSON.stringify(mockFullTranscript.value)).not.toThrow();
  });

  it('places right-edge scrollbars flush with p-3 body inset across Subtitle, Quote, and Cover tabs', async () => {
    const wrapper = mount(EditorFloatingPanel, {
      props: {
        isPanelOpen: true,
        editorTab: 'edit'
      },
      global: {
        stubs: {
          Icon: true,
          CoverEditor: { template: '<div data-testid="cover-stub" />' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    for (const tab of ['edit', 'quote', 'thumbnail'] as const) {
      await wrapper.setProps({ editorTab: tab });
      await nextTick();
      const panel = wrapper.find('.w-\\[500px\\]');
      expect(panel.exists()).toBe(true);
      expect(panel.classes()).toContain('p-0');
      expect(panel.classes()).not.toContain('p-3');
      expect(panel.classes()).not.toContain('p-6');
      expect(panel.classes()).not.toContain('pt-4');
    }

    await wrapper.setProps({ editorTab: 'edit' });
    await nextTick();
    const subtitleScroll = wrapper.find('.overflow-y-auto.custom-scrollbar');
    expect(subtitleScroll.exists()).toBe(true);
    expect(subtitleScroll.classes()).toContain('p-3');
    expect(subtitleScroll.classes()).not.toContain('pr-1.5');

    await wrapper.setProps({ editorTab: 'quote' });
    await nextTick();
    const quoteScroll = wrapper.find('[data-testid="quote-panel-scroll"]');
    expect(quoteScroll.exists()).toBe(true);
    expect(quoteScroll.classes()).toContain('overflow-y-auto');
    expect(quoteScroll.classes()).toContain('custom-scrollbar');
    expect(quoteScroll.classes()).toContain('p-3');
  });

  it('renders a clear empty state for zero-speech clips without errors or em dashes', async () => {
    mockFullTranscript.value = [];
    const wrapper = mount(EditorFloatingPanel, {
      props: {
        isPanelOpen: true,
        editorTab: 'edit'
      },
      global: {
        stubs: {
          Icon: true,
          CoverEditor: true,
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    await nextTick();
    expect(wrapper.text()).toContain('0 Segments');
    const emptyState = wrapper.find('[data-testid="empty-transcript-state"]');
    expect(emptyState.exists()).toBe(true);
    expect(emptyState.text()).toContain('No spoken words in this clip');
    expect(emptyState.text()).not.toContain('—');

    mockCurrentTime.value = 2.5;
    await nextTick();
    mockCurrentTime.value = 5.0;
    await nextTick();
    expect(
      wrapper.find('[data-testid="empty-transcript-state"]').exists()
    ).toBe(true);
  });
});
