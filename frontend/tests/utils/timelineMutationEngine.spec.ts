import { describe, it, expect } from 'vitest';
import { ref } from 'vue';
import {
  createInitialTrackRevisions,
  createTimelineMutationEngine,
  type ActiveTimelineGesture,
  type TimelineMutationStateRefs
} from '../../app/utils/timelineMutationEngine';
import type {
  TimelineTrack,
  TimelineTrackItem,
  TimelineTrackRevisions
} from '../../app/types/clipper';

function createSharedRefs(
  initialTracks?: TimelineTrack[]
): TimelineMutationStateRefs {
  return {
    timelineTracks: ref<TimelineTrack[]>(
      initialTracks ?? [
        {
          id: 'text',
          name: 'Text 1',
          type: 'text',
          items: [
            {
              id: 'txt-1',
              type: 'text',
              content: 'Hello',
              start: 0,
              duration: 5,
              font: 'Outfit',
              fontSize: 80,
              linkToGlobal: true
            },
            {
              id: 'txt-2',
              type: 'text',
              content: 'Custom',
              start: 6,
              duration: 3,
              font: 'Inter',
              fontSize: 64,
              linkToGlobal: false
            }
          ]
        },
        {
          id: 'image',
          name: 'Image 1',
          type: 'image',
          items: [
            {
              id: 'img-1',
              type: 'image',
              name: 'logo.png',
              src: '/assets/image_library/logo.png',
              start: 0,
              duration: 5,
              x: 100,
              y: 200,
              width: 400,
              height: 400,
              crop: { x: 0.1, y: 0.2, width: 0.8, height: 0.6 }
            }
          ]
        },
        {
          id: 'video',
          name: 'Main Video',
          type: 'video',
          items: [{ id: 'vid-1', type: 'video', start: 0, duration: 20 }]
        },
        {
          id: 'audio',
          name: 'Audio 1',
          type: 'audio',
          items: [{ id: 'aud-1', type: 'audio', start: 0, duration: 10 }]
        }
      ]
    ),
    selectedTimelineItem: ref<TimelineTrackItem | null>(null),
    trackRevisions: ref<TimelineTrackRevisions>(createInitialTrackRevisions()),
    persistenceRevision: ref<number>(0),
    canvasGestureActive: ref<boolean>(false),
    isDraggingTimelineItem: ref<boolean>(false),
    activeGestures: ref<ActiveTimelineGesture[]>([]),
    nextGestureId: ref<number>(0)
  };
}

describe('timelineMutationEngine', () => {
  it('patches only changed fields, bumps only affected track revision, and ignores identical updates', () => {
    const refs = createSharedRefs();
    const engine = createTimelineMutationEngine(refs);
    const imageItem = refs.timelineTracks.value[1]!.items[0]!;

    const noopResult = engine.patchItem(imageItem, {
      x: 100,
      y: 200,
      crop: { x: 0.1, y: 0.2, width: 0.8, height: 0.6 }
    });
    expect(noopResult).toBe(false);
    expect(refs.trackRevisions.value).toEqual({
      video: 0,
      image: 0,
      audio: 0,
      text: 0
    });
    expect(refs.persistenceRevision.value).toBe(0);

    const changedResult = engine.patchItem(imageItem, { x: 145 });
    expect(changedResult).toBe(true);
    expect(imageItem.x).toBe(145);
    expect(refs.trackRevisions.value).toEqual({
      video: 0,
      image: 1,
      audio: 0,
      text: 0
    });
    expect(refs.persistenceRevision.value).toBe(1);
  });

  it('keeps canvasGestureActive true and persistenceRevision at 0 during 60Hz canvas ticks, committing once on end', () => {
    const refs = createSharedRefs();
    const engine = createTimelineMutationEngine(refs);
    const imageItem = refs.timelineTracks.value[1]!.items[0]!;

    const handle = engine.beginGesture('canvas');
    expect(refs.canvasGestureActive.value).toBe(true);
    expect(refs.isDraggingTimelineItem.value).toBe(false);

    for (let i = 1; i <= 60; i++) {
      engine.patchItem(
        imageItem,
        { x: 100 + i, y: 200 + i },
        { trackType: 'image' }
      );
    }

    expect(refs.trackRevisions.value.image).toBe(60);
    expect(refs.trackRevisions.value.text).toBe(0);
    expect(refs.trackRevisions.value.video).toBe(0);
    expect(refs.trackRevisions.value.audio).toBe(0);
    expect(refs.persistenceRevision.value).toBe(0);

    const committed = engine.commitGesture(handle);
    expect(committed).toBe(true);
    expect(refs.canvasGestureActive.value).toBe(false);
    expect(refs.persistenceRevision.value).toBe(1);

    // A no-op gesture commits with 0 persistence bumps
    const emptyHandle = engine.beginGesture('canvas');
    engine.patchItem(imageItem, { x: 160 }, { trackType: 'image' });
    const committedEmpty = engine.commitGesture(emptyHandle);
    expect(committedEmpty).toBe(false);
    expect(refs.canvasGestureActive.value).toBe(false);
    expect(refs.persistenceRevision.value).toBe(1);
  });

  it('sets isDraggingTimelineItem for timeline gestures and discards persistence on cancelGesture', () => {
    const refs = createSharedRefs();
    const engine = createTimelineMutationEngine(refs);
    const audioItem = refs.timelineTracks.value[3]!.items[0]!;

    const dragHandle = engine.beginGesture('timeline');
    expect(refs.isDraggingTimelineItem.value).toBe(true);
    expect(refs.canvasGestureActive.value).toBe(false);

    engine.patchItem(audioItem, { start: 4 });
    expect(refs.persistenceRevision.value).toBe(0);

    engine.cancelGesture(dragHandle);
    expect(refs.isDraggingTimelineItem.value).toBe(false);
    expect(refs.persistenceRevision.value).toBe(0);

    const secondHandle = engine.beginGesture('timeline');
    engine.patchItem(audioItem, { start: 6 });
    expect(engine.commitGesture(secondHandle)).toBe(true);
    expect(refs.isDraggingTimelineItem.value).toBe(false);
    expect(refs.persistenceRevision.value).toBe(1);
  });

  it('suppresses persistence during inspector gestures without toggling canvas or timeline drag flags', () => {
    const refs = createSharedRefs();
    const engine = createTimelineMutationEngine(refs);
    const textItem = refs.timelineTracks.value[0]!.items[0]!;

    const inspectorHandle = engine.beginGesture('inspector');
    expect(refs.canvasGestureActive.value).toBe(false);
    expect(refs.isDraggingTimelineItem.value).toBe(false);

    for (let size = 82; size <= 100; size += 2) {
      engine.patchItem(textItem, { fontSize: size }, { trackType: 'text' });
    }
    expect(refs.trackRevisions.value.text).toBe(10);
    expect(refs.persistenceRevision.value).toBe(0);

    expect(engine.commitGesture(inspectorHandle)).toBe(true);
    expect(refs.persistenceRevision.value).toBe(1);
  });

  it('skips replaceTracks no-ops, bumps only affectedTypes, and clears active gestures on hydrateTracks without persisting', () => {
    const refs = createSharedRefs();
    const engine = createTimelineMutationEngine(refs);

    expect(engine.replaceTracks(refs.timelineTracks.value)).toBe(false);
    expect(refs.persistenceRevision.value).toBe(0);

    const nextTracks = refs.timelineTracks.value.map(t =>
      t.id === 'image' ? { ...t, hidden: true } : t
    );
    expect(engine.replaceTracks(nextTracks, { affectedTypes: ['image'] })).toBe(
      true
    );
    expect(refs.trackRevisions.value).toEqual({
      video: 0,
      image: 1,
      audio: 0,
      text: 0
    });
    expect(refs.persistenceRevision.value).toBe(1);

    engine.beginGesture('canvas');
    engine.hydrateTracks(refs.timelineTracks.value);
    expect(refs.canvasGestureActive.value).toBe(false);
    expect(refs.isDraggingTimelineItem.value).toBe(false);
    expect(refs.trackRevisions.value).toEqual({
      video: 1,
      image: 2,
      audio: 1,
      text: 1
    });
    expect(refs.persistenceRevision.value).toBe(1);
  });

  it('syncs global styles only to linked text items with a single revision bump and no-ops when unchanged', () => {
    const refs = createSharedRefs();
    const engine = createTimelineMutationEngine(refs);

    expect(
      engine.syncGlobalStylesToTextTracks({
        font: 'Outfit',
        fontSize: 80
      })
    ).toBe(false);
    expect(refs.trackRevisions.value.text).toBe(0);
    expect(refs.persistenceRevision.value).toBe(0);

    expect(
      engine.syncGlobalStylesToTextTracks({
        font: 'Montserrat',
        fontSize: 96
      })
    ).toBe(true);
    expect(refs.timelineTracks.value[0]!.items[0]!.font).toBe('Montserrat');
    expect(refs.timelineTracks.value[0]!.items[0]!.fontSize).toBe(96);
    expect(refs.timelineTracks.value[0]!.items[1]!.font).toBe('Inter');
    expect(refs.trackRevisions.value.text).toBe(1);
    expect(refs.persistenceRevision.value).toBe(1);
  });

  it('coordinates gesture suppression and revision state across multiple engine instances sharing refs', () => {
    const refs = createSharedRefs();
    const engineA = createTimelineMutationEngine(refs);
    const engineB = createTimelineMutationEngine(refs);
    const textItem = refs.timelineTracks.value[0]!.items[0]!;

    const handleA = engineA.beginGesture('canvas');
    engineB.patchItem(textItem, { x: 420 }, { trackType: 'text' });

    expect(refs.canvasGestureActive.value).toBe(true);
    expect(refs.trackRevisions.value.text).toBe(1);
    expect(refs.persistenceRevision.value).toBe(0);

    expect(engineA.commitGesture(handleA)).toBe(true);
    expect(refs.canvasGestureActive.value).toBe(false);
    expect(refs.persistenceRevision.value).toBe(1);
  });

  it('ignores null or undefined handles without popping unrelated active gestures', () => {
    const refs = createSharedRefs();
    const engine = createTimelineMutationEngine(refs);
    const textItem = refs.timelineTracks.value[0]!.items[0]!;

    const handle = engine.beginGesture('canvas');
    engine.patchItem(textItem, { content: 'Edited' }, { trackType: 'text' });

    expect(engine.commitGesture(null)).toBe(false);
    engine.cancelGesture(undefined);
    expect(refs.activeGestures.value).toHaveLength(1);
    expect(refs.canvasGestureActive.value).toBe(true);
    expect(refs.persistenceRevision.value).toBe(0);

    expect(engine.commitGesture(handle)).toBe(true);
    expect(refs.activeGestures.value).toHaveLength(0);
    expect(refs.canvasGestureActive.value).toBe(false);
    expect(refs.persistenceRevision.value).toBe(1);
  });

  it('tracks hasDirtyActiveGestures, commits active gestures with configurable persistence bump, and ignores stale handles', () => {
    const refs = createSharedRefs();
    const engine = createTimelineMutationEngine(refs);
    const textItem = refs.timelineTracks.value[0]!.items[0]!;

    expect(engine.hasDirtyActiveGestures()).toBe(false);
    expect(engine.commitActiveGestures()).toBe(false);

    // Clean gesture (no edits): commitActiveGestures returns false and clears flags without bumping persistence
    const cleanHandle = engine.beginGesture('timeline');
    expect(refs.isDraggingTimelineItem.value).toBe(true);
    expect(engine.hasDirtyActiveGestures()).toBe(false);
    expect(engine.commitActiveGestures()).toBe(false);
    expect(refs.isDraggingTimelineItem.value).toBe(false);
    expect(refs.activeGestures.value).toHaveLength(0);
    expect(refs.persistenceRevision.value).toBe(0);
    expect(engine.commitGesture(cleanHandle)).toBe(false);

    // Dirty gesture committed with bumpPersistence: false clears flags and returns true without bumping persistenceRevision
    const canvasHandle = engine.beginGesture('canvas');
    engine.patchItem(textItem, { x: 300 }, { trackType: 'text' });
    expect(engine.hasDirtyActiveGestures()).toBe(true);
    expect(engine.commitActiveGestures({ bumpPersistence: false })).toBe(true);
    expect(engine.hasDirtyActiveGestures()).toBe(false);
    expect(refs.canvasGestureActive.value).toBe(false);
    expect(refs.persistenceRevision.value).toBe(0);

    // Stale handle commit/cancel after commitActiveGestures are safe no-ops
    expect(engine.commitGesture(canvasHandle)).toBe(false);
    engine.cancelGesture(canvasHandle);
    expect(refs.persistenceRevision.value).toBe(0);

    // Default commitActiveGestures bumps persistenceRevision
    engine.beginGesture('inspector');
    engine.patchItem(textItem, { fontSize: 90 }, { trackType: 'text' });
    expect(engine.hasDirtyActiveGestures()).toBe(true);
    expect(engine.commitActiveGestures()).toBe(true);
    expect(engine.hasDirtyActiveGestures()).toBe(false);
    expect(refs.persistenceRevision.value).toBe(1);
  });
});
