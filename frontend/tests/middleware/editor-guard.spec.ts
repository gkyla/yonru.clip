// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ref } from 'vue';
import type { RouteLocationNormalized } from 'vue-router';
import { mockNuxtImport } from '@nuxt/test-utils/runtime';

const { mockNavigateTo, mockShowToast } = vi.hoisted(() => ({
  mockNavigateTo: vi.fn((to: unknown, opts?: unknown) => ({
    redirectedTo: to,
    options: opts
  })),
  mockShowToast: vi.fn()
}));
const mockHydratedSession = ref<{
  folderName: string;
  clipId: string;
} | null>(null);
const mockFolderName = ref<string | null>(null);
const mockClipId = ref<string | null>(null);

mockNuxtImport('defineNuxtRouteMiddleware', () => (fn: unknown) => fn);
mockNuxtImport(
  'navigateTo',
  () => (to: unknown, opts?: unknown) => mockNavigateTo(to, opts)
);

vi.mock('../../app/composables/useWorkspaceShell', () => ({
  useWorkspaceShell: () => ({
    showToast: mockShowToast,
    hydratedSession: mockHydratedSession,
    folderName: mockFolderName,
    clipId: mockClipId
  })
}));

function makeRoute(query: Record<string, unknown>): RouteLocationNormalized {
  return {
    path: '/editor',
    fullPath: '/editor',
    query
  } as RouteLocationNormalized;
}

describe('editor-guard middleware', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockHydratedSession.value = null;
    mockFolderName.value = null;
    mockClipId.value = null;
  });

  it('redirects bare /editor to / with replace: true and an info toast', async () => {
    const { default: editorGuard } =
      await import('../../app/middleware/editor-guard');
    const result = editorGuard(makeRoute({}), makeRoute({}));

    expect(mockShowToast).toHaveBeenCalledWith(
      'Select a hook or ready clip to open the editor.',
      'info'
    );
    expect(mockNavigateTo).toHaveBeenCalledWith('/', { replace: true });
    expect(result).toEqual({
      redirectedTo: '/',
      options: { replace: true }
    });
  });

  it('rejects whitespace-only, empty, and partial query parameters', async () => {
    const { default: editorGuard } =
      await import('../../app/middleware/editor-guard');

    for (const query of [
      { job_id: '   ' },
      { job_id: '' },
      { folder: 'f1' },
      { clip_id: '10_20_clip' },
      { folder: 'f1', clip_id: '   ' },
      { folder: '  ', clip_id: '10_20_clip' },
      { job_id: ['   '] },
      { job_id: ['', 'job-123'] },
      { folder: ['f1'], clip_id: [''] }
    ]) {
      vi.clearAllMocks();
      const result = editorGuard(makeRoute(query), makeRoute({}));
      expect(mockShowToast).toHaveBeenCalledWith(
        'Select a hook or ready clip to open the editor.',
        'info'
      );
      expect(mockNavigateTo).toHaveBeenCalledWith('/', { replace: true });
      expect(result).toEqual({
        redirectedTo: '/',
        options: { replace: true }
      });
    }
  });

  it('rejects bare /editor even when an old clip session is hydrated in memory', async () => {
    const { default: editorGuard } =
      await import('../../app/middleware/editor-guard');

    mockHydratedSession.value = { folderName: 'f1', clipId: '10_20_clip' };
    mockFolderName.value = 'f1';
    mockClipId.value = '10_20_clip';

    const result = editorGuard(makeRoute({}), makeRoute({}));
    expect(mockShowToast).toHaveBeenCalledWith(
      'Select a hook or ready clip to open the editor.',
      'info'
    );
    expect(mockNavigateTo).toHaveBeenCalledWith('/', { replace: true });
    expect(result).toEqual({
      redirectedTo: '/',
      options: { replace: true }
    });
  });

  it('allows navigation when job_id is non-empty or both folder and clip_id are non-empty', async () => {
    const { default: editorGuard } =
      await import('../../app/middleware/editor-guard');

    for (const query of [
      { job_id: 'job-123' },
      { job_id: ['job-123'] },
      { folder: 'f1', clip_id: '10_20_clip' },
      { folder: ['f1'], clip_id: ['10_20_clip'] },
      { job_id: '  job-123  ' }
    ]) {
      vi.clearAllMocks();
      const result = editorGuard(makeRoute(query), makeRoute({}));
      expect(result).toBeUndefined();
      expect(mockShowToast).not.toHaveBeenCalled();
      expect(mockNavigateTo).not.toHaveBeenCalled();
    }
  });
});
