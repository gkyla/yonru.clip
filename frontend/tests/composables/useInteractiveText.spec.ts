// @vitest-environment nuxt
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { defineComponent, nextTick, ref } from 'vue';
import { mount } from '@vue/test-utils';
import { useClipperState } from '../../app/composables/useClipperState';
import { useInteractiveText } from '../../app/composables/useInteractiveText';
import {
  useSnappingGuides,
  CANVAS_CENTER_X,
  CANVAS_CENTER_Y
} from '../../app/composables/useSnappingGuides';

describe('useInteractiveText Composable - Text Drag Snapping', () => {
  let textState: ReturnType<typeof useInteractiveText>;
  let snapping: ReturnType<typeof useSnappingGuides>;

  beforeEach(() => {
    snapping = useSnappingGuides();
    snapping.isSnappingEnabled.value = true;
    snapping.clearGuides();

    const transformerRef = ref(null);
    textState = useInteractiveText(transformerRef);
  });

  it('snaps text object center to canvas center X and Y during onTextDragMove (matching Cover Slide)', () => {
    let currentPos = { x: 385, y: 905 };
    const mockNode = {
      x: () => currentPos.x,
      y: () => currentPos.y,
      width: () => 300,
      height: () => 100,
      position: (pos: { x: number; y: number }) => {
        currentPos = pos;
      }
    };

    const mockEvent = {
      target: mockNode,
      evt: { altKey: false, metaKey: false }
    };

    textState.onTextDragMove(mockEvent, null);

    // Object center X (385 + 150 = 535) is within 20px of 540 -> snaps to 540 - 150 = 390
    // Object center Y (905 + 50 = 955) is within 20px of 960 -> snaps to 960 - 50 = 910
    expect(currentPos.x).toBe(CANVAS_CENTER_X - 150);
    expect(currentPos.y).toBe(CANVAS_CENTER_Y - 50);

    expect(snapping.activeGuides.value.vertical).toEqual({
      position: CANVAS_CENTER_X,
      type: 'center'
    });
    expect(snapping.activeGuides.value.horizontal).toEqual({
      position: CANVAS_CENTER_Y,
      type: 'center'
    });
  });

  it('saves snapped coordinates to timeline item on onTextDragEnd and clears guides', () => {
    let currentPos = { x: 390, y: 910 };
    const mockNode = {
      x: () => currentPos.x,
      y: () => currentPos.y,
      width: () => 300,
      height: () => 100,
      position: (pos: { x: number; y: number }) => {
        currentPos = pos;
      }
    };

    const item: any = { x: 0, y: 0 };
    textState.onTextDragEnd({ target: mockNode }, item);

    expect(item.x).toBe(390);
    expect(item.y).toBe(910);
    expect(snapping.activeGuides.value).toEqual({});
  });

  it('bypasses snapping when Alt key is pressed during onTextDragMove', () => {
    let currentPos = { x: 385, y: 905 };
    const mockNode = {
      x: () => currentPos.x,
      y: () => currentPos.y,
      width: () => 300,
      height: () => 100,
      position: (pos: { x: number; y: number }) => {
        currentPos = pos;
      }
    };

    const mockEvent = {
      target: mockNode,
      evt: { altKey: true, metaKey: false }
    };

    textState.onTextDragMove(mockEvent, null);

    // Should not snap
    expect(currentPos.x).toBe(385);
    expect(currentPos.y).toBe(905);
    expect(snapping.activeGuides.value).toEqual({});
  });
});

describe('useInteractiveText & addTimelineItem Cover Slide Synchronization', () => {
  beforeEach(() => {
    const state = useClipperState();
    state.coverEnabled.value = true;
    state.coverDuration.value = 1.5;
    state.videoDuration.value = 12;
    state.currentTime.value = 0;
    state.timelineTracks.value = [
      {
        id: 'video',
        name: 'Main Video',
        type: 'video',
        items: [{ id: 'v1', name: 'Main Video', start: 0, duration: 12 }]
      },
      { id: 'audio', name: 'Audio layers', type: 'audio', items: [] },
      { id: 'text', name: 'Text layers', type: 'text', items: [] }
    ];
  });

  it('places newly added text items aligned with the Playhead relative to Cover Slide offset and synchronizes active preview items', () => {
    const state = useClipperState();

    // 1. Playhead at 1.5s (right after 1.5s Cover Slide): adding 5s Text Layer 1
    state.currentTime.value = 1.5;
    state.addTimelineItem('text', {
      id: 't1',
      content: 'Layer 1',
      duration: 5
    });

    // 2. Playhead at 6.5s (right at end of Layer 1 on ruler): adding 5s Text Layer 2
    state.currentTime.value = 6.5;
    state.addTimelineItem('text', {
      id: 't2',
      content: 'Layer 2',
      duration: 5
    });

    const textTrack = state.timelineTracks.value.find(t => t.id === 'text')!;
    expect(textTrack.items[0]!.start).toBe(0);
    expect(textTrack.items[0]!.duration).toBe(5);
    expect(textTrack.items[1]!.start).toBe(5);
    expect(textTrack.items[1]!.duration).toBe(5);

    const { activeTextItems, isTimelineTextActiveAndSelected } =
      useInteractiveText(ref(null));

    // During Cover Slide [0, 1.5s): no timeline text overlay is active
    state.currentTime.value = 0.8;
    expect(activeTextItems.value.map(i => i.id)).toEqual([]);

    // Scrubbing past 5.0s on ruler (e.g. 5.5s, inside Layer 1's 1.5s..6.5s block): Layer 1 stays active!
    state.selectedTimelineItem.value = textTrack.items[0]!;
    state.currentTime.value = 5.5;
    expect(activeTextItems.value.map(i => i.id)).toEqual(['t1']);
    expect(isTimelineTextActiveAndSelected.value).toBe(true);

    // At 6.5s on ruler: clean handoff from Layer 2 with zero overlap
    state.currentTime.value = 6.5;
    expect(activeTextItems.value.map(i => i.id)).toEqual(['t2']);
    expect(isTimelineTextActiveAndSelected.value).toBe(false);
  });

  it('places newly added audio items precisely at playhead across cover slide and main video', () => {
    const state = useClipperState();
    state.coverEnabled.value = true;
    state.coverDuration.value = 2.0;
    state.videoDuration.value = 20;

    // 1. Playhead inside Cover Slide window (0.8s < 2.0s) -> precisely places at currentTime (0.8s)
    state.currentTime.value = 0.8;
    state.addTimelineItem('audio', {
      id: 'a1',
      name: 'intro-swoosh.mp3',
      duration: 3
    });

    const audioTrack = state.timelineTracks.value.find(t => t.id === 'audio')!;
    expect(audioTrack.items[0]!.start).toBe(0.8);
    expect(audioTrack.items[0]!.duration).toBe(3);
    expect(audioTrack.items[0]!.content).toBeUndefined();

    // 2. Playhead inside main video (5.5s >= 2.0s) -> anchors to currentTime (5.5s)
    state.currentTime.value = 5.5;
    state.addTimelineItem('audio', {
      id: 'a2',
      name: 'bgm.mp3',
      duration: 10
    });

    const updatedAudioTrack = state.timelineTracks.value.find(
      t => t.id === 'audio'
    )!;
    expect(updatedAudioTrack.items[1]!.start).toBe(5.5);
    expect(updatedAudioTrack.items[1]!.duration).toBe(10);

    // 3. Explicit start parameter is preserved (auto-routes to audio-2 since [1.2..3.2] overlaps a1 [0.8..3.8])
    state.addTimelineItem('audio', {
      id: 'a3',
      name: 'fx.mp3',
      start: 1.2,
      duration: 2
    });
    const audio2Track = state.timelineTracks.value.find(
      t => t.id === 'audio-2'
    )!;
    expect(audio2Track.items[0]!.start).toBe(1.2);
  });

  it('aggregates activeTextItems bottom-to-top across multi-text tracks and excludes hidden tracks', () => {
    const state = useClipperState();
    state.coverEnabled.value = false;
    state.coverDuration.value = 0;
    state.currentTime.value = 2.0;

    state.timelineTracks.value = [
      {
        id: 'text-2',
        name: 'Text 2',
        type: 'text',
        hidden: false,
        items: [
          {
            id: 'top-item',
            type: 'text',
            content: 'Top Layer',
            start: 0,
            duration: 5,
            font: 'Roboto',
            fontWeight: 700
          }
        ]
      },
      {
        id: 'text',
        name: 'Text 1',
        type: 'text',
        hidden: false,
        items: [
          {
            id: 'bottom-item',
            type: 'text',
            content: 'Bottom Layer',
            start: 0,
            duration: 5,
            font: 'Outfit',
            fontWeight: 900
          }
        ]
      },
      {
        id: 'video',
        name: 'Main Video',
        type: 'video',
        items: [{ id: 'v1', type: 'video', start: 0, duration: 12 }]
      },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ];

    const { allUsedFonts, activeTextItems, isTimelineTextActiveAndSelected } =
      useInteractiveText(ref(null));

    // Bottom track renders first, top track renders last (Top-Track-Wins)
    expect(activeTextItems.value.map((i: any) => i.id)).toEqual([
      'bottom-item',
      'top-item'
    ]);
    expect(allUsedFonts.value).toEqual(
      expect.arrayContaining(['700-Roboto', '900-Outfit'])
    );

    // Selecting top-item while visible
    state.selectedTimelineItem.value = state.timelineTracks.value[0]!.items[0]!;
    expect(isTimelineTextActiveAndSelected.value).toBe(true);

    // Hiding Text 2 removes top-item from preview and hides its selection transformer
    state.toggleTrackVisibility('text-2');
    expect(activeTextItems.value.map((i: any) => i.id)).toEqual([
      'bottom-item'
    ]);
    expect(isTimelineTextActiveAndSelected.value).toBe(false);
  });

  it('keeps activeTextItems identity stable and triggers 0 Konva batchDraw calls across currentTime ticks in the same cue', async () => {
    const state = useClipperState();
    state.coverEnabled.value = false;
    state.coverDuration.value = 0;
    state.currentTime.value = 1.0;

    const textItem = {
      id: 'txt-stable',
      type: 'text' as const,
      content: 'Hello World',
      start: 0,
      duration: 8,
      font: 'Outfit',
      fontSize: 80,
      fontWeight: 900,
      showStroke: true,
      showBackground: false,
      textTransform: 'uppercase',
      color: '#ffffff'
    };

    state.timelineTracks.value = [
      {
        id: 'text',
        name: 'Text 1',
        type: 'text',
        hidden: false,
        items: [textItem]
      },
      {
        id: 'video',
        name: 'Main Video',
        type: 'video',
        items: [{ id: 'v1', type: 'video', start: 0, duration: 12 }]
      }
    ];

    const nodesSpy = vi.fn();
    const batchDrawSpy = vi.fn();
    const mockLabelNode = { id: 'konva-label-node' };
    const transformerRef = ref<any>({
      getNode: () => ({
        getStage: () => ({
          findOne: (selector: string) =>
            selector === `.${textItem.id}` ? mockLabelNode : null
        }),
        nodes: nodesSpy,
        getLayer: () => ({
          batchDraw: batchDrawSpy
        })
      })
    });

    let exposed: ReturnType<typeof useInteractiveText> | null = null;
    const Host = defineComponent({
      setup() {
        exposed = useInteractiveText(transformerRef);
        return {};
      },
      template: '<div />'
    });
    const wrapper = mount(Host);

    // Select the active text item
    state.selectedTimelineItem.value = textItem;
    await nextTick();
    await nextTick();

    expect(nodesSpy).toHaveBeenCalledWith([mockLabelNode]);
    expect(batchDrawSpy).toHaveBeenCalledTimes(1);

    const initialRef = exposed!.activeTextItems.value;
    expect(initialRef).toHaveLength(1);

    nodesSpy.mockClear();
    batchDrawSpy.mockClear();

    // Advance playback across multiple frames within the same cue [0..8)
    for (const t of [1.5, 2.25, 3.8, 5.1, 7.4]) {
      state.currentTime.value = t;
      await nextTick();
      await nextTick();
      expect(exposed!.activeTextItems.value).toBe(initialRef);
    }
    expect(batchDrawSpy).toHaveBeenCalledTimes(0);
    expect(nodesSpy).toHaveBeenCalledTimes(0);

    // Editing content/style re-attaches transformer once
    state.selectedTimelineItem.value!.content = 'Edited Caption';
    await nextTick();
    await nextTick();
    expect(nodesSpy).toHaveBeenCalledWith([mockLabelNode]);
    expect(batchDrawSpy).toHaveBeenCalledTimes(1);

    // Scrubbing past the cue detaches transformer cleanly
    nodesSpy.mockClear();
    batchDrawSpy.mockClear();
    state.currentTime.value = 9.0;
    await nextTick();
    await nextTick();
    expect(nodesSpy).toHaveBeenCalledWith([]);
    expect(batchDrawSpy).toHaveBeenCalledTimes(1);

    wrapper.unmount();
  });

  it('frames text drag/transform/inline-edit gestures through the seam, stabilizes allUsedFonts, and syncs Konva metrics on fontsLoaded', async () => {
    const state = useClipperState();
    state.coverEnabled.value = false;
    state.coverDuration.value = 0;
    state.currentTime.value = 1.0;

    const textItem = {
      id: 'txt-gesture',
      type: 'text' as const,
      content: 'Original',
      start: 0,
      duration: 5,
      x: 100,
      y: 200,
      font: 'Outfit',
      fontSize: 80,
      fontWeight: 900
    };
    state.hydrateTimelineTracks([
      {
        id: 'text',
        name: 'Text 1',
        type: 'text',
        hidden: false,
        items: [textItem]
      },
      {
        id: 'video',
        name: 'Main Video',
        type: 'video',
        items: [{ id: 'v1', type: 'video', start: 0, duration: 10 }]
      }
    ]);

    const setTextDataSpy = vi.fn();
    const labelSyncSpy = vi.fn();
    const stageBatchDrawSpy = vi.fn();
    const labelNode = {
      getText: () => ({ _setTextData: setTextDataSpy }),
      _sync: labelSyncSpy,
      offsetX: vi.fn(),
      offsetY: vi.fn(),
      getLayer: () => ({ batchDraw: stageBatchDrawSpy })
    };
    const mainStageRef = ref({
      getNode: () => ({
        find: (selector: string) => (selector === 'Label' ? [labelNode] : [])
      })
    });
    const transformerNodesSpy = vi.fn();
    const transformerRef = ref({
      getNode: () => ({
        getStage: () => ({
          findOne: () => labelNode
        }),
        nodes: transformerNodesSpy,
        forceUpdate: vi.fn(),
        getLayer: () => ({ batchDraw: vi.fn() })
      })
    });

    const textState = useInteractiveText(transformerRef, { mainStageRef });
    const fontsRefBefore = textState.allUsedFonts.value;
    state.patchTimelineItem(textItem, { x: 150 }, { trackType: 'text' });
    await nextTick();
    expect(textState.allUsedFonts.value).toBe(fontsRefBefore);

    // Async font load refreshes Konva label metrics without node teardown
    textState.fontsLoaded.value += 1;
    await nextTick();
    await nextTick();
    expect(setTextDataSpy).toHaveBeenCalledTimes(1);
    expect(labelSyncSpy).toHaveBeenCalledTimes(1);
    expect(stageBatchDrawSpy).toHaveBeenCalledTimes(1);

    // Drag gesture suppresses persistence until drag end
    let pos = { x: 150, y: 200 };
    const dragTarget = {
      x: () => pos.x,
      y: () => pos.y,
      width: () => 200,
      height: () => 60,
      position: (p: { x: number; y: number }) => {
        pos = p;
      }
    };
    const startPersistRev = state.timelinePersistenceRevision.value;
    textState.onTextDragStart({ target: dragTarget }, textItem);
    expect(state.canvasGestureActive.value).toBe(true);
    pos = { x: 250, y: 310 };
    textState.onTextDragMove(
      { target: dragTarget, evt: { altKey: true } },
      textItem
    );
    expect(state.timelinePersistenceRevision.value).toBe(startPersistRev);
    textState.onTextDragEnd({ target: dragTarget }, textItem);
    expect(state.canvasGestureActive.value).toBe(false);
    expect(state.timelinePersistenceRevision.value).toBe(startPersistRev + 1);

    // Transform gesture holds persistence until transform end and skips mid-gesture transformer re-attach
    transformerNodesSpy.mockClear();
    const midPersistRev = state.timelinePersistenceRevision.value;
    let scale = 1;
    const transformTarget = {
      scaleX: (v?: number) => (v !== undefined ? (scale = v) : scale),
      scaleY: () => 1,
      offsetX: vi.fn(),
      offsetY: vi.fn(),
      getText: () => ({ _setTextData: vi.fn() }),
      _sync: vi.fn(),
      getLayer: () => ({ batchDraw: vi.fn() })
    };
    textState.onTextTransformStart({ target: transformTarget }, textItem);
    for (let i = 0; i < 5; i++) {
      scale = 1.05;
      textState.handleTransform({ target: transformTarget }, textItem);
      await nextTick();
    }
    expect(state.timelinePersistenceRevision.value).toBe(midPersistRev);
    expect(transformerNodesSpy).not.toHaveBeenCalled();

    textState.onTextTransformEnd({ target: transformTarget }, textItem);
    await nextTick();
    expect(state.timelinePersistenceRevision.value).toBe(midPersistRev + 1);
    expect(transformerNodesSpy).toHaveBeenCalledWith([labelNode]);

    // Cancelling inline edit with Escape restores original content with 0 persistence bumps
    const beforeInlineRev = state.timelinePersistenceRevision.value;
    textState.startEditing(textItem);
    textState.onEditingInput({ target: { innerText: 'Temp Edit' } }, textItem);
    expect(textItem.content).toBe('Temp Edit');
    expect(state.timelinePersistenceRevision.value).toBe(beforeInlineRev);
    textState.stopEditing(textItem, false);
    expect(textItem.content).toBe('Original');
    expect(state.timelinePersistenceRevision.value).toBe(beforeInlineRev);
  });
});
