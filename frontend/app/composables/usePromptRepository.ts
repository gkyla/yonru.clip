import { markRaw } from 'vue';
import type {
  ContentMode,
  PromptCatalogPayload,
  PromptFolder,
  PromptPreset,
  PromptTemplate,
  HookExtractionMode,
  HookIntentPreset
} from '../types/clipper';
import { resolveApiBase } from '../utils/apiBase';
import {
  DEFAULT_CONTENT_MODE,
  DEFAULT_PROMPT_PRESETS,
  getDefaultDurationBoundsForMode,
  getDefaultPresetIdForMode,
  isPresetCompatibleWithMode,
  normalizeContentMode,
  resolvePromptPresets,
  sortPromptFolders
} from '../utils/promptPresets';
import {
  CATALOG_KEYS,
  CATALOG_TTLS,
  getWorkspaceCatalogCache
} from '../utils/workspaceCatalogCache';
import { useAppNotifier } from './useAppNotifier';

function extractApiErrorDetail(error: unknown, fallback: string): string {
  if (error && typeof error === 'object') {
    const data = (error as { data?: unknown }).data;
    if (data && typeof data === 'object') {
      const detail = (data as { detail?: unknown }).detail;
      if (typeof detail === 'string' && detail.trim()) {
        return detail.trim();
      }
    }
    const statusMessage = (error as { statusMessage?: unknown }).statusMessage;
    if (typeof statusMessage === 'string' && statusMessage.trim()) {
      return statusMessage.trim();
    }
  }
  return fallback;
}

function normalizeCatalogPayload(
  raw: PromptCatalogPayload | PromptTemplate[] | null | undefined
): PromptCatalogPayload {
  if (Array.isArray(raw)) {
    return {
      presets: [...DEFAULT_PROMPT_PRESETS],
      folders: [],
      prompts: [...raw]
    };
  }
  return {
    presets: [...resolvePromptPresets(raw?.presets)],
    folders: sortPromptFolders(raw?.folders ?? []),
    prompts: [...(raw?.prompts ?? [])]
  };
}

export const usePromptRepository = (notifier = useAppNotifier()) => {
  const API_BASE = resolveApiBase();

  const promptPresets = useState<PromptPreset[]>('promptPresets', () => [
    ...DEFAULT_PROMPT_PRESETS
  ]);
  const promptFolders = useState<PromptFolder[]>('promptFolders', () => []);
  const promptsList = useState<PromptTemplate[]>('promptsList', () => []);
  const isPromptsLoading = useState<boolean>('isPromptsLoading', () => false);
  const promptsError = useState<string | null>('promptsError', () => null);
  const selectedPrompt = useState<string>(
    'selectedPrompt',
    () => 'prompt.json'
  );
  const contentMode = useState<ContentMode>(
    'contentMode',
    () => DEFAULT_CONTENT_MODE
  );
  const extractionMode = useState<HookExtractionMode>(
    'extractionMode',
    () => 'preset'
  );
  const selectedPresetId = useState<HookIntentPreset>(
    'selectedPresetId',
    () => 'auto'
  );
  const focusTopic = useState<string>('focusTopic', () => '');
  const minDuration = useState<number>('minDuration', () => 30);
  const maxDuration = useState<number>('maxDuration', () => 180);

  function setContentMode(nextMode: ContentMode): void {
    const target = normalizeContentMode(nextMode);
    if (target === contentMode.value) return;
    contentMode.value = target;
    const defaults = getDefaultDurationBoundsForMode(target);
    minDuration.value = defaults.min;
    maxDuration.value = defaults.max;
    if (
      extractionMode.value === 'preset' &&
      !isPresetCompatibleWithMode(
        selectedPresetId.value,
        target,
        promptPresets.value
      )
    ) {
      selectedPresetId.value = getDefaultPresetIdForMode(target);
    }
  }

  function reconcileSelectedPrompt(): void {
    const activePromptExists = promptsList.value.some(
      p => p.id === selectedPrompt.value
    );
    if (!activePromptExists) {
      if (extractionMode.value === 'custom') {
        extractionMode.value = 'preset';
        selectedPresetId.value = getDefaultPresetIdForMode(contentMode.value);
      }
      const firstPrompt = promptsList.value[0];
      if (firstPrompt) {
        selectedPrompt.value = firstPrompt.id;
      }
    }
    if (
      extractionMode.value === 'preset' &&
      !isPresetCompatibleWithMode(
        selectedPresetId.value,
        contentMode.value,
        promptPresets.value
      )
    ) {
      selectedPresetId.value = getDefaultPresetIdForMode(contentMode.value);
    }
  }

  async function fetchPrompts(options?: { force?: boolean }): Promise<void> {
    const cache = getWorkspaceCatalogCache();
    isPromptsLoading.value = true;
    promptsError.value = null;
    try {
      const rawPayload = await cache.load<
        PromptCatalogPayload | PromptTemplate[]
      >(
        CATALOG_KEYS.prompts,
        async () => {
          const res = await $fetch<Partial<PromptCatalogPayload>>(
            `${API_BASE}/api/prompts`
          );
          return markRaw({
            presets: [...resolvePromptPresets(res.presets)],
            folders: sortPromptFolders(res.folders ?? []),
            prompts: [...(res.prompts ?? [])]
          });
        },
        {
          ttlMs: CATALOG_TTLS.prompts,
          force: options?.force === true
        }
      );
      const catalog = normalizeCatalogPayload(rawPayload);
      promptPresets.value = markRaw([...catalog.presets]);
      promptFolders.value = markRaw([...catalog.folders]);
      promptsList.value = markRaw([...catalog.prompts]);
      reconcileSelectedPrompt();
    } catch (e) {
      promptsError.value = extractApiErrorDetail(
        e,
        'Failed to load prompt templates.'
      );
      console.error('Failed to fetch prompts', e);
    } finally {
      isPromptsLoading.value = false;
    }
  }

  async function createPrompt(
    name: string,
    description: string,
    prompt: string,
    numHooks: number = 10,
    autoHooks: boolean = false,
    options?: { folderId?: string; onCreated?: (id?: string) => void }
  ): Promise<boolean> {
    try {
      const body: Record<string, unknown> = {
        promptName: name,
        description,
        prompt,
        numHooks,
        autoHooks
      };
      if (options?.folderId) {
        body.folderId = options.folderId;
      }
      const res = await $fetch<{ id?: string }>(`${API_BASE}/api/prompts/add`, {
        method: 'POST',
        body
      });
      getWorkspaceCatalogCache().invalidate(CATALOG_KEYS.prompts);
      await fetchPrompts({ force: true });
      options?.onCreated?.(res?.id);
      notifier.showToast('Prompt saved successfully', 'success');
      return true;
    } catch (e) {
      notifier.showToast(
        extractApiErrorDetail(e, 'Failed to save prompt'),
        'error'
      );
      return false;
    }
  }

  async function editPrompt(
    id: string,
    name: string,
    description: string,
    prompt: string,
    numHooks: number = 10,
    autoHooks: boolean = false,
    options?: { folderId?: string }
  ): Promise<boolean> {
    try {
      const body: Record<string, unknown> = {
        id,
        promptName: name,
        description,
        prompt,
        numHooks,
        autoHooks
      };
      if (options?.folderId) {
        body.folderId = options.folderId;
      }
      await $fetch(`${API_BASE}/api/prompts/edit`, {
        method: 'PUT',
        body
      });
      getWorkspaceCatalogCache().invalidate(CATALOG_KEYS.prompts);
      await fetchPrompts({ force: true });
      notifier.showToast('Prompt updated successfully', 'success');
      return true;
    } catch (e) {
      notifier.showToast(
        extractApiErrorDetail(e, 'Failed to update prompt'),
        'error'
      );
      return false;
    }
  }

  async function movePrompt(id: string, folderId: string): Promise<boolean> {
    try {
      await $fetch(`${API_BASE}/api/prompts/${encodeURIComponent(id)}/move`, {
        method: 'PATCH',
        body: { folderId }
      });
      getWorkspaceCatalogCache().invalidate(CATALOG_KEYS.prompts);
      await fetchPrompts({ force: true });
      notifier.showToast('Prompt moved', 'success');
      return true;
    } catch (e) {
      notifier.showToast(
        extractApiErrorDetail(e, 'Failed to move prompt'),
        'error'
      );
      return false;
    }
  }

  async function deletePrompt(id: string): Promise<boolean> {
    try {
      await $fetch(`${API_BASE}/api/prompts/${encodeURIComponent(id)}`, {
        method: 'DELETE'
      });
      getWorkspaceCatalogCache().invalidate(CATALOG_KEYS.prompts);
      await fetchPrompts({ force: true });
      notifier.showToast('Prompt template removed', 'success');
      return true;
    } catch (e) {
      notifier.showToast(
        extractApiErrorDetail(e, 'Failed to remove prompt template'),
        'error'
      );
      return false;
    }
  }

  async function createFolder(name: string): Promise<PromptFolder | null> {
    try {
      const res = await $fetch<{ folder?: PromptFolder }>(
        `${API_BASE}/api/prompt-folders`,
        {
          method: 'POST',
          body: { name }
        }
      );
      getWorkspaceCatalogCache().invalidate(CATALOG_KEYS.prompts);
      await fetchPrompts({ force: true });
      notifier.showToast('Folder created', 'success');
      return res?.folder ?? null;
    } catch (e) {
      notifier.showToast(
        extractApiErrorDetail(e, 'Failed to create folder'),
        'error'
      );
      return null;
    }
  }

  async function renameFolder(
    folderId: string,
    name: string
  ): Promise<PromptFolder | null> {
    try {
      const res = await $fetch<{ folder?: PromptFolder }>(
        `${API_BASE}/api/prompt-folders/${encodeURIComponent(folderId)}`,
        {
          method: 'PUT',
          body: { name }
        }
      );
      getWorkspaceCatalogCache().invalidate(CATALOG_KEYS.prompts);
      await fetchPrompts({ force: true });
      notifier.showToast('Folder renamed', 'success');
      return res?.folder ?? null;
    } catch (e) {
      notifier.showToast(
        extractApiErrorDetail(e, 'Failed to rename folder'),
        'error'
      );
      return null;
    }
  }

  async function deleteFolder(
    folderId: string,
    options?: { moveToFolderId?: string; deletePrompts?: boolean }
  ): Promise<boolean> {
    try {
      await $fetch(
        `${API_BASE}/api/prompt-folders/${encodeURIComponent(folderId)}`,
        {
          method: 'DELETE',
          body: {
            moveToFolderId: options?.moveToFolderId ?? null,
            deletePrompts: Boolean(options?.deletePrompts)
          }
        }
      );
      getWorkspaceCatalogCache().invalidate(CATALOG_KEYS.prompts);
      await fetchPrompts({ force: true });
      notifier.showToast('Folder deleted', 'success');
      return true;
    } catch (e) {
      notifier.showToast(
        extractApiErrorDetail(e, 'Failed to delete folder'),
        'error'
      );
      return false;
    }
  }

  return {
    promptPresets,
    promptFolders,
    promptsList,
    isPromptsLoading,
    promptsError,
    selectedPrompt,
    contentMode,
    setContentMode,
    extractionMode,
    selectedPresetId,
    focusTopic,
    minDuration,
    maxDuration,
    fetchPrompts,
    createPrompt,
    addPrompt: createPrompt,
    editPrompt,
    movePrompt,
    deletePrompt,
    createFolder,
    renameFolder,
    deleteFolder
  };
};
