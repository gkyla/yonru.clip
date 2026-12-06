import { describe, it, expect } from 'vitest';
import {
  MAX_IMAGE_FILE_BYTES,
  isValidImageFile,
  isCropModified,
  computeProportionalImageHeight,
  computeInitialImagePlacement,
  applyCropInPlace,
  clampImagePosition,
  clampImageWidth,
  computeCenterImageBox,
  computeFitWidthImageBox,
  computeFillCanvasImageBox,
  reconcileReplacedImageAsset,
  reconcileTracksWithImageLibrary,
  buildImageRotateCursor
} from '../../app/utils/imageLayerHelpers';
import type { ImageLibraryItem, TimelineTrack } from '../../app/types/clipper';

describe('imageLayerHelpers', () => {
  it('validates static raster image files and enforces the 20 MB upload cap', () => {
    expect(
      isValidImageFile({ name: 'logo.png', type: 'image/png', size: 1024 })
    ).toBe(true);
    expect(
      isValidImageFile({ name: 'photo.JPEG', type: 'image/jpeg', size: 2048 })
    ).toBe(true);
    expect(
      isValidImageFile({ name: 'card.webp', type: 'image/webp', size: 512 })
    ).toBe(true);
    expect(
      isValidImageFile({ name: 'exact.png', size: MAX_IMAGE_FILE_BYTES })
    ).toBe(true);

    // Rejects GIF, SVG, video, zero-byte, and > 20 MB files
    expect(
      isValidImageFile({ name: 'anim.gif', type: 'image/gif', size: 512 })
    ).toBe(false);
    expect(
      isValidImageFile({ name: 'icon.svg', type: 'image/svg+xml', size: 512 })
    ).toBe(false);
    expect(
      isValidImageFile({ name: 'clip.mp4', type: 'video/mp4', size: 512 })
    ).toBe(false);
    expect(
      isValidImageFile({ name: 'empty.png', type: 'image/png', size: 0 })
    ).toBe(false);
    expect(
      isValidImageFile({
        name: 'huge.png',
        type: 'image/png',
        size: MAX_IMAGE_FILE_BYTES + 1
      })
    ).toBe(false);
  });

  it('computes initial centered 50% placement proportionally without upscaling small crisp assets', () => {
    // Large 1920x1080 fits within 540x960 -> 540x304 centered
    expect(computeInitialImagePlacement(1920, 1080)).toEqual({
      x: 270,
      y: 808,
      width: 540,
      height: 304
    });

    // Small 200x100 stays 200x100 (not upscaled), centered at (440, 910)
    expect(computeInitialImagePlacement(200, 100)).toEqual({
      x: 440,
      y: 910,
      width: 200,
      height: 100
    });

    // Tall portrait 1000x3000 fits within 540x960 -> 320x960 centered
    expect(computeInitialImagePlacement(1000, 3000)).toEqual({
      x: 380,
      y: 480,
      width: 320,
      height: 960
    });

    // Cropped region 50% width of 1000x1000 -> effective 500x1000 -> fits height 960 -> 480x960
    const cropped = computeInitialImagePlacement(1000, 1000, {
      x: 0.25,
      y: 0,
      width: 0.5,
      height: 1
    });
    expect(cropped).toEqual({
      x: 300,
      y: 480,
      width: 480,
      height: 960,
      crop: { x: 0.25, y: 0, width: 0.5, height: 1 }
    });
  });

  it('clamps resize width to [48, 2160], maintains >= 40px grab margin, and crops/resets in place', () => {
    expect(clampImageWidth(10)).toBe(48);
    expect(clampImageWidth(3000)).toBe(2160);
    expect(
      computeProportionalImageHeight(540, 1000, 500, {
        x: 0,
        y: 0,
        width: 0.5,
        height: 1
      })
    ).toBe(540);

    // 40px grab margin allows partial off-canvas overhang without losing handle
    expect(clampImagePosition(-500, -500, 200, 100)).toEqual({
      x: -160,
      y: -60
    });
    expect(clampImagePosition(2000, 3000, 200, 100)).toEqual({
      x: 1040,
      y: 1880
    });

    expect(isCropModified(null)).toBe(false);
    expect(isCropModified({ x: 0, y: 0, width: 1, height: 1 })).toBe(false);
    expect(isCropModified({ x: 0.1, y: 0, width: 0.9, height: 1 })).toBe(true);

    // Crop placed 400x200 box to left 50% (visual scale preserved: width becomes 200, height stays 200)
    const croppedInPlace = applyCropInPlace(
      {
        x: 100,
        y: 200,
        width: 400,
        height: 200,
        naturalWidth: 800,
        naturalHeight: 400
      },
      { x: 0.25, y: 0, width: 0.5, height: 1 }
    );
    expect(croppedInPlace).toEqual({
      x: 200,
      y: 200,
      width: 200,
      height: 200,
      crop: { x: 0.25, y: 0, width: 0.5, height: 1 }
    });

    // Resetting crop restores original 400x200 frame around that region
    const reset = applyCropInPlace(
      { ...croppedInPlace, naturalWidth: 800, naturalHeight: 400 },
      null
    );
    expect(reset).toEqual({
      x: 100,
      y: 200,
      width: 400,
      height: 200,
      crop: undefined
    });
  });

  it('computes Center / Fit Width / Fill Canvas layout helpers and reconciles replaced assets without distortion', () => {
    expect(computeCenterImageBox(400, 200)).toEqual({ x: 340, y: 860 });
    expect(computeFitWidthImageBox(1600, 800)).toEqual({
      x: 0,
      y: 690,
      width: 1080,
      height: 540
    });
    // Square 1000x1000 filling 1080x1920 scales width to 1920 -> 1920x1920 centered at x=-420, y=0
    expect(computeFillCanvasImageBox(1000, 1000)).toEqual({
      x: -420,
      y: 0,
      width: 1920,
      height: 1920
    });

    const tracks: TimelineTrack[] = [
      {
        id: 'image',
        name: 'Image 1',
        type: 'image',
        items: [
          {
            id: 'i1',
            assetId: 'asset-1',
            type: 'image',
            name: 'old.png',
            src: 'http://localhost:8000/assets/image_library/badge.png?t=100',
            start: 0,
            duration: 5,
            width: 400,
            height: 400,
            naturalWidth: 200,
            naturalHeight: 200
          }
        ]
      }
    ];

    const replaced: ImageLibraryItem = {
      id: 'asset-1',
      name: 'badge.png',
      filename: 'badge.png',
      url: '/assets/image_library/badge.png',
      src: 'http://localhost:8000/assets/image_library/badge.png?t=200',
      width: 800,
      height: 400,
      size: 4096
    };

    const reconciled = reconcileReplacedImageAsset(tracks, replaced);
    const updatedItem = reconciled[0]!.items[0]!;
    expect(updatedItem.src).toBe(replaced.src);
    expect(updatedItem.naturalWidth).toBe(800);
    expect(updatedItem.naturalHeight).toBe(400);
    expect(updatedItem.width).toBe(400);
    expect(updatedItem.height).toBe(200);
  });

  it('returns the exact original tracks reference when Image Library reconciliation is a no-op', () => {
    const emptyImageClip: TimelineTrack[] = [
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      { id: 'image', name: 'Image 1', type: 'image', items: [] },
      { id: 'video', name: 'Main Video', type: 'video', items: [] }
    ];
    const libraryEntry: ImageLibraryItem = {
      id: 'asset-1',
      name: 'badge.png',
      filename: 'badge.png',
      url: '/assets/image_library/badge.png',
      src: 'http://localhost:8000/assets/image_library/badge.png?t=200',
      width: 800,
      height: 400,
      size: 4096
    };

    expect(reconcileReplacedImageAsset(emptyImageClip, libraryEntry)).toBe(
      emptyImageClip
    );
    expect(
      reconcileTracksWithImageLibrary(emptyImageClip, [libraryEntry])
    ).toBe(emptyImageClip);

    const syncedTracks: TimelineTrack[] = [
      {
        id: 'image',
        name: 'Image 1',
        type: 'image',
        items: [
          {
            id: 'i1',
            assetId: 'asset-1',
            type: 'image',
            name: 'badge.png',
            src: 'http://localhost:8000/assets/image_library/badge.png?t=200',
            start: 0,
            duration: 5,
            width: 400,
            height: 200,
            naturalWidth: 800,
            naturalHeight: 400
          }
        ]
      }
    ];

    expect(reconcileReplacedImageAsset(syncedTracks, libraryEntry)).toBe(
      syncedTracks
    );
    expect(reconcileTracksWithImageLibrary(syncedTracks, [libraryEntry])).toBe(
      syncedTracks
    );
  });

  it('builds OS-matched curved rotation cursor data URIs for macOS and Windows/Linux', () => {
    const macCursor = buildImageRotateCursor(true);
    expect(macCursor).toMatch(
      /^url\("data:image\/svg\+xml,[^"]+"\) 12 12, grab$/
    );
    expect(macCursor).toContain("fill%3D'%23000000'");
    expect(macCursor).toContain("stroke%3D'%23ffffff'");

    const nonMacCursor = buildImageRotateCursor(false);
    expect(nonMacCursor).toMatch(
      /^url\("data:image\/svg\+xml,[^"]+"\) 12 12, grab$/
    );
    expect(nonMacCursor).toContain("fill%3D'%23ffffff'");
    expect(nonMacCursor).toContain("stroke%3D'%23000000'");
  });
});
