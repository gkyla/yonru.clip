/** @jsxImportSource react */
import React, { useCallback, useMemo, useRef } from 'react';
import {
  AbsoluteFill,
  Audio,
  Img,
  Sequence,
  staticFile,
  useCurrentFrame,
  useRemotionEnvironment,
  useVideoConfig
} from 'remotion';
import { AnimatedSubtitles } from './AnimatedSubtitles';
import { CompositorEngine } from './CompositorEngine';
import {
  clampUnitVolume,
  computeCroppedImageStyles,
  createCensoredAudioIndex,
  createSubtitleChunkIndex,
  createTimelineFramingIndex,
  createTimelineSegmentIndex,
  indexTimelineImageLayers,
  indexTimelineTextLayers,
  type TimelineFramingIndex,
  type TimelineSegmentIndex
} from './TimelineFramingIndex';
import type {
  YonruClipProps,
  ThumbnailTextOverlay,
  TimelineImageOverlayItem
} from './types';
import { getFont } from './fonts';

const IMAGE_BAND_STYLE: React.CSSProperties = {
  zIndex: 18,
  pointerEvents: 'none',
  overflow: 'hidden'
};

interface AdaptiveSubtitleLayerProps {
  segmentIndex: TimelineSegmentIndex;
  framingIndex: TimelineFramingIndex;
  autoAdaptiveSubtitles: boolean;
  position: YonruClipProps['position'];
  subtitleOffset: number;
  words: YonruClipProps['words'];
  wordTimings: YonruClipProps['wordTimings'];
  showDebug?: boolean;
  subtitleStyle?: YonruClipProps['subtitleStyle'];
}

const AdaptiveSubtitleLayer: React.FC<AdaptiveSubtitleLayerProps> = ({
  segmentIndex,
  framingIndex,
  autoAdaptiveSubtitles,
  position,
  subtitleOffset,
  words,
  wordTimings,
  showDebug,
  subtitleStyle
}) => {
  const mainVideoFrame = useCurrentFrame();
  // Memoize above coverage guard so hook order stays stable across blank timeline gaps
  const subtitleIndex = useMemo(
    () => createSubtitleChunkIndex(words, wordTimings),
    [words, wordTimings]
  );

  if (!segmentIndex.isFrameCovered(mainVideoFrame)) {
    return null;
  }

  const activeMediaTime = segmentIndex.resolveMediaTime(mainVideoFrame);
  const seamRatio = autoAdaptiveSubtitles
    ? framingIndex.getSubtitleSeamRatio(activeMediaTime)
    : null;
  const useCenterSeam =
    seamRatio !== null && Math.abs(seamRatio - 0.5) < 0.0001;

  if (seamRatio !== null && !useCenterSeam) {
    return (
      <AbsoluteFill
        data-subtitle-seam-ratio={seamRatio.toFixed(4)}
        style={{
          pointerEvents: 'none',
          zIndex: 20
        }}
      >
        <div
          data-testid="seam-anchored-subtitles"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: `${seamRatio * 100}%`,
            transform: 'translateY(-50%)',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center'
          }}
        >
          <AnimatedSubtitles
            words={words}
            wordTimings={wordTimings}
            subtitleIndex={subtitleIndex}
            currentTime={activeMediaTime}
            showDebug={showDebug}
            style={subtitleStyle}
          />
        </div>
      </AbsoluteFill>
    );
  }

  return (
    <AbsoluteFill
      style={{
        justifyContent: useCenterSeam
          ? 'center'
          : position === 'top'
            ? 'flex-start'
            : position === 'center'
              ? 'center'
              : 'flex-end',
        alignItems: 'center',
        paddingTop:
          !useCenterSeam && position === 'top' ? `${subtitleOffset}px` : 0,
        paddingBottom:
          !useCenterSeam && position === 'bottom' ? `${subtitleOffset}px` : 0,
        transform: undefined,
        zIndex: 20
      }}
    >
      <AnimatedSubtitles
        words={words}
        wordTimings={wordTimings}
        subtitleIndex={subtitleIndex}
        currentTime={activeMediaTime}
        showDebug={showDebug}
        style={subtitleStyle}
      />
    </AbsoluteFill>
  );
};

interface TimelineTextOverlayItem {
  id: string;
  content?: string;
  start: number;
  duration: number;
  x: number;
  y: number;
  color?: string;
  fontSize?: number;
  font?: string;
  fontWeight?: React.CSSProperties['fontWeight'];
  fontStyle?: React.CSSProperties['fontStyle'];
  textDecoration?: React.CSSProperties['textDecoration'];
  textTransform?: React.CSSProperties['textTransform'];
  textAlign?: React.CSSProperties['textAlign'];
  letterSpacing?: number;
  wordSpacing?: number;
  lineHeight?: number;
  opacity?: number;
  showBackground?: boolean;
  backgroundColor?: string;
  backgroundOpacity?: number;
  backgroundPadding?: number;
  backgroundRoundness?: number;
  showStroke?: boolean;
  strokeWidth?: number;
  strokeColor?: string;
  shadowGlow?: string;
  glowColor?: string;
  shadowDistance?: number;
  shadowBlur?: number;
  shadowColor?: string;
}

function getTextOverlayBgColor(item: TimelineTextOverlayItem): string {
  if (!item.showBackground) return 'transparent';
  const baseColor = item.backgroundColor || '#000000';
  if (baseColor.startsWith('#')) {
    const opacityVal =
      item.backgroundOpacity !== undefined ? item.backgroundOpacity : 0.7;
    const hexOpacity = Math.round(opacityVal * 255)
      .toString(16)
      .padStart(2, '0');
    return `${baseColor}${hexOpacity}`;
  }
  return baseColor;
}

function getTextOverlayShadow(item: TimelineTextOverlayItem): string {
  if (item.shadowGlow === 'glow') {
    const glow = item.glowColor || '#FFFFFF';
    return `0 0 10px ${glow}, 0 0 20px ${glow}, 0 0 30px ${glow}`;
  }
  if (item.shadowGlow === 'shadow') {
    const dist = item.shadowDistance !== undefined ? item.shadowDistance : 4;
    const blur = item.shadowBlur !== undefined ? item.shadowBlur : 8;
    const color = item.shadowColor || 'rgba(0,0,0,0.6)';
    return `${dist}px ${dist}px ${blur}px ${color}`;
  }
  return 'none';
}

function coverHexToRgba(hex: string, opacity: number): string {
  const trimmed = hex.trim();
  if (!trimmed) {
    return `rgba(0, 0, 0, ${opacity})`;
  }
  if (
    trimmed.startsWith('rgb(') ||
    trimmed.startsWith('rgba(') ||
    trimmed.startsWith('hsl(') ||
    trimmed.startsWith('hsla(') ||
    trimmed === 'transparent'
  ) {
    return trimmed;
  }
  if (!trimmed.startsWith('#') && /^[a-zA-Z]+$/.test(trimmed)) {
    if (!/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$/.test(trimmed)) {
      return trimmed;
    }
  }
  let c = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  if (c.length === 3 && /^[0-9a-fA-F]{3}$/.test(c)) {
    c =
      c.charAt(0) +
      c.charAt(0) +
      c.charAt(1) +
      c.charAt(1) +
      c.charAt(2) +
      c.charAt(2);
  }
  if (!/^[0-9a-fA-F]{6}$/.test(c)) {
    return `rgba(0, 0, 0, ${opacity})`;
  }
  const r = parseInt(c.substring(0, 2), 16);
  const g = parseInt(c.substring(2, 4), 16);
  const b = parseInt(c.substring(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
}

function getCoverOverlayBgColor(overlay: ThumbnailTextOverlay): string {
  if (!overlay.showBackground) return 'transparent';
  const bgColor = overlay.backgroundColor || '#000000';
  const bgOpacity = overlay.backgroundOpacity ?? 0.7;
  return coverHexToRgba(bgColor, bgOpacity);
}

function getCoverOverlayShadow(overlay: ThumbnailTextOverlay): string {
  const rawBlur = overlay.shadowBlur ?? 15;
  const blur = rawBlur > 0 ? rawBlur : 0;
  const opacity = overlay.shadowOpacity ?? 0.6;
  if (blur <= 0 || opacity <= 0) {
    return 'none';
  }
  const color = overlay.shadowColor || '#000000';
  const offsetX = overlay.shadowOffsetX ?? 3;
  const offsetY = overlay.shadowOffsetY ?? 5;
  return `${offsetX}px ${offsetY}px ${blur}px ${coverHexToRgba(color, opacity)}`;
}

interface TimelineTextLayerCardProps {
  item: TimelineTextOverlayItem;
  zIndex: number;
}

const TimelineTextLayerCard: React.FC<TimelineTextLayerCardProps> = React.memo(
  ({ item, zIndex }) => {
    const effectiveStrokeWidth = item.showStroke ? (item.strokeWidth ?? 5) : 0;
    const hasOutline = Boolean(item.showStroke) && effectiveStrokeWidth > 0;

    return (
      <AbsoluteFill
        style={{
          zIndex,
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          pointerEvents: 'none'
        }}
      >
        <div
          style={{
            position: 'absolute',
            left: `${item.x}px`,
            top: `${item.y}px`,
            color: item.color || '#FFFFFF',
            fontSize: `${item.fontSize || 80}px`,
            fontFamily: getFont(item.font || 'Outfit'),
            fontWeight: item.fontWeight || 900,
            fontStyle: item.fontStyle || 'normal',
            textDecoration: item.textDecoration || 'none',
            textTransform: item.textTransform || 'none',
            textAlign: item.textAlign || 'center',
            letterSpacing: `${item.letterSpacing !== undefined ? item.letterSpacing : 0}px`,
            wordSpacing: `${item.wordSpacing !== undefined ? item.wordSpacing : 0}px`,
            lineHeight: item.lineHeight !== undefined ? item.lineHeight : 1.1,
            opacity: item.opacity !== undefined ? item.opacity : 1.0,
            // No transform: Konva label config resets offset to {x:0,y:0} on every
            // reactive update, so stored coordinates are top-left based, not center.
            whiteSpace: 'pre-wrap',
            maxWidth: '900px',
            // Background Box
            backgroundColor: getTextOverlayBgColor(item),
            padding: `${item.showBackground ? (item.backgroundPadding !== undefined ? item.backgroundPadding : 15) : 15}px`,
            borderRadius: item.showBackground
              ? `${item.backgroundRoundness !== undefined ? item.backgroundRoundness : 10}px`
              : 0,
            display: 'inline-block',
            width: 'fit-content',
            // Text Outline
            paintOrder: hasOutline ? 'stroke fill' : undefined,
            WebkitTextStroke: hasOutline
              ? `${effectiveStrokeWidth * 2}px ${item.strokeColor || '#000000'}`
              : undefined,
            // Text Shadow / Glow
            textShadow: getTextOverlayShadow(item)
          }}
        >
          {item.content || ''}
        </div>
      </AbsoluteFill>
    );
  }
);
TimelineTextLayerCard.displayName = 'TimelineTextLayerCard';

interface TimelineTextLayersProps {
  timelineTextItems: readonly TimelineTextOverlayItem[];
  fps: number;
}

const TimelineTextLayers: React.FC<TimelineTextLayersProps> = React.memo(
  ({ timelineTextItems, fps }) => {
    const layers = useMemo(
      () => indexTimelineTextLayers(timelineTextItems, fps),
      [timelineTextItems, fps]
    );

    if (layers.length === 0) {
      return null;
    }

    return (
      <>
        {layers.map(layer => (
          <Sequence
            key={layer.key}
            from={layer.startFrame}
            durationInFrames={layer.durationFrames}
            layout="none"
            name={`TextLayer-${layer.key}`}
          >
            <TimelineTextLayerCard item={layer.item} zIndex={layer.zIndex} />
          </Sequence>
        ))}
      </>
    );
  }
);
TimelineTextLayers.displayName = 'TimelineTextLayers';

interface TimelineImageLayerCardProps {
  item: TimelineImageOverlayItem;
  zIndex: number;
}

const TimelineImageLayerCard: React.FC<TimelineImageLayerCardProps> =
  React.memo(({ item, zIndex }) => {
    const resolvedSrc = resolveMediaSrc(item.src);
    if (!resolvedSrc) {
      return null;
    }
    const boxW = Math.max(1, Number(item.width) || 540);
    const boxH = Math.max(1, Number(item.height) || boxW);
    const leftX = Number.isFinite(item.x)
      ? Number(item.x)
      : Math.round((1080 - boxW) / 2);
    const topY = Number.isFinite(item.y)
      ? Number(item.y)
      : Math.round((1920 - boxH) / 2);
    const rawOpacity =
      item.opacity !== undefined && Number.isFinite(Number(item.opacity))
        ? Number(item.opacity)
        : 1;
    const opacity = Math.max(0, Math.min(1, rawOpacity));
    const rotation = Number.isFinite(Number(item.rotation))
      ? Number(item.rotation)
      : 0;
    const cropStyles = computeCroppedImageStyles(item.crop);
    const translate = `translate3d(${leftX}px, ${topY}px, 0)`;
    const transform =
      rotation !== 0 ? `${translate} rotate(${rotation}deg)` : translate;

    return (
      <AbsoluteFill
        style={{
          zIndex,
          pointerEvents: 'none'
        }}
      >
        <div
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: `${boxW}px`,
            height: `${boxH}px`,
            overflow: 'hidden',
            opacity,
            transform,
            transformOrigin: 'center center',
            pointerEvents: 'none'
          }}
        >
          <Img
            src={resolvedSrc}
            style={{
              position: 'absolute',
              left: cropStyles.left,
              top: cropStyles.top,
              width: cropStyles.width,
              height: cropStyles.height,
              maxWidth: 'none',
              display: 'block',
              pointerEvents: 'none'
            }}
          />
        </div>
      </AbsoluteFill>
    );
  });
TimelineImageLayerCard.displayName = 'TimelineImageLayerCard';

interface TimelineImageLayerSlotProps {
  layerKey: string;
  startFrame: number;
  durationFrames: number;
  zIndex: number;
  item: TimelineImageOverlayItem;
}

const TimelineImageLayerSlot: React.FC<TimelineImageLayerSlotProps> =
  React.memo(({ layerKey, startFrame, durationFrames, zIndex, item }) => (
    <Sequence
      from={startFrame}
      durationInFrames={durationFrames}
      layout="none"
      name={`ImageLayer-${layerKey}`}
    >
      <TimelineImageLayerCard item={item} zIndex={zIndex} />
    </Sequence>
  ));
TimelineImageLayerSlot.displayName = 'TimelineImageLayerSlot';

interface TimelineImageLayersProps {
  timelineImageItems: readonly TimelineImageOverlayItem[];
  fps: number;
}

const TimelineImageLayers: React.FC<TimelineImageLayersProps> = React.memo(
  ({ timelineImageItems, fps }) => {
    const layers = useMemo(
      () => indexTimelineImageLayers(timelineImageItems, fps),
      [timelineImageItems, fps]
    );

    if (layers.length === 0) {
      return null;
    }

    return (
      <>
        {layers.map(layer => (
          <TimelineImageLayerSlot
            key={layer.key}
            layerKey={layer.key}
            startFrame={layer.startFrame}
            durationFrames={layer.durationFrames}
            zIndex={layer.zIndex}
            item={layer.item}
          />
        ))}
      </>
    );
  }
);
TimelineImageLayers.displayName = 'TimelineImageLayers';

function transformText(text: string, transform?: string): string {
  if (!text) return '';
  if (transform === 'uppercase') return text.toUpperCase();
  if (transform === 'lowercase') return text.toLowerCase();
  if (transform === 'capitalize') {
    return text.replace(/\b\w/g, char => char.toUpperCase());
  }
  return text;
}

function resolveMediaSrc(rawSrc: string | undefined): string {
  if (!rawSrc) return '';
  const isDirectUrl =
    rawSrc.startsWith('http://') ||
    rawSrc.startsWith('https://') ||
    rawSrc.startsWith('blob:') ||
    rawSrc.startsWith('data:') ||
    rawSrc.startsWith('/');
  return isDirectUrl ? rawSrc : staticFile(rawSrc);
}

export const YonruClip: React.FC<YonruClipProps> = ({
  videoPath,
  words = [],
  wordTimings = [],
  cropX,
  cropPercentXTop,
  cropPercentXBottom,
  splitZoomTop = 1.0,
  splitZoomBottom = 1.0,
  splitOffsetXTop = 0,
  splitOffsetYTop = 0,
  splitOffsetXBottom = 0,
  splitOffsetYBottom = 0,
  cropMap = [],
  position,
  videoLayout = 'vertical',
  gamingSplitRatio,
  facecamPosition,
  facecamMode,
  gameplayMode,
  gameplayPanX,
  facecamVerticalY,
  gameplayVerticalY,
  facecamBox,
  landscapeBackground = 'black',
  landscapeBlurRadius = 25,
  landscapeDarkness = 35,
  subtitleOffset = 50,
  autoAdaptiveSubtitles = true,
  showDebug,
  subtitleStyle,
  timelineTextItems = [],
  timelineImageItems = [],
  timelineAudioItems = [],
  timelineVideoItems = [],
  volume = 1,
  mainVideoMuted = false,
  hideSubtitles = false,
  coverEnabled,
  coverDuration,
  coverImagePath,
  coverTextOverlays,
  coverXOffset,
  coverBackgroundDim = 0,
  coverBackgroundBlur = 0,
  thumbnailEnabled = false,
  thumbnailDuration = 1,
  thumbnailImagePath,
  thumbnailTextOverlays = [],
  thumbnailXOffset = 50,
  sourceWidth,
  sourceHeight,
  censoredSegments = [],
  bleepAudioSrc,
  premixedMainAudioSrc
}) => {
  const { fps } = useVideoConfig();
  const { isRendering } = useRemotionEnvironment();

  const isCoverActive = coverEnabled ?? thumbnailEnabled;
  const activeCoverDuration = coverDuration ?? thumbnailDuration;
  const activeCoverImage = coverImagePath ?? thumbnailImagePath;
  const activeCoverOverlays = coverTextOverlays ?? thumbnailTextOverlays;
  const activeCoverXOffset = coverXOffset ?? thumbnailXOffset;
  const rawCoverDim = Number(coverBackgroundDim ?? 0);
  const activeCoverDim = Number.isFinite(rawCoverDim)
    ? Math.max(0, Math.min(80, rawCoverDim))
    : 0;
  const rawCoverBlur = Number(coverBackgroundBlur ?? 0);
  const activeCoverBlur = Number.isFinite(rawCoverBlur)
    ? Math.max(0, Math.min(20, rawCoverBlur))
    : 0;

  const thumbnailFrames = isCoverActive
    ? Math.round(activeCoverDuration * fps)
    : 0;

  // Automated Micro-Envelope (15ms zero-crossing) & Frame-Locked Volume Ducking
  const fallbackMainVolume = clampUnitVolume(volume, 1);

  const isUrl =
    videoPath &&
    (videoPath.startsWith('http') || videoPath.startsWith('blob:'));
  const videoSrc = videoPath ? (isUrl ? videoPath : staticFile(videoPath)) : '';
  const resolvedBleepAudioSrc = useMemo(
    () => resolveMediaSrc(bleepAudioSrc),
    [bleepAudioSrc]
  );
  const resolvedPremixedMainAudioSrc = useMemo(
    () => (isRendering ? resolveMediaSrc(premixedMainAudioSrc) : ''),
    [isRendering, premixedMainAudioSrc]
  );
  const usePremixedMainAudio = Boolean(resolvedPremixedMainAudioSrc);

  // Pre-index contiguous video segments and frame windows once per clip edit
  const segmentIndex = useMemo(
    () => createTimelineSegmentIndex(timelineVideoItems, fps),
    [timelineVideoItems, fps]
  );

  // Normalize/merge censored intervals once and anchor ducking + bleeps to MainVideo coordinates
  const censoredAudioIndex = useMemo(
    () => createCensoredAudioIndex(censoredSegments, fps),
    [censoredSegments, fps]
  );
  const mainVideoVolume = useMemo<
    number | ((mainVideoFrame: number) => number)
  >(() => {
    if (usePremixedMainAudio || mainVideoMuted) {
      return 0;
    }
    if (!segmentIndex.hasRawItems) {
      return fallbackMainVolume <= 0
        ? 0
        : censoredAudioIndex.createSegmentVolume(fallbackMainVolume, 0);
    }
    const uniformVol = segmentIndex.resolveUniformVolume(fallbackMainVolume);
    if (uniformVol === 0) {
      return 0;
    }
    if (uniformVol !== null && censoredAudioIndex.isEmpty) {
      return uniformVol;
    }
    return (mainVideoFrame: number) => {
      const segVol = segmentIndex.resolveVolumeAtFrame(
        mainVideoFrame,
        fallbackMainVolume
      );
      if (segVol <= 0) return 0;
      if (censoredAudioIndex.isEmpty) return segVol;
      return censoredAudioIndex.resolveVolumeAtTime(
        Math.max(0, mainVideoFrame) / fps,
        segVol
      );
    };
  }, [
    usePremixedMainAudio,
    mainVideoMuted,
    segmentIndex,
    censoredAudioIndex,
    fallbackMainVolume,
    fps
  ]);

  const framingIndex = useMemo(
    () =>
      createTimelineFramingIndex({
        cropMap,
        cropX,
        cropPercentXTop,
        cropPercentXBottom,
        splitZoomTop,
        splitZoomBottom,
        splitOffsetXTop,
        splitOffsetYTop,
        splitOffsetXBottom,
        splitOffsetYBottom,
        videoLayout,
        gamingSplitRatio,
        facecamPosition,
        facecamMode,
        gameplayMode,
        gameplayPanX,
        facecamVerticalY,
        gameplayVerticalY,
        facecamBox,
        sourceWidth,
        sourceHeight
      }),
    [
      cropMap,
      cropX,
      cropPercentXTop,
      cropPercentXBottom,
      splitZoomTop,
      splitZoomBottom,
      splitOffsetXTop,
      splitOffsetYTop,
      splitOffsetXBottom,
      splitOffsetYBottom,
      videoLayout,
      gamingSplitRatio,
      facecamPosition,
      facecamMode,
      gameplayMode,
      gameplayPanX,
      facecamVerticalY,
      gameplayVerticalY,
      facecamBox?.x,
      facecamBox?.y,
      facecamBox?.w,
      facecamBox?.h,
      sourceWidth,
      sourceHeight
    ]
  );

  return (
    <AbsoluteFill style={{ backgroundColor: 'black', overflow: 'hidden' }}>
      {/* ===== COVER / THUMBNAIL SLIDE ===== */}
      {isCoverActive && activeCoverImage && (
        <Sequence from={0} durationInFrames={thumbnailFrames} name="Cover">
          <AbsoluteFill style={{ overflow: 'hidden' }}>
            <Img
              src={staticFile(activeCoverImage)}
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                objectPosition: `${activeCoverXOffset}% center`,
                filter:
                  activeCoverBlur > 0
                    ? `blur(${activeCoverBlur}px)`
                    : undefined,
                transform:
                  activeCoverBlur > 0
                    ? `scale(${(1 + activeCoverBlur * 0.008).toFixed(4)})`
                    : undefined
              }}
            />
            {activeCoverDim > 0 && (
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  backgroundColor: `rgba(0, 0, 0, ${activeCoverDim / 100})`,
                  pointerEvents: 'none'
                }}
              />
            )}
            {/* Cover text overlays */}
            {activeCoverOverlays.map((overlay: ThumbnailTextOverlay) => {
              const effectiveStrokeWidth =
                overlay.showStroke !== false ? (overlay.strokeWidth ?? 5) : 0;
              const hasOutline =
                overlay.showStroke !== false && effectiveStrokeWidth > 0;
              return (
                <div
                  key={overlay.id}
                  style={{
                    position: 'absolute',
                    left: `${overlay.x}px`,
                    top: `${overlay.y}px`,
                    transform: overlay.rotation
                      ? `rotate(${overlay.rotation}deg)`
                      : undefined,
                    transformOrigin: 'top left',
                    backgroundColor: getCoverOverlayBgColor(overlay),
                    padding: `${overlay.backgroundPadding ?? 20}px`,
                    borderRadius: overlay.showBackground ? '10px' : 0,
                    display: 'inline-block',
                    width: 'fit-content'
                  }}
                >
                  <span
                    style={{
                      display: 'block',
                      color: overlay.color || '#FFFFFF',
                      opacity: overlay.opacity ?? 1,
                      fontSize: `${overlay.fontSize ?? 100}px`,
                      fontFamily: getFont(overlay.fontFamily || 'Montserrat'),
                      fontWeight: overlay.fontWeight || 900,
                      textTransform: overlay.textTransform || 'none',
                      letterSpacing: `${overlay.letterSpacing ?? 0}px`,
                      paintOrder: hasOutline ? 'stroke fill' : undefined,
                      WebkitTextStroke: hasOutline
                        ? `${effectiveStrokeWidth * 2}px ${overlay.strokeColor || '#000000'}`
                        : undefined,
                      textShadow: getCoverOverlayShadow(overlay),
                      whiteSpace: 'pre-wrap',
                      textAlign: overlay.align || 'center',
                      lineHeight: overlay.lineHeight ?? 1.1
                    }}
                  >
                    {transformText(overlay.text || '', overlay.textTransform)}
                  </span>
                </div>
              );
            })}
          </AbsoluteFill>
        </Sequence>
      )}

      {/* ===== MAIN VIDEO ===== */}
      <Sequence from={thumbnailFrames} name="MainVideo">
        {videoPath && (
          <CompositorEngine
            videoSrc={videoSrc}
            segmentIndex={segmentIndex}
            framingIndex={framingIndex}
            volume={mainVideoVolume}
            landscapeBackground={landscapeBackground}
            landscapeBlurRadius={landscapeBlurRadius}
            landscapeDarkness={landscapeDarkness}
          />
        )}

        {/* Timeline Image layers (ordered bottom-to-top, strictly beneath Subtitles & Text) */}
        {timelineImageItems.length > 0 && (
          <AbsoluteFill style={IMAGE_BAND_STYLE}>
            <TimelineImageLayers
              timelineImageItems={timelineImageItems}
              fps={fps}
            />
          </AbsoluteFill>
        )}

        {/* Subtitles layer */}
        {!hideSubtitles && (
          <AdaptiveSubtitleLayer
            segmentIndex={segmentIndex}
            framingIndex={framingIndex}
            autoAdaptiveSubtitles={autoAdaptiveSubtitles}
            position={position}
            subtitleOffset={subtitleOffset}
            words={words}
            wordTimings={wordTimings}
            showDebug={showDebug}
            subtitleStyle={subtitleStyle}
          />
        )}

        {/* Timeline Text layers (ordered bottom-to-top so upper tracks paint above lower tracks) */}
        {timelineTextItems.length > 0 && (
          <TimelineTextLayers timelineTextItems={timelineTextItems} fps={fps} />
        )}

        {/* Frame-Locked Censorship Audio: Single pre-mix for headless renders, or live bleeps */}
        {usePremixedMainAudio ? (
          <Audio src={resolvedPremixedMainAudioSrc} volume={1} />
        ) : (
          !mainVideoMuted &&
          resolvedBleepAudioSrc &&
          censoredAudioIndex.bleepWindows.map((win, idx) => {
            if (!segmentIndex.hasRawItems) {
              if (fallbackMainVolume <= 0) return null;
              return (
                <Sequence
                  key={`bleep-${idx}-${win.startFrame}`}
                  from={win.startFrame}
                  durationInFrames={win.durationFrames}
                  name={`Bleep-${idx}`}
                >
                  <Audio
                    src={resolvedBleepAudioSrc}
                    loop
                    volume={fallbackMainVolume}
                  />
                </Sequence>
              );
            }
            const endFrame = win.startFrame + win.durationFrames;
            let hasAudibleFrame = false;
            for (let f = win.startFrame; f < endFrame; f++) {
              if (
                segmentIndex.resolveVolumeAtFrame(f, fallbackMainVolume) > 0
              ) {
                hasAudibleFrame = true;
                break;
              }
            }
            if (!hasAudibleFrame) return null;
            return (
              <Sequence
                key={`bleep-${idx}-${win.startFrame}`}
                from={win.startFrame}
                durationInFrames={win.durationFrames}
                name={`Bleep-${idx}`}
              >
                <Audio
                  src={resolvedBleepAudioSrc}
                  loop
                  volume={(localFrame: number) =>
                    segmentIndex.resolveVolumeAtFrame(
                      win.startFrame +
                        (Number.isFinite(localFrame) ? localFrame : 0),
                      fallbackMainVolume
                    )
                  }
                />
              </Sequence>
            );
          })
        )}
      </Sequence>

      {/* Global Span Timeline Audio layers */}
      {timelineAudioItems.map(item => {
        const resolvedAudioSrc = resolveMediaSrc(item.src || '');
        return (
          <Sequence
            key={item.id}
            from={Math.round(item.start * fps)}
            durationInFrames={Math.round(item.duration * fps)}
            name={`Audio-${item.name}`}
          >
            <Audio
              src={resolvedAudioSrc}
              volume={clampUnitVolume(item.volume, 1)}
              startFrom={Math.round((item.mediaStart || 0) * fps)}
            />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
