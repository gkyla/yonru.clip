import {
  DEFAULT_FACECAM_BOX,
  DEFAULT_FACECAM_MODE,
  DEFAULT_FACECAM_POSITION,
  GAMEPLAY_PAN_X_DEFAULT,
  GAMEPLAY_PAN_X_MAX,
  GAMEPLAY_PAN_X_MIN,
  GAMING_SPLIT_RATIO_DEFAULT,
  GAMING_SPLIT_RATIO_MAX,
  GAMING_SPLIT_RATIO_MIN,
  GAMING_VERTICAL_Y_DEFAULT,
  GAMING_VERTICAL_Y_MAX,
  GAMING_VERTICAL_Y_MIN,
  type CropMapEntry,
  type FacecamBox,
  type FacecamMode,
  type FacecamPosition,
  type GameplayMode,
  type ImageCropRect,
  type SubtitleWord,
  type VideoLayoutMode
} from './types';

export type {
  CropMapEntry,
  FacecamBox,
  FacecamMode,
  FacecamPosition,
  GameplayMode,
  VideoLayoutMode
};

export function clampGamingSplitRatio(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return GAMING_SPLIT_RATIO_DEFAULT;
  }
  const clamped = Math.max(
    GAMING_SPLIT_RATIO_MIN,
    Math.min(GAMING_SPLIT_RATIO_MAX, value)
  );
  return Math.round(clamped * 100) / 100;
}

export function normalizeFacecamPosition(value: unknown): FacecamPosition {
  return value === 'bottom' ? 'bottom' : DEFAULT_FACECAM_POSITION;
}

export function normalizeFacecamMode(value: unknown): FacecamMode {
  return value === 'fit' ? 'fit' : DEFAULT_FACECAM_MODE;
}

export function normalizeGameplayMode(value: unknown): GameplayMode {
  return value === 'fit' ? 'fit' : 'fill';
}

export function clampGameplayPanX(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return GAMEPLAY_PAN_X_DEFAULT;
  }
  return Math.max(GAMEPLAY_PAN_X_MIN, Math.min(GAMEPLAY_PAN_X_MAX, value));
}

export interface GamingVerticalPair {
  readonly facecamVerticalY: number | null;
  readonly gameplayVerticalY: number | null;
}

export interface GamingVerticalMoveParams {
  readonly facecamPosition: FacecamPosition;
  readonly currentFacecamY: number | null | undefined;
  readonly currentGameplayY: number | null | undefined;
  readonly target: 'facecam' | 'gameplay';
  readonly nextPercent: number;
}

export interface GamingFitVerticalOrder {
  readonly facecamPct: number;
  readonly gameplayPct: number;
  readonly upperPct: number;
  readonly lowerPct: number;
}

export interface SourceRect {
  readonly sx: number;
  readonly sy: number;
  readonly sw: number;
  readonly sh: number;
}

export interface DestRect {
  readonly dx: number;
  readonly dy: number;
  readonly dw: number;
  readonly dh: number;
}

export interface GamingFitVerticalMetrics {
  readonly facecamPosition: FacecamPosition;
  readonly facecamPaneH: number;
  readonly gameplayPaneH: number;
  readonly boxRect: SourceRect;
  readonly facecamDestRect: DestRect;
  readonly gameplayDestRect: DestRect;
  readonly upperH: number;
  readonly lowerH: number;
  readonly freeSpace: number;
  readonly upperPct: number;
  readonly lowerPct: number;
  readonly facecamPct: number;
  readonly gameplayPct: number;
  readonly verticalGap: number;
  readonly seamY: number;
  readonly drawSeam: boolean;
  readonly subtitleSeamRatio: number;
}

export interface ReprojectGamingVerticalParams {
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly currentViewport: CompositorViewport;
  readonly nextGamingSplitRatio?: number;
  readonly nextFacecamMode?: FacecamMode;
}

export function resolveFacecamBoxSourceRect(
  sourceW: number,
  sourceH: number,
  facecamBox: FacecamBox | null | undefined
): SourceRect {
  const safeSourceW = sourceW > 0 ? sourceW : 1920;
  const safeSourceH = sourceH > 0 ? sourceH : 1080;
  const box = normalizeFacecamBox(facecamBox) ?? DEFAULT_FACECAM_BOX;
  const sx = Math.max(0, Math.min(safeSourceW, box.x * safeSourceW));
  const sy = Math.max(0, Math.min(safeSourceH, box.y * safeSourceH));
  const sw = Math.max(1, Math.min(safeSourceW - sx, box.w * safeSourceW));
  const sh = Math.max(1, Math.min(safeSourceH - sy, box.h * safeSourceH));
  return { sx, sy, sw, sh };
}

export function normalizeGamingVerticalY(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  const clamped = Math.max(
    GAMING_VERTICAL_Y_MIN,
    Math.min(GAMING_VERTICAL_Y_MAX, value)
  );
  return Math.round(clamped * 100) / 100;
}

export function resolveGamingFitVerticalOrder(
  facecamPosition: FacecamPosition,
  facecamVerticalY: number | null | undefined,
  gameplayVerticalY: number | null | undefined
): GamingFitVerticalOrder {
  const pos = normalizeFacecamPosition(facecamPosition);
  const normCam = normalizeGamingVerticalY(facecamVerticalY);
  const normGame = normalizeGamingVerticalY(gameplayVerticalY);
  if (normCam === null && normGame === null) {
    return {
      facecamPct: GAMING_VERTICAL_Y_DEFAULT,
      gameplayPct: GAMING_VERTICAL_Y_DEFAULT,
      upperPct: GAMING_VERTICAL_Y_DEFAULT,
      lowerPct: GAMING_VERTICAL_Y_DEFAULT
    };
  }
  const camSet = normCam !== null;
  const gameSet = normGame !== null;
  const rawCam = normCam ?? GAMING_VERTICAL_Y_DEFAULT;
  const rawGame = normGame ?? GAMING_VERTICAL_Y_DEFAULT;
  let upperPct = pos === 'bottom' ? rawGame : rawCam;
  let lowerPct = pos === 'bottom' ? rawCam : rawGame;
  const upperSet = pos === 'bottom' ? gameSet : camSet;
  const lowerSet = pos === 'bottom' ? camSet : gameSet;

  if (upperPct > lowerPct) {
    if (upperSet && !lowerSet) {
      lowerPct = upperPct;
    } else if (lowerSet && !upperSet) {
      upperPct = lowerPct;
    } else {
      const mid = Math.round(((upperPct + lowerPct) / 2) * 100) / 100;
      upperPct = mid;
      lowerPct = mid;
    }
  }

  return {
    facecamPct: pos === 'bottom' ? lowerPct : upperPct,
    gameplayPct: pos === 'bottom' ? upperPct : lowerPct,
    upperPct,
    lowerPct
  };
}

export function resolveGamingVerticalMove(
  params: GamingVerticalMoveParams
): GamingVerticalPair {
  const pos = normalizeFacecamPosition(params.facecamPosition);
  const current = resolveGamingFitVerticalOrder(
    pos,
    params.currentFacecamY,
    params.currentGameplayY
  );
  const clampedNext =
    normalizeGamingVerticalY(params.nextPercent) ?? GAMING_VERTICAL_Y_DEFAULT;
  const isUpperTarget =
    (pos === 'top' && params.target === 'facecam') ||
    (pos === 'bottom' && params.target === 'gameplay');

  let upperPct = current.upperPct;
  let lowerPct = current.lowerPct;
  if (isUpperTarget) {
    upperPct = clampedNext;
    lowerPct = Math.max(lowerPct, upperPct);
  } else {
    lowerPct = clampedNext;
    upperPct = Math.min(upperPct, lowerPct);
  }

  return {
    facecamVerticalY: pos === 'bottom' ? lowerPct : upperPct,
    gameplayVerticalY: pos === 'bottom' ? upperPct : lowerPct
  };
}

export function mirrorGamingVerticalPositions(
  facecamVerticalY: number | null | undefined,
  gameplayVerticalY: number | null | undefined
): GamingVerticalPair {
  const normCam = normalizeGamingVerticalY(facecamVerticalY);
  const normGame = normalizeGamingVerticalY(gameplayVerticalY);
  if (normCam === null && normGame === null) {
    return { facecamVerticalY: null, gameplayVerticalY: null };
  }
  return {
    facecamVerticalY: normGame ?? GAMING_VERTICAL_Y_DEFAULT,
    gameplayVerticalY: normCam ?? GAMING_VERTICAL_Y_DEFAULT
  };
}

export function isDefaultGamingVerticalPlacement(
  facecamVerticalY: number | null | undefined,
  gameplayVerticalY: number | null | undefined
): boolean {
  const normCam = normalizeGamingVerticalY(facecamVerticalY);
  const normGame = normalizeGamingVerticalY(gameplayVerticalY);
  if (normCam === null && normGame === null) return true;
  const camVal = normCam ?? GAMING_VERTICAL_Y_DEFAULT;
  const gameVal = normGame ?? GAMING_VERTICAL_Y_DEFAULT;
  return (
    Math.abs(camVal - GAMING_VERTICAL_Y_DEFAULT) < 0.05 &&
    Math.abs(gameVal - GAMING_VERTICAL_Y_DEFAULT) < 0.05
  );
}

/**
 * Compute Gaming Split Fit-mode vertical frame bounds, actual rendered heights,
 * push-on-contact non-overlapping positions, seam visibility, and subtitle midpoint.
 */
export function computeGamingFitVerticalMetrics(
  sourceW: number,
  sourceH: number,
  viewport: CompositorViewport
): GamingFitVerticalMetrics {
  const { containerWidth: width, containerHeight: height } = viewport;
  const safeSourceW = sourceW > 0 ? sourceW : 1920;
  const safeSourceH = sourceH > 0 ? sourceH : 1080;
  const splitRatio = clampGamingSplitRatio(viewport.gamingSplitRatio);
  const facecamPosition = normalizeFacecamPosition(viewport.facecamPosition);
  const facecamMode = normalizeFacecamMode(viewport.facecamMode);
  const facecamPaneH = Math.max(1, Math.round(height * splitRatio));
  const gameplayPaneH = Math.max(1, height - facecamPaneH);

  const boxRect = resolveFacecamBoxSourceRect(
    safeSourceW,
    safeSourceH,
    viewport.facecamBox
  );
  const { sx: boxSx, sy: boxSy, sw: boxSw, sh: boxSh } = boxRect;

  let facecamDrawW = width;
  let facecamDrawH = facecamPaneH;
  let facecamDrawX = 0;
  if (facecamMode === 'fit') {
    const camScale = Math.min(width / boxSw, facecamPaneH / boxSh);
    facecamDrawW = boxSw * camScale;
    facecamDrawH = boxSh * camScale;
    facecamDrawX = (width - facecamDrawW) / 2;
  }

  const gameScale = Math.min(width / safeSourceW, gameplayPaneH / safeSourceH);
  const gameplayDrawW = safeSourceW * gameScale;
  const gameplayDrawH = safeSourceH * gameScale;
  const gameplayDrawX = (width - gameplayDrawW) / 2;

  const upperH = facecamPosition === 'bottom' ? gameplayDrawH : facecamDrawH;
  const lowerH = facecamPosition === 'bottom' ? facecamDrawH : gameplayDrawH;
  const freeSpace = Math.max(0, height - upperH - lowerH);

  const order = resolveGamingFitVerticalOrder(
    facecamPosition,
    viewport.facecamVerticalY,
    viewport.gameplayVerticalY
  );
  const upperY = (order.upperPct / 100) * freeSpace;
  const lowerY = upperH + (order.lowerPct / 100) * freeSpace;

  const facecamDrawY = facecamPosition === 'bottom' ? lowerY : upperY;
  const gameplayDrawY = facecamPosition === 'bottom' ? upperY : lowerY;

  const upperBottom = upperY + upperH;
  const lowerTop = lowerY;
  const verticalGap = Math.max(0, lowerTop - upperBottom);
  const seamY = (upperBottom + lowerTop) / 2;
  const drawSeam = facecamMode === 'fill' && verticalGap <= 1;
  const subtitleSeamRatio =
    height > 0 ? Math.round((seamY / height) * 10000) / 10000 : 0.5;

  return {
    facecamPosition,
    facecamPaneH,
    gameplayPaneH,
    boxRect,
    facecamDestRect: {
      dx: facecamDrawX,
      dy: facecamDrawY,
      dw: facecamDrawW,
      dh: facecamDrawH
    },
    gameplayDestRect: {
      dx: gameplayDrawX,
      dy: gameplayDrawY,
      dw: gameplayDrawW,
      dh: gameplayDrawH
    },
    upperH,
    lowerH,
    freeSpace,
    upperPct: order.upperPct,
    lowerPct: order.lowerPct,
    facecamPct: order.facecamPct,
    gameplayPct: order.gameplayPct,
    verticalGap,
    seamY,
    drawSeam,
    subtitleSeamRatio
  };
}

/**
 * Re-project saved Gaming Split Fit vertical percentages after Split Ratio or
 * Facecam Fill/Fit height changes so an uncontacted frame stays anchored at its
 * pixel Y coordinate and height growth pushes on contact without leaving bounds.
 */
export function reprojectGamingVerticalPositions(
  params: ReprojectGamingVerticalParams
): GamingVerticalPair {
  const {
    sourceWidth,
    sourceHeight,
    currentViewport,
    nextGamingSplitRatio,
    nextFacecamMode
  } = params;
  const normCam = normalizeGamingVerticalY(currentViewport.facecamVerticalY);
  const normGame = normalizeGamingVerticalY(currentViewport.gameplayVerticalY);
  if (normCam === null && normGame === null) {
    return { facecamVerticalY: null, gameplayVerticalY: null };
  }

  const prevMetrics = computeGamingFitVerticalMetrics(
    sourceWidth,
    sourceHeight,
    currentViewport
  );
  const nextViewport: CompositorViewport = {
    ...currentViewport,
    gamingSplitRatio:
      nextGamingSplitRatio !== undefined
        ? clampGamingSplitRatio(nextGamingSplitRatio)
        : currentViewport.gamingSplitRatio,
    facecamMode:
      nextFacecamMode !== undefined
        ? normalizeFacecamMode(nextFacecamMode)
        : currentViewport.facecamMode
  };
  const nextMetrics = computeGamingFitVerticalMetrics(
    sourceWidth,
    sourceHeight,
    nextViewport
  );
  if (nextMetrics.freeSpace <= 0) {
    return { facecamVerticalY: normCam, gameplayVerticalY: normGame };
  }

  const pos = prevMetrics.facecamPosition;
  const upperH = nextMetrics.upperH;
  const lowerH = nextMetrics.lowerH;
  const freeSpace = nextMetrics.freeSpace;

  let upperY: number;
  let lowerY: number;
  if (pos === 'top') {
    upperY = Math.max(0, Math.min(freeSpace, prevMetrics.facecamDestRect.dy));
    lowerY = Math.max(
      upperH,
      Math.min(upperH + freeSpace, prevMetrics.gameplayDestRect.dy)
    );
    if (upperY + upperH > lowerY) {
      lowerY = Math.min(upperH + freeSpace, upperY + upperH);
      upperY = Math.max(0, Math.min(upperY, lowerY - upperH));
    }
  } else {
    const prevCamBottom =
      prevMetrics.facecamDestRect.dy + prevMetrics.facecamDestRect.dh;
    lowerY = Math.max(
      upperH,
      Math.min(upperH + freeSpace, prevCamBottom - lowerH)
    );
    upperY = Math.max(0, Math.min(freeSpace, prevMetrics.gameplayDestRect.dy));
    if (upperY + upperH > lowerY) {
      upperY = Math.max(0, lowerY - upperH);
    }
  }

  let upperPct =
    normalizeGamingVerticalY((upperY / freeSpace) * 100) ??
    GAMING_VERTICAL_Y_DEFAULT;
  let lowerPct =
    normalizeGamingVerticalY(((lowerY - upperH) / freeSpace) * 100) ??
    GAMING_VERTICAL_Y_DEFAULT;
  if (upperPct > lowerPct) {
    if (pos === 'bottom') {
      upperPct = lowerPct;
    } else {
      lowerPct = upperPct;
    }
  }

  return {
    facecamVerticalY: pos === 'bottom' ? lowerPct : upperPct,
    gameplayVerticalY: pos === 'bottom' ? upperPct : lowerPct
  };
}

export function normalizeFacecamBox(value: unknown): FacecamBox | null {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const candidate = value as Record<string, unknown>;
  const { x, y, w, h } = candidate;
  if (
    typeof x !== 'number' ||
    typeof y !== 'number' ||
    typeof w !== 'number' ||
    typeof h !== 'number'
  ) {
    return null;
  }
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(w) ||
    !Number.isFinite(h)
  ) {
    return null;
  }
  const eps = 1e-6;
  if (
    x < -eps ||
    y < -eps ||
    w <= 0 ||
    h <= 0 ||
    w > 1 + eps ||
    h > 1 + eps ||
    x + w > 1 + eps ||
    y + h > 1 + eps
  ) {
    return null;
  }
  const safeX = Math.max(0, Math.min(1, x));
  const safeY = Math.max(0, Math.min(1, y));
  const safeW = Math.max(0, Math.min(1 - safeX, w));
  const safeH = Math.max(0, Math.min(1 - safeY, h));
  if (safeW <= 0 || safeH <= 0) {
    return null;
  }
  return {
    x: Math.round(safeX * 10000) / 10000,
    y: Math.round(safeY * 10000) / 10000,
    w: Math.round(safeW * 10000) / 10000,
    h: Math.round(safeH * 10000) / 10000
  };
}

export const CROP_TIME_EPSILON = 0.001;
const WORD_TIMING_EPSILON = 0.05;

export interface TimelineVideoSegmentBounds {
  id?: string;
  start: number;
  duration: number;
  mediaStart?: number;
  volume?: number;
}

export function clampUnitVolume(value: unknown, fallback: number = 1): number {
  const safeFallback =
    typeof fallback === 'number' && Number.isFinite(fallback)
      ? Math.max(0, Math.min(1, fallback))
      : 1;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return safeFallback;
  }
  return Math.max(0, Math.min(1, value));
}

export interface SegmentFrameWindow {
  startFrame: number;
  endFrame: number;
  durationFrames: number;
  mediaStartFrame: number;
}

export interface IndexedVideoSegment<
  T extends TimelineVideoSegmentBounds = TimelineVideoSegmentBounds
> {
  readonly segment: T;
  readonly window: SegmentFrameWindow;
}

export interface CropSplitWindow {
  start: number;
  end: number;
}

export interface CompositorViewport {
  readonly videoLayout: VideoLayoutMode;
  readonly isLandscape: boolean;
  readonly gamingSplitRatio: number;
  readonly facecamPosition: FacecamPosition;
  readonly facecamMode: FacecamMode;
  readonly gameplayMode: GameplayMode;
  readonly gameplayPanX: number;
  readonly facecamVerticalY: number | null;
  readonly gameplayVerticalY: number | null;
  readonly facecamBox: FacecamBox | null;
  readonly containerWidth: number;
  readonly containerHeight: number;
  readonly panelHeight: number;
  readonly videoDisplayWidth: number;
  readonly videoDisplayHeight: number;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
}

export interface ViewportFramingParams {
  cropMap?: readonly CropMapEntry[];
  cropMapIndex?: CropMapIndex;
  cropX?: number;
  cropPercentXTop?: number;
  cropPercentXBottom?: number;
  splitZoomTop?: number;
  splitZoomBottom?: number;
  splitOffsetXTop?: number;
  splitOffsetYTop?: number;
  splitOffsetXBottom?: number;
  splitOffsetYBottom?: number;
  videoLayout?: VideoLayoutMode;
  isLandscape?: boolean;
  gamingSplitRatio?: number;
  facecamPosition?: FacecamPosition;
  facecamMode?: FacecamMode;
  gameplayMode?: GameplayMode;
  gameplayPanX?: number;
  facecamVerticalY?: number | null;
  gameplayVerticalY?: number | null;
  facecamBox?: FacecamBox | null;
  sourceWidth?: number;
  sourceHeight?: number;
  rawSourceW?: number;
  videoDisplayW?: number;
  videoDisplayH?: number;
  CONTAINER_W?: number;
  CONTAINER_H?: number;
  PANEL_H?: number;
}

export interface ViewportFramingResult {
  mode: 'single' | 'split';
  x: number;
  top_x: number;
  bottom_x: number;
  isSplitActive: boolean;
  curTranslateX: number;
  curTranslateY: number;
  curTopTranslateX: number;
  curTopTranslateY: number;
  curBottomTranslateX: number;
  curBottomTranslateY: number;
  curScaleTop: number;
  curScaleBottom: number;
}

export interface IndexedSubtitleChunk {
  readonly chunk: SubtitleWord;
  readonly words: readonly SubtitleWord[];
}

export function getSegmentFrameWindow(
  segment: TimelineVideoSegmentBounds,
  fps: number
): SegmentFrameWindow {
  const startFrame = Math.round(segment.start * fps);
  const endFrame = Math.round((segment.start + segment.duration) * fps);
  const durationFrames = Math.max(0, endFrame - startFrame);
  const mediaStartFrame = Math.round((segment.mediaStart ?? 0) * fps);
  return {
    startFrame,
    endFrame,
    durationFrames,
    mediaStartFrame
  };
}

function hasFinitePositiveDuration(
  entry: { start?: unknown; duration?: unknown } | null | undefined
): entry is { start: number; duration: number } {
  return Boolean(
    entry &&
    typeof entry.start === 'number' &&
    Number.isFinite(entry.start) &&
    typeof entry.duration === 'number' &&
    Number.isFinite(entry.duration) &&
    entry.duration > 0
  );
}

function sortValidVideoSegments<T extends TimelineVideoSegmentBounds>(
  items: readonly T[] | undefined
): T[] {
  if (!items || items.length === 0) {
    return [];
  }

  return items
    .filter(hasFinitePositiveDuration)
    .slice()
    .sort((a, b) => a.start - b.start);
}

export function coalesceContiguousVideoSegments<
  T extends TimelineVideoSegmentBounds
>(items: readonly T[] | undefined, contiguityEpsilon: number = 0.005): T[] {
  const validSorted = sortValidVideoSegments(items);
  const firstValid = validSorted[0];
  if (!firstValid) {
    return [];
  }

  const coalesced: T[] = [{ ...firstValid }];

  for (let i = 1; i < validSorted.length; i++) {
    const prev = coalesced[coalesced.length - 1];
    const next = validSorted[i];
    if (!prev || !next) {
      continue;
    }

    const prevTimelineEnd = prev.start + prev.duration;
    const prevMediaStart = prev.mediaStart ?? 0;
    const prevMediaEnd = prevMediaStart + prev.duration;
    const nextMediaStart = next.mediaStart ?? 0;

    const isTimelineContiguous =
      Math.abs(next.start - prevTimelineEnd) <= contiguityEpsilon;
    const isMediaContiguous =
      Math.abs(nextMediaStart - prevMediaEnd) <= contiguityEpsilon;

    if (isTimelineContiguous && isMediaContiguous) {
      const mergedEnd = Math.max(prevTimelineEnd, next.start + next.duration);
      prev.duration = mergedEnd - prev.start;
    } else {
      coalesced.push({ ...next });
    }
  }

  return coalesced;
}

function resolveFiniteNumberOr(
  value: number | undefined,
  fallback: number
): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * Pre-indexed timeline video segments supporting O(1) cursor and O(log K) binary search lookups.
 */
export class TimelineSegmentIndex<
  T extends TimelineVideoSegmentBounds = TimelineVideoSegmentBounds
> {
  readonly fps: number;
  readonly hasRawItems: boolean;
  readonly sortedSegments: readonly T[];
  readonly sortedWindows: readonly SegmentFrameWindow[];
  readonly coalesced: readonly T[];
  readonly windows: readonly IndexedVideoSegment<T>[];
  readonly needsRetention: boolean;

  private readonly lastRawItem: T | null;
  private readonly firstCoalescedWindow: SegmentFrameWindow | null;
  private readonly hasOverlappingWindows: boolean;
  private readonly hasOverlappingSecWindows: boolean;
  private readonly mediaSortedSegments: readonly T[];
  private readonly hasOverlappingMediaWindows: boolean;
  private cursor = 0;
  private volCursor = 0;
  private activeSecCursor = 0;
  private playbackSecCursor = 0;
  private mediaSecCursor = 0;

  constructor(items: readonly T[] | undefined, fps: number = 30) {
    this.fps = fps > 0 ? fps : 30;
    this.hasRawItems = Boolean(items && items.length > 0);
    this.lastRawItem =
      items && items.length > 0 ? (items[items.length - 1] ?? null) : null;

    const sortedSegments = sortValidVideoSegments(items);
    this.sortedSegments = sortedSegments;
    this.sortedWindows = sortedSegments.map(seg =>
      getSegmentFrameWindow(seg, this.fps)
    );

    let secOverlapping = false;
    let prevSecEnd = -Infinity;
    for (let i = 0; i < sortedSegments.length; i++) {
      const seg = sortedSegments[i]!;
      if (seg.start < prevSecEnd) {
        secOverlapping = true;
      }
      prevSecEnd = Math.max(prevSecEnd, seg.start + seg.duration);
    }
    this.hasOverlappingSecWindows = secOverlapping;

    const mediaSortedSegments = sortedSegments
      .slice()
      .sort(
        (a, b) =>
          resolveFiniteNumberOr(a.mediaStart, 0) -
          resolveFiniteNumberOr(b.mediaStart, 0)
      );
    this.mediaSortedSegments = mediaSortedSegments;

    let mediaOverlapping = false;
    let prevMediaEnd = -Infinity;
    for (let i = 0; i < mediaSortedSegments.length; i++) {
      const seg = mediaSortedSegments[i]!;
      const mediaStart = resolveFiniteNumberOr(seg.mediaStart, 0);
      if (mediaStart - CROP_TIME_EPSILON * 2 < prevMediaEnd) {
        mediaOverlapping = true;
      }
      prevMediaEnd = Math.max(prevMediaEnd, mediaStart + seg.duration);
    }
    this.hasOverlappingMediaWindows = mediaOverlapping;

    const coalesced = coalesceContiguousVideoSegments(sortedSegments);
    this.coalesced = coalesced;

    const firstCoalesced = coalesced[0];
    this.firstCoalescedWindow = firstCoalesced
      ? getSegmentFrameWindow(firstCoalesced, this.fps)
      : null;

    const windows: IndexedVideoSegment<T>[] = [];
    let overlapping = false;
    let prevEndFrame = -Infinity;

    for (const seg of coalesced) {
      const win = getSegmentFrameWindow(seg, this.fps);
      if (win.durationFrames <= 0) {
        continue;
      }
      if (win.startFrame < prevEndFrame) {
        overlapping = true;
      }
      prevEndFrame = Math.max(prevEndFrame, win.endFrame);
      windows.push({ segment: seg, window: win });
    }

    this.windows = windows;
    this.hasOverlappingWindows = overlapping;
    this.needsRetention = windows.length > 1;
  }

  private sortedWindowContainsFrame(idx: number, frame: number): boolean {
    const win = this.sortedWindows[idx];
    return Boolean(
      win &&
      win.durationFrames > 0 &&
      frame >= win.startFrame &&
      frame < win.endFrame
    );
  }

  /**
   * Resolve per-segment audio volume at a MainVideo frame without breaking single-decoder
   * coalescing across contiguous split boundaries. Blank gaps return 0.
   */
  resolveVolumeAtFrame(
    mainVideoFrame: number,
    fallbackVolume: number = 1
  ): number {
    const safeFallback = clampUnitVolume(fallbackVolume, 1);
    if (!this.hasRawItems) {
      return safeFallback;
    }
    const len = this.sortedSegments.length;
    if (len === 0 || !Number.isFinite(mainVideoFrame) || mainVideoFrame < 0) {
      return 0;
    }
    const frame = Math.floor(mainVideoFrame);
    let matchedIdx = -1;

    if (this.hasOverlappingSecWindows) {
      for (let i = 0; i < len; i++) {
        if (this.sortedWindowContainsFrame(i, frame)) {
          matchedIdx = i;
          break;
        }
      }
    } else {
      const c = this.volCursor;
      if (c >= 0 && c < len) {
        if (this.sortedWindowContainsFrame(c, frame)) {
          matchedIdx = c;
        } else if (
          c + 1 < len &&
          this.sortedWindowContainsFrame(c + 1, frame)
        ) {
          this.volCursor = c + 1;
          matchedIdx = c + 1;
        } else if (c - 1 >= 0 && this.sortedWindowContainsFrame(c - 1, frame)) {
          this.volCursor = c - 1;
          matchedIdx = c - 1;
        }
      }

      if (matchedIdx === -1) {
        const firstWin = this.sortedWindows[0];
        if (!firstWin || frame < firstWin.startFrame) {
          this.volCursor = 0;
          return 0;
        }
        let lo = 0;
        let hi = len - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >>> 1;
          const win = this.sortedWindows[mid];
          if (win && win.startFrame <= frame) {
            lo = mid;
          } else {
            hi = mid - 1;
          }
        }
        this.volCursor = lo;
        if (this.sortedWindowContainsFrame(lo, frame)) {
          matchedIdx = lo;
        } else {
          return 0;
        }
      }
    }

    if (matchedIdx < 0) return 0;
    return clampUnitVolume(
      this.sortedSegments[matchedIdx]?.volume,
      safeFallback
    );
  }

  /**
   * Return a single shared scalar volume if all segments have identical non-zero volume with no
   * leading/middle gaps, 0 when every segment is silent, or null when per-frame lookup is needed.
   */
  resolveUniformVolume(fallbackVolume: number = 1): number | null {
    const safeFallback = clampUnitVolume(fallbackVolume, 1);
    if (!this.hasRawItems) {
      return safeFallback;
    }
    if (this.sortedSegments.length === 0) {
      return 0;
    }
    const firstVol = clampUnitVolume(
      this.sortedSegments[0]?.volume,
      safeFallback
    );
    let allZero = firstVol <= 0;
    let sameVolume = true;
    for (let i = 1; i < this.sortedSegments.length; i++) {
      const vol = clampUnitVolume(this.sortedSegments[i]?.volume, safeFallback);
      if (vol > 0) allZero = false;
      if (Math.abs(vol - firstVol) > 1e-6) {
        sameVolume = false;
      }
    }
    if (allZero) return 0;
    if (
      sameVolume &&
      this.windows.length === 1 &&
      this.windows[0]!.window.startFrame === 0
    ) {
      return firstVol;
    }
    return null;
  }

  private windowContainsFrame(idx: number, frame: number): boolean {
    const entry = this.windows[idx];
    if (!entry) return false;
    return frame >= entry.window.startFrame && frame < entry.window.endFrame;
  }

  private isUpperBoundStartMatch(
    idx: number,
    frame: number,
    len: number
  ): boolean {
    const entry = this.windows[idx];
    if (!entry || entry.window.startFrame > frame) return false;
    if (idx === len - 1) return true;
    const next = this.windows[idx + 1];
    return !next || next.window.startFrame > frame;
  }

  isFrameCovered(mainVideoFrame: number): boolean {
    if (mainVideoFrame < 0) {
      return false;
    }
    if (!this.hasRawItems) {
      return true;
    }
    const len = this.windows.length;
    if (len === 0) {
      return false;
    }

    const c = this.cursor;
    if (c >= 0 && c < len) {
      if (this.windowContainsFrame(c, mainVideoFrame)) {
        return true;
      }
      if (c + 1 < len && this.windowContainsFrame(c + 1, mainVideoFrame)) {
        this.cursor = c + 1;
        return true;
      }
      if (c - 1 >= 0 && this.windowContainsFrame(c - 1, mainVideoFrame)) {
        this.cursor = c - 1;
        return true;
      }
    }

    const first = this.windows[0];
    if (!first || mainVideoFrame < first.window.startFrame) {
      this.cursor = 0;
      return false;
    }

    let lo = 0;
    let hi = len - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      const entry = this.windows[mid];
      if (entry && entry.window.startFrame <= mainVideoFrame) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }

    const candidate = this.windows[lo];
    if (candidate && mainVideoFrame < candidate.window.endFrame) {
      this.cursor = lo;
      return true;
    }

    if (this.hasOverlappingWindows) {
      for (let j = lo - 1; j >= 0; j--) {
        if (this.windowContainsFrame(j, mainVideoFrame)) {
          this.cursor = j;
          return true;
        }
      }
    }

    return false;
  }

  resolveMediaTime(mainVideoFrame: number): number {
    const clampedFrame = Math.max(0, mainVideoFrame);
    if (!this.firstCoalescedWindow) {
      return clampedFrame / this.fps;
    }
    if (clampedFrame < this.firstCoalescedWindow.startFrame) {
      return this.firstCoalescedWindow.mediaStartFrame / this.fps;
    }

    const len = this.windows.length;
    if (len === 0) {
      return clampedFrame / this.fps;
    }

    if (this.hasOverlappingWindows) {
      let lastPriorWin: SegmentFrameWindow | null = null;
      for (const entry of this.windows) {
        const win = entry.window;
        if (clampedFrame >= win.startFrame && clampedFrame < win.endFrame) {
          return (
            (win.mediaStartFrame + (clampedFrame - win.startFrame)) / this.fps
          );
        }
        if (clampedFrame >= win.endFrame) {
          lastPriorWin = win;
        }
      }
      if (lastPriorWin) {
        return (
          (lastPriorWin.mediaStartFrame + lastPriorWin.durationFrames) /
          this.fps
        );
      }
      return clampedFrame / this.fps;
    }

    const first = this.windows[0];
    if (!first || clampedFrame < first.window.startFrame) {
      return clampedFrame / this.fps;
    }

    const c = this.cursor;
    let idx = -1;
    if (c >= 0 && c < len) {
      if (this.isUpperBoundStartMatch(c, clampedFrame, len)) {
        idx = c;
      } else if (
        c + 1 < len &&
        this.isUpperBoundStartMatch(c + 1, clampedFrame, len)
      ) {
        idx = c + 1;
      } else if (
        c - 1 >= 0 &&
        this.isUpperBoundStartMatch(c - 1, clampedFrame, len)
      ) {
        idx = c - 1;
      }
    }

    if (idx === -1) {
      let lo = 0;
      let hi = len - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >>> 1;
        const entry = this.windows[mid];
        if (entry && entry.window.startFrame <= clampedFrame) {
          lo = mid;
        } else {
          hi = mid - 1;
        }
      }
      idx = lo;
    }

    this.cursor = idx;
    const matched = this.windows[idx];
    if (!matched) {
      return clampedFrame / this.fps;
    }
    const win = matched.window;
    if (clampedFrame < win.endFrame) {
      return (win.mediaStartFrame + (clampedFrame - win.startFrame)) / this.fps;
    }
    return (win.mediaStartFrame + win.durationFrames) / this.fps;
  }

  private isSecSegmentHit(
    idx: number,
    relTimeSec: number,
    inclusiveEnd: boolean
  ): boolean {
    const seg = this.sortedSegments[idx];
    if (!seg) return false;
    const end = seg.start + seg.duration;
    return inclusiveEnd
      ? relTimeSec >= seg.start && relTimeSec <= end
      : relTimeSec >= seg.start && relTimeSec < end;
  }

  private findNonOverlappingSecIndex(
    relTimeSec: number,
    inclusiveEnd: boolean,
    usePlaybackCursor: boolean
  ): number {
    const len = this.sortedSegments.length;
    const preferEarlier = (idx: number): number =>
      inclusiveEnd && idx > 0 && this.isSecSegmentHit(idx - 1, relTimeSec, true)
        ? idx - 1
        : idx;

    const setCursor = (pos: number) => {
      if (usePlaybackCursor) {
        this.playbackSecCursor = pos;
      } else {
        this.activeSecCursor = pos;
      }
    };

    const c = usePlaybackCursor ? this.playbackSecCursor : this.activeSecCursor;
    if (c >= 0 && c < len) {
      if (this.isSecSegmentHit(c, relTimeSec, inclusiveEnd)) {
        const matched = preferEarlier(c);
        setCursor(matched);
        return matched;
      }
      const cur = this.sortedSegments[c]!;
      const curEnd = cur.start + cur.duration;
      if (inclusiveEnd ? relTimeSec > curEnd : relTimeSec >= curEnd) {
        const next = this.sortedSegments[c + 1];
        if (!next || relTimeSec < next.start) {
          return -1;
        }
        if (this.isSecSegmentHit(c + 1, relTimeSec, inclusiveEnd)) {
          const matched = preferEarlier(c + 1);
          setCursor(matched);
          return matched;
        }
      } else if (
        c - 1 >= 0 &&
        this.isSecSegmentHit(c - 1, relTimeSec, inclusiveEnd)
      ) {
        const matched = preferEarlier(c - 1);
        setCursor(matched);
        return matched;
      }
    }

    const first = this.sortedSegments[0]!;
    if (relTimeSec < first.start) {
      setCursor(0);
      return -1;
    }

    let lo = 0;
    let hi = len - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (this.sortedSegments[mid]!.start <= relTimeSec) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }

    if (this.isSecSegmentHit(lo, relTimeSec, inclusiveEnd)) {
      const matched = preferEarlier(lo);
      setCursor(matched);
      return matched;
    }
    setCursor(lo);
    return -1;
  }

  /**
   * Resolves the active source media time (seconds) for continuous timeline seconds,
   * or null when relTimeSec is negative or in a timeline gap. Omitted mediaStart defaults to 0.
   */
  resolveActiveMediaTimeSec(relTimeSec: number): number | null {
    if (relTimeSec < 0 || !Number.isFinite(relTimeSec)) return null;
    if (!this.hasRawItems) return relTimeSec;

    const len = this.sortedSegments.length;
    if (len === 0) return null;

    let active: T | null = null;
    if (this.hasOverlappingSecWindows) {
      for (let i = 0; i < len; i++) {
        if (this.isSecSegmentHit(i, relTimeSec, false)) {
          active = this.sortedSegments[i]!;
          break;
        }
      }
    } else {
      const idx = this.findNonOverlappingSecIndex(relTimeSec, false, false);
      active = idx >= 0 ? (this.sortedSegments[idx] ?? null) : null;
    }

    if (!active) return null;
    const segMediaStart = resolveFiniteNumberOr(active.mediaStart, 0);
    return segMediaStart + (relTimeSec - active.start);
  }

  /**
   * Resolves source media time (seconds) for continuous playback scrubbers,
   * using inclusive bounds and falling back to the last segment in gaps. Omitted mediaStart defaults to seg.start.
   */
  resolvePlaybackMediaTimeSec(relTimeSec: number): number {
    const t = Math.max(0, relTimeSec);
    if (!this.hasRawItems) return t;

    const len = this.sortedSegments.length;
    let active: T | null = null;

    if (len > 0) {
      if (this.hasOverlappingSecWindows) {
        for (let i = 0; i < len; i++) {
          if (this.isSecSegmentHit(i, t, true)) {
            active = this.sortedSegments[i]!;
            break;
          }
        }
      } else {
        const idx = this.findNonOverlappingSecIndex(t, true, true);
        active = idx >= 0 ? (this.sortedSegments[idx] ?? null) : null;
      }
    }

    if (!active) {
      active = this.lastRawItem ?? this.sortedSegments[len - 1] ?? null;
    }
    if (!active) return t;

    const segMediaStart = resolveFiniteNumberOr(
      active.mediaStart,
      active.start
    );
    return segMediaStart + (t - active.start);
  }

  private mediaSegmentContains(
    seg: T | undefined,
    mediaTime: number,
    epsilon: number
  ): boolean {
    if (!seg) return false;
    const segMediaStart = resolveFiniteNumberOr(seg.mediaStart, 0);
    return (
      mediaTime >= segMediaStart - epsilon &&
      mediaTime <= segMediaStart + seg.duration + epsilon
    );
  }

  /**
   * Maps a source media timestamp (seconds) back onto relative timeline seconds (before Cover Slide offset),
   * or null when no video segment contains that media timestamp.
   */
  mapMediaTimeToTimelineSec(
    mediaTime: number,
    epsilon: number = CROP_TIME_EPSILON
  ): number | null {
    if (!Number.isFinite(mediaTime)) return null;
    const len = this.mediaSortedSegments.length;
    if (len === 0) return null;

    let matched: T | null = null;

    if (this.hasOverlappingMediaWindows || epsilon > CROP_TIME_EPSILON) {
      for (let i = 0; i < this.sortedSegments.length; i++) {
        const seg = this.sortedSegments[i]!;
        if (this.mediaSegmentContains(seg, mediaTime, epsilon)) {
          matched = seg;
          break;
        }
      }
    } else {
      const c = this.mediaSecCursor;
      if (c >= 0 && c < len) {
        const cur = this.mediaSortedSegments[c]!;
        if (this.mediaSegmentContains(cur, mediaTime, epsilon)) {
          matched = cur;
        } else {
          const curEnd =
            resolveFiniteNumberOr(cur.mediaStart, 0) + cur.duration;
          if (mediaTime > curEnd + epsilon) {
            const next = this.mediaSortedSegments[c + 1];
            if (next && this.mediaSegmentContains(next, mediaTime, epsilon)) {
              this.mediaSecCursor = c + 1;
              matched = next;
            } else if (
              !next ||
              mediaTime < resolveFiniteNumberOr(next.mediaStart, 0) - epsilon
            ) {
              return null;
            }
          } else if (
            c - 1 >= 0 &&
            this.mediaSegmentContains(
              this.mediaSortedSegments[c - 1],
              mediaTime,
              epsilon
            )
          ) {
            this.mediaSecCursor = c - 1;
            matched = this.mediaSortedSegments[c - 1] ?? null;
          }
        }
      }

      if (!matched) {
        const first = this.mediaSortedSegments[0]!;
        const firstStart = resolveFiniteNumberOr(first.mediaStart, 0);
        if (mediaTime < firstStart - epsilon) {
          this.mediaSecCursor = 0;
          return null;
        }

        let lo = 0;
        let hi = len - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >>> 1;
          const midStart = resolveFiniteNumberOr(
            this.mediaSortedSegments[mid]!.mediaStart,
            0
          );
          if (midStart - epsilon <= mediaTime) {
            lo = mid;
          } else {
            hi = mid - 1;
          }
        }

        this.mediaSecCursor = lo;
        const cand = this.mediaSortedSegments[lo];
        if (this.mediaSegmentContains(cand, mediaTime, epsilon)) {
          matched = cand ?? null;
        }
      }
    }

    if (!matched) return null;
    const segMediaStart = resolveFiniteNumberOr(matched.mediaStart, 0);
    const localOffset = Math.max(
      0,
      Math.min(matched.duration, mediaTime - segMediaStart)
    );
    return matched.start + localOffset;
  }
}

export function createTimelineSegmentIndex<
  T extends TimelineVideoSegmentBounds
>(items: readonly T[] | undefined, fps: number = 30): TimelineSegmentIndex<T> {
  return new TimelineSegmentIndex(items, fps);
}

interface SegmentCacheEntry {
  length: number;
  bounds: number[];
  byFps: Map<number, TimelineSegmentIndex>;
}

const segmentIndexCache = new WeakMap<
  readonly TimelineVideoSegmentBounds[],
  SegmentCacheEntry
>();
const emptySegmentIndexByFps = new Map<number, TimelineSegmentIndex>();

function encodeBound(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : Number.NaN;
}

function captureSegmentBounds(
  items: readonly TimelineVideoSegmentBounds[]
): number[] {
  const bounds = new Array<number>(items.length * 4);
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const base = i * 4;
    bounds[base] = encodeBound(item?.start);
    bounds[base + 1] = encodeBound(item?.duration);
    bounds[base + 2] = encodeBound(item?.mediaStart);
    bounds[base + 3] = encodeBound(item?.volume);
  }
  return bounds;
}

function boundMatches(expected: number | undefined, actual: unknown): boolean {
  if (expected === actual) return true;
  return (
    Number.isNaN(expected) &&
    (typeof actual !== 'number' || !Number.isFinite(actual))
  );
}

function segmentBoundsMatch(
  bounds: readonly number[],
  items: readonly TimelineVideoSegmentBounds[]
): boolean {
  const len = items.length;
  if (bounds.length !== len * 4) return false;
  for (let i = 0, base = 0; i < len; i++, base += 4) {
    const item = items[i];
    if (
      !item ||
      !boundMatches(bounds[base], item.start) ||
      !boundMatches(bounds[base + 1], item.duration) ||
      !boundMatches(bounds[base + 2], item.mediaStart) ||
      !boundMatches(bounds[base + 3], item.volume)
    ) {
      return false;
    }
  }
  return true;
}

export function getOrCreateTimelineSegmentIndex<
  T extends TimelineVideoSegmentBounds
>(items: readonly T[] | undefined, fps: number = 30): TimelineSegmentIndex<T> {
  const safeFps = fps > 0 ? fps : 30;
  if (!items || items.length === 0) {
    const cachedEmpty = emptySegmentIndexByFps.get(safeFps);
    if (cachedEmpty) {
      return cachedEmpty as TimelineSegmentIndex<T>;
    }
    const created = new TimelineSegmentIndex<TimelineVideoSegmentBounds>(
      [],
      safeFps
    );
    emptySegmentIndexByFps.set(safeFps, created);
    return created as TimelineSegmentIndex<T>;
  }

  let entry = segmentIndexCache.get(items);
  if (
    !entry ||
    entry.length !== items.length ||
    !segmentBoundsMatch(entry.bounds, items)
  ) {
    entry = {
      length: items.length,
      bounds: captureSegmentBounds(items),
      byFps: new Map()
    };
    segmentIndexCache.set(items, entry);
  }

  const existing = entry.byFps.get(safeFps);
  if (existing) {
    return existing as TimelineSegmentIndex<T>;
  }

  const created = new TimelineSegmentIndex<T>(items, safeFps);
  entry.byFps.set(safeFps, created as unknown as TimelineSegmentIndex);
  return created;
}

export function isMainVideoFrameCovered(
  mainVideoFrame: number,
  timelineVideoItems: readonly TimelineVideoSegmentBounds[] | undefined,
  fps: number
): boolean {
  return getOrCreateTimelineSegmentIndex(
    timelineVideoItems,
    fps
  ).isFrameCovered(mainVideoFrame);
}

export function resolveTimelineMediaTime(
  mainVideoFrame: number,
  timelineVideoItems: readonly TimelineVideoSegmentBounds[] | undefined,
  fps: number
): number {
  return getOrCreateTimelineSegmentIndex(
    timelineVideoItems,
    fps
  ).resolveMediaTime(mainVideoFrame);
}

/**
 * Sorted crop-map index with O(1) playback cursor and O(log N) binary search.
 */
export class CropMapIndex<T extends CropMapEntry = CropMapEntry> {
  readonly length: number;

  private readonly entries: readonly T[];
  private cursor = 0;
  private cachedSplitWindows: readonly CropSplitWindow[] | null = null;

  constructor(cropMap: readonly T[] | undefined) {
    if (!cropMap || cropMap.length === 0) {
      this.entries = [];
      this.length = 0;
      return;
    }

    const copy: T[] = [];
    let sorted = true;
    let prevTime = -Infinity;

    for (let i = 0; i < cropMap.length; i++) {
      const entry = cropMap[i];
      if (!entry) continue;
      copy.push(entry);
      if (entry.time < prevTime) {
        sorted = false;
      }
      prevTime = entry.time;
    }

    if (!sorted) {
      copy.sort((a, b) => a.time - b.time);
    }

    this.entries = copy;
    this.length = copy.length;
  }

  private isUpperBoundHit(idx: number, limit: number, n: number): boolean {
    const curr = this.entries[idx];
    if (!curr || curr.time > limit) return false;
    if (idx === n - 1) return true;
    const next = this.entries[idx + 1];
    return !next || next.time > limit;
  }

  findPrevIndex(targetTime: number): number {
    const n = this.length;
    if (n === 0) {
      return -1;
    }

    const limit = targetTime + CROP_TIME_EPSILON;
    const first = this.entries[0];
    if (!first || first.time > limit) {
      this.cursor = 0;
      return 0;
    }

    const c = this.cursor;
    if (c >= 0 && c < n) {
      if (this.isUpperBoundHit(c, limit, n)) {
        return c;
      }
      if (c + 1 < n && this.isUpperBoundHit(c + 1, limit, n)) {
        this.cursor = c + 1;
        return c + 1;
      }
      if (c - 1 >= 0 && this.isUpperBoundHit(c - 1, limit, n)) {
        this.cursor = c - 1;
        return c - 1;
      }
    }

    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      const entry = this.entries[mid];
      if (entry && entry.time <= limit) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }

    this.cursor = lo;
    return lo;
  }

  getAtIndex(idx: number): T | undefined {
    return this.entries[idx];
  }

  getEntryAt(mediaTime: number): T | null {
    const idx = this.findPrevIndex(mediaTime);
    if (idx < 0) {
      return null;
    }
    return this.entries[idx] ?? null;
  }

  isSplitAt(mediaTime: number): boolean {
    return this.getEntryAt(mediaTime)?.mode === 'split';
  }

  getSplitWindows(): readonly CropSplitWindow[] {
    if (this.cachedSplitWindows !== null) {
      return this.cachedSplitWindows;
    }

    const splitWindows: CropSplitWindow[] = [];
    let i = 0;
    while (i < this.length) {
      const entry = this.entries[i];
      if (entry && entry.mode === 'split') {
        const winStart = entry.time;
        let j = i + 1;
        while (j < this.length && this.entries[j]?.mode === 'split') {
          j++;
        }
        const nextEntry = j < this.length ? this.entries[j] : undefined;
        const winEnd = nextEntry ? nextEntry.time : Number.POSITIVE_INFINITY;
        splitWindows.push({ start: winStart, end: winEnd });
        i = j;
      } else {
        i++;
      }
    }

    this.cachedSplitWindows = splitWindows;
    return splitWindows;
  }
}

export function createCropMapIndex<T extends CropMapEntry>(
  cropMap: readonly T[] | undefined
): CropMapIndex<T> {
  return new CropMapIndex(cropMap);
}

const cropMapIndexCache = new WeakMap<
  object,
  { length: number; index: CropMapIndex<CropMapEntry> }
>();
const EMPTY_CROP_MAP_INDEX = new CropMapIndex<CropMapEntry>([]);

export function getOrCreateCropMapIndex<T extends CropMapEntry>(
  cropMap: readonly T[] | undefined
): CropMapIndex<T> {
  if (!cropMap || cropMap.length === 0) {
    return EMPTY_CROP_MAP_INDEX as CropMapIndex<T>;
  }

  const cached = cropMapIndexCache.get(cropMap);
  if (cached && cached.length === cropMap.length) {
    return cached.index as CropMapIndex<T>;
  }

  const created = new CropMapIndex<T>(cropMap);
  cropMapIndexCache.set(cropMap, {
    length: cropMap.length,
    index: created as unknown as CropMapIndex<CropMapEntry>
  });
  return created;
}

interface FramingPrecomputedConstants {
  readonly rawSourceW: number;
  readonly isLandscape: boolean;
  readonly videoDisplayW: number;
  readonly CONTAINER_W: number;
  readonly fallbackX: number;
  readonly manualTop: number | undefined;
  readonly manualBottom: number | undefined;
  readonly cutThreshold: number;
  readonly maxOffset: number;
  readonly singleScale: number;
  readonly curTranslateY: number;
  readonly curScaleTop: number;
  readonly topDisplayW: number;
  readonly topMaxOffset: number;
  readonly topNudgeX: number;
  readonly curTopTranslateY: number;
  readonly curScaleBottom: number;
  readonly bottomDisplayW: number;
  readonly bottomMaxOffset: number;
  readonly bottomNudgeX: number;
  readonly curBottomTranslateY: number;
}

function isPositiveFinite(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function resolveCompositorViewport(
  params: ViewportFramingParams
): CompositorViewport {
  const videoLayout: VideoLayoutMode =
    params.videoLayout ?? (params.isLandscape ? 'landscape' : 'vertical');
  const isLandscape = videoLayout === 'landscape';
  const gamingSplitRatio = clampGamingSplitRatio(params.gamingSplitRatio);
  const facecamPosition = normalizeFacecamPosition(params.facecamPosition);
  const facecamMode = normalizeFacecamMode(params.facecamMode);
  const gameplayMode = normalizeGameplayMode(params.gameplayMode);
  const gameplayPanX = clampGameplayPanX(params.gameplayPanX);
  const facecamVerticalY = normalizeGamingVerticalY(params.facecamVerticalY);
  const gameplayVerticalY = normalizeGamingVerticalY(params.gameplayVerticalY);
  const facecamBox = normalizeFacecamBox(params.facecamBox);
  const containerWidth = params.CONTAINER_W ?? 1080;
  const containerHeight = params.CONTAINER_H ?? 1920;
  const panelHeight = params.PANEL_H ?? containerHeight / 2;
  const validSourceW = isPositiveFinite(params.rawSourceW)
    ? params.rawSourceW
    : isPositiveFinite(params.sourceWidth)
      ? params.sourceWidth
      : undefined;
  const validSourceH = isPositiveFinite(params.sourceHeight)
    ? params.sourceHeight
    : undefined;
  const sourceWidth = validSourceW ?? (isLandscape ? 1080 : 1920);
  const sourceHeight =
    validSourceH ?? (validSourceW ? Math.round((validSourceW * 9) / 16) : 1080);
  const videoAspect =
    validSourceW && validSourceH ? validSourceW / validSourceH : 16 / 9;
  const videoDisplayWidth =
    params.videoDisplayW ??
    (isLandscape ? containerWidth : containerHeight * videoAspect);
  const videoDisplayHeight =
    params.videoDisplayH ??
    (isLandscape ? containerWidth / videoAspect : containerHeight);

  return {
    videoLayout,
    isLandscape,
    gamingSplitRatio,
    facecamPosition,
    facecamMode,
    gameplayMode,
    gameplayPanX,
    facecamVerticalY,
    gameplayVerticalY,
    facecamBox,
    containerWidth,
    containerHeight,
    panelHeight,
    videoDisplayWidth,
    videoDisplayHeight,
    sourceWidth,
    sourceHeight
  };
}

function clampSplitOffsetPercent(offset: number): number {
  const numeric = Number.isFinite(offset) ? offset : 0;
  return Math.max(-50, Math.min(50, numeric));
}

function computeSplitTranslateY(extraH: number, offsetY: number): number {
  if (extraH <= 0) return 0;
  const clampedOffset = clampSplitOffsetPercent(offsetY);
  const base = -extraH * 0.25;
  const raw =
    clampedOffset >= 0
      ? base * (1 - clampedOffset / 50)
      : base - (-clampedOffset / 50) * (extraH + base);
  const bounded = Math.max(-extraH, Math.min(0, raw));
  return bounded === 0 ? 0 : bounded;
}

function buildFramingConstants(
  params: ViewportFramingParams,
  viewport: CompositorViewport
): FramingPrecomputedConstants {
  const {
    cropX,
    cropPercentXTop,
    cropPercentXBottom,
    splitZoomTop = 1.0,
    splitZoomBottom = 1.0,
    splitOffsetXTop = 0,
    splitOffsetYTop = 0,
    splitOffsetXBottom = 0,
    splitOffsetYBottom = 0
  } = params;
  const {
    isLandscape,
    containerWidth: CONTAINER_W,
    containerHeight: CONTAINER_H,
    panelHeight: PANEL_H,
    videoDisplayWidth: videoDisplayW,
    videoDisplayHeight: videoDisplayH,
    sourceWidth: rawSourceW
  } = viewport;

  const fallbackX = cropX ?? rawSourceW / 2;
  const manualTop =
    cropPercentXTop !== undefined
      ? (cropPercentXTop / 100) * rawSourceW
      : undefined;
  const manualBottom =
    cropPercentXBottom !== undefined
      ? (cropPercentXBottom / 100) * rawSourceW
      : undefined;

  const maxOffset = Math.max(0, videoDisplayW - CONTAINER_W);
  const singleScale = videoDisplayW / rawSourceW;
  const curTranslateY = isLandscape ? (CONTAINER_H - videoDisplayH) / 2 : 0;

  const effectiveZoomTop = Math.max(1.0, Math.min(2.5, splitZoomTop || 1.0));
  const curScaleTop = 0.5 * effectiveZoomTop;
  const topDisplayW = videoDisplayW * curScaleTop;
  const topDisplayH = videoDisplayH * curScaleTop;
  const topMaxOffset = Math.max(0, topDisplayW - CONTAINER_W);
  const topExtraH = Math.max(0, topDisplayH - PANEL_H);
  const topNudgeX =
    (clampSplitOffsetPercent(splitOffsetXTop || 0) / 100) *
    (CONTAINER_W * 0.35);
  const curTopTranslateY = computeSplitTranslateY(topExtraH, splitOffsetYTop);

  const effectiveZoomBottom = Math.max(
    1.0,
    Math.min(2.5, splitZoomBottom || 1.0)
  );
  const curScaleBottom = 0.5 * effectiveZoomBottom;
  const bottomDisplayW = videoDisplayW * curScaleBottom;
  const bottomDisplayH = videoDisplayH * curScaleBottom;
  const bottomMaxOffset = Math.max(0, bottomDisplayW - CONTAINER_W);
  const bottomExtraH = Math.max(0, bottomDisplayH - PANEL_H);
  const bottomNudgeX =
    (clampSplitOffsetPercent(splitOffsetXBottom || 0) / 100) *
    (CONTAINER_W * 0.35);
  const curBottomTranslateY = computeSplitTranslateY(
    bottomExtraH,
    splitOffsetYBottom
  );

  return {
    rawSourceW,
    isLandscape,
    videoDisplayW,
    CONTAINER_W,
    fallbackX,
    manualTop,
    manualBottom,
    cutThreshold: rawSourceW * 0.15,
    maxOffset,
    singleScale,
    curTranslateY,
    curScaleTop,
    topDisplayW,
    topMaxOffset,
    topNudgeX,
    curTopTranslateY,
    curScaleBottom,
    bottomDisplayW,
    bottomMaxOffset,
    bottomNudgeX,
    curBottomTranslateY
  };
}

function finalizeFramingResult(
  mode: 'single' | 'split',
  x: number,
  top_x: number,
  bottom_x: number,
  c: FramingPrecomputedConstants
): ViewportFramingResult {
  const isSplitActive = !c.isLandscape && mode === 'split';

  const targetTranslateX = c.isLandscape
    ? 0
    : c.CONTAINER_W / 2 - x * c.singleScale;
  const curTranslateX = c.isLandscape
    ? 0
    : Math.max(-c.maxOffset, Math.min(0, targetTranslateX));

  const targetTopTranslateX =
    c.CONTAINER_W / 2 - (top_x / c.rawSourceW) * c.topDisplayW + c.topNudgeX;
  const curTopTranslateX = Math.max(
    -c.topMaxOffset,
    Math.min(0, targetTopTranslateX)
  );

  const targetBottomTranslateX =
    c.CONTAINER_W / 2 -
    (bottom_x / c.rawSourceW) * c.bottomDisplayW +
    c.bottomNudgeX;
  const curBottomTranslateX = Math.max(
    -c.bottomMaxOffset,
    Math.min(0, targetBottomTranslateX)
  );

  return {
    mode,
    x,
    top_x,
    bottom_x,
    isSplitActive,
    curTranslateX,
    curTranslateY: c.curTranslateY,
    curTopTranslateX,
    curTopTranslateY: c.curTopTranslateY,
    curBottomTranslateX,
    curBottomTranslateY: c.curBottomTranslateY,
    curScaleTop: c.curScaleTop,
    curScaleBottom: c.curScaleBottom
  };
}

function resolveFramingWithIndex(
  targetTime: number,
  cropIndex: CropMapIndex,
  c: FramingPrecomputedConstants
): ViewportFramingResult {
  let mode: 'single' | 'split' = 'single';
  let x = c.fallbackX;
  let top_x = c.manualTop ?? c.fallbackX;
  let bottom_x = c.manualBottom ?? c.fallbackX;

  if (!c.isLandscape && cropIndex.length > 0) {
    const prevIdx = cropIndex.findPrevIndex(targetTime);
    const prevEntry = prevIdx >= 0 ? cropIndex.getAtIndex(prevIdx) : undefined;
    const nextEntry =
      prevIdx >= 0 && prevIdx < cropIndex.length - 1
        ? cropIndex.getAtIndex(prevIdx + 1)
        : undefined;

    if (prevEntry) {
      mode = prevEntry.mode || 'single';
      x = prevEntry.x;
      top_x = prevEntry.top_x ?? prevEntry.x;
      bottom_x = prevEntry.bottom_x ?? prevEntry.x;

      if (nextEntry && prevEntry.time !== nextEntry.time) {
        if ((prevEntry.mode || 'single') === (nextEntry.mode || 'single')) {
          const duration = nextEntry.time - prevEntry.time;
          const progress = Math.max(
            0,
            Math.min(1, (targetTime - prevEntry.time) / duration)
          );
          const smoothT = progress * progress * (3 - 2 * progress);

          if (mode === 'split') {
            const prevTop = prevEntry.top_x ?? prevEntry.x;
            const nextTop = nextEntry.top_x ?? nextEntry.x;
            const prevBot = prevEntry.bottom_x ?? prevEntry.x;
            const nextBot = nextEntry.bottom_x ?? nextEntry.x;

            top_x =
              Math.abs(nextTop - prevTop) > c.cutThreshold
                ? prevTop
                : prevTop + (nextTop - prevTop) * smoothT;
            bottom_x =
              Math.abs(nextBot - prevBot) > c.cutThreshold
                ? prevBot
                : prevBot + (nextBot - prevBot) * smoothT;
          } else {
            const delta = Math.abs(nextEntry.x - prevEntry.x);
            x =
              delta > c.cutThreshold
                ? prevEntry.x
                : prevEntry.x + (nextEntry.x - prevEntry.x) * smoothT;
            top_x = x;
            bottom_x = x;
          }
        }
      }
    }

    if (c.manualTop !== undefined) top_x = c.manualTop;
    if (c.manualBottom !== undefined) bottom_x = c.manualBottom;
  }

  return finalizeFramingResult(mode, x, top_x, bottom_x, c);
}

/**
 * Pre-indexed framing calculator that precomputes static viewport math once per edit
 * and resolves per-frame framing with O(1) cursor / O(log N) cropMap lookup.
 */
export class TimelineFramingIndex {
  readonly hasCropMap: boolean;
  readonly viewport: CompositorViewport;

  private readonly cropIndex: CropMapIndex;
  private readonly constants: FramingPrecomputedConstants;
  private readonly staticResult: ViewportFramingResult;

  constructor(params: ViewportFramingParams) {
    this.cropIndex =
      params.cropMapIndex ?? getOrCreateCropMapIndex(params.cropMap);
    this.hasCropMap = this.cropIndex.length > 0;
    this.viewport = resolveCompositorViewport(params);
    this.constants = buildFramingConstants(params, this.viewport);
    this.staticResult = finalizeFramingResult(
      'single',
      this.constants.fallbackX,
      this.constants.manualTop ?? this.constants.fallbackX,
      this.constants.manualBottom ?? this.constants.fallbackX,
      this.constants
    );
  }

  isSplitAt(targetTime: number): boolean {
    if (this.viewport.videoLayout !== 'vertical' || !this.hasCropMap) {
      return false;
    }
    return this.cropIndex.isSplitAt(targetTime);
  }

  getSubtitleSeamRatio(targetTime: number): number | null {
    if (this.viewport.videoLayout === 'gaming_split') {
      if (this.viewport.gameplayMode === 'fit') {
        return computeGamingFitVerticalMetrics(
          this.viewport.sourceWidth,
          this.viewport.sourceHeight,
          this.viewport
        ).subtitleSeamRatio;
      }
      return this.viewport.facecamPosition === 'bottom'
        ? Math.round((1 - this.viewport.gamingSplitRatio) * 100) / 100
        : this.viewport.gamingSplitRatio;
    }
    if (this.isSplitAt(targetTime)) {
      return 0.5;
    }
    return null;
  }

  computeFraming(targetTime: number): ViewportFramingResult {
    if (this.viewport.videoLayout !== 'vertical' || !this.hasCropMap) {
      return this.staticResult;
    }
    return resolveFramingWithIndex(targetTime, this.cropIndex, this.constants);
  }
}

export function createTimelineFramingIndex(
  params: ViewportFramingParams
): TimelineFramingIndex {
  return new TimelineFramingIndex(params);
}

export function computeViewportFraming(
  targetTime: number,
  params: ViewportFramingParams
): ViewportFramingResult {
  const viewport = resolveCompositorViewport(params);
  const constants = buildFramingConstants(params, viewport);
  const cropIndex =
    params.cropMapIndex ?? getOrCreateCropMapIndex(params.cropMap);
  return resolveFramingWithIndex(targetTime, cropIndex, constants);
}

function buildFallbackSplitWords(chunk: SubtitleWord): SubtitleWord[] {
  const splitWords = chunk.word.split(/\s+/);
  const chunkDuration = chunk.end - chunk.start;
  const wordDur = chunkDuration / splitWords.length;
  return splitWords.map((w, i) => ({
    word: w,
    start: chunk.start + i * wordDur,
    end: chunk.start + (i + 1) * wordDur
  }));
}

function isWordInChunk(word: SubtitleWord, chunk: SubtitleWord): boolean {
  if (
    word.start < chunk.start - WORD_TIMING_EPSILON ||
    word.end > chunk.end + WORD_TIMING_EPSILON
  ) {
    return false;
  }
  if (word.end > word.start) {
    const mid = (word.start + word.end) * 0.5;
    return mid > chunk.start && mid < chunk.end;
  }
  if (chunk.end > chunk.start) {
    return word.start >= chunk.start && word.start < chunk.end;
  }
  return Math.abs(word.start - chunk.start) <= 1e-3;
}

/**
 * Pre-indexed subtitle chunk and word-timing store with O(1) cursor and O(log N) lookup.
 */
export class SubtitleChunkIndex {
  readonly length: number;
  readonly firstChunk: SubtitleWord | undefined;

  private readonly entries: readonly IndexedSubtitleChunk[];
  private readonly prefixMaxEnd: readonly number[];
  private readonly isSortedByStart: boolean;
  private cursor = 0;

  constructor(
    chunks: readonly SubtitleWord[] | undefined,
    wordTimings?: readonly SubtitleWord[]
  ) {
    if (!chunks || chunks.length === 0) {
      this.entries = [];
      this.prefixMaxEnd = [];
      this.length = 0;
      this.firstChunk = undefined;
      this.isSortedByStart = true;
      return;
    }

    this.length = chunks.length;
    this.firstChunk = chunks[0];

    let chunksSorted = true;
    let prevChunkStart = -Infinity;
    const prefixMaxEnd = new Array<number>(chunks.length);
    let maxEnd = -Infinity;

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i]!;
      if (chunk.start < prevChunkStart) {
        chunksSorted = false;
      }
      prevChunkStart = chunk.start;
      maxEnd = Math.max(maxEnd, chunk.end);
      prefixMaxEnd[i] = maxEnd;
    }

    this.isSortedByStart = chunksSorted;
    this.prefixMaxEnd = prefixMaxEnd;

    let wordTimingsSorted = true;
    if (wordTimings && wordTimings.length > 0) {
      let prevWordStart = -Infinity;
      for (let i = 0; i < wordTimings.length; i++) {
        const w = wordTimings[i]!;
        if (w.start < prevWordStart || w.start > w.end) {
          wordTimingsSorted = false;
          break;
        }
        prevWordStart = w.start;
      }
    }

    const entries = new Array<IndexedSubtitleChunk>(chunks.length);
    if (
      chunksSorted &&
      wordTimings &&
      wordTimings.length > 0 &&
      wordTimingsSorted
    ) {
      let wStart = 0;
      const wLen = wordTimings.length;

      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i]!;
        const minStart = chunk.start - WORD_TIMING_EPSILON;
        const maxBound = chunk.end + WORD_TIMING_EPSILON;

        while (wStart < wLen && wordTimings[wStart]!.start < minStart) {
          wStart++;
        }

        const matched: SubtitleWord[] = [];
        for (let j = wStart; j < wLen; j++) {
          const w = wordTimings[j]!;
          if (w.start > maxBound) {
            break;
          }
          if (w.end <= maxBound && isWordInChunk(w, chunk)) {
            matched.push(w);
          }
        }

        entries[i] = {
          chunk,
          words: matched.length > 0 ? matched : buildFallbackSplitWords(chunk)
        };
      }
    } else {
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i]!;
        const matched =
          wordTimings && wordTimings.length > 0
            ? wordTimings.filter(w => isWordInChunk(w, chunk))
            : [];
        entries[i] = {
          chunk,
          words: matched.length > 0 ? matched : buildFallbackSplitWords(chunk)
        };
      }
    }

    this.entries = entries;
  }

  private isFirstActiveMatch(idx: number, currentTime: number): boolean {
    const entry = this.entries[idx];
    if (!entry) return false;
    if (currentTime < entry.chunk.start || currentTime > entry.chunk.end) {
      return false;
    }
    if (idx === 0) return true;
    const prevMaxEnd = this.prefixMaxEnd[idx - 1];
    return prevMaxEnd !== undefined && prevMaxEnd < currentTime;
  }

  findActiveChunk(currentTime: number): IndexedSubtitleChunk | null {
    const n = this.entries.length;
    if (n === 0) {
      return null;
    }

    if (!this.isSortedByStart) {
      for (let i = 0; i < n; i++) {
        const entry = this.entries[i]!;
        if (
          currentTime >= entry.chunk.start &&
          currentTime <= entry.chunk.end
        ) {
          this.cursor = i;
          return entry;
        }
      }
      return null;
    }

    const c = this.cursor;
    if (c >= 0 && c < n) {
      if (this.isFirstActiveMatch(c, currentTime)) {
        return this.entries[c] ?? null;
      }
      if (c + 1 < n && this.isFirstActiveMatch(c + 1, currentTime)) {
        this.cursor = c + 1;
        return this.entries[c + 1] ?? null;
      }
      if (c - 1 >= 0 && this.isFirstActiveMatch(c - 1, currentTime)) {
        this.cursor = c - 1;
        return this.entries[c - 1] ?? null;
      }
    }

    const lastMaxEnd = this.prefixMaxEnd[n - 1];
    if (lastMaxEnd === undefined || lastMaxEnd < currentTime) {
      return null;
    }

    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const midMax = this.prefixMaxEnd[mid];
      if (midMax !== undefined && midMax >= currentTime) {
        hi = mid;
      } else {
        lo = mid + 1;
      }
    }

    const candidate = this.entries[lo];
    if (!candidate) {
      return null;
    }
    if (
      currentTime >= candidate.chunk.start &&
      currentTime <= candidate.chunk.end
    ) {
      this.cursor = lo;
      return candidate;
    }
    return null;
  }
}

export function createSubtitleChunkIndex(
  chunks: readonly SubtitleWord[] | undefined,
  wordTimings?: readonly SubtitleWord[]
): SubtitleChunkIndex {
  return new SubtitleChunkIndex(chunks, wordTimings);
}

export const CENSORED_MERGE_TOLERANCE_SEC = 0.005;
export const CENSORED_FADE_SEC = 0.015;

export interface CensoredAudioSegment {
  start: number;
  duration: number;
}

export interface CensoredBleepWindow {
  readonly start: number;
  readonly duration: number;
  readonly end: number;
  readonly startFrame: number;
  readonly durationFrames: number;
}

export interface TimelineTextLayerBounds {
  id?: string | number;
  start: number;
  duration: number;
}

export interface IndexedTimelineTextLayer<
  T extends TimelineTextLayerBounds = TimelineTextLayerBounds
> {
  readonly key: string;
  readonly item: T;
  readonly startFrame: number;
  readonly durationFrames: number;
  readonly zIndex: number;
}

/**
 * Normalize, clamp negative starts to 0, sort, and merge overlapping or contiguous
 * censored segments within 5ms to prevent double-bleep phasing across preview and headless render.
 */
export function mergeCensoredSegments(
  segments: ReadonlyArray<CensoredAudioSegment> | undefined
): CensoredAudioSegment[] {
  if (!segments || segments.length === 0) {
    return [];
  }

  const valid: CensoredAudioSegment[] = [];
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (!hasFinitePositiveDuration(s)) {
      continue;
    }
    const clampedStart = Math.max(0, s.start);
    const clampedDuration = s.start < 0 ? s.duration + s.start : s.duration;
    const start = Math.round(clampedStart * 1000) / 1000;
    const duration = Math.round(clampedDuration * 1000) / 1000;
    if (duration > 0) {
      valid.push({ start, duration });
    }
  }

  if (valid.length === 0) {
    return [];
  }

  valid.sort((a, b) => a.start - b.start);

  const first = valid[0];
  if (!first) {
    return [];
  }

  const merged: CensoredAudioSegment[] = [{ ...first }];
  for (let i = 1; i < valid.length; i++) {
    const current = merged[merged.length - 1];
    const next = valid[i];
    if (!current || !next) {
      continue;
    }
    const currentEnd =
      Math.round((current.start + current.duration) * 1000) / 1000;
    if (next.start <= currentEnd + CENSORED_MERGE_TOLERANCE_SEC) {
      const nextEnd = Math.round((next.start + next.duration) * 1000) / 1000;
      const newEnd = Math.max(currentEnd, nextEnd);
      current.duration = Math.round((newEnd - current.start) * 1000) / 1000;
    } else {
      merged.push({ ...next });
    }
  }

  return merged;
}

/**
 * Pre-indexed frame-locked censorship store aligning MainVideo-relative bleep windows
 * and per-segment volume ducking curves across Cover Slides and jump-cut video segments.
 */
export class CensoredAudioIndex {
  readonly fps: number;
  readonly segments: readonly CensoredAudioSegment[];
  readonly bleepWindows: readonly CensoredBleepWindow[];
  readonly isEmpty: boolean;

  private cursor = 0;

  constructor(
    segments: ReadonlyArray<CensoredAudioSegment> | undefined,
    fps: number
  ) {
    this.fps = Number.isFinite(fps) && fps > 0 ? fps : 30;
    const merged = mergeCensoredSegments(segments);
    this.segments = merged;
    this.isEmpty = merged.length === 0;
    this.bleepWindows = merged.map(seg => {
      const end = Math.round((seg.start + seg.duration) * 1000) / 1000;
      const startFrame = Math.max(0, Math.round(seg.start * this.fps));
      const endFrame = Math.round(end * this.fps);
      return {
        start: seg.start,
        duration: seg.duration,
        end,
        startFrame,
        durationFrames: Math.max(1, endFrame - startFrame)
      };
    });
  }

  private windowContainsTime(idx: number, timeSec: number): boolean {
    const win = this.bleepWindows[idx];
    return Boolean(win && timeSec >= win.start && timeSec <= win.end);
  }

  private findSegmentAtTime(timeSec: number): CensoredBleepWindow | null {
    const n = this.bleepWindows.length;
    if (n === 0 || !Number.isFinite(timeSec)) {
      return null;
    }

    const c = this.cursor;
    if (c >= 0 && c < n) {
      if (this.windowContainsTime(c, timeSec)) {
        return this.bleepWindows[c] ?? null;
      }
      if (c + 1 < n && this.windowContainsTime(c + 1, timeSec)) {
        this.cursor = c + 1;
        return this.bleepWindows[c + 1] ?? null;
      }
      if (c - 1 >= 0 && this.windowContainsTime(c - 1, timeSec)) {
        this.cursor = c - 1;
        return this.bleepWindows[c - 1] ?? null;
      }
    }

    const first = this.bleepWindows[0];
    if (!first || timeSec < first.start) {
      return null;
    }

    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      const entry = this.bleepWindows[mid];
      if (entry && entry.start <= timeSec) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }

    const candidate = this.bleepWindows[lo];
    if (candidate && timeSec <= candidate.end) {
      this.cursor = lo;
      return candidate;
    }
    return null;
  }

  resolveVolumeAtTime(timeSec: number, baseVolume: number): number {
    const seg = this.findSegmentAtTime(timeSec);
    if (!seg) {
      return baseVolume;
    }
    const fadeSec = Math.min(CENSORED_FADE_SEC, seg.duration / 2);
    if (fadeSec <= 0) {
      return 0;
    }
    if (timeSec < seg.start + fadeSec) {
      return baseVolume * (1 - (timeSec - seg.start) / fadeSec);
    }
    if (timeSec > seg.end - fadeSec) {
      return baseVolume * ((timeSec - (seg.end - fadeSec)) / fadeSec);
    }
    return 0;
  }

  createSegmentVolume(
    baseVolume: number,
    segmentStartFrame: number = 0
  ): number | ((localFrame: number) => number) {
    if (this.isEmpty) {
      return baseVolume;
    }
    const offsetFrames = Number.isFinite(segmentStartFrame)
      ? segmentStartFrame
      : 0;
    return (localFrame: number) => {
      const safeLocal = Number.isFinite(localFrame) ? localFrame : 0;
      const mainVideoFrame = Math.max(0, offsetFrames + safeLocal);
      return this.resolveVolumeAtTime(mainVideoFrame / this.fps, baseVolume);
    };
  }
}

export function createCensoredAudioIndex(
  segments: ReadonlyArray<CensoredAudioSegment> | undefined,
  fps: number
): CensoredAudioIndex {
  return new CensoredAudioIndex(segments, fps);
}

/**
 * Normalize a rectangular crop region to safe fractional image coordinates in [0, 1].
 */
export function normalizeImageCropRect(
  crop?: Partial<ImageCropRect> | null
): ImageCropRect {
  if (!crop) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }
  const rawX = Number(crop.x);
  const rawY = Number(crop.y);
  const rawW = Number(crop.width);
  const rawH = Number(crop.height);
  if (
    !Number.isFinite(rawX) ||
    !Number.isFinite(rawY) ||
    !Number.isFinite(rawW) ||
    !Number.isFinite(rawH) ||
    rawW <= 0 ||
    rawH <= 0
  ) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }
  const x = Math.round(Math.max(0, Math.min(0.99, rawX)) * 10000) / 10000;
  const y = Math.round(Math.max(0, Math.min(0.99, rawY)) * 10000) / 10000;
  const width =
    Math.round(Math.max(0.01, Math.min(1 - x, rawW)) * 10000) / 10000;
  const height =
    Math.round(Math.max(0.01, Math.min(1 - y, rawH)) * 10000) / 10000;
  return { x, y, width, height };
}

/**
 * Convert a normalized crop rect into percentage offset/size styles for an <img> inside overflow:hidden.
 */
export function computeCroppedImageStyles(
  crop?: Partial<ImageCropRect> | null
): { left: string; top: string; width: string; height: string } {
  const c = normalizeImageCropRect(crop);
  return {
    left: `${(-c.x / c.width) * 100}%`,
    top: `${(-c.y / c.height) * 100}%`,
    width: `${(1 / c.width) * 100}%`,
    height: `${(1 / c.height) * 100}%`
  };
}

function indexTimelineOverlayLayers<T extends TimelineTextLayerBounds>(
  items: readonly T[] | undefined,
  fps: number,
  fallbackPrefix: string,
  baseZIndex: number
): IndexedTimelineTextLayer<T>[] {
  if (!items || items.length === 0) {
    return [];
  }
  const safeFps = Number.isFinite(fps) && fps > 0 ? fps : 30;
  const layers: IndexedTimelineTextLayer<T>[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (!item || !hasFinitePositiveDuration(item)) {
      continue;
    }
    const startFrame = Math.max(0, Math.round(item.start * safeFps));
    const endFrame = Math.round((item.start + item.duration) * safeFps);
    const durationFrames = endFrame - startFrame;
    if (!Number.isFinite(durationFrames) || durationFrames <= 0) {
      continue;
    }
    const rawId =
      item.id !== undefined && item.id !== null ? String(item.id) : '';
    const key = rawId.length > 0 ? rawId : `${fallbackPrefix}-${i}`;
    layers.push({
      key,
      item,
      startFrame,
      durationFrames,
      zIndex: baseZIndex + i
    });
  }
  return layers;
}

/**
 * Convert timeline text items into MainVideo-relative Sequence frame windows,
 * skipping invalid/zero-frame entries that would throw in Remotion's <Sequence>.
 */
export function indexTimelineTextLayers<T extends TimelineTextLayerBounds>(
  items: readonly T[] | undefined,
  fps: number
): IndexedTimelineTextLayer<T>[] {
  return indexTimelineOverlayLayers(items, fps, 'text', 21);
}

/**
 * Convert timeline image items into MainVideo-relative Sequence frame windows
 * with stacking order starting at 1 inside the dedicated image overlay band.
 */
export function indexTimelineImageLayers<T extends TimelineTextLayerBounds>(
  items: readonly T[] | undefined,
  fps: number
): IndexedTimelineTextLayer<T>[] {
  return indexTimelineOverlayLayers(items, fps, 'image', 1);
}
