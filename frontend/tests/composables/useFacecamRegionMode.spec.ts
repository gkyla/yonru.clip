// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { effectScope, nextTick } from 'vue';
import type { FacecamBox, VideoLayoutMode } from '@yonru/remotion';
import {
  buildCornerPresetFacecamBox,
  clampFacecamBox,
  computeFacecamHeightForWidth,
  useFacecamRegionMode
} from '../../app/composables/useFacecamRegionMode';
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
  useState<string | null>('facecamRegionSaveError', () => null).value = null;
  useState<boolean>('isRedetectingFacecamBox', () => false).value = false;
  useState<string | null>('facecamRegionNotice', () => null).value = null;
}

describe('useFacecamRegionMode', () => {
  beforeEach(() => {
    resetFacecamTestState();
  });

  it('locks 16:9 pixel ratio for 16:9 and non-16:9 sources and clamps strictly inside [0..1]', () => {
    expect(computeFacecamHeightForWidth(0.25, 1920, 1080)).toBeCloseTo(0.25, 4);
    // On a 4:3 source (1440x1080), a 16:9 region has height = w * (4/3) / (16/9) = w * 0.75
    expect(computeFacecamHeightForWidth(0.4, 1440, 1080)).toBeCloseTo(0.3, 4);

    const clamped = clampFacecamBox(
      { x: 0.9, y: 0.85, w: 0.3, h: 0.3 },
      1920,
      1080
    );
    expect(clamped.x + clamped.w).toBeLessThanOrEqual(1);
    expect(clamped.y + clamped.h).toBeLessThanOrEqual(1);
    expect(clamped.x).toBeGreaterThanOrEqual(0);
    expect(clamped.y).toBeGreaterThanOrEqual(0);
    expect(clamped.w).toBeCloseTo(clamped.h, 3);

    const tl = buildCornerPresetFacecamBox('tl', 0.25, 1920, 1080);
    const tr = buildCornerPresetFacecamBox('tr', 0.25, 1920, 1080);
    const bl = buildCornerPresetFacecamBox('bl', 0.25, 1920, 1080);
    const br = buildCornerPresetFacecamBox('br', 0.25, 1920, 1080);

    expect(tl.x).toBeLessThan(0.05);
    expect(tl.y).toBeLessThan(0.05);
    expect(tr.x + tr.w).toBeGreaterThan(0.95);
    expect(tr.y).toBeLessThan(0.05);
    expect(bl.x).toBeLessThan(0.05);
    expect(bl.y + bl.h).toBeGreaterThan(0.95);
    expect(br.x + br.w).toBeGreaterThan(0.95);
    expect(br.y + br.h).toBeGreaterThan(0.95);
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
});
