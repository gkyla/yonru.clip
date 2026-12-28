import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, type VueWrapper } from '@vue/test-utils';
import { computed, ref } from 'vue';
import {
  clampGamingSplitRatio,
  mirrorGamingVerticalPositions,
  normalizeFacecamMode,
  normalizeFacecamPosition,
  reprojectGamingVerticalPositions,
  resolveGamingVerticalMove,
  type FacecamMode,
  type FacecamPosition,
  type GameplayMode
} from '@yonru/remotion';
import {
  clampSplitOffset,
  isDefaultSplitZoom
} from '../../app/composables/useSplitFramingMode';
import SubtitlePresetPane from '../../app/components/editor/SubtitlePresetPane.vue';
import TypographyTimingPane from '../../app/components/editor/TypographyTimingPane.vue';
import CanvasLayoutPane from '../../app/components/editor/CanvasLayoutPane.vue';

function createMockState() {
  const splitZoomTop = ref(1.0);
  const splitZoomBottom = ref(1.0);
  const splitOffsetXTop = ref(0);
  const splitOffsetYTop = ref(0);
  const splitOffsetXBottom = ref(0);
  const splitOffsetYBottom = ref(0);
  const splitFramingMode = ref(false);

  const videoLayout = ref('vertical');
  const gamingSplitRatio = ref(0.35);
  const facecamPosition = ref<FacecamPosition>('top');
  const facecamMode = ref<FacecamMode>('fill');
  const gameplayMode = ref<GameplayMode>('fill');
  const gameplayPanX = ref(50);
  const facecamVerticalY = ref<number | null>(null);
  const gameplayVerticalY = ref<number | null>(null);
  const facecamBox = ref<{ x: number; y: number; w: number; h: number } | null>(
    null
  );
  const sourceFacecamBox = ref<{
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>({ x: 0.02, y: 0.02, w: 0.25, h: 0.25 });

  const reprojectVertical = (patch: {
    nextGamingSplitRatio?: number;
    nextFacecamMode?: FacecamMode;
  }) => {
    if (
      videoLayout.value !== 'gaming_split' ||
      gameplayMode.value !== 'fit' ||
      (facecamVerticalY.value === null && gameplayVerticalY.value === null)
    ) {
      return;
    }
    const next = reprojectGamingVerticalPositions({
      sourceWidth: 1920,
      sourceHeight: 1080,
      currentViewport: {
        videoLayout: 'gaming_split',
        isLandscape: false,
        gamingSplitRatio: clampGamingSplitRatio(gamingSplitRatio.value),
        facecamPosition: normalizeFacecamPosition(facecamPosition.value),
        facecamMode: normalizeFacecamMode(facecamMode.value),
        gameplayMode: 'fit',
        gameplayPanX: gameplayPanX.value,
        facecamVerticalY: facecamVerticalY.value,
        gameplayVerticalY: gameplayVerticalY.value,
        facecamBox: facecamBox.value ?? sourceFacecamBox.value ?? null,
        containerWidth: 1080,
        containerHeight: 1920,
        panelHeight: 960,
        videoDisplayWidth: 1080,
        videoDisplayHeight: 1920,
        sourceWidth: 1920,
        sourceHeight: 1080
      },
      ...patch
    });
    facecamVerticalY.value = next.facecamVerticalY;
    gameplayVerticalY.value = next.gameplayVerticalY;
  };

  return {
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
    videoLayout,
    gamingSplitRatio,
    facecamPosition,
    facecamMode,
    gameplayMode,
    gameplayPanX,
    facecamVerticalY,
    gameplayVerticalY,
    setFacecamPosition: vi.fn((nextPosition: FacecamPosition) => {
      const normalizedNext = normalizeFacecamPosition(nextPosition);
      if (facecamPosition.value === normalizedNext) return;
      const mirrored = mirrorGamingVerticalPositions(
        facecamVerticalY.value,
        gameplayVerticalY.value
      );
      facecamVerticalY.value = mirrored.facecamVerticalY;
      gameplayVerticalY.value = mirrored.gameplayVerticalY;
      facecamPosition.value = normalizedNext;
    }),
    setFacecamMode: vi.fn((nextMode: FacecamMode) => {
      const normalized = normalizeFacecamMode(nextMode);
      if (normalized === normalizeFacecamMode(facecamMode.value)) return;
      reprojectVertical({ nextFacecamMode: normalized });
      facecamMode.value = normalized;
    }),
    setGamingSplitRatio: vi.fn((nextRatio: number) => {
      const clamped = clampGamingSplitRatio(nextRatio);
      if (clamped === clampGamingSplitRatio(gamingSplitRatio.value)) return;
      reprojectVertical({ nextGamingSplitRatio: clamped });
      gamingSplitRatio.value = clamped;
    }),
    setGamingVerticalPosition: vi.fn(
      (target: 'facecam' | 'gameplay', nextPercent: number) => {
        const next = resolveGamingVerticalMove({
          facecamPosition: facecamPosition.value,
          currentFacecamY: facecamVerticalY.value,
          currentGameplayY: gameplayVerticalY.value,
          target,
          nextPercent
        });
        facecamVerticalY.value = next.facecamVerticalY;
        gameplayVerticalY.value = next.gameplayVerticalY;
      }
    ),
    resetGamingVerticalPositions: vi.fn(() => {
      facecamVerticalY.value = null;
      gameplayVerticalY.value = null;
    }),
    facecamBox,
    sourceFacecamBox,
    effectiveFacecamBox: ref({ x: 0.02, y: 0.02, w: 0.25, h: 0.25 }),
    hasClipFacecamOverride: ref(false),
    facecamRegionEditMode: ref(false),
    enterFacecamRegionMode: vi.fn(),
    resetClipFacecamToSource: vi.fn(),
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
    activeSafeZone: ref('none'),
    safeZoneOpacity: ref(50),
    safeZoneColor: ref('#000000'),
    activeHook: ref({ theme: 'Test Hook' }),
    outputUrl: ref('http://localhost/out.mp4'),
    seekTo: vi.fn(),
    showToast: vi.fn(),
    saveDefaultStyleSettings: vi.fn(),
    saveStyleSettings: vi.fn(),
    renderClip: vi.fn()
  };
}

function applyHormoziDefaults(state: ReturnType<typeof createMockState>) {
  state.font.value = 'Montserrat';
  state.fontSize.value = 50;
  state.subtitleFontWeight.value = 900;
  state.subtitleTextColor.value = '#FFFFFF';
  state.subtitleHighlightColor.value = '#CFFF50';
  state.subtitleAnimation.value = 'pop';
  state.subtitleHighlightMode.value = 'color';
  state.subtitleBackground.value = 'none';
  state.subtitleStrokeWidth.value = 0;
  state.subtitleTextTransform.value = 'uppercase';
}

describe('SidebarSettings Extracted Panes', () => {
  let mockState: ReturnType<typeof createMockState>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockState = createMockState();
  });

  describe('SubtitlePresetPane', () => {
    it('renders active style preset header and info', async () => {
      const wrapper = mount(SubtitlePresetPane, {
        props: { state: mockState },
        global: { stubs: { Icon: true, NuxtIcon: true } }
      });

      expect(wrapper.text()).toContain('Style Presets');
      expect(wrapper.text()).toContain('Hormozi Bold');
      expect(wrapper.text()).not.toContain('Quick Styles');
    });

    it('emits openStudio when Change button is clicked on the active preset card', async () => {
      const wrapper = mount(SubtitlePresetPane, {
        props: { state: mockState },
        global: { stubs: { Icon: true, NuxtIcon: true } }
      });

      const changeBtn = wrapper
        .findAll('button')
        .find(b => b.text().includes('Change'));
      expect(changeBtn?.exists()).toBe(true);
      await changeBtn?.trigger('click');

      expect(wrapper.emitted('openStudio')).toBeTruthy();
    });

    it('resets subtitle sync offset to 150ms when reset button is clicked', async () => {
      mockState.subtitleSyncOffset.value = 300;
      const wrapper = mount(SubtitlePresetPane, {
        props: { state: mockState },
        global: { stubs: { Icon: true, NuxtIcon: true } }
      });

      const resetBtn = wrapper.find('button[title="Reset to default (150ms)"]');
      expect(resetBtn.exists()).toBe(true);
      await resetBtn.trigger('click');
      expect(mockState.subtitleSyncOffset.value).toBe(150);
    });

    it('renders PresetStudioViewport for the active preset', () => {
      const wrapper = mount(SubtitlePresetPane, {
        props: { state: mockState },
        global: { stubs: { Icon: true, NuxtIcon: true } }
      });

      const viewport = wrapper.find('.preset-studio-viewport');
      expect(viewport.exists()).toBe(true);
      expect(viewport.attributes('data-preset-id')).toBe('bold-podcast');
      expect(viewport.text()).toContain('THAT');
      expect(viewport.text()).toContain('WAS');
      expect(viewport.text()).toContain('CRAZY');
    });

    it('does not render (custom) badge when active styling matches preset defaults', async () => {
      applyHormoziDefaults(mockState);

      const wrapper = mount(SubtitlePresetPane, {
        props: { state: mockState },
        global: { stubs: { Icon: true, NuxtIcon: true } }
      });

      expect(wrapper.text()).toContain('Hormozi Bold');
      expect(wrapper.text()).not.toContain('(custom)');
    });

    it('renders (custom) badge and updates sub-info when highlight color or animation is customized', async () => {
      applyHormoziDefaults(mockState);

      const wrapper = mount(SubtitlePresetPane, {
        props: { state: mockState },
        global: { stubs: { Icon: true, NuxtIcon: true } }
      });

      expect(wrapper.text()).not.toContain('(custom)');

      mockState.subtitleHighlightColor.value = '#FF0055';
      await wrapper.vm.$nextTick();

      expect(wrapper.text()).toContain('(custom)');

      mockState.subtitleAnimation.value = 'karaoke';
      await wrapper.vm.$nextTick();

      expect(wrapper.text()).toContain('Montserrat • karaoke');

      // Reverting clears (custom)
      mockState.subtitleHighlightColor.value = '#CFFF50';
      mockState.subtitleAnimation.value = 'pop';
      await wrapper.vm.$nextTick();

      expect(wrapper.text()).not.toContain('(custom)');
    });

    it('passes custom styles dynamically to PresetStudioViewport', async () => {
      mockState.font.value = 'Impact';
      mockState.subtitleHighlightColor.value = '#00FFCC';

      const wrapper = mount(SubtitlePresetPane, {
        props: { state: mockState },
        global: { stubs: { Icon: true, NuxtIcon: true } }
      });

      const viewport = wrapper.find('.preset-studio-viewport');
      expect(viewport.exists()).toBe(true);
      expect(viewport.attributes('style')).toContain(
        '--highlight-color: #00FFCC'
      );
    });

    it('updates text casing in PresetStudioViewport and triggers (custom) when subtitleTextTransform changes', async () => {
      applyHormoziDefaults(mockState);

      const wrapper = mount(SubtitlePresetPane, {
        props: { state: mockState },
        global: { stubs: { Icon: true, NuxtIcon: true } }
      });

      expect(wrapper.text()).not.toContain('(custom)');
      expect(wrapper.find('.preset-studio-viewport').text()).toContain(
        'THAT WAS CRAZY'
      );

      mockState.subtitleTextTransform.value = 'capitalize';
      await wrapper.vm.$nextTick();

      expect(wrapper.text()).toContain('(custom)');
      expect(wrapper.find('.preset-studio-viewport').text()).toContain(
        'That Was Crazy'
      );

      mockState.subtitleTextTransform.value = 'none';
      await wrapper.vm.$nextTick();

      expect(wrapper.text()).toContain('(custom)');
      expect(wrapper.find('.preset-studio-viewport').text()).toContain(
        'That was crazy'
      );
    });

    it('renders None as the first Animation option and updates Custom Subtitle Style metadata and Preset Studio Viewport when selected', async () => {
      applyHormoziDefaults(mockState);

      const wrapper = mount(SubtitlePresetPane, {
        props: { state: mockState },
        global: { stubs: { Icon: true, NuxtIcon: true } }
      });

      const animHeading = wrapper
        .findAll('h2')
        .find(h => h.text().trim() === 'Animation');
      expect(animHeading?.exists()).toBe(true);

      const animSection = wrapper
        .findAll('div')
        .find(d => d.element === animHeading!.element.parentElement);
      expect(animSection?.exists()).toBe(true);

      const animationButtons = animSection!.findAll('button');
      expect(animationButtons.length).toBe(7);
      expect(animationButtons[0]!.text().trim()).toBe('None');
      expect(animationButtons[1]!.text().trim()).toBe('Pop');
      expect(
        animationButtons[0]!.find('[name="ri:forbid-2-line"]').exists()
      ).toBe(true);
      expect(animationButtons[0]!.attributes('aria-label')).toBe(
        'None animation'
      );
      expect(animationButtons[0]!.attributes('aria-pressed')).toBe('false');

      await animationButtons[0]!.trigger('click');
      await wrapper.vm.$nextTick();

      expect(mockState.subtitleAnimation.value).toBe('none');
      expect(animationButtons[0]!.attributes('aria-pressed')).toBe('true');
      expect(mockState.subtitleHighlightMode.value).toBe('color');
      expect(wrapper.text()).toContain('(custom)');
      expect(wrapper.text()).toContain('Montserrat • none');

      const viewport = wrapper.find('.preset-studio-viewport');
      expect(viewport.attributes('data-animation')).toBe('none');
      expect(viewport.attributes('data-animation-mode')).toBe('none');
    });

    it('hides Highlight Mode on 1 Word pacing (including karaoke) without overwriting subtitleHighlightMode and restores it on 3 Words', async () => {
      mockState.subtitleMode.value = '3_words';
      mockState.subtitleHighlightMode.value = 'color';
      mockState.subtitleAnimation.value = 'karaoke';

      const wrapper = mount(SubtitlePresetPane, {
        props: { state: mockState },
        global: { stubs: { Icon: true, NuxtIcon: true } }
      });

      expect(wrapper.text()).toContain('Highlight Mode');

      const oneWordBtn = wrapper
        .findAll('button')
        .find(b => b.text().trim() === '1 Word');
      expect(oneWordBtn?.exists()).toBe(true);
      await oneWordBtn!.trigger('click');
      await wrapper.vm.$nextTick();

      expect(mockState.subtitleMode.value).toBe('word');
      expect(mockState.subtitleHighlightMode.value).toBe('color');
      expect(wrapper.text()).not.toContain('Highlight Mode');

      const threeWordsBtn = wrapper
        .findAll('button')
        .find(b => b.text().trim() === '3 Words');
      await threeWordsBtn!.trigger('click');
      await wrapper.vm.$nextTick();

      expect(wrapper.text()).toContain('Highlight Mode');
      const colorSwapBtn = wrapper
        .findAll('button')
        .find(b => b.text().trim() === 'Color Swap');
      expect(colorSwapBtn?.classes()).toContain('border-accent-500');
    });
  });

  describe('TypographyTimingPane', () => {
    it('renders font family selector and updates text transform case', async () => {
      const wrapper = mount(TypographyTimingPane, {
        props: { state: mockState },
        global: { stubs: { Icon: true, NuxtIcon: true } }
      });

      expect(wrapper.text()).toContain('Font & Case');
      expect(wrapper.text()).toContain('Font Family');

      const caseButtons = wrapper
        .findAll('button')
        .filter(b => ['uppercase', 'capitalize', 'Normal'].includes(b.text()));
      expect(caseButtons.length).toBe(3);

      await caseButtons[1]!.trigger('click');
      expect(mockState.subtitleTextTransform.value).toBe('capitalize');
    });

    it('toggles color swatch popover drawer for text, highlight, and stroke', async () => {
      const wrapper = mount(TypographyTimingPane, {
        props: { state: mockState },
        global: { stubs: { Icon: true, NuxtIcon: true } }
      });

      const swatchButtons = wrapper
        .findAll('button')
        .filter(b => ['Text', 'Highlight', 'Stroke'].includes(b.text()));
      expect(swatchButtons.length).toBe(3);

      // Open Text color picker
      await swatchButtons[0]!.trigger('click');
      expect(wrapper.text()).toContain('Select text Color');

      // Select a color swatch
      const paletteBtn = wrapper.find(
        'button[style*="background: rgb(207, 255, 80)"]'
      );
      if (paletteBtn.exists()) {
        await paletteBtn.trigger('click');
        expect(mockState.subtitleTextColor.value).toBe('#CFFF50');
      }
    });

    it('updates text background and displays opacity slider when background is not none', async () => {
      mockState.subtitleBackground.value = 'box';
      const wrapper = mount(TypographyTimingPane, {
        props: { state: mockState },
        global: { stubs: { Icon: true, NuxtIcon: true } }
      });

      expect(wrapper.text()).toContain('Text Background');
      expect(wrapper.text()).toContain('Dark Box');
      expect(wrapper.text()).toContain('Opacity');
      expect(wrapper.text()).toContain('80%');
    });
  });

  describe('CanvasLayoutPane', () => {
    function getSectionButtons(wrapper: VueWrapper, headingText: string) {
      const heading = wrapper
        .findAll('h2')
        .find(h => h.text().trim() === headingText);
      expect(heading?.exists()).toBe(true);
      const section = wrapper
        .findAll('div')
        .find(d => d.element === heading!.element.parentElement);
      expect(section?.exists()).toBe(true);
      return section!.findAll('button');
    }

    it('renders Video Layout Mode as 3 stacked tiles including Gaming Split with aria-pressed state', async () => {
      const wrapper = mount(CanvasLayoutPane, {
        props: { state: mockState },
        global: { stubs: { Icon: true, NuxtIcon: true } }
      });

      const layoutButtons = getSectionButtons(wrapper, 'Video Layout Mode');
      expect(layoutButtons.length).toBe(3);

      const verticalBtn = layoutButtons[0]!;
      const landscapeBtn = layoutButtons[1]!;
      const gamingBtn = layoutButtons[2]!;

      expect(verticalBtn.text().trim()).toBe('Vertical (9:16)');
      expect(verticalBtn.attributes('type')).toBe('button');
      expect(verticalBtn.attributes('aria-pressed')).toBe('true');
      expect(verticalBtn.classes()).toContain('flex-col');
      expect(verticalBtn.classes()).toContain('focus-visible:outline');
      expect(verticalBtn.classes()).toContain('motion-reduce:transition-none');
      expect(verticalBtn.classes()).toContain('active:bg-accent-500/15');
      expect(verticalBtn.classes()).toContain('disabled:cursor-not-allowed');

      const verticalIcon = verticalBtn.find('[name="ri:smartphone-line"]');
      expect(verticalIcon.exists()).toBe(true);
      expect(verticalIcon.attributes('aria-hidden')).toBe('true');

      expect(landscapeBtn.text().trim()).toBe('Landscape (Fit)');
      expect(landscapeBtn.attributes('type')).toBe('button');
      expect(landscapeBtn.attributes('aria-pressed')).toBe('false');
      expect(landscapeBtn.classes()).toContain('flex-col');
      expect(landscapeBtn.classes()).toContain('active:bg-surface-panel');

      const landscapeIcon = landscapeBtn.find('[name="ri:tv-2-line"]');
      expect(landscapeIcon.exists()).toBe(true);
      expect(landscapeIcon.attributes('aria-hidden')).toBe('true');

      expect(gamingBtn.text().trim()).toBe('Gaming Split');
      expect(gamingBtn.attributes('type')).toBe('button');
      expect(gamingBtn.attributes('aria-pressed')).toBe('false');
      const gamingIcon = gamingBtn.find('[name="ri:layout-top-2-line"]');
      expect(gamingIcon.exists()).toBe(true);
      expect(gamingIcon.attributes('aria-hidden')).toBe('true');

      await gamingBtn.trigger('click');
      await wrapper.vm.$nextTick();
      expect(mockState.videoLayout.value).toBe('gaming_split');
      expect(gamingBtn.attributes('aria-pressed')).toBe('true');

      await landscapeBtn.trigger('click');
      await wrapper.vm.$nextTick();

      expect(mockState.videoLayout.value).toBe('landscape');
      expect(verticalBtn.attributes('aria-pressed')).toBe('false');
      expect(landscapeBtn.attributes('aria-pressed')).toBe('true');
    });

    it('renders Gaming Split controls, switches Fill/Fit, shows Background Treatment in Fit, and exposes Facecam Region actions', async () => {
      mockState.videoLayout.value = 'gaming_split';
      mockState.gamingSplitRatio.value = 0.35;
      mockState.facecamPosition.value = 'top';
      mockState.facecamMode.value = 'fill';
      mockState.gameplayMode.value = 'fill';
      mockState.gameplayPanX.value = 50;
      mockState.facecamBox.value = { x: 0.72, y: 0.04, w: 0.14, h: 0.26 };
      mockState.effectiveFacecamBox.value = {
        x: 0.72,
        y: 0.04,
        w: 0.14,
        h: 0.26
      };
      mockState.hasClipFacecamOverride.value = true;

      const wrapper = mount(CanvasLayoutPane, {
        props: { state: mockState },
        global: { stubs: { Icon: true, NuxtIcon: true } }
      });

      const ratioSlider = wrapper.find('#gaming-split-ratio-slider');
      expect(ratioSlider.exists()).toBe(true);
      expect(wrapper.text()).toContain('Split Ratio (Cam / Game)');
      expect(wrapper.text()).toContain('35/65');
      expect(wrapper.text()).toContain('30/70');
      expect(wrapper.text()).toContain('40/60');
      expect(ratioSlider.attributes('aria-valuetext')).toBe(
        'Top facecam 35 percent, bottom gameplay 65 percent'
      );

      // Facecam Position control swaps Top / Bottom while keeping gamingSplitRatio as Facecam share
      const positionGroup = wrapper.find(
        '[role="group"][aria-label="Facecam position"]'
      );
      expect(positionGroup.exists()).toBe(true);
      const posTopBtn = wrapper.find(
        '[data-testid="facecam-position-top-btn"]'
      );
      const posBottomBtn = wrapper.find(
        '[data-testid="facecam-position-bottom-btn"]'
      );
      expect(posTopBtn.exists()).toBe(true);
      expect(posBottomBtn.exists()).toBe(true);
      expect(posTopBtn.attributes('type')).toBe('button');
      expect(posBottomBtn.attributes('type')).toBe('button');
      expect(posTopBtn.attributes('aria-pressed')).toBe('true');
      expect(posBottomBtn.attributes('aria-pressed')).toBe('false');
      expect(
        posTopBtn
          .find('[name="ri:layout-top-2-line"]')
          .attributes('aria-hidden')
      ).toBe('true');
      expect(
        posBottomBtn
          .find('[name="ri:layout-bottom-2-line"]')
          .attributes('aria-hidden')
      ).toBe('true');

      // Record static section heading order so clicking Bottom never jumps layout
      const headingsBefore = wrapper.findAll('h2').map(h => h.text().trim());

      await posBottomBtn.trigger('click');
      await wrapper.vm.$nextTick();
      expect(mockState.facecamPosition.value).toBe('bottom');
      expect(mockState.gamingSplitRatio.value).toBe(0.35);
      expect(posTopBtn.attributes('aria-pressed')).toBe('false');
      expect(posBottomBtn.attributes('aria-pressed')).toBe('true');
      expect(wrapper.text()).toContain('Split Ratio (Game / Cam)');
      expect(
        wrapper.find('[data-testid="gaming-split-ratio-readout"]').text()
      ).toBe('65/35');
      expect(wrapper.text()).toContain('70/30');
      expect(wrapper.text()).toContain('60/40');
      expect(ratioSlider.attributes('aria-valuetext')).toBe(
        'Top gameplay 65 percent, bottom facecam 35 percent'
      );
      expect(wrapper.findAll('h2').map(h => h.text().trim())).toEqual(
        headingsBefore
      );

      await ratioSlider.setValue('45');
      await wrapper.vm.$nextTick();
      expect(mockState.gamingSplitRatio.value).toBeCloseTo(0.45, 2);
      expect(
        wrapper.find('[data-testid="gaming-split-ratio-readout"]').text()
      ).toBe('55/45');
      expect(ratioSlider.attributes('aria-valuetext')).toBe(
        'Top gameplay 55 percent, bottom facecam 45 percent'
      );

      await posTopBtn.trigger('click');
      await wrapper.vm.$nextTick();
      expect(mockState.facecamPosition.value).toBe('top');
      expect(wrapper.text()).toContain('Split Ratio (Cam / Game)');
      expect(
        wrapper.find('[data-testid="gaming-split-ratio-readout"]').text()
      ).toBe('45/55');
      expect(wrapper.text()).toContain('30/70');

      // Fill mode shows Horizontal Pan and hides Background Treatment
      expect(wrapper.find('#gaming-pan-x-slider').exists()).toBe(true);
      expect(wrapper.text()).not.toContain('Background Treatment');

      // Facecam Framing group toggles Fill/Fit independently and reveals Background Treatment while keeping Gameplay Pan visible
      const camFillBtn = wrapper.find('[data-testid="facecam-mode-fill-btn"]');
      const camFitBtn = wrapper.find('[data-testid="facecam-mode-fit-btn"]');
      expect(camFillBtn.exists()).toBe(true);
      expect(camFitBtn.exists()).toBe(true);
      expect(camFillBtn.text().trim()).toBe('Fill');
      expect(camFitBtn.text().trim()).toBe('Fit');
      expect(camFillBtn.attributes('aria-pressed')).toBe('true');
      expect(camFitBtn.attributes('aria-pressed')).toBe('false');
      expect(camFillBtn.element.closest('[role="group"]')).not.toBeNull();

      await camFitBtn.trigger('click');
      await wrapper.vm.$nextTick();
      expect(mockState.facecamMode.value).toBe('fit');
      expect(camFitBtn.attributes('aria-pressed')).toBe('true');
      expect(wrapper.text()).toContain('Background Treatment');
      expect(wrapper.find('#gaming-pan-x-slider').exists()).toBe(true);

      await camFillBtn.trigger('click');
      await wrapper.vm.$nextTick();
      expect(mockState.facecamMode.value).toBe('fill');
      expect(wrapper.text()).not.toContain('Background Treatment');

      // Auto-Adaptive copy reflects Gaming Split seam without em dashes
      expect(wrapper.text()).toContain('Gaming Split seam');
      expect(wrapper.text()).not.toContain('—');

      // Facecam Region summary card + edit + reset override
      const summaryCard = wrapper.find(
        '[data-testid="facecam-region-summary-card"]'
      );
      expect(summaryCard.exists()).toBe(true);
      expect(summaryCard.text()).toContain('14% × 26% at (72%, 4%)');
      await wrapper
        .find('[data-testid="edit-facecam-region-btn"]')
        .trigger('click');
      expect(mockState.enterFacecamRegionMode).toHaveBeenCalledTimes(1);

      await wrapper
        .find('[data-testid="reset-facecam-override-btn"]')
        .trigger('click');
      expect(mockState.resetClipFacecamToSource).toHaveBeenCalledTimes(1);

      // Switch Gameplay to Fit -> shows Background Treatment, hides Horizontal Pan, and shows dual Vertical Position sliders
      const fitBtn = wrapper.find('[data-testid="gameplay-mode-fit-btn"]');
      expect(fitBtn.exists()).toBe(true);
      await fitBtn.trigger('click');
      await wrapper.vm.$nextTick();
      expect(mockState.gameplayMode.value).toBe('fit');
      expect(wrapper.find('#gaming-pan-x-slider').exists()).toBe(false);
      expect(wrapper.text()).toContain('Background Treatment');
      expect(wrapper.text()).toContain(
        'Centers subtitles on the seam or inside any vertical gap between frames.'
      );
      expect(wrapper.text()).not.toContain('—');

      const vertCard = wrapper.find(
        '[data-testid="gaming-vertical-position-card"]'
      );
      expect(vertCard.exists()).toBe(true);
      const camVertSlider = wrapper.find('#gaming-facecam-vertical-slider');
      const gameVertSlider = wrapper.find('#gaming-gameplay-vertical-slider');
      expect(camVertSlider.exists()).toBe(true);
      expect(gameVertSlider.exists()).toBe(true);
      expect(
        wrapper.find('[for="gaming-facecam-vertical-slider"]').text()
      ).toBe('Facecam Vertical');
      expect(
        wrapper.find('[for="gaming-gameplay-vertical-slider"]').text()
      ).toBe('Gameplay Vertical');
      expect(
        wrapper.find('[data-testid="gaming-facecam-vertical-readout"]').text()
      ).toBe('50%');
      expect(
        wrapper.find('[data-testid="gaming-gameplay-vertical-readout"]').text()
      ).toBe('50%');
      expect(
        wrapper.find('[data-testid="gaming-vertical-reset-btn"]').exists()
      ).toBe(false);

      // Adjusting sliders independently creates a gap and reveals Reset
      await camVertSlider.setValue('15');
      await gameVertSlider.setValue('85');
      await wrapper.vm.$nextTick();
      expect(mockState.facecamVerticalY.value).toBe(15);
      expect(mockState.gameplayVerticalY.value).toBe(85);
      expect(
        wrapper.find('[data-testid="gaming-facecam-vertical-readout"]').text()
      ).toBe('15%');
      expect(
        wrapper.find('[data-testid="gaming-gameplay-vertical-readout"]').text()
      ).toBe('85%');
      const resetBtn = wrapper.find(
        '[data-testid="gaming-vertical-reset-btn"]'
      );
      expect(resetBtn.exists()).toBe(true);
      expect(resetBtn.attributes('type')).toBe('button');

      // Swapping Facecam Position Top -> Bottom mirrors values without changing headings
      const fitHeadingsBefore = wrapper.findAll('h2').map(h => h.text().trim());
      await posBottomBtn.trigger('click');
      await wrapper.vm.$nextTick();
      expect(mockState.facecamPosition.value).toBe('bottom');
      expect(mockState.facecamVerticalY.value).toBe(85);
      expect(mockState.gameplayVerticalY.value).toBe(15);
      expect(wrapper.findAll('h2').map(h => h.text().trim())).toEqual(
        fitHeadingsBefore
      );

      // Push-on-contact moving bottom facecam up past upper gameplay
      await camVertSlider.setValue('10');
      await wrapper.vm.$nextTick();
      expect(mockState.facecamVerticalY.value).toBe(10);
      expect(mockState.gameplayVerticalY.value).toBe(10);

      // Switching Gameplay Fit -> Fill -> Fit preserves vertical positions
      const fillBtn = wrapper.find('[data-testid="gameplay-mode-fill-btn"]');
      await fillBtn.trigger('click');
      await wrapper.vm.$nextTick();
      expect(
        wrapper.find('[data-testid="gaming-vertical-position-card"]').exists()
      ).toBe(false);
      await fitBtn.trigger('click');
      await wrapper.vm.$nextTick();
      expect(mockState.facecamVerticalY.value).toBe(10);
      expect(mockState.gameplayVerticalY.value).toBe(10);

      // Reset restores default 50%/50% (null/null) and hides Reset button
      await wrapper
        .find('[data-testid="gaming-vertical-reset-btn"]')
        .trigger('click');
      await wrapper.vm.$nextTick();
      expect(mockState.facecamVerticalY.value).toBeNull();
      expect(mockState.gameplayVerticalY.value).toBeNull();
      expect(
        wrapper.find('[data-testid="gaming-vertical-reset-btn"]').exists()
      ).toBe(false);

      // Verify strict delegation to state actions
      expect(mockState.setFacecamPosition).toHaveBeenCalledWith('bottom');
      expect(mockState.setFacecamMode).toHaveBeenCalledWith('fit');
      expect(mockState.setGamingSplitRatio).toHaveBeenCalledWith(0.45);
      expect(mockState.setGamingVerticalPosition).toHaveBeenCalledWith(
        'facecam',
        15
      );
      expect(mockState.resetGamingVerticalPositions).toHaveBeenCalledTimes(1);
    });

    it('renders Crop Mode as 2-row stacked tiles with body-scan and expand-left-right icons', async () => {
      mockState.videoLayout.value = 'vertical';
      mockState.cropMode.value = 'face_tracking';

      const wrapper = mount(CanvasLayoutPane, {
        props: { state: mockState },
        global: { stubs: { Icon: true, NuxtIcon: true } }
      });

      const cropButtons = getSectionButtons(wrapper, 'Crop Mode');
      expect(cropButtons.length).toBe(2);

      const faceTrackBtn = cropButtons[0]!;
      const manualPanBtn = cropButtons[1]!;

      expect(faceTrackBtn.text().trim()).toBe('Face Track');
      expect(faceTrackBtn.attributes('type')).toBe('button');
      expect(faceTrackBtn.attributes('aria-pressed')).toBe('true');
      expect(faceTrackBtn.classes()).toContain('flex-col');

      const faceTrackIcon = faceTrackBtn.find('[name="ri:body-scan-line"]');
      expect(faceTrackIcon.exists()).toBe(true);
      expect(faceTrackIcon.attributes('aria-hidden')).toBe('true');

      expect(manualPanBtn.text().trim()).toBe('Manual Pan');
      expect(manualPanBtn.attributes('type')).toBe('button');
      expect(manualPanBtn.attributes('aria-pressed')).toBe('false');
      expect(manualPanBtn.classes()).toContain('flex-col');

      const manualPanIcon = manualPanBtn.find(
        '[name="ri:expand-left-right-line"]'
      );
      expect(manualPanIcon.exists()).toBe(true);
      expect(manualPanIcon.attributes('aria-hidden')).toBe('true');

      await manualPanBtn.trigger('click');
      await wrapper.vm.$nextTick();

      expect(mockState.cropMode.value).toBe('manual');
      expect(faceTrackBtn.attributes('aria-pressed')).toBe('false');
      expect(manualPanBtn.attributes('aria-pressed')).toBe('true');

      await faceTrackBtn.trigger('click');
      await wrapper.vm.$nextTick();

      expect(mockState.cropMode.value).toBe('face_tracking');
      expect(faceTrackBtn.attributes('aria-pressed')).toBe('true');
    });

    it('renders Background Treatment as 2-row stacked tiles with square-fill and mist icons in landscape mode', async () => {
      mockState.videoLayout.value = 'landscape';
      mockState.landscapeBackground.value = 'black';

      const wrapper = mount(CanvasLayoutPane, {
        props: { state: mockState },
        global: { stubs: { Icon: true, NuxtIcon: true } }
      });

      const bgButtons = getSectionButtons(wrapper, 'Background Treatment');
      expect(bgButtons.length).toBe(2);

      const solidBlackBtn = bgButtons[0]!;
      const blurredVideoBtn = bgButtons[1]!;

      expect(solidBlackBtn.text().trim()).toBe('Solid Black');
      expect(solidBlackBtn.attributes('type')).toBe('button');
      expect(solidBlackBtn.attributes('aria-pressed')).toBe('true');
      expect(solidBlackBtn.classes()).toContain('flex-col');

      const solidBlackIcon = solidBlackBtn.find('[name="ri:square-fill"]');
      expect(solidBlackIcon.exists()).toBe(true);
      expect(solidBlackIcon.attributes('aria-hidden')).toBe('true');

      expect(blurredVideoBtn.text().trim()).toBe('Blurred Video');
      expect(blurredVideoBtn.attributes('type')).toBe('button');
      expect(blurredVideoBtn.attributes('aria-pressed')).toBe('false');
      expect(blurredVideoBtn.classes()).toContain('flex-col');

      const blurredVideoIcon = blurredVideoBtn.find('[name="ri:mist-line"]');
      expect(blurredVideoIcon.exists()).toBe(true);
      expect(blurredVideoIcon.attributes('aria-hidden')).toBe('true');

      await blurredVideoBtn.trigger('click');
      await wrapper.vm.$nextTick();

      expect(mockState.landscapeBackground.value).toBe('blur');
      expect(solidBlackBtn.attributes('aria-pressed')).toBe('false');
      expect(blurredVideoBtn.attributes('aria-pressed')).toBe('true');
    });

    it('switches videoLayout between vertical and landscape', async () => {
      const wrapper = mount(CanvasLayoutPane, {
        props: { state: mockState },
        global: { stubs: { Icon: true, NuxtIcon: true } }
      });

      expect(wrapper.text()).toContain('Video Layout Mode');
      const layoutButtons = wrapper.findAll('.grid.grid-cols-3 button');
      expect(layoutButtons.length).toBeGreaterThanOrEqual(3);

      // Click Landscape
      await layoutButtons[1]!.trigger('click');
      expect(mockState.videoLayout.value).toBe('landscape');
    });

    it('toggles auto-adaptive subtitles', async () => {
      mockState.autoAdaptiveSubtitles.value = true;
      const wrapper = mount(CanvasLayoutPane, {
        props: { state: mockState },
        global: { stubs: { Icon: true, NuxtIcon: true } }
      });

      const autoAdaptiveBtn = wrapper.find('button[class*="w-8 h-4"]');
      expect(autoAdaptiveBtn.exists()).toBe(true);
      await autoAdaptiveBtn.trigger('click');
      expect(mockState.autoAdaptiveSubtitles.value).toBe(false);
    });

    it('resets split zoom and framing when reset button is clicked', async () => {
      mockState.cropMode.value = 'face_tracking';
      mockState.cropMap.value = [
        { time: 0, x: 500, mode: 'split', top_x: 300, bottom_x: 700 }
      ];
      mockState.splitZoomTop.value = 1.5;
      mockState.splitZoomBottom.value = 1.5;
      mockState.splitOffsetXTop.value = 10;
      mockState.splitOffsetYTop.value = -10;

      const wrapper = mount(CanvasLayoutPane, {
        props: { state: mockState },
        global: { stubs: { Icon: true, NuxtIcon: true } }
      });

      const resetBtn = wrapper.find('button[title="Reset All Zoom & Framing"]');
      expect(resetBtn.exists()).toBe(true);
      await resetBtn.trigger('click');

      expect(mockState.resetSplitFraming).toHaveBeenCalledWith('all');
      expect(mockState.splitZoomTop.value).toBe(1.0);
      expect(mockState.splitZoomBottom.value).toBe(1.0);
      expect(mockState.splitOffsetXTop.value).toBe(0);
      expect(mockState.splitOffsetYTop.value).toBe(0);
    });
  });
});
