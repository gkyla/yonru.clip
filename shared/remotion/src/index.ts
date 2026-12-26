import { registerRoot } from 'remotion';
import { RemotionRoot } from './Root';

try {
  registerRoot(RemotionRoot);
} catch {
  // Ignore if already registered
}

export { RemotionRoot } from './Root';
export { YonruClip } from './Composition';
export { CompositorEngine } from './CompositorEngine';
export type {
  CompositorEngineProps,
  MainVideoVolume
} from './CompositorEngine';
export { AnimatedSubtitles } from './AnimatedSubtitles';
export type { AnimatedSubtitlesProps } from './AnimatedSubtitles';
export {
  TimelineFramingIndex,
  CropMapIndex,
  TimelineSegmentIndex,
  SubtitleChunkIndex,
  CensoredAudioIndex,
  createTimelineFramingIndex,
  computeViewportFraming,
  clampGamingSplitRatio,
  normalizeGameplayMode,
  clampGameplayPanX,
  normalizeFacecamBox,
  createCropMapIndex,
  getOrCreateCropMapIndex,
  createTimelineSegmentIndex,
  getOrCreateTimelineSegmentIndex,
  coalesceContiguousVideoSegments,
  getSegmentFrameWindow,
  isMainVideoFrameCovered,
  resolveTimelineMediaTime,
  createSubtitleChunkIndex,
  createCensoredAudioIndex,
  mergeCensoredSegments,
  indexTimelineTextLayers
} from './TimelineFramingIndex';
export {
  blitVideoFrameToCanvas,
  computeGamingSplitGeometry
} from './compositorBlit';
export type { DestRect, GamingSplitGeometry } from './compositorBlit';
export type {
  CompositorViewport,
  ViewportFramingParams,
  ViewportFramingResult,
  TimelineVideoSegmentBounds,
  SegmentFrameWindow,
  IndexedVideoSegment,
  IndexedSubtitleChunk,
  CropSplitWindow,
  CensoredAudioSegment,
  CensoredBleepWindow,
  TimelineTextLayerBounds,
  IndexedTimelineTextLayer
} from './TimelineFramingIndex';
export {
  PreviewMediaContext,
  usePreviewMediaCallbacks
} from './PreviewMediaContext';
export type {
  PreviewMediaCallbacks,
  PreviewMediaMetadata
} from './PreviewMediaContext';
export * from './types';
export * from './fonts';
