/**
 * WorkspacePersistenceCoordinator — Deep Domain Engine for Workspace Storage,
 * Setting Hydration, Reactive Watchers, and BeforeUnload Lifecycle Guards.
 */

import { effectScope, watch, type Ref } from 'vue';
import { isTextTrack } from './timelineHelpers';
import {
  ClipSessionSaveScheduler,
  type ClipSessionSaveDomain
} from './clipSessionSaveScheduler';
import {
  SHELL_STORAGE_KEYS,
  loadShellSettings,
  saveShellSetting,
  bindShellPersistence,
  parseJsonSetting,
  type ShellSettingsSchema,
  type ShellPromptReactivityContext as DomainPromptReactivityContext,
  type ShellLibraryReactivityContext as DomainLibraryReactivityContext
} from './shellPersistence';
import type {
  HookExtractionMode,
  HookIntentPreset,
  CachedVideo,
  LastAccessedClip,
  TimelineTrack,
  TimelineTrackItem,
  CoverTextOverlay,
  FacecamBox,
  FacecamMode,
  FacecamPosition,
  TranscriptSegment
} from '../types/clipper';

export type { DomainPromptReactivityContext, DomainLibraryReactivityContext };

export interface WorkspaceSettingsSchema extends ShellSettingsSchema {
  defaultTimelineTextStyle?: Record<string, any> | null;
}

export interface DomainEditorSessionReactivityContext {
  folderName?: Ref<string | null>;
  clipId?: Ref<string | null>;
  fullTranscript?: Ref<TranscriptSegment[]>;
  saveStyleSettings?: () => Promise<void> | void;
  saveClipSession?: () => Promise<unknown> | void;
  saveTimelineTracks?: () => Promise<void> | void;
  saveHistoryToBackend?: () => Promise<void> | void;
  saveCoverConfig?: () => Promise<void> | void;
  saveTranscript?: (isSilent?: boolean) => Promise<void> | void;
  saveScheduler?: ClipSessionSaveScheduler;
  scheduleSessionSave?: (
    domain: ClipSessionSaveDomain,
    delayMs?: number
  ) => boolean;
  flushSessionSaves?: () => Promise<unknown>;
  hasPendingSessionSaves?: () => boolean;
}

export interface DomainCoverReactivityContext {
  coverEnabled?: Ref<boolean>;
  coverDuration?: Ref<number>;
  coverScreenshotTime?: Ref<number>;
  coverTextOverlays?: Ref<CoverTextOverlay[]>;
  coverXOffset?: Ref<number>;
  coverBackgroundDim?: Ref<number>;
  coverBackgroundBlur?: Ref<number>;
  saveCoverConfig?: () => Promise<void> | void;
}

export interface DomainAuditorReactivityContext {
  loadBlacklistFromStorage: () => void;
}

export interface DomainTimelineReactivityContext {
  defaultTimelineTextStyle?: Ref<Record<string, any> | null>;
  timelineTracks?: Ref<TimelineTrack[]>;
  timelinePersistenceRevision?: Ref<number>;
  canvasGestureActive?: Ref<boolean>;
  timelineUndoStack?: Ref<any[]>;
  timelineRedoStack?: Ref<any[]>;
  historyRevision?: Ref<number>;
  isHydratingHistory?: Ref<boolean>;
  hasUnsavedHistory?: Ref<boolean>;
  isSavingHistory?: Ref<boolean>;
  isSavingLocked?: Ref<boolean>;
  isDraggingTimelineItem?: Ref<boolean>;
  saveTimelineTracks?: () => void;
  saveHistoryToBackend?: () => void;
  syncGlobalStylesToItem?: (item: TimelineTrackItem) => void;
  syncGlobalStylesToTextTracks?: () => boolean;
}

export interface DomainThumbnailReactivityContext {
  loadDefaultThumbnailStyle?: () => void;
}

export interface DomainSubtitleStyleReactivityContext {
  font?: Ref<string>;
  fontSize?: Ref<number>;
  subtitleFontWeight?: Ref<string | number>;
  subtitleTextTransform?: Ref<string>;
  subtitleTextColor?: Ref<string>;
  subtitleStrokeColor?: Ref<string>;
  subtitleStrokeWidth?: Ref<number>;
  subtitleBackground?: Ref<string>;
  subtitleBackgroundOpacity?: Ref<number>;
  subtitleWordSpacing?: Ref<number>;
  subtitlePreset?: Ref<string>;
  subtitlePosition?: Ref<string>;
  subtitleOffset?: Ref<number>;
  subtitleSyncOffset?: Ref<number>;
  subtitleAnimation?: Ref<string>;
  subtitleHighlightMode?: Ref<string>;
  subtitleHighlightColor?: Ref<string>;
  subtitleMode?: Ref<string>;
  subtitlesEnabled?: Ref<boolean>;
  videoLayout?: Ref<string>;
  gamingSplitRatio?: Ref<number>;
  facecamPosition?: Ref<FacecamPosition>;
  facecamMode?: Ref<FacecamMode>;
  gameplayMode?: Ref<string>;
  gameplayPanX?: Ref<number>;
  facecamVerticalY?: Ref<number | null>;
  gameplayVerticalY?: Ref<number | null>;
  facecamBox?: Ref<FacecamBox | null>;
  landscapeBackground?: Ref<string>;
  landscapeBlurRadius?: Ref<number>;
  landscapeDarkness?: Ref<number>;
  autoAdaptiveSubtitles?: Ref<boolean>;
  cropMode?: Ref<string>;
  cropPercentX?: Ref<number>;
  cropPercentXTop?: Ref<number>;
  cropPercentXBottom?: Ref<number>;
  splitZoomTop?: Ref<number>;
  splitZoomBottom?: Ref<number>;
  splitOffsetXTop?: Ref<number>;
  splitOffsetYTop?: Ref<number>;
  splitOffsetXBottom?: Ref<number>;
  splitOffsetYBottom?: Ref<number>;
}

export interface WorkspaceReactivityContext {
  // Domain-scoped contexts
  promptRepo?: DomainPromptReactivityContext;
  library?: DomainLibraryReactivityContext;
  editorSession?: DomainEditorSessionReactivityContext;
  auditor?: DomainAuditorReactivityContext;
  timeline?: DomainTimelineReactivityContext;
  thumbnail?: DomainThumbnailReactivityContext;
  cover?: DomainCoverReactivityContext;
  subtitleStyle?: DomainSubtitleStyleReactivityContext;

  // Backward-compatible flat context fields
  selectedPrompt?: Ref<string>;
  extractionMode?: Ref<HookExtractionMode>;
  selectedPresetId?: Ref<HookIntentPreset>;
  focusTopic?: Ref<string>;
  minDuration?: Ref<number>;
  maxDuration?: Ref<number>;
  whisperModel?: Ref<string>;
  language?: Ref<string>;
  lastAccessedVideoId?: Ref<string | null>;
  lastAccessedVideoStored?: Ref<CachedVideo | null>;
  lastAccessedClip?: Ref<LastAccessedClip | null>;

  folderName?: Ref<string | null>;
  clipId?: Ref<string | null>;
  fullTranscript?: Ref<TranscriptSegment[]>;
  jobStatus?: Ref<string>;
  activeHook?: Ref<{
    theme?: string;
    title?: string;
    thumbnail_url?: string;
  } | null>;
  setLastClip?: (
    folder: string,
    clipId: string,
    title?: string,
    thumbnailUrl?: string,
    theme?: string,
    videoTitle?: string
  ) => void;

  loadDefaultThumbnailStyle?: () => void;

  font?: Ref<string>;
  fontSize?: Ref<number>;
  subtitleFontWeight?: Ref<string | number>;
  subtitleTextTransform?: Ref<string>;
  subtitleTextColor?: Ref<string>;
  subtitleStrokeColor?: Ref<string>;
  subtitleStrokeWidth?: Ref<number>;
  subtitleBackground?: Ref<string>;
  subtitleBackgroundOpacity?: Ref<number>;
  subtitleWordSpacing?: Ref<number>;

  subtitlePreset?: Ref<string>;
  subtitlePosition?: Ref<string>;
  subtitleOffset?: Ref<number>;
  subtitleSyncOffset?: Ref<number>;
  subtitleAnimation?: Ref<string>;
  subtitleHighlightMode?: Ref<string>;
  subtitleHighlightColor?: Ref<string>;
  subtitleMode?: Ref<string>;
  subtitlesEnabled?: Ref<boolean>;
  videoLayout?: Ref<string>;
  gamingSplitRatio?: Ref<number>;
  facecamPosition?: Ref<FacecamPosition>;
  facecamMode?: Ref<FacecamMode>;
  gameplayMode?: Ref<string>;
  gameplayPanX?: Ref<number>;
  facecamVerticalY?: Ref<number | null>;
  gameplayVerticalY?: Ref<number | null>;
  facecamBox?: Ref<FacecamBox | null>;
  landscapeBackground?: Ref<string>;
  landscapeBlurRadius?: Ref<number>;
  landscapeDarkness?: Ref<number>;
  autoAdaptiveSubtitles?: Ref<boolean>;
  cropMode?: Ref<string>;
  cropPercentX?: Ref<number>;
  cropPercentXTop?: Ref<number>;
  cropPercentXBottom?: Ref<number>;
  splitZoomTop?: Ref<number>;
  splitZoomBottom?: Ref<number>;
  splitOffsetXTop?: Ref<number>;
  splitOffsetYTop?: Ref<number>;
  splitOffsetXBottom?: Ref<number>;
  splitOffsetYBottom?: Ref<number>;
  saveStyleSettings?: () => Promise<void> | void;
  saveClipSession?: () => Promise<unknown> | void;
  saveTranscript?: (isSilent?: boolean) => Promise<void> | void;
  saveScheduler?: ClipSessionSaveScheduler;
}

const DEFAULT_TEXT_STYLE_KEY = 'defaultTimelineTextStyle' as const;

function loadDefaultTimelineTextStyle():
  Record<string, any> | null | undefined {
  if (typeof window === 'undefined' || !window.localStorage) {
    return undefined;
  }
  try {
    const savedStyle = localStorage.getItem(DEFAULT_TEXT_STYLE_KEY);
    if (!savedStyle) return undefined;
    return parseJsonSetting<Record<string, any>>(savedStyle);
  } catch (e) {
    console.warn(
      '[workspace-persistence] Failed to read defaultTimelineTextStyle:',
      e
    );
    return undefined;
  }
}

export class WorkspacePersistenceCoordinator {
  public static readonly KEYS = {
    ...SHELL_STORAGE_KEYS,
    DEFAULT_TEXT_STYLE: DEFAULT_TEXT_STYLE_KEY
  } as const;

  /**
   * Safely loads all workspace settings (shell + editor defaults) from localStorage.
   */
  public static loadSettings(): WorkspaceSettingsSchema {
    const settings: WorkspaceSettingsSchema = { ...loadShellSettings() };
    const defaultStyle = loadDefaultTimelineTextStyle();
    if (defaultStyle !== undefined) {
      settings.defaultTimelineTextStyle = defaultStyle;
    }
    return settings;
  }

  /**
   * Safely writes a single setting into localStorage.
   */
  public static saveSetting(key: string, value: any): void {
    saveShellSetting(key, value);
  }

  /**
   * Hydrates editor-specific settings and sets up reactive autosave watchers
   * and beforeunload lifecycle guards. Returns an unbind cleanup function.
   */
  public static bindEditorReactivity(
    ctx: WorkspaceReactivityContext
  ): () => void {
    if (typeof window === 'undefined') {
      return () => {};
    }

    const editorSession: DomainEditorSessionReactivityContext = {
      folderName: ctx.editorSession?.folderName ?? ctx.folderName,
      clipId: ctx.editorSession?.clipId ?? ctx.clipId,
      fullTranscript: ctx.editorSession?.fullTranscript ?? ctx.fullTranscript,
      saveStyleSettings:
        ctx.editorSession?.saveStyleSettings ?? ctx.saveStyleSettings,
      saveClipSession:
        ctx.editorSession?.saveClipSession ?? ctx.saveClipSession,
      saveTimelineTracks:
        ctx.editorSession?.saveTimelineTracks ??
        ctx.timeline?.saveTimelineTracks,
      saveHistoryToBackend:
        ctx.editorSession?.saveHistoryToBackend ??
        ctx.timeline?.saveHistoryToBackend,
      saveCoverConfig:
        ctx.editorSession?.saveCoverConfig ?? ctx.cover?.saveCoverConfig,
      saveTranscript: ctx.editorSession?.saveTranscript ?? ctx.saveTranscript,
      saveScheduler: ctx.editorSession?.saveScheduler ?? ctx.saveScheduler
    };

    const timeline = ctx.timeline;
    const auditor = ctx.auditor;
    const thumbnail = ctx.thumbnail ?? {
      loadDefaultThumbnailStyle: ctx.loadDefaultThumbnailStyle
    };
    const cover = ctx.cover;

    const subtitleStyle: DomainSubtitleStyleReactivityContext = {
      font: ctx.subtitleStyle?.font ?? ctx.font,
      fontSize: ctx.subtitleStyle?.fontSize ?? ctx.fontSize,
      subtitleFontWeight:
        ctx.subtitleStyle?.subtitleFontWeight ?? ctx.subtitleFontWeight,
      subtitleTextTransform:
        ctx.subtitleStyle?.subtitleTextTransform ?? ctx.subtitleTextTransform,
      subtitleTextColor:
        ctx.subtitleStyle?.subtitleTextColor ?? ctx.subtitleTextColor,
      subtitleStrokeColor:
        ctx.subtitleStyle?.subtitleStrokeColor ?? ctx.subtitleStrokeColor,
      subtitleStrokeWidth:
        ctx.subtitleStyle?.subtitleStrokeWidth ?? ctx.subtitleStrokeWidth,
      subtitleBackground:
        ctx.subtitleStyle?.subtitleBackground ?? ctx.subtitleBackground,
      subtitleBackgroundOpacity:
        ctx.subtitleStyle?.subtitleBackgroundOpacity ??
        ctx.subtitleBackgroundOpacity,
      subtitleWordSpacing:
        ctx.subtitleStyle?.subtitleWordSpacing ?? ctx.subtitleWordSpacing,
      subtitlePreset: ctx.subtitleStyle?.subtitlePreset ?? ctx.subtitlePreset,
      subtitlePosition:
        ctx.subtitleStyle?.subtitlePosition ?? ctx.subtitlePosition,
      subtitleOffset: ctx.subtitleStyle?.subtitleOffset ?? ctx.subtitleOffset,
      subtitleSyncOffset:
        ctx.subtitleStyle?.subtitleSyncOffset ?? ctx.subtitleSyncOffset,
      subtitleAnimation:
        ctx.subtitleStyle?.subtitleAnimation ?? ctx.subtitleAnimation,
      subtitleHighlightMode:
        ctx.subtitleStyle?.subtitleHighlightMode ?? ctx.subtitleHighlightMode,
      subtitleHighlightColor:
        ctx.subtitleStyle?.subtitleHighlightColor ?? ctx.subtitleHighlightColor,
      subtitleMode: ctx.subtitleStyle?.subtitleMode ?? ctx.subtitleMode,
      subtitlesEnabled:
        ctx.subtitleStyle?.subtitlesEnabled ?? ctx.subtitlesEnabled,
      videoLayout: ctx.subtitleStyle?.videoLayout ?? ctx.videoLayout,
      gamingSplitRatio:
        ctx.subtitleStyle?.gamingSplitRatio ?? ctx.gamingSplitRatio,
      facecamPosition:
        ctx.subtitleStyle?.facecamPosition ?? ctx.facecamPosition,
      facecamMode: ctx.subtitleStyle?.facecamMode ?? ctx.facecamMode,
      gameplayMode: ctx.subtitleStyle?.gameplayMode ?? ctx.gameplayMode,
      gameplayPanX: ctx.subtitleStyle?.gameplayPanX ?? ctx.gameplayPanX,
      facecamVerticalY:
        ctx.subtitleStyle?.facecamVerticalY ?? ctx.facecamVerticalY,
      gameplayVerticalY:
        ctx.subtitleStyle?.gameplayVerticalY ?? ctx.gameplayVerticalY,
      facecamBox: ctx.subtitleStyle?.facecamBox ?? ctx.facecamBox,
      landscapeBackground:
        ctx.subtitleStyle?.landscapeBackground ?? ctx.landscapeBackground,
      landscapeBlurRadius:
        ctx.subtitleStyle?.landscapeBlurRadius ?? ctx.landscapeBlurRadius,
      landscapeDarkness:
        ctx.subtitleStyle?.landscapeDarkness ?? ctx.landscapeDarkness,
      autoAdaptiveSubtitles:
        ctx.subtitleStyle?.autoAdaptiveSubtitles ?? ctx.autoAdaptiveSubtitles,
      cropMode: ctx.subtitleStyle?.cropMode ?? ctx.cropMode,
      cropPercentX: ctx.subtitleStyle?.cropPercentX ?? ctx.cropPercentX,
      cropPercentXTop:
        ctx.subtitleStyle?.cropPercentXTop ?? ctx.cropPercentXTop,
      cropPercentXBottom:
        ctx.subtitleStyle?.cropPercentXBottom ?? ctx.cropPercentXBottom,
      splitZoomTop: ctx.subtitleStyle?.splitZoomTop ?? ctx.splitZoomTop,
      splitZoomBottom:
        ctx.subtitleStyle?.splitZoomBottom ?? ctx.splitZoomBottom,
      splitOffsetXTop:
        ctx.subtitleStyle?.splitOffsetXTop ?? ctx.splitOffsetXTop,
      splitOffsetYTop:
        ctx.subtitleStyle?.splitOffsetYTop ?? ctx.splitOffsetYTop,
      splitOffsetXBottom:
        ctx.subtitleStyle?.splitOffsetXBottom ?? ctx.splitOffsetXBottom,
      splitOffsetYBottom:
        ctx.subtitleStyle?.splitOffsetYBottom ?? ctx.splitOffsetYBottom
    };

    if (auditor?.loadBlacklistFromStorage) {
      auditor.loadBlacklistFromStorage();
    }

    const defaultTimelineTextStyle = loadDefaultTimelineTextStyle();
    if (
      defaultTimelineTextStyle !== undefined &&
      defaultTimelineTextStyle !== null &&
      timeline?.defaultTimelineTextStyle
    ) {
      timeline.defaultTimelineTextStyle.value = defaultTimelineTextStyle;
    }

    if (thumbnail?.loadDefaultThumbnailStyle) {
      thumbnail.loadDefaultThumbnailStyle();
    }

    const scope = effectScope(true);

    const saveTimelineFn =
      editorSession.saveTimelineTracks ?? timeline?.saveTimelineTracks;
    const saveHistoryFn =
      editorSession.saveHistoryToBackend ?? timeline?.saveHistoryToBackend;
    const saveStyleFn = editorSession.saveStyleSettings;
    const saveCoverFn = editorSession.saveCoverConfig ?? cover?.saveCoverConfig;
    const saveTranscriptFn = editorSession.saveTranscript;

    let localFallbackScheduler: ClipSessionSaveScheduler | null = null;
    const activeScheduler =
      editorSession.saveScheduler ??
      (() => {
        const hasAnySaveFn = Boolean(
          saveTimelineFn ||
          saveHistoryFn ||
          saveStyleFn ||
          saveCoverFn ||
          saveTranscriptFn
        );
        if (!hasAnySaveFn) {
          return null;
        }
        localFallbackScheduler = new ClipSessionSaveScheduler({
          client: {
            patchSession: async (folder, clip, patch) => {
              if (patch.style_settings !== undefined) {
                await saveStyleFn?.();
              }
              if (patch.timeline !== undefined) {
                await saveTimelineFn?.();
              }
              if (patch.cover_config !== undefined) {
                await saveCoverFn?.();
              }
              if (patch.history !== undefined) {
                await saveHistoryFn?.();
              }
              if (patch.transcript !== undefined) {
                await saveTranscriptFn?.(true);
              }
              return { status: 'ok', folder_name: folder, clip_id: clip };
            }
          },
          source: {
            getTarget: () => {
              if (
                !editorSession.folderName?.value ||
                !editorSession.clipId?.value
              ) {
                return null;
              }
              return {
                folderName: editorSession.folderName.value,
                clipId: editorSession.clipId.value
              };
            },
            isLocked: () => Boolean(timeline?.isSavingLocked?.value),
            buildDomainPatch: domains => {
              const patch: Record<string, any> = {};
              if (domains.has('style_settings') && saveStyleFn) {
                patch.style_settings = {};
              }
              if (domains.has('timeline') && saveTimelineFn) {
                patch.timeline = [];
              }
              if (domains.has('cover_config') && saveCoverFn) {
                patch.cover_config = {};
              }
              if (domains.has('history') && saveHistoryFn) {
                patch.history = { undo_stack: [], redo_stack: [] };
              }
              if (domains.has('transcript') && saveTranscriptFn) {
                patch.transcript = [];
              }
              return patch;
            }
          }
        });
        return localFallbackScheduler;
      })();

    scope.run(() => {
      // Debounced persistence for timeline tracks via scalar revision counter
      if (
        timeline?.timelinePersistenceRevision &&
        activeScheduler &&
        (editorSession.saveScheduler || saveTimelineFn)
      ) {
        watch(timeline.timelinePersistenceRevision, () => {
          if (
            timeline.isSavingLocked?.value ||
            timeline.isDraggingTimelineItem?.value ||
            timeline.canvasGestureActive?.value
          ) {
            return;
          }
          activeScheduler.markDirty('timeline');
        });
      }

      // Debounced persistence for history stacks (1500ms via scalar revision counter)
      if (
        timeline?.historyRevision &&
        activeScheduler &&
        (editorSession.saveScheduler || saveHistoryFn)
      ) {
        watch(timeline.historyRevision, () => {
          if (
            timeline.isHydratingHistory?.value ||
            timeline.isSavingLocked?.value
          ) {
            return;
          }
          if (timeline.hasUnsavedHistory) {
            timeline.hasUnsavedHistory.value = true;
          }
          activeScheduler.markDirty('history');
        });
      }

      // Global Subtitle Style Syncing to Timeline Text Items
      if (
        timeline?.timelineTracks &&
        (timeline.syncGlobalStylesToTextTracks ||
          timeline.syncGlobalStylesToItem)
      ) {
        const styleSyncRefs = [
          subtitleStyle.font,
          subtitleStyle.fontSize,
          subtitleStyle.subtitleFontWeight,
          subtitleStyle.subtitleTextTransform,
          subtitleStyle.subtitleTextColor,
          subtitleStyle.subtitleStrokeColor,
          subtitleStyle.subtitleStrokeWidth,
          subtitleStyle.subtitleBackground,
          subtitleStyle.subtitleBackgroundOpacity,
          subtitleStyle.subtitleWordSpacing
        ].filter(Boolean) as Array<Ref<unknown>>;

        if (styleSyncRefs.length > 0) {
          watch(styleSyncRefs, () => {
            if (timeline.isSavingLocked?.value) return;
            if (timeline.syncGlobalStylesToTextTracks) {
              timeline.syncGlobalStylesToTextTracks();
              return;
            }
            let syncedAny = false;
            const textTracks = (timeline.timelineTracks?.value || []).filter(
              (t: TimelineTrack) => isTextTrack(t)
            );
            textTracks.forEach((textTrack: TimelineTrack) => {
              textTrack.items.forEach((item: TimelineTrackItem) => {
                if (item.linkToGlobal !== false) {
                  timeline.syncGlobalStylesToItem?.(item);
                  syncedAny = true;
                }
              });
            });
            if (
              syncedAny &&
              !timeline.isSavingLocked?.value &&
              !timeline.isDraggingTimelineItem?.value &&
              !timeline.canvasGestureActive?.value
            ) {
              activeScheduler?.markDirty('timeline');
            }
          });
        }
      }

      // Debounced persistence for subtitle, layout, framing, and audio styles (800ms)
      if (activeScheduler && (editorSession.saveScheduler || saveStyleFn)) {
        const watchedStyleRefs = [
          subtitleStyle.font,
          subtitleStyle.fontSize,
          subtitleStyle.subtitleFontWeight,
          subtitleStyle.subtitleTextTransform,
          subtitleStyle.subtitleTextColor,
          subtitleStyle.subtitleStrokeColor,
          subtitleStyle.subtitleStrokeWidth,
          subtitleStyle.subtitleBackground,
          subtitleStyle.subtitleBackgroundOpacity,
          subtitleStyle.subtitleWordSpacing,
          subtitleStyle.subtitlePreset,
          subtitleStyle.subtitlePosition,
          subtitleStyle.subtitleOffset,
          subtitleStyle.subtitleSyncOffset,
          subtitleStyle.subtitleAnimation,
          subtitleStyle.subtitleHighlightMode,
          subtitleStyle.subtitleHighlightColor,
          subtitleStyle.subtitleMode,
          subtitleStyle.subtitlesEnabled,
          subtitleStyle.videoLayout,
          subtitleStyle.gamingSplitRatio,
          subtitleStyle.facecamPosition,
          subtitleStyle.facecamMode,
          subtitleStyle.gameplayMode,
          subtitleStyle.gameplayPanX,
          subtitleStyle.facecamVerticalY,
          subtitleStyle.gameplayVerticalY,
          subtitleStyle.facecamBox,
          subtitleStyle.landscapeBackground,
          subtitleStyle.landscapeBlurRadius,
          subtitleStyle.landscapeDarkness,
          subtitleStyle.autoAdaptiveSubtitles,
          subtitleStyle.cropMode,
          subtitleStyle.cropPercentX,
          subtitleStyle.cropPercentXTop,
          subtitleStyle.cropPercentXBottom,
          subtitleStyle.splitZoomTop,
          subtitleStyle.splitZoomBottom,
          subtitleStyle.splitOffsetXTop,
          subtitleStyle.splitOffsetYTop,
          subtitleStyle.splitOffsetXBottom,
          subtitleStyle.splitOffsetYBottom
        ].filter(Boolean) as Array<Ref<any>>;

        if (watchedStyleRefs.length > 0) {
          watch(watchedStyleRefs, () => {
            if (timeline?.isSavingLocked?.value) return;
            activeScheduler.markDirty('style_settings');
          });
        }
      }

      // Debounced persistence for Cover Slide configuration (300ms)
      if (
        cover &&
        activeScheduler &&
        (editorSession.saveScheduler || saveCoverFn)
      ) {
        const watchedCoverRefs = [
          cover.coverEnabled,
          cover.coverDuration,
          cover.coverScreenshotTime,
          cover.coverTextOverlays,
          cover.coverXOffset,
          cover.coverBackgroundDim,
          cover.coverBackgroundBlur
        ].filter((r): r is NonNullable<typeof r> => Boolean(r));

        if (watchedCoverRefs.length > 0) {
          watch(
            watchedCoverRefs,
            () => {
              if (timeline?.isSavingLocked?.value) return;
              activeScheduler.markDirty('cover_config');
            },
            { deep: true }
          );
        }
      }

      // Shallow persistence for fullTranscript reference replacements (800ms)
      if (
        editorSession.fullTranscript &&
        activeScheduler &&
        (editorSession.saveScheduler || saveTranscriptFn)
      ) {
        watch(editorSession.fullTranscript, () => {
          if (timeline?.isSavingLocked?.value) return;
          activeScheduler.markDirty('transcript');
        });
      }
    });

    // BeforeUnload Guard & Coalesced Flush
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (activeScheduler?.hasPendingWork()) {
        activeScheduler.flush();
      }
      if (
        activeScheduler?.hasPendingWork() ||
        timeline?.isSavingHistory?.value
      ) {
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      localFallbackScheduler?.dispose();
      scope.stop();
    };
  }

  /**
   * Hydrates both shell and editor refs from storage and sets up all reactive watchers.
   * Preserved for backward compatibility with unified callers and tests.
   */
  public static bindReactivity(ctx: WorkspaceReactivityContext): () => void {
    const unbindShell = bindShellPersistence(ctx);
    const unbindEditor = this.bindEditorReactivity(ctx);
    return () => {
      unbindShell();
      unbindEditor();
    };
  }
}
