// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import CachedVideoLibrary from '../../app/components/home/CachedVideoLibrary.vue';
import { ref } from 'vue';
import type { CachedVideo } from '../../app/types/clipper';

const mockState = {
  cachedVideosSearch: ref(''),
  cachedVideosSortBy: ref('date'),
  cachedVideosSortOrder: ref('desc'),
  cachedVideosHasMore: ref(false),
  isCachedMoreLoading: ref(false),
  cachedVideosFetchError: ref(false),
  cachedVideosPage: ref(1),
  hooks: ref([]),
  folderName: ref(''),
  openingCachedVideoId: ref<string | null>(null),
  fetchCached: vi.fn(),
  setCachedVideosSort: vi.fn((val: string) => {
    const [by, order] = val.split(':');
    if (by && order) {
      mockState.cachedVideosSortBy.value = by;
      mockState.cachedVideosSortOrder.value = order;
      return true;
    }
    return false;
  })
};

vi.mock('../../app/composables/useWorkspaceShell', () => ({
  useWorkspaceShell: () => mockState
}));

describe('CachedVideoLibrary Component', () => {
  const sampleVideos: CachedVideo[] = [
    {
      video_id: 'vid-12345678',
      title: 'Mastering Antigravity AI Agents',
      duration: 300,
      folder_name: 'Mastering_Antigravity_AI_Agents_vid-12345678',
      channel: 'Deepmind Creator',
      added_at: Math.floor(Date.now() / 1000) - 7200, // 2 hours ago
      mtime: 1725400000.0,
      thumbnail_url: '/thumbs/vid-12345678.jpg'
    },
    {
      video_id: 'vid-87654321',
      title: 'Legacy Video Without Channel',
      duration: 150,
      folder_name: 'Legacy_Video_vid-87654321',
      // No channel or added_at provided
      mtime: 1725000000.0
    }
  ];

  beforeEach(() => {
    mockState.cachedVideosSearch.value = '';
    mockState.cachedVideosSortBy.value = 'date';
    mockState.cachedVideosSortOrder.value = 'desc';
    mockState.cachedVideosHasMore.value = false;
    mockState.isCachedMoreLoading.value = false;
    mockState.cachedVideosFetchError.value = false;
    mockState.cachedVideosPage.value = 1;
    mockState.hooks.value = [];
    mockState.openingCachedVideoId.value = null;
    mockState.fetchCached.mockClear();
    mockState.setCachedVideosSort.mockClear();
  });

  it('renders channel name, fallback, and relative added date in grid view', () => {
    const wrapper = mount(CachedVideoLibrary, {
      props: {
        cachedVideos: sampleVideos,
        isCachedLoading: false,
        isProcessing: false
      },
      global: {
        stubs: {
          Icon: true
        }
      }
    });

    const text = wrapper.text();
    // 1. Channel names
    expect(text).toContain('Deepmind Creator');
    expect(text).toContain('Unknown Channel');

    // 2. Titles (raw video IDs are no longer shown on cards)
    expect(text).toContain('Mastering Antigravity AI Agents');
    expect(text).toContain('Legacy Video Without Channel');
    expect(text).not.toContain('ID: vid-12345678');
    expect(text).not.toContain('ID: vid-87654321');

    // 3. Relative time and calendar icon
    expect(text).toContain('2h ago');
    expect(wrapper.html()).toContain('ri:calendar-line');

    // 4. Hover tooltips on added date
    const dateElements = wrapper.findAll('[title*="Added on"]');
    expect(dateElements.length).toBeGreaterThanOrEqual(2);
  });

  it('renders channel and relative date correctly in list view without video ID', async () => {
    const wrapper = mount(CachedVideoLibrary, {
      props: {
        cachedVideos: sampleVideos,
        isCachedLoading: false,
        isProcessing: false
      },
      global: {
        stubs: {
          Icon: true
        }
      }
    });

    // Switch to list view
    const listButton = wrapper
      .findAll('button')
      .find(b => b.html().includes('ri:list-check'));
    if (listButton) {
      await listButton.trigger('click');
    } else {
      (wrapper.vm as any).viewMode = 'list';
      await wrapper.vm.$nextTick();
    }

    const text = wrapper.text();
    expect(text).toContain('Deepmind Creator');
    expect(text).toContain('Unknown Channel');
    expect(text).toContain('2h ago');
    expect(text).not.toContain('ID: vid-12345678');
    expect(wrapper.html()).toContain('ri:calendar-line');
  });

  it('retries failed pagination via fetchCached(false, { force: true }) without incrementing page', async () => {
    mockState.cachedVideosHasMore.value = true;
    mockState.cachedVideosFetchError.value = true;
    mockState.cachedVideosPage.value = 2;

    const wrapper = mount(CachedVideoLibrary, {
      props: {
        cachedVideos: sampleVideos,
        isCachedLoading: false,
        isProcessing: false
      },
      global: {
        stubs: {
          Icon: true
        }
      }
    });

    const retryBtn = wrapper
      .findAll('button')
      .find(b => b.text().trim() === 'RETRY');
    expect(retryBtn).toBeDefined();

    await retryBtn!.trigger('click');

    expect(mockState.cachedVideosPage.value).toBe(2);
    expect(mockState.fetchCached).toHaveBeenCalledTimes(1);
    expect(mockState.fetchCached).toHaveBeenCalledWith(false, { force: true });
  });

  it('resolves relative and absolute thumbnail URLs cleanly and tailors Delete modal copy to has_local_video', async () => {
    const wrapper = mount(CachedVideoLibrary, {
      props: {
        cachedVideos: [
          {
            video_id: 'stream-vid-1',
            title: 'Stream Backed Video',
            duration: 180,
            folder_name: 'stream_folder',
            thumbnail_url: 'https://i.ytimg.com/vi/stream-vid-1/hqdefault.jpg',
            has_local_video: false
          },
          {
            video_id: 'local-vid-2',
            title: 'Local Source Video',
            duration: 200,
            folder_name: 'local_folder',
            thumbnail_url: '/assets/sources/local_folder/thumb.jpg',
            has_local_video: true
          }
        ],
        isCachedLoading: false,
        isProcessing: false
      },
      global: { stubs: { Icon: true } }
    });

    const imgs = wrapper.findAll('img');
    expect(imgs[0]?.attributes('src')).toBe(
      'https://i.ytimg.com/vi/stream-vid-1/hqdefault.jpg'
    );
    expect(imgs[1]?.attributes('src')).toContain(
      '/assets/sources/local_folder/thumb.jpg'
    );

    const deleteButtons = wrapper.findAll('button[title="Delete"]');
    expect(deleteButtons.length).toBeGreaterThanOrEqual(2);

    await deleteButtons[0]!.trigger('click');
    await wrapper.vm.$nextTick();
    expect(wrapper.text()).toContain(
      'Cached metadata, storyboard hook previews'
    );
    expect(wrapper.text()).not.toContain('Raw high-resolution');

    await deleteButtons[1]!.trigger('click');
    await wrapper.vm.$nextTick();
    expect(wrapper.text()).toContain('Local video file');
  });

  it('uses centered Load Hooks and Reanalyze Hooks copy across grid, list, and duplicate modal', async () => {
    const wrapper = mount(CachedVideoLibrary, {
      props: {
        cachedVideos: sampleVideos,
        isCachedLoading: false,
        isProcessing: false
      },
      global: { stubs: { Icon: true } }
    });

    const gridLoadBtn = wrapper
      .findAll('button')
      .find(b => b.text().trim() === 'Load Hooks');
    const gridReanalyzeBtn = wrapper
      .findAll('button')
      .find(b => b.text().trim() === 'Reanalyze Hooks');
    expect(gridLoadBtn?.classes()).toContain('justify-center');
    expect(gridLoadBtn?.classes()).toContain('text-center');
    expect(gridReanalyzeBtn?.classes()).toContain('justify-center');
    expect(gridReanalyzeBtn?.classes()).toContain('text-center');
    expect(wrapper.text()).not.toContain('Load Cache Hooks');
    expect(wrapper.text()).not.toContain('Open Hooks');

    const listButton = wrapper
      .findAll('button')
      .find(b => b.html().includes('ri:list-check'));
    expect(listButton).toBeDefined();
    await listButton!.trigger('click');
    await wrapper.vm.$nextTick();
    const listLoadBtn = wrapper
      .findAll('button')
      .find(b => b.text().trim() === 'Load Hooks');
    const listReanalyzeBtn = wrapper
      .findAll('button')
      .find(b => b.text().trim() === 'Reanalyze Hooks');
    expect(listLoadBtn?.classes()).toContain('justify-center');
    expect(listLoadBtn?.classes()).toContain('text-center');
    expect(listReanalyzeBtn?.classes()).toContain('justify-center');
    expect(listReanalyzeBtn?.classes()).toContain('text-center');
    expect(wrapper.text()).not.toContain('Load Cache Hooks');
    expect(wrapper.text()).not.toContain('Open Hooks');

    (
      wrapper.vm as unknown as {
        openDuplicateModal: (videoId: string) => void;
      }
    ).openDuplicateModal('vid-12345678');
    await wrapper.vm.$nextTick();
    expect(wrapper.text()).toContain('Load Hooks');
    expect(wrapper.text()).not.toContain('Load Existing Hooks');
    expect(wrapper.text()).not.toContain('Open Hooks');
  });

  it('keeps duplicate modal open with delayed spinner until opening finishes', async () => {
    vi.useFakeTimers();
    try {
      const wrapper = mount(CachedVideoLibrary, {
        props: {
          cachedVideos: sampleVideos,
          isCachedLoading: false,
          isProcessing: false
        },
        global: {
          stubs: { Icon: true }
        }
      });

      (
        wrapper.vm as unknown as {
          openDuplicateModal: (videoId: string) => void;
        }
      ).openDuplicateModal('vid-unpaginated');
      await wrapper.vm.$nextTick();

      const modalBtn = () =>
        wrapper
          .findAll('button')
          .filter(b => b.text().trim() === 'Load Hooks')
          .at(-1);

      await modalBtn()!.trigger('click');
      expect(wrapper.emitted('analyze-cached')).toEqual([
        ['vid-unpaginated', false]
      ]);
      expect(wrapper.text()).toContain('Video Already In Library');

      mockState.openingCachedVideoId.value = 'vid-unpaginated';
      await vi.advanceTimersByTimeAsync(150);
      await wrapper.vm.$nextTick();
      expect(modalBtn()?.attributes('aria-busy')).toBe('true');
      expect(modalBtn()?.html()).toContain('loader-4-line');
      expect(modalBtn()?.html()).toContain('animate-spin');

      mockState.openingCachedVideoId.value = null;
      await wrapper.vm.$nextTick();
      expect(wrapper.text()).not.toContain('Video Already In Library');
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows inline spinner only after 150ms and guards double-clicks while opening', async () => {
    vi.useFakeTimers();
    try {
      const wrapper = mount(CachedVideoLibrary, {
        props: {
          cachedVideos: sampleVideos,
          isCachedLoading: false,
          isProcessing: false
        },
        global: {
          stubs: { Icon: true }
        }
      });

      const firstOpenBtn = () =>
        wrapper.findAll('button').find(b => b.text().trim() === 'Load Hooks');

      expect(firstOpenBtn()?.attributes('aria-busy')).toBe('false');
      expect(firstOpenBtn()?.attributes('disabled')).toBeUndefined();

      mockState.openingCachedVideoId.value = 'vid-12345678';
      await wrapper.vm.$nextTick();

      // Immediately disabled, no spinner yet before 150ms
      expect(firstOpenBtn()?.attributes('disabled')).toBeDefined();
      expect(firstOpenBtn()?.attributes('aria-busy')).toBe('false');

      await firstOpenBtn()!.trigger('click');
      expect(wrapper.emitted('analyze-cached')).toBeUndefined();

      await vi.advanceTimersByTimeAsync(150);
      await wrapper.vm.$nextTick();
      expect(firstOpenBtn()?.attributes('aria-busy')).toBe('true');

      mockState.openingCachedVideoId.value = null;
      await wrapper.vm.$nextTick();
      expect(firstOpenBtn()?.attributes('aria-busy')).toBe('false');
      expect(firstOpenBtn()?.attributes('disabled')).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('disables Reanalyze Hooks buttons across grid, list, and duplicate modal while opening', async () => {
    const wrapper = mount(CachedVideoLibrary, {
      props: {
        cachedVideos: sampleVideos,
        isCachedLoading: false,
        isProcessing: false
      },
      global: {
        stubs: { Icon: true }
      }
    });

    mockState.openingCachedVideoId.value = 'vid-12345678';
    await wrapper.vm.$nextTick();

    const gridReanalyze = wrapper
      .findAll('button')
      .find(b => b.text().trim() === 'Reanalyze Hooks');
    expect(gridReanalyze?.attributes('disabled')).toBeDefined();

    // Switch to list view
    const listToggle = wrapper
      .findAll('button')
      .find(b => b.attributes('title') === 'List View');
    if (listToggle) {
      await listToggle.trigger('click');
      await wrapper.vm.$nextTick();
      const listReanalyze = wrapper
        .findAll('button')
        .find(b => b.text().trim() === 'Reanalyze Hooks');
      expect(listReanalyze?.attributes('disabled')).toBeDefined();
    }

    // Open duplicate modal and check Reanalyze Hooks Only
    (
      wrapper.vm as { openDuplicateModal?: (id: string) => void }
    ).openDuplicateModal?.('vid-12345678');
    await wrapper.vm.$nextTick();
    const dupReanalyze = wrapper
      .findAll('button')
      .find(b => b.text().trim() === 'Reanalyze Hooks Only');
    if (dupReanalyze) {
      expect(dupReanalyze.attributes('disabled')).toBeDefined();
    }
    mockState.openingCachedVideoId.value = null;
  });

  it('lists RECENT ANALYSIS right after OLDEST FIRST, keeps NEWEST FIRST default, and delegates selection', async () => {
    const wrapper = mount(CachedVideoLibrary, {
      props: {
        cachedVideos: sampleVideos,
        isCachedLoading: false,
        isProcessing: false
      },
      global: { stubs: { Icon: true } }
    });

    const sortTrigger = wrapper
      .findAll('button')
      .find(b => b.text().trim() === 'NEWEST FIRST');
    expect(sortTrigger).toBeDefined();

    await sortTrigger!.trigger('click');

    const menuButtons = wrapper
      .findAll('button')
      .filter(b =>
        [
          'NEWEST FIRST',
          'OLDEST FIRST',
          'RECENT ANALYSIS',
          'TITLE A-Z',
          'TITLE Z-A',
          'LONGEST FIRST',
          'SHORTEST FIRST'
        ].includes(b.text().trim())
      );
    // Index 0 is the trigger; menu options follow in order.
    const menuLabels = menuButtons.slice(1).map(b => b.text().trim());
    expect(menuLabels.slice(0, 3)).toEqual([
      'NEWEST FIRST',
      'OLDEST FIRST',
      'RECENT ANALYSIS'
    ]);

    const recentButton = menuButtons
      .slice(1)
      .find(b => b.text().trim() === 'RECENT ANALYSIS');
    expect(recentButton).toBeDefined();
    expect(recentButton!.html()).toContain('codicon:search-sparkle');
    expect(wrapper.html()).not.toContain('ri:magic-line');
    await recentButton!.trigger('click');

    expect(mockState.setCachedVideosSort).toHaveBeenCalledWith('analyzed:desc');
    expect(mockState.fetchCached).toHaveBeenCalledWith(true);
    expect(wrapper.text()).toContain('RECENT ANALYSIS');
    expect(
      wrapper.findAll('button').filter(b => b.text().trim() === 'OLDEST FIRST')
    ).toHaveLength(0);
  });

  it('shows Added and Last Analyzed timestamps across all sort modes and uses codicon:search-sparkle', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const videos: CachedVideo[] = [
      {
        video_id: 'ana-11111111',
        title: 'Freshly Reanalyzed',
        duration: 180,
        folder_name: 'Freshly_Reanalyzed_ana-11111111',
        channel: 'Creator',
        added_at: nowSec - 86400 * 3, // 3 days ago
        last_analyzed_at: nowSec - 300, // 5m ago
        has_hooks: true
      },
      {
        video_id: 'leg-22222222',
        title: 'Legacy Analyzed',
        duration: 120,
        folder_name: 'Legacy_Analyzed_leg-22222222',
        channel: 'Creator',
        added_at: nowSec - 7200, // 2h ago
        last_analyzed_at: null,
        has_hooks: true
      },
      {
        video_id: 'una-33333333',
        title: 'Unanalyzed Folder',
        duration: 90,
        folder_name: 'Unanalyzed_Folder_una-33333333',
        channel: 'Creator',
        added_at: nowSec - 3600, // 1h ago
        last_analyzed_at: nowSec - 60, // ignored when has_hooks is false
        has_hooks: false
      }
    ];

    const wrapper = mount(CachedVideoLibrary, {
      props: {
        cachedVideos: videos,
        isCachedLoading: false,
        isProcessing: false
      },
      global: { stubs: { Icon: true } }
    });

    // Default sort (date:desc) keeps Added on for all items and shows Analyzed on when valid
    expect(wrapper.findAll('[title*="Added on"]')).toHaveLength(3);
    expect(wrapper.findAll('[title*="Analyzed on"]')).toHaveLength(1);
    expect(wrapper.text()).toContain('3d ago');
    expect(wrapper.text()).toContain('5m ago');
    expect(wrapper.text()).toContain('2h ago');
    expect(wrapper.text()).toContain('1h ago');
    expect(wrapper.text()).not.toContain('ID: ');
    expect(wrapper.html()).toContain('codicon:search-sparkle');
    expect(wrapper.html()).not.toContain('ri:magic-line');

    // Switch to RECENT ANALYSIS in grid view: same dual-timestamp display
    mockState.cachedVideosSortBy.value = 'analyzed';
    mockState.cachedVideosSortOrder.value = 'desc';
    await wrapper.vm.$nextTick();

    expect(wrapper.findAll('[title*="Added on"]')).toHaveLength(3);
    expect(wrapper.findAll('[title*="Analyzed on"]')).toHaveLength(1);
    expect(wrapper.text()).toContain('3d ago');
    expect(wrapper.text()).toContain('5m ago');
    expect(wrapper.text()).toContain('2h ago');
    expect(wrapper.text()).toContain('1h ago');
    const gridReanalyzeBtn = wrapper
      .findAll('button')
      .find(b => b.text().trim() === 'Reanalyze Hooks');
    expect(gridReanalyzeBtn?.html()).toContain('codicon:search-sparkle');

    // Verify list view matches grid view and keeps Reanalyze Hooks icon consistent
    const listToggle = wrapper
      .findAll('button')
      .find(b => b.html().includes('ri:list-check'));
    expect(listToggle).toBeDefined();
    await listToggle!.trigger('click');
    await wrapper.vm.$nextTick();

    expect(wrapper.findAll('[title*="Added on"]')).toHaveLength(3);
    expect(wrapper.findAll('[title*="Analyzed on"]')).toHaveLength(1);
    expect(wrapper.text()).toContain('3d ago');
    expect(wrapper.text()).toContain('5m ago');
    expect(wrapper.text()).toContain('2h ago');
    expect(wrapper.text()).toContain('1h ago');
    expect(wrapper.text()).not.toContain('ID: ');
    expect(wrapper.html()).not.toContain('ri:magic-line');
    const listReanalyzeBtn = wrapper
      .findAll('button')
      .find(b => b.text().trim() === 'Reanalyze Hooks');
    expect(listReanalyzeBtn?.html()).toContain('codicon:search-sparkle');

    // Duplicate modal also uses codicon:search-sparkle
    (wrapper.vm as any).openDuplicateModal('ana-11111111');
    await wrapper.vm.$nextTick();
    const dupReanalyzeBtn = wrapper
      .findAll('button')
      .find(b => b.text().trim() === 'Reanalyze Hooks Only');
    expect(dupReanalyzeBtn?.html()).toContain('codicon:search-sparkle');
    expect(wrapper.html()).not.toContain('ri:magic-line');
  });
});
