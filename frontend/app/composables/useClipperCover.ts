// useClipperCover.ts - Lean reactive composable delegating to CoverCompositionCoordinator
import { useTimelineState } from './useTimelineState';
import { useAppNotifier } from './useAppNotifier';
import { CoverCompositionCoordinator } from '../utils/coverEngine';
import type {
  CoverPanelTab,
  CoverTextOverlay,
  DefaultCoverStyle
} from '../types/clipper';

export interface ClipperCoverDependencies {
  timeline?: ReturnType<typeof useTimelineState>;
  onSaveCoverConfig?: () => Promise<void> | void;
}

export const useClipperCover = (deps: ClipperCoverDependencies = {}) => {
  const API_BASE = resolveApiBase();
  const timeline = deps.timeline ?? useTimelineState();

  // Ingestion & basic states shared via useState keys
  const jobId = useState<string | null>('jobId');
  const videoFps = useState<number>('videoFps', () => 30);
  const currentTime = useState<number>('currentTime', () => 0);
  const folderName = useState<string | null>('folderName');
  const clipId = useState<string | null>('clipId');

  // Cover core states
  const coverEnabled = useState<boolean>('coverEnabled', () => false);
  const coverUrl = useState<string | null>('coverUrl', () => null);
  const coverDuration = useState<number>('coverDuration', () => 1.0);
  const coverScreenshotTime = useState<number>('coverScreenshotTime', () => 0);
  const coverTextOverlays = useState<CoverTextOverlay[]>(
    'coverTextOverlays',
    () => []
  );
  const coverEditMode = useState<boolean>('coverEditMode', () => false);
  const coverXOffset = useState<number>('coverXOffset', () => 50);
  const coverBackgroundDim = useState<number>('coverBackgroundDim', () => 0);
  const coverBackgroundBlur = useState<number>('coverBackgroundBlur', () => 0);
  const defaultCoverStyle = useState<DefaultCoverStyle | null>(
    'defaultCoverStyle',
    () => null
  );
  const activeCoverTextId = useState<string | null>(
    'activeCoverTextId',
    () => null
  );
  const activeCoverPanelTab = useState<CoverPanelTab>(
    'activeCoverPanelTab',
    () => 'cover'
  );

  // Loading/saving transient states
  const isDeletingCover = ref(false);
  const isCapturingCover = useState<boolean>('isCapturingCover', () => false);
  const isPickingCoverFrame = useState<boolean>(
    'isPickingCoverFrame',
    () => false
  );

  // Toast notification state
  const { toast, showToast } = useAppNotifier();

  // --- Watch Handlers for Cover side-effects ---
  let prevDuration = coverDuration.value;
  watch(coverDuration, newVal => {
    currentTime.value = CoverCompositionCoordinator.calculateDurationTimeShift(
      prevDuration,
      newVal,
      currentTime.value,
      coverEnabled.value
    );
    prevDuration = newVal;
  });

  // --- Operations ---

  function clearCoverFields(nextDuration: number) {
    coverEnabled.value = false;
    coverUrl.value = null;
    coverScreenshotTime.value = 0;
    coverTextOverlays.value = [];
    activeCoverTextId.value = null;
    activeCoverPanelTab.value = 'cover';
    coverXOffset.value = 50;
    coverDuration.value = nextDuration;
    coverBackgroundDim.value = 0;
    coverBackgroundBlur.value = 0;
    isPickingCoverFrame.value = false;
  }

  function resetCoverState() {
    timeline.isSavingLocked.value = true;
    const defaultDuration =
      defaultCoverStyle.value?.thumbnailDuration !== undefined
        ? CoverCompositionCoordinator.clampCoverDuration(
            defaultCoverStyle.value.thumbnailDuration
          )
        : 1.0;
    clearCoverFields(defaultDuration);

    nextTick(() => {
      timeline.isSavingLocked.value = false;
    });
  }

  function togglePickFromVideo() {
    const next = !isPickingCoverFrame.value;
    isPickingCoverFrame.value = next;
    if (next && currentTime.value < coverDuration.value) {
      currentTime.value = coverDuration.value;
    }
  }

  async function captureScreenshot(timestamp?: number, isAutoCapture = false) {
    if (!jobId.value) {
      isCapturingCover.value = false;
      showToast('No active job found to capture cover', 'error');
      return;
    }

    const hadCoverUrlBeforeCapture = Boolean(coverUrl.value);
    isCapturingCover.value = true;
    try {
      if (isAutoCapture) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      const requestTimestamp =
        CoverCompositionCoordinator.calculateScreenshotRequestTimestamp(
          timestamp,
          videoFps.value || 30
        );

      const res = await $fetch<{
        status: string;
        timestamp: number;
        cover_url?: string;
        thumbnail_url?: string;
      }>(`${API_BASE}/api/cover/screenshot`, {
        method: 'POST',
        body: {
          job_id: jobId.value,
          timestamp: requestTimestamp
        }
      });
      const resolvedUrl = res.cover_url || res.thumbnail_url;
      coverUrl.value = `${API_BASE}${resolvedUrl}?t=${Date.now()}`;
      coverScreenshotTime.value = timestamp ?? res.timestamp;
      coverEnabled.value = true;
      isPickingCoverFrame.value = false;
      if (!hadCoverUrlBeforeCapture && coverTextOverlays.value.length === 0) {
        addCoverText({ center: true });
      }
      showToast('Cover frame captured!', 'success');
      await new Promise(resolve => setTimeout(resolve, 500));
    } catch (e) {
      console.error('[cover] Failed to capture cover:', e);
      showToast('Failed to capture cover frame', 'error');
    } finally {
      isCapturingCover.value = false;
    }
  }

  function resolveTargetOverlay(
    targetId?: string | null
  ): CoverTextOverlay | undefined {
    const resolvedId = targetId ?? activeCoverTextId.value;
    if (resolvedId) {
      const matched = coverTextOverlays.value.find(o => o.id === resolvedId);
      if (matched) return matched;
    }
    return coverTextOverlays.value[0];
  }

  function addCoverText(options?: { center?: boolean }) {
    const created = CoverCompositionCoordinator.createOverlay(
      coverTextOverlays.value,
      defaultCoverStyle.value
    );
    const newOverlay =
      options?.center === true
        ? {
            ...created,
            ...CoverCompositionCoordinator.calculateCenteredOverlayPosition(
              created
            )
          }
        : created;
    coverTextOverlays.value = [...coverTextOverlays.value, newOverlay];
    activeCoverTextId.value = newOverlay.id;
  }

  function removeCoverText(id: string) {
    coverTextOverlays.value = coverTextOverlays.value.filter(t => t.id !== id);
    if (activeCoverTextId.value === id) {
      activeCoverTextId.value = coverTextOverlays.value[0]?.id ?? null;
    }
  }

  function duplicateCoverText(id?: string): CoverTextOverlay | null {
    const target = resolveTargetOverlay(id);
    if (!target) return null;
    const duplicated = CoverCompositionCoordinator.duplicateOverlay(
      coverTextOverlays.value,
      target.id
    );
    if (!duplicated) return null;
    coverTextOverlays.value = [...coverTextOverlays.value, duplicated];
    activeCoverTextId.value = duplicated.id;
    return duplicated;
  }

  function centerCoverText(
    id?: string,
    measuredSize?: { width: number; height: number } | null
  ): { x: number; y: number } | null {
    const target = resolveTargetOverlay(id);
    if (!target) return null;
    const centered =
      CoverCompositionCoordinator.calculateCenteredOverlayPosition(
        target,
        measuredSize
      );
    coverTextOverlays.value = coverTextOverlays.value.map(o =>
      o.id === target.id ? { ...o, x: centered.x, y: centered.y } : o
    );
    return centered;
  }

  async function toggleCover() {
    timeline.isTimelineShifting.value = true;
    timeline.isSavingLocked.value = true;

    try {
      if (!coverEnabled.value) {
        const originalTime = currentTime.value;

        if (!coverUrl.value) {
          if (!jobId.value) {
            isCapturingCover.value = false;
            return;
          }
          isCapturingCover.value = true;
          await new Promise(resolve => setTimeout(resolve, 350));
        }

        currentTime.value =
          CoverCompositionCoordinator.calculateToggleTimeShift(
            true,
            coverDuration.value,
            currentTime.value
          );
        coverEnabled.value = true;

        if (!coverUrl.value) {
          try {
            await captureScreenshot(originalTime, true);
          } catch (e) {
            console.error('[cover] Auto-capture during toggle failed:', e);
          } finally {
            isCapturingCover.value = false;
          }
        }
      } else {
        currentTime.value =
          CoverCompositionCoordinator.calculateToggleTimeShift(
            false,
            coverDuration.value,
            currentTime.value
          );
        coverEnabled.value = false;
      }

      await deps.onSaveCoverConfig?.();
    } finally {
      isCapturingCover.value = false;
      nextTick(() => {
        timeline.isTimelineShifting.value = false;
        timeline.isSavingLocked.value = false;
      });
    }
  }

  async function deleteCover() {
    if (!folderName.value || !clipId.value) return;

    try {
      await $fetch(
        `${API_BASE}/api/cover/${folderName.value}/${clipId.value}`,
        {
          method: 'DELETE'
        }
      );

      timeline.isTimelineShifting.value = true;
      timeline.isSavingLocked.value = true;
      isDeletingCover.value = true;

      if (coverEnabled.value) {
        currentTime.value = Math.max(
          0,
          currentTime.value - coverDuration.value
        );
      }

      clearCoverFields(1.0);

      await deps.onSaveCoverConfig?.();

      nextTick(() => {
        timeline.isTimelineShifting.value = false;
        timeline.isSavingLocked.value = false;
        isDeletingCover.value = false;
      });

      showToast('Cover slide deleted!', 'success');
    } catch {
      timeline.isTimelineShifting.value = false;
      timeline.isSavingLocked.value = false;
      isDeletingCover.value = false;
      showToast('Failed to delete cover slide', 'error');
    }
  }

  async function loadDefaultCoverStyle() {
    try {
      const res = await $fetch<{ style: DefaultCoverStyle }>(
        `${API_BASE}/api/default-cover-style`
      );
      defaultCoverStyle.value = res?.style || null;
    } catch {
      defaultCoverStyle.value = null;
    }
  }

  async function saveDefaultCoverStyle(targetId?: string) {
    const target = resolveTargetOverlay(targetId);
    if (!target) {
      showToast(
        'Add at least one text overlay to save its style as default!',
        'error'
      );
      return;
    }

    const style = CoverCompositionCoordinator.extractDefaultStyleFromOverlay(
      target,
      coverDuration.value
    );

    try {
      await $fetch(`${API_BASE}/api/default-cover-style`, {
        method: 'PUT',
        body: { style }
      });
      defaultCoverStyle.value = style;
      showToast('Default cover style saved!', 'success');
    } catch {
      showToast('Failed to save default cover style', 'error');
    }
  }

  function applyDefaultCoverStyle(targetId?: string) {
    if (!defaultCoverStyle.value) {
      showToast('No default style found to apply!', 'error');
      return;
    }
    const target = resolveTargetOverlay(targetId);
    if (!target) {
      showToast('Select a text overlay first!', 'error');
      return;
    }

    coverTextOverlays.value =
      CoverCompositionCoordinator.applyDefaultStyleToOverlays(
        coverTextOverlays.value,
        defaultCoverStyle.value,
        target.id
      );
    showToast('Applied default style to text overlay', 'success');
  }

  return {
    // Canonical Cover Slide API
    coverEnabled,
    coverUrl,
    coverDuration,
    coverScreenshotTime,
    coverTextOverlays,
    coverEditMode,
    coverXOffset,
    coverBackgroundDim,
    coverBackgroundBlur,
    activeCoverTextId,
    activeCoverPanelTab,
    isDeletingCover,
    isCapturingCover,
    isPickingCoverFrame,
    defaultCoverStyle,
    resetCoverState,
    captureScreenshot,
    togglePickFromVideo,
    addCoverText,
    removeCoverText,
    duplicateCoverText,
    centerCoverText,
    toggleCover,
    deleteCover,
    loadDefaultCoverStyle,
    saveDefaultCoverStyle,
    applyDefaultCoverStyle,

    // Backward compatibility aliases for thumbnail*
    thumbnailEnabled: coverEnabled,
    thumbnailUrl: coverUrl,
    thumbnailDuration: coverDuration,
    thumbnailScreenshotTime: coverScreenshotTime,
    thumbnailTextOverlays: coverTextOverlays,
    thumbnailEditMode: coverEditMode,
    thumbnailXOffset: coverXOffset,
    activeThumbnailTextId: activeCoverTextId,
    isDeletingThumbnail: isDeletingCover,
    isCapturingThumbnail: isCapturingCover,
    defaultThumbnailStyle: defaultCoverStyle,
    resetThumbnailState: resetCoverState,
    addThumbnailText: addCoverText,
    removeThumbnailText: removeCoverText,
    toggleThumbnail: toggleCover,
    deleteThumbnail: deleteCover,
    loadDefaultThumbnailStyle: loadDefaultCoverStyle,
    saveDefaultThumbnailStyle: saveDefaultCoverStyle,
    applyDefaultThumbnailStyle: applyDefaultCoverStyle,

    showToast
  };
};
