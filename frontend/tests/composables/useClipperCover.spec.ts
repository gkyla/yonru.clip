// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { nextTick } from 'vue';
import { useClipperCover } from '../../app/composables/useClipperCover';
import { useClipperJob } from '../../app/composables/useClipperJob';
import { useState } from '#imports';

describe('useClipperCover Composable', () => {
  beforeEach(() => {
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url: string) => {
        if (url.includes('/api/cover/screenshot')) {
          return Promise.resolve({
            status: 'ok',
            timestamp: 12.5,
            cover_url: '/assets/clips/folderA/clipA/cover.jpg'
          });
        }
        return Promise.resolve({});
      })
    );
  });

  it('reproduces Bug 1: toggleCover does not get stuck in isCapturingCover and invokes onSaveCoverConfig callback', async () => {
    const onSaveCoverConfig = vi.fn().mockResolvedValue(undefined);
    const cover = useClipperCover({ onSaveCoverConfig });
    const jobId = useState<string | null>('jobId');
    jobId.value = 'test-job-123';

    cover.coverEnabled.value = false;
    cover.coverUrl.value = null;
    cover.isCapturingCover.value = false;

    await cover.toggleCover();

    expect(cover.isCapturingCover.value).toBe(false);
    expect(cover.coverEnabled.value).toBe(true);
    expect(cover.coverUrl.value).toContain('cover.jpg');
    expect(onSaveCoverConfig).toHaveBeenCalledTimes(1);
  });

  it('reproduces Bug 2: loading a clip with cover config in session populates useClipperCover state seamlessly', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url: string) => {
        if (url.includes('/api/load-ready-clip')) {
          return Promise.resolve({
            job_id: 'test-job-ready',
            status: 'ready',
            clip: { duration: 120, start: 0, end: 120, theme: 'Clip Theme' },
            hooks: [],
            saved_hooks: [],
            fps: 30,
            session: {
              folder_name: 'folderA',
              clip_id: '2253_2377_clip',
              transcript: [],
              style_settings: {},
              timeline: [],
              history: { undo_stack: [], redo_stack: [] },
              cover_config: {
                enabled: true,
                duration: 1.5,
                screenshotTime: 40.1,
                textOverlays: [
                  {
                    id: 'overlay-1',
                    text: 'KEBANYAKAN DUDUK BIKIN VARISES?',
                    x: 200,
                    y: 1200,
                    fontSize: 65,
                    fontFamily: 'Lilita One',
                    fontWeight: 900,
                    color: '#ffea00'
                  }
                ],
                xOffset: 45
              },
              crop_map: [],
              cover_url: '/assets/clips/folderA/2253_2377_clip/cover.jpg'
            }
          });
        }
        return Promise.resolve({});
      })
    );

    const job = useClipperJob();
    const cover = useClipperCover();

    await job.loadReadyClipIntoEditor('folderA', '2253_2377_clip');
    await nextTick();

    // The cover composable must reflect the loaded cover slide
    expect(cover.coverEnabled.value).toBe(true);
    expect(cover.coverUrl.value).toContain(
      '/assets/clips/folderA/2253_2377_clip/cover.jpg'
    );
    expect(cover.coverDuration.value).toBe(1.5);
    expect(cover.coverBackgroundDim.value).toBe(0);
    expect(cover.coverBackgroundBlur.value).toBe(0);
    expect(cover.coverTextOverlays.value.length).toBe(1);
    expect(cover.coverTextOverlays.value[0]?.text).toBe(
      'KEBANYAKAN DUDUK BIKIN VARISES?'
    );
  });

  it('hydrates and clamps backdrop dim and blur and clears picking mode across loads', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url: string) => {
        if (url.includes('/api/load-ready-clip')) {
          return Promise.resolve({
            job_id: 'test-job-backdrop',
            status: 'ready',
            clip: { duration: 60, start: 0, end: 60, theme: 'Backdrop Test' },
            hooks: [],
            saved_hooks: [],
            fps: 30,
            session: {
              folder_name: 'folderB',
              clip_id: 'clip_backdrop',
              transcript: [],
              style_settings: {},
              timeline: [],
              history: { undo_stack: [], redo_stack: [] },
              cover_config: {
                enabled: true,
                duration: 2.0,
                screenshotTime: 5.0,
                textOverlays: [],
                xOffset: 30,
                backgroundDim: 95,
                backgroundBlur: 14
              },
              crop_map: [],
              cover_url: '/assets/clips/folderB/clip_backdrop/cover.jpg'
            }
          });
        }
        return Promise.resolve({});
      })
    );

    const job = useClipperJob();
    const cover = useClipperCover();
    cover.isPickingCoverFrame.value = true;

    await job.loadReadyClipIntoEditor('folderB', 'clip_backdrop');
    await nextTick();

    expect(cover.coverBackgroundDim.value).toBe(80);
    expect(cover.coverBackgroundBlur.value).toBe(14);
    expect(cover.isPickingCoverFrame.value).toBe(false);
  });

  it('resetCoverState and deleteCover reset backdrop, offset, selection, picking state, and persist config', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({ status: 'ok' });
    vi.stubGlobal('$fetch', fetchSpy);
    const onSaveCoverConfig = vi.fn().mockResolvedValue(undefined);
    const cover = useClipperCover({ onSaveCoverConfig });

    useState<string | null>('folderName').value = 'folderR';
    useState<string | null>('clipId').value = 'clipR';

    cover.coverEnabled.value = true;
    cover.coverDuration.value = 3.2;
    cover.coverXOffset.value = 18;
    cover.coverBackgroundDim.value = 45;
    cover.coverBackgroundBlur.value = 12;
    cover.isPickingCoverFrame.value = true;
    cover.coverTextOverlays.value = [
      {
        id: 'ov-1',
        text: 'TITLE',
        fontFamily: 'Montserrat',
        fontSize: 90,
        fontWeight: 900,
        color: '#FFFFFF',
        x: 200,
        y: 300
      }
    ];
    cover.activeCoverTextId.value = 'ov-1';

    cover.resetCoverState();
    expect(cover.coverBackgroundDim.value).toBe(0);
    expect(cover.coverBackgroundBlur.value).toBe(0);
    expect(cover.coverXOffset.value).toBe(50);
    expect(cover.activeCoverTextId.value).toBeNull();
    expect(cover.isPickingCoverFrame.value).toBe(false);

    // Re-populate and run deleteCover
    cover.coverEnabled.value = true;
    cover.coverUrl.value = '/assets/clips/folderR/clipR/cover.jpg';
    cover.coverDuration.value = 2.5;
    cover.coverXOffset.value = 25;
    cover.coverBackgroundDim.value = 50;
    cover.coverBackgroundBlur.value = 8;
    cover.isPickingCoverFrame.value = true;
    cover.coverTextOverlays.value = [
      {
        id: 'ov-2',
        text: 'SECOND',
        fontFamily: 'Montserrat',
        fontSize: 90,
        fontWeight: 900,
        color: '#FFFFFF',
        x: 100,
        y: 200
      }
    ];
    cover.activeCoverTextId.value = 'ov-2';

    await cover.deleteCover();

    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/api/cover/folderR/clipR'),
      { method: 'DELETE' }
    );
    expect(cover.coverUrl.value).toBeNull();
    expect(cover.coverEnabled.value).toBe(false);
    expect(cover.coverDuration.value).toBe(1.0);
    expect(cover.coverXOffset.value).toBe(50);
    expect(cover.coverBackgroundDim.value).toBe(0);
    expect(cover.coverBackgroundBlur.value).toBe(0);
    expect(cover.coverTextOverlays.value).toEqual([]);
    expect(cover.activeCoverTextId.value).toBeNull();
    expect(cover.isPickingCoverFrame.value).toBe(false);
    expect(onSaveCoverConfig).toHaveBeenCalledTimes(1);
  });

  it('duplicates active text overlay with fresh id and non-overlapping offset and selects it', () => {
    const cover = useClipperCover();
    cover.coverTextOverlays.value = [
      {
        id: 'ov-src',
        text: 'HOOK HEADER',
        fontFamily: 'Bebas Neue',
        fontSize: 110,
        fontWeight: 700,
        color: '#ffd700',
        strokeColor: '#000000',
        strokeWidth: 4,
        showStroke: true,
        textTransform: 'uppercase',
        rotation: -6,
        showBackground: true,
        backgroundColor: '#111111',
        backgroundOpacity: 0.85,
        backgroundPadding: 24,
        x: 140,
        y: 420
      }
    ];
    cover.activeCoverTextId.value = 'ov-src';

    const duplicated = cover.duplicateCoverText('ov-src');

    expect(duplicated).not.toBeNull();
    expect(cover.coverTextOverlays.value.length).toBe(2);
    expect(duplicated!.id).not.toBe('ov-src');
    expect(duplicated!.text).toBe('HOOK HEADER');
    expect(duplicated!.color).toBe('#ffd700');
    expect(duplicated!.rotation).toBe(-6);
    expect(duplicated!.backgroundColor).toBe('#111111');
    expect(duplicated!.x).not.toBe(140);
    expect(duplicated!.y).not.toBe(420);
    expect(cover.activeCoverTextId.value).toBe(duplicated!.id);
  });

  it('visually centers top-left anchored overlay instead of placing top-left at canvas midpoint', () => {
    const cover = useClipperCover();
    cover.coverTextOverlays.value = [
      {
        id: 'ov-center',
        text: 'CENTER ME',
        fontFamily: 'Montserrat',
        fontSize: 100,
        fontWeight: 900,
        color: '#ffffff',
        backgroundPadding: 20,
        x: 50,
        y: 80
      }
    ];
    cover.activeCoverTextId.value = 'ov-center';

    cover.centerCoverText('ov-center', { width: 400, height: 150 });
    expect(cover.coverTextOverlays.value[0]?.x).toBe(340);
    expect(cover.coverTextOverlays.value[0]?.y).toBe(885);

    // Fallback estimation without explicit measured size still centers above midpoint (<540, <960)
    cover.centerCoverText('ov-center');
    const estimated = cover.coverTextOverlays.value[0]!;
    expect(estimated.x).toBeGreaterThanOrEqual(0);
    expect(estimated.x).toBeLessThan(540);
    expect(estimated.y).toBeGreaterThanOrEqual(0);
    expect(estimated.y).toBeLessThan(960);
  });

  it('saves and applies default cover style for the currently selected overlay only', async () => {
    const putCalls: Array<{
      style: {
        color?: string;
        fontFamily?: string;
        thumbnailDuration?: number;
      };
    }> = [];
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation(
        (
          url: string,
          opts?: {
            method?: string;
            body?: {
              style: {
                color?: string;
                fontFamily?: string;
                thumbnailDuration?: number;
              };
            };
          }
        ) => {
          if (
            url.includes('/api/default-cover-style') &&
            opts?.method === 'PUT' &&
            opts.body
          ) {
            putCalls.push(opts.body);
            return Promise.resolve({ status: 'ok' });
          }
          return Promise.resolve({});
        }
      )
    );

    const cover = useClipperCover();
    cover.coverDuration.value = 2.0;
    cover.coverTextOverlays.value = [
      {
        id: 'ov-first',
        text: 'FIRST',
        fontFamily: 'Montserrat',
        fontSize: 80,
        fontWeight: 900,
        color: '#ffffff',
        strokeColor: '#000000',
        strokeWidth: 4,
        showStroke: true,
        textTransform: 'uppercase',
        rotation: 0,
        showBackground: false,
        backgroundColor: '#000000',
        backgroundOpacity: 0.7,
        backgroundPadding: 20,
        x: 100,
        y: 200
      },
      {
        id: 'ov-second',
        text: 'SECOND',
        fontFamily: 'Outfit',
        fontSize: 120,
        fontWeight: 700,
        color: '#ffd700',
        strokeColor: '#111111',
        strokeWidth: 8,
        showStroke: true,
        opacity: 0.85,
        lineHeight: 1.4,
        letterSpacing: 4,
        align: 'left',
        shadowBlur: 0,
        shadowColor: '#222222',
        shadowOpacity: 0.75,
        shadowOffsetX: 2,
        shadowOffsetY: 6,
        textTransform: 'capitalize',
        rotation: 5,
        showBackground: true,
        backgroundColor: '#10b981',
        backgroundOpacity: 0.9,
        backgroundPadding: 30,
        x: 120,
        y: 600
      }
    ];
    cover.activeCoverTextId.value = 'ov-second';

    await cover.saveDefaultCoverStyle();

    expect(putCalls.length).toBe(1);
    expect(putCalls[0]?.style.color).toBe('#ffd700');
    expect(putCalls[0]?.style.fontFamily).toBe('Outfit');
    expect(putCalls[0]?.style.thumbnailDuration).toBe(2.0);

    // Mutate second overlay and select it, then applyDefaultCoverStyle
    cover.coverTextOverlays.value[1]!.color = '#ff0000';
    cover.coverTextOverlays.value[0]!.color = '#123456';
    cover.activeCoverTextId.value = 'ov-second';

    cover.applyDefaultCoverStyle();

    expect(cover.coverTextOverlays.value[1]?.color).toBe('#ffd700');
    expect(cover.coverTextOverlays.value[1]?.opacity).toBe(0.85);
    expect(cover.coverTextOverlays.value[1]?.lineHeight).toBe(1.4);
    expect(cover.coverTextOverlays.value[1]?.letterSpacing).toBe(4);
    expect(cover.coverTextOverlays.value[1]?.align).toBe('left');
    expect(cover.coverTextOverlays.value[1]?.shadowBlur).toBe(0);
    expect(cover.coverTextOverlays.value[0]?.color).toBe('#123456');

    // New overlay created when no existing overlays exist inherits saved defaultCoverStyle (including shadow OFF)
    cover.coverTextOverlays.value = [];
    cover.addCoverText();
    expect(cover.coverTextOverlays.value[0]?.shadowBlur).toBe(0);
    expect(cover.coverTextOverlays.value[0]?.lineHeight).toBe(1.4);
    expect(cover.coverTextOverlays.value[0]?.letterSpacing).toBe(4);
    expect(cover.coverTextOverlays.value[0]?.opacity).toBe(0.85);
    expect(cover.coverTextOverlays.value[0]?.align).toBe('left');
  });

  it('clears isPickingCoverFrame when captureScreenshot succeeds', async () => {
    const cover = useClipperCover();
    useState<string | null>('jobId').value = 'job-pick-ok';
    cover.isPickingCoverFrame.value = true;

    await cover.captureScreenshot(7.5);

    expect(cover.isPickingCoverFrame.value).toBe(false);
    expect(cover.coverUrl.value).toContain('cover.jpg');
  });

  it('auto-adds 1 centered default cover text overlay on fresh captureScreenshot and stays on cover tab', async () => {
    const cover = useClipperCover();
    useState<string | null>('jobId').value = 'job-fresh-capture';
    cover.coverUrl.value = null;
    cover.coverEnabled.value = false;
    cover.coverTextOverlays.value = [];
    cover.activeCoverTextId.value = null;
    cover.defaultCoverStyle.value = null;
    cover.activeCoverPanelTab.value = 'cover';

    await cover.captureScreenshot(7.5);

    expect(cover.coverTextOverlays.value).toHaveLength(1);
    const created = cover.coverTextOverlays.value[0];
    expect(created).toBeDefined();
    expect(created?.text).toBe('YOUR TEXT');
    expect(cover.activeCoverTextId.value).toBe(created?.id);
    expect(created?.x).toBe(250);
    expect(created?.y).toBe(885);
    expect(created!.x).toBeLessThan(540);
    expect(created!.y).toBeLessThan(960);
    expect(cover.activeCoverPanelTab.value).toBe('cover');
  });

  it('auto-adds 1 centered overlay inheriting defaultCoverStyle during fresh toggleCover', async () => {
    const onSaveCoverConfig = vi.fn().mockResolvedValue(undefined);
    const cover = useClipperCover({ onSaveCoverConfig });
    useState<string | null>('jobId').value = 'job-fresh-toggle';
    cover.coverEnabled.value = false;
    cover.coverUrl.value = null;
    cover.coverTextOverlays.value = [];
    cover.activeCoverTextId.value = null;
    cover.activeCoverPanelTab.value = 'cover';
    cover.defaultCoverStyle.value = {
      fontFamily: 'Outfit',
      color: '#ffd700',
      shadowBlur: 0
    };

    await cover.toggleCover();

    expect(onSaveCoverConfig).toHaveBeenCalledTimes(1);
    expect(cover.coverTextOverlays.value).toHaveLength(1);
    const created = cover.coverTextOverlays.value[0];
    expect(created?.text).toBe('YOUR TEXT');
    expect(created?.fontFamily).toBe('Outfit');
    expect(created?.color).toBe('#ffd700');
    expect(created?.shadowBlur).toBe(0);
    expect(created!.x).toBeLessThan(540);
    expect(created!.y).toBeLessThan(960);
    expect(cover.activeCoverTextId.value).toBe(created?.id);
    expect(cover.activeCoverPanelTab.value).toBe('cover');
  });

  it('does not auto-add text overlay when captureScreenshot fails', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockRejectedValue(new Error('Network error'))
    );
    const cover = useClipperCover();
    useState<string | null>('jobId').value = 'job-fail-capture';
    cover.coverUrl.value = null;
    cover.coverEnabled.value = false;
    cover.coverTextOverlays.value = [];
    cover.activeCoverTextId.value = null;
    cover.defaultCoverStyle.value = null;
    cover.activeCoverPanelTab.value = 'cover';

    await cover.captureScreenshot(5.0);

    expect(cover.coverUrl.value).toBeNull();
    expect(cover.coverTextOverlays.value).toEqual([]);
    expect(cover.activeCoverTextId.value).toBeNull();
  });

  it('does not re-add deleted text overlays when replacing an existing cover frame', async () => {
    const cover = useClipperCover();
    useState<string | null>('jobId').value = 'job-replace-frame';
    cover.coverUrl.value = 'http://localhost:8000/assets/clips/a/b/cover.jpg';
    cover.coverEnabled.value = true;
    cover.coverTextOverlays.value = [];
    cover.activeCoverTextId.value = null;
    cover.defaultCoverStyle.value = null;
    cover.activeCoverPanelTab.value = 'cover';

    await cover.captureScreenshot(10.0);

    expect(cover.coverUrl.value).toContain(
      '/assets/clips/folderA/clipA/cover.jpg'
    );
    expect(cover.coverTextOverlays.value).toEqual([]);
    expect(cover.activeCoverTextId.value).toBeNull();
  });

  it('does not duplicate existing text overlays on fresh cover capture', async () => {
    const cover = useClipperCover();
    useState<string | null>('jobId').value = 'job-existing-overlay';
    cover.coverUrl.value = null;
    cover.coverEnabled.value = false;
    cover.defaultCoverStyle.value = null;
    cover.activeCoverPanelTab.value = 'cover';
    cover.coverTextOverlays.value = [
      {
        id: 'existing-1',
        text: 'KEEP ME',
        fontFamily: 'Montserrat',
        fontSize: 100,
        fontWeight: 900,
        color: '#ffffff',
        x: 100,
        y: 200
      }
    ];
    cover.activeCoverTextId.value = 'existing-1';

    await cover.captureScreenshot(4.0);

    expect(cover.coverTextOverlays.value).toHaveLength(1);
    expect(cover.coverTextOverlays.value[0]?.id).toBe('existing-1');
  });

  it('resets activeCoverPanelTab to cover on resetCoverState, deleteCover, and clip load', async () => {
    const fetchSpy = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/load-ready-clip')) {
        return Promise.resolve({
          job_id: 'job-load-tabs',
          status: 'ready',
          clip: { duration: 60, start: 0, end: 60, theme: 'Tab Reset' },
          hooks: [],
          saved_hooks: [],
          fps: 30,
          session: {
            folder_name: 'folderT',
            clip_id: 'clipT',
            transcript: [],
            style_settings: {},
            timeline: [],
            history: { undo_stack: [], redo_stack: [] },
            cover_config: {
              enabled: true,
              duration: 1.5,
              screenshotTime: 5.0,
              textOverlays: [],
              xOffset: 50
            },
            crop_map: [],
            cover_url: '/assets/clips/folderT/clipT/cover.jpg'
          }
        });
      }
      return Promise.resolve({ status: 'ok' });
    });
    vi.stubGlobal('$fetch', fetchSpy);

    const cover = useClipperCover();
    const job = useClipperJob();
    useState<string | null>('folderName').value = 'folderT';
    useState<string | null>('clipId').value = 'clipT';

    cover.activeCoverPanelTab.value = 'styling';
    cover.resetCoverState();
    expect(cover.activeCoverPanelTab.value).toBe('cover');

    cover.activeCoverPanelTab.value = 'styling';
    cover.coverUrl.value = '/assets/clips/folderT/clipT/cover.jpg';
    await cover.deleteCover();
    expect(cover.activeCoverPanelTab.value).toBe('cover');

    cover.activeCoverPanelTab.value = 'styling';
    await job.loadReadyClipIntoEditor('folderT', 'clipT');
    expect(cover.activeCoverPanelTab.value).toBe('cover');

    // Also resets when clip session has no cover_config
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation((url: string) => {
        if (url.includes('/api/load-ready-clip')) {
          return Promise.resolve({
            job_id: 'job-load-no-cover',
            status: 'ready',
            clip: { duration: 60, start: 0, end: 60, theme: 'No Cover' },
            hooks: [],
            saved_hooks: [],
            fps: 30,
            session: {
              folder_name: 'folderT',
              clip_id: 'clipT2',
              transcript: [],
              style_settings: {},
              timeline: [],
              history: { undo_stack: [], redo_stack: [] },
              cover_config: null,
              crop_map: []
            }
          });
        }
        return Promise.resolve({ status: 'ok' });
      })
    );

    cover.activeCoverPanelTab.value = 'styling';
    await job.loadReadyClipIntoEditor('folderT', 'clipT2');
    expect(cover.activeCoverPanelTab.value).toBe('cover');
  });
});
