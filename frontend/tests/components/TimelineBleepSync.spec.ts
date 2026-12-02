// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { enableAutoUnmount, mount, type VueWrapper } from '@vue/test-utils';
import { nextTick, ref } from 'vue';
import { createCensoredAudioIndex } from '@yonru/remotion/TimelineFramingIndex';
import TimelineEditor from '../../app/components/TimelineEditor.vue';
import {
  createPreviewProjection,
  type PreviewSessionSource
} from '../../app/utils/previewProjection';
import { MockPlayerBridge } from '../../app/utils/playerBridge';
import {
  createContentSafetyAuditor,
  type FlaggedSegment
} from '../../app/utils/safetyEngine';
import { deleteTimelineItemWithRipple } from '../../app/utils/timelineHelpers';
import { useClipEditorSession } from '../../app/composables/useClipEditorSession';
import type { TimelineTrack, TranscriptSegment } from '../../app/types/clipper';

enableAutoUnmount(afterEach);

const mockCurrentTime = ref(0);
const mockIsPlaying = ref(false);
const mockSeekTo = vi.fn((t: number) => {
  mockCurrentTime.value = t;
});

const mockActiveTrackIds = ref({
  text: 'text',
  image: 'image',
  audio: 'audio'
});

const mockFlaggedSegments = ref<FlaggedSegment[]>([]);
const mockContentAudit = ref<{ flaggedSegments: FlaggedSegment[] }>({
  flaggedSegments: []
});

const mockState = {
  currentTime: mockCurrentTime,
  isPlaying: mockIsPlaying,
  timelineDuration: ref(30),
  videoDuration: ref(30),
  thumbnailEnabled: ref(false),
  thumbnailDuration: ref(3),
  coverEnabled: ref(false),
  coverDuration: ref(3),
  canUndo: ref(false),
  canRedo: ref(false),
  isSavingHistory: ref(false),
  isDraggingTimelineItem: ref(false),
  volume: ref(1),
  videoLayout: ref('portrait'),
  selectedTimelineItem: ref<any>(null),
  outputUrl: ref<string | null>(null),
  isRenderPreviewActive: ref(false),
  isEditorLocked: ref(false),
  renderStatus: ref('ready'),
  flaggedSegments: mockFlaggedSegments,
  contentAudit: mockContentAudit,
  activeHook: ref<any>(null),
  activeTrackIds: mockActiveTrackIds,
  imageLibrary: ref([]),
  isImageLibraryLoading: ref(false),
  imageLibraryError: ref<string | null>(null),
  fetchImageLibrary: vi.fn().mockResolvedValue(undefined),
  uploadImageFile: vi.fn(),
  deleteImageItem: vi.fn().mockResolvedValue(true),
  timelineTracks: ref<any[]>([
    {
      id: 'video',
      name: 'Main Video',
      type: 'video',
      items: [
        { id: 'v1', name: 'Clip 1', start: 5, duration: 10, mediaStart: 0 }
      ]
    }
  ]),
  formatDuration: (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  },
  seekTo: mockSeekTo,
  addTimelineItem: vi.fn(),
  addTrack: vi.fn(),
  deleteTrack: vi.fn(),
  canDeleteTrack: vi.fn(() => false),
  toggleTrackMute: vi.fn(),
  toggleTrackVisibility: vi.fn(),
  setActiveTrack: vi.fn(),
  moveTimelineItemToTrack: vi.fn(),
  saveTimelineTracks: vi.fn(),
  saveTranscript: vi.fn(),
  fullTranscript: ref<any[]>([]),
  undo: vi.fn(),
  redo: vi.fn(),
  commitToHistory: vi.fn(),
  showToast: vi.fn()
};

vi.mock('../../app/composables/useClipperState', () => ({
  useClipperState: () => mockState,
  FONT_OPTIONS: ['Inter', 'Montserrat', 'Roboto', 'Arial']
}));

function mountTimeline(): VueWrapper {
  return mount(TimelineEditor, {
    global: {
      stubs: {
        Icon: true,
        Teleport: true,
        Transition: true
      }
    }
  });
}

function getBlockMarkers(wrapper: VueWrapper) {
  const videoLane = wrapper.find('[data-testid="track-lane-video"]');
  const blocks = videoLane.findAll('.cursor-move');
  return blocks.map(block => {
    const blockEl = block.element as HTMLElement;
    const markers = block
      .findAll('[data-testid="bleep-marker"]')
      .map(marker => {
        const markerEl = marker.element as HTMLElement;
        return {
          markerEl,
          left: markerEl.style.left,
          width: markerEl.style.width,
          effectiveLeftPx:
            parseFloat(blockEl.style.left || '0') +
            parseFloat(markerEl.style.left || '0')
        };
      });
    return {
      block,
      blockEl,
      blockLeft: blockEl.style.left,
      markers
    };
  });
}

function makeProjectionSession(
  videoItems: Array<{
    id: string;
    start: number;
    duration: number;
    mediaStart: number;
  }>,
  flagged: FlaggedSegment[]
) {
  const flaggedRef = ref<FlaggedSegment[]>(flagged);
  return {
    currentTime: ref(0),
    isPlaying: ref(false),
    isTimelineShifting: ref(false),
    isDraggingTimelineItem: ref(false),
    isMediaLoading: ref(false),
    isCapturingThumbnail: ref(false),
    videoDuration: ref(20),
    videoUrl: ref<string | null>('http://localhost:8765/assets/clip.mp4'),
    outputUrl: ref<string | null>(null),
    videoFps: ref(30),
    timelineDuration: ref(30),
    timelineTracks: ref<any[]>([
      {
        id: 'video',
        name: 'Main Video',
        type: 'video',
        items: videoItems
      }
    ]),
    coverEnabled: ref(false),
    coverDuration: ref(2),
    volume: ref(1),
    fullTranscript: ref<any[]>([]),
    subtitleMode: ref('word'),
    subtitleSyncOffset: ref(0),
    subtitlesEnabled: ref(true),
    showIframeDebug: ref(false),
    activeHook: ref<any>(null),
    subtitlePosition: ref('center'),
    subtitleOffset: ref(50),
    autoAdaptiveSubtitles: ref(true),
    videoLayout: ref('vertical'),
    landscapeBackground: ref('black'),
    landscapeBlurRadius: ref(25),
    landscapeDarkness: ref(35),
    font: ref('Montserrat'),
    fontSize: ref(50),
    subtitleFontWeight: ref(900),
    subtitleTextColor: ref('#FFFFFF'),
    subtitleHighlightColor: ref('#CFFF50'),
    subtitleStrokeColor: ref('#000000'),
    subtitleStrokeWidth: ref(0),
    subtitleTextTransform: ref('uppercase'),
    subtitleAnimation: ref('pop'),
    subtitleHighlightMode: ref('color'),
    subtitleBackground: ref('none'),
    subtitleBackgroundOpacity: ref(0.7),
    subtitleWordSpacing: ref(0),
    cropMode: ref('face_tracking'),
    cropMap: ref<any[]>([]),
    cropPercentX: ref(50),
    cropPercentXTop: ref(40),
    cropPercentXBottom: ref(60),
    splitZoomTop: ref(1),
    splitZoomBottom: ref(1),
    splitOffsetXTop: ref(0),
    splitOffsetYTop: ref(0),
    splitOffsetXBottom: ref(0),
    splitOffsetYBottom: ref(0),
    audioBleepEnabled: ref(true),
    audioBleepSource: ref('default'),
    customBleepFile: ref<any>(null),
    flaggedSegments: flaggedRef,
    contentAudit: ref<any>({ flaggedSegments: flagged })
  };
}

describe('Main Video bleep marker and audio censorship sync', () => {
  beforeEach(() => {
    mockCurrentTime.value = 0;
    mockIsPlaying.value = false;
    mockState.coverEnabled.value = false;
    mockState.thumbnailEnabled.value = false;
    mockState.coverDuration.value = 3;
    mockState.thumbnailDuration.value = 3;
    mockState.isDraggingTimelineItem.value = false;
    mockState.selectedTimelineItem.value = null;
    mockState.fullTranscript.value = [];
    mockState.activeHook.value = null;
  });

  describe('TimelineEditor DOM anchoring', () => {
    it('anchors the red bleep area inside the moved Main Video segment block', () => {
      mockState.timelineTracks.value = [
        {
          id: 'video',
          name: 'Main Video',
          type: 'video',
          items: [
            { id: 'v1', name: 'Clip 1', start: 5, duration: 10, mediaStart: 0 }
          ]
        }
      ];
      const flagged: FlaggedSegment[] = [
        { start: 2, duration: 1, word: 'badword', text: 'badword' }
      ];
      mockFlaggedSegments.value = flagged;
      mockContentAudit.value = { flaggedSegments: flagged };

      const wrapper = mountTimeline();
      const blocks = getBlockMarkers(wrapper);

      expect(blocks).toHaveLength(1);
      expect(blocks[0]!.blockLeft).toBe('500px');
      expect(blocks[0]!.markers).toHaveLength(1);
      expect(blocks[0]!.markers[0]!.left).toBe('200px');
      expect(blocks[0]!.markers[0]!.effectiveLeftPx).toBe(700);
    });

    it('keeps the red bleep marker stuck to the Main Video block during live drag and after drop', async () => {
      mockState.timelineTracks.value = [
        {
          id: 'video',
          name: 'Main Video',
          type: 'video',
          items: [
            { id: 'v1', name: 'Clip 1', start: 0, duration: 10, mediaStart: 0 }
          ]
        }
      ];
      const flagged: FlaggedSegment[] = [
        { start: 2, duration: 1, word: 'badword', text: 'badword' }
      ];
      mockFlaggedSegments.value = flagged;
      mockContentAudit.value = { flaggedSegments: flagged };

      const wrapper = mountTimeline();
      const initialBlocks = getBlockMarkers(wrapper);
      expect(initialBlocks).toHaveLength(1);
      expect(initialBlocks[0]!.markers).toHaveLength(1);

      await initialBlocks[0]!.block.trigger('mousedown', {
        clientX: 100,
        clientY: 20
      });
      window.dispatchEvent(
        new MouseEvent('mousemove', { clientX: 400, clientY: 20 })
      );
      await nextTick();

      const draggingBlocks = getBlockMarkers(wrapper);
      expect(draggingBlocks[0]!.blockLeft).toBe('300px');
      expect(draggingBlocks[0]!.markers).toHaveLength(1);
      expect(draggingBlocks[0]!.markers[0]!.left).toBe('200px');
      expect(draggingBlocks[0]!.markers[0]!.effectiveLeftPx).toBe(500);

      window.dispatchEvent(new MouseEvent('mouseup'));
      await nextTick();

      expect(mockState.timelineTracks.value[0]!.items[0]!.start).toBe(3);
      const droppedBlocks = getBlockMarkers(wrapper);
      expect(droppedBlocks[0]!.blockLeft).toBe('300px');
      expect(droppedBlocks[0]!.markers).toHaveLength(1);
      expect(droppedBlocks[0]!.markers[0]!.left).toBe('200px');
      expect(droppedBlocks[0]!.markers[0]!.effectiveLeftPx).toBe(500);
    });

    it('preserves Cover Slide offset alongside moved Main Video segment markers', () => {
      mockState.coverEnabled.value = true;
      mockState.thumbnailEnabled.value = true;
      mockState.coverDuration.value = 3;
      mockState.thumbnailDuration.value = 3;
      mockState.timelineTracks.value = [
        {
          id: 'video',
          name: 'Main Video',
          type: 'video',
          items: [
            { id: 'v1', name: 'Clip 1', start: 5, duration: 10, mediaStart: 0 }
          ]
        }
      ];
      const flagged: FlaggedSegment[] = [
        { start: 2, duration: 1, word: 'badword', text: 'badword' }
      ];
      mockFlaggedSegments.value = flagged;
      mockContentAudit.value = { flaggedSegments: flagged };

      const wrapper = mountTimeline();
      const blocks = getBlockMarkers(wrapper);

      expect(blocks).toHaveLength(1);
      expect(blocks[0]!.blockLeft).toBe('800px');
      expect(blocks[0]!.markers).toHaveLength(1);
      expect(blocks[0]!.markers[0]!.left).toBe('200px');
      expect(blocks[0]!.markers[0]!.effectiveLeftPx).toBe(1000);
    });

    it('projects trimmed Main Video mediaStart onto the marker and hides out-of-range flags', () => {
      mockState.timelineTracks.value = [
        {
          id: 'video',
          name: 'Main Video',
          type: 'video',
          items: [
            { id: 'v1', name: 'Clip 1', start: 8, duration: 5, mediaStart: 1 }
          ]
        }
      ];
      const flagged: FlaggedSegment[] = [
        { start: 2, duration: 1, word: 'badword', text: 'badword' },
        { start: 8, duration: 0.5, word: 'outside', text: 'outside' }
      ];
      mockFlaggedSegments.value = flagged;
      mockContentAudit.value = { flaggedSegments: flagged };

      const wrapper = mountTimeline();
      const blocks = getBlockMarkers(wrapper);

      expect(blocks).toHaveLength(1);
      expect(blocks[0]!.blockLeft).toBe('800px');
      expect(blocks[0]!.markers).toHaveLength(1);
      expect(blocks[0]!.markers[0]!.left).toBe('100px');
      expect(blocks[0]!.markers[0]!.effectiveLeftPx).toBe(900);
    });

    it('clips straddling flags cleanly across split Main Video segments with a gap', () => {
      mockState.timelineTracks.value = [
        {
          id: 'video',
          name: 'Main Video',
          type: 'video',
          items: [
            { id: 'v1', name: 'Clip 1', start: 0, duration: 5, mediaStart: 0 },
            { id: 'v2', name: 'Clip 2', start: 8, duration: 5, mediaStart: 5 }
          ]
        }
      ];
      const flagged: FlaggedSegment[] = [
        { start: 4.5, duration: 1.0, word: 'badword', text: 'badword' }
      ];
      mockFlaggedSegments.value = flagged;
      mockContentAudit.value = { flaggedSegments: flagged };

      const wrapper = mountTimeline();
      const blocks = getBlockMarkers(wrapper);

      expect(blocks).toHaveLength(2);
      expect(blocks[0]!.markers).toHaveLength(1);
      expect(blocks[0]!.markers[0]!.left).toBe('450px');
      expect(blocks[0]!.markers[0]!.width).toBe('50px');
      expect(blocks[1]!.markers).toHaveLength(1);
      expect(blocks[1]!.markers[0]!.left).toBe('0px');
      expect(blocks[1]!.markers[0]!.width).toBe('50px');
    });
  });

  describe('Preview Projection & CensoredAudioIndex sync', () => {
    it('re-projects censorship windows and volume ducking when Main Video segment moves in place', async () => {
      const session = makeProjectionSession(
        [{ id: 'v1', start: 0, duration: 10, mediaStart: 0 }],
        [{ start: 2, duration: 1, word: 'badword', text: 'badword' }]
      );
      const bridge = new MockPlayerBridge();
      const frames: Array<() => void> = [];
      const projection = createPreviewProjection(
        session as unknown as PreviewSessionSource,
        bridge,
        {
          scheduleFrame: cb => frames.push(cb),
          cancelFrame: () => {
            frames.length = 0;
          },
          now: () => 1234
        }
      );

      const getLatestCensored = () => {
        const last = bridge.calls
          .filter(c => c.type === 'updateProps')
          .at(-1) as
          { type: 'updateProps'; payload: Record<string, any> } | undefined;
        return last?.payload.censoredSegments ?? [];
      };

      const initialIndex = createCensoredAudioIndex(getLatestCensored(), 30);
      expect(initialIndex.bleepWindows).toHaveLength(1);
      expect(initialIndex.bleepWindows[0]?.start).toBe(2);

      bridge.calls = [];
      Object.assign(session.timelineTracks.value[0].items[0], { start: 5 });
      await nextTick();
      frames.splice(0).forEach(cb => cb());

      const movedCensored = getLatestCensored();
      expect(movedCensored).toEqual([{ start: 7, duration: 1 }]);

      const movedIndex = createCensoredAudioIndex(movedCensored, 30);
      expect(movedIndex.bleepWindows).toHaveLength(1);
      expect(movedIndex.bleepWindows[0]?.start).toBe(7);
      expect(movedIndex.bleepWindows[0]?.startFrame).toBe(210);
      expect(movedIndex.resolveVolumeAtTime(7.5, 1)).toBe(0);
      expect(movedIndex.resolveVolumeAtTime(2.5, 1)).toBe(1);
      const segVolume = movedIndex.createSegmentVolume(1, 150);
      expect(typeof segVolume === 'function' ? segVolume(75) : segVolume).toBe(
        0
      );

      projection.dispose();
    });

    it('projects straddling flags across split segments and drops trimmed-out flags in preview', async () => {
      const session = makeProjectionSession(
        [
          { id: 'v1', start: 0, duration: 5, mediaStart: 0 },
          { id: 'v2', start: 8, duration: 5, mediaStart: 5 }
        ],
        [{ start: 4.5, duration: 1.0, word: 'badword', text: 'badword' }]
      );
      const bridge = new MockPlayerBridge();
      const frames: Array<() => void> = [];
      const projection = createPreviewProjection(
        session as unknown as PreviewSessionSource,
        bridge,
        {
          scheduleFrame: cb => frames.push(cb),
          cancelFrame: () => {
            frames.length = 0;
          },
          now: () => 1234
        }
      );

      const getLatestCensored = () => {
        const last = bridge.calls
          .filter(c => c.type === 'updateProps')
          .at(-1) as
          { type: 'updateProps'; payload: Record<string, any> } | undefined;
        return last?.payload.censoredSegments ?? [];
      };

      expect(getLatestCensored()).toEqual([
        { start: 4.5, duration: 0.5 },
        { start: 8, duration: 0.5 }
      ]);

      session.timelineTracks.value[0].items = [
        { id: 'v1', start: 0, duration: 4, mediaStart: 6 }
      ];
      session.flaggedSegments.value = [
        { start: 2, duration: 1, word: 'badword', text: 'badword' }
      ];
      await nextTick();
      frames.splice(0).forEach(cb => cb());

      expect(getLatestCensored()).toEqual([]);

      projection.dispose();
    });
  });

  describe('Export buildRenderSpec() & Ripple delete sync', () => {
    it('projects censoredSegments onto moved Main Video segments in buildRenderSpec', () => {
      const mockTimeline = {
        timelineTracks: ref<TimelineTrack[]>([
          {
            id: 'video',
            name: 'Main Video',
            type: 'video',
            items: [
              {
                id: 'v1',
                name: 'Clip 1',
                start: 5,
                duration: 10,
                mediaStart: 0
              }
            ]
          }
        ]),
        timelineUndoStack: ref([]),
        timelineRedoStack: ref([]),
        isSavingLocked: ref(false)
      };
      const mockSubtitleStyle = {
        videoLayout: ref('vertical'),
        cropMode: ref('face_tracking'),
        cropPercentX: ref(50),
        splitZoomTop: ref(1),
        splitZoomBottom: ref(1),
        splitOffsetXTop: ref(0),
        splitOffsetYTop: ref(0),
        splitOffsetXBottom: ref(0),
        splitOffsetYBottom: ref(0),
        toRenderPayload: vi.fn().mockReturnValue({ font: 'Montserrat' })
      };
      const flagged: FlaggedSegment[] = [
        { start: 2, duration: 1, word: 'badword', text: 'badword' }
      ];
      const mockAuditor = {
        audioBleepEnabled: ref(true),
        audioBleepSource: ref('mute'),
        customBleepFile: ref(null),
        flaggedSegments: ref(flagged),
        contentAudit: ref({ flaggedSegments: flagged }),
        bleepPaddingOffset: ref(0),
        bleepMode: ref('full'),
        safetySensitivity: ref('strict'),
        maskingStyle: ref('asterisk')
      };
      const mockJob = {
        jobId: ref('job-bleep-sync'),
        jobError: ref(null)
      };

      const session = useClipEditorSession({
        timeline: mockTimeline as any,
        subtitleStyle: mockSubtitleStyle as any,
        auditor: mockAuditor as any,
        job: mockJob as any
      });

      const spec = session.buildRenderSpec(0, 'Moved Video Export');
      expect(spec.safety?.censoredSegments).toEqual([
        { start: 7, duration: 1, word: 'badword', text: 'badword' }
      ]);
    });

    it('preserves acoustic mediaStart across ripple delete and subsequent Main Video move', async () => {
      const tracks: TimelineTrack[] = [
        {
          id: 'video',
          name: 'Main Video',
          type: 'video',
          items: [
            { id: 'v1', start: 0, duration: 10, mediaStart: 0 },
            { id: 'v2', start: 10, duration: 10, mediaStart: 10 }
          ]
        }
      ];
      const transcript: TranscriptSegment[] = [
        { id: 's1', start: 2, duration: 1, text: 'hello' },
        { id: 's2', start: 12, duration: 1, text: 'badword' }
      ];

      const ripple = deleteTimelineItemWithRipple(
        tracks,
        transcript,
        tracks[0]!.items[0]!,
        'video',
        12,
        false,
        0
      );

      expect(ripple.updatedTranscript).toHaveLength(1);
      expect(ripple.updatedTranscript[0]!.start).toBe(2);
      expect(ripple.updatedTranscript[0]!.mediaStart).toBe(12);

      const auditor = createContentSafetyAuditor({
        customBlacklist: ['badword'],
        safetySensitivity: 'manual'
      });
      const audit = auditor.auditTranscript(ripple.updatedTranscript);
      expect(audit.flaggedSegments).toHaveLength(1);
      expect(audit.flaggedSegments[0]!.start).toBe(12);

      const session = makeProjectionSession(
        ripple.updatedTracks[0]!.items.map(i => ({
          id: i.id,
          start: i.start,
          duration: i.duration,
          mediaStart: i.mediaStart ?? 0
        })),
        audit.flaggedSegments
      );
      const bridge = new MockPlayerBridge();
      const frames: Array<() => void> = [];
      const projection = createPreviewProjection(
        session as unknown as PreviewSessionSource,
        bridge,
        {
          scheduleFrame: cb => frames.push(cb),
          cancelFrame: () => {
            frames.length = 0;
          },
          now: () => 1234
        }
      );

      const getLatestCensored = () => {
        const last = bridge.calls
          .filter(c => c.type === 'updateProps')
          .at(-1) as
          { type: 'updateProps'; payload: Record<string, any> } | undefined;
        return last?.payload.censoredSegments ?? [];
      };

      expect(getLatestCensored()).toEqual([{ start: 2, duration: 1 }]);

      Object.assign(session.timelineTracks.value[0].items[0], { start: 5 });
      await nextTick();
      frames.splice(0).forEach(cb => cb());

      expect(getLatestCensored()).toEqual([{ start: 7, duration: 1 }]);

      projection.dispose();
    });
  });
});
