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
  fetchCached: vi.fn()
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
    mockState.fetchCached.mockClear();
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

    // 2. Titles and IDs
    expect(text).toContain('Mastering Antigravity AI Agents');
    expect(text).toContain('Legacy Video Without Channel');
    expect(text).toContain('ID: vid-12345678');
    expect(text).toContain('ID: vid-87654321');

    // 3. Relative time
    expect(text).toContain('2h ago');

    // 4. Hover tooltips on added date
    const dateElements = wrapper.findAll('[title*="Added on"]');
    expect(dateElements.length).toBeGreaterThanOrEqual(2);
  });

  it('renders channel and relative date correctly in list view', async () => {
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
    expect(text).toContain('ID: vid-12345678');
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
    expect(wrapper.text()).toContain('Cached metadata, storyboard hook previews');
    expect(wrapper.text()).not.toContain('Raw high-resolution');

    await deleteButtons[1]!.trigger('click');
    await wrapper.vm.$nextTick();
    expect(wrapper.text()).toContain('Local video file');
  });
});
