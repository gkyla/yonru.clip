// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import type { FacecamBox } from '@yonru/remotion';
import type { TranscriptSegment } from '../../app/types/clipper';
import { useClipperJob } from '../../app/composables/useClipperJob';
import { useClipperExport } from '../../app/composables/useClipperExport';
import { useClipEditorSession } from '../../app/composables/useClipEditorSession';
import { IngestionJobCoordinator } from '../../app/utils/jobCoordinator';
import type {
  ClipSessionClient,
  HttpFetcher
} from '../../app/utils/clipSessionClient';
import type { RenderSpec } from '../../app/types/render';

describe('Zero-speech clip hydration and export', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useState<TranscriptSegment[]>('fullTranscript', () => []).value = [
      { text: 'Stale', start: 0, duration: 1 }
    ];
    useState<FacecamBox | null>('sourceFacecamBox', () => null).value = null;
    useState<string | null>('hydratedSourceFacecamFolder', () => null).value =
      null;
    useState<string>('renderStatus', () => 'idle').value = 'idle';
    useState<string>('jobError', () => '').value = '';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('clears stale fullTranscript when hydrating a zero-speech clip bundle', () => {
    const { applyHydratedClipBundle } = useClipperJob();
    const fullTranscript = useState<TranscriptSegment[]>('fullTranscript');
    expect(fullTranscript.value).toHaveLength(1);

    applyHydratedClipBundle({
      folderName: 'Silent_VOD_12345678901',
      clipId: '0_10_clutch',
      transcript: [],
      styleSettings: { videoLayout: 'landscape' },
      sourceFacecamBox: null,
      cropMap: [],
      timelineTracks: [],
      thumbnailConfig: null,
      assetUrl:
        'http://localhost:8000/assets/clips/Silent_VOD_12345678901/0_10_clutch/video.mp4'
    });

    expect(fullTranscript.value).toEqual([]);
    expect(useState<FacecamBox | null>('sourceFacecamBox').value).toBeNull();
    expect(useState<string | null>('hydratedSourceFacecamFolder').value).toBe(
      'Silent_VOD_12345678901'
    );
  });

  it('forwards source_facecam_box from /api/job polling ready into HydratedClipBundle', async () => {
    const detectedBox: FacecamBox = { x: 0.02, y: 0.03, w: 0.25, h: 0.25 };
    const fetcher = vi.fn(async (url: string) => {
      if (url.includes('/api/job/job-gaming-1')) {
        return {
          job_id: 'job-gaming-1',
          status: 'ready',
          folder_name: 'Gaming_VOD_12345678901',
          source_facecam_box: detectedBox,
          video: {
            folder_name: 'Gaming_VOD_12345678901',
            content_mode: 'gaming',
            facecam_box: detectedBox
          },
          clip: {
            asset_url:
              '/assets/clips/Gaming_VOD_12345678901/0_12_ace/video.mp4',
            duration: 12
          }
        };
      }
      if (url.includes('/api/clip-session/')) {
        return {
          status: 'ok',
          session: {
            folder_name: 'Gaming_VOD_12345678901',
            clip_id: '0_12_ace',
            transcript: [],
            style_settings: { videoLayout: 'gaming_split' },
            timeline: [],
            history: { undo_stack: [], redo_stack: [] },
            cover_config: null,
            crop_map: [],
            asset_url:
              '/assets/clips/Gaming_VOD_12345678901/0_12_ace/video.mp4',
            thumbnail_url: null,
            cover_url: null
          }
        };
      }
      return { saved_hooks: [] };
    }) as unknown as HttpFetcher;

    const coordinator = new IngestionJobCoordinator(
      'http://localhost:8000',
      fetcher,
      { pollIntervalMs: 100 }
    );
    const onClipReady = vi.fn();

    coordinator.startPolling(
      'job-gaming-1',
      { phase: 'extracting_clip', folderName: 'Gaming_VOD_12345678901' },
      { onClipReady }
    );
    await flushPromises();
    coordinator.stopPolling();

    expect(onClipReady).toHaveBeenCalledTimes(1);
    const bundle = onClipReady.mock.calls[0]![0];
    expect(bundle.transcript).toEqual([]);
    expect(bundle.sourceFacecamBox).toEqual(detectedBox);
  });

  it('exports a zero-speech clip with transcript: [] cleanly', async () => {
    let capturedBody: Record<string, unknown> | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((_url: string, opts?: RequestInit) => {
        if (opts?.body) {
          capturedBody = JSON.parse(String(opts.body)) as Record<
            string,
            unknown
          >;
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          body: {
            getReader: () => {
              let step = 0;
              return {
                read: () => {
                  step += 1;
                  if (step === 1) {
                    const sse =
                      'data: {"stage":"done","percent":100,"outputUrl":"/static/output/silent.mp4"}\n\n';
                    return Promise.resolve({
                      done: false,
                      value: new TextEncoder().encode(sse)
                    });
                  }
                  return Promise.resolve({ done: true, value: undefined });
                }
              };
            }
          }
        });
      })
    );

    const { exportClip, renderStatus } = useClipperExport();
    const spec: RenderSpec = {
      jobId: 'silent-job-1',
      hookIndex: 0,
      outputName: 'silent_clip',
      fps: 30,
      videoLayout: 'landscape',
      cropMode: 'face_tracking',
      cropPercentX: 50,
      timelineTracks: [
        {
          id: 'video',
          name: 'Main Video',
          type: 'video',
          muted: false,
          items: [{ id: 'v1', start: 0, duration: 10, volume: 1 }]
        }
      ],
      transcript: []
    };

    await exportClip(spec);
    expect(renderStatus.value).toBe('done');
    expect(capturedBody).not.toBeNull();
    expect(capturedBody!['transcript']).toEqual([]);
  });

  it('saves a zero-speech clip (transcript: []) via useClipEditorSession patchSession', async () => {
    const folderName = useState<string | null>('folderName', () => null);
    const clipId = useState<string | null>('clipId', () => null);
    const fullTranscript = useState<TranscriptSegment[]>(
      'fullTranscript',
      () => []
    );
    const videoLayout = useState<string>('videoLayout', () => 'vertical');

    folderName.value = 'Silent_VOD_12345678901';
    clipId.value = '0_10_clutch';
    fullTranscript.value = [];
    videoLayout.value = 'landscape';

    const patchSession = vi
      .fn<ClipSessionClient['patchSession']>()
      .mockResolvedValue({
        status: 'ok',
        folder_name: 'Silent_VOD_12345678901',
        clip_id: '0_10_clutch'
      });

    const session = useClipEditorSession({
      sessionClient: { patchSession }
    });

    await session.saveClipSession(undefined, true);

    expect(patchSession).toHaveBeenCalledTimes(1);
    expect(patchSession).toHaveBeenCalledWith(
      'Silent_VOD_12345678901',
      '0_10_clutch',
      expect.objectContaining({ transcript: [] })
    );
  });
});
