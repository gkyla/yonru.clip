// @vitest-environment nuxt
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { ref, nextTick } from 'vue';
import { useInteractiveImage } from '../../app/composables/useInteractiveImage';
import { useClipperState } from '../../app/composables/useClipperState';
import { useSnappingGuides } from '../../app/composables/useSnappingGuides';
import type { TimelineTrackItem } from '../../app/types/clipper';

describe('useInteractiveImage composable', () => {
  const createKonvaNodeMock = (initial: {
    x: number;
    y: number;
    width: number;
    height: number;
    scaleX?: number;
    scaleY?: number;
  }) => {
    let x = initial.x;
    let y = initial.y;
    let width = initial.width;
    let height = initial.height;
    let scaleX = initial.scaleX ?? 1;
    let scaleY = initial.scaleY ?? 1;
    const batchDraw = vi.fn();
    return {
      x: vi.fn((val?: number) => {
        if (typeof val === 'number') {
          x = val;
        }
        return x;
      }),
      y: vi.fn((val?: number) => {
        if (typeof val === 'number') {
          y = val;
        }
        return y;
      }),
      width: vi.fn((val?: number) => {
        if (typeof val === 'number') {
          width = val;
        }
        return width;
      }),
      height: vi.fn((val?: number) => {
        if (typeof val === 'number') {
          height = val;
        }
        return height;
      }),
      scaleX: vi.fn((val?: number) => {
        if (typeof val === 'number') {
          scaleX = val;
        }
        return scaleX;
      }),
      scaleY: vi.fn((val?: number) => {
        if (typeof val === 'number') {
          scaleY = val;
        }
        return scaleY;
      }),
      position: vi.fn((pos?: { x: number; y: number }) => {
        if (pos) {
          x = pos.x;
          y = pos.y;
        }
        return { x, y };
      }),
      getLayer: vi.fn(() => ({ batchDraw })),
      batchDraw
    };
  };

  beforeEach(() => {
    const state = useClipperState();
    const snapping = useSnappingGuides();
    snapping.isSnappingEnabled.value = true;
    snapping.clearGuides();
    state.activeSafeZone.value = 'none';
    state.coverEnabled.value = false;
    state.coverDuration.value = 0;
    state.thumbnailEnabled.value = false;
    state.thumbnailDuration.value = 0;
    state.currentTime.value = 1;
    state.selectedTimelineItem.value = null;
    state.timelineTracks.value = [
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      { id: 'image', name: 'Image 1', type: 'image', items: [] },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ];
  });

  it('orders visible Image Tracks bottom-to-top, excludes hidden tracks, and honors Cover Slide offset', () => {
    const state = useClipperState();
    state.coverEnabled.value = true;
    state.coverDuration.value = 3;
    state.currentTime.value = 4.5; // 1.5s into video

    const lowerImg: TimelineTrackItem = {
      id: 'img-low',
      type: 'image',
      start: 0,
      duration: 5,
      x: 100,
      y: 200,
      width: 300,
      height: 300
    };
    const upperImg: TimelineTrackItem = {
      id: 'img-top',
      type: 'image',
      start: 1,
      duration: 4,
      x: 200,
      y: 300,
      width: 300,
      height: 300
    };
    const hiddenImg: TimelineTrackItem = {
      id: 'img-hidden',
      type: 'image',
      start: 0,
      duration: 6,
      x: 50,
      y: 50,
      width: 200,
      height: 200
    };

    state.timelineTracks.value = [
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      {
        id: 'image-3',
        name: 'Image 3',
        type: 'image',
        hidden: true,
        items: [hiddenImg]
      },
      { id: 'image-2', name: 'Image 2', type: 'image', items: [upperImg] },
      { id: 'image', name: 'Image 1', type: 'image', items: [lowerImg] },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ];

    const imageState = useInteractiveImage(ref(null));

    expect(imageState.hasVisibleTimelineImageItems.value).toBe(true);
    expect(imageState.activeImageItems.value.map(i => i.id)).toEqual([
      'img-low',
      'img-top'
    ]);

    // Inside Cover Slide window (t = 2.0 < 3.0), image items starting at video t=0 are inactive
    state.currentTime.value = 2.0;
    expect(imageState.activeImageItems.value).toEqual([]);
  });

  it('commits history once per drag gesture, snaps, clamps off-canvas grab margin, and clears guides on drag end', () => {
    const state = useClipperState();
    const commitSpy = vi.spyOn(state, 'commitToHistory');
    const imgItem: TimelineTrackItem = {
      id: 'img-drag',
      type: 'image',
      start: 0,
      duration: 5,
      x: 340,
      y: 760,
      width: 400,
      height: 400,
      naturalWidth: 400,
      naturalHeight: 400
    };
    state.timelineTracks.value = [
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      { id: 'image', name: 'Image 1', type: 'image', items: [imgItem] },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ];

    const imageState = useInteractiveImage(ref(null));
    const node = createKonvaNodeMock({
      x: 345,
      y: 765,
      width: 400,
      height: 400
    });

    imageState.onImageDragStart({ target: node }, imgItem);
    expect(state.selectedTimelineItem.value?.id).toBe('img-drag');
    expect(commitSpy).toHaveBeenCalledTimes(1);

    // Near center (x=345 -> centerX=545, within 20px of 540 -> snaps to 340)
    imageState.onImageDragMove(
      { target: node, evt: { altKey: false } },
      imgItem
    );
    expect(imgItem.x).toBe(340);
    expect(imgItem.y).toBe(760);

    // Drag far off-screen left with Alt bypass -> clamped to 40 - 400 = -360
    node.x(-900);
    node.y(-900);
    imageState.onImageDragMove(
      { target: node, evt: { altKey: true } },
      imgItem
    );
    expect(node.x()).toBe(-360);
    expect(node.y()).toBe(-360);
    expect(imgItem.x).toBe(-360);

    imageState.onImageDragEnd({ target: node }, imgItem);
    expect(commitSpy).toHaveBeenCalledTimes(1);
    expect(useSnappingGuides().activeGuides.value).toEqual({});
    commitSpy.mockRestore();
  });

  it('commits history once per transform gesture, preserves cropped aspect ratio, and enforces [48, 2160] width bounds', () => {
    const state = useClipperState();
    const commitSpy = vi.spyOn(state, 'commitToHistory');
    const imgItem: TimelineTrackItem = {
      id: 'img-scale',
      type: 'image',
      start: 0,
      duration: 5,
      x: 200,
      y: 400,
      width: 400,
      height: 200,
      naturalWidth: 1600,
      naturalHeight: 800,
      crop: { x: 0, y: 0, width: 0.5, height: 1 } // effective natural 800x800 => 1:1 ratio!
    };
    state.timelineTracks.value = [
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      { id: 'image', name: 'Image 1', type: 'image', items: [imgItem] },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ];

    const imageState = useInteractiveImage(ref(null));
    const node = createKonvaNodeMock({
      x: 200,
      y: 400,
      width: 400,
      height: 400,
      scaleX: 1.5,
      scaleY: 1.5
    });

    imageState.onImageTransformStart({ target: node }, imgItem);
    expect(commitSpy).toHaveBeenCalledTimes(1);

    imageState.onImageTransform({ target: node }, imgItem);
    expect(node.scaleX()).toBe(1);
    expect(node.scaleY()).toBe(1);
    expect(imgItem.width).toBe(600);
    expect(imgItem.height).toBe(600);
    expect(node.width()).toBe(600);
    expect(node.height()).toBe(600);

    imageState.onImageTransformEnd({ target: node }, imgItem);
    expect(commitSpy).toHaveBeenCalledTimes(1);
    expect(node.batchDraw).toHaveBeenCalled();

    // boundBoxFunc clamps min 48 and max 2160
    const oldBox = { x: 100, y: 100, width: 200, height: 200, rotation: 0 };
    expect(
      imageState.imageTransformerBoundBoxFunc(oldBox, {
        x: 100,
        y: 100,
        width: 30,
        height: 30,
        rotation: 0
      })
    ).toBe(oldBox);
    expect(
      imageState.imageTransformerBoundBoxFunc(oldBox, {
        x: 100,
        y: 100,
        width: 2200,
        height: 2200,
        rotation: 0
      })
    ).toBe(oldBox);
    const validBox = { x: 100, y: 100, width: 500, height: 500, rotation: 0 };
    expect(imageState.imageTransformerBoundBoxFunc(oldBox, validBox)).toBe(
      validBox
    );
    commitSpy.mockRestore();
  });

  it('syncs Konva image Transformer when an active image layer is selected', async () => {
    const state = useClipperState();
    const imgItem: TimelineTrackItem = {
      id: 'img-sel',
      type: 'image',
      start: 0,
      duration: 5,
      x: 270,
      y: 690,
      width: 540,
      height: 540
    };
    state.timelineTracks.value = [
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      { id: 'image', name: 'Image 1', type: 'image', items: [imgItem] },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ];

    const foundNode = { id: 'konva-rect' };
    const nodesMock = vi.fn();
    const forceUpdateMock = vi.fn();
    const batchDrawMock = vi.fn();
    const findOneMock = vi.fn(() => foundNode);
    const transformerRef = ref({
      getNode: () => ({
        getStage: () => ({ findOne: findOneMock }),
        nodes: nodesMock,
        forceUpdate: forceUpdateMock,
        getLayer: () => ({ batchDraw: batchDrawMock })
      })
    });

    const imageState = useInteractiveImage(transformerRef);
    imageState.selectImageItem(imgItem);
    await nextTick();
    await nextTick();

    expect(imageState.isTimelineImageActiveAndSelected.value).toBe(true);
    expect(findOneMock).toHaveBeenCalledWith('.img-img-sel');
    expect(nodesMock).toHaveBeenCalledWith([foundNode]);
    expect(forceUpdateMock).toHaveBeenCalled();
    expect(batchDrawMock).toHaveBeenCalled();
  });

  it('persists normalized rotation, snaps to 15deg on Shift, and tracks active rotation drag state', () => {
    const state = useClipperState();
    const imgItem = {
      id: 'img-rot',
      type: 'image' as const,
      start: 0,
      duration: 5,
      x: 100,
      y: 200,
      width: 400,
      height: 400,
      naturalWidth: 400,
      naturalHeight: 400,
      rotation: 0
    };
    state.timelineTracks.value = [
      { id: 'image', name: 'Image 1', type: 'image', items: [imgItem] }
    ];
    state.currentTime.value = 1;

    const imageState = useInteractiveImage(ref(null));
    let currentX = 300;
    let currentY = 400;
    let currentW = 400;
    let currentH = 400;
    let currentScaleX = 1;
    let currentScaleY = 1;
    let currentRot = 277;

    const mockNode = {
      x: (v?: number) => (v !== undefined ? (currentX = v) : currentX),
      y: (v?: number) => (v !== undefined ? (currentY = v) : currentY),
      width: (v?: number) => (v !== undefined ? (currentW = v) : currentW),
      height: (v?: number) => (v !== undefined ? (currentH = v) : currentH),
      scaleX: (v?: number) =>
        v !== undefined ? (currentScaleX = v) : currentScaleX,
      scaleY: (v?: number) =>
        v !== undefined ? (currentScaleY = v) : currentScaleY,
      rotation: (v?: number) =>
        v !== undefined ? (currentRot = v) : currentRot,
      offsetX: (v?: number) => (v !== undefined ? v : 200),
      offsetY: (v?: number) => (v !== undefined ? v : 200),
      position: (pos?: { x: number; y: number }) => {
        if (pos) {
          currentX = pos.x;
          currentY = pos.y;
        }
        return { x: currentX, y: currentY };
      },
      getLayer: () => ({ batchDraw: vi.fn() })
    };

    imageState.onImageTransformStart({ target: mockNode }, imgItem);
    imageState.onImageTransform(
      { target: mockNode, evt: { shiftKey: true } },
      imgItem
    );

    expect(imgItem.rotation).toBe(-90);
    expect(imageState.isRotatingImage.value).toBe(true);
    expect(imgItem.x).toBe(100);
    expect(imgItem.y).toBe(200);

    imageState.onImageTransformEnd({ target: mockNode }, imgItem);
    expect(imageState.isRotatingImage.value).toBe(false);
  });

  it('frames canvas drag and transform gestures through the mutation seam without mid-gesture persistence bumps or redundant transformer re-attach', async () => {
    const state = useClipperState();
    const imgItem: TimelineTrackItem = {
      id: 'img-gesture',
      type: 'image',
      start: 0,
      duration: 5,
      x: 200,
      y: 400,
      width: 400,
      height: 400,
      naturalWidth: 400,
      naturalHeight: 400
    };
    state.hydrateTimelineTracks([
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      { id: 'image', name: 'Image 1', type: 'image', items: [imgItem] },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ]);

    const foundNode = { id: 'konva-img-gesture' };
    const nodesMock = vi.fn();
    const forceUpdateMock = vi.fn();
    const batchDrawMock = vi.fn();
    const findOneMock = vi.fn(() => foundNode);
    const transformerRef = ref({
      getNode: () => ({
        getStage: () => ({ findOne: findOneMock }),
        nodes: nodesMock,
        forceUpdate: forceUpdateMock,
        getLayer: () => ({ batchDraw: batchDrawMock })
      })
    });

    const imageState = useInteractiveImage(transformerRef);
    imageState.selectImageItem(imgItem);
    await nextTick();
    await nextTick();

    nodesMock.mockClear();
    forceUpdateMock.mockClear();

    const startPersistRev = state.timelinePersistenceRevision.value;
    const startImageRev = state.timelineTrackRevisions.value.image;
    const node = createKonvaNodeMock({
      x: 200,
      y: 400,
      width: 400,
      height: 400,
      scaleX: 1.1,
      scaleY: 1.1
    });

    imageState.onImageDragStart({ target: node }, imgItem);
    expect(state.canvasGestureActive.value).toBe(true);
    expect(state.isDraggingTimelineItem.value).toBe(false);

    for (let i = 1; i <= 10; i++) {
      node.position({ x: 200 + i * 25, y: 400 + i * 25 });
      imageState.onImageDragMove(
        { target: node, evt: { altKey: true } },
        imgItem
      );
      await nextTick();
    }

    expect(state.timelineTrackRevisions.value.image).toBe(startImageRev + 10);
    expect(state.timelinePersistenceRevision.value).toBe(startPersistRev);
    expect(forceUpdateMock).not.toHaveBeenCalled();

    imageState.onImageDragEnd({ target: node }, imgItem);
    expect(state.canvasGestureActive.value).toBe(false);
    expect(state.timelinePersistenceRevision.value).toBe(startPersistRev + 1);

    const midPersistRev = state.timelinePersistenceRevision.value;
    const midImageRev = state.timelineTrackRevisions.value.image;
    imageState.onImageTransformStart({ target: node }, imgItem);
    expect(state.canvasGestureActive.value).toBe(true);
    for (let i = 1; i <= 5; i++) {
      node.scaleX(1.05);
      imageState.onImageTransform({ target: node }, imgItem);
      await nextTick();
    }
    expect(state.timelineTrackRevisions.value.image).toBeGreaterThan(
      midImageRev
    );
    expect(state.timelinePersistenceRevision.value).toBe(midPersistRev);
    expect(forceUpdateMock).not.toHaveBeenCalled();

    imageState.onImageTransformEnd({ target: node }, imgItem);
    expect(state.canvasGestureActive.value).toBe(false);
    expect(state.timelinePersistenceRevision.value).toBe(midPersistRev + 1);
  });
});
