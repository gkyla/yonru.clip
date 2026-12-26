// useFacecamRegionMode.ts - Orchestrates on-canvas 16:9 Facecam Region editing,
// source-level inheritance vs per-clip overrides, corner snap presets, and auto-exit lifecycle.
import { computed, watch } from 'vue';
import { DEFAULT_FACECAM_BOX } from '@yonru/remotion';
import type {
  FacecamBox,
  FacecamCornerPreset,
  FacecamSaveScope,
  SplitFramingHudPosition,
  TimelineTrackItem,
  VideoLayoutMode
} from '../types/clipper';
import { resolveApiBase } from '../utils/apiBase';
import {
  loadSourceFacecamBox,
  redetectSourceFacecamBox,
  saveSourceFacecamBox,
  type HttpFetcher
} from '../utils/clipSessionClient';

export const FACECAM_MIN_WIDTH = 0.1;
export const FACECAM_MAX_WIDTH = 0.65;
export const FACECAM_DEFAULT_WIDTH = 0.25;
export const FACECAM_CORNER_MARGIN_X = 0.02;
export const FACECAM_CORNER_MARGIN_Y = 0.02;
export const FACECAM_TARGET_ASPECT = 16 / 9;
const FACECAM_MATCH_EPSILON = 0.005;

function roundCoord(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function resolveSafeSourceSize(
  sourceWidth?: number,
  sourceHeight?: number
): { width: number; height: number } {
  const width =
    typeof sourceWidth === 'number' &&
    Number.isFinite(sourceWidth) &&
    sourceWidth > 0
      ? sourceWidth
      : 1920;
  const height =
    typeof sourceHeight === 'number' &&
    Number.isFinite(sourceHeight) &&
    sourceHeight > 0
      ? sourceHeight
      : 1080;
  return { width, height };
}

/**
 * Compute normalized height that maintains a locked 16:9 pixel aspect ratio
 * for any source frame dimensions (equals w on a 16:9 source).
 */
export function computeFacecamHeightForWidth(
  width: number,
  sourceWidth = 1920,
  sourceHeight = 1080
): number {
  const { width: srcW, height: srcH } = resolveSafeSourceSize(
    sourceWidth,
    sourceHeight
  );
  const sourceAspect = srcW / srcH;
  return roundCoord(width * (sourceAspect / FACECAM_TARGET_ASPECT));
}

/**
 * Clamp a Facecam Region box to [0..1] while preserving a locked 16:9 pixel aspect ratio.
 */
export function clampFacecamBox(
  raw: FacecamBox,
  sourceWidth = 1920,
  sourceHeight = 1080
): FacecamBox {
  const { width: srcW, height: srcH } = resolveSafeSourceSize(
    sourceWidth,
    sourceHeight
  );
  const aspectFactor = srcW / srcH / FACECAM_TARGET_ASPECT;
  const maxWidthByHeight = aspectFactor > 0 ? 1 / aspectFactor : 1;
  const effectiveMaxW = Math.max(
    FACECAM_MIN_WIDTH,
    Math.min(FACECAM_MAX_WIDTH, maxWidthByHeight, 1)
  );
  const rawW = Number.isFinite(raw.w) ? raw.w : FACECAM_DEFAULT_WIDTH;
  const w = Math.max(FACECAM_MIN_WIDTH, Math.min(effectiveMaxW, rawW));
  const h = Math.max(0.01, Math.min(1, w * aspectFactor));
  const safeW = aspectFactor > 0 ? Math.min(w, h / aspectFactor) : w;

  const rawX = Number.isFinite(raw.x) ? raw.x : FACECAM_CORNER_MARGIN_X;
  const rawY = Number.isFinite(raw.y) ? raw.y : FACECAM_CORNER_MARGIN_Y;
  const x = Math.max(0, Math.min(1 - safeW, rawX));
  const y = Math.max(0, Math.min(1 - h, rawY));

  return {
    x: roundCoord(x),
    y: roundCoord(y),
    w: roundCoord(safeW),
    h: roundCoord(h)
  };
}

export function buildCornerPresetFacecamBox(
  corner: FacecamCornerPreset,
  width = FACECAM_DEFAULT_WIDTH,
  sourceWidth = 1920,
  sourceHeight = 1080
): FacecamBox {
  const clampedSize = clampFacecamBox(
    { x: 0, y: 0, w: width, h: width },
    sourceWidth,
    sourceHeight
  );
  const { w, h } = clampedSize;
  const marginX = Math.min(FACECAM_CORNER_MARGIN_X, Math.max(0, (1 - w) / 2));
  const marginY = Math.min(FACECAM_CORNER_MARGIN_Y, Math.max(0, (1 - h) / 2));

  const x = corner === 'tr' || corner === 'br' ? 1 - w - marginX : marginX;
  const y = corner === 'bl' || corner === 'br' ? 1 - h - marginY : marginY;

  return clampFacecamBox({ x, y, w, h }, sourceWidth, sourceHeight);
}

export function areFacecamBoxesEqual(
  a: FacecamBox | null | undefined,
  b: FacecamBox | null | undefined,
  epsilon = FACECAM_MATCH_EPSILON
): boolean {
  if (!a || !b) return false;
  return (
    Math.abs(a.x - b.x) <= epsilon &&
    Math.abs(a.y - b.y) <= epsilon &&
    Math.abs(a.w - b.w) <= epsilon &&
    Math.abs(a.h - b.h) <= epsilon
  );
}

export interface FacecamRegionModeOptions {
  bindAutoExitWatchers?: boolean;
  apiBase?: string;
  fetcher?: HttpFetcher;
}

export interface SaveFacecamRegionOptions {
  scope?: FacecamSaveScope;
}

export const useFacecamRegionMode = (
  options: FacecamRegionModeOptions = {}
) => {
  const apiBase = options.apiBase ?? resolveApiBase();

  const facecamRegionEditMode = useState<boolean>(
    'facecamRegionEditMode',
    () => false
  );
  const facecamRegionDraft = useState<FacecamBox | null>(
    'facecamRegionDraft',
    () => null
  );
  const facecamRegionSaveScope = useState<FacecamSaveScope>(
    'facecamRegionSaveScope',
    () => 'source'
  );
  const isSavingSourceFacecamBox = useState<boolean>(
    'isSavingSourceFacecamBox',
    () => false
  );
  const isRedetectingFacecamBox = useState<boolean>(
    'isRedetectingFacecamBox',
    () => false
  );
  const facecamRegionSaveError = useState<string | null>(
    'facecamRegionSaveError',
    () => null
  );
  const facecamRegionNotice = useState<string | null>(
    'facecamRegionNotice',
    () => null
  );
  const facecamRegionHudPosition = useState<SplitFramingHudPosition | null>(
    'facecamRegionHudPosition',
    () => null
  );

  const facecamBox = useState<FacecamBox | null>('facecamBox', () => null);
  const sourceFacecamBox = useState<FacecamBox | null>(
    'sourceFacecamBox',
    () => null
  );
  const hydratedSourceFacecamFolder = useState<string | null>(
    'hydratedSourceFacecamFolder',
    () => null
  );
  const videoLayout = useState<VideoLayoutMode>(
    'videoLayout',
    () => 'vertical'
  );
  const folderName = useState<string | null>('folderName', () => null);
  const clipId = useState<string | null>('clipId', () => null);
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

  let sourceFetchSeq = 0;

  const effectiveFacecamBox = computed<FacecamBox>(
    () => facecamBox.value ?? sourceFacecamBox.value ?? DEFAULT_FACECAM_BOX
  );

  const hasClipFacecamOverride = computed<boolean>(() =>
    Boolean(facecamBox.value)
  );

  const activeCornerPreset = computed<FacecamCornerPreset | null>(() => {
    const active = facecamRegionDraft.value ?? effectiveFacecamBox.value;
    if (!active) return null;
    const corners: FacecamCornerPreset[] = ['tl', 'tr', 'bl', 'br'];
    for (const corner of corners) {
      const preset = buildCornerPresetFacecamBox(corner, active.w);
      if (areFacecamBoxesEqual(active, preset)) {
        return corner;
      }
    }
    return null;
  });

  async function refreshSourceFacecamBox(
    explicitFolder?: string | null
  ): Promise<FacecamBox | null> {
    const targetFolder = explicitFolder ?? folderName.value;
    if (!targetFolder) {
      sourceFacecamBox.value = null;
      hydratedSourceFacecamFolder.value = null;
      return null;
    }
    const seq = ++sourceFetchSeq;
    try {
      const loaded = await loadSourceFacecamBox(targetFolder, {
        apiBase,
        fetcher: options.fetcher
      });
      if (seq === sourceFetchSeq && targetFolder === folderName.value) {
        sourceFacecamBox.value = loaded;
        hydratedSourceFacecamFolder.value = targetFolder;
      }
      return loaded;
    } catch {
      return sourceFacecamBox.value;
    }
  }

  function enterFacecamRegionMode(
    sourceWidth = 1920,
    sourceHeight = 1080
  ): boolean {
    if (videoLayout.value !== 'gaming_split') return false;
    if (isSwitchingClip.value) return false;
    if (renderStatus.value === 'rendering' || Boolean(outputUrl.value)) {
      return false;
    }

    coverEditMode.value = false;
    splitFramingMode.value = false;
    isPlaying.value = false;
    selectedTimelineItem.value = null;
    facecamRegionSaveError.value = null;
    facecamRegionNotice.value = null;
    facecamRegionSaveScope.value = 'source';

    const seed =
      facecamBox.value ?? sourceFacecamBox.value ?? DEFAULT_FACECAM_BOX;
    facecamRegionDraft.value = clampFacecamBox(
      { ...seed },
      sourceWidth,
      sourceHeight
    );
    facecamRegionEditMode.value = true;
    if (
      options.bindAutoExitWatchers &&
      folderName.value &&
      hydratedSourceFacecamFolder.value !== folderName.value &&
      sourceFacecamBox.value === null
    ) {
      void refreshSourceFacecamBox(folderName.value);
    }
    return true;
  }

  function updateFacecamRegionDraft(
    next: FacecamBox,
    sourceWidth = 1920,
    sourceHeight = 1080
  ): void {
    facecamRegionSaveError.value = null;
    facecamRegionNotice.value = null;
    facecamRegionDraft.value = clampFacecamBox(next, sourceWidth, sourceHeight);
  }

  function moveFacecamRegionDraft(
    dx: number,
    dy: number,
    sourceWidth = 1920,
    sourceHeight = 1080
  ): void {
    const current = facecamRegionDraft.value ?? effectiveFacecamBox.value;
    updateFacecamRegionDraft(
      {
        x: current.x + dx,
        y: current.y + dy,
        w: current.w,
        h: current.h
      },
      sourceWidth,
      sourceHeight
    );
  }

  function resizeFacecamRegionDraft(
    nextWidth: number,
    sourceWidth = 1920,
    sourceHeight = 1080
  ): void {
    const current = facecamRegionDraft.value ?? effectiveFacecamBox.value;
    const h = computeFacecamHeightForWidth(
      nextWidth,
      sourceWidth,
      sourceHeight
    );
    updateFacecamRegionDraft(
      {
        x: current.x,
        y: current.y,
        w: nextWidth,
        h
      },
      sourceWidth,
      sourceHeight
    );
  }

  function applyFacecamCornerPreset(
    corner: FacecamCornerPreset,
    sourceWidth = 1920,
    sourceHeight = 1080
  ): void {
    const current = facecamRegionDraft.value ?? effectiveFacecamBox.value;
    facecamRegionSaveError.value = null;
    facecamRegionNotice.value = null;
    facecamRegionDraft.value = buildCornerPresetFacecamBox(
      corner,
      current.w,
      sourceWidth,
      sourceHeight
    );
  }

  function setFacecamRegionSaveScope(scope: FacecamSaveScope): void {
    facecamRegionSaveScope.value = scope;
    facecamRegionSaveError.value = null;
    facecamRegionNotice.value = null;
  }

  function cancelFacecamRegionMode(): void {
    facecamRegionEditMode.value = false;
    facecamRegionDraft.value = null;
    facecamRegionSaveError.value = null;
    facecamRegionNotice.value = null;
  }

  async function redetectFacecamRegion(
    sourceWidth = 1920,
    sourceHeight = 1080
  ): Promise<FacecamBox | null> {
    if (isRedetectingFacecamBox.value || isSavingSourceFacecamBox.value) {
      return null;
    }
    const targetFolder = folderName.value;
    if (!targetFolder) {
      facecamRegionSaveError.value =
        'No parent source video is loaded to detect a facecam.';
      return null;
    }

    const seq = ++sourceFetchSeq;
    isRedetectingFacecamBox.value = true;
    facecamRegionSaveError.value = null;
    facecamRegionNotice.value = null;
    try {
      const res = await redetectSourceFacecamBox(targetFolder, {
        clipId: clipId.value,
        apiBase,
        fetcher: options.fetcher
      });
      if (seq !== sourceFetchSeq || targetFolder !== folderName.value) {
        return null;
      }
      if (res.facecam_box) {
        sourceFacecamBox.value = res.facecam_box;
        hydratedSourceFacecamFolder.value = targetFolder;
        facecamBox.value = null;
        facecamRegionDraft.value = clampFacecamBox(
          { ...res.facecam_box },
          sourceWidth,
          sourceHeight
        );
        facecamRegionNotice.value =
          'Detected facecam region and saved to the source video.';
        return res.facecam_box;
      }
      sourceFacecamBox.value = null;
      hydratedSourceFacecamFolder.value = targetFolder;
      facecamRegionNotice.value =
        'No corner facecam detected. Drag the frame or pick a corner preset.';
      return null;
    } catch (err: unknown) {
      facecamRegionSaveError.value =
        err instanceof Error
          ? err.message
          : 'Could not re-detect facecam region.';
      return null;
    } finally {
      isRedetectingFacecamBox.value = false;
    }
  }

  async function saveFacecamRegion(
    saveOptions: SaveFacecamRegionOptions = {}
  ): Promise<boolean> {
    const draft = facecamRegionDraft.value;
    if (!draft) {
      cancelFacecamRegionMode();
      return false;
    }

    const scope = saveOptions.scope ?? facecamRegionSaveScope.value;
    facecamRegionSaveError.value = null;
    facecamRegionNotice.value = null;

    if (scope === 'clip') {
      facecamBox.value = { ...draft };
      facecamRegionEditMode.value = false;
      facecamRegionDraft.value = null;
      return true;
    }

    const targetFolder = folderName.value;
    if (!targetFolder) {
      facecamRegionSaveError.value =
        'No parent source video is loaded. Save for this clip only.';
      return false;
    }

    isSavingSourceFacecamBox.value = true;
    try {
      const saved = await saveSourceFacecamBox(targetFolder, draft, {
        apiBase,
        fetcher: options.fetcher
      });
      const resolved = saved ?? { ...draft };
      sourceFacecamBox.value = resolved;
      hydratedSourceFacecamFolder.value = targetFolder;
      // Keep the current clip inheriting from the parent source so future source updates propagate.
      facecamBox.value = null;
      facecamRegionEditMode.value = false;
      facecamRegionDraft.value = null;
      return true;
    } catch (err: unknown) {
      facecamRegionSaveError.value =
        err instanceof Error
          ? err.message
          : 'Could not save facecam region to the source video.';
      return false;
    } finally {
      isSavingSourceFacecamBox.value = false;
    }
  }

  function resetClipFacecamToSource(): void {
    facecamBox.value = null;
    facecamRegionSaveError.value = null;
    facecamRegionNotice.value = null;
  }

  function setFacecamRegionHudPosition(
    position: SplitFramingHudPosition | null
  ): void {
    facecamRegionHudPosition.value = position
      ? {
          x: Math.round(position.x),
          y: Math.round(position.y),
          width: Math.round(position.width)
        }
      : null;
  }

  function resetFacecamRegionHudPosition(): void {
    facecamRegionHudPosition.value = null;
  }

  function resetSourceFacecamState(): void {
    sourceFetchSeq++;
    cancelFacecamRegionMode();
    sourceFacecamBox.value = null;
    hydratedSourceFacecamFolder.value = null;
  }

  if (options.bindAutoExitWatchers) {
    watch(
      [videoLayout, coverEditMode, renderStatus, outputUrl, isSwitchingClip],
      () => {
        if (facecamRegionEditMode.value) {
          const shouldExit =
            videoLayout.value !== 'gaming_split' ||
            coverEditMode.value ||
            isSwitchingClip.value ||
            renderStatus.value === 'rendering' ||
            Boolean(outputUrl.value);
          if (shouldExit) {
            cancelFacecamRegionMode();
          }
        }
        if (
          videoLayout.value === 'gaming_split' &&
          folderName.value &&
          hydratedSourceFacecamFolder.value !== folderName.value
        ) {
          void refreshSourceFacecamBox(folderName.value);
        }
      },
      { flush: 'sync' }
    );

    watch(
      [clipId, folderName],
      ([nextClipId, nextFolder], [prevClipId, prevFolder]) => {
        if (
          facecamRegionEditMode.value &&
          (nextClipId !== prevClipId || nextFolder !== prevFolder)
        ) {
          cancelFacecamRegionMode();
        }
        if (nextFolder !== prevFolder) {
          if (!nextFolder) {
            sourceFetchSeq++;
            sourceFacecamBox.value = null;
            hydratedSourceFacecamFolder.value = null;
          } else if (hydratedSourceFacecamFolder.value !== nextFolder) {
            sourceFacecamBox.value = null;
            hydratedSourceFacecamFolder.value = null;
            if (videoLayout.value === 'gaming_split') {
              void refreshSourceFacecamBox(nextFolder);
            }
          }
        }
      },
      { flush: 'sync' }
    );
  }

  return {
    facecamRegionEditMode,
    facecamRegionDraft,
    facecamRegionSaveScope,
    isSavingSourceFacecamBox,
    isRedetectingFacecamBox,
    facecamRegionSaveError,
    facecamRegionNotice,
    facecamRegionHudPosition,
    sourceFacecamBox,
    effectiveFacecamBox,
    hasClipFacecamOverride,
    activeCornerPreset,
    refreshSourceFacecamBox,
    enterFacecamRegionMode,
    updateFacecamRegionDraft,
    moveFacecamRegionDraft,
    resizeFacecamRegionDraft,
    applyFacecamCornerPreset,
    setFacecamRegionSaveScope,
    redetectFacecamRegion,
    saveFacecamRegion,
    cancelFacecamRegionMode,
    resetClipFacecamToSource,
    setFacecamRegionHudPosition,
    resetFacecamRegionHudPosition,
    resetSourceFacecamState
  };
};
