import type { Ref } from 'vue';
import type { Hook, ReadyClip } from '../types/clipper';
import type { ToastType } from '../composables/useAppNotifier';
import type {
  EditorRouterLike,
  OpenReadyClipInput,
  OpenReadyClipOptions
} from '../composables/useClipEditorSession';
import { findMatchingClip, type ClipHookLocation } from './hookClipMatcher';
import { isProcessingStatus } from './pipelineStatus';

export interface HookEditorNavigationState {
  readyClips: Ref<ReadyClip[]>;
  folderName: Ref<string | null>;
  jobId: Ref<string | null>;
  jobStatus: Ref<string>;
  jobError: Ref<string | null>;
  hooks: Ref<Hook[]>;
  savedHooks: Ref<Hook[]>;
  activeHook: Ref<Hook | null>;
  startSafetyBuffer?: Ref<number>;
  isNavigatingToEditor?: Ref<boolean>;
  openReadyClipInEditor?: (
    clip: OpenReadyClipInput,
    router: EditorRouterLike,
    options?: OpenReadyClipOptions
  ) => Promise<boolean>;
  extractClip: (hook: Hook) => Promise<void>;
  showToast: (message: string, type?: ToastType) => void;
}

export interface OpenHookInEditorOptions {
  state: HookEditorNavigationState;
  router: EditorRouterLike;
  tab?: ClipHookLocation['tab'];
  onOpenReadyClip?: (clip: ReadyClip) => Promise<unknown>;
}

export async function openHookInEditor(
  hook: Hook,
  options: OpenHookInEditorOptions
): Promise<boolean> {
  const { state, router, onOpenReadyClip } = options;

  if (isProcessingStatus(state.jobStatus.value)) {
    return false;
  }

  const matchingClip = findMatchingClip(
    hook,
    state.readyClips.value,
    state.folderName.value,
    state.startSafetyBuffer?.value ?? 2.0
  );
  if (matchingClip) {
    if (onOpenReadyClip) {
      await onOpenReadyClip(matchingClip);
      return true;
    }
    if (state.openReadyClipInEditor) {
      return await state.openReadyClipInEditor(matchingClip, router);
    }
    state.showToast('Failed to load clip data', 'error');
    return false;
  }

  if (!state.jobId.value) {
    state.showToast(
      'Video session is no longer active. Please reload the video.',
      'error'
    );
    return false;
  }

  if (state.isNavigatingToEditor) {
    state.isNavigatingToEditor.value = true;
  }
  state.activeHook.value = hook;

  try {
    await state.extractClip(hook);

    if (state.jobStatus.value === 'error') {
      throw new Error(state.jobError.value || 'Failed to extract clip.');
    }

    const requestedTab: ClipHookLocation['tab'] =
      options.tab ?? (hook.saved ? 'saved' : 'generated');
    const targetList =
      requestedTab === 'saved' ? state.savedHooks.value : state.hooks.value;
    const hookIndex = targetList.indexOf(hook);

    await router.push({
      path: '/editor',
      query: {
        job_id: state.jobId.value,
        folder: state.folderName.value || '',
        hook_index: hookIndex >= 0 ? hookIndex : 0,
        tab: requestedTab
      }
    });
    return true;
  } catch (err: unknown) {
    if (state.isNavigatingToEditor) {
      state.isNavigatingToEditor.value = false;
    }
    state.showToast(
      err instanceof Error ? err.message : 'Failed to prepare clip assets.',
      'error'
    );
    return false;
  }
}
