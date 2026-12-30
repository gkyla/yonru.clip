// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { effectScope, nextTick } from 'vue';
import type { FacecamBox, VideoLayoutMode } from '@yonru/remotion';
import { useGamingFramingMode } from '../../app/composables/useGamingFramingMode';
import type {
  FacecamAspectPreset,
  FacecamMode,
  FacecamPosition,
  GameplayMode,
  GamingFramingView,
  TimelineTrackItem
} from '../../app/types/clipper';
import type { HttpFetcher } from '../../app/utils/clipSessionClient';

function resetState() {
  useState<VideoLayoutMode>('videoLayout', () => 'vertical').value = 'vertical';
  useState<number>('gamingSplitRatio', () => 0.35).value = 0.35;
  useState<FacecamPosition>('facecamPosition', () => 'top').value = 'top';
  useState<FacecamMode>('facecamMode', () => 'fill').value = 'fill';
  useState<GameplayMode>('gameplayMode', () => 'fill').value = 'fill';
  useState<number>('gameplayPanX', () => 50).value = 50;
  useState<number | null>('facecamVerticalY', () => null).value = null;
  useState<number | null>('gameplayVerticalY', () => null).value = null;
  useState<'black' | 'blur'>('landscapeBackground', () => 'black').value =
    'black';
  useState<number>('landscapeBlurRadius', () => 25).value = 25;
  useState<number>('landscapeDarkness', () => 35).value = 35;
  useState<FacecamBox | null>('facecamBox', () => null).value = null;
  useState<FacecamBox | null>('sourceFacecamBox', () => null).value = null;
  useState<string | null>('hydratedSourceFacecamFolder', () => null).value =
    null;
  useState<string | null>('folderName', () => null).value = null;
  useState<string | null>('clipId', () => null).value = null;
  useState<boolean>('isPlaying', () => false).value = false;
  useState<TimelineTrackItem | null>('selectedTimelineItem', () => null).value =
    null;
  useState<boolean>('coverEditMode', () => false).value = false;
  useState<boolean>('splitFramingMode', () => false).value = false;
  useState<boolean>('isSwitchingClip', () => false).value = false;
  useState<string>('renderStatus', () => 'idle').value = 'idle';
  useState<string | null>('outputUrl', () => null).value = null;
  useState<boolean>('gamingFramingMode', () => false).value = false;
  useState<GamingFramingView>('gamingFramingView', () => 'layout').value =
    'layout';
  useState<boolean>('facecamRegionEditMode', () => false).value = false;
  useState<FacecamBox | null>('facecamRegionDraft', () => null).value = null;
  useState<FacecamAspectPreset>(
    'facecamRegionAspectPreset',
    () => 'free'
  ).value = 'free';
  useState<string | null>('facecamRegionSaveError', () => null).value = null;
  useState<string | null>('facecamRegionNotice', () => null).value = null;
  useState<boolean>('facecamDraftDirty', () => false).value = false;
}

describe('useGamingFramingMode', () => {
  beforeEach(() => {
    resetState();
  });

  it('opens in layout view by default, pauses playback, switches views losslessly, and keeps draft alive', () => {
    const videoLayout = useState<VideoLayoutMode>('videoLayout');
    const isPlaying = useState<boolean>('isPlaying');
    const sourceFacecamBox = useState<FacecamBox | null>('sourceFacecamBox');
    const folderName = useState<string | null>('folderName');

    videoLayout.value = 'gaming_split';
    isPlaying.value = true;
    folderName.value = 'Gaming_VOD_12345678901';
    sourceFacecamBox.value = { x: 0.04, y: 0.04, w: 0.25, h: 0.25 };

    const mode = useGamingFramingMode();
    expect(mode.enterGamingFramingMode()).toBe(true);
    expect(mode.gamingFramingMode.value).toBe(true);
    expect(mode.gamingFramingView.value).toBe('layout');
    expect(mode.facecamRegionEditMode.value).toBe(false);
    expect(isPlaying.value).toBe(false);

    // Switch to Facecam Region -> toggles 16:9 source flag on
    mode.setGamingFramingView('facecam');
    expect(mode.gamingFramingView.value).toBe('facecam');
    expect(mode.facecamRegionEditMode.value).toBe(true);

    // Edit Facecam draft and switch back to Layout -> draft stays intact for live 9:16 preview
    mode.updateFacecamRegionDraft(
      { x: 0.7, y: 0.65, w: 0.22, h: 0.22 },
      1920,
      1080
    );
    mode.setGamingFramingView('layout');
    expect(mode.gamingFramingView.value).toBe('layout');
    expect(mode.facecamRegionEditMode.value).toBe(false);
    expect(mode.facecamRegionDraft.value).toEqual({
      x: 0.7,
      y: 0.65,
      w: 0.22,
      h: 0.22
    });
  });

  it('rolls back layout, backdrop, and clip facecam override on Cancel', () => {
    const videoLayout = useState<VideoLayoutMode>('videoLayout');
    const ratio = useState<number>('gamingSplitRatio');
    const pos = useState<FacecamPosition>('facecamPosition');
    const camMode = useState<FacecamMode>('facecamMode');
    const gameMode = useState<GameplayMode>('gameplayMode');
    const panX = useState<number>('gameplayPanX');
    const camY = useState<number | null>('facecamVerticalY');
    const gameY = useState<number | null>('gameplayVerticalY');
    const bg = useState<'black' | 'blur'>('landscapeBackground');
    const blur = useState<number>('landscapeBlurRadius');
    const dark = useState<number>('landscapeDarkness');
    const facecamBox = useState<FacecamBox | null>('facecamBox');
    const sourceBox = useState<FacecamBox | null>('sourceFacecamBox');

    videoLayout.value = 'gaming_split';
    sourceBox.value = { x: 0.02, y: 0.02, w: 0.25, h: 0.25 };
    facecamBox.value = { x: 0.6, y: 0.1, w: 0.2, h: 0.2 };
    ratio.value = 0.35;
    pos.value = 'top';
    camMode.value = 'fill';
    gameMode.value = 'fill';
    panX.value = 40;
    bg.value = 'black';
    blur.value = 20;
    dark.value = 30;

    const mode = useGamingFramingMode();
    mode.enterGamingFramingMode();

    ratio.value = 0.5;
    pos.value = 'bottom';
    camMode.value = 'fit';
    gameMode.value = 'fit';
    panX.value = 85;
    camY.value = 20;
    gameY.value = 80;
    bg.value = 'blur';
    blur.value = 45;
    dark.value = 60;
    mode.updateFacecamRegionDraft(
      { x: 0.1, y: 0.1, w: 0.3, h: 0.3 },
      1920,
      1080
    );

    mode.cancelGamingFramingMode();

    expect(mode.gamingFramingMode.value).toBe(false);
    expect(mode.facecamRegionEditMode.value).toBe(false);
    expect(mode.facecamRegionDraft.value).toBeNull();
    expect(ratio.value).toBe(0.35);
    expect(pos.value).toBe('top');
    expect(camMode.value).toBe('fill');
    expect(gameMode.value).toBe('fill');
    expect(panX.value).toBe(40);
    expect(camY.value).toBeNull();
    expect(gameY.value).toBeNull();
    expect(bg.value).toBe('black');
    expect(blur.value).toBe(20);
    expect(dark.value).toBe(30);
    expect(facecamBox.value).toEqual({ x: 0.6, y: 0.1, w: 0.2, h: 0.2 });
  });

  it('commits layout changes without POST when Facecam Region is clean, and persists modified Facecam Region on Done', async () => {
    const fetcher = vi.fn().mockResolvedValue({
      status: 'ok',
      folder_name: 'Gaming_VOD_12345678901',
      facecam_box: { x: 0.7, y: 0.05, w: 0.22, h: 0.22 }
    }) as unknown as HttpFetcher;

    const videoLayout = useState<VideoLayoutMode>('videoLayout');
    const folderName = useState<string | null>('folderName');
    const sourceBox = useState<FacecamBox | null>('sourceFacecamBox');
    const ratio = useState<number>('gamingSplitRatio');
    const facecamBox = useState<FacecamBox | null>('facecamBox');

    videoLayout.value = 'gaming_split';
    folderName.value = 'Gaming_VOD_12345678901';
    sourceBox.value = { x: 0.02, y: 0.02, w: 0.25, h: 0.25 };

    const mode = useGamingFramingMode({ apiBase: 'http://test', fetcher });
    mode.enterGamingFramingMode();

    // Only change layout ratio -> Done closes cleanly without hitting PUT facecam-box
    ratio.value = 0.4;
    expect(await mode.commitGamingFramingMode()).toBe(true);
    expect(mode.gamingFramingMode.value).toBe(false);
    expect(ratio.value).toBe(0.4);
    expect(fetcher).not.toHaveBeenCalled();

    // Re-enter, edit Facecam draft, switch back to layout, click Done -> persists to Source Video
    mode.enterGamingFramingMode();
    mode.setGamingFramingView('facecam');
    mode.updateFacecamRegionDraft(
      { x: 0.7, y: 0.05, w: 0.22, h: 0.22 },
      1920,
      1080
    );
    mode.setGamingFramingView('layout');
    expect(await mode.commitGamingFramingMode({ scope: 'source' })).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(sourceBox.value).toEqual({ x: 0.7, y: 0.05, w: 0.22, h: 0.22 });
    expect(facecamBox.value).toBeNull();
    expect(mode.gamingFramingMode.value).toBe(false);
  });

  it('keeps Gaming Framing Mode open with inline error when source save fails on Done', async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValue(new Error('Network down')) as unknown as HttpFetcher;

    const videoLayout = useState<VideoLayoutMode>('videoLayout');
    const folderName = useState<string | null>('folderName');
    const sourceBox = useState<FacecamBox | null>('sourceFacecamBox');

    videoLayout.value = 'gaming_split';
    folderName.value = 'Gaming_VOD_12345678901';
    sourceBox.value = { x: 0.02, y: 0.02, w: 0.25, h: 0.25 };

    const mode = useGamingFramingMode({ apiBase: 'http://test', fetcher });
    mode.enterGamingFramingMode({ view: 'layout' });
    mode.updateFacecamRegionDraft(
      { x: 0.5, y: 0.5, w: 0.2, h: 0.2 },
      1920,
      1080
    );

    expect(await mode.commitGamingFramingMode({ scope: 'source' })).toBe(false);
    expect(mode.gamingFramingMode.value).toBe(true);
    expect(mode.gamingFramingView.value).toBe('layout');
    expect(mode.facecamRegionEditMode.value).toBe(false);
    expect(mode.facecamRegionSaveError.value).toContain('Network down');
  });

  it('resets clip Gaming Split defaults and clears clip-only override without deleting sourceFacecamBox or re-POSTing on Done', async () => {
    const fetcher = vi.fn() as unknown as HttpFetcher;
    const videoLayout = useState<VideoLayoutMode>('videoLayout');
    const folderName = useState<string | null>('folderName');
    const ratio = useState<number>('gamingSplitRatio');
    const pos = useState<FacecamPosition>('facecamPosition');
    const gameMode = useState<GameplayMode>('gameplayMode');
    const bg = useState<'black' | 'blur'>('landscapeBackground');
    const sourceBox = useState<FacecamBox | null>('sourceFacecamBox');
    const facecamBox = useState<FacecamBox | null>('facecamBox');

    videoLayout.value = 'gaming_split';
    folderName.value = 'Gaming_VOD_12345678901';
    sourceBox.value = { x: 0.04, y: 0.04, w: 0.24, h: 0.24 };
    facecamBox.value = { x: 0.7, y: 0.7, w: 0.2, h: 0.2 };
    ratio.value = 0.48;
    pos.value = 'bottom';
    gameMode.value = 'fit';
    bg.value = 'blur';

    const mode = useGamingFramingMode({ apiBase: 'http://test', fetcher });
    mode.enterGamingFramingMode();
    expect(mode.hasCustomGamingFraming.value).toBe(true);

    mode.resetGamingFraming(1920, 1080);

    expect(ratio.value).toBe(0.35);
    expect(pos.value).toBe('top');
    expect(gameMode.value).toBe('fill');
    expect(bg.value).toBe('black');
    expect(facecamBox.value).toBeNull();
    // Source box must NEVER be deleted by Reset
    expect(sourceBox.value).toEqual({ x: 0.04, y: 0.04, w: 0.24, h: 0.24 });
    expect(mode.facecamRegionDraft.value).toEqual(sourceBox.value);
    expect(mode.hasCustomGamingFraming.value).toBe(false);

    // Done right after Reset should not issue a redundant PUT to source video
    expect(await mode.commitGamingFramingMode({ scope: 'source' })).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('auto-exits and reverts when switching layout, opening cover edit, rendering, or switching clips', async () => {
    const scope = effectScope();
    const videoLayout = useState<VideoLayoutMode>('videoLayout');
    const coverEditMode = useState<boolean>('coverEditMode');
    const renderStatus = useState<string>('renderStatus');
    const clipId = useState<string | null>('clipId');
    const ratio = useState<number>('gamingSplitRatio');
    const hydrated = useState<string | null>('hydratedSourceFacecamFolder');
    const folderName = useState<string | null>('folderName');

    videoLayout.value = 'gaming_split';
    folderName.value = 'Gaming_VOD_1';
    hydrated.value = 'Gaming_VOD_1';
    clipId.value = 'clip-1';

    await scope.run(async () => {
      const mode = useGamingFramingMode({ bindAutoExitWatchers: true });

      mode.enterGamingFramingMode();
      ratio.value = 0.45;
      videoLayout.value = 'vertical';
      await nextTick();
      expect(mode.gamingFramingMode.value).toBe(false);
      expect(ratio.value).toBe(0.35);

      videoLayout.value = 'gaming_split';
      await nextTick();
      mode.enterGamingFramingMode();
      ratio.value = 0.46;
      coverEditMode.value = true;
      await nextTick();
      expect(mode.gamingFramingMode.value).toBe(false);
      expect(ratio.value).toBe(0.35);

      coverEditMode.value = false;
      await nextTick();
      mode.enterGamingFramingMode();
      renderStatus.value = 'rendering';
      await nextTick();
      expect(mode.gamingFramingMode.value).toBe(false);

      renderStatus.value = 'idle';
      await nextTick();
      mode.enterGamingFramingMode();
      clipId.value = 'clip-2';
      await nextTick();
      expect(mode.gamingFramingMode.value).toBe(false);
    });

    scope.stop();
    await flushPromises();
  });
});
