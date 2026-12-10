// coverEngine.ts - Cover Composition Coordinator domain engine
import { transformText } from './styleHelpers';
import type {
  CoverTextOverlay,
  DefaultCoverStyle,
  ThumbnailTextOverlay,
  DefaultThumbnailStyle
} from '../types/clipper';

export const DEFAULT_COVER_SHADOW = {
  color: '#000000',
  blur: 15,
  opacity: 0.6,
  offsetX: 3,
  offsetY: 5
} as const;

export interface ResolvedCoverShadow {
  enabled: boolean;
  isToggleOn: boolean;
  color: string;
  blur: number;
  opacity: number;
  offsetX: number;
  offsetY: number;
}

export function resolveCoverOverlayShadow(
  overlay?: Partial<CoverTextOverlay> | null
): ResolvedCoverShadow {
  const rawBlur = overlay?.shadowBlur ?? DEFAULT_COVER_SHADOW.blur;
  const blur = rawBlur > 0 ? rawBlur : 0;
  const opacity = overlay?.shadowOpacity ?? DEFAULT_COVER_SHADOW.opacity;
  const color = overlay?.shadowColor || DEFAULT_COVER_SHADOW.color;
  const offsetX = overlay?.shadowOffsetX ?? DEFAULT_COVER_SHADOW.offsetX;
  const offsetY = overlay?.shadowOffsetY ?? DEFAULT_COVER_SHADOW.offsetY;
  return {
    isToggleOn: blur > 0,
    enabled: blur > 0 && opacity > 0,
    color,
    blur,
    opacity,
    offsetX,
    offsetY
  };
}

export interface CoverTextStyle {
  fontSize: number;
  fontFamily: string;
  fontWeight: number | string;
  color: string;
  opacity: number;
  lineHeight: number;
  letterSpacing: number;
  align: 'left' | 'center' | 'right';
  strokeColor: string;
  strokeWidth: number;
  showStroke: boolean;
  shadowBlur: number;
  shadowColor: string;
  shadowOpacity: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  textTransform: string;
  rotation: number;
  showBackground: boolean;
  backgroundColor: string;
  backgroundOpacity: number;
  backgroundPadding: number;
}

function normalizeCoverStyle(
  source?: Partial<CoverTextOverlay> | null
): CoverTextStyle {
  return {
    fontSize: source?.fontSize ?? 100,
    fontFamily: source?.fontFamily ?? 'Montserrat',
    fontWeight: source?.fontWeight ?? 900,
    color: source?.color ?? '#FFFFFF',
    opacity: source?.opacity ?? 1,
    lineHeight: source?.lineHeight ?? 1.1,
    letterSpacing: source?.letterSpacing ?? 0,
    align: source?.align ?? 'center',
    strokeColor: source?.strokeColor || '#000000',
    strokeWidth: source?.strokeWidth ?? 5,
    showStroke: source?.showStroke ?? true,
    shadowBlur: source?.shadowBlur ?? DEFAULT_COVER_SHADOW.blur,
    shadowColor: source?.shadowColor || DEFAULT_COVER_SHADOW.color,
    shadowOpacity: source?.shadowOpacity ?? DEFAULT_COVER_SHADOW.opacity,
    shadowOffsetX: source?.shadowOffsetX ?? DEFAULT_COVER_SHADOW.offsetX,
    shadowOffsetY: source?.shadowOffsetY ?? DEFAULT_COVER_SHADOW.offsetY,
    textTransform: source?.textTransform ?? 'uppercase',
    rotation: source?.rotation ?? 0,
    showBackground: source?.showBackground ?? false,
    backgroundColor: source?.backgroundColor || '#000000',
    backgroundOpacity: source?.backgroundOpacity ?? 0.7,
    backgroundPadding: source?.backgroundPadding ?? 20
  };
}

export type ThumbnailTextStyle = CoverTextStyle;

const CANVAS_WIDTH = 1080;
const CANVAS_HEIGHT = 1920;

function coerceClampedNumber(
  raw: unknown,
  min: number,
  max: number,
  fallback: number,
  decimals = 0
): number {
  if (
    raw === null ||
    raw === undefined ||
    raw === '' ||
    typeof raw === 'boolean'
  ) {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }
  const clamped = Math.max(min, Math.min(max, parsed));
  if (decimals <= 0) {
    return Math.round(clamped);
  }
  const factor = 10 ** decimals;
  return Math.round(clamped * factor) / factor;
}

// eslint-disable-next-line @typescript-eslint/no-extraneous-class -- Preserves static coordinator namespace API across re-exports.
export class CoverCompositionCoordinator {
  public static readonly DEFAULT_START_X = 540;
  public static readonly DEFAULT_START_Y = 960;
  public static readonly DEFAULT_STEP_X = 40;
  public static readonly DEFAULT_STEP_Y = 80;

  public static clampCoverDuration(value: unknown): number {
    return coerceClampedNumber(value, 0.5, 5.0, 1.0, 1);
  }

  public static clampCoverDim(value: unknown): number {
    return coerceClampedNumber(value, 0, 80, 0, 0);
  }

  public static clampCoverBlur(value: unknown): number {
    return coerceClampedNumber(value, 0, 20, 0, 0);
  }

  public static clampCoverXOffset(value: unknown): number {
    return coerceClampedNumber(value, 0, 100, 50, 0);
  }

  public static resolveCoverTextStyle(
    firstOverlay?: Partial<CoverTextOverlay> | null,
    defaultStyle?: DefaultCoverStyle | null
  ): CoverTextStyle {
    if (firstOverlay) {
      return normalizeCoverStyle(firstOverlay);
    }

    if (defaultStyle) {
      return normalizeCoverStyle(defaultStyle);
    }

    return normalizeCoverStyle(null);
  }

  public static resolveThumbnailTextStyle(
    firstOverlay?: Partial<ThumbnailTextOverlay> | null,
    defaultStyle?: DefaultThumbnailStyle | null
  ): ThumbnailTextStyle {
    return this.resolveCoverTextStyle(firstOverlay, defaultStyle);
  }

  public static calculateNextOverlayPosition(
    existingOverlays: Array<{ x: number; y: number }>,
    startX = CoverCompositionCoordinator.DEFAULT_START_X,
    startY = CoverCompositionCoordinator.DEFAULT_START_Y,
    stepX = CoverCompositionCoordinator.DEFAULT_STEP_X,
    stepY = CoverCompositionCoordinator.DEFAULT_STEP_Y
  ): { x: number; y: number } {
    let newX = startX;
    let newY = startY;

    while (existingOverlays.some(o => o.x === newX && o.y === newY)) {
      newX += stepX;
      newY += stepY;
    }

    return { x: newX, y: newY };
  }

  public static mapCoverOverlays(
    overlays?: Partial<CoverTextOverlay>[]
  ): CoverTextOverlay[] {
    if (!overlays) return [];
    return overlays.map((o: Partial<CoverTextOverlay>): CoverTextOverlay => ({
      ...o,
      id: o.id || '',
      text: o.text || '',
      x: o.x ?? CoverCompositionCoordinator.DEFAULT_START_X,
      y: o.y ?? CoverCompositionCoordinator.DEFAULT_START_Y,
      ...normalizeCoverStyle(o)
    }));
  }

  public static mapThumbnailOverlays(
    overlays?: Partial<ThumbnailTextOverlay>[]
  ): ThumbnailTextOverlay[] {
    return this.mapCoverOverlays(overlays);
  }

  public static createOverlay(
    existingOverlays: CoverTextOverlay[],
    defaultStyle?: DefaultCoverStyle | null,
    text: string = 'YOUR TEXT'
  ): CoverTextOverlay {
    const style = this.resolveCoverTextStyle(existingOverlays[0], defaultStyle);
    const { x, y } = this.calculateNextOverlayPosition(existingOverlays);

    return {
      id: Math.random().toString(36).substring(2, 11),
      text,
      x,
      y,
      ...style
    };
  }

  public static duplicateOverlay(
    existingOverlays: CoverTextOverlay[],
    sourceId: string
  ): CoverTextOverlay | null {
    const source = existingOverlays.find(o => o.id === sourceId);
    if (!source) return null;

    const usedIds = new Set(existingOverlays.map(o => o.id));
    let nextId: string;
    do {
      nextId = Math.random().toString(36).substring(2, 11);
    } while (!nextId || usedIds.has(nextId));

    const { x: rawX, y: rawY } = this.calculateNextOverlayPosition(
      existingOverlays,
      (source.x ?? this.DEFAULT_START_X) + this.DEFAULT_STEP_X,
      (source.y ?? this.DEFAULT_START_Y) + this.DEFAULT_STEP_Y
    );

    return {
      ...source,
      id: nextId,
      x: Math.max(0, Math.min(CANVAS_WIDTH - 120, Math.round(rawX))),
      y: Math.max(0, Math.min(CANVAS_HEIGHT - 120, Math.round(rawY)))
    };
  }

  public static calculateCenteredOverlayPosition(
    overlay: Partial<CoverTextOverlay>,
    measuredSize?: { width: number; height: number } | null
  ): { x: number; y: number } {
    const fontSize = Math.max(12, Number(overlay.fontSize) || 100);
    const fontFamily = overlay.fontFamily || 'Montserrat';
    const fontWeight = overlay.fontWeight || 900;
    const padding = Number.isFinite(Number(overlay.backgroundPadding))
      ? Number(overlay.backgroundPadding)
      : 20;
    const rawLineHeight = Number(overlay.lineHeight);
    const lineHeight =
      Number.isFinite(rawLineHeight) && rawLineHeight > 0 ? rawLineHeight : 1.1;
    const rawLetterSpacing = Number(overlay.letterSpacing);
    const letterSpacing = Number.isFinite(rawLetterSpacing)
      ? rawLetterSpacing
      : 0;

    let boxWidth = measuredSize?.width ?? 0;
    let boxHeight = measuredSize?.height ?? 0;

    if (boxWidth <= 0 || boxHeight <= 0) {
      const rawText = overlay.text || '';
      const prepared =
        overlay.textTransform === 'capitalize'
          ? rawText.toLowerCase()
          : rawText;
      const displayText = transformText(prepared, overlay.textTransform);
      const lines = displayText.split(/\r?\n/);

      let maxLineWidth = 0;
      if (rawText.length > 0) {
        if (typeof document !== 'undefined') {
          try {
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.font = `${fontWeight} ${fontSize}px "${fontFamily}"`;
              for (const line of lines) {
                const spacingWidth =
                  Math.max(0, line.length - 1) * letterSpacing;
                const lineWidth = Math.max(
                  0,
                  ctx.measureText(line || ' ').width + spacingWidth
                );
                maxLineWidth = Math.max(maxLineWidth, lineWidth);
              }
            }
          } catch {
            maxLineWidth = 0;
          }
        }

        if (maxLineWidth <= 0) {
          maxLineWidth = lines.reduce((max, line) => {
            const spacingWidth = Math.max(0, line.length - 1) * letterSpacing;
            const lineWidth = Math.max(
              0,
              line.length * fontSize * 0.6 + spacingWidth
            );
            return Math.max(max, lineWidth);
          }, 0);
        }
      }

      boxWidth = maxLineWidth + padding * 2;
      boxHeight =
        Math.max(1, lines.length) * fontSize * lineHeight + padding * 2;
    }

    const clampedWidth = Math.min(CANVAS_WIDTH, Math.max(1, boxWidth));
    const clampedHeight = Math.min(CANVAS_HEIGHT, Math.max(1, boxHeight));
    const angleRad = ((Number(overlay.rotation) || 0) * Math.PI) / 180;
    const centerDx =
      (clampedWidth / 2) * Math.cos(angleRad) -
      (clampedHeight / 2) * Math.sin(angleRad);
    const centerDy =
      (clampedWidth / 2) * Math.sin(angleRad) +
      (clampedHeight / 2) * Math.cos(angleRad);

    return {
      x: Math.round(
        Math.max(
          0,
          Math.min(
            CANVAS_WIDTH - (angleRad === 0 ? clampedWidth : 0),
            CANVAS_WIDTH / 2 - centerDx
          )
        )
      ),
      y: Math.round(
        Math.max(
          0,
          Math.min(
            CANVAS_HEIGHT - (angleRad === 0 ? clampedHeight : 0),
            CANVAS_HEIGHT / 2 - centerDy
          )
        )
      )
    };
  }

  public static applyDefaultStyleToOverlay(
    overlay: CoverTextOverlay,
    style: DefaultCoverStyle
  ): CoverTextOverlay {
    return {
      ...overlay,
      fontSize: style.fontSize ?? overlay.fontSize,
      fontFamily: style.fontFamily ?? overlay.fontFamily,
      fontWeight: style.fontWeight ?? overlay.fontWeight,
      color: style.color ?? overlay.color,
      opacity: style.opacity ?? overlay.opacity,
      lineHeight: style.lineHeight ?? overlay.lineHeight,
      letterSpacing: style.letterSpacing ?? overlay.letterSpacing,
      align: style.align ?? overlay.align,
      strokeColor: style.strokeColor ?? overlay.strokeColor,
      strokeWidth: style.strokeWidth ?? overlay.strokeWidth,
      showStroke: style.showStroke ?? overlay.showStroke,
      shadowBlur: style.shadowBlur ?? overlay.shadowBlur,
      shadowColor: style.shadowColor ?? overlay.shadowColor,
      shadowOpacity: style.shadowOpacity ?? overlay.shadowOpacity,
      shadowOffsetX: style.shadowOffsetX ?? overlay.shadowOffsetX,
      shadowOffsetY: style.shadowOffsetY ?? overlay.shadowOffsetY,
      textTransform: style.textTransform ?? overlay.textTransform,
      rotation: style.rotation ?? overlay.rotation,
      showBackground: style.showBackground ?? overlay.showBackground,
      backgroundColor: style.backgroundColor ?? overlay.backgroundColor,
      backgroundOpacity: style.backgroundOpacity ?? overlay.backgroundOpacity,
      backgroundPadding: style.backgroundPadding ?? overlay.backgroundPadding
    };
  }

  public static applyDefaultStyleToOverlays(
    overlays: CoverTextOverlay[],
    style: DefaultCoverStyle,
    targetId?: string | null
  ): CoverTextOverlay[] {
    if (targetId) {
      return overlays.map(o =>
        o.id === targetId ? this.applyDefaultStyleToOverlay(o, style) : o
      );
    }
    return overlays.map(o => this.applyDefaultStyleToOverlay(o, style));
  }

  public static extractDefaultStyleFromOverlay(
    overlay: CoverTextOverlay,
    duration: number = 1.0
  ): DefaultCoverStyle {
    return {
      thumbnailDuration: duration,
      ...normalizeCoverStyle(overlay)
    };
  }

  public static calculateDurationTimeShift(
    prevDuration: number,
    newDuration: number,
    currentTime: number,
    coverEnabled: boolean
  ): number {
    if (!coverEnabled) return currentTime;
    const diff = newDuration - prevDuration;
    return Math.max(0, currentTime + diff);
  }

  public static calculateToggleTimeShift(
    enabling: boolean,
    duration: number,
    currentTime: number
  ): number {
    if (enabling) {
      return currentTime + duration;
    }
    return Math.max(0, currentTime - duration);
  }

  public static calculateScreenshotRequestTimestamp(
    timestamp?: number | null,
    videoFps: number = 30
  ): number | null {
    if (timestamp === undefined || timestamp === null) return null;
    const frameOffset = 3 / (videoFps || 30);
    return Math.max(0, timestamp - frameOffset);
  }
}

export const ThumbnailCompositionCoordinator = CoverCompositionCoordinator;

// Re-export functional aliases for backward compatibility
export const resolveCoverTextStyle =
  CoverCompositionCoordinator.resolveCoverTextStyle.bind(
    CoverCompositionCoordinator
  );
export const resolveThumbnailTextStyle = resolveCoverTextStyle;

export const calculateNextOverlayPosition =
  CoverCompositionCoordinator.calculateNextOverlayPosition.bind(
    CoverCompositionCoordinator
  );

export const mapCoverOverlays =
  CoverCompositionCoordinator.mapCoverOverlays.bind(
    CoverCompositionCoordinator
  );
export const mapThumbnailOverlays = mapCoverOverlays;
