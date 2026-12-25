// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import HookResultsGallery from '../../app/components/home/HookResultsGallery.vue';
import CinematicHookPreviewModal from '../../app/components/home/CinematicHookPreviewModal.vue';
import type { Hook } from '../../app/types/clipper';
import { nextTick, ref } from 'vue';

enableAutoUnmount(afterEach);

const mockState = {
  hooks: ref<Hook[]>([
    {
      start: 10,
      end: 40,
      theme: 'How AI Automation Works',
      transcript_quote:
        'We built an agent that automates the entire workflow seamlessly.',
      virality_score: 95,
      virality_reason: 'High intrigue hook with strong value proposition.'
    },
    {
      start: 50,
      end: 80,
      theme: 'The Secret to Growth',
      transcript_quote: 'Growth comes from consistency and rapid iteration.',
      virality_score: 82,
      virality_reason: 'Solid topic but pacing is moderate.'
    },
    {
      start: 100,
      end: 130,
      theme: 'Behind the Scenes Setup',
      transcript_quote: 'Here is the setup we used in the studio.',
      virality_score: 65,
      virality_reason: 'Informational segment with low virality.'
    }
  ]),
  savedHooks: ref([
    {
      start: 10,
      end: 40,
      theme: 'How AI Automation Works',
      transcript_quote:
        'We built an agent that automates the entire workflow seamlessly.',
      virality_score: 95,
      virality_reason: 'High intrigue hook with strong value proposition.'
    }
  ]),
  folderName: ref('test_folder'),
  clipId: ref(''),
  jobStatus: ref('idle'),
  activeHook: ref(null),
  videoId: ref<string | null>(null),
  hasLocalVideo: ref(true),
  downloadPercent: ref(0),
  videoUrl: ref<string | null>(
    'http://localhost:8000/static/test_folder/full.mp4'
  ),
  videoThumbnailUrl: ref<string | null>(null),
  videoDuration: ref(300),
  startSafetyBuffer: ref(2),
  saveHook: vi.fn(),
  deleteSavedHook: vi.fn(),
  formatDuration: (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
};

vi.mock('../../app/composables/useWorkspaceShell', () => ({
  useWorkspaceShell: () => mockState
}));

describe('HookResultsGallery Component (Cinematic Hook Cards)', () => {
  const defaultHooks = mockState.hooks.value.map(h => ({ ...h }));

  beforeEach(() => {
    vi.clearAllMocks();
    mockState.hooks.value = defaultHooks.map(h => ({ ...h }));
    mockState.videoUrl.value =
      'http://localhost:8000/static/test_folder/full.mp4';
    mockState.folderName.value = 'test_folder';
    mockState.hasLocalVideo.value = true;
    mockState.videoId.value = null;
    mockState.savedHooks.value = [
      {
        start: 10,
        end: 40,
        theme: 'How AI Automation Works',
        transcript_quote:
          'We built an agent that automates the entire workflow seamlessly.',
        virality_score: 95,
        virality_reason: 'High intrigue hook with strong value proposition.'
      }
    ];
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('renders unified hook score pill in top-left overlay with virality color tiers', () => {
    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: 'http://localhost:8000/static/test_folder/preview.mp4',
        readyClips: []
      },
      global: {
        stubs: {
          Icon: {
            template: '<span class="icon-stub" :data-name="$attrs.name"></span>'
          },
          Transition: false
        }
      }
    });

    // First card: Hook 01 with score 95 (emerald tier)
    const text = wrapper.text();
    expect(text).toContain('HOOK 01');
    expect(text).toContain('95');

    // Check virality score color styling on first card
    const emeraldPills = wrapper.findAll('.text-emerald-400');
    expect(emeraldPills.length).toBeGreaterThan(0);

    // Check second card score 82 (cyan tier)
    expect(text).toContain('HOOK 02');
    expect(text).toContain('82');
    const cyanPills = wrapper.findAll('.text-cyan-400');
    expect(cyanPills.length).toBeGreaterThan(0);

    // Check third card score 65 (slate tier)
    expect(text).toContain('HOOK 03');
    expect(text).toContain('65');
  });

  it('renders ambient ready indicator when hook matches a ready clip', () => {
    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: 'http://localhost:8000/static/test_folder/preview.mp4',
        readyClips: [
          {
            clip_id: '8_40_How_AI_Automation_Works',
            folder_name: 'test_folder',
            theme: 'How AI Automation Works',
            asset_url: '/static/test_folder/clip1.mp4',
            title: 'Clip 1',
            duration: 30
          } as any
        ]
      },
      global: {
        stubs: {
          Icon: {
            template: '<span class="icon-stub" :data-name="$attrs.name"></span>'
          },
          Transition: false
        }
      }
    });

    expect(wrapper.text()).toContain('Ready');
  });

  it('toggles saved hook on bookmark click and prevents modal opening', async () => {
    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: 'http://localhost:8000/static/test_folder/preview.mp4',
        readyClips: []
      },
      global: {
        stubs: {
          Icon: {
            template: '<span class="icon-stub" :data-name="$attrs.name"></span>'
          },
          Transition: false
        }
      }
    });

    const bookmarkBtns = wrapper.findAll('button[aria-label="Bookmark Hook"]');
    expect(bookmarkBtns.length).toBeGreaterThan(0);

    // First hook in mockState is in savedHooks, but doesn't have _id so it calls saveHook for non-saved hooks
    // Second hook (idx 1) is not saved
    await bookmarkBtns[1]!.trigger('click');
    expect(mockState.saveHook).toHaveBeenCalledTimes(1);

    // Modal should not open
    const vm = wrapper.vm as any;
    expect(vm.selectedModalHook).toBeNull();
  });

  it('renders streamlined card body with theme, quote, timestamp range, and preview CTA', () => {
    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: 'http://localhost:8000/static/test_folder/preview.mp4',
        readyClips: []
      },
      global: {
        stubs: {
          Icon: {
            template: '<span class="icon-stub" :data-name="$attrs.name"></span>'
          },
          Transition: false
        }
      }
    });

    expect(wrapper.text()).toContain('How AI Automation Works');
    expect(wrapper.text()).toContain(
      'We built an agent that automates the entire workflow seamlessly.'
    );
    expect(wrapper.text()).toContain('00:08');
    expect(wrapper.text()).toContain('00:40');
    expect(wrapper.text()).toContain('Preview Segment');
    expect(wrapper.text()).toContain(
      'Select a hook to stream a preview or cut it for the editor.'
    );
    expect(wrapper.text()).not.toContain('720p');
  });

  it('renders saved hooks tab with amber styling and active bookmark state', async () => {
    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: 'http://localhost:8000/static/test_folder/preview.mp4',
        readyClips: []
      },
      global: {
        stubs: {
          Icon: {
            template: '<span class="icon-stub" :data-name="$attrs.name"></span>'
          },
          Transition: {
            template: '<div><slot /></div>'
          }
        }
      }
    });

    // Click Saved Hooks tab
    const vm = wrapper.vm as any;
    vm.activeTab = 'saved';
    await wrapper.vm.$nextTick();

    const text = wrapper.text();
    expect(text).toContain('SAVED 01');
    expect(text).toContain('How AI Automation Works');
  });

  it('resolves local full.mp4 fallback url from folderName when hasLocalVideo is true and previewVideoUrl is null', async () => {
    mockState.videoUrl.value = null;
    mockState.folderName.value = 'fallback_folder';
    mockState.hasLocalVideo.value = true;

    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: null,
        readyClips: []
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    const cards = wrapper.findAll('[data-testid="hook-result-card"]');
    expect(cards.length).toBeGreaterThan(0);
    await cards[0]!.trigger('click');
    await wrapper.vm.$nextTick();

    const modalVideo = wrapper.find('[data-testid="modal-video-element"]');
    expect(modalVideo.exists()).toBe(true);
    expect(modalVideo.attributes('controls')).toBeUndefined();
    expect(modalVideo.attributes('src')).toBe(
      'http://localhost:8765/assets/sources/fallback_folder/full.mp4'
    );
  });

  it('never mounts card video elements when hasLocalVideo is false and previewVideoUrl is null', async () => {
    mockState.videoUrl.value = null;
    mockState.hasLocalVideo.value = false;
    mockState.videoId.value = 'yt_stream_99';

    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: null,
        readyClips: []
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    expect(
      wrapper.find('[data-testid="hook-card-fallback-video"]').exists()
    ).toBe(false);
    expect(wrapper.find('[data-testid="hook-card-hover-video"]').exists()).toBe(
      false
    );
    expect(wrapper.text()).not.toContain('Caching HD Source');
    expect(wrapper.text()).not.toContain('HD Ready');
  });

  it('displays stream error recovery UI when video triggers an error event', async () => {
    mockState.videoUrl.value =
      'http://localhost:8000/assets/sources/broken/full.mp4';

    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: 'http://localhost:8000/assets/sources/broken/full.mp4',
        readyClips: []
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    const cards = wrapper.findAll('[data-testid="hook-result-card"]');
    expect(cards.length).toBeGreaterThan(0);
    await cards[0]!.trigger('click');
    await wrapper.vm.$nextTick();

    const modalVideo = wrapper.find('[data-testid="modal-video-element"]');
    expect(modalVideo.exists()).toBe(true);

    // Trigger video error on modal video
    await modalVideo.trigger('error');
    await wrapper.vm.$nextTick();

    expect(wrapper.find('[data-testid="modal-stream-error"]').exists()).toBe(
      true
    );
    expect(wrapper.text()).toContain('Stream preview unavailable');
  });

  it('renders Two-Tier Hook Timing Slider with Full Video Overview and Zoomed Window', async () => {
    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: 'http://localhost:8000/static/test_folder/preview.mp4',
        readyClips: []
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.selectedModalHook = { ...mockState.hooks.value[0] };
    vm.showAdjustDuration = true;
    await wrapper.vm.$nextTick();

    expect(wrapper.text()).toContain('Full Video Overview');
    expect(wrapper.text()).toContain('Adjust Hook Boundaries');
    expect(wrapper.text()).toContain('Zoomed Window');
    expect(wrapper.text()).toContain('Clip Duration: 00:32');
    expect(wrapper.find('#modal-hook-slider').exists()).toBe(true);
  });

  it('synchronizes start and end input strings reactively during slider dragging', async () => {
    const wrapper = mount(HookResultsGallery, {
      attachTo: document.body,
      props: {
        previewVideoUrl: 'http://localhost:8000/static/test_folder/preview.mp4',
        readyClips: []
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.selectedModalHook = { ...mockState.hooks.value[0], start: 10, end: 40 };
    vm.showAdjustDuration = true;
    await wrapper.vm.$nextTick();

    // Verify initial input strings (safetyBuffer = 2, so start is 10 - 2 = 8s -> 00:08)
    expect(vm.startInputStr).toBe('00:08');
    expect(vm.endInputStr).toBe('00:40');

    // Start dragging end handle
    vm.startDrag('end');
    expect(vm.dragInitialEnd).toBe(40);

    const sliderEl =
      vm.modalHookSliderRef || document.getElementById('modal-hook-slider');
    expect(sliderEl).toBeTruthy();
    if (sliderEl) {
      vi.spyOn(sliderEl, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        width: 100,
        top: 0,
        bottom: 20,
        right: 100,
        height: 20,
        x: 0,
        y: 0,
        toJSON: () => {}
      });
    }

    // Set micro window manually for deterministic test: 0 to 100s
    vm.microWindowStart = 0;
    vm.microWindowEnd = 100;

    // Drag to 60% of micro duration (60s)
    const mouseMoveEvent = new MouseEvent('mousemove', { clientX: 60 });
    window.dispatchEvent(mouseMoveEvent);

    const modalVm = wrapper.findComponent(CinematicHookPreviewModal)
      .vm as unknown as { currentHook: Hook };
    expect(modalVm.currentHook.end).toBe(60);
    expect(vm.selectedModalHook.end).toBe(40);
    // endInputStr must be synchronized in real time!
    expect(vm.endInputStr).toBe('01:00');

    // Drag start handle to 20% (20s)
    vm.startDrag('start');
    const mouseMoveStartEvent = new MouseEvent('mousemove', { clientX: 20 });
    window.dispatchEvent(mouseMoveStartEvent);

    // startInputStr must be synchronized in real time!
    expect(vm.startInputStr).toBe('00:20');
    expect(modalVm.currentHook.start).toBe(22); // 20 + safetyBuffer 2
    expect(vm.selectedModalHook.start).toBe(10);
    wrapper.unmount();
  });

  it('preserves Playhead when extending end time inside bounds and loops at new end', async () => {
    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl:
          'http://localhost:8000/assets/sources/test_folder/full.mp4',
        readyClips: []
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.selectedModalHook = { ...mockState.hooks.value[0], start: 10, end: 40 };
    vm.showAdjustDuration = true;
    await wrapper.vm.$nextTick();

    const videoEl = wrapper.find('[data-testid="modal-video-element"]')
      .element as HTMLVideoElement;
    let currentTime = 10;
    Object.defineProperty(videoEl, 'currentTime', {
      configurable: true,
      get: () => currentTime,
      set: (val: number) => {
        currentTime = val;
      }
    });
    const mockPlay = vi.spyOn(videoEl, 'play').mockImplementation(async () => {
      Object.defineProperty(videoEl, 'paused', {
        configurable: true,
        writable: true,
        value: false
      });
      videoEl.dispatchEvent(new Event('playing'));
    });

    // Simulate active playback and advance Playhead to 22s inside [8, 40)
    videoEl.dispatchEvent(new Event('loadedmetadata'));
    await Promise.resolve();
    currentTime = 22;
    videoEl.dispatchEvent(new Event('timeupdate'));
    await wrapper.vm.$nextTick();
    mockPlay.mockClear();

    // User starts dragging end from 40s
    vm.startDrag('end');
    expect(vm.dragInitialEnd).toBe(40);

    // Extend end to 65s on the modal draft
    const modalVm = wrapper.findComponent(CinematicHookPreviewModal)
      .vm as unknown as { currentHook: Hook };
    modalVm.currentHook.end = 65;
    vm.stopDragging();

    // Must preserve Playhead at 22s and keep playing forward without dead preview state
    expect(currentTime).toBe(22);
    expect(videoEl.paused).toBe(false);

    // When video reaches new end (65s), player timeupdate loops back to effectiveStart (10 - 2 = 8s)
    currentTime = 65;
    videoEl.dispatchEvent(new Event('timeupdate'));

    expect(currentTime).toBe(8);
  });

  it('preserves Playhead when shortened end still covers it and loops to start when shortened past Playhead', async () => {
    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl:
          'http://localhost:8000/assets/sources/test_folder/full.mp4',
        readyClips: []
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.selectedModalHook = { ...mockState.hooks.value[0], start: 10, end: 40 };
    vm.showAdjustDuration = true;
    await wrapper.vm.$nextTick();

    const videoEl = wrapper.find('[data-testid="modal-video-element"]')
      .element as HTMLVideoElement;
    let currentTime = 10;
    Object.defineProperty(videoEl, 'currentTime', {
      configurable: true,
      get: () => currentTime,
      set: (val: number) => {
        currentTime = val;
      }
    });
    const mockPlay = vi.spyOn(videoEl, 'play').mockImplementation(async () => {
      Object.defineProperty(videoEl, 'paused', {
        configurable: true,
        writable: true,
        value: false
      });
      videoEl.dispatchEvent(new Event('playing'));
    });

    // 1. While playing at 22s: shorten end to 30s -> stays at 22s and plays forward
    videoEl.dispatchEvent(new Event('loadedmetadata'));
    await Promise.resolve();
    currentTime = 22;
    videoEl.dispatchEvent(new Event('timeupdate'));
    await wrapper.vm.$nextTick();
    mockPlay.mockClear();

    vm.startDrag('end');
    expect(vm.dragInitialEnd).toBe(40);

    const modalVm = wrapper.findComponent(CinematicHookPreviewModal)
      .vm as unknown as { currentHook: Hook };
    modalVm.currentHook.end = 30;
    vm.stopDragging();

    expect(currentTime).toBe(22);
    expect(videoEl.paused).toBe(false);

    // 2. While paused at 22s: shorten end past Playhead to 20s -> loops to effectiveStart (8s) and stays paused
    vi.spyOn(videoEl, 'pause').mockImplementation(() => {
      Object.defineProperty(videoEl, 'paused', {
        configurable: true,
        writable: true,
        value: true
      });
      videoEl.dispatchEvent(new Event('pause'));
    });
    await wrapper.find('[data-testid="player-play-btn"]').trigger('click');
    mockPlay.mockClear();

    vm.startDrag('end');
    modalVm.currentHook.end = 20;
    vm.stopDragging();

    expect(currentTime).toBe(8);
    expect(videoEl.paused).toBe(true);
    expect(mockPlay).not.toHaveBeenCalled();
  });

  it('prevents runaway window expansion and sensitivity explosion when scrubbing near slider boundary', async () => {
    const wrapper = mount(HookResultsGallery, {
      attachTo: document.body,
      props: {
        previewVideoUrl: 'http://localhost:8000/static/test_folder/preview.mp4',
        readyClips: []
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.selectedModalHook = { ...mockState.hooks.value[0], start: 10, end: 40 };
    vm.showAdjustDuration = true;
    await wrapper.vm.$nextTick();

    const sliderEl =
      vm.modalHookSliderRef || document.getElementById('modal-hook-slider');
    if (sliderEl) {
      vi.spyOn(sliderEl, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        width: 100,
        top: 0,
        bottom: 20,
        right: 100,
        height: 20,
        x: 0,
        y: 0,
        toJSON: () => {}
      });
    }

    // Initial micro window: 0 to 70s
    vm.microWindowStart = 0;
    vm.microWindowEnd = 70;

    vm.startDrag('end');

    // Drag to right edge (clientX = 99) 3 times consecutively (simulating small mouse jitter at the edge)
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 99 }));
    const firstWindowEnd = vm.microWindowEnd;

    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 99 }));
    const secondWindowEnd = vm.microWindowEnd;

    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 99 }));
    const thirdWindowEnd = vm.microWindowEnd;

    // Window must NOT runaway expand on consecutive events at the same position!
    expect(secondWindowEnd).toBe(firstWindowEnd);
    expect(thirdWindowEnd).toBe(firstWindowEnd);

    vm.stopDragging();
    wrapper.unmount();
  });

  it('activates edge auto-scroll when dragging near boundary and scrolls smoothly', async () => {
    const wrapper = mount(HookResultsGallery, {
      attachTo: document.body,
      props: {
        previewVideoUrl: 'http://localhost:8000/static/test_folder/preview.mp4',
        readyClips: []
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.selectedModalHook = { ...mockState.hooks.value[0], start: 10, end: 40 };
    vm.showAdjustDuration = true;
    await wrapper.vm.$nextTick();

    const sliderEl =
      vm.modalHookSliderRef || document.getElementById('modal-hook-slider');
    if (sliderEl) {
      vi.spyOn(sliderEl, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        width: 100,
        top: 0,
        bottom: 20,
        right: 100,
        height: 20,
        x: 0,
        y: 0,
        toJSON: () => {}
      });
    }

    vm.microWindowStart = 0;
    vm.microWindowEnd = 70;

    vm.startDrag('end');

    // Drag to right edge (clientX = 99)
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 99 }));
    expect(vm.edgeScrollDirection).toBe(1);

    // Simulate stepEdgeAutoScroll frame advancing by 100ms
    vm.stepEdgeAutoScroll(1000);
    vm.stepEdgeAutoScroll(1100);

    // End boundary should have advanced smoothly on the modal draft without mutating selectedModalHook
    const modalVm = wrapper.findComponent(CinematicHookPreviewModal)
      .vm as unknown as { currentHook: Hook };
    expect(modalVm.currentHook.end).toBeGreaterThan(69);
    expect(vm.selectedModalHook.end).toBe(40);

    // Move back to middle (clientX = 50)
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 50 }));
    expect(vm.edgeScrollDirection).toBe(0);

    vm.stopDragging();
    wrapper.unmount();
  });

  function installMockIO(): {
    observed: Element[];
    triggerIntersection: (
      entries: Array<{ target: Element; isIntersecting: boolean }>
    ) => void;
  } {
    let observerCb: IntersectionObserverCallback | null = null;
    const observed: Element[] = [];
    class MockIO implements IntersectionObserver {
      readonly root = null;
      readonly rootMargin = '200px 0px';
      readonly scrollMargin = '0px';
      readonly thresholds = [0];
      constructor(cb: IntersectionObserverCallback) {
        observerCb = cb;
      }
      observe(el: Element): void {
        observed.push(el);
      }
      unobserve(): void {}
      disconnect(): void {}
      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
    }
    vi.stubGlobal('IntersectionObserver', MockIO);
    return {
      observed,
      triggerIntersection(entries) {
        observerCb!(
          entries.map(e => e as IntersectionObserverEntry),
          {} as IntersectionObserver
        );
      }
    };
  }

  it('uses lazy/async thumbnails without eager videos and falls back to viewport-gated video on image error', async () => {
    const { observed, triggerIntersection } = installMockIO();

    mockState.hooks.value = [
      {
        ...defaultHooks[0]!,
        thumbnail_url: '/assets/thumbs/hook1.jpg'
      } as (typeof defaultHooks)[number] & { thumbnail_url?: string }
    ];

    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: 'http://localhost:8000/static/test_folder/preview.mp4',
        readyClips: []
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' },
          Transition: false
        }
      }
    });
    await nextTick();

    const img = wrapper.find('img');
    expect(img.exists()).toBe(true);
    expect(img.attributes('loading')).toBe('lazy');
    expect(img.attributes('decoding')).toBe('async');
    expect(
      wrapper.find('[data-testid="hook-card-fallback-video"]').exists()
    ).toBe(false);
    expect(observed).toHaveLength(0);

    // Trigger image error -> registers with IO, stays deferred until intersecting
    await img.trigger('error');
    await nextTick();
    expect(observed).toHaveLength(1);
    expect(
      wrapper.find('[data-testid="hook-card-fallback-video"]').exists()
    ).toBe(false);

    triggerIntersection([{ target: observed[0]!, isIntersecting: true }]);
    await nextTick();
    const fallback = wrapper.find('[data-testid="hook-card-fallback-video"]');
    expect(fallback.exists()).toBe(true);
    expect(fallback.attributes('preload')).toBe('metadata');

    // Trigger fallback video error -> cleared cleanly when hooks update on same video URL
    await fallback.trigger('error');
    await nextTick();
    expect(
      wrapper.find('[data-testid="hook-card-fallback-video"]').exists()
    ).toBe(false);

    mockState.hooks.value = [{ ...defaultHooks[1]! }];
    await nextTick();
    triggerIntersection([
      { target: observed[observed.length - 1]!, isIntersecting: true }
    ]);
    await nextTick();
    expect(
      wrapper.find('[data-testid="hook-card-fallback-video"]').exists()
    ).toBe(true);
    wrapper.unmount();
  });

  it('defers missing-thumbnail fallback videos until intersection and only mounts intersecting cards', async () => {
    const { observed, triggerIntersection } = installMockIO();

    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: 'http://localhost:8000/static/test_folder/preview.mp4',
        readyClips: []
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' },
          Transition: false
        }
      }
    });
    await nextTick();

    expect(observed).toHaveLength(3);
    expect(
      wrapper.findAll('[data-testid="hook-card-fallback-video"]')
    ).toHaveLength(0);

    triggerIntersection([{ target: observed[0]!, isIntersecting: true }]);
    await nextTick();
    expect(
      wrapper.findAll('[data-testid="hook-card-fallback-video"]')
    ).toHaveLength(1);
    wrapper.unmount();
  });

  it('plays hover video preview from card hover after 150ms intent, loops within hook bounds, and stops when modal opens', async () => {
    vi.useFakeTimers();
    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: 'http://localhost:8000/static/test_folder/preview.mp4',
        readyClips: []
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' },
          Transition: false
        }
      }
    });

    const cards = wrapper.findAll('[data-testid="hook-result-card"]');
    expect(cards).toHaveLength(3);

    await cards[0]!.trigger('mouseenter');
    vi.advanceTimersByTime(140);
    await nextTick();
    expect(wrapper.find('[data-testid="hook-card-hover-video"]').exists()).toBe(
      false
    );

    vi.advanceTimersByTime(20);
    await nextTick();
    const hoverVideo = wrapper.find('[data-testid="hook-card-hover-video"]');
    expect(hoverVideo.exists()).toBe(true);

    const videoEl = hoverVideo.element as HTMLVideoElement;
    const playSpy = vi.fn().mockResolvedValue(undefined);
    const pauseSpy = vi.fn();
    let currentTimeVal = 0;
    Object.defineProperty(videoEl, 'play', {
      configurable: true,
      value: playSpy
    });
    Object.defineProperty(videoEl, 'pause', {
      configurable: true,
      value: pauseSpy
    });
    Object.defineProperty(videoEl, 'currentTime', {
      configurable: true,
      get: () => currentTimeVal,
      set: (v: number) => {
        currentTimeVal = v;
      }
    });

    await hoverVideo.trigger('canplay');
    expect(playSpy).toHaveBeenCalledTimes(1);
    expect(currentTimeVal).toBe(8); // hook.start (10) - startSafetyBuffer (2)

    currentTimeVal = 40.2;
    await hoverVideo.trigger('timeupdate');
    expect(currentTimeVal).toBe(8);

    // Opening modal via card click clears active hover preview
    await cards[0]!.trigger('click');
    await nextTick();
    expect(wrapper.find('[data-testid="hook-card-hover-video"]').exists()).toBe(
      false
    );
    expect(pauseSpy).toHaveBeenCalled();

    wrapper.unmount();
  });

  it('retains thumbnail error state on cloned hook poll refresh until thumbnail_url changes', async () => {
    installMockIO();

    mockState.hooks.value = [
      {
        ...defaultHooks[0]!,
        thumbnail_url: '/assets/thumbs/hook1.jpg'
      } as (typeof defaultHooks)[number] & { thumbnail_url?: string }
    ];

    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: 'http://localhost:8000/static/test_folder/preview.mp4',
        readyClips: []
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' },
          Transition: false
        }
      }
    });
    await nextTick();

    const initialImg = wrapper.find('img');
    expect(initialImg.exists()).toBe(true);
    await initialImg.trigger('error');
    await nextTick();
    expect(wrapper.find('img').exists()).toBe(false);

    // Cloned hook object from polling with identical broken thumbnail_url keeps error state
    mockState.hooks.value = [
      {
        ...defaultHooks[0]!,
        thumbnail_url: '/assets/thumbs/hook1.jpg',
        virality_reason: 'Refreshed poll metadata'
      } as (typeof defaultHooks)[number] & { thumbnail_url?: string }
    ];
    await nextTick();
    expect(wrapper.find('img').exists()).toBe(false);

    // Updating thumbnail_url clears thumbnail error and renders new image
    mockState.hooks.value = [
      {
        ...defaultHooks[0]!,
        thumbnail_url: '/assets/thumbs/hook1-v2.jpg'
      } as (typeof defaultHooks)[number] & { thumbnail_url?: string }
    ];
    await nextTick();
    const updatedImg = wrapper.find('img');
    expect(updatedImg.exists()).toBe(true);
    expect(updatedImg.attributes('src')).toBe(
      'http://localhost:8765/assets/thumbs/hook1-v2.jpg'
    );

    wrapper.unmount();
  });

  it('prefers matched Ready Clip 1080p thumbnail_url and falls back to hook thumbnail on error', async () => {
    installMockIO();

    mockState.hooks.value = [
      {
        ...defaultHooks[0]!,
        start: 10,
        end: 40,
        thumbnail_url: '/assets/sources/test_folder/thumb_10.jpg'
      } as (typeof defaultHooks)[number] & { thumbnail_url?: string },
      {
        ...defaultHooks[1]!,
        start: 50,
        end: 80,
        thumbnail_url: '/assets/sources/test_folder/thumb_50.jpg?v=1700000999'
      } as (typeof defaultHooks)[number] & { thumbnail_url?: string }
    ];

    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: null,
        readyClips: [
          {
            clip_id: '8_40_How_AI_Automation_Works',
            folder_name: 'test_folder',
            title: 'Test Video',
            theme: 'How AI Automation Works',
            duration: 32,
            mtime: 1700000000,
            asset_url:
              '/assets/clips/test_folder/8_40_How_AI_Automation_Works/video.mp4',
            thumbnail_url:
              '/assets/clips/test_folder/8_40_How_AI_Automation_Works/thumbnail.jpg'
          },
          {
            clip_id: '48_80_Legacy_Poster',
            folder_name: 'test_folder',
            title: 'Test Video',
            theme: 'The Secret to Growth',
            duration: 32,
            mtime: 1700000001,
            asset_url:
              '/assets/clips/test_folder/48_80_Legacy_Poster/video.mp4',
            thumbnail_url:
              '/assets/clips/test_folder/48_80_Legacy_Poster/poster.jpg'
          }
        ]
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' },
          Transition: false
        }
      }
    });
    await nextTick();

    const imgs = wrapper.findAll('img');
    expect(imgs[0]?.attributes('src')).toBe(
      'http://localhost:8765/assets/clips/test_folder/8_40_How_AI_Automation_Works/thumbnail.jpg'
    );
    // Legacy poster.jpg must not override the upgraded 720p Hook Thumbnail
    expect(imgs[1]?.attributes('src')).toBe(
      'http://localhost:8765/assets/sources/test_folder/thumb_50.jpg?v=1700000999'
    );

    // If Ready Clip thumbnail errors, falls back cleanly to hook storyboard/720p thumbnail
    await imgs[0]!.trigger('error');
    await nextTick();
    expect(wrapper.findAll('img')[0]?.attributes('src')).toBe(
      'http://localhost:8765/assets/sources/test_folder/thumb_10.jpg'
    );

    wrapper.unmount();
  });

  it('updates rendered thumbnail src in place when hook receives cache-busted ?v= query param', async () => {
    installMockIO();

    mockState.hooks.value = [
      {
        ...defaultHooks[0]!,
        start: 10,
        end: 40,
        thumbnail_url: '/assets/sources/test_folder/thumb_10.jpg'
      } as (typeof defaultHooks)[number] & { thumbnail_url?: string }
    ];

    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: null,
        readyClips: []
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' },
          Transition: false
        }
      }
    });
    await nextTick();

    expect(wrapper.find('img').attributes('src')).toBe(
      'http://localhost:8765/assets/sources/test_folder/thumb_10.jpg'
    );

    mockState.hooks.value = [
      {
        ...defaultHooks[0]!,
        start: 10,
        end: 40,
        thumbnail_url: '/assets/sources/test_folder/thumb_10.jpg?v=1700000456'
      } as (typeof defaultHooks)[number] & { thumbnail_url?: string }
    ];
    await nextTick();

    expect(wrapper.find('img').attributes('src')).toBe(
      'http://localhost:8765/assets/sources/test_folder/thumb_10.jpg?v=1700000456'
    );

    wrapper.unmount();
  });

  it('forwards optional extract options from preview modal open-in-editor through select-hook', async () => {
    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: null,
        readyClips: []
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' },
          Transition: false,
          CinematicHookPreviewModal: {
            name: 'CinematicHookPreviewModal',
            props: ['modelValue', 'hook'],
            template: '<div data-testid="modal-stub"></div>'
          }
        }
      }
    });

    const modal = wrapper.findComponent({ name: 'CinematicHookPreviewModal' });
    const hook = defaultHooks[0]!;
    const opts = {
      replaceClipId: '8_40_How_AI_Automation_Works',
      hookBoundsUpdate: {
        previousStart: 10,
        previousEnd: 40,
        start: 8,
        end: 40,
        originalStart: 10,
        originalEnd: 40
      }
    };

    modal.vm.$emit('open-in-editor', hook, opts);
    await nextTick();
    modal.vm.$emit('open-in-editor', hook);
    await nextTick();

    const emitted = wrapper.emitted('select-hook');
    expect(emitted).toHaveLength(2);
    expect(emitted![0]).toEqual([hook, opts]);
    expect(emitted![1]).toEqual([hook]);

    wrapper.unmount();
  });

  it('displays derived cut bounds and duration matching the preview modal and ready clip', async () => {
    mockState.hooks.value = [
      {
        start: 2620,
        end: 2629,
        theme: 'Debat 26 Jam Nonstop Lawan Netizen Sampai Masuk Psikolog',
        transcript_quote: 'Shortened hook quote.',
        virality_score: 95,
        virality_reason: 'High emotional engagement.'
      }
    ];
    mockState.startSafetyBuffer.value = 2;

    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: null,
        readyClips: [
          {
            folder_name: 'test_folder',
            clip_id:
              '2618_2629_Debat_26_Jam_Nonstop_Lawan_Netizen_Sampai_Masuk_Ps',
            duration: 11
          }
        ]
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' },
          Transition: false
        }
      }
    });

    const card = wrapper.find('[data-testid="hook-result-card"]');
    expect(card.text()).toContain('(11s)');
    expect(card.text()).toContain('43:38');
    expect(card.text()).toContain('43:49');
    expect(card.text()).toContain('Ready');

    await card.trigger('click');
    await nextTick();

    const modalText = wrapper.text();
    expect(modalText).toContain('43:38 - 43:49');
    expect(modalText).toContain('(11s)');

    wrapper.unmount();
  });

  it('renders captionless virality rationale without quotes and displays discovery signal badges', () => {
    mockState.hooks.value = [
      {
        start: 12,
        end: 19,
        theme: '1v4 Ace Finish',
        transcript_quote: '',
        virality_score: 96,
        virality_reason:
          'Huge audio spike and replay peak on final clutch kill.',
        signal_badges: ['audio_peak', 'most_replayed']
      }
    ];
    mockState.startSafetyBuffer.value = 0;

    const wrapper = mount(HookResultsGallery, {
      props: {
        previewVideoUrl: null,
        readyClips: []
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' },
          Transition: false
        }
      }
    });

    const card = wrapper.find('[data-testid="hook-result-card"]');
    const badges = card.find('[data-testid="hook-signal-badges"]');
    expect(badges.exists()).toBe(true);
    expect(badges.text()).toContain('Audio Peak');
    expect(badges.text()).toContain('Most Replayed');

    const summary = card.find('[data-testid="hook-captionless-summary"]');
    expect(summary.exists()).toBe(true);
    expect(summary.text()).toBe(
      'Huge audio spike and replay peak on final clutch kill.'
    );
    expect(card.text()).not.toContain('No transcript quote available');

    wrapper.unmount();
  });
});
