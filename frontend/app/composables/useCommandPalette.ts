import { computed, effectScope, markRaw, ref, watch } from 'vue';
import type {
  CommandPaletteItem,
  CommandPaletteCategory,
  CommandPaletteGroup,
  Hook,
  CachedVideo,
  WhisperModelId,
  WhisperModelsStatus
} from '../types/clipper';
import { getWhisperModelOption } from '../utils/whisperModels';
import { resolveApiBase } from '../utils/apiBase';
import {
  SHELL_STORAGE_KEYS,
  saveShellSetting
} from '../utils/shellPersistence';
import { openHookInEditor } from '../utils/hookEditorNavigation';
import {
  deriveHookCutBounds,
  type ClipHookLocation
} from '../utils/hookClipMatcher';
import { isProcessingStatus } from '../utils/pipelineStatus';
import {
  CATALOG_KEYS,
  CATALOG_TTLS,
  type CachedVideosCachePayload,
  buildCachedVideosCacheKey,
  getWorkspaceCatalogCache
} from '../utils/workspaceCatalogCache';
import {
  buildFolderNameMap,
  formatContentModeLabel,
  normalizeContentMode,
  resolvePromptPresets
} from '../utils/promptPresets';
import { useWorkspaceShell } from './useWorkspaceShell';

type PaletteFetchFn = <T>(
  url: string,
  opts?: { params?: Record<string, string | number> }
) => Promise<T>;

interface PaletteRouterLike {
  push: (
    to: string | { path: string; query?: Record<string, string | number> }
  ) => unknown;
}

let cachedCommandPalette: ReturnType<typeof createCommandPaletteState> | null =
  null;

export const useCommandPalette = () => {
  if (import.meta.server) {
    return createCommandPaletteState();
  }

  if (!cachedCommandPalette) {
    const scope = effectScope(true);
    try {
      const created = scope.run(() => createCommandPaletteState());
      if (!created) {
        scope.stop();
        throw new Error('Failed to initialize command palette state');
      }
      cachedCommandPalette = created;
    } catch (err) {
      scope.stop();
      throw err;
    }
  }
  return cachedCommandPalette;
};

function createCommandPaletteState() {
  const isOpen = ref(false);
  const searchQuery = ref('');
  const selectedIndex = ref(0);
  const activeCategoryFilter = ref<CommandPaletteCategory | 'all'>('all');
  const paletteCachedVideos = ref<CachedVideo[]>([]);
  const isPaletteCachedLoading = ref(false);

  const state = useWorkspaceShell();
  const cache = getWorkspaceCatalogCache();
  let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null;
  let activeRequestId = 0;
  let paletteFetchedTotal: number | null = null;
  let paletteInvalidationVersion = 0;

  if (!import.meta.server) {
    cache.subscribe(CATALOG_KEYS.cachedVideosPrefix, event => {
      if (event.type === 'invalidate' || event.type === 'reset') {
        paletteInvalidationVersion += 1;
        paletteCachedVideos.value = [];
        paletteFetchedTotal = null;
      }
    });
  }

  async function rawFetch<T>(
    url: string,
    opts?: { params?: Record<string, string | number> }
  ): Promise<T> {
    const globalScope = globalThis as { $fetch?: PaletteFetchFn };
    const fetchFn: PaletteFetchFn | undefined =
      typeof globalScope.$fetch === 'function'
        ? globalScope.$fetch
        : typeof $fetch === 'function'
          ? ($fetch as PaletteFetchFn)
          : undefined;
    if (!fetchFn) {
      throw new Error('$fetch is not available');
    }
    return await fetchFn<T>(url, opts);
  }

  function hasCompleteLocalCatalog(): boolean {
    return (
      !state.cachedVideosSearch?.value?.trim() &&
      state.cachedVideosHasMore?.value === false &&
      cache.hasFresh(
        buildCachedVideosCacheKey({
          page: 1,
          limit: state.cachedVideosLimit?.value ?? 6,
          sortBy: state.cachedVideosSortBy?.value ?? 'date',
          order: state.cachedVideosSortOrder?.value ?? 'desc',
          search: ''
        }),
        CATALOG_TTLS.cachedVideos
      )
    );
  }

  function hasCompletePaletteCache(): boolean {
    return (
      paletteFetchedTotal !== null &&
      paletteCachedVideos.value.length >= paletteFetchedTotal &&
      cache.hasFresh(
        buildCachedVideosCacheKey({
          page: 1,
          limit: 100,
          sortBy: 'date',
          order: 'desc',
          search: ''
        })
      )
    );
  }

  async function fetchPaletteCachedVideos(searchQueryParam?: string) {
    const reqId = ++activeRequestId;
    const versionBeforeLoad = paletteInvalidationVersion;
    const q = (searchQueryParam ?? '').trim();
    const cacheKey = buildCachedVideosCacheKey({
      page: 1,
      limit: q ? 30 : 100,
      sortBy: 'date',
      order: 'desc',
      search: q
    });
    const isFreshHit = cache.hasFresh(cacheKey, CATALOG_TTLS.cachedVideos);
    if (!isFreshHit) {
      isPaletteCachedLoading.value = true;
    }

    try {
      const result = await cache.loadWithMeta<
        CachedVideosCachePayload<CachedVideo>
      >(
        cacheKey,
        async () => {
          const queryParams: Record<string, string | number> = {
            limit: q ? 30 : 100,
            sort_by: 'date',
            order: 'desc'
          };
          if (q) {
            queryParams.search = q;
          }

          const fetched = await rawFetch<{
            videos?: CachedVideo[];
            total?: number;
            has_more?: boolean;
          }>(`${resolveApiBase()}/api/cached`, { params: queryParams });

          if (
            !fetched ||
            typeof fetched !== 'object' ||
            !Array.isArray(fetched.videos)
          ) {
            throw new Error('Invalid cached videos payload');
          }

          const videos = markRaw([...fetched.videos]);
          const total =
            typeof fetched.total === 'number' ? fetched.total : videos.length;
          const hasMore =
            typeof fetched.has_more === 'boolean'
              ? fetched.has_more
              : videos.length < total;
          return { videos, total, hasMore };
        },
        { ttlMs: CATALOG_TTLS.cachedVideos }
      );

      if (
        reqId !== activeRequestId ||
        versionBeforeLoad !== paletteInvalidationVersion ||
        result.stale
      ) {
        return;
      }

      const res = result.value;

      if (!q) {
        paletteCachedVideos.value = markRaw([...res.videos]);
        paletteFetchedTotal =
          typeof res.total === 'number' ? res.total : res.videos.length;
      } else {
        const existingMap = new Map<string, CachedVideo>();
        for (const v of paletteCachedVideos.value) {
          const id = v.video_id || v.folder_name;
          if (id) existingMap.set(id, v);
        }
        for (const v of res.videos) {
          const id = v.video_id || v.folder_name;
          if (id) existingMap.set(id, v);
        }
        paletteCachedVideos.value = markRaw(Array.from(existingMap.values()));
      }
    } catch {
      // Never cache failures; preserve current palette items
    } finally {
      if (reqId === activeRequestId) {
        isPaletteCachedLoading.value = false;
      }
    }
  }

  function useSafeRouter(): PaletteRouterLike {
    try {
      const r = useRouter();
      if (r && typeof r.push === 'function') return r;
    } catch {}
    try {
      const globalRouter = (
        globalThis as { useRouter?: () => PaletteRouterLike }
      ).useRouter;
      if (typeof globalRouter === 'function') {
        const r = globalRouter();
        if (r && typeof r.push === 'function') {
          return r;
        }
      }
    } catch {}
    return { push: async () => true };
  }

  const router = useSafeRouter();

  function open() {
    isOpen.value = true;
    searchQuery.value = '';
    selectedIndex.value = 0;
    activeCategoryFilter.value = 'all';

    if (hasCompleteLocalCatalog()) {
      paletteCachedVideos.value = markRaw([
        ...(state.cachedVideos?.value ?? [])
      ]);
      paletteFetchedTotal = paletteCachedVideos.value.length;
      return;
    }

    if (
      paletteCachedVideos.value.length === 0 &&
      state.cachedVideos &&
      state.cachedVideos.value
    ) {
      paletteCachedVideos.value = markRaw([...state.cachedVideos.value]);
    }
    void fetchPaletteCachedVideos();
  }

  function close() {
    isOpen.value = false;
    searchQuery.value = '';
    selectedIndex.value = 0;
  }

  function toggle() {
    if (isOpen.value) {
      close();
    } else {
      open();
    }
  }

  const handleSearchQueryChange = (newVal: string) => {
    if (searchDebounceTimer) {
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
    const q = (newVal || '').trim();
    if (q.length >= 2) {
      if (hasCompleteLocalCatalog() || hasCompletePaletteCache()) {
        return;
      }
      searchDebounceTimer = setTimeout(() => {
        void fetchPaletteCachedVideos(q);
      }, 250);
    }
  };

  watch(searchQuery, handleSearchQueryChange);

  function formatTime(seconds: number): string {
    if (!seconds || isNaN(seconds) || seconds < 0) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  }

  // Generate all searchable items dynamically
  const allItems = computed<CommandPaletteItem[]>(() => {
    const items: CommandPaletteItem[] = [];

    // 1. NAVIGATION
    items.push({
      id: 'nav-home',
      title: 'Home & Video Analyzer',
      subtitle: 'Main dashboard for video ingestion & hook detection',
      category: 'navigation',
      icon: 'lucide:home',
      badge: 'Page',
      actionLabel: 'Jump',
      keywords: ['home', 'main', 'dashboard', 'analyzer', 'ingest'],
      handler: () => {
        close();
        router.push('/');
      }
    });

    items.push({
      id: 'nav-prompts',
      title: 'AI Prompts Library',
      subtitle: 'Manage viral prompt templates and custom instructions',
      category: 'navigation',
      icon: 'lucide:sparkles',
      badge: 'Page',
      actionLabel: 'Jump',
      keywords: ['prompts', 'prompt', 'templates', 'ai', 'custom', 'presets'],
      handler: () => {
        close();
        router.push('/prompts');
      }
    });

    items.push({
      id: 'nav-learn',
      title: 'Learn',
      subtitle: 'Video tutorials and walkthroughs for Yonru Clip',
      category: 'navigation',
      icon: 'lucide:book-open',
      badge: 'Page',
      actionLabel: 'Jump',
      keywords: [
        'learn',
        'video',
        'tutorials',
        'docs',
        'documentation',
        'guide',
        'help',
        'tutorial',
        'manual'
      ],
      handler: () => {
        close();
        router.push('/learn');
      }
    });

    items.push({
      id: 'nav-changelog',
      title: 'Changelog',
      subtitle: 'Version history, release notes, and latest updates',
      category: 'navigation',
      icon: 'lucide:history',
      badge: 'Page',
      actionLabel: 'Jump',
      keywords: [
        'changelog',
        'release',
        'notes',
        'updates',
        'history',
        'version',
        'whatsnew'
      ],
      handler: () => {
        close();
        router.push('/changelog');
      }
    });

    items.push({
      id: 'nav-settings',
      title: 'System Settings',
      subtitle: 'Configure AI providers, transcription engine, and hardware',
      category: 'navigation',
      icon: 'lucide:settings',
      badge: 'Page',
      actionLabel: 'Jump',
      keywords: ['settings', 'preferences', 'config', 'hardware', 'setup'],
      handler: () => {
        close();
        router.push('/settings');
      }
    });

    const lastClip = state.lastAccessedClip.value;
    if (lastClip && !isProcessingStatus(state.jobStatus.value)) {
      const clipTheme = lastClip.theme || lastClip.title || 'Untitled Clip';
      const parentVideoTitle = lastClip.video_title?.trim();
      const subtitle = parentVideoTitle
        ? `${clipTheme} • ${parentVideoTitle}`
        : clipTheme;
      items.push({
        id: 'nav-continue-editing',
        title: 'Continue Editing',
        subtitle,
        category: 'navigation',
        icon: 'lucide:clapperboard',
        badge: 'Clip',
        actionLabel: 'Resume',
        keywords: [
          'continue',
          'resume',
          'editor',
          'clip',
          'recent',
          'last',
          ...clipTheme.toLowerCase().split(' '),
          ...(lastClip.video_title || '').toLowerCase().split(' ')
        ].filter(Boolean),
        handler: async () => {
          close();
          await state.openReadyClipInEditor(lastClip, router);
        }
      });
    }

    // 3. SETTINGS PREFERENCES SECTIONS (1:1 with /settings tabs)
    items.push({
      id: 'setting-api',
      title: 'AI Model',
      subtitle: 'Hook discovery model selection & Gemini API failover keys',
      category: 'settings',
      icon: 'lucide:sliders-horizontal',
      badge: 'Setting',
      actionLabel: 'Configure',
      keywords: [
        'ai',
        'model',
        'hook discovery',
        'api',
        'keys',
        'gemini',
        'flash',
        'google',
        'key pool',
        'failover',
        'token',
        'provider'
      ],
      handler: () => {
        close();
        router.push({ path: '/settings', query: { tab: 'api' } });
      }
    });

    items.push({
      id: 'setting-whisper',
      title: 'Transcription',
      subtitle:
        'Configure local speech-to-text engine (TinyASR default or optional Whisper)',
      category: 'settings',
      icon: 'codicon:voice-mode',
      badge: 'Setting',
      actionLabel: 'Configure',
      keywords: [
        'whisper',
        'tinyasr',
        'faster-whisper',
        'transcription',
        'engine',
        'speech',
        'audio',
        'stt',
        'model',
        'subtitles'
      ],
      handler: () => {
        close();
        router.push({ path: '/settings', query: { tab: 'whisper' } });
      }
    });

    items.push({
      id: 'switch-transcription-tinyasr',
      title: 'Use TinyASR (Default)',
      subtitle:
        'Switch local transcription immediately to TinyASR (no download needed)',
      category: 'settings',
      icon: 'codicon:voice-mode',
      badge: 'Engine',
      actionLabel: 'Use',
      keywords: [
        'tinyasr',
        'default',
        'cpu',
        'wasm',
        'transcription',
        'engine'
      ],
      handler: async () => {
        close();
        try {
          await $fetch(`${resolveApiBase()}/api/system-settings`, {
            method: 'PUT',
            body: { TRANSCRIPTION_ENGINE: 'tinyasr' }
          });
          if (state.transcriptionEngineSyncVersion) {
            state.transcriptionEngineSyncVersion.value += 1;
          }
          if (state.transcriptionEngine) {
            state.transcriptionEngine.value = 'tinyasr';
          }
          saveShellSetting(SHELL_STORAGE_KEYS.TRANSCRIPTION_ENGINE, 'tinyasr');
          state.showToast('Transcription switched to TinyASR.', 'success');
        } catch {
          router.push({ path: '/settings', query: { tab: 'whisper' } });
          state.showToast(
            'Could not switch to TinyASR right now. Check Settings.',
            'error'
          );
        }
      }
    });

    async function selectWhisperModelFromPalette(modelId: WhisperModelId) {
      close();
      try {
        const res = await $fetch<WhisperModelsStatus>(
          `${resolveApiBase()}/api/whisper/models`
        );
        if (res?.models?.[modelId]?.downloaded === true) {
          await $fetch(`${resolveApiBase()}/api/system-settings`, {
            method: 'PUT',
            body: {
              TRANSCRIPTION_ENGINE: 'faster-whisper',
              WHISPER_MODEL: modelId
            }
          });
          if (state.transcriptionEngineSyncVersion) {
            state.transcriptionEngineSyncVersion.value += 1;
          }
          if (state.whisperModelSyncVersion) {
            state.whisperModelSyncVersion.value += 1;
          }
          if (state.transcriptionEngine) {
            state.transcriptionEngine.value = 'faster-whisper';
          }
          if (state.whisperModel) {
            state.whisperModel.value = modelId;
          }
          saveShellSetting(
            SHELL_STORAGE_KEYS.TRANSCRIPTION_ENGINE,
            'faster-whisper'
          );
          saveShellSetting(SHELL_STORAGE_KEYS.MODEL, modelId);
          state.showToast(
            `Transcription switched to Whisper ${getWhisperModelOption(modelId).name}.`,
            'success'
          );
          return;
        }
      } catch {
        // Fall through to Settings page if status check or switch fails.
      }
      router.push({
        path: '/settings',
        query: { tab: 'whisper', downloadModel: modelId }
      });
    }

    items.push({
      id: 'switch-transcription-whisper-medium',
      title: 'Use Whisper Medium',
      subtitle: 'Activate Whisper Medium or download it in Settings (~1.5 GB)',
      category: 'settings',
      icon: 'codicon:voice-mode',
      badge: 'Optional',
      actionLabel: 'Select',
      keywords: [
        'whisper',
        'medium',
        'gpu',
        'cuda',
        'transcription',
        'download',
        'model'
      ],
      handler: () => selectWhisperModelFromPalette('medium')
    });

    items.push({
      id: 'switch-transcription-whisper-large-v3',
      title: 'Use Whisper Large-v3',
      subtitle:
        'Activate Whisper Large-v3 or download it in Settings (~3.0 GB)',
      category: 'settings',
      icon: 'codicon:voice-mode',
      badge: 'Optional',
      actionLabel: 'Select',
      keywords: [
        'whisper',
        'large',
        'large-v3',
        'gpu',
        'cuda',
        'accuracy',
        'transcription',
        'download',
        'model'
      ],
      handler: () => selectWhisperModelFromPalette('large-v3')
    });

    items.push({
      id: 'setting-cookies',
      title: 'YouTube Cookies',
      subtitle:
        'Upload yt-dlp authorization file to bypass download limits & bot verification',
      category: 'settings',
      icon: 'lucide:cookie',
      badge: 'Setting',
      actionLabel: 'Configure',
      keywords: [
        'cookies',
        'youtube',
        'yt-dlp',
        'authorization',
        'cookies.txt',
        'download',
        'bypass',
        'rate limit'
      ],
      handler: () => {
        close();
        router.push({ path: '/settings', query: { tab: 'cookies' } });
      }
    });

    items.push({
      id: 'setting-system',
      title: 'System & Binary Paths',
      subtitle:
        'Check FFmpeg, Node.js, and Python prerequisites or set custom binary paths',
      category: 'settings',
      icon: 'lucide:terminal',
      badge: 'Setting',
      actionLabel: 'Inspect',
      keywords: [
        'system',
        'health',
        'diagnostics',
        'env',
        'paths',
        'binaries',
        'environment',
        'ffmpeg',
        'ffmpeg path',
        'node',
        'node path',
        'python',
        'prerequisites',
        'status',
        'settings'
      ],
      handler: () => {
        close();
        router.push({ path: '/settings', query: { tab: 'system' } });
      }
    });

    // 4. PROMPT TEMPLATES
    const canonicalPresets = resolvePromptPresets(state.promptPresets?.value);
    for (const p of canonicalPresets) {
      const presetMode = normalizeContentMode(p.content_mode);
      const modeLabel = formatContentModeLabel(presetMode);
      items.push({
        id: `prompt-preset-${p.id}`,
        title: p.name,
        subtitle: p.description,
        category: 'prompts',
        subcategory: 'preset',
        groupLabel: 'Preset Prompt',
        icon: p.icon,
        badge: presetMode === 'gaming' ? 'Gaming Preset' : 'Preset',
        actionLabel: 'Apply',
        keywords: [
          'prompt',
          'preset',
          'presets',
          'hook',
          'template',
          presetMode,
          ...modeLabel
            .toLowerCase()
            .split(/[\s/]+/)
            .filter(Boolean),
          p.id,
          ...p.name.toLowerCase().split(/\s+/).filter(Boolean),
          ...p.description.toLowerCase().split(/\s+/).filter(Boolean)
        ],
        handler: () => {
          if (state.setContentMode) {
            state.setContentMode(presetMode);
          } else if (state.contentMode) {
            state.contentMode.value = presetMode;
          }
          state.extractionMode.value = 'preset';
          state.selectedPresetId.value = p.id;
          state.selectedPrompt.value = 'prompt.json';
          state.showToast(`Applied preset: ${p.name}`, 'success');
          close();
          router.push('/');
        }
      });
    }

    // Dynamic custom prompts from state
    if (state.promptsList.value && Array.isArray(state.promptsList.value)) {
      const folderNameMap = buildFolderNameMap(state.promptFolders?.value);
      const seenCustomPromptIds = new Set<string>();
      for (const customP of state.promptsList.value) {
        if (
          customP.id &&
          customP.name &&
          !seenCustomPromptIds.has(customP.id)
        ) {
          seenCustomPromptIds.add(customP.id);
          const trimmedDesc = (customP.description || '').trim();
          const descKeywords = trimmedDesc
            ? trimmedDesc.toLowerCase().split(/\s+/).filter(Boolean)
            : [];
          const folderName = customP.folderId
            ? folderNameMap.get(customP.folderId)
            : undefined;
          const folderKeywords = folderName
            ? folderName.toLowerCase().split(/\s+/).filter(Boolean)
            : [];
          items.push({
            id: `custom-prompt-${customP.id}`,
            title: customP.name,
            subtitle: trimmedDesc || 'Custom prompt template',
            category: 'prompts',
            subcategory: 'custom',
            groupLabel: 'Custom Prompt',
            icon: 'lucide:file-text',
            badge: folderName || 'Custom',
            actionLabel: 'Apply',
            keywords: [
              'prompt',
              'custom',
              'template',
              ...folderKeywords,
              ...customP.name.toLowerCase().split(/\s+/).filter(Boolean),
              ...descKeywords
            ],
            handler: () => {
              state.extractionMode.value = 'custom';
              state.selectedPrompt.value = customP.id;
              state.showToast(
                `Applied custom template: ${customP.name}`,
                'success'
              );
              close();
              router.push('/');
            }
          });
        }
      }
    }

    // 5. CACHED VIDEOS
    const sourceVideosList =
      paletteFetchedTotal !== null || paletteCachedVideos.value.length > 0
        ? paletteCachedVideos.value
        : state.cachedVideos?.value || [];

    const seenVideoIds = new Set<string>();
    for (const vid of sourceVideosList) {
      const videoId = vid.video_id || vid.folder_name;
      if (videoId && !seenVideoIds.has(videoId)) {
        seenVideoIds.add(videoId);
        items.push({
          id: `cached-video-${videoId}`,
          title: vid.title || 'Untitled Source Video',
          subtitle: `${formatTime(vid.duration || 0)} • Cached Source Video`,
          category: 'videos',
          icon: 'lucide:film',
          badge: 'Video',
          actionLabel: 'Load Hooks',
          keywords: [
            'video',
            'cached',
            'source',
            'download',
            'hooks',
            ...(vid.title || '').toLowerCase().split(' ')
          ],
          handler: async () => {
            close();
            await router.push('/');
            await state.analyzeCached(videoId, false);
          }
        });
      }
    }

    // 6. READY CLIPS & HOOKS
    const allHooks: Array<{ hook: Hook; tab: ClipHookLocation['tab'] }> = [
      ...(state.savedHooks.value || []).map(hook => ({
        hook,
        tab: 'saved' as const
      })),
      ...(state.hooks.value || []).map(hook => ({
        hook,
        tab: 'generated' as const
      }))
    ];
    const seenHookIds = new Set<string>();

    for (const { hook, tab } of allHooks) {
      const hookId = hook.id || `${hook.start}-${hook.end}-${hook.theme}`;
      if (!seenHookIds.has(hookId) && hook.theme) {
        seenHookIds.add(hookId);
        const buffer = state.startSafetyBuffer?.value ?? 2.0;
        const cutBounds = deriveHookCutBounds(hook, buffer);
        const displayStart = cutBounds ? cutBounds.start : hook.start;
        const displayEnd = cutBounds ? cutBounds.end : hook.end;
        items.push({
          id: `hook-clip-${hookId}`,
          title: hook.theme,
          subtitle: `${formatTime(displayStart)} - ${formatTime(displayEnd)} (${Math.round(displayEnd - displayStart)}s) • Score: ${hook.score || 85}%`,
          category: 'clips',
          icon: 'lucide:scissors',
          badge: hook.saved ? 'Saved' : 'Hook',
          actionLabel: 'Edit Clip',
          keywords: [
            'clip',
            'hook',
            'ready',
            'saved',
            'segment',
            ...(hook.theme || '').toLowerCase().split(' ')
          ],
          handler: async () => {
            close();
            if (isProcessingStatus(state.jobStatus.value)) {
              state.showToast(
                'A job is still processing. Wait for it to finish before opening a clip.',
                'info'
              );
              return;
            }
            await openHookInEditor(hook, {
              state,
              router,
              tab
            });
          }
        });
      }
    }

    return items;
  });

  // Filtered list based on active category tab & search query
  const filteredItems = computed(() => {
    let list = allItems.value;

    // Apply category tab filter
    if (activeCategoryFilter.value !== 'all') {
      list = list.filter(item => item.category === activeCategoryFilter.value);
    }

    const q = searchQuery.value.trim().toLowerCase();
    if (!q) {
      const categoryOrder: Record<CommandPaletteCategory, number> = {
        navigation: 1,
        settings: 2,
        prompts: 3,
        videos: 4,
        clips: 5
      };
      return [...list].sort(
        (a, b) =>
          (categoryOrder[a.category] || 99) - (categoryOrder[b.category] || 99)
      );
    }

    return list.filter(item => {
      if (item.title.toLowerCase().includes(q)) return true;
      if (item.subtitle && item.subtitle.toLowerCase().includes(q)) return true;
      if (item.keywords && item.keywords.some(k => k.toLowerCase().includes(q)))
        return true;
      if (item.category.toLowerCase().includes(q)) return true;
      if (item.badge && item.badge.toLowerCase().includes(q)) return true;
      return false;
    });
  });

  // Grouped results for categorized view (with nested sub-groups for Preset Prompt & Custom Prompt)
  const groupedItems = computed<CommandPaletteGroup[]>(() => {
    const groups: CommandPaletteGroup[] = [
      {
        key: 'navigation',
        category: 'navigation',
        label: 'Navigation',
        items: []
      },
      { key: 'settings', category: 'settings', label: 'Settings', items: [] },
      {
        key: 'prompts',
        category: 'prompts',
        label: 'Prompt Template',
        items: [],
        subgroups: [
          { key: 'presets', label: 'Preset Prompt', items: [] },
          { key: 'custom', label: 'Custom Prompt', items: [] }
        ]
      },
      { key: 'videos', category: 'videos', label: 'Cached Videos', items: [] },
      { key: 'clips', category: 'clips', label: 'Ready Clips', items: [] }
    ];

    const groupByCategory: Record<CommandPaletteCategory, CommandPaletteGroup> =
      {
        navigation: groups[0]!,
        settings: groups[1]!,
        prompts: groups[2]!,
        videos: groups[3]!,
        clips: groups[4]!
      };
    const promptsSubgroups = groupByCategory.prompts.subgroups!;
    const presetSubgroup = promptsSubgroups[0]!;
    const customSubgroup = promptsSubgroups[1]!;

    for (const item of filteredItems.value) {
      const targetGroup = groupByCategory[item.category];
      if (!targetGroup) continue;
      targetGroup.items.push(item);
      if (item.category === 'prompts') {
        const targetSubgroup =
          item.subcategory === 'custom' ? customSubgroup : presetSubgroup;
        targetSubgroup.items.push(item);
      }
    }

    return groups
      .map(g => {
        if (g.subgroups) {
          return {
            ...g,
            subgroups: g.subgroups.filter(sg => sg.items.length > 0)
          };
        }
        return g;
      })
      .filter(g => g.items.length > 0);
  });

  const itemIndexById = computed<Map<string, number>>(() => {
    const indexMap = new Map<string, number>();
    filteredItems.value.forEach((item, index) => {
      indexMap.set(item.id, index);
    });
    return indexMap;
  });

  const selectedItemId = computed<string | null>(
    () => filteredItems.value[selectedIndex.value]?.id ?? null
  );

  function selectItemById(id: string): void {
    const idx = itemIndexById.value.get(id);
    if (idx !== undefined) {
      selectedIndex.value = idx;
    }
  }

  function selectNext() {
    const total = filteredItems.value.length;
    if (total === 0) return;
    selectedIndex.value = (selectedIndex.value + 1) % total;
  }

  function selectPrev() {
    const total = filteredItems.value.length;
    if (total === 0) return;
    selectedIndex.value = (selectedIndex.value - 1 + total) % total;
  }

  function executeItem(item: CommandPaletteItem) {
    if (item && typeof item.handler === 'function') {
      item.handler();
    }
  }

  function executeSelected() {
    const item = filteredItems.value[selectedIndex.value];
    if (item) {
      executeItem(item);
    }
  }

  return {
    isOpen,
    searchQuery,
    selectedIndex,
    selectedItemId,
    itemIndexById,
    activeCategoryFilter,
    allItems,
    filteredItems,
    groupedItems,
    paletteCachedVideos,
    isPaletteCachedLoading,
    fetchPaletteCachedVideos,
    open,
    close,
    toggle,
    selectNext,
    selectPrev,
    selectItemById,
    executeItem,
    executeSelected
  };
}
