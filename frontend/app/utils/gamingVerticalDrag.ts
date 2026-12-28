import {
  clampGamingSplitRatio,
  computeGamingFitVerticalMetrics,
  normalizeFacecamBox,
  normalizeFacecamMode,
  normalizeFacecamPosition,
  normalizeGamingVerticalY,
  resolveGamingVerticalMove,
  type DestRect,
  type FacecamBox,
  type FacecamMode,
  type FacecamPosition
} from '@yonru/remotion';

export interface GamingVerticalDragTarget {
  readonly target: 'facecam' | 'gameplay';
  readonly facecamPosition: FacecamPosition;
  readonly freeSpace: number;
  readonly upperH: number;
  readonly lowerH: number;
  readonly isUpper: boolean;
  readonly startPct: number;
  readonly startFacecamY: number;
  readonly startGameplayY: number;
}

export interface GamingVerticalDragStartParams {
  readonly clientX: number;
  readonly clientY: number;
  readonly rect: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  };
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly gamingSplitRatio: number | undefined;
  readonly facecamPosition: FacecamPosition | undefined;
  readonly facecamMode: FacecamMode | undefined;
  readonly gameplayPanX: number | undefined;
  readonly facecamVerticalY: number | null | undefined;
  readonly gameplayVerticalY: number | null | undefined;
  readonly facecamBox: FacecamBox | null | undefined;
}

export interface GamingVerticalDragUpdateParams {
  readonly session: GamingVerticalDragTarget;
  readonly deltaY: number;
  readonly rectHeight: number;
  readonly canvasHeight: number;
  readonly canvasCenterY: number;
  readonly snapThreshold: number;
  readonly snappingEnabled: boolean;
  readonly isAltPressed: boolean;
}

export interface GamingVerticalDragUpdate {
  readonly facecamVerticalY: number | null;
  readonly gameplayVerticalY: number | null;
  readonly snappedCenterY: number | null;
}

export function isInsideDestRect(
  x: number,
  y: number,
  rect: DestRect
): boolean {
  return (
    x >= rect.dx &&
    x <= rect.dx + rect.dw &&
    y >= rect.dy &&
    y <= rect.dy + rect.dh
  );
}

/**
 * Hit-test the Facecam and Gameplay frames inside Gaming Split Fit mode and
 * snapshot the immutable vertical drag session state.
 */
export function resolveGamingVerticalDragStart(
  params: GamingVerticalDragStartParams
): GamingVerticalDragTarget | null {
  const { rect, canvasWidth, canvasHeight } = params;
  if (rect.width <= 0 || rect.height <= 0) return null;

  const srcW = params.sourceWidth > 0 ? params.sourceWidth : 1920;
  const srcH = params.sourceHeight > 0 ? params.sourceHeight : 1080;
  const facecamPosition = normalizeFacecamPosition(params.facecamPosition);
  const metrics = computeGamingFitVerticalMetrics(srcW, srcH, {
    videoLayout: 'gaming_split',
    isLandscape: false,
    gamingSplitRatio: clampGamingSplitRatio(params.gamingSplitRatio),
    facecamPosition,
    facecamMode: normalizeFacecamMode(params.facecamMode),
    gameplayMode: 'fit',
    gameplayPanX: params.gameplayPanX ?? 50,
    facecamVerticalY: normalizeGamingVerticalY(params.facecamVerticalY),
    gameplayVerticalY: normalizeGamingVerticalY(params.gameplayVerticalY),
    facecamBox: normalizeFacecamBox(params.facecamBox),
    containerWidth: canvasWidth,
    containerHeight: canvasHeight,
    panelHeight: canvasHeight / 2,
    videoDisplayWidth: canvasWidth,
    videoDisplayHeight: canvasHeight,
    sourceWidth: srcW,
    sourceHeight: srcH
  });
  if (metrics.freeSpace <= 0) return null;

  const canvasX = ((params.clientX - rect.left) / rect.width) * canvasWidth;
  const canvasY = ((params.clientY - rect.top) / rect.height) * canvasHeight;
  const inFacecam = isInsideDestRect(canvasX, canvasY, metrics.facecamDestRect);
  const inGameplay = isInsideDestRect(
    canvasX,
    canvasY,
    metrics.gameplayDestRect
  );
  if (!inFacecam && !inGameplay) return null;

  const target: 'facecam' | 'gameplay' =
    inFacecam && inGameplay
      ? facecamPosition === 'bottom'
        ? 'gameplay'
        : 'facecam'
      : inFacecam
        ? 'facecam'
        : 'gameplay';
  const isFacecam = target === 'facecam';

  return {
    target,
    facecamPosition,
    freeSpace: metrics.freeSpace,
    upperH: metrics.upperH,
    lowerH: metrics.lowerH,
    isUpper:
      (facecamPosition === 'top' && isFacecam) ||
      (facecamPosition === 'bottom' && !isFacecam),
    startPct: isFacecam ? metrics.facecamPct : metrics.gameplayPct,
    startFacecamY: metrics.facecamPct,
    startGameplayY: metrics.gameplayPct
  };
}

/**
 * Compute updated non-overlapping vertical percentages and optional magnetic
 * center snap guide position for an active Gaming Split Fit drag session.
 */
export function computeGamingVerticalDragUpdate(
  params: GamingVerticalDragUpdateParams
): GamingVerticalDragUpdate {
  const {
    session,
    deltaY,
    rectHeight,
    canvasHeight,
    canvasCenterY,
    snapThreshold,
    snappingEnabled,
    isAltPressed
  } = params;
  if (rectHeight <= 0 || session.freeSpace <= 0) {
    return {
      facecamVerticalY: session.startFacecamY,
      gameplayVerticalY: session.startGameplayY,
      snappedCenterY: null
    };
  }

  const canvasDeltaY = (deltaY / rectHeight) * canvasHeight;
  const rawTargetPct =
    session.startPct + (canvasDeltaY / session.freeSpace) * 100;
  const pos = session.facecamPosition;

  let resolved = resolveGamingVerticalMove({
    facecamPosition: pos,
    currentFacecamY: session.startFacecamY,
    currentGameplayY: session.startGameplayY,
    target: session.target,
    nextPercent: rawTargetPct
  });

  let snappedCenterY: number | null = null;
  if (snappingEnabled && !isAltPressed) {
    const isBottom = pos === 'bottom';
    const upperPct = isBottom
      ? (resolved.gameplayVerticalY ?? 50)
      : (resolved.facecamVerticalY ?? 50);
    const lowerPct = isBottom
      ? (resolved.facecamVerticalY ?? 50)
      : (resolved.gameplayVerticalY ?? 50);
    const upperY = (upperPct / 100) * session.freeSpace;
    const lowerY = session.upperH + (lowerPct / 100) * session.freeSpace;

    if (
      Math.abs(upperPct - lowerPct) < 0.05 &&
      Math.abs(
        upperY + (session.upperH + session.lowerH) / 2 - canvasCenterY
      ) <= snapThreshold
    ) {
      resolved = { facecamVerticalY: 50, gameplayVerticalY: 50 };
      snappedCenterY = canvasCenterY;
    } else {
      const draggedY = session.isUpper ? upperY : lowerY;
      const draggedH = session.isUpper ? session.upperH : session.lowerH;
      if (Math.abs(draggedY + draggedH / 2 - canvasCenterY) <= snapThreshold) {
        const centerTopY = canvasCenterY - draggedH / 2;
        const centerTargetPct = session.isUpper
          ? (centerTopY / session.freeSpace) * 100
          : ((centerTopY - session.upperH) / session.freeSpace) * 100;
        if (centerTargetPct >= 0 && centerTargetPct <= 100) {
          resolved = resolveGamingVerticalMove({
            facecamPosition: pos,
            currentFacecamY: session.startFacecamY,
            currentGameplayY: session.startGameplayY,
            target: session.target,
            nextPercent: centerTargetPct
          });
          snappedCenterY = canvasCenterY;
        }
      }
    }
  }

  return {
    facecamVerticalY: resolved.facecamVerticalY,
    gameplayVerticalY: resolved.gameplayVerticalY,
    snappedCenterY
  };
}
