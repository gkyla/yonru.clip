import { markRaw } from 'vue';
import { resolveActiveFacecamBox } from './useFacecamRegionMode';
import {
  SubtitleStyleCoordinator,
  DEFAULT_SUBTITLE_STYLES,
  type RemotionStyleBundle,
  type BackendRenderStylePayload
} from '../utils/subtitleStyleCoordinator';
import {
  SUBTITLE_PRESETS,
  type SubtitlePreset
} from '../constants/subtitlePresets';
import type {
  CropMapPoint,
  FacecamBox,
  FacecamMode,
  FacecamPosition,
  GameplayMode,
  SubtitleStyleSettings,
  VideoLayoutMode
} from '../types/clipper';
import {
  GAMEPLAY_PAN_X_DEFAULT,
  GAMING_SPLIT_RATIO_DEFAULT,
  clampGamingSplitRatio,
  mirrorGamingVerticalPositions,
  normalizeFacecamMode,
  normalizeFacecamPosition,
  normalizeGamingVerticalY,
  reprojectGamingVerticalPositions,
  resolveGamingVerticalMove
} from '@yonru/remotion';
import { resolveApiBase } from '../utils/apiBase';
import { saveDefaultStyleSettings as saveDefaultStyleSettingsRequest } from '../utils/clipSessionClient';

export const useSubtitleStyle = () => {
  const API_BASE = resolveApiBase();
  const coordinator = new SubtitleStyleCoordinator();

  // Reactive state using Nuxt useState keys for cross-component reactivity
  const videoLayout = useState<VideoLayoutMode>(
    'videoLayout',
    () => DEFAULT_SUBTITLE_STYLES.videoLayout ?? 'vertical'
  );
  const gamingSplitRatio = useState<number>(
    'gamingSplitRatio',
    () => DEFAULT_SUBTITLE_STYLES.gamingSplitRatio ?? GAMING_SPLIT_RATIO_DEFAULT
  );
  const facecamPosition = useState<FacecamPosition>(
    'facecamPosition',
    () => DEFAULT_SUBTITLE_STYLES.facecamPosition ?? 'top'
  );
  const facecamMode = useState<FacecamMode>(
    'facecamMode',
    () => DEFAULT_SUBTITLE_STYLES.facecamMode ?? 'fill'
  );
  const gameplayMode = useState<GameplayMode>(
    'gameplayMode',
    () => DEFAULT_SUBTITLE_STYLES.gameplayMode ?? 'fill'
  );
  const gameplayPanX = useState<number>(
    'gameplayPanX',
    () => DEFAULT_SUBTITLE_STYLES.gameplayPanX ?? GAMEPLAY_PAN_X_DEFAULT
  );
  const facecamVerticalY = useState<number | null>(
    'facecamVerticalY',
    () => null
  );
  const gameplayVerticalY = useState<number | null>(
    'gameplayVerticalY',
    () => null
  );
  const facecamBox = useState<FacecamBox | null>('facecamBox', () => null);
  const sourceFacecamBox = useState<FacecamBox | null>(
    'sourceFacecamBox',
    () => null
  );
  const facecamRegionDraft = useState<FacecamBox | null>(
    'facecamRegionDraft',
    () => null
  );
  const gamingFramingMode = useState<boolean>('gamingFramingMode', () => false);
  const videoSourceWidth = useState<number>('videoSourceWidth', () => 1920);
  const videoSourceHeight = useState<number>('videoSourceHeight', () => 1080);
  const landscapeBackground = useState<'black' | 'blur'>(
    'landscapeBackground',
    () => DEFAULT_SUBTITLE_STYLES.landscapeBackground ?? 'black'
  );
  const landscapeBlurRadius = useState<number>(
    'landscapeBlurRadius',
    () => DEFAULT_SUBTITLE_STYLES.landscapeBlurRadius ?? 25
  );
  const landscapeDarkness = useState<number>(
    'landscapeDarkness',
    () => DEFAULT_SUBTITLE_STYLES.landscapeDarkness ?? 35
  );
  const subtitlePosition = useState<string>(
    'subtitlePosition',
    () => DEFAULT_SUBTITLE_STYLES.subtitlePosition ?? 'center'
  );
  const subtitleOffset = useState<number>(
    'subtitleOffset',
    () => DEFAULT_SUBTITLE_STYLES.subtitleOffset ?? 50
  );
  const subtitleSyncOffset = useState<number>(
    'subtitleSyncOffset',
    () => DEFAULT_SUBTITLE_STYLES.subtitleSyncOffset ?? 150
  );
  const autoAdaptiveSubtitles = useState<boolean>(
    'autoAdaptiveSubtitles',
    () => DEFAULT_SUBTITLE_STYLES.autoAdaptiveSubtitles ?? true
  );

  const font = useState<string>(
    'font',
    () => DEFAULT_SUBTITLE_STYLES.font ?? 'Montserrat'
  );
  const fontSize = useState<number>(
    'fontSize',
    () => DEFAULT_SUBTITLE_STYLES.fontSize ?? 50
  );

  // Layout & Crop
  const cropMode = useState<string>(
    'cropMode',
    () => DEFAULT_SUBTITLE_STYLES.cropMode ?? 'face_tracking'
  );
  const cropMap = useState<CropMapPoint[]>('cropMap', () => markRaw([]));
  const cropPercentX = useState<number>(
    'cropPercentX',
    () => DEFAULT_SUBTITLE_STYLES.cropPercentX ?? 50
  );
  const cropPercentXTop = useState<number>(
    'cropPercentXTop',
    () => DEFAULT_SUBTITLE_STYLES.cropPercentXTop ?? 50
  );
  const cropPercentXBottom = useState<number>(
    'cropPercentXBottom',
    () => DEFAULT_SUBTITLE_STYLES.cropPercentXBottom ?? 50
  );
  const splitZoomTop = useState<number>(
    'splitZoomTop',
    () => DEFAULT_SUBTITLE_STYLES.splitZoomTop ?? 1.0
  );
  const splitZoomBottom = useState<number>(
    'splitZoomBottom',
    () => DEFAULT_SUBTITLE_STYLES.splitZoomBottom ?? 1.0
  );
  const splitOffsetXTop = useState<number>(
    'splitOffsetXTop',
    () => DEFAULT_SUBTITLE_STYLES.splitOffsetXTop ?? 0
  );
  const splitOffsetYTop = useState<number>(
    'splitOffsetYTop',
    () => DEFAULT_SUBTITLE_STYLES.splitOffsetYTop ?? 0
  );
  const splitOffsetXBottom = useState<number>(
    'splitOffsetXBottom',
    () => DEFAULT_SUBTITLE_STYLES.splitOffsetXBottom ?? 0
  );
  const splitOffsetYBottom = useState<number>(
    'splitOffsetYBottom',
    () => DEFAULT_SUBTITLE_STYLES.splitOffsetYBottom ?? 0
  );

  // Subtitle styling & typography
  const subtitleMode = useState<'word' | '3_words' | '4_words'>(
    'subtitleMode',
    () => DEFAULT_SUBTITLE_STYLES.subtitleMode ?? 'word'
  );
  const subtitleAnimation = useState<string>(
    'subtitleAnimation',
    () => DEFAULT_SUBTITLE_STYLES.subtitleAnimation ?? 'pop'
  );
  const subtitleHighlightMode = useState<string>(
    'subtitleHighlightMode',
    () => DEFAULT_SUBTITLE_STYLES.subtitleHighlightMode ?? 'color'
  );
  const subtitleHighlightColor = useState<string>(
    'subtitleHighlightColor',
    () => DEFAULT_SUBTITLE_STYLES.subtitleHighlightColor ?? '#CFFF50'
  );
  const subtitleTextColor = useState<string>(
    'subtitleTextColor',
    () => DEFAULT_SUBTITLE_STYLES.subtitleTextColor ?? '#FFFFFF'
  );
  const subtitleStrokeColor = useState<string>(
    'subtitleStrokeColor',
    () => DEFAULT_SUBTITLE_STYLES.subtitleStrokeColor ?? '#000000'
  );
  const subtitleStrokeWidth = useState<number>(
    'subtitleStrokeWidth',
    () => DEFAULT_SUBTITLE_STYLES.subtitleStrokeWidth ?? 0
  );
  const subtitleFontWeight = useState<number>(
    'subtitleFontWeight',
    () => DEFAULT_SUBTITLE_STYLES.subtitleFontWeight ?? 900
  );
  const subtitleTextTransform = useState<string>(
    'subtitleTextTransform',
    () => DEFAULT_SUBTITLE_STYLES.subtitleTextTransform ?? 'uppercase'
  );
  const subtitleBackground = useState<string>(
    'subtitleBackground',
    () => DEFAULT_SUBTITLE_STYLES.subtitleBackground ?? 'none'
  );
  const subtitleBackgroundOpacity = useState<number>(
    'subtitleBackgroundOpacity',
    () => DEFAULT_SUBTITLE_STYLES.subtitleBackgroundOpacity ?? 0.7
  );
  const subtitleWordSpacing = useState<number>(
    'subtitleWordSpacing',
    () => DEFAULT_SUBTITLE_STYLES.subtitleWordSpacing ?? 0
  );
  const subtitlePreset = useState<string>(
    'subtitlePreset',
    () => DEFAULT_SUBTITLE_STYLES.subtitlePreset ?? 'bold-podcast'
  );
  const selectedPreset = subtitlePreset;
  const subtitlesEnabled = useState<boolean>(
    'subtitlesEnabled',
    () => DEFAULT_SUBTITLE_STYLES.subtitlesEnabled ?? true
  );

  function getStyleSnapshot(): SubtitleStyleSettings {
    return {
      videoLayout: videoLayout.value,
      gamingSplitRatio: gamingSplitRatio.value,
      facecamPosition: facecamPosition.value,
      facecamMode: facecamMode.value,
      gameplayMode: gameplayMode.value,
      gameplayPanX: gameplayPanX.value,
      facecamVerticalY: facecamVerticalY.value,
      gameplayVerticalY: gameplayVerticalY.value,
      facecamBox: facecamBox.value,
      landscapeBackground: landscapeBackground.value,
      landscapeBlurRadius: landscapeBlurRadius.value,
      landscapeDarkness: landscapeDarkness.value,
      subtitlePosition: subtitlePosition.value,
      subtitleOffset: subtitleOffset.value,
      subtitleSyncOffset: subtitleSyncOffset.value,
      autoAdaptiveSubtitles: autoAdaptiveSubtitles.value,
      font: font.value,
      fontSize: fontSize.value,
      cropMode: cropMode.value,
      cropPercentX: cropPercentX.value,
      cropPercentXTop: cropPercentXTop.value,
      cropPercentXBottom: cropPercentXBottom.value,
      splitZoomTop: splitZoomTop.value,
      splitZoomBottom: splitZoomBottom.value,
      splitOffsetXTop: splitOffsetXTop.value,
      splitOffsetYTop: splitOffsetYTop.value,
      splitOffsetXBottom: splitOffsetXBottom.value,
      splitOffsetYBottom: splitOffsetYBottom.value,
      subtitleMode: subtitleMode.value,
      subtitleAnimation: subtitleAnimation.value,
      subtitleHighlightMode: subtitleHighlightMode.value,
      subtitleHighlightColor: subtitleHighlightColor.value,
      subtitleTextColor: subtitleTextColor.value,
      subtitleStrokeColor: subtitleStrokeColor.value,
      subtitleStrokeWidth: subtitleStrokeWidth.value,
      subtitleFontWeight: subtitleFontWeight.value,
      subtitleTextTransform: subtitleTextTransform.value,
      subtitleBackground: subtitleBackground.value,
      subtitleBackgroundOpacity: subtitleBackgroundOpacity.value,
      subtitleWordSpacing: subtitleWordSpacing.value,
      subtitlePreset: selectedPreset.value,
      subtitlesEnabled: subtitlesEnabled.value
    };
  }

  function loadStyleSettings(settings: Partial<SubtitleStyleSettings>) {
    const merged = coordinator.merge(getStyleSnapshot(), settings);

    if (merged.videoLayout !== undefined)
      videoLayout.value = merged.videoLayout;
    if (merged.gamingSplitRatio !== undefined)
      gamingSplitRatio.value = merged.gamingSplitRatio;
    if (merged.facecamPosition !== undefined)
      facecamPosition.value = merged.facecamPosition;
    if (merged.facecamMode !== undefined)
      facecamMode.value = merged.facecamMode;
    if (merged.gameplayMode !== undefined)
      gameplayMode.value = merged.gameplayMode;
    if (merged.gameplayPanX !== undefined)
      gameplayPanX.value = merged.gameplayPanX;
    if (settings.facecamVerticalY !== undefined)
      facecamVerticalY.value = normalizeGamingVerticalY(
        merged.facecamVerticalY
      );
    if (settings.gameplayVerticalY !== undefined)
      gameplayVerticalY.value = normalizeGamingVerticalY(
        merged.gameplayVerticalY
      );
    if (settings.facecamBox !== undefined)
      facecamBox.value = merged.facecamBox ?? null;
    if (merged.landscapeBackground !== undefined)
      landscapeBackground.value = merged.landscapeBackground;
    if (merged.landscapeBlurRadius !== undefined)
      landscapeBlurRadius.value = merged.landscapeBlurRadius;
    if (merged.landscapeDarkness !== undefined)
      landscapeDarkness.value = merged.landscapeDarkness;
    if (merged.subtitlePosition !== undefined)
      subtitlePosition.value = merged.subtitlePosition;
    if (merged.subtitleOffset !== undefined)
      subtitleOffset.value = merged.subtitleOffset;
    if (merged.subtitleSyncOffset !== undefined)
      subtitleSyncOffset.value = merged.subtitleSyncOffset;
    if (merged.autoAdaptiveSubtitles !== undefined)
      autoAdaptiveSubtitles.value = merged.autoAdaptiveSubtitles;
    if (merged.font !== undefined) font.value = merged.font;
    if (merged.fontSize !== undefined) fontSize.value = merged.fontSize;
    if (merged.cropMode !== undefined) cropMode.value = merged.cropMode;
    if (merged.cropPercentX !== undefined)
      cropPercentX.value = merged.cropPercentX;
    if (merged.cropPercentXTop !== undefined)
      cropPercentXTop.value = merged.cropPercentXTop;
    if (merged.cropPercentXBottom !== undefined)
      cropPercentXBottom.value = merged.cropPercentXBottom;
    if (merged.splitZoomTop !== undefined)
      splitZoomTop.value = merged.splitZoomTop;
    if (merged.splitZoomBottom !== undefined)
      splitZoomBottom.value = merged.splitZoomBottom;
    if (merged.splitOffsetXTop !== undefined)
      splitOffsetXTop.value = merged.splitOffsetXTop;
    if (merged.splitOffsetYTop !== undefined)
      splitOffsetYTop.value = merged.splitOffsetYTop;
    if (merged.splitOffsetXBottom !== undefined)
      splitOffsetXBottom.value = merged.splitOffsetXBottom;
    if (merged.splitOffsetYBottom !== undefined)
      splitOffsetYBottom.value = merged.splitOffsetYBottom;
    if (merged.subtitleMode !== undefined)
      subtitleMode.value = merged.subtitleMode;
    if (merged.subtitleAnimation !== undefined)
      subtitleAnimation.value = merged.subtitleAnimation;
    if (merged.subtitleHighlightMode !== undefined)
      subtitleHighlightMode.value = merged.subtitleHighlightMode;
    if (merged.subtitleHighlightColor !== undefined)
      subtitleHighlightColor.value = merged.subtitleHighlightColor;
    if (merged.subtitleTextColor !== undefined)
      subtitleTextColor.value = merged.subtitleTextColor;
    if (merged.subtitleStrokeColor !== undefined)
      subtitleStrokeColor.value = merged.subtitleStrokeColor;
    if (merged.subtitleStrokeWidth !== undefined)
      subtitleStrokeWidth.value = merged.subtitleStrokeWidth;
    if (merged.subtitleFontWeight !== undefined)
      subtitleFontWeight.value = merged.subtitleFontWeight;
    if (merged.subtitleTextTransform !== undefined)
      subtitleTextTransform.value = merged.subtitleTextTransform;
    if (merged.subtitleBackground !== undefined)
      subtitleBackground.value = merged.subtitleBackground;
    if (merged.subtitleBackgroundOpacity !== undefined)
      subtitleBackgroundOpacity.value = merged.subtitleBackgroundOpacity;
    if (merged.subtitleWordSpacing !== undefined)
      subtitleWordSpacing.value = merged.subtitleWordSpacing;
    if (merged.subtitlePreset !== undefined)
      selectedPreset.value = merged.subtitlePreset;
    if (merged.subtitlesEnabled !== undefined)
      subtitlesEnabled.value = merged.subtitlesEnabled;
  }

  function resetStyleSettings() {
    loadStyleSettings(DEFAULT_SUBTITLE_STYLES);
  }

  function applyPreset(presetOrId: SubtitlePreset | string) {
    const preset =
      typeof presetOrId === 'string'
        ? SUBTITLE_PRESETS.find(p => p.id === presetOrId)
        : presetOrId;

    if (!preset) return;

    subtitlePreset.value = preset.id;
    font.value = preset.font;
    fontSize.value = preset.fontSize;
    subtitleFontWeight.value = preset.fontWeight;
    subtitleTextColor.value = preset.color;
    subtitleHighlightColor.value = preset.highlightColor;
    subtitleAnimation.value = preset.animation;
    subtitleHighlightMode.value = preset.highlightMode;
    subtitleBackground.value = preset.background;
    subtitleStrokeWidth.value = preset.strokeWidth;
    subtitleTextTransform.value = preset.textTransform;
  }

  function setFacecamPosition(nextPosition: FacecamPosition) {
    const normalizedNext = normalizeFacecamPosition(nextPosition);
    if (facecamPosition.value === normalizedNext) return;
    const mirrored = mirrorGamingVerticalPositions(
      facecamVerticalY.value,
      gameplayVerticalY.value
    );
    facecamVerticalY.value = mirrored.facecamVerticalY;
    gameplayVerticalY.value = mirrored.gameplayVerticalY;
    facecamPosition.value = normalizedNext;
  }

  interface GamingLayoutChangeOptions {
    sourceWidth?: number;
    sourceHeight?: number;
    facecamBox?: FacecamBox | null;
  }

  function reprojectVerticalForLayoutChange(
    patch: {
      nextGamingSplitRatio?: number;
      nextFacecamMode?: FacecamMode;
    },
    options?: GamingLayoutChangeOptions
  ) {
    if (
      videoLayout.value !== 'gaming_split' ||
      gameplayMode.value !== 'fit' ||
      (facecamVerticalY.value === null && gameplayVerticalY.value === null)
    ) {
      return;
    }
    const sourceW =
      options?.sourceWidth && options.sourceWidth > 0
        ? options.sourceWidth
        : videoSourceWidth.value > 0
          ? videoSourceWidth.value
          : 1920;
    const sourceH =
      options?.sourceHeight && options.sourceHeight > 0
        ? options.sourceHeight
        : videoSourceHeight.value > 0
          ? videoSourceHeight.value
          : 1080;
    const effectiveBox =
      options?.facecamBox !== undefined
        ? options.facecamBox
        : resolveActiveFacecamBox({
            gamingFramingMode: gamingFramingMode.value,
            facecamRegionDraft: facecamRegionDraft.value,
            facecamBox: facecamBox.value,
            sourceFacecamBox: sourceFacecamBox.value
          });
    const next = reprojectGamingVerticalPositions({
      sourceWidth: sourceW,
      sourceHeight: sourceH,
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
        facecamBox: effectiveBox,
        containerWidth: 1080,
        containerHeight: 1920,
        panelHeight: 960,
        videoDisplayWidth: 1080,
        videoDisplayHeight: 1920,
        sourceWidth: sourceW,
        sourceHeight: sourceH
      },
      ...patch
    });
    facecamVerticalY.value = next.facecamVerticalY;
    gameplayVerticalY.value = next.gameplayVerticalY;
  }

  function setGamingSplitRatio(
    nextRatio: number,
    options?: GamingLayoutChangeOptions
  ) {
    const clamped = clampGamingSplitRatio(nextRatio);
    if (clamped === clampGamingSplitRatio(gamingSplitRatio.value)) return;
    reprojectVerticalForLayoutChange(
      { nextGamingSplitRatio: clamped },
      options
    );
    gamingSplitRatio.value = clamped;
  }

  function setFacecamMode(
    nextMode: FacecamMode,
    options?: GamingLayoutChangeOptions
  ) {
    const normalized = normalizeFacecamMode(nextMode);
    if (normalized === normalizeFacecamMode(facecamMode.value)) return;
    reprojectVerticalForLayoutChange({ nextFacecamMode: normalized }, options);
    facecamMode.value = normalized;
  }

  function setGamingVerticalPosition(
    target: 'facecam' | 'gameplay',
    nextPercent: number
  ) {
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

  function resetGamingVerticalPositions() {
    facecamVerticalY.value = null;
    gameplayVerticalY.value = null;
  }

  function toggleSubtitles() {
    subtitlesEnabled.value = !subtitlesEnabled.value;
  }

  function toRemotionProps(): RemotionStyleBundle {
    return SubtitleStyleCoordinator.extractRemotionProps(getStyleSnapshot());
  }

  function toRenderPayload(): BackendRenderStylePayload {
    return SubtitleStyleCoordinator.extractRenderPayload(getStyleSnapshot());
  }

  function getOuterStrokeShadow(): string {
    return SubtitleStyleCoordinator.getOuterStrokeShadow(
      subtitleStrokeWidth.value,
      subtitleStrokeColor.value
    );
  }

  async function saveDefaultStyleSettings(): Promise<void> {
    try {
      const { facecamBox: _omitted, ...globalDefaults } = getStyleSnapshot();
      await saveDefaultStyleSettingsRequest(globalDefaults, {
        apiBase: API_BASE
      });
    } catch (e) {
      console.error('Failed to save default style settings', e);
    }
  }

  return {
    // Reactive properties
    videoLayout,
    gamingSplitRatio,
    facecamPosition,
    facecamMode,
    gameplayMode,
    gameplayPanX,
    facecamVerticalY,
    gameplayVerticalY,
    facecamBox,
    videoSourceWidth,
    videoSourceHeight,
    landscapeBackground,
    landscapeBlurRadius,
    landscapeDarkness,
    subtitlePosition,
    subtitleOffset,
    subtitleSyncOffset,
    autoAdaptiveSubtitles,
    font,
    fontSize,
    cropMode,
    cropMap,
    cropPercentX,
    cropPercentXTop,
    cropPercentXBottom,
    splitZoomTop,
    splitZoomBottom,
    splitOffsetXTop,
    splitOffsetYTop,
    splitOffsetXBottom,
    splitOffsetYBottom,
    subtitleMode,
    subtitleAnimation,
    subtitleHighlightMode,
    subtitleHighlightColor,
    subtitleTextColor,
    subtitleStrokeColor,
    subtitleStrokeWidth,
    subtitleFontWeight,
    subtitleTextTransform,
    subtitleBackground,
    subtitleBackgroundOpacity,
    subtitleWordSpacing,
    subtitlePreset,
    selectedPreset,
    subtitlesEnabled,

    // Projections
    getStyleSnapshot,
    toRemotionProps,
    toRenderPayload,
    getOuterStrokeShadow,

    // Actions
    loadStyleSettings,
    resetStyleSettings,
    applyPreset,
    toggleSubtitles,
    setFacecamPosition,
    setGamingSplitRatio,
    setFacecamMode,
    setGamingVerticalPosition,
    resetGamingVerticalPositions,
    saveDefaultStyleSettings
  };
};
