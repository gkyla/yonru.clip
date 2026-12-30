// useGamingFramingMode.ts - Unified two-view Gaming Framing Mode draft session
// orchestrating live 9:16 Gaming Split layout framing and 16:9 source Facecam Region editing.
import { computed, watch } from 'vue';
import {
  DEFAULT_FACECAM_BOX,
  DEFAULT_FACECAM_MODE,
  DEFAULT_FACECAM_POSITION,
  GAMEPLAY_PAN_X_DEFAULT,
  GAMING_SPLIT_RATIO_DEFAULT,
  clampGamingSplitRatio
} from '@yonru/remotion';
import type {
  FacecamAspectPreset,
  FacecamBox,
  FacecamMode,
  FacecamPosition,
  FacecamSaveScope,
  GameplayMode,
  GamingFramingSnapshot,
  GamingFramingView,
  TimelineTrackItem,
  VideoLayoutMode
} from '../types/clipper';
import { DEFAULT_SUBTITLE_STYLES } from '../utils/subtitleStyleCoordinator';
import {
  areFacecamBoxesEqual,
  clampFacecamBox,
  useFacecamRegionMode,
  type FacecamRegionModeOptions,
  type SaveFacecamRegionOptions
} from './useFacecamRegionMode';

export interface EnterGamingFramingOptions {
  view?: GamingFramingView;
  sourceWidth?: number;
  sourceHeight?: number;
}

export interface CommitGamingFramingOptions {
  scope?: FacecamSaveScope;
  forceSaveFacecam?: boolean;
}

export interface CancelGamingFramingOptions {
  revert?: boolean;
}

const DEFAULT_LANDSCAPE_BG: 'black' | 'blur' =
  DEFAULT_SUBTITLE_STYLES.landscapeBackground ?? 'black';
const DEFAULT_LANDSCAPE_BLUR =
  DEFAULT_SUBTITLE_STYLES.landscapeBlurRadius ?? 25;
const DEFAULT_LANDSCAPE_DARKNESS =
  DEFAULT_SUBTITLE_STYLES.landscapeDarkness ?? 35;

export const useGamingFramingMode = (
  options: FacecamRegionModeOptions = {}
) => {
  const facecamRegion = useFacecamRegionMode({
    bindAutoExitWatchers: false,
    apiBase: options.apiBase,
    fetcher: options.fetcher
  });

  const gamingFramingMode = useState<boolean>('gamingFramingMode', () => false);
  const gamingFramingView = useState<GamingFramingView>(
    'gamingFramingView',
    () => 'layout'
  );
  const gamingFramingSnapshot = useState<GamingFramingSnapshot | null>(
    'gamingFramingSnapshot',
    () => null
  );
  const facecamDraftDirty = useState<boolean>('facecamDraftDirty', () => false);

  // Canonical shared editor state keys (same keys as useSubtitleStyle / useClipperState)
  const videoLayout = useState<VideoLayoutMode>(
    'videoLayout',
    () => 'vertical'
  );
  const gamingSplitRatio = useState<number>(
    'gamingSplitRatio',
    () => GAMING_SPLIT_RATIO_DEFAULT
  );
  const facecamPosition = useState<FacecamPosition>(
    'facecamPosition',
    () => DEFAULT_FACECAM_POSITION
  );
  const facecamMode = useState<FacecamMode>(
    'facecamMode',
    () => DEFAULT_FACECAM_MODE
  );
  const gameplayMode = useState<GameplayMode>('gameplayMode', () => 'fill');
  const gameplayPanX = useState<number>(
    'gameplayPanX',
    () => GAMEPLAY_PAN_X_DEFAULT
  );
  const facecamVerticalY = useState<number | null>(
    'facecamVerticalY',
    () => null
  );
  const gameplayVerticalY = useState<number | null>(
    'gameplayVerticalY',
    () => null
  );
  const landscapeBackground = useState<'black' | 'blur'>(
    'landscapeBackground',
    () => DEFAULT_LANDSCAPE_BG
  );
  const landscapeBlurRadius = useState<number>(
    'landscapeBlurRadius',
    () => DEFAULT_LANDSCAPE_BLUR
  );
  const landscapeDarkness = useState<number>(
    'landscapeDarkness',
    () => DEFAULT_LANDSCAPE_DARKNESS
  );
  const facecamBox = useState<FacecamBox | null>('facecamBox', () => null);
  const folderName = useState<string | null>('folderName', () => null);
  const clipId = useState<string | null>('clipId', () => null);
  const hydratedSourceFacecamFolder = useState<string | null>(
    'hydratedSourceFacecamFolder',
    () => null
  );
  const isPlaying = useState<boolean>('isPlaying', () => false);
  const selectedTimelineItem = useState<TimelineTrackItem | null>(
    'selectedTimelineItem',
    () => null
  );
  const coverEditMode = useState<boolean>('coverEditMode', () => false);
  const splitFramingMode = useState<boolean>('splitFramingMode', () => false);
  const isSwitchingClip = useState<boolean>('isSwitchingClip', () => false);
  const renderStatus = useState<string>('renderStatus', () => 'idle');
  const outputUrl = useState<string | null>('outputUrl', () => null);

  function syncDraftDirty(): void {
    const draft = facecamRegion.facecamRegionDraft.value;
    const initial = gamingFramingSnapshot.value?.initialDraftBox ?? null;
    if (!draft || !initial) {
      facecamDraftDirty.value = false;
      return;
    }
    facecamDraftDirty.value = !areFacecamBoxesEqual(draft, initial, 0.0001);
  }

  function hasNonDefaultLayoutOrBackdrop(): boolean {
    if (
      Math.abs(
        clampGamingSplitRatio(gamingSplitRatio.value) -
          GAMING_SPLIT_RATIO_DEFAULT
      ) > 0.001
    ) {
      return true;
    }
    if (facecamPosition.value !== DEFAULT_FACECAM_POSITION) return true;
    if (facecamMode.value !== DEFAULT_FACECAM_MODE) return true;
    if (gameplayMode.value !== 'fill') return true;
    if (
      Math.round(gameplayPanX.value ?? GAMEPLAY_PAN_X_DEFAULT) !==
      GAMEPLAY_PAN_X_DEFAULT
    ) {
      return true;
    }
    if (
      facecamVerticalY.value !== null &&
      Math.abs(facecamVerticalY.value - 50) > 0.1
    ) {
      return true;
    }
    if (
      gameplayVerticalY.value !== null &&
      Math.abs(gameplayVerticalY.value - 50) > 0.1
    ) {
      return true;
    }
    if (landscapeBackground.value !== DEFAULT_LANDSCAPE_BG) return true;
    if (landscapeBlurRadius.value !== DEFAULT_LANDSCAPE_BLUR) return true;
    if (landscapeDarkness.value !== DEFAULT_LANDSCAPE_DARKNESS) return true;
    return false;
  }

  const hasCustomGamingFraming = computed<boolean>(() => {
    if (hasNonDefaultLayoutOrBackdrop()) return true;
    if (facecamBox.value) return true;
    if (gamingFramingMode.value && facecamRegion.facecamRegionDraft.value) {
      const sourceBaseline =
        facecamRegion.sourceFacecamBox.value ?? DEFAULT_FACECAM_BOX;
      if (
        !areFacecamBoxesEqual(
          facecamRegion.facecamRegionDraft.value,
          sourceBaseline,
          0.0005
        )
      ) {
        return true;
      }
    }
    return false;
  });

  function captureSnapshot(initialDraftBox: FacecamBox): GamingFramingSnapshot {
    return {
      gamingSplitRatio: clampGamingSplitRatio(gamingSplitRatio.value),
      facecamPosition: facecamPosition.value,
      facecamMode: facecamMode.value,
      gameplayMode: gameplayMode.value,
      gameplayPanX: gameplayPanX.value ?? GAMEPLAY_PAN_X_DEFAULT,
      facecamVerticalY: facecamVerticalY.value,
      gameplayVerticalY: gameplayVerticalY.value,
      landscapeBackground: landscapeBackground.value,
      landscapeBlurRadius: landscapeBlurRadius.value,
      landscapeDarkness: landscapeDarkness.value,
      facecamBox: facecamBox.value ? { ...facecamBox.value } : null,
      initialDraftBox: { ...initialDraftBox }
    };
  }

  function restoreSnapshot(snap: GamingFramingSnapshot): void {
    gamingSplitRatio.value = snap.gamingSplitRatio;
    facecamPosition.value = snap.facecamPosition;
    facecamMode.value = snap.facecamMode;
    gameplayMode.value = snap.gameplayMode;
    gameplayPanX.value = snap.gameplayPanX;
    facecamVerticalY.value = snap.facecamVerticalY;
    gameplayVerticalY.value = snap.gameplayVerticalY;
    landscapeBackground.value = snap.landscapeBackground;
    landscapeBlurRadius.value = snap.landscapeBlurRadius;
    landscapeDarkness.value = snap.landscapeDarkness;
    facecamBox.value = snap.facecamBox ? { ...snap.facecamBox } : null;
  }

  function enterGamingFramingMode(
    enterOptions: EnterGamingFramingOptions = {}
  ): boolean {
    if (videoLayout.value !== 'gaming_split') return false;
    if (isSwitchingClip.value) return false;
    if (renderStatus.value === 'rendering' || Boolean(outputUrl.value)) {
      return false;
    }

    const view: GamingFramingView = enterOptions.view ?? 'layout';
    const sourceWidth = enterOptions.sourceWidth ?? 1920;
    const sourceHeight = enterOptions.sourceHeight ?? 1080;

    // Seed snapshot before entering inner Facecam state helper
    const seedBefore =
      facecamBox.value ??
      facecamRegion.sourceFacecamBox.value ??
      DEFAULT_FACECAM_BOX;
    const clampedSeed = clampFacecamBox(
      { ...seedBefore },
      sourceWidth,
      sourceHeight,
      null
    );
    const snapshot = captureSnapshot(clampedSeed);

    const entered = facecamRegion.enterFacecamRegionMode(
      sourceWidth,
      sourceHeight
    );
    if (!entered) return false;

    coverEditMode.value = false;
    splitFramingMode.value = false;
    isPlaying.value = false;
    selectedTimelineItem.value = null;

    gamingFramingSnapshot.value = {
      ...snapshot,
      initialDraftBox: {
        ...(facecamRegion.facecamRegionDraft.value ?? clampedSeed)
      }
    };
    gamingFramingView.value = view;
    facecamRegion.facecamRegionEditMode.value = view === 'facecam';
    gamingFramingMode.value = true;
    facecamDraftDirty.value = false;

    if (
      options.bindAutoExitWatchers &&
      folderName.value &&
      hydratedSourceFacecamFolder.value !== folderName.value &&
      facecamRegion.sourceFacecamBox.value === null
    ) {
      void facecamRegion.refreshSourceFacecamBox(folderName.value);
    }

    return true;
  }

  function enterFacecamRegionMode(
    sourceWidth = 1920,
    sourceHeight = 1080
  ): boolean {
    return enterGamingFramingMode({
      view: 'facecam',
      sourceWidth,
      sourceHeight
    });
  }

  function setGamingFramingView(view: GamingFramingView): void {
    if (!gamingFramingMode.value) return;
    gamingFramingView.value = view;
    // Keep draft alive across switches; only toggle the 16:9 source flag for previewProjection
    facecamRegion.facecamRegionEditMode.value = view === 'facecam';
  }

  function setFacecamAspectPreset(
    preset: FacecamAspectPreset,
    sourceWidth = 1920,
    sourceHeight = 1080
  ): void {
    facecamRegion.setFacecamAspectPreset(preset, sourceWidth, sourceHeight);
    syncDraftDirty();
  }

  function updateFacecamRegionDraft(
    next: FacecamBox,
    sourceWidth = 1920,
    sourceHeight = 1080,
    lockedPixelAspect?: number | null
  ): void {
    facecamRegion.updateFacecamRegionDraft(
      next,
      sourceWidth,
      sourceHeight,
      lockedPixelAspect
    );
    syncDraftDirty();
  }

  function moveFacecamRegionDraft(
    dx: number,
    dy: number,
    sourceWidth = 1920,
    sourceHeight = 1080
  ): void {
    facecamRegion.moveFacecamRegionDraft(dx, dy, sourceWidth, sourceHeight);
    syncDraftDirty();
  }

  function resizeFacecamRegionDraft(
    nextWidth: number,
    sourceWidth = 1920,
    sourceHeight = 1080
  ): void {
    facecamRegion.resizeFacecamRegionDraft(
      nextWidth,
      sourceWidth,
      sourceHeight
    );
    syncDraftDirty();
  }

  async function redetectFacecamRegion(
    sourceWidth = 1920,
    sourceHeight = 1080
  ): Promise<FacecamBox | null> {
    const detected = await facecamRegion.redetectFacecamRegion(
      sourceWidth,
      sourceHeight
    );
    if (detected && gamingFramingSnapshot.value) {
      const nextInitial = clampFacecamBox(
        { ...detected },
        sourceWidth,
        sourceHeight,
        null
      );
      gamingFramingSnapshot.value = {
        ...gamingFramingSnapshot.value,
        initialDraftBox: nextInitial
      };
      facecamDraftDirty.value = false;
    }
    return detected;
  }

  function clearSessionState(): void {
    gamingFramingMode.value = false;
    gamingFramingView.value = 'layout';
    gamingFramingSnapshot.value = null;
    facecamDraftDirty.value = false;
    facecamRegion.facecamRegionEditMode.value = false;
    facecamRegion.facecamRegionDraft.value = null;
    facecamRegion.facecamRegionSaveError.value = null;
    facecamRegion.facecamRegionNotice.value = null;
  }

  async function commitGamingFramingMode(
    commitOptions: CommitGamingFramingOptions = {}
  ): Promise<boolean> {
    if (!gamingFramingMode.value) return false;

    const draft = facecamRegion.facecamRegionDraft.value;
    const initial = gamingFramingSnapshot.value?.initialDraftBox ?? null;
    const draftChanged = Boolean(
      draft && initial && !areFacecamBoxesEqual(draft, initial, 0.0001)
    );
    const shouldSaveFacecam =
      Boolean(commitOptions.forceSaveFacecam) ||
      facecamDraftDirty.value ||
      draftChanged;

    if (shouldSaveFacecam) {
      const saved = await facecamRegion.saveFacecamRegion({
        scope: commitOptions.scope
      });
      if (!saved) {
        // Keep session open and preserve current view so inline error stays visible
        facecamRegion.facecamRegionEditMode.value =
          gamingFramingView.value === 'facecam';
        return false;
      }
    }

    clearSessionState();
    return true;
  }

  async function saveFacecamRegion(
    saveOptions: SaveFacecamRegionOptions = {}
  ): Promise<boolean> {
    if (!gamingFramingMode.value) {
      return facecamRegion.saveFacecamRegion(saveOptions);
    }
    return commitGamingFramingMode({
      scope: saveOptions.scope,
      forceSaveFacecam: true
    });
  }

  function cancelGamingFramingMode(
    cancelOptions: CancelGamingFramingOptions = {}
  ): void {
    const shouldRevert = cancelOptions.revert ?? true;
    const snap = gamingFramingSnapshot.value;
    if (shouldRevert && snap) {
      restoreSnapshot(snap);
    }
    facecamRegion.cancelFacecamRegionMode({ revertMode: false });
    gamingFramingMode.value = false;
    gamingFramingView.value = 'layout';
    gamingFramingSnapshot.value = null;
    facecamDraftDirty.value = false;
  }

  function cancelFacecamRegionMode(
    cancelOptions: { revertMode?: boolean } = {}
  ): void {
    cancelGamingFramingMode({ revert: cancelOptions.revertMode ?? true });
  }

  function resetGamingFraming(sourceWidth = 1920, sourceHeight = 1080): void {
    gamingSplitRatio.value = GAMING_SPLIT_RATIO_DEFAULT;
    facecamPosition.value = DEFAULT_FACECAM_POSITION;
    facecamMode.value = DEFAULT_FACECAM_MODE;
    gameplayMode.value = 'fill';
    gameplayPanX.value = GAMEPLAY_PAN_X_DEFAULT;
    facecamVerticalY.value = null;
    gameplayVerticalY.value = null;
    landscapeBackground.value = DEFAULT_LANDSCAPE_BG;
    landscapeBlurRadius.value = DEFAULT_LANDSCAPE_BLUR;
    landscapeDarkness.value = DEFAULT_LANDSCAPE_DARKNESS;
    // Revert any clip-only Facecam override back to Source Video without deleting the source box
    facecamBox.value = null;
    facecamRegion.facecamRegionSaveError.value = null;
    facecamRegion.facecamRegionNotice.value = null;

    if (gamingFramingMode.value) {
      const sourceBaseline = clampFacecamBox(
        { ...(facecamRegion.sourceFacecamBox.value ?? DEFAULT_FACECAM_BOX) },
        sourceWidth,
        sourceHeight,
        null
      );
      facecamRegion.facecamRegionAspectPreset.value = 'free';
      facecamRegion.facecamRegionDraft.value = { ...sourceBaseline };
      if (gamingFramingSnapshot.value) {
        // Keep snap.facecamBox intact for Cancel rollback, while avoiding a redundant POST on Done
        gamingFramingSnapshot.value = {
          ...gamingFramingSnapshot.value,
          initialDraftBox: { ...sourceBaseline }
        };
      }
      facecamDraftDirty.value = false;
    }
  }

  function resetSourceFacecamState(): void {
    cancelGamingFramingMode({ revert: false });
    facecamRegion.resetSourceFacecamState();
  }

  if (options.bindAutoExitWatchers) {
    watch(
      [
        videoLayout,
        coverEditMode,
        splitFramingMode,
        renderStatus,
        outputUrl,
        isSwitchingClip
      ],
      () => {
        if (gamingFramingMode.value) {
          const shouldExit =
            videoLayout.value !== 'gaming_split' ||
            coverEditMode.value ||
            splitFramingMode.value ||
            isSwitchingClip.value ||
            renderStatus.value === 'rendering' ||
            Boolean(outputUrl.value);
          if (shouldExit) {
            cancelGamingFramingMode({ revert: true });
          }
        }
        if (
          videoLayout.value === 'gaming_split' &&
          folderName.value &&
          hydratedSourceFacecamFolder.value !== folderName.value
        ) {
          void facecamRegion.refreshSourceFacecamBox(folderName.value);
        }
      },
      { flush: 'sync' }
    );

    watch(
      [clipId, folderName],
      ([nextClipId, nextFolder], [prevClipId, prevFolder]) => {
        if (
          gamingFramingMode.value &&
          (nextClipId !== prevClipId || nextFolder !== prevFolder)
        ) {
          cancelGamingFramingMode({ revert: false });
        }
        if (nextFolder !== prevFolder) {
          if (!nextFolder) {
            facecamRegion.sourceFacecamBox.value = null;
            hydratedSourceFacecamFolder.value = null;
          } else if (hydratedSourceFacecamFolder.value !== nextFolder) {
            facecamRegion.sourceFacecamBox.value = null;
            hydratedSourceFacecamFolder.value = null;
            if (videoLayout.value === 'gaming_split') {
              void facecamRegion.refreshSourceFacecamBox(nextFolder);
            }
          }
        }
      },
      { flush: 'sync' }
    );
  }

  return {
    // Unified Gaming Framing Mode state & actions
    gamingFramingMode,
    gamingFramingView,
    hasCustomGamingFraming,
    enterGamingFramingMode,
    setGamingFramingView,
    commitGamingFramingMode,
    cancelGamingFramingMode,
    resetGamingFraming,

    // Existing Facecam Region state & actions (re-exported seamlessly)
    facecamRegionEditMode: facecamRegion.facecamRegionEditMode,
    facecamRegionDraft: facecamRegion.facecamRegionDraft,
    facecamRegionAspectPreset: facecamRegion.facecamRegionAspectPreset,
    facecamRegionSaveScope: facecamRegion.facecamRegionSaveScope,
    isSavingSourceFacecamBox: facecamRegion.isSavingSourceFacecamBox,
    isRedetectingFacecamBox: facecamRegion.isRedetectingFacecamBox,
    facecamRegionSaveError: facecamRegion.facecamRegionSaveError,
    facecamRegionNotice: facecamRegion.facecamRegionNotice,
    facecamRegionHudPosition: facecamRegion.facecamRegionHudPosition,
    sourceFacecamBox: facecamRegion.sourceFacecamBox,
    effectiveFacecamBox: facecamRegion.effectiveFacecamBox,
    hasClipFacecamOverride: facecamRegion.hasClipFacecamOverride,
    refreshSourceFacecamBox: facecamRegion.refreshSourceFacecamBox,
    enterFacecamRegionMode,
    setFacecamAspectPreset,
    updateFacecamRegionDraft,
    moveFacecamRegionDraft,
    resizeFacecamRegionDraft,
    setFacecamRegionSaveScope: facecamRegion.setFacecamRegionSaveScope,
    redetectFacecamRegion,
    saveFacecamRegion,
    cancelFacecamRegionMode,
    resetClipFacecamToSource: facecamRegion.resetClipFacecamToSource,
    setFacecamRegionHudPosition: facecamRegion.setFacecamRegionHudPosition,
    resetFacecamRegionHudPosition: facecamRegion.resetFacecamRegionHudPosition,
    resetSourceFacecamState
  };
};
