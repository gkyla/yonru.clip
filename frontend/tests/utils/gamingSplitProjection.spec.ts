// @vitest-environment nuxt
import { describe, it, expect } from 'vitest';
import { nextTick, ref } from 'vue';
import type {
  FacecamBox,
  FacecamMode,
  FacecamPosition,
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
import { useClipperJob } from '../../app/composables/useClipperJob';
import { useSubtitleStyle } from '../../app/composables/useSubtitleStyle';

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
    facecamPosition: ref<FacecamPosition>('bottom'),
    facecamMode: ref<FacecamMode>('fit'),
    gameplayMode: ref<GameplayMode>('fit'),
    gameplayPanX: ref(25),
    facecamVerticalY: ref<number | null>(null),
    gameplayVerticalY: ref<number | null>(null),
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
    expect(lastStyle().facecamPosition).toBe('bottom');
    expect(lastStyle().facecamMode).toBe('fit');
    expect(lastStyle().gameplayMode).toBe('fit');
    expect(lastStyle().gameplayPanX).toBe(25);
    expect(lastStyle().facecamVerticalY).toBeNull();
    expect(lastStyle().gameplayVerticalY).toBeNull();

    // Vertical placement updates reactively and survives gameplayMode Fit -> Fill -> Fit
    session.facecamVerticalY.value = 18;
    session.gameplayVerticalY.value = 82;
    await nextTick();
    projection.flush();
    expect(lastStyle().facecamVerticalY).toBe(18);
    expect(lastStyle().gameplayVerticalY).toBe(82);

    session.gameplayMode.value = 'fill';
    await nextTick();
    projection.flush();
    expect(lastStyle().gameplayMode).toBe('fill');
    expect(lastStyle().facecamVerticalY).toBe(18);
    expect(lastStyle().gameplayVerticalY).toBe(82);

    session.gameplayMode.value = 'fit';
    await nextTick();
    projection.flush();
    expect(lastStyle().gameplayMode).toBe('fit');
    expect(lastStyle().facecamVerticalY).toBe(18);
    expect(lastStyle().gameplayVerticalY).toBe(82);
    expect(lastStyle().facecamBox).toEqual({
      x: 0.04,
      y: 0.05,
      w: 0.25,
      h: 0.25
    });

    // Toggling facecamMode updates projected props reactively
    session.facecamMode.value = 'fill';
    await nextTick();
    projection.flush();
    expect(lastStyle().facecamMode).toBe('fill');

    session.facecamMode.value = 'fit';
    await nextTick();
    projection.flush();
    expect(lastStyle().facecamMode).toBe('fit');

    session.facecamPosition.value = 'top';
    await nextTick();
    projection.flush();
    expect(lastStyle().facecamPosition).toBe('top');

    session.facecamPosition.value = 'bottom';
    await nextTick();
    projection.flush();
    expect(lastStyle().facecamPosition).toBe('bottom');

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

    // Exiting restores gaming_split, facecamPosition, facecamMode, blur background, and subtitles
    session.facecamRegionEditMode.value = false;
    await nextTick();
    projection.flush();
    expect(lastStyle().videoLayout).toBe('gaming_split');
    expect(lastStyle().facecamPosition).toBe('bottom');
    expect(lastStyle().facecamMode).toBe('fit');
    expect(lastStyle().landscapeBackground).toBe('blur');
    expect(lastStyle().hideSubtitles).toBe(false);

    projection.dispose();
  });

  it('serializes gaming_split fields in SubtitleStyleCoordinator and useClipperExport.formatRenderBody', () => {
    const box: FacecamBox = { x: 0.02, y: 0.03, w: 0.25, h: 0.25 };

    const defaultRemotion = SubtitleStyleCoordinator.extractRemotionProps({});
    expect(defaultRemotion.facecamMode).toBe('fill');
    expect(defaultRemotion.facecamPosition).toBe('top');
    expect(defaultRemotion.facecamVerticalY).toBeNull();
    expect(defaultRemotion.gameplayVerticalY).toBeNull();
    const fitRemotion = SubtitleStyleCoordinator.extractRemotionProps({
      facecamPosition: 'bottom',
      facecamMode: 'fit',
      facecamVerticalY: 75,
      gameplayVerticalY: 20
    });
    expect(fitRemotion.facecamPosition).toBe('bottom');
    expect(fitRemotion.facecamMode).toBe('fit');
    expect(fitRemotion.facecamVerticalY).toBe(75);
    expect(fitRemotion.gameplayVerticalY).toBe(20);

    const defaultPayload = SubtitleStyleCoordinator.extractRenderPayload({});
    expect(defaultPayload.facecam_mode).toBe('fill');
    expect(defaultPayload.facecam_position).toBe('top');
    expect(defaultPayload.facecam_vertical_y).toBeNull();
    expect(defaultPayload.gameplay_vertical_y).toBeNull();

    const payload = SubtitleStyleCoordinator.extractRenderPayload({
      videoLayout: 'gaming_split',
      gamingSplitRatio: 0.4,
      facecamPosition: 'bottom',
      facecamMode: 'fit',
      gameplayMode: 'fit',
      gameplayPanX: 30,
      facecamVerticalY: 82,
      gameplayVerticalY: 18,
      facecamBox: box
    });
    expect(payload.video_layout).toBe('gaming_split');
    expect(payload.gaming_split_ratio).toBe(0.4);
    expect(payload.facecam_position).toBe('bottom');
    expect(payload.facecam_mode).toBe('fit');
    expect(payload.gameplay_mode).toBe('fit');
    expect(payload.gameplay_pan_x).toBe(30);
    expect(payload.facecam_vertical_y).toBe(82);
    expect(payload.gameplay_vertical_y).toBe(18);
    expect(payload.facecam_box).toEqual(box);

    const { formatRenderBody } = useClipperExport();
    const defaultBody = formatRenderBody({ jobId: 'job-default' });
    expect(defaultBody.facecam_mode).toBe('fill');
    expect(defaultBody.facecam_position).toBe('top');
    expect(defaultBody.facecam_vertical_y).toBeNull();
    expect(defaultBody.gameplay_vertical_y).toBeNull();

    const body = formatRenderBody({
      jobId: 'job-99',
      videoLayout: 'gaming_split',
      gamingSplitRatio: 0.4,
      facecamPosition: 'bottom',
      facecamMode: 'fit',
      gameplayMode: 'fit',
      gameplayPanX: 30,
      facecamVerticalY: 82,
      gameplayVerticalY: 18,
      facecamBox: box
    });
    expect(body.video_layout).toBe('gaming_split');
    expect(body.gaming_split_ratio).toBe(0.4);
    expect(body.facecam_position).toBe('bottom');
    expect(body.facecam_mode).toBe('fit');
    expect(body.gameplay_mode).toBe('fit');
    expect(body.gameplay_pan_x).toBe(30);
    expect(body.facecam_vertical_y).toBe(82);
    expect(body.gameplay_vertical_y).toBe(18);
    expect(body.facecam_box).toEqual(box);
  });

  it('resets facecamMode to fill and facecamPosition to top when hydrating a legacy clip bundle without them', () => {
    const facecamMode = useState<FacecamMode>('facecamMode', () => 'fill');
    const facecamPosition = useState<FacecamPosition>(
      'facecamPosition',
      () => 'top'
    );
    const facecamVerticalY = useState<number | null>(
      'facecamVerticalY',
      () => null
    );
    const gameplayVerticalY = useState<number | null>(
      'gameplayVerticalY',
      () => null
    );
    facecamMode.value = 'fit';
    facecamPosition.value = 'bottom';
    facecamVerticalY.value = 90;
    gameplayVerticalY.value = 15;

    const { applyHydratedClipBundle } = useClipperJob();
    applyHydratedClipBundle({
      folderName: 'Legacy_VOD_12345678901',
      clipId: '0_10_legacy',
      status: 'ready',
      transcript: [],
      cropMap: [],
      timelineTracks: [],
      thumbnailConfig: null,
      styleSettings: {
        videoLayout: 'gaming_split',
        gamingSplitRatio: 0.35,
        gameplayMode: 'fill'
      }
    });

    expect(facecamMode.value).toBe('fill');
    expect(facecamPosition.value).toBe('top');
    expect(facecamVerticalY.value).toBeNull();
    expect(gameplayVerticalY.value).toBeNull();

    // Saved values hydrate properly when present
    applyHydratedClipBundle({
      folderName: 'Modern_VOD_12345678901',
      clipId: '0_10_modern',
      status: 'ready',
      transcript: [],
      cropMap: [],
      timelineTracks: [],
      thumbnailConfig: null,
      styleSettings: {
        videoLayout: 'gaming_split',
        gamingSplitRatio: 0.35,
        gameplayMode: 'fit',
        facecamVerticalY: 22,
        gameplayVerticalY: 78
      }
    });

    expect(facecamVerticalY.value).toBe(22);
    expect(gameplayVerticalY.value).toBe(78);
  });

  it('mirrors vertical positions on Top/Bottom swap, pushes on contact, and resets cleanly via useSubtitleStyle', () => {
    const style = useSubtitleStyle();
    style.facecamPosition.value = 'top';
    style.facecamVerticalY.value = null;
    style.gameplayVerticalY.value = null;

    style.setGamingVerticalPosition('facecam', 15);
    expect(style.facecamVerticalY.value).toBe(15);
    expect(style.gameplayVerticalY.value).toBe(50);

    style.setGamingVerticalPosition('gameplay', 85);
    expect(style.facecamVerticalY.value).toBe(15);
    expect(style.gameplayVerticalY.value).toBe(85);

    // Same-position call is a no-op
    style.setFacecamPosition('top');
    expect(style.facecamVerticalY.value).toBe(15);
    expect(style.gameplayVerticalY.value).toBe(85);

    // Swapping Top -> Bottom mirrors values
    style.setFacecamPosition('bottom');
    expect(style.facecamPosition.value).toBe('bottom');
    expect(style.facecamVerticalY.value).toBe(85);
    expect(style.gameplayVerticalY.value).toBe(15);

    // Push-on-contact moving bottom facecam up past upper gameplay
    style.setGamingVerticalPosition('facecam', 10);
    expect(style.facecamVerticalY.value).toBe(10);
    expect(style.gameplayVerticalY.value).toBe(10);

    style.resetGamingVerticalPositions();
    expect(style.facecamVerticalY.value).toBeNull();
    expect(style.gameplayVerticalY.value).toBeNull();
  });

  it('re-projects vertical positions on setGamingSplitRatio and setFacecamMode in Fit mode only', () => {
    const style = useSubtitleStyle();
    const box: FacecamBox = { x: 0.02, y: 0.02, w: 0.25, h: 0.25 };
    style.videoLayout.value = 'gaming_split';
    style.gamingSplitRatio.value = 0.35;
    style.facecamPosition.value = 'top';
    style.facecamMode.value = 'fit';
    style.gameplayMode.value = 'fit';
    style.facecamBox.value = box;
    style.videoSourceWidth.value = 1920;
    style.videoSourceHeight.value = 1080;

    // Untouched default stays null/null
    style.facecamVerticalY.value = null;
    style.gameplayVerticalY.value = null;
    style.setGamingSplitRatio(0.4);
    expect(style.facecamVerticalY.value).toBeNull();
    expect(style.gameplayVerticalY.value).toBeNull();

    // Custom uncontacted placement holds Gameplay pixel Y stationary when Facecam grows
    style.gamingSplitRatio.value = 0.35;
    style.facecamVerticalY.value = 0;
    style.gameplayVerticalY.value = 90;
    const prevFree = 1920 - 607.5 - 607.5; // 705
    const prevGameplayY = 607.5 + 0.9 * prevFree; // 1242
    style.setFacecamMode('fill');
    const nextFree = 1920 - 672 - 607.5; // 640.5
    const nextGameplayY =
      672 + ((style.gameplayVerticalY.value ?? 0) / 100) * nextFree;
    expect(nextGameplayY).toBeCloseTo(prevGameplayY, 0);

    // Push-on-contact when docked flush
    style.facecamMode.value = 'fit';
    style.facecamVerticalY.value = 0;
    style.gameplayVerticalY.value = 0;
    style.setFacecamMode('fill');
    expect(style.facecamVerticalY.value).toBe(0);
    expect(style.gameplayVerticalY.value).toBe(0);

    // While gameplayMode is fill, saved percentages remain untouched
    style.gameplayMode.value = 'fill';
    style.facecamVerticalY.value = 18;
    style.gameplayVerticalY.value = 82;
    style.setGamingSplitRatio(0.45);
    style.setFacecamMode('fit');
    expect(style.facecamVerticalY.value).toBe(18);
    expect(style.gameplayVerticalY.value).toBe(82);
  });
});
