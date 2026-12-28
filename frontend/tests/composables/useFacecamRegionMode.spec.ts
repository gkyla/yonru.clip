// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { effectScope, nextTick } from 'vue';
import type { FacecamBox, VideoLayoutMode } from '@yonru/remotion';
import {
  buildCornerPresetFacecamBox,
  clampFacecamBox,
  computeFacecamHeightForWidth,
  computeFacecamPaneCropGuide,
  computeFacecamPixelAspect,
  computeGamingTopPaneAspect,
  formatFacecamAspectLabel,
  resizeFacecamBoxByHandle,
  useFacecamRegionMode
} from '../../app/composables/useFacecamRegionMode';
import type { FacecamAspectPreset } from '../../app/types/clipper';
import type { HttpFetcher } from '../../app/utils/clipSessionClient';
import type { TimelineTrackItem } from '../../app/types/clipper';

function resetFacecamTestState() {
  useState<VideoLayoutMode>('videoLayout', () => 'vertical').value = 'vertical';
  useState<boolean>('isPlaying', () => false).value = false;
  useState<TimelineTrackItem | null>('selectedTimelineItem', () => null).value =
    null;
  useState<string | null>('folderName', () => null).value = null;
  useState<string | null>('clipId', () => null).value = null;
  useState<FacecamBox | null>('facecamBox', () => null).value = null;
  useState<FacecamBox | null>('sourceFacecamBox', () => null).value = null;
  useState<string | null>('hydratedSourceFacecamFolder', () => null).value =
    null;
  useState<boolean>('coverEditMode', () => false).value = false;
  useState<boolean>('splitFramingMode', () => false).value = false;
  useState<boolean>('isSwitchingClip', () => false).value = false;
  useState<string>('renderStatus', () => 'idle').value = 'idle';
  useState<string | null>('outputUrl', () => null).value = null;
  useState<boolean>('facecamRegionEditMode', () => false).value = false;
  useState<FacecamBox | null>('facecamRegionDraft', () => null).value = null;
  useState<FacecamAspectPreset>(
    'facecamRegionAspectPreset',
    () => 'free'
  ).value = 'free';
  useState<number>('gamingSplitRatio', () => 0.35).value = 0.35;
  useState<string | null>('facecamRegionSaveError', () => null).value = null;
  useState<boolean>('isRedetectingFacecamBox', () => false).value = false;
  useState<string | null>('facecamRegionNotice', () => null).value = null;
}

describe('useFacecamRegionMode', () => {
  beforeEach(() => {
    resetFacecamTestState();
  });

  it('supports freeform [0.08..0.75]x[0.08..0.85] clamping, optional aspect locking, and flush corner snaps preserving size', () => {
    expect(computeFacecamHeightForWidth(0.25, 1920, 1080)).toBeCloseTo(0.25, 4);
    // On a 4:3 source (1440x1080), a 16:9 region has height = w * (4/3) / (16/9) = w * 0.75
    expect(computeFacecamHeightForWidth(0.4, 1440, 1080)).toBeCloseTo(0.3, 4);

    // Freeform clamping preserves independent width and height down to 0.08
    const freeBox = clampFacecamBox(
      { x: 0.9, y: 0.85, w: 0.14, h: 0.24 },
      1920,
      1080
    );
    expect(freeBox.w).toBeCloseTo(0.14, 4);
    expect(freeBox.h).toBeCloseTo(0.24, 4);
    expect(freeBox.x + freeBox.w).toBeLessThanOrEqual(1);
    expect(freeBox.y + freeBox.h).toBeLessThanOrEqual(1);

    const tinyFree = clampFacecamBox(
      { x: 0, y: 0, w: 0.03, h: 0.04 },
      1920,
      1080
    );
    expect(tinyFree.w).toBe(0.08);
    expect(tinyFree.h).toBe(0.08);

    // Explicit pixel aspect lock enforces 16:9
    const locked = clampFacecamBox(
      { x: 0.9, y: 0.85, w: 0.3, h: 0.5 },
      1920,
      1080,
      16 / 9
    );
    expect(locked.w).toBeCloseTo(locked.h, 3);
    expect(locked.x + locked.w).toBeLessThanOrEqual(1);
    expect(locked.y + locked.h).toBeLessThanOrEqual(1);

    // Flush corner snaps preserve custom non-16:9 width and height
    const tl = buildCornerPresetFacecamBox(
      'tl',
      { w: 0.12, h: 0.22 },
      1920,
      1080
    );
    const tr = buildCornerPresetFacecamBox(
      'tr',
      { w: 0.12, h: 0.22 },
      1920,
      1080
    );
    const bl = buildCornerPresetFacecamBox(
      'bl',
      { w: 0.12, h: 0.22 },
      1920,
      1080
    );
    const br = buildCornerPresetFacecamBox(
      'br',
      { w: 0.12, h: 0.22 },
      1920,
      1080
    );

    expect(tl).toEqual({ x: 0, y: 0, w: 0.12, h: 0.22 });
    expect(tr).toEqual({ x: 0.88, y: 0, w: 0.12, h: 0.22 });
    expect(bl).toEqual({ x: 0, y: 0.78, w: 0.12, h: 0.22 });
    expect(br).toEqual({ x: 0.88, y: 0.78, w: 0.12, h: 0.22 });
  });

  it('formats live aspect labels and computes inner dashed Pane Crop Guide matching compositor cover-crop', () => {
    expect(
      formatFacecamAspectLabel({ x: 0, y: 0, w: 0.25, h: 0.25 }, 1920, 1080)
    ).toBe('16:9');
    expect(
      formatFacecamAspectLabel({ x: 0, y: 0, w: 0.18, h: 0.32 }, 1920, 1080)
    ).toBe('1:1');
    expect(
      formatFacecamAspectLabel({ x: 0, y: 0, w: 0.2, h: 0.2667 }, 1920, 1080)
    ).toBe('4:3');

    const topAspect = computeGamingTopPaneAspect(0.35);
    expect(topAspect).toBeCloseTo(1080 / 672, 4);

    // Matching top pane aspect -> no inner guide
    const paneMatchedW = 0.2;
    const paneMatchedH = computeFacecamHeightForWidth(
      paneMatchedW,
      1920,
      1080,
      topAspect
    );
    expect(
      computeFacecamPaneCropGuide(
        { x: 0, y: 0, w: paneMatchedW, h: paneMatchedH },
        0.35,
        1920,
        1080
      )
    ).toBeNull();

    // Tall 1:1 box trims top and bottom symmetrically
    const squareGuide = computeFacecamPaneCropGuide(
      { x: 0, y: 0, w: 0.18, h: 0.32 },
      0.35,
      1920,
      1080
    );
    expect(squareGuide).not.toBeNull();
    expect(squareGuide!.leftPct).toBeCloseTo(0, 2);
    expect(squareGuide!.widthPct).toBeCloseTo(100, 2);
    expect(squareGuide!.topPct).toBeGreaterThan(15);
    expect(squareGuide!.heightPct).toBeCloseTo(
      100 - squareGuide!.topPct * 2,
      2
    );

    // Wide 16:9 box trims left and right symmetrically
    const wideGuide = computeFacecamPaneCropGuide(
      { x: 0, y: 0, w: 0.25, h: 0.25 },
      0.35,
      1920,
      1080
    );
    expect(wideGuide).not.toBeNull();
    expect(wideGuide!.topPct).toBeCloseTo(0, 2);
    expect(wideGuide!.heightPct).toBeCloseTo(100, 2);
    expect(wideGuide!.leftPct).toBeGreaterThan(3);
    expect(wideGuide!.widthPct).toBeCloseTo(100 - wideGuide!.leftPct * 2, 2);
  });

  it('switches aspect presets around center, resizes independently in Free mode, and preserves non-16:9 redetect boxes', async () => {
    const non16x9Box: FacecamBox = { x: 0.0, y: 0.01, w: 0.12, h: 0.18 };
    const fetchSpy = vi.fn(async () => ({
      status: 'ok',
      folder_name: 'Game_VOD_flex',
      facecam_box: non16x9Box,
      detected: true
    })) as unknown as HttpFetcher & ReturnType<typeof vi.fn>;

    const mode = useFacecamRegionMode({ fetcher: fetchSpy });
    useState<VideoLayoutMode>('videoLayout').value = 'gaming_split';
    useState<string | null>('folderName').value = 'Game_VOD_flex';
    useState<FacecamBox | null>('sourceFacecamBox').value = non16x9Box;
    useState<number>('gamingSplitRatio').value = 0.35;

    mode.enterFacecamRegionMode(1920, 1080);
    expect(mode.facecamRegionAspectPreset.value).toBe('free');
    expect(mode.facecamRegionDraft.value).toEqual(non16x9Box);

    // Independent resize switches/keeps Free mode
    mode.resizeFacecamRegionDimensions({ w: 0.16 }, 1920, 1080);
    expect(mode.facecamRegionDraft.value!.w).toBeCloseTo(0.16, 4);
    expect(mode.facecamRegionDraft.value!.h).toBeCloseTo(0.18, 4);

    // Proportional resize in Free mode keeps current pixel aspect
    const ratioBefore =
      (mode.facecamRegionDraft.value!.w * 1920) /
      (mode.facecamRegionDraft.value!.h * 1080);
    mode.resizeFacecamRegionDraft(0.2, 1920, 1080);
    const ratioAfter =
      (mode.facecamRegionDraft.value!.w * 1920) /
      (mode.facecamRegionDraft.value!.h * 1080);
    expect(ratioAfter).toBeCloseTo(ratioBefore, 2);

    // Locking to 1:1 reframes around center and enforces square pixel ratio
    mode.setFacecamAspectPreset('1:1', 1920, 1080);
    expect(mode.facecamRegionAspectPreset.value).toBe('1:1');
    const square = mode.facecamRegionDraft.value!;
    expect((square.w * 1920) / (square.h * 1080)).toBeCloseTo(1, 2);

    // Redetect resets preset back to free and preserves non-16:9 box
    const redetected = await mode.redetectFacecamRegion(1920, 1080);
    expect(redetected).toEqual(non16x9Box);
    expect(mode.facecamRegionAspectPreset.value).toBe('free');
    expect(mode.facecamRegionDraft.value).toEqual(non16x9Box);
  });

  it('pauses playback on enter, clears selection, seeds from source box, and rolls back on cancel', () => {
    const sourceBox: FacecamBox = { x: 0.72, y: 0.04, w: 0.24, h: 0.24 };
    const mode = useFacecamRegionMode();
    const videoLayout = useState<VideoLayoutMode>('videoLayout');
    const isPlaying = useState<boolean>('isPlaying');
    const selectedItem = useState<TimelineTrackItem | null>(
      'selectedTimelineItem'
    );
    const folderName = useState<string | null>('folderName');
    const sourceFacecamBox = useState<FacecamBox | null>('sourceFacecamBox');

    videoLayout.value = 'gaming_split';
    isPlaying.value = true;
    selectedItem.value = { id: 'txt-1', type: 'text', start: 0, duration: 2 };
    folderName.value = 'Game_VOD_12345678901';
    sourceFacecamBox.value = sourceBox;

    expect(mode.enterFacecamRegionMode()).toBe(true);
    expect(mode.facecamRegionEditMode.value).toBe(true);
    expect(isPlaying.value).toBe(false);
    expect(selectedItem.value).toBeNull();
    expect(mode.facecamRegionDraft.value).toEqual(sourceBox);

    mode.applyFacecamCornerPreset('bl', 1920, 1080);
    expect(mode.facecamRegionDraft.value?.x).toBeLessThan(0.05);

    mode.cancelFacecamRegionMode();
    expect(mode.facecamRegionEditMode.value).toBe(false);
    expect(mode.facecamRegionDraft.value).toBeNull();
    expect(useState<FacecamBox | null>('facecamBox').value).toBeNull();
  });

  it('saves to source video, handles save errors without closing, saves per-clip overrides, and resets to source', async () => {
    const savedRemote: FacecamBox[] = [];
    const saveFetcher = vi.fn(
      async (_url: string, opts?: { body?: unknown }) => {
        const box = (opts?.body as { facecam_box?: FacecamBox } | undefined)
          ?.facecam_box;
        if (box) savedRemote.push(box);
        return {
          status: 'ok',
          folder_name: 'Game_VOD_12345678901',
          facecam_box: box ?? null
        };
      }
    ) as unknown as HttpFetcher & ReturnType<typeof vi.fn>;

    const mode = useFacecamRegionMode({ fetcher: saveFetcher });
    useState<VideoLayoutMode>('videoLayout').value = 'gaming_split';
    useState<string | null>('folderName').value = 'Game_VOD_12345678901';
    useState<FacecamBox | null>('sourceFacecamBox').value = {
      x: 0.02,
      y: 0.02,
      w: 0.25,
      h: 0.25
    };

    // 1. Save to source video updates sourceFacecamBox and keeps clip inheriting (not overridden)
    mode.enterFacecamRegionMode();
    mode.applyFacecamCornerPreset('tr', 1920, 1080);
    const expectedTr = { ...mode.facecamRegionDraft.value! };
    const okSource = await mode.saveFacecamRegion({ scope: 'source' });
    expect(okSource).toBe(true);
    expect(saveFetcher).toHaveBeenCalledTimes(1);
    expect(savedRemote[0]).toEqual(expectedTr);
    expect(mode.sourceFacecamBox.value).toEqual(expectedTr);
    expect(useState<FacecamBox | null>('facecamBox').value).toBeNull();
    expect(mode.effectiveFacecamBox.value).toEqual(expectedTr);
    expect(mode.hasClipFacecamOverride.value).toBe(false);
    expect(mode.facecamRegionEditMode.value).toBe(false);

    // 2. Per-clip override does not call source PUT and sets hasClipFacecamOverride
    mode.enterFacecamRegionMode();
    mode.applyFacecamCornerPreset('bl', 1920, 1080);
    const expectedBl = { ...mode.facecamRegionDraft.value! };
    const okClip = await mode.saveFacecamRegion({ scope: 'clip' });
    expect(okClip).toBe(true);
    expect(saveFetcher).toHaveBeenCalledTimes(1);
    expect(mode.sourceFacecamBox.value).toEqual(expectedTr);
    expect(useState<FacecamBox | null>('facecamBox').value).toEqual(expectedBl);
    expect(mode.hasClipFacecamOverride.value).toBe(true);

    // 3. Reset restores source inheritance
    mode.resetClipFacecamToSource();
    expect(useState<FacecamBox | null>('facecamBox').value).toBeNull();
    expect(mode.effectiveFacecamBox.value).toEqual(expectedTr);
    expect(mode.hasClipFacecamOverride.value).toBe(false);

    // 4. Failed source save preserves draft and reports error
    saveFetcher.mockRejectedValueOnce(new Error('Network down'));
    mode.enterFacecamRegionMode();
    mode.applyFacecamCornerPreset('br', 1920, 1080);
    const okFail = await mode.saveFacecamRegion({ scope: 'source' });
    expect(okFail).toBe(false);
    expect(mode.facecamRegionEditMode.value).toBe(true);
    expect(mode.facecamRegionSaveError.value).toContain('Network down');
  });

  it('auto-exits when leaving gaming_split, opening coverEditMode, rendering, or switching clips', async () => {
    const scope = effectScope();
    const mode = scope.run(() =>
      useFacecamRegionMode({ bindAutoExitWatchers: true })
    )!;

    try {
      const videoLayout = useState<VideoLayoutMode>('videoLayout');
      const coverEditMode = useState<boolean>('coverEditMode');
      const renderStatus = useState<string>('renderStatus');
      const clipId = useState<string | null>('clipId');

      videoLayout.value = 'gaming_split';
      clipId.value = 'clip-1';

      mode.enterFacecamRegionMode();
      expect(mode.facecamRegionEditMode.value).toBe(true);
      videoLayout.value = 'vertical';
      await nextTick();
      expect(mode.facecamRegionEditMode.value).toBe(false);

      videoLayout.value = 'gaming_split';
      mode.enterFacecamRegionMode();
      coverEditMode.value = true;
      await nextTick();
      expect(mode.facecamRegionEditMode.value).toBe(false);
      coverEditMode.value = false;

      mode.enterFacecamRegionMode();
      renderStatus.value = 'rendering';
      await nextTick();
      expect(mode.facecamRegionEditMode.value).toBe(false);
      renderStatus.value = 'idle';

      mode.enterFacecamRegionMode();
      clipId.value = 'clip-2';
      await nextTick();
      expect(mode.facecamRegionEditMode.value).toBe(false);
    } finally {
      scope.stop();
    }
  });

  it('snapshots facecamMode on enter, reverts on cancel, keeps on save, and skips revert on clip switch or reset', async () => {
    const scope = effectScope();
    const saveFetcher = vi.fn(
      async (_url: string, opts?: { body?: unknown }) => {
        const box = (opts?.body as { facecam_box?: FacecamBox } | undefined)
          ?.facecam_box;
        return {
          status: 'ok',
          folder_name: 'Game_VOD_mode_snapshot',
          facecam_box: box ?? null
        };
      }
    ) as unknown as HttpFetcher & ReturnType<typeof vi.fn>;
    const mode = scope.run(() =>
      useFacecamRegionMode({ bindAutoExitWatchers: true, fetcher: saveFetcher })
    )!;

    try {
      const videoLayout = useState<VideoLayoutMode>('videoLayout');
      const folderName = useState<string | null>('folderName');
      const clipId = useState<string | null>('clipId');
      const facecamMode = useState<'fill' | 'fit'>('facecamMode');

      videoLayout.value = 'gaming_split';
      folderName.value = 'Game_VOD_mode_snapshot';
      clipId.value = 'clip-1';
      facecamMode.value = 'fill';

      // Cancel reverts facecamMode toggled while HUD was open
      mode.enterFacecamRegionMode();
      facecamMode.value = 'fit';
      mode.cancelFacecamRegionMode();
      expect(facecamMode.value).toBe('fill');

      // Clip save keeps updated facecamMode
      mode.enterFacecamRegionMode();
      facecamMode.value = 'fit';
      expect(await mode.saveFacecamRegion({ scope: 'clip' })).toBe(true);
      expect(facecamMode.value).toBe('fit');

      // Source save keeps updated facecamMode
      mode.enterFacecamRegionMode();
      facecamMode.value = 'fill';
      expect(await mode.saveFacecamRegion({ scope: 'source' })).toBe(true);
      expect(facecamMode.value).toBe('fill');

      // Failed source save keeps snapshot so subsequent Cancel reverts facecamMode
      saveFetcher.mockRejectedValueOnce(new Error('Save failed'));
      mode.enterFacecamRegionMode();
      facecamMode.value = 'fit';
      expect(await mode.saveFacecamRegion({ scope: 'source' })).toBe(false);
      expect(mode.facecamRegionEditMode.value).toBe(true);
      expect(facecamMode.value).toBe('fit');
      mode.cancelFacecamRegionMode();
      expect(facecamMode.value).toBe('fill');

      // Clip switch auto-exit does not overwrite incoming clip's facecamMode
      mode.enterFacecamRegionMode();
      facecamMode.value = 'fit';
      clipId.value = 'clip-2';
      await nextTick();
      expect(mode.facecamRegionEditMode.value).toBe(false);
      expect(facecamMode.value).toBe('fit');

      // Reset does not overwrite facecamMode either
      facecamMode.value = 'fill';
      mode.enterFacecamRegionMode();
      facecamMode.value = 'fit';
      mode.resetSourceFacecamState();
      expect(mode.facecamRegionEditMode.value).toBe(false);
      expect(facecamMode.value).toBe('fit');
    } finally {
      scope.stop();
    }
  });

  it('hydrates sourceFacecamBox lazily only for gaming_split and skips redundant GET when already hydrated', async () => {
    const remoteBox: FacecamBox = { x: 0.72, y: 0.03, w: 0.25, h: 0.25 };
    const fetchSpy = vi.fn(async () => ({
      status: 'ok',
      folder_name: 'Gaming_VOD_999',
      facecam_box: remoteBox
    })) as unknown as HttpFetcher & ReturnType<typeof vi.fn>;

    const scope = effectScope();
    const mode = scope.run(() =>
      useFacecamRegionMode({ bindAutoExitWatchers: true, fetcher: fetchSpy })
    )!;

    try {
      const videoLayout = useState<VideoLayoutMode>('videoLayout');
      const folderName = useState<string | null>('folderName');
      const sourceFacecamBox = useState<FacecamBox | null>('sourceFacecamBox');
      const hydratedFolder = useState<string | null>(
        'hydratedSourceFacecamFolder'
      );

      // Non-gaming folder change clears stale source box and issues 0 GET requests
      sourceFacecamBox.value = { x: 0.02, y: 0.02, w: 0.25, h: 0.25 };
      videoLayout.value = 'vertical';
      folderName.value = 'Podcast_VOD_111';
      await nextTick();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(sourceFacecamBox.value).toBeNull();

      // Switching to gaming_split lazily fetches source facecam_box once
      folderName.value = 'Gaming_VOD_999';
      await nextTick();
      expect(fetchSpy).not.toHaveBeenCalled();

      videoLayout.value = 'gaming_split';
      await flushPromises();
      await nextTick();
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(sourceFacecamBox.value).toEqual(remoteBox);
      expect(hydratedFolder.value).toBe('Gaming_VOD_999');

      // Already hydrated folder (e.g. from load-ready-clip) skips redundant GET
      fetchSpy.mockClear();
      videoLayout.value = 'vertical';
      await nextTick();
      hydratedFolder.value = 'Preloaded_VOD_222';
      sourceFacecamBox.value = remoteBox;
      folderName.value = 'Preloaded_VOD_222';
      await nextTick();
      videoLayout.value = 'gaming_split';
      await nextTick();
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(sourceFacecamBox.value).toEqual(remoteBox);

      // Reset clears source box and hydrated marker
      mode.resetSourceFacecamState();
      expect(sourceFacecamBox.value).toBeNull();
      expect(hydratedFolder.value).toBeNull();
    } finally {
      scope.stop();
    }
  });

  it('re-detects facecam region, updates source and draft, handles empty detection, and handles errors', async () => {
    const detectedBox: FacecamBox = { x: 0.04, y: 0.05, w: 0.24, h: 0.24 };
    const fetchSpy = vi.fn(async (_url: string, _opts?: unknown) => ({
      status: 'ok',
      folder_name: 'Game_VOD_redetect',
      facecam_box: detectedBox,
      detected: true
    })) as unknown as HttpFetcher & ReturnType<typeof vi.fn>;

    const mode = useFacecamRegionMode({ fetcher: fetchSpy });
    useState<VideoLayoutMode>('videoLayout').value = 'gaming_split';
    useState<string | null>('folderName').value = 'Game_VOD_redetect';
    useState<string | null>('clipId').value = '0_12_ace';
    useState<FacecamBox | null>('facecamBox').value = {
      x: 0.7,
      y: 0.7,
      w: 0.25,
      h: 0.25
    };

    mode.enterFacecamRegionMode(1920, 1080);

    // 1. Positive detection updates sourceFacecamBox, clears per-clip override, updates draft, and sets notice
    const pos = await mode.redetectFacecamRegion(1920, 1080);
    expect(pos).toEqual(detectedBox);
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining(
        '/api/cached/Game_VOD_redetect/facecam-box/redetect'
      ),
      expect.objectContaining({
        method: 'POST',
        body: { clip_id: '0_12_ace' }
      })
    );
    expect(mode.sourceFacecamBox.value).toEqual(detectedBox);
    expect(useState<FacecamBox | null>('facecamBox').value).toBeNull();
    expect(mode.facecamRegionDraft.value).toEqual(detectedBox);
    expect(mode.facecamRegionNotice.value).toContain('Detected facecam region');
    expect(mode.facecamRegionSaveError.value).toBeNull();

    // 2. Empty detection clears sourceFacecamBox, preserves existing draft, and shows actionable notice
    fetchSpy.mockResolvedValueOnce({
      status: 'ok',
      folder_name: 'Game_VOD_redetect',
      facecam_box: null,
      detected: false
    });
    const draftBeforeEmpty = { ...mode.facecamRegionDraft.value! };
    const neg = await mode.redetectFacecamRegion(1920, 1080);
    expect(neg).toBeNull();
    expect(mode.sourceFacecamBox.value).toBeNull();
    expect(mode.facecamRegionDraft.value).toEqual(draftBeforeEmpty);
    expect(mode.facecamRegionNotice.value).toContain(
      'No corner facecam detected'
    );
    expect(mode.facecamRegionSaveError.value).toBeNull();

    // 3. Failed request sets error without closing overlay
    fetchSpy.mockRejectedValueOnce(new Error('Detector crashed'));
    const failed = await mode.redetectFacecamRegion(1920, 1080);
    expect(failed).toBeNull();
    expect(mode.facecamRegionEditMode.value).toBe(true);
    expect(mode.facecamRegionSaveError.value).toContain('Detector crashed');
    expect(mode.isRedetectingFacecamBox.value).toBe(false);
  });

  it('resizes boxes cleanly via resizeFacecamBoxByHandle across edge, freeform, locked, and tight-edge cases', () => {
    const startBox: FacecamBox = { x: 0.2, y: 0.2, w: 0.2, h: 0.2 };

    // Edge handles resize one axis while pinning the opposite edge and respecting bounds
    expect(
      resizeFacecamBoxByHandle({ startBox, handle: 'e', dx: 0.9, dy: 0.2 })
    ).toEqual({ x: 0.2, y: 0.2, w: 0.75, h: 0.2 });
    expect(
      resizeFacecamBoxByHandle({ startBox, handle: 'w', dx: -0.5, dy: -0.2 })
    ).toEqual({ x: 0, y: 0.2, w: 0.4, h: 0.2 });
    expect(
      resizeFacecamBoxByHandle({ startBox, handle: 's', dx: 0.2, dy: 0.9 })
    ).toEqual({ x: 0.2, y: 0.2, w: 0.2, h: 0.8 });
    expect(
      resizeFacecamBoxByHandle({ startBox, handle: 'n', dx: -0.2, dy: -0.5 })
    ).toEqual({ x: 0.2, y: 0, w: 0.2, h: 0.4 });

    // Freeform corner handles pin the opposite corner and resize axes independently
    expect(
      resizeFacecamBoxByHandle({ startBox, handle: 'nw', dx: -0.05, dy: 0.04 })
    ).toEqual({ x: 0.15, y: 0.24, w: 0.25, h: 0.16 });
    expect(
      resizeFacecamBoxByHandle({ startBox, handle: 'se', dx: 0.1, dy: -0.05 })
    ).toEqual({ x: 0.2, y: 0.2, w: 0.3, h: 0.15 });

    // Locked corner handle on 1440x1080 dragged past top-left keeps bottom-right pinned and h/w = 0.75
    const lockedNw = resizeFacecamBoxByHandle({
      startBox: { x: 0.1, y: 0.1, w: 0.25, h: 0.1875 },
      handle: 'nw',
      dx: -0.5,
      dy: -0.5,
      sourceWidth: 1440,
      sourceHeight: 1080,
      lockedPixelAspect: 16 / 9
    });
    expect(lockedNw.x).toBeGreaterThanOrEqual(0);
    expect(lockedNw.y).toBeGreaterThanOrEqual(0);
    expect(lockedNw.x + lockedNw.w).toBeCloseTo(0.35, 4);
    expect(lockedNw.y + lockedNw.h).toBeCloseTo(0.2875, 4);
    expect(lockedNw.h / lockedNw.w).toBeCloseTo(0.75, 3);

    // Narrow flush corner box stays pinned when dragged nw with locked pixel aspect
    const narrowBox: FacecamBox = { x: 0, y: 0, w: 0.08, h: 0.3 };
    expect(
      resizeFacecamBoxByHandle({
        startBox: narrowBox,
        handle: 'nw',
        dx: -0.1,
        dy: -0.1,
        lockedPixelAspect: computeFacecamPixelAspect(narrowBox, 1920, 1080)
      })
    ).toEqual(narrowBox);

    // Tight-Y box where maxWByY < minW keeps non-tight anchorX pinned without drifting
    const tightY = resizeFacecamBoxByHandle({
      startBox: { x: 0.02, y: 0, w: 0.08, h: 0.1 },
      handle: 'nw',
      dx: -0.05,
      dy: -0.05,
      sourceWidth: 1920,
      sourceHeight: 1080,
      lockedPixelAspect: 1
    });
    expect(tightY.x + tightY.w).toBeCloseTo(0.1, 4);
    expect(tightY.y).toBe(0);
    expect(tightY.w).toBeGreaterThanOrEqual(0.08);
  });
});
