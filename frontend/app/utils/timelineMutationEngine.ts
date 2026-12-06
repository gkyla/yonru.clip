import { toRaw, type Ref } from 'vue';
import { areImageCropRectsEqual, isImageCropRect } from './imageLayerHelpers';
import { resolveTrackType } from './timelineHelpers';
import type {
  TimelineGestureSource,
  TimelineTrack,
  TimelineTrackItem,
  TimelineTrackRevisions,
  TimelineTrackType
} from '../types/clipper';

export interface ActiveTimelineGesture {
  id: number;
  source: TimelineGestureSource;
  dirty: boolean;
}

export interface TimelineGestureHandle {
  readonly id: number;
  readonly source: TimelineGestureSource;
}

export interface TimelineMutationStateRefs {
  timelineTracks: Ref<TimelineTrack[]>;
  selectedTimelineItem: Ref<TimelineTrackItem | null>;
  trackRevisions: Ref<TimelineTrackRevisions>;
  persistenceRevision: Ref<number>;
  canvasGestureActive: Ref<boolean>;
  isDraggingTimelineItem: Ref<boolean>;
  activeGestures: Ref<ActiveTimelineGesture[]>;
  nextGestureId: Ref<number>;
}

export interface TimelineItemLookup {
  trackId?: string | null;
  itemId: string;
}

export type TimelineItemTarget = TimelineTrackItem | TimelineItemLookup;

export interface PatchTimelineItemOptions {
  trackType?: TimelineTrackType;
  persist?: boolean;
}

export interface ReplaceTimelineTracksOptions {
  affectedTypes?: ReadonlyArray<TimelineTrackType>;
  persist?: boolean;
  syncSelection?: boolean;
}

export interface HydrateTimelineTracksOptions {
  affectedTypes?: ReadonlyArray<TimelineTrackType>;
}

const ALL_TRACK_TYPES: ReadonlyArray<TimelineTrackType> = [
  'video',
  'image',
  'audio',
  'text'
];

export function createInitialTrackRevisions(): TimelineTrackRevisions {
  return {
    video: 0,
    image: 0,
    audio: 0,
    text: 0
  };
}

function isTimelineItemLookup(
  target: TimelineItemTarget
): target is TimelineItemLookup {
  return (
    typeof target === 'object' &&
    target !== null &&
    'itemId' in target &&
    typeof target.itemId === 'string' &&
    !('start' in target)
  );
}

function fieldValueEquals(
  key: string,
  currentVal: unknown,
  nextVal: unknown
): boolean {
  if (key === 'crop') {
    if (
      (currentVal === undefined || isImageCropRect(currentVal)) &&
      (nextVal === undefined || isImageCropRect(nextVal))
    ) {
      return areImageCropRectsEqual(currentVal, nextVal);
    }
    return false;
  }
  return Object.is(currentVal, nextVal);
}

function applyUpdatesToRecord(
  item: TimelineTrackItem,
  updates: Partial<TimelineTrackItem>
): boolean {
  let changed = false;

  for (const [key, nextVal] of Object.entries(updates)) {
    const currentVal: unknown = Reflect.get(item, key);
    if (fieldValueEquals(key, currentVal, nextVal)) continue;
    Reflect.set(item, key, nextVal);
    changed = true;
  }

  return changed;
}

function findTrackAndItem(
  tracks: ReadonlyArray<TimelineTrack>,
  itemId: string,
  preferredTrackId?: string | null
): { track: TimelineTrack; item: TimelineTrackItem } | null {
  if (preferredTrackId) {
    const preferredTrack = tracks.find(t => t.id === preferredTrackId);
    const preferredItem = preferredTrack?.items?.find(i => i.id === itemId);
    if (preferredTrack && preferredItem) {
      return { track: preferredTrack, item: preferredItem };
    }
  }

  for (const track of tracks) {
    const item = track.items?.find(i => i.id === itemId);
    if (item) {
      return { track, item };
    }
  }

  return null;
}

function findItemInTracks(
  tracks: ReadonlyArray<TimelineTrack>,
  itemId: string
): TimelineTrackItem | null {
  for (const track of tracks) {
    const match = track.items?.find(i => i.id === itemId);
    if (match) return match;
  }
  return null;
}

export interface TimelineMutationEngine {
  patchItem: (
    target: TimelineItemTarget,
    updates: Partial<TimelineTrackItem>,
    options?: PatchTimelineItemOptions
  ) => boolean;
  beginGesture: (source: TimelineGestureSource) => TimelineGestureHandle;
  commitGesture: (handle: TimelineGestureHandle | null | undefined) => boolean;
  cancelGesture: (handle: TimelineGestureHandle | null | undefined) => void;
  hasDirtyActiveGestures: () => boolean;
  commitActiveGestures: (options?: { bumpPersistence?: boolean }) => boolean;
  replaceTracks: (
    nextTracks: TimelineTrack[],
    options?: ReplaceTimelineTracksOptions
  ) => boolean;
  hydrateTracks: (
    nextTracks: TimelineTrack[],
    options?: HydrateTimelineTracksOptions
  ) => void;
  syncGlobalStylesToTextTracks: (
    snapshot: Partial<TimelineTrackItem>
  ) => boolean;
}

/**
 * Gesture-aware mutation seam coordinating per-track preview revisions,
 * persistence debouncing/coalescing, and canvas vs timeline drag state.
 */
export function createTimelineMutationEngine(
  refs: TimelineMutationStateRefs
): TimelineMutationEngine {
  function syncGestureFlags(): void {
    const gestures = refs.activeGestures.value;
    refs.isDraggingTimelineItem.value = gestures.some(
      g => g.source === 'timeline'
    );
    refs.canvasGestureActive.value = gestures.some(g => g.source === 'canvas');
  }

  function bumpTrackRevisions(types?: ReadonlyArray<TimelineTrackType>): void {
    const targetTypes = types && types.length > 0 ? types : ALL_TRACK_TYPES;
    const seen = new Set<TimelineTrackType>();
    for (const trackType of targetTypes) {
      if (seen.has(trackType)) continue;
      seen.add(trackType);
      refs.trackRevisions.value[trackType] += 1;
    }
  }

  function markOrBumpPersistence(shouldPersist = true): void {
    if (!shouldPersist) return;
    const gestures = refs.activeGestures.value;
    if (gestures.length > 0) {
      for (const gesture of gestures) {
        gesture.dirty = true;
      }
      return;
    }
    refs.persistenceRevision.value += 1;
  }

  function syncSelectedItemIfSameId(
    itemId: string | undefined,
    updates: Partial<TimelineTrackItem>,
    alreadyUpdatedTargets: ReadonlyArray<TimelineTrackItem>
  ): void {
    const selected = refs.selectedTimelineItem.value;
    if (!selected || !itemId || selected.id !== itemId) return;
    const rawSelected = toRaw(selected);
    if (alreadyUpdatedTargets.some(target => toRaw(target) === rawSelected)) {
      return;
    }
    applyUpdatesToRecord(selected, updates);
  }

  function removeMatchingGesture(
    handle: TimelineGestureHandle | null | undefined
  ): ActiveTimelineGesture | null {
    if (!handle) return null;
    const gestures = refs.activeGestures.value;
    const idx = gestures.findIndex(g => g.id === handle.id);
    if (idx < 0) return null;
    const [removed] = gestures.splice(idx, 1);
    return removed ?? null;
  }

  function patchItem(
    target: TimelineItemTarget,
    updates: Partial<TimelineTrackItem>,
    options: PatchTimelineItemOptions = {}
  ): boolean {
    const tracks = refs.timelineTracks.value || [];

    if (isTimelineItemLookup(target)) {
      const found = findTrackAndItem(tracks, target.itemId, target.trackId);
      if (!found) return false;
      const changed = applyUpdatesToRecord(found.item, updates);
      if (!changed) return false;
      syncSelectedItemIfSameId(found.item.id, updates, [found.item]);
      const trackType = options.trackType ?? resolveTrackType(found.track);
      if (trackType) {
        bumpTrackRevisions([trackType]);
      }
      markOrBumpPersistence(options.persist !== false);
      return true;
    }

    const directItem = target;
    const hasId = typeof directItem.id === 'string' && directItem.id.length > 0;
    const found = hasId ? findTrackAndItem(tracks, directItem.id) : null;

    let changed = false;
    const updatedTargets: TimelineTrackItem[] = [];

    if (found) {
      // Mutate the reactive track proxy first so Vue tracks/templates see changes
      if (applyUpdatesToRecord(found.item, updates)) {
        changed = true;
      }
      updatedTargets.push(found.item);
      if (toRaw(found.item) !== toRaw(directItem)) {
        if (applyUpdatesToRecord(directItem, updates)) {
          changed = true;
        }
        updatedTargets.push(directItem);
      }
    } else {
      changed = applyUpdatesToRecord(directItem, updates);
      updatedTargets.push(directItem);
    }

    if (!changed) return false;

    syncSelectedItemIfSameId(
      hasId ? directItem.id : undefined,
      updates,
      updatedTargets
    );

    const resolvedTrackType =
      options.trackType ??
      resolveTrackType(directItem.type) ??
      (found ? resolveTrackType(found.track) : null);

    if (resolvedTrackType) {
      bumpTrackRevisions([resolvedTrackType]);
    }
    markOrBumpPersistence(options.persist !== false);
    return true;
  }

  function beginGesture(source: TimelineGestureSource): TimelineGestureHandle {
    const id = (refs.nextGestureId.value += 1);
    refs.activeGestures.value.push({ id, source, dirty: false });
    syncGestureFlags();
    return { id, source };
  }

  function commitGesture(
    handle: TimelineGestureHandle | null | undefined
  ): boolean {
    const removed = removeMatchingGesture(handle);
    syncGestureFlags();
    if (!removed || !removed.dirty) {
      return false;
    }
    if (refs.activeGestures.value.length === 0) {
      refs.persistenceRevision.value += 1;
    } else {
      for (const gesture of refs.activeGestures.value) {
        gesture.dirty = true;
      }
    }
    return true;
  }

  function cancelGesture(
    handle: TimelineGestureHandle | null | undefined
  ): void {
    removeMatchingGesture(handle);
    syncGestureFlags();
  }

  function hasDirtyActiveGestures(): boolean {
    return refs.activeGestures.value.some(g => g.dirty);
  }

  function commitActiveGestures(options?: {
    bumpPersistence?: boolean;
  }): boolean {
    const gestures = refs.activeGestures.value;
    if (gestures.length === 0) {
      return false;
    }
    const hadDirty = gestures.some(g => g.dirty);
    refs.activeGestures.value = [];
    syncGestureFlags();
    if (hadDirty && options?.bumpPersistence !== false) {
      refs.persistenceRevision.value += 1;
    }
    return hadDirty;
  }

  function replaceTracks(
    nextTracks: TimelineTrack[],
    options: ReplaceTimelineTracksOptions = {}
  ): boolean {
    if (toRaw(nextTracks) === toRaw(refs.timelineTracks.value)) {
      return false;
    }
    refs.timelineTracks.value = nextTracks;

    if (options.syncSelection !== false && refs.selectedTimelineItem.value) {
      const selected = refs.selectedTimelineItem.value;
      const refreshed = findItemInTracks(nextTracks, selected.id);
      if (refreshed && toRaw(refreshed) !== toRaw(selected)) {
        refs.selectedTimelineItem.value = refreshed;
      }
    }

    bumpTrackRevisions(options.affectedTypes);
    markOrBumpPersistence(options.persist !== false);
    return true;
  }

  function hydrateTracks(
    nextTracks: TimelineTrack[],
    options: HydrateTimelineTracksOptions = {}
  ): void {
    refs.activeGestures.value = [];
    syncGestureFlags();
    refs.timelineTracks.value = nextTracks;
    bumpTrackRevisions(options.affectedTypes);
  }

  function syncGlobalStylesToTextTracks(
    snapshot: Partial<TimelineTrackItem>
  ): boolean {
    const tracks = refs.timelineTracks.value || [];
    const updates: Partial<TimelineTrackItem> = {
      ...snapshot,
      linkToGlobal: true
    };
    let anyChanged = false;

    for (const track of tracks) {
      if (resolveTrackType(track) !== 'text') continue;
      for (const item of track.items || []) {
        if (item.linkToGlobal === false) continue;
        if (applyUpdatesToRecord(item, updates)) {
          anyChanged = true;
          syncSelectedItemIfSameId(item.id, updates, [item]);
        }
      }
    }

    if (!anyChanged) return false;
    bumpTrackRevisions(['text']);
    markOrBumpPersistence(true);
    return true;
  }

  return {
    patchItem,
    beginGesture,
    commitGesture,
    cancelGesture,
    hasDirtyActiveGestures,
    commitActiveGestures,
    replaceTracks,
    hydrateTracks,
    syncGlobalStylesToTextTracks
  };
}
