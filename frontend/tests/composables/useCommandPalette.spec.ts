import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, nextTick, ref } from 'vue';
import { useCommandPalette } from '~/composables/useCommandPalette';
import type {
  CachedVideo,
  Hook,
  LastAccessedClip,
  PromptTemplate,
  ReadyClip
} from '~/types/clipper';
import {
  CATALOG_KEYS,
  CATALOG_TTLS,
  type CachedVideosCachePayload,
  buildCachedVideosCacheKey,
  getWorkspaceCatalogCache
} from '../../app/utils/workspaceCatalogCache';

const pushSpy = vi.fn().mockResolvedValue(true);
vi.stubGlobal('useRouter', () => ({
  push: pushSpy
}));

const mockActiveSafeZone = ref<'none' | 'tiktok' | 'reels' | 'shorts'>('none');
const mockIsOverlayVisible = ref(false);
const mockShowToast = vi.fn();
const mockAnalyzeCached = vi.fn().mockResolvedValue(true);
const mockCachedVideos = ref<CachedVideo[]>([]);
const mockCachedVideosSearch = ref('');
const mockCachedVideosHasMore = ref(false);
const mockCachedVideosLimit = ref(6);
const mockCachedVideosSortBy = ref('date');
const mockCachedVideosSortOrder = ref('desc');
const mockSavedHooks = ref<Hook[]>([]);
const mockHooks = ref<Hook[]>([]);
const mockReadyClips = ref<ReadyClip[]>([]);
const mockPromptsList = ref<PromptTemplate[]>([]);
const mockActiveHook = ref<Hook | null>(null);
const mockFolderName = ref<string | null>(null);
const mockJobId = ref<string | null>(null);
const mockJobStatus = ref('idle');
const mockJobError = ref<string | null>(null);
const mockStartSafetyBuffer = ref(2.0);
const mockIsNavigatingToEditor = ref(false);
const mockLastAccessedClip = ref<LastAccessedClip | null>(null);
const mockOpenReadyClipInEditor = vi.fn().mockResolvedValue(true);
const mockExtractClip = vi.fn().mockResolvedValue(undefined);
const mockExtractionMode = ref('preset');
const mockSelectedPresetId = ref('auto');
const mockSelectedPrompt = ref('prompt.json');
const mockTranscriptionEngine = ref<'tinyasr' | 'faster-whisper'>('tinyasr');
const mockWhisperModel = ref<'medium' | 'large-v3'>('medium');
const mockTranscriptionEngineSyncVersion = ref(0);
const mockWhisperModelSyncVersion = ref(0);

vi.mock('~/composables/useWorkspaceShell', () => ({
  useWorkspaceShell: () => ({
    activeSafeZone: mockActiveSafeZone,
    isOverlayVisible: mockIsOverlayVisible,
    showToast: mockShowToast,
    analyzeCached: mockAnalyzeCached,
    cachedVideos: mockCachedVideos,
    cachedVideosSearch: mockCachedVideosSearch,
    cachedVideosHasMore: mockCachedVideosHasMore,
    cachedVideosLimit: mockCachedVideosLimit,
    cachedVideosSortBy: mockCachedVideosSortBy,
    cachedVideosSortOrder: mockCachedVideosSortOrder,
    savedHooks: mockSavedHooks,
    hooks: mockHooks,
    readyClips: mockReadyClips,
    promptsList: mockPromptsList,
    activeHook: mockActiveHook,
    extractionMode: mockExtractionMode,
    selectedPresetId: mockSelectedPresetId,
    selectedPrompt: mockSelectedPrompt,
    transcriptionEngine: mockTranscriptionEngine,
    whisperModel: mockWhisperModel,
    transcriptionEngineSyncVersion: mockTranscriptionEngineSyncVersion,
    whisperModelSyncVersion: mockWhisperModelSyncVersion,
    folderName: mockFolderName,
    jobId: mockJobId,
    jobStatus: mockJobStatus,
    jobError: mockJobError,
    startSafetyBuffer: mockStartSafetyBuffer,
    isNavigatingToEditor: mockIsNavigatingToEditor,
    lastAccessedClip: mockLastAccessedClip,
    openReadyClipInEditor: mockOpenReadyClipInEditor,
    extractClip: mockExtractClip,
    videoTitle: ref(''),
    videoDuration: ref(0)
  })
}));

describe('useCommandPalette Composable', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    vi.stubGlobal('useRouter', () => ({
      push: pushSpy
    }));
    mockActiveSafeZone.value = 'none';
    mockIsOverlayVisible.value = false;
    mockCachedVideos.value = [];
    mockCachedVideosSearch.value = '';
    mockCachedVideosHasMore.value = false;
    mockCachedVideosLimit.value = 6;
    mockCachedVideosSortBy.value = 'date';
    mockCachedVideosSortOrder.value = 'desc';
    mockSavedHooks.value = [];
    mockHooks.value = [];
    mockReadyClips.value = [];
    mockPromptsList.value = [];
    mockFolderName.value = null;
    mockJobId.value = null;
    mockJobStatus.value = 'idle';
    mockJobError.value = null;
    mockStartSafetyBuffer.value = 2.0;
    mockIsNavigatingToEditor.value = false;
    mockLastAccessedClip.value = null;
    mockTranscriptionEngine.value = 'tinyasr';
    mockWhisperModel.value = 'medium';
    mockTranscriptionEngineSyncVersion.value = 0;
    mockWhisperModelSyncVersion.value = 0;
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('manages open, close, and toggle states properly', () => {
    const palette = useCommandPalette();
    palette.close();
    expect(palette.isOpen.value).toBe(false);

    palette.open();
    expect(palette.isOpen.value).toBe(true);

    palette.toggle();
    expect(palette.isOpen.value).toBe(false);

    palette.toggle();
    expect(palette.isOpen.value).toBe(true);
  });

  it('aggregates navigation, settings (4 preferences tabs), and prompt presets', () => {
    const palette = useCommandPalette();
    const items = palette.allItems.value;

    expect(items.some(i => i.id === 'nav-home')).toBe(true);
    expect(items.some(i => i.id === 'nav-prompts')).toBe(true);
    expect(items.some(i => i.id === 'nav-learn')).toBe(true);
    expect(items.some(i => i.id === 'nav-docs')).toBe(false);
    expect(items.some(i => i.id === 'nav-changelog')).toBe(true);
    expect(items.some(i => i.id === 'nav-settings')).toBe(true);
    expect(items.some(i => i.id === 'setting-api')).toBe(true);
    expect(items.some(i => i.id === 'setting-whisper')).toBe(true);
    expect(items.some(i => i.id === 'setting-cookies')).toBe(true);
    expect(items.some(i => i.id === 'setting-system')).toBe(true);
    expect(items.some(i => i.id === 'setting-health')).toBe(false);
    expect(items.some(i => i.id === 'setting-env')).toBe(false);
    expect(items.some(i => i.id === 'prompt-preset-auto')).toBe(true);

    const apiSetting = items.find(i => i.id === 'setting-api');
    expect(apiSetting?.title).toBe('AI Model');

    const systemSetting = items.find(i => i.id === 'setting-system');
    expect(systemSetting?.title).toBe('System & Binary Paths');
    palette.executeItem(systemSetting!);
    expect(pushSpy).toHaveBeenCalledWith({
      path: '/settings',
      query: { tab: 'system' }
    });
  });

  it('exposes nav-learn item with Learn metadata, legacy docs keyword fallback, and /learn navigation', () => {
    const palette = useCommandPalette();
    palette.open();

    const learnItem = palette.allItems.value.find(i => i.id === 'nav-learn');
    expect(learnItem).toBeDefined();
    expect(learnItem?.title).toBe('Learn');
    expect(learnItem?.subtitle).toBe(
      'Video tutorials and walkthroughs for Yonru Clip'
    );
    expect(learnItem?.icon).toBe('lucide:book-open');

    palette.searchQuery.value = 'learn';
    expect(palette.filteredItems.value.some(i => i.id === 'nav-learn')).toBe(
      true
    );

    palette.searchQuery.value = 'docs';
    expect(palette.filteredItems.value.some(i => i.id === 'nav-learn')).toBe(
      true
    );

    palette.executeItem(learnItem!);
    expect(pushSpy).toHaveBeenCalledWith('/learn');
    expect(palette.isOpen.value).toBe(false);
  });

  it('groups prompts under Prompt Template parent category with Preset Prompt and Custom Prompt subgroups in groupedItems', () => {
    mockPromptsList.value = [
      {
        id: 'custom_tech.json',
        name: 'Tech Deep Dive',
        description: 'Architectural breakdowns and engineering debates'
      },
      {
        id: '78204419-c347-4df2-8a72-bb6cdf2ef134',
        name: 'Untitled Custom Prompt',
        description: '   '
      }
    ];

    const palette = useCommandPalette();
    palette.open();

    const groups = palette.groupedItems.value;
    const promptGroup = groups.find(g => g.key === 'prompts');

    expect(promptGroup).toBeDefined();
    expect(promptGroup?.label).toBe('Prompt Template');
    expect(promptGroup?.subgroups).toBeDefined();
    expect(promptGroup?.subgroups?.length).toBe(2);

    const presetSubgroup = promptGroup?.subgroups?.find(
      sg => sg.key === 'presets'
    );
    const customSubgroup = promptGroup?.subgroups?.find(
      sg => sg.key === 'custom'
    );

    expect(presetSubgroup).toBeDefined();
    expect(presetSubgroup?.label).toBe('Preset Prompt');
    expect(presetSubgroup?.items.some(i => i.id === 'prompt-preset-auto')).toBe(
      true
    );

    expect(customSubgroup).toBeDefined();
    expect(customSubgroup?.label).toBe('Custom Prompt');
    const techItem = customSubgroup?.items.find(
      i => i.id === 'custom-prompt-custom_tech.json'
    );
    expect(techItem).toBeDefined();
    expect(techItem?.subtitle).toBe(
      'Architectural breakdowns and engineering debates'
    );

    const emptyDescItem = customSubgroup?.items.find(
      i => i.id === 'custom-prompt-78204419-c347-4df2-8a72-bb6cdf2ef134'
    );
    expect(emptyDescItem?.subtitle).toBe('Custom prompt template');

    // Search matches words inside custom prompt description
    palette.searchQuery.value = 'engineering';
    expect(
      palette.filteredItems.value.some(
        i => i.id === 'custom-prompt-custom_tech.json'
      )
    ).toBe(true);
  });

  it('filters items correctly on search query matching title and keywords', () => {
    const palette = useCommandPalette();
    palette.open();

    palette.searchQuery.value = 'whisper';
    expect(
      palette.filteredItems.value.some(i => i.id === 'setting-whisper')
    ).toBe(true);
    expect(
      palette.filteredItems.value.every(
        i =>
          i.title.toLowerCase().includes('whisper') ||
          i.subtitle?.toLowerCase().includes('whisper') ||
          i.keywords?.some(k => k.toLowerCase().includes('whisper'))
      )
    ).toBe(true);

    palette.searchQuery.value = 'cookies';
    expect(
      palette.filteredItems.value.some(i => i.id === 'setting-cookies')
    ).toBe(true);

    palette.searchQuery.value = 'settings';
    expect(
      palette.filteredItems.value.some(
        i => i.id === 'nav-settings' || i.id === 'setting-system'
      )
    ).toBe(true);

    palette.searchQuery.value = 'hook discovery';
    const apiMatch = palette.filteredItems.value.find(
      i => i.id === 'setting-api'
    );
    expect(apiMatch).toBeDefined();
    expect(apiMatch?.title).toBe('AI Model');

    palette.executeItem(apiMatch!);
    expect(pushSpy).toHaveBeenCalledWith({
      path: '/settings',
      query: { tab: 'api' }
    });
  });

  it('navigates selected index up and down with wrapping', () => {
    const palette = useCommandPalette();
    palette.open();
    palette.searchQuery.value = '';

    palette.selectedIndex.value = 0;
    palette.selectNext();
    expect(palette.selectedIndex.value).toBe(1);

    palette.selectPrev();
    expect(palette.selectedIndex.value).toBe(0);

    palette.selectPrev();
    expect(palette.selectedIndex.value).toBe(
      palette.filteredItems.value.length - 1
    );
  });

  it('executes item handler and closes palette on selection', () => {
    const palette = useCommandPalette();
    palette.open();

    const navSettings = palette.allItems.value.find(
      i => i.id === 'nav-settings'
    );
    expect(navSettings).toBeDefined();

    palette.executeItem(navSettings!);
    expect(pushSpy).toHaveBeenCalledWith('/settings');
    expect(palette.isOpen.value).toBe(false);
  });

  it('routes to the matching tab when selecting a settings preference item', () => {
    const palette = useCommandPalette();
    palette.open();

    const cookiesItem = palette.allItems.value.find(
      i => i.id === 'setting-cookies'
    );
    expect(cookiesItem).toBeDefined();

    palette.executeItem(cookiesItem!);
    expect(pushSpy).toHaveBeenCalledWith({
      path: '/settings',
      query: { tab: 'cookies' }
    });
    expect(palette.isOpen.value).toBe(false);
  });

  it('triggers analyzeCached and routes to home when selecting a cached source video', async () => {
    mockCachedVideos.value = [
      {
        video_id: 'vid-tech-101',
        title: 'Tech Talk Episode 1',
        duration: 300,
        folder_name: 'vid-tech-101'
      }
    ];

    const palette = useCommandPalette();
    palette.open();

    const cachedVideoItem = palette.allItems.value.find(
      i => i.id === 'cached-video-vid-tech-101'
    );
    expect(cachedVideoItem).toBeDefined();
    expect(cachedVideoItem?.actionLabel).toBe('Load Hooks');

    await palette.executeItem(cachedVideoItem!);
    expect(pushSpy).toHaveBeenCalledWith('/');
    expect(mockAnalyzeCached).toHaveBeenCalledWith('vid-tech-101', false);
    expect(mockShowToast).not.toHaveBeenCalled();
    expect(palette.isOpen.value).toBe(false);
  });

  it('prefetches larger batch of cached videos when open() is called', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      videos: [
        {
          video_id: 'vid-batch-1',
          title: 'Batch Video 1',
          duration: 120,
          folder_name: 'vid-batch-1'
        },
        {
          video_id: 'vid-batch-2',
          title: 'Batch Video 2',
          duration: 240,
          folder_name: 'vid-batch-2'
        }
      ],
      total: 2
    });
    vi.stubGlobal('$fetch', mockFetch);

    const palette = useCommandPalette();
    palette.open();

    await palette.fetchPaletteCachedVideos();

    expect(palette.paletteCachedVideos.value.length).toBeGreaterThanOrEqual(2);
    expect(
      palette.allItems.value.some(i => i.id === 'cached-video-vid-batch-1')
    ).toBe(true);
    expect(
      palette.allItems.value.some(i => i.id === 'cached-video-vid-batch-2')
    ).toBe(true);
  });

  it('fetches remote search results when user searches for an un-cached video', async () => {
    const mockFetch = vi.fn().mockImplementation((url, opts) => {
      if (opts?.params?.search === 'quantum') {
        return Promise.resolve({
          videos: [
            {
              video_id: 'vid-quantum-99',
              title: 'Quantum Computing Explained',
              duration: 450,
              folder_name: 'vid-quantum-99'
            }
          ],
          total: 1
        });
      }
      return Promise.resolve({ videos: [], total: 0 });
    });
    vi.stubGlobal('$fetch', mockFetch);

    const palette = useCommandPalette();
    palette.open();

    await palette.fetchPaletteCachedVideos('quantum');

    expect(
      palette.allItems.value.some(i => i.id === 'cached-video-vid-quantum-99')
    ).toBe(true);
    palette.searchQuery.value = 'quantum';
    expect(
      palette.filteredItems.value.some(
        i => i.id === 'cached-video-vid-quantum-99'
      )
    ).toBe(true);
  });

  it('clears zombie items on cachedVideos: invalidation and replaces paletteCachedVideos on unfiltered refresh', async () => {
    const vid1: CachedVideo = {
      video_id: 'vid-zombie-1',
      title: 'Zombie Video',
      duration: 120,
      folder_name: 'f-zombie-1'
    };
    const vid2: CachedVideo = {
      video_id: 'vid-live-2',
      title: 'Live Video',
      duration: 180,
      folder_name: 'f-live-2'
    };

    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce({ videos: [vid1, vid2], total: 2 })
      .mockResolvedValueOnce({ videos: [vid2], total: 1 });
    vi.stubGlobal('$fetch', mockFetch);

    const palette = useCommandPalette();
    await palette.fetchPaletteCachedVideos();
    expect(palette.paletteCachedVideos.value).toHaveLength(2);

    // Invalidating cachedVideos: immediately wipes paletteCachedVideos
    getWorkspaceCatalogCache().invalidate(CATALOG_KEYS.cachedVideosPrefix);
    expect(palette.paletteCachedVideos.value).toEqual([]);

    // Next unfiltered fetch replaces list without resurrecting vid1
    await palette.fetchPaletteCachedVideos();
    expect(palette.paletteCachedVideos.value.map(v => v.video_id)).toEqual([
      'vid-live-2'
    ]);
  });

  it('reuses local Home catalog on open() and search only when !search and !hasMore, otherwise fetches with 30s TTL cache', async () => {
    vi.useFakeTimers();
    const localVid: CachedVideo = {
      video_id: 'vid-local-1',
      title: 'Local Complete Video',
      duration: 90,
      folder_name: 'f-local-1'
    };
    const remoteVid: CachedVideo = {
      video_id: 'vid-remote-2',
      title: 'Remote Extra Video',
      duration: 210,
      folder_name: 'f-remote-2'
    };

    const mockFetch = vi.fn().mockResolvedValue({
      videos: [localVid, remoteVid],
      total: 2
    });
    vi.stubGlobal('$fetch', mockFetch);

    const palette = useCommandPalette();
    const cache = getWorkspaceCatalogCache();
    const homePage1Key = buildCachedVideosCacheKey({
      page: 1,
      limit: 6,
      sortBy: 'date',
      order: 'desc',
      search: ''
    });

    // 1. Complete local catalog (!search && hasMore === false && fresh page-1 cache) -> 0 fetches on open() and search
    mockCachedVideos.value = [localVid];
    mockCachedVideosSearch.value = '';
    mockCachedVideosHasMore.value = false;
    cache.prime<CachedVideosCachePayload<CachedVideo>>(
      homePage1Key,
      { videos: [localVid], total: 1, hasMore: false },
      CATALOG_TTLS.cachedVideos
    );

    palette.open();
    await vi.runAllTimersAsync();
    expect(mockFetch).not.toHaveBeenCalled();
    expect(palette.paletteCachedVideos.value.map(v => v.video_id)).toEqual([
      'vid-local-1'
    ]);

    palette.searchQuery.value = 'Local';
    await nextTick();
    await vi.advanceTimersByTimeAsync(300);
    expect(mockFetch).not.toHaveBeenCalled();

    palette.close();

    // 1b. After invalidation, open() must NOT skip /api/cached even while state.cachedVideos holds items
    cache.invalidate(CATALOG_KEYS.cachedVideosPrefix);
    palette.open();
    await vi.runAllTimersAsync();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    palette.close();

    // 1c. After TTL expiry, open() must NOT skip /api/cached even while state.cachedVideos holds items
    cache.invalidate(CATALOG_KEYS.cachedVideosPrefix);
    mockFetch.mockClear();
    cache.prime<CachedVideosCachePayload<CachedVideo>>(
      homePage1Key,
      { videos: [localVid], total: 1, hasMore: false },
      CATALOG_TTLS.cachedVideos
    );
    await vi.advanceTimersByTimeAsync(CATALOG_TTLS.cachedVideos + 1);
    palette.open();
    await vi.runAllTimersAsync();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    palette.close();

    cache.invalidate(CATALOG_KEYS.cachedVideosPrefix);
    mockFetch.mockClear();

    // 2. When search is active on Home, open() must NOT treat cachedVideos as complete catalog
    mockCachedVideosSearch.value = 'Local';
    mockCachedVideosHasMore.value = false;
    palette.open();
    await vi.runAllTimersAsync();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    palette.close();

    // Clear cache before next sub-case
    cache.invalidate(CATALOG_KEYS.cachedVideosPrefix);
    mockFetch.mockClear();

    // 3. When hasMore === true on Home, first open() fetches once and repeated open() within 30s reuses cache
    mockCachedVideosSearch.value = '';
    mockCachedVideosHasMore.value = true;

    palette.open();
    await vi.runAllTimersAsync();
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const paletteCacheKey = buildCachedVideosCacheKey({
      page: 1,
      limit: 100,
      sortBy: 'date',
      order: 'desc',
      search: ''
    });
    expect(cache.hasFresh(paletteCacheKey)).toBe(true);
    const storedEntry =
      cache.peek<CachedVideosCachePayload<CachedVideo>>(paletteCacheKey);
    expect(typeof storedEntry?.hasMore).toBe('boolean');
    expect(storedEntry?.hasMore).toBe(false);

    palette.close();
    palette.open();
    await vi.runAllTimersAsync();
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('never caches rejected fetches in palette and retries cleanly', async () => {
    const mockFetch = vi
      .fn()
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce({
        videos: [
          {
            video_id: 'vid-recovered',
            title: 'Recovered Video',
            duration: 60,
            folder_name: 'f-rec'
          }
        ],
        total: 1
      });
    vi.stubGlobal('$fetch', mockFetch);

    const palette = useCommandPalette();
    await palette.fetchPaletteCachedVideos();
    expect(palette.paletteCachedVideos.value).toEqual([]);
    expect(
      getWorkspaceCatalogCache().hasFresh(
        buildCachedVideosCacheKey({
          page: 1,
          limit: 100,
          sortBy: 'date',
          order: 'desc',
          search: ''
        })
      )
    ).toBe(false);

    await palette.fetchPaletteCachedVideos();
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(palette.paletteCachedVideos.value.map(v => v.video_id)).toEqual([
      'vid-recovered'
    ]);
  });

  it('exposes selectedItemId, itemIndexById map, and selectItemById for O(1) active lookup', () => {
    const palette = useCommandPalette();
    palette.open();

    const items = palette.filteredItems.value;
    expect(items.length).toBeGreaterThan(2);
    expect(palette.selectedItemId.value).toBe(items[0]?.id ?? null);

    items.forEach((item, index) => {
      expect(palette.itemIndexById.value.get(item.id)).toBe(index);
    });

    const targetItem = items[items.length - 1]!;
    palette.selectItemById(targetItem.id);
    expect(palette.selectedIndex.value).toBe(items.length - 1);
    expect(palette.selectedItemId.value).toBe(targetItem.id);

    // Unknown ID is ignored cleanly
    palette.selectItemById('non-existent-id');
    expect(palette.selectedIndex.value).toBe(items.length - 1);
  });

  it('keeps reactive hook/video computeds alive after the first calling component unmounts', async () => {
    vi.resetModules();
    const { useCommandPalette: useIsolatedPalette } =
      await import('~/composables/useCommandPalette');

    let palette!: ReturnType<typeof useIsolatedPalette>;
    const TransientCaller = defineComponent({
      setup() {
        palette = useIsolatedPalette();
        return () => null;
      }
    });

    const wrapper = mount(TransientCaller);
    await nextTick();
    wrapper.unmount();

    mockHooks.value = [
      {
        start: 5,
        end: 25,
        theme: 'Survives Unmount Hook'
      }
    ];
    await nextTick();

    expect(
      palette.filteredItems.value.some(i => i.title === 'Survives Unmount Hook')
    ).toBe(true);
  });

  it('replaces bare nav-editor with Continue Editing only when lastAccessedClip exists and idle', async () => {
    const palette = useCommandPalette();
    palette.open();

    expect(palette.allItems.value.some(i => i.id === 'nav-editor')).toBe(false);
    expect(
      palette.allItems.value.some(i => i.title === 'Continue Editing')
    ).toBe(false);

    mockLastAccessedClip.value = {
      folder: 'f1',
      clip_id: '10_20_clip',
      theme: 'Opening Punchline',
      video_title: 'Podcast Episode 42'
    };
    await nextTick();

    const resumeItem = palette.allItems.value.find(
      i => i.title === 'Continue Editing'
    );
    expect(resumeItem).toBeDefined();
    expect(resumeItem?.category).toBe('navigation');
    expect(resumeItem?.subtitle).toBe('Opening Punchline • Podcast Episode 42');
    expect(resumeItem?.badge).toBe('Clip');
    expect(resumeItem?.actionLabel).toBe('Resume');

    await resumeItem!.handler();
    expect(palette.isOpen.value).toBe(false);
    expect(mockOpenReadyClipInEditor).toHaveBeenCalledWith(
      mockLastAccessedClip.value,
      expect.objectContaining({ push: pushSpy })
    );
    expect(pushSpy).not.toHaveBeenCalledWith('/editor');

    // Graceful fallback when video_title is missing
    mockLastAccessedClip.value = {
      folder: 'f1',
      clip_id: '10_20_clip',
      theme: 'Solo Clip'
    };
    await nextTick();
    expect(
      palette.allItems.value.find(i => i.title === 'Continue Editing')?.subtitle
    ).toBe('Solo Clip');

    // Hidden while a pipeline job is processing
    mockJobStatus.value = 'transcribing';
    await nextTick();
    expect(
      palette.allItems.value.some(i => i.title === 'Continue Editing')
    ).toBe(false);
  });

  it('routes hook-clip items through openHookInEditor instead of bare /editor', async () => {
    const palette = useCommandPalette();
    const matchedHook: Hook = {
      id: 'h-ready',
      start: 10,
      end: 20,
      theme: 'Already Rendered'
    };
    const orphanHook: Hook = {
      id: 'h-orphan',
      start: 30,
      end: 45,
      theme: 'Saved Without Job',
      saved: true
    };
    mockFolderName.value = 'f1';
    mockReadyClips.value = [
      {
        folder_name: 'f1',
        clip_id: '8_20_Already_Rendered',
        theme: 'Already Rendered'
      } as ReadyClip
    ];
    mockHooks.value = [matchedHook];
    mockSavedHooks.value = [orphanHook];
    await nextTick();

    // 1. Matching Ready Clip opens via openReadyClipInEditor
    palette.open();
    const readyItem = palette.allItems.value.find(
      i => i.id === 'hook-clip-h-ready'
    );
    expect(readyItem).toBeDefined();
    await readyItem!.handler();
    expect(palette.isOpen.value).toBe(false);
    expect(mockOpenReadyClipInEditor).toHaveBeenCalledWith(
      mockReadyClips.value[0],
      expect.objectContaining({ push: pushSpy })
    );
    expect(mockExtractClip).not.toHaveBeenCalled();
    expect(pushSpy).not.toHaveBeenCalledWith('/editor');

    // 2. Unrendered hook with no active jobId warns via toast and stays put
    vi.clearAllMocks();
    palette.open();
    const orphanItem = palette.allItems.value.find(
      i => i.id === 'hook-clip-h-orphan'
    );
    await orphanItem!.handler();
    expect(palette.isOpen.value).toBe(false);
    expect(mockShowToast).toHaveBeenCalledWith(
      'Video session is no longer active. Please reload the video.',
      'error'
    );
    expect(pushSpy).not.toHaveBeenCalled();

    // 3. Unrendered saved hook with active jobId extracts and navigates with query params
    vi.clearAllMocks();
    mockJobId.value = 'job-777';
    mockJobStatus.value = 'ready';
    palette.open();
    const savedItem = palette.allItems.value.find(
      i => i.id === 'hook-clip-h-orphan'
    );
    await savedItem!.handler();
    expect(mockExtractClip).toHaveBeenCalledWith(orphanHook);
    expect(pushSpy).toHaveBeenCalledWith({
      path: '/editor',
      query: {
        job_id: 'job-777',
        folder: 'f1',
        hook_index: 0,
        tab: 'saved'
      }
    });
  });

  it('shows an info toast when selecting a hook-clip item while a job is processing', async () => {
    const palette = useCommandPalette();
    const hook: Hook = {
      id: 'h-busy',
      start: 10,
      end: 20,
      theme: 'Busy Hook'
    };
    mockJobStatus.value = 'cutting';
    mockHooks.value = [hook];
    await nextTick();

    palette.open();
    const busyItem = palette.allItems.value.find(
      i => i.id === 'hook-clip-h-busy'
    );
    expect(busyItem).toBeDefined();
    await busyItem!.handler();

    expect(palette.isOpen.value).toBe(false);
    expect(mockShowToast).toHaveBeenCalledWith(
      'A job is still processing. Wait for it to finish before opening a clip.',
      'info'
    );
    expect(mockExtractClip).not.toHaveBeenCalled();
    expect(mockOpenReadyClipInEditor).not.toHaveBeenCalled();
    expect(pushSpy).not.toHaveBeenCalled();
  });

  it('exposes gaming presets and switches contentMode when applying a gaming preset', () => {
    const palette = useCommandPalette();
    palette.open();

    const gamingItem = palette.allItems.value.find(
      i => i.id === 'prompt-preset-gaming_clutch'
    );
    expect(gamingItem).toBeDefined();
    expect(gamingItem?.badge).toBe('Gaming Preset');
    expect(gamingItem?.keywords).toContain('gaming');

    gamingItem!.handler();
    expect(mockExtractionMode.value).toBe('preset');
    expect(mockSelectedPresetId.value).toBe('gaming_clutch');
    expect(pushSpy).toHaveBeenCalledWith('/');
  });

  it('switches cached Whisper model inline without navigating and routes uncached models to Settings', async () => {
    const putBodies: unknown[] = [];
    vi.stubGlobal(
      '$fetch',
      vi.fn(
        async (url: string, options?: { method?: string; body?: unknown }) => {
          if (url.includes('/api/whisper/models')) {
            return {
              models: {
                medium: {
                  model_id: 'medium',
                  repo_id: 'Systran/faster-whisper-medium',
                  downloaded: true,
                  size_bytes: 1_530_000_000,
                  estimated_size_bytes: 1_530_000_000
                },
                'large-v3': {
                  model_id: 'large-v3',
                  repo_id: 'Systran/faster-whisper-large-v3',
                  downloaded: false,
                  size_bytes: 0,
                  estimated_size_bytes: 3_090_000_000
                }
              },
              active_download: {
                status: 'idle',
                model_id: null,
                downloaded_bytes: 0,
                total_bytes: 0,
                percent: 0,
                current_file: null,
                error: null
              }
            };
          }
          if (
            url.includes('/api/system-settings') &&
            options?.method === 'PUT'
          ) {
            putBodies.push(options.body);
            return { status: 'ok' };
          }
          return {};
        }
      )
    );

    const palette = useCommandPalette();
    palette.open();

    const medItem = palette.allItems.value.find(
      i => i.id === 'switch-transcription-whisper-medium'
    );
    expect(medItem).toBeDefined();
    await medItem!.handler();

    expect(putBodies).toEqual([
      { TRANSCRIPTION_ENGINE: 'faster-whisper', WHISPER_MODEL: 'medium' }
    ]);
    expect(mockTranscriptionEngine.value).toBe('faster-whisper');
    expect(mockWhisperModel.value).toBe('medium');
    expect(mockTranscriptionEngineSyncVersion.value).toBe(1);
    expect(mockWhisperModelSyncVersion.value).toBe(1);
    expect(localStorage.getItem('yonru_model')).toBe('medium');
    expect(pushSpy).not.toHaveBeenCalled();

    const largeItem = palette.allItems.value.find(
      i => i.id === 'switch-transcription-whisper-large-v3'
    );
    expect(largeItem).toBeDefined();
    await largeItem!.handler();

    expect(pushSpy).toHaveBeenCalledWith({
      path: '/settings',
      query: { tab: 'whisper', downloadModel: 'large-v3' }
    });
  });
});
