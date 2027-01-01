import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { resolveApiBase } from '../../app/utils/apiBase';
import {
  IngestionJobCoordinator,
  extractPipelineRequestError,
  type AnalysisSpec,
  type CachedAnalysisSpec,
  type ClipExtractSpec
} from '../../app/utils/jobCoordinator';
import {
  CATALOG_TTLS,
  buildSavedHooksCacheKey,
  getWorkspaceCatalogCache
} from '../../app/utils/workspaceCatalogCache';

describe('IngestionJobCoordinator Unit Tests', () => {
  let mockFetcher: ReturnType<typeof vi.fn>;
  let coordinator: IngestionJobCoordinator;

  beforeEach(() => {
    vi.useFakeTimers();
    mockFetcher = vi.fn();
    coordinator = new IngestionJobCoordinator(
      'http://localhost:8000',
      mockFetcher,
      100
    );
  });

  afterEach(() => {
    coordinator.stopPolling();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('API Base Resolution', () => {
    it('defaults apiBase to resolveApiBase() when not explicitly provided', () => {
      const defaultCoordinator = new IngestionJobCoordinator();
      expect(defaultCoordinator.getApiBase()).toBe(resolveApiBase());
    });
  });

  describe('analyzeUrl', () => {
    it('schedules analysis, sets queued status, and starts polling', async () => {
      mockFetcher.mockResolvedValueOnce({
        job_id: 'job-123',
        status: 'queued'
      });
      mockFetcher.mockResolvedValue({
        status: 'downloading',
        download_percent: 45.0
      });

      const statusSpy = vi.fn();
      const progressSpy = vi.fn();

      const spec: AnalysisSpec = {
        url: 'https://youtube.com/watch?v=sample123',
        language: 'id',
        extractionMode: 'preset',
        presetId: 'auto'
      };

      const jobId = await coordinator.analyzeUrl(spec, {
        onStatusChange: statusSpy,
        onDownloadProgress: progressSpy
      });

      expect(jobId).toBe('job-123');
      expect(statusSpy).toHaveBeenCalledWith('queued');
      expect(coordinator.isPolling()).toBe(true);

      // Advance timer to trigger poll
      await vi.advanceTimersByTimeAsync(100);
      expect(statusSpy).toHaveBeenCalledWith('downloading');
      expect(progressSpy).toHaveBeenCalledWith(45.0);
    });

    it('defaults language to auto when omitted and forwards explicit language verbatim', async () => {
      mockFetcher.mockResolvedValueOnce({
        job_id: 'job-default-lang',
        status: 'queued'
      });

      await coordinator.analyzeUrl({
        url: 'https://youtube.com/watch?v=default123'
      });

      expect(mockFetcher).toHaveBeenCalledWith(
        expect.stringContaining('/api/analyze-url'),
        expect.objectContaining({
          method: 'POST',
          body: expect.objectContaining({
            url: 'https://youtube.com/watch?v=default123',
            language: 'auto'
          })
        })
      );

      mockFetcher.mockResolvedValueOnce({
        job_id: 'job-explicit-lang',
        status: 'queued'
      });

      await coordinator.analyzeUrl({
        url: 'https://youtube.com/watch?v=explicit123',
        language: 'en'
      });

      expect(mockFetcher).toHaveBeenCalledWith(
        expect.stringContaining('/api/analyze-url'),
        expect.objectContaining({
          method: 'POST',
          body: expect.objectContaining({
            url: 'https://youtube.com/watch?v=explicit123',
            language: 'en'
          })
        })
      );
    });

    it('handles analysis API errors gracefully', async () => {
      mockFetcher.mockRejectedValueOnce(new Error('Network error'));
      const statusSpy = vi.fn();
      const errorSpy = vi.fn();

      await expect(
        coordinator.analyzeUrl(
          { url: 'https://invalid.com' },
          { onStatusChange: statusSpy, onError: errorSpy }
        )
      ).rejects.toThrow('Network error');

      expect(statusSpy).toHaveBeenCalledWith('error');
      expect(errorSpy).toHaveBeenCalledWith('Network error');
      expect(coordinator.isPolling()).toBe(false);
    });
  });

  describe('analyzeCached', () => {
    it('handles instant ready cached videos with metadata and hooks', async () => {
      mockFetcher.mockResolvedValueOnce({
        job_id: 'cached-job-1',
        status: 'ready',
        video_info: {
          title: 'Cached Sample Video',
          duration: 120,
          fps: 60,
          heatmap: [0.1, 0.5, 0.9],
          asset_url: '/assets/sources/cached/video.mp4',
          folder_name: 'cached_folder'
        },
        hooks: [{ theme: 'Hook 1', start: 10, end: 40, duration: 30 }]
      });

      const statusSpy = vi.fn();
      const metaSpy = vi.fn();
      const hooksSpy = vi.fn();

      const spec: CachedAnalysisSpec = { videoId: 'video-999' };
      const jobId = await coordinator.analyzeCached(spec, {
        onStatusChange: statusSpy,
        onVideoMetadata: metaSpy,
        onHooksDiscovered: hooksSpy
      });

      expect(jobId).toBe('cached-job-1');
      expect(statusSpy).toHaveBeenCalledWith('ready');
      expect(metaSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Cached Sample Video',
          duration: 120,
          hasHeatmap: true,
          videoUrl: 'http://localhost:8000/assets/sources/cached/video.mp4'
        })
      );
      expect(hooksSpy).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ theme: 'Hook 1' })]),
        expect.objectContaining({ theme: 'Hook 1' })
      );
    });

    it('handles cached videos with real backend schema returning res.video', async () => {
      mockFetcher.mockResolvedValueOnce({
        job_id: 'cached-job-real',
        status: 'ready',
        pipeline_started_at: 1700000200,
        stages: [
          {
            id: 'cache_lookup',
            label: 'Cache Lookup',
            status: 'completed',
            percent: 100,
            eta_seconds: 0
          }
        ],
        video: {
          video_id: 'video-real',
          title: 'Real Backend Video',
          channel: 'Real Channel',
          duration: 180,
          thumbnail_url: '/assets/sources/real_folder/thumb.jpg',
          fps: 30,
          has_heatmap: true,
          has_local_video: false,
          asset_url: null,
          folder_name: 'real_folder'
        },
        hooks: [{ theme: 'Hook 2', start: 20, end: 50, duration: 30 }]
      });

      const metaSpy = vi.fn();
      const hooksSpy = vi.fn();
      const stageSpy = vi.fn();

      const spec: CachedAnalysisSpec = { videoId: 'video-real' };
      const jobId = await coordinator.analyzeCached(spec, {
        onVideoMetadata: metaSpy,
        onHooksDiscovered: hooksSpy,
        onStageProgress: stageSpy
      });

      expect(jobId).toBe('cached-job-real');
      expect(stageSpy).toHaveBeenLastCalledWith(
        [
          expect.objectContaining({
            id: 'cache_lookup',
            status: 'completed',
            percent: 100
          })
        ],
        1700000200
      );
      expect(metaSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          videoId: 'video-real',
          title: 'Real Backend Video',
          channel: 'Real Channel',
          thumbnailUrl:
            'http://localhost:8000/assets/sources/real_folder/thumb.jpg',
          duration: 180,
          hasHeatmap: true,
          hasLocalVideo: false,
          videoUrl: null,
          folderName: 'real_folder'
        })
      );
      expect(hooksSpy).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ theme: 'Hook 2' })]),
        expect.objectContaining({ theme: 'Hook 2' })
      );
    });
  });

  describe('extractClip', () => {
    it('calls extract endpoint and starts polling', async () => {
      mockFetcher.mockResolvedValueOnce({ status: 'cutting' });
      const statusSpy = vi.fn();

      const spec: ClipExtractSpec = {
        jobId: 'job-extract-1',
        startTime: 10,
        endTime: 40,
        theme: 'Cool Theme'
      };

      await coordinator.extractClip(spec, { onStatusChange: statusSpy });

      expect(mockFetcher).toHaveBeenCalledWith(
        'http://localhost:8000/api/extract-clip',
        expect.objectContaining({
          method: 'POST',
          body: expect.objectContaining({
            job_id: 'job-extract-1',
            start_time: 10,
            end_time: 40
          })
        })
      );
      expect(statusSpy).toHaveBeenCalledWith('cutting');
      expect(coordinator.isPolling()).toBe(true);
    });
  });

  describe('Polling & 404 Self-Healing', () => {
    it('triggers self-healing on 404 when clip context exists', async () => {
      const err404: any = new Error('Not Found');
      err404.status = 404;
      mockFetcher.mockRejectedValue(err404);

      const selfHealSpy = vi.fn();
      const errorSpy = vi.fn();

      coordinator.startPolling(
        'expired-job-id',
        { folderName: '2026-08-sample', clipId: 'clip-42' },
        { onSelfHeal: selfHealSpy, onError: errorSpy }
      );

      await vi.advanceTimersByTimeAsync(10);

      expect(selfHealSpy).toHaveBeenCalledWith('2026-08-sample', 'clip-42');
      expect(errorSpy).not.toHaveBeenCalled();
      expect(coordinator.isPolling()).toBe(false);
    });

    it('reports session expired when 404 occurs without clip context', async () => {
      const err404: any = new Error('Not Found');
      err404.status = 404;
      mockFetcher.mockRejectedValue(err404);

      const statusSpy = vi.fn();
      const errorSpy = vi.fn();

      coordinator.startPolling(
        'expired-job-id',
        { folderName: null, clipId: null },
        { onStatusChange: statusSpy, onError: errorSpy }
      );

      await vi.advanceTimersByTimeAsync(10);

      expect(statusSpy).toHaveBeenCalledWith('error');
      expect(errorSpy).toHaveBeenCalledWith(
        'Job session expired. Please re-analyze the video.'
      );
      expect(coordinator.isPolling()).toBe(false);
    });

    it('stops polling on terminal error status', async () => {
      mockFetcher.mockResolvedValueOnce({
        status: 'error',
        error: 'FFmpeg segmentation fault'
      });

      const statusSpy = vi.fn();
      const errorSpy = vi.fn();

      coordinator.startPolling(
        'failed-job',
        {},
        { onStatusChange: statusSpy, onError: errorSpy }
      );

      await vi.advanceTimersByTimeAsync(10);

      expect(statusSpy).toHaveBeenCalledWith('error');
      expect(errorSpy).toHaveBeenCalledWith('FFmpeg segmentation fault');
      expect(coordinator.isPolling()).toBe(false);
    });
  });

  describe('Clip Session hydration via startPolling & loadReadyClip', () => {
    it('startPolling hydrates via clipSessionClient.loadSession without 7-fetch static JSON fan-out', async () => {
      const requestedUrls: string[] = [];
      mockFetcher.mockImplementation((url: string) => {
        requestedUrls.push(url);
        if (url.includes('/api/job/job-poll-1')) {
          return Promise.resolve({
            status: 'ready',
            fps: 30,
            folder_name: '[SUARA] Title',
            clip: {
              asset_url:
                '/assets/clips/[SUARA] Title/10_25_Cool Clip/video.mp4',
              duration: 15,
              start: 10,
              end: 25,
              theme: 'Cool Clip',
              transcript_quote: 'Quote'
            },
            hooks: [{ theme: 'Cool Clip', start: 10, end: 25 }]
          });
        }
        if (url.includes('/api/clip-session/')) {
          return Promise.resolve({
            status: 'ok',
            session: {
              folder_name: '[SUARA] Title',
              clip_id: '10_25_Cool Clip',
              transcript: [{ start: 0, duration: 1.5, text: 'Hello' }],
              style_settings: { font: 'Roboto', fontSize: 60 },
              timeline: [
                { id: 'video', name: 'Main Video', type: 'video', items: [] },
                { id: 'audio', name: 'Audio layers', type: 'audio', items: [] },
                { id: 'text', name: 'Text layers', type: 'text', items: [] },
                {
                  id: 'subtitle',
                  name: 'Subtitle',
                  type: 'subtitle',
                  items: []
                }
              ],
              history: { undo_stack: [], redo_stack: [] },
              cover_config: { enabled: true, duration: 2.0, xOffset: 50 },
              crop_map: [{ time: 0, x: 960 }],
              asset_url:
                '/assets/clips/%5BSUARA%5D%20Title/10_25_Cool%20Clip/video.mp4',
              thumbnail_url:
                '/assets/clips/%5BSUARA%5D%20Title/10_25_Cool%20Clip/thumbnail.jpg',
              cover_url:
                '/assets/clips/%5BSUARA%5D%20Title/10_25_Cool%20Clip/cover.jpg'
            }
          });
        }
        if (url.includes('/saved_hooks')) {
          return Promise.resolve({
            saved_hooks: [{ id: 'saved-1', theme: 'Saved Hook' }]
          });
        }
        return Promise.resolve({});
      });

      const onClipReady = vi.fn();
      coordinator.startPolling('job-poll-1', {}, { onClipReady });

      await vi.advanceTimersByTimeAsync(10);

      expect(onClipReady).toHaveBeenCalledTimes(1);
      const bundle = onClipReady.mock.calls[0]![0];
      expect(bundle.transcript).toEqual([
        { start: 0, duration: 1.5, text: 'Hello' }
      ]);
      expect(bundle.styleSettings.font).toBe('Roboto');
      expect(bundle.styleSettings.fontSize).toBe(60);
      expect(bundle.cropMap).toEqual([{ time: 0, x: 960 }]);
      expect(bundle.timelineTracks.map((t: { id: string }) => t.id)).toEqual([
        'text',
        'image',
        'video',
        'audio'
      ]);
      expect(bundle.thumbnailConfig?.enabled).toBe(true);
      expect(bundle.coverUrl).toContain('cover.jpg');

      // Ensure static 7-fetch JSON files and /api/cover/config are never called
      expect(requestedUrls.some(u => u.includes('transcript.json'))).toBe(
        false
      );
      expect(requestedUrls.some(u => u.includes('style_settings.json'))).toBe(
        false
      );
      expect(requestedUrls.some(u => u.includes('/api/cover/config'))).toBe(
        false
      );
      expect(requestedUrls.some(u => u.includes('/api/clip-session/'))).toBe(
        true
      );
    });

    it('emits onClipReady before onStatusChange(ready) after loadSession settles and skips both when stopped mid-load', async () => {
      let resolveSession!: (val: unknown) => void;
      mockFetcher.mockImplementation((url: string) => {
        if (url.includes('/api/job/job-order-1')) {
          return Promise.resolve({
            status: 'ready',
            folder_name: 'folder-order',
            clip: {
              asset_url: '/assets/clips/folder-order/clip-order/video.mp4',
              duration: 15
            }
          });
        }
        if (url.includes('/api/clip-session/folder-order/clip-order')) {
          return new Promise(resolve => {
            resolveSession = resolve;
          });
        }
        return Promise.resolve({ saved_hooks: [] });
      });

      const callOrder: string[] = [];
      coordinator.startPolling(
        'job-order-1',
        {},
        {
          onStatusChange: status => {
            callOrder.push(`onStatusChange:${status}`);
          },
          onClipReady: () => {
            callOrder.push('onClipReady');
          }
        }
      );

      await vi.advanceTimersByTimeAsync(10);

      // While loadSession is still pending, ready must not be emitted prematurely
      expect(callOrder).toEqual([]);

      resolveSession({
        status: 'ok',
        session: {
          folder_name: 'folder-order',
          clip_id: 'clip-order',
          transcript: [],
          style_settings: {},
          timeline: [],
          crop_map: []
        }
      });
      await vi.advanceTimersByTimeAsync(10);

      expect(callOrder).toEqual(['onClipReady', 'onStatusChange:ready']);

      // Case 2: stopping polling while loadSession is in-flight suppresses both callbacks
      let resolveAbortedSession!: (val: unknown) => void;
      mockFetcher.mockImplementation((url: string) => {
        if (url.includes('/api/job/job-order-2')) {
          return Promise.resolve({
            status: 'ready',
            folder_name: 'folder-order',
            clip: {
              asset_url: '/assets/clips/folder-order/clip-order-2/video.mp4',
              duration: 15
            }
          });
        }
        if (url.includes('/api/clip-session/folder-order/clip-order-2')) {
          return new Promise(resolve => {
            resolveAbortedSession = resolve;
          });
        }
        return Promise.resolve({ saved_hooks: [] });
      });

      const abortedCalls: string[] = [];
      coordinator.startPolling(
        'job-order-2',
        {},
        {
          onStatusChange: status => {
            abortedCalls.push(`onStatusChange:${status}`);
          },
          onClipReady: () => {
            abortedCalls.push('onClipReady');
          }
        }
      );

      await vi.advanceTimersByTimeAsync(10);
      expect(abortedCalls).toEqual([]);

      coordinator.stopPolling();
      resolveAbortedSession({
        status: 'ok',
        session: {
          folder_name: 'folder-order',
          clip_id: 'clip-order-2',
          transcript: [],
          style_settings: {},
          timeline: [],
          crop_map: []
        }
      });
      await vi.advanceTimersByTimeAsync(10);

      expect(abortedCalls).toEqual([]);
    });

    it('startPolling skips loadSession while job status is queued even if clip metadata is present', async () => {
      const requestedUrls: string[] = [];
      mockFetcher.mockImplementation((url: string) => {
        requestedUrls.push(url);
        if (url.includes('/api/job/job-queued-1')) {
          return Promise.resolve({
            status: 'queued',
            folder_name: 'f1',
            clip: {
              asset_url: '/assets/clips/f1/c1/video.mp4',
              duration: 10
            }
          });
        }
        return Promise.resolve({});
      });

      const onClipReady = vi.fn();
      coordinator.startPolling('job-queued-1', {}, { onClipReady });

      await vi.advanceTimersByTimeAsync(10);

      expect(onClipReady).not.toHaveBeenCalled();
      expect(requestedUrls.some(u => u.includes('/api/clip-session/'))).toBe(
        false
      );
      expect(coordinator.isPolling()).toBe(true);
    });

    it('loadReadyClip hydrates complete bundle from single POST /api/load-ready-clip response and preserves queued status', async () => {
      mockFetcher.mockImplementation((url: string) => {
        if (url.includes('/api/load-ready-clip')) {
          return Promise.resolve({
            job_id: 'load-job-1',
            status: 'queued',
            fps: 60,
            clip: {
              duration: 45.0,
              theme: 'Loaded Ready Clip',
              transcript_quote: 'Famous quote',
              start: 0,
              end: 45
            },
            hooks: [{ theme: 'Hook A' }],
            saved_hooks: [{ id: 's1', theme: 'Saved 1' }],
            session: {
              folder_name: 'folder-1',
              clip_id: 'clip-1',
              transcript: [{ start: 0, duration: 2, text: 'Sample' }],
              style_settings: { font: 'Outfit', fontSize: 68 },
              timeline: [
                { id: 'video', name: 'Main Video', type: 'video', items: [] }
              ],
              history: { undo_stack: [{ selectedId: 'x' }], redo_stack: [] },
              cover_config: { enabled: true, duration: 1.5, xOffset: 40 },
              crop_map: [{ time: 0, x: 800 }],
              asset_url: '/assets/clips/folder-1/clip-1/video.mp4',
              thumbnail_url: '/assets/clips/folder-1/clip-1/thumbnail.jpg',
              cover_url: '/assets/clips/folder-1/clip-1/cover.jpg'
            }
          });
        }
        return Promise.reject(new Error(`Unexpected extra fetch to ${url}`));
      });

      const bundle = await coordinator.loadReadyClip('folder-1', 'clip-1');

      expect(mockFetcher).toHaveBeenCalledTimes(1);
      expect(bundle.status).toBe('queued');
      expect(bundle.videoFps).toBe(60);
      expect(bundle.videoDuration).toBe(45.0);
      expect(bundle.activeHook?.theme).toBe('Loaded Ready Clip');
      expect(bundle.activeHook?.transcript_quote).toBe('Famous quote');
      expect(bundle.savedHooks).toEqual([{ id: 's1', theme: 'Saved 1' }]);
      expect(bundle.history).toEqual({
        undo_stack: [{ selectedId: 'x' }],
        redo_stack: []
      });
      expect(bundle.styleSettings.font).toBe('Outfit');
      expect(bundle.cropMap).toEqual([{ time: 0, x: 800 }]);
      expect(bundle.thumbnailConfig?.enabled).toBe(true);
      expect(bundle.coverUrl).toBe('/assets/clips/folder-1/clip-1/cover.jpg');
      expect(bundle.assetUrl).toBe(
        'http://localhost:8000/assets/clips/folder-1/clip-1/video.mp4'
      );
      expect(coordinator.getActiveJobId()).toBe('load-job-1');
    });
  });

  describe('Bounded Polling Phases, Single-Flight & Diffed Emissions', () => {
    it('does not start polling when analyzeCached returns ready with hook thumbnails, and fetches saved_hooks once', async () => {
      const requestedUrls: string[] = [];
      mockFetcher.mockImplementation((url: string) => {
        requestedUrls.push(url);
        if (url.includes('/api/analyze-cached/cached-full')) {
          return Promise.resolve({
            job_id: 'job-cached-full',
            status: 'ready',
            video: {
              video_id: 'cached-full',
              title: 'Full Ready Video',
              duration: 120,
              fps: 30,
              has_heatmap: false,
              has_local_video: true,
              asset_url: '/assets/sources/full_folder/full.mp4',
              folder_name: 'full_folder'
            },
            hooks: [
              {
                theme: 'Hook 1',
                start: 10,
                end: 40,
                thumbnail_url: '/assets/sources/full_folder/hook_0.jpg'
              }
            ]
          });
        }
        if (url.includes('/api/cached/full_folder/saved_hooks')) {
          return Promise.resolve({
            saved_hooks: [{ id: 's1', start: 5, end: 25, theme: 'Saved Hook' }]
          });
        }
        return Promise.resolve({});
      });

      const savedHooksSpy = vi.fn();
      const jobId = await coordinator.analyzeCached(
        { videoId: 'cached-full' },
        { onSavedHooksDiscovered: savedHooksSpy }
      );

      expect(jobId).toBe('job-cached-full');
      expect(coordinator.isPolling()).toBe(false);
      expect(coordinator.getPollingPhase()).toBe('idle');
      expect(savedHooksSpy).toHaveBeenCalledTimes(1);
      expect(savedHooksSpy).toHaveBeenCalledWith([
        { id: 's1', start: 5, end: 25, theme: 'Saved Hook' }
      ]);

      await vi.advanceTimersByTimeAsync(5000);
      expect(requestedUrls.some(u => u.includes('/api/job/'))).toBe(false);
    });

    it('runs bounded thumbnail_backfill polling for #362 missing thumbnails and halts once thumbnails arrive', async () => {
      let pollCount = 0;
      mockFetcher.mockImplementation((url: string) => {
        if (url.includes('/api/analyze-cached/cached-backfill')) {
          return Promise.resolve({
            job_id: 'job-backfill',
            status: 'ready',
            video: {
              title: 'Backfill Video',
              duration: 120,
              folder_name: 'bf_folder'
            },
            hooks: [{ theme: 'Hook Missing Thumb', start: 10, end: 40 }]
          });
        }
        if (url.includes('/api/cached/bf_folder/saved_hooks')) {
          return Promise.resolve({ saved_hooks: [] });
        }
        if (url.includes('/api/job/job-backfill')) {
          pollCount += 1;
          if (pollCount === 1) {
            return Promise.resolve({
              status: 'ready',
              folder_name: 'bf_folder',
              video: { folder_name: 'bf_folder' },
              hooks: [{ theme: 'Hook Missing Thumb', start: 10, end: 40 }]
            });
          }
          return Promise.resolve({
            status: 'ready',
            folder_name: 'bf_folder',
            video: { folder_name: 'bf_folder' },
            hooks: [
              {
                theme: 'Hook Missing Thumb',
                start: 10,
                end: 40,
                thumbnail_url: '/assets/sources/bf_folder/hook_0.jpg'
              }
            ]
          });
        }
        return Promise.resolve({});
      });

      const hooksSpy = vi.fn();
      await coordinator.analyzeCached(
        { videoId: 'cached-backfill' },
        { onHooksDiscovered: hooksSpy }
      );

      expect(coordinator.isPolling()).toBe(true);
      expect(coordinator.getPollingPhase()).toBe('thumbnail_backfill');
      expect(hooksSpy).toHaveBeenCalledTimes(1);

      // Tick 1: thumbnails still missing -> does NOT re-emit identical hooks
      await vi.advanceTimersByTimeAsync(100);
      expect(pollCount).toBe(1);
      expect(coordinator.isPolling()).toBe(true);
      expect(hooksSpy).toHaveBeenCalledTimes(1);

      // Tick 2: thumbnails backfilled -> emits updated hooks and halts immediately
      await vi.advanceTimersByTimeAsync(100);
      expect(pollCount).toBe(2);
      expect(hooksSpy).toHaveBeenCalledTimes(2);
      expect(coordinator.isPolling()).toBe(false);
      expect(coordinator.getPollingPhase()).toBe('idle');

      await vi.advanceTimersByTimeAsync(2000);
      expect(pollCount).toBe(2);
    });

    it('halts thumbnail_backfill after maxThumbnailBackfillPolls if thumbnails never populate', async () => {
      const boundedCoordinator = new IngestionJobCoordinator(
        'http://localhost:8000',
        mockFetcher,
        { pollIntervalMs: 50, maxThumbnailBackfillPolls: 3 }
      );

      let pollCount = 0;
      mockFetcher.mockImplementation((url: string) => {
        if (url.includes('/api/analyze-cached/cached-never')) {
          return Promise.resolve({
            job_id: 'job-bf-cap',
            status: 'ready',
            video: { folder_name: 'cap_folder' },
            hooks: [{ theme: 'No Thumb Hook', start: 5, end: 25 }]
          });
        }
        if (url.includes('/saved_hooks')) {
          return Promise.resolve({ saved_hooks: [] });
        }
        if (url.includes('/api/job/job-bf-cap')) {
          pollCount += 1;
          return Promise.resolve({
            status: 'ready',
            video: { folder_name: 'cap_folder' },
            hooks: [{ theme: 'No Thumb Hook', start: 5, end: 25 }]
          });
        }
        return Promise.resolve({});
      });

      await boundedCoordinator.analyzeCached({ videoId: 'cached-never' });
      expect(boundedCoordinator.isPolling()).toBe(true);

      await vi.advanceTimersByTimeAsync(500);
      expect(pollCount).toBe(3);
      expect(boundedCoordinator.isPolling()).toBe(false);
      boundedCoordinator.stopPolling();
    });

    it('keeps thumbnail_backfill polling active while thumbnail_upgrade_pending is true and stops when cleared', async () => {
      let pollCount = 0;
      mockFetcher.mockImplementation((url: string) => {
        if (url.includes('/api/analyze-cached/cached-hd-upgrade')) {
          return Promise.resolve({
            job_id: 'job-hd-up',
            status: 'ready',
            thumbnail_upgrade_pending: true,
            video: {
              title: 'HD Upgrade Video',
              duration: 120,
              folder_name: 'hd_folder'
            },
            hooks: [
              {
                theme: 'Storyboard First',
                start: 10,
                end: 40,
                thumbnail_url: '/assets/sources/hd_folder/thumb_10.jpg'
              }
            ]
          });
        }
        if (url.includes('/api/cached/hd_folder/saved_hooks')) {
          return Promise.resolve({ saved_hooks: [] });
        }
        if (url.includes('/api/job/job-hd-up')) {
          pollCount += 1;
          if (pollCount === 1) {
            return Promise.resolve({
              status: 'ready',
              thumbnail_upgrade_pending: false,
              folder_name: 'hd_folder',
              video: { folder_name: 'hd_folder' },
              hooks: [
                {
                  theme: 'Storyboard First',
                  start: 10,
                  end: 40,
                  thumbnail_url:
                    '/assets/sources/hd_folder/thumb_10.jpg?v=1700000123'
                }
              ]
            });
          }
        }
        return Promise.resolve({});
      });

      const hooksSpy = vi.fn();
      await coordinator.analyzeCached(
        { videoId: 'cached-hd-upgrade' },
        { onHooksDiscovered: hooksSpy }
      );

      expect(coordinator.isPolling()).toBe(true);
      expect(coordinator.getPollingPhase()).toBe('thumbnail_backfill');
      expect(hooksSpy).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(100);
      expect(pollCount).toBe(1);
      expect(hooksSpy).toHaveBeenCalledTimes(2);
      expect(hooksSpy.mock.calls[1]?.[0]?.[0]?.thumbnail_url).toBe(
        '/assets/sources/hd_folder/thumb_10.jpg?v=1700000123'
      );
      expect(coordinator.isPolling()).toBe(false);
      expect(coordinator.getPollingPhase()).toBe('idle');
    });

    it('halts at maxThumbnailBackfillPolls when thumbnail_upgrade_pending stays true during analyzeUrl polling', async () => {
      const boundedCoordinator = new IngestionJobCoordinator(
        'http://localhost:8000',
        mockFetcher,
        { pollIntervalMs: 50, maxThumbnailBackfillPolls: 2 }
      );

      mockFetcher.mockImplementation((url: string) => {
        if (url.includes('/api/analyze-url')) {
          return Promise.resolve({ job_id: 'job-url-cap', status: 'queued' });
        }
        if (url.includes('/saved_hooks')) {
          return Promise.resolve({ saved_hooks: [] });
        }
        if (url.includes('/api/job/job-url-cap')) {
          return Promise.resolve({
            status: 'ready',
            thumbnail_upgrade_pending: true,
            folder_name: 'cap_hd_folder',
            video: { folder_name: 'cap_hd_folder' },
            hooks: [
              {
                theme: 'Always Pending',
                start: 5,
                end: 25,
                thumbnail_url: '/assets/sources/cap_hd_folder/thumb_5.jpg'
              }
            ]
          });
        }
        return Promise.resolve({});
      });

      const stopSpy = vi.fn();
      await boundedCoordinator.analyzeUrl(
        { url: 'https://youtube.com/watch?v=cap12345678' },
        { onPollingStopped: stopSpy }
      );

      // Tick 1 transitions analyzing -> thumbnail_backfill, ticks 2 & 3 hit cap = 2
      await vi.advanceTimersByTimeAsync(300);
      expect(boundedCoordinator.isPolling()).toBe(false);
      expect(boundedCoordinator.getPollingPhase()).toBe('idle');
      expect(stopSpy).toHaveBeenCalledWith('thumbnail_backfill_cap');
    });

    it('transitions analyzing -> halts cleanly when ready with hook thumbnails without clip', async () => {
      let pollCount = 0;
      mockFetcher.mockImplementation((url: string) => {
        if (url.includes('/api/analyze-url')) {
          return Promise.resolve({ job_id: 'job-url-1', status: 'queued' });
        }
        if (url.includes('/saved_hooks')) {
          return Promise.resolve({
            saved_hooks: [{ id: 'sh-1', start: 1, end: 15, theme: 'Saved' }]
          });
        }
        if (url.includes('/api/job/job-url-1')) {
          pollCount += 1;
          if (pollCount === 1) {
            return Promise.resolve({
              status: 'extracting_previews',
              download_percent: 35,
              folder_name: 'url_folder',
              video: {
                video_id: 'abc12345678',
                has_local_video: false,
                folder_name: 'url_folder'
              },
              hooks: [
                {
                  start: 10,
                  end: 30,
                  theme: 'Viral Hook'
                }
              ]
            });
          }
          return Promise.resolve({
            status: 'ready',
            download_percent: 100,
            folder_name: 'url_folder',
            video: {
              video_id: 'abc12345678',
              has_local_video: false,
              folder_name: 'url_folder'
            },
            hooks: [
              {
                start: 10,
                end: 30,
                theme: 'Viral Hook',
                thumbnail_url: '/thumb.jpg'
              }
            ]
          });
        }
        return Promise.resolve({});
      });

      const savedHooksSpy = vi.fn();
      const hooksSpy = vi.fn();
      await coordinator.analyzeUrl(
        { url: 'https://youtube.com/watch?v=abc' },
        { onSavedHooksDiscovered: savedHooksSpy, onHooksDiscovered: hooksSpy }
      );

      // Tick 1 ran immediately on startPolling -> stays in analyzing while extracting previews
      await vi.waitFor(() => {
        expect(pollCount).toBe(1);
      });
      expect(coordinator.getPollingPhase()).toBe('analyzing');
      expect(coordinator.isPolling()).toBe(true);

      // Tick 2 -> ready with hook thumbnails -> halts immediately
      await vi.advanceTimersByTimeAsync(100);
      expect(pollCount).toBe(2);
      expect(coordinator.isPolling()).toBe(false);
      expect(coordinator.getPollingPhase()).toBe('idle');
      expect(savedHooksSpy).toHaveBeenCalledTimes(1);
      expect(hooksSpy).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(2000);
      expect(pollCount).toBe(2);
    });

    it('uses initialStatus fetching or cutting optimistically in extractClip', async () => {
      mockFetcher.mockResolvedValueOnce({ status: 'fetching' });
      const statusSpy = vi.fn();
      await coordinator.extractClip(
        {
          jobId: 'job-fetch-1',
          startTime: 10,
          endTime: 40,
          initialStatus: 'fetching'
        },
        { onStatusChange: statusSpy }
      );
      expect(statusSpy).toHaveBeenCalledWith('fetching');
      coordinator.stopPolling();

      mockFetcher.mockResolvedValueOnce({ status: 'cutting' });
      const cutStatusSpy = vi.fn();
      await coordinator.extractClip(
        {
          jobId: 'job-cut-1',
          startTime: 10,
          endTime: 40,
          initialStatus: 'cutting'
        },
        { onStatusChange: cutStatusSpy }
      );
      expect(cutStatusSpy).toHaveBeenCalledWith('cutting');
      coordinator.stopPolling();
    });

    it('guarantees single-flight polling and drops stale in-flight results after stopPolling()', async () => {
      const pendingResolvers: Array<(val: unknown) => void> = [];
      let jobFetchCalls = 0;
      mockFetcher.mockImplementation((url: string) => {
        if (url.includes('/api/job/job-slow')) {
          jobFetchCalls += 1;
          return new Promise(resolve => {
            pendingResolvers.push(resolve);
          });
        }
        return Promise.resolve({});
      });

      const statusSpy = vi.fn();
      coordinator.startPolling('job-slow', {}, { onStatusChange: statusSpy });

      expect(jobFetchCalls).toBe(1);

      // Advance well past pollIntervalMs while first fetch is still pending -> must NOT overlap
      await vi.advanceTimersByTimeAsync(500);
      expect(jobFetchCalls).toBe(1);

      // Cancel polling before slow response arrives
      coordinator.stopPolling();
      expect(coordinator.isPolling()).toBe(false);

      pendingResolvers[0]?.({ status: 'downloading', download_percent: 50 });
      await Promise.resolve();
      await Promise.resolve();

      expect(statusSpy).not.toHaveBeenCalled();
    });

    it('fetches saved_hooks at most once per folder across multiple ticks', async () => {
      let savedHooksFetchCount = 0;
      let tick = 0;
      mockFetcher.mockImplementation((url: string) => {
        if (url.includes('/saved_hooks')) {
          savedHooksFetchCount += 1;
          return Promise.resolve({
            saved_hooks: [{ id: 's1', start: 0, end: 10, theme: 'Saved' }]
          });
        }
        if (url.includes('/api/job/job-saved-once')) {
          tick += 1;
          return Promise.resolve({
            status: 'downloading_video',
            download_percent: tick * 10,
            folder_name: 'same_folder'
          });
        }
        return Promise.resolve({});
      });

      coordinator.startPolling('job-saved-once');
      await vi.advanceTimersByTimeAsync(350);

      expect(tick).toBeGreaterThanOrEqual(3);
      expect(savedHooksFetchCount).toBe(1);
    });

    it('emits downloadPercent 0 and video metadata on instant analyzeCached ready response even when video payload is omitted', async () => {
      mockFetcher.mockImplementation((url: string) => {
        if (url.includes('/api/analyze-cached/cached-with-video')) {
          return Promise.resolve({
            job_id: 'job-cached-v',
            status: 'ready',
            video: {
              video_id: 'cached-with-video',
              title: 'Full Video',
              duration: 100,
              folder_name: 'f_with_v',
              has_local_video: true
            },
            hooks: [
              { theme: 'H1', start: 0, end: 10, thumbnail_url: '/t.jpg' }
            ],
            saved_hooks: [{ theme: 'S1', start: 0, end: 10 }]
          });
        }
        if (url.includes('/api/analyze-cached/cached-no-video')) {
          return Promise.resolve({
            job_id: 'job-cached-nv',
            status: 'ready',
            folder_name: 'f_no_v',
            hooks: [
              { theme: 'H2', start: 0, end: 10, thumbnail_url: '/t.jpg' }
            ],
            saved_hooks: [{ theme: 'S2', start: 0, end: 10 }]
          });
        }
        return Promise.resolve({});
      });

      const metaSpy1 = vi.fn();
      const progressSpy1 = vi.fn();
      await coordinator.analyzeCached(
        { videoId: 'cached-with-video' },
        { onVideoMetadata: metaSpy1, onDownloadProgress: progressSpy1 }
      );
      expect(metaSpy1).toHaveBeenCalledWith(
        expect.objectContaining({
          videoId: 'cached-with-video',
          hasLocalVideo: true,
          folderName: 'f_with_v'
        })
      );
      expect(progressSpy1).toHaveBeenCalledWith(0);

      const metaSpy2 = vi.fn();
      const progressSpy2 = vi.fn();
      await coordinator.analyzeCached(
        { videoId: 'cached-no-video' },
        { onVideoMetadata: metaSpy2, onDownloadProgress: progressSpy2 }
      );
      expect(metaSpy2).toHaveBeenCalledWith(
        expect.objectContaining({
          videoId: 'cached-no-video',
          folderName: 'f_no_v'
        })
      );
      expect(progressSpy2).toHaveBeenCalledWith(0);
    });

    it('refreshJob fetches /api/job/{id} once and emits reconciled videoId, hasLocalVideo, downloadPercent, and status', async () => {
      mockFetcher.mockResolvedValueOnce({
        job_id: 'job-refresh-1',
        status: 'ready',
        download_percent: 100,
        folder_name: 'refreshed_folder',
        video: {
          video_id: 'vid-refreshed-1',
          title: 'Refreshed Title',
          duration: 60,
          fps: 30,
          has_local_video: true,
          asset_url: '/assets/sources/refreshed_folder/full.mp4',
          folder_name: 'refreshed_folder'
        },
        hooks: [{ start: 0, end: 15, theme: 'H', thumbnail_url: '/t.jpg' }]
      });

      const statusSpy = vi.fn();
      const progressSpy = vi.fn();
      const metaSpy = vi.fn();

      const res = await coordinator.refreshJob('job-refresh-1', {
        onStatusChange: statusSpy,
        onDownloadProgress: progressSpy,
        onVideoMetadata: metaSpy
      });

      expect(res?.status).toBe('ready');
      expect(statusSpy).toHaveBeenCalledWith('ready');
      expect(progressSpy).toHaveBeenCalledWith(100);
      expect(metaSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          videoId: 'vid-refreshed-1',
          hasLocalVideo: true,
          folderName: 'refreshed_folder'
        })
      );
      expect(coordinator.isPolling()).toBe(false);
    });
  });

  describe('savedHooks caching & priming', () => {
    it('reuses savedHooks:${folder} cache within 30s TTL, expires afterward, and never caches errors', async () => {
      vi.setSystemTime(500_000);
      const savedList = [{ id: 'sh-1', start: 2, end: 12, theme: 'Saved 1' }];
      const updatedList = [{ id: 'sh-2', start: 5, end: 18, theme: 'Saved 2' }];
      mockFetcher
        .mockResolvedValueOnce({ saved_hooks: savedList })
        .mockResolvedValueOnce({ saved_hooks: updatedList });

      const first = await coordinator.fetchSavedHooks('folder-cache');
      expect(first).toEqual(savedList);
      expect(mockFetcher).toHaveBeenCalledTimes(1);
      expect(
        getWorkspaceCatalogCache().peek(buildSavedHooksCacheKey('folder-cache'))
      ).toEqual(savedList);

      // Within 30s TTL -> reuses cache without network call
      vi.advanceTimersByTime(CATALOG_TTLS.savedHooks - 1);
      const second = await coordinator.fetchSavedHooks('folder-cache');
      expect(second).toEqual(savedList);
      expect(mockFetcher).toHaveBeenCalledTimes(1);

      // Past 30s TTL -> refetches
      vi.advanceTimersByTime(2);
      const third = await coordinator.fetchSavedHooks('folder-cache');
      expect(third).toEqual(updatedList);
      expect(mockFetcher).toHaveBeenCalledTimes(2);

      // Errors are never cached and return []
      mockFetcher
        .mockRejectedValueOnce(new Error('Saved hooks fetch failed'))
        .mockResolvedValueOnce({ saved_hooks: savedList });

      const errResult = await coordinator.fetchSavedHooks('folder-err');
      expect(errResult).toEqual([]);
      expect(
        getWorkspaceCatalogCache().hasFresh(
          buildSavedHooksCacheKey('folder-err')
        )
      ).toBe(false);

      const retryResult = await coordinator.fetchSavedHooks('folder-err');
      expect(retryResult).toEqual(savedList);
    });

    it('primes savedHooks:${folder} cache when analyzeCached returns inline saved_hooks', async () => {
      const inlineSaved = [
        { id: 'sh-inline', start: 4, end: 24, theme: 'Inline Saved Hook' }
      ];
      mockFetcher.mockImplementation((url: string) => {
        if (url.includes('/api/analyze-cached/vid-primed')) {
          return Promise.resolve({
            job_id: 'job-primed-1',
            status: 'ready',
            video: {
              title: 'Primed Video',
              duration: 120,
              folder_name: 'primed_folder',
              has_local_video: false
            },
            hooks: [
              {
                theme: 'H1',
                start: 0,
                end: 15,
                thumbnail_url: '/assets/sources/primed_folder/h0.jpg'
              }
            ],
            saved_hooks: inlineSaved
          });
        }
        return Promise.reject(new Error(`Unexpected fetch to ${url}`));
      });

      const savedHooksSpy = vi.fn();
      await coordinator.analyzeCached(
        { videoId: 'vid-primed' },
        { onSavedHooksDiscovered: savedHooksSpy }
      );

      expect(savedHooksSpy).toHaveBeenCalledWith(inlineSaved);
      expect(
        getWorkspaceCatalogCache().peek(
          buildSavedHooksCacheKey('primed_folder')
        )
      ).toEqual(inlineSaved);

      // Subsequent fetchSavedHooks hits the primed cache with 0 network calls
      const callsBefore = mockFetcher.mock.calls.length;
      const fromCache = await coordinator.fetchSavedHooks('primed_folder');
      expect(fromCache).toEqual(inlineSaved);
      expect(mockFetcher).toHaveBeenCalledTimes(callsBefore);
    });

    it('propagates channel, resolved thumbnailUrl, and per-stage telemetry across poll ticks', async () => {
      mockFetcher
        .mockResolvedValueOnce({ job_id: 'job-stage-1', status: 'queued' })
        .mockResolvedValueOnce({
          status: 'checking_transcript',
          pipeline_started_at: 1700000000,
          video: {
            title: 'Early Vid',
            channel: 'Design Studio',
            duration: 300,
            thumbnail_url: 'https://img.youtube.com/vi/abc/hqdefault.jpg'
          },
          stages: [
            {
              id: 'ingestion',
              label: 'Ingestion',
              status: 'active',
              percent: 55,
              eta_seconds: 3,
              is_estimated: true
            }
          ]
        })
        .mockResolvedValue({
          status: 'generating_hooks',
          pipeline_started_at: 1700000000,
          video: {
            title: 'Early Vid',
            channel: 'Design Studio',
            duration: 300,
            thumbnail_url: '/assets/sources/folder/thumb.jpg'
          },
          stages: [
            {
              id: 'ingestion',
              label: 'Ingestion',
              status: 'completed',
              percent: 100,
              eta_seconds: 0
            },
            {
              id: 'analysis',
              label: 'AI Analysis',
              status: 'active',
              percent: 45,
              eta_seconds: 9
            }
          ]
        });

      const metaSpy = vi.fn();
      const stageSpy = vi.fn();

      await coordinator.analyzeUrl(
        { url: 'https://youtube.com/watch?v=abc12345678' },
        {
          onVideoMetadata: metaSpy,
          onStageProgress: stageSpy
        }
      );

      // Initial poll runs immediately upon analyzeUrl resolution
      await vi.waitFor(() => {
        expect(metaSpy).toHaveBeenCalledTimes(1);
      });
      expect(metaSpy).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          title: 'Early Vid',
          channel: 'Design Studio',
          thumbnailUrl: 'https://img.youtube.com/vi/abc/hqdefault.jpg'
        })
      );
      expect(stageSpy).toHaveBeenLastCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            id: 'ingestion',
            status: 'active',
            percent: 55
          })
        ]),
        1700000000
      );

      await vi.advanceTimersByTimeAsync(100);
      expect(metaSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          thumbnailUrl: 'http://localhost:8000/assets/sources/folder/thumb.jpg'
        })
      );
      expect(stageSpy).toHaveBeenLastCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ id: 'ingestion', status: 'completed' }),
          expect.objectContaining({
            id: 'analysis',
            status: 'active',
            percent: 45,
            eta_seconds: 9
          })
        ]),
        1700000000
      );
    });
  });

  describe('Instant Load Hooks (no premature queued state)', () => {
    it('analyzeCached skips queued status on instant ready response and emits hooks before ready', async () => {
      mockFetcher.mockResolvedValueOnce({
        job_id: 'job-instant-1',
        status: 'ready',
        video: {
          video_id: 'vid-instant',
          title: 'Instant Cached',
          duration: 120,
          fps: 30,
          folder_name: 'instant_folder',
          has_local_video: false
        },
        hooks: [
          {
            theme: 'Instant Hook',
            start: 10,
            end: 30,
            thumbnail_url: '/assets/sources/instant_folder/thumb_10.jpg'
          }
        ],
        saved_hooks: []
      });

      const order: string[] = [];
      const statusSpy = vi.fn((status: string) =>
        order.push(`status:${status}`)
      );
      const hooksSpy = vi.fn(() => order.push('hooks'));

      await coordinator.analyzeCached(
        { videoId: 'vid-instant', force: false },
        { onStatusChange: statusSpy, onHooksDiscovered: hooksSpy }
      );

      expect(statusSpy).not.toHaveBeenCalledWith('queued');
      expect(statusSpy).toHaveBeenCalledWith('ready');
      expect(order.indexOf('hooks')).toBeGreaterThanOrEqual(0);
      expect(order.indexOf('hooks')).toBeLessThan(
        order.indexOf('status:ready')
      );
      expect(coordinator.isPolling()).toBe(false);
    });

    it('analyzeCached emits queued and polls only when backend falls back to active job', async () => {
      mockFetcher.mockResolvedValueOnce({
        job_id: 'job-fallback-1',
        status: 'queued',
        stages: [
          {
            id: 'cache_lookup',
            label: 'Cache Lookup',
            status: 'active',
            percent: 10
          }
        ]
      });
      mockFetcher.mockResolvedValue({
        status: 'generating_hooks'
      });

      const statusSpy = vi.fn();
      await coordinator.analyzeCached(
        { videoId: 'vid-missing-hooks', force: false },
        { onStatusChange: statusSpy }
      );

      expect(statusSpy).toHaveBeenCalledTimes(1);
      expect(statusSpy).toHaveBeenCalledWith('queued');
      expect(coordinator.isPolling()).toBe(true);
    });

    it('analyzeCached with force=false does not emit queued or error status when request fails', async () => {
      mockFetcher.mockRejectedValueOnce(new Error('Cached video not found'));
      const statusSpy = vi.fn();
      const errorSpy = vi.fn();

      await expect(
        coordinator.analyzeCached(
          { videoId: 'vid-deleted', force: false },
          { onStatusChange: statusSpy, onError: errorSpy }
        )
      ).rejects.toThrow('Cached video not found');

      expect(statusSpy).not.toHaveBeenCalled();
      expect(errorSpy).toHaveBeenCalledWith('Cached video not found');
    });

    it('analyzeUrl handles synchronous ready response without emitting queued or polling when thumbnails exist', async () => {
      mockFetcher.mockResolvedValueOnce({
        job_id: 'job-url-ready',
        status: 'ready',
        folder_name: 'url_cached_folder',
        video: {
          video_id: 'url-vid-1',
          title: 'Unpaginated Cached Video',
          channel: 'Creator',
          duration: 150,
          fps: 30,
          has_local_video: false,
          folder_name: 'url_cached_folder'
        },
        hooks: [
          {
            theme: 'URL Hook',
            start: 5,
            end: 25,
            thumbnail_url: '/assets/sources/url_cached_folder/thumb_5.jpg'
          }
        ],
        saved_hooks: [{ id: 'sh-url', theme: 'Saved', start: 5, end: 25 }]
      });

      const order: string[] = [];
      const statusSpy = vi.fn((status: string) =>
        order.push(`status:${status}`)
      );
      const metaSpy = vi.fn();
      const hooksSpy = vi.fn(() => order.push('hooks'));
      const savedHooksSpy = vi.fn();

      const jobId = await coordinator.analyzeUrl(
        { url: 'https://youtube.com/watch?v=url-vid-1', force: false },
        {
          onStatusChange: statusSpy,
          onVideoMetadata: metaSpy,
          onHooksDiscovered: hooksSpy,
          onSavedHooksDiscovered: savedHooksSpy
        }
      );

      expect(jobId).toBe('job-url-ready');
      expect(statusSpy).not.toHaveBeenCalledWith('queued');
      expect(statusSpy).toHaveBeenCalledWith('ready');
      expect(order.indexOf('hooks')).toBeLessThan(
        order.indexOf('status:ready')
      );
      expect(metaSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          videoId: 'url-vid-1',
          title: 'Unpaginated Cached Video',
          folderName: 'url_cached_folder'
        })
      );
      expect(hooksSpy).toHaveBeenCalledTimes(1);
      expect(savedHooksSpy).toHaveBeenCalledWith([
        { id: 'sh-url', theme: 'Saved', start: 5, end: 25 }
      ]);
      expect(coordinator.isPolling()).toBe(false);
    });

    it('sends content_mode and gaming 5s bounds on analyzeUrl/analyzeCached and surfaces contentMode metadata', async () => {
      const capturedBodies: Array<Record<string, unknown>> = [];
      mockFetcher.mockImplementation(
        (url: string, opts?: { body?: unknown }) => {
          if (opts?.body && typeof opts.body === 'object') {
            capturedBodies.push(opts.body as Record<string, unknown>);
          }
          if (url.includes('/saved_hooks')) {
            return Promise.resolve({ saved_hooks: [] });
          }
          return Promise.resolve({
            job_id: 'job-gaming-1',
            status: 'ready',
            video: {
              video_id: 'gam12345678',
              title: 'Clutch Video',
              folder_name: 'gam_folder',
              content_mode: 'gaming'
            },
            hooks: [
              { theme: 'Ace', start: 5, end: 11, thumbnail_url: '/t.jpg' }
            ]
          });
        }
      );

      const metaSpy = vi.fn();
      await coordinator.analyzeUrl(
        {
          url: 'https://youtube.com/watch?v=gam12345678',
          contentMode: 'gaming',
          minDuration: 5,
          maxDuration: 60
        },
        { onVideoMetadata: metaSpy }
      );
      expect(capturedBodies[0]).toMatchObject({
        content_mode: 'gaming',
        preset_id: 'gaming_all',
        min_duration: 5,
        max_duration: 60
      });
      expect(metaSpy).toHaveBeenCalledWith(
        expect.objectContaining({ contentMode: 'gaming' })
      );

      await coordinator.analyzeCached(
        {
          videoId: 'gam12345678',
          contentMode: 'gaming',
          presetId: 'gaming_clutch',
          minDuration: 5,
          maxDuration: 45,
          force: true
        },
        { onVideoMetadata: metaSpy }
      );
      expect(capturedBodies[1]).toMatchObject({
        content_mode: 'gaming',
        preset_id: 'gaming_clutch',
        min_duration: 5,
        max_duration: 45
      });
    });

    it('extractPipelineRequestError reads $fetch err.data, response._data, plain Error, and unknown values', () => {
      const detail = {
        origin: 'config' as const,
        code: 'missing_api_key',
        title: 'Gemini API key not configured',
        message: 'Add a key in Settings.',
        hint: 'Open Settings > AI Model.',
        retryable: false
      };

      expect(
        extractPipelineRequestError(
          {
            message: 'HTTP 400',
            data: { detail: 'No key set', error_detail: detail }
          },
          'Fallback'
        )
      ).toEqual({ message: 'No key set', errorDetail: detail });

      expect(
        extractPipelineRequestError(
          {
            response: {
              _data: { error: 'Bad key format', error_detail: detail }
            }
          },
          'Fallback'
        )
      ).toEqual({ message: 'Bad key format', errorDetail: detail });

      expect(
        extractPipelineRequestError(
          { data: { error_detail: detail } },
          'Fallback'
        )
      ).toEqual({ message: 'Add a key in Settings.', errorDetail: detail });

      expect(
        extractPipelineRequestError(new Error('Network down'), 'Fallback')
      ).toEqual({ message: 'Network down', errorDetail: null });

      expect(extractPipelineRequestError('weird', 'Fallback')).toEqual({
        message: 'Fallback',
        errorDetail: null
      });

      expect(
        extractPipelineRequestError(
          {
            data: {
              detail: 'Missing hint',
              error_detail: {
                origin: 'config',
                code: 'missing_api_key',
                title: 'Missing',
                message: 'No key'
              }
            }
          },
          'Fallback'
        )
      ).toEqual({ message: 'Missing hint', errorDetail: null });

      expect(
        extractPipelineRequestError(
          {
            data: {
              detail: 'Bad origin',
              error_detail: {
                origin: 'unknown_origin',
                code: 'missing_api_key',
                title: 'Missing',
                message: 'No key',
                hint: 'Fix it'
              }
            }
          },
          'Fallback'
        )
      ).toEqual({ message: 'Bad origin', errorDetail: null });

      expect(
        extractPipelineRequestError(
          {
            data: {
              detail: 'Bad code',
              error_detail: {
                origin: 'config',
                code: 'not_a_real_code',
                title: 'Missing',
                message: 'No key',
                hint: 'Fix it'
              }
            }
          },
          'Fallback'
        )
      ).toEqual({ message: 'Bad code', errorDetail: null });
    });

    it('defers queued on force=true and forwards structured error_detail on analyzeUrl and analyzeCached rejections', async () => {
      const detail = {
        origin: 'config' as const,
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

      mockFetcher.mockRejectedValueOnce(httpErr);
      const urlStatusSpy = vi.fn();
      const urlErrorSpy = vi.fn();
      await expect(
        coordinator.analyzeUrl(
          { url: 'https://youtube.com/watch?v=nokey123456', force: true },
          { onStatusChange: urlStatusSpy, onError: urlErrorSpy }
        )
      ).rejects.toBe(httpErr);
      expect(urlStatusSpy).not.toHaveBeenCalledWith('queued');
      expect(urlStatusSpy).toHaveBeenCalledWith('error');
      expect(urlErrorSpy).toHaveBeenCalledWith(detail.message, detail);

      mockFetcher.mockRejectedValueOnce(httpErr);
      const cachedStatusSpy = vi.fn();
      const cachedErrorSpy = vi.fn();
      await expect(
        coordinator.analyzeCached(
          { videoId: 'nokey123456', force: true },
          { onStatusChange: cachedStatusSpy, onError: cachedErrorSpy }
        )
      ).rejects.toBe(httpErr);
      expect(cachedStatusSpy).not.toHaveBeenCalledWith('queued');
      expect(cachedStatusSpy).toHaveBeenCalledWith('error');
      expect(cachedErrorSpy).toHaveBeenCalledWith(detail.message, detail);

      mockFetcher.mockRejectedValueOnce(httpErr);
      const fallbackStatusSpy = vi.fn();
      const fallbackErrorSpy = vi.fn();
      await expect(
        coordinator.analyzeCached(
          { videoId: 'nokey123456', force: false },
          { onStatusChange: fallbackStatusSpy, onError: fallbackErrorSpy }
        )
      ).rejects.toBe(httpErr);
      expect(fallbackStatusSpy).not.toHaveBeenCalled();
      expect(fallbackErrorSpy).toHaveBeenCalledWith(detail.message, detail);
    });
  });
});
