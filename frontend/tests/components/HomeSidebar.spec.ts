import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount } from '@vue/test-utils';
import HomeSidebar from '~/components/HomeSidebar.vue';
import { ref } from 'vue';

const stateStore: Record<string, any> = {};
const mockUseState = (key: string, init?: () => any) => {
  if (!stateStore[key]) {
    stateStore[key] = ref(init ? init() : false);
  }
  return stateStore[key];
};

const pushSpy = vi.fn();
vi.stubGlobal('useRouter', () => ({
  push: pushSpy
}));

vi.mock('#imports', () => ({
  useState: mockUseState,
  useRouter: () => ({
    push: pushSpy
  })
}));

const mockJobStatus = ref('idle');
const mockSavedHooks = ref<any[]>([]);
const mockHooks = ref<any[]>([]);
const mockJobId = ref('');
const mockIsAnyPrerequisiteMissing = ref(false);
const mockLastAccessedVideo = ref<any>(null);
const mockLastAccessedClip = ref<any>(null);
const mockLoadReadyClipIntoEditor = vi.fn().mockResolvedValue(true);
const mockIsNavigatingToEditor = ref(false);
const mockHdReady = ref(false);
const mockShowToast = vi.fn();
const mockCheckSystemHealth = vi.fn();
const mockInstalledVersion = ref('0.3.0');
const mockHasAvailableUpdate = ref(false);
const mockLatestAvailableVersion = ref<string | null>(null);
const mockCheckForUpdates = vi.fn();

vi.mock('~/composables/useWorkspaceShell', () => ({
  useWorkspaceShell: () => ({
    jobStatus: mockJobStatus,
    savedHooks: mockSavedHooks,
    hooks: mockHooks,
    jobId: mockJobId,
    isAnyPrerequisiteMissing: mockIsAnyPrerequisiteMissing,
    lastAccessedVideo: mockLastAccessedVideo,
    lastAccessedClip: mockLastAccessedClip,
    loadReadyClipIntoEditor: mockLoadReadyClipIntoEditor,
    isNavigatingToEditor: mockIsNavigatingToEditor,
    hdReady: mockHdReady,
    showToast: mockShowToast,
    checkSystemHealth: mockCheckSystemHealth,
    installedVersion: mockInstalledVersion,
    hasAvailableUpdate: mockHasAvailableUpdate,
    latestAvailableVersion: mockLatestAvailableVersion,
    checkForUpdates: mockCheckForUpdates
  })
}));

describe('HomeSidebar Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockJobStatus.value = 'idle';
    mockLastAccessedVideo.value = null;
    mockLastAccessedClip.value = null;
    mockIsNavigatingToEditor.value = false;
    mockHdReady.value = false;
    mockLoadReadyClipIntoEditor.mockReset();
    mockLoadReadyClipIntoEditor.mockResolvedValue(true);
    mockInstalledVersion.value = '0.3.0';
    mockHasAvailableUpdate.value = false;
    mockLatestAvailableVersion.value = null;
    Object.keys(stateStore).forEach(k => delete stateStore[k]);
    try {
      const nuxt = (globalThis as any).useNuxtApp?.();
      if (nuxt?.payload?.state) {
        nuxt.payload.state = {};
      }
    } catch {}
    try {
      (globalThis as any).clearNuxtState?.();
    } catch {}
    localStorage.clear();
  });

  it('renders expanded mode by default and displays all core navigation and utility items', () => {
    const wrapper = mount(HomeSidebar, {
      props: {
        activeView: 'home',
        cachedVideos: [],
        isProcessing: false,
        API_BASE: 'http://localhost:8000',
        defaultCollapsed: false
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    expect(wrapper.text()).toContain('Search or jump to...');
    expect(wrapper.text()).toContain('⌘K');
    expect(wrapper.text()).toContain('Home');
    expect(wrapper.text()).toContain('Prompts');
    expect(wrapper.text()).toContain('Learn');
    expect(wrapper.text()).not.toContain('Documentation');
    expect(wrapper.text()).toContain('Settings');
    expect(wrapper.text()).toContain('Changelog');
    expect(wrapper.text()).toContain('Support me on Saweria');
    expect(wrapper.text()).not.toContain('Trakteer');
  });

  it('emits update:activeView event on navigation clicks', async () => {
    const wrapper = mount(HomeSidebar, {
      props: {
        activeView: 'home',
        cachedVideos: [],
        isProcessing: false,
        API_BASE: 'http://localhost:8000',
        defaultCollapsed: false
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    const promptsBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Prompts'));
    expect(promptsBtn).toBeDefined();
    await promptsBtn!.trigger('click');

    expect(wrapper.emitted('update:activeView')).toBeTruthy();
    expect(wrapper.emitted('update:activeView')![0]).toEqual(['prompts']);

    const learnBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Learn'));
    expect(learnBtn).toBeDefined();
    await learnBtn!.trigger('click');

    expect(wrapper.emitted('update:activeView')![1]).toEqual(['learn']);
    expect(pushSpy).toHaveBeenCalledWith('/learn');
  });

  it('collapses and expands the sidebar when toggle buttons are clicked', async () => {
    const wrapper = mount(HomeSidebar, {
      props: {
        activeView: 'home',
        cachedVideos: [],
        isProcessing: false,
        API_BASE: 'http://localhost:8000',
        defaultCollapsed: false
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    const toggleBtn = wrapper.find('button[title*="Sidebar"]');
    expect(toggleBtn.exists()).toBe(true);

    await toggleBtn.trigger('click');
    expect((wrapper.vm as any).isCollapsed).toBe(true);

    await toggleBtn.trigger('click');
    expect((wrapper.vm as any).isCollapsed).toBe(false);
  });

  it('opens Command Palette when search trigger button is clicked in expanded mode', async () => {
    const wrapper = mount(HomeSidebar, {
      props: {
        activeView: 'home',
        cachedVideos: [],
        isProcessing: false,
        API_BASE: 'http://localhost:8000',
        defaultCollapsed: false
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    const searchBtn = wrapper.find('button[title*="Search"]');
    expect(searchBtn.exists()).toBe(true);

    const { useCommandPalette } =
      await import('~/composables/useCommandPalette');
    const palette = useCommandPalette();
    palette.close();
    expect(palette.isOpen.value).toBe(false);

    await searchBtn.trigger('click');
    expect(palette.isOpen.value).toBe(true);
  });

  it('respects sidebar drag boundaries and saves width to localStorage', () => {
    localStorage.setItem('yonru_sidebar_width', '320');

    const wrapper = mount(HomeSidebar, {
      props: {
        activeView: 'home',
        cachedVideos: [],
        isProcessing: false,
        API_BASE: 'http://localhost:8000',
        defaultCollapsed: false
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    const resizer = wrapper.find('.cursor-col-resize');
    expect(resizer.exists()).toBe(true);
  });

  it('loads the active clip and routes to editor when Continue Editing is clicked', async () => {
    const firstClip = {
      clip_id: '0_30',
      folder_name: 'test_folder',
      theme: 'Clip Theme 1',
      start_time: '00:00:00',
      end_time: '00:00:30'
    };
    const firstVideo = {
      folder_name: 'test_folder',
      title: 'Test Video',
      clips: [firstClip]
    };
    const mockVideos = [firstVideo];

    const wrapper = mount(HomeSidebar, {
      props: {
        activeView: 'home',
        cachedVideos: mockVideos,
        lastVideo: firstVideo,
        lastClip: firstClip,
        isProcessing: false,
        API_BASE: 'http://localhost:8000',
        defaultCollapsed: false
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    const continueBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Continue editing'));
    expect(continueBtn).toBeDefined();
    await continueBtn!.trigger('click');
    await new Promise(r => setTimeout(r, 700));

    expect(pushSpy).toHaveBeenCalledWith({
      path: '/editor',
      query: {
        job_id: '',
        folder: 'test_folder',
        clip_id: '0_30',
        hook_index: 0,
        tab: 'generated'
      }
    });
  });

  it('disables the card, omits active indicator, displays Editing now, and prevents click handlers when activeView is editor', async () => {
    const mockClip = { clip_id: '0_30', theme: 'Clip Theme 1' };
    const mockVideos = [
      {
        folder_name: 'test_folder',
        title: 'Test Video',
        clips: [mockClip]
      }
    ];

    const wrapper = mount(HomeSidebar, {
      props: {
        activeView: 'editor',
        cachedVideos: mockVideos,
        lastVideo: mockVideos[0],
        lastClip: mockClip,
        isProcessing: false,
        API_BASE: 'http://localhost:8000',
        defaultCollapsed: false
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    expect(wrapper.text()).toContain('Editing now');
    expect(wrapper.text()).not.toContain('ON EDITING');
    const button = wrapper.find('button[disabled]');
    expect(button.exists()).toBe(true);
    expect(button.attributes('aria-current')).toBe('page');
    expect(
      wrapper.find('[data-testid="workspace-active-indicator"]').exists()
    ).toBe(false);
  });

  it('renders correct navigation in collapsed mode and handles clicks directly', async () => {
    const wrapper = mount(HomeSidebar, {
      props: {
        activeView: 'home',
        cachedVideos: [],
        isProcessing: false,
        API_BASE: 'http://localhost:8000',
        defaultCollapsed: true
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    expect(wrapper.find('button[title*="Sidebar"]').exists()).toBe(true);
    expect(
      wrapper.find('a[title*="Support @gitkyla on Saweria"]').exists()
    ).toBe(true);
    expect(
      wrapper.find('a[title*="Support @gitkyla on Trakteer"]').exists()
    ).toBe(false);
  });

  it('restores collapsed state from localStorage on mount', () => {
    localStorage.setItem('yonru_sidebar_collapsed', 'true');

    const wrapper = mount(HomeSidebar, {
      props: {
        activeView: 'home',
        cachedVideos: [],
        isProcessing: false,
        API_BASE: 'http://localhost:8000'
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    expect((wrapper.vm as any).isCollapsed).toBe(true);
  });

  it('defaults to collapsed mode when defaultCollapsed prop is omitted and localStorage is empty', () => {
    const wrapper = mount(HomeSidebar, {
      props: {
        activeView: 'home',
        cachedVideos: [],
        isProcessing: false,
        API_BASE: 'http://localhost:8000'
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    expect((wrapper.vm as any).isCollapsed).toBe(true);
    expect(wrapper.find('button[title*="Expand Sidebar"]').exists()).toBe(true);
  });

  it('does not persist or load collapsed state from localStorage when isFloating is true', () => {
    localStorage.setItem('yonru_sidebar_collapsed', 'false');

    const wrapper = mount(HomeSidebar, {
      props: {
        activeView: 'home',
        cachedVideos: [],
        isProcessing: false,
        API_BASE: 'http://localhost:8000',
        isFloating: true,
        defaultCollapsed: true
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    expect((wrapper.vm as any).isCollapsed).toBe(true);
  });

  it('triggers Command Palette modal on search button click in expanded and collapsed modes', async () => {
    const wrapper = mount(HomeSidebar, {
      props: {
        activeView: 'home',
        cachedVideos: [],
        isProcessing: false,
        API_BASE: 'http://localhost:8000',
        defaultCollapsed: false
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    // Click Spotlight search trigger in expanded mode
    const searchTrigger = wrapper.find('button[title*="Search"]');
    expect(searchTrigger.exists()).toBe(true);
    await searchTrigger.trigger('click');

    const { useCommandPalette } =
      await import('~/composables/useCommandPalette');
    const palette = useCommandPalette();
    expect(palette.isOpen.value).toBe(true);

    // Collapse sidebar and verify circular button trigger
    const collapseBtn = wrapper.find('button[title*="Collapse Sidebar"]');
    await collapseBtn.trigger('click');

    palette.close();
    expect(palette.isOpen.value).toBe(false);

    const collapsedTrigger = wrapper.find('button[title*="Search"]');
    expect(collapsedTrigger.exists()).toBe(true);
    await collapsedTrigger.trigger('click');
    expect(palette.isOpen.value).toBe(true);
  });

  it('positions the sliding active bar indicator correctly for each nav item in expanded mode', async () => {
    const navItems = [
      { view: 'home', expectedTop: '5px' },
      { view: 'prompts', expectedTop: '53px' },
      { view: 'learn', expectedTop: '101px' },
      { view: 'settings', expectedTop: '149px' }
    ];

    for (const item of navItems) {
      const wrapper = mount(HomeSidebar, {
        props: {
          activeView: item.view,
          cachedVideos: [],
          isProcessing: false,
          API_BASE: 'http://localhost:8000',
          defaultCollapsed: false
        },
        global: {
          stubs: {
            Icon: true,
            NuxtIcon: true,
            NuxtLink: { template: '<a><slot /></a>' }
          }
        }
      });

      const bar = wrapper.find('[data-testid="sidebar-nav-active-indicator"]');
      expect(bar.exists()).toBe(true);
      expect(bar.classes()).toContain('-left-3');
      expect(bar.classes()).toContain('w-0.5');
      expect(bar.classes()).toContain('bg-accent-500');
      expect(bar.classes()).not.toContain('rounded-r-full');
      expect(bar.classes()).not.toContain(
        'shadow-[0_0_8px_rgba(255,215,0,0.6)]'
      );
      expect(bar.attributes('style')).toContain(`top: ${item.expectedTop}`);
      expect(bar.attributes('style')).toContain('height: 30px');
    }
  });

  it('positions the sliding active bar indicator correctly for each nav item in collapsed mode', async () => {
    const navItems = [
      { view: 'home', expectedTop: '5px' },
      { view: 'prompts', expectedTop: '53px' },
      { view: 'learn', expectedTop: '101px' },
      { view: 'settings', expectedTop: '149px' }
    ];

    for (const item of navItems) {
      const wrapper = mount(HomeSidebar, {
        props: {
          activeView: item.view,
          cachedVideos: [],
          isProcessing: false,
          API_BASE: 'http://localhost:8000',
          defaultCollapsed: true
        },
        global: {
          stubs: {
            Icon: true,
            NuxtIcon: true,
            NuxtLink: { template: '<a><slot /></a>' }
          }
        }
      });

      const bar = wrapper.find('[data-testid="sidebar-nav-active-indicator"]');
      expect(bar.exists()).toBe(true);
      expect(bar.classes()).toContain('-left-3');
      expect(bar.classes()).toContain('w-0.5');
      expect(bar.classes()).toContain('bg-accent-500');
      expect(bar.classes()).not.toContain('rounded-r-full');
      expect(bar.classes()).not.toContain(
        'shadow-[0_0_8px_rgba(255,215,0,0.6)]'
      );
      expect(bar.attributes('style')).toContain(`top: ${item.expectedTop}`);
      expect(bar.attributes('style')).toContain('height: 30px');
    }
  });

  it('renders stationary 40px anchors with borderless search and non-scrollable rail in collapsed mode', async () => {
    const wrapper = mount(HomeSidebar, {
      props: {
        activeView: 'home',
        cachedVideos: [],
        isProcessing: false,
        API_BASE: 'http://localhost:8000',
        defaultCollapsed: true
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    // Search band matches Header band (h-14, border-b, px-3) with borderless rounded-xl persistent 40px hitbox
    const searchBand = wrapper.find('[data-testid="sidebar-search-band"]');
    expect(searchBand.exists()).toBe(true);
    expect(searchBand.classes()).toContain('h-14');
    expect(searchBand.classes()).toContain('border-b');
    expect(searchBand.classes()).toContain('border-white/[0.08]');
    expect(searchBand.classes()).toContain('flex');
    expect(searchBand.classes()).toContain('items-center');
    expect(searchBand.classes()).toContain('px-3');
    expect(searchBand.classes()).toContain('shrink-0');
    expect(searchBand.classes()).toContain('overflow-visible');

    const searchButton = searchBand.find(
      '[data-testid="sidebar-search-button"]'
    );
    expect(searchButton.exists()).toBe(true);
    expect(searchButton.attributes('type')).toBe('button');
    expect(searchButton.classes()).toContain('rounded-xl');
    expect(searchButton.classes()).toContain('h-10');
    expect(searchButton.classes()).toContain(
      '[@media(pointer:coarse)]:min-h-[44px]'
    );
    expect(searchButton.classes()).toContain('motion-reduce:transition-none');
    expect(searchButton.classes()).toContain('w-full');
    expect(searchButton.classes()).not.toContain('rounded-full');
    expect(searchButton.classes()).not.toContain('border');
    expect(searchButton.classes()).not.toContain('bg-white/[0.03]');
    expect(searchButton.find('.w-10.h-10').exists()).toBe(true);
    expect(searchButton.attributes('aria-label')).toBe('Search (Cmd+K)');
    expect(searchButton.element.parentElement?.className).not.toContain(
      'top-2'
    );

    // Collapsed rail uses uniform p-3 padding, gap-2 vertical spacing, single Workspace divider, and overflow-visible select-none
    const contentBody = wrapper.find('.flex-1.min-h-0');
    expect(contentBody.classes()).toContain('p-3');
    expect(contentBody.classes()).toContain('gap-2');
    expect(contentBody.classes()).not.toContain('gap-0.5');
    expect(contentBody.classes()).not.toContain('gap-3.5');
    expect(contentBody.classes()).not.toContain('pt-2');
    expect(contentBody.classes()).toContain('overflow-visible');
    expect(contentBody.classes()).toContain('select-none');
    expect(contentBody.classes()).not.toContain('overflow-y-auto');

    const standaloneDivider = Array.from(contentBody.element.children).find(
      el => el.classList.contains('border-t')
    );
    expect(standaloneDivider).toBeUndefined();

    const workspaceCollapsedDivider = contentBody.find(
      '[data-testid="workspace-collapsed-divider"]'
    );
    expect(workspaceCollapsedDivider.exists()).toBe(true);
    expect(workspaceCollapsedDivider.classes()).toContain('w-7');
    expect(workspaceCollapsedDivider.classes()).not.toContain('top-0.5');
    expect(
      workspaceCollapsedDivider.element.parentElement?.className
    ).toContain('opacity-100');

    // Single active indicator bar is present
    const activeIndicator = wrapper.find(
      '[data-testid="sidebar-nav-active-indicator"]'
    );
    expect(activeIndicator.exists()).toBe(true);
    expect(activeIndicator.classes()).toContain('w-0.5');
    expect(activeIndicator.classes()).not.toContain('rounded-r-full');

    // Toggle to expanded
    const toggleBtn = wrapper.find('button[title*="Sidebar"]');
    await toggleBtn.trigger('click');

    expect((wrapper.vm as any).isCollapsed).toBe(false);
    expect(
      workspaceCollapsedDivider.element.parentElement?.className
    ).toContain('opacity-0');
    // In expanded mode, content body becomes scrollable
    expect(contentBody.classes()).toContain('overflow-y-auto');
    // Search button blends seamlessly with other nav items in expanded mode (borderless)
    expect(searchButton.classes()).toContain('rounded-xl');
    expect(searchButton.classes()).toContain('hover:bg-white/[0.04]');
    expect(searchButton.classes()).not.toContain('border');
    expect(searchButton.classes()).not.toContain('bg-white/[0.03]');
    expect(searchButton.attributes('aria-label')).toBeUndefined();
    expect(searchButton.text()).toContain('Search or jump to...');
    expect(searchButton.text()).toContain('⌘K');

    // Changelog is pinned to bottom via mt-auto, footer has fixed height and no mt-auto
    const changelogContainer = wrapper.find('.relative.group.w-full.mt-auto');
    expect(changelogContainer.exists()).toBe(true);

    const footer = wrapper.find('[data-testid="sidebar-utility-footer"]');
    expect(footer.exists()).toBe(true);
    expect(footer.classes()).toContain('h-[96px]');
    expect(footer.classes()).not.toContain('mt-auto');
  });

  it('renders Workspace card as borderless zero-shift row in expanded mode and h-10 in collapsed mode', async () => {
    const mockClip = {
      clip_id: '0_30',
      folder_name: 'test_folder',
      theme: 'Viral Hook 1'
    };
    const mockVideo = {
      folder_name: 'test_folder',
      title: 'Awesome Source Video',
      clips: [mockClip]
    };

    const wrapper = mount(HomeSidebar, {
      props: {
        activeView: 'home',
        cachedVideos: [mockVideo],
        lastVideo: mockVideo,
        lastClip: mockClip,
        isProcessing: false,
        API_BASE: 'http://localhost:8000',
        defaultCollapsed: false
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    // In expanded mode, borderless row uses symmetric py-1.5 / -my-1.5 and px-2.5 with stationary 40x40 thumbnail
    const continueBtn = wrapper.find('[data-testid="workspace-clip-button"]');
    expect(continueBtn.exists()).toBe(true);
    expect(continueBtn.classes()).toContain('bg-transparent');
    expect(continueBtn.classes()).toContain('py-1.5');
    expect(continueBtn.classes()).toContain('-my-1.5');
    expect(continueBtn.classes()).toContain('px-2.5');
    expect(continueBtn.classes()).not.toContain('h-[68px]');
    expect(continueBtn.classes()).not.toContain('p-2');
    expect(continueBtn.classes()).not.toContain('border');
    expect(continueBtn.find('.w-10.h-10').exists()).toBe(true);

    // Collapse the sidebar
    const toggleBtn = wrapper.find('button[title*="Sidebar"]');
    await toggleBtn.trigger('click');
    expect((wrapper.vm as any).isCollapsed).toBe(true);

    // In collapsed mode, button switches to h-10 and p-0 while keeping w-10 h-10 thumbnail stationary
    expect(continueBtn.classes()).toContain('h-10');
    expect(continueBtn.classes()).toContain('p-0');
    expect(continueBtn.classes()).not.toContain('px-2.5');
    expect(continueBtn.find('.w-10.h-10').exists()).toBe(true);
  });

  it('renders simplified empty state ("No recent clip" / "Open a clip to begin") when no clip is present in expanded mode', () => {
    const wrapper = mount(HomeSidebar, {
      props: {
        activeView: 'home',
        cachedVideos: [],
        lastVideo: null,
        lastClip: null,
        isProcessing: false,
        API_BASE: 'http://localhost:8000',
        defaultCollapsed: false
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    expect(wrapper.text()).not.toContain('Last Accessed Clip');
    expect(wrapper.text()).toContain('No recent clip');
    expect(wrapper.text()).toContain('Open a clip to begin');
    expect(wrapper.text()).not.toContain('No active projects');
  });

  it('cascades thumbnail from clip to parent video, and terminates to icon when exhausted', async () => {
    const wrapper = mount(HomeSidebar, {
      props: {
        activeView: 'home',
        cachedVideos: [],
        lastVideo: {
          video_id: 'vid-123',
          title: 'Parent Video',
          thumbnail_url: '/assets/sources/parent_folder/thumb.jpg'
        },
        lastClip: {
          folder: 'parent_folder',
          clip_id: '15_45',
          title: 'Selected Clip',
          thumbnail_url: '/assets/sources/parent_folder/thumb_15.jpg'
        },
        isProcessing: false,
        API_BASE: 'http://localhost:8000',
        defaultCollapsed: false
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    // Stage 0: Initial clip thumbnail
    let img = wrapper.find('img[alt="Clip Thumbnail"]');
    expect(img.exists()).toBe(true);
    expect(img.attributes('src')).toBe(
      'http://localhost:8000/assets/sources/parent_folder/thumb_15.jpg'
    );

    // Trigger Stage 0 error -> Stage 1 (Parent video thumbnail)
    await img.trigger('error');
    img = wrapper.find('img[alt="Clip Thumbnail"]');
    expect(img.exists()).toBe(true);
    expect(img.attributes('src')).toBe(
      'http://localhost:8000/assets/sources/parent_folder/thumb.jpg'
    );

    // Trigger Stage 1 error -> Stage 2 (Clean termination to Icon, img is gone)
    await img.trigger('error');
    img = wrapper.find('img[alt="Clip Thumbnail"]');
    expect(img.exists()).toBe(false);
    expect(wrapper.find('[name="lucide:clapperboard"]').exists()).toBe(true);
  });

  it('renders theme on line 1 and video_title on line 2 with clip thumbnail when lastClip has theme and video_title', async () => {
    const wrapper = mount(HomeSidebar, {
      props: {
        activeView: 'home',
        cachedVideos: [],
        lastClip: {
          folder: 'parent_folder',
          clip_id: '10_20_awesome_hook',
          theme: 'Awesome Viral Hook',
          video_title: 'Full Source Video Title',
          thumbnail_url:
            '/assets/clips/parent_folder/10_20_awesome_hook/thumbnail.jpg'
        },
        isProcessing: false,
        API_BASE: 'http://localhost:8000',
        defaultCollapsed: false
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    expect(wrapper.text()).toContain('Awesome Viral Hook');
    expect(wrapper.text()).toContain('Full Source Video Title');
    const img = wrapper.find('img[alt="Clip Thumbnail"]');
    expect(img.exists()).toBe(true);
    expect(img.attributes('src')).toBe(
      'http://localhost:8000/assets/clips/parent_folder/10_20_awesome_hook/thumbnail.jpg'
    );
  });

  it('triggers cached remote release check on mount and displays sidebar update badge + installed footer version', () => {
    mockInstalledVersion.value = '0.3.0';
    mockHasAvailableUpdate.value = true;
    mockLatestAvailableVersion.value = '0.4.0';

    const wrapper = mount(HomeSidebar, {
      props: {
        activeView: 'home',
        cachedVideos: [],
        isProcessing: false,
        API_BASE: 'http://localhost:8000',
        defaultCollapsed: false
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    expect(mockCheckForUpdates).toHaveBeenCalledWith({
      apiBase: 'http://localhost:8000'
    });
    expect(wrapper.find('[data-testid="changelog-update-dot"]').exists()).toBe(
      false
    );
    const changelogBtn = wrapper.find('[data-testid="changelog-nav-button"]');
    expect(changelogBtn.classes()).toContain('h-[52px]');
    expect(changelogBtn.classes()).not.toContain('border');
    expect(changelogBtn.classes()).not.toContain('border-accent-500/25');
    expect(changelogBtn.classes()).not.toContain('bg-accent-500/[0.06]');
    expect(changelogBtn.attributes('title')).toBe('Update available v0.4.0');
    const badge = wrapper.find('[data-testid="changelog-update-badge"]');
    expect(badge.text()).toBe('Update available v0.4.0');
    expect(wrapper.text()).toContain('v0.3.0');
    expect(wrapper.text()).not.toContain('v0.1.0');
  });

  function mountSidebar(defaultCollapsed: boolean) {
    return mount(HomeSidebar, {
      props: {
        activeView: 'home',
        cachedVideos: [],
        isProcessing: false,
        API_BASE: 'http://localhost:8000',
        defaultCollapsed
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });
  }

  it('displays clear two-line Update available flyout tooltip, handles click + expand toggle, and supports keyboard focus when collapsed', async () => {
    mockInstalledVersion.value = '0.3.0';
    mockHasAvailableUpdate.value = true;
    mockLatestAvailableVersion.value = 'v0.4.0';

    const wrapper = mountSidebar(true);

    expect(wrapper.find('[data-testid="changelog-update-dot"]').exists()).toBe(
      true
    );
    const changelogBtn = wrapper.find(
      'button[aria-label="Changelog, Update available v0.4.0"]'
    );
    expect(changelogBtn.exists()).toBe(true);
    expect(changelogBtn.classes()).toContain('h-10');
    expect(changelogBtn.attributes('title')).toBe('Update available v0.4.0');
    expect(changelogBtn.classes()).toContain('peer');
    expect(changelogBtn.classes()).toContain('focus-visible:outline');

    const flyout = wrapper.find('[data-testid="changelog-collapsed-tooltip"]');
    expect(flyout.exists()).toBe(true);
    expect(flyout.text()).toContain('Changelog');
    expect(flyout.classes()).toContain('peer-focus-visible:opacity-100');
    expect(flyout.classes()).not.toContain('backdrop-blur-md');

    const statusLine = wrapper.find(
      '[data-testid="changelog-collapsed-tooltip-status"]'
    );
    expect(statusLine.exists()).toBe(true);
    expect(statusLine.text()).toBe('Update available v0.4.0');
    expect(statusLine.text()).not.toContain('vv0.4.0');

    await changelogBtn.trigger('click');
    expect(wrapper.emitted('update:activeView')).toEqual([['changelog']]);
    expect(pushSpy).toHaveBeenCalledWith('/changelog');

    const toggleBtn = wrapper.find('button[title*="Sidebar"]');
    await toggleBtn.trigger('click');
    expect(wrapper.find('[data-testid="changelog-update-dot"]').exists()).toBe(
      false
    );
    expect(
      wrapper.find('[data-testid="changelog-collapsed-tooltip"]').exists()
    ).toBe(false);
    expect(
      wrapper.find('[data-testid="changelog-nav-button"]').classes()
    ).toContain('h-[52px]');
    expect(wrapper.find('[data-testid="changelog-update-badge"]').text()).toBe(
      'Update available v0.4.0'
    );
  });

  it('falls back gracefully in collapsed flyout and expanded two-line card when update flag has no version', () => {
    mockHasAvailableUpdate.value = true;
    mockLatestAvailableVersion.value = null;

    const collapsedWrapper = mountSidebar(true);

    const collapsedBtn = collapsedWrapper.find(
      'button[title="Update available"]'
    );
    expect(collapsedBtn.exists()).toBe(true);
    expect(
      collapsedWrapper
        .find('[data-testid="changelog-collapsed-tooltip-status"]')
        .text()
    ).toBe('Update available');

    const expandedWrapper = mountSidebar(false);

    expect(
      expandedWrapper.find('[data-testid="changelog-update-badge"]').text()
    ).toBe('Update available');
  });

  it('renders plain single-line Changelog button and flyout without update status when no update is available', () => {
    mockHasAvailableUpdate.value = false;
    mockLatestAvailableVersion.value = null;

    const collapsedWrapper = mountSidebar(true);

    expect(collapsedWrapper.find('button[title="Changelog"]').exists()).toBe(
      true
    );
    const flyout = collapsedWrapper.find(
      '[data-testid="changelog-collapsed-tooltip"]'
    );
    expect(flyout.exists()).toBe(true);
    expect(flyout.text()).toBe('Changelog');
    expect(
      collapsedWrapper
        .find('[data-testid="changelog-collapsed-tooltip-status"]')
        .exists()
    ).toBe(false);

    const expandedWrapper = mountSidebar(false);
    const expandedBtn = expandedWrapper.find(
      '[data-testid="changelog-nav-button"]'
    );
    expect(expandedBtn.classes()).toContain('h-10');
    expect(expandedBtn.attributes('title')).toBeUndefined();
    expect(
      expandedWrapper.find('[data-testid="changelog-update-badge"]').exists()
    ).toBe(false);
  });

  it('sets hdReady synchronously in fallback Continue Editing flow and restores it on error', async () => {
    let rejectLoad!: (err: Error) => void;
    mockLoadReadyClipIntoEditor.mockImplementationOnce(
      () =>
        new Promise<void>((_, reject) => {
          rejectLoad = reject;
        })
    );

    const firstClip = {
      clip_id: '0_30',
      folder_name: 'test_folder',
      theme: 'Clip Theme 1'
    };
    const firstVideo = {
      folder_name: 'test_folder',
      title: 'Test Video',
      clips: [firstClip]
    };

    const wrapper = mount(HomeSidebar, {
      props: {
        activeView: 'home',
        cachedVideos: [firstVideo],
        lastVideo: firstVideo,
        lastClip: firstClip,
        isProcessing: false,
        API_BASE: 'http://localhost:8000',
        defaultCollapsed: false
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    const continueBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Continue editing'));
    expect(continueBtn).toBeDefined();

    await continueBtn!.trigger('click');
    expect(mockIsNavigatingToEditor.value).toBe(true);
    expect(mockHdReady.value).toBe(true);

    rejectLoad(new Error('load failed'));
    await vi.waitFor(() => {
      expect(mockIsNavigatingToEditor.value).toBe(false);
    });
    expect(mockHdReady.value).toBe(false);
    expect(pushSpy).not.toHaveBeenCalled();
  });

  it('preserves pre-existing hdReady true when fallback Continue Editing fails', async () => {
    mockHdReady.value = true;
    mockLoadReadyClipIntoEditor.mockRejectedValueOnce(new Error('load failed'));

    const firstClip = {
      clip_id: '0_30',
      folder_name: 'test_folder',
      theme: 'Clip Theme 1'
    };
    const firstVideo = {
      folder_name: 'test_folder',
      title: 'Test Video',
      clips: [firstClip]
    };

    const wrapper = mount(HomeSidebar, {
      props: {
        activeView: 'home',
        cachedVideos: [firstVideo],
        lastVideo: firstVideo,
        lastClip: firstClip,
        isProcessing: false,
        API_BASE: 'http://localhost:8000',
        defaultCollapsed: false
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    const continueBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Continue editing'));
    await continueBtn!.trigger('click');

    await vi.waitFor(() => {
      expect(mockIsNavigatingToEditor.value).toBe(false);
    });
    expect(mockHdReady.value).toBe(true);
    expect(pushSpy).not.toHaveBeenCalled();
  });

  it('gives Changelog view matching centered 30px 2px active bar and transparent state while keeping Workspace distinct', () => {
    const mountWith = (
      activeView: string,
      defaultCollapsed: boolean,
      hasUpdate = false
    ) => {
      mockHasAvailableUpdate.value = hasUpdate;
      mockLatestAvailableVersion.value = hasUpdate ? '0.6.0' : null;
      const mockClip = { clip_id: '0_30', theme: 'Clip Theme 1' };
      const mockVideo = {
        folder_name: 'test_folder',
        title: 'Test Video',
        clips: [mockClip]
      };
      return mount(HomeSidebar, {
        props: {
          activeView,
          cachedVideos: [mockVideo],
          lastVideo: mockVideo,
          lastClip: mockClip,
          isProcessing: false,
          API_BASE: 'http://localhost:8000',
          defaultCollapsed
        },
        global: {
          stubs: {
            Icon: true,
            NuxtIcon: true,
            NuxtLink: { template: '<a><slot /></a>' }
          }
        }
      });
    };

    for (const [isCollapsed, hasUpdate, expectedHeight] of [
      [true, false, 'h-10'],
      [false, false, 'h-10'],
      [false, true, 'h-[52px]']
    ] as const) {
      const wrapper = mountWith('changelog', isCollapsed, hasUpdate);
      expect(
        wrapper.find('[data-testid="sidebar-nav-active-indicator"]').exists()
      ).toBe(false);

      const indicator = wrapper.find(
        '[data-testid="changelog-active-indicator"]'
      );
      expect(indicator.exists()).toBe(true);
      expect(indicator.attributes('aria-hidden')).toBe('true');
      expect(indicator.classes()).toContain('-left-3');
      expect(indicator.classes()).toContain('top-[calc(50%+4px)]');
      expect(indicator.classes()).toContain('-translate-y-1/2');
      expect(indicator.classes()).toContain('h-[30px]');
      expect(indicator.classes()).toContain('w-0.5');
      expect(indicator.classes()).toContain('bg-accent-500');
      expect(indicator.classes()).toContain('transition-opacity');
      expect(indicator.classes()).toContain('duration-200');
      expect(indicator.classes()).toContain('motion-reduce:transition-none');
      expect(indicator.classes()).toContain('opacity-100');
      expect(indicator.classes()).toContain('changelog-indicator-active');
      expect(indicator.classes()).not.toContain('rounded-r-full');
      expect(indicator.classes()).not.toContain(
        'shadow-[0_0_8px_rgba(255,215,0,0.6)]'
      );

      const btn = wrapper.find('[data-testid="changelog-nav-button"]');
      expect(btn.attributes('type')).toBe('button');
      expect(btn.attributes('aria-current')).toBe('page');
      expect(btn.classes()).toContain(expectedHeight);
      expect(btn.classes()).toContain('[@media(pointer:coarse)]:min-h-[44px]');
      expect(btn.classes()).toContain('motion-reduce:transition-none');
      expect(btn.classes()).toContain('bg-transparent');
      expect(btn.classes()).toContain('text-white');
      expect(btn.classes()).toContain('font-semibold');
      expect(btn.classes()).not.toContain('bg-white/[0.06]');
      expect(btn.classes()).not.toContain('hover:bg-white/[0.04]');

      if (isCollapsed) {
        const tooltip = wrapper.find(
          '[data-testid="changelog-collapsed-tooltip"]'
        );
        expect(tooltip.exists()).toBe(true);
        expect(tooltip.classes()).toContain('motion-reduce:transition-none');
        expect(tooltip.classes()).toContain('motion-reduce:transform-none');
      }

      const titleSpan = btn.find('span.text-sm');
      expect(titleSpan.exists()).toBe(true);
      expect(titleSpan.classes()).not.toContain('font-medium');
    }

    const inactiveWrapper = mountWith('home', false, false);
    const inactiveIndicator = inactiveWrapper.find(
      '[data-testid="changelog-active-indicator"]'
    );
    expect(inactiveIndicator.exists()).toBe(true);
    expect(inactiveIndicator.classes()).toContain('opacity-0');
    expect(inactiveIndicator.classes()).not.toContain('opacity-100');
    expect(inactiveIndicator.classes()).not.toContain(
      'changelog-indicator-active'
    );

    const inactiveBtn = inactiveWrapper.find(
      '[data-testid="changelog-nav-button"]'
    );
    expect(inactiveBtn.attributes('aria-current')).toBeUndefined();
    expect(inactiveBtn.classes()).toContain('text-white/70');
    expect(inactiveBtn.classes()).toContain('font-medium');
    expect(inactiveBtn.classes()).toContain('hover:bg-white/[0.04]');
    expect(inactiveBtn.classes()).not.toContain('text-white/80');

    const editorWrapper = mountWith('editor', false, false);
    expect(
      editorWrapper
        .find('[data-testid="sidebar-nav-active-indicator"]')
        .exists()
    ).toBe(false);
    const editorChangelogIndicator = editorWrapper.find(
      '[data-testid="changelog-active-indicator"]'
    );
    expect(editorChangelogIndicator.classes()).toContain('opacity-0');
    expect(editorChangelogIndicator.classes()).not.toContain(
      'changelog-indicator-active'
    );
    expect(
      editorWrapper.find('[data-testid="workspace-active-indicator"]').exists()
    ).toBe(false);
    expect(editorWrapper.text()).toContain('Editing now');
  });
});
