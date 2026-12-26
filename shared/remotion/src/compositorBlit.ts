import {
  clampGameplayPanX,
  clampGamingSplitRatio,
  normalizeFacecamBox,
  normalizeGameplayMode,
  type CompositorViewport,
  type ViewportFramingResult
} from './TimelineFramingIndex';
import { DEFAULT_FACECAM_BOX } from './types';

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

interface SourceRect {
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

export interface GamingSplitGeometry {
  readonly topPaneH: number;
  readonly bottomPaneY: number;
  readonly bottomPaneH: number;
  readonly facecamSourceRect: SourceRect;
  readonly gameplayRect:
    | { readonly mode: 'fill'; readonly sourceRect: SourceRect }
    | { readonly mode: 'fit'; readonly destRect: DestRect };
}

/**
 * Compute Gaming Split pane bounds, aspect-safe upper facecam cover-crop strictly
 * inside the normalized facecamBox, and lower gameplay fill/fit rectangles.
 */
export function computeGamingSplitGeometry(
  sourceW: number,
  sourceH: number,
  viewport: CompositorViewport
): GamingSplitGeometry {
  const { containerWidth: width, containerHeight: height } = viewport;
  const splitRatio = clampGamingSplitRatio(viewport.gamingSplitRatio);
  const topPaneH = Math.max(1, Math.round(height * splitRatio));
  const bottomPaneY = topPaneH;
  const bottomPaneH = Math.max(1, height - topPaneH);

  const box = normalizeFacecamBox(viewport.facecamBox) ?? DEFAULT_FACECAM_BOX;
  const boxSx = Math.max(0, Math.min(sourceW, box.x * sourceW));
  const boxSy = Math.max(0, Math.min(sourceH, box.y * sourceH));
  const boxSw = Math.max(1, Math.min(sourceW - boxSx, box.w * sourceW));
  const boxSh = Math.max(1, Math.min(sourceH - boxSy, box.h * sourceH));

  // Center cover-crop strictly inside facecamBox so outer OBS borders never leak and aspect never stretches
  const topAspect = width / topPaneH;
  const boxAspect = boxSw / boxSh;
  let camSw = boxSw;
  let camSh = boxSh;
  if (boxAspect > topAspect) {
    camSw = boxSh * topAspect;
  } else {
    camSh = boxSw / topAspect;
  }
  const camSx = boxSx + (boxSw - camSw) / 2;
  const camSy = boxSy + (boxSh - camSh) / 2;

  const gameplayMode = normalizeGameplayMode(viewport.gameplayMode);
  if (gameplayMode === 'fit') {
    const containScale = Math.min(width / sourceW, bottomPaneH / sourceH);
    const dw = sourceW * containScale;
    const dh = sourceH * containScale;
    const dx = (width - dw) / 2;
    const dy = bottomPaneY + (bottomPaneH - dh) / 2;
    return {
      topPaneH,
      bottomPaneY,
      bottomPaneH,
      facecamSourceRect: { sx: camSx, sy: camSy, sw: camSw, sh: camSh },
      gameplayRect: { mode: 'fit', destRect: { dx, dy, dw, dh } }
    };
  }

  const panX = clampGameplayPanX(viewport.gameplayPanX);
  const coverScale = Math.max(width / sourceW, bottomPaneH / sourceH);
  const sw = Math.min(sourceW, width / coverScale);
  const sh = Math.min(sourceH, bottomPaneH / coverScale);
  const sx = (panX / 100) * Math.max(0, sourceW - sw);
  const sy = (sourceH - sh) / 2;

  return {
    topPaneH,
    bottomPaneY,
    bottomPaneH,
    facecamSourceRect: { sx: camSx, sy: camSy, sw: camSw, sh: camSh },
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
  blurRadius: number
): { canvas: HTMLCanvasElement; spec: LandscapeBlurSpec } | null {
  const spec = computeLandscapeBlurSpec(
    containerWidth,
    containerHeight,
    sourceWidth,
    sourceHeight,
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
    0,
    0,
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
  clipToRegion = false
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
      landscapeBlurRadius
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
  const { containerWidth: width } = viewport;
  const geom = computeGamingSplitGeometry(vW, vH, viewport);
  const { topPaneH, bottomPaneY, bottomPaneH, facecamSourceRect, gameplayRect } =
    geom;

  try {
    // Upper Facecam pane
    ctx.drawImage(
      source,
      facecamSourceRect.sx,
      facecamSourceRect.sy,
      facecamSourceRect.sw,
      facecamSourceRect.sh,
      0,
      0,
      width,
      topPaneH
    );

    // Lower Gameplay pane
    if (gameplayRect.mode === 'fit') {
      paintLandscapeBackground(
        ctx,
        source,
        vW,
        vH,
        bottomPaneY,
        width,
        bottomPaneH,
        landscapeBackground,
        landscapeBlurRadius,
        landscapeDarkness,
        blurSurface,
        true
      );

      const { dx, dy, dw, dh } = gameplayRect.destRect;
      ctx.drawImage(source, 0, 0, vW, vH, dx, dy, dw, dh);
    } else {
      const { sx, sy, sw, sh } = gameplayRect.sourceRect;
      ctx.drawImage(source, sx, sy, sw, sh, 0, bottomPaneY, width, bottomPaneH);
    }

    // Crisp 2px horizontal seam divider matching Stacked Multi-Speaker Reframe
    ctx.fillStyle = CENTER_SEAM_COLOR;
    ctx.fillRect(0, topPaneH - 1, width, CENTER_SEAM_HEIGHT);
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
