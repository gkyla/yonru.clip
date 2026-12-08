// useTimelineState.ts - Extracted timeline tracks and duration sequencing logic
import { markRaw, nextTick } from 'vue';
import {
  addTimelineTrack,
  calculateTimelineDuration,
  calculateVideoTime,
  canDeleteTimelineTrack,
  clampMediaVolume,
  createDefaultTimelineTracks,
  deleteTimelineTrack,
  fromGlobalTimelineStart,
  insertItemWithAutoRoute,
  moveTimelineItemToTrack as moveTimelineItemToTrackHelper,
  resolveCoverOffsetSec,
  resolveTrackType
} from '../utils/timelineHelpers';
import {
  TimelineTransactionEngine,
  areTranscriptsEqual
} from '../utils/timelineHistory';
import {
  createInitialTrackRevisions,
  createTimelineMutationEngine,
  type ActiveTimelineGesture
} from '../utils/timelineMutationEngine';
import type {
  TimelineTrack,
  TimelineTrackItem,
  TimelineTrackRevisions,
  TimelineTrackType,
  TranscriptSegment,
  HistorySnapshot
} from '../types/clipper';

export const useTimelineState = () => {
  const historyManager = new TimelineTransactionEngine(50);

  const timelineTracks = useState<TimelineTrack[]>('timelineTracks', () =>
    createDefaultTimelineTracks()
  );
  const activeTrackIds = useState<{
    text: string;
    image: string;
    audio: string;
  }>('activeTrackIds', () => ({
    text: 'text',
    image: 'image',
    audio: 'audio'
  }));
  const defaultTimelineTextStyle = useState<Partial<TimelineTrackItem> | null>(
    'defaultTimelineTextStyle',
    () => null
  );
  const selectedTimelineItem = useState<TimelineTrackItem | null>(
    'selectedTimelineItem',
    () => null
  );
  const isSavingLocked = useState<boolean>('isSavingLocked', () => false);
  const isTimelineShifting = useState<boolean>(
    'isTimelineShifting',
    () => false
  );
  const isDraggingTimelineItem = useState<boolean>(
    'isDraggingTimelineItem',
    () => false
  );
  const canvasGestureActive = useState<boolean>(
    'canvasGestureActive',
    () => false
  );
  const timelineTrackRevisions = useState<TimelineTrackRevisions>(
    'timelineTrackRevisions',
    createInitialTrackRevisions
  );
  const timelinePersistenceRevision = useState<number>(
    'timelinePersistenceRevision',
    () => 0
  );
  const activeTimelineGestures = useState<ActiveTimelineGesture[]>(
    'timelineActiveGestures',
    () => []
  );
  const nextTimelineGestureId = useState<number>(
    'timelineNextGestureId',
    () => 0
  );

  const mutationEngine = createTimelineMutationEngine({
    timelineTracks,
    selectedTimelineItem,
    trackRevisions: timelineTrackRevisions,
    persistenceRevision: timelinePersistenceRevision,
    canvasGestureActive,
    isDraggingTimelineItem,
    activeGestures: activeTimelineGestures,
    nextGestureId: nextTimelineGestureId
  });

  // External states synced globally via useState
  const coverEnabled = useState<boolean>('coverEnabled', () => false);
  const coverDuration = useState<number>('coverDuration', () => 1.0);
  const videoDuration = useState<number>('videoDuration');
  const currentTime = useState<number>('currentTime');
  const fullTranscript = useState<TranscriptSegment[]>(
    'fullTranscript',
    () => []
  );

  // History state for undo/redo
  const timelineUndoStack = useState<HistorySnapshot[]>(
    'timelineUndoStack',
    () => []
  );
  const timelineRedoStack = useState<HistorySnapshot[]>(
    'timelineRedoStack',
    () => []
  );
  const historyRevision = useState<number>('timelineHistoryRevision', () => 0);
  const isSavingHistory = useState<boolean>('isSavingHistory', () => false);
  const hasUnsavedHistory = useState<boolean>('hasUnsavedHistory', () => false);
  const isHydratingHistory = useState<boolean>(
    'isHydratingHistory',
    () => false
  );

  function resetHistory() {
    isHydratingHistory.value = true;
    timelineUndoStack.value = [];
    timelineRedoStack.value = [];
    hasUnsavedHistory.value = false;
    nextTick(() => {
      isHydratingHistory.value = false;
    });
  }

  const canUndo = computed(() => timelineUndoStack.value.length > 0);
  const canRedo = computed(() => timelineRedoStack.value.length > 0);

  function commitToHistory() {
    const committed = historyManager.commit(
      timelineUndoStack.value,
      timelineRedoStack.value,
      timelineTracks.value,
      fullTranscript.value,
      selectedTimelineItem.value?.id || null
    );
    if (committed) {
      historyRevision.value += 1;
    }
  }

  function undo(): {
    transcriptChanged: boolean;
    tracksChanged: boolean;
  } | null {
    const previousState = historyManager.undo(
      timelineUndoStack.value,
      timelineRedoStack.value,
      timelineTracks.value,
      fullTranscript.value,
      selectedTimelineItem.value?.id || null
    );
    if (previousState) {
      const transcriptChanged = !areTranscriptsEqual(
        fullTranscript.value,
        previousState.transcript
      );
      mutationEngine.replaceTracks(previousState.tracks, {
        syncSelection: false
      });
      if (transcriptChanged) {
        fullTranscript.value = previousState.transcript;
      }
      if (previousState.selectedId) {
        const item = previousState.tracks
          .flatMap((t: TimelineTrack) => t.items)
          .find((i: TimelineTrackItem) => i.id === previousState.selectedId);
        selectedTimelineItem.value = item || null;
      } else {
        selectedTimelineItem.value = null;
      }
      historyRevision.value += 1;
      return { transcriptChanged, tracksChanged: true };
    }
    return null;
  }

  function redo(): {
    transcriptChanged: boolean;
    tracksChanged: boolean;
  } | null {
    const nextState = historyManager.redo(
      timelineUndoStack.value,
      timelineRedoStack.value,
      timelineTracks.value,
      fullTranscript.value,
      selectedTimelineItem.value?.id || null
    );
    if (nextState) {
      const transcriptChanged = !areTranscriptsEqual(
        fullTranscript.value,
        nextState.transcript
      );
      mutationEngine.replaceTracks(nextState.tracks, {
        syncSelection: false
      });
      if (transcriptChanged) {
        fullTranscript.value = nextState.transcript;
      }
      if (nextState.selectedId) {
        const item = nextState.tracks
          .flatMap((t: TimelineTrack) => t.items)
          .find((i: TimelineTrackItem) => i.id === nextState.selectedId);
        selectedTimelineItem.value = item || null;
      } else {
        selectedTimelineItem.value = null;
      }
      historyRevision.value += 1;
      return { transcriptChanged, tracksChanged: true };
    }
    return null;
  }

  function loadHistoryFromResponse(
    historyData: {
      undo_stack?: HistorySnapshot[];
      redo_stack?: HistorySnapshot[];
    } | null
  ) {
    if (historyData && typeof historyData === 'object') {
      isHydratingHistory.value = true;
      timelineUndoStack.value = (historyData.undo_stack || []).map(s =>
        markRaw(s)
      );
      timelineRedoStack.value = (historyData.redo_stack || []).map(s =>
        markRaw(s)
      );
      hasUnsavedHistory.value = false;
      nextTick(() => {
        isHydratingHistory.value = false;
      });
      console.log(
        `[timeline] Hydrated history: ${timelineUndoStack.value.length} undo, ${timelineRedoStack.value.length} redo`
      );
    }
  }

  const timelineDuration = computed(() => {
    return calculateTimelineDuration(
      timelineTracks.value,
      coverEnabled.value,
      coverDuration.value,
      videoDuration.value
    );
  });

  const videoTime = computed(() => {
    return calculateVideoTime(
      currentTime.value,
      coverEnabled.value,
      coverDuration.value,
      timelineTracks.value
    );
  });

  function getGlobalStyleSnapshot() {
    const font = useState<string>('font');
    const subtitleFontWeight = useState<string | number>('subtitleFontWeight');
    const subtitleTextTransform = useState<string>('subtitleTextTransform');
    const subtitleTextColor = useState<string>('subtitleTextColor');
    const subtitleStrokeColor = useState<string>('subtitleStrokeColor');
    const subtitleStrokeWidth = useState<number>('subtitleStrokeWidth');
    const subtitleBackground = useState<string>('subtitleBackground');
    const subtitleBackgroundOpacity = useState<number>(
      'subtitleBackgroundOpacity'
    );
    const subtitleWordSpacing = useState<number>('subtitleWordSpacing');

    return {
      font: font.value || 'Outfit',
      fontSize: 80,
      fontWeight: subtitleFontWeight.value
        ? String(subtitleFontWeight.value)
        : '900',
      textTransform: subtitleTextTransform.value || 'uppercase',
      align: 'center' as const,
      color: subtitleTextColor.value || '#FFFFFF',
      opacity: 1,
      strokeColor: subtitleStrokeColor.value || '#000000',
      strokeWidth: subtitleStrokeWidth.value ?? 5,
      showStroke: (subtitleStrokeWidth.value ?? 0) > 0,
      showBackground: (subtitleBackground.value || 'none') !== 'none',
      backgroundColor: '#000000',
      backgroundOpacity: subtitleBackgroundOpacity.value ?? 0.7,
      letterSpacing: 0,
      wordSpacing: subtitleWordSpacing.value ?? 0,
      lineHeight: 1.1,
      shadowBlur: 10,
      shadowColor: '#000000',
      shadowOpacity: 0.5,
      shadowOffsetX: 5,
      shadowOffsetY: 5
    };
  }

  function setActiveTrack(trackId: string) {
    const track = timelineTracks.value.find(t => t.id === trackId);
    if (!track) return;
    if (
      track.type === 'text' ||
      track.type === 'image' ||
      track.type === 'audio'
    ) {
      activeTrackIds.value = {
        ...activeTrackIds.value,
        [track.type]: track.id
      };
    }
  }

  function resetTimeline() {
    mutationEngine.hydrateTracks(createDefaultTimelineTracks());
    selectedTimelineItem.value = null;
    activeTrackIds.value = {
      text: 'text',
      image: 'image',
      audio: 'audio'
    };
    resetHistory();
  }

  function getActiveTrackId(type: 'text' | 'image' | 'audio'): string {
    const candidateId = activeTrackIds.value[type];
    const exists = timelineTracks.value.some(
      t => t.id === candidateId && resolveTrackType(t) === type
    );
    if (exists) return candidateId;
    const primary = timelineTracks.value.find(
      t => t.id === type && resolveTrackType(t) === type
    );
    if (primary) return primary.id;
    return (
      timelineTracks.value.find(t => resolveTrackType(t) === type)?.id ?? type
    );
  }

  function canDeleteTrack(trackId: string): boolean {
    return canDeleteTimelineTrack(timelineTracks.value, trackId);
  }

  function addTrack(type: 'text' | 'image' | 'audio'): TimelineTrack {
    commitToHistory();
    const { tracks, newTrack } = addTimelineTrack(timelineTracks.value, type);
    mutationEngine.replaceTracks(tracks, { affectedTypes: [type] });
    activeTrackIds.value = {
      ...activeTrackIds.value,
      [type]: newTrack.id
    };
    return newTrack;
  }

  function deleteTrack(trackId: string): boolean {
    if (!canDeleteTrack(trackId)) return false;
    commitToHistory();
    const { tracks, deleted, removedTrack } = deleteTimelineTrack(
      timelineTracks.value,
      trackId
    );
    if (!deleted) return false;
    if (
      selectedTimelineItem.value &&
      removedTrack?.items.some(i => i.id === selectedTimelineItem.value?.id)
    ) {
      selectedTimelineItem.value = null;
    }
    const removedType = resolveTrackType(removedTrack);
    mutationEngine.replaceTracks(tracks, {
      affectedTypes: removedType ? [removedType] : undefined,
      syncSelection: false
    });
    if (
      removedTrack &&
      (removedTrack.type === 'text' ||
        removedTrack.type === 'image' ||
        removedTrack.type === 'audio') &&
      activeTrackIds.value[removedTrack.type] === trackId
    ) {
      const fallback =
        tracks.find(t => t.id === removedTrack.type) ??
        tracks.find(t => resolveTrackType(t) === removedTrack.type);
      if (fallback) {
        activeTrackIds.value = {
          ...activeTrackIds.value,
          [removedTrack.type]: fallback.id
        };
      }
    }
    return true;
  }

  function toggleTrackFlag(
    trackId: string,
    expectedTypes: ReadonlyArray<TimelineTrackType>,
    flag: 'muted' | 'hidden'
  ): boolean {
    const track = timelineTracks.value.find(t => t.id === trackId);
    const resolved = resolveTrackType(track);
    if (
      !track ||
      !resolved ||
      !expectedTypes.some(expectedType => expectedType === resolved)
    )
      return false;
    commitToHistory();
    const nextTracks = timelineTracks.value.map(t =>
      t.id === trackId ? { ...t, [flag]: !t[flag] } : t
    );
    mutationEngine.replaceTracks(nextTracks, {
      affectedTypes: [resolved]
    });
    return true;
  }

  function toggleTrackMute(trackId: string): boolean {
    return toggleTrackFlag(trackId, ['audio', 'video'], 'muted');
  }

  function toggleTrackVisibility(trackId: string): boolean {
    return toggleTrackFlag(trackId, ['text', 'image'], 'hidden');
  }

  function moveTimelineItemToTrack(
    itemId: string,
    sourceTrackId: string,
    targetTrackId: string,
    newStart?: number,
    newDuration?: number
  ): boolean {
    const result = moveTimelineItemToTrackHelper(
      timelineTracks.value,
      itemId,
      sourceTrackId,
      targetTrackId,
      newStart,
      newDuration
    );
    if (!result.success || !result.movedItem) return false;
    const movedType = resolveTrackType(result.movedItem.type ?? targetTrackId);
    mutationEngine.replaceTracks(result.tracks, {
      affectedTypes: movedType ? [movedType] : undefined,
      syncSelection: false
    });
    if (selectedTimelineItem.value?.id === itemId) {
      selectedTimelineItem.value = result.movedItem;
    }
    return true;
  }

  function addTimelineItem(
    trackId: string,
    item: Partial<TimelineTrackItem>,
    options?: { forceTrack?: boolean; preserveDuration?: boolean }
  ) {
    const explicitTrack = timelineTracks.value.find(t => t.id === trackId);
    const trackType = resolveTrackType(explicitTrack ?? trackId);
    if (!trackType) return;

    const preferredTrackId =
      !options?.forceTrack &&
      (trackId === 'text' || trackId === 'image' || trackId === 'audio')
        ? getActiveTrackId(trackId)
        : (explicitTrack?.id ?? null);

    const coverOffset = resolveCoverOffsetSec(
      coverEnabled.value,
      coverDuration.value
    );
    const isAudio = trackType === 'audio';
    let startSec: number;
    if (item.start !== undefined) {
      startSec = item.start;
    } else if (isAudio) {
      const cur = currentTime.value ?? 0;
      startSec = Math.max(0, cur);
    } else {
      startSec = fromGlobalTimelineStart(
        currentTime.value ?? 0,
        coverEnabled.value,
        coverDuration.value
      );
    }
    const effectiveAudioSpan =
      Math.max(
        timelineDuration.value || 0,
        (videoDuration.value || 0) + coverOffset
      ) || 60;
    const maxRemaining = isAudio
      ? Math.max(0.5, effectiveAudioSpan - startSec)
      : Math.max(
          0.5,
          Math.max(0.5, timelineDuration.value - coverOffset) - startSec
        );
    const hasValidExplicitDuration =
      typeof item.duration === 'number' &&
      Number.isFinite(item.duration) &&
      item.duration > 0;
    const shouldPreserveDuration =
      hasValidExplicitDuration &&
      (trackType === 'video' ||
        Boolean(options?.forceTrack) ||
        Boolean(options?.preserveDuration));
    const defaultDuration = item.duration ?? 5;
    const durationSec = shouldPreserveDuration
      ? item.duration!
      : Math.min(defaultDuration, maxRemaining);

    let styleOverrides: Partial<TimelineTrackItem> = {};
    if (trackType === 'text') {
      if (defaultTimelineTextStyle.value) {
        styleOverrides = {
          ...defaultTimelineTextStyle.value,
          linkToGlobal: true
        };
      } else {
        styleOverrides = getGlobalStyleSnapshot();
        styleOverrides.linkToGlobal = true;
      }
    }

    const baseContent = trackType === 'text' ? { content: '' } : {};
    const baseVolumeOverride =
      trackType === 'audio' || trackType === 'video'
        ? { volume: clampMediaVolume(item.volume, 1) }
        : {};

    const newItem: TimelineTrackItem = {
      id: Math.random().toString(36).substr(2, 9),
      type: trackType,
      ...baseContent,
      ...styleOverrides,
      ...item,
      ...baseVolumeOverride,
      start: startSec,
      mediaStart: item.mediaStart ?? 0,
      duration: durationSec
    };

    const routed = insertItemWithAutoRoute(
      timelineTracks.value,
      explicitTrack?.id ?? trackType,
      newItem,
      {
        forceTrack: options?.forceTrack,
        preferredTrackId
      }
    );

    if (routed.targetTrackId) {
      mutationEngine.replaceTracks(routed.tracks, {
        affectedTypes: [trackType],
        syncSelection: false
      });
      const inserted = routed.tracks
        .find(t => t.id === routed.targetTrackId)
        ?.items.find(i => i.id === newItem.id);
      selectedTimelineItem.value = inserted ?? newItem;
    }
  }

  function deleteTimelineItem(trackId: string, itemId: string) {
    const targetTrack = timelineTracks.value.find(t => t.id === trackId);
    const targetType = resolveTrackType(targetTrack ?? trackId);
    const nextTracks = timelineTracks.value.map(track =>
      track.id === trackId
        ? {
            ...track,
            items: track.items.filter((i: TimelineTrackItem) => i.id !== itemId)
          }
        : track
    );
    mutationEngine.replaceTracks(nextTracks, {
      affectedTypes: targetType ? [targetType] : undefined,
      syncSelection: false
    });
    if (selectedTimelineItem.value?.id === itemId) {
      selectedTimelineItem.value = null;
    }
  }

  function updateTimelineItem(
    trackId: string,
    itemId: string,
    updates: Partial<TimelineTrackItem>
  ) {
    mutationEngine.patchItem({ trackId, itemId }, updates);
  }

  function syncGlobalStylesToItem(item: TimelineTrackItem) {
    const snap = getGlobalStyleSnapshot();
    mutationEngine.patchItem(
      item,
      { ...snap, linkToGlobal: true },
      { trackType: 'text' }
    );
  }

  function syncGlobalStylesToTextTracks(): boolean {
    return mutationEngine.syncGlobalStylesToTextTracks(
      getGlobalStyleSnapshot()
    );
  }

  function saveTimelineTextStyleAsDefault(item: TimelineTrackItem) {
    const font = useState<string>('font');
    const toast = useState<{
      message: string;
      type: 'success' | 'error' | 'info';
    } | null>('clipperToast');

    const style = {
      font: item.font || font.value || 'Montserrat',
      fontSize: item.fontSize || 80,
      fontWeight: item.fontWeight || '900',
      textTransform: item.textTransform || 'none',
      align: item.align || 'center',
      color: item.color || '#FFFFFF',
      opacity: item.opacity ?? 1,
      strokeColor: item.strokeColor || '#000000',
      strokeWidth: item.strokeWidth ?? 5,
      showStroke: item.showStroke ?? false,
      showBackground: item.showBackground ?? false,
      backgroundColor: item.backgroundColor || '#000000',
      backgroundOpacity: item.backgroundOpacity ?? 0.7,
      letterSpacing: item.letterSpacing ?? 0,
      wordSpacing: item.wordSpacing ?? 0,
      lineHeight: item.lineHeight ?? 1.1,
      shadowBlur: item.shadowBlur ?? 10,
      shadowColor: item.shadowColor || '#000000',
      shadowOpacity: item.shadowOpacity ?? 0.5,
      shadowOffsetX: item.shadowOffsetX ?? 5,
      shadowOffsetY: item.shadowOffsetY ?? 5
    };
    defaultTimelineTextStyle.value = style;
    if (import.meta.client) {
      localStorage.setItem('defaultTimelineTextStyle', JSON.stringify(style));
    }
    toast.value = {
      message: 'Saved current style as manual text default!',
      type: 'success'
    };
  }

  return {
    timelineTracks,
    activeTrackIds,
    defaultTimelineTextStyle,
    selectedTimelineItem,
    isSavingLocked,
    isTimelineShifting,
    isDraggingTimelineItem,
    canvasGestureActive,
    timelineTrackRevisions,
    timelinePersistenceRevision,
    timelineDuration,
    videoTime,
    setActiveTrack,
    resetTimeline,
    canDeleteTrack,
    addTrack,
    deleteTrack,
    toggleTrackMute,
    toggleTrackVisibility,
    moveTimelineItemToTrack,
    addTimelineItem,
    deleteTimelineItem,
    updateTimelineItem,
    syncGlobalStylesToItem,
    syncGlobalStylesToTextTracks,
    saveTimelineTextStyleAsDefault,
    beginTimelineGesture: mutationEngine.beginGesture,
    patchTimelineItem: mutationEngine.patchItem,
    commitTimelineGesture: mutationEngine.commitGesture,
    cancelTimelineGesture: mutationEngine.cancelGesture,
    hasDirtyActiveGestures: mutationEngine.hasDirtyActiveGestures,
    commitActiveGestures: mutationEngine.commitActiveGestures,
    replaceTimelineTracks: mutationEngine.replaceTracks,
    hydrateTimelineTracks: mutationEngine.hydrateTracks,
    // History controls
    canUndo,
    canRedo,
    commitToHistory,
    undo,
    redo,
    resetHistory,
    historyRevision,
    isSavingHistory,
    hasUnsavedHistory,
    loadHistoryFromResponse,
    timelineUndoStack,
    timelineRedoStack,
    isHydratingHistory
  };
};
