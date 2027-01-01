import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, nextTick, ref } from 'vue';
import { useHoverVideoPreview } from '../../app/composables/useHoverVideoPreview';

function setReducedMotion(matches: boolean): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)' ? matches : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn()
    }))
  );
}

function setDocumentVisibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('useHoverVideoPreview Composable', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setReducedMotion(false);
    setDocumentVisibility('visible');
  });

  afterEach(() => {
    setDocumentVisibility('visible');
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('delays mount by 150ms hover intent and pauses/clears on leave', async () => {
    const wrapper = mount(
      defineComponent({
        setup() {
          const preview = useHoverVideoPreview({
            videoSrc: 'http://localhost:8000/preview.mp4'
          });
          return preview;
        },
        template: '<div />'
      })
    );

    const mockPause = vi.fn();
    const mockRemoveAttribute = vi.fn();
    const mockLoad = vi.fn();
    wrapper.vm.hoverVideoRef = {
      pause: mockPause,
      removeAttribute: mockRemoveAttribute,
      load: mockLoad,
      currentTime: 5,
      play: vi.fn().mockResolvedValue(undefined)
    } as unknown as HTMLVideoElement;

    wrapper.vm.onPointerEnter();
    vi.advanceTimersByTime(140);
    expect(wrapper.vm.isHoverPreviewMounted).toBe(false);

    vi.advanceTimersByTime(10);
    expect(wrapper.vm.isHoverPreviewMounted).toBe(true);

    wrapper.vm.onCanPlay();
    expect(wrapper.vm.isHoverVideoReady).toBe(true);

    wrapper.vm.onPointerLeave();
    expect(mockPause).toHaveBeenCalledTimes(1);
    expect(mockRemoveAttribute).toHaveBeenCalledWith('src');
    expect(mockLoad).toHaveBeenCalledTimes(1);
    expect(wrapper.vm.isHoverPreviewMounted).toBe(false);
    expect(wrapper.vm.isHoverVideoReady).toBe(false);
    wrapper.unmount();
  });

  it('tolerates mock video elements without removeAttribute or load during clear', () => {
    const wrapper = mount(
      defineComponent({
        setup() {
          return useHoverVideoPreview({
            videoSrc: 'http://localhost:8000/preview.mp4'
          });
        },
        template: '<div />'
      })
    );

    const mockPause = vi.fn();
    wrapper.vm.hoverVideoRef = {
      pause: mockPause
    } as unknown as HTMLVideoElement;

    expect(() => wrapper.vm.clear()).not.toThrow();
    expect(mockPause).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('suppresses hover preview under prefers-reduced-motion or when disabled', () => {
    const disabled = ref(true);
    const wrapper = mount(
      defineComponent({
        setup() {
          return useHoverVideoPreview({
            videoSrc: 'http://localhost:8000/preview.mp4',
            disabled
          });
        },
        template: '<div />'
      })
    );

    wrapper.vm.onPointerEnter();
    vi.advanceTimersByTime(300);
    expect(wrapper.vm.isHoverPreviewMounted).toBe(false);

    disabled.value = false;
    setReducedMotion(true);
    wrapper.vm.onPointerEnter();
    vi.advanceTimersByTime(300);
    expect(wrapper.vm.isHoverPreviewMounted).toBe(false);
    wrapper.unmount();
  });

  it('coordinates single-active preview across multiple card instances', () => {
    const Comp = defineComponent({
      setup() {
        return useHoverVideoPreview({
          videoSrc: 'http://localhost:8000/preview.mp4'
        });
      },
      template: '<div />'
    });

    const cardA = mount(Comp);
    const cardB = mount(Comp);

    cardA.vm.onPointerEnter();
    vi.advanceTimersByTime(160);
    expect(cardA.vm.isHoverPreviewMounted).toBe(true);

    cardB.vm.onPointerEnter();
    vi.advanceTimersByTime(160);
    expect(cardB.vm.isHoverPreviewMounted).toBe(true);
    expect(cardA.vm.isHoverPreviewMounted).toBe(false);

    cardA.unmount();
    cardB.unmount();
  });

  it('seeks to segmentStart on canplay and loops back when timeupdate reaches segmentEnd', () => {
    const wrapper = mount(
      defineComponent({
        setup() {
          return useHoverVideoPreview({
            videoSrc: 'http://localhost:8000/source.mp4',
            segmentStart: 12,
            segmentEnd: 30
          });
        },
        template: '<div />'
      })
    );

    const mockPlay = vi.fn().mockResolvedValue(undefined);
    const videoEl = {
      currentTime: 0,
      play: mockPlay,
      pause: vi.fn()
    } as unknown as HTMLVideoElement;
    wrapper.vm.hoverVideoRef = videoEl;

    wrapper.vm.onCanPlay();
    expect(videoEl.currentTime).toBe(12);
    expect(mockPlay).toHaveBeenCalledTimes(1);

    videoEl.currentTime = 20;
    wrapper.vm.onTimeUpdate();
    expect(videoEl.currentTime).toBe(20);

    videoEl.currentTime = 30.2;
    wrapper.vm.onTimeUpdate();
    expect(videoEl.currentTime).toBe(12);

    wrapper.unmount();
  });

  it('clears preview automatically on disabled transition, videoSrc change, or hidden document', async () => {
    const videoSrc = ref<string | null>('http://localhost:8000/a.mp4');
    const disabled = ref(false);

    const wrapper = mount(
      defineComponent({
        setup() {
          return useHoverVideoPreview({ videoSrc, disabled });
        },
        template: '<div />'
      })
    );

    wrapper.vm.onPointerEnter();
    vi.advanceTimersByTime(160);
    expect(wrapper.vm.isHoverPreviewMounted).toBe(true);

    disabled.value = true;
    await nextTick();
    expect(wrapper.vm.isHoverPreviewMounted).toBe(false);

    disabled.value = false;
    wrapper.vm.onPointerEnter();
    vi.advanceTimersByTime(160);
    expect(wrapper.vm.isHoverPreviewMounted).toBe(true);

    videoSrc.value = 'http://localhost:8000/b.mp4';
    await nextTick();
    expect(wrapper.vm.isHoverPreviewMounted).toBe(false);

    wrapper.vm.onPointerEnter();
    vi.advanceTimersByTime(160);
    expect(wrapper.vm.isHoverPreviewMounted).toBe(true);

    setDocumentVisibility('hidden');
    await nextTick();
    expect(wrapper.vm.isHoverPreviewMounted).toBe(false);
    wrapper.unmount();
  });

  it('does not seek on timeupdate when segmentEnd is less than or equal to segmentStart', () => {
    const segmentEnd = ref(20);
    const wrapper = mount(
      defineComponent({
        setup() {
          return useHoverVideoPreview({
            videoSrc: 'http://localhost:8000/source.mp4',
            segmentStart: 20,
            segmentEnd
          });
        },
        template: '<div />'
      })
    );

    const videoEl = {
      currentTime: 25,
      play: vi.fn().mockResolvedValue(undefined),
      pause: vi.fn()
    } as unknown as HTMLVideoElement;
    wrapper.vm.hoverVideoRef = videoEl;

    wrapper.vm.onTimeUpdate();
    expect(videoEl.currentTime).toBe(25);

    segmentEnd.value = 10;
    wrapper.vm.onTimeUpdate();
    expect(videoEl.currentTime).toBe(25);

    wrapper.unmount();
  });
});
