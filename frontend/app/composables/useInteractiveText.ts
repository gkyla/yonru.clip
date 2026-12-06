import {
  ref,
  computed,
  watch,
  nextTick,
  onMounted,
  onScopeDispose,
  getCurrentInstance,
  getCurrentScope
} from 'vue';
import { useClipperState } from './useClipperState';
import { useSnappingGuides } from './useSnappingGuides';
import { getEditingStyle } from '../utils/styleHelpers';
import type {
  KonvaComponentRef,
  KonvaTransformerNodeLike
} from './useInteractiveImage';
import {
  isTextTrack,
  isTimelineItemActiveAtTime
} from '../utils/timelineHelpers';
import type {
  PatchTimelineItemOptions,
  TimelineGestureHandle
} from '../utils/timelineMutationEngine';
import type {
  ThumbnailTextOverlay,
  TimelineTrack,
  TimelineTrackItem
} from '../types/clipper';

interface KonvaLayerLike {
  batchDraw?: () => void;
}

interface KonvaLabelLike {
  getText?: () => { _setTextData?: () => void } | null | undefined;
  _sync?: () => void;
  offsetX?: (val?: number) => number;
  offsetY?: (val?: number) => number;
  getLayer?: () => KonvaLayerLike | null | undefined;
}

interface KonvaStageLike {
  find?: (selector: string) => KonvaLabelLike[];
}

interface StageRefLike {
  value: { getNode?: () => unknown } | null;
}

export interface InteractiveTextStageRefs {
  mainStageRef?: StageRefLike;
  coverStageRef?: StageRefLike;
}

function syncKonvaLabelMetrics(labelNode: unknown): void {
  if (!labelNode || typeof labelNode !== 'object') return;
  const label = labelNode as KonvaLabelLike;
  label.getText?.()?._setTextData?.();
  label._sync?.();
  label.offsetX?.(0);
  label.offsetY?.(0);
}

function refreshStageTextLabels(stageRef?: StageRefLike): void {
  const rawStage = stageRef?.value?.getNode?.();
  if (!rawStage || typeof rawStage !== 'object' || !('find' in rawStage)) {
    return;
  }
  const stage = rawStage as KonvaStageLike;
  if (typeof stage.find !== 'function') return;
  const labels = stage.find('Label');
  if (!Array.isArray(labels) || labels.length === 0) return;

  const layersToDraw = new Set<KonvaLayerLike>();
  for (const label of labels) {
    syncKonvaLabelMetrics(label);
    const layer = label.getLayer?.();
    if (layer) layersToDraw.add(layer);
  }
  layersToDraw.forEach(layer => layer.batchDraw?.());
}

export const useInteractiveText = (
  transformerRef: {
    readonly value: KonvaComponentRef<KonvaTransformerNodeLike> | null;
  },
  stageRefs?: InteractiveTextStageRefs
) => {
  const state = useClipperState();
  const snapping = useSnappingGuides();

  let activeTextGesture: TimelineGestureHandle | null = null;
  let activeInlineEditGesture: TimelineGestureHandle | null = null;
  let isKonvaTextGesture = false;

  function patchTextItem(
    item: TimelineTrackItem,
    updates: Partial<TimelineTrackItem>,
    options?: Omit<PatchTimelineItemOptions, 'trackType'>
  ): void {
    if (typeof state.patchTimelineItem === 'function') {
      state.patchTimelineItem(item, updates, {
        trackType: 'text',
        ...options
      });
    } else {
      Object.assign(item, updates);
    }
  }

  function closeStaleTextGesture(): void {
    if (!activeTextGesture) return;
    state.commitTimelineGesture?.(activeTextGesture);
    activeTextGesture = null;
  }

  if (getCurrentScope()) {
    onScopeDispose(() => {
      isKonvaTextGesture = false;
      if (activeTextGesture) {
        state.cancelTimelineGesture?.(activeTextGesture);
        activeTextGesture = null;
      }
      if (activeInlineEditGesture) {
        state.cancelTimelineGesture?.(activeInlineEditGesture);
        activeInlineEditGesture = null;
      }
    });
  }

  // Font loading sync
  const fontsLoaded = ref(0);
  const loadedFonts = new Set<string>();

  const allUsedFonts = computed<string[]>(previous => {
    const fonts = new Set<string>();
    state.thumbnailTextOverlays.value.forEach((o: ThumbnailTextOverlay) => {
      fonts.add(`${o.fontWeight || 900}-${o.fontFamily || 'Montserrat'}`);
    });
    state.timelineTracks.value
      .filter((t: TimelineTrack) => isTextTrack(t))
      .forEach((track: TimelineTrack) => {
        (track.items || []).forEach((item: TimelineTrackItem) => {
          fonts.add(`${item.fontWeight || 900}-${item.font || 'Outfit'}`);
        });
      });
    const next = Array.from(fonts);
    if (
      previous &&
      previous.length === next.length &&
      previous.every((fontKey, idx) => fontKey === next[idx])
    ) {
      return previous;
    }
    return next;
  });

  watch(
    allUsedFonts,
    fontKeys => {
      if (typeof document === 'undefined' || !(document as any).fonts) return;
      fontKeys.forEach(fontKey => {
        if (!loadedFonts.has(fontKey)) {
          loadedFonts.add(fontKey);
          const parts = fontKey.split('-');
          const weight = parts[0];
          const family = parts.slice(1).join('-');

          (document as any).fonts
            .load(`${weight} 10px "${family}"`)
            .then(() => {
              fontsLoaded.value++;
            })
            .catch((e: any) => console.warn('Font load error:', e));
        }
      });
    },
    { immediate: true }
  );

  if (getCurrentInstance()) {
    onMounted(() => {
      if (typeof document !== 'undefined' && (document as any).fonts) {
        (document as any).fonts.ready.then(() => {
          fontsLoaded.value++;
        });
      }
    });
  }

  const isCoverEnabled = computed(
    () => state.coverEnabled?.value ?? state.thumbnailEnabled?.value ?? false
  );
  const activeCoverDuration = computed(
    () => state.coverDuration?.value ?? state.thumbnailDuration?.value ?? 1
  );

  // Timeline Text Overlays (ordered bottom-to-top so upper tracks paint & hit-test on top)
  const activeTextItems = computed<TimelineTrackItem[]>(previous => {
    const visibleTextTracks = state.timelineTracks.value.filter(
      (t: TimelineTrack) => isTextTrack(t) && !t.hidden
    );
    const items: TimelineTrackItem[] = [];
    for (let i = visibleTextTracks.length - 1; i >= 0; i--) {
      const track = visibleTextTracks[i];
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

  const hasVisibleTimelineTextItems = computed(() =>
    state.timelineTracks.value.some(
      (t: TimelineTrack) =>
        isTextTrack(t) && !t.hidden && (t.items?.length ?? 0) > 0
    )
  );

  function onTextDragStart(_e: unknown, item?: TimelineTrackItem | null) {
    closeStaleTextGesture();
    if (item) {
      selectItem(item);
    }
    state.commitToHistory?.();
    isKonvaTextGesture = true;
    activeTextGesture = state.beginTimelineGesture?.('canvas') ?? null;
  }

  function onTextDragMove(e: any, _item: any) {
    const node = e.target;
    const isAltPressed = !!(
      e.evt &&
      (e.evt.altKey || e.evt.metaKey || (e.evt as MouseEvent).altKey)
    );
    const { snappedX, snappedY } = snapping.calculateSnap({
      x: node.x(),
      y: node.y(),
      width: node.width(),
      height: node.height(),
      isCentered: false,
      platform: state.activeSafeZone.value,
      isAltPressed
    });
    node.position({ x: snappedX, y: snappedY });
  }

  function onTextDragEnd(e: any, item: any) {
    if (item) {
      patchTextItem(item, {
        x: Math.round(e.target.x()),
        y: Math.round(e.target.y())
      });
    }
    isKonvaTextGesture = false;
    if (activeTextGesture) {
      state.commitTimelineGesture?.(activeTextGesture);
      activeTextGesture = null;
    }
    snapping.clearGuides();
  }

  // Inline Text Editing State
  const editingItemId = ref<string | null>(null);
  const originalContent = ref<string>('');
  const editingInputRef = ref<HTMLElement | null>(null);

  const setEditingInputRef = (el: any) => {
    editingInputRef.value = el;
  };

  const isTimelineTextActiveAndSelected = computed(() => {
    const item = state.selectedTimelineItem.value;
    if (!item || item.type !== 'text' || editingItemId.value === item.id)
      return false;
    return activeTextItems.value.some(
      (i: TimelineTrackItem) => i.id === item.id
    );
  });

  const selectedTextLayoutKey = computed(() => {
    const item = state.selectedTimelineItem.value;
    if (
      !item ||
      item.type !== 'text' ||
      !isTimelineTextActiveAndSelected.value
    ) {
      return '';
    }
    return `${item.id}-${item.content}-${item.fontSize}-${item.font}-${item.fontWeight}-${item.textTransform}-${item.lineHeight ?? 1.1}-${item.letterSpacing ?? 0}-${item.showStroke ? (item.strokeWidth ?? 5) : 0}-${item.showBackground ? (item.backgroundPadding ?? 15) : 0}`;
  });

  function updateTransformer() {
    if (!transformerRef.value) return;
    const transformerNode = transformerRef.value.getNode();
    const stage = transformerNode.getStage();
    if (!stage) return;

    const item = state.selectedTimelineItem.value;
    if (item && item.type === 'text' && isTimelineTextActiveAndSelected.value) {
      const selectedNode = stage.findOne('.' + item.id);
      if (selectedNode) {
        syncKonvaLabelMetrics(selectedNode);
        transformerNode.nodes([selectedNode]);
        transformerNode.forceUpdate?.();
        transformerNode.getLayer()?.batchDraw();
        return;
      }
    }
    transformerNode.nodes([]);
    transformerNode.getLayer()?.batchDraw();
  }

  watch(fontsLoaded, () => {
    nextTick(() => {
      refreshStageTextLabels(stageRefs?.mainStageRef);
      refreshStageTextLabels(stageRefs?.coverStageRef);
      if (!isKonvaTextGesture && isTimelineTextActiveAndSelected.value) {
        updateTransformer();
      }
    });
  });

  watch(
    [
      () => state.selectedTimelineItem.value,
      isTimelineTextActiveAndSelected,
      selectedTextLayoutKey
    ],
    ([nextSelected, nextActive], [prevSelected, prevActive]) => {
      if (
        isKonvaTextGesture &&
        nextSelected?.id === prevSelected?.id &&
        nextActive === prevActive
      ) {
        return;
      }
      nextTick(() => {
        if (
          isKonvaTextGesture &&
          state.selectedTimelineItem.value?.id === nextSelected?.id &&
          isTimelineTextActiveAndSelected.value === nextActive
        ) {
          return;
        }
        updateTransformer();
      });
    }
  );

  function onTextTransformStart(_e: unknown, item?: TimelineTrackItem | null) {
    closeStaleTextGesture();
    if (item) {
      selectItem(item);
    }
    state.commitToHistory?.();
    isKonvaTextGesture = true;
    activeTextGesture = state.beginTimelineGesture?.('canvas') ?? null;
  }

  function handleTransform(e: any, item: any) {
    const node = e.target;
    const scaleX = node.scaleX();
    const currentFontSize = item.fontSize || 80;
    const newSize = Math.max(12, Math.round(currentFontSize * scaleX));
    patchTextItem(item, { fontSize: newSize });
    node.scaleX(1);
    node.scaleY(1);
    syncKonvaLabelMetrics(node);
    node.getLayer()?.batchDraw?.();
  }

  function onTextTransformEnd(
    e?: { target?: KonvaLabelLike | null } | null,
    _item?: TimelineTrackItem | null
  ) {
    syncKonvaLabelMetrics(e?.target);
    e?.target?.getLayer?.()?.batchDraw?.();
    isKonvaTextGesture = false;
    if (activeTextGesture) {
      state.commitTimelineGesture?.(activeTextGesture);
      activeTextGesture = null;
    }
    nextTick(() => {
      updateTransformer();
    });
  }

  function onLabelRender(e: any) {
    const node = e.target;
    node.offsetX(0);
    node.offsetY(0);
  }

  function handleStageClick(e: any) {
    const clickedOnStage = e.target === e.target.getStage();
    if (clickedOnStage) {
      state.selectedTimelineItem.value = null;
    }
  }

  function handleMouseEnterLabel(e: any) {
    const stage = e.target.getStage();
    if (stage) stage.container().style.cursor = 'move';
  }

  function handleMouseLeaveLabel(e: any) {
    const stage = e.target.getStage();
    if (stage) stage.container().style.cursor = '';
  }

  function selectItem(item: any) {
    state.selectedTimelineItem.value = item;
  }

  // Inline Text Editing Logic
  function startEditing(item: any) {
    if (activeInlineEditGesture) {
      state.commitTimelineGesture?.(activeInlineEditGesture);
      activeInlineEditGesture = null;
    }
    activeInlineEditGesture = state.beginTimelineGesture?.('canvas') ?? null;
    editingItemId.value = item.id;
    originalContent.value = item.content || '';
    nextTick(() => {
      const el = editingInputRef.value;
      if (el) {
        el.innerText = item.content || '';
        el.focus();

        const range = document.createRange();
        range.selectNodeContents(el);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      }
    });
  }

  function stopEditing(item: any, shouldSave = true) {
    if (editingItemId.value === item.id) {
      if (shouldSave) {
        const el = editingInputRef.value;
        if (el) {
          patchTextItem(item, { content: el.innerText.trim() || 'NEW TEXT' });
        }
        if (activeInlineEditGesture) {
          state.commitTimelineGesture?.(activeInlineEditGesture);
        }
      } else {
        patchTextItem(
          item,
          { content: originalContent.value },
          { persist: false }
        );
        if (activeInlineEditGesture) {
          state.cancelTimelineGesture?.(activeInlineEditGesture);
        }
      }
      activeInlineEditGesture = null;
      editingItemId.value = null;
    }
  }

  function handleEditingKeydown(e: KeyboardEvent, item: any) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      stopEditing(item, true);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      stopEditing(item, false);
    }
  }

  function onEditingInput(e: any, item: any) {
    patchTextItem(item, { content: e.target.innerText });
  }

  return {
    fontsLoaded,
    allUsedFonts,
    activeTextItems,
    hasVisibleTimelineTextItems,
    isTimelineTextActiveAndSelected,
    editingItemId,
    originalContent,
    editingInputRef,
    setEditingInputRef,
    onTextDragStart,
    onTextDragMove,
    onTextDragEnd,
    snapping,
    updateTransformer,
    onTextTransformStart,
    handleTransform,
    onTextTransformEnd,
    onLabelRender,
    handleStageClick,
    handleMouseEnterLabel,
    handleMouseLeaveLabel,
    selectItem,
    getEditingStyle,
    startEditing,
    stopEditing,
    handleEditingKeydown,
    onEditingInput
  };
};
