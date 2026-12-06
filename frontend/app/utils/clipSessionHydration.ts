import type {
  ClipSessionActivationTarget,
  HydratedClipSessionRef
} from '../types/clipper';

export interface ClipSessionHydrationState {
  hydratedSession: HydratedClipSessionRef | null;
  jobStatus: string | undefined;
  isMediaLoading: boolean | undefined;
  jobId: string | null | undefined;
  videoUrl: string | null | undefined;
}

/**
 * Checks whether the current editor/shell session refs already hold a ready,
 * non-loading media session matching the requested clip or job target.
 */
export function isClipSessionHydratedMatch(
  state: ClipSessionHydrationState,
  target: ClipSessionActivationTarget
): boolean {
  const hydrated = state.hydratedSession;
  if (!hydrated) return false;
  if (state.jobStatus !== 'ready') return false;
  if (state.isMediaLoading) return false;
  if (!state.jobId) return false;
  if (!state.videoUrl) return false;

  if (target.folderName && hydrated.folderName !== target.folderName) {
    return false;
  }
  if (target.clipId && hydrated.clipId !== target.clipId) {
    return false;
  }
  if (target.jobId && state.jobId !== target.jobId) {
    return false;
  }

  return Boolean(target.clipId || target.jobId);
}
