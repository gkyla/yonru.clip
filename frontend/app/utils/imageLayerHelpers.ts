import { normalizeImageCropRect } from '@yonru/remotion/TimelineFramingIndex';
import type {
  ImageCropRect,
  ImageLibraryItem,
  TimelineTrack,
  TimelineTrackItem
} from '../types/clipper';
import { isImageTrack } from './timelineHelpers';

export const IMAGE_CANVAS_WIDTH = 1080;
export const IMAGE_CANVAS_HEIGHT = 1920;
export const IMAGE_MIN_WIDTH = 48;
export const IMAGE_MAX_WIDTH = 2160;
export const IMAGE_GRAB_MARGIN = 40;

/**
 * Normalize any rotation angle in degrees to [-180, 180].
 */
export function normalizeImageRotation(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  let normalized = Math.round(deg) % 360;
  if (normalized > 180) normalized -= 360;
  if (normalized < -180) normalized += 360;
  return normalized === 0 ? 0 : normalized;
}
export function isImageCropRect(value: unknown): value is ImageCropRect {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const x: unknown = Reflect.get(value, 'x');
  const y: unknown = Reflect.get(value, 'y');
  const width: unknown = Reflect.get(value, 'width');
  const height: unknown = Reflect.get(value, 'height');
  return (
    typeof x === 'number' &&
    typeof y === 'number' &&
    typeof width === 'number' &&
    typeof height === 'number'
  );
}

export function areImageCropRectsEqual(
  left: ImageCropRect | undefined,
  right: ImageCropRect | undefined
): boolean {
  if (Object.is(left, right)) return true;
  if (!left || !right) return false;
  return (
    Object.is(left.x, right.x) &&
    Object.is(left.y, right.y) &&
    Object.is(left.width, right.width) &&
    Object.is(left.height, right.height)
  );
}

export const MAX_IMAGE_FILE_BYTES = 20 * 1024 * 1024;

export const SUPPORTED_IMAGE_EXTENSIONS = [
  '.png',
  '.jpg',
  '.jpeg',
  '.webp'
] as const;

export const SUPPORTED_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp'
] as const;

export const IMAGE_INPUT_ACCEPT = [
  ...SUPPORTED_IMAGE_EXTENSIONS,
  ...SUPPORTED_IMAGE_MIME_TYPES
].join(',');

export const normalizeCropRect = normalizeImageCropRect;

export function isValidImageFile(
  file?: {
    name?: string;
    type?: string;
    size?: number;
  } | null
): boolean {
  if (!file || !file.name) return false;
  const lowerName = file.name.trim().toLowerCase();
  const hasSupportedExt = SUPPORTED_IMAGE_EXTENSIONS.some(ext =>
    lowerName.endsWith(ext)
  );
  if (!hasSupportedExt) return false;

  if (typeof file.size === 'number' && Number.isFinite(file.size)) {
    if (file.size <= 0 || file.size > MAX_IMAGE_FILE_BYTES) {
      return false;
    }
  }

  if (file.type) {
    const lowerType = file.type.toLowerCase();
    const isAllowedMime = (
      SUPPORTED_IMAGE_MIME_TYPES as ReadonlyArray<string>
    ).includes(lowerType);
    if (!isAllowedMime) {
      return false;
    }
  }

  return true;
}

export function isCropModified(crop?: Partial<ImageCropRect> | null): boolean {
  if (!crop) return false;
  const norm = normalizeCropRect(crop);
  return (
    norm.x > 0.001 ||
    norm.y > 0.001 ||
    norm.width < 0.999 ||
    norm.height < 0.999
  );
}

export function computeEffectiveAspectRatio(
  naturalWidth: number,
  naturalHeight: number,
  crop?: Partial<ImageCropRect> | null
): number {
  const safeNatW =
    Number.isFinite(naturalWidth) && naturalWidth > 0 ? naturalWidth : 1080;
  const safeNatH =
    Number.isFinite(naturalHeight) && naturalHeight > 0 ? naturalHeight : 1080;
  const c = normalizeCropRect(crop);
  return (safeNatW * c.width) / (safeNatH * c.height);
}

export function clampImageWidth(width: number): number {
  if (!Number.isFinite(width)) return 540;
  return Math.max(
    IMAGE_MIN_WIDTH,
    Math.min(IMAGE_MAX_WIDTH, Math.round(width))
  );
}

export function computeProportionalImageHeight(
  width: number,
  naturalWidth: number,
  naturalHeight: number,
  crop?: Partial<ImageCropRect> | null
): number {
  const safeWidth = Math.max(1, Number(width) || IMAGE_MIN_WIDTH);
  const aspect = computeEffectiveAspectRatio(naturalWidth, naturalHeight, crop);
  return Math.max(1, Math.round(safeWidth / aspect));
}

export function clampImagePosition(
  x: number,
  y: number,
  width: number,
  height: number
): { x: number; y: number } {
  const safeW = Math.max(1, Number(width) || IMAGE_MIN_WIDTH);
  const safeH = Math.max(1, Number(height) || IMAGE_MIN_WIDTH);
  const marginX = Math.min(IMAGE_GRAB_MARGIN, safeW);
  const marginY = Math.min(IMAGE_GRAB_MARGIN, safeH);
  const minX = marginX - safeW;
  const maxX = IMAGE_CANVAS_WIDTH - marginX;
  const minY = marginY - safeH;
  const maxY = IMAGE_CANVAS_HEIGHT - marginY;
  const safeX = Number.isFinite(x) ? x : 0;
  const safeY = Number.isFinite(y) ? y : 0;
  return {
    x: Math.round(Math.max(minX, Math.min(maxX, safeX))),
    y: Math.round(Math.max(minY, Math.min(maxY, safeY)))
  };
}

export function computeCenterImageBox(
  width: number,
  height: number
): { x: number; y: number } {
  const safeW = Math.max(1, Number(width) || 540);
  const safeH = Math.max(1, Number(height) || 540);
  return {
    x: Math.round((IMAGE_CANVAS_WIDTH - safeW) / 2),
    y: Math.round((IMAGE_CANVAS_HEIGHT - safeH) / 2)
  };
}

export function computeInitialImagePlacement(
  naturalWidth: number,
  naturalHeight: number,
  crop?: Partial<ImageCropRect> | null
): {
  x: number;
  y: number;
  width: number;
  height: number;
  crop?: ImageCropRect;
} {
  const safeNatW =
    Number.isFinite(naturalWidth) && naturalWidth > 0 ? naturalWidth : 540;
  const safeNatH =
    Number.isFinite(naturalHeight) && naturalHeight > 0 ? naturalHeight : 540;
  const normCrop = normalizeCropRect(crop);
  const effW = safeNatW * normCrop.width;
  const effH = safeNatH * normCrop.height;

  const maxInitialW = IMAGE_CANVAS_WIDTH / 2; // 540
  const maxInitialH = IMAGE_CANVAS_HEIGHT / 2; // 960

  let width: number;
  if (effW <= maxInitialW && effH <= maxInitialH && effW >= IMAGE_MIN_WIDTH) {
    width = clampImageWidth(effW);
  } else {
    const scale = Math.min(maxInitialW / effW, maxInitialH / effH);
    width = clampImageWidth(effW * scale);
  }

  const height = computeProportionalImageHeight(
    width,
    safeNatW,
    safeNatH,
    normCrop
  );
  const { x, y } = computeCenterImageBox(width, height);

  return {
    x,
    y,
    width,
    height,
    ...(isCropModified(normCrop) ? { crop: normCrop } : {})
  };
}

export function applyCropInPlace(
  item: Pick<
    TimelineTrackItem,
    'x' | 'y' | 'width' | 'height' | 'naturalWidth' | 'naturalHeight' | 'crop'
  >,
  nextCrop: Partial<ImageCropRect> | null
): {
  x: number;
  y: number;
  width: number;
  height: number;
  crop: ImageCropRect | undefined;
} {
  const natW = Number(item.naturalWidth) || Number(item.width) || 540;
  const natH = Number(item.naturalHeight) || Number(item.height) || 540;
  const oldCrop = normalizeCropRect(item.crop);
  const oldW = Math.max(IMAGE_MIN_WIDTH, Number(item.width) || 540);
  const oldH =
    Number(item.height) ||
    computeProportionalImageHeight(oldW, natW, natH, oldCrop);

  const fullVisualW = oldW / oldCrop.width;
  const fullVisualH = oldH / oldCrop.height;
  const currentX = Number.isFinite(item.x)
    ? Number(item.x)
    : Math.round((IMAGE_CANVAS_WIDTH - oldW) / 2);
  const currentY = Number.isFinite(item.y)
    ? Number(item.y)
    : Math.round((IMAGE_CANVAS_HEIGHT - oldH) / 2);

  const fullOriginX = currentX - oldCrop.x * fullVisualW;
  const fullOriginY = currentY - oldCrop.y * fullVisualH;

  const targetCrop = nextCrop
    ? normalizeCropRect(nextCrop)
    : { x: 0, y: 0, width: 1, height: 1 };
  const width = clampImageWidth(fullVisualW * targetCrop.width);
  const height = computeProportionalImageHeight(width, natW, natH, targetCrop);
  const rawX = fullOriginX + targetCrop.x * fullVisualW;
  const rawY = fullOriginY + targetCrop.y * fullVisualH;
  const clamped = clampImagePosition(rawX, rawY, width, height);

  return {
    x: clamped.x,
    y: clamped.y,
    width,
    height,
    crop: isCropModified(targetCrop) ? targetCrop : undefined
  };
}

export function computeFitWidthImageBox(
  naturalWidth: number,
  naturalHeight: number,
  crop?: Partial<ImageCropRect> | null
): { x: number; y: number; width: number; height: number } {
  const width = IMAGE_CANVAS_WIDTH;
  const height = computeProportionalImageHeight(
    width,
    naturalWidth,
    naturalHeight,
    crop
  );
  return {
    ...computeCenterImageBox(width, height),
    width,
    height
  };
}

export function computeFillCanvasImageBox(
  naturalWidth: number,
  naturalHeight: number,
  crop?: Partial<ImageCropRect> | null
): { x: number; y: number; width: number; height: number } {
  const aspect = computeEffectiveAspectRatio(naturalWidth, naturalHeight, crop);
  const coverWidth = Math.max(
    IMAGE_CANVAS_WIDTH,
    Math.round(IMAGE_CANVAS_HEIGHT * aspect)
  );
  const width = clampImageWidth(coverWidth);
  const height = computeProportionalImageHeight(
    width,
    naturalWidth,
    naturalHeight,
    crop
  );
  return {
    ...computeCenterImageBox(width, height),
    width,
    height
  };
}

function getAssetPathname(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string' || !rawUrl) return '';
  const noQuery = rawUrl.split('?')[0]?.split('#')[0] ?? '';
  const idx = noQuery.indexOf('/assets/');
  return idx >= 0 ? noQuery.slice(idx) : noQuery;
}

function reconcileImageItemWithAsset(
  item: TimelineTrackItem,
  asset: ImageLibraryItem
): TimelineTrackItem {
  const curWidth = clampImageWidth(Number(item.width) || 540);
  const nextHeight = computeProportionalImageHeight(
    curWidth,
    asset.width,
    asset.height,
    item.crop
  );
  if (
    item.assetId === asset.id &&
    item.name === asset.name &&
    item.src === asset.src &&
    item.width === curWidth &&
    item.height === nextHeight &&
    item.naturalWidth === asset.width &&
    item.naturalHeight === asset.height
  ) {
    return item;
  }
  return {
    ...item,
    assetId: asset.id,
    name: asset.name,
    src: asset.src,
    width: curWidth,
    height: nextHeight,
    naturalWidth: asset.width,
    naturalHeight: asset.height
  };
}

function reconcileTracksWithAssetLookup(
  tracks: TimelineTrack[],
  findAsset: (item: TimelineTrackItem) => ImageLibraryItem | undefined
): TimelineTrack[] {
  if (!Array.isArray(tracks) || tracks.length === 0) {
    return tracks;
  }

  let nextTracks: TimelineTrack[] | null = null;

  for (let tIdx = 0; tIdx < tracks.length; tIdx++) {
    const track = tracks[tIdx];
    if (!track || !isImageTrack(track) || track.items.length === 0) {
      if (nextTracks && track) nextTracks.push(track);
      continue;
    }

    let nextItems: TimelineTrackItem[] | null = null;
    for (let iIdx = 0; iIdx < track.items.length; iIdx++) {
      const item = track.items[iIdx];
      if (!item) continue;
      const asset = findAsset(item);
      const updated = asset ? reconcileImageItemWithAsset(item, asset) : item;
      if (updated !== item) {
        const itemsCopy: TimelineTrackItem[] =
          nextItems ?? track.items.slice(0, iIdx);
        itemsCopy.push(updated);
        nextItems = itemsCopy;
      } else if (nextItems) {
        nextItems.push(item);
      }
    }

    if (nextItems) {
      if (!nextTracks) {
        nextTracks = tracks.slice(0, tIdx);
      }
      nextTracks.push({ ...track, items: nextItems });
    } else if (nextTracks) {
      nextTracks.push(track);
    }
  }

  return nextTracks ?? tracks;
}

export function reconcileReplacedImageAsset(
  tracks: TimelineTrack[],
  replacedItem: ImageLibraryItem
): TimelineTrack[] {
  const targetPath = getAssetPathname(replacedItem.url || replacedItem.src);
  return reconcileTracksWithAssetLookup(tracks, item => {
    if (item.assetId && item.assetId === replacedItem.id) {
      return replacedItem;
    }
    if (targetPath && getAssetPathname(item.src) === targetPath) {
      return replacedItem;
    }
    return undefined;
  });
}

export function reconcileTracksWithImageLibrary(
  tracks: TimelineTrack[],
  libraryItems: ReadonlyArray<ImageLibraryItem>
): TimelineTrack[] {
  if (
    !Array.isArray(tracks) ||
    tracks.length === 0 ||
    !Array.isArray(libraryItems) ||
    libraryItems.length === 0
  ) {
    return tracks;
  }

  const byId = new Map<string, ImageLibraryItem>();
  const byPath = new Map<string, ImageLibraryItem>();
  for (const libItem of libraryItems) {
    if (libItem.id && !byId.has(libItem.id)) {
      byId.set(libItem.id, libItem);
    }
    const libPath = getAssetPathname(libItem.url || libItem.src);
    if (libPath && !byPath.has(libPath)) {
      byPath.set(libPath, libItem);
    }
  }

  return reconcileTracksWithAssetLookup(tracks, item => {
    if (item.assetId) {
      const byIdMatch = byId.get(item.assetId);
      if (byIdMatch) return byIdMatch;
    }
    const itemPath = getAssetPathname(item.src);
    return itemPath ? byPath.get(itemPath) : undefined;
  });
}

const ROTATE_CURSOR_PATH =
  'M5.4 11.6A8.6 8.6 0 0 1 18.6 11.6L20.1 10.3L20.5 15.5L15.4 14.3L16.9 13A6.4 6.4 0 0 0 7.1 13L8.6 14.3L3.5 15.5L3.9 10.3Z';

export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return true;
  const nav = navigator as Navigator & {
    userAgentData?: { platform?: string };
  };
  const platform =
    nav.userAgentData?.platform ||
    navigator.platform ||
    navigator.userAgent ||
    '';
  return /mac|iphone|ipad|ipod/i.test(platform);
}

/**
 * Build an OS-styled curved double-headed rotation arrow CSS cursor value.
 * Uses black fill + crisp white border on macOS, and white fill + crisp
 * black border on Windows/Linux.
 */
export function buildImageRotateCursor(isMac = isMacPlatform()): string {
  const fill = isMac ? '#000000' : '#ffffff';
  const outline = isMac ? '#ffffff' : '#000000';
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24'><path d='${ROTATE_CURSOR_PATH}' fill='none' stroke='${outline}' stroke-width='2.6' stroke-linejoin='round'/><path d='${ROTATE_CURSOR_PATH}' fill='${fill}'/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 12, grab`;
}
