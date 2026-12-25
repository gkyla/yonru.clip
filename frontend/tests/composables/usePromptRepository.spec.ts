// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ref } from 'vue';
import { usePromptRepository } from '../../app/composables/usePromptRepository';
import type { PromptTemplate } from '../../app/types/clipper';
import {
  CATALOG_KEYS,
  getWorkspaceCatalogCache
} from '../../app/utils/workspaceCatalogCache';

describe('usePromptRepository Composable', () => {
  beforeEach(() => {
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue({ prompts: [] }));
    const repo = usePromptRepository();
    repo.promptsList.value = [];
    repo.selectedPrompt.value = 'prompt.json';
    repo.contentMode.value = 'podcast';
    repo.extractionMode.value = 'preset';
    repo.selectedPresetId.value = 'auto';
    repo.focusTopic.value = '';
    repo.minDuration.value = 30;
    repo.maxDuration.value = 180;
  });

  it('initializes with default prompt and preset parameters', () => {
    const repo = usePromptRepository();

    expect(repo.promptsList.value).toEqual([]);
    expect(repo.selectedPrompt.value).toBe('prompt.json');
    expect(repo.extractionMode.value).toBe('preset');
    expect(repo.selectedPresetId.value).toBe('auto');
    expect(repo.focusTopic.value).toBe('');
    expect(repo.minDuration.value).toBe(30);
    expect(repo.maxDuration.value).toBe(180);
  });

  describe('fetchPrompts', () => {
    it('fetches presets, folders, and prompts from /api/prompts and falls back to Auto preset when active custom prompt is removed', async () => {
      const mockPresets = [
        {
          id: 'auto' as const,
          name: 'Virality',
          description: 'Balanced moments',
          icon: 'ri:fire-fill',
          prompt: 'Auto body',
          content_mode: 'podcast' as const,
          isPreset: true as const
        }
      ];
      const mockFolders = [{ id: 'f-podcast', name: 'Podcast' }];
      const mockPrompts: PromptTemplate[] = [
        {
          id: 'custom-1.json',
          name: 'Tech Breakdown',
          description: 'Deep tech insights',
          folderId: 'f-podcast'
        },
        {
          id: 'custom-2.json',
          name: 'Humor Clip',
          description: 'Funny clips and punchlines',
          folderId: 'f-podcast'
        }
      ];
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockResolvedValue({
          presets: mockPresets,
          folders: mockFolders,
          prompts: mockPrompts
        })
      );

      const repo = usePromptRepository();
      repo.extractionMode.value = 'custom';
      repo.selectedPrompt.value = 'deleted-prompt-id';
      repo.selectedPresetId.value = 'humor';

      await repo.fetchPrompts();

      expect(repo.promptPresets.value).toEqual(mockPresets);
      expect(repo.promptFolders.value).toEqual(mockFolders);
      expect(repo.promptsList.value).toEqual(mockPrompts);
      expect(repo.selectedPrompt.value).toBe('custom-1.json');
      expect(repo.extractionMode.value).toBe('preset');
      expect(repo.selectedPresetId.value).toBe('auto');
      expect(repo.promptsError.value).toBeNull();
      expect(repo.isPromptsLoading.value).toBe(false);
    });

    it('creates, renames, deletes folders and moves prompts while invalidating cache', async () => {
      const mockFetch = vi
        .fn()
        .mockImplementation((url: string, opts?: any) => {
          if (
            url.includes('/api/prompt-folders/f-1') &&
            opts?.method === 'PUT'
          ) {
            return Promise.resolve({
              status: 'ok',
              folder: { id: 'f-1', name: 'Deep Podcasts' }
            });
          }
          if (
            url.includes('/api/prompt-folders/f-1') &&
            opts?.method === 'DELETE'
          ) {
            return Promise.resolve({
              status: 'ok',
              deletedFolderId: 'f-1',
              movedCount: 1,
              deletedPromptIds: []
            });
          }
          if (url.includes('/api/prompt-folders') && opts?.method === 'POST') {
            return Promise.resolve({
              status: 'ok',
              folder: { id: 'f-new', name: 'Podcast' }
            });
          }
          if (
            url.includes('/api/prompts/p-1/move') &&
            opts?.method === 'PATCH'
          ) {
            return Promise.resolve({
              status: 'ok',
              prompt: {
                id: 'p-1',
                name: 'Ep 1',
                description: '',
                folderId: 'f-new'
              }
            });
          }
          return Promise.resolve({
            presets: [],
            folders: [{ id: 'f-new', name: 'Podcast' }],
            prompts: [
              { id: 'p-1', name: 'Ep 1', description: '', folderId: 'f-new' }
            ]
          });
        });
      vi.stubGlobal('$fetch', mockFetch);

      const mockNotifier = {
        toast: ref(null),
        showToast: vi.fn(),
        dismissToast: vi.fn()
      };
      const repo = usePromptRepository(mockNotifier);

      const created = await repo.createFolder('Podcast');
      expect(created).toEqual({ id: 'f-new', name: 'Podcast' });

      const renamed = await repo.renameFolder('f-1', 'Deep Podcasts');
      expect(renamed).toEqual({ id: 'f-1', name: 'Deep Podcasts' });

      const moved = await repo.movePrompt('p-1', 'f-new');
      expect(moved).toBe(true);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/prompts/p-1/move'),
        expect.objectContaining({
          method: 'PATCH',
          body: { folderId: 'f-new' }
        })
      );

      const deleted = await repo.deleteFolder('f-1', {
        moveToFolderId: 'f-new'
      });
      expect(deleted).toBe(true);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/prompt-folders/f-1'),
        expect.objectContaining({
          method: 'DELETE',
          body: { moveToFolderId: 'f-new', deletePrompts: false }
        })
      );
    });

    it('preserves selectedPrompt if it exists in the fetched list', async () => {
      const mockPrompts: PromptTemplate[] = [
        {
          id: 'custom-1.json',
          name: 'Tech Breakdown',
          description: 'Deep tech insights'
        },
        {
          id: 'prompt.json',
          name: 'Default Prompt',
          description: 'Balanced general clips'
        }
      ];
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockResolvedValue({ prompts: mockPrompts })
      );

      const repo = usePromptRepository();
      repo.selectedPrompt.value = 'prompt.json';
      await repo.fetchPrompts();

      expect(repo.selectedPrompt.value).toBe('prompt.json');
    });

    it('handles network errors gracefully without throwing', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockRejectedValue(new Error('Network error'))
      );

      const repo = usePromptRepository();
      await expect(repo.fetchPrompts()).resolves.not.toThrow();

      consoleErrorSpy.mockRestore();
    });

    it('deduplicates concurrent fetchPrompts calls, reuses 60s TTL cache, and bypasses on force', async () => {
      let resolveFetch!: (val: unknown) => void;
      const pendingPromise = new Promise(resolve => {
        resolveFetch = resolve;
      });
      const mockFetch = vi.fn().mockReturnValue(pendingPromise);
      vi.stubGlobal('$fetch', mockFetch);

      const repo = usePromptRepository();
      const p1 = repo.fetchPrompts();
      const p2 = repo.fetchPrompts();
      expect(mockFetch).toHaveBeenCalledTimes(1);

      resolveFetch({
        prompts: [
          {
            id: 'p1.json',
            name: 'Cached Prompt',
            description: 'Cached tech summary'
          }
        ]
      });
      await Promise.all([p1, p2]);

      expect(repo.promptsList.value).toHaveLength(1);

      // Reuses fresh cache
      await repo.fetchPrompts();
      expect(mockFetch).toHaveBeenCalledTimes(1);

      // Force bypasses TTL
      mockFetch.mockResolvedValueOnce({
        prompts: [
          {
            id: 'p1.json',
            name: 'Cached Prompt',
            description: 'Cached tech summary'
          },
          {
            id: 'p2.json',
            name: 'Fresh Prompt',
            description: 'Fresh news stories'
          }
        ]
      });
      await repo.fetchPrompts({ force: true });
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(repo.promptsList.value).toHaveLength(2);
    });

    it('does not cache fetchPrompts errors and retries on subsequent calls', async () => {
      const consoleErrorSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const mockFetch = vi
        .fn()
        .mockRejectedValueOnce(new Error('Prompts offline'))
        .mockResolvedValueOnce({
          prompts: [{ id: 'ok.json', name: 'Recovered', description: '' }]
        });
      vi.stubGlobal('$fetch', mockFetch);

      const repo = usePromptRepository();
      await repo.fetchPrompts();
      expect(getWorkspaceCatalogCache().hasFresh(CATALOG_KEYS.prompts)).toBe(
        false
      );

      await repo.fetchPrompts();
      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(repo.promptsList.value).toHaveLength(1);
      consoleErrorSpy.mockRestore();
    });
  });

  describe('createPrompt / addPrompt', () => {
    it('creates a new prompt template and triggers success notification', async () => {
      const mockFetch = vi
        .fn()
        .mockImplementation((url: string, opts?: any) => {
          if (url.includes('/api/prompts/add')) {
            return Promise.resolve({ status: 'ok' });
          }
          if (url.includes('/api/prompts')) {
            return Promise.resolve({
              prompts: [
                {
                  id: 'new-prompt.json',
                  name: 'New Template',
                  description: 'Testing template description',
                  prompt: 'Test'
                }
              ]
            });
          }
          return Promise.resolve({});
        });
      vi.stubGlobal('$fetch', mockFetch);

      const mockNotifier = {
        toast: ref(null),
        showToast: vi.fn(),
        dismissToast: vi.fn()
      };
      const repo = usePromptRepository(mockNotifier);

      const success = await repo.createPrompt(
        'New Template',
        'Testing template description',
        'Test content',
        10,
        true
      );

      expect(success).toBe(true);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/prompts/add'),
        expect.objectContaining({
          method: 'POST',
          body: {
            promptName: 'New Template',
            description: 'Testing template description',
            prompt: 'Test content',
            numHooks: 10,
            autoHooks: true
          }
        })
      );
      expect(mockNotifier.showToast).toHaveBeenCalledWith(
        'Prompt saved successfully',
        'success'
      );
      expect(repo.promptsList.value.length).toBe(1);
    });

    it('handles createPrompt failure gracefully', async () => {
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockRejectedValue(new Error('Server error'))
      );

      const mockNotifier = {
        toast: ref(null),
        showToast: vi.fn(),
        dismissToast: vi.fn()
      };
      const repo = usePromptRepository(mockNotifier);

      const success = await repo.createPrompt(
        'Fail Template',
        'Testing failure case',
        'Test'
      );

      expect(success).toBe(false);
      expect(mockNotifier.showToast).toHaveBeenCalledWith(
        'Failed to save prompt',
        'error'
      );
    });

    it('exposes addPrompt as a backward-compatible alias for createPrompt', async () => {
      const repo = usePromptRepository();
      expect(repo.addPrompt).toBe(repo.createPrompt);
    });

    it('invalidates cached prompts on createPrompt and invokes onCreated callback with new id', async () => {
      let getCount = 0;
      const mockFetch = vi.fn().mockImplementation((url: string) => {
        if (url.includes('/api/prompts/add')) {
          return Promise.resolve({ id: 'created-99.json' });
        }
        getCount += 1;
        return Promise.resolve({
          prompts:
            getCount === 1
              ? [{ id: 'old.json', name: 'Old', description: '' }]
              : [
                  { id: 'old.json', name: 'Old', description: '' },
                  { id: 'created-99.json', name: 'Created', description: '' }
                ]
        });
      });
      vi.stubGlobal('$fetch', mockFetch);

      const repo = usePromptRepository();
      await repo.fetchPrompts();
      expect(repo.promptsList.value).toHaveLength(1);

      const onCreated = vi.fn();
      const ok = await repo.createPrompt(
        'Created',
        'Fresh tech commentary',
        'body',
        10,
        true,
        { onCreated }
      );

      expect(ok).toBe(true);
      expect(onCreated).toHaveBeenCalledWith('created-99.json');
      expect(getCount).toBe(2);
      expect(repo.promptsList.value).toHaveLength(2);
    });
  });

  describe('editPrompt', () => {
    it('updates an existing prompt template and triggers success notification', async () => {
      const mockFetch = vi
        .fn()
        .mockImplementation((url: string, opts?: any) => {
          if (url.includes('/api/prompts/edit')) {
            return Promise.resolve({ status: 'ok' });
          }
          if (url.includes('/api/prompts')) {
            return Promise.resolve({
              prompts: [
                {
                  id: 'p1.json',
                  name: 'Updated Template',
                  description: 'Updated summary',
                  prompt: 'Updated'
                }
              ]
            });
          }
          return Promise.resolve({});
        });
      vi.stubGlobal('$fetch', mockFetch);

      const mockNotifier = {
        toast: ref(null),
        showToast: vi.fn(),
        dismissToast: vi.fn()
      };
      const repo = usePromptRepository(mockNotifier);
      getWorkspaceCatalogCache().prime(CATALOG_KEYS.prompts, [
        { id: 'p1.json', name: 'Stale Name', description: '' }
      ]);

      const success = await repo.editPrompt(
        'p1.json',
        'Updated Template',
        'Updated summary',
        'Updated prompt',
        15,
        false
      );

      expect(success).toBe(true);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/prompts/edit'),
        expect.objectContaining({
          method: 'PUT',
          body: {
            id: 'p1.json',
            promptName: 'Updated Template',
            description: 'Updated summary',
            prompt: 'Updated prompt',
            numHooks: 15,
            autoHooks: false
          }
        })
      );
      expect(mockNotifier.showToast).toHaveBeenCalledWith(
        'Prompt updated successfully',
        'success'
      );
      expect(repo.promptsList.value[0]?.name).toBe('Updated Template');
    });

    it('handles editPrompt failure gracefully', async () => {
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockRejectedValue(new Error('Not found'))
      );

      const mockNotifier = {
        toast: ref(null),
        showToast: vi.fn(),
        dismissToast: vi.fn()
      };
      const repo = usePromptRepository(mockNotifier);
      getWorkspaceCatalogCache().prime(CATALOG_KEYS.prompts, [
        { id: 'p1.json', name: 'Stale Name', description: '' }
      ]);

      const success = await repo.editPrompt(
        'invalid.json',
        'Invalid',
        '',
        'content'
      );

      expect(success).toBe(false);
      expect(mockNotifier.showToast).toHaveBeenCalledWith(
        'Failed to update prompt',
        'error'
      );
    });
  });

  describe('deletePrompt', () => {
    it('deletes an existing prompt template and triggers success notification', async () => {
      const mockFetch = vi
        .fn()
        .mockImplementation((url: string, opts?: any) => {
          if (url.includes('/api/prompts/custom.json')) {
            return Promise.resolve({ status: 'ok' });
          }
          if (url.includes('/api/prompts')) {
            return Promise.resolve({ prompts: [] });
          }
          return Promise.resolve({});
        });
      vi.stubGlobal('$fetch', mockFetch);

      const mockNotifier = {
        toast: ref(null),
        showToast: vi.fn(),
        dismissToast: vi.fn()
      };
      const repo = usePromptRepository(mockNotifier);
      getWorkspaceCatalogCache().prime(CATALOG_KEYS.prompts, [
        { id: 'custom.json', name: 'To Delete', description: '' }
      ]);

      const success = await repo.deletePrompt('custom.json');

      expect(success).toBe(true);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('/api/prompts/custom.json'),
        expect.objectContaining({
          method: 'DELETE'
        })
      );
      expect(mockNotifier.showToast).toHaveBeenCalledWith(
        'Prompt template removed',
        'success'
      );
      expect(repo.promptsList.value).toEqual([]);
    });

    it('handles deletePrompt failure gracefully', async () => {
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockRejectedValue(new Error('Delete error'))
      );

      const mockNotifier = {
        toast: ref(null),
        showToast: vi.fn(),
        dismissToast: vi.fn()
      };
      const repo = usePromptRepository(mockNotifier);
      getWorkspaceCatalogCache().prime(CATALOG_KEYS.prompts, [
        { id: 'custom.json', name: 'To Delete', description: '' }
      ]);

      const success = await repo.deletePrompt('custom.json');

      expect(success).toBe(false);
      expect(mockNotifier.showToast).toHaveBeenCalledWith(
        'Failed to remove prompt template',
        'error'
      );
    });
  });

  describe('setContentMode', () => {
    it('switches defaults between podcast (30-180s, auto) and gaming (15-60s, gaming_all) while keeping custom mode intact', () => {
      const repo = usePromptRepository();
      expect(repo.contentMode.value).toBe('podcast');

      repo.setContentMode('gaming');
      expect(repo.contentMode.value).toBe('gaming');
      expect(repo.minDuration.value).toBe(15);
      expect(repo.maxDuration.value).toBe(60);
      expect(repo.selectedPresetId.value).toBe('gaming_all');

      repo.extractionMode.value = 'custom';
      repo.selectedPrompt.value = 'custom-gaming.json';
      repo.setContentMode('podcast');
      expect(repo.contentMode.value).toBe('podcast');
      expect(repo.minDuration.value).toBe(30);
      expect(repo.maxDuration.value).toBe(180);
      expect(repo.extractionMode.value).toBe('custom');
      expect(repo.selectedPrompt.value).toBe('custom-gaming.json');

      repo.extractionMode.value = 'preset';
      repo.selectedPresetId.value = 'gaming_clutch';
      repo.setContentMode('gaming');
      repo.setContentMode('podcast');
      expect(repo.selectedPresetId.value).toBe('auto');
    });
  });
});
