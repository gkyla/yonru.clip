import { describe, it, expect, vi } from 'vitest';
import { ref } from 'vue';
import type { Hook, ReadyClip } from '../../app/types/clipper';
import {
  openHookInEditor,
  type HookEditorNavigationState
} from '../../app/utils/hookEditorNavigation';

function createTestState(
  overrides: Partial<HookEditorNavigationState> = {}
): HookEditorNavigationState {
  return {
    readyClips: ref<ReadyClip[]>([]),
    folderName: ref<string | null>('f1'),
    jobId: ref<string | null>('job-123'),
    jobStatus: ref('ready'),
    jobError: ref<string | null>(null),
    hooks: ref<Hook[]>([]),
    savedHooks: ref<Hook[]>([]),
    activeHook: ref<Hook | null>(null),
    startSafetyBuffer: ref(2.0),
    isNavigatingToEditor: ref(false),
    openReadyClipInEditor: vi.fn().mockResolvedValue(true),
    extractClip: vi.fn().mockResolvedValue(undefined),
    showToast: vi.fn(),
    ...overrides
  };
}

describe('openHookInEditor', () => {
  it('opens a matching ready clip without calling extractClip', async () => {
    const hook: Hook = { start: 10, end: 20, theme: 'Test Hook' };
    const readyClip: ReadyClip = {
      folder_name: 'f1',
      clip_id: '8_20_Test_Hook',
      theme: 'Test Hook',
      title: 'Test Hook'
    } as ReadyClip;
    const state = createTestState({ readyClips: ref([readyClip]) });
    const router = { push: vi.fn().mockResolvedValue(undefined) };

    const result = await openHookInEditor(hook, { state, router });

    expect(result).toBe(true);
    expect(state.openReadyClipInEditor).toHaveBeenCalledWith(readyClip, router);
    expect(state.extractClip).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('delegates matching ready clip opening to onOpenReadyClip when provided', async () => {
    const hook: Hook = { start: 10, end: 20, theme: 'Test Hook' };
    const readyClip: ReadyClip = {
      folder_name: 'f1',
      clip_id: '8_20_Test_Hook',
      theme: 'Test Hook'
    } as ReadyClip;
    const state = createTestState({ readyClips: ref([readyClip]) });
    const router = { push: vi.fn().mockResolvedValue(undefined) };
    const onOpenReadyClip = vi.fn().mockResolvedValue(undefined);

    const result = await openHookInEditor(hook, {
      state,
      router,
      onOpenReadyClip
    });

    expect(result).toBe(true);
    expect(onOpenReadyClip).toHaveBeenCalledWith(readyClip);
    expect(state.openReadyClipInEditor).not.toHaveBeenCalled();
    expect(state.extractClip).not.toHaveBeenCalled();
  });

  it('shows an error toast and stays put when no active jobId exists', async () => {
    const hook: Hook = { start: 10, end: 20, theme: 'Orphan Hook' };
    const state = createTestState({ jobId: ref(null) });
    const router = { push: vi.fn().mockResolvedValue(undefined) };

    const result = await openHookInEditor(hook, { state, router });

    expect(result).toBe(false);
    expect(state.showToast).toHaveBeenCalledWith(
      'Video session is no longer active. Please reload the video.',
      'error'
    );
    expect(state.extractClip).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('extracts an unrendered generated hook and navigates with query params', async () => {
    const otherHook: Hook = { start: 0, end: 10, theme: 'Intro' };
    const hook: Hook = { start: 10, end: 20, theme: 'Main Point' };
    const state = createTestState({ hooks: ref([otherHook, hook]) });
    const router = { push: vi.fn().mockResolvedValue(undefined) };

    const result = await openHookInEditor(hook, {
      state,
      router,
      tab: 'generated'
    });

    expect(result).toBe(true);
    expect(state.isNavigatingToEditor?.value).toBe(true);
    expect(state.activeHook.value).toStrictEqual(hook);
    expect(state.extractClip).toHaveBeenCalledWith(hook);
    expect(router.push).toHaveBeenCalledWith({
      path: '/editor',
      query: {
        job_id: 'job-123',
        folder: 'f1',
        hook_index: 1,
        tab: 'generated'
      }
    });
  });

  it('uses saved tab and savedHooks index when opening a saved hook', async () => {
    const savedA: Hook = { start: 0, end: 8, theme: 'Saved A', saved: true };
    const savedB: Hook = { start: 15, end: 30, theme: 'Saved B', saved: true };
    const state = createTestState({ savedHooks: ref([savedA, savedB]) });
    const router = { push: vi.fn().mockResolvedValue(undefined) };

    const result = await openHookInEditor(savedB, {
      state,
      router,
      tab: 'saved'
    });

    expect(result).toBe(true);
    expect(router.push).toHaveBeenCalledWith({
      path: '/editor',
      query: {
        job_id: 'job-123',
        folder: 'f1',
        hook_index: 1,
        tab: 'saved'
      }
    });
  });

  it('resets isNavigatingToEditor and shows error toast when extraction sets error status', async () => {
    const hook: Hook = { start: 10, end: 20, theme: 'Broken Hook' };
    const state = createTestState({
      hooks: ref([hook]),
      extractClip: vi.fn().mockImplementation(async () => {
        state.jobStatus.value = 'error';
        state.jobError.value = 'Cut failed';
      })
    });
    const router = { push: vi.fn().mockResolvedValue(undefined) };

    const result = await openHookInEditor(hook, { state, router });

    expect(result).toBe(false);
    expect(state.isNavigatingToEditor?.value).toBe(false);
    expect(state.showToast).toHaveBeenCalledWith('Cut failed', 'error');
    expect(router.push).not.toHaveBeenCalled();
  });

  it('returns false without side effects when a pipeline job is processing', async () => {
    const hook: Hook = { start: 10, end: 20, theme: 'Busy Hook' };
    const state = createTestState({ jobStatus: ref('cutting') });
    const router = { push: vi.fn().mockResolvedValue(undefined) };

    const result = await openHookInEditor(hook, { state, router });

    expect(result).toBe(false);
    expect(state.extractClip).not.toHaveBeenCalled();
    expect(state.openReadyClipInEditor).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });
});
