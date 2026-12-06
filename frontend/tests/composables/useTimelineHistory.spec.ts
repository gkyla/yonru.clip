// @vitest-environment nuxt
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { isReactive } from 'vue';
import { useState } from '#app';
import { useTimelineState } from '../../app/composables/useTimelineState';
import { useClipperState } from '../../app/composables/useClipperState';
import type {
  HistorySnapshot,
  TimelineTrack,
  TranscriptSegment
} from '../../app/types/clipper';

// Mock $fetch so the async save-before-clear watcher resolves quickly in tests
vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({ status: 'ok' }));

describe('useTimelineState History Tracking - Undo/Redo', () => {
  beforeEach(() => {
    // Reset global Nuxt states
    const thumbnailEnabled = useState<boolean>('thumbnailEnabled', () => false);
    const thumbnailDuration = useState<number>('thumbnailDuration', () => 0);
    const videoDuration = useState<number>('videoDuration', () => 60);
    const currentTime = useState<number>('currentTime', () => 0);
    const folderName = useState<string | null>(
      'folderName',
      () => 'test_folder'
    );
    const clipId = useState<string | null>('clipId', () => 'test_clip');

    thumbnailEnabled.value = false;
    thumbnailDuration.value = 0;
    videoDuration.value = 60;
    currentTime.value = 0;
    folderName.value = 'test_folder';
    clipId.value = 'test_clip';

    const undoStack = useState<any[]>('timelineUndoStack', () => []);
    const redoStack = useState<any[]>('timelineRedoStack', () => []);
    undoStack.value = [];
    redoStack.value = [];
    useState<number>('timelineHistoryRevision', () => 0).value = 0;
    useState<boolean>('hasUnsavedHistory', () => false).value = false;
    useState<boolean>('isHydratingHistory', () => false).value = false;
    useState<boolean>('isSavingLocked', () => false).value = false;

    const tracks = useState<any[]>('timelineTracks', () => [
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio layers', type: 'audio', items: [] },
      { id: 'text', name: 'Text layers', type: 'text', items: [] }
    ]);
    tracks.value = [
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio layers', type: 'audio', items: [] },
      { id: 'text', name: 'Text layers', type: 'text', items: [] }
    ];

    const transcript = useState<any[]>('fullTranscript', () => []);
    transcript.value = [
      { id: '1', start: 0, duration: 2, text: 'Hello' },
      { id: '2', start: 2, duration: 3, text: 'World' }
    ];
  });

  it('initially has empty stacks', () => {
    const { canUndo, canRedo } = useTimelineState();
    expect(canUndo.value).toBe(false);
    expect(canRedo.value).toBe(false);
  });

  it('pushes to undo stack when modify operations are triggered', () => {
    const { addTimelineItem, commitToHistory, canUndo, canRedo } =
      useTimelineState();

    commitToHistory();
    addTimelineItem('text', { content: 'Test Text', start: 5, duration: 3 });

    expect(canUndo.value).toBe(true);
    expect(canRedo.value).toBe(false);
  });

  it('does not push to stack if no changes are made', () => {
    const { commitToHistory } = useTimelineState();
    const undoStack = useState<any[]>('timelineUndoStack');

    commitToHistory();
    expect(undoStack.value.length).toBe(1);

    // Commit again without mutating anything
    commitToHistory();
    expect(undoStack.value.length).toBe(1); // Should still be 1 (ignored duplicate)
  });

  it('undo restores the state, redo reapplies it', () => {
    const {
      addTimelineItem,
      commitToHistory,
      undo,
      redo,
      timelineTracks,
      canUndo,
      canRedo
    } = useTimelineState();

    // 1. Initial items are empty
    expect(timelineTracks.value.find(t => t.id === 'text')?.items.length).toBe(
      0
    );

    // 2. Add item (explicitly committing beforehand)
    commitToHistory();
    addTimelineItem('text', {
      content: 'Undoable Item',
      start: 1,
      duration: 4
    });
    expect(timelineTracks.value.find(t => t.id === 'text')?.items.length).toBe(
      1
    );
    expect(canUndo.value).toBe(true);

    // 3. Undo
    undo();
    expect(timelineTracks.value.find(t => t.id === 'text')?.items.length).toBe(
      0
    );
    expect(canUndo.value).toBe(false);
    expect(canRedo.value).toBe(true);

    // 4. Redo
    redo();
    expect(timelineTracks.value.find(t => t.id === 'text')?.items.length).toBe(
      1
    );
    expect(canUndo.value).toBe(true);
    expect(canRedo.value).toBe(false);
  });

  it('reverts fullTranscript alongside tracks on undo/redo', () => {
    const { deleteTimelineItem, undo, redo } = useTimelineState();
    const transcript = useState<any[]>('fullTranscript');
    const { timelineTracks } = useTimelineState();

    // Add an item first
    const { addTimelineItem } = useTimelineState();
    addTimelineItem('text', {
      id: 'text-1',
      content: 'Subtitle text',
      start: 1,
      duration: 4
    });

    // Modify transcript text manually (e.g. user edit)
    const { commitToHistory } = useTimelineState();
    commitToHistory();
    transcript.value = [{ id: '1', start: 0, duration: 2, text: 'Hello Mod' }];

    // Undo should restore original transcript
    undo();
    expect(transcript.value[0].text).toBe('Hello');

    // Redo should apply the modification
    redo();
    expect(transcript.value[0].text).toBe('Hello Mod');
  });

  it('limits history stack size to 50', () => {
    const { commitToHistory } = useTimelineState();
    const undoStack = useState<HistorySnapshot[]>(
      'timelineUndoStack',
      () => []
    );
    const tracks = useState<TimelineTrack[]>('timelineTracks', () => []);

    for (let i = 0; i < 60; i++) {
      // Mutate something so it gets pushed
      const firstTrack = tracks.value[0];
      expect(firstTrack).toBeDefined();
      if (firstTrack) {
        firstTrack.items = [{ id: `item-${i}`, start: 0, duration: 1 }];
      }
      commitToHistory();
    }

    expect(undoStack.value.length).toBe(50);
  });

  it('handles circular references in fullTranscript gracefully', () => {
    const { commitToHistory } = useTimelineState();
    const transcript = useState<any[]>('fullTranscript');

    // Create a circular structure similar to the real app
    const seg: any = {
      id: 'circular-1',
      start: 0,
      duration: 2,
      text: 'Circular'
    };
    const wordObj: any = {
      text: 'Circular',
      start: 0,
      end: 2,
      originalSegment: seg
    };
    seg.flatWords = [wordObj];

    transcript.value = [seg];

    // This should NOT throw an error
    expect(() => commitToHistory()).not.toThrow();
  });

  it('correctly undoes a split in a single undo step', () => {
    const { addTimelineItem, commitToHistory, undo, timelineTracks } =
      useTimelineState();

    // 1. Add item A (from start 0, duration 20)
    commitToHistory();
    addTimelineItem('video', { id: 'segment-1', start: 0, duration: 20 });

    // Clear history to start fresh
    const undoStack = useState<any[]>('timelineUndoStack');
    undoStack.value = [];

    // 2. Perform a Split at time 10:
    commitToHistory(); // Start of splitSelected
    const originalItem = timelineTracks.value[0]!.items[0]!;
    originalItem.duration = 10;
    addTimelineItem('video', { id: 'segment-2', start: 10, duration: 10 });

    expect(timelineTracks.value[0]!.items.length).toBe(2);
    expect(timelineTracks.value[0]!.items[1]!.duration).toBe(10);

    // 3. User undoes the split
    undo();

    // It should immediately restore the original segment-1 (duration 20)
    expect(timelineTracks.value[0]!.items.length).toBe(1);
    expect(timelineTracks.value[0]!.items[0]!.id).toBe('segment-1');
    expect(timelineTracks.value[0]!.items[0]!.duration).toBe(20);
  });

  it('preserves Clip B hydrated history on clipId change and clears stacks only via explicit resetHistory/resetTimeline', async () => {
    const { nextTick } = await import('vue');
    const {
      commitToHistory,
      loadHistoryFromResponse,
      resetHistory,
      resetTimeline,
      historyRevision,
      hasUnsavedHistory,
      timelineTracks
    } = useTimelineState();
    const folderName = useState<string | null>('folderName');
    const clipId = useState<string | null>('clipId');
    const undoStack = useState<HistorySnapshot[]>(
      'timelineUndoStack',
      () => []
    );
    const redoStack = useState<HistorySnapshot[]>(
      'timelineRedoStack',
      () => []
    );

    commitToHistory();
    timelineTracks.value[0]!.items = [
      { id: 'some-item', start: 0, duration: 1 }
    ];
    commitToHistory();
    expect(undoStack.value.length).toBeGreaterThan(0);
    const revBeforeReset = historyRevision.value;

    // Explicit resetHistory clears stacks without bumping historyRevision
    resetHistory();
    expect(undoStack.value.length).toBe(0);
    expect(redoStack.value.length).toBe(0);
    expect(hasUnsavedHistory.value).toBe(false);
    expect(historyRevision.value).toBe(revBeforeReset);

    // Atomic clip switch: change folderName/clipId and immediately hydrate Clip B history
    folderName.value = 'another_folder';
    clipId.value = 'another_clip';
    loadHistoryFromResponse({
      undo_stack: [{ tracks: [], transcript: [], selectedId: 'clip-b-undo' }],
      redo_stack: [{ tracks: [], transcript: [], selectedId: 'clip-b-redo' }]
    });
    await nextTick();
    await new Promise(resolve => setTimeout(resolve, 50));

    // Clip B stacks must remain intact across nextTick and timers (no async watcher wipe)
    expect(undoStack.value).toHaveLength(1);
    expect(undoStack.value[0]?.selectedId).toBe('clip-b-undo');
    expect(redoStack.value).toHaveLength(1);
    expect(redoStack.value[0]?.selectedId).toBe('clip-b-redo');
    expect(historyRevision.value).toBe(revBeforeReset);

    // Explicit resetTimeline also clears history without bumping historyRevision
    resetTimeline();
    expect(undoStack.value.length).toBe(0);
    expect(redoStack.value.length).toBe(0);
    expect(historyRevision.value).toBe(revBeforeReset);
  });

  it('bumps historyRevision on commit/undo/redo including 51st+ commit at capacity 50 while ignoring hydration/reset', async () => {
    const { initPersistence } = useClipperState();
    const {
      commitToHistory,
      undo,
      redo,
      loadHistoryFromResponse,
      resetHistory,
      historyRevision,
      hasUnsavedHistory
    } = useTimelineState();
    const undoStack = useState<HistorySnapshot[]>(
      'timelineUndoStack',
      () => []
    );
    const tracks = useState<TimelineTrack[]>('timelineTracks', () => []);

    initPersistence();
    hasUnsavedHistory.value = false;
    const initialRevision = historyRevision.value;

    // Hydrating history from API response must NOT bump historyRevision or mark unsaved
    loadHistoryFromResponse({
      undo_stack: [{ tracks: [], transcript: [], selectedId: null }],
      redo_stack: []
    });

    const { nextTick } = await import('vue');
    await nextTick();
    expect(historyRevision.value).toBe(initialRevision);
    expect(hasUnsavedHistory.value).toBe(false);

    // Explicit resetHistory must NOT bump historyRevision
    resetHistory();
    await nextTick();
    expect(historyRevision.value).toBe(initialRevision);
    expect(hasUnsavedHistory.value).toBe(false);

    // Commit to history bumps historyRevision and marks hasUnsavedHistory
    tracks.value[0]!.items = [{ id: 'item-init', start: 0, duration: 1 }];
    commitToHistory();
    await nextTick();
    expect(historyRevision.value).toBe(initialRevision + 1);
    expect(hasUnsavedHistory.value).toBe(true);

    // Fill to capacity 50 and verify 51st+ commit still bumps historyRevision
    for (let i = 1; i <= 52; i++) {
      tracks.value[0]!.items = [{ id: `item-${i}`, start: 0, duration: 1 }];
      commitToHistory();
    }
    expect(undoStack.value.length).toBe(50);
    const revAtCap = historyRevision.value;

    hasUnsavedHistory.value = false;
    tracks.value[0]!.items = [{ id: 'item-53-at-cap', start: 0, duration: 1 }];
    commitToHistory();
    await nextTick();
    expect(undoStack.value.length).toBe(50);
    expect(historyRevision.value).toBe(revAtCap + 1);
    expect(hasUnsavedHistory.value).toBe(true);

    // Undo and redo each bump historyRevision
    hasUnsavedHistory.value = false;
    undo();
    await nextTick();
    expect(historyRevision.value).toBe(revAtCap + 2);
    expect(hasUnsavedHistory.value).toBe(true);

    hasUnsavedHistory.value = false;
    redo();
    await nextTick();
    expect(historyRevision.value).toBe(revAtCap + 3);
    expect(hasUnsavedHistory.value).toBe(true);
  });

  it('worst-case: handles 55 sequential edits, respects 50 stack limit, and drops oldest states', () => {
    const { commitToHistory, undo, redo } = useTimelineState();
    const undoStack = useState<any[]>('timelineUndoStack');
    const redoStack = useState<any[]>('timelineRedoStack');
    const transcript = useState<any[]>('fullTranscript');

    // 1. Perform 55 sequential edits
    for (let i = 1; i <= 55; i++) {
      commitToHistory();
      transcript.value = [
        { id: '1', start: 0, duration: 2, text: `Edit ${i}` }
      ];
    }
    // Commit the final state
    commitToHistory();

    // Since stack capacity is 50, the undoStack length should be capped at 50
    expect(undoStack.value.length).toBe(50);

    // 2. Undo repeatedly to check boundaries
    let undoCount = 0;
    while (undoStack.value.length > 0) {
      undo();
      undoCount++;
    }

    // We should be able to undo exactly 50 times
    expect(undoCount).toBe(50);

    // The text should have reverted to "Edit 6" (since the first 5 edits were discarded)
    expect(transcript.value[0].text).toBe('Edit 6');

    // 3. Redo repeatedly to check boundaries
    let redoCount = 0;
    while (redoStack.value.length > 0) {
      redo();
      redoCount++;
    }

    expect(redoCount).toBe(50);
    expect(transcript.value[0].text).toBe('Edit 55');
  });

  it('worst-case: fork history clears the redo stack on new commit after undo', () => {
    const { commitToHistory, undo } = useTimelineState();
    const redoStack = useState<any[]>('timelineRedoStack');
    const transcript = useState<any[]>('fullTranscript');

    // Commit 1
    commitToHistory();
    transcript.value = [{ id: '1', start: 0, duration: 2, text: 'Initial' }];

    // Commit 2
    commitToHistory();
    transcript.value = [{ id: '1', start: 0, duration: 2, text: 'Modified A' }];

    // Commit 3
    commitToHistory();
    transcript.value = [{ id: '1', start: 0, duration: 2, text: 'Modified B' }];

    commitToHistory();

    // Undo twice
    undo();
    undo();
    expect(redoStack.value.length).toBe(2);

    // Make a new modification (fork history)
    commitToHistory();
    transcript.value = [
      { id: '1', start: 0, duration: 2, text: 'Forked Edit' }
    ];
    commitToHistory();

    // Redo stack must be cleared
    expect(redoStack.value.length).toBe(0);
  });

  it('worst-case: verifies structural sharing reference equality for unchanged items', () => {
    const { commitToHistory } = useTimelineState();
    const transcript = useState<any[]>('fullTranscript');
    const undoStack = useState<any[]>('timelineUndoStack');

    // Initialize large transcript
    const items = Array.from({ length: 10 }, (_, i) => ({
      id: `seg-${i}`,
      start: i,
      duration: 1,
      text: `Original ${i}`
    }));
    transcript.value = items;

    // Commit initial state
    commitToHistory();

    // Mutate only the 5th item
    const modifiedItems = [...transcript.value];
    modifiedItems[5] = { ...modifiedItems[5], text: 'Changed 5' };
    transcript.value = modifiedItems;

    // Commit again
    commitToHistory();

    const snapshot1 = undoStack.value[0];
    const snapshot2 = undoStack.value[1];

    // Verify structural sharing:
    // Unchanged elements should share identical references
    expect(snapshot2.transcript[0]).toBe(snapshot1.transcript[0]);
    expect(snapshot2.transcript[1]).toBe(snapshot1.transcript[1]);
    expect(snapshot2.transcript[4]).toBe(snapshot1.transcript[4]);

    // The changed element must have a different reference
    expect(snapshot2.transcript[5]).not.toBe(snapshot1.transcript[5]);
    expect(snapshot2.transcript[5].text).toBe('Changed 5');
    expect(snapshot1.transcript[5].text).toBe('Original 5');
  });
});

describe('TimelineTransactionEngine - Deepened Standalone Engine', () => {
  it('encapsulates undo and redo stacks with getters and structural sharing', async () => {
    const { TimelineTransactionEngine } =
      await import('../../app/utils/timelineHistory');
    const engine = new TimelineTransactionEngine(50);

    expect(engine.canUndo).toBe(false);
    expect(engine.canRedo).toBe(false);
    expect(engine.undoCount).toBe(0);
    expect(engine.redoCount).toBe(0);

    const initialTracks: TimelineTrack[] = [
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      {
        id: 'text',
        name: 'Text layers',
        type: 'text',
        items: [{ id: 'item-1', start: 0, duration: 5, content: 'First' }]
      }
    ];
    const initialTranscript: TranscriptSegment[] = [
      { id: 'seg-1', start: 0, duration: 5, text: 'First transcript' }
    ];

    // 1. Commit initial
    const committed1 = engine.commit(
      initialTracks,
      initialTranscript,
      'item-1'
    );
    expect(committed1).toBe(true);
    expect(engine.canUndo).toBe(true);
    expect(engine.canRedo).toBe(false);
    expect(engine.undoCount).toBe(1);

    // 2. Commit without change should return false and not grow stack
    const committedDuplicate = engine.commit(
      initialTracks,
      initialTranscript,
      'item-1'
    );
    expect(committedDuplicate).toBe(false);
    expect(engine.undoCount).toBe(1);

    // 3. Mutate tracks in UI without committing yet, then undo
    const mutatedTracks: TimelineTrack[] = [
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      {
        id: 'text',
        name: 'Text layers',
        type: 'text',
        items: [{ id: 'item-1', start: 0, duration: 5, content: 'Second' }]
      }
    ];

    // 4. Undo restores initial state and pushes mutated state to redo stack
    const poppedUndo = engine.undo(mutatedTracks, initialTranscript, 'item-1');
    expect(poppedUndo).not.toBeNull();
    expect(poppedUndo?.tracks[1]?.items[0]?.content).toBe('First');
    expect(engine.canUndo).toBe(false);
    expect(engine.canRedo).toBe(true);
    expect(engine.undoCount).toBe(0);
    expect(engine.redoCount).toBe(1);

    // 5. Redo restores mutated state and pushes initial state to undo stack
    const poppedRedo = engine.redo(initialTracks, initialTranscript, 'item-1');
    expect(poppedRedo).not.toBeNull();
    expect(poppedRedo?.tracks[1]?.items[0]?.content).toBe('Second');
    expect(engine.undoCount).toBe(1);
    expect(engine.redoCount).toBe(0);

    // 6. Export stacks & Hydrate
    const exported = engine.exportStacks();
    expect(exported.undo_stack.length).toBe(1);
    expect(exported.redo_stack.length).toBe(0);

    const freshEngine = new TimelineTransactionEngine(50);
    freshEngine.hydrate(exported.undo_stack, exported.redo_stack);
    expect(freshEngine.undoCount).toBe(1);
    expect(freshEngine.canUndo).toBe(true);

    // 7. Clear
    freshEngine.clear();
    expect(freshEngine.undoCount).toBe(0);
    expect(freshEngine.canUndo).toBe(false);
  });

  it('detects track additions, deletions, and muted/hidden metadata changes across commit, undo, and redo', async () => {
    const { TimelineTransactionEngine } =
      await import('../../app/utils/timelineHistory');
    const engine = new TimelineTransactionEngine(50);

    const baseTracks: TimelineTrack[] = [
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ];
    const withExtraTrack: TimelineTrack[] = [
      { id: 'text-2', name: 'Text 2', type: 'text', items: [], hidden: true },
      ...baseTracks
    ];

    // Commit 4-track state, then commit 3-track state (last track deleted -> shorter array)
    expect(engine.commit(withExtraTrack, [], null)).toBe(true);
    expect(engine.commit(baseTracks, [], null)).toBe(true);
    expect(engine.undoCount).toBe(2);

    // Pop back to withExtraTrack, then test muted/hidden metadata change on trailing track removal
    const tracksWithTrailingAudio: TimelineTrack[] = [
      ...baseTracks,
      { id: 'audio-2', name: 'Audio 2', type: 'audio', items: [], muted: false }
    ];
    const engine2 = new TimelineTransactionEngine(50);
    expect(engine2.commit(tracksWithTrailingAudio, [], null)).toBe(true);
    // Deleting trailing audio-2 leaves identical prefix tracks[0..2]
    expect(engine2.commit(baseTracks, [], null)).toBe(true);
    expect(engine2.undoCount).toBe(2);

    // Toggle muted on audio-2
    const mutedTracks: TimelineTrack[] = [
      ...baseTracks,
      { id: 'audio-2', name: 'Audio 2', type: 'audio', items: [], muted: true }
    ];
    expect(engine2.commit(mutedTracks, [], null)).toBe(true);
    expect(engine2.undoCount).toBe(3);

    const undoPop = engine2.undo(
      [
        { id: 'text', name: 'Text 1', type: 'text', items: [], hidden: true },
        { id: 'video', name: 'Main Video', type: 'video', items: [] },
        { id: 'audio', name: 'Audio 1', type: 'audio', items: [] },
        {
          id: 'audio-2',
          name: 'Audio 2',
          type: 'audio',
          items: [],
          muted: true
        }
      ],
      [],
      null
    );
    expect(undoPop?.tracks[3]?.muted).toBe(true);

    const redoPop = engine2.redo(baseTracks, [], null);
    expect(redoPop?.tracks[0]?.hidden).toBe(true);
    expect(redoPop?.tracks[3]?.muted).toBe(true);
  });

  it('commits, clones, undoes, and redoes non-destructive image crop edits without sharing mutable crop objects', async () => {
    const { TimelineTransactionEngine } =
      await import('../../app/utils/timelineHistory');
    const engine = new TimelineTransactionEngine(50);

    const tracksBefore: TimelineTrack[] = [
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      {
        id: 'image',
        name: 'Image 1',
        type: 'image',
        items: [
          {
            id: 'img-h1',
            type: 'image',
            start: 0,
            duration: 5,
            x: 270,
            y: 690,
            width: 540,
            height: 540,
            crop: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 }
          }
        ]
      },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ];

    expect(engine.commit(tracksBefore, [], 'img-h1')).toBe(true);

    // Changing only crop (leaving x/y/width/height identical) must record a new snapshot
    const tracksCropped: TimelineTrack[] = [
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      {
        id: 'image',
        name: 'Image 1',
        type: 'image',
        items: [
          {
            ...tracksBefore[1]!.items[0]!,
            crop: { x: 0.25, y: 0.2, width: 0.5, height: 0.5 }
          }
        ]
      },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ];

    // Mutate source crop object in-place after commit to verify snapshot isolation
    expect(engine.commit(tracksCropped, [], 'img-h1')).toBe(true);
    expect(engine.undoCount).toBe(2);

    const tracksCurrent: TimelineTrack[] = [
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      {
        id: 'image',
        name: 'Image 1',
        type: 'image',
        items: [
          {
            ...tracksBefore[1]!.items[0]!,
            crop: undefined
          }
        ]
      },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ];

    const poppedCrop = engine.undo(tracksCurrent, [], 'img-h1');
    expect(poppedCrop?.tracks[1]?.items[0]?.crop).toEqual({
      x: 0.25,
      y: 0.2,
      width: 0.5,
      height: 0.5
    });

    const poppedOrig = engine.undo(poppedCrop!.tracks, [], 'img-h1');
    expect(poppedOrig?.tracks[1]?.items[0]?.crop).toEqual({
      x: 0.1,
      y: 0.1,
      width: 0.5,
      height: 0.5
    });

    const redoneCrop = engine.redo(poppedOrig!.tracks, [], 'img-h1');
    expect(redoneCrop?.tracks[1]?.items[0]?.crop).toEqual({
      x: 0.25,
      y: 0.2,
      width: 0.5,
      height: 0.5
    });
  });

  it('reuses unchanged transcript references on non-transcript undo/redo, preserves word metadata, and isolates live mutations from snapshots', async () => {
    const { TimelineTransactionEngine, areTranscriptsEqual } =
      await import('../../app/utils/timelineHistory');
    const engine = new TimelineTransactionEngine(50);

    const tracks0: TimelineTrack[] = [
      {
        id: 'video',
        name: 'Main Video',
        type: 'video',
        items: [{ id: 'v1', start: 0, duration: 10, mediaStart: 0 }]
      },
      {
        id: 'text',
        name: 'Text 1',
        type: 'text',
        items: [{ id: 't1', start: 1, duration: 2, content: 'Before' }]
      }
    ];
    const transcript0: TranscriptSegment[] = [
      {
        id: 's1',
        start: 0,
        mediaStart: 12.5,
        duration: 2,
        text: '[bleep] world',
        rawText: 'bad world',
        words: [
          {
            text: '[bleep]',
            start: 0,
            mediaStart: 12.5,
            duration: 0.8,
            end: 0.8,
            rawText: 'bad',
            isMasked: true
          },
          {
            text: 'world',
            start: 1,
            mediaStart: 13.5,
            duration: 1.0,
            end: 2.0,
            rawText: 'world',
            isMasked: false
          }
        ]
      }
    ];

    expect(engine.commit(tracks0, transcript0, 't1')).toBe(true);
    const snap0Transcript = engine.undoStack[0]!.transcript;

    // 1. Metadata fidelity in areTranscriptsEqual & cloned snapshots
    const withChangedMask: TranscriptSegment[] = [
      {
        ...transcript0[0]!,
        words: [
          { ...transcript0[0]!.words![0]!, isMasked: false },
          transcript0[0]!.words![1]!
        ]
      }
    ];
    expect(areTranscriptsEqual(transcript0, withChangedMask)).toBe(false);
    expect(engine.undoStack[0]!.transcript[0]!.words![0]).toMatchObject({
      mediaStart: 12.5,
      end: 0.8,
      rawText: 'bad',
      isMasked: true
    });
    expect(engine.undoStack[0]!.transcript[0]!.mediaStart).toBe(12.5);
    expect(engine.undoStack[0]!.transcript[0]!.rawText).toBe('bad world');

    // 2. Non-transcript Undo/Redo must reuse transcript reference cleanly
    const tracks1: TimelineTrack[] = [
      tracks0[0]!,
      {
        id: 'text',
        name: 'Text 1',
        type: 'text',
        items: [{ id: 't1', start: 3, duration: 2, content: 'After' }]
      }
    ];
    const undone = engine.undo(tracks1, transcript0, 't1');
    expect(undone).not.toBeNull();
    const redoSnap = engine.redoStack[engine.redoStack.length - 1]!;
    expect(redoSnap.transcript).toBe(snap0Transcript);

    // Mutating restored live track item in-place must NOT corrupt redoStack or undoStack
    undone!.tracks[0]!.items[0]!.start = 999;
    expect(redoSnap.tracks[0]!.items[0]!.start).toBe(0);

    const redone = engine.redo(tracks0, transcript0, 't1');
    expect(redone).not.toBeNull();
    expect(engine.undoStack[0]!.transcript).toBe(redoSnap.transcript);

    // 3. Transcript-changing Undo/Redo must isolate live restored transcript from archived snapshots
    expect(engine.commit(tracks1, withChangedMask, 't1')).toBe(true);
    const transcriptUndo = engine.undo(
      tracks1,
      [{ ...withChangedMask[0]!, text: 'live edited' }],
      't1'
    );
    expect(transcriptUndo).not.toBeNull();
    transcriptUndo!.transcript[0]!.text = 'mutated in-place later';
    expect(
      engine.redoStack[engine.redoStack.length - 1]!.transcript[0]!.text
    ).toBe('live edited');
    expect(engine.undoStack[0]!.transcript[0]!.text).toBe('[bleep] world');
  });

  it('stores markRaw snapshots on timelineUndoStack/RedoStack while keeping live restored tracks reactive', () => {
    const undoStack = useState<HistorySnapshot[]>(
      'timelineUndoStack',
      () => []
    );
    const redoStack = useState<HistorySnapshot[]>(
      'timelineRedoStack',
      () => []
    );
    undoStack.value = [];
    redoStack.value = [];

    const fullTranscript = useState<TranscriptSegment[]>(
      'fullTranscript',
      () => []
    );
    fullTranscript.value = [{ id: '1', start: 0, duration: 2, text: 'Base' }];

    const {
      commitToHistory,
      undo,
      redo,
      loadHistoryFromResponse,
      timelineTracks
    } = useTimelineState();
    timelineTracks.value = [
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] },
      { id: 'text', name: 'Text 1', type: 'text', items: [] }
    ];

    commitToHistory();
    timelineTracks.value[2]!.items.push({
      id: 't-raw',
      start: 1,
      duration: 2,
      content: 'Raw check'
    });
    commitToHistory();

    expect(isReactive(undoStack.value[0])).toBe(false);
    expect(isReactive(undoStack.value[1])).toBe(false);

    fullTranscript.value = [{ id: '1', start: 0, duration: 2, text: 'Edited' }];
    undo();
    expect(isReactive(redoStack.value[0])).toBe(false);
    expect(isReactive(timelineTracks.value[2]!.items)).toBe(true);
    expect(isReactive(fullTranscript.value)).toBe(true);

    // Mutate restored live track item and transcript in place — redoStack snapshot stays intact
    timelineTracks.value[0]!.items.push({
      id: 'v-live',
      start: 5,
      duration: 3
    });
    fullTranscript.value[0]!.text = 'Live mutated';
    expect(redoStack.value[0]!.tracks[0]!.items).toHaveLength(0);
    expect(redoStack.value[0]!.transcript[0]!.text).toBe('Edited');

    redo();
    expect(isReactive(undoStack.value[1])).toBe(false);
    expect(isReactive(timelineTracks.value)).toBe(true);

    loadHistoryFromResponse({
      undo_stack: [{ tracks: [], transcript: [], selectedId: null }],
      redo_stack: [{ tracks: [], transcript: [], selectedId: null }]
    });
    expect(isReactive(undoStack.value[0])).toBe(false);
    expect(isReactive(redoStack.value[0])).toBe(false);
  });
});
