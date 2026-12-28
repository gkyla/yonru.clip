// useFacecamRegionMode.ts - Orchestrates on-canvas flexible Facecam Region editing,
// aspect ratio presets, source-level inheritance vs per-clip overrides, flush corner snaps, and auto-exit lifecycle.
import { computed, watch } from 'vue';
import {
  DEFAULT_FACECAM_BOX,
  DEFAULT_FACECAM_MODE,
  GAMING_SPLIT_RATIO_DEFAULT,
  clampGamingSplitRatio
} from '@yonru/remotion';
import type {
  FacecamAspectPreset,
  FacecamBox,
  FacecamCornerPreset,
  FacecamDragMode,
  FacecamEdgeHandle,
  FacecamHandleResizeParams,
  FacecamMode,
  FacecamPaneCropGuide,
  FacecamSaveScope,
  SplitFramingHudPosition,
  TimelineTrackItem,
  VideoLayoutMode
} from '../types/clipper';
import { resolveApiBase } from '../utils/apiBase';
import {
  loadSourceFacecamBox,
  redetectSourceFacecamBox,
  saveSourceFacecamBox,
  type HttpFetcher
} from '../utils/clipSessionClient';

export type { FacecamPaneCropGuide };

export const FACECAM_MIN_WIDTH = 0.08;
export const FACECAM_MAX_WIDTH = 0.75;
export const FACECAM_MIN_HEIGHT = 0.08;
export const FACECAM_MAX_HEIGHT = 0.85;
export const FACECAM_DEFAULT_WIDTH = 0.25;
export const FACECAM_CORNER_MARGIN_X = 0;
export const FACECAM_CORNER_MARGIN_Y = 0;
export const FACECAM_TARGET_ASPECT = 16 / 9;
const FACECAM_MATCH_EPSILON = 0.005;

function roundCoord(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function resolveSafeSourceSize(
  sourceWidth?: number,
  sourceHeight?: number
): { width: number; height: number } {
  const width =
    typeof sourceWidth === 'number' &&
    Number.isFinite(sourceWidth) &&
    sourceWidth > 0
      ? sourceWidth
      : 1920;
  const height =
    typeof sourceHeight === 'number' &&
    Number.isFinite(sourceHeight) &&
    sourceHeight > 0
      ? sourceHeight
      : 1080;
  return { width, height };
}

export function computeGamingTopPaneAspect(
  gamingSplitRatio = GAMING_SPLIT_RATIO_DEFAULT,
  canvasWidth = 1080,
  canvasHeight = 1920
): number {
  const ratio = clampGamingSplitRatio(gamingSplitRatio);
  const topPaneH = Math.max(1, Math.round(canvasHeight * ratio));
  return canvasWidth / topPaneH;
}

export function resolveFacecamPresetPixelAspect(
  preset: FacecamAspectPreset,
  gamingSplitRatio = GAMING_SPLIT_RATIO_DEFAULT
): number | null {
  if (preset === 'free') return null;
  if (preset === 'pane') return computeGamingTopPaneAspect(gamingSplitRatio);
  if (preset === '16:9') return 16 / 9;
  if (preset === '4:3') return 4 / 3;
  return 1;
}

export function computeFacecamPixelAspect(
  box: FacecamBox,
  sourceWidth = 1920,
  sourceHeight = 1080
): number {
  const { width: srcW, height: srcH } = resolveSafeSourceSize(
    sourceWidth,
    sourceHeight
  );
  const safeW = Number.isFinite(box.w) && box.w > 0 ? box.w : 1;
  const safeH = Number.isFinite(box.h) && box.h > 0 ? box.h : 1;
  return (safeW * srcW) / (safeH * srcH);
}

const KNOWN_ASPECT_LABELS: ReadonlyArray<{ ratio: number; label: string }> = [
  { ratio: 16 / 9, label: '16:9' },
  { ratio: 4 / 3, label: '4:3' },
  { ratio: 1, label: '1:1' },
  { ratio: 3 / 4, label: '3:4' },
  { ratio: 9 / 16, label: '9:16' }
];

export function formatFacecamAspectLabel(
  box: FacecamBox,
  sourceWidth = 1920,
  sourceHeight = 1080
): string {
  const ratio = computeFacecamPixelAspect(box, sourceWidth, sourceHeight);
  for (const entry of KNOWN_ASPECT_LABELS) {
    if (Math.abs(ratio - entry.ratio) <= 0.03) {
      return entry.label;
    }
  }
  return `${Number(ratio.toFixed(2))}:1`;
}

/**
 * Compute normalized height that maintains the requested pixel aspect ratio
 * for any source frame dimensions (defaults to 16:9).
 */
export function computeFacecamHeightForWidth(
  width: number,
  sourceWidth = 1920,
  sourceHeight = 1080,
  targetPixelAspect = FACECAM_TARGET_ASPECT
): number {
  const { width: srcW, height: srcH } = resolveSafeSourceSize(
    sourceWidth,
    sourceHeight
  );
  const sourceAspect = srcW / srcH;
  const safeTarget =
    Number.isFinite(targetPixelAspect) && targetPixelAspect > 0
      ? targetPixelAspect
      : FACECAM_TARGET_ASPECT;
  return roundCoord(width * (sourceAspect / safeTarget));
}

export function computeFacecamWidthBoundsForAspect(
  lockedPixelAspect: number,
  sourceWidth = 1920,
  sourceHeight = 1080
): { minW: number; maxW: number; aspectFactor: number } {
  const { width: srcW, height: srcH } = resolveSafeSourceSize(
    sourceWidth,
    sourceHeight
  );
  const aspectFactor = srcW / srcH / lockedPixelAspect;
  const safeFactor =
    Number.isFinite(aspectFactor) && aspectFactor > 0 ? aspectFactor : 1;
  const rawMinW = Math.max(FACECAM_MIN_WIDTH, FACECAM_MIN_HEIGHT / safeFactor);
  const rawMaxW = Math.min(
    FACECAM_MAX_WIDTH,
    FACECAM_MAX_HEIGHT / safeFactor,
    1,
    1 / safeFactor
  );
  const maxW = Math.max(0.01, rawMaxW);
  const minW = Math.min(rawMinW, maxW);
  return { minW, maxW, aspectFactor: safeFactor };
}

/**
 * Clamp a Facecam Region box strictly inside [0..1].
 * When lockedPixelAspect is null (default), width and height clamp independently.
 */
export function clampFacecamBox(
  raw: FacecamBox,
  sourceWidth = 1920,
  sourceHeight = 1080,
  lockedPixelAspect: number | null = null
): FacecamBox {
  const rawW = Number.isFinite(raw.w) ? raw.w : FACECAM_DEFAULT_WIDTH;
  const rawH = Number.isFinite(raw.h) ? raw.h : FACECAM_DEFAULT_WIDTH;
  const rawX = Number.isFinite(raw.x) ? raw.x : FACECAM_CORNER_MARGIN_X;
  const rawY = Number.isFinite(raw.y) ? raw.y : FACECAM_CORNER_MARGIN_Y;

  let w: number;
  let h: number;

  if (
    typeof lockedPixelAspect === 'number' &&
    Number.isFinite(lockedPixelAspect) &&
    lockedPixelAspect > 0
  ) {
    const { minW, maxW, aspectFactor } = computeFacecamWidthBoundsForAspect(
      lockedPixelAspect,
      sourceWidth,
      sourceHeight
    );
    w = Math.max(minW, Math.min(maxW, rawW));
    h = Math.max(0.01, Math.min(1, w * aspectFactor));
    w = Math.min(w, h / aspectFactor);
  } else {
    w = Math.max(FACECAM_MIN_WIDTH, Math.min(FACECAM_MAX_WIDTH, rawW));
    h = Math.max(FACECAM_MIN_HEIGHT, Math.min(FACECAM_MAX_HEIGHT, rawH));
  }

  const x = Math.max(0, Math.min(1 - w, rawX));
  const y = Math.max(0, Math.min(1 - h, rawY));

  return {
    x: roundCoord(x),
    y: roundCoord(y),
    w: roundCoord(w),
    h: roundCoord(h)
  };
}

export function buildCornerPresetFacecamBox(
  corner: FacecamCornerPreset,
  sizeOrWidth: number | { w: number; h: number } = FACECAM_DEFAULT_WIDTH,
  sourceWidth = 1920,
  sourceHeight = 1080
): FacecamBox {
  const targetSize =
    typeof sizeOrWidth === 'number'
      ? {
          w: sizeOrWidth,
          h: computeFacecamHeightForWidth(
            sizeOrWidth,
            sourceWidth,
            sourceHeight
          )
        }
      : { w: sizeOrWidth.w, h: sizeOrWidth.h };
  const clampedSize = clampFacecamBox(
    { x: 0, y: 0, w: targetSize.w, h: targetSize.h },
    sourceWidth,
    sourceHeight,
    null
  );
  const { w, h } = clampedSize;
  const marginX = Math.min(FACECAM_CORNER_MARGIN_X, Math.max(0, (1 - w) / 2));
  const marginY = Math.min(FACECAM_CORNER_MARGIN_Y, Math.max(0, (1 - h) / 2));

  const x = corner === 'tr' || corner === 'br' ? 1 - w - marginX : marginX;
  const y = corner === 'bl' || corner === 'br' ? 1 - h - marginY : marginY;

  return clampFacecamBox({ x, y, w, h }, sourceWidth, sourceHeight, null);
}

export function isFacecamEdgeHandle(
  mode: FacecamDragMode
): mode is FacecamEdgeHandle {
  return mode === 'n' || mode === 's' || mode === 'e' || mode === 'w';
}

export function resizeFacecamBoxByHandle(
  params: FacecamHandleResizeParams
): FacecamBox {
  const {
    startBox,
    handle,
    dx,
    dy,
    sourceWidth = 1920,
    sourceHeight = 1080,
    lockedPixelAspect = null
  } = params;
  const safeDx = Number.isFinite(dx) ? dx : 0;
  const safeDy = Number.isFinite(dy) ? dy : 0;

  if (isFacecamEdgeHandle(handle)) {
    let nextX = startBox.x;
    let nextY = startBox.y;
    let nextW = startBox.w;
    let nextH = startBox.h;

    if (handle === 'e') {
      const maxW = Math.min(FACECAM_MAX_WIDTH, 1 - startBox.x);
      nextW = Math.max(FACECAM_MIN_WIDTH, Math.min(maxW, startBox.w + safeDx));
    } else if (handle === 'w') {
      const anchorRight = startBox.x + startBox.w;
      const maxW = Math.min(FACECAM_MAX_WIDTH, anchorRight);
      nextW = Math.max(FACECAM_MIN_WIDTH, Math.min(maxW, startBox.w - safeDx));
      nextX = anchorRight - nextW;
    } else if (handle === 's') {
      const maxH = Math.min(FACECAM_MAX_HEIGHT, 1 - startBox.y);
      nextH = Math.max(FACECAM_MIN_HEIGHT, Math.min(maxH, startBox.h + safeDy));
    } else {
      const anchorBottom = startBox.y + startBox.h;
      const maxH = Math.min(FACECAM_MAX_HEIGHT, anchorBottom);
      nextH = Math.max(FACECAM_MIN_HEIGHT, Math.min(maxH, startBox.h - safeDy));
      nextY = anchorBottom - nextH;
    }

    return clampFacecamBox(
      { x: nextX, y: nextY, w: nextW, h: nextH },
      sourceWidth,
      sourceHeight,
      null
    );
  }

  const isRight = handle === 'ne' || handle === 'se';
  const isBottom = handle === 'sw' || handle === 'se';
  const anchorX = isRight ? startBox.x : startBox.x + startBox.w;
  const anchorY = isBottom ? startBox.y : startBox.y + startBox.h;
  const maxWByX = isRight ? 1 - anchorX : anchorX;
  const maxHByY = isBottom ? 1 - anchorY : anchorY;

  if (
    typeof lockedPixelAspect === 'number' &&
    Number.isFinite(lockedPixelAspect) &&
    lockedPixelAspect > 0
  ) {
    const { minW, maxW, aspectFactor } = computeFacecamWidthBoundsForAspect(
      lockedPixelAspect,
      sourceWidth,
      sourceHeight
    );
    const maxWByY = aspectFactor > 0 ? maxHByY / aspectFactor : 1;
    const anchoredMaxW = Math.min(maxW, maxWByX, maxWByY);
    const effectiveMaxW = Math.max(minW, anchoredMaxW);
    const deltaFromX = isRight ? safeDx : -safeDx;
    const deltaFromY =
      aspectFactor > 0 ? (isBottom ? safeDy : -safeDy) / aspectFactor : 0;
    const dominantDelta =
      Math.abs(deltaFromX) >= Math.abs(deltaFromY) ? deltaFromX : deltaFromY;
    const clampedW = Math.max(
      minW,
      Math.min(effectiveMaxW, startBox.w + dominantDelta)
    );
    const clampedH = Math.max(0.01, Math.min(1, clampedW * aspectFactor));
    const finalW = Math.min(clampedW, clampedH / aspectFactor);
    const nextX = isRight
      ? Math.min(anchorX, 1 - finalW)
      : Math.max(0, anchorX - finalW);
    const nextY = isBottom
      ? Math.min(anchorY, 1 - clampedH)
      : Math.max(0, anchorY - clampedH);

    return clampFacecamBox(
      { x: nextX, y: nextY, w: finalW, h: clampedH },
      sourceWidth,
      sourceHeight,
      lockedPixelAspect
    );
  }

  const edgeMaxW = Math.max(
    FACECAM_MIN_WIDTH,
    Math.min(FACECAM_MAX_WIDTH, maxWByX)
  );
  const edgeMaxH = Math.max(
    FACECAM_MIN_HEIGHT,
    Math.min(FACECAM_MAX_HEIGHT, maxHByY)
  );
  const nextW = Math.max(
    FACECAM_MIN_WIDTH,
    Math.min(edgeMaxW, startBox.w + (isRight ? safeDx : -safeDx))
  );
  const nextH = Math.max(
    FACECAM_MIN_HEIGHT,
    Math.min(edgeMaxH, startBox.h + (isBottom ? safeDy : -safeDy))
  );
  const nextX = isRight
    ? Math.min(anchorX, 1 - nextW)
    : Math.max(0, anchorX - nextW);
  const nextY = isBottom
    ? Math.min(anchorY, 1 - nextH)
    : Math.max(0, anchorY - nextH);

  return clampFacecamBox(
    { x: nextX, y: nextY, w: nextW, h: nextH },
    sourceWidth,
    sourceHeight,
    null
  );
}

/**
 * Compute inner percentage bounds showing the exact center cover-crop slice
 * rendered by Gaming Split's Facecam pane when box aspect differs from the Facecam pane aspect.
 */
export function computeFacecamPaneCropGuide(
  box: FacecamBox,
  gamingSplitRatio = GAMING_SPLIT_RATIO_DEFAULT,
  sourceWidth = 1920,
  sourceHeight = 1080
): FacecamPaneCropGuide | null {
  const topPaneAspect = computeGamingTopPaneAspect(gamingSplitRatio);
  const boxAspect = computeFacecamPixelAspect(box, sourceWidth, sourceHeight);
  if (Math.abs(boxAspect - topPaneAspect) / topPaneAspect <= 0.03) {
    return null;
  }

  if (boxAspect > topPaneAspect) {
    const widthPct = (topPaneAspect / boxAspect) * 100;
    const leftPct = (100 - widthPct) / 2;
    return {
      leftPct: roundCoord(leftPct),
      topPct: 0,
      widthPct: roundCoord(widthPct),
      heightPct: 100
    };
  }

  const heightPct = (boxAspect / topPaneAspect) * 100;
  const topPct = (100 - heightPct) / 2;
  return {
    leftPct: 0,
    topPct: roundCoord(topPct),
    widthPct: 100,
    heightPct: roundCoord(heightPct)
  };
}

export function areFacecamBoxesEqual(
  a: FacecamBox | null | undefined,
  b: FacecamBox | null | undefined,
  epsilon = FACECAM_MATCH_EPSILON
): boolean {
  if (!a || !b) return false;
  return (
    Math.abs(a.x - b.x) <= epsilon &&
    Math.abs(a.y - b.y) <= epsilon &&
    Math.abs(a.w - b.w) <= epsilon &&
    Math.abs(a.h - b.h) <= epsilon
  );
}

export interface FacecamRegionModeOptions {
  bindAutoExitWatchers?: boolean;
  apiBase?: string;
  fetcher?: HttpFetcher;
}

export interface SaveFacecamRegionOptions {
  scope?: FacecamSaveScope;
}

export const useFacecamRegionMode = (
  options: FacecamRegionModeOptions = {}
) => {
  const apiBase = options.apiBase ?? resolveApiBase();

  const facecamRegionEditMode = useState<boolean>(
    'facecamRegionEditMode',
    () => false
  );
  const facecamRegionDraft = useState<FacecamBox | null>(
    'facecamRegionDraft',
    () => null
  );
  const facecamRegionAspectPreset = useState<FacecamAspectPreset>(
    'facecamRegionAspectPreset',
    () => 'free'
  );
  const gamingSplitRatio = useState<number>(
    'gamingSplitRatio',
    () => GAMING_SPLIT_RATIO_DEFAULT
  );
  const facecamRegionSaveScope = useState<FacecamSaveScope>(
    'facecamRegionSaveScope',
    () => 'source'
  );
  const isSavingSourceFacecamBox = useState<boolean>(
    'isSavingSourceFacecamBox',
    () => false
  );
  const isRedetectingFacecamBox = useState<boolean>(
    'isRedetectingFacecamBox',
    () => false
  );
  const facecamRegionSaveError = useState<string | null>(
    'facecamRegionSaveError',
    () => null
  );
  const facecamRegionNotice = useState<string | null>(
    'facecamRegionNotice',
    () => null
  );
  const facecamRegionHudPosition = useState<SplitFramingHudPosition | null>(
    'facecamRegionHudPosition',
    () => null
  );

  const facecamMode = useState<FacecamMode>(
    'facecamMode',
    () => DEFAULT_FACECAM_MODE
  );
  const facecamVerticalY = useState<number | null>(
    'facecamVerticalY',
    () => null
  );
  const gameplayVerticalY = useState<number | null>(
    'gameplayVerticalY',
    () => null
  );
  const facecamRegionInitialMode = useState<FacecamMode | null>(
    'facecamRegionInitialMode',
    () => null
  );
  const facecamRegionInitialVerticalY = useState<{
    facecamVerticalY: number | null;
    gameplayVerticalY: number | null;
  } | null>('facecamRegionInitialVerticalY', () => null);
  const facecamBox = useState<FacecamBox | null>('facecamBox', () => null);
  const sourceFacecamBox = useState<FacecamBox | null>(
    'sourceFacecamBox',
    () => null
  );
  const hydratedSourceFacecamFolder = useState<string | null>(
    'hydratedSourceFacecamFolder',
    () => null
  );
  const videoLayout = useState<VideoLayoutMode>(
    'videoLayout',
    () => 'vertical'
  );
  const folderName = useState<string | null>('folderName', () => null);
  const clipId = useState<string | null>('clipId', () => null);
  const isPlaying = useState<boolean>('isPlaying', () => false);
  const selectedTimelineItem = useState<TimelineTrackItem | null>(
    'selectedTimelineItem',
    () => null
  );
  const coverEditMode = useState<boolean>('coverEditMode', () => false);
  const splitFramingMode = useState<boolean>('splitFramingMode', () => false);
  const isSwitchingClip = useState<boolean>('isSwitchingClip', () => false);
  const renderStatus = useState<string>('renderStatus', () => 'idle');
  const outputUrl = useState<string | null>('outputUrl', () => null);

  let sourceFetchSeq = 0;

  const effectiveFacecamBox = computed<FacecamBox>(
    () => facecamBox.value ?? sourceFacecamBox.value ?? DEFAULT_FACECAM_BOX
  );

  const hasClipFacecamOverride = computed<boolean>(() =>
    Boolean(facecamBox.value)
  );

  const activeLockedPixelAspect = computed<number | null>(() =>
    resolveFacecamPresetPixelAspect(
      facecamRegionAspectPreset.value,
      gamingSplitRatio.value
    )
  );

  const activeCornerPreset = computed<FacecamCornerPreset | null>(() => {
    const active = facecamRegionDraft.value ?? effectiveFacecamBox.value;
    if (!active) return null;
    const corners: FacecamCornerPreset[] = ['tl', 'tr', 'bl', 'br'];
    for (const corner of corners) {
      const preset = buildCornerPresetFacecamBox(corner, {
        w: active.w,
        h: active.h
      });
      if (areFacecamBoxesEqual(active, preset)) {
        return corner;
      }
    }
    return null;
  });

  async function refreshSourceFacecamBox(
    explicitFolder?: string | null
  ): Promise<FacecamBox | null> {
    const targetFolder = explicitFolder ?? folderName.value;
    if (!targetFolder) {
      sourceFacecamBox.value = null;
      hydratedSourceFacecamFolder.value = null;
      return null;
    }
    const seq = ++sourceFetchSeq;
    try {
      const loaded = await loadSourceFacecamBox(targetFolder, {
        apiBase,
        fetcher: options.fetcher
      });
      if (seq === sourceFetchSeq && targetFolder === folderName.value) {
        sourceFacecamBox.value = loaded;
        hydratedSourceFacecamFolder.value = targetFolder;
      }
      return loaded;
    } catch {
      return sourceFacecamBox.value;
    }
  }

  function enterFacecamRegionMode(
    sourceWidth = 1920,
    sourceHeight = 1080
  ): boolean {
    if (videoLayout.value !== 'gaming_split') return false;
    if (isSwitchingClip.value) return false;
    if (renderStatus.value === 'rendering' || Boolean(outputUrl.value)) {
      return false;
    }

    coverEditMode.value = false;
    splitFramingMode.value = false;
    isPlaying.value = false;
    selectedTimelineItem.value = null;
    facecamRegionSaveError.value = null;
    facecamRegionNotice.value = null;
    facecamRegionSaveScope.value = 'source';
    facecamRegionAspectPreset.value = 'free';

    const seed =
      facecamBox.value ?? sourceFacecamBox.value ?? DEFAULT_FACECAM_BOX;
    facecamRegionDraft.value = clampFacecamBox(
      { ...seed },
      sourceWidth,
      sourceHeight,
      null
    );
    facecamRegionInitialMode.value = facecamMode.value;
    facecamRegionInitialVerticalY.value = {
      facecamVerticalY: facecamVerticalY.value,
      gameplayVerticalY: gameplayVerticalY.value
    };
    facecamRegionEditMode.value = true;
    if (
      options.bindAutoExitWatchers &&
      folderName.value &&
      hydratedSourceFacecamFolder.value !== folderName.value &&
      sourceFacecamBox.value === null
    ) {
      void refreshSourceFacecamBox(folderName.value);
    }
    return true;
  }

  function setFacecamAspectPreset(
    preset: FacecamAspectPreset,
    sourceWidth = 1920,
    sourceHeight = 1080
  ): void {
    facecamRegionAspectPreset.value = preset;
    facecamRegionSaveError.value = null;
    facecamRegionNotice.value = null;

    const lockedAspect = resolveFacecamPresetPixelAspect(
      preset,
      gamingSplitRatio.value
    );
    const current = facecamRegionDraft.value;
    if (!current || lockedAspect === null) return;

    const cx = current.x + current.w / 2;
    const cy = current.y + current.h / 2;
    const sized = clampFacecamBox(
      { x: 0, y: 0, w: current.w, h: current.h },
      sourceWidth,
      sourceHeight,
      lockedAspect
    );
    facecamRegionDraft.value = clampFacecamBox(
      {
        x: cx - sized.w / 2,
        y: cy - sized.h / 2,
        w: sized.w,
        h: sized.h
      },
      sourceWidth,
      sourceHeight,
      lockedAspect
    );
  }

  function updateFacecamRegionDraft(
    next: FacecamBox,
    sourceWidth = 1920,
    sourceHeight = 1080,
    lockedPixelAspect?: number | null
  ): void {
    facecamRegionSaveError.value = null;
    facecamRegionNotice.value = null;
    const aspect =
      lockedPixelAspect !== undefined
        ? lockedPixelAspect
        : activeLockedPixelAspect.value;
    facecamRegionDraft.value = clampFacecamBox(
      next,
      sourceWidth,
      sourceHeight,
      aspect
    );
  }

  function moveFacecamRegionDraft(
    dx: number,
    dy: number,
    sourceWidth = 1920,
    sourceHeight = 1080
  ): void {
    const current = facecamRegionDraft.value ?? effectiveFacecamBox.value;
    updateFacecamRegionDraft(
      {
        x: current.x + dx,
        y: current.y + dy,
        w: current.w,
        h: current.h
      },
      sourceWidth,
      sourceHeight,
      null
    );
  }

  function resizeFacecamRegionDraft(
    nextWidth: number,
    sourceWidth = 1920,
    sourceHeight = 1080
  ): void {
    const current = facecamRegionDraft.value ?? effectiveFacecamBox.value;
    const lockedAspect =
      activeLockedPixelAspect.value ??
      computeFacecamPixelAspect(current, sourceWidth, sourceHeight);
    const h = computeFacecamHeightForWidth(
      nextWidth,
      sourceWidth,
      sourceHeight,
      lockedAspect
    );
    updateFacecamRegionDraft(
      {
        x: current.x,
        y: current.y,
        w: nextWidth,
        h
      },
      sourceWidth,
      sourceHeight,
      lockedAspect
    );
  }

  function resizeFacecamRegionDimensions(
    next: { w?: number; h?: number },
    sourceWidth = 1920,
    sourceHeight = 1080
  ): void {
    const current = facecamRegionDraft.value ?? effectiveFacecamBox.value;
    facecamRegionAspectPreset.value = 'free';
    updateFacecamRegionDraft(
      {
        x: current.x,
        y: current.y,
        w: next.w ?? current.w,
        h: next.h ?? current.h
      },
      sourceWidth,
      sourceHeight,
      null
    );
  }

  function applyFacecamCornerPreset(
    corner: FacecamCornerPreset,
    sourceWidth = 1920,
    sourceHeight = 1080
  ): void {
    const current = facecamRegionDraft.value ?? effectiveFacecamBox.value;
    facecamRegionSaveError.value = null;
    facecamRegionNotice.value = null;
    facecamRegionDraft.value = buildCornerPresetFacecamBox(
      corner,
      { w: current.w, h: current.h },
      sourceWidth,
      sourceHeight
    );
  }

  function setFacecamRegionSaveScope(scope: FacecamSaveScope): void {
    facecamRegionSaveScope.value = scope;
    facecamRegionSaveError.value = null;
    facecamRegionNotice.value = null;
  }

  function cancelFacecamRegionMode(
    cancelOptions: { revertMode?: boolean } = {}
  ): void {
    const shouldRevert = cancelOptions.revertMode ?? true;
    if (shouldRevert && facecamRegionInitialMode.value !== null) {
      facecamMode.value = facecamRegionInitialMode.value;
    }
    if (shouldRevert && facecamRegionInitialVerticalY.value !== null) {
      facecamVerticalY.value =
        facecamRegionInitialVerticalY.value.facecamVerticalY;
      gameplayVerticalY.value =
        facecamRegionInitialVerticalY.value.gameplayVerticalY;
    }
    facecamRegionInitialMode.value = null;
    facecamRegionInitialVerticalY.value = null;
    facecamRegionEditMode.value = false;
    facecamRegionDraft.value = null;
    facecamRegionSaveError.value = null;
    facecamRegionNotice.value = null;
  }

  async function redetectFacecamRegion(
    sourceWidth = 1920,
    sourceHeight = 1080
  ): Promise<FacecamBox | null> {
    if (isRedetectingFacecamBox.value || isSavingSourceFacecamBox.value) {
      return null;
    }
    const targetFolder = folderName.value;
    if (!targetFolder) {
      facecamRegionSaveError.value =
        'No parent source video is loaded to detect a facecam.';
      return null;
    }

    const seq = ++sourceFetchSeq;
    isRedetectingFacecamBox.value = true;
    facecamRegionSaveError.value = null;
    facecamRegionNotice.value = null;
    try {
      const res = await redetectSourceFacecamBox(targetFolder, {
        clipId: clipId.value,
        apiBase,
        fetcher: options.fetcher
      });
      if (seq !== sourceFetchSeq || targetFolder !== folderName.value) {
        return null;
      }
      if (res.facecam_box) {
        sourceFacecamBox.value = res.facecam_box;
        hydratedSourceFacecamFolder.value = targetFolder;
        facecamBox.value = null;
        facecamRegionAspectPreset.value = 'free';
        facecamRegionDraft.value = clampFacecamBox(
          { ...res.facecam_box },
          sourceWidth,
          sourceHeight,
          null
        );
        facecamRegionNotice.value =
          'Detected facecam region and saved to the source video.';
        return res.facecam_box;
      }
      sourceFacecamBox.value = null;
      hydratedSourceFacecamFolder.value = targetFolder;
      facecamRegionNotice.value =
        'No corner facecam detected. Drag the frame or pick a corner preset.';
      return null;
    } catch (err: unknown) {
      facecamRegionSaveError.value =
        err instanceof Error
          ? err.message
          : 'Could not re-detect facecam region.';
      return null;
    } finally {
      isRedetectingFacecamBox.value = false;
    }
  }

  async function saveFacecamRegion(
    saveOptions: SaveFacecamRegionOptions = {}
  ): Promise<boolean> {
    const draft = facecamRegionDraft.value;
    if (!draft) {
      cancelFacecamRegionMode();
      return false;
    }

    const scope = saveOptions.scope ?? facecamRegionSaveScope.value;
    facecamRegionSaveError.value = null;
    facecamRegionNotice.value = null;

    if (scope === 'clip') {
      facecamBox.value = { ...draft };
      facecamRegionInitialMode.value = null;
      facecamRegionEditMode.value = false;
      facecamRegionDraft.value = null;
      return true;
    }

    const targetFolder = folderName.value;
    if (!targetFolder) {
      facecamRegionSaveError.value =
        'No parent source video is loaded. Save for this clip only.';
      return false;
    }

    isSavingSourceFacecamBox.value = true;
    try {
      const saved = await saveSourceFacecamBox(targetFolder, draft, {
        apiBase,
        fetcher: options.fetcher
      });
      const resolved = saved ?? { ...draft };
      sourceFacecamBox.value = resolved;
      hydratedSourceFacecamFolder.value = targetFolder;
      // Keep the current clip inheriting from the parent source so future source updates propagate.
      facecamBox.value = null;
      facecamRegionInitialMode.value = null;
      facecamRegionEditMode.value = false;
      facecamRegionDraft.value = null;
      return true;
    } catch (err: unknown) {
      facecamRegionSaveError.value =
        err instanceof Error
          ? err.message
          : 'Could not save facecam region to the source video.';
      return false;
    } finally {
      isSavingSourceFacecamBox.value = false;
    }
  }

  function resetClipFacecamToSource(): void {
    facecamBox.value = null;
    facecamRegionSaveError.value = null;
    facecamRegionNotice.value = null;
  }

  function setFacecamRegionHudPosition(
    position: SplitFramingHudPosition | null
  ): void {
    facecamRegionHudPosition.value = position
      ? {
          x: Math.round(position.x),
          y: Math.round(position.y),
          width: Math.round(position.width)
        }
      : null;
  }

  function resetFacecamRegionHudPosition(): void {
    facecamRegionHudPosition.value = null;
  }

  function resetSourceFacecamState(): void {
    sourceFetchSeq++;
    cancelFacecamRegionMode({ revertMode: false });
    sourceFacecamBox.value = null;
    hydratedSourceFacecamFolder.value = null;
  }

  if (options.bindAutoExitWatchers) {
    watch(
      [videoLayout, coverEditMode, renderStatus, outputUrl, isSwitchingClip],
      () => {
        if (facecamRegionEditMode.value) {
          const shouldExit =
            videoLayout.value !== 'gaming_split' ||
            coverEditMode.value ||
            isSwitchingClip.value ||
            renderStatus.value === 'rendering' ||
            Boolean(outputUrl.value);
          if (shouldExit) {
            cancelFacecamRegionMode();
          }
        }
        if (
          videoLayout.value === 'gaming_split' &&
          folderName.value &&
          hydratedSourceFacecamFolder.value !== folderName.value
        ) {
          void refreshSourceFacecamBox(folderName.value);
        }
      },
      { flush: 'sync' }
    );

    watch(
      [clipId, folderName],
      ([nextClipId, nextFolder], [prevClipId, prevFolder]) => {
        if (
          facecamRegionEditMode.value &&
          (nextClipId !== prevClipId || nextFolder !== prevFolder)
        ) {
          cancelFacecamRegionMode({ revertMode: false });
        }
        if (nextFolder !== prevFolder) {
          if (!nextFolder) {
            sourceFetchSeq++;
            sourceFacecamBox.value = null;
            hydratedSourceFacecamFolder.value = null;
          } else if (hydratedSourceFacecamFolder.value !== nextFolder) {
            sourceFacecamBox.value = null;
            hydratedSourceFacecamFolder.value = null;
            if (videoLayout.value === 'gaming_split') {
              void refreshSourceFacecamBox(nextFolder);
            }
          }
        }
      },
      { flush: 'sync' }
    );
  }

  return {
    facecamRegionEditMode,
    facecamRegionDraft,
    facecamRegionAspectPreset,
    facecamRegionSaveScope,
    isSavingSourceFacecamBox,
    isRedetectingFacecamBox,
    facecamRegionSaveError,
    facecamRegionNotice,
    facecamRegionHudPosition,
    sourceFacecamBox,
    effectiveFacecamBox,
    hasClipFacecamOverride,
    activeCornerPreset,
    refreshSourceFacecamBox,
    enterFacecamRegionMode,
    setFacecamAspectPreset,
    updateFacecamRegionDraft,
    moveFacecamRegionDraft,
    resizeFacecamRegionDraft,
    resizeFacecamRegionDimensions,
    applyFacecamCornerPreset,
    setFacecamRegionSaveScope,
    redetectFacecamRegion,
    saveFacecamRegion,
    cancelFacecamRegionMode,
    resetClipFacecamToSource,
    setFacecamRegionHudPosition,
    resetFacecamRegionHudPosition,
    resetSourceFacecamState
  };
};
