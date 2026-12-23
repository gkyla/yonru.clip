// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { nextTick, ref } from 'vue';
import {
  useClipEditorSession,
  sanitizeTranscript
} from '../../app/composables/useClipEditorSession';
import { useClipperJob } from '../../app/composables/useClipperJob';
import { useClipperExport } from '../../app/composables/useClipperExport';
import { useTimelineState } from '../../app/composables/useTimelineState';
import { useCachedLibrary } from '../../app/composables/useCachedLibrary';
import { resolveApiBase } from '../../app/utils/apiBase';
import type { ToastMessage } from '../../app/composables/useAppNotifier';
import {
  CATALOG_KEYS,
  getWorkspaceCatalogCache
} from '../../app/utils/workspaceCatalogCache';
import type {
  TranscriptSegment,
  Hook,
  CachedVideo
} from '../../app/types/clipper';

describe('useClipEditorSession Composable', () => {
  const API_BASE = resolveApiBase();

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({ status: 'ok' }));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('initialization and active clip identifiers', () => {
    it('initializes default session state and active clip identifiers', () => {
      const session = useClipEditorSession();
      expect(session.folderName).toBeDefined();
      expect(session.clipId).toBeDefined();
      expect(session.fullTranscript).toBeDefined();
      expect(session.hooks).toBeDefined();
      expect(session.activeHook).toBeDefined();
      expect(session.cropMode).toBeDefined();
      expect(session.cropMap).toBeDefined();
      expect(session.videoFps).toBeDefined();
      expect('volume' in session).toBe(false);
      expect(session.subtitlesEnabled).toBeDefined();
      expect(session.autoAdaptiveSubtitles).toBeDefined();
    });
  });

  describe('sanitizeTranscript', () => {
    it('normalizes string start and duration to numbers', () => {
      const input: any = [
        { start: '12.34', duration: '5.6', text: 'Hello' },
        { start: 0, duration: 2, text: 'World' }
      ];
      const cleaned = sanitizeTranscript(input);
      expect(cleaned).toEqual([
        { start: 12.34, duration: 5.6, text: 'Hello' },
        { start: 0, duration: 2, text: 'World' }
      ]);
    });

    it('handles missing or non-numeric start and duration gracefully', () => {
      const input: any = [
        { start: undefined, duration: null, text: 'Missing timing' },
        { start: 'invalid', duration: NaN, text: 'Invalid timing' }
      ];
      const cleaned = sanitizeTranscript(input);
      expect(cleaned).toEqual([
        { start: 0, duration: 0, text: 'Missing timing' },
        { start: 0, duration: 0, text: 'Invalid timing' }
      ]);
    });

    it('strips non-serializable circular references from segments and words', () => {
      const circularSeg: any = {
        start: 1,
        duration: 3,
        text: 'Circular text',
        words: [{ text: 'Circular', start: 1, duration: 1 }]
      };
      // Attach circular self-reference and circular word reference
      circularSeg.self = circularSeg;
      circularSeg.words[0].parent = circularSeg;
      circularSeg.domNode = { nodeType: 1 };

      // Normal JSON.stringify would fail with TypeError: Converting circular structure to JSON
      expect(() => JSON.stringify(circularSeg)).toThrow();

      const cleaned = sanitizeTranscript([circularSeg]);

      // Sanitized transcript has no circular references and serializes cleanly
      expect(() => JSON.stringify(cleaned)).not.toThrow();
      expect(cleaned[0]?.text).toBe('Circular text');
      expect((cleaned[0] as any).self).toBeUndefined();
      expect((cleaned[0] as any).domNode).toBeUndefined();
      expect((cleaned[0]?.words?.[0] as any).parent).toBeUndefined();
    });
  });

  describe('loadReadyClipIntoEditor', () => {
    it('loads ready clip into editor and resolves parent video & hook theme into lastClip', async () => {
      const mockJob = {
        loadReadyClipIntoEditor: vi.fn().mockResolvedValue(undefined),
        jobId: ref('job-123'),
        jobError: ref(null)
      };
      const mockLibrary = {
        cachedVideos: ref<CachedVideo[]>([
          {
            video_id: 'vid-xyz',
            title: 'Parent Video Title',
            duration: 120,
            folder_name: 'test-folder'
          }
        ]),
        setLastClip: vi.fn()
      };

      const session = useClipEditorSession({
        job: mockJob as any,
        library: mockLibrary as any
      });

      session.activeHook.value = {
        theme: 'Resolved Hook Theme',
        thumbnail_url: 'https://example.com/thumb.jpg',
        start: 10,
        end: 25
      };

      await session.loadReadyClipIntoEditor('test-folder', 'clip-abc');

      expect(mockJob.loadReadyClipIntoEditor).toHaveBeenCalledWith(
        'test-folder',
        'clip-abc'
      );
      expect(mockLibrary.setLastClip).toHaveBeenCalledWith(
        'test-folder',
        'clip-abc',
        'Resolved Hook Theme',
        'https://example.com/thumb.jpg',
        'Resolved Hook Theme',
        'Parent Video Title'
      );
    });
  });

  describe('saveTranscript', () => {
    it('returns early when folderName is missing', async () => {
      const mockFetch = vi.fn();
      vi.stubGlobal('$fetch', mockFetch);

      const session = useClipEditorSession();
      session.folderName.value = null;
      session.fullTranscript.value = [{ start: 0, duration: 1, text: 'Hi' }];

      await session.saveTranscript();
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('sanitizes and sends transcript to PUT /api/clip-session with toast on success', async () => {
      const mockFetch = vi.fn().mockResolvedValue({ status: 'ok' });
      vi.stubGlobal('$fetch', mockFetch);
      const mockNotifier = {
        toast: ref<ToastMessage | null>(null),
        showToast: vi.fn(),
        dismissToast: vi.fn()
      };

      const session = useClipEditorSession({ notifier: mockNotifier as any });
      session.folderName.value = 'my-folder';
      session.clipId.value = 'my-clip';
      session.fullTranscript.value = [
        { start: '1.5' as any, duration: '3.0' as any, text: 'Sanitized edit' }
      ];

      await session.saveTranscript(false);

      expect(mockFetch).toHaveBeenCalledWith(
        `${API_BASE}/api/clip-session/my-folder/my-clip`,
        expect.objectContaining({
          method: 'PUT',
          body: {
            transcript: [{ start: 1.5, duration: 3.0, text: 'Sanitized edit' }]
          }
        })
      );
      expect(mockNotifier.showToast).toHaveBeenCalledWith(
        'Edits saved successfully!',
        'success'
      );
    });

    it('suppresses toast when isSilent is true', async () => {
      const mockFetch = vi.fn().mockResolvedValue({ status: 'ok' });
      vi.stubGlobal('$fetch', mockFetch);
      const mockNotifier = {
        toast: ref<ToastMessage | null>(null),
        showToast: vi.fn(),
        dismissToast: vi.fn()
      };

      const session = useClipEditorSession({ notifier: mockNotifier as any });
      session.folderName.value = 'my-folder';
      session.clipId.value = 'my-clip';
      session.fullTranscript.value = [
        { start: 0, duration: 1, text: 'Silent' }
      ];

      await session.saveTranscript(true);

      expect(mockFetch).toHaveBeenCalled();
      expect(mockNotifier.showToast).not.toHaveBeenCalled();
    });

    it('shows error toast when fetch fails and isSilent is false', async () => {
      const mockFetch = vi.fn().mockRejectedValue(new Error('Network error'));
      vi.stubGlobal('$fetch', mockFetch);
      const mockNotifier = {
        toast: ref<ToastMessage | null>(null),
        showToast: vi.fn(),
        dismissToast: vi.fn()
      };

      const session = useClipEditorSession({ notifier: mockNotifier as any });
      session.folderName.value = 'my-folder';
      session.clipId.value = 'my-clip';
      session.fullTranscript.value = [{ start: 0, duration: 1, text: 'Fail' }];

      await session.saveTranscript(false);

      expect(mockNotifier.showToast).toHaveBeenCalledWith(
        'Failed to save edits',
        'error'
      );
    });
  });

  describe('saveClipSession', () => {
    it('returns early when folderName or clipId is null', async () => {
      const mockFetch = vi.fn();
      vi.stubGlobal('$fetch', mockFetch);

      const session = useClipEditorSession();
      session.folderName.value = null;
      session.clipId.value = 'clip1';
      await session.saveClipSession();
      expect(mockFetch).not.toHaveBeenCalled();

      session.folderName.value = 'folder1';
      session.clipId.value = null;
      await session.saveClipSession();
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('serializes session payload with timeline, style, and history while omitting crop_map', async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValue({ status: 'ok', session: {} });
      vi.stubGlobal('$fetch', mockFetch);
      const mockNotifier = {
        toast: ref<ToastMessage | null>(null),
        showToast: vi.fn(),
        dismissToast: vi.fn()
      };
      const mockTimeline = {
        timelineTracks: ref([
          { id: 'text', name: 'Text', type: 'text', items: [] }
        ]),
        timelineUndoStack: ref([{ action: 'move' }]),
        timelineRedoStack: ref([])
      };
      const mockSubtitleStyle = {
        getStyleSnapshot: vi
          .fn()
          .mockReturnValue({ font: 'Inter', fontSize: 40 })
      };
      const mockThumbnail = {
        coverEnabled: ref(true),
        coverDuration: ref(1.5),
        coverScreenshotTime: ref(2.0),
        coverTextOverlays: ref([{ id: 't1', text: 'Cover Title' }]),
        coverXOffset: ref(50),
        coverBackgroundDim: ref(0),
        coverBackgroundBlur: ref(0)
      };

      const session = useClipEditorSession({
        notifier: mockNotifier as any,
        timeline: mockTimeline as any,
        subtitleStyle: mockSubtitleStyle as any,
        thumbnailState: mockThumbnail as any
      });

      session.folderName.value = 'folderX';
      session.clipId.value = 'clipY';
      session.cropMap.value = [{ time: 0, x: 50 }];
      session.fullTranscript.value = [
        { start: 0, duration: 5, text: 'Session transcript' }
      ];

      await session.saveClipSession(undefined, false);

      expect(mockFetch).toHaveBeenCalledWith(
        `${API_BASE}/api/clip-session/folderX/clipY`,
        expect.objectContaining({
          method: 'PUT',
          body: expect.objectContaining({
            transcript: [{ start: 0, duration: 5, text: 'Session transcript' }],
            style_settings: { font: 'Inter', fontSize: 40 },
            timeline: [{ id: 'text', name: 'Text', type: 'text', items: [] }],
            cover_config: {
              enabled: true,
              duration: 1.5,
              screenshotTime: 2.0,
              textOverlays: [{ id: 't1', text: 'Cover Title' }],
              xOffset: 50,
              backgroundDim: 0,
              backgroundBlur: 0
            },
            history: {
              undo_stack: [{ action: 'move' }],
              redo_stack: []
            }
          })
        })
      );
      expect(mockFetch.mock.calls[0]?.[1]?.body).not.toHaveProperty('crop_map');
      expect(mockNotifier.showToast).toHaveBeenCalledWith(
        'Edits saved successfully!',
        'success'
      );
    });

    it('merges customPayload into request body', async () => {
      const mockFetch = vi.fn().mockResolvedValue({ status: 'ok' });
      vi.stubGlobal('$fetch', mockFetch);

      const session = useClipEditorSession();
      session.folderName.value = 'folderCustom';
      session.clipId.value = 'clipCustom';

      await session.saveClipSession({ crop_map: [{ time: 0, x: 500 }] }, true);

      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/clip-session/folderCustom/clipCustom'),
        expect.objectContaining({
          body: expect.objectContaining({
            crop_map: [{ time: 0, x: 500 }]
          })
        })
      );
    });
  });

  describe('updateHooks, style settings, and presets', () => {
    it('updates hook names via PUT /api/hooks and invalidates readyClips cache on success', async () => {
      const cache = getWorkspaceCatalogCache();
      cache.prime(CATALOG_KEYS.readyClips, [
        { clip_id: 'c1', folder_name: 'folderHooks' }
      ]);

      const mockFetch = vi.fn().mockResolvedValue({ status: 'ok' });
      vi.stubGlobal('$fetch', mockFetch);
      const mockNotifier = {
        toast: ref<ToastMessage | null>(null),
        showToast: vi.fn(),
        dismissToast: vi.fn()
      };

      const session = useClipEditorSession({ notifier: mockNotifier });
      session.folderName.value = 'folderHooks';
      session.hooks.value = [{ theme: 'Updated Hook Name', start: 0, end: 10 }];

      await session.updateHooks();

      expect(mockFetch).toHaveBeenCalledWith(
        `${API_BASE}/api/hooks`,
        expect.objectContaining({
          method: 'PUT',
          body: {
            folder_name: 'folderHooks',
            hooks: [{ theme: 'Updated Hook Name', start: 0, end: 10 }]
          }
        })
      );
      expect(cache.hasFresh(CATALOG_KEYS.readyClips)).toBe(false);
      expect(mockNotifier.showToast).toHaveBeenCalledWith(
        'Hook names updated',
        'success'
      );

      // Failed PUT /api/hooks must NOT invalidate readyClips
      cache.prime(CATALOG_KEYS.readyClips, [
        { clip_id: 'c1', folder_name: 'folderHooks' }
      ]);
      mockFetch.mockRejectedValueOnce(new Error('Write error'));
      await session.updateHooks();
      expect(cache.hasFresh(CATALOG_KEYS.readyClips)).toBe(true);
      expect(mockNotifier.showToast).toHaveBeenCalledWith(
        'Failed to update hook names',
        'error'
      );
    });

    it('saves style settings and default style settings to backend', async () => {
      const mockFetch = vi.fn().mockResolvedValue({ status: 'ok' });
      vi.stubGlobal('$fetch', mockFetch);
      const mockSubtitleStyle = {
        getStyleSnapshot: vi.fn().mockReturnValue({ fontSize: 48 })
      };

      const session = useClipEditorSession({
        subtitleStyle: mockSubtitleStyle as any
      });
      session.folderName.value = 'f1';
      session.clipId.value = 'c1';

      await session.saveStyleSettings();
      expect(mockFetch).toHaveBeenCalledWith(
        `${API_BASE}/api/clip-session/f1/c1`,
        expect.objectContaining({
          method: 'PUT',
          body: {
            style_settings: { fontSize: 48 }
          }
        })
      );

      await session.saveDefaultStyleSettings();
      expect(mockFetch).toHaveBeenCalledWith(
        `${API_BASE}/api/default-style-settings`,
        expect.objectContaining({
          method: 'PUT',
          body: { settings: { fontSize: 48 } }
        })
      );
    });

    it('toggles subtitles and persists change via saveScheduler', async () => {
      const mockFetch = vi.fn().mockResolvedValue({ status: 'ok' });
      vi.stubGlobal('$fetch', mockFetch);

      const session = useClipEditorSession();
      session.folderName.value = 'f1';
      session.clipId.value = 'c1';
      session.subtitlesEnabled.value = true;

      session.toggleSubtitles();
      expect(session.subtitlesEnabled.value).toBe(false);
      await session.flushSessionSaves();
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith(
        `${API_BASE}/api/clip-session/f1/c1`,
        expect.objectContaining({
          method: 'PUT',
          body: expect.objectContaining({
            style_settings: expect.objectContaining({
              subtitlesEnabled: false
            })
          })
        })
      );
    });

    it('applies preset via subtitleStyle and schedules coalesced style persistence', async () => {
      const mockFetch = vi.fn().mockResolvedValue({ status: 'ok' });
      vi.stubGlobal('$fetch', mockFetch);
      const mockSubtitleStyle = {
        applyPreset: vi.fn(),
        getStyleSnapshot: vi
          .fn()
          .mockReturnValue({ subtitlePreset: 'bold-podcast' })
      };

      const session = useClipEditorSession({
        subtitleStyle: mockSubtitleStyle as any
      });
      session.folderName.value = 'f1';
      session.clipId.value = 'c1';

      session.applyPreset('bold-podcast');
      expect(mockSubtitleStyle.applyPreset).toHaveBeenCalledWith(
        'bold-podcast'
      );
      expect(mockFetch).not.toHaveBeenCalled();

      await session.flushSessionSaves();
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith(
        `${API_BASE}/api/clip-session/f1/c1`,
        expect.objectContaining({
          method: 'PUT',
          body: { style_settings: { subtitlePreset: 'bold-podcast' } }
        })
      );
    });

    it('omits cropMap from style_settings and default-style-settings payloads (ADR-0008)', async () => {
      const mockFetch = vi.fn().mockResolvedValue({ status: 'ok' });
      vi.stubGlobal('$fetch', mockFetch);

      const session = useClipEditorSession();
      session.folderName.value = 'fClean';
      session.clipId.value = 'cClean';
      session.cropMap.value = [{ time: 0, x: 720 }];

      await session.saveStyleSettings();
      const stylePut = mockFetch.mock.calls[0]?.[1]?.body?.style_settings;
      expect(stylePut).toBeDefined();
      expect(stylePut).not.toHaveProperty('cropMap');

      mockFetch.mockClear();
      await session.saveDefaultStyleSettings();
      const defaultPut = mockFetch.mock.calls[0]?.[1]?.body?.settings;
      expect(defaultPut).toBeDefined();
      expect(defaultPut).not.toHaveProperty('cropMap');
    });

    it('routes timeline, history, and cover_config patches through clipSessionClient', async () => {
      const mockFetch = vi.fn().mockResolvedValue({ status: 'ok' });
      vi.stubGlobal('$fetch', mockFetch);

      const mockTimeline: Partial<ReturnType<typeof useTimelineState>> = {
        isSavingLocked: ref(false),
        isSavingHistory: ref(false),
        hasUnsavedHistory: ref(true),
        timelineTracks: ref([
          { id: 'video', name: 'Main Video', type: 'video', items: [] }
        ]),
        timelineUndoStack: ref([
          { tracks: [], transcript: [], selectedId: null }
        ]),
        timelineRedoStack: ref([])
      };
      const mockCover: Partial<ReturnType<typeof useClipperCover>> = {
        coverEnabled: ref(true),
        coverDuration: ref(1.5),
        coverScreenshotTime: ref(2.0),
        coverTextOverlays: ref([
          {
            id: 'c1',
            text: 'Title',
            fontFamily: 'Inter',
            fontSize: 40,
            fontWeight: 900,
            color: '#fff',
            x: 0,
            y: 0
          }
        ]),
        coverXOffset: ref(45),
        coverBackgroundDim: ref(25),
        coverBackgroundBlur: ref(6)
      };

      const session = useClipEditorSession({
        timeline: mockTimeline as ReturnType<typeof useTimelineState>,
        coverState: mockCover as ReturnType<typeof useClipperCover>
      });
      session.folderName.value = 'fRoute';
      session.clipId.value = 'cRoute';

      await session.saveTimelineTracks();
      expect(mockFetch).toHaveBeenLastCalledWith(
        `${API_BASE}/api/clip-session/fRoute/cRoute`,
        {
          method: 'PUT',
          body: {
            timeline: mockTimeline.timelineTracks!.value
          }
        }
      );

      await session.saveHistoryToBackend();
      expect(mockFetch).toHaveBeenLastCalledWith(
        `${API_BASE}/api/clip-session/fRoute/cRoute`,
        {
          method: 'PUT',
          body: {
            history: {
              undo_stack: mockTimeline.timelineUndoStack!.value,
              redo_stack: []
            }
          }
        }
      );
      expect(mockTimeline.hasUnsavedHistory!.value).toBe(false);

      await session.saveCoverConfig();
      expect(mockFetch).toHaveBeenLastCalledWith(
        `${API_BASE}/api/clip-session/fRoute/cRoute`,
        {
          method: 'PUT',
          body: {
            cover_config: {
              enabled: true,
              duration: 1.5,
              screenshotTime: 2.0,
              textOverlays: mockCover.coverTextOverlays!.value,
              xOffset: 45,
              backgroundDim: 25,
              backgroundBlur: 6
            }
          }
        }
      );

      // Clean hydrated history switch issues 0 PUTs without touching stacks
      mockFetch.mockClear();
      session.clipId.value = 'cCleanHydrated';
      session.folderName.value = 'fCleanHydrated';
      expect(mockFetch).not.toHaveBeenCalled();

      // Sequential clip switch across folders saves dirty history once to oldFolder/oldClip
      mockFetch.mockClear();
      mockTimeline.timelineUndoStack!.value = [
        { tracks: [], transcript: [], selectedId: 'x' }
      ];
      session.scheduleSessionSave('history');
      session.clipId.value = 'cNext';
      session.folderName.value = 'fNext';
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith(
        `${API_BASE}/api/clip-session/fCleanHydrated/cCleanHydrated`,
        expect.objectContaining({
          method: 'PUT',
          body: {
            history: {
              undo_stack: [{ tracks: [], transcript: [], selectedId: 'x' }],
              redo_stack: []
            }
          }
        })
      );
    });

    it('flushes dirty domains + history once to outgoing clip on switch and cancels stale timers', async () => {
      vi.useFakeTimers();
      const mockFetch = vi.fn().mockResolvedValue({ status: 'ok' });
      vi.stubGlobal('$fetch', mockFetch);

      const session = useClipEditorSession();
      session.folderName.value = 'oldFolder';
      session.clipId.value = 'oldClip';
      session.fullTranscript.value = [
        { start: 0, duration: 2, text: 'Old clip text' }
      ];

      session.scheduleSessionSave('style_settings');
      session.scheduleSessionSave('transcript');

      // Switching clips flushes dirty domains immediately to outgoing clip & cancels timer
      session.clipId.value = 'newClip';
      session.folderName.value = 'newFolder';

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith(
        `${API_BASE}/api/clip-session/oldFolder/oldClip`,
        expect.objectContaining({
          method: 'PUT',
          body: expect.objectContaining({
            transcript: [{ start: 0, duration: 2, text: 'Old clip text' }],
            style_settings: expect.any(Object)
          })
        })
      );

      // Advancing timers must not issue any stale PUTs to newFolder/newClip
      mockFetch.mockClear();
      await vi.advanceTimersByTimeAsync(2000);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('saveClipSession cancels pending debounced timers without trailing duplicate PUTs', async () => {
      vi.useFakeTimers();
      const mockFetch = vi.fn().mockResolvedValue({ status: 'ok' });
      vi.stubGlobal('$fetch', mockFetch);

      const session = useClipEditorSession();
      session.folderName.value = 'fManual';
      session.clipId.value = 'cManual';

      session.scheduleSessionSave('style_settings');
      await session.saveClipSession(undefined, true);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(2000);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });
  });

  describe('buildRenderSpec and renderClip', () => {
    it('assembles complete RenderSpec payload with safety, timeline, and subtitle data', () => {
      const mockTimeline = {
        timelineTracks: ref([
          { id: 'video', name: 'Video', type: 'video', items: [] }
        ])
      };
      const mockSubtitleStyle = {
        videoLayout: ref('landscape'),
        cropMode: ref('face_tracking'),
        cropPercentX: ref(45),
        splitZoomTop: ref(1.2),
        splitZoomBottom: ref(1.1),
        splitOffsetXTop: ref(5),
        splitOffsetYTop: ref(10),
        splitOffsetXBottom: ref(0),
        splitOffsetYBottom: ref(0),
        toRenderPayload: vi.fn().mockReturnValue({ font: 'Montserrat' })
      };
      const mockAuditor = {
        audioBleepEnabled: ref(true),
        audioBleepSource: ref('mute'),
        customBleepFile: ref(null),
        contentAudit: ref({ flaggedSegments: [{ start: 5, end: 7 }] }),
        bleepPaddingOffset: ref(150),
        bleepMode: ref('full'),
        safetySensitivity: ref('medium'),
        maskingStyle: ref('asterisks')
      };
      const mockJob = {
        jobId: ref('render-job-42'),
        jobError: ref(null)
      };

      const session = useClipEditorSession({
        timeline: mockTimeline as any,
        subtitleStyle: mockSubtitleStyle as any,
        auditor: mockAuditor as any,
        job: mockJob as any
      });

      session.videoFps.value = 60;
      session.fullTranscript.value = [
        { start: 0, duration: 4, text: 'Spec transcript' }
      ];

      const spec = session.buildRenderSpec(2, 'My Final Clip');

      expect(spec).not.toHaveProperty('volume');
      expect(spec).toEqual(
        expect.objectContaining({
          jobId: 'render-job-42',
          hookIndex: 2,
          outputName: 'My Final Clip',
          fps: 60,
          videoLayout: 'landscape',
          cropMode: 'face_tracking',
          cropPercentX: 45,
          splitZoomTop: 1.2,
          splitZoomBottom: 1.1,
          splitOffsetXTop: 5,
          splitOffsetYTop: 10,
          splitOffsetXBottom: 0,
          splitOffsetYBottom: 0,
          subtitlePayload: { font: 'Montserrat' },
          timelineTracks: [
            { id: 'video', name: 'Video', type: 'video', items: [] }
          ],
          transcript: [{ start: 0, duration: 4, text: 'Spec transcript' }],
          cover: expect.objectContaining({
            backgroundDim: 0,
            backgroundBlur: 0
          }),
          safety: expect.objectContaining({
            audioBleepEnabled: true,
            censoredSegments: [{ start: 5, end: 7 }]
          })
        })
      );
    });

    it('sets error when jobId is missing during renderClip', async () => {
      const mockJob = { jobId: ref(null), jobError: ref(null) };
      const mockExport = { renderStatus: ref('idle'), exportClip: vi.fn() };

      const session = useClipEditorSession({
        job: mockJob as any,
        exportState: mockExport as any
      });

      await session.renderClip();

      expect(mockExport.renderStatus.value).toBe('error');
      expect(mockJob.jobError.value).toContain('No active job ID');
      expect(mockExport.exportClip).not.toHaveBeenCalled();
    });

    it('flushes only dirty domains before invoking exportClip during renderClip', async () => {
      const mockFetch = vi.fn().mockResolvedValue({ status: 'ok' });
      vi.stubGlobal('$fetch', mockFetch);
      const job = useClipperJob();
      const exportState = useClipperExport();
      const timeline = useTimelineState();
      timeline.isSavingLocked.value = false;
      job.jobId.value = 'job-render-test';
      job.jobError.value = null;
      exportState.renderStatus.value = 'idle';
      const exportClipSpy = vi
        .fn<typeof exportState.exportClip>()
        .mockResolvedValue(undefined);

      const session = useClipEditorSession({
        job,
        timeline,
        exportState: { ...exportState, exportClip: exportClipSpy }
      });
      session.folderName.value = 'renderFolder';
      session.clipId.value = 'renderClip';
      session.cropMap.value = [{ time: 0, x: 500 }];
      session.fullTranscript.value = [
        { start: 0, duration: 2, text: 'Dirty line' }
      ];
      session.bumpTranscriptRevision();

      await session.renderClip(0, 'Export Clip');

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/clip-session/renderFolder/renderClip'),
        expect.objectContaining({
          method: 'PUT',
          body: {
            transcript: [{ start: 0, duration: 2, text: 'Dirty line' }]
          }
        })
      );
      expect(mockFetch.mock.calls[0]?.[1]?.body).not.toHaveProperty('crop_map');
      expect(exportClipSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          jobId: 'job-render-test',
          outputName: 'Export Clip'
        })
      );
    });

    it('issues 0 PUTs when clean during renderClip and aborts export if dirty flush fails', async () => {
      const mockFetch = vi
        .fn()
        .mockRejectedValueOnce(new Error('Disk write failed'));
      vi.stubGlobal('$fetch', mockFetch);
      const job = useClipperJob();
      const exportState = useClipperExport();
      const timeline = useTimelineState();
      timeline.isSavingLocked.value = false;
      job.jobId.value = 'job-render-clean';
      job.jobError.value = null;
      exportState.renderStatus.value = 'idle';
      const exportClipSpy = vi
        .fn<typeof exportState.exportClip>()
        .mockResolvedValue(undefined);

      const session = useClipEditorSession({
        job,
        timeline,
        exportState: { ...exportState, exportClip: exportClipSpy }
      });
      session.folderName.value = 'renderCleanFolder';
      session.clipId.value = 'renderCleanClip';

      await session.renderClip(0, 'Clean Export');
      expect(mockFetch).not.toHaveBeenCalled();
      expect(exportClipSpy).toHaveBeenCalledTimes(1);

      exportClipSpy.mockClear();
      session.scheduleSessionSave('transcript');
      await session.renderClip(0, 'Failing Export');

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(exportClipSpy).not.toHaveBeenCalled();
      expect(exportState.renderStatus.value).toBe('error');
      expect(job.jobError.value).toBe('Disk write failed');
    });

    it('aborts exportClip and sets renderStatus error when an already in-flight debounced autosave fails', async () => {
      vi.useFakeTimers();
      let rejectPut!: (err: Error) => void;
      const mockFetch = vi.fn().mockImplementation(
        () =>
          new Promise((_, reject) => {
            rejectPut = reject;
          })
      );
      vi.stubGlobal('$fetch', mockFetch);

      const job = useClipperJob();
      const exportState = useClipperExport();
      const timeline = useTimelineState();
      timeline.isSavingLocked.value = false;
      job.jobId.value = 'job-render-inflight';
      job.jobError.value = null;
      exportState.renderStatus.value = 'idle';
      const exportClipSpy = vi
        .fn<typeof exportState.exportClip>()
        .mockResolvedValue(undefined);

      const session = useClipEditorSession({
        job,
        timeline,
        exportState: { ...exportState, exportClip: exportClipSpy }
      });
      session.folderName.value = 'renderInFlightFolder';
      session.clipId.value = 'renderInFlightClip';
      session.fullTranscript.value = [
        { start: 0, duration: 2, text: 'Autosave in-flight line' }
      ];
      session.bumpTranscriptRevision();

      await vi.advanceTimersByTimeAsync(800);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      const renderPromise = session.renderClip(0, 'InFlight Fail Export');
      await nextTick();
      rejectPut(new Error('In-flight autosave failed'));
      await renderPromise;

      expect(exportClipSpy).not.toHaveBeenCalled();
      expect(exportState.renderStatus.value).toBe('error');
      expect(job.jobError.value).toBe('In-flight autosave failed');
    });

    it('pauses playback synchronously before saveScheduler.flush resolves during renderClip', async () => {
      let resolvePut!: (value: { status: string }) => void;
      const mockFetch = vi.fn().mockImplementation(
        () =>
          new Promise(resolve => {
            resolvePut = resolve;
          })
      );
      vi.stubGlobal('$fetch', mockFetch);

      const isPlaying = useState<boolean>('isPlaying', () => false);
      isPlaying.value = true;

      const job = useClipperJob();
      const exportState = useClipperExport();
      const timeline = useTimelineState();
      timeline.isSavingLocked.value = false;
      job.jobId.value = 'job-render-pause';
      job.jobError.value = null;
      exportState.renderStatus.value = 'idle';
      const exportClipSpy = vi
        .fn<typeof exportState.exportClip>()
        .mockResolvedValue(undefined);

      const session = useClipEditorSession({
        job,
        timeline,
        exportState: { ...exportState, exportClip: exportClipSpy }
      });
      session.folderName.value = 'pauseFolder';
      session.clipId.value = 'pauseClip';
      session.fullTranscript.value = [
        { start: 0, duration: 2, text: 'Dirty before pause' }
      ];
      session.bumpTranscriptRevision();

      const renderPromise = session.renderClip(0, 'Paused Export');

      expect(isPlaying.value).toBe(false);
      expect(exportClipSpy).not.toHaveBeenCalled();

      await nextTick();
      resolvePut({ status: 'ok' });
      await renderPromise;

      expect(exportClipSpy).toHaveBeenCalledTimes(1);
    });

    it('bumpTranscriptRevision marks transcript dirty when unlocked and ignores when saving is locked', async () => {
      const mockFetch = vi.fn().mockResolvedValue({ status: 'ok' });
      vi.stubGlobal('$fetch', mockFetch);
      const timeline = useTimelineState();
      timeline.isSavingLocked.value = false;

      const session = useClipEditorSession({ timeline });
      session.folderName.value = 'fTx';
      session.clipId.value = 'cTx';
      session.fullTranscript.value = [{ start: 0, duration: 1, text: 'Line' }];

      try {
        const startRev = session.transcriptRevision.value;
        timeline.isSavingLocked.value = true;
        session.bumpTranscriptRevision();
        expect(session.transcriptRevision.value).toBe(startRev + 1);
        expect(session.hasPendingSessionSaves()).toBe(false);

        timeline.isSavingLocked.value = false;
        session.bumpTranscriptRevision();
        expect(session.transcriptRevision.value).toBe(startRev + 2);
        expect(session.hasPendingSessionSaves()).toBe(true);

        await session.flushSessionSaves();
        expect(mockFetch).toHaveBeenCalledTimes(1);
        expect(mockFetch).toHaveBeenCalledWith(
          `${API_BASE}/api/clip-session/fTx/cTx`,
          expect.objectContaining({
            method: 'PUT',
            body: { transcript: [{ start: 0, duration: 1, text: 'Line' }] }
          })
        );
      } finally {
        timeline.isSavingLocked.value = false;
      }
    });
  });

  describe('undo and redo integration with silent transcript save', () => {
    it('calls timeline undo and schedules silent transcript save', async () => {
      const mockFetch = vi.fn().mockResolvedValue({ status: 'ok' });
      vi.stubGlobal('$fetch', mockFetch);
      const mockTimeline = { undo: vi.fn(), redo: vi.fn() };

      const session = useClipEditorSession({ timeline: mockTimeline as any });
      session.folderName.value = 'fUndo';
      session.clipId.value = 'cUndo';
      session.fullTranscript.value = [
        { start: 0, duration: 1, text: 'Undo me' }
      ];

      session.undo();
      await session.flushSessionSaves();

      expect(mockTimeline.undo).toHaveBeenCalled();
      expect(mockFetch).toHaveBeenCalledWith(
        `${API_BASE}/api/clip-session/fUndo/cUndo`,
        expect.anything()
      );
    });

    it('calls timeline redo and schedules silent transcript save', async () => {
      const mockFetch = vi.fn().mockResolvedValue({ status: 'ok' });
      vi.stubGlobal('$fetch', mockFetch);
      const mockTimeline = { undo: vi.fn(), redo: vi.fn() };

      const session = useClipEditorSession({ timeline: mockTimeline as any });
      session.folderName.value = 'fRedo';
      session.clipId.value = 'cRedo';
      session.fullTranscript.value = [
        { start: 0, duration: 1, text: 'Redo me' }
      ];

      session.redo();
      await session.flushSessionSaves();

      expect(mockTimeline.redo).toHaveBeenCalled();
      expect(mockFetch).toHaveBeenCalledWith(
        `${API_BASE}/api/clip-session/fRedo/cRedo`,
        expect.anything()
      );
    });
  });

  describe('resetSession', () => {
    it('resets all clip-editor-specific state refs', () => {
      const session = useClipEditorSession();
      session.folderName.value = 'activeFolder';
      session.clipId.value = 'activeClip';
      session.hooks.value = [{ theme: 'Hook 1', start: 0, end: 5 }];
      session.activeHook.value = { theme: 'Active Hook', start: 0, end: 5 };
      session.fullTranscript.value = [{ start: 0, duration: 5, text: 'Hello' }];
      session.cropMap.value = [{ time: 1, x: 20 }];

      session.resetSession();

      expect(session.folderName.value).toBeNull();
      expect(session.clipId.value).toBeNull();
      expect(session.hooks.value).toEqual([]);
      expect(session.activeHook.value).toBeNull();
      expect(session.fullTranscript.value).toEqual([]);
      expect(session.cropMap.value).toEqual([]);
    });
  });

  describe('idempotent session activation & openReadyClipInEditor', () => {
    it('detects hydrated session accurately and rejects partial Home dashboard resets', () => {
      const hydratedSession = ref({
        folderName: 'f1',
        clipId: '10_20_clip',
        jobId: 'job-1'
      });
      const jobId = ref<string | null>('job-1');
      const jobStatus = ref('ready');
      const isMediaLoading = ref(false);
      const videoUrl = useState<string | null>('videoUrl', () => null);
      videoUrl.value =
        'http://localhost:8000/assets/clips/f1/10_20_clip/video.mp4';

      const session = useClipEditorSession({
        job: {
          hydratedSession,
          jobId,
          jobStatus,
          isMediaLoading,
          jobError: ref(null)
        } as any
      });

      expect(
        session.isClipSessionHydrated({
          jobId: 'job-1',
          folderName: 'f1',
          clipId: '10_20_clip'
        })
      ).toBe(true);

      // Mismatch clipId -> false
      expect(
        session.isClipSessionHydrated({
          jobId: 'job-1',
          folderName: 'f1',
          clipId: 'other_clip'
        })
      ).toBe(false);

      // Simulate Home initDashboard() partial reset (wipes jobStatus & jobId, keeps folderName/clipId)
      jobStatus.value = 'idle';
      jobId.value = null;
      session.folderName.value = 'f1';
      session.clipId.value = '10_20_clip';

      expect(
        session.isClipSessionHydrated({
          folderName: 'f1',
          clipId: '10_20_clip'
        })
      ).toBe(false);
    });

    it('coalesces concurrent loadReadyClipIntoEditor calls for the same clip and skips re-polling in activateClipSession', async () => {
      let resolveLoad!: () => void;
      const loadPromise = new Promise<void>(resolve => {
        resolveLoad = resolve;
      });
      const jobId = ref<string | null>('job-1');
      const jobStatus = ref('idle');
      const isMediaLoading = ref(false);
      const hydratedSession = ref<any>(null);
      const startPolling = vi.fn();
      const isPollingJob = vi.fn().mockReturnValue(false);
      const loadReadySpy = vi.fn().mockImplementation(async () => {
        await loadPromise;
        jobStatus.value = 'ready';
        hydratedSession.value = {
          folderName: 'f1',
          clipId: '10_20_clip',
          jobId: 'job-1'
        };
      });
      const videoUrl = useState<string | null>('videoUrl', () => null);
      videoUrl.value =
        'http://localhost:8000/assets/clips/f1/10_20_clip/video.mp4';

      const mockLibrary = {
        cachedVideos: ref([]),
        savedHooks: ref([]),
        setLastClip: vi.fn()
      };

      const session = useClipEditorSession({
        job: {
          jobId,
          jobStatus,
          isMediaLoading,
          hydratedSession,
          startPolling,
          isPollingJob,
          loadReadyClipIntoEditor: loadReadySpy,
          jobError: ref(null)
        } as any,
        library: mockLibrary as any
      });

      const p1 = session.loadReadyClipIntoEditor('f1', '10_20_clip');
      const p2 = session.loadReadyClipIntoEditor('f1', '10_20_clip');
      expect(loadReadySpy).toHaveBeenCalledTimes(1);

      resolveLoad();
      await Promise.all([p1, p2]);
      expect(mockLibrary.setLastClip).toHaveBeenCalledTimes(1);

      // Already hydrated -> activateClipSession returns without polling
      const resHydrated = await session.activateClipSession({
        jobId: 'job-1',
        folderName: 'f1',
        clipId: '10_20_clip'
      });
      expect(resHydrated.action).toBe('already_hydrated');
      expect(startPolling).not.toHaveBeenCalled();

      // Active extraction poller -> activateClipSession reuses poller without restarting
      hydratedSession.value = null;
      isPollingJob.mockReturnValue(true);
      const resPolling = await session.activateClipSession({
        jobId: 'job-2',
        folderName: 'f1'
      });
      expect(resPolling.action).toBe('already_polling');
      expect(startPolling).not.toHaveBeenCalled();
    });

    it('openReadyClipInEditor loads once, sets lastClip once, and pushes standardized query with clip_id', async () => {
      const jobId = ref<string | null>('job-open-1');
      const jobStatus = ref('idle');
      const isMediaLoading = ref(false);
      const isNavigatingToEditor = ref(false);
      const hydratedSession = ref<any>(null);
      const loadReadySpy = vi.fn().mockResolvedValue(undefined);
      const setLastClipSpy = vi.fn();
      const pushSpy = vi.fn().mockResolvedValue(undefined);

      const session = useClipEditorSession({
        job: {
          jobId,
          jobStatus,
          isMediaLoading,
          isNavigatingToEditor,
          hydratedSession,
          loadReadyClipIntoEditor: loadReadySpy,
          jobError: ref(null)
        } as any,
        library: {
          cachedVideos: ref([]),
          savedHooks: ref([{ start: 10, end: 25, theme: 'Saved Hook' }]),
          setLastClip: setLastClipSpy
        } as any
      });

      const ok = await session.openReadyClipInEditor(
        {
          folder_name: 'f1',
          clip_id: '8_25_clip',
          theme: 'Clip Theme',
          title: 'Source Title',
          thumbnail_url: '/thumb.jpg'
        },
        { push: pushSpy },
        { minDelayMs: 0 }
      );

      expect(ok).toBe(true);
      expect(isNavigatingToEditor.value).toBe(true);
      expect(loadReadySpy).toHaveBeenCalledTimes(1);
      expect(setLastClipSpy).toHaveBeenCalledTimes(1);
      expect(pushSpy).toHaveBeenCalledWith({
        path: '/editor',
        query: {
          job_id: 'job-open-1',
          folder: 'f1',
          clip_id: '8_25_clip',
          hook_index: 0,
          tab: 'saved'
        }
      });
    });

    function setupOpenReadySession() {
      const baseJob = useClipperJob();
      const baseLibrary = useCachedLibrary();
      const videoUrl = useState<string | null>('videoUrl', () => null);
      const folderName = useState<string | null>('folderName', () => null);
      const clipId = useState<string | null>('clipId', () => null);
      baseJob.jobId.value = 'job-open-2';
      baseJob.jobStatus.value = 'idle';
      baseJob.isMediaLoading.value = false;
      baseJob.isNavigatingToEditor.value = false;
      baseJob.hydratedSession.value = null;
      baseLibrary.cachedVideos.value = [];
      baseLibrary.savedHooks.value = [];
      videoUrl.value = null;
      folderName.value = null;
      clipId.value = null;

      const loadReadySpy = vi.fn<typeof baseJob.loadReadyClipIntoEditor>();
      const setLastClipSpy = vi.fn<typeof baseLibrary.setLastClip>();
      const pushSpy = vi.fn().mockResolvedValue(undefined);
      const session = useClipEditorSession({
        job: { ...baseJob, loadReadyClipIntoEditor: loadReadySpy },
        library: { ...baseLibrary, setLastClip: setLastClipSpy }
      });

      return { baseJob, videoUrl, loadReadySpy, pushSpy, session };
    }

    it('sets job.isNavigatingToEditor synchronously while loadReadyClipIntoEditor is pending and restores false on error', async () => {
      const { baseJob, loadReadySpy, pushSpy, session } =
        setupOpenReadySession();
      let rejectLoad!: (err: Error) => void;
      loadReadySpy.mockImplementationOnce(
        () =>
          new Promise<void>((_, reject) => {
            rejectLoad = reject;
          })
      );

      const pendingOpen = session.openReadyClipInEditor(
        { folder_name: 'f1', clip_id: '8_25_clip' },
        { push: pushSpy },
        { minDelayMs: 0 }
      );

      expect(baseJob.isNavigatingToEditor.value).toBe(true);

      await vi.waitFor(() => {
        expect(loadReadySpy).toHaveBeenCalledTimes(1);
      });

      rejectLoad(new Error('network error'));
      expect(await pendingOpen).toBe(false);
      expect(baseJob.isNavigatingToEditor.value).toBe(false);
      expect(pushSpy).not.toHaveBeenCalled();
    });

    it('keeps isNavigatingToEditor false on the already-hydrated fast path without reloading or showing overlay', async () => {
      const { baseJob, videoUrl, loadReadySpy, pushSpy, session } =
        setupOpenReadySession();
      baseJob.hydratedSession.value = {
        folderName: 'f1',
        clipId: '8_25_clip',
        jobId: 'job-open-2'
      };
      baseJob.jobStatus.value = 'ready';
      videoUrl.value =
        'http://localhost:8000/assets/clips/f1/8_25_clip/video.mp4';
      baseJob.isNavigatingToEditor.value = false;

      const ok = await session.openReadyClipInEditor(
        { folder_name: 'f1', clip_id: '8_25_clip' },
        { push: pushSpy }
      );

      expect(ok).toBe(true);
      expect(loadReadySpy).not.toHaveBeenCalled();
      expect(baseJob.isNavigatingToEditor.value).toBe(false);
      expect(pushSpy).toHaveBeenCalledTimes(1);
    });

    it('defaults minDelayMs to 0 and flushes dirty outgoing clip before loading new clip', async () => {
      vi.useFakeTimers();
      const events: string[] = [];
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        events.push(`put:${url}`);
        return { status: 'ok' };
      });
      vi.stubGlobal('$fetch', mockFetch);

      const { baseJob, loadReadySpy, pushSpy, session } =
        setupOpenReadySession();
      session.folderName.value = 'f1';
      session.clipId.value = 'clip_a';
      session.scheduleSessionSave('style_settings');

      loadReadySpy.mockImplementationOnce(async (_f, id) => {
        events.push(`load:${id}`);
      });

      const ok = await session.openReadyClipInEditor(
        { folder_name: 'f1', clip_id: 'clip_b' },
        { push: pushSpy }
      );

      expect(ok).toBe(true);
      expect(events).toEqual([
        `put:${API_BASE}/api/clip-session/f1/clip_a`,
        'load:clip_b'
      ]);
      expect(pushSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('useClipperExport cache invalidation', () => {
    it('invalidates readyClips cache when render SSE stream emits done', async () => {
      const cache = getWorkspaceCatalogCache();
      cache.prime(CATALOG_KEYS.readyClips, [
        { clip_id: 'old-clip', folder_name: 'f-render' }
      ]);

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          body: {
            getReader: () => {
              let sent = false;
              return {
                read: () => {
                  if (sent) {
                    return Promise.resolve({ done: true, value: undefined });
                  }
                  sent = true;
                  const sse =
                    'data: {"stage":"done","percent":100,"outputUrl":"/static/output/final.mp4"}\n\n';
                  return Promise.resolve({
                    done: false,
                    value: new TextEncoder().encode(sse)
                  });
                }
              };
            }
          }
        })
      );

      const { exportClip, renderStatus } = useClipperExport();
      await exportClip({
        jobId: 'job-sse-done',
        hookIndex: 0,
        fps: 30,
        videoLayout: 'vertical',
        cropMode: 'face_tracking',
        cropPercentX: 50,
        timelineTracks: [],
        transcript: []
      });

      expect(renderStatus.value).toBe('done');
      expect(cache.hasFresh(CATALOG_KEYS.readyClips)).toBe(false);
    });
  });
});
