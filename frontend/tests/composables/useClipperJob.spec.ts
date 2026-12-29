// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { isReactive, toRaw, watch, nextTick } from 'vue';
import { useClipperJob } from '../../app/composables/useClipperJob';
import {
  CATALOG_KEYS,
  buildCachedVideosCacheKey,
  getWorkspaceCatalogCache,
  type CatalogChangeEvent
} from '../../app/utils/workspaceCatalogCache';

import type {
  ClipSessionData,
  CropMapPoint,
  Hook,
  LastAnalysisRequest,
  PipelineErrorDetail
} from '../../app/types/clipper';

// Mock useTimelineState
const mockTimelineTracks = {
  value: [
    { id: 'video', name: 'Main Video', type: 'video', items: [] as any[] }
  ]
};
const mockIsSavingLocked = { value: false };
vi.mock('../../app/composables/useTimelineState', () => ({
  useTimelineState: () => ({
    isSavingLocked: mockIsSavingLocked,
    timelineTracks: mockTimelineTracks,
    loadHistoryFromResponse: vi.fn()
  })
}));

// Mock resolveThumbnailTextStyle, calculateNextOverlayPosition, mapThumbnailOverlays
vi.mock('../../app/utils/thumbnailHelpers', () => ({
  resolveThumbnailTextStyle: vi.fn(),
  calculateNextOverlayPosition: vi.fn().mockReturnValue({ x: 50, y: 50 }),
  mapThumbnailOverlays: vi.fn().mockReturnValue([])
}));

function resetSharedClipSwitchState() {
  useState<boolean>('isSwitchingClip').value = false;
  useState<number>('clipSwitchGeneration').value = 0;
  useState<boolean>('isNavigatingToEditor').value = false;
  useState<string | null>('videoUrl').value = null;
  useState<string | null>('clipId').value = null;
  useState<string | null>('folderName').value = null;
  useState<string>('jobStatus').value = 'idle';
  useState<boolean>('isMediaLoading').value = false;
  useState<boolean>('isPlaying').value = false;
  useState<unknown[]>('fullTranscript').value = [];
  useState<CropMapPoint[]>('cropMap').value = [];
}

describe('useClipperJob Sub-composable - Clip Session Hydration', () => {
  let mockSessionResponse: Partial<ClipSessionData> | null = null;
  let mockLoadReadyStatus = 'ready';

  beforeEach(() => {
    mockSessionResponse = null;
    mockLoadReadyStatus = 'ready';
    mockIsSavingLocked.value = false;
    mockTimelineTracks.value = [
      { id: 'video', name: 'Main Video', type: 'video', items: [] }
    ];
    resetSharedClipSwitchState();

    const font = useState<string>('font');
    const fontSize = useState<number>('fontSize');
    const subtitlePreset = useState<string>('subtitlePreset');
    font.value = 'Montserrat';
    fontSize.value = 100;
    subtitlePreset.value = 'bold-podcast';

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation(url => {
        const urlStr = String(url);
        if (urlStr.includes('/api/load-ready-clip')) {
          return Promise.resolve({
            job_id: 'job-123',
            status: mockLoadReadyStatus,
            clip: {
              asset_url: '/assets/clips/folder/10_20_clip/video.mp4',
              duration: 10
            },
            session: mockSessionResponse || {
              folder_name: 'folder',
              clip_id: '10_20_clip',
              transcript: [],
              style_settings: {},
              timeline: [],
              history: { undo_stack: [], redo_stack: [] },
              cover_config: { enabled: false },
              crop_map: []
            }
          });
        }
        return Promise.resolve({});
      })
    );
  });

  afterEach(() => {
    const { stopPolling } = useClipperJob();
    stopPolling();
  });

  it('hydrates custom styles from session and resets omitted keys to defaults', async () => {
    const font = useState<string>('font');
    const fontSize = useState<number>('fontSize');

    font.value = 'Impact';
    fontSize.value = 150;

    mockSessionResponse = {
      style_settings: {
        font: 'Arial',
        fontSize: 120
      }
    };

    const { loadReadyClipIntoEditor, jobStatus, isMediaLoading } =
      useClipperJob();
    await loadReadyClipIntoEditor('folder', '10_20_clip');

    const jobId = useState<string | null>('jobId');
    expect(jobId.value).toBe('job-123');
    expect(jobStatus.value).toBe('ready');
    expect(isMediaLoading.value).toBe(false);
    expect(font.value).toBe('Arial');
    expect(fontSize.value).toBe(120);
  });

  it('preserves queued status when load-ready-clip returns status === queued', async () => {
    vi.useFakeTimers();
    mockLoadReadyStatus = 'queued';
    const { loadReadyClipIntoEditor, jobStatus, stopPolling } = useClipperJob();

    await loadReadyClipIntoEditor('folder', '10_20_clip');

    expect(jobStatus.value).toBe('queued');
    stopPolling();
    vi.useRealTimers();
  });

  it('falls back to hardcoded defaults when session.style_settings is empty', async () => {
    const font = useState<string>('font');
    const fontSize = useState<number>('fontSize');

    font.value = 'Impact';
    fontSize.value = 150;

    const { loadReadyClipIntoEditor } = useClipperJob();
    await loadReadyClipIntoEditor('folder', '10_20_clip');

    expect(font.value).toBe('Montserrat');
    expect(fontSize.value).toBe(50);
  });

  it('loads timeline via GET /api/clip-session when polling returns ready job', async () => {
    vi.useFakeTimers();
    const { startPolling, stopPolling, jobId } = useClipperJob();

    jobId.value = 'job-123';
    mockTimelineTracks.value = [
      { id: 'video', name: 'Main Video', type: 'video', items: [] }
    ];

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation(url => {
        const urlStr = String(url);
        if (urlStr.includes('/api/job/job-123')) {
          return Promise.resolve({
            status: 'ready',
            clip: {
              asset_url: '/assets/clips/folder/clip-1/video.mp4',
              duration: 10,
              transcript: []
            }
          });
        }
        if (urlStr.includes('/api/clip-session/folder/clip-1')) {
          return Promise.resolve({
            status: 'ok',
            session: {
              folder_name: 'folder',
              clip_id: 'clip-1',
              timeline: [
                {
                  id: 'video',
                  name: 'Main Video',
                  type: 'video',
                  items: [{ id: 'mock-item-from-session' }]
                }
              ],
              style_settings: {},
              transcript: [],
              crop_map: []
            }
          });
        }
        return Promise.resolve({});
      })
    );

    startPolling();

    await vi.advanceTimersByTimeAsync(2000);

    const videoTrack = mockTimelineTracks.value.find(
      t => t.type === 'video' || t.id === 'video'
    );
    expect(videoTrack?.items.length).toBe(1);
    expect(videoTrack?.items[0]?.id).toBe('mock-item-from-session');

    stopPolling();
    vi.useRealTimers();
  });

  it('populates main-video on the video track rather than timelineTracks[0] when Text Tracks precede Main Video', async () => {
    mockTimelineTracks.value = [
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ];

    mockSessionResponse = {
      timeline: [
        { id: 'text-2', name: 'Text 2', type: 'text', items: [] },
        { id: 'text', name: 'Text 1', type: 'text', items: [] },
        { id: 'video', name: 'Main Video', type: 'video', items: [] },
        { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
      ]
    };

    const { loadReadyClipIntoEditor } = useClipperJob();
    await loadReadyClipIntoEditor('folder', 'clip-nle');

    expect(mockTimelineTracks.value[0]?.id).toBe('text-2');
    expect(mockTimelineTracks.value[0]?.items).toHaveLength(0);
    const videoTrack = mockTimelineTracks.value.find(t => t.type === 'video');
    expect(videoTrack?.items).toHaveLength(1);
    expect(videoTrack?.items[0]?.id).toBe('main-video');
  });

  it('normalizes empty timelineTracks array into default tracks and populates main-video', () => {
    mockTimelineTracks.value = [];
    const { applyHydratedClipBundle } = useClipperJob();

    applyHydratedClipBundle({
      folderName: 'test-folder',
      clipId: 'test-clip',
      transcript: [],
      styleSettings: {},
      cropMap: [],
      thumbnailConfig: null,
      timelineTracks: [],
      videoDuration: 18
    });

    expect(mockTimelineTracks.value.map(t => t.id)).toEqual([
      'text',
      'image',
      'video',
      'audio'
    ]);
    const videoTrack = mockTimelineTracks.value.find(t => t.type === 'video');
    expect(videoTrack?.items).toHaveLength(1);
    expect(videoTrack?.items[0]?.duration).toBe(18);
  });

  it('locks saving during loadReadyClipIntoEditor and unlocks on nextTick without prematurely unlocking newer loads', async () => {
    let wasLockedDuringFetch = false;
    const resolvers = new Map<string, (val: unknown) => void>();

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, opts) => {
        const urlStr = String(url);
        if (urlStr.includes('/api/load-ready-clip')) {
          wasLockedDuringFetch = mockIsSavingLocked.value;
          const targetId = String(
            (opts?.body as { clip_id?: string })?.clip_id || 'default'
          );
          return new Promise(resolve => {
            resolvers.set(targetId, resolve);
          });
        }
        return Promise.resolve({});
      })
    );

    const { loadReadyClipIntoEditor } = useClipperJob();

    const loadPromise = loadReadyClipIntoEditor('folder', '10_20_clip');
    expect(wasLockedDuringFetch).toBe(true);
    expect(mockIsSavingLocked.value).toBe(true);

    resolvers.get('10_20_clip')?.({
      job_id: 'job-123',
      status: 'ready',
      clip: {
        asset_url: '/assets/clips/folder/10_20_clip/video.mp4',
        duration: 10
      }
    });
    await loadPromise;

    await nextTick();
    expect(mockIsSavingLocked.value).toBe(false);

    // Stale aborted loadReadyClipIntoEditor must NOT prematurely unlock a newer load
    const staleLoad = loadReadyClipIntoEditor('folder', 'clip_old');
    const newerLoad = loadReadyClipIntoEditor('folder', 'clip_new');
    expect(mockIsSavingLocked.value).toBe(true);

    resolvers.get('clip_old')?.({
      job_id: 'job-old',
      status: 'ready',
      clip: {
        asset_url: '/assets/clips/folder/clip_old/video.mp4',
        duration: 10
      }
    });
    await staleLoad;
    await nextTick();
    expect(mockIsSavingLocked.value).toBe(true);

    resolvers.get('clip_new')?.({
      job_id: 'job-new',
      status: 'ready',
      clip: {
        asset_url: '/assets/clips/folder/clip_new/video.mp4',
        duration: 12
      }
    });
    await newerLoad;
    await nextTick();
    expect(mockIsSavingLocked.value).toBe(false);

    // Even if staleLoad resolves its fetch before newerLoad starts (queuing nextTick),
    // newerLoad starting before nextTick flushes must keep isSavingLocked true.
    const staleQueued = loadReadyClipIntoEditor('folder', 'clip_q1');
    resolvers.get('clip_q1')?.({
      job_id: 'job-q1',
      status: 'ready',
      clip: {
        asset_url: '/assets/clips/folder/clip_q1/video.mp4',
        duration: 10
      }
    });
    await staleQueued;
    const supersedingLoad = loadReadyClipIntoEditor('folder', 'clip_q2');
    await nextTick();
    expect(mockIsSavingLocked.value).toBe(true);

    resolvers.get('clip_q2')?.({
      job_id: 'job-q2',
      status: 'ready',
      clip: {
        asset_url: '/assets/clips/folder/clip_q2/video.mp4',
        duration: 14
      }
    });
    await supersedingLoad;
    await nextTick();
    expect(mockIsSavingLocked.value).toBe(false);
  });

  it('transitions jobStatus to error and stops polling if an unexpected exception occurs during polling tick', async () => {
    vi.useFakeTimers();
    const { startPolling, stopPolling, isPolling, jobId, jobStatus, jobError } =
      useClipperJob();

    jobId.value = 'job-123';
    jobStatus.value = 'cutting';
    jobError.value = null;

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation(() => {
        throw new Error('Network failure or JSON parse error');
      })
    );

    startPolling('extracting_clip');

    // Default maxConsecutiveErrors is 3 (t=0, t=2000ms, t=4000ms)
    await vi.advanceTimersByTimeAsync(4000);

    expect(jobStatus.value).toBe('error');
    expect(jobError.value).toBe('Network failure or JSON parse error');
    expect(isPolling()).toBe(false);

    stopPolling();
    vi.useRealTimers();
  });

  it('tracks hydratedSession on ready load and clears it on queued or new analysis', async () => {
    const {
      loadReadyClipIntoEditor,
      applyHydratedClipBundle,
      clearHydratedSession,
      hydratedSession,
      jobId,
      jobStatus,
      stopPolling
    } = useClipperJob();

    await loadReadyClipIntoEditor('folder', '10_20_clip');
    expect(hydratedSession.value).toEqual({
      folderName: 'folder',
      clipId: '10_20_clip',
      jobId: 'job-123'
    });

    clearHydratedSession();
    expect(hydratedSession.value).toBeNull();

    jobId.value = 'job-queued';
    jobStatus.value = 'queued';
    applyHydratedClipBundle({
      folderName: 'folder-q',
      clipId: '30_40_clip',
      status: 'queued',
      transcript: [],
      styleSettings: {},
      cropMap: [],
      timelineTracks: [],
      thumbnailConfig: null,
      assetUrl: '/assets/clips/folder-q/30_40_clip/video.mp4'
    });
    expect(hydratedSession.value).toBeNull();
    stopPolling();
  });

  it('loads crop_map from session into cropMap state when available on clip load', async () => {
    const cropMap = useState<CropMapPoint[]>('cropMap');
    const cropMode = useState<string>('cropMode');
    cropMap.value = [];
    cropMode.value = 'manual';

    const mockCropMap = [
      { time: 0, x: 500 },
      { time: 2.5, x: 750 }
    ];

    mockSessionResponse = {
      crop_map: mockCropMap
    };

    const { loadReadyClipIntoEditor } = useClipperJob();
    await loadReadyClipIntoEditor('folder', '10_20_clip');

    expect(cropMap.value).toEqual(mockCropMap);
    expect(cropMode.value).toBe('face_tracking');
  });

  it('ignores polluted cropMap inside session.style_settings and hydrates cropPercentXTop/Bottom', async () => {
    const cropMap = useState<CropMapPoint[]>('cropMap');
    const cropPercentXTop = useState<number>('cropPercentXTop', () => 50);
    const cropPercentXBottom = useState<number>('cropPercentXBottom', () => 50);
    cropMap.value = [];

    const canonicalCropMap = [{ time: 0, x: 640 }];
    mockSessionResponse = {
      style_settings: {
        font: 'Outfit',
        cropPercentXTop: 35,
        cropPercentXBottom: 70,
        cropMap: [{ time: 99, x: 123 }]
      } as any,
      crop_map: canonicalCropMap
    };

    const { loadReadyClipIntoEditor } = useClipperJob();
    await loadReadyClipIntoEditor('folder', '10_20_clip');

    expect(cropMap.value).toEqual(canonicalCropMap);
    expect(cropPercentXTop.value).toBe(35);
    expect(cropPercentXBottom.value).toBe(70);
  });

  it('stores cropMap as markRaw while keeping reference replacement reactive', async () => {
    const cropMap = useState<CropMapPoint[]>('cropMap');
    const onReplace = vi.fn();
    const stop = watch(cropMap, val => onReplace(val));

    const { applyHydratedClipBundle } = useClipperJob();
    const bundleMap: CropMapPoint[] = [
      { time: 0, x: 500, mode: 'single' },
      { time: 2, x: 960, mode: 'split', top_x: 350, bottom_x: 1350 }
    ];

    applyHydratedClipBundle({
      folderName: 'folder-raw',
      clipId: '0_10_clip',
      status: 'ready',
      transcript: [],
      styleSettings: {},
      cropMap: bundleMap,
      timelineTracks: [],
      thumbnailConfig: null,
      assetUrl: '/assets/clips/folder-raw/0_10_clip/video.mp4'
    });
    await nextTick();

    expect(isReactive(cropMap.value)).toBe(false);
    expect(toRaw(cropMap.value)).toBe(bundleMap);
    expect(isReactive(cropMap.value[0])).toBe(false);
    expect(onReplace).toHaveBeenCalledTimes(1);
    stop();
  });

  it('populates videoUrl during analyzeCached even when activeHook is populated', async () => {
    const videoUrl = useState<string | null>('videoUrl', () => null);
    const activeHook = useState<any>('activeHook', () => null);
    const clipId = useState<string>('clipId', () => '');
    videoUrl.value = null;
    activeHook.value = { theme: 'Existing Active Hook', start: 0, end: 10 };
    clipId.value = '';

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation(url => {
        const urlStr = String(url);
        if (urlStr.includes('/api/analyze-cached/cached-123')) {
          return Promise.resolve({
            job_id: 'job-cached-123',
            status: 'ready',
            video: {
              video_id: 'cached-123',
              title: 'Sample Video',
              duration: 120,
              fps: 30,
              has_heatmap: false,
              has_local_video: true,
              asset_url: '/assets/sources/sample_folder/full.mp4',
              folder_name: 'sample_folder'
            },
            hooks: [{ theme: 'First Hook', start: 5, end: 25, duration: 20 }]
          });
        }
        return Promise.resolve({});
      })
    );

    const { analyzeCached, videoId, hasLocalVideo } = useClipperJob();
    await analyzeCached('cached-123');

    expect(videoId.value).toBe('cached-123');
    expect(hasLocalVideo.value).toBe(true);
    expect(videoUrl.value).toBe(
      `${resolveApiBase()}/assets/sources/sample_folder/full.mp4`
    );
  });

  it('calls loadReadyClip using dynamic resolveApiBase instead of hardcoded 8000', async () => {
    Object.defineProperty(window, 'location', {
      writable: true,
      value: {
        port: '8765',
        origin: 'http://localhost:8765'
      }
    });

    const job = useClipperJob();
    await job.loadReadyClipIntoEditor('test_folder', 'clip_1');

    const fetchMock = (globalThis as any).$fetch;
    const calls = fetchMock.mock.calls;
    const readyClipCall = calls.find((c: any) =>
      String(c[0]).includes('/api/load-ready-clip')
    );
    expect(readyClipCall).toBeDefined();
    expect(readyClipCall[0]).toBe('http://localhost:8765/api/load-ready-clip');
  });

  it('captures exact URL in lastAnalysisRequest and retries that URL even if input changes', async () => {
    const youtubeUrl = useState<string>('youtubeUrl', () => '');
    const lastReq = useState<LastAnalysisRequest | null>(
      'lastAnalysisRequest',
      () => null
    );
    youtubeUrl.value = 'https://youtube.com/watch?v=first123456';
    lastReq.value = null;

    const analyzeCalls: Array<{ url: string; body: any }> = [];
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, options) => {
        const urlStr = String(url);
        if (urlStr.includes('/api/analyze-url')) {
          analyzeCalls.push({ url: urlStr, body: options?.body });
          return Promise.resolve({ job_id: 'job-retry-url', status: 'queued' });
        }
        return Promise.resolve({});
      })
    );

    const { analyzeUrl, retryLastAnalysis, canRetryLastAnalysis, stopPolling } =
      useClipperJob();

    await analyzeUrl(true);
    expect(canRetryLastAnalysis.value).toBe(true);
    expect(analyzeCalls).toHaveLength(1);
    expect(analyzeCalls[0]?.body.url).toBe(
      'https://youtube.com/watch?v=first123456'
    );
    expect(analyzeCalls[0]?.url).toContain('force=true');

    // User clears or edits the URL bar after the error
    youtubeUrl.value = '';
    await retryLastAnalysis();

    expect(analyzeCalls).toHaveLength(2);
    expect(analyzeCalls[1]?.body.url).toBe(
      'https://youtube.com/watch?v=first123456'
    );
    expect(analyzeCalls[1]?.url).toContain('force=true');
    stopPolling();
  });

  it('setJobError and clearJobError prevent stale errorDetail and reset error status', () => {
    const {
      jobStatus,
      jobError,
      jobErrorDetail,
      lastAnalysisRequest,
      canRetryLastAnalysis,
      setJobError,
      clearJobError
    } = useClipperJob();

    const detail: PipelineErrorDetail = {
      origin: 'provider',
      code: 'high_demand',
      title: 'Gemini is experiencing high demand',
      message: 'Service busy',
      hint: 'Retry',
      retryable: true
    };

    lastAnalysisRequest.value = {
      type: 'url',
      url: 'https://youtube.com/watch?v=retry999999',
      force: false
    };
    jobStatus.value = 'error';
    setJobError('Service busy', detail);
    expect(jobError.value).toBe('Service busy');
    expect(jobErrorDetail.value).toEqual(detail);
    expect(canRetryLastAnalysis.value).toBe(true);

    setJobError('Delete failed', null, { clearRetryTarget: true });
    expect(jobError.value).toBe('Delete failed');
    expect(jobErrorDetail.value).toBeNull();
    expect(canRetryLastAnalysis.value).toBe(false);

    clearJobError();
    expect(jobError.value).toBeNull();
    expect(jobErrorDetail.value).toBeNull();
    expect(jobStatus.value).toBe('idle');
  });

  it('does not set jobStatus to queued before /api/load-ready-clip resolves when loading a ready clip', async () => {
    let resolveLoad!: (value: unknown) => void;
    let rejectLoad!: (reason?: unknown) => void;
    let mode: 'deferred' | 'reject' = 'deferred';

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url: string) => {
        if (String(url).includes('/api/load-ready-clip')) {
          if (mode === 'reject') {
            return Promise.reject(new Error('Load failed'));
          }
          return new Promise((res, rej) => {
            resolveLoad = res;
            rejectLoad = rej;
          });
        }
        return Promise.resolve({});
      })
    );

    const { loadReadyClipIntoEditor, jobStatus, isMediaLoading, stopPolling } =
      useClipperJob();

    // 1. Starting from ready: stays 'ready' (not 'queued') while fetch is in flight
    jobStatus.value = 'ready';
    const readyPromise = loadReadyClipIntoEditor('folder', '10_20_clip');
    expect(jobStatus.value).toBe('ready');
    expect(jobStatus.value).not.toBe('queued');

    resolveLoad({
      job_id: 'job-ready',
      status: 'ready',
      clip: {
        asset_url: '/assets/clips/folder/10_20_clip/video.mp4',
        duration: 10
      },
      session: {
        folder_name: 'folder',
        clip_id: '10_20_clip',
        transcript: [],
        style_settings: {},
        timeline: [],
        history: { undo_stack: [], redo_stack: [] },
        cover_config: { enabled: false },
        crop_map: []
      }
    });
    await readyPromise;
    expect(jobStatus.value).toBe('ready');
    expect(isMediaLoading.value).toBe(false);

    // 2. Starting from error: resets to 'idle' (not 'queued') while fetch is in flight
    jobStatus.value = 'error';
    const errorRecoveryPromise = loadReadyClipIntoEditor(
      'folder',
      '10_20_clip'
    );
    expect(jobStatus.value).toBe('idle');
    expect(jobStatus.value).not.toBe('queued');

    rejectLoad(new Error('Disk unavailable'));
    await errorRecoveryPromise;
    expect(jobStatus.value).toBe('error');
    expect(isMediaLoading.value).toBe(false);

    // 3. Rejection directly sets error and clears isMediaLoading
    mode = 'reject';
    await loadReadyClipIntoEditor('folder', '10_20_clip');
    expect(jobStatus.value).toBe('error');
    expect(isMediaLoading.value).toBe(false);

    stopPolling();
  });

  it('performs an atomic state swap and tracks isSwitchingClip on in-editor Ready Clip switch without blanking media or timeline', async () => {
    let resolveLoad!: (value: unknown) => void;
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation(url => {
        if (String(url).includes('/api/load-ready-clip')) {
          return new Promise(res => {
            resolveLoad = res;
          });
        }
        return Promise.resolve({});
      })
    );

    const videoUrl = useState<string | null>('videoUrl', () => null);
    const clipId = useState<string | null>('clipId', () => null);
    const folderName = useState<string | null>('folderName', () => null);
    const jobStatus = useState<string>('jobStatus', () => 'idle');
    const isNavigatingToEditor = useState<boolean>(
      'isNavigatingToEditor',
      () => false
    );
    const isPlaying = useState<boolean>('isPlaying', () => false);
    const fullTranscript = useState<
      Array<{ text: string; start: number; duration: number }>
    >('fullTranscript', () => []);
    const cropMap = useState<CropMapPoint[]>('cropMap', () => []);

    folderName.value = 'folder';
    clipId.value = '8_25_Hook_A';
    videoUrl.value = '/assets/clips/folder/8_25_Hook_A/video.mp4';
    jobStatus.value = 'ready';
    isNavigatingToEditor.value = false;
    isPlaying.value = true;
    fullTranscript.value = [{ text: 'Outgoing word', start: 0, duration: 1 }];
    cropMap.value = [{ time: 0, x: 320 }];
    mockTimelineTracks.value = [
      {
        id: 'video',
        name: 'Main Video',
        type: 'video',
        items: [
          {
            id: 'main-video',
            name: 'Main Video',
            start: 0,
            mediaStart: 0,
            duration: 17
          }
        ]
      }
    ];

    const job = useClipperJob();
    const startGen = job.clipSwitchGeneration.value;

    const switchPromise = job.loadReadyClipIntoEditor('folder', '28_45_Hook_B');

    expect(isPlaying.value).toBe(false);
    expect(job.isSwitchingClip.value).toBe(true);
    expect(job.clipSwitchGeneration.value).toBe(startGen + 1);
    expect(videoUrl.value).toBe('/assets/clips/folder/8_25_Hook_A/video.mp4');
    expect(clipId.value).toBe('8_25_Hook_A');
    expect(fullTranscript.value).toHaveLength(1);
    expect(cropMap.value).toHaveLength(1);
    expect(mockTimelineTracks.value[0]?.items).toHaveLength(1);

    resolveLoad({
      job_id: 'job-b',
      status: 'ready',
      clip: {
        asset_url: '/assets/clips/folder/28_45_Hook_B/video.mp4',
        duration: 17
      },
      session: {
        folder_name: 'folder',
        clip_id: '28_45_Hook_B',
        transcript: [],
        style_settings: {},
        timeline: [],
        history: { undo_stack: [], redo_stack: [] },
        cover_config: { enabled: false },
        crop_map: [],
        asset_url: '/assets/clips/folder/28_45_Hook_B/video.mp4'
      }
    });

    await switchPromise;

    expect(job.isSwitchingClip.value).toBe(false);
    expect(clipId.value).toBe('28_45_Hook_B');
    expect(videoUrl.value).toBe(
      `${resolveApiBase()}/assets/clips/folder/28_45_Hook_B/video.mp4`
    );
    expect(fullTranscript.value).toEqual([]);
    expect(cropMap.value).toEqual([]);
    const hydratedVideoTrack = mockTimelineTracks.value.find(
      t => t.type === 'video'
    );
    expect(hydratedVideoTrack?.items).toHaveLength(1);
    expect(hydratedVideoTrack?.items[0]?.duration).toBe(17);
  });

  it('does not trigger Clip Switch Transition on cold load or Home navigation', async () => {
    let resolveLoad!: (value: unknown) => void;
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation(url => {
        if (String(url).includes('/api/load-ready-clip')) {
          return new Promise(res => {
            resolveLoad = res;
          });
        }
        return Promise.resolve({});
      })
    );

    const job = useClipperJob();
    const isNavigatingToEditor = useState<boolean>('isNavigatingToEditor');
    const videoUrl = useState<string | null>('videoUrl');
    const clipId = useState<string | null>('clipId');
    const jobStatus = useState<string>('jobStatus');

    const startGen = job.clipSwitchGeneration.value;

    // 1. Cold load (no prior videoUrl)
    const coldPromise = job.loadReadyClipIntoEditor('folder', '10_20_clip');
    expect(job.isSwitchingClip.value).toBe(false);
    expect(job.clipSwitchGeneration.value).toBe(startGen);
    expect(clipId.value).toBe('10_20_clip');
    expect(videoUrl.value).toBeNull();

    resolveLoad({
      job_id: 'job-cold',
      status: 'ready',
      clip: {
        asset_url: '/assets/clips/folder/10_20_clip/video.mp4',
        duration: 10
      },
      session: {
        folder_name: 'folder',
        clip_id: '10_20_clip',
        transcript: [],
        style_settings: {},
        timeline: [],
        history: { undo_stack: [], redo_stack: [] },
        cover_config: { enabled: false },
        crop_map: []
      }
    });
    await coldPromise;

    // 2. Navigating from Home (isNavigatingToEditor = true)
    isNavigatingToEditor.value = true;
    jobStatus.value = 'ready';
    const homePromise = job.loadReadyClipIntoEditor('folder', '28_45_Hook_B');
    expect(job.isSwitchingClip.value).toBe(false);
    expect(job.clipSwitchGeneration.value).toBe(startGen);
    expect(videoUrl.value).toBeNull();

    resolveLoad({
      job_id: 'job-home',
      status: 'ready',
      clip: {
        asset_url: '/assets/clips/folder/28_45_Hook_B/video.mp4',
        duration: 17
      },
      session: {
        folder_name: 'folder',
        clip_id: '28_45_Hook_B',
        transcript: [],
        style_settings: {},
        timeline: [],
        history: { undo_stack: [], redo_stack: [] },
        cover_config: { enabled: false },
        crop_map: []
      }
    });
    await homePromise;
    expect(job.isSwitchingClip.value).toBe(false);
  });

  it('supersedes stale switches cleanly on rapid switching, clears isSwitchingClip on escalation/error, and cancels on extractClip', async () => {
    const resolvers = new Map<string, (value: unknown) => void>();
    const rejecters = new Map<string, (err: unknown) => void>();

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url, opts) => {
        if (String(url).includes('/api/load-ready-clip')) {
          const targetId = String(
            (opts?.body as { clip_id?: string })?.clip_id
          );
          return new Promise((res, rej) => {
            resolvers.set(targetId, res);
            rejecters.set(targetId, rej);
          });
        }
        if (String(url).includes('/api/extract-clip')) {
          return Promise.resolve({ job_id: 'job-extract', status: 'cutting' });
        }
        return Promise.resolve({});
      })
    );

    const videoUrl = useState<string | null>('videoUrl');
    const clipId = useState<string | null>('clipId');
    const folderName = useState<string | null>('folderName');
    const jobStatus = useState<string>('jobStatus');
    const jobId = useState<string | null>('jobId');

    folderName.value = 'folder';
    clipId.value = '8_25_Hook_A';
    videoUrl.value = '/assets/clips/folder/8_25_Hook_A/video.mp4';
    jobStatus.value = 'ready';
    jobId.value = 'job-a';

    const job = useClipperJob();
    const startGen = job.clipSwitchGeneration.value;

    // 1. Rapid B -> C: C resolves first, then stale B resolves and must be ignored
    const switchB = job.loadReadyClipIntoEditor('folder', '28_45_Hook_B');
    expect(job.isSwitchingClip.value).toBe(true);
    expect(job.clipSwitchGeneration.value).toBe(startGen + 1);

    const switchC = job.loadReadyClipIntoEditor('folder', '58_80_Hook_C');
    expect(job.isSwitchingClip.value).toBe(true);
    expect(job.clipSwitchGeneration.value).toBe(startGen + 2);

    resolvers.get('58_80_Hook_C')?.({
      job_id: 'job-c',
      status: 'ready',
      clip: {
        asset_url: '/assets/clips/folder/58_80_Hook_C/video.mp4',
        duration: 20
      },
      session: {
        folder_name: 'folder',
        clip_id: '58_80_Hook_C',
        transcript: [],
        style_settings: {},
        timeline: [],
        history: { undo_stack: [], redo_stack: [] },
        cover_config: { enabled: false },
        crop_map: [],
        asset_url: '/assets/clips/folder/58_80_Hook_C/video.mp4'
      }
    });
    await switchC;

    expect(clipId.value).toBe('58_80_Hook_C');
    expect(job.isSwitchingClip.value).toBe(false);

    resolvers.get('28_45_Hook_B')?.({
      job_id: 'job-b-stale',
      status: 'ready',
      clip: {
        asset_url: '/assets/clips/folder/28_45_Hook_B/video.mp4',
        duration: 17
      },
      session: {
        folder_name: 'folder',
        clip_id: '28_45_Hook_B',
        transcript: [],
        style_settings: {},
        timeline: [],
        history: { undo_stack: [], redo_stack: [] },
        cover_config: { enabled: false },
        crop_map: [],
        asset_url: '/assets/clips/folder/28_45_Hook_B/video.mp4'
      }
    });
    await switchB;
    expect(clipId.value).toBe('58_80_Hook_C');

    // 2. Escalation to transcribing clears isSwitchingClip immediately
    vi.useFakeTimers();
    const escalateSwitch = job.loadReadyClipIntoEditor(
      'folder',
      '28_45_Hook_B'
    );
    expect(job.isSwitchingClip.value).toBe(true);
    resolvers.get('28_45_Hook_B')?.({
      job_id: 'job-transcribing',
      status: 'transcribing',
      clip: {
        asset_url: '/assets/clips/folder/28_45_Hook_B/video.mp4',
        duration: 17
      },
      session: {
        folder_name: 'folder',
        clip_id: '28_45_Hook_B',
        transcript: [],
        style_settings: {},
        timeline: [],
        history: { undo_stack: [], redo_stack: [] },
        cover_config: { enabled: false },
        crop_map: []
      }
    });
    await escalateSwitch;
    expect(jobStatus.value).toBe('transcribing');
    expect(job.isSwitchingClip.value).toBe(false);
    job.stopPolling();
    vi.useRealTimers();

    // 3. Rejection clears isSwitchingClip immediately
    jobStatus.value = 'ready';
    const failSwitch = job.loadReadyClipIntoEditor('folder', '8_25_Hook_A');
    expect(job.isSwitchingClip.value).toBe(true);
    rejecters.get('8_25_Hook_A')?.(new Error('Network fail'));
    await failSwitch;
    expect(jobStatus.value).toBe('error');
    expect(job.isSwitchingClip.value).toBe(false);

    // 4. Starting extractClip clears pending isSwitchingClip and discards late ready-clip response
    jobStatus.value = 'ready';
    videoUrl.value = '/assets/clips/folder/58_80_Hook_C/video.mp4';
    clipId.value = '58_80_Hook_C';
    const abortedSwitch = job.loadReadyClipIntoEditor('folder', '8_25_Hook_A');
    expect(job.isSwitchingClip.value).toBe(true);
    await job.extractClip({ start: 90, end: 110, theme: 'Hook D' });
    expect(job.isSwitchingClip.value).toBe(false);

    resolvers.get('8_25_Hook_A')?.({
      job_id: 'job-a-late',
      status: 'ready',
      clip: {
        asset_url: '/assets/clips/folder/8_25_Hook_A/video.mp4',
        duration: 15
      },
      session: {
        folder_name: 'folder',
        clip_id: '8_25_Hook_A',
        transcript: [],
        style_settings: {},
        timeline: [],
        history: { undo_stack: [], redo_stack: [] },
        cover_config: { enabled: false },
        crop_map: [],
        asset_url: '/assets/clips/folder/8_25_Hook_A/video.mp4'
      }
    });
    await abortedSwitch;
    expect(clipId.value).toBeNull();

    // 5. cancelClipSwitch(true) invalidates pending switch and releases saving lock
    jobStatus.value = 'ready';
    videoUrl.value = '/assets/clips/folder/58_80_Hook_C/video.mp4';
    clipId.value = '58_80_Hook_C';
    const cancelledSwitch = job.loadReadyClipIntoEditor(
      'folder',
      '8_25_Hook_A'
    );
    expect(job.isSwitchingClip.value).toBe(true);
    expect(mockIsSavingLocked.value).toBe(true);

    job.cancelClipSwitch(true);
    expect(job.isSwitchingClip.value).toBe(false);
    expect(mockIsSavingLocked.value).toBe(false);

    resolvers.get('8_25_Hook_A')?.({
      job_id: 'job-a-cancelled',
      status: 'ready',
      clip: {
        asset_url: '/assets/clips/folder/8_25_Hook_A/video.mp4',
        duration: 15
      },
      session: {
        folder_name: 'folder',
        clip_id: '8_25_Hook_A',
        transcript: [],
        style_settings: {},
        timeline: [],
        history: { undo_stack: [], redo_stack: [] },
        cover_config: { enabled: false },
        crop_map: [],
        asset_url: '/assets/clips/folder/8_25_Hook_A/video.mp4'
      }
    });
    await cancelledSwitch;
    expect(clipId.value).toBe('58_80_Hook_C');
    job.stopPolling();
  });

  it('extractClip resets multi-track timelineTracks to default empty tracks and clears cropMap and transcript', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({ job_id: 'job-extract', status: 'cutting' })
    );

    const job = useClipperJob();
    const jobId = useState<string | null>('jobId');
    const cropMap = useState<CropMapPoint[]>('cropMap');
    const fullTranscript = useState<unknown[]>('fullTranscript');

    jobId.value = 'job-1';
    cropMap.value = [{ time: 0, x: 50 }];
    fullTranscript.value = [{ text: 'Previous', start: 0, duration: 2 }];
    mockTimelineTracks.value = [
      {
        id: 'text-2',
        name: 'Text 2',
        type: 'text',
        items: [{ id: 't2', start: 1, duration: 2, content: 'Extra' }]
      },
      {
        id: 'text',
        name: 'Text 1',
        type: 'text',
        items: [{ id: 't1', start: 0, duration: 3, content: 'Main' }]
      },
      {
        id: 'image-2',
        name: 'Image 2',
        type: 'image',
        items: [{ id: 'img2', start: 0, duration: 2, name: 'Img 2' }]
      },
      {
        id: 'image',
        name: 'Image 1',
        type: 'image',
        items: [{ id: 'img1', start: 0, duration: 2, name: 'Img 1' }]
      },
      {
        id: 'video',
        name: 'Main Video',
        type: 'video',
        items: [{ id: 'main-video', start: 0, mediaStart: 0, duration: 15 }]
      },
      {
        id: 'audio',
        name: 'Audio 1',
        type: 'audio',
        items: [{ id: 'a1', start: 0, duration: 5, name: 'BGM' }]
      },
      {
        id: 'audio-2',
        name: 'Audio 2',
        type: 'audio',
        items: [{ id: 'a2', start: 1, duration: 2, name: 'SFX' }]
      }
    ];

    await job.extractClip({ start: 20, end: 40, theme: 'Unrendered Hook' });

    expect(cropMap.value).toEqual([]);
    expect(fullTranscript.value).toEqual([]);
    expect(mockTimelineTracks.value).toEqual([
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      { id: 'image', name: 'Image 1', type: 'image', items: [] },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ]);

    job.stopPolling();
  });

  it('loadReadyClipIntoEditor immediately clears all non-video and extra tracks on cold/Home load and keeps them cleared if fetch rejects', async () => {
    let rejectLoad!: (err: unknown) => void;
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation(url => {
        if (String(url).includes('/api/load-ready-clip')) {
          return new Promise((_, rej) => {
            rejectLoad = rej;
          });
        }
        return Promise.resolve({});
      })
    );

    const job = useClipperJob();
    const isNavigatingToEditor = useState<boolean>('isNavigatingToEditor');
    isNavigatingToEditor.value = true;

    mockTimelineTracks.value = [
      {
        id: 'text-2',
        name: 'Text 2',
        type: 'text',
        items: [{ id: 't2', start: 0, duration: 2, content: 'Stale' }]
      },
      {
        id: 'text',
        name: 'Text 1',
        type: 'text',
        items: [{ id: 't1', start: 0, duration: 2, content: 'Stale' }]
      },
      {
        id: 'image',
        name: 'Image 1',
        type: 'image',
        items: [{ id: 'img1', start: 0, duration: 2, name: 'Img' }]
      },
      {
        id: 'video',
        name: 'Main Video',
        type: 'video',
        items: [{ id: 'main-video', start: 0, mediaStart: 0, duration: 15 }]
      },
      {
        id: 'audio',
        name: 'Audio 1',
        type: 'audio',
        items: [{ id: 'a1', start: 0, duration: 4, name: 'BGM' }]
      }
    ];

    const pendingLoad = job.loadReadyClipIntoEditor('folder', 'new_clip');

    expect(mockTimelineTracks.value).toEqual([
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      { id: 'image', name: 'Image 1', type: 'image', items: [] },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ]);

    rejectLoad(new Error('Load failed'));
    await pendingLoad;

    expect(mockTimelineTracks.value).toEqual([
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      { id: 'image', name: 'Image 1', type: 'image', items: [] },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ]);

    job.stopPolling();
  });

  it('analyzeCached resets all non-video and extra tracks to default empty tracks and clears cropMap', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({
        job_id: 'job-cached-reset',
        status: 'ready',
        video: {
          video_id: 'vid-reset',
          title: 'Source Video',
          duration: 90,
          fps: 30,
          has_local_video: true,
          asset_url: '/assets/sources/folder/full.mp4',
          folder_name: 'folder'
        },
        hooks: []
      })
    );

    const cropMap = useState<CropMapPoint[]>('cropMap');
    cropMap.value = [{ time: 0, x: 40 }];
    mockTimelineTracks.value = [
      {
        id: 'text',
        name: 'Text 1',
        type: 'text',
        items: [{ id: 't1', start: 0, duration: 2, content: 'Old text' }]
      },
      {
        id: 'image',
        name: 'Image 1',
        type: 'image',
        items: [{ id: 'img1', start: 0, duration: 2, name: 'Old image' }]
      },
      {
        id: 'video',
        name: 'Main Video',
        type: 'video',
        items: [{ id: 'main-video', start: 0, mediaStart: 0, duration: 15 }]
      },
      {
        id: 'audio-2',
        name: 'Audio 2',
        type: 'audio',
        items: [{ id: 'a2', start: 0, duration: 2, name: 'Old audio' }]
      }
    ];

    const job = useClipperJob();
    await job.analyzeCached('vid-reset');

    expect(cropMap.value).toEqual([]);
    expect(mockTimelineTracks.value).toEqual([
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      { id: 'image', name: 'Image 1', type: 'image', items: [] },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ]);

    job.stopPolling();
  });

  it('refreshJobStatus updates videoId, hasLocalVideo, downloadPercent, and jobStatus from /api/job/{id}', async () => {
    const job = useClipperJob();
    job.jobId.value = 'job-sync-1';
    job.jobStatus.value = 'extracting_previews';
    job.hasLocalVideo.value = false;
    job.downloadPercent.value = 0;

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({
        job_id: 'job-sync-1',
        status: 'ready',
        download_percent: 100,
        folder_name: 'folder-sync',
        video: {
          video_id: 'vid-sync-1',
          title: 'Synced Video',
          duration: 120,
          fps: 30,
          has_local_video: true,
          asset_url: '/assets/sources/folder-sync/full.mp4',
          folder_name: 'folder-sync'
        }
      })
    );

    const res = await job.refreshJobStatus();

    expect(res?.status).toBe('ready');
    expect(job.jobStatus.value).toBe('ready');
    expect(job.videoId.value).toBe('vid-sync-1');
    expect(job.hasLocalVideo.value).toBe(true);
    expect(job.downloadPercent.value).toBe(100);
    job.stopPolling();
  });

  it('extractClip sets optimistic jobStatus to fetching for stream-backed videos and cutting for local videos', async () => {
    const job = useClipperJob();
    job.jobId.value = 'job-extract-mode';
    job.hasLocalVideo.value = false;

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((_url: string, opts?: any) => {
        if (String(_url).includes('/api/extract-clip')) {
          return Promise.resolve({
            status: opts?.body ? 'fetching' : 'cutting'
          });
        }
        return Promise.resolve({ status: 'fetching', download_percent: 10 });
      })
    );

    await job.extractClip({ start: 10, end: 30, duration: 20, theme: 'T1' });
    expect(job.jobStatus.value).toBe('fetching');
    job.stopPolling();

    job.hasLocalVideo.value = true;
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url: string) => {
        if (String(url).includes('/api/extract-clip')) {
          return Promise.resolve({ status: 'cutting' });
        }
        return Promise.resolve({ status: 'cutting', download_percent: 0 });
      })
    );

    await job.extractClip({ start: 10, end: 30, duration: 20, theme: 'T2' });
    expect(job.jobStatus.value).toBe('cutting');
    job.stopPolling();
  });

  it('invalidates cachedVideos prefix on analyzeUrl resolution and newly materialized folderName, without invalidating on error', async () => {
    const cache = getWorkspaceCatalogCache();
    const cachedKey = buildCachedVideosCacheKey({
      page: 1,
      limit: 6,
      sortBy: 'date',
      order: 'desc'
    });
    const events: CatalogChangeEvent[] = [];
    const unsubscribe = cache.subscribe(
      CATALOG_KEYS.cachedVideosPrefix,
      event => {
        events.push(event);
      }
    );

    const youtubeUrl = useState<string>('youtubeUrl', () => '');
    youtubeUrl.value = 'https://youtube.com/watch?v=inv12345678';

    // 1. Failing POST /api/analyze-url does NOT invalidate cachedVideos
    cache.prime(cachedKey, { videos: [], total: 0, has_more: false });
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockRejectedValueOnce(new Error('Analyze rejected'))
    );
    const job = useClipperJob();
    await job.analyzeUrl();
    expect(cache.hasFresh(cachedKey)).toBe(true);
    expect(events.filter(e => e.type === 'invalidate')).toHaveLength(0);

    // 2. Successful analyzeUrl invalidates cachedVideos immediately, and onVideoMetadata invalidates again when folderName materializes
    vi.useFakeTimers();
    try {
      let resolvePoll!: (val: unknown) => void;
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockImplementation(url => {
          const urlStr = String(url);
          if (urlStr.includes('/api/analyze-url')) {
            return Promise.resolve({
              job_id: 'job-inv-1',
              status: 'queued'
            });
          }
          if (urlStr.includes('/api/job/job-inv-1')) {
            return new Promise(resolve => {
              resolvePoll = resolve;
            });
          }
          return Promise.resolve({ saved_hooks: [] });
        })
      );

      await job.analyzeUrl();
      expect(cache.hasFresh(cachedKey)).toBe(false);
      expect(events.filter(e => e.type === 'invalidate')).toHaveLength(1);

      // Re-prime cache before polling metadata brings newly materialized folderName
      cache.prime(cachedKey, { videos: [], total: 0, has_more: false });
      resolvePoll({
        status: 'extracting_previews',
        folder_name: 'new_url_folder',
        video: {
          video_id: 'inv12345678',
          title: 'Materialized Video',
          folder_name: 'new_url_folder',
          has_local_video: false
        },
        hooks: []
      });
      await vi.advanceTimersByTimeAsync(0);
      await Promise.resolve();
      await Promise.resolve();

      expect(cache.hasFresh(cachedKey)).toBe(false);
      expect(events.filter(e => e.type === 'invalidate')).toHaveLength(2);
    } finally {
      job.stopPolling();
      unsubscribe();
      vi.useRealTimers();
    }
  });

  it('invalidates cachedVideos prefix when analysis transitions to ready, but not on instant Load Hooks or cutting', async () => {
    const cache = getWorkspaceCatalogCache();
    const cachedKey = buildCachedVideosCacheKey({
      page: 1,
      limit: 6,
      sortBy: 'analyzed',
      order: 'desc'
    });
    const events: CatalogChangeEvent[] = [];
    const unsubscribe = cache.subscribe(
      CATALOG_KEYS.cachedVideosPrefix,
      event => {
        events.push(event);
      }
    );

    vi.useFakeTimers();
    try {
      const job = useClipperJob();

      // 1. Reanalysis transition (queued -> ready) invalidates cachedVideos
      cache.prime(cachedKey, { videos: [], total: 0, has_more: false });
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockImplementation(url => {
          const urlStr = String(url);
          if (urlStr.includes('/api/analyze-cached/reana-vid')) {
            return Promise.resolve({
              job_id: 'job-reana-1',
              status: 'generating_hooks'
            });
          }
          if (urlStr.includes('/api/job/job-reana-1')) {
            return Promise.resolve({
              status: 'ready',
              folder_name: 'reana_folder',
              video: {
                video_id: 'reana-vid',
                title: 'Reanalyzed Video',
                folder_name: 'reana_folder',
                has_local_video: false
              },
              hooks: [{ start: 0, end: 30, title: 'H1' }]
            });
          }
          return Promise.resolve({ saved_hooks: [] });
        })
      );

      await job.analyzeCached('reana-vid', true);
      expect(events.filter(e => e.type === 'invalidate')).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1500);
      await Promise.resolve();
      await Promise.resolve();

      expect(job.jobStatus.value).toBe('ready');
      expect(cache.hasFresh(cachedKey)).toBe(false);
      expect(events.filter(e => e.type === 'invalidate')).toHaveLength(1);

      // 2. Instant Load Hooks cache hit (idle -> ready) does NOT invalidate cachedVideos
      job.jobStatus.value = 'idle';
      cache.prime(cachedKey, { videos: [], total: 0, has_more: false });
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockImplementation(url => {
          const urlStr = String(url);
          if (urlStr.includes('/api/analyze-cached/load-vid')) {
            return Promise.resolve({
              job_id: 'job-load-1',
              status: 'ready',
              video: {
                video_id: 'load-vid',
                title: 'Loaded Video',
                folder_name: 'load_folder',
                has_local_video: false
              },
              hooks: [{ start: 0, end: 30, title: 'H1' }],
              saved_hooks: []
            });
          }
          return Promise.resolve({ saved_hooks: [] });
        })
      );

      await job.analyzeCached('load-vid', false);
      expect(cache.hasFresh(cachedKey)).toBe(true);
      expect(events.filter(e => e.type === 'invalidate')).toHaveLength(1);

      // 3. Clip cutting completion (cutting -> ready) does NOT invalidate cachedVideos
      job.jobStatus.value = 'cutting';
      cache.prime(cachedKey, { videos: [], total: 0, has_more: false });
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockImplementation(url => {
          const urlStr = String(url);
          if (urlStr.includes('/api/extract-clip')) {
            return Promise.resolve({ status: 'cutting' });
          }
          return Promise.resolve({ status: 'ready', download_percent: 100 });
        })
      );
      await job.extractClip({ start: 5, end: 25, duration: 20, theme: 'T1' });
      await vi.advanceTimersByTimeAsync(1500);
      await Promise.resolve();
      expect(cache.hasFresh(cachedKey)).toBe(true);
      expect(events.filter(e => e.type === 'invalidate')).toHaveLength(1);
    } finally {
      unsubscribe();
      vi.useRealTimers();
    }
  });

  it('invalidates readyClips when onClipReady fires and stores onSavedHooksDiscovered as markRaw', async () => {
    vi.useFakeTimers();
    const cache = getWorkspaceCatalogCache();
    cache.prime(CATALOG_KEYS.readyClips, [{ clip_id: 'old-clip' }]);

    const savedHooks = useState<Array<{ theme: string }>>(
      'savedHooks',
      () => []
    );
    savedHooks.value = [];

    const { startPolling, stopPolling, jobId, analyzeCached } = useClipperJob();
    try {
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockImplementation(url => {
          const urlStr = String(url);
          if (urlStr.includes('/api/analyze-cached/raw-hooks-vid')) {
            return Promise.resolve({
              job_id: 'job-raw-hooks',
              status: 'ready',
              video: {
                title: 'Raw Hooks Video',
                duration: 60,
                folder_name: 'raw_folder',
                has_local_video: false
              },
              hooks: [
                {
                  theme: 'Hook',
                  start: 0,
                  end: 10,
                  thumbnail_url: '/thumb.jpg'
                }
              ],
              saved_hooks: [{ id: 's1', theme: 'Saved Raw', start: 0, end: 10 }]
            });
          }
          if (urlStr.includes('/api/job/job-ready-inv')) {
            return Promise.resolve({
              status: 'ready',
              clip: {
                asset_url: '/assets/clips/raw_folder/clip-ready-1/video.mp4',
                duration: 12
              }
            });
          }
          if (urlStr.includes('/api/clip-session/raw_folder/clip-ready-1')) {
            return Promise.resolve({
              status: 'ok',
              session: {
                folder_name: 'raw_folder',
                clip_id: 'clip-ready-1',
                timeline: [],
                style_settings: {},
                transcript: [],
                crop_map: []
              }
            });
          }
          return Promise.resolve({ saved_hooks: [] });
        })
      );

      await analyzeCached('raw-hooks-vid');
      expect(savedHooks.value).toHaveLength(1);
      expect(isReactive(savedHooks.value)).toBe(false);

      jobId.value = 'job-ready-inv';
      startPolling('extracting_clip');
      await vi.advanceTimersByTimeAsync(2000);

      expect(cache.hasFresh(CATALOG_KEYS.readyClips)).toBe(false);
    } finally {
      stopPolling();
      vi.useRealTimers();
    }
  });

  it('preserves fresh cachedVideos cache during analyzeCached while invalidating on analyzeUrl', async () => {
    const cache = getWorkspaceCatalogCache();
    const cachedKey = buildCachedVideosCacheKey({
      page: 1,
      limit: 6,
      sortBy: 'date',
      order: 'desc'
    });
    const youtubeUrl = useState<string>('youtubeUrl', () => '');
    youtubeUrl.value = 'https://youtube.com/watch?v=preserve123';

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation(url => {
        const urlStr = String(url);
        if (urlStr.includes('/api/analyze-cached/vid-cached-keep')) {
          return Promise.resolve({
            job_id: 'job-cached-keep',
            status: 'ready',
            video: {
              title: 'Cached Video',
              duration: 90,
              folder_name: 'cached_folder_keep',
              has_local_video: false
            },
            hooks: [
              {
                theme: 'Cached Hook',
                start: 0,
                end: 10,
                thumbnail_url: '/thumb.jpg'
              }
            ],
            saved_hooks: [{ id: 'sh-1', theme: 'Saved', start: 0, end: 10 }]
          });
        }
        if (urlStr.includes('/api/analyze-url')) {
          return Promise.resolve({
            job_id: 'job-url-inv-2',
            status: 'queued'
          });
        }
        return Promise.resolve({});
      })
    );

    const job = useClipperJob();
    try {
      cache.prime(cachedKey, {
        videos: [{ video_id: 'v1' }],
        total: 1,
        hasMore: false
      });
      await job.analyzeCached('vid-cached-keep');
      expect(cache.hasFresh(cachedKey)).toBe(true);

      await job.analyzeUrl();
      expect(cache.hasFresh(cachedKey)).toBe(false);
    } finally {
      job.stopPolling();
    }
  });

  it('retains canonical hook bounds and metadata across applyHydratedClipBundle and extractClip completion', async () => {
    vi.useFakeTimers();
    const hooksState = useState<Hook[]>('hooks', () => []);
    const savedHooksState = useState<Hook[]>('savedHooks', () => []);
    const activeHookState = useState<Hook | null>('activeHook', () => null);
    const startSafetyBufferState = useState<number>(
      'startSafetyBuffer',
      () => 2.0
    );
    const jobIdState = useState<string | null>('jobId', () => null);
    const clipIdState = useState<string | null>('clipId', () => null);

    const canonicalHookC: Hook = {
      start: 60,
      end: 80,
      theme: 'Hook C',
      virality_score: 88,
      transcript_quote: ''
    };
    hooksState.value = [canonicalHookC];
    savedHooksState.value = [];
    activeHookState.value = canonicalHookC;
    startSafetyBufferState.value = 2.0;
    jobIdState.value = 'job-canon-1';

    const job = useClipperJob();
    try {
      job.applyHydratedClipBundle({
        folderName: 'test_folder',
        clipId: '58_80_Hook_C',
        status: 'ready',
        transcript: [],
        styleSettings: {},
        cropMap: [],
        timelineTracks: [],
        thumbnailConfig: null,
        assetUrl: '/assets/clips/test_folder/58_80_Hook_C/video.mp4',
        activeHook: {
          start: 58,
          end: 80,
          duration: 22,
          theme: 'Hook C',
          transcript_quote: 'Quote C'
        }
      });

      expect(activeHookState.value).toMatchObject({
        start: 60,
        end: 80,
        theme: 'Hook C',
        virality_score: 88,
        transcript_quote: 'Quote C'
      });

      // Reset transcript_quote and run extractClip -> polling -> onClipReady
      activeHookState.value = canonicalHookC;
      let pollStep = 0;
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockImplementation(url => {
          const urlStr = String(url);
          if (urlStr.includes('/api/extract-clip')) {
            return Promise.resolve({
              job_id: 'job-canon-1',
              status: 'cutting'
            });
          }
          if (urlStr.includes('/api/job/job-canon-1')) {
            pollStep += 1;
            if (pollStep === 1) {
              return Promise.resolve({
                status: 'cutting',
                folder_name: 'test_folder',
                hooks: [canonicalHookC]
              });
            }
            return Promise.resolve({
              status: 'ready',
              folder_name: 'test_folder',
              hooks: [canonicalHookC],
              clip: {
                asset_url: '/assets/clips/test_folder/58_80_Hook_C/video.mp4',
                duration: 22,
                start: 58,
                end: 80,
                theme: 'Hook C',
                transcript_quote: 'Quote C'
              }
            });
          }
          if (urlStr.includes('/api/clip-session/test_folder/58_80_Hook_C')) {
            return Promise.resolve({
              status: 'ok',
              session: {
                folder_name: 'test_folder',
                clip_id: '58_80_Hook_C',
                transcript: [],
                style_settings: {},
                timeline: [],
                crop_map: []
              }
            });
          }
          return Promise.resolve({ saved_hooks: [] });
        })
      );

      await job.extractClip(canonicalHookC);
      await vi.advanceTimersByTimeAsync(2000);
      await vi.advanceTimersByTimeAsync(2000);

      expect(job.jobStatus.value).toBe('ready');
      expect(clipIdState.value).toBe('58_80_Hook_C');
      expect(activeHookState.value).toMatchObject({
        start: 60,
        end: 80,
        theme: 'Hook C',
        virality_score: 88,
        transcript_quote: 'Quote C'
      });
    } finally {
      job.stopPolling();
      vi.useRealTimers();
    }
  });

  it('keeps workspace intact, guards double-clicks, and shows error toast when instant analyzeCached fails', async () => {
    const hooksState = useState<Hook[]>('hooks', () => []);
    const notifier = {
      toast: ref<{
        message: string;
        type: 'success' | 'error' | 'info';
      } | null>(null),
      showToast: vi.fn(),
      dismissToast: vi.fn()
    };
    const existingHook: Hook = { start: 1, end: 11, theme: 'Keep Me' };
    hooksState.value = [existingHook];

    let rejectRequest: ((err: Error) => void) | null = null;
    const fetchSpy = vi.fn().mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectRequest = reject;
        })
    );
    vi.stubGlobal('$fetch', fetchSpy);

    const job = useClipperJob({ notifier });
    job.jobStatus.value = 'idle';

    const first = job.analyzeCached('missing-vid', false);
    // Double-click while in flight must be ignored
    const second = job.analyzeCached('missing-vid', false);

    expect(job.openingCachedVideoId.value).toBe('missing-vid');
    expect(job.jobStatus.value).toBe('idle');
    expect(hooksState.value).toEqual([existingHook]);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    rejectRequest!(new Error('Video deleted on disk'));
    await Promise.all([first, second]);

    expect(job.openingCachedVideoId.value).toBeNull();
    expect(job.jobStatus.value).toBe('idle');
    expect(hooksState.value).toEqual([existingHook]);
    expect(notifier.showToast).toHaveBeenCalledWith(
      'Video deleted on disk',
      'error'
    );
  });

  it('updates jobId before jobStatus flips to ready while saved_hooks fetch is still pending', async () => {
    const jobId = useState<string | null>('jobId', () => 'old-job');
    jobId.value = 'old-job';
    let observedJobIdOnReady: string | null = null;
    let resolveSavedHooks: ((val: { saved_hooks: Hook[] }) => void) | null =
      null;

    const fetchSpy = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/analyze-cached/new-vid')) {
        return Promise.resolve({
          job_id: 'new-job-99',
          status: 'ready',
          video: {
            video_id: 'new-vid',
            title: 'New Video',
            duration: 120,
            folder_name: 'new_folder',
            has_local_video: false
          },
          hooks: [{ start: 5, end: 25, theme: 'Hook 1' }]
        });
      }
      if (url.includes('/api/cached/new_folder/saved_hooks')) {
        return new Promise(resolve => {
          resolveSavedHooks = resolve;
        });
      }
      return Promise.resolve({});
    });
    vi.stubGlobal('$fetch', fetchSpy);

    const job = useClipperJob();
    const stopWatch = watch(job.jobStatus, status => {
      if (status === 'ready') {
        observedJobIdOnReady = job.jobId.value;
      }
    });

    const pending = job.analyzeCached('new-vid', false);
    await vi.waitFor(() => {
      expect(job.jobStatus.value).toBe('ready');
    });
    expect(job.jobId.value).toBe('new-job-99');
    expect(observedJobIdOnReady).toBe('new-job-99');

    resolveSavedHooks!({ saved_hooks: [] });
    await pending;
    stopWatch();
  });

  it('uses baseCallbacks (sets jobError) when thumbnail_backfill polling fails after instant analyzeCached succeeds', async () => {
    vi.useFakeTimers();
    try {
      const fetchSpy = vi.fn((url: string) => {
        if (url.includes('/api/analyze-cached/backfill-vid')) {
          return Promise.resolve({
            job_id: 'backfill-job-1',
            status: 'ready',
            folder_name: 'Backfill_Folder',
            hooks: [
              { start: 0, end: 15, theme: 'Hook A', thumbnail_url: null }
            ],
            saved_hooks: []
          });
        }
        if (url.includes('/api/job/backfill-job-1')) {
          return Promise.resolve({
            job_id: 'backfill-job-1',
            status: 'error',
            error: 'Thumbnail backfill failed'
          });
        }
        return Promise.resolve({});
      });
      vi.stubGlobal('$fetch', fetchSpy);

      const job = useClipperJob();
      await job.analyzeCached('backfill-vid', false);
      expect(job.jobStatus.value).toBe('ready');

      await vi.advanceTimersByTimeAsync(2500);
      await vi.waitFor(() => {
        expect(job.jobStatus.value).toBe('error');
      });
      expect(job.jobError.value).toBe('Thumbnail backfill failed');
    } finally {
      vi.useRealTimers();
    }
  });

  it('forwards replaceClipId/hookBoundsUpdate, updates hooks/savedHooks/lastAccessedClip on ready, and preserves options across retry', async () => {
    vi.useFakeTimers();
    try {
      const extractBodies: Record<string, unknown>[] = [];
      let failFirstExtract = true;

      vi.stubGlobal(
        '$fetch',
        vi.fn((url: string, opts?: { body?: Record<string, unknown> }) => {
          if (url.includes('/api/extract-clip')) {
            extractBodies.push(opts?.body ?? {});
            if (failFirstExtract) {
              failFirstExtract = false;
              return Promise.reject(new Error('Network blip'));
            }
            return Promise.resolve({ job_id: 'job-recut', status: 'fetching' });
          }
          if (url.includes('/api/job/job-recut')) {
            return Promise.resolve({
              job_id: 'job-recut',
              status: 'ready',
              folder_name: 'folder_recut',
              replaced_clip_id: '8_40_Ready_Hook',
              hooks: [
                {
                  start: 10.4,
                  end: 41,
                  originalStart: 10,
                  originalEnd: 40,
                  theme: 'Ready Hook'
                }
              ],
              saved_hooks: [
                {
                  _id: 's1',
                  start: 10.4,
                  end: 41,
                  originalStart: 10,
                  originalEnd: 40,
                  theme: 'Ready Hook'
                }
              ],
              clip: {
                asset_url:
                  '/assets/clips/folder_recut/8_41_Ready_Hook/video.mp4',
                duration: 33,
                start: 8,
                end: 41,
                theme: 'Ready Hook'
              }
            });
          }
          if (url.includes('/api/clip-session/folder_recut/8_41_Ready_Hook')) {
            return Promise.resolve({
              session: {
                folder_name: 'folder_recut',
                clip_id: '8_41_Ready_Hook',
                transcript: [{ start: 0, duration: 1, text: 'Fresh' }],
                style_settings: {},
                timeline: [],
                history: {},
                cover_config: null,
                crop_map: []
              }
            });
          }
          return Promise.resolve({});
        })
      );

      const job = useClipperJob();
      const jobIdState = useState<string | null>('jobId');
      const lastClipState = useState<{
        folder: string;
        clip_id: string;
      } | null>('lastAccessedClip', () => null);
      const savedHooksState = useState<unknown[]>('savedHooks', () => []);
      const hooksState = useState<unknown[]>('hooks', () => []);

      jobIdState.value = 'job-recut';
      lastClipState.value = {
        folder: 'folder_recut',
        clip_id: '8_40_Ready_Hook'
      };
      localStorage.setItem(
        'yonru_last_clip',
        JSON.stringify(lastClipState.value)
      );

      const draftHook = {
        start: 10.4,
        end: 41,
        originalStart: 10,
        originalEnd: 40,
        theme: 'Ready Hook'
      };
      const extractOpts = {
        replaceClipId: '8_40_Ready_Hook',
        hookBoundsUpdate: {
          previousStart: 10,
          previousEnd: 40,
          start: 10.4,
          end: 41,
          originalStart: 10,
          originalEnd: 40,
          hookId: 's1'
        }
      };

      // First attempt fails -> keeps pending options for retry
      await job.extractClip(draftHook, extractOpts);
      expect(extractBodies[0]).toMatchObject({
        job_id: 'job-recut',
        start_time: 8,
        end_time: 41,
        replace_clip_id: '8_40_Ready_Hook',
        hook_bounds_update: {
          previous_start: 10,
          previous_end: 40,
          start: 10.4,
          end: 41,
          original_start: 10,
          original_end: 40,
          hook_id: 's1'
        }
      });

      // Retry without explicit options re-sends preserved replace_clip_id & hook_bounds_update
      await job.extractClip(draftHook);
      expect(extractBodies[1]).toMatchObject({
        replace_clip_id: '8_40_Ready_Hook',
        hook_bounds_update: {
          previous_start: 10,
          previous_end: 40,
          start: 10.4,
          end: 41,
          original_start: 10,
          original_end: 40,
          hook_id: 's1'
        }
      });

      await vi.advanceTimersByTimeAsync(2500);
      await vi.waitFor(() => {
        expect(job.jobStatus.value).toBe('ready');
      });

      expect(hooksState.value).toMatchObject([{ start: 10.4, end: 41 }]);
      expect(savedHooksState.value).toMatchObject([
        { _id: 's1', start: 10.4, end: 41 }
      ]);
      expect(lastClipState.value).toBeNull();
      expect(localStorage.getItem('yonru_last_clip')).toBeNull();

      job.stopPolling();
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves open gallery and surfaces structured error_detail on analyzeUrl HTTP 400 (force=false and force=true)', async () => {
    const youtubeUrl = useState<string>('youtubeUrl', () => '');
    const hooksState = useState<Hook[]>('hooks', () => []);
    const savedHooksState = useState<Hook[]>('savedHooks', () => []);
    youtubeUrl.value = 'https://youtube.com/watch?v=nokey123456';
    const existingHook: Hook = {
      start: 1,
      end: 20,
      theme: 'Open Gallery Hook'
    };
    hooksState.value = [existingHook];
    savedHooksState.value = [existingHook];

    const detail: PipelineErrorDetail = {
      origin: 'config',
      code: 'missing_api_key',
      title: 'Gemini API key not configured',
      message: 'No valid Gemini API key is configured in Settings.',
      hint: 'Open Settings > AI Model.',
      retryable: false
    };
    const httpErr = Object.assign(new Error('Bad Request'), {
      status: 400,
      data: {
        detail: detail.message,
        error: detail.message,
        error_detail: detail
      }
    });
    vi.stubGlobal('$fetch', vi.fn().mockRejectedValue(httpErr));

    const job = useClipperJob();
    const observedStatuses: string[] = [];
    const stopWatch = watch(
      job.jobStatus,
      s => {
        observedStatuses.push(s);
      },
      { flush: 'sync' }
    );

    try {
      job.jobStatus.value = 'ready';
      observedStatuses.length = 0;

      await job.analyzeUrl(false);
      expect(observedStatuses).not.toContain('queued');
      expect(job.jobStatus.value).toBe('ready');
      expect(hooksState.value).toEqual([existingHook]);
      expect(savedHooksState.value).toEqual([existingHook]);
      expect(job.jobError.value).toBe(detail.message);
      expect(job.jobErrorDetail.value).toEqual(detail);

      job.clearJobError();
      expect(job.jobStatus.value).toBe('ready');

      await job.analyzeUrl(true);
      expect(observedStatuses).not.toContain('queued');
      expect(job.jobStatus.value).toBe('ready');
      expect(hooksState.value).toEqual([existingHook]);
      expect(savedHooksState.value).toEqual([existingHook]);
      expect(job.jobError.value).toBe(detail.message);
      expect(job.jobErrorDetail.value).toEqual(detail);
    } finally {
      stopWatch();
    }
  });

  it('preserves open gallery on analyzeCached force=true HTTP 400 and avoids flashing queued', async () => {
    const hooksState = useState<Hook[]>('hooks', () => []);
    const savedHooksState = useState<Hook[]>('savedHooks', () => []);
    const videoTitleState = useState<string>('videoTitle', () => '');
    const folderNameState = useState<string | null>('folderName', () => null);
    const existingHook: Hook = { start: 5, end: 25, theme: 'Keep Gallery' };
    hooksState.value = [existingHook];
    savedHooksState.value = [existingHook];
    videoTitleState.value = 'Current Video';
    folderNameState.value = 'current_folder';

    const detail: PipelineErrorDetail = {
      origin: 'config',
      code: 'auth_error',
      title: 'Gemini API key has invalid characters',
      message: 'Your Gemini API key contains unsupported characters.',
      hint: 'Re-copy your key from Google AI Studio.',
      retryable: false
    };
    const httpErr = Object.assign(new Error('Bad Request'), {
      status: 400,
      data: {
        detail: detail.message,
        error: detail.message,
        error_detail: detail
      }
    });
    vi.stubGlobal('$fetch', vi.fn().mockRejectedValueOnce(httpErr));

    const job = useClipperJob();
    job.jobStatus.value = 'ready';
    const observedStatuses: string[] = [];
    const stopWatch = watch(
      job.jobStatus,
      s => {
        observedStatuses.push(s);
      },
      { flush: 'sync' }
    );

    try {
      await job.analyzeCached('vid-reana-400', true);
      expect(observedStatuses).not.toContain('queued');
      expect(job.jobStatus.value).toBe('ready');
      expect(hooksState.value).toEqual([existingHook]);
      expect(savedHooksState.value).toEqual([existingHook]);
      expect(videoTitleState.value).toBe('Current Video');
      expect(folderNameState.value).toBe('current_folder');
      expect(job.jobError.value).toBe(detail.message);
      expect(job.jobErrorDetail.value).toEqual(detail);
    } finally {
      stopWatch();
    }
  });

  it('routes structured error_detail on analyzeCached force=false (missing hooks fallback) to PipelineErrorCard instead of toast', async () => {
    const hooksState = useState<Hook[]>('hooks', () => []);
    const savedHooksState = useState<Hook[]>('savedHooks', () => []);
    hooksState.value = [];
    savedHooksState.value = [];
    const notifier = {
      toast: ref<{
        message: string;
        type: 'success' | 'error' | 'info';
      } | null>(null),
      showToast: vi.fn(),
      dismissToast: vi.fn()
    };
    const detail: PipelineErrorDetail = {
      origin: 'config',
      code: 'missing_api_key',
      title: 'Gemini API key not configured',
      message: 'No valid Gemini API key is configured in Settings.',
      hint: 'Open Settings > AI Model.',
      retryable: false
    };
    const httpErr = Object.assign(new Error('Bad Request'), {
      status: 400,
      data: {
        detail: detail.message,
        error: detail.message,
        error_detail: detail
      }
    });
    vi.stubGlobal('$fetch', vi.fn().mockRejectedValueOnce(httpErr));

    const job = useClipperJob({ notifier });
    job.jobStatus.value = 'idle';

    await job.analyzeCached('vid-missing-hooks', false);
    expect(job.jobError.value).toBe(detail.message);
    expect(job.jobErrorDetail.value).toEqual(detail);
    expect(job.jobStatus.value).toBe('error');
    expect(notifier.showToast).not.toHaveBeenCalled();

    // Dismissing with no hooks resets status back to idle
    job.clearJobError();
    expect(job.jobStatus.value).toBe('idle');
    expect(job.jobError.value).toBeNull();
    expect(job.jobErrorDetail.value).toBeNull();
  });

  it('clearJobError restores ready when hooks exist and resets to idle when empty', () => {
    const hooksState = useState<Hook[]>('hooks', () => []);
    const savedHooksState = useState<Hook[]>('savedHooks', () => []);
    const job = useClipperJob();

    hooksState.value = [{ start: 0, end: 15, theme: 'Saved Hook' }];
    savedHooksState.value = [];
    job.jobStatus.value = 'error';
    job.setJobError('Config error');
    job.clearJobError();
    expect(job.jobStatus.value).toBe('ready');

    hooksState.value = [];
    savedHooksState.value = [];
    job.jobStatus.value = 'error';
    job.setJobError('Config error');
    job.clearJobError();
    expect(job.jobStatus.value).toBe('idle');
  });

  it('clears lastAnalysisRequest on non-retryable rejection and updates it on retryable rejection while preserving open gallery', async () => {
    const youtubeUrl = useState<string>('youtubeUrl', () => '');
    const hooksState = useState<Hook[]>('hooks', () => []);
    const savedHooksState = useState<Hook[]>('savedHooks', () => []);
    const lastReq = useState<LastAnalysisRequest | null>(
      'lastAnalysisRequest',
      () => null
    );
    const existingHook: Hook = { start: 1, end: 18, theme: 'Video A Hook' };
    hooksState.value = [existingHook];
    savedHooksState.value = [existingHook];
    lastReq.value = {
      type: 'url',
      url: 'https://youtube.com/watch?v=videoA12345',
      force: false
    };

    const job = useClipperJob();
    job.jobStatus.value = 'ready';

    // 1. Non-retryable uncommitted failure on Video B clears retry target and preserves gallery
    const nonRetryableDetail: PipelineErrorDetail = {
      origin: 'config',
      code: 'missing_api_key',
      title: 'Gemini API key not configured',
      message: 'No valid Gemini API key is configured in Settings.',
      hint: 'Open Settings > AI Model.',
      retryable: false
    };
    const nonRetryableErr = Object.assign(new Error('Bad Request'), {
      status: 400,
      data: {
        detail: nonRetryableDetail.message,
        error_detail: nonRetryableDetail
      }
    });
    vi.stubGlobal('$fetch', vi.fn().mockRejectedValueOnce(nonRetryableErr));
    youtubeUrl.value = 'https://youtube.com/watch?v=videoB67890';

    await job.analyzeUrl(true);
    expect(job.jobStatus.value).toBe('ready');
    expect(hooksState.value).toEqual([existingHook]);
    expect(lastReq.value).toBeNull();
    expect(job.canRetryLastAnalysis.value).toBe(false);

    // 2. Retryable uncommitted failure on Video B updates retry target to Video B (not stale Video A)
    lastReq.value = {
      type: 'url',
      url: 'https://youtube.com/watch?v=videoA12345',
      force: false
    };
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('Temporary network error'))
      .mockResolvedValueOnce({ job_id: 'job-retry-b', status: 'queued' });
    vi.stubGlobal('$fetch', fetchMock);

    await job.analyzeCached('vid-b-retry', true);
    expect(job.jobStatus.value).toBe('ready');
    expect(hooksState.value).toEqual([existingHook]);
    expect(lastReq.value).toEqual({
      type: 'cached',
      videoId: 'vid-b-retry',
      force: true,
      options: undefined
    });
    expect(job.canRetryLastAnalysis.value).toBe(true);

    await job.retryLastAnalysis();
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain(
      '/api/analyze-cached/vid-b-retry'
    );
    job.stopPolling();
  });
});
