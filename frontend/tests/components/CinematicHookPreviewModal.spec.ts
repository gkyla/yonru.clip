// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import CinematicHookPreviewModal from '../../app/components/home/CinematicHookPreviewModal.vue';
import { defineComponent, h, nextTick, ref } from 'vue';
import type { CachedVideo, Hook } from '../../app/types/clipper';
import { useCachedLibrary } from '../../app/composables/useCachedLibrary';

const mockState = {
  savedHooks: ref<Hook[]>([
    {
      start: 10,
      end: 40,
      theme: 'Saved Viral Hook',
      transcript_quote: 'Saved quote here.',
      virality_score: 95,
      virality_reason: 'High intrigue hook.',
      _id: 'saved_1'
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
    'http://localhost:8000/assets/sources/test_folder/full.mp4'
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

describe('CinematicHookPreviewModal Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockState.videoId.value = null;
    mockState.hasLocalVideo.value = true;
    mockState.videoUrl.value =
      'http://localhost:8000/assets/sources/test_folder/full.mp4';
    mockState.videoDuration.value = 300;
    mockState.startSafetyBuffer.value = 2;
    mockState.savedHooks.value = [
      {
        start: 10,
        end: 40,
        theme: 'Saved Viral Hook',
        transcript_quote: 'Saved quote here.',
        virality_score: 95,
        virality_reason: 'High intrigue hook.',
        _id: 'saved_1'
      }
    ];
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const sampleHook: Hook = {
    start: 10,
    end: 40,
    theme: 'How AI Automation Works',
    transcript_quote:
      'We built an agent that automates the entire workflow seamlessly.',
    virality_score: 95,
    virality_reason: 'High intrigue hook with strong value proposition.'
  };

  it('renders modal dialog when modelValue is true and displays hook details', async () => {
    const wrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: true,
        hook: sampleHook,
        videoUrl:
          'http://localhost:8000/assets/sources/test_folder/preview.mp4',
        videoTitle: 'Test Video Masterclass'
      },
      global: {
        stubs: {
          Icon: {
            template: '<span class="icon-stub" :data-name="$attrs.name"></span>'
          },
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: {
            template: '<div id="modal-hook-slider">SliderStub</div>'
          }
        }
      }
    });

    expect(wrapper.text()).toContain('How AI Automation Works');
    expect(wrapper.text()).toContain('VIRAL SCORE: 95/100');
    expect(wrapper.text()).toContain('Go to Editor');
    expect(wrapper.find('video').exists()).toBe(true);
  });

  it('does not render when modelValue is false', async () => {
    const wrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: false,
        hook: sampleHook
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    expect(wrapper.find('video').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('How AI Automation Works');
  });

  it('emits update:modelValue with false when clicking close button or backdrop', async () => {
    const wrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: true,
        hook: sampleHook,
        videoUrl: 'http://localhost:8000/assets/sources/test_folder/preview.mp4'
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: true
        }
      }
    });

    // Close button
    const closeBtn = wrapper.find('button[aria-label="Close modal"]');
    if (closeBtn.exists()) {
      await closeBtn.trigger('click');
    } else {
      // Find button with ri:close-line icon
      const buttons = wrapper.findAll('button');
      await buttons[0]!.trigger('click');
    }
    expect(wrapper.emitted('update:modelValue')).toBeTruthy();
    expect(wrapper.emitted('update:modelValue')![0]).toEqual([false]);
  });

  it('switches between Virality Breakdown and Transcript Quote tabs', async () => {
    const wrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: true,
        hook: sampleHook,
        videoUrl: 'http://localhost:8000/assets/sources/test_folder/preview.mp4'
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: true
        }
      }
    });

    // Default tab is Virality Breakdown
    expect(wrapper.text()).toContain('Virality Analysis');
    expect(wrapper.text()).toContain(
      'High intrigue hook with strong value proposition.'
    );

    // Switch to Transcript Quote
    const quoteTabBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Transcript Quote'));
    expect(quoteTabBtn).toBeDefined();
    await quoteTabBtn!.trigger('click');

    expect(wrapper.text()).toContain('Spoken Dialog');
    expect(wrapper.text()).toContain(
      'We built an agent that automates the entire workflow seamlessly.'
    );
  });

  it('emits openInEditor and closes modal when clicking Go to Editor button', async () => {
    const wrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: true,
        hook: sampleHook,
        videoUrl: 'http://localhost:8000/assets/sources/test_folder/preview.mp4'
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: true
        }
      }
    });

    const goToEditorBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Go to Editor'));
    expect(goToEditorBtn).toBeDefined();
    await goToEditorBtn!.trigger('click');

    expect(wrapper.emitted('openInEditor')).toBeTruthy();
    expect(wrapper.emitted('openInEditor')![0]![0]).toMatchObject({
      theme: 'How AI Automation Works'
    });
    expect(wrapper.emitted('update:modelValue')).toBeTruthy();
    expect(wrapper.emitted('update:modelValue')![0]).toEqual([false]);
  });

  it('emits saveHook when unsaved hook bookmark is clicked and removeSavedHook when saved', async () => {
    const unsavedHook: Hook = {
      start: 50,
      end: 80,
      theme: 'Unsaved Viral Hook',
      virality_score: 88
    };

    const wrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: true,
        hook: unsavedHook,
        videoUrl: 'http://localhost:8000/assets/sources/test_folder/preview.mp4'
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: true
        }
      }
    });

    const bookmarkBtn = wrapper.find(
      'button[aria-label="Toggle Bookmark Hook"]'
    );
    if (bookmarkBtn.exists()) {
      await bookmarkBtn.trigger('click');
    } else {
      // Find bookmark button in modal header
      const btn = wrapper
        .findAll('button')
        .find(
          b =>
            b.attributes('title')?.includes('Bookmark') ||
            b.classes().includes('text-slate-400')
        );
      await btn!.trigger('click');
    }

    expect(wrapper.emitted('saveHook')).toBeTruthy();
    expect(wrapper.emitted('saveHook')![0]![0]).toMatchObject({
      theme: 'Unsaved Viral Hook'
    });

    // Now test with already saved hook
    const savedWrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: true,
        hook: mockState.savedHooks.value[0]!,
        videoUrl: 'http://localhost:8000/assets/sources/test_folder/preview.mp4'
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: true
        }
      }
    });

    const savedBookmarkBtn = savedWrapper.find(
      'button[aria-label="Toggle Bookmark Hook"]'
    );
    if (savedBookmarkBtn.exists()) {
      await savedBookmarkBtn.trigger('click');
    } else {
      const btn = savedWrapper
        .findAll('button')
        .find(
          b =>
            b.attributes('title')?.includes('Bookmark') ||
            b.classes().includes('text-slate-400') ||
            b.classes().includes('text-amber-400')
        );
      await btn!.trigger('click');
    }

    expect(savedWrapper.emitted('removeSavedHook')).toBeTruthy();
    expect(savedWrapper.emitted('removeSavedHook')![0]![0]).toMatchObject({
      theme: 'Saved Viral Hook'
    });
  });

  it('toggles floating timing adjustment popover and modifies start/end via arrow keys', async () => {
    const wrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: true,
        hook: {
          start: 12.0,
          end: 20.0,
          theme: 'Timing Test Hook',
          virality_score: 90
        },
        videoUrl: 'http://localhost:8000/assets/sources/test_folder/preview.mp4'
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: true
        }
      }
    });

    const vm = wrapper.vm as any;
    expect(vm.showAdjustDuration).toBe(false);

    // Click Adjust Start - End
    const adjustBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Adjust Start - End'));
    expect(adjustBtn).toBeDefined();
    await adjustBtn!.trigger('click');
    expect(vm.showAdjustDuration).toBe(true);

    const inputs = wrapper.findAll('input[type="text"]');
    expect(inputs.length).toBe(2);

    // Initial start input: 12 - 2 (buffer) = 10s => '00:10'
    const startInput = inputs[0]!;
    const endInput = inputs[1]!;

    await startInput.trigger('keydown.up');
    expect(vm.currentHook.start).toBe(13.0);
    expect(vm.startInputStr).toBe('00:11');

    await startInput.trigger('keydown.down');
    expect(vm.currentHook.start).toBe(12.0);
    expect(vm.startInputStr).toBe('00:10');

    await endInput.trigger('keydown.up');
    expect(vm.currentHook.end).toBe(21.0);
    expect(vm.endInputStr).toBe('00:21');

    await endInput.trigger('keydown.down');
    expect(vm.currentHook.end).toBe(20.0);
    expect(vm.endInputStr).toBe('00:20');
  });

  it('persists and restores audio volume in localStorage', async () => {
    const wrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: true,
        hook: sampleHook,
        videoUrl: 'http://localhost:8000/assets/sources/test_folder/full.mp4'
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: true
        }
      }
    });

    const video = wrapper.find('video');
    expect(video.exists()).toBe(true);
    const videoEl = video.element as HTMLVideoElement;

    videoEl.volume = 0.6;
    videoEl.muted = true;
    await video.trigger('volumechange');

    expect(localStorage.getItem('yonru_preview_volume')).toBe('0.6');
    expect(localStorage.getItem('yonru_preview_muted')).toBe('true');
  });

  it('renders 720p DASH proxy stream with shared control deck, handles error retry, and closes on Escape', async () => {
    mockState.videoUrl.value = null;
    mockState.hasLocalVideo.value = false;
    mockState.videoId.value = 'streamVid123';

    vi.stubGlobal(
      '$fetch',
      vi
        .fn()
        .mockRejectedValueOnce(new Error('Stream 403'))
        .mockResolvedValueOnce({
          video_id: 'streamVid123',
          mode: 'dash',
          video_url: '/api/stream/streamVid123/video',
          audio_url: '/api/stream/streamVid123/audio',
          width: 1280,
          height: 720
        })
    );

    const wrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: true,
        hook: sampleHook,
        videoId: 'streamVid123',
        hasLocalVideo: false
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: true
        }
      }
    });

    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="modal-stream-error"]').exists()).toBe(
        true
      );
    });
    expect(wrapper.text()).toContain('Watch on YouTube');
    expect(wrapper.text()).not.toContain('SD');

    await wrapper
      .find('[data-testid="modal-retry-stream-btn"]')
      .trigger('click');

    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="modal-audio-element"]').exists()).toBe(
        true
      );
    });
    expect(wrapper.find('[data-testid="studio-control-deck"]').exists()).toBe(
      true
    );
    expect(
      wrapper.find('[data-testid="modal-video-element"]').attributes('controls')
    ).toBeUndefined();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(wrapper.emitted('update:modelValue')?.pop()).toEqual([false]);
  });

  it('renders edge-to-edge full-width video stage inside the left pane without inset padding or rounded border', () => {
    const wrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: true,
        hook: sampleHook,
        videoUrl: 'http://localhost:8000/assets/sources/test_folder/full.mp4',
        posterUrl: 'http://localhost:8000/assets/sources/test_folder/thumb.jpg'
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: true
        }
      }
    });

    const stage = wrapper.find('[data-testid="modal-video-stage"]');
    expect(stage.exists()).toBe(true);
    expect(stage.classes()).toContain('w-full');
    expect(stage.classes()).toContain('h-full');
    expect(stage.classes()).not.toContain('rounded-xl');
    expect(stage.classes()).not.toContain('border');
    expect(stage.classes()).not.toContain('border-white/10');
    expect(stage.classes()).not.toContain('aspect-video');
    expect(stage.classes()).not.toContain('md:w-1/2');

    const columnClasses = (stage.element.parentElement?.className || '').split(
      /\s+/
    );
    expect(columnClasses).toContain('w-full');
    expect(columnClasses).toContain('md:w-1/2');
    expect(columnClasses).toContain('min-w-0');
    expect(columnClasses).not.toContain('p-3');
    expect(columnClasses).not.toContain('sm:p-4');

    const video = wrapper.find('[data-testid="modal-video-element"]');
    expect(video.classes()).toContain('block');
    expect(video.classes()).toContain('w-full');
    expect(video.classes()).toContain('h-full');
    expect(video.classes()).toContain('object-contain');

    const poster = wrapper.find('[data-testid="modal-video-poster"]');
    expect(poster.exists()).toBe(true);
    expect(poster.classes()).toContain('block');
    expect(poster.classes()).toContain('object-contain');
    expect(poster.classes()).not.toContain('object-cover');
  });

  interface ModalVm {
    microWindowStart: number;
    microWindowEnd: number;
    currentHook: Hook | null;
    startInputStr: string;
    endInputStr: string;
    modalCurrentTime: number;
  }

  function installMockMediaElement(
    el: HTMLMediaElement,
    initialTime = 10
  ): {
    writes: number[];
    getTime: () => number;
    setTimeDirect: (val: number) => void;
    setSeeking: (val: boolean) => void;
    playSpy: ReturnType<typeof vi.spyOn>;
    pauseSpy: ReturnType<typeof vi.spyOn>;
  } {
    let time = initialTime;
    let seeking = false;
    const writes: number[] = [];

    Object.defineProperty(el, 'currentTime', {
      configurable: true,
      get: () => time,
      set: (val: number) => {
        time = val;
        writes.push(val);
        seeking = true;
      }
    });
    Object.defineProperty(el, 'seeking', {
      configurable: true,
      get: () => seeking,
      set: (val: boolean) => {
        seeking = val;
      }
    });

    const playSpy = vi.spyOn(el, 'play').mockImplementation(async () => {
      Object.defineProperty(el, 'paused', {
        configurable: true,
        writable: true,
        value: false
      });
      el.dispatchEvent(new Event('playing'));
    });
    const pauseSpy = vi.spyOn(el, 'pause').mockImplementation(() => {
      Object.defineProperty(el, 'paused', {
        configurable: true,
        writable: true,
        value: true
      });
      el.dispatchEvent(new Event('pause'));
    });

    return {
      writes,
      getTime: () => time,
      setTimeDirect: (val: number) => {
        time = val;
      },
      setSeeking: (val: boolean) => {
        seeking = val;
      },
      playSpy,
      pauseSpy
    };
  }

  it('uses commit-on-release with zero seeks during drag, falls back to stream duration, and preserves play/pause state in DASH mode', async () => {
    mockState.videoUrl.value = null;
    mockState.hasLocalVideo.value = false;
    mockState.videoId.value = 'streamDur123';
    mockState.videoDuration.value = 0;

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({
        video_id: 'streamDur123',
        mode: 'dash',
        video_url: '/api/stream/streamDur123/video',
        audio_url: '/api/stream/streamDur123/audio',
        duration: 420
      })
    );

    const wrapper = mount(CinematicHookPreviewModal, {
      attachTo: document.body,
      props: {
        modelValue: true,
        hook: {
          start: 12,
          end: 40,
          theme: 'Streamed Timing Hook',
          virality_score: 92
        },
        videoId: 'streamDur123',
        hasLocalVideo: false
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="modal-audio-element"]').exists()).toBe(
        true
      );
    });

    const videoEl = wrapper.find('[data-testid="modal-video-element"]')
      .element as HTMLVideoElement;
    const audioEl = wrapper.find('[data-testid="modal-audio-element"]')
      .element as HTMLAudioElement;

    const vidCtl = installMockMediaElement(videoEl, 10);
    const audCtl = installMockMediaElement(audioEl, 10);

    // Finish initial metadata settle & start playback
    videoEl.dispatchEvent(new Event('loadedmetadata'));
    await wrapper.vm.$nextTick();
    vidCtl.setSeeking(false);
    audCtl.setSeeking(false);
    videoEl.dispatchEvent(new Event('seeked'));
    audioEl.dispatchEvent(new Event('seeked'));
    await Promise.resolve();
    await Promise.resolve();

    // Open Adjust Start - End and verify stream duration fallback (420s -> 07:00)
    const adjustBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Adjust Start - End'));
    await adjustBtn!.trigger('click');
    expect(wrapper.text()).toContain('Total Video: 07:00');

    const vm = wrapper.vm as unknown as ModalVm;
    const sliderEl = wrapper.find('#modal-hook-slider').element as HTMLElement;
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
    vm.microWindowStart = 0;
    vm.microWindowEnd = 100;

    // Advance Playhead to 22s inside [10, 40)
    vidCtl.setTimeDirect(22);
    audCtl.setTimeDirect(22);
    videoEl.dispatchEvent(new Event('timeupdate'));
    await wrapper.vm.$nextTick();
    expect(vm.modalCurrentTime).toBe(22);

    vidCtl.writes.length = 0;
    audCtl.writes.length = 0;
    vidCtl.playSpy.mockClear();
    audCtl.playSpy.mockClear();

    // Drag End handle from 40 to 50 -> pauses cleanly with ZERO seeks during drag
    await wrapper.find('[data-test="end-handle"]').trigger('mousedown');
    expect(
      wrapper.find('[data-testid="player-play-btn"]').attributes('aria-pressed')
    ).toBe('false');

    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 45 }));
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 50 }));
    await wrapper.vm.$nextTick();
    expect(wrapper.text()).toContain('50s');
    expect(vidCtl.writes).toEqual([]);
    expect(audCtl.writes).toEqual([]);

    // Release while Playhead (22) is inside [10, 50) -> ZERO seeks and resumes from 22s
    window.dispatchEvent(new MouseEvent('mouseup'));
    await Promise.resolve();
    expect(vidCtl.writes).toEqual([]);
    expect(audCtl.writes).toEqual([]);
    expect(vm.modalCurrentTime).toBe(22);
    expect(vidCtl.playSpy).toHaveBeenCalledTimes(1);
    expect(audCtl.playSpy).toHaveBeenCalledTimes(1);

    // Repeat drag while PAUSED -> still ZERO seeks and stays paused (play NOT called)
    await wrapper.find('[data-testid="player-play-btn"]').trigger('click');
    vidCtl.writes.length = 0;
    audCtl.writes.length = 0;
    vidCtl.playSpy.mockClear();
    audCtl.playSpy.mockClear();
    vm.microWindowStart = 0;
    vm.microWindowEnd = 100;

    await wrapper.find('[data-test="end-handle"]').trigger('mousedown');
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 60 }));
    window.dispatchEvent(new MouseEvent('mouseup'));
    await Promise.resolve();

    expect(vidCtl.writes).toEqual([]);
    expect(audCtl.writes).toEqual([]);
    expect(vm.modalCurrentTime).toBe(22);
    expect(vidCtl.playSpy).not.toHaveBeenCalled();

    // Resume playback, then shorten End past Playhead (60 -> 18, cur = 22 >= 18) -> loops cleanly to start (10)
    await wrapper.find('[data-testid="player-play-btn"]').trigger('click');
    await Promise.resolve();
    vidCtl.writes.length = 0;
    audCtl.writes.length = 0;
    vidCtl.playSpy.mockClear();
    audCtl.playSpy.mockClear();
    vm.microWindowStart = 0;
    vm.microWindowEnd = 100;

    await wrapper.find('[data-test="end-handle"]').trigger('mousedown');
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 18 }));
    window.dispatchEvent(new MouseEvent('mouseup'));

    expect(vidCtl.writes).toEqual([10]);
    expect(audCtl.writes).toEqual([10]);
    expect(vidCtl.playSpy).not.toHaveBeenCalled();

    vidCtl.setSeeking(false);
    videoEl.dispatchEvent(new Event('seeked'));
    audCtl.setSeeking(false);
    audioEl.dispatchEvent(new Event('seeked'));
    await Promise.resolve();
    await Promise.resolve();
    expect(vidCtl.playSpy).toHaveBeenCalledTimes(1);
    expect(audCtl.playSpy).toHaveBeenCalledTimes(1);

    mockState.videoDuration.value = 300;
    wrapper.unmount();
  });

  it('defers StudioPlaybackControlDeck scrub seeks until release in DASH mode while preserving live scrub in local mode', async () => {
    // 1. Streamed DASH mode: zero media seeks during scrub drag, single commit seek on scrub-end
    {
      mockState.videoUrl.value = null;
      mockState.hasLocalVideo.value = false;
      mockState.videoId.value = 'deckDash123';

      vi.stubGlobal(
        '$fetch',
        vi.fn().mockResolvedValue({
          video_id: 'deckDash123',
          mode: 'dash',
          video_url: '/api/stream/deckDash123/video',
          audio_url: '/api/stream/deckDash123/audio',
          duration: 300
        })
      );

      const wrapper = mount(CinematicHookPreviewModal, {
        attachTo: document.body,
        props: {
          modelValue: true,
          hook: { start: 12, end: 40, theme: 'Deck Scrub Test' },
          videoId: 'deckDash123',
          hasLocalVideo: false
        },
        global: {
          stubs: {
            Icon: true,
            Transition: { template: '<div><slot /></div>' },
            TwoTierTimingSlider: true
          }
        }
      });

      await vi.waitFor(() => {
        expect(
          wrapper.find('[data-testid="modal-audio-element"]').exists()
        ).toBe(true);
      });

      const videoEl = wrapper.find('[data-testid="modal-video-element"]')
        .element as HTMLVideoElement;
      const vidCtl = installMockMediaElement(videoEl, 10);
      videoEl.dispatchEvent(new Event('loadedmetadata'));
      vidCtl.writes.length = 0;

      const scrubber = wrapper.find('[data-testid="player-scrubber"]');
      vi.spyOn(scrubber.element, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        width: 100,
        top: 0,
        bottom: 10,
        right: 100,
        height: 10,
        x: 0,
        y: 0,
        toJSON: () => ({})
      });

      // Drag 25% -> 50% of 30s hook duration (7.5s -> 15s relative; abs 17.5 -> 25)
      await scrubber.trigger('mousedown', { clientX: 25 });
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 50 }));
      await wrapper.vm.$nextTick();
      expect(vidCtl.writes).toEqual([]);
      expect(
        wrapper.find('[data-testid="player-time-display"]').text()
      ).toContain('00:15');

      window.dispatchEvent(new MouseEvent('mouseup'));
      expect(vidCtl.writes).toEqual([25]);

      wrapper.unmount();
    }

    // 2. Local mode: seeks live during scrubber moves
    {
      mockState.hasLocalVideo.value = true;
      mockState.videoId.value = null;
      mockState.videoUrl.value =
        'http://localhost:8000/assets/sources/test_folder/full.mp4';

      const wrapper = mount(CinematicHookPreviewModal, {
        attachTo: document.body,
        props: {
          modelValue: true,
          hook: { start: 12, end: 40, theme: 'Local Deck Scrub' },
          videoUrl: 'http://localhost:8000/assets/sources/test_folder/full.mp4',
          hasLocalVideo: true
        },
        global: {
          stubs: {
            Icon: true,
            Transition: { template: '<div><slot /></div>' },
            TwoTierTimingSlider: true
          }
        }
      });

      const videoEl = wrapper.find('[data-testid="modal-video-element"]')
        .element as HTMLVideoElement;
      const vidCtl = installMockMediaElement(videoEl, 10);

      const scrubber = wrapper.find('[data-testid="player-scrubber"]');
      vi.spyOn(scrubber.element, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        width: 100,
        top: 0,
        bottom: 10,
        right: 100,
        height: 10,
        x: 0,
        y: 0,
        toJSON: () => ({})
      });

      await scrubber.trigger('mousedown', { clientX: 50 });
      expect(vidCtl.writes).toEqual([25]);
      window.dispatchEvent(new MouseEvent('mouseup'));
      wrapper.unmount();
    }
  });

  it('debounces rapid arrow-key stepping, preserves playback on overlapping actions, and supports hh:mm:ss', async () => {
    mockState.videoUrl.value = null;
    mockState.hasLocalVideo.value = false;
    mockState.videoId.value = 'inputStepVid';
    mockState.videoDuration.value = 5000;

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({
        video_id: 'inputStepVid',
        mode: 'muxed',
        video_url: '/api/stream/inputStepVid/muxed',
        audio_url: null,
        duration: 5000
      })
    );

    const wrapper = mount(CinematicHookPreviewModal, {
      attachTo: document.body,
      props: {
        modelValue: true,
        hook: { start: 12, end: 40, theme: 'Input & Capture Hook' },
        videoId: 'inputStepVid',
        hasLocalVideo: false,
        showAdjustDuration: true
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: true
        }
      }
    });

    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="modal-video-element"]').exists()).toBe(
        true
      );
    });

    const videoEl = wrapper.find('[data-testid="modal-video-element"]')
      .element as HTMLVideoElement;
    const vidCtl = installMockMediaElement(videoEl, 10);
    videoEl.dispatchEvent(new Event('loadedmetadata'));
    await Promise.resolve();
    vidCtl.setSeeking(false);
    videoEl.dispatchEvent(new Event('seeked'));
    await Promise.resolve();

    const vm = wrapper.vm as unknown as ModalVm;
    // Advance Playhead to 22s inside [10, 40)
    vidCtl.setTimeDirect(22);
    videoEl.dispatchEvent(new Event('timeupdate'));
    await wrapper.vm.$nextTick();
    expect(vm.modalCurrentTime).toBe(22);

    vidCtl.writes.length = 0;
    vidCtl.playSpy.mockClear();

    vi.useFakeTimers();

    const startInput = wrapper.find('#hook-start-input');
    const endInput = wrapper.find('#hook-end-input');

    // Shows h:mm:ss mask for >= 1h video and whole-second readouts without decimals
    expect(endInput.attributes('placeholder')).toBe('h:mm:ss');
    expect(wrapper.text()).toContain('10s');
    expect(wrapper.text()).not.toContain('10.0s');
    expect(wrapper.text()).toContain('40s');
    expect(wrapper.text()).not.toContain('40.0s');

    // Rapid 3x ArrowUp while playing: updates input immediately, holds settle for 300ms, resumes without seeking when Playhead (22) stays inside [10, 43)
    await endInput.trigger('keydown.up');
    await endInput.trigger('keydown.up');
    await endInput.trigger('keydown.up');
    expect((endInput.element as HTMLInputElement).value).toBe('00:43');
    expect(vidCtl.writes).toEqual([]);

    vi.advanceTimersByTime(300);
    await Promise.resolve();
    expect(vidCtl.writes).toEqual([]);
    expect(vm.modalCurrentTime).toBe(22);
    expect(vidCtl.playSpy).toHaveBeenCalledTimes(1);

    // Overlapping action: press ArrowUp while playing, then commit via input change within <300ms -> zero seeks and resumes play
    vidCtl.writes.length = 0;
    vidCtl.playSpy.mockClear();
    await endInput.trigger('keydown.up');
    await endInput.setValue('1:02:05');
    await Promise.resolve();
    expect((endInput.element as HTMLInputElement).value).toBe('1:02:05');
    expect(vidCtl.writes).toEqual([]);
    expect(vm.modalCurrentTime).toBe(22);
    expect(vidCtl.playSpy).toHaveBeenCalledTimes(1);

    // Tightening End past Playhead (22 >= 18) via direct input loops cleanly to start (10)
    vidCtl.writes.length = 0;
    vidCtl.playSpy.mockClear();
    await endInput.setValue('00:18');
    expect(vidCtl.writes).toEqual([10]);
    expect(vm.modalCurrentTime).toBe(10);
    vidCtl.setSeeking(false);
    videoEl.dispatchEvent(new Event('seeked'));
    await Promise.resolve();
    expect(vidCtl.playSpy).toHaveBeenCalledTimes(1);

    // Start input change snaps decimals and still seeks to newStart (12)
    vidCtl.writes.length = 0;
    await startInput.setValue('12.4');
    expect((startInput.element as HTMLInputElement).value).toBe('00:12');
    expect(vidCtl.writes).toEqual([12]);

    mockState.videoDuration.value = 300;
    wrapper.unmount();
  });

  it('uses non-live timing drag in local mode, preserves Playhead on End changes, and seeks Start on start changes and Reset', async () => {
    const wrapper = mount(CinematicHookPreviewModal, {
      attachTo: document.body,
      props: {
        modelValue: true,
        hook: { start: 12, end: 40, theme: 'Local Timing Hook' },
        videoUrl: 'http://localhost:8000/assets/sources/test_folder/full.mp4',
        hasLocalVideo: true
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    await wrapper.vm.$nextTick();
    const videoEl = wrapper.find('[data-testid="modal-video-element"]')
      .element as HTMLVideoElement;
    const vidCtl = installMockMediaElement(videoEl, 10);
    videoEl.dispatchEvent(new Event('loadedmetadata'));
    await Promise.resolve();
    await Promise.resolve();
    expect(
      wrapper.find('[data-testid="player-play-btn"]').attributes('aria-pressed')
    ).toBe('true');

    // Advance Playhead to 22s inside [10, 40) while playing
    vidCtl.setTimeDirect(22);
    videoEl.dispatchEvent(new Event('timeupdate'));
    await wrapper.vm.$nextTick();

    const adjustBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Adjust Start - End'));
    await adjustBtn!.trigger('click');

    const vm = wrapper.vm as unknown as ModalVm;
    const sliderEl = wrapper.find('#modal-hook-slider').element as HTMLElement;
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
    vm.microWindowStart = 0;
    vm.microWindowEnd = 100;

    vidCtl.writes.length = 0;
    vidCtl.pauseSpy.mockClear();

    // Drag End handle 40 -> 50 in local mode: only commits on release, Playhead stays at 22s without pausing or seeking
    await wrapper.find('[data-test="end-handle"]').trigger('mousedown');
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 50 }));
    await wrapper.vm.$nextTick();
    expect(vidCtl.writes).toEqual([]);

    window.dispatchEvent(new MouseEvent('mouseup'));
    await Promise.resolve();
    expect(vidCtl.writes).toEqual([]);
    expect(vidCtl.pauseSpy).not.toHaveBeenCalled();
    expect(vm.modalCurrentTime).toBe(22);

    // Drag End handle 50 -> 28 while unpaused local video keeps advancing past 28 (32s) -> playhead stays live mid-drag and loops cleanly to start (10) on release
    vm.microWindowStart = 0;
    vm.microWindowEnd = 100;
    await wrapper.find('[data-test="end-handle"]').trigger('mousedown');
    vidCtl.setTimeDirect(32);
    videoEl.dispatchEvent(new Event('timeupdate'));
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 28 }));
    await wrapper.vm.$nextTick();
    expect(wrapper.text()).toContain('28s');
    expect(vm.modalCurrentTime).toBe(32);
    expect(
      wrapper.find('[data-testid="player-play-btn"]').attributes('aria-pressed')
    ).toBe('true');
    expect(vidCtl.writes).toEqual([]);

    window.dispatchEvent(new MouseEvent('mouseup'));
    await Promise.resolve();
    expect(vidCtl.writes).toEqual([10]);
    expect(vm.modalCurrentTime).toBe(10);

    // Drag Start handle 10 -> 15: zero seeks while dragging, single seek to 15 on release
    vidCtl.writes.length = 0;
    vm.microWindowStart = 0;
    vm.microWindowEnd = 100;
    await wrapper.find('[data-test="start-handle"]').trigger('mousedown');
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 15 }));
    await wrapper.vm.$nextTick();
    expect(vidCtl.writes).toEqual([]);

    window.dispatchEvent(new MouseEvent('mouseup'));
    expect(vidCtl.writes).toEqual([15]);

    // Click Reset to Default -> seeks back to originalStart (10)
    vidCtl.writes.length = 0;
    const resetBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Reset to Default'));
    expect(resetBtn).toBeDefined();
    await resetBtn!.trigger('click');
    expect(vidCtl.writes).toEqual([10]);

    wrapper.unmount();
  });

  it('debounces rapid ArrowRight stepping on slider end handle in streamed mode without pause/play thrashing', async () => {
    mockState.videoUrl.value = null;
    mockState.hasLocalVideo.value = false;
    mockState.videoId.value = 'handleStepVid';

    vi.stubGlobal(
      '$fetch',
      vi.fn().mockResolvedValue({
        video_id: 'handleStepVid',
        mode: 'muxed',
        video_url: '/api/stream/handleStepVid/muxed',
        audio_url: null,
        duration: 300
      })
    );

    const wrapper = mount(CinematicHookPreviewModal, {
      attachTo: document.body,
      props: {
        modelValue: true,
        hook: { start: 12, end: 40, theme: 'Handle Key Step Hook' },
        videoId: 'handleStepVid',
        hasLocalVideo: false,
        showAdjustDuration: true
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' },
          Transition: { template: '<div><slot /></div>' }
        }
      }
    });

    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="modal-video-element"]').exists()).toBe(
        true
      );
    });

    const videoEl = wrapper.find('[data-testid="modal-video-element"]')
      .element as HTMLVideoElement;
    const vidCtl = installMockMediaElement(videoEl, 10);
    videoEl.dispatchEvent(new Event('loadedmetadata'));
    await Promise.resolve();
    vidCtl.setSeeking(false);
    videoEl.dispatchEvent(new Event('seeked'));
    await Promise.resolve();

    const vm = wrapper.vm as unknown as ModalVm;
    vidCtl.setTimeDirect(22);
    videoEl.dispatchEvent(new Event('timeupdate'));
    await wrapper.vm.$nextTick();
    expect(vm.modalCurrentTime).toBe(22);

    vidCtl.writes.length = 0;
    vidCtl.playSpy.mockClear();
    vidCtl.pauseSpy.mockClear();
    vi.useFakeTimers();

    const endHandle = wrapper.find('[data-test="end-handle"]');
    await endHandle.trigger('keydown', { key: 'ArrowRight' });
    await endHandle.trigger('keydown', { key: 'ArrowRight' });
    await endHandle.trigger('keydown', { key: 'ArrowRight' });

    expect(wrapper.text()).toContain('43s');
    expect(vidCtl.pauseSpy).toHaveBeenCalledTimes(1);
    expect(vidCtl.playSpy).not.toHaveBeenCalled();
    expect(vidCtl.writes).toEqual([]);

    vi.advanceTimersByTime(300);
    await Promise.resolve();
    expect(vidCtl.writes).toEqual([]);
    expect(vm.modalCurrentTime).toBe(22);
    expect(vidCtl.playSpy).toHaveBeenCalledTimes(1);

    wrapper.unmount();
  });

  it('shows dynamic stream height badge, resolution-neutral loading label, and prefetches only on committed drag end', async () => {
    mockState.videoUrl.value = null;
    mockState.hasLocalVideo.value = false;
    mockState.videoId.value = 'streamVid123';

    const fetchCalls: Array<{ url: string; method: string; body?: unknown }> =
      [];
    let resolveInfo!: (value: unknown) => void;
    const infoPromise = new Promise(resolve => {
      resolveInfo = resolve;
    });

    vi.stubGlobal(
      '$fetch',
      vi.fn((url: string, opts?: { method?: string; body?: unknown }) => {
        const method = opts?.method ?? 'GET';
        fetchCalls.push({ url, method, body: opts?.body });
        if (url.endsWith('/info')) return infoPromise;
        return Promise.resolve({ status: 'ok' });
      })
    );

    const wrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: true,
        hook: { ...sampleHook, start: 10, end: 40 },
        videoId: 'streamVid123',
        hasLocalVideo: false
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: {
            name: 'TwoTierTimingSlider',
            template: '<div data-testid="slider-stub"></div>',
            emits: ['drag-start', 'update:start', 'update:end', 'drag-end']
          }
        }
      }
    });

    // While loading info: resolution-neutral loading copy
    expect(
      wrapper.find('[data-testid="modal-stream-loading"]').text()
    ).toContain('Loading stream...');
    expect(wrapper.text()).not.toContain('Loading 720p stream...');

    resolveInfo({
      video_id: 'streamVid123',
      mode: 'dash',
      video_url: '/api/stream/streamVid123/video',
      audio_url: '/api/stream/streamVid123/audio',
      width: 1920,
      height: 1080
    });
    await vi.waitFor(() => {
      expect(
        wrapper.find('[data-testid="modal-stream-mode-badge"]').text()
      ).toBe('1080p Stream');
    });

    // Open Adjust Start - End panel so TwoTierTimingSlider mounts
    const adjustBtn = wrapper
      .findAll('button')
      .find(btn => btn.text().includes('Adjust Start - End'));
    expect(adjustBtn).toBeDefined();
    await adjustBtn!.trigger('click');

    // Mid-drag updates must NOT trigger prefetch requests
    const slider = wrapper.findComponent({ name: 'TwoTierTimingSlider' });
    slider.vm.$emit('drag-start');
    slider.vm.$emit('update:end', 50);
    slider.vm.$emit('update:end', 55);
    await wrapper.vm.$nextTick();
    expect(
      fetchCalls.filter(c => c.url.includes('/prefetch') && c.method === 'POST')
    ).toHaveLength(0);

    // Committed release triggers one bounded prefetch POST
    slider.vm.$emit('drag-end', {
      mode: 'end',
      initialStart: 10,
      initialEnd: 40,
      start: 10,
      end: 55
    });
    await vi.waitFor(() => {
      const posts = fetchCalls.filter(
        c => c.url.includes('/prefetch') && c.method === 'POST'
      );
      expect(posts).toHaveLength(1);
      expect(posts[0]!.body).toEqual({ start: 10, end: 55 });
    });

    wrapper.unmount();
    await vi.waitFor(() => {
      expect(
        fetchCalls.some(
          c => c.url.includes('/prefetch') && c.method === 'DELETE'
        )
      ).toBe(true);
    });
  });

  it('prefetches on debounced time-input stepping only when the committed window extends past initial bounds', async () => {
    mockState.videoUrl.value = null;
    mockState.hasLocalVideo.value = false;
    mockState.videoId.value = 'stepPrefetchVid';

    const fetchCalls: Array<{ url: string; method: string; body?: unknown }> =
      [];
    vi.stubGlobal(
      '$fetch',
      vi.fn((url: string, opts?: { method?: string; body?: unknown }) => {
        const method = opts?.method ?? 'GET';
        fetchCalls.push({ url, method, body: opts?.body });
        if (url.endsWith('/info')) {
          return Promise.resolve({
            video_id: 'stepPrefetchVid',
            mode: 'dash',
            video_url: '/api/stream/stepPrefetchVid/video',
            audio_url: '/api/stream/stepPrefetchVid/audio',
            width: 1920,
            height: 1080
          });
        }
        return Promise.resolve({ status: 'ok' });
      })
    );

    const wrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: true,
        hook: { ...sampleHook, start: 12, end: 40 },
        videoId: 'stepPrefetchVid',
        hasLocalVideo: false,
        showAdjustDuration: true
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: true
        }
      }
    });

    await vi.waitFor(() => {
      expect(
        wrapper.find('[data-testid="modal-stream-mode-badge"]').text()
      ).toBe('1080p Stream');
    });

    const prefetchPosts = () =>
      fetchCalls.filter(
        c => c.url.includes('/prefetch') && c.method === 'POST'
      );

    vi.useFakeTimers();
    const startInput = wrapper.find('#hook-start-input');
    const endInput = wrapper.find('#hook-end-input');

    // Extend end 40 -> 42 in a burst: zero POSTs before debounce settles, one POST after 300ms
    await endInput.trigger('keydown.up');
    await endInput.trigger('keydown.up');
    expect(prefetchPosts()).toHaveLength(0);

    vi.advanceTimersByTime(300);
    await Promise.resolve();
    expect(prefetchPosts()).toHaveLength(1);
    expect(prefetchPosts()[0]!.body).toEqual({ start: 10, end: 42 });

    // Shrink end 42 -> 41: zero new POSTs
    await endInput.trigger('keydown.down');
    vi.advanceTimersByTime(300);
    await Promise.resolve();
    expect(prefetchPosts()).toHaveLength(1);

    // Extend start earlier 10 -> 8: one new POST covering the wider window
    await startInput.trigger('keydown.down');
    await startInput.trigger('keydown.down');
    vi.advanceTimersByTime(300);
    await Promise.resolve();
    expect(prefetchPosts()).toHaveLength(2);
    expect(prefetchPosts()[1]!.body).toEqual({ start: 8, end: 41 });

    wrapper.unmount();
  });

  it('prefetches when manual time input extends bounds and ignores modified key shortcuts', async () => {
    mockState.videoUrl.value = null;
    mockState.hasLocalVideo.value = false;
    mockState.videoId.value = 'manualPrefetchVid';

    const fetchCalls: Array<{ url: string; method: string; body?: unknown }> =
      [];
    vi.stubGlobal(
      '$fetch',
      vi.fn((url: string, opts?: { method?: string; body?: unknown }) => {
        const method = opts?.method ?? 'GET';
        fetchCalls.push({ url, method, body: opts?.body });
        if (url.endsWith('/info')) {
          return Promise.resolve({
            video_id: 'manualPrefetchVid',
            mode: 'dash',
            video_url: '/api/stream/manualPrefetchVid/video',
            audio_url: '/api/stream/manualPrefetchVid/audio',
            width: 1920,
            height: 1080
          });
        }
        return Promise.resolve({ status: 'ok' });
      })
    );

    const wrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: true,
        hook: { ...sampleHook, start: 12, end: 40 },
        videoId: 'manualPrefetchVid',
        hasLocalVideo: false,
        showAdjustDuration: true
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: true
        }
      }
    });

    await vi.waitFor(() => {
      expect(
        wrapper.find('[data-testid="modal-stream-mode-badge"]').text()
      ).toBe('1080p Stream');
    });

    const endInput = wrapper.find('#hook-end-input');
    await endInput.setValue('00:55');
    await endInput.trigger('change');
    await vi.waitFor(() => {
      const posts = fetchCalls.filter(
        c => c.url.includes('/prefetch') && c.method === 'POST'
      );
      expect(posts).toHaveLength(1);
      expect(posts[0]!.body).toEqual({ start: 10, end: 55 });
    });

    const stage = wrapper.find('[data-testid="modal-video-stage"]');
    const reqFs = vi.fn().mockResolvedValue(undefined);
    if (stage.exists()) {
      Object.defineProperty(stage.element, 'requestFullscreen', {
        value: reqFs,
        configurable: true
      });
    }
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'f', metaKey: true })
    );
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'm', ctrlKey: true })
    );
    await wrapper.vm.$nextTick();
    expect(reqFs).not.toHaveBeenCalled();

    wrapper.unmount();
  });

  it('triggers zero extra /info fetches on close and hits cache when reopening another hook on the same videoId', async () => {
    mockState.videoUrl.value = null;
    mockState.hasLocalVideo.value = false;
    mockState.videoId.value = 'cacheVid1';

    const fetchMock = vi.fn((url: string) => {
      if (url.endsWith('/info')) {
        return Promise.resolve({
          video_id: 'cacheVid1',
          mode: 'dash',
          video_url: '/api/stream/cacheVid1/video',
          audio_url: '/api/stream/cacheVid1/audio',
          duration: 300
        });
      }
      return Promise.resolve({ status: 'ok' });
    });
    vi.stubGlobal('$fetch', fetchMock);

    const hook1: Hook = { ...sampleHook, start: 12, end: 40, theme: 'Hook 1' };
    const hook2: Hook = { ...sampleHook, start: 82, end: 112, theme: 'Hook 2' };
    const infoCalls = () =>
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/info'));

    const wrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: true,
        hook: hook1,
        videoId: 'cacheVid1',
        hasLocalVideo: false
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: true
        }
      }
    });

    await vi.waitFor(() => {
      expect(infoCalls()).toHaveLength(1);
      expect(wrapper.find('[data-testid="modal-audio-element"]').exists()).toBe(
        true
      );
    });

    await wrapper.setProps({ modelValue: false });
    await wrapper.setProps({ hook: null });
    expect(infoCalls()).toHaveLength(1);

    await wrapper.setProps({ modelValue: true, hook: hook2 });
    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="modal-audio-element"]').exists()).toBe(
        true
      );
      expect(
        wrapper.find('[data-testid="player-time-display"]').text()
      ).toContain('00:00 / 00:32');
    });
    const reopenedVideoEl = wrapper.find('[data-testid="modal-video-element"]')
      .element as HTMLVideoElement;
    installMockMediaElement(reopenedVideoEl, 10);
    reopenedVideoEl.dispatchEvent(new Event('loadedmetadata'));
    expect(reopenedVideoEl.currentTime).toBe(80);
    expect(infoCalls()).toHaveLength(1);

    wrapper.unmount();
  });

  it('keeps buffered media elements and seeks immediately when switching hooks on the same open videoId', async () => {
    mockState.videoUrl.value = null;
    mockState.hasLocalVideo.value = false;
    mockState.videoId.value = 'switchVid1';

    const fetchMock = vi.fn((url: string) => {
      if (url.endsWith('/info')) {
        return Promise.resolve({
          video_id: 'switchVid1',
          mode: 'dash',
          video_url: '/api/stream/switchVid1/video',
          audio_url: '/api/stream/switchVid1/audio',
          duration: 300
        });
      }
      return Promise.resolve({ status: 'ok' });
    });
    vi.stubGlobal('$fetch', fetchMock);

    const hook1: Hook = { ...sampleHook, start: 12, end: 40, theme: 'Hook 1' };
    const hook2: Hook = { ...sampleHook, start: 82, end: 112, theme: 'Hook 2' };
    const infoCalls = () =>
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/info'));

    const wrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: true,
        hook: hook1,
        videoId: 'switchVid1',
        hasLocalVideo: false,
        posterUrl: 'https://example.com/poster.jpg'
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: true
        }
      }
    });

    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="modal-audio-element"]').exists()).toBe(
        true
      );
    });

    const videoEl = wrapper.find('[data-testid="modal-video-element"]')
      .element as HTMLVideoElement;
    const audioEl = wrapper.find('[data-testid="modal-audio-element"]')
      .element as HTMLAudioElement;
    installMockMediaElement(videoEl, 10);
    installMockMediaElement(audioEl, 10);
    videoEl.dispatchEvent(new Event('loadedmetadata'));
    await wrapper
      .find('[data-testid="modal-video-element"]')
      .trigger('loadeddata');
    expect(wrapper.find('[data-testid="modal-video-poster"]').exists()).toBe(
      false
    );

    const vidLoadSpy = vi.spyOn(videoEl, 'load').mockImplementation(() => {});
    const vidRemoveSpy = vi.spyOn(videoEl, 'removeAttribute');
    const audLoadSpy = vi.spyOn(audioEl, 'load').mockImplementation(() => {});
    const audRemoveSpy = vi.spyOn(audioEl, 'removeAttribute');

    await wrapper.setProps({ hook: hook2 });
    await nextTick();

    expect(infoCalls()).toHaveLength(1);
    expect(vidLoadSpy).not.toHaveBeenCalled();
    expect(vidRemoveSpy).not.toHaveBeenCalledWith('src');
    expect(audLoadSpy).not.toHaveBeenCalled();
    expect(audRemoveSpy).not.toHaveBeenCalledWith('src');
    expect(videoEl.currentTime).toBe(80);
    expect(audioEl.currentTime).toBe(80);
    expect(
      wrapper.find('[data-testid="player-time-display"]').text()
    ).toContain('00:00 / 00:32');
    expect(wrapper.find('[data-testid="modal-video-poster"]').exists()).toBe(
      false
    );

    wrapper.unmount();
  });

  it('invalidates cached /info on stream error, retry click, and cached source deletion', async () => {
    mockState.videoUrl.value = null;
    mockState.hasLocalVideo.value = false;
    mockState.videoId.value = 'invModalVid';

    const fetchMock = vi.fn((url: string) => {
      if (url.endsWith('/info')) {
        return Promise.resolve({
          video_id: 'invModalVid',
          mode: 'dash',
          video_url: '/api/stream/invModalVid/video',
          audio_url: '/api/stream/invModalVid/audio',
          duration: 300
        });
      }
      return Promise.resolve({ status: 'ok' });
    });
    vi.stubGlobal('$fetch', fetchMock);
    const infoCalls = () =>
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/info'));

    const wrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: true,
        hook: { ...sampleHook, start: 12, end: 40 },
        videoId: 'invModalVid',
        hasLocalVideo: false
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: true
        }
      }
    });

    await vi.waitFor(() => {
      expect(infoCalls()).toHaveLength(1);
    });

    // Stream error invalidates cache; clicking Retry refetches /info
    const videoEl = wrapper.find('[data-testid="modal-video-element"]')
      .element as HTMLVideoElement;
    videoEl.dispatchEvent(new Event('error'));
    await vi.waitFor(() => {
      expect(
        wrapper.find('[data-testid="modal-retry-stream-btn"]').exists()
      ).toBe(true);
    });
    await wrapper
      .find('[data-testid="modal-retry-stream-btn"]')
      .trigger('click');
    await vi.waitFor(() => {
      expect(infoCalls()).toHaveLength(2);
    });

    // Deleting source via invalidateCachedVideoSource invalidates cached /info
    await wrapper.setProps({ modelValue: false });
    const library = useCachedLibrary();
    library.cachedVideos.value = [
      {
        folder_name: 'folder-del',
        video_id: 'invModalVid',
        title: 'Deleted Source'
      } as CachedVideo
    ];
    library.invalidateCachedVideoSource('folder-del');

    await wrapper.setProps({ modelValue: true });
    await vi.waitFor(() => {
      expect(infoCalls()).toHaveLength(3);
    });

    wrapper.unmount();
  });

  it('does not re-render modal root on timeupdate while playback deck and timing slider playheads update live', async () => {
    mockState.videoUrl.value = null;
    mockState.hasLocalVideo.value = false;
    mockState.videoId.value = 'tickIsoVid';
    mockState.videoDuration.value = 300;

    vi.stubGlobal(
      '$fetch',
      vi.fn((url: string) => {
        if (url.endsWith('/info')) {
          return Promise.resolve({
            video_id: 'tickIsoVid',
            mode: 'dash',
            video_url: '/api/stream/tickIsoVid/video',
            audio_url: '/api/stream/tickIsoVid/audio',
            duration: 300
          });
        }
        return Promise.resolve({ status: 'ok' });
      })
    );

    const onModalTemplateRender = vi.fn();
    const TransitionSpy = defineComponent({
      name: 'Transition',
      setup(_props, { slots }) {
        return () => {
          onModalTemplateRender();
          return h('div', slots.default?.());
        };
      }
    });

    const wrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: true,
        hook: { ...sampleHook, start: 12, end: 40 },
        videoId: 'tickIsoVid',
        hasLocalVideo: false,
        showAdjustDuration: true
      },
      global: {
        stubs: {
          Icon: true,
          transition: TransitionSpy
        }
      }
    });

    await vi.waitFor(() => {
      expect(wrapper.find('[data-testid="modal-audio-element"]').exists()).toBe(
        true
      );
    });

    const videoEl = wrapper.find('[data-testid="modal-video-element"]')
      .element as HTMLVideoElement;
    const vidCtl = installMockMediaElement(videoEl, 10);
    videoEl.dispatchEvent(new Event('loadedmetadata'));
    await nextTick();
    await nextTick();

    expect(onModalTemplateRender.mock.calls.length).toBeGreaterThan(0);
    onModalTemplateRender.mockClear();

    for (const [absTime, expectedDeck] of [
      [15, '00:05 / 00:30'],
      [20, '00:10 / 00:30'],
      [25, '00:15 / 00:30']
    ] as const) {
      vidCtl.setTimeDirect(absTime);
      videoEl.dispatchEvent(new Event('timeupdate'));
      await nextTick();
      expect(
        wrapper.find('[data-testid="player-time-display"]').text()
      ).toContain(expectedDeck);
    }

    expect(onModalTemplateRender).toHaveBeenCalledTimes(0);
    expect(
      wrapper.find('[data-test="macro-playhead"]').attributes('style')
    ).toContain('left: 8.33333');
    expect(
      wrapper.find('[data-test="micro-playhead"]').attributes('style')
    ).toContain('left: 35.7142');

    // Sanity check: real modal state change DOES trigger modal update
    const transcriptBtn = wrapper
      .findAll('button')
      .find(btn => btn.text().includes('Transcript Quote'));
    expect(transcriptBtn).toBeDefined();
    await transcriptBtn!.trigger('click');
    await nextTick();
    expect(wrapper.text()).toContain('Spoken Dialog');
    expect(onModalTemplateRender.mock.calls.length).toBeGreaterThanOrEqual(1);

    wrapper.unmount();
  });

  it('keeps Start/End edits as a local draft, discards on close, and aligns fractional bounds to floor/ceil', async () => {
    const originalHook: Hook = {
      start: 10.4,
      end: 25.3,
      theme: 'Fractional Draft Hook',
      virality_score: 90
    };
    const wrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: true,
        hook: originalHook,
        videoUrl: 'http://localhost:8000/assets/sources/test_folder/full.mp4'
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: true
        }
      }
    });

    // floor(10.4 - 2) = 8 -> 00:08, ceil(25.3) = 26 -> 00:26 (must NOT round 25.3 down to 25)
    expect(wrapper.text()).toContain('00:08 - 00:26');

    const adjustBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Adjust Start - End'));
    await adjustBtn!.trigger('click');

    const inputs = wrapper.findAll('input[type="text"]');
    await inputs[0]!.trigger('keydown.up');
    await inputs[1]!.trigger('keydown.up');

    // Original parent hook object must stay unmutated
    expect(originalHook.start).toBe(10.4);
    expect(originalHook.end).toBe(25.3);
    expect(originalHook.originalStart).toBeUndefined();
    expect(originalHook.originalEnd).toBeUndefined();

    // Closing modal discards draft
    const closeBtn = wrapper.find('button[aria-label="Close modal"]');
    await closeBtn.trigger('click');
    expect(wrapper.emitted('update:modelValue')?.pop()).toEqual([false]);
    expect(wrapper.emitted('openInEditor')).toBeUndefined();
    expect(originalHook.start).toBe(10.4);
    expect(originalHook.end).toBe(25.3);

    wrapper.unmount();
  });

  it('requires inline footer confirmation before replacing a Ready Clip, handles 2s-earlier shift, and reverts CTA when restored', async () => {
    const readyHook: Hook = {
      start: 10,
      end: 40,
      theme: 'Ready Hook',
      virality_score: 94
    };
    const readyClip = {
      folder_name: 'test_folder',
      clip_id: '8_40_Ready_Hook',
      theme: 'Ready Hook'
    };

    const wrapper = mount(CinematicHookPreviewModal, {
      attachTo: document.body,
      props: {
        modelValue: true,
        hook: readyHook,
        videoId: 'streamVid1',
        hasLocalVideo: false,
        readyClips: [readyClip],
        folderName: 'test_folder'
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: true
        }
      }
    });

    // Unchanged Ready Hook keeps normal Go to Editor CTA
    expect(wrapper.text()).toContain('Go to Editor');
    expect(wrapper.text()).toContain('Opens Subtitle Editor');
    expect(wrapper.find('[data-testid="modal-replace-confirm"]').exists()).toBe(
      false
    );

    // Move Start 2s earlier (from 00:08 to 00:06) -> legacy 0s collision edge case!
    const adjustBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Adjust Start - End'));
    await adjustBtn!.trigger('click');
    const startInput = wrapper.findAll('input[type="text"]')[0]!;
    await startInput.trigger('keydown.down');
    await startInput.trigger('keydown.down');

    expect(wrapper.text()).toContain('Re-fetch & Open Editor');
    expect(wrapper.text()).toContain('Replaces existing Ready Clip');

    // Moving back to 00:08 restores normal CTA
    await startInput.trigger('keydown.up');
    await startInput.trigger('keydown.up');
    expect(wrapper.text()).toContain('Go to Editor');
    expect(wrapper.text()).not.toContain('Re-fetch & Open Editor');

    // Move Start 2s earlier again and click CTA -> shows inline confirmation without closing or emitting
    await startInput.trigger('keydown.down');
    await startInput.trigger('keydown.down');
    const refetchBtn = wrapper
      .findAll('button')
      .find(b => b.text().includes('Re-fetch & Open Editor'));
    await refetchBtn!.trigger('click');

    expect(wrapper.find('[data-testid="modal-replace-confirm"]').exists()).toBe(
      true
    );
    expect(wrapper.emitted('openInEditor')).toBeUndefined();
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();

    // Pressing Escape dismisses confirmation first, keeps modal open and draft intact
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await nextTick();
    expect(wrapper.find('[data-testid="modal-replace-confirm"]').exists()).toBe(
      false
    );
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    expect((wrapper.vm as unknown as ModalVm).startInputStr).toBe('00:06');

    // Trigger confirmation again and click Cancel -> keeps draft intact
    await wrapper
      .findAll('button')
      .find(b => b.text().includes('Re-fetch & Open Editor'))!
      .trigger('click');
    const cancelBtn = wrapper
      .find('[data-testid="modal-replace-confirm"]')
      .findAll('button')
      .find(b => b.text().includes('Cancel'));
    await cancelBtn!.trigger('click');
    expect(wrapper.find('[data-testid="modal-replace-confirm"]').exists()).toBe(
      false
    );
    expect((wrapper.vm as unknown as ModalVm).startInputStr).toBe('00:06');

    // Confirm replacement -> emits adjusted hook + replaceClipId + hookBoundsUpdate and closes modal
    await wrapper
      .findAll('button')
      .find(b => b.text().includes('Re-fetch & Open Editor'))!
      .trigger('click');
    const confirmBtn = wrapper
      .find('[data-testid="modal-replace-confirm"]')
      .findAll('button')
      .find(b => b.text().includes('Replace & Open Editor'));
    await confirmBtn!.trigger('click');

    expect(wrapper.emitted('openInEditor')).toHaveLength(1);
    const [emittedHook, emittedOptions] = wrapper.emitted('openInEditor')![0]!;
    expect(emittedHook).toMatchObject({
      start: 8,
      end: 40,
      originalStart: 10,
      originalEnd: 40,
      theme: 'Ready Hook'
    });
    expect(emittedOptions).toEqual({
      replaceClipId: '8_40_Ready_Hook',
      hookBoundsUpdate: {
        previousStart: 10,
        previousEnd: 40,
        start: 8,
        end: 40,
        originalStart: 10,
        originalEnd: 40
      }
    });
    expect(wrapper.emitted('update:modelValue')?.pop()).toEqual([false]);

    wrapper.unmount();
  });

  it('shows Re-cut & Open Editor for legacy local Ready Hook and skips confirmation for non-Ready adjusted Hook', async () => {
    const localHook: Hook = {
      start: 10,
      end: 40,
      originalStart: 8,
      originalEnd: 35,
      theme: 'Local Ready Hook'
    };
    const localWrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: true,
        hook: localHook,
        hasLocalVideo: true,
        videoUrl: 'http://localhost:8000/assets/sources/test_folder/full.mp4',
        readyClips: [
          {
            folder_name: 'test_folder',
            clip_id: '8_40_Local_Ready_Hook'
          }
        ],
        folderName: 'test_folder'
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: true
        }
      }
    });

    const adjustBtn = localWrapper
      .findAll('button')
      .find(b => b.text().includes('Adjust Start - End'));
    await adjustBtn!.trigger('click');
    // Reset to Default is immediately visible for previously persisted adjusted hooks
    expect(localWrapper.text()).toContain('Reset to Default');

    const endInput = localWrapper.findAll('input[type="text"]')[1]!;
    await endInput.trigger('keydown.up');
    expect(localWrapper.text()).toContain('Re-cut & Open Editor');
    localWrapper.unmount();

    // Non-Ready Hook adjusted skips confirmation and emits hookBoundsUpdate directly
    const nonReadyWrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: true,
        hook: { start: 60, end: 80, theme: 'Unrendered Hook' },
        hasLocalVideo: false,
        videoId: 'vid-unrendered',
        readyClips: [],
        folderName: 'test_folder'
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: true
        }
      }
    });

    await nonReadyWrapper
      .findAll('button')
      .find(b => b.text().includes('Adjust Start - End'))!
      .trigger('click');
    await nonReadyWrapper
      .findAll('input[type="text"]')[1]!
      .trigger('keydown.up');
    expect(nonReadyWrapper.text()).toContain('Go to Editor');
    await nonReadyWrapper
      .findAll('button')
      .find(b => b.text().includes('Go to Editor'))!
      .trigger('click');

    expect(nonReadyWrapper.emitted('openInEditor')).toHaveLength(1);
    const [nrHook, nrOpts] = nonReadyWrapper.emitted('openInEditor')![0]!;
    expect(nrHook).toMatchObject({ start: 60, end: 81 });
    expect(nrOpts).toEqual({
      hookBoundsUpdate: {
        previousStart: 60,
        previousEnd: 80,
        start: 60,
        end: 81,
        originalStart: 60,
        originalEnd: 80
      }
    });
    nonReadyWrapper.unmount();
  });

  it('renders signal badges, captionless moment summary fallback, and supports 5s clips without raising the 1s manual trim floor', async () => {
    mockState.videoUrl.value = 'http://localhost:8000/static/test.mp4';
    mockState.hasLocalVideo.value = true;
    mockState.startSafetyBuffer.value = 0;

    const captionlessHook: Hook = {
      start: 20,
      end: 26,
      theme: 'Insane Boss Kill',
      transcript_quote: '',
      virality_score: 94,
      virality_reason: 'Peak crowd energy and audio spike on final blow.',
      signal_badges: ['audio_peak', 'most_replayed']
    };

    const wrapper = mount(CinematicHookPreviewModal, {
      props: {
        modelValue: true,
        hook: captionlessHook,
        videoId: 'gam-5s',
        hasLocalVideo: true,
        videoUrl: 'http://localhost:8000/static/test.mp4',
        showAdjustDuration: true
      },
      global: {
        stubs: {
          Icon: true,
          Transition: { template: '<div><slot /></div>' },
          TwoTierTimingSlider: {
            name: 'TwoTierTimingSlider',
            props: ['start', 'end', 'videoDuration', 'minDuration'],
            template: '<div data-testid="slider-stub"></div>'
          }
        }
      }
    });

    await nextTick();

    const badges = wrapper.find('[data-testid="modal-signal-badges"]');
    expect(badges.exists()).toBe(true);
    expect(badges.text()).toContain('Audio Peak');
    expect(badges.text()).toContain('Most Replayed');

    const transcriptTab = wrapper
      .findAll('button')
      .find(b => b.text().includes('Moment Summary'));
    await transcriptTab!.trigger('click');

    expect(wrapper.text()).toContain('Moment Summary');
    expect(
      wrapper.find('[data-testid="modal-captionless-summary"]').text()
    ).toBe('Peak crowd energy and audio spike on final blow.');
    expect(wrapper.text()).not.toContain('No transcript quote available');

    const slider = wrapper.findComponent({ name: 'TwoTierTimingSlider' });
    expect(slider.props('minDuration')).toBeUndefined();

    const endInput = wrapper.find<HTMLInputElement>('#hook-end-input');
    await endInput.setValue('00:25');
    await endInput.trigger('change');
    expect(endInput.element.value).toBe('00:25');
    expect(slider.props('end')).toBe(25);

    await endInput.setValue('00:22');
    await endInput.trigger('change');
    expect(endInput.element.value).toBe('00:22');
    expect(slider.props('end')).toBe(22);

    wrapper.unmount();
  });
});
