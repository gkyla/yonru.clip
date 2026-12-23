// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import index from '../../app/pages/index.vue';
import HookResultsGallery from '../../app/components/home/HookResultsGallery.vue';
import CinematicHookPreviewModal from '../../app/components/home/CinematicHookPreviewModal.vue';
import CachedVideoLibrary from '../../app/components/home/CachedVideoLibrary.vue';
import PipelineProgressStepper from '../../app/components/home/PipelineProgressStepper.vue';
import { ref } from 'vue';
import { useRouter, useState } from '#imports';
import type {
  Hook,
  CachedVideo,
  LastAnalysisRequest,
  PipelineErrorDetail,
  PipelineStageTelemetry,
  PipelineStepperStage,
  PromptTemplate,
  ReadyClip
} from '../../app/types/clipper';
import {
  CATALOG_KEYS,
  buildSavedHooksCacheKey,
  getWorkspaceCatalogCache
} from '../../app/utils/workspaceCatalogCache';

const mockState = {
  youtubeUrl: ref(''),
  selectedPrompt: ref('prompt.json'),
  promptsList: ref<PromptTemplate[]>([]),
  extractionMode: ref('preset'),
  selectedPresetId: ref('auto'),
  focusTopic: ref(''),
  minDuration: ref(30),
  maxDuration: ref(180),
  whisperModel: ref('base'),
  language: ref('auto'),
  whisperModels: [
    {
      id: 'tiny',
      name: 'Tiny',
      speed: 'Ultra Fast',
      acc: 'Basic',
      desc: 'Minimal accuracy, best for quick testing on weak hardware.'
    },
    {
      id: 'base',
      name: 'Base',
      speed: 'Very Fast',
      acc: 'Good',
      desc: 'Great balance for clear audio. Default choice.'
    },
    {
      id: 'small',
      name: 'Small',
      speed: 'Fast',
      acc: 'Better',
      desc: 'Significantly better for non-English or noisy audio.'
    },
    {
      id: 'medium',
      name: 'Medium',
      speed: 'Moderate',
      acc: 'Excellent',
      desc: 'High precision. Requires decent hardware (~5GB VRAM).'
    },
    {
      id: 'large-v3',
      name: 'Large-v3',
      speed: 'Slow',
      acc: 'State-of-the-Art',
      desc: 'Highest accuracy possible. Best for complex dialogue.'
    }
  ],
  jobError: ref<string | null>(null),
  jobErrorDetail: ref<PipelineErrorDetail | null>(null),
  lastAnalysisRequest: ref<LastAnalysisRequest | null>(null),
  canRetryLastAnalysis: ref(false),
  setJobError: (
    message: string | null,
    detail: PipelineErrorDetail | null = null,
    options?: { clearRetryTarget?: boolean }
  ) => {
    mockState.jobError.value = message;
    mockState.jobErrorDetail.value = detail;
    if (options?.clearRetryTarget) {
      mockState.lastAnalysisRequest.value = null;
      mockState.canRetryLastAnalysis.value = false;
    }
  },
  clearJobError: () => {
    mockState.jobError.value = null;
    mockState.jobErrorDetail.value = null;
    if (mockState.jobStatus.value === 'error') {
      mockState.jobStatus.value = 'idle';
    }
  },
  hooks: ref<Hook[]>([]),
  jobId: ref<string | null>('job-123'),
  jobStatus: ref('idle'),
  clipId: ref(''),
  savedHooks: ref<Hook[]>([]),
  activeHook: ref<Hook | null>(null),
  lastAccessedVideoId: ref<string | null>(null),
  lastAccessedClip: ref<any>(null),
  videoUrl: ref<string | null>(null),
  outputUrl: ref<string | null>(null),
  startSafetyBuffer: ref(2.0),
  videoDuration: ref(100),
  videoChannel: ref(''),
  videoThumbnailUrl: ref<string | null>(null),
  pipelineStages: ref<PipelineStageTelemetry[]>([]),
  pipelineStartedAt: ref<number | null>(null),
  folderName: ref<string | null>('test-folder'),
  isMediaLoading: ref(false),
  isNavigatingToEditor: ref(false),
  isCachedAnalysis: ref(false),
  cachedVideos: ref<CachedVideo[]>([]),
  isCachedLoading: ref(false),
  isCachedMoreLoading: ref(false),
  cachedVideosFetchError: ref(false),
  cachedVideosTotal: ref(0),
  cachedVideosPage: ref(1),
  cachedVideosLimit: ref(6),
  cachedVideosSearch: ref(''),
  cachedVideosSortBy: ref('date'),
  downloadPercent: ref(0),
  videoId: ref<string | null>(null),
  hasLocalVideo: ref(false),
  lastPollingStopReason: ref<string | null>(null),
  cachedVideosSortOrder: ref('desc'),
  cachedVideosHasMore: ref(false),
  readyClips: ref<ReadyClip[]>([]),
  isReadyClipsLoading: ref(false),
  hasReadyClipsLoaded: ref(false),
  formatDuration: (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  },
  fetchCached: vi.fn().mockResolvedValue({}),
  setCachedVideosSort: vi.fn((val: string) => {
    const [by, order] = val.split(':');
    if (by && order) {
      mockState.cachedVideosSortBy.value = by;
      mockState.cachedVideosSortOrder.value = order;
      return true;
    }
    return false;
  }),
  restoreCachedSortPreference: vi.fn(),
  fetchReadyClips: vi.fn(
    async (options?: { force?: boolean; silent?: boolean }) => {
      if (!options?.silent && mockState.readyClips.value.length === 0) {
        mockState.isReadyClipsLoading.value = true;
      }
      try {
        const res = await $fetch<{ clips?: ReadyClip[] }>(
          `${resolveApiBase()}/api/ready-clips`
        );
        mockState.readyClips.value = res?.clips || [];
        mockState.hasReadyClipsLoaded.value = true;
        return mockState.readyClips.value;
      } catch {
        if (mockState.readyClips.value.length === 0) {
          mockState.readyClips.value = [];
        }
        return mockState.readyClips.value;
      } finally {
        mockState.isReadyClipsLoading.value = false;
      }
    }
  ),
  fetchPrompts: vi.fn().mockResolvedValue({}),
  fetchSavedHooks: vi.fn().mockResolvedValue({}),
  invalidateCachedVideoSource: vi.fn((folder?: string) => {
    const cache = getWorkspaceCatalogCache();
    cache.invalidate(CATALOG_KEYS.cachedVideosPrefix);
    cache.invalidate(CATALOG_KEYS.readyClips);
    if (folder) {
      cache.invalidate(buildSavedHooksCacheKey(folder));
    }
  }),
  showToast: vi.fn(),
  checkSystemHealth: vi.fn().mockResolvedValue({}),
  systemHealth: ref({}),
  checkingHealth: ref(false),
  isAnyPrerequisiteMissing: ref(false),
  settingsScrollTarget: ref(''),
  saveTranscript: vi.fn().mockResolvedValue({}),
  saveStyleSettings: vi.fn().mockResolvedValue({}),
  saveDefaultStyleSettings: vi.fn().mockResolvedValue({}),
  updateHooks: vi.fn().mockResolvedValue({}),
  initPersistence: vi.fn(),
  resetWorkspace: vi.fn(),
  clearHydratedSession: vi.fn(),
  analyzeUrl: vi.fn().mockResolvedValue({}),
  analyzeCached: vi.fn().mockImplementation(async () => {
    mockState.savedHooks.value = [];
    mockState.folderName.value = null;
  }),
  retryLastAnalysis: vi.fn().mockResolvedValue({}),
  extractClip: vi.fn().mockResolvedValue({}),
  loadReadyClipIntoEditor: vi.fn().mockResolvedValue({}),
  setLastClip: vi.fn(),
  renderClip: vi.fn().mockResolvedValue({}),
  startPolling: vi.fn(),
  stopPolling: vi.fn(),
  refreshJobStatus: vi.fn().mockResolvedValue(null),
  isPolling: vi.fn().mockReturnValue(false)
};

// Mock useWorkspaceShell
vi.mock('../../app/composables/useWorkspaceShell', () => ({
  useWorkspaceShell: () => mockState
}));

describe('Index Page & Sub-Modules', () => {
  beforeEach(() => {
    mockState.jobId.value = 'job-123';
    mockState.folderName.value = 'test-folder';
    mockState.jobStatus.value = 'idle';
    mockState.jobError.value = null;
    mockState.jobErrorDetail.value = null;
    mockState.lastAnalysisRequest.value = null;
    mockState.canRetryLastAnalysis.value = false;
    mockState.hooks.value = [];
    mockState.savedHooks.value = [];
    mockState.isCachedAnalysis.value = false;
    mockState.videoChannel.value = '';
    mockState.videoThumbnailUrl.value = null;
    mockState.pipelineStages.value = [];
    mockState.pipelineStartedAt.value = null;
    mockState.isNavigatingToEditor.value = false;
    mockState.downloadPercent.value = 0;
    mockState.videoId.value = null;
    mockState.hasLocalVideo.value = false;
    mockState.lastPollingStopReason.value = null;
    mockState.cachedVideos.value = [];
    mockState.cachedVideosHasMore.value = false;
    mockState.readyClips.value = [];
    mockState.isReadyClipsLoading.value = false;
    mockState.hasReadyClipsLoaded.value = false;
    mockState.fetchCached.mockClear();
    mockState.fetchReadyClips.mockClear();
    mockState.fetchPrompts.mockClear();
    mockState.fetchSavedHooks.mockClear();
    mockState.invalidateCachedVideoSource.mockClear();
    mockState.checkSystemHealth.mockClear();
    mockState.analyzeUrl.mockClear();
    mockState.analyzeCached.mockClear();
    mockState.retryLastAnalysis.mockClear();
    mockState.extractClip.mockReset();
    mockState.extractClip.mockResolvedValue({});
    mockState.loadReadyClipIntoEditor.mockReset();
    mockState.loadReadyClipIntoEditor.mockResolvedValue({});
    mockState.refreshJobStatus.mockReset();
    mockState.refreshJobStatus.mockResolvedValue(null);
    mockState.showToast.mockClear();
    mockState.startPolling.mockClear();
    mockState.isPolling.mockReset();
    mockState.isPolling.mockReturnValue(false);
    mockState.setLastClip.mockClear();

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation(url => {
        const urlStr = String(url);
        if (urlStr.includes('/api/ready-clips')) {
          return Promise.resolve({ clips: [] });
        }
        return Promise.resolve({});
      })
    );
  });

  it('renders successfully', () => {
    const wrapper = mount(index, {
      global: {
        stubs: {
          NuxtLayout: {
            template: '<div><slot /></div>'
          },
          Icon: true,
          NuxtIcon: true
        }
      }
    });
    expect(wrapper.exists()).toBe(true);
  });

  it('supports modifying values using arrow keys in HookResultsGallery', async () => {
    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: 'dummy.mp4',
        readyClips: []
      },
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.selectedModalHook = {
      start: 12.0, // subtracted start time display: 12.0 - 2.0 = 10.0 => 00:10
      end: 20.0,
      originalStart: 12.0,
      originalEnd: 20.0,
      theme: 'Test Hook',
      transcript_quote: 'Hello world'
    };
    vm.showAdjustDuration = true;

    // Set initial input string values
    vm.startInputStr = '00:10';
    vm.endInputStr = '00:20';

    await wrapper.vm.$nextTick();

    // Find inputs
    const inputs = wrapper.findAll('input[type="text"]');
    const startInput = inputs.find(
      i => (i.element as HTMLInputElement).value === '00:10'
    );
    const endInput = inputs.find(
      i => (i.element as HTMLInputElement).value === '00:20'
    );

    expect(startInput).toBeDefined();
    expect(endInput).toBeDefined();

    const modalVm = wrapper.findComponent(CinematicHookPreviewModal)
      .vm as unknown as { currentHook: Hook };

    // Trigger arrow up on start input (mutates modal draft only)
    await startInput!.trigger('keydown.up');
    expect(modalVm.currentHook.start).toBe(13.0);
    expect(vm.selectedModalHook.start).toBe(12.0);
    expect(vm.startInputStr).toBe('00:11');

    // Trigger arrow down on start input
    await startInput!.trigger('keydown.down');
    expect(modalVm.currentHook.start).toBe(12.0);
    expect(vm.startInputStr).toBe('00:10');

    // Trigger arrow up on end input
    await endInput!.trigger('keydown.up');
    expect(modalVm.currentHook.end).toBe(21.0);
    expect(vm.selectedModalHook.end).toBe(20.0);
    expect(vm.endInputStr).toBe('00:21');

    // Trigger arrow down on end input
    await endInput!.trigger('keydown.down');
    expect(modalVm.currentHook.end).toBe(20.0);
    expect(vm.endInputStr).toBe('00:20');
  });

  it('persists and restores volume and muted state in HookResultsGallery', async () => {
    localStorage.clear();

    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: 'dummy.mp4',
        readyClips: []
      },
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.selectedModalHook = {
      start: 12.0,
      end: 20.0,
      originalStart: 12.0,
      originalEnd: 20.0,
      theme: 'Test Hook',
      transcript_quote: 'Hello world'
    };

    await wrapper.vm.$nextTick();

    const video = wrapper.find('video');
    expect(video.exists()).toBe(true);

    const videoEl = video.element as HTMLVideoElement;

    // Trigger volume change
    videoEl.volume = 0.45;
    videoEl.muted = true;
    await video.trigger('volumechange');

    expect(localStorage.getItem('yonru_preview_volume')).toBe('0.45');
    expect(localStorage.getItem('yonru_preview_muted')).toBe('true');

    // Clear and restore
    videoEl.volume = 1.0;
    videoEl.muted = false;

    vm.restoreModalVolume(videoEl);

    expect(videoEl.volume).toBe(0.45);
    expect(videoEl.muted).toBe(true);
  });

  it('hides the Ready badge for the active hook while a job is fetching/cutting/transcribing in HookResultsGallery', async () => {
    mockState.folderName.value = 'test-folder';
    mockState.jobStatus.value = 'ready';

    const hook = {
      start: 10,
      end: 20,
      theme: 'Test Active Hook',
      transcript_quote: ''
    };
    mockState.hooks.value = [hook];

    const readyClips = [
      { folder_name: 'test-folder', clip_id: '8_20_Test_Active_Hook' }
    ];

    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: null,
        readyClips: readyClips as any
      },
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await wrapper.vm.$nextTick();

    // 1. Since status is idle/ready, hook should show "Ready"
    const getHookCard = () =>
      wrapper
        .findAll('.bg-surface-panel')
        .find(d => d.text().includes('Test Active Hook'));
    expect(getHookCard()).toBeDefined();
    expect(getHookCard()!.text()).toContain('Ready');

    // 2. Set jobStatus to cutting and activeHook to our hook
    mockState.jobStatus.value = 'cutting';
    mockState.activeHook.value = hook;
    mockState.clipId.value = '';

    await wrapper.vm.$nextTick();

    // 3. Ready badge should be hidden
    expect(getHookCard()!.text()).not.toContain('Ready');

    // 4. Set jobStatus to ready, badge should reappear
    mockState.jobStatus.value = 'ready';
    await wrapper.vm.$nextTick();
    expect(getHookCard()!.text()).toContain('Ready');
  });

  it('toggles sort dropdown and triggers fetchCached on selection in CachedVideoLibrary', async () => {
    mockState.cachedVideos.value = [
      { video_id: 'vid1', title: 'Video 1', duration: 10, folder_name: 'Vid_1' }
    ];

    const wrapper = mount(CachedVideoLibrary, {
      props: {
        cachedVideos: mockState.cachedVideos.value,
        isCachedLoading: false,
        isProcessing: false
      },
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    const vm = wrapper.vm as any;

    // Initially closed
    expect(vm.isSortDropdownOpen).toBe(false);

    // Open dropdown
    vm.isSortDropdownOpen = true;
    await wrapper.vm.$nextTick();
    expect(vm.isSortDropdownOpen).toBe(true);

    // Select 'title:asc' option
    vm.selectSortOption('title:asc');
    await wrapper.vm.$nextTick();

    // Assert state update and fetch trigger
    expect(mockState.cachedVideosSortBy.value).toBe('title');
    expect(mockState.cachedVideosSortOrder.value).toBe('asc');
    expect(mockState.fetchCached).toHaveBeenCalledWith(true);
    expect(vm.isSortDropdownOpen).toBe(false);
  });

  it('triggers loadMoreCached when sentinel intersects in CachedVideoLibrary', async () => {
    const mockObserver = vi.fn().mockImplementation(callback => {
      // Expose callback so we can manually trigger intersection
      (globalThis as any)._triggerIntersection = callback;
      return {
        observe: vi.fn(),
        unobserve: vi.fn(),
        disconnect: vi.fn()
      };
    });
    vi.stubGlobal('IntersectionObserver', mockObserver);

    mockState.cachedVideosHasMore.value = true;
    mockState.cachedVideos.value = [
      { video_id: 'vid1', title: 'Video 1', duration: 10, folder_name: 'Vid_1' }
    ];

    const wrapper = mount(CachedVideoLibrary, {
      props: {
        cachedVideos: mockState.cachedVideos.value,
        isCachedLoading: false,
        isProcessing: false
      },
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await wrapper.vm.$nextTick();

    // Assert sentinel element is mounted
    const sentinel = wrapper.find({ ref: 'scrollSentinel' });
    expect(sentinel.exists()).toBe(true);

    // Trigger intersection
    if ((globalThis as any)._triggerIntersection) {
      (globalThis as any)._triggerIntersection([{ isIntersecting: true }]);
    }

    // Assert fetchCached is triggered with false (page 2 incremental fetch)
    expect(mockState.fetchCached).toHaveBeenCalledWith(false);
  });

  it('does not render the hooks section on the dashboard when jobStatus is idle, even if savedHooks has items', async () => {
    const wrapper = mount(index, {
      global: {
        stubs: {
          NuxtLayout: {
            template: '<div><slot /></div>'
          },
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    const vm = wrapper.vm as any;
    mockState.jobStatus.value = 'idle';
    mockState.savedHooks.value = [
      { theme: 'Saved Hook', start: 10, end: 20 }
    ] as Hook[];
    await wrapper.vm.$nextTick();

    // Find the Hit List container (it starts with .animate-in and contains generated hooks)
    const hooksContainer = wrapper.find('.animate-in');
    expect(hooksContainer.exists()).toBe(false);
  });

  it('resets savedHooks and folderName when starting a cached analysis', async () => {
    const wrapper = mount(index, {
      global: {
        stubs: {
          NuxtLayout: {
            template: '<div><slot /></div>'
          },
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    const vm = wrapper.vm as any;
    mockState.savedHooks.value = [
      { theme: 'Stale Hook', start: 10, end: 20 }
    ] as Hook[];
    mockState.folderName.value = 'stale-folder';

    // Call analyzeCached
    await vm.analyzeCached('some-video-id', false);

    expect(mockState.savedHooks.value).toEqual([]);
    expect(mockState.folderName.value).toBeNull();
  });

  it('does not render the hooks section on the dashboard when jobStatus is queued and savedHooks is empty', async () => {
    const wrapper = mount(index, {
      global: {
        stubs: {
          NuxtLayout: {
            template: '<div><slot /></div>'
          },
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    mockState.jobStatus.value = 'queued';
    mockState.savedHooks.value = [];
    mockState.hooks.value = [];
    await wrapper.vm.$nextTick();

    // Find the Hit List container (it starts with .animate-in and contains generated hooks)
    const hooksContainer = wrapper.find('.animate-in');
    expect(hooksContainer.exists()).toBe(false);
  });

  it('resets activeTab to generated when jobStatus transitions to queued in HookResultsGallery', async () => {
    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: null,
        readyClips: []
      },
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.activeTab = 'saved';

    mockState.jobStatus.value = 'queued';
    await wrapper.vm.$nextTick();

    expect(vm.activeTab).toBe('generated');
  });

  it('correctly maps jobStatus to stages and progressPercent', async () => {
    const wrapper = mount(index, {
      global: {
        stubs: {
          NuxtLayout: {
            template: '<div><slot /></div>'
          },
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    const vm = wrapper.vm as any;

    // 1. Test status: queued (3 linear stages: ingestion -> analysis -> previews)
    mockState.jobStatus.value = 'queued';
    await wrapper.vm.$nextTick();
    expect(vm.progressPercent).toBe(10);
    expect(vm.stages).toHaveLength(3);
    expect(vm.stages[0].state).toBe('active');
    expect(vm.stages[1].state).toBe('pending');
    expect(vm.stages[2].state).toBe('pending');

    // 2. Test status: transcribing
    mockState.jobStatus.value = 'transcribing';
    await wrapper.vm.$nextTick();
    expect(vm.progressPercent).toBe(70);
    expect(vm.stages[0].state).toBe('completed');
    expect(vm.stages[1].state).toBe('active');
    expect(vm.stages[2].state).toBe('pending');

    // 3. Test status in cached mode (always 3 stages: cache_lookup -> analysis -> previews)
    mockState.isCachedAnalysis.value = true;
    vm.isReanalyzingCached = false;
    mockState.jobStatus.value = 'queued';
    await wrapper.vm.$nextTick();
    expect(vm.stages).toHaveLength(3);
    expect(vm.stages[0].id).toBe('cache_lookup');
    expect(vm.stages[0].state).toBe('active');
    expect(vm.stages[1].id).toBe('analysis');
    expect(vm.stages[1].state).toBe('pending');
    expect(vm.stages[2].id).toBe('previews');
    expect(vm.stages[2].state).toBe('pending');
    expect(vm.progressPercent).toBe(15);

    mockState.jobStatus.value = 'ready';
    await wrapper.vm.$nextTick();
    expect(vm.stages[0].state).toBe('completed');
    expect(Number(vm.progressPercent)).toBe(100);

    // 4. Test status in cached mode with force re-analysis (isCachedAnalysis = true, isReanalyzingCached = true - Reanalyze Hooks)
    vm.isReanalyzingCached = true;
    mockState.jobStatus.value = 'queued';
    await wrapper.vm.$nextTick();
    expect(vm.stages).toHaveLength(3);
    expect(vm.progressPercent).toBe(15);
    expect(vm.stages[0].id).toBe('cache_lookup');
    expect(vm.stages[0].state).toBe('active');
    expect(vm.stages[1].state).toBe('pending');
    expect(vm.stages[2].id).toBe('previews');
    expect(vm.stages[2].state).toBe('pending');

    mockState.jobStatus.value = 'generating_hooks';
    await wrapper.vm.$nextTick();
    expect(vm.progressPercent).toBe(70);
    expect(vm.stages[0].state).toBe('completed');
    expect(vm.stages[1].state).toBe('active');
    expect(vm.stages[2].state).toBe('pending');
  });

  it('skips the stepper and 1000ms hold on instant cache hit, while keeping the hold after active reanalysis', async () => {
    vi.useFakeTimers();
    try {
      mockState.jobStatus.value = 'idle';
      mockState.hooks.value = [];

      const wrapper = mount(index, {
        global: {
          stubs: {
            NuxtLayout: { template: '<div><slot /></div>' },
            Icon: true,
            NuxtIcon: true
          }
        }
      });
      await wrapper.vm.$nextTick();
      expect(wrapper.findComponent(PipelineProgressStepper).exists()).toBe(
        false
      );

      // Instant cache hit: idle -> ready with hooks skips stepper and 1000ms hold
      const scrollSpy = vi.fn();
      const origGetEl = document.getElementById.bind(document);
      const getElSpy = vi
        .spyOn(document, 'getElementById')
        .mockImplementation((id: string) => {
          if (id === 'hooks-header') {
            return { scrollIntoView: scrollSpy } as unknown as HTMLElement;
          }
          return origGetEl(id);
        });
      try {
        mockState.hooks.value = [{ start: 1, end: 20, theme: 'Instant Hook' }];
        mockState.jobStatus.value = 'ready';
        await wrapper.vm.$nextTick();
        await wrapper.vm.$nextTick();
        expect(wrapper.findComponent(PipelineProgressStepper).exists()).toBe(
          false
        );
        expect(scrollSpy).toHaveBeenCalled();

        // Real multi-stage run: queued -> ready keeps overlay for 1000ms completion hold
        scrollSpy.mockClear();
        mockState.jobStatus.value = 'queued';
        await wrapper.vm.$nextTick();
        expect(wrapper.findComponent(PipelineProgressStepper).exists()).toBe(
          true
        );

        mockState.jobStatus.value = 'ready';
        await wrapper.vm.$nextTick();
        expect(wrapper.findComponent(PipelineProgressStepper).exists()).toBe(
          true
        );

        await vi.advanceTimersByTimeAsync(999);
        expect(wrapper.findComponent(PipelineProgressStepper).exists()).toBe(
          true
        );

        await vi.advanceTimersByTimeAsync(1);
        await wrapper.vm.$nextTick();
        expect(wrapper.findComponent(PipelineProgressStepper).exists()).toBe(
          false
        );
      } finally {
        getElSpy.mockRestore();
        wrapper.unmount();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('scrolls to hooks-header after delayed out-in transition mount on instant cache hit', async () => {
    vi.useFakeTimers();
    try {
      mockState.jobStatus.value = 'idle';
      mockState.hooks.value = [];

      const wrapper = mount(index, {
        global: {
          stubs: {
            NuxtLayout: { template: '<div><slot /></div>' },
            Icon: true,
            NuxtIcon: true
          }
        }
      });
      await wrapper.vm.$nextTick();

      let headerMounted = false;
      const scrollSpy = vi.fn();
      const origGetEl = document.getElementById.bind(document);
      const getElSpy = vi
        .spyOn(document, 'getElementById')
        .mockImplementation((id: string) => {
          if (id === 'hooks-header') {
            return headerMounted
              ? ({ scrollIntoView: scrollSpy } as unknown as HTMLElement)
              : null;
          }
          return origGetEl(id);
        });
      try {
        // Simulate instant cache hit while key="library" is still leaving
        mockState.hooks.value = [{ start: 1, end: 20, theme: 'Cached Hook' }];
        mockState.jobStatus.value = 'ready';
        await wrapper.vm.$nextTick();
        await wrapper.vm.$nextTick();
        expect(scrollSpy).not.toHaveBeenCalled();

        // Simulate hooks-header mounting after the 200ms fade-out transition
        headerMounted = true;
        await vi.advanceTimersByTimeAsync(300);
        expect(scrollSpy).toHaveBeenCalledWith({
          behavior: 'smooth',
          block: 'start'
        });
      } finally {
        getElSpy.mockRestore();
        wrapper.unmount();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders Return to Library button that resets status to idle when clicked', async () => {
    const wrapper = mount(index, {
      global: {
        stubs: {
          NuxtLayout: {
            template: '<div><slot /></div>'
          },
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    mockState.jobStatus.value = 'queued';
    mockState.hooks.value = [];
    await wrapper.vm.$nextTick();

    // Find the escape button containing "Return to Library"
    const btn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Return to Library'));
    expect(btn).toBeDefined();

    await btn!.trigger('click');
    expect(mockState.stopPolling).toHaveBeenCalled();
    expect(mockState.resetWorkspace).toHaveBeenCalled();
  });

  it('stops polling and resets workspace when back-to-library event is received from HookResultsGallery', async () => {
    const wrapper = mount(index, {
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    const vm = wrapper.vm as any;
    await vm.resetToStart();

    expect(mockState.stopPolling).toHaveBeenCalled();
    expect(mockState.resetWorkspace).toHaveBeenCalled();
    expect(mockState.fetchCached).toHaveBeenCalledWith(true);
    expect(mockState.fetchReadyClips).toHaveBeenCalledWith();
    expect(mockState.youtubeUrl.value).toBe('');
  });

  it('restores cached sort preference before the initial fetchCached(true) call in initDashboard', async () => {
    mockState.restoreCachedSortPreference.mockClear();
    mockState.fetchCached.mockClear();

    mount(index, {
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await flushPromises();

    expect(mockState.restoreCachedSortPreference).toHaveBeenCalledTimes(1);
    expect(mockState.fetchCached).toHaveBeenCalledWith(true);
    const restoreOrder =
      mockState.restoreCachedSortPreference.mock.invocationCallOrder[0]!;
    const fetchOrder = mockState.fetchCached.mock.invocationCallOrder[0]!;
    expect(restoreOrder).toBeLessThan(fetchOrder);
  });

  it('triggers ReanalyzeModal.open when triggerReanalyze is invoked', async () => {
    const wrapper = mount(index, {
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: true,
          NuxtIcon: true,
          NuxtLink: { template: '<a><slot /></a>' }
        }
      }
    });

    const vm = wrapper.vm as any;
    expect(vm.reanalyzeModalRef).toBeDefined();

    // Trigger reanalyze
    vm.triggerReanalyze('vid-456');
    await wrapper.vm.$nextTick();

    // The modal should now be active/visible
    expect(wrapper.text()).toContain('Reanalyze Video Hooks');
  });

  it('renders Virality Breakdown default tab and switches to Transcript Quote in HookResultsGallery', async () => {
    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: 'dummy.mp4',
        readyClips: []
      },
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.selectedModalHook = {
      start: 5.0,
      end: 25.0,
      theme: 'Viral Mystery',
      virality_score: 94,
      virality_reason:
        'Strong psychological curiosity gap in opening 3 seconds.',
      transcript_quote: 'You will never believe what happened next.'
    };
    await wrapper.vm.$nextTick();

    expect(vm.activeModalTab).toBe('breakdown');
    expect(wrapper.text()).toContain('Virality Analysis');
    expect(wrapper.text()).toContain(
      'Strong psychological curiosity gap in opening 3 seconds.'
    );

    // Switch to Transcript Quote tab
    const transcriptTabBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Transcript Quote'));
    expect(transcriptTabBtn).toBeDefined();
    await transcriptTabBtn!.trigger('click');

    expect(vm.activeModalTab).toBe('transcript');
    expect(wrapper.text()).toContain('Spoken Dialog');
    expect(wrapper.text()).toContain(
      'You will never believe what happened next.'
    );
  });

  it('toggles floating timing adjustment popover in HookResultsGallery', async () => {
    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: 'dummy.mp4',
        readyClips: []
      },
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.selectedModalHook = {
      start: 5.0,
      end: 25.0,
      theme: 'Viral Mystery',
      virality_score: 94
    };
    await wrapper.vm.$nextTick();

    expect(vm.showAdjustDuration).toBe(false);

    // Toggle popover button
    const adjustBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Adjust Start - End'));
    expect(adjustBtn).toBeDefined();
    await adjustBtn!.trigger('click');

    expect(vm.showAdjustDuration).toBe(true);
    expect(wrapper.text()).toContain('Adjust Clip Timing');

    // Click Done to close popover
    const doneBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Done'));
    expect(doneBtn).toBeDefined();
    await doneBtn!.trigger('click');

    expect(vm.showAdjustDuration).toBe(false);

    // Re-open and test click outside
    await adjustBtn!.trigger('click');
    expect(vm.showAdjustDuration).toBe(true);

    // Simulate clicking outside on document body
    window.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await wrapper.vm.$nextTick();
    expect(vm.showAdjustDuration).toBe(false);
  });

  it('opens streamed 720p proxy preview in HookResultsGallery without HD/SD toggles or card video elements', async () => {
    mockState.hasLocalVideo.value = false;
    mockState.videoId.value = 'yt_stream_99';
    mockState.videoUrl.value = null;

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({
        video_id: 'yt_stream_99',
        mode: 'dash',
        video_url: '/api/stream/yt_stream_99/video',
        audio_url: '/api/stream/yt_stream_99/audio'
      })
    );

    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: null,
        readyClips: []
      },
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.selectedModalHook = {
      start: 5.0,
      end: 25.0,
      theme: 'Viral Mystery',
      virality_score: 94
    };
    await wrapper.vm.$nextTick();

    await vi.waitFor(() => {
      expect(
        wrapper.find('[data-testid="modal-video-element"]').attributes('src')
      ).toContain('/api/stream/yt_stream_99/video');
    });
    expect(wrapper.find('[data-testid="modal-audio-element"]').exists()).toBe(
      true
    );
    expect(
      wrapper.findAll('button').find(b => b.text() === 'SD')
    ).toBeUndefined();
    expect(
      wrapper.findAll('button').find(b => b.text() === 'HD')
    ).toBeUndefined();
  });

  it('initializes isReadyClipsLoading to true on first load and shows skeleton instead of empty state until loaded', async () => {
    let resolveClips: (val: any) => void = () => {};
    const clipsPromise = new Promise(resolve => {
      resolveClips = resolve;
    });

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation(url => {
        const urlStr = String(url);
        if (urlStr.includes('/api/ready-clips')) {
          return clipsPromise;
        }
        return Promise.resolve({});
      })
    );

    const wrapper = mount(index, {
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    // Before clipsPromise resolves:
    // ReadyClipsSection should receive isReadyClipsLoading = true
    // And empty state MUST NOT be shown!
    const readySection = wrapper.findComponent({
      name: 'HomeReadyClipsSection'
    });
    expect(readySection.exists()).toBe(true);
    expect(readySection.props('isReadyClipsLoading')).toBe(true);
    expect(
      wrapper.find('[data-testid="ready-clips-empty-state"]').exists()
    ).toBe(false);

    // Now resolve the fetch with empty clips
    resolveClips({ clips: [] });
    await clipsPromise;
    await wrapper.vm.$nextTick();

    // Now confirmed empty: isReadyClipsLoading should be false and empty state should show
    expect(readySection.props('isReadyClipsLoading')).toBe(false);
    expect(
      wrapper.find('[data-testid="ready-clips-empty-state"]').exists()
    ).toBe(true);
  });

  it('renders PipelineErrorCard on jobErrorDetail and wires Retry and Dismiss', async () => {
    mockState.jobStatus.value = 'error';
    mockState.canRetryLastAnalysis.value = true;
    mockState.lastAnalysisRequest.value = {
      type: 'url',
      url: 'https://youtube.com/watch?v=abc12345678',
      force: false
    };
    mockState.jobError.value =
      "Google's Gemini service is temporarily overloaded for Gemini 3.5 Flash-Lite (gemini-3.5-flash-lite) (503).";
    mockState.jobErrorDetail.value = {
      origin: 'provider',
      code: 'high_demand',
      title: 'Gemini is experiencing high demand',
      message: mockState.jobError.value,
      hint: 'Wait a moment and retry.',
      model: 'gemini-3.5-flash-lite',
      raw_error: '503 UNAVAILABLE',
      retryable: true
    };

    const wrapper = mount(index, {
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await wrapper.vm.$nextTick();

    expect(wrapper.text()).toContain('GEMINI SERVICE');
    expect(wrapper.text()).toContain('Gemini is experiencing high demand');

    const retryBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Retry'));
    expect(retryBtn).toBeDefined();
    await retryBtn!.trigger('click');
    expect(mockState.retryLastAnalysis).toHaveBeenCalledTimes(1);

    await wrapper.find('button[aria-label="Dismiss error"]').trigger('click');
    expect(mockState.jobError.value).toBeNull();
    expect(mockState.jobErrorDetail.value).toBeNull();
    expect(mockState.jobStatus.value).toBe('idle');
  });

  it('clears stale jobErrorDetail and hides Retry when deleteVideo fails after a prior analysis error', async () => {
    mockState.jobStatus.value = 'error';
    mockState.canRetryLastAnalysis.value = true;
    mockState.lastAnalysisRequest.value = {
      type: 'url',
      url: 'https://youtube.com/watch?v=abc12345678',
      force: false
    };
    mockState.jobError.value = 'Prior Gemini error';
    mockState.jobErrorDetail.value = {
      origin: 'provider',
      code: 'high_demand',
      title: 'Gemini is experiencing high demand',
      message: 'Prior Gemini error',
      hint: 'Wait a moment and retry.',
      model: 'gemini-3.5-flash-lite',
      raw_error: '503 UNAVAILABLE',
      retryable: true
    };

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockImplementation(url => {
        const urlStr = String(url);
        if (urlStr.includes('/api/ready-clips')) {
          return Promise.resolve({ clips: [] });
        }
        if (urlStr.includes('/api/cached/bad-folder')) {
          return Promise.reject(new Error('Permission denied deleting folder'));
        }
        return Promise.resolve({});
      })
    );

    const wrapper = mount(index, {
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await wrapper.vm.$nextTick();
    expect(wrapper.text()).toContain('GEMINI SERVICE');

    const library = wrapper.findComponent({ name: 'HomeCachedVideoLibrary' });
    library.vm.$emit('delete-video', 'bad-folder');
    await vi.waitFor(() => {
      expect(wrapper.text()).toContain('Permission denied deleting folder');
    });

    expect(mockState.jobErrorDetail.value).toBeNull();
    expect(mockState.canRetryLastAnalysis.value).toBe(false);
    expect(wrapper.text()).not.toContain('GEMINI SERVICE');
    expect(
      wrapper.findAll('button').some(b => b.text().includes('Retry'))
    ).toBe(false);
  });

  it('syncs isReanalyzingCached when retrying a forced cached analysis', async () => {
    mockState.jobStatus.value = 'error';
    mockState.isCachedAnalysis.value = true;
    mockState.canRetryLastAnalysis.value = true;
    mockState.lastAnalysisRequest.value = {
      type: 'cached',
      videoId: 'vid-123',
      force: true
    };
    mockState.jobError.value = 'Busy';
    mockState.jobErrorDetail.value = {
      origin: 'provider',
      code: 'high_demand',
      title: 'Gemini is experiencing high demand',
      message: 'Busy',
      hint: 'Retry',
      retryable: true
    };

    const wrapper = mount(index, {
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await wrapper.vm.$nextTick();

    const retryBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Retry'));
    expect(retryBtn).toBeDefined();
    await retryBtn!.trigger('click');
    expect(mockState.retryLastAnalysis).toHaveBeenCalledTimes(1);

    mockState.jobStatus.value = 'generating_hooks';
    await wrapper.vm.$nextTick();
    const stepper = wrapper.findComponent({
      name: 'HomePipelineProgressStepper'
    });
    expect(stepper.exists()).toBe(true);
    expect(stepper.props('isReanalyzingCached')).toBe(true);
  });

  it('resets isNavigatingToEditor on loadReadyClip error and uses 3 linear stages for URL analysis fallback', async () => {
    mockState.loadReadyClipIntoEditor.mockRejectedValueOnce(
      new Error('clip load failed')
    );

    const wrapper = mount(index, {
      global: {
        stubs: {
          NuxtLayout: { template: '<div><slot /></div>' },
          NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    await wrapper.vm.$nextTick();
    const readySection = wrapper.findComponent({
      name: 'HomeReadyClipsSection'
    });
    readySection.vm.$emit('load-clip', {
      folder_name: 'f1',
      clip_id: '0_30_hook',
      theme: 'Hook Theme',
      title: 'Video Title',
      thumbnail_url: '/thumb.jpg'
    });

    await vi.waitFor(() => {
      expect(mockState.isNavigatingToEditor.value).toBe(false);
    });

    mockState.isCachedAnalysis.value = false;
    mockState.pipelineStages.value = [];
    mockState.jobStatus.value = 'generating_hooks';
    await wrapper.vm.$nextTick();

    const stepper = wrapper.findComponent({
      name: 'HomePipelineProgressStepper'
    });
    expect(stepper.exists()).toBe(true);
    expect(
      stepper.props('stages').map((s: PipelineStepperStage) => s.id)
    ).toEqual(['ingestion', 'analysis', 'previews']);
  });

  describe('selectHook routing & recovery handling', () => {
    it('opens matching Ready Clip directly in selectHook without calling extractClip', async () => {
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockImplementation(url => {
          if (String(url).includes('/api/ready-clips')) {
            return Promise.resolve({
              clips: [
                {
                  folder_name: 'f1',
                  clip_id: '8_20_Test_Hook',
                  theme: 'Test Hook'
                }
              ]
            });
          }
          return Promise.resolve({});
        })
      );

      const wrapper = mount(index, {
        global: {
          stubs: {
            NuxtLayout: { template: '<div><slot /></div>' },
            NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
            Icon: true,
            NuxtIcon: true
          }
        }
      });
      await flushPromises();

      const router = useRouter();
      const pushSpy = vi.spyOn(router, 'push').mockResolvedValue(undefined);

      vi.useFakeTimers();
      try {
        mockState.folderName.value = 'f1';
        mockState.jobId.value = 'job-123';
        mockState.jobStatus.value = 'ready';
        const hook = { start: 10, end: 20, theme: 'Test Hook' } as Hook;
        mockState.hooks.value = [hook];

        const vm = wrapper.vm as any;
        const pending = vm.selectHook(hook);
        await vi.advanceTimersByTimeAsync(700);
        await pending;

        expect(mockState.loadReadyClipIntoEditor).toHaveBeenCalledWith(
          'f1',
          '8_20_Test_Hook'
        );
        expect(mockState.extractClip).not.toHaveBeenCalled();
        expect(pushSpy).toHaveBeenCalledWith(
          expect.objectContaining({ path: '/editor' })
        );
      } finally {
        pushSpy.mockRestore();
        vi.useRealTimers();
      }
    });

    it('calls extractClip directly in selectHook and navigates to editor without background HD wait', async () => {
      const wrapper = mount(index, {
        global: {
          stubs: {
            NuxtLayout: { template: '<div><slot /></div>' },
            NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
            Icon: true,
            NuxtIcon: true
          }
        }
      });
      await flushPromises();

      const router = useRouter();
      const pushSpy = vi.spyOn(router, 'push').mockResolvedValue(undefined);

      try {
        mockState.folderName.value = 'f1';
        mockState.jobId.value = 'job-123';
        mockState.jobStatus.value = 'ready';
        mockState.hasLocalVideo.value = false;
        const hook = { start: 10, end: 20, theme: 'Stream Hook' } as Hook;
        mockState.hooks.value = [hook];

        const vm = wrapper.vm as any;
        await vm.selectHook(hook);

        expect(mockState.extractClip).toHaveBeenCalledWith(hook);
        expect(pushSpy).toHaveBeenCalledWith(
          expect.objectContaining({ path: '/editor' })
        );
      } finally {
        pushSpy.mockRestore();
      }
    });

    it('resets isNavigatingToEditor when extractClip fails with jobStatus error', async () => {
      const wrapper = mount(index, {
        global: {
          stubs: {
            NuxtLayout: { template: '<div><slot /></div>' },
            NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
            Icon: true,
            NuxtIcon: true
          }
        }
      });
      await flushPromises();

      mockState.folderName.value = 'f1';
      mockState.jobId.value = 'job-123';
      mockState.jobStatus.value = 'ready';

      const hook = { start: 10, end: 20, theme: 'Cut Error Hook' } as Hook;
      mockState.hooks.value = [hook];
      mockState.extractClip.mockImplementation(async () => {
        mockState.jobStatus.value = 'error';
        mockState.jobError.value = 'Cut failed';
      });

      const vm = wrapper.vm as any;
      await vm.selectHook(hook);

      expect(mockState.isNavigatingToEditor.value).toBe(false);
      expect(mockState.showToast).toHaveBeenCalledWith('Cut failed', 'error');
    });

    it('bypasses loadReadyClip and passes extractOptions when replacing a Ready Clip (even on 2s-earlier legacy-0s collision)', async () => {
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockImplementation(url => {
          if (String(url).includes('/api/ready-clips')) {
            return Promise.resolve({
              clips: [
                {
                  folder_name: 'f1',
                  clip_id: '8_20_Test_Hook',
                  theme: 'Test Hook'
                }
              ]
            });
          }
          return Promise.resolve({});
        })
      );

      const wrapper = mount(index, {
        global: {
          stubs: {
            NuxtLayout: { template: '<div><slot /></div>' },
            NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
            Icon: true,
            NuxtIcon: true
          }
        }
      });
      await flushPromises();

      const router = useRouter();
      const pushSpy = vi.spyOn(router, 'push').mockResolvedValue(undefined);

      try {
        mockState.folderName.value = 'f1';
        mockState.jobId.value = 'job-123';
        mockState.jobStatus.value = 'ready';
        const originalHook = { start: 10, end: 20, theme: 'Test Hook' } as Hook;
        mockState.hooks.value = [
          { start: 0, end: 8, theme: 'Other Hook' } as Hook,
          originalHook
        ];
        // Draft shifted 2s earlier (start: 8 -> legacy 0s matches old 8_20_Test_Hook!)
        const draftHook = {
          start: 8,
          end: 20,
          originalStart: 10,
          originalEnd: 20,
          theme: 'Test Hook'
        } as Hook;
        const extractOptions = {
          replaceClipId: '8_20_Test_Hook',
          hookBoundsUpdate: {
            previousStart: 10,
            previousEnd: 20,
            start: 8,
            end: 20,
            originalStart: 10,
            originalEnd: 20
          }
        };

        const vm = wrapper.vm as unknown as {
          selectHook: (
            hook: Hook,
            options?: typeof extractOptions
          ) => Promise<void>;
        };
        await vm.selectHook(draftHook, extractOptions);

        expect(mockState.loadReadyClipIntoEditor).not.toHaveBeenCalled();
        expect(mockState.extractClip).toHaveBeenCalledWith(
          draftHook,
          extractOptions
        );
        expect(pushSpy).toHaveBeenCalledWith(
          expect.objectContaining({
            path: '/editor',
            query: expect.objectContaining({
              hook_index: 1,
              tab: 'generated'
            })
          })
        );
      } finally {
        pushSpy.mockRestore();
      }
    });
  });

  describe('catalog cache invalidation and refresh behavior', () => {
    it('calls fetchReadyClips() without force on mount and keeps force: true on manual refreshes', async () => {
      const wrapper = mount(index, {
        global: {
          stubs: {
            NuxtLayout: { template: '<div><slot /></div>' },
            NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
            Icon: true,
            NuxtIcon: true
          }
        }
      });
      await flushPromises();

      expect(mockState.fetchReadyClips).toHaveBeenCalledTimes(1);
      expect(mockState.fetchReadyClips).toHaveBeenCalledWith();
      expect(mockState.fetchCached).toHaveBeenCalledWith(true);

      mockState.fetchReadyClips.mockClear();
      mockState.fetchCached.mockClear();

      const readySection = wrapper.findComponent({
        name: 'HomeReadyClipsSection'
      });
      readySection.vm.$emit('refresh-clips');
      expect(mockState.fetchReadyClips).toHaveBeenCalledWith({ force: true });

      const cachedLib = wrapper.findComponent({
        name: 'HomeCachedVideoLibrary'
      });
      cachedLib.vm.$emit('refresh-cached');
      expect(mockState.fetchCached).toHaveBeenCalledWith(true, { force: true });
    });

    it('invalidates cachedVideos, readyClips, and folder savedHooks and force-refreshes both lists on deleteVideo', async () => {
      const cache = getWorkspaceCatalogCache();
      cache.prime('cachedVideos:p=1&l=6&s=date&o=desc&q=', {
        videos: [],
        total: 0,
        hasMore: false
      });
      cache.prime(CATALOG_KEYS.readyClips, [
        { folder_name: 'del-folder', clip_id: 'c1' }
      ]);
      cache.prime(buildSavedHooksCacheKey('del-folder'), [
        { start: 0, end: 10, theme: 'Saved' }
      ]);

      vi.stubGlobal(
        '$fetch',
        vi.fn().mockImplementation(url => {
          if (String(url).includes('/api/ready-clips')) {
            return Promise.resolve({ clips: [] });
          }
          return Promise.resolve({ status: 'ok' });
        })
      );

      const wrapper = mount(index, {
        global: {
          stubs: {
            NuxtLayout: { template: '<div><slot /></div>' },
            NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
            Icon: true,
            NuxtIcon: true
          }
        }
      });
      await flushPromises();

      mockState.fetchCached.mockClear();
      mockState.fetchReadyClips.mockClear();
      mockState.invalidateCachedVideoSource.mockClear();

      const cachedLib = wrapper.findComponent({
        name: 'HomeCachedVideoLibrary'
      });
      cachedLib.vm.$emit('delete-video', 'del-folder');
      await flushPromises();

      expect(mockState.invalidateCachedVideoSource).toHaveBeenCalledWith(
        'del-folder'
      );
      expect(cache.hasFresh('cachedVideos:p=1&l=6&s=date&o=desc&q=')).toBe(
        false
      );
      expect(cache.hasFresh(CATALOG_KEYS.readyClips)).toBe(false);
      expect(cache.hasFresh(buildSavedHooksCacheKey('del-folder'))).toBe(false);
      expect(mockState.fetchCached).toHaveBeenCalledWith(true, { force: true });
      expect(mockState.fetchReadyClips).toHaveBeenCalledWith({ force: true });
    });

    it('invalidates cachedVideos, readyClips, and folder savedHooks and force-refreshes both lists on deleteThenRedownload', async () => {
      const cache = getWorkspaceCatalogCache();
      cache.prime('cachedVideos:p=1&l=6&s=date&o=desc&q=', {
        videos: [],
        total: 0,
        hasMore: false
      });
      cache.prime(CATALOG_KEYS.readyClips, [
        { folder_name: 'redl-folder', clip_id: 'c1' }
      ]);
      cache.prime(buildSavedHooksCacheKey('redl-folder'), [
        { start: 0, end: 10, theme: 'Saved' }
      ]);

      const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
      vi.stubGlobal(
        '$fetch',
        vi.fn().mockImplementation(url => {
          if (String(url).includes('/api/ready-clips')) {
            return Promise.resolve({ clips: [] });
          }
          return Promise.resolve({ status: 'ok' });
        })
      );

      try {
        const wrapper = mount(index, {
          global: {
            stubs: {
              NuxtLayout: { template: '<div><slot /></div>' },
              NuxtLink: {
                props: ['to'],
                template: '<a :href="to"><slot /></a>'
              },
              Icon: true,
              NuxtIcon: true
            }
          }
        });
        await flushPromises();

        mockState.fetchCached.mockClear();
        mockState.fetchReadyClips.mockClear();
        mockState.invalidateCachedVideoSource.mockClear();
        mockState.analyzeUrl.mockClear();

        const cachedLib = wrapper.findComponent({
          name: 'HomeCachedVideoLibrary'
        });
        cachedLib.vm.$emit('redownload', {
          folder_name: 'redl-folder',
          video_id: 'yt-123',
          title: 'Test Video',
          duration: 60
        });
        await flushPromises();

        expect(mockState.invalidateCachedVideoSource).toHaveBeenCalledWith(
          'redl-folder'
        );
        expect(cache.hasFresh('cachedVideos:p=1&l=6&s=date&o=desc&q=')).toBe(
          false
        );
        expect(cache.hasFresh(CATALOG_KEYS.readyClips)).toBe(false);
        expect(cache.hasFresh(buildSavedHooksCacheKey('redl-folder'))).toBe(
          false
        );
        expect(mockState.youtubeUrl.value).toBe(
          'https://youtube.com/watch?v=yt-123'
        );
        expect(mockState.analyzeUrl).toHaveBeenCalledTimes(1);
        expect(mockState.fetchCached).toHaveBeenCalledWith(true, {
          force: true
        });
        expect(mockState.fetchReadyClips).toHaveBeenCalledWith({ force: true });
      } finally {
        confirmSpy.mockRestore();
      }
    });

    it('keeps PipelineProgressStepper visible during extracting_previews, uses 3 stages for cached re-analysis, and forwards backend pipelineStages', async () => {
      const wrapper = mount(index, {
        global: {
          stubs: {
            NuxtLayout: { template: '<div><slot /></div>' },
            NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
            Icon: true,
            NuxtIcon: true
          }
        }
      });
      await flushPromises();

      // Trigger cached re-analysis so isReanalyzingCached becomes true
      const cachedLib = wrapper.findComponent({
        name: 'HomeCachedVideoLibrary'
      });
      cachedLib.vm.$emit('analyze-cached', 'vid-reanalyze', true);
      await flushPromises();

      mockState.isCachedAnalysis.value = true;
      mockState.jobStatus.value = 'extracting_previews';
      await wrapper.vm.$nextTick();

      const stepper = wrapper.findComponent({
        name: 'HomePipelineProgressStepper'
      });
      expect(stepper.exists()).toBe(true);
      expect(stepper.props('isReanalyzingCached')).toBe(true);
      expect(
        stepper.props('stages').map((s: PipelineStepperStage) => s.id)
      ).toEqual(['cache_lookup', 'analysis', 'previews']);
      expect(stepper.props('stages')[2].state).toBe('active');

      // Backend stages telemetry overrides fallback list and forwards pipelineStartedAt
      mockState.pipelineStartedAt.value = 1700000100;
      mockState.pipelineStages.value = [
        {
          id: 'cache_lookup',
          label: 'Cache Lookup',
          status: 'completed',
          percent: 100,
          eta_seconds: 0,
          duration_seconds: 1.2
        },
        {
          id: 'analysis',
          label: 'AI Analysis',
          status: 'completed',
          percent: 100,
          eta_seconds: 0,
          duration_seconds: 9.4
        },
        {
          id: 'previews',
          label: 'Visual Previews',
          status: 'active',
          percent: 60,
          eta_seconds: 2.5,
          completed_items: 3,
          total_items: 5,
          detail: 'Extracted 3/5 thumbnails'
        }
      ];
      await wrapper.vm.$nextTick();

      expect(stepper.props('pipelineStartedAt')).toBe(1700000100);
      expect(stepper.props('stages')[2]).toMatchObject({
        id: 'previews',
        state: 'active',
        percent: 60,
        etaSeconds: 2.5,
        completedItems: 3,
        totalItems: 5
      });
    });
  });
});
