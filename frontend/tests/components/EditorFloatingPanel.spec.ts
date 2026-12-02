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
    hooks: ref([mockActiveHook.value]),
    savedHooks: ref([]),
    seekTo: mockSeekTo,
    toggleSubtitles: vi.fn(),
    scheduleSessionSave: vi.fn()
  })
}));

describe('EditorFloatingPanel Gating & Local State Persistence', () => {
  beforeEach(() => {
    mockCurrentTime.value = 0;
    mockTimelineTracks.value = undefined;
    mockSeekTo.mockClear();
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
});
