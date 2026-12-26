// @vitest-environment nuxt
import { describe, it, expect } from 'vitest';
import { nextTick, ref } from 'vue';
import type {
  FacecamBox,
  GameplayMode,
  VideoLayoutMode
} from '@yonru/remotion';
import {
  createPreviewProjection,
  type PreviewSessionSource
} from '../../app/utils/previewProjection';
import { MockPlayerBridge } from '../../app/utils/playerBridge';
import { SubtitleStyleCoordinator } from '../../app/utils/subtitleStyleCoordinator';
import { useClipperExport } from '../../app/composables/useClipperExport';

function makeGamingSession() {
  return {
    currentTime: ref(0),
    isPlaying: ref(false),
    isTimelineShifting: ref(false),
    isDraggingTimelineItem: ref(false),
    isMediaLoading: ref(false),
    isCapturingThumbnail: ref(false),
    videoDuration: ref(10),
    videoUrl: ref<string | null>('http://localhost:8765/assets/clip.mp4'),
    outputUrl: ref<string | null>(null),
    videoFps: ref(30),
    timelineDuration: ref(10),
    timelineTracks: ref([]),
    coverEnabled: ref(false),
    coverDuration: ref(0),
    fullTranscript: ref([]),
    subtitleMode: ref('word'),
    subtitleSyncOffset: ref(0),
    subtitlesEnabled: ref(true),
    showIframeDebug: ref(false),
    activeHook: ref(null),
    subtitlePosition: ref('center'),
    subtitleOffset: ref(50),
    autoAdaptiveSubtitles: ref(true),
    videoLayout: ref<VideoLayoutMode>('gaming_split'),
    gamingSplitRatio: ref(0.38),
    gameplayMode: ref<GameplayMode>('fit'),
    gameplayPanX: ref(25),
    facecamBox: ref<FacecamBox | null>(null),
    sourceFacecamBox: ref<FacecamBox | null>({
      x: 0.04,
      y: 0.05,
      w: 0.25,
      h: 0.25
    }),
    facecamRegionEditMode: ref(false),
    landscapeBackground: ref<'black' | 'blur'>('blur'),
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
    cropMap: ref([]),
    cropPercentX: ref(50),
    cropPercentXTop: ref(50),
    cropPercentXBottom: ref(50),
    splitZoomTop: ref(1),
    splitZoomBottom: ref(1),
    splitOffsetXTop: ref(0),
    splitOffsetYTop: ref(0),
    splitOffsetXBottom: ref(0),
    splitOffsetYBottom: ref(0),
    audioBleepEnabled: ref(false),
    audioBleepSource: ref('mute'),
    customBleepFile: ref(null)
  };
}

describe('Gaming Split preview projection and render payload', () => {
  it('projects gaming_split props with source fallback and temporarily projects landscape black while editing facecam region', async () => {
    const session = makeGamingSession();
    const bridge = new MockPlayerBridge();
    const callbacks: Array<() => void> = [];
    const projection = createPreviewProjection(
      session as unknown as PreviewSessionSource,
      bridge,
      {
        scheduleFrame: cb => {
          callbacks.push(cb);
          return callbacks.length;
        },
        cancelFrame: () => {},
        now: () => 1000
      }
    );

    const lastStyle = () => bridge.currentProps;

    expect(lastStyle().videoLayout).toBe('gaming_split');
    expect(lastStyle().gamingSplitRatio).toBe(0.38);
    expect(lastStyle().gameplayMode).toBe('fit');
    expect(lastStyle().gameplayPanX).toBe(25);
    expect(lastStyle().facecamBox).toEqual({
      x: 0.04,
      y: 0.05,
      w: 0.25,
      h: 0.25
    });

    // Clip override takes precedence over source box
    session.facecamBox.value = { x: 0.72, y: 0.04, w: 0.24, h: 0.24 };
    await nextTick();
    projection.flush();
    expect(lastStyle().facecamBox).toEqual({
      x: 0.72,
      y: 0.04,
      w: 0.24,
      h: 0.24
    });

    // Entering facecamRegionEditMode temporarily projects landscape + black + hideSubtitles
    session.facecamRegionEditMode.value = true;
    await nextTick();
    projection.flush();
    expect(lastStyle().videoLayout).toBe('landscape');
    expect(lastStyle().landscapeBackground).toBe('black');
    expect(lastStyle().hideSubtitles).toBe(true);

    // Exiting restores gaming_split and blur background and subtitles
    session.facecamRegionEditMode.value = false;
    await nextTick();
    projection.flush();
    expect(lastStyle().videoLayout).toBe('gaming_split');
    expect(lastStyle().landscapeBackground).toBe('blur');
    expect(lastStyle().hideSubtitles).toBe(false);

    projection.dispose();
  });

  it('serializes gaming_split fields in SubtitleStyleCoordinator and useClipperExport.formatRenderBody', () => {
    const box: FacecamBox = { x: 0.02, y: 0.03, w: 0.25, h: 0.25 };
    const payload = SubtitleStyleCoordinator.extractRenderPayload({
      videoLayout: 'gaming_split',
      gamingSplitRatio: 0.4,
      gameplayMode: 'fit',
      gameplayPanX: 30,
      facecamBox: box
    });
    expect(payload.video_layout).toBe('gaming_split');
    expect(payload.gaming_split_ratio).toBe(0.4);
    expect(payload.gameplay_mode).toBe('fit');
    expect(payload.gameplay_pan_x).toBe(30);
    expect(payload.facecam_box).toEqual(box);

    const { formatRenderBody } = useClipperExport();
    const body = formatRenderBody({
      jobId: 'job-99',
      videoLayout: 'gaming_split',
      gamingSplitRatio: 0.4,
      gameplayMode: 'fit',
      gameplayPanX: 30,
      facecamBox: box
    });
    expect(body.video_layout).toBe('gaming_split');
    expect(body.gaming_split_ratio).toBe(0.4);
    expect(body.gameplay_mode).toBe('fit');
    expect(body.gameplay_pan_x).toBe(30);
    expect(body.facecam_box).toEqual(box);
  });
});
