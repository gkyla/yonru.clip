import {
  clampGameplayPanX,
  clampGamingSplitRatio,
  computeGamingFitVerticalMetrics,
  normalizeFacecamMode,
  normalizeFacecamPosition,
  normalizeGameplayMode,
  resolveFacecamBoxSourceRect,
  resolveGamingFitVerticalOrder,
  type CompositorViewport,
  type DestRect,
  type SourceRect,
  type ViewportFramingResult
} from './TimelineFramingIndex';
import type { FacecamPosition } from './types';

export type { DestRect, SourceRect };

export const LANDSCAPE_BLUR_SCALE_DIVISOR = 8;
export const LANDSCAPE_BLUR_OVERSCAN = 1.08;
export const CENTER_SEAM_COLOR = 'rgba(0, 0, 0, 0.85)';
export const CENTER_SEAM_HEIGHT = 2;

export interface BlitBlurSurface {
  canvas: HTMLCanvasElement | null;
  ctx: CanvasRenderingContext2D | null;
}

export interface LandscapeBlurSpec {
  readonly blurWidth: number;
  readonly blurHeight: number;
  readonly scaledBlurRadius: number;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly drawX: number;
  readonly drawY: number;
  readonly drawWidth: number;
  readonly drawHeight: number;
}

export interface BlitVideoFrameParams {
  readonly ctx: CanvasRenderingContext2D;
  readonly source: CanvasImageSource;
  readonly viewport: CompositorViewport;
  readonly framing: ViewportFramingResult;
  readonly landscapeBackground?: 'black' | 'blur';
  readonly landscapeBlurRadius?: number;
  readonly landscapeDarkness?: number;
  readonly blurSurface?: BlitBlurSurface;
}

export interface GamingSplitGeometry {
  readonly facecamPosition: FacecamPosition;
  readonly seamY: number;
  readonly facecamPaneY: number;
  readonly facecamPaneH: number;
  readonly gameplayPaneY: number;
  readonly gameplayPaneH: number;
  readonly facecamDestRect: DestRect;
  readonly gameplayDestRect: DestRect;
  readonly verticalGap: number;
  readonly freeVerticalSpace: number;
  readonly drawSeam: boolean;
  readonly subtitleSeamRatio: number;
  readonly facecamVerticalY: number;
  readonly gameplayVerticalY: number;
  readonly facecamRect:
    | { readonly mode: 'fill'; readonly sourceRect: SourceRect }
    | {
        readonly mode: 'fit';
        readonly sourceRect: SourceRect;
        readonly destRect: DestRect;
      };
  readonly gameplayRect:
    | { readonly mode: 'fill'; readonly sourceRect: SourceRect }
    | { readonly mode: 'fit'; readonly destRect: DestRect };
}

function buildFacecamSourceRect(
  boxRect: SourceRect,
  paneWidth: number,
  paneHeight: number,
  facecamMode: 'fill' | 'fit'
): SourceRect {
  if (facecamMode === 'fit') {
    return boxRect;
  }
  // Center cover-crop strictly inside facecamBox so outer OBS borders never leak and aspect never stretches
  const paneAspect = paneWidth / paneHeight;
  const boxAspect = boxRect.sw / boxRect.sh;
  let camSw = boxRect.sw;
  let camSh = boxRect.sh;
  if (boxAspect > paneAspect) {
    camSw = boxRect.sh * paneAspect;
  } else {
    camSh = boxRect.sw / paneAspect;
  }
  const camSx = boxRect.sx + (boxRect.sw - camSw) / 2;
  const camSy = boxRect.sy + (boxRect.sh - camSh) / 2;
  return { sx: camSx, sy: camSy, sw: camSw, sh: camSh };
}

/**
 * Compute Gaming Split pane bounds, Facecam pane fill/fit rectangles strictly
 * inside the normalized facecamBox, and Gameplay pane fill/fit rectangles.
 * gamingSplitRatio always controls the Facecam pane's height share regardless of position.
 */
export function computeGamingSplitGeometry(
  sourceW: number,
  sourceH: number,
  viewport: CompositorViewport
): GamingSplitGeometry {
  const { containerWidth: width, containerHeight: height } = viewport;
  const splitRatio = clampGamingSplitRatio(viewport.gamingSplitRatio);
  const facecamPosition = normalizeFacecamPosition(viewport.facecamPosition);
  const facecamMode = normalizeFacecamMode(viewport.facecamMode);
  const gameplayMode = normalizeGameplayMode(viewport.gameplayMode);

  if (gameplayMode === 'fit') {
    const metrics = computeGamingFitVerticalMetrics(sourceW, sourceH, viewport);
    const facecamSourceRect = buildFacecamSourceRect(
      metrics.boxRect,
      width,
      metrics.facecamPaneH,
      facecamMode
    );
    const facecamRect: GamingSplitGeometry['facecamRect'] =
      facecamMode === 'fit'
        ? {
            mode: 'fit',
            sourceRect: facecamSourceRect,
            destRect: metrics.facecamDestRect
          }
        : { mode: 'fill', sourceRect: facecamSourceRect };

    return {
      facecamPosition: metrics.facecamPosition,
      seamY: metrics.seamY,
      facecamPaneY: metrics.facecamDestRect.dy,
      facecamPaneH: metrics.facecamPaneH,
      gameplayPaneY: metrics.gameplayDestRect.dy,
      gameplayPaneH: metrics.gameplayPaneH,
      facecamDestRect: metrics.facecamDestRect,
      gameplayDestRect: metrics.gameplayDestRect,
      verticalGap: metrics.verticalGap,
      freeVerticalSpace: metrics.freeSpace,
      drawSeam: metrics.drawSeam,
      subtitleSeamRatio: metrics.subtitleSeamRatio,
      facecamVerticalY: metrics.facecamPct,
      gameplayVerticalY: metrics.gameplayPct,
      facecamRect,
      gameplayRect: { mode: 'fit', destRect: metrics.gameplayDestRect }
    };
  }

  const facecamPaneH = Math.max(1, Math.round(height * splitRatio));
  const gameplayPaneH = Math.max(1, height - facecamPaneH);
  const facecamPaneY = facecamPosition === 'bottom' ? gameplayPaneH : 0;
  const gameplayPaneY = facecamPosition === 'bottom' ? 0 : facecamPaneH;
  const seamY = facecamPosition === 'bottom' ? gameplayPaneH : facecamPaneH;

  const boxRect = resolveFacecamBoxSourceRect(
    sourceW,
    sourceH,
    viewport.facecamBox
  );

  const facecamSourceRect = buildFacecamSourceRect(
    boxRect,
    width,
    facecamPaneH,
    facecamMode
  );
  let facecamDestRect: DestRect = {
    dx: 0,
    dy: facecamPaneY,
    dw: width,
    dh: facecamPaneH
  };
  let facecamRect: GamingSplitGeometry['facecamRect'];
  if (facecamMode === 'fit') {
    const containScale = Math.min(
      width / boxRect.sw,
      facecamPaneH / boxRect.sh
    );
    const dw = boxRect.sw * containScale;
    const dh = boxRect.sh * containScale;
    const dx = (width - dw) / 2;
    const dy = facecamPaneY + (facecamPaneH - dh) / 2;
    facecamDestRect = { dx, dy, dw, dh };
    facecamRect = {
      mode: 'fit',
      sourceRect: facecamSourceRect,
      destRect: facecamDestRect
    };
  } else {
    facecamRect = {
      mode: 'fill',
      sourceRect: facecamSourceRect
    };
  }

  const panX = clampGameplayPanX(viewport.gameplayPanX);
  const coverScale = Math.max(width / sourceW, gameplayPaneH / sourceH);
  const sw = Math.min(sourceW, width / coverScale);
  const sh = Math.min(sourceH, gameplayPaneH / coverScale);
  const sx = (panX / 100) * Math.max(0, sourceW - sw);
  const sy = (sourceH - sh) / 2;
  const order = resolveGamingFitVerticalOrder(
    facecamPosition,
    viewport.facecamVerticalY,
    viewport.gameplayVerticalY
  );
  const subtitleSeamRatio =
    facecamPosition === 'bottom'
      ? Math.round((1 - splitRatio) * 100) / 100
      : splitRatio;

  return {
    facecamPosition,
    seamY,
    facecamPaneY,
    facecamPaneH,
    gameplayPaneY,
    gameplayPaneH,
    facecamDestRect,
    gameplayDestRect: {
      dx: 0,
      dy: gameplayPaneY,
      dw: width,
      dh: gameplayPaneH
    },
    verticalGap: 0,
    freeVerticalSpace: 0,
    drawSeam: true,
    subtitleSeamRatio,
    facecamVerticalY: order.facecamPct,
    gameplayVerticalY: order.gameplayPct,
    facecamRect,
    gameplayRect: { mode: 'fill', sourceRect: { sx, sy, sw, sh } }
  };
}

function resolveFallbackDimensions(
  fallbackWidth: number,
  fallbackHeight: number
): { width: number; height: number } {
  return {
    width: fallbackWidth > 0 ? fallbackWidth : 1920,
    height: fallbackHeight > 0 ? fallbackHeight : 1080
  };
}

/**
 * Resolve intrinsic pixel dimensions from a CanvasImageSource before falling back,
 * preventing 1x1 hidden DOM elements from masking natural media bounds.
 */
export function resolveCanvasSourceDimensions(
  source: CanvasImageSource,
  fallbackWidth: number,
  fallbackHeight: number
): { width: number; height: number } {
  if ('videoWidth' in source && 'videoHeight' in source) {
    if (
      typeof source.videoWidth === 'number' &&
      typeof source.videoHeight === 'number' &&
      source.videoWidth > 0 &&
      source.videoHeight > 0
    ) {
      return { width: source.videoWidth, height: source.videoHeight };
    }
    return resolveFallbackDimensions(fallbackWidth, fallbackHeight);
  }

  if ('naturalWidth' in source && 'naturalHeight' in source) {
    if (
      typeof source.naturalWidth === 'number' &&
      typeof source.naturalHeight === 'number' &&
      source.naturalWidth > 0 &&
      source.naturalHeight > 0
    ) {
      return { width: source.naturalWidth, height: source.naturalHeight };
    }
    return resolveFallbackDimensions(fallbackWidth, fallbackHeight);
  }

  if (
    'displayWidth' in source &&
    'displayHeight' in source &&
    typeof source.displayWidth === 'number' &&
    typeof source.displayHeight === 'number' &&
    source.displayWidth > 0 &&
    source.displayHeight > 0
  ) {
    return { width: source.displayWidth, height: source.displayHeight };
  }

  if (
    'width' in source &&
    'height' in source &&
    typeof source.width === 'number' &&
    typeof source.height === 'number' &&
    source.width > 0 &&
    source.height > 0
  ) {
    return { width: source.width, height: source.height };
  }

  return resolveFallbackDimensions(fallbackWidth, fallbackHeight);
}

function computeLandscapeBlurSpec(
  containerWidth: number,
  containerHeight: number,
  sourceWidth: number,
  sourceHeight: number,
  blurRadius: number
): LandscapeBlurSpec {
  const blurWidth = Math.max(
    1,
    Math.round(containerWidth / LANDSCAPE_BLUR_SCALE_DIVISOR)
  );
  const blurHeight = Math.max(
    1,
    Math.round(containerHeight / LANDSCAPE_BLUR_SCALE_DIVISOR)
  );
  const effectiveBlurRadius = Math.max(1, blurRadius);
  const scaledBlurRadius = Math.max(
    1,
    Math.round(effectiveBlurRadius / LANDSCAPE_BLUR_SCALE_DIVISOR)
  );
  const coverScale =
    Math.max(blurWidth / sourceWidth, blurHeight / sourceHeight) *
    LANDSCAPE_BLUR_OVERSCAN;
  const drawWidth = sourceWidth * coverScale;
  const drawHeight = sourceHeight * coverScale;
  const drawX = (blurWidth - drawWidth) / 2;
  const drawY = (blurHeight - drawHeight) / 2;

  return {
    blurWidth,
    blurHeight,
    scaledBlurRadius,
    sourceWidth,
    sourceHeight,
    drawX,
    drawY,
    drawWidth,
    drawHeight
  };
}

function drawLandscapeBlurSurface(
  surface: BlitBlurSurface,
  source: CanvasImageSource,
  containerWidth: number,
  containerHeight: number,
  sourceWidth: number,
  sourceHeight: number,
  blurRadius: number,
  sourceRect?: SourceRect
): { canvas: HTMLCanvasElement; spec: LandscapeBlurSpec } | null {
  const sampleX = sourceRect ? sourceRect.sx : 0;
  const sampleY = sourceRect ? sourceRect.sy : 0;
  const sampleW = sourceRect ? sourceRect.sw : sourceWidth;
  const sampleH = sourceRect ? sourceRect.sh : sourceHeight;

  const spec = computeLandscapeBlurSpec(
    containerWidth,
    containerHeight,
    sampleW,
    sampleH,
    blurRadius
  );

  let blurCanvas = surface.canvas;
  if (!blurCanvas) {
    blurCanvas = document.createElement('canvas');
    surface.canvas = blurCanvas;
    surface.ctx = null;
  }

  if (
    blurCanvas.width !== spec.blurWidth ||
    blurCanvas.height !== spec.blurHeight
  ) {
    blurCanvas.width = spec.blurWidth;
    blurCanvas.height = spec.blurHeight;
  }

  const blurCtx =
    surface.ctx ??
    (surface.ctx = blurCanvas.getContext('2d', { alpha: false }));
  if (!blurCtx) {
    return null;
  }

  blurCtx.save();
  blurCtx.filter = `blur(${spec.scaledBlurRadius}px)`;
  blurCtx.drawImage(
    source,
    sampleX,
    sampleY,
    spec.sourceWidth,
    spec.sourceHeight,
    spec.drawX,
    spec.drawY,
    spec.drawWidth,
    spec.drawHeight
  );
  blurCtx.restore();

  return { canvas: blurCanvas, spec };
}

function computePanelSourceRect(
  sourceW: number,
  sourceH: number,
  destW: number,
  destH: number,
  rawScaleFactor: number,
  translateX: number,
  translateY: number
): SourceRect {
  const scaleFactor = Math.max(
    rawScaleFactor,
    destW / sourceW,
    destH / sourceH
  );
  const sw = Math.min(sourceW, destW / scaleFactor);
  const sh = Math.min(sourceH, destH / scaleFactor);
  const sx = Math.max(0, Math.min(sourceW - sw, -translateX / scaleFactor));
  const sy = Math.max(0, Math.min(sourceH - sh, -translateY / scaleFactor));
  return { sx, sy, sw, sh };
}

function paintLandscapeBackground(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  vW: number,
  vH: number,
  destY: number,
  width: number,
  height: number,
  landscapeBackground: 'black' | 'blur',
  landscapeBlurRadius: number,
  landscapeDarkness: number,
  blurSurface?: BlitBlurSurface,
  clipToRegion = false,
  sourceRect?: SourceRect
): void {
  if (landscapeBackground !== 'blur' || !blurSurface) {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, destY, width, height);
    return;
  }

  try {
    const blurDraw = drawLandscapeBlurSurface(
      blurSurface,
      source,
      width,
      height,
      vW,
      vH,
      landscapeBlurRadius,
      sourceRect
    );
    if (blurDraw) {
      ctx.save();
      if (clipToRegion) {
        ctx.beginPath();
        ctx.rect(0, destY, width, height);
        ctx.clip();
      }
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(
        blurDraw.canvas,
        0,
        0,
        blurDraw.spec.blurWidth,
        blurDraw.spec.blurHeight,
        0,
        destY,
        width,
        height
      );
      ctx.restore();
    } else {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, destY, width, height);
    }

    const darkness = Math.max(0, Math.min(100, landscapeDarkness));
    if (darkness > 0) {
      ctx.fillStyle = `rgba(0, 0, 0, ${darkness / 100})`;
      ctx.fillRect(0, destY, width, height);
    }
  } catch {
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, destY, width, height);
  }
}

function blitLandscapeFrame(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  vW: number,
  vH: number,
  viewport: CompositorViewport,
  landscapeBackground: 'black' | 'blur',
  landscapeBlurRadius: number,
  landscapeDarkness: number,
  blurSurface?: BlitBlurSurface
): boolean {
  const { containerWidth: width, containerHeight: height } = viewport;

  paintLandscapeBackground(
    ctx,
    source,
    vW,
    vH,
    0,
    width,
    height,
    landscapeBackground,
    landscapeBlurRadius,
    landscapeDarkness,
    blurSurface,
    false
  );

  const containScale = Math.min(width / vW, height / vH);
  const dw = vW * containScale;
  const dh = vH * containScale;
  const dx = (width - dw) / 2;
  const dy = (height - dh) / 2;

  try {
    ctx.drawImage(source, 0, 0, vW, vH, dx, dy, dw, dh);
    return true;
  } catch {
    return false;
  }
}

function blitGamingSplitFrame(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  vW: number,
  vH: number,
  viewport: CompositorViewport,
  landscapeBackground: 'black' | 'blur',
  landscapeBlurRadius: number,
  landscapeDarkness: number,
  blurSurface?: BlitBlurSurface
): boolean {
  const { containerWidth: width, containerHeight: height } = viewport;
  const geom = computeGamingSplitGeometry(vW, vH, viewport);
  const {
    seamY,
    facecamPaneY,
    facecamPaneH,
    gameplayPaneY,
    gameplayPaneH,
    facecamDestRect,
    gameplayDestRect,
    drawSeam,
    facecamRect,
    gameplayRect
  } = geom;

  try {
    if (gameplayRect.mode === 'fit') {
      // Single unified full-canvas Landscape Background Treatment behind both frames
      paintLandscapeBackground(
        ctx,
        source,
        vW,
        vH,
        0,
        width,
        height,
        landscapeBackground,
        landscapeBlurRadius,
        landscapeDarkness,
        blurSurface,
        false
      );

      // Facecam floats directly over the unified backdrop with no separate blurred band
      ctx.drawImage(
        source,
        facecamRect.sourceRect.sx,
        facecamRect.sourceRect.sy,
        facecamRect.sourceRect.sw,
        facecamRect.sourceRect.sh,
        facecamDestRect.dx,
        facecamDestRect.dy,
        facecamDestRect.dw,
        facecamDestRect.dh
      );

      ctx.drawImage(
        source,
        0,
        0,
        vW,
        vH,
        gameplayDestRect.dx,
        gameplayDestRect.dy,
        gameplayDestRect.dw,
        gameplayDestRect.dh
      );

      if (drawSeam) {
        ctx.fillStyle = CENTER_SEAM_COLOR;
        ctx.fillRect(0, seamY - 1, width, CENTER_SEAM_HEIGHT);
      }
      return true;
    }

    // Gameplay Fill mode: retain Facecam-region-only blurred backdrop behind a Fit Facecam pane
    if (facecamRect.mode === 'fit') {
      paintLandscapeBackground(
        ctx,
        source,
        vW,
        vH,
        facecamPaneY,
        width,
        facecamPaneH,
        landscapeBackground,
        landscapeBlurRadius,
        landscapeDarkness,
        blurSurface,
        true,
        facecamRect.sourceRect
      );
      const { dx, dy, dw, dh } = facecamRect.destRect;
      ctx.drawImage(
        source,
        facecamRect.sourceRect.sx,
        facecamRect.sourceRect.sy,
        facecamRect.sourceRect.sw,
        facecamRect.sourceRect.sh,
        dx,
        dy,
        dw,
        dh
      );
    } else {
      ctx.drawImage(
        source,
        facecamRect.sourceRect.sx,
        facecamRect.sourceRect.sy,
        facecamRect.sourceRect.sw,
        facecamRect.sourceRect.sh,
        0,
        facecamPaneY,
        width,
        facecamPaneH
      );
    }

    const { sx, sy, sw, sh } = gameplayRect.sourceRect;
    ctx.drawImage(
      source,
      sx,
      sy,
      sw,
      sh,
      0,
      gameplayPaneY,
      width,
      gameplayPaneH
    );

    // Crisp 2px horizontal seam divider matching Stacked Multi-Speaker Reframe
    if (drawSeam) {
      ctx.fillStyle = CENTER_SEAM_COLOR;
      ctx.fillRect(0, seamY - 1, width, CENTER_SEAM_HEIGHT);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Render a single decoded video/image frame onto the unified Compositor Engine canvas,
 * covering Gaming Split, Landscape Background Treatment, single-speaker framing, and Stacked Multi-Speaker Reframe.
 */
export function blitVideoFrameToCanvas(params: BlitVideoFrameParams): boolean {
  const {
    ctx,
    source,
    viewport,
    framing,
    landscapeBackground = 'black',
    landscapeBlurRadius = 25,
    landscapeDarkness = 35,
    blurSurface
  } = params;

  const { width: vW, height: vH } = resolveCanvasSourceDimensions(
    source,
    viewport.sourceWidth,
    viewport.sourceHeight
  );
  if (vW <= 0 || vH <= 0) {
    return false;
  }

  if (viewport.videoLayout === 'gaming_split') {
    return blitGamingSplitFrame(
      ctx,
      source,
      vW,
      vH,
      viewport,
      landscapeBackground,
      landscapeBlurRadius,
      landscapeDarkness,
      blurSurface
    );
  }

  if (viewport.isLandscape) {
    return blitLandscapeFrame(
      ctx,
      source,
      vW,
      vH,
      viewport,
      landscapeBackground,
      landscapeBlurRadius,
      landscapeDarkness,
      blurSurface
    );
  }

  const {
    containerWidth: width,
    containerHeight: height,
    panelHeight
  } = viewport;
  const displayScale = viewport.videoDisplayWidth / vW;

  if (!framing.isSplitActive) {
    const rect = computePanelSourceRect(
      vW,
      vH,
      width,
      height,
      displayScale,
      framing.curTranslateX,
      framing.curTranslateY
    );
    try {
      ctx.drawImage(
        source,
        rect.sx,
        rect.sy,
        rect.sw,
        rect.sh,
        0,
        0,
        width,
        height
      );
      return true;
    } catch {
      return false;
    }
  }

  const topRect = computePanelSourceRect(
    vW,
    vH,
    width,
    panelHeight,
    displayScale * framing.curScaleTop,
    framing.curTopTranslateX,
    framing.curTopTranslateY
  );
  const botRect = computePanelSourceRect(
    vW,
    vH,
    width,
    panelHeight,
    displayScale * framing.curScaleBottom,
    framing.curBottomTranslateX,
    framing.curBottomTranslateY
  );

  try {
    ctx.drawImage(
      source,
      topRect.sx,
      topRect.sy,
      topRect.sw,
      topRect.sh,
      0,
      0,
      width,
      panelHeight
    );
    ctx.drawImage(
      source,
      botRect.sx,
      botRect.sy,
      botRect.sw,
      botRect.sh,
      0,
      panelHeight,
      width,
      panelHeight
    );
    ctx.fillStyle = CENTER_SEAM_COLOR;
    ctx.fillRect(0, panelHeight - 1, width, CENTER_SEAM_HEIGHT);
    return true;
  } catch {
    return false;
  }
}
