import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import SidebarSettings from '../../app/components/SidebarSettings.vue';
import PresetStudioModal from '../../app/components/editor/PresetStudioModal.vue';
import { SUBTITLE_PRESETS } from '../../app/constants/subtitlePresets';
import { computed, ref } from 'vue';
import {
  clampSplitOffset,
  isDefaultSplitZoom
} from '../../app/composables/useSplitFramingMode';

const activeSafeZone = ref('none');
const safeZoneOpacity = ref(50);
const safeZoneColor = ref('#000000');

const splitZoomTop = ref(1.0);
const splitZoomBottom = ref(1.0);
const splitOffsetXTop = ref(0);
const splitOffsetYTop = ref(0);
const splitOffsetXBottom = ref(0);
const splitOffsetYBottom = ref(0);
const splitFramingMode = ref(false);

const mockState = {
  jobStatus: ref('ready'),
  renderStatus: ref('ready'),
  isOverlayVisible: ref(false),
  subtitlePreset: ref('bold-podcast'),
  subtitleMode: ref('3_words'),
  subtitleAnimation: ref('pop'),
  subtitleHighlightMode: ref('color'),
  subtitleBackground: ref('none'),
  subtitlePosition: ref('bottom'),
  font: ref('Inter'),
  fontSize: ref(80),
  subtitleFontWeight: ref(700),
  subtitleStrokeWidth: ref(3),
  subtitleTextTransform: ref('uppercase'),
  subtitleWordSpacing: ref(0),
  subtitleTextColor: ref('#FFFFFF'),
  subtitleHighlightColor: ref('#FFD700'),
  subtitleStrokeColor: ref('#000000'),
  subtitleOffset: ref(50),
  subtitleSyncOffset: ref(0),
  subtitlesEnabled: ref(true),
  toggleSubtitles: vi.fn(),
  autoAdaptiveSubtitles: ref(true),
  subtitleBackgroundOpacity: ref(0.8),
  videoLayout: ref('vertical'),
  landscapeBackground: ref('black'),
  landscapeBlurRadius: ref(25),
  landscapeDarkness: ref(35),
  cropMode: ref('manual'),
  cropPercentX: ref(50),
  cropPercentXTop: ref(50),
  cropPercentXBottom: ref(50),
  splitZoomTop,
  splitZoomBottom,
  splitOffsetXTop,
  splitOffsetYTop,
  splitOffsetXBottom,
  splitOffsetYBottom,
  splitFramingMode,
  hasSplitOffsetAdjustment: computed(
    () =>
      clampSplitOffset(splitOffsetXTop.value) !== 0 ||
      (!isDefaultSplitZoom(splitZoomTop.value) &&
        clampSplitOffset(splitOffsetYTop.value) !== 0) ||
      clampSplitOffset(splitOffsetXBottom.value) !== 0 ||
      (!isDefaultSplitZoom(splitZoomBottom.value) &&
        clampSplitOffset(splitOffsetYBottom.value) !== 0)
  ),
  hasCustomSplitFraming: computed(
    () =>
      !isDefaultSplitZoom(splitZoomTop.value) ||
      !isDefaultSplitZoom(splitZoomBottom.value) ||
      clampSplitOffset(splitOffsetXTop.value) !== 0 ||
      (!isDefaultSplitZoom(splitZoomTop.value) &&
        clampSplitOffset(splitOffsetYTop.value) !== 0) ||
      clampSplitOffset(splitOffsetXBottom.value) !== 0 ||
      (!isDefaultSplitZoom(splitZoomBottom.value) &&
        clampSplitOffset(splitOffsetYBottom.value) !== 0)
  ),
  enterSplitFramingMode: vi.fn(() => {
    splitFramingMode.value = true;
    return true;
  }),
  exitSplitFramingMode: vi.fn(() => {
    splitFramingMode.value = false;
  }),
  resetSplitFraming: vi.fn(() => {
    splitZoomTop.value = 1.0;
    splitZoomBottom.value = 1.0;
    splitOffsetXTop.value = 0;
    splitOffsetYTop.value = 0;
    splitOffsetXBottom.value = 0;
    splitOffsetYBottom.value = 0;
  }),
  cropMap: ref<any[]>([]),
  currentTime: ref(0),
  isPlaying: ref(false),
  activeSafeZone,
  safeZoneOpacity,
  safeZoneColor,
  activeHook: ref({ theme: 'Test Hook' }),
  outputUrl: ref<string | null>(null),
  seekTo: vi.fn(),
  showToast: vi.fn(),
  saveDefaultStyleSettings: vi.fn(),
  saveStyleSettings: vi.fn(),
  renderClip: vi.fn()
};

vi.mock('../../app/composables/useClipperState', () => ({
  useClipperState: () => mockState,
  FONT_OPTIONS: [
    'Inter',
    'Montserrat',
    'Poppins',
    'Oswald',
    'Bebas Neue',
    'Outfit',
    'Noto Sans'
  ]
}));

describe('SidebarSettings Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockState.jobStatus.value = 'ready';
    mockState.renderStatus.value = 'ready';
    mockState.subtitleBackground.value = 'none';
    mockState.outputUrl.value = null;
    mockState.cropMode.value = 'manual';
    mockState.cropMap.value = [];
    mockState.currentTime.value = 0;
    mockState.isPlaying.value = false;
    mockState.splitZoomTop.value = 1.0;
    mockState.splitZoomBottom.value = 1.0;
    mockState.splitOffsetXTop.value = 0;
    mockState.splitOffsetYTop.value = 0;
    mockState.splitOffsetXBottom.value = 0;
    mockState.splitOffsetYBottom.value = 0;
    mockState.splitFramingMode.value = false;
  });

  it('renders concise tab labels (Presets, Text, Layout) with Presets active by default', () => {
    const wrapper = mount(SidebarSettings, {
      global: {
        stubs: { Icon: true, NuxtIcon: true, BlacklistSettings: true }
      }
    });

    expect(wrapper.text()).toContain('Presets');
    expect(wrapper.text()).toContain('Text');
    expect(wrapper.text()).toContain('Layout');

    // Active preset and Sync Offset should be visible in Presets tab
    expect(wrapper.text()).toContain('Hormozi Bold');
    expect(wrapper.text()).not.toContain('Quick Styles');
    // Active Preset Viewport should display live studio preview
    expect(wrapper.text()).toContain('Change');
    expect(wrapper.text()).toContain('THAT WAS CRAZY');
    expect(wrapper.find('.preset-studio-viewport').exists()).toBe(true);
    expect(wrapper.text()).toContain('Subtitle Offset (Timing)');
    expect(wrapper.text()).toContain('Reset');
  });

  it('resets subtitle sync offset to 150ms when reset button is clicked', async () => {
    mockState.subtitleSyncOffset.value = 250;
    const wrapper = mount(SidebarSettings, {
      global: {
        stubs: { Icon: true, NuxtIcon: true, BlacklistSettings: true }
      }
    });

    const resetButton = wrapper.find(
      'button[title="Reset to default (150ms)"]'
    );
    expect(resetButton.exists()).toBe(true);
    await resetButton.trigger('click');
    expect(mockState.subtitleSyncOffset.value).toBe(150);
  });

  it('applies Hormozi Bold preset with Montserrat and 0px stroke correctly', async () => {
    const wrapper = mount(SidebarSettings, {
      global: {
        stubs: { Icon: true, NuxtIcon: true, BlacklistSettings: true }
      }
    });

    const modal = wrapper.findComponent(PresetStudioModal);
    const hormoziPreset = SUBTITLE_PRESETS.find(p => p.id === 'bold-podcast')!;
    modal.vm.$emit('select', hormoziPreset);

    expect(mockState.subtitlePreset.value).toBe('bold-podcast');
    expect(mockState.font.value).toBe('Montserrat');
    expect(mockState.subtitleStrokeWidth.value).toBe(0);
    expect(mockState.subtitleHighlightColor.value).toBe('#CFFF50');
    expect(mockState.subtitleTextTransform.value).toBe('uppercase');
  });

  it('applies Cinematic Docu preset with Noto Sans, underline capsule, and gradient background', async () => {
    const wrapper = mount(SidebarSettings, {
      global: {
        stubs: { Icon: true, NuxtIcon: true, BlacklistSettings: true }
      }
    });

    const modal = wrapper.findComponent(PresetStudioModal);
    const docuPreset = SUBTITLE_PRESETS.find(p => p.id === 'documentary')!;
    modal.vm.$emit('select', docuPreset);

    expect(mockState.subtitlePreset.value).toBe('documentary');
    expect(mockState.font.value).toBe('Noto Sans');
    expect(mockState.subtitleHighlightMode.value).toBe('underline');
    expect(mockState.subtitleBackground.value).toBe('none');
    expect(mockState.subtitleStrokeWidth.value).toBe(2);
  });

  it('renders standard text background options (None, Dark Box, Blur Pill)', async () => {
    const wrapper = mount(SidebarSettings, {
      global: {
        stubs: { Icon: true, NuxtIcon: true, BlacklistSettings: true }
      }
    });

    const tabs = wrapper.findAll('button.tab-btn');
    await tabs[1]!.trigger('click');

    expect(wrapper.text()).toContain('Text Background');
    expect(wrapper.text()).toContain('None');
    expect(wrapper.text()).toContain('Dark Box');
    expect(wrapper.text()).toContain('Blur Pill');
    expect(wrapper.text()).not.toContain('Gradient');
  });

  it('switches tabs smoothly when clicked', async () => {
    const wrapper = mount(SidebarSettings, {
      global: {
        stubs: { Icon: true, NuxtIcon: true, BlacklistSettings: true }
      }
    });

    const tabs = wrapper.findAll('button.tab-btn');
    expect(tabs.length).toBe(3);

    // Click Text tab
    await tabs[1]!.trigger('click');
    expect(wrapper.text()).toContain('Font Family');
    expect(wrapper.text()).toContain('Size');

    // Click Layout tab
    await tabs[2]!.trigger('click');
    expect(wrapper.text()).toContain('Video Layout Mode');
    expect(wrapper.text()).not.toContain('Safe Zone Overlay');
    expect(wrapper.text()).toContain('Y-Offset (Vertical)');
  });

  it('renders ultra-compact single-row sticky footer in all tabs', async () => {
    const wrapper = mount(SidebarSettings, {
      global: {
        stubs: { Icon: true, NuxtIcon: true, BlacklistSettings: true }
      }
    });

    expect(wrapper.text()).toContain('Save Style');
    expect(wrapper.text()).toContain('RENDER CLIP');

    // Switch to Text tab
    const tabs = wrapper.findAll('button.tab-btn');
    await tabs[1]!.trigger('click');

    // Sticky action footer should still be present
    expect(wrapper.text()).toContain('Save Style');
    expect(wrapper.text()).toContain('RENDER CLIP');
  });

  it('disables Save Style and RENDER CLIP buttons when clip is not loaded (jobStatus != ready)', async () => {
    mockState.jobStatus.value = 'cutting';
    const wrapper = mount(SidebarSettings, {
      global: {
        stubs: { Icon: true, NuxtIcon: true, BlacklistSettings: true }
      }
    });

    const buttons = wrapper.findAll('button');
    const saveBtn = buttons.find(b => b.text().includes('Save Style'));
    const renderBtn = buttons.find(b => b.text().includes('RENDER CLIP'));

    expect(saveBtn?.attributes('disabled')).toBeDefined();
    expect(renderBtn?.attributes('disabled')).toBeDefined();
  });

  it('renders compact Split Speaker Framing summary card without inline range sliders when split mode is active', async () => {
    mockState.cropMode.value = 'face_tracking';
    mockState.cropMap.value = [
      { time: 0, x: 500, mode: 'split', top_x: 300, bottom_x: 700 }
    ];
    mockState.currentTime.value = 0;

    const wrapper = mount(SidebarSettings, {
      global: {
        stubs: { Icon: true, NuxtIcon: true, BlacklistSettings: true }
      }
    });

    // Click Layout tab
    const tabs = wrapper.findAll('button.tab-btn');
    await tabs[2]!.trigger('click');

    const card = wrapper.find('[data-testid="split-framing-summary-card"]');
    expect(card.exists()).toBe(true);
    expect(card.text()).toContain('Split Speaker Framing');
    expect(card.text()).toContain('Split active');
    expect(card.text()).toContain('Default (1.00x)');
    expect(card.text()).toContain('Adjust on Canvas');
    expect(card.findAll('input[type="range"]')).toHaveLength(0);
  });

  it('displays mixed zoom summary and offset indicator in the compact sidebar card', async () => {
    mockState.cropMode.value = 'face_tracking';
    mockState.cropMap.value = [
      { time: 0, x: 500, mode: 'split', top_x: 300, bottom_x: 700 }
    ];
    mockState.currentTime.value = 0;
    mockState.splitZoomTop.value = 1.35;
    mockState.splitZoomBottom.value = 1.6;
    mockState.splitOffsetXTop.value = 12;

    const wrapper = mount(SidebarSettings, {
      global: {
        stubs: { Icon: true, NuxtIcon: true, BlacklistSettings: true }
      }
    });

    // Click Layout tab
    const tabs = wrapper.findAll('button.tab-btn');
    await tabs[2]!.trigger('click');

    expect(wrapper.find('[data-testid="split-zoom-summary"]').text()).toContain(
      'Top 1.35x / Bottom 1.60x'
    );
    expect(
      wrapper.find('[data-testid="split-offset-summary"]').text()
    ).toContain('Offset adjusted');
  });

  it('displays solo status tag and toggles Split Framing Mode through enter/exit seams on button click', async () => {
    mockState.cropMode.value = 'face_tracking';
    mockState.cropMap.value = [
      { time: 0, x: 500, mode: 'single' },
      { time: 10, x: 500, mode: 'split', top_x: 300, bottom_x: 700 }
    ];
    mockState.currentTime.value = 2;

    const wrapper = mount(SidebarSettings, {
      global: {
        stubs: { Icon: true, NuxtIcon: true, BlacklistSettings: true }
      }
    });

    // Click Layout tab
    const tabs = wrapper.findAll('button.tab-btn');
    await tabs[2]!.trigger('click');

    expect(
      wrapper.find('[data-testid="split-framing-status-tag"]').text()
    ).toContain('Applies to split shots');

    const adjustBtn = wrapper.find('[data-testid="adjust-split-framing-btn"]');
    expect(adjustBtn.exists()).toBe(true);
    await adjustBtn.trigger('click');

    expect(mockState.enterSplitFramingMode).toHaveBeenCalledTimes(1);
    expect(mockState.splitFramingMode.value).toBe(true);
    expect(adjustBtn.text()).toContain('Finish Framing');

    await adjustBtn.trigger('click');
    expect(mockState.exitSplitFramingMode).toHaveBeenCalledTimes(1);
    expect(mockState.splitFramingMode.value).toBe(false);
    expect(adjustBtn.text()).toContain('Adjust on Canvas');
  });

  it('renders Landscape Background Treatment controls and sliders when videoLayout is landscape', async () => {
    mockState.videoLayout.value = 'landscape';
    mockState.landscapeBackground.value = 'black';
    mockState.landscapeBlurRadius.value = 25;
    mockState.landscapeDarkness.value = 35;

    const wrapper = mount(SidebarSettings, {
      global: {
        stubs: { Icon: true, NuxtIcon: true, BlacklistSettings: true }
      }
    });

    // Click Layout tab
    const tabs = wrapper.findAll('button.tab-btn');
    await tabs[2]!.trigger('click');

    // Verify Background Treatment section exists
    expect(wrapper.text()).toContain('Background Treatment');
    expect(wrapper.text()).toContain('Solid Black');
    expect(wrapper.text()).toContain('Blurred Video');

    // Find and click Blurred Video button
    const blurBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Blurred Video'));
    expect(blurBtn?.exists()).toBe(true);
    await blurBtn?.trigger('click');

    expect(mockState.landscapeBackground.value).toBe('blur');
    await wrapper.vm.$nextTick();

    // Verify sliders appear
    expect(wrapper.text()).toContain('Blur Radius');
    expect(wrapper.text()).toContain('25px');
    expect(wrapper.text()).toContain('Dimming Overlay');
    expect(wrapper.text()).toContain('35%');

    // Click Solid Black button
    const blackBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Solid Black'));
    expect(blackBtn?.exists()).toBe(true);
    await blackBtn?.trigger('click');

    expect(mockState.landscapeBackground.value).toBe('black');
  });

  it('toggles subtitle visibility in Subtitle Pacing section and disables mode buttons when off', async () => {
    mockState.subtitlesEnabled.value = true;
    const wrapper = mount(SidebarSettings, {
      global: {
        stubs: { Icon: true, NuxtIcon: true, BlacklistSettings: true }
      }
    });
    expect(wrapper.text()).toContain('Subtitle Pacing');
    expect(wrapper.text()).toContain('Subtitles Active');

    // Toggle subtitles off
    const toggleBtn = wrapper.find('button[title="Disable Subtitles"]');
    expect(toggleBtn.exists()).toBe(true);
    await toggleBtn.trigger('click');
    expect(mockState.toggleSubtitles).toHaveBeenCalled();

    // Set mockState to false to simulate reactive update
    mockState.subtitlesEnabled.value = false;
    await wrapper.vm.$nextTick();
    expect(wrapper.text()).toContain('Subtitles Hidden');

    // Verify 1 Word button is disabled when subtitles are off
    const wordBtn = wrapper.findAll('button').find(b => b.text() === '1 Word');
    expect(wordBtn?.attributes('disabled')).toBeDefined();
  });

  it('updates preset styles without issuing duplicate imperative saveStyleSettings calls', async () => {
    const wrapper = mount(SidebarSettings, {
      global: {
        stubs: { Icon: true, NuxtIcon: true, BlacklistSettings: true }
      }
    });

    const targetPreset = SUBTITLE_PRESETS[0]!;
    const modal = wrapper.findComponent(PresetStudioModal);
    modal.vm.$emit('select', targetPreset);

    expect(mockState.subtitlePreset.value).toBe(targetPreset.id);
    expect(mockState.font.value).toBe(targetPreset.font);
    expect(mockState.saveStyleSettings).not.toHaveBeenCalled();
  });

  it('dims and disables scrollable settings content view when isEditorLocked or in render preview', async () => {
    mockState.outputUrl.value = 'http://localhost/out.mp4';
    mockState.jobStatus.value = 'ready';
    mockState.renderStatus.value = 'ready';

    const wrapper = mount(SidebarSettings, {
      global: {
        stubs: { Icon: true, NuxtIcon: true, BlacklistSettings: true }
      }
    });

    const scrollArea = wrapper.find('.custom-scrollbar > div');
    expect(scrollArea.classes()).toContain('opacity-40');
    expect(scrollArea.classes()).toContain('pointer-events-none');
  });

  it('disables Save Style and RENDER CLIP buttons when in render preview mode', async () => {
    mockState.outputUrl.value = 'http://localhost/out.mp4';
    const wrapper = mount(SidebarSettings, {
      global: {
        stubs: { Icon: true, NuxtIcon: true, BlacklistSettings: true }
      }
    });

    const buttons = wrapper.findAll('button');
    const saveBtn = buttons.find(b => b.text().includes('Save Style'));
    const renderBtn = buttons.find(b => b.text().includes('RENDER CLIP'));

    expect(saveBtn?.attributes('disabled')).toBeDefined();
    expect(renderBtn?.attributes('disabled')).toBeDefined();
  });

  it('pauses sidebar PresetStudioViewport while PresetStudioModal is open and resumes when closed', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    try {
      const wrapper = mount(SidebarSettings, {
        global: {
          stubs: {
            Icon: true,
            NuxtIcon: true,
            BlacklistSettings: true,
            PresetStudioModal: true
          }
        }
      });
      await wrapper.vm.$nextTick();

      const sidebarViewport = wrapper.find('.preset-studio-viewport');
      expect(sidebarViewport.attributes('data-animation-paused')).toBe('false');

      const changeBtn = wrapper
        .findAll('button')
        .find(b => b.text().includes('Change'));
      expect(changeBtn).toBeDefined();
      await changeBtn!.trigger('click');
      await wrapper.vm.$nextTick();

      expect(sidebarViewport.attributes('data-animation-paused')).toBe('true');

      const modal = wrapper.findComponent(PresetStudioModal);
      modal.vm.$emit('close');
      await wrapper.vm.$nextTick();

      expect(sidebarViewport.attributes('data-animation-paused')).toBe('false');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('pauses playback immediately without moving the playhead when RENDER CLIP is clicked', async () => {
    mockState.isPlaying.value = true;
    mockState.currentTime.value = 12.5;
    const wrapper = mount(SidebarSettings, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          BlacklistSettings: true,
          PresetStudioModal: true
        }
      }
    });

    const renderBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('RENDER CLIP'));
    expect(renderBtn).toBeDefined();
    await renderBtn!.trigger('click');

    expect(mockState.isPlaying.value).toBe(false);
    expect(mockState.currentTime.value).toBe(12.5);
    expect(mockState.renderClip).not.toHaveBeenCalled();
  });
});
