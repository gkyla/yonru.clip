// @vitest-environment nuxt
import { computed, defineComponent, nextTick, ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import {
  getArrowKeyDelta,
  useDraggableHud
} from '../../app/composables/useDraggableHud';
import type { SplitFramingHudPosition } from '../../app/types/clipper';

enableAutoUnmount(afterEach);

describe('useDraggableHud Composable', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
  });

  it('maps arrow keys to signed x/y step deltas and ignores other keys', () => {
    expect(getArrowKeyDelta('ArrowLeft', 16)).toEqual({ dx: -16, dy: 0 });
    expect(getArrowKeyDelta('ArrowRight', 48)).toEqual({ dx: 48, dy: 0 });
    expect(getArrowKeyDelta('ArrowUp', 16)).toEqual({ dx: 0, dy: -16 });
    expect(getArrowKeyDelta('ArrowDown', 48)).toEqual({ dx: 0, dy: 48 });
    expect(getArrowKeyDelta('Enter', 16)).toBeNull();
  });

  it('toggles float and dock on Enter/Space, clamps to viewport, and docks on 0/Home', async () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1280);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(720);

    const hudPos = ref<SplitFramingHudPosition | null>(null);

    const Harness = defineComponent({
      setup() {
        const hudRef = ref<HTMLElement | null>(null);
        const handleRef = ref<HTMLElement | null>(null);
        const api = useDraggableHud({
          hudRef,
          dragHandleRef: handleRef,
          position: computed(() => hudPos.value),
          setPosition: pos => {
            hudPos.value = pos;
          },
          resetPosition: () => {
            hudPos.value = null;
          }
        });
        return { hudRef, handleRef, ...api };
      },
      template: `
        <div ref="hudRef" data-testid="hud" :style="hudFloatingStyle">
          <button
            ref="handleRef"
            type="button"
            data-testid="handle"
            @pointerdown="startHudDrag"
            @dblclick.stop="resetHudPosition"
            @keydown="onHandleKeydown"
          >Handle</button>
        </div>
      `
    });

    const wrapper = mount(Harness, { attachTo: document.body });
    const hudEl = wrapper.find('[data-testid="hud"]').element as HTMLElement;
    vi.spyOn(hudEl, 'getBoundingClientRect').mockReturnValue({
      x: 1100,
      y: 600,
      left: 1100,
      top: 600,
      right: 1412,
      bottom: 800,
      width: 312,
      height: 200,
      toJSON: () => ({})
    });

    const handle = wrapper.find('[data-testid="handle"]');
    (handle.element as HTMLElement).focus();

    // Enter floats and clamps strictly inside viewport [8..max]
    await handle.trigger('keydown', { key: 'Enter' });
    await nextTick();
    expect(wrapper.vm.isHudFloating).toBe(true);
    expect(hudPos.value).toEqual({
      x: 960, // 1280 - 312 - 8
      y: 512, // 720 - 200 - 8
      width: 312
    });
    expect(document.activeElement).toBe(handle.element);

    // Space toggles back to docked and preserves focus
    await handle.trigger('keydown', { key: ' ', code: 'Space' });
    await nextTick();
    expect(wrapper.vm.isHudFloating).toBe(false);
    expect(hudPos.value).toBeNull();
    expect(document.activeElement).toBe(handle.element);

    // Enter floats again, then Home docks it back
    await handle.trigger('keydown', { key: 'Enter' });
    await nextTick();
    expect(wrapper.vm.isHudFloating).toBe(true);
    await handle.trigger('keydown', { key: 'Home' });
    await nextTick();
    expect(wrapper.vm.isHudFloating).toBe(false);
    expect(document.activeElement).toBe(handle.element);
  });
});
