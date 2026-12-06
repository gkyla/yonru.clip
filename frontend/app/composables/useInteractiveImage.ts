import {
  computed,
  getCurrentScope,
  nextTick,
  onScopeDispose,
  ref,
  watch
} from 'vue';
import { useClipperState } from './useClipperState';
import { useSnappingGuides } from './useSnappingGuides';
import type { TimelineGestureHandle } from '../utils/timelineMutationEngine';
import {
  isImageTrack,
  isTimelineItemActiveAtTime
} from '../utils/timelineHelpers';
import {
  IMAGE_MAX_WIDTH,
  IMAGE_MIN_WIDTH,
  clampImagePosition,
  clampImageWidth,
  computeProportionalImageHeight,
  normalizeImageRotation
} from '../utils/imageLayerHelpers';
import type { TimelineTrack, TimelineTrackItem } from '../types/clipper';

export interface KonvaLayerLike {
  batchDraw: () => void;
}

export interface KonvaNodeLike {
  x: (val?: number) => number;
  y: (val?: number) => number;
  width: (val?: number) => number;
  height: (val?: number) => number;
  scaleX: (val?: number) => number;
  scaleY: (val?: number) => number;
  rotation?: (val?: number) => number;
  offsetX?: (val?: number) => number;
  offsetY?: (val?: number) => number;
  position: (pos?: { x: number; y: number }) => { x: number; y: number };
  getLayer?: () => KonvaLayerLike | null | undefined;
}

export interface KonvaStageLike {
  findOne: (selector: string) => KonvaNodeLike | unknown;
}

export interface KonvaTransformerNodeLike {
  getStage: () => KonvaStageLike | null | undefined;
  nodes: (nodes: unknown[]) => void;
  forceUpdate?: () => void;
  getLayer: () => KonvaLayerLike | null | undefined;
}

export interface KonvaComponentRef<T = KonvaTransformerNodeLike> {
  getNode: () => T;
}

export interface KonvaBox {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

export interface KonvaPointerEventLike {
  altKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

export interface KonvaNodeEventLike {
  target: KonvaNodeLike;
  evt?: KonvaPointerEventLike;
}

/**
 * Interactive drag, snap, and proportional corner resize logic for visible
 * Timeline Image Layers rendered via transparent Konva hitboxes.
 */
export const useInteractiveImage = (transformerRef: {
  value: KonvaComponentRef<KonvaTransformerNodeLike> | null;
}) => {
  const state = useClipperState();
  const snapping = useSnappingGuides();
  const isRotatingImage = ref(false);
  let activeImageGesture: TimelineGestureHandle | null = null;
  let isKonvaImageGesture = false;

  function patchImageItem(
    item: TimelineTrackItem,
    updates: Partial<TimelineTrackItem>
  ): void {
    if (typeof state.patchTimelineItem === 'function') {
      state.patchTimelineItem(item, updates, { trackType: 'image' });
    } else {
      Object.assign(item, updates);
    }
  }

  function closeStaleImageGesture(): void {
    if (!activeImageGesture) return;
    state.commitTimelineGesture?.(activeImageGesture);
    activeImageGesture = null;
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      isKonvaImageGesture = false;
      if (activeImageGesture) {
        state.cancelTimelineGesture?.(activeImageGesture);
        activeImageGesture = null;
      }
    });
  }

  const isCoverEnabled = computed(
    () => state.coverEnabled?.value ?? state.thumbnailEnabled?.value ?? false
  );
  const activeCoverDuration = computed(
    () => state.coverDuration?.value ?? state.thumbnailDuration?.value ?? 1
  );

  // Ordered bottom-to-top so upper Image Tracks hit-test and paint above lower tracks
  const activeImageItems = computed<TimelineTrackItem[]>(previous => {
    const visibleImageTracks = state.timelineTracks.value.filter(
      (t: TimelineTrack) => isImageTrack(t) && !t.hidden
    );
    const items: TimelineTrackItem[] = [];
    for (let i = visibleImageTracks.length - 1; i >= 0; i--) {
      const track = visibleImageTracks[i];
      if (!track?.items) continue;
      for (const item of track.items) {
        if (
          isTimelineItemActiveAtTime(
            item,
            state.currentTime.value,
            isCoverEnabled.value,
            activeCoverDuration.value
          )
        ) {
          items.push(item);
        }
      }
    }
    if (
      previous &&
      previous.length === items.length &&
      previous.every((prevItem, idx) => prevItem === items[idx])
    ) {
      return previous;
    }
    return items;
  });

  const hasVisibleTimelineImageItems = computed(() =>
    state.timelineTracks.value.some(
      (t: TimelineTrack) =>
        isImageTrack(t) && !t.hidden && (t.items?.length ?? 0) > 0
    )
  );

  const isTimelineImageActiveAndSelected = computed(() => {
    const item = state.selectedTimelineItem.value;
    if (!item || item.type !== 'image') return false;
    return activeImageItems.value.some(
      (i: TimelineTrackItem) => i.id === item.id
    );
  });

  const selectedImageGeometryKey = computed(() => {
    const item = state.selectedTimelineItem.value;
    if (
      !item ||
      item.type !== 'image' ||
      !isTimelineImageActiveAndSelected.value
    ) {
      return '';
    }
    const cropKey = item.crop
      ? `${item.crop.x},${item.crop.y},${item.crop.width},${item.crop.height}`
      : 'none';
    return `${item.id}:${item.x ?? 0}:${item.y ?? 0}:${item.width ?? 540}:${item.height ?? 540}:${item.rotation ?? 0}:${cropKey}`;
  });

  function selectImageItem(item: TimelineTrackItem) {
    state.selectedTimelineItem.value = item;
  }

  function updateImageTransformer() {
    if (typeof transformerRef.value?.getNode !== 'function') return;
    const transformerNode = transformerRef.value.getNode();
    const stage = transformerNode?.getStage?.();
    if (!stage) return;

    const item = state.selectedTimelineItem.value;
    if (
      item &&
      item.type === 'image' &&
      isTimelineImageActiveAndSelected.value
    ) {
      const selectedNode = stage.findOne(`.img-${item.id}`);
      if (selectedNode) {
        transformerNode.nodes([selectedNode]);
        transformerNode.forceUpdate?.();
        transformerNode.getLayer()?.batchDraw();
        return;
      }
    }
    transformerNode.nodes([]);
    transformerNode.getLayer()?.batchDraw();
  }

  watch(
    [
      () => state.selectedTimelineItem.value,
      isTimelineImageActiveAndSelected,
      selectedImageGeometryKey
    ],
    ([nextSelected, nextActive], [prevSelected, prevActive]) => {
      if (
        isKonvaImageGesture &&
        nextSelected?.id === prevSelected?.id &&
        nextActive === prevActive
      ) {
        return;
      }
      nextTick(() => {
        if (
          isKonvaImageGesture &&
          state.selectedTimelineItem.value?.id === nextSelected?.id &&
          isTimelineImageActiveAndSelected.value === nextActive
        ) {
          return;
        }
        updateImageTransformer();
      });
    }
  );

  function onImageDragStart(
    _e: KonvaNodeEventLike,
    item: TimelineTrackItem
  ): void {
    closeStaleImageGesture();
    isKonvaImageGesture = true;
    activeImageGesture = state.beginTimelineGesture?.('canvas') ?? null;
    selectImageItem(item);
    // Commit once at gesture start so Undo restores pre-drag coordinates cleanly
    state.commitToHistory();
  }

  function onImageDragMove(
    e: KonvaNodeEventLike,
    item: TimelineTrackItem
  ): void {
    const node = e.target;
    const isAltPressed = !!(e.evt && (e.evt.altKey || e.evt.metaKey));
    const width = Math.max(1, node.width());
    const height = Math.max(1, node.height());
    const ox = node.offsetX?.() ?? 0;
    const oy = node.offsetY?.() ?? 0;
    const { snappedX, snappedY } = snapping.calculateSnap({
      x: node.x() - ox,
      y: node.y() - oy,
      width,
      height,
      isCentered: false,
      platform: state.activeSafeZone.value,
      isAltPressed
    });
    const clamped = clampImagePosition(snappedX, snappedY, width, height);
    node.position({ x: clamped.x + ox, y: clamped.y + oy });
    patchImageItem(item, { x: clamped.x, y: clamped.y });
  }

  function onImageDragEnd(
    e: KonvaNodeEventLike,
    item: TimelineTrackItem
  ): void {
    const node = e.target;
    const width = Math.max(1, node.width());
    const height = Math.max(1, node.height());
    const ox = node.offsetX?.() ?? 0;
    const oy = node.offsetY?.() ?? 0;
    const clamped = clampImagePosition(
      Math.round(node.x() - ox),
      Math.round(node.y() - oy),
      width,
      height
    );
    node.position({ x: clamped.x + ox, y: clamped.y + oy });
    patchImageItem(item, { x: clamped.x, y: clamped.y });
    isKonvaImageGesture = false;
    if (activeImageGesture) {
      state.commitTimelineGesture?.(activeImageGesture);
      activeImageGesture = null;
    }
    snapping.clearGuides();
  }

  function onImageTransformStart(
    _e: KonvaNodeEventLike,
    item: TimelineTrackItem
  ): void {
    closeStaleImageGesture();
    isKonvaImageGesture = true;
    activeImageGesture = state.beginTimelineGesture?.('canvas') ?? null;
    selectImageItem(item);
    isRotatingImage.value = false;
    state.commitToHistory();
  }

  function syncScaledImageNode(
    node: KonvaNodeLike,
    item: TimelineTrackItem,
    useCurrentScale: boolean,
    evt?: KonvaPointerEventLike
  ): void {
    const rawWidth = useCurrentScale
      ? node.width() * node.scaleX()
      : node.width();
    const nextWidth = clampImageWidth(rawWidth);
    const natW = Number(item.naturalWidth) || Number(item.width) || 540;
    const natH = Number(item.naturalHeight) || Number(item.height) || 540;
    const nextHeight = computeProportionalImageHeight(
      nextWidth,
      natW,
      natH,
      item.crop
    );
    const hadCenterOffset =
      (node.offsetX?.() ?? 0) !== 0 || (node.offsetY?.() ?? 0) !== 0;
    const prevOx = node.offsetX?.() ?? 0;
    const prevOy = node.offsetY?.() ?? 0;
    const nextOx = hadCenterOffset ? nextWidth / 2 : 0;
    const nextOy = hadCenterOffset ? nextHeight / 2 : 0;

    let nextRotation: number | undefined;
    if (typeof node.rotation === 'function') {
      let rawRot = node.rotation();
      if (evt?.shiftKey) {
        rawRot = Math.round(rawRot / 15) * 15;
      }
      const nextRot = normalizeImageRotation(rawRot);
      if (nextRot !== (item.rotation ?? 0)) {
        isRotatingImage.value = true;
      }
      node.rotation(nextRot);
      nextRotation = nextRot;
    }

    const clamped = clampImagePosition(
      Math.round(node.x() - prevOx),
      Math.round(node.y() - prevOy),
      nextWidth,
      nextHeight
    );

    node.scaleX(1);
    node.scaleY(1);
    node.width(nextWidth);
    node.height(nextHeight);
    if (hadCenterOffset) {
      node.offsetX?.(nextOx);
      node.offsetY?.(nextOy);
    }
    node.position({ x: clamped.x + nextOx, y: clamped.y + nextOy });

    patchImageItem(item, {
      x: clamped.x,
      y: clamped.y,
      width: nextWidth,
      height: nextHeight,
      ...(nextRotation !== undefined ? { rotation: nextRotation } : {})
    });
  }

  function onImageTransform(
    e: KonvaNodeEventLike,
    item: TimelineTrackItem
  ): void {
    syncScaledImageNode(e.target, item, true, e.evt);
  }

  function onImageTransformEnd(
    e: KonvaNodeEventLike,
    item: TimelineTrackItem
  ): void {
    syncScaledImageNode(e.target, item, false, e.evt);
    isRotatingImage.value = false;
    isKonvaImageGesture = false;
    if (activeImageGesture) {
      state.commitTimelineGesture?.(activeImageGesture);
      activeImageGesture = null;
    }
    e.target.getLayer?.()?.batchDraw();
  }

  function imageTransformerBoundBoxFunc(
    oldBox: KonvaBox,
    newBox: KonvaBox
  ): KonvaBox {
    if (
      !Number.isFinite(newBox.width) ||
      newBox.width < IMAGE_MIN_WIDTH ||
      newBox.width > IMAGE_MAX_WIDTH
    ) {
      return oldBox;
    }
    return newBox;
  }

  return {
    activeImageItems,
    hasVisibleTimelineImageItems,
    isTimelineImageActiveAndSelected,
    isRotatingImage,
    selectImageItem,
    updateImageTransformer,
    onImageDragStart,
    onImageDragMove,
    onImageDragEnd,
    onImageTransformStart,
    onImageTransform,
    onImageTransformEnd,
    imageTransformerBoundBoxFunc
  };
};
