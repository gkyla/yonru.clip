import { describe, it, expect, vi, afterEach } from 'vitest';
import { nextTick, ref } from 'vue';
import { mount } from '@vue/test-utils';
import StudioPlaybackControlDeck from '../../app/components/shared/StudioPlaybackControlDeck.vue';

describe('StudioPlaybackControlDeck', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function mountDeck(props: Record<string, unknown> = {}) {
    return mount(StudioPlaybackControlDeck, {
      props: {
        isPlaying: false,
        currentTime: 12,
        duration: 65,
        volume: 0.75,
        isMuted: false,
        isFullscreen: false,
        showFullscreen: true,
        isVisible: true,
        density: 'standard',
        ...props
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });
  }

  it('renders both standard and canvas densities with tabular-nums sans typography and matte gold fill', () => {
    const standard = mountDeck({ density: 'standard' });
    const deckStd = standard.find('[data-testid="studio-control-deck"]');
    expect(deckStd.classes()).toContain('rounded-2xl');
    expect(deckStd.classes()).not.toContain('rounded-[32px]');

    const timeStd = standard.find('[data-testid="player-time-display"]');
    expect(timeStd.classes()).toContain('font-sans');
    expect(timeStd.classes()).toContain('tabular-nums');
    expect(timeStd.classes()).not.toContain('font-mono');
    expect(timeStd.text()).toContain('00:12 /');
    expect(timeStd.text()).toContain('01:05');

    const canvas = mountDeck({ density: 'canvas' });
    const deckCanvas = canvas.find('[data-testid="studio-control-deck"]');
    expect(deckCanvas.classes()).toContain('rounded-[32px]');
    expect(deckCanvas.classes()).toContain('bottom-10');
  });

  it('emits toggle-play, toggle-mute, and toggle-fullscreen on button clicks', async () => {
    const wrapper = mountDeck();

    await wrapper.find('[data-testid="player-play-btn"]').trigger('click');
    await wrapper.find('[data-testid="player-mute-btn"]').trigger('click');
    await wrapper
      .find('[data-testid="player-fullscreen-btn"]')
      .trigger('click');

    expect(wrapper.emitted('toggle-play')).toHaveLength(1);
    expect(wrapper.emitted('toggle-mute')).toHaveLength(1);
    expect(wrapper.emitted('toggle-fullscreen')).toHaveLength(1);
  });

  it('emits seek on scrubber drag and keyboard navigation', async () => {
    const wrapper = mountDeck({ currentTime: 20, duration: 100 });
    const scrubber = wrapper.find('[data-testid="player-scrubber"]');

    vi.spyOn(scrubber.element, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      width: 200,
      top: 0,
      bottom: 10,
      right: 200,
      height: 10,
      x: 0,
      y: 0,
      toJSON: () => ({})
    });

    await scrubber.trigger('mousedown', { clientX: 100 });
    expect(wrapper.emitted('scrub-start')).toHaveLength(1);
    expect(wrapper.emitted('seek')?.[0]).toEqual([50]);

    window.dispatchEvent(new MouseEvent('mouseup'));
    expect(wrapper.emitted('scrub-end')).toHaveLength(1);

    await scrubber.trigger('keydown', { key: 'ArrowRight' });
    expect(wrapper.emitted('seek')?.[1]).toEqual([25]);

    await scrubber.trigger('keydown', { key: 'ArrowLeft' });
    expect(wrapper.emitted('seek')?.[2]).toEqual([15]);

    await scrubber.trigger('keydown', { key: 'Home' });
    expect(wrapper.emitted('seek')?.[3]).toEqual([0]);

    await scrubber.trigger('keydown', { key: 'End' });
    expect(wrapper.emitted('seek')?.[4]).toEqual([100]);
  });

  it('emits set-volume on vertical volume drag and arrow keys', async () => {
    const wrapper = mountDeck({ volume: 0.5, isMuted: false });
    expect(wrapper.find('[data-testid="player-volume-percent"]').text()).toBe(
      '50%'
    );

    const vbar = wrapper.find('[data-testid="player-vertical-volume-bar"]');
    vi.spyOn(vbar.element, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      width: 24,
      top: 0,
      bottom: 100,
      right: 24,
      height: 100,
      x: 0,
      y: 0,
      toJSON: () => ({})
    });

    await vbar.trigger('mousedown', { clientY: 20 });
    expect(wrapper.emitted('set-volume')?.[0]).toEqual([0.8]);
    window.dispatchEvent(new MouseEvent('mouseup'));

    await vbar.trigger('keydown', { key: 'ArrowUp' });
    expect(wrapper.emitted('set-volume')?.[1]).toEqual([0.6]);

    await vbar.trigger('keydown', { key: 'ArrowDown' });
    expect(wrapper.emitted('set-volume')?.[2]).toEqual([0.4]);
  });

  it('emits focus-change true when focus enters deck and false when leaving', async () => {
    const wrapper = mountDeck();
    const deck = wrapper.find('[data-testid="studio-control-deck"]');
    const playBtn = wrapper.find('[data-testid="player-play-btn"]');

    await playBtn.trigger('focusin');
    expect(wrapper.emitted('focus-change')?.[0]).toEqual([true]);

    await deck.trigger('focusout', { relatedTarget: document.body });
    expect(wrapper.emitted('focus-change')?.[1]).toEqual([false]);
  });

  it('hides fullscreen button when showFullscreen is false and hides deck when isVisible is false', () => {
    const wrapper = mountDeck({ showFullscreen: false, isVisible: false });
    expect(wrapper.find('[data-testid="player-fullscreen-btn"]').exists()).toBe(
      false
    );
    const deck = wrapper.find('[data-testid="studio-control-deck"]');
    expect(deck.classes()).toContain('opacity-0');
    expect(deck.classes()).toContain('pointer-events-none');
  });

  it('reactively reads live playback time from currentTimeSource without currentTime prop', async () => {
    const timeRef = ref(12);
    const wrapper = mount(StudioPlaybackControlDeck, {
      props: {
        isPlaying: true,
        currentTimeSource: () => timeRef.value,
        duration: 60,
        volume: 0.8,
        isMuted: false
      },
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true
        }
      }
    });

    const timeDisplay = wrapper.find('[data-testid="player-time-display"]');
    const scrubber = wrapper.find('[data-testid="player-scrubber"]');
    expect(timeDisplay.text()).toContain('00:12 /');
    expect(scrubber.attributes('aria-valuenow')).toBe('12');
    expect(wrapper.find('.bg-accent-500').attributes('style')).toContain(
      'width: 20%'
    );

    timeRef.value = 30;
    await nextTick();

    expect(timeDisplay.text()).toContain('00:30 /');
    expect(scrubber.attributes('aria-valuenow')).toBe('30');
    expect(wrapper.find('.bg-accent-500').attributes('style')).toContain(
      'width: 50%'
    );
  });
});
