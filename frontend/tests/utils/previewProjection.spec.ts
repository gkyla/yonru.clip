import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { nextTick, ref, type Ref } from 'vue';
import type { TimelineImageOverlayItem } from '@yonru/remotion';
import {
  createPreviewProjection,
  type PreviewProjection,
  type PreviewSessionSource
} from '../../app/utils/previewProjection';
import { MockPlayerBridge } from '../../app/utils/playerBridge';
import type { FlaggedSegment } from '../../app/utils/safetyEngine';
import type { RemotionWord } from '../../app/utils/subtitleChunker';
import {
  createInitialTrackRevisions,
  createTimelineMutationEngine
} from '../../app/utils/timelineMutationEngine';
import type { TimelineTrackRevisions } from '../../app/types/clipper';

function makeSession() {
  return {
    currentTime: ref(0),
    isPlaying: ref(false),
    isTimelineShifting: ref(false),
    isDraggingTimelineItem: ref(false),
    isMediaLoading: ref(true),
    isCapturingThumbnail: ref(false),
    videoDuration: ref(0),
    videoUrl: ref<string | null>('http://localhost:8765/assets/clip.mp4'),
    outputUrl: ref<string | null>(null),
    videoFps: ref(30),
    timelineDuration: ref(20),
    timelineTracks: ref<any[]>([
      {
        id: 'text',
        name: 'Text 1',
        type: 'text',
        items: [{ id: 't1', start: 1, duration: 2, content: 'Hello' }]
      },
      {
        id: 'video',
        name: 'Main Video',
        type: 'video',
        items: [{ id: 'v1', start: 0, duration: 20, mediaStart: 5 }]
      },
      {
        id: 'audio',
        name: 'Audio 1',
        type: 'audio',
        items: [{ id: 'a1', start: 0, duration: 4, src: 'data:audio/wav' }]
      }
    ]),
    coverEnabled: ref(false),
    coverDuration: ref(2),
    fullTranscript: ref<any[]>([{ start: 0, end: 1, text: 'hello world' }]),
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
    cropMap: ref<any[]>([
      { time: 0, x: 500 },
      { time: 2, x: 800 }
    ]),
    cropPercentX: ref(50),
    cropPercentXTop: ref(40),
    cropPercentXBottom: ref(60),
    splitZoomTop: ref(1),
    splitZoomBottom: ref(1),
    splitOffsetXTop: ref(0),
    splitOffsetYTop: ref(0),
    splitOffsetXBottom: ref(0),
    splitOffsetYBottom: ref(0),
    audioBleepEnabled: ref(false),
    audioBleepSource: ref('default'),
    customBleepFile: ref<any>(null),
    contentAudit: ref<any>({ flaggedSegments: [] })
  };
}

type FakeSession = ReturnType<typeof makeSession> & {
  flaggedSegments?: Ref<FlaggedSegment[]>;
  timelineTrackRevisions?: Ref<TimelineTrackRevisions>;
  transcriptRevision?: Ref<number>;
};

describe('Preview Projection', () => {
  let session: FakeSession;
  let bridge: MockPlayerBridge;
  let frames: Array<() => void>;
  let projection: PreviewProjection | null;

  const runFrame = () => {
    const pending = frames;
    frames = [];
    pending.forEach(cb => cb());
  };
  const updates = () =>
    bridge.calls.filter(c => c.type === 'updateProps') as Array<{
      type: 'updateProps';
      payload: Record<string, any>;
    }>;
  const seeks = () =>
    bridge.calls.filter(c => c.type === 'seek') as Array<{
      type: 'seek';
      frame: number;
    }>;
  const lastPayload = () => updates().at(-1)?.payload ?? {};

  function create() {
    projection = createPreviewProjection(
      session as unknown as PreviewSessionSource,
      bridge,
      {
        scheduleFrame: cb => frames.push(cb),
        cancelFrame: () => {
          frames = [];
        },
        now: () => 1234
      }
    );
    return projection;
  }

  /** Apply a change, let watchers run, then run one animation frame. */
  async function settle() {
    await nextTick();
    runFrame();
  }

  beforeEach(() => {
    session = makeSession();
    bridge = new MockPlayerBridge();
    frames = [];
    projection = null;
  });

  afterEach(() => {
    projection?.dispose();
  });

  describe('initial projection', () => {
    it('pushes the full props once and seeks to the playhead', () => {
      create();
      expect(updates()).toHaveLength(1);
      const props = lastPayload();
      expect(props.videoPath).toBe(
        'http://localhost:8765/assets/clip.mp4?t=1234'
      );
      expect(props).not.toHaveProperty('volume');
      expect(props.mainVideoMuted).toBe(false);
      expect(props.cropX).toBe(960);
      expect(props.fps).toBe(30);
      expect(props.durationInFrames).toBe(600);
      expect(props.timelineVideoItems).toEqual([
        { id: 'v1', start: 0, duration: 20, mediaStart: 5 }
      ]);
      expect(props.words.length).toBeGreaterThan(0);
      expect(props.subtitleStyle.fontFamily).toBe('Montserrat');
      expect(seeks()).toEqual([{ type: 'seek', frame: 0 }]);
    });

    it('never projects Timeline Text Layers or Cover Slide text', () => {
      create();
      const props = lastPayload();
      expect(props).not.toHaveProperty('timelineTextItems');
      expect(props).not.toHaveProperty('coverTextOverlays');
      expect(props).not.toHaveProperty('thumbnailTextOverlays');
      expect(props).not.toHaveProperty('coverImagePath');
    });
  });

  describe('slice isolation', () => {
    it('merges a burst of edits into one push with only the changed slices', async () => {
      create();
      bridge.calls = [];

      session.font.value = 'Inter';
      session.fontSize.value = 64;
      session.timelineTracks.value = session.timelineTracks.value.map(t =>
        t.id === 'video' ? { ...t, muted: true } : t
      );
      await nextTick();
      expect(updates()).toHaveLength(0);

      runFrame();
      expect(updates()).toHaveLength(1);
      const props = lastPayload();
      expect(props.subtitleStyle.fontFamily).toBe('Inter');
      expect(props.subtitleStyle.fontSize).toBe(64);
      expect(props.mainVideoMuted).toBe(true);
      expect(props).not.toHaveProperty('videoPath');
      expect(props).not.toHaveProperty('words');
      expect(props).not.toHaveProperty('cropMap');
    });

    it('does no work when only a Timeline Text Layer changes', async () => {
      create();
      bridge.calls = [];

      // In-place edit (like useTimelineState.updateTimelineItem)
      Object.assign(session.timelineTracks.value[0].items[0], {
        content: 'Changed',
        start: 3
      });
      await settle();
      // Whole-array replacement that keeps video/audio items the same
      const [text, videoTrack, audio] = session.timelineTracks.value;
      session.timelineTracks.value = [
        {
          ...text,
          items: [...text.items, { id: 't2', start: 5, duration: 1 }]
        },
        videoTrack,
        audio
      ];
      await settle();

      expect(bridge.calls).toEqual([]);
    });

    it('updates durationInFrames from timelineDuration and re-seeks', async () => {
      create();
      bridge.calls = [];

      session.timelineDuration.value = 25;
      await settle();

      expect(lastPayload()).toEqual(
        expect.objectContaining({ durationInFrames: 750, fps: 30 })
      );
      expect(seeks()).toEqual([{ type: 'seek', frame: 0 }]);
    });

    it('sends cover timing only (coverEnabled / coverDuration)', async () => {
      create();
      bridge.calls = [];

      session.coverEnabled.value = true;
      session.coverDuration.value = 3;
      await settle();

      expect(lastPayload()).toEqual(
        expect.objectContaining({
          coverEnabled: true,
          coverDuration: 3,
          thumbnailEnabled: true,
          thumbnailDuration: 3
        })
      );
    });

    it('detects in-place Main Video item edits', async () => {
      create();
      bridge.calls = [];

      Object.assign(session.timelineTracks.value[1].items[0], { duration: 12 });
      await settle();

      expect(lastPayload().timelineVideoItems).toEqual([
        { id: 'v1', start: 0, duration: 12, mediaStart: 5 }
      ]);
    });

    it('drops muted Audio Track items', async () => {
      create();
      expect(lastPayload().timelineAudioItems).toHaveLength(1);
      bridge.calls = [];

      session.timelineTracks.value[2].muted = true;
      await settle();

      expect(lastPayload().timelineAudioItems).toEqual([]);
    });

    it('detects in-place transcript text edits', async () => {
      create();
      bridge.calls = [];

      session.fullTranscript.value[0].text = 'brand new words';
      await settle();

      const words = lastPayload()
        .words.map((w: any) => w.word)
        .join(' ');
      expect(words.toLowerCase()).toContain('brand');
    });

    it('uses scalar transcriptRevision instead of deep watching fullTranscript when provided', async () => {
      session.transcriptRevision = ref(0);
      create();
      bridge.calls = [];

      // In-place text edit without bumping revision should NOT fire a deep watch
      session.fullTranscript.value[0].text = 'silent edit';
      await settle();
      expect(updates()).toHaveLength(0);

      // Bumping scalar revision projects updated transcript props
      session.transcriptRevision.value += 1;
      await settle();
      expect(updates()).toHaveLength(1);
      expect(
        lastPayload()
          .words.map((w: RemotionWord) => w.word)
          .join(' ')
          .toLowerCase()
      ).toContain('silent');

      // Replacing fullTranscript array reference still projects immediately
      bridge.calls = [];
      session.fullTranscript.value = [
        { start: 0, duration: 1, text: 'replaced array' }
      ];
      await settle();
      expect(updates()).toHaveLength(1);
      expect(
        lastPayload()
          .words.map((w: RemotionWord) => w.word)
          .join(' ')
          .toLowerCase()
      ).toContain('replaced');
    });

    it('updates style props when the layout changes', async () => {
      create();
      bridge.calls = [];

      session.videoLayout.value = 'landscape';
      session.landscapeBackground.value = 'blur';
      session.landscapeBlurRadius.value = 35;
      session.landscapeDarkness.value = 45;
      await settle();

      expect(lastPayload()).toEqual(
        expect.objectContaining({
          videoLayout: 'landscape',
          landscapeBackground: 'blur',
          landscapeBlurRadius: 35,
          landscapeDarkness: 45
        })
      );
    });
  });

  describe('framing', () => {
    it('passes cropMap by reference without cloning', async () => {
      create();
      bridge.calls = [];
      const stringify = vi.spyOn(JSON, 'stringify');

      const nextMap = [
        { time: 0, x: 600 },
        { time: 3, x: 900 }
      ];
      session.cropMap.value = nextMap;
      await settle();

      expect(lastPayload().cropMap).toBe(nextMap);
      expect(stringify).not.toHaveBeenCalled();
      stringify.mockRestore();
    });

    it('sends an empty cropMap and split percents in manual mode', async () => {
      create();
      bridge.calls = [];

      session.cropMode.value = 'manual';
      await settle();

      expect(lastPayload()).toEqual(
        expect.objectContaining({
          cropMap: [],
          cropPercentXTop: 40,
          cropPercentXBottom: 60
        })
      );
    });

    it('reads source dimensions and fallback duration from REMOTION_MEDIA_METADATA', () => {
      create();
      expect(lastPayload().sourceWidth).toBe(1920);
      expect(lastPayload().sourceHeight).toBe(1080);
      bridge.calls = [];

      bridge.emitMessage({
        type: 'REMOTION_MEDIA_METADATA',
        width: 1280,
        height: 720,
        duration: 42.5
      });
      runFrame();

      expect(lastPayload()).toEqual(
        expect.objectContaining({ sourceWidth: 1280, sourceHeight: 720 })
      );
      expect(session.videoDuration.value).toBe(42.5);

      // Re-emitting identical dimensions with invalid duration does not dirty framing
      bridge.calls = [];
      bridge.emitMessage({
        type: 'REMOTION_MEDIA_METADATA',
        width: 1280,
        height: 720,
        duration: 0
      });
      runFrame();
      expect(updates()).toHaveLength(0);
      expect(session.videoDuration.value).toBe(42.5);
    });

    it('projects auto-adaptive subtitle settings into Remotion style props', async () => {
      create();
      bridge.calls = [];

      session.autoAdaptiveSubtitles.value = false;
      session.subtitlePosition.value = 'bottom';
      session.subtitleOffset.value = 110;
      await settle();

      expect(lastPayload()).toEqual(
        expect.objectContaining({
          autoAdaptiveSubtitles: false,
          position: 'bottom',
          subtitleOffset: 110
        })
      );
    });
  });

  describe('censorship', () => {
    beforeEach(() => {
      session.timelineTracks.value[1].items[0].mediaStart = 0;
    });

    it('merges contiguous or overlapping flagged segments and sends custom bleep source', async () => {
      create();
      bridge.calls = [];

      session.audioBleepEnabled.value = true;
      session.audioBleepSource.value = 'custom';
      session.customBleepFile.value = { name: 'b', data: 'data:audio/x' };
      session.contentAudit.value = {
        flaggedSegments: [
          { start: 2, duration: 1.0, word: 'a' },
          { start: 3.004, duration: 0.5, word: 'b' },
          { start: 5, duration: 1.0, word: 'c' }
        ]
      };
      await settle();

      expect(lastPayload()).toEqual(
        expect.objectContaining({
          censoredSegments: [
            { start: 2, duration: 1.504 },
            { start: 5, duration: 1 }
          ],
          bleepAudioSrc: 'data:audio/x'
        })
      );
    });

    it('ignores unrelated contentAudit changes when session.flaggedSegments is provided', async () => {
      const flaggedSegments = ref<FlaggedSegment[]>([
        { start: 1, duration: 0.5, word: 'kill', text: 'kill' }
      ]);
      session.flaggedSegments = flaggedSegments;

      create();
      expect(lastPayload().censoredSegments).toEqual([]);
      bridge.calls = [];

      // Unrelated contentAudit object churn (e.g. layout score slider change) must not dirty censorship slice
      session.contentAudit.value = {
        score: 85,
        flaggedSegments: flaggedSegments.value
      };
      await settle();
      expect(updates()).toHaveLength(0);

      // Updating flaggedSegments with bleeping enabled DOES project merged segments
      session.audioBleepEnabled.value = true;
      flaggedSegments.value = [
        { start: 1, duration: 0.5, word: 'kill', text: 'kill' },
        { start: 4, duration: 0.4, word: 'bad', text: 'bad' }
      ];
      await settle();
      expect(lastPayload()).toEqual(
        expect.objectContaining({
          censoredSegments: [
            { start: 1, duration: 0.5 },
            { start: 4, duration: 0.4 }
          ]
        })
      );
    });

    it('projects flaggedSegments when contentAudit is omitted from the session', async () => {
      const asSource = (
        s: Omit<PreviewSessionSource, 'contentAudit'>
      ): PreviewSessionSource => s;
      const flaggedSegments = ref<FlaggedSegment[]>([
        { start: 2, duration: 0.75, word: 'kill', text: 'kill' }
      ]);
      const sessionWithoutAudit: Omit<FakeSession, 'contentAudit'> &
        Partial<Pick<FakeSession, 'contentAudit'>> = {
        ...session,
        flaggedSegments
      };
      delete sessionWithoutAudit.contentAudit;

      projection = createPreviewProjection(
        asSource(
          sessionWithoutAudit as unknown as Omit<
            PreviewSessionSource,
            'contentAudit'
          >
        ),
        bridge,
        {
          scheduleFrame: cb => frames.push(cb),
          cancelFrame: () => {
            frames = [];
          },
          now: () => 1234
        }
      );

      sessionWithoutAudit.audioBleepEnabled.value = true;
      await settle();

      expect(lastPayload()).toEqual(
        expect.objectContaining({
          censoredSegments: [{ start: 2, duration: 0.75 }]
        })
      );
    });

    it('re-projects and clips censoredSegments when Main Video segment moves or trims mediaStart', async () => {
      session.audioBleepEnabled.value = true;
      session.contentAudit.value = {
        flaggedSegments: [
          { start: 2, duration: 1.0, word: 'a' },
          { start: 4.5, duration: 1.0, word: 'b' }
        ]
      };
      create();
      expect(lastPayload().censoredSegments).toEqual([
        { start: 2, duration: 1 },
        { start: 4.5, duration: 1 }
      ]);

      bridge.calls = [];
      Object.assign(session.timelineTracks.value[1].items[0], {
        start: 5,
        duration: 4,
        mediaStart: 1
      });
      await settle();

      expect(updates()).toHaveLength(1);
      expect(lastPayload().censoredSegments).toEqual([
        { start: 6, duration: 1 },
        { start: 8.5, duration: 0.5 }
      ]);
    });
  });

  describe('media', () => {
    it('rotates the cache buster and re-seeks when the video changes', async () => {
      let clock = 1;
      projection = createPreviewProjection(
        session as unknown as PreviewSessionSource,
        bridge,
        {
          scheduleFrame: cb => frames.push(cb),
          cancelFrame: () => {},
          now: () => clock
        }
      );
      bridge.calls = [];
      clock = 2;

      session.videoUrl.value = '/assets/other.mp4';
      await settle();

      expect(lastPayload().videoPath).toBe('/assets/other.mp4?t=2');
      expect(seeks()).toHaveLength(1);
    });

    it('hides subtitles when previewing the rendered output', async () => {
      create();
      bridge.calls = [];

      session.outputUrl.value = session.videoUrl.value;
      await settle();

      expect(lastPayload().hideSubtitles).toBe(true);
    });
  });

  describe('transport', () => {
    it('forwards play and pause', async () => {
      create();
      bridge.calls = [];

      session.isPlaying.value = true;
      await nextTick();
      session.isPlaying.value = false;
      await nextTick();

      expect(bridge.calls.map(c => c.type)).toEqual(['play', 'pause']);
    });

    it('does not re-seek on paused style or crop edits', async () => {
      create();
      bridge.calls = [];

      session.fontSize.value = 70;
      session.cropMap.value = [{ time: 0, x: 1 }];
      session.cropPercentX.value = 30;
      await settle();

      expect(updates()).toHaveLength(1);
      expect(seeks()).toHaveLength(0);
    });

    it('seeks once per new frame on external playhead moves', async () => {
      create();
      bridge.calls = [];

      session.currentTime.value = 10.5;
      await nextTick();
      session.currentTime.value = 10.51; // same frame at 30fps
      await nextTick();

      expect(seeks()).toEqual([{ type: 'seek', frame: 315 }]);
    });

    it('does not seek while the timeline is shifting, then catches up', async () => {
      create();
      bridge.calls = [];

      session.isTimelineShifting.value = true;
      await nextTick();
      session.currentTime.value = 4;
      await nextTick();
      expect(seeks()).toHaveLength(0);

      session.isTimelineShifting.value = false;
      await nextTick();
      expect(seeks()).toEqual([{ type: 'seek', frame: 120 }]);
    });

    it('applies REMOTION_TIMEUPDATE without seeking back', async () => {
      create();
      bridge.calls = [];

      bridge.emitMessage({
        type: 'REMOTION_TIMEUPDATE',
        currentTime: 15.75,
        frame: 472
      });
      await nextTick();
      expect(session.currentTime.value).toBe(15.75);
      expect(seeks()).toHaveLength(0);

      // Paused edits after a reported frame keep the player where it is.
      session.subtitleTextColor.value = '#FF0000';
      await settle();
      expect(seeks()).toHaveLength(0);
    });

    it('clamps and pauses at the end of the timeline', async () => {
      create();
      session.isPlaying.value = true;
      await nextTick();
      bridge.calls = [];

      bridge.emitMessage({
        type: 'REMOTION_TIMEUPDATE',
        currentTime: 19.97,
        frame: 599
      });

      expect(session.currentTime.value).toBe(20);
      expect(session.isPlaying.value).toBe(false);
      expect(bridge.calls.some(c => c.type === 'pause')).toBe(true);
    });

    it('stops playing on REMOTION_PAUSED and REMOTION_ENDED', () => {
      create();
      session.isPlaying.value = true;
      bridge.emitMessage({ type: 'REMOTION_PAUSED' });
      expect(session.isPlaying.value).toBe(false);

      session.isPlaying.value = true;
      bridge.emitMessage({ type: 'REMOTION_ENDED' });
      expect(session.isPlaying.value).toBe(false);
    });

    it('does not seek while playing when props change', async () => {
      create();
      session.isPlaying.value = true;
      await nextTick();
      bridge.calls = [];

      session.timelineDuration.value = 30;
      await settle();

      expect(updates()).toHaveLength(1);
      expect(seeks()).toHaveLength(0);
    });
  });

  describe('scheduling', () => {
    it('defers pushes while dragging and flushes on drag end', async () => {
      create();
      bridge.calls = [];

      session.isDraggingTimelineItem.value = true;
      await nextTick();
      Object.assign(session.timelineTracks.value[1].items[0], { start: 1 });
      await settle();
      expect(updates()).toHaveLength(0);

      session.isDraggingTimelineItem.value = false;
      await nextTick();
      expect(updates()).toHaveLength(1);
      expect(lastPayload().timelineVideoItems[0].start).toBe(1);
    });

    it('flush() pushes pending slices synchronously', async () => {
      const p = create();
      bridge.calls = [];

      session.font.value = 'Inter';
      await nextTick();
      p.flush();

      expect(updates()).toHaveLength(1);
      expect(frames).toHaveLength(0);
    });

    it('flushes and re-seeks on IFRAME_READY', async () => {
      create();
      bridge.calls = [];

      session.timelineTracks.value = session.timelineTracks.value.map(t =>
        t.id === 'video' ? { ...t, muted: true } : t
      );
      await nextTick();
      bridge.emitMessage({ type: 'IFRAME_READY' });

      expect(updates()).toHaveLength(1);
      expect(lastPayload().mainVideoMuted).toBe(true);
      expect(seeks()).toEqual([{ type: 'seek', frame: 0 }]);
      expect(session.isMediaLoading.value).toBe(false);
    });

    it('clears isMediaLoading on REMOTION_MEDIA_READY even on clip switches', () => {
      create();
      expect(session.isMediaLoading.value).toBe(true);

      bridge.emitMessage({ type: 'IFRAME_READY' });
      expect(session.isMediaLoading.value).toBe(false);

      // Simulate switching to a new clip while Remotion Player stays mounted
      session.isMediaLoading.value = true;
      session.videoUrl.value = 'http://localhost:8765/assets/next-clip.mp4';
      bridge.emitMessage({ type: 'REMOTION_MEDIA_READY' });

      expect(session.isMediaLoading.value).toBe(false);
    });

    it('stops all work after dispose', async () => {
      const p = create();
      bridge.calls = [];
      p.dispose();

      session.font.value = 'Inter';
      session.currentTime.value = 3;
      session.isPlaying.value = true;
      await settle();
      bridge.emitMessage({ type: 'IFRAME_READY' });
      bridge.emitMessage({ type: 'REMOTION_MEDIA_READY' });

      expect(bridge.calls).toEqual([]);
    });

    it('projects visible non-hidden Image Tracks bottom-to-top with crop without seeking or projecting Text Tracks', async () => {
      session.timelineTracks.value = [
        {
          id: 'text',
          name: 'Text 1',
          type: 'text',
          items: [{ id: 't1', start: 0, duration: 5, content: 'Top Text' }]
        },
        {
          id: 'image-2',
          name: 'Image 2',
          type: 'image',
          hidden: false,
          items: [
            {
              id: 'img-top',
              type: 'image',
              name: 'top.png',
              src: '/assets/image_library/top.png',
              start: 1,
              duration: 4,
              x: 200,
              y: 300,
              width: 300,
              height: 150,
              opacity: 0.9,
              crop: { x: 0.1, y: 0.2, width: 0.8, height: 0.6 }
            }
          ]
        },
        {
          id: 'image',
          name: 'Image 1',
          type: 'image',
          hidden: false,
          items: [
            {
              id: 'img-bottom',
              type: 'image',
              name: 'bottom.png',
              src: '/assets/image_library/bottom.png',
              start: 0,
              duration: 5,
              x: 100,
              y: 100,
              width: 400,
              height: 400,
              opacity: 1
            }
          ]
        },
        {
          id: 'image-hidden',
          name: 'Image Hidden',
          type: 'image',
          hidden: true,
          items: [
            {
              id: 'img-secret',
              type: 'image',
              name: 'hidden.png',
              src: '/assets/image_library/hidden.png',
              start: 0,
              duration: 5
            }
          ]
        },
        {
          id: 'video',
          name: 'Main Video',
          type: 'video',
          items: [{ id: 'v1', start: 0, duration: 20, mediaStart: 5 }]
        },
        { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
      ];

      create();
      const initial = lastPayload();
      expect(initial).not.toHaveProperty('timelineTextItems');
      expect(
        initial.timelineImageItems?.map((i: TimelineImageOverlayItem) => i.id)
      ).toEqual(['img-bottom', 'img-top']);

      bridge.calls = [];

      // Unrelated edit (Main Video mute toggle) must NOT re-emit unchanged timelineImageItems (even with nested crop objects)
      session.timelineTracks.value = session.timelineTracks.value.map(t =>
        t.id === 'video' ? { ...t, muted: true } : t
      );
      await settle();
      expect(updates()).toHaveLength(1);
      expect(lastPayload()).toEqual({ mainVideoMuted: true });

      bridge.calls = [];

      // In-place canvas drag & crop mutation pushes updated timelineImageItems on rAF without seeking
      const topItem = session.timelineTracks.value[1]!.items[0]!;
      topItem.x = 240;
      topItem.crop!.x = 0.25;
      await settle();

      expect(updates()).toHaveLength(1);
      expect(lastPayload().timelineImageItems?.[1]).toMatchObject({
        id: 'img-top',
        x: 240,
        crop: { x: 0.25, y: 0.2, width: 0.8, height: 0.6 }
      });
      expect(seeks()).toHaveLength(0);

      bridge.calls = [];
      topItem.rotation = 45;
      await settle();
      expect(updates()).toHaveLength(1);
      expect(lastPayload().timelineImageItems?.[1]).toMatchObject({
        id: 'img-top',
        rotation: 45
      });
    });

    it('gates projection slices by timelineTrackRevisions and preserves === sibling item identity during canvas gestures', async () => {
      const bottomItem = {
        id: 'img-bottom',
        assetId: 'asset-bottom',
        type: 'image' as const,
        name: 'bottom.png',
        src: '/assets/image_library/bottom.png',
        start: 1,
        duration: 5,
        x: 100,
        y: 200,
        width: 300,
        height: 300,
        naturalWidth: 300,
        naturalHeight: 300,
        crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 }
      };
      const topItem = {
        id: 'img-top',
        assetId: 'asset-top',
        type: 'image' as const,
        name: 'top.png',
        src: '/assets/image_library/top.png',
        start: 2,
        duration: 4,
        x: 300,
        y: 500,
        width: 400,
        height: 300,
        naturalWidth: 800,
        naturalHeight: 600,
        crop: { x: 0, y: 0.2, width: 0.8, height: 0.6 }
      };
      session.timelineTracks.value = [
        {
          id: 'text',
          name: 'Text 1',
          type: 'text',
          items: [
            { id: 't1', type: 'text', start: 0, duration: 5, content: 'Title' }
          ]
        },
        {
          id: 'image-2',
          name: 'Image 2',
          type: 'image',
          items: [topItem]
        },
        {
          id: 'image',
          name: 'Image 1',
          type: 'image',
          items: [bottomItem]
        },
        {
          id: 'video',
          name: 'Main Video',
          type: 'video',
          items: [
            { id: 'v1', type: 'video', start: 0, duration: 20, mediaStart: 0 }
          ]
        },
        {
          id: 'audio',
          name: 'Audio 1',
          type: 'audio',
          items: [
            {
              id: 'a1',
              type: 'audio',
              start: 0,
              duration: 4,
              src: '/assets/audio_library/a.mp3'
            },
            {
              id: 'a2',
              type: 'audio',
              start: 5,
              duration: 4,
              src: '/assets/audio_library/b.mp3'
            }
          ]
        }
      ];

      const trackRevisions = ref(createInitialTrackRevisions());
      const persistenceRevision = ref(0);
      const canvasGestureActive = ref(false);
      const engine = createTimelineMutationEngine({
        timelineTracks: session.timelineTracks,
        selectedTimelineItem: ref(null),
        trackRevisions,
        persistenceRevision,
        canvasGestureActive,
        isDraggingTimelineItem: session.isDraggingTimelineItem,
        activeGestures: ref([]),
        nextGestureId: ref(0)
      });
      session.timelineTrackRevisions = trackRevisions;

      create();
      const initialImageItems = lastPayload()
        .timelineImageItems as TimelineImageOverlayItem[];
      const initialAudioItems = lastPayload().timelineAudioItems as Array<
        Record<string, unknown>
      >;
      expect(initialImageItems).toHaveLength(2);
      expect(initialAudioItems).toHaveLength(2);

      // 1. Editing text via seam bumps trackRevisions.text -> 0 bridge pushes
      bridge.calls = [];
      engine.patchItem(
        session.timelineTracks.value[0]!.items[0]!,
        { content: 'Updated Text' },
        { trackType: 'text' }
      );
      await settle();
      expect(updates()).toHaveLength(0);

      // 2. Canvas gesture move on img-top pushes at rAF despite canvasGestureActive === true
      //    and preserves exact === object reference of sibling img-bottom and its crop
      const gesture = engine.beginGesture('canvas');
      expect(canvasGestureActive.value).toBe(true);
      expect(session.isDraggingTimelineItem.value).toBe(false);

      engine.patchItem(topItem, { x: 360, y: 540 }, { trackType: 'image' });
      await settle();
      expect(updates()).toHaveLength(1);
      const nextImageItems = lastPayload()
        .timelineImageItems as TimelineImageOverlayItem[];
      expect(nextImageItems[0]).toBe(initialImageItems[0]);
      expect(nextImageItems[1]).not.toBe(initialImageItems[1]);
      expect(nextImageItems[1]!.crop).toBe(initialImageItems[1]!.crop);
      expect(nextImageItems[1]).toMatchObject({ x: 360, y: 540 });
      engine.commitGesture(gesture);

      // 3. Patching one audio item preserves === reference for unchanged sibling audio item
      bridge.calls = [];
      engine.patchItem(
        session.timelineTracks.value[4]!.items[0]!,
        { start: 1 },
        { trackType: 'audio' }
      );
      await settle();
      expect(updates()).toHaveLength(1);
      const nextAudioItems = lastPayload().timelineAudioItems as Array<
        Record<string, unknown>
      >;
      expect(nextAudioItems[0]).not.toBe(initialAudioItems[0]);
      expect(nextAudioItems[1]).toBe(initialAudioItems[1]);
    });

    it('preserves === sibling references for >8 image items and skips non-text track scans on text-only replaceTracks', async () => {
      const imageItems = Array.from({ length: 10 }, (_, idx) => ({
        id: `img-${idx}`,
        type: 'image' as const,
        name: `img-${idx}.png`,
        src: `/assets/image_library/img-${idx}.png`,
        start: idx,
        duration: 3,
        x: idx * 20,
        y: 100,
        width: 200,
        height: 200,
        naturalWidth: 400,
        naturalHeight: 400,
        crop: { x: 0, y: 0, width: 1, height: 1 }
      }));

      session.timelineTracks.value = [
        {
          id: 'text',
          name: 'Text 1',
          type: 'text',
          items: [
            { id: 't1', type: 'text', start: 0, duration: 5, content: 'One' }
          ]
        },
        {
          id: 'image',
          name: 'Image 1',
          type: 'image',
          items: imageItems
        },
        {
          id: 'video',
          name: 'Main Video',
          type: 'video',
          items: [
            { id: 'v1', type: 'video', start: 0, duration: 20, mediaStart: 0 }
          ]
        },
        {
          id: 'audio',
          name: 'Audio 1',
          type: 'audio',
          items: [
            {
              id: 'a1',
              type: 'audio',
              start: 0,
              duration: 5,
              src: '/assets/audio_library/a.mp3'
            }
          ]
        }
      ];

      const trackRevisions = ref(createInitialTrackRevisions());
      const engine = createTimelineMutationEngine({
        timelineTracks: session.timelineTracks,
        selectedTimelineItem: ref(null),
        trackRevisions,
        persistenceRevision: ref(0),
        canvasGestureActive: ref(false),
        isDraggingTimelineItem: session.isDraggingTimelineItem,
        activeGestures: ref([]),
        nextGestureId: ref(0)
      });
      session.timelineTrackRevisions = trackRevisions;

      create();
      const baselineImages = lastPayload()
        .timelineImageItems as TimelineImageOverlayItem[];
      expect(baselineImages).toHaveLength(10);

      // Mutate 1 of 10 image items -> 9 siblings retain exact === identity
      bridge.calls = [];
      engine.patchItem(
        imageItems[4]!,
        { x: 512, y: 640 },
        { trackType: 'image' }
      );
      await settle();
      expect(updates()).toHaveLength(1);
      const updatedImages = lastPayload()
        .timelineImageItems as TimelineImageOverlayItem[];
      for (let i = 0; i < 10; i++) {
        if (i === 4) {
          expect(updatedImages[i]).not.toBe(baselineImages[i]);
          expect(updatedImages[i]).toMatchObject({ x: 512, y: 640 });
        } else {
          expect(updatedImages[i]).toBe(baselineImages[i]);
        }
      }

      // Replacing tracks with affectedTypes: ['text'] must not trigger image/video/audio scans
      let tracksFilterCalls = 0;
      const origFilter = session.timelineTracks.value.filter.bind(
        session.timelineTracks.value
      );
      bridge.calls = [];
      const textReplacedTracks = session.timelineTracks.value.map(t =>
        t.id === 'text'
          ? {
              ...t,
              items: [
                ...t.items,
                {
                  id: 't2',
                  type: 'text' as const,
                  start: 5,
                  duration: 2,
                  content: 'Two'
                }
              ]
            }
          : t
      );
      Object.defineProperty(textReplacedTracks, 'filter', {
        value: (...args: Parameters<typeof origFilter>) => {
          tracksFilterCalls += 1;
          return Array.prototype.filter.apply(textReplacedTracks, args);
        }
      });

      engine.replaceTracks(textReplacedTracks, { affectedTypes: ['text'] });
      await settle();
      expect(tracksFilterCalls).toBe(0);
      expect(updates()).toHaveLength(0);
    });

    it('non-destructively suppresses highlightMode when switching 3_words -> word (even for karaoke) and restores it when switching back', async () => {
      session.subtitleMode.value = '3_words';
      session.subtitleHighlightMode.value = 'color';
      session.subtitleAnimation.value = 'pop';
      create();
      expect(lastPayload().subtitleStyle.highlightMode).toBe('color');

      bridge.calls = [];
      session.subtitleMode.value = 'word';
      await settle();
      expect(lastPayload().subtitleStyle.highlightMode).toBe('none');
      expect(session.subtitleHighlightMode.value).toBe('color');

      // Also remains suppressed under karaoke animation while in 1-word pacing
      bridge.calls = [];
      session.subtitleAnimation.value = 'karaoke';
      await settle();
      expect(lastPayload().subtitleStyle.highlightMode).toBe('none');

      // Restores preserved highlightMode when returning to 3_words
      bridge.calls = [];
      session.subtitleMode.value = '3_words';
      await settle();
      expect(lastPayload().subtitleStyle.highlightMode).toBe('color');
    });

    it('projects unsaved facecamRegionDraft live in 9:16 layout view and switches to 16:9 black with hidden subtitles in facecam view', async () => {
      const gamingSession = session as FakeSession & {
        facecamBox?: Ref<{ x: number; y: number; w: number; h: number } | null>;
        sourceFacecamBox?: Ref<{
          x: number;
          y: number;
          w: number;
          h: number;
        } | null>;
        facecamRegionDraft?: Ref<{
          x: number;
          y: number;
          w: number;
          h: number;
        } | null>;
        gamingFramingMode?: Ref<boolean>;
        gamingFramingView?: Ref<'layout' | 'facecam'>;
      };
      gamingSession.videoLayout.value = 'gaming_split';
      gamingSession.facecamBox = ref(null);
      gamingSession.sourceFacecamBox = ref({
        x: 0.02,
        y: 0.02,
        w: 0.25,
        h: 0.25
      });
      gamingSession.facecamRegionDraft = ref({
        x: 0.68,
        y: 0.12,
        w: 0.24,
        h: 0.22
      });
      gamingSession.gamingFramingMode = ref(true);
      gamingSession.gamingFramingView = ref('layout');
      create();

      expect(lastPayload().videoLayout).toBe('gaming_split');
      expect(lastPayload().hideSubtitles).toBe(false);
      expect(lastPayload().facecamBox).toEqual({
        x: 0.68,
        y: 0.12,
        w: 0.24,
        h: 0.22
      });

      bridge.calls = [];
      gamingSession.gamingFramingView.value = 'facecam';
      await settle();
      expect(lastPayload().videoLayout).toBe('landscape');
      expect(lastPayload().landscapeBackground).toBe('black');
      expect(lastPayload().hideSubtitles).toBe(true);
    });
  });
});
