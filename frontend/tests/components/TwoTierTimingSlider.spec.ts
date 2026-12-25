// @vitest-environment nuxt
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { nextTick, ref } from 'vue';
import { mount } from '@vue/test-utils';
import TwoTierTimingSlider from '../../app/components/home/TwoTierTimingSlider.vue';

describe('TwoTierTimingSlider Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders macro source video overview and micro context tracks with correct time markers', async () => {
    const wrapper = mount(TwoTierTimingSlider, {
      props: {
        start: 10,
        end: 40,
        videoDuration: 300,
        currentTime: 20
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' }
        }
      }
    });

    expect(wrapper.text()).toContain('Full Video Overview');
    expect(wrapper.text()).toContain('00:00 / 05:00');
    expect(wrapper.text()).toContain('Adjust Hook Boundaries');
    expect(wrapper.text()).toContain('Zoomed Window');
    expect(wrapper.text()).toContain('Clip Duration: 00:30');
    expect(wrapper.find('#modal-hook-slider').exists()).toBe(true);
  });

  it('renders real-time playhead seek indication on both macro and micro tracks', async () => {
    const wrapper = mount(TwoTierTimingSlider, {
      props: {
        start: 10,
        end: 40,
        videoDuration: 300,
        currentTime: 25
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' }
        }
      }
    });

    const macroPlayhead = wrapper.find('[data-test="macro-playhead"]');
    const microPlayhead = wrapper.find('[data-test="micro-playhead"]');

    expect(macroPlayhead.exists()).toBe(true);
    expect(microPlayhead.exists()).toBe(true);

    // 25s / 300s = 8.333% on macro track
    expect(macroPlayhead.attributes('style')).toContain('left: 8.33333');

    // On micro track with 30s padding (window: 0 to 70s -> duration 70s):
    // 25s / 70s = 35.714%
    expect(microPlayhead.attributes('style')).toContain('left: 35.7142');
  });

  it('prevents handle collision and enforces 1.0s minimum hook duration when dragging start handle', async () => {
    const wrapper = mount(TwoTierTimingSlider, {
      attachTo: document.body,
      props: {
        start: 10,
        end: 40,
        videoDuration: 100
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' }
        }
      }
    });

    const vm = wrapper.vm as any;
    // Set fixed micro window: 0 to 100s
    vm.microWindowStart = 0;
    vm.microWindowEnd = 100;

    const sliderEl = vm.modalHookSliderRef;
    expect(sliderEl).toBeTruthy();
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

    vm.startDrag('start');

    // Attempt to drag start past end (end is 40, attempting to drag to 45s)
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 45 }));

    // Should clamp to maxStart = end - 1.0 (39s) or emit clamped start <= 39
    const emittedStarts = wrapper.emitted('update:start') as
      number[][] | undefined;
    if (emittedStarts && emittedStarts.length > 0) {
      const lastEmitted = emittedStarts[emittedStarts.length - 1]?.[0];
      expect(lastEmitted).toBeLessThanOrEqual(39);
    }

    vm.stopDragging();
    wrapper.unmount();
  });

  it('prevents handle collision and enforces 1.0s minimum hook duration when dragging end handle', async () => {
    const wrapper = mount(TwoTierTimingSlider, {
      attachTo: document.body,
      props: {
        start: 10,
        end: 40,
        videoDuration: 100
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' }
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.microWindowStart = 0;
    vm.microWindowEnd = 100;

    const sliderEl = vm.modalHookSliderRef;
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

    vm.startDrag('end');

    // Attempt to drag end before start (start is 10, attempting to drag to 5s)
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 5 }));

    // Should not emit value less than minEnd = start + 1.0 (11s)
    const emittedEnds = wrapper.emitted('update:end') as number[][] | undefined;
    if (emittedEnds && emittedEnds.length > 0) {
      const lastEmitted = emittedEnds[emittedEnds.length - 1]?.[0];
      expect(lastEmitted).toBeGreaterThanOrEqual(11);
    }

    vm.stopDragging();
    wrapper.unmount();
  });

  it('activates edge auto-scroll and updates boundaries when scrubbing near boundary', async () => {
    const wrapper = mount(TwoTierTimingSlider, {
      attachTo: document.body,
      props: {
        start: 10,
        end: 40,
        videoDuration: 100
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' }
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.microWindowStart = 0;
    vm.microWindowEnd = 70;

    const sliderEl = vm.modalHookSliderRef;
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

    vm.startDrag('end');

    // Drag to right edge (clientX = 99)
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 99 }));
    expect(vm.edgeScrollDirection).toBe(1);

    // Simulate stepEdgeAutoScroll frame advancing by 100ms
    vm.stepEdgeAutoScroll(1000);
    vm.stepEdgeAutoScroll(1100);

    const emittedEnds = wrapper.emitted('update:end') as number[][] | undefined;
    expect(emittedEnds).toBeTruthy();
    expect(emittedEnds!.length).toBeGreaterThan(0);
    const lastEmittedEnd = emittedEnds![emittedEnds!.length - 1]?.[0];
    expect(lastEmittedEnd).toBeGreaterThan(40);

    // Move back to middle (clientX = 50)
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 50 }));
    expect(vm.edgeScrollDirection).toBe(0);

    vm.stopDragging();
    wrapper.unmount();
  });

  it('emits drag-end with initial and final timestamps for delta preview coordination', async () => {
    const wrapper = mount(TwoTierTimingSlider, {
      attachTo: document.body,
      props: {
        start: 10,
        end: 40,
        videoDuration: 100
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' }
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.startDrag('end', 10, 40);

    // Simulate drag end
    vm.stopDragging();

    const dragEndEmitted = wrapper.emitted('drag-end') as any[][] | undefined;
    expect(dragEndEmitted).toBeTruthy();
    expect(dragEndEmitted?.[0]?.[0]).toEqual({
      mode: 'end',
      initialStart: 10,
      initialEnd: 40,
      start: 10,
      end: 40
    });

    wrapper.unmount();
  });

  it('cleanly detaches event listeners on unmount even while dragging', async () => {
    const removeEventListenerSpy = vi.spyOn(window, 'removeEventListener');

    const wrapper = mount(TwoTierTimingSlider, {
      props: {
        start: 10,
        end: 40,
        videoDuration: 100
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' }
        }
      }
    });

    const vm = wrapper.vm as any;
    vm.startDrag('start');

    wrapper.unmount();

    expect(removeEventListenerSpy).toHaveBeenCalledWith(
      'mousemove',
      expect.any(Function)
    );
    expect(removeEventListenerSpy).toHaveBeenCalledWith(
      'mouseup',
      expect.any(Function)
    );
    expect(removeEventListenerSpy).toHaveBeenCalledWith(
      'touchmove',
      expect.any(Function)
    );
    expect(removeEventListenerSpy).toHaveBeenCalledWith(
      'touchend',
      expect.any(Function)
    );
  });

  interface SliderVm {
    microWindowStart: number;
    microWindowEnd: number;
    isPannedAway: boolean;
    modalHookSliderRef: HTMLElement | null;
    stepEdgeAutoScroll: (timestamp: number) => void;
    formatDuration: (sec: number) => string;
  }

  function mockSliderRect(sliderEl: HTMLElement, width = 100) {
    vi.spyOn(sliderEl, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      width,
      top: 0,
      bottom: 20,
      right: width,
      height: 20,
      x: 0,
      y: 0,
      toJSON: () => ({})
    });
  }

  it('snaps drag, track click, and edge auto-scroll values to whole 1s integers with 1s min gap', async () => {
    const wrapper = mount(TwoTierTimingSlider, {
      attachTo: document.body,
      props: {
        start: 10.4,
        end: 40.7,
        videoDuration: 120
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' }
        }
      }
    });

    const vm = wrapper.vm as unknown as SliderVm;
    vm.microWindowStart = 0;
    vm.microWindowEnd = 73; // Non-integer multiples produce decimals if not snapped

    const sliderEl = wrapper.find('#modal-hook-slider').element as HTMLElement;
    mockSliderRect(sliderEl);

    // Click at 17% of 73s = 12.41s -> snaps to 12
    await wrapper
      .find('#modal-hook-slider')
      .trigger('mousedown', { clientX: 17 });
    const starts = wrapper.emitted('update:start') as number[][] | undefined;
    expect(starts).toBeTruthy();
    expect(Number.isInteger(starts![starts!.length - 1]![0])).toBe(true);
    expect(starts![starts!.length - 1]![0]).toBe(12);
    window.dispatchEvent(new MouseEvent('mouseup'));

    // Drag end handle to 85% -> integer second
    vm.microWindowStart = 0;
    vm.microWindowEnd = 73;
    await wrapper.vm.$nextTick();
    await wrapper.find('[data-test="end-handle"]').trigger('mousedown');
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 85 }));
    const ends = wrapper.emitted('update:end') as number[][] | undefined;
    expect(ends).toBeTruthy();
    expect(Number.isInteger(ends![ends!.length - 1]![0])).toBe(true);

    // Attempt to collapse end onto start -> clamped to start + 1 (integer)
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 5 }));
    const minEnd = (wrapper.emitted('update:end') as number[][]).pop()![0]!;
    expect(Number.isInteger(minEnd)).toBe(true);
    expect(minEnd).toBeGreaterThanOrEqual(11);

    // Edge auto-scroll emits integer seconds
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 99 }));
    vm.stepEdgeAutoScroll(1000);
    vm.stepEdgeAutoScroll(1100);
    for (const [val] of (wrapper.emitted('update:end') as number[][]) ?? []) {
      expect(Number.isInteger(val)).toBe(true);
    }

    window.dispatchEvent(new MouseEvent('mouseup'));
    wrapper.unmount();
  });

  it('never emits seek during drag, click, or edge auto-scroll', async () => {
    const wrapper = mount(TwoTierTimingSlider, {
      attachTo: document.body,
      props: {
        start: 10,
        end: 40,
        videoDuration: 150
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' }
        }
      }
    });

    const vm = wrapper.vm as unknown as SliderVm;
    vm.microWindowStart = 0;
    vm.microWindowEnd = 100;

    const sliderEl = wrapper.find('#modal-hook-slider').element as HTMLElement;
    mockSliderRect(sliderEl);

    // Click + drag end
    await wrapper
      .find('#modal-hook-slider')
      .trigger('mousedown', { clientX: 55 });
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 99 }));
    vm.stepEdgeAutoScroll(1000);
    vm.stepEdgeAutoScroll(1100);
    window.dispatchEvent(new MouseEvent('mouseup'));

    expect(wrapper.emitted('drag-start')).toBeTruthy();
    expect(wrapper.emitted('update:end')).toBeTruthy();
    expect(wrapper.emitted('drag-end')).toBeTruthy();
    expect(wrapper.emitted('seek')).toBeUndefined();

    wrapper.unmount();
  });

  it('emits drag-start before boundary update on micro-track click and commits new integer value on drag-end', async () => {
    const callOrder: string[] = [];
    interface DragEndPayload {
      mode: 'start' | 'end';
      initialStart: number;
      initialEnd: number;
      start: number;
      end: number;
    }

    const wrapper = mount(TwoTierTimingSlider, {
      attachTo: document.body,
      props: {
        start: 10,
        end: 40,
        videoDuration: 100,
        onDragStart: () => callOrder.push('drag-start'),
        'onUpdate:end': () => callOrder.push('update:end'),
        onDragEnd: () => callOrder.push('drag-end')
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' }
        }
      }
    });

    const vm = wrapper.vm as unknown as SliderVm;
    vm.microWindowStart = 0;
    vm.microWindowEnd = 100;

    const sliderEl = wrapper.find('#modal-hook-slider').element as HTMLElement;
    mockSliderRect(sliderEl);

    await wrapper
      .find('#modal-hook-slider')
      .trigger('mousedown', { clientX: 52 });
    window.dispatchEvent(new MouseEvent('mouseup'));

    expect(callOrder.slice(0, 3)).toEqual([
      'drag-start',
      'update:end',
      'drag-end'
    ]);
    const dragEndEvents = wrapper.emitted('drag-end') as
      DragEndPayload[][] | undefined;
    expect(dragEndEvents?.[0]?.[0]).toEqual({
      mode: 'end',
      initialStart: 10,
      initialEnd: 40,
      start: 10,
      end: 52
    });

    wrapper.unmount();
  });

  it('pans micro window on macro bar click and keyboard without seeking, hides spurious Re-center on short clips, and supports keyboard handles', async () => {
    // 1. Short video where micro window already covers entire duration -> macro click does NOT show spurious Re-center
    {
      const shortWrapper = mount(TwoTierTimingSlider, {
        props: {
          start: 5,
          end: 35,
          videoDuration: 45
        },
        global: {
          stubs: {
            Icon: { template: '<span class="icon-stub"></span>' }
          }
        }
      });
      const shortMacro = shortWrapper.find('[data-test="macro-track"]');
      mockSliderRect(shortMacro.element as HTMLElement, 200);
      await shortMacro.trigger('click', { clientX: 100 });
      expect(
        shortWrapper.find('[data-test="recenter-window-btn"]').exists()
      ).toBe(false);
      shortWrapper.unmount();
    }

    // 2. Long video panning, indicators, Re-center, and handle keyboard steps
    const wrapper = mount(TwoTierTimingSlider, {
      attachTo: document.body,
      props: {
        start: 10,
        end: 40,
        videoDuration: 300
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' }
        }
      }
    });

    const macroTrack = wrapper.find('[data-test="macro-track"]');
    expect(macroTrack.attributes('role')).toBe('slider');
    expect(macroTrack.attributes('tabindex')).toBe('0');
    mockSliderRect(macroTrack.element as HTMLElement, 300);

    // Click around 200s -> pans away from [10, 40] with zero seeks
    await macroTrack.trigger('click', { clientX: 200 });

    const vm = wrapper.vm as unknown as SliderVm;
    expect(vm.isPannedAway).toBe(true);
    expect(vm.microWindowStart).toBeGreaterThanOrEqual(150);
    expect(wrapper.emitted('seek')).toBeUndefined();

    // Out-of-window handles hidden; offscreen indicators + Re-center shown
    expect(wrapper.find('[data-test="start-handle"]').exists()).toBe(false);
    expect(wrapper.find('[data-test="end-handle"]').exists()).toBe(false);
    expect(
      wrapper.find('[data-test="offscreen-start-indicator"]').exists()
    ).toBe(true);
    expect(wrapper.find('[data-test="offscreen-end-indicator"]').exists()).toBe(
      true
    );
    expect(wrapper.find('[data-test="recenter-window-btn"]').exists()).toBe(
      true
    );

    // Clicking inside panned micro track pulls nearest boundary; releasing re-centers
    const sliderEl = wrapper.find('#modal-hook-slider').element as HTMLElement;
    mockSliderRect(sliderEl);
    await wrapper
      .find('#modal-hook-slider')
      .trigger('mousedown', { clientX: 20 });
    const ends = wrapper.emitted('update:end') as number[][] | undefined;
    expect(ends?.[0]?.[0]).toBeGreaterThan(150);
    window.dispatchEvent(new MouseEvent('mouseup'));
    expect(vm.isPannedAway).toBe(false);

    // Keyboard pan via ArrowRight on macro track -> pans away; Enter -> re-centers
    await macroTrack.trigger('keydown', { key: 'ArrowRight' });
    expect(vm.isPannedAway).toBe(true);
    await macroTrack.trigger('keydown', { key: 'Enter' });
    expect(vm.isPannedAway).toBe(false);

    // Keyboard step on start handle adjusts by 1s
    await wrapper
      .find('[data-test="start-handle"]')
      .trigger('keydown', { key: 'ArrowRight' });
    const startUpdates = wrapper.emitted('update:start') as
      number[][] | undefined;
    expect(startUpdates?.pop()?.[0]).toBe(11);

    wrapper.unmount();
  });

  it('formats durations over an hour in h:mm:ss while keeping mm:ss under one hour', () => {
    const wrapper = mount(TwoTierTimingSlider, {
      props: {
        start: 10,
        end: 40,
        videoDuration: 3665
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' }
        }
      }
    });

    const vm = wrapper.vm as unknown as SliderVm;
    expect(vm.formatDuration(300)).toBe('05:00');
    expect(vm.formatDuration(3665)).toBe('1:01:05');
    expect(wrapper.text()).toContain('00:00 / 1:01:05');
  });

  it('merges an immediate pointer drag into an active handle key-step session without duplicate drag events', async () => {
    vi.useFakeTimers();
    try {
      const wrapper = mount(TwoTierTimingSlider, {
        attachTo: document.body,
        props: {
          start: 10,
          end: 40,
          videoDuration: 100
        },
        global: {
          stubs: {
            Icon: { template: '<span class="icon-stub"></span>' }
          }
        }
      });

      const vm = wrapper.vm as unknown as SliderVm;
      vm.microWindowStart = 0;
      vm.microWindowEnd = 100;
      const sliderEl = wrapper.find('#modal-hook-slider')
        .element as HTMLElement;
      mockSliderRect(sliderEl);

      const endHandle = wrapper.find('[data-test="end-handle"]');
      await endHandle.trigger('keydown', { key: 'ArrowRight' });
      vm.microWindowStart = 0;
      vm.microWindowEnd = 100;
      await endHandle.trigger('mousedown');
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 50 }));
      window.dispatchEvent(new MouseEvent('mouseup'));
      vi.advanceTimersByTime(300);

      expect(wrapper.emitted('drag-start')).toHaveLength(1);
      expect(wrapper.emitted('drag-end')).toEqual([
        [
          {
            mode: 'end',
            initialStart: 10,
            initialEnd: 40,
            start: 10,
            end: 50
          }
        ]
      ]);

      wrapper.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('syncs pending handle key-step drag-end payload when the parent clamps changed props', async () => {
    vi.useFakeTimers();
    try {
      const wrapper = mount(TwoTierTimingSlider, {
        attachTo: document.body,
        props: {
          start: 10,
          end: 40,
          videoDuration: 100
        },
        global: {
          stubs: {
            Icon: { template: '<span class="icon-stub"></span>' }
          }
        }
      });

      const endHandle = wrapper.find('[data-test="end-handle"]');
      await endHandle.trigger('keydown', { key: 'ArrowRight' });
      await endHandle.trigger('keydown', { key: 'ArrowRight' });
      await endHandle.trigger('keydown', { key: 'ArrowRight' });
      // Caller clamps tighter than videoDuration after updating prop
      await wrapper.setProps({ end: 41 });

      vi.advanceTimersByTime(300);
      expect(wrapper.emitted('drag-end')).toEqual([
        [
          {
            mode: 'end',
            initialStart: 10,
            initialEnd: 40,
            start: 10,
            end: 41
          }
        ]
      ]);

      wrapper.unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('flushes pending handle key-step drag-end on unmount before the debounce expires', async () => {
    vi.useFakeTimers();
    try {
      const wrapper = mount(TwoTierTimingSlider, {
        attachTo: document.body,
        props: {
          start: 10,
          end: 40,
          videoDuration: 100
        },
        global: {
          stubs: {
            Icon: { template: '<span class="icon-stub"></span>' }
          }
        }
      });

      const endHandle = wrapper.find('[data-test="end-handle"]');
      await endHandle.trigger('keydown', { key: 'ArrowRight' });
      await endHandle.trigger('keydown', { key: 'ArrowRight' });

      // Unmount before the 300ms debounce timer fires
      wrapper.unmount();

      expect(wrapper.emitted('drag-end')).toEqual([
        [
          {
            mode: 'end',
            initialStart: 10,
            initialEnd: 40,
            start: 10,
            end: 42
          }
        ]
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reactively positions macro and micro playheads from currentTimeSource without currentTime prop', async () => {
    const timeRef = ref(25);
    const wrapper = mount(TwoTierTimingSlider, {
      props: {
        start: 10,
        end: 40,
        videoDuration: 300,
        currentTimeSource: () => timeRef.value
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' }
        }
      }
    });

    const macroPlayhead = wrapper.find('[data-test="macro-playhead"]');
    const microPlayhead = wrapper.find('[data-test="micro-playhead"]');
    expect(macroPlayhead.exists()).toBe(true);
    expect(microPlayhead.exists()).toBe(true);
    expect(macroPlayhead.attributes('style')).toContain('left: 8.33333');
    expect(microPlayhead.attributes('style')).toContain('left: 35.7142');

    timeRef.value = 35;
    await nextTick();

    expect(macroPlayhead.attributes('style')).toContain('left: 11.6666');
    expect(microPlayhead.attributes('style')).toContain('left: 50%');
  });

  it('enforces minDuration=5 across ARIA bounds, keyboard steps, and drag handles', async () => {
    const wrapper = mount(TwoTierTimingSlider, {
      attachTo: document.body,
      props: {
        start: 10,
        end: 16,
        videoDuration: 60,
        minDuration: 5
      },
      global: {
        stubs: {
          Icon: { template: '<span class="icon-stub"></span>' }
        }
      }
    });

    const startHandle = wrapper.find('[data-test="start-handle"]');
    const endHandle = wrapper.find('[data-test="end-handle"]');
    expect(startHandle.attributes('aria-valuemax')).toBe('11');
    expect(endHandle.attributes('aria-valuemin')).toBe('15');

    // Step start handle right twice (10 -> 11, then clamped at 11 to preserve 5s)
    await startHandle.trigger('keydown', { key: 'ArrowRight' });
    await startHandle.trigger('keydown', { key: 'ArrowRight' });
    const starts = wrapper.emitted('update:start') as number[][];
    expect(starts[starts.length - 1]?.[0]).toBe(11);

    // Step end handle left with Shift while prop start=10 (16 - 5 = 11 -> clamped to 10 + 5 = 15)
    await endHandle.trigger('keydown', { key: 'ArrowLeft', shiftKey: true });
    const ends = wrapper.emitted('update:end') as number[][];
    expect(ends[ends.length - 1]?.[0]).toBe(15);

    wrapper.unmount();
  });
});
