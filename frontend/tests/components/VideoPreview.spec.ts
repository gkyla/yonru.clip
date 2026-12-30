// @vitest-environment nuxt
import { KeepAlive, defineComponent, nextTick, onUnmounted, ref } from 'vue';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import VideoPreview from '../../app/components/VideoPreview.vue';
import { useClipperState } from '../../app/composables/useClipperState';
import type { DirectPlayerBridge } from '../../app/utils/playerBridge';

enableAutoUnmount(afterEach);

describe('VideoPreview Component', () => {
  beforeEach(() => {
    const state = useClipperState();
    state.videoUrl.value = null;
    state.outputUrl.value = null;
    state.isPlaying.value = false;
    state.isMediaLoading.value = false;
    state.jobStatus.value = 'idle';
    state.clipId.value = null;
    state.isSwitchingClip.value = false;
    state.isNavigatingToEditor.value = false;
    useState<boolean>('isOverlayVisible', () => false).value = false;
    state.videoDuration.value = 0;
    state.thumbnailEditMode.value = false;
    state.thumbnailEnabled.value = false;
    state.thumbnailUrl.value = null;
    state.coverEnabled.value = false;
    state.coverUrl.value = null;
    state.coverDuration.value = 1.0;
    state.coverXOffset.value = 50;
    state.coverBackgroundDim.value = 0;
    state.coverBackgroundBlur.value = 0;
    state.coverTextOverlays.value = [];
    state.activeCoverTextId.value = null;
    state.activeCoverPanelTab.value = 'cover';
    state.isPickingCoverFrame.value = false;
    state.videoLayout.value = 'vertical';
    state.cropMode.value = 'face_tracking';
    state.cropMap.value = [];
    state.splitFramingMode.value = false;
    state.gamingFramingMode.value = false;
    state.gamingFramingView.value = 'layout';
    state.facecamRegionEditMode.value = false;
    state.facecamRegionDraft.value = null;
    state.splitFramingTarget.value = 'both';
    state.splitZoomTop.value = 1.0;
    state.splitZoomBottom.value = 1.0;
    state.splitOffsetXTop.value = 0;
    state.splitOffsetYTop.value = 0;
    state.splitOffsetXBottom.value = 0;
    state.splitOffsetYBottom.value = 0;
    state.currentTime.value = 0;
    state.timelineTracks.value = [
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ];
  });

  it('mounts successfully without TDZ ReferenceError on videoTime or isInThumbnailWindow', () => {
    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: true,
          Layer: true,
          Label: true,
          Tag: true,
          Text: true,
          Rect: true,
          Transformer: true
        }
      }
    });

    expect(wrapper.exists()).toBe(true);
  });

  it('mounts in-memory RemotionPlayer component inside ClientOnly with zero native preview <video> element', async () => {
    const state = useClipperState();
    state.videoUrl.value = 'http://localhost:8000/sample.mp4';

    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: {
            template: '<div class="client-only-stub"><slot /></div>'
          },
          RemotionPlayer: {
            props: ['bridge'],
            template: '<div class="remotion-player-stub"></div>'
          },
          Stage: true,
          Layer: true,
          Label: true,
          Tag: true,
          Text: true,
          Rect: true,
          Transformer: true
        }
      }
    });

    // Confirm legacy iframe and dead dual-decoder #preview-video-element are eliminated
    expect(wrapper.find('iframe').exists()).toBe(false);
    expect(wrapper.find('#preview-video-element').exists()).toBe(false);
    expect(wrapper.find('video').exists()).toBe(false);

    // Confirm RemotionPlayer is mounted
    const playerStub = wrapper.find('.remotion-player-stub');
    expect(playerStub.exists()).toBe(true);
  });

  it('renders ClientOnly fallback placeholder when client fallback is active', async () => {
    const state = useClipperState();
    state.videoUrl.value = 'http://localhost:8000/sample.mp4';

    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: {
            template:
              '<div class="client-only-fallback"><slot name="fallback" /></div>'
          },
          RemotionPlayer: true,
          Stage: true,
          Layer: true,
          Label: true,
          Tag: true,
          Text: true,
          Rect: true,
          Transformer: true
        }
      }
    });

    expect(wrapper.text()).toContain('Loading video player...');
  });

  it('projects single-decoder metadata, readiness, and auto-adaptive subtitle settings through the Remotion bridge', async () => {
    const state = useClipperState();
    state.videoUrl.value = 'http://localhost:8000/sample.mp4';
    state.isMediaLoading.value = true;
    state.videoDuration.value = 0;
    state.autoAdaptiveSubtitles.value = true;
    state.subtitlePosition.value = 'bottom';
    state.subtitleOffset.value = 120;

    let capturedBridge: DirectPlayerBridge | null = null;
    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: {
            props: ['bridge'],
            setup(props: Record<string, unknown>) {
              capturedBridge = props.bridge as DirectPlayerBridge;
              return {};
            },
            template: '<div class="remotion-player-stub"></div>'
          },
          Stage: true,
          Layer: true,
          Label: true,
          Tag: true,
          Text: true,
          Rect: true,
          Transformer: true
        }
      }
    });

    expect(capturedBridge).not.toBeNull();
    capturedBridge!.emitMediaMetadata(1280, 720, 18.5);
    capturedBridge!.emitMediaReady();
    await nextTick();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

    expect(state.videoDuration.value).toBe(18.5);
    expect(state.isMediaLoading.value).toBe(false);
    expect(capturedBridge!.currentProps).toEqual(
      expect.objectContaining({
        sourceWidth: 1280,
        sourceHeight: 720,
        autoAdaptiveSubtitles: true,
        position: 'bottom',
        subtitleOffset: 120
      })
    );
    expect((wrapper.vm as any).videoAspect).toBeCloseTo(1280 / 720);
  });

  it('gates Timeline Text Layer and Cover Slide Konva stages on item visibility and cover state', async () => {
    const state = useClipperState();
    state.videoUrl.value = 'http://localhost:8000/sample.mp4';
    state.thumbnailUrl.value = 'http://localhost:8000/cover.jpg';
    state.thumbnailEnabled.value = true;
    state.thumbnailDuration.value = 2.0;
    state.currentTime.value = 3.0; // outside cover window
    state.thumbnailEditMode.value = false;

    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: {
            template: '<div data-testid="konva-stage"><slot /></div>'
          },
          Layer: {
            template: '<div data-testid="konva-layer"><slot /></div>'
          },
          Label: {
            template: '<div data-testid="konva-label"><slot /></div>'
          },
          Tag: true,
          Text: true,
          Rect: true,
          Transformer: true
        }
      }
    });

    // Zero timeline text items and outside cover window => 0 Konva stages mounted
    expect(wrapper.findAll('[data-testid="konva-stage"]')).toHaveLength(0);
    expect(wrapper.find('[data-testid="cover-slide-preview"]').exists()).toBe(
      false
    );

    // Add a visible text item starting later (5s..10s); currentTime is 3s (cue gap)
    // Stage mounts and remains mounted across cue gaps
    state.timelineTracks.value = [
      {
        id: 'text',
        name: 'Text 1',
        type: 'text',
        hidden: false,
        items: [{ id: 't1', start: 5, duration: 5, content: 'Later' }]
      },
      { id: 'video', name: 'Main Video', type: 'video', items: [] }
    ];
    await nextTick();
    expect(wrapper.findAll('[data-testid="konva-stage"]')).toHaveLength(1);
    expect(wrapper.findAll('[data-testid="konva-label"]')).toHaveLength(0);

    // Entering Cover Slide edit mode mounts Cover Slide Konva stage and unmounts Timeline Text stage
    state.thumbnailEditMode.value = true;
    await nextTick();
    const coverStage = wrapper.find('[data-testid="cover-slide-preview"]');
    expect(coverStage.exists()).toBe(true);
    expect(coverStage.find('[data-testid="konva-stage"]').exists()).toBe(true);
  });

  it('pauses playback and detaches/reattaches window keydown and resize listeners cleanly across keepalive deactivation', async () => {
    const state = useClipperState();
    state.outputUrl.value = 'http://localhost:8000/static/output/rendered.mp4';
    state.isPlaying.value = true;

    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');

    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: true,
          Layer: true,
          Label: true,
          Tag: true,
          Text: true,
          Rect: true,
          Transformer: true
        }
      }
    });

    const videoEl = wrapper.find<HTMLVideoElement>(
      '[data-testid="rendered-video-element"]'
    );
    let isPaused = false;
    const playSpy = vi
      .spyOn(videoEl.element, 'play')
      .mockImplementation(async () => {
        isPaused = false;
      });
    const pauseSpy = vi
      .spyOn(videoEl.element, 'pause')
      .mockImplementation(() => {
        isPaused = true;
      });
    Object.defineProperty(videoEl.element, 'paused', {
      get: () => isPaused,
      configurable: true
    });

    const instance = wrapper.vm.$.vnode.component as {
      da?: Array<() => void>;
      a?: Array<() => void>;
    } | null;
    expect(instance?.da?.length).toBeGreaterThan(0);

    // Deactivate (navigating away under keepalive)
    instance?.da?.forEach(hook => hook());
    await nextTick();

    expect(state.isPlaying.value).toBe(false);
    expect(pauseSpy).toHaveBeenCalled();
    expect(removeSpy).toHaveBeenCalledWith('keydown', expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith('resize', expect.any(Function));

    // Space keydown while deactivated must not trigger play()
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', code: 'Space' })
    );
    await nextTick();
    expect(playSpy).not.toHaveBeenCalled();

    // Re-activate -> listeners reattach without duplicates
    addSpy.mockClear();
    instance?.a?.forEach(hook => hook());
    await nextTick();
    expect(
      addSpy.mock.calls.filter(call => String(call[0]) === 'keydown')
    ).toHaveLength(1);
    expect(
      addSpy.mock.calls.filter(call => String(call[0]) === 'resize')
    ).toHaveLength(1);

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', code: 'Space' })
    );
    await nextTick();
    expect(playSpy).toHaveBeenCalledTimes(1);

    removeSpy.mockClear();
    wrapper.unmount();
    expect(removeSpy).toHaveBeenCalledWith('resize', expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith('keydown', expect.any(Function));

    addSpy.mockRestore();
    removeSpy.mockRestore();
  });

  it('renders realistic TikTokSafeZoneOverlay when activeSafeZone is set to tiktok', async () => {
    const state = useClipperState();
    state.videoUrl.value = 'http://localhost:8000/sample.mp4';
    state.activeSafeZone.value = 'tiktok';
    state.safeZoneOpacity.value = 65;

    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: true,
          Layer: true,
          Label: true,
          Tag: true,
          Text: true,
          Rect: true,
          Transformer: true
        }
      }
    });

    const tikTokOverlay = wrapper.findComponent({
      name: 'TikTokSafeZoneOverlay'
    });
    expect(tikTokOverlay.exists()).toBe(true);
    expect(tikTokOverlay.props('opacity')).toBe(65);
  });

  it('renders realistic ReelsSafeZoneOverlay when activeSafeZone is set to reels', async () => {
    const state = useClipperState();
    state.videoUrl.value = 'http://localhost:8000/sample.mp4';
    state.activeSafeZone.value = 'reels';
    state.safeZoneOpacity.value = 70;

    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: true,
          Layer: true,
          Label: true,
          Tag: true,
          Text: true,
          Rect: true,
          Transformer: true
        }
      }
    });

    const reelsOverlay = wrapper.findComponent({
      name: 'ReelsSafeZoneOverlay'
    });
    expect(reelsOverlay.exists()).toBe(true);
    expect(reelsOverlay.props('opacity')).toBe(70);
  });

  it('renders realistic YouTubeShortsSafeZoneOverlay when activeSafeZone is set to shorts', async () => {
    const state = useClipperState();
    state.videoUrl.value = 'http://localhost:8000/sample.mp4';
    state.activeSafeZone.value = 'shorts';
    state.safeZoneOpacity.value = 85;

    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: true,
          Layer: true,
          Label: true,
          Tag: true,
          Text: true,
          Rect: true,
          Transformer: true
        }
      }
    });

    const shortsOverlay = wrapper.findComponent({
      name: 'YouTubeShortsSafeZoneOverlay'
    });
    expect(shortsOverlay.exists()).toBe(true);
    expect(shortsOverlay.props('opacity')).toBe(85);
  });

  it('renders dynamic Canvas Snapping Guides SVG lines when snapping is active', async () => {
    const snapping = useSnappingGuides();
    snapping.isSnappingEnabled.value = true;
    snapping.activeGuides.value = {
      vertical: { position: 540, type: 'center' },
      horizontal: { position: 1470, type: 'safe' }
    };

    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: true,
          Layer: true,
          Label: true,
          Tag: true,
          Text: true,
          Rect: true,
          Transformer: true
        }
      }
    });

    const guidesSvg = wrapper.find('[data-testid="canvas-snapping-guides"]');
    expect(guidesSvg.exists()).toBe(true);

    const verticalLine = guidesSvg.find('line[data-guide="vertical"]');
    expect(verticalLine.exists()).toBe(true);
    expect(verticalLine.attributes('stroke')).toBe('#06b6d4');

    const horizontalLine = guidesSvg.find('line[data-guide="horizontal"]');
    expect(horizontalLine.exists()).toBe(true);
    expect(horizontalLine.attributes('stroke')).toBe('#ffd700');
  });

  it('renders studio playback control deck with custom controls and no native controls attribute', async () => {
    const state = useClipperState();
    state.outputUrl.value =
      'http://localhost:8000/static/output/rendered_test.mp4';

    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: true,
          Layer: true,
          Label: true,
          Tag: true,
          Text: true,
          Rect: true,
          Transformer: true
        }
      }
    });

    const previewContainer = wrapper.find(
      '[data-testid="rendered-clip-preview"]'
    );
    expect(previewContainer.exists()).toBe(true);

    const videoEl = wrapper.find('[data-testid="rendered-video-element"]');
    expect(videoEl.exists()).toBe(true);
    expect(videoEl.attributes('autoplay')).toBeUndefined();
    expect(videoEl.attributes('controls')).toBeUndefined();

    // Studio Control Deck Elements
    expect(wrapper.find('[data-testid="studio-control-deck"]').exists()).toBe(
      true
    );
    expect(wrapper.find('[data-testid="player-play-btn"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="player-scrubber"]').exists()).toBe(true);
    const timeDisplay = wrapper.find('[data-testid="player-time-display"]');
    expect(timeDisplay.exists()).toBe(true);
    expect(timeDisplay.classes()).toContain('font-sans');
    expect(timeDisplay.classes()).not.toContain('font-mono');
    expect(wrapper.find('[data-testid="player-mute-btn"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="player-fullscreen-btn"]').exists()).toBe(
      true
    );

    expect(wrapper.find('[data-testid="back-to-editor-btn"]').exists()).toBe(
      true
    );
    expect(
      wrapper.find('[data-testid="open-folder-canvas-btn"]').exists()
    ).toBe(true);
    expect(wrapper.find('[data-testid="download-canvas-btn"]').exists()).toBe(
      true
    );
  });

  it('toggles mute when player-mute-btn is clicked', async () => {
    const state = useClipperState();
    state.outputUrl.value =
      'http://localhost:8000/static/output/rendered_test.mp4';

    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: true,
          Layer: true,
          Label: true,
          Tag: true,
          Text: true,
          Rect: true,
          Transformer: true
        }
      }
    });

    const muteBtn = wrapper.find('[data-testid="player-mute-btn"]');
    expect(muteBtn.exists()).toBe(true);
    const videoEl = wrapper.find<HTMLVideoElement>(
      '[data-testid="rendered-video-element"]'
    );

    expect(videoEl.element.muted).toBe(false);
    await muteBtn.trigger('click');
    expect(videoEl.element.muted).toBe(true);
    await muteBtn.trigger('click');
    expect(videoEl.element.muted).toBe(false);
  });

  it('clicking back-to-editor-btn clears outputUrl to return to editor', async () => {
    const state = useClipperState();
    state.outputUrl.value =
      'http://localhost:8000/static/output/rendered_test.mp4';

    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: true,
          Layer: true,
          Label: true,
          Tag: true,
          Text: true,
          Rect: true,
          Transformer: true
        }
      }
    });

    await wrapper.find('[data-testid="back-to-editor-btn"]').trigger('click');
    expect(state.outputUrl.value).toBeNull();
  });

  it('triggers play() when shouldPlayRendered becomes true', async () => {
    const state = useClipperState();
    state.outputUrl.value =
      'http://localhost:8000/static/output/rendered_test.mp4';
    state.shouldPlayRendered.value = false;

    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: true,
          Layer: true,
          Label: true,
          Tag: true,
          Text: true,
          Rect: true,
          Transformer: true
        }
      }
    });

    const videoEl = wrapper.find<HTMLVideoElement>(
      '[data-testid="rendered-video-element"]'
    );
    const playSpy = vi
      .spyOn(videoEl.element, 'play')
      .mockResolvedValue(undefined);

    state.shouldPlayRendered.value = true;
    await wrapper.vm.$nextTick();
    await new Promise(r => setTimeout(r, 10));

    expect(playSpy).toHaveBeenCalled();
  });

  it('controls volume via vertical volume bar and updates video element volume', async () => {
    const state = useClipperState();
    state.outputUrl.value =
      'http://localhost:8000/static/output/rendered_test.mp4';

    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: true,
          Layer: true,
          Label: true,
          Tag: true,
          Text: true,
          Rect: true,
          Transformer: true
        }
      }
    });

    const volumeDeck = wrapper.find('[data-testid="player-volume-control"]');
    expect(volumeDeck.exists()).toBe(true);

    const volumeSlider = wrapper.find(
      '[data-testid="player-vertical-volume-bar"]'
    );
    expect(volumeSlider.exists()).toBe(true);

    const videoEl = wrapper.find<HTMLVideoElement>(
      '[data-testid="rendered-video-element"]'
    );
    expect(videoEl.element.volume).toBe(1);
    expect(wrapper.find('[data-testid="player-volume-percent"]').exists()).toBe(
      true
    );
  });

  it('handles keyboard shortcuts in Rendered Clip Preview Canvas (Space to toggle play/pause, Escape to exit preview)', async () => {
    const state = useClipperState();
    state.outputUrl.value =
      'http://localhost:8000/static/output/rendered_test.mp4';

    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: true,
          Layer: true,
          Label: true,
          Tag: true,
          Text: true,
          Rect: true,
          Transformer: true
        }
      }
    });

    const videoEl = wrapper.find<HTMLVideoElement>(
      '[data-testid="rendered-video-element"]'
    );
    const playSpy = vi
      .spyOn(videoEl.element, 'play')
      .mockResolvedValue(undefined);
    const pauseSpy = vi
      .spyOn(videoEl.element, 'pause')
      .mockImplementation(() => {});

    // Space keydown triggers playback
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', code: 'Space' })
    );
    await wrapper.vm.$nextTick();
    expect(playSpy).toHaveBeenCalled();

    // Space dispatched from a focused button or link must NOT hijack play/pause
    playSpy.mockClear();
    const btn = document.createElement('button');
    document.body.appendChild(btn);
    btn.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true })
    );
    await wrapper.vm.$nextTick();
    expect(playSpy).not.toHaveBeenCalled();
    btn.remove();

    // Escape keydown calls exitRenderPreview and clears outputUrl
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape' })
    );
    await wrapper.vm.$nextTick();
    expect(state.outputUrl.value).toBeNull();
  });

  it('does not render timeline text layers or allow text dragging when rendered preview is active', async () => {
    const state = useClipperState();
    state.videoUrl.value = 'http://localhost:8000/sample.mp4';
    state.outputUrl.value =
      'http://localhost:8000/static/output/rendered_test.mp4';

    const textTrack = state.timelineTracks.value.find(
      (t: any) => t.id === 'text'
    );
    if (textTrack) {
      textTrack.items = [
        {
          id: 'test-text-item',
          start: 0,
          duration: 10,
          content: 'TEST OVERLAY TEXT',
          x: 540,
          y: 960,
          fontSize: 80,
          font: 'Outfit',
          color: '#ffffff'
        }
      ];
    }
    state.currentTime.value = 2;

    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: {
            template: '<div data-testid="konva-stage"><slot /></div>'
          },
          Layer: {
            template: '<div data-testid="konva-layer"><slot /></div>'
          },
          Label: {
            template: '<div data-testid="konva-label"><slot /></div>'
          },
          Tag: true,
          Text: true,
          Rect: true,
          Transformer: true
        }
      }
    });

    // The rendered clip preview should exist
    expect(wrapper.find('[data-testid="rendered-clip-preview"]').exists()).toBe(
      true
    );

    // The timeline text layer and Konva stage/label must NOT be rendered when outputUrl is active
    expect(wrapper.find('[data-testid="konva-stage"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="konva-label"]').exists()).toBe(false);

    // Also verify rendered-clip-preview has z-50 or higher so it is never trapped under z-45
    const previewContainer = wrapper.find(
      '[data-testid="rendered-clip-preview"]'
    );
    expect(previewContainer.classes()).not.toContain('z-30');

    // Clicking "Back to Editor" clears outputUrl and restores the editor text layer
    await wrapper.find('[data-testid="back-to-editor-btn"]').trigger('click');
    expect(state.outputUrl.value).toBeNull();
    await wrapper.vm.$nextTick();

    expect(wrapper.find('[data-testid="rendered-clip-preview"]').exists()).toBe(
      false
    );
    expect(wrapper.find('[data-testid="konva-stage"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="konva-label"]').exists()).toBe(true);
  });

  it('gates Konva text strokeEnabled and strokeWidth on outline state', () => {
    const state = useClipperState();
    state.videoUrl.value = 'http://localhost:8000/sample.mp4';
    state.currentTime.value = 1;

    const textTrack = state.timelineTracks.value.find(
      (t: { id: string }) => t.id === 'text'
    );
    expect(textTrack).toBeDefined();
    textTrack!.items = [
      {
        id: 't-off',
        start: 0,
        duration: 5,
        content: 'OUTLINE OFF',
        x: 100,
        y: 100,
        showStroke: false,
        strokeWidth: 5,
        strokeColor: '#000000'
      },
      {
        id: 't-undef',
        start: 0,
        duration: 5,
        content: 'OUTLINE UNDEFINED',
        x: 100,
        y: 250,
        showStroke: undefined,
        strokeWidth: 5,
        strokeColor: '#000000'
      },
      {
        id: 't-default-width',
        start: 0,
        duration: 5,
        content: 'OUTLINE DEFAULT WIDTH',
        x: 100,
        y: 400,
        showStroke: true,
        strokeWidth: undefined,
        strokeColor: '#FF0000'
      },
      {
        id: 't-zero-width',
        start: 0,
        duration: 5,
        content: 'OUTLINE ZERO WIDTH',
        x: 100,
        y: 550,
        showStroke: true,
        strokeWidth: 0,
        strokeColor: '#000000'
      }
    ];

    const capturedConfigs: Array<Record<string, unknown>> = [];
    mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: { template: '<div><slot /></div>' },
          Layer: { template: '<div><slot /></div>' },
          Label: { template: '<div><slot /></div>' },
          Tag: true,
          Text: {
            props: ['config'],
            setup(props: Record<string, unknown>) {
              capturedConfigs.push(props.config as Record<string, unknown>);
              return {};
            },
            template: '<div data-testid="konva-text-stub" />'
          },
          Rect: true,
          Transformer: true
        }
      }
    });

    const configByText = (label: string) =>
      capturedConfigs.find(cfg => cfg.text === label);

    expect(configByText('OUTLINE OFF')).toEqual(
      expect.objectContaining({ strokeEnabled: false, strokeWidth: 0 })
    );
    expect(configByText('OUTLINE UNDEFINED')).toEqual(
      expect.objectContaining({ strokeEnabled: false, strokeWidth: 0 })
    );
    expect(configByText('OUTLINE DEFAULT WIDTH')).toEqual(
      expect.objectContaining({
        strokeEnabled: true,
        strokeWidth: 10,
        fillAfterStrokeEnabled: true
      })
    );
    expect(configByText('OUTLINE ZERO WIDTH')).toEqual(
      expect.objectContaining({ strokeEnabled: false, strokeWidth: 0 })
    );
  });

  it('gates Konva text shadowEnabled and shadowBlur on shadow state', () => {
    const state = useClipperState();
    state.videoUrl.value = 'http://localhost:8000/sample.mp4';
    state.currentTime.value = 1;

    const textTrack = state.timelineTracks.value.find(
      (t: { id: string }) => t.id === 'text'
    );
    expect(textTrack).toBeDefined();
    textTrack!.items = [
      {
        id: 's-off',
        start: 0,
        duration: 5,
        content: 'SHADOW OFF',
        x: 100,
        y: 100,
        shadowBlur: 0,
        shadowColor: '#000000',
        shadowOpacity: 0.5,
        shadowOffsetX: 5,
        shadowOffsetY: 5
      },
      {
        id: 's-undef',
        start: 0,
        duration: 5,
        content: 'SHADOW UNDEFINED',
        x: 100,
        y: 250,
        shadowBlur: undefined,
        shadowColor: '#000000',
        shadowOpacity: 0.5,
        shadowOffsetX: 5,
        shadowOffsetY: 5
      },
      {
        id: 's-on',
        start: 0,
        duration: 5,
        content: 'SHADOW ON',
        x: 100,
        y: 400,
        shadowBlur: 10,
        shadowColor: '#112233',
        shadowOpacity: 0.5,
        shadowOffsetX: 5,
        shadowOffsetY: 5
      },
      {
        id: 's-zero-opacity',
        start: 0,
        duration: 5,
        content: 'SHADOW ZERO OPACITY',
        x: 100,
        y: 550,
        shadowBlur: 10,
        shadowColor: '#000000',
        shadowOpacity: 0,
        shadowOffsetX: 5,
        shadowOffsetY: 5
      }
    ];

    const capturedConfigs: Array<Record<string, unknown>> = [];
    mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: { template: '<div><slot /></div>' },
          Layer: { template: '<div><slot /></div>' },
          Label: { template: '<div><slot /></div>' },
          Tag: true,
          Text: {
            props: ['config'],
            setup(props: Record<string, unknown>) {
              capturedConfigs.push(props.config as Record<string, unknown>);
              return {};
            },
            template: '<div data-testid="konva-text-stub" />'
          },
          Rect: true,
          Transformer: true
        }
      }
    });

    const configByText = (label: string) =>
      capturedConfigs.find(cfg => cfg.text === label);

    expect(configByText('SHADOW OFF')).toEqual(
      expect.objectContaining({ shadowEnabled: false, shadowBlur: 0 })
    );
    expect(configByText('SHADOW UNDEFINED')).toEqual(
      expect.objectContaining({ shadowEnabled: false, shadowBlur: 0 })
    );
    expect(configByText('SHADOW ON')).toEqual(
      expect.objectContaining({
        shadowEnabled: true,
        shadowBlur: 10,
        shadowColor: '#112233',
        shadowOpacity: 0.5,
        shadowOffset: { x: 5, y: 5 }
      })
    );
    expect(configByText('SHADOW ZERO OPACITY')).toEqual(
      expect.objectContaining({ shadowEnabled: false })
    );
  });

  it('mounts transparent Konva image hitboxes before text nodes with cyan Transformer and no v-image pixel rendering', async () => {
    const state = useClipperState();
    state.videoUrl.value = 'http://localhost:8000/sample.mp4';
    state.currentTime.value = 1;
    state.selectedTimelineItem.value = null;

    const imageItem = {
      id: 'img-1',
      assetId: 'asset-1',
      type: 'image' as const,
      name: 'sticker.png',
      src: '/assets/image_library/sticker.png',
      start: 0,
      duration: 5,
      x: 270,
      y: 690,
      width: 540,
      height: 540,
      naturalWidth: 540,
      naturalHeight: 540
    };
    const textItem = {
      id: 'txt-1',
      type: 'text' as const,
      start: 0,
      duration: 5,
      content: 'ABOVE IMAGE',
      x: 540,
      y: 960
    };

    state.timelineTracks.value = [
      { id: 'text', name: 'Text 1', type: 'text', items: [textItem] },
      { id: 'image', name: 'Image 1', type: 'image', items: [imageItem] },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ];

    const capturedRectConfigs: Array<Record<string, unknown>> = [];
    const capturedTransformerConfigs: Array<Record<string, unknown>> = [];

    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: { template: '<div data-testid="konva-stage"><slot /></div>' },
          Layer: { template: '<div data-testid="konva-layer"><slot /></div>' },
          Label: {
            template: '<div data-testid="konva-label-stub"><slot /></div>'
          },
          Tag: true,
          Text: true,
          Rect: {
            props: ['config'],
            setup(props: Record<string, unknown>) {
              capturedRectConfigs.push(props.config as Record<string, unknown>);
              return {};
            },
            template: '<div data-testid="konva-rect-stub" />'
          },
          Transformer: {
            props: ['config'],
            setup(props: Record<string, unknown>) {
              capturedTransformerConfigs.push(
                props.config as Record<string, unknown>
              );
              return {};
            },
            template: '<div data-testid="konva-transformer-stub" />'
          }
        }
      }
    });

    // Hybrid compositing: zero Konva Image nodes (Remotion renders image pixels)
    expect(wrapper.findAll('v-image').length).toBe(0);

    const hitboxes = wrapper.findAll('[data-testid="image-hitbox"]');
    expect(hitboxes.length).toBe(1);
    expect(capturedRectConfigs[0]).toEqual(
      expect.objectContaining({
        x: 540,
        y: 960,
        offsetX: 270,
        offsetY: 270,
        width: 540,
        height: 540,
        rotation: 0,
        fill: 'rgba(0, 0, 0, 0.001)',
        name: 'img-img-1',
        draggable: true
      })
    );

    // Hitboxes render BEFORE text labels inside the same Konva layer so text stays above images
    const layerHtml = wrapper.find('[data-testid="konva-layer"]').html();
    const hitboxIndex = layerHtml.indexOf('image-hitbox');
    const labelIndex = layerHtml.indexOf('konva-label-stub');
    expect(hitboxIndex).toBeGreaterThan(-1);
    expect(labelIndex).toBeGreaterThan(hitboxIndex);

    // Selecting image item mounts cyan 4-corner proportional & rotatable Transformer
    state.selectedTimelineItem.value = imageItem;
    await nextTick();

    const imgTransformer = wrapper.find('[data-testid="image-transformer"]');
    expect(imgTransformer.exists()).toBe(true);
    expect(capturedTransformerConfigs).toContainEqual(
      expect.objectContaining({
        rotateEnabled: true,
        rotateAnchorCursor: expect.stringContaining('data:image/svg+xml'),
        keepRatio: true,
        borderStroke: '#22d3ee',
        anchorStroke: '#22d3ee',
        enabledAnchors: ['top-left', 'top-right', 'bottom-left', 'bottom-right']
      })
    );
  });

  it('mounts pointer-events-auto Konva stage when only Image Track items exist and blocks crop drag while selected', async () => {
    const state = useClipperState();
    state.videoUrl.value = 'http://localhost:8000/sample.mp4';
    state.videoLayout.value = 'vertical';
    state.cropMode.value = 'manual';
    state.currentTime.value = 1;

    const imageItem = {
      id: 'img-only',
      type: 'image' as const,
      name: 'badge.png',
      src: '/assets/image_library/badge.png',
      start: 0,
      duration: 5,
      x: 200,
      y: 400,
      width: 300,
      height: 300
    };
    state.timelineTracks.value = [
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      { id: 'image', name: 'Image 1', type: 'image', items: [imageItem] },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ];
    state.selectedTimelineItem.value = imageItem;

    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: { template: '<div data-testid="konva-stage"><slot /></div>' },
          Layer: { template: '<div data-testid="konva-layer"><slot /></div>' },
          Label: true,
          Tag: true,
          Text: true,
          Rect: { template: '<div />' },
          Transformer: { template: '<div />' }
        }
      }
    });

    const stageWrapper = wrapper.find('.z-\\[45\\]');
    expect(stageWrapper.exists()).toBe(true);
    expect(stageWrapper.classes()).toContain('pointer-events-auto');
    expect(wrapper.find('[data-testid="image-hitbox"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="image-transformer"]').exists()).toBe(
      true
    );

    // Ensure background crop drag does not hijack dragging when image item is selected
    state.cropPercentX.value = 50;
    const panContainer = wrapper.find('.z-30');
    await panContainer.trigger('mousedown', { clientX: 250 });
    await panContainer.trigger('mousemove', { clientX: 450 });
    await panContainer.trigger('mouseup');
    expect(state.cropPercentX.value).toBe(50);
  });

  describe('Clip Switch Transition', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    function mountVideoPreviewWithBridge(
      options: { realTransition?: boolean } = {}
    ) {
      let capturedBridge: DirectPlayerBridge | null = null;
      const wrapper = mount(VideoPreview, {
        global: {
          stubs: {
            Icon: true,
            ClientOnly: { template: '<div><slot /></div>' },
            RemotionPlayer: {
              props: ['bridge'],
              setup(props: Record<string, unknown>) {
                capturedBridge = props.bridge as DirectPlayerBridge;
                return {};
              },
              template: '<div class="remotion-player-stub"></div>'
            },
            Stage: true,
            Layer: true,
            Label: true,
            Tag: true,
            Text: true,
            Rect: true,
            Transformer: true,
            ...(options.realTransition ? { transition: false } : {})
          }
        }
      });
      return {
        wrapper,
        getBridge: () => capturedBridge!
      };
    }

    function seedActiveReadyClip(
      state: ReturnType<typeof useClipperState>,
      id = '8_25_Hook_A'
    ) {
      state.clipId.value = id;
      state.videoUrl.value = `/assets/clips/test_folder/${id}/video.mp4`;
      state.jobStatus.value = 'ready';
      state.isMediaLoading.value = false;
      state.isNavigatingToEditor.value = false;
      state.isSwitchingClip.value = false;
    }

    it('renders minimal frosted curtain scoped to preview without headings or unmounting RemotionPlayer', async () => {
      vi.useFakeTimers();
      const state = useClipperState();
      seedActiveReadyClip(state, '8_25_Hook_A');

      const { wrapper } = mountVideoPreviewWithBridge();
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(false);

      state.beginClipSwitch('28_45_Hook_B');
      await nextTick();

      const curtain = wrapper.find('[data-testid="clip-switch-transition"]');
      expect(curtain.exists()).toBe(true);
      expect(curtain.attributes('role')).toBe('status');
      expect(curtain.attributes('aria-live')).toBe('polite');
      expect(curtain.find('h1, h2, h3, p, ol').exists()).toBe(false);
      expect(curtain.find('.sr-only').text()).toBe('Switching clip');
      expect(wrapper.find('.remotion-player-stub').exists()).toBe(true);
    });

    it('holds the curtain for a ~220ms minimum beat even when bundle and media settle faster', async () => {
      vi.useFakeTimers();
      const state = useClipperState();
      seedActiveReadyClip(state, '8_25_Hook_A');

      const { wrapper, getBridge } = mountVideoPreviewWithBridge();
      await nextTick();

      state.beginClipSwitch('28_45_Hook_B');
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(true);

      await vi.advanceTimersByTimeAsync(30);
      state.clipId.value = '28_45_Hook_B';
      state.videoUrl.value = '/assets/clips/test_folder/28_45_Hook_B/video.mp4';
      state.isSwitchingClip.value = false;
      state.isMediaLoading.value = false;
      await nextTick();

      await vi.advanceTimersByTimeAsync(30);
      getBridge().emitMediaReady();
      await nextTick();

      // At t=60ms and t=219ms the 220ms beat keeps the curtain visible
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(true);
      await vi.advanceTimersByTimeAsync(159);
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(true);

      // At t=220ms the beat completes and curtain fades away
      await vi.advanceTimersByTimeAsync(1);
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(false);
    });

    it('waits for REMOTION_MEDIA_READY after the 220ms beat when video decode is slower', async () => {
      vi.useFakeTimers();
      const state = useClipperState();
      seedActiveReadyClip(state, '8_25_Hook_A');

      const { wrapper, getBridge } = mountVideoPreviewWithBridge();
      await nextTick();

      state.beginClipSwitch('28_45_Hook_B');
      await nextTick();

      await vi.advanceTimersByTimeAsync(50);
      state.clipId.value = '28_45_Hook_B';
      state.videoUrl.value = '/assets/clips/test_folder/28_45_Hook_B/video.mp4';
      state.isSwitchingClip.value = false;
      await nextTick();

      // Even after 220ms beat passes (t=300ms), curtain remains until REMOTION_MEDIA_READY
      await vi.advanceTimersByTimeAsync(250);
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(true);

      await vi.advanceTimersByTimeAsync(200);
      getBridge().emitMediaReady();
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(false);
    });

    it('clears the curtain after the 4000ms safety timeout if REMOTION_MEDIA_READY never fires', async () => {
      vi.useFakeTimers();
      const state = useClipperState();
      seedActiveReadyClip(state, '8_25_Hook_A');

      const { wrapper } = mountVideoPreviewWithBridge();
      await nextTick();

      state.beginClipSwitch('28_45_Hook_B');
      await nextTick();
      state.clipId.value = '28_45_Hook_B';
      state.videoUrl.value = '/assets/clips/test_folder/28_45_Hook_B/video.mp4';
      state.isSwitchingClip.value = false;
      await nextTick();

      await vi.advanceTimersByTimeAsync(3999);
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(true);

      await vi.advanceTimersByTimeAsync(1);
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(false);
    });

    it('stays continuously visible across rapid superseding switches without premature dismissal', async () => {
      vi.useFakeTimers();
      const state = useClipperState();
      seedActiveReadyClip(state, '8_25_Hook_A');

      const { wrapper, getBridge } = mountVideoPreviewWithBridge();
      await nextTick();

      // Switch 1 at t=0ms
      state.beginClipSwitch('28_45_Hook_B');
      await nextTick();

      // Switch 2 supersedes at t=100ms
      await vi.advanceTimersByTimeAsync(100);
      state.beginClipSwitch('58_80_Hook_C');
      await nextTick();

      // t=220ms: Switch 1 timer would have fired here, must remain visible
      await vi.advanceTimersByTimeAsync(120);
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(true);

      // Switch 2 resolves and decodes before its fresh 220ms beat finishes at t=320ms
      await vi.advanceTimersByTimeAsync(20);
      state.clipId.value = '58_80_Hook_C';
      state.videoUrl.value = '/assets/clips/test_folder/58_80_Hook_C/video.mp4';
      state.isSwitchingClip.value = false;
      state.isMediaLoading.value = false;
      await nextTick();

      getBridge().emitMediaReady();
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(true);

      // At t=319ms still visible; at t=320ms dismissed cleanly
      await vi.advanceTimersByTimeAsync(79);
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(true);

      await vi.advanceTimersByTimeAsync(1);
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(false);
    });

    it('dismisses the curtain immediately on pipeline escalation, error, overlay opening, or Home navigation', async () => {
      vi.useFakeTimers();
      const state = useClipperState();
      const isOverlayVisible = useState<boolean>(
        'isOverlayVisible',
        () => false
      );
      const { wrapper } = mountVideoPreviewWithBridge();

      // 1. Escalation to transcribing
      seedActiveReadyClip(state, '8_25_Hook_A');
      await nextTick();
      state.beginClipSwitch('28_45_Hook_B');
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(true);
      state.jobStatus.value = 'transcribing';
      state.isSwitchingClip.value = false;
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(false);

      // 2. Load error
      seedActiveReadyClip(state, '8_25_Hook_A');
      await nextTick();
      state.beginClipSwitch('28_45_Hook_B');
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(true);
      state.jobStatus.value = 'error';
      state.isSwitchingClip.value = false;
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(false);

      // 3. Clip Preparation Overlay opens
      seedActiveReadyClip(state, '8_25_Hook_A');
      await nextTick();
      state.beginClipSwitch('28_45_Hook_B');
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(true);
      isOverlayVisible.value = true;
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(false);
      isOverlayVisible.value = false;

      // 4. Editor Transition Overlay takes over
      seedActiveReadyClip(state, '8_25_Hook_A');
      await nextTick();
      state.beginClipSwitch('28_45_Hook_B');
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(true);
      state.isNavigatingToEditor.value = true;
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(false);
    });

    it('gates Cover Slide readiness on cover image load plus 220ms beat without REMOTION_MEDIA_READY', async () => {
      vi.useFakeTimers();
      const state = useClipperState();
      seedActiveReadyClip(state, '8_25_Hook_A');
      state.coverEnabled.value = false;
      state.coverUrl.value = null;

      const { wrapper } = mountVideoPreviewWithBridge();
      await nextTick();

      // Slow cover image load: non-cover -> Cover Slide
      state.beginClipSwitch('28_45_Hook_B');
      await nextTick();

      await vi.advanceTimersByTimeAsync(30);
      state.clipId.value = '28_45_Hook_B';
      state.videoUrl.value = '/assets/clips/test_folder/28_45_Hook_B/video.mp4';
      state.coverEnabled.value = true;
      state.coverDuration.value = 1.0;
      state.coverUrl.value =
        'http://localhost:8000/assets/clips/test_folder/28_45_Hook_B/cover.jpg?t=2';
      state.currentTime.value = 0;
      state.isSwitchingClip.value = false;
      state.isMediaLoading.value = false;
      await nextTick();

      const coverImg = wrapper.find('[data-testid="cover-slide-image"]');
      expect(coverImg.exists()).toBe(true);

      // Curtain stays visible past 220ms beat while cover image has not loaded yet
      await vi.advanceTimersByTimeAsync(270); // t = 300ms
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(true);

      // Cover image load settles readiness immediately (without REMOTION_MEDIA_READY or 4000ms timeout)
      await coverImg.trigger('load');
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(false);
      expect(state.isMediaLoading.value).toBe(false);

      // Fast cover image load: holds until 220ms minimum beat completes
      state.beginClipSwitch('58_80_Hook_C');
      await nextTick();

      await vi.advanceTimersByTimeAsync(30);
      state.clipId.value = '58_80_Hook_C';
      state.videoUrl.value = '/assets/clips/test_folder/58_80_Hook_C/video.mp4';
      state.coverEnabled.value = true;
      state.coverDuration.value = 1.0;
      state.coverUrl.value =
        'http://localhost:8000/assets/clips/test_folder/58_80_Hook_C/cover.jpg?t=3';
      state.currentTime.value = 0;
      state.isSwitchingClip.value = false;
      state.isMediaLoading.value = false;
      await nextTick();

      await vi.advanceTimersByTimeAsync(20); // t = 50ms
      const nextCoverImg = wrapper.find('[data-testid="cover-slide-image"]');
      expect(nextCoverImg.exists()).toBe(true);
      await nextCoverImg.trigger('load');
      await nextTick();
      expect(state.isMediaLoading.value).toBe(false);

      // Still visible at t = 219ms; dismisses at t = 220ms
      await vi.advanceTimersByTimeAsync(169);
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(true);

      await vi.advanceTimersByTimeAsync(1);
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(false);
    });

    it('ignores stale Cover A loads during switch, handles cover image error, and resolves already-cached covers', async () => {
      vi.useFakeTimers();
      const state = useClipperState();
      seedActiveReadyClip(state, '8_25_Hook_A');
      state.coverEnabled.value = true;
      state.coverDuration.value = 1.0;
      state.coverUrl.value =
        'http://localhost:8000/assets/clips/test_folder/8_25_Hook_A/cover.jpg?t=1';
      state.currentTime.value = 0;

      const { wrapper } = mountVideoPreviewWithBridge();
      await nextTick();

      const initialCoverImg = wrapper.find('[data-testid="cover-slide-image"]');
      expect(initialCoverImg.exists()).toBe(true);

      // Begin switch to Cover B; stale Cover A load while isSwitchingClip=true must be ignored
      state.beginClipSwitch('28_45_Hook_B');
      state.isMediaLoading.value = true;
      await nextTick();

      await initialCoverImg.trigger('load');
      await nextTick();
      expect(state.isMediaLoading.value).toBe(true);

      // Atomic swap to Cover B
      await vi.advanceTimersByTimeAsync(30);
      state.clipId.value = '28_45_Hook_B';
      state.videoUrl.value = '/assets/clips/test_folder/28_45_Hook_B/video.mp4';
      state.coverUrl.value =
        'http://localhost:8000/assets/clips/test_folder/28_45_Hook_B/cover.jpg?t=2';
      state.isSwitchingClip.value = false;
      await nextTick();

      // Past 220ms beat (t = 300ms): still waiting on Cover B image
      await vi.advanceTimersByTimeAsync(270);
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(true);
      expect(state.isMediaLoading.value).toBe(true);

      // Cover B image errors: dismisses immediately and clears isMediaLoading
      await wrapper.find('[data-testid="cover-slide-image"]').trigger('error');
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(false);
      expect(state.isMediaLoading.value).toBe(false);

      // Already-cached Cover C (img.complete && img.naturalWidth > 0 without firing @load)
      const imgEl = wrapper.find('[data-testid="cover-slide-image"]')
        .element as HTMLImageElement;
      Object.defineProperty(imgEl, 'complete', {
        get: () => true,
        configurable: true
      });
      Object.defineProperty(imgEl, 'naturalWidth', {
        get: () => 1080,
        configurable: true
      });

      state.beginClipSwitch('58_80_Hook_C');
      await nextTick();

      await vi.advanceTimersByTimeAsync(30);
      state.clipId.value = '58_80_Hook_C';
      state.videoUrl.value = '/assets/clips/test_folder/58_80_Hook_C/video.mp4';
      state.coverUrl.value =
        'http://localhost:8000/assets/clips/test_folder/58_80_Hook_C/cover.jpg?t=3';
      state.isSwitchingClip.value = false;
      await nextTick();
      await nextTick();

      expect(state.isMediaLoading.value).toBe(false);

      await vi.advanceTimersByTimeAsync(189); // t = 219ms
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(true);

      await vi.advanceTimersByTimeAsync(1); // t = 220ms
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(false);
    });

    it('dismisses at 220ms minimum beat when Cover Slide is enabled but coverUrl is null', async () => {
      vi.useFakeTimers();
      const state = useClipperState();
      seedActiveReadyClip(state, '8_25_Hook_A');

      const { wrapper } = mountVideoPreviewWithBridge();
      await nextTick();

      state.beginClipSwitch('28_45_Hook_B');
      await nextTick();

      await vi.advanceTimersByTimeAsync(30);
      state.clipId.value = '28_45_Hook_B';
      state.videoUrl.value = '/assets/clips/test_folder/28_45_Hook_B/video.mp4';
      state.coverEnabled.value = true;
      state.coverDuration.value = 1.0;
      state.coverUrl.value = null;
      state.currentTime.value = 0;
      state.isSwitchingClip.value = false;
      await nextTick();

      expect(state.isMediaLoading.value).toBe(false);

      await vi.advanceTimersByTimeAsync(189); // t = 219ms
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(true);

      await vi.advanceTimersByTimeAsync(1); // t = 220ms
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(false);

      // If external sibling clears coverUrl mid-load (e.g. CoverEditor @error), still settles cleanly
      state.beginClipSwitch('60_85_Hook_D');
      await nextTick();

      await vi.advanceTimersByTimeAsync(30);
      state.clipId.value = '60_85_Hook_D';
      state.videoUrl.value = '/assets/clips/test_folder/60_85_Hook_D/video.mp4';
      state.coverEnabled.value = true;
      state.coverDuration.value = 1.0;
      state.coverUrl.value =
        'http://localhost:8000/assets/clips/test_folder/60_85_Hook_D/cover.jpg?t=4';
      state.currentTime.value = 0;
      state.isSwitchingClip.value = false;
      await nextTick();

      await vi.advanceTimersByTimeAsync(270);
      await nextTick();
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(true);

      state.coverUrl.value = null;
      await nextTick();
      expect(state.isMediaLoading.value).toBe(false);
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(false);
    });

    it('suppresses Cover Slide leave fade when switching from a Cover Slide clip to a non-cover clip', async () => {
      vi.useFakeTimers();
      const state = useClipperState();
      seedActiveReadyClip(state, '8_25_Hook_A');
      state.coverEnabled.value = true;
      state.coverDuration.value = 1.0;
      state.coverUrl.value =
        'http://localhost:8000/assets/clips/test_folder/8_25_Hook_A/cover.jpg?t=1';
      state.currentTime.value = 0;

      const { wrapper, getBridge } = mountVideoPreviewWithBridge({
        realTransition: true
      });
      await nextTick();
      await vi.advanceTimersByTimeAsync(50);

      expect(wrapper.find('[data-testid="cover-slide-preview"]').exists()).toBe(
        true
      );
      const initialBadge = wrapper.find('[data-testid="cover-slide-badge"]');
      expect(initialBadge.exists()).toBe(true);
      expect((initialBadge.element as HTMLElement).style.display).not.toBe(
        'none'
      );

      state.beginClipSwitch('28_45_Hook_B');
      await nextTick();

      await vi.advanceTimersByTimeAsync(30);
      state.clipId.value = '28_45_Hook_B';
      state.videoUrl.value = '/assets/clips/test_folder/28_45_Hook_B/video.mp4';
      state.coverEnabled.value = false;
      state.coverUrl.value = null;
      state.isSwitchingClip.value = false;
      state.isMediaLoading.value = false;
      await nextTick();

      // Cover Slide DOM unmounts and badge hides immediately without leaving for a 200ms fade-out
      expect(wrapper.find('[data-testid="cover-slide-preview"]').exists()).toBe(
        false
      );
      const badgeAfterSwap = wrapper.find('[data-testid="cover-slide-badge"]');
      expect((badgeAfterSwap.element as HTMLElement).style.display).toBe(
        'none'
      );
      expect(badgeAfterSwap.classes()).not.toContain('duration-200');
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(true);

      // Curtain settles normally after media ready and 220ms beat
      getBridge().emitMediaReady();
      await vi.advanceTimersByTimeAsync(190);
      await nextTick();
      await vi.advanceTimersByTimeAsync(50);
      expect(
        wrapper.find('[data-testid="clip-switch-transition"]').exists()
      ).toBe(false);
    });

    it('suppresses Cover Slide enter fade when switching from a non-cover clip to a Cover Slide clip', async () => {
      vi.useFakeTimers();
      const state = useClipperState();
      seedActiveReadyClip(state, '8_25_Hook_A');
      state.coverEnabled.value = false;
      state.coverUrl.value = null;

      const { wrapper } = mountVideoPreviewWithBridge({
        realTransition: true
      });
      await nextTick();

      state.beginClipSwitch('28_45_Hook_B');
      await nextTick();

      await vi.advanceTimersByTimeAsync(30);
      state.clipId.value = '28_45_Hook_B';
      state.videoUrl.value = '/assets/clips/test_folder/28_45_Hook_B/video.mp4';
      state.coverEnabled.value = true;
      state.coverDuration.value = 1.0;
      state.coverUrl.value =
        'http://localhost:8000/assets/clips/test_folder/28_45_Hook_B/cover.jpg?t=2';
      state.currentTime.value = 0;
      state.isSwitchingClip.value = false;
      await nextTick();

      const coverPreview = wrapper.find('[data-testid="cover-slide-preview"]');
      const coverBadge = wrapper.find('[data-testid="cover-slide-badge"]');
      expect(coverPreview.exists()).toBe(true);
      expect(coverBadge.exists()).toBe(true);
      expect((coverBadge.element as HTMLElement).style.display).not.toBe(
        'none'
      );
      expect(coverPreview.classes()).not.toContain('opacity-0');
      expect(coverPreview.classes()).not.toContain('duration-300');
      expect(coverBadge.classes()).not.toContain('opacity-0');
      expect(coverBadge.classes()).not.toContain('duration-300');
    });

    it('keeps Cover Slide leave fade suppressed when curtain finishes in the same tick after 220ms beat', async () => {
      vi.useFakeTimers();
      const state = useClipperState();
      seedActiveReadyClip(state, '8_25_Hook_A');
      state.coverEnabled.value = true;
      state.coverDuration.value = 1.0;
      state.coverUrl.value =
        'http://localhost:8000/assets/clips/test_folder/8_25_Hook_A/cover.jpg?t=1';
      state.currentTime.value = 0;

      const { wrapper } = mountVideoPreviewWithBridge({
        realTransition: true
      });
      await nextTick();
      await vi.advanceTimersByTimeAsync(50);

      state.beginClipSwitch('28_45_Hook_B');
      await nextTick();

      // Advance past 220ms beat while fetch is still in flight
      await vi.advanceTimersByTimeAsync(250);
      await nextTick();

      // Clip B resolves with coverEnabled=true and coverUrl=null, closing the curtain synchronously
      state.clipId.value = '28_45_Hook_B';
      state.videoUrl.value = '/assets/clips/test_folder/28_45_Hook_B/video.mp4';
      state.coverEnabled.value = true;
      state.coverDuration.value = 1.0;
      state.coverUrl.value = null;
      state.currentTime.value = 0;
      state.isSwitchingClip.value = false;
      await nextTick();

      expect(wrapper.find('[data-testid="cover-slide-preview"]').exists()).toBe(
        false
      );
      const badge = wrapper.find('[data-testid="cover-slide-badge"]');
      expect((badge.element as HTMLElement).style.display).toBe('none');
      expect(badge.classes()).not.toContain('duration-200');
    });

    it('preserves normal in-clip Cover Slide enter and leave transitions outside of a clip switch', async () => {
      vi.useFakeTimers();
      const state = useClipperState();
      seedActiveReadyClip(state, '8_25_Hook_A');
      state.coverEnabled.value = false;
      state.coverUrl.value = null;

      const { wrapper, getBridge } = mountVideoPreviewWithBridge({
        realTransition: true
      });
      await nextTick();

      // Run a clip switch with Cover Slide enabled on the incoming clip
      state.beginClipSwitch('28_45_Hook_B');
      await nextTick();

      await vi.advanceTimersByTimeAsync(30);
      state.clipId.value = '28_45_Hook_B';
      state.videoUrl.value = '/assets/clips/test_folder/28_45_Hook_B/video.mp4';
      state.coverEnabled.value = true;
      state.coverDuration.value = 1.0;
      state.coverUrl.value =
        'http://localhost:8000/assets/clips/test_folder/28_45_Hook_B/cover.jpg?t=2';
      state.currentTime.value = 0;
      state.isSwitchingClip.value = false;
      state.isMediaLoading.value = false;
      await nextTick();

      const coverImg = wrapper.find('[data-testid="cover-slide-image"]');
      await coverImg.trigger('load');
      await vi.advanceTimersByTimeAsync(190);
      await nextTick();
      getBridge().emitMediaReady();
      // Let curtain dismissal and releaseCoverTransitionSuppression nextTick + rAF settle
      await vi.advanceTimersByTimeAsync(50);
      await nextTick();

      // Scrubbing past the Cover Slide window triggers normal 200ms leave transition
      state.currentTime.value = 2.0;
      await nextTick();
      const leavingPreview = wrapper.find(
        '[data-testid="cover-slide-preview"]'
      );
      const leavingBadge = wrapper.find('[data-testid="cover-slide-badge"]');
      expect(leavingPreview.exists()).toBe(true);
      expect(leavingPreview.classes()).toContain('duration-200');
      expect(leavingBadge.classes()).toContain('duration-200');

      // Settle the leave transition, then scrub back to t=0 for normal 300ms enter transition
      await vi.advanceTimersByTimeAsync(50);
      await nextTick();
      state.currentTime.value = 0;
      await nextTick();

      const enteringPreview = wrapper.find(
        '[data-testid="cover-slide-preview"]'
      );
      const enteringBadge = wrapper.find('[data-testid="cover-slide-badge"]');
      expect(enteringPreview.exists()).toBe(true);
      expect(enteringPreview.classes()).toContain('duration-300');
      expect(enteringBadge.classes()).toContain('duration-300');
    });
  });

  it('keeps Konva <v-label> nodes mounted without teardown across font, color, content, and size updates', async () => {
    const state = useClipperState();
    state.videoUrl.value = 'http://localhost:8000/sample.mp4';
    state.coverEnabled.value = false;
    state.thumbnailEditMode.value = false;
    state.thumbnailUrl.value = null;
    state.currentTime.value = 1;

    const textItem = {
      id: 'lbl-stable-1',
      type: 'text' as const,
      content: 'Initial Caption',
      start: 0,
      duration: 5,
      x: 540,
      y: 960,
      font: 'Outfit',
      fontSize: 80,
      fontWeight: 900,
      color: '#ffffff',
      showStroke: true,
      showBackground: false,
      textTransform: 'uppercase'
    };
    state.hydrateTimelineTracks([
      {
        id: 'text',
        name: 'Text 1',
        type: 'text',
        hidden: false,
        items: [textItem]
      },
      { id: 'image', name: 'Image 1', type: 'image', items: [] },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ]);

    let labelMountCount = 0;
    let labelUnmountCount = 0;

    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: {
            template: '<div data-testid="konva-stage"><slot /></div>'
          },
          Layer: { template: '<div><slot /></div>' },
          Label: {
            setup() {
              labelMountCount += 1;
              onUnmounted(() => {
                labelUnmountCount += 1;
              });
              return {};
            },
            template: '<div data-testid="konva-label-node"><slot /></div>'
          },
          Tag: true,
          Text: true,
          Rect: true,
          Transformer: true
        }
      }
    });

    await nextTick();
    expect(labelMountCount).toBe(1);
    expect(labelUnmountCount).toBe(0);

    // Mutate style, content, color, and size -> must NOT remount the Konva Label
    state.patchTimelineItem(
      textItem,
      {
        fontSize: 120,
        color: '#ef4444',
        content: 'Updated Caption',
        showStroke: false,
        showBackground: true,
        textTransform: 'lowercase',
        font: 'Inter'
      },
      { trackType: 'text' }
    );
    await nextTick();
    await nextTick();
    expect(labelMountCount).toBe(1);
    expect(labelUnmountCount).toBe(0);

    // Switch to Cover Slide edit mode -> unmounts Timeline label once, then Cover overlay <v-label> stays stable across edits
    state.thumbnailUrl.value = 'http://localhost:8000/cover.jpg';
    const coverOverlay = {
      id: 'cov-stable-1',
      text: 'COVER',
      fontFamily: 'Montserrat',
      fontSize: 100,
      fontWeight: 900,
      color: '#ffffff',
      x: 540,
      y: 960
    };
    state.thumbnailTextOverlays.value = [coverOverlay];
    labelMountCount = 0;
    labelUnmountCount = 0;
    state.thumbnailEditMode.value = true;
    await nextTick();
    expect(labelMountCount).toBe(1);
    expect(labelUnmountCount).toBe(1);

    state.thumbnailTextOverlays.value[0]!.fontSize = 130;
    state.thumbnailTextOverlays.value[0]!.color = '#22d3ee';
    state.thumbnailTextOverlays.value[0]!.text = 'UPDATED COVER';
    await nextTick();
    expect(labelMountCount).toBe(1);
    expect(labelUnmountCount).toBe(1);

    wrapper.unmount();
  });

  it('shows clickable Split View trigger pill on split frames, enters Split Framing Mode, and keeps solo frames static', async () => {
    const state = useClipperState();
    state.videoUrl.value = 'http://localhost:8000/sample.mp4';
    state.videoLayout.value = 'vertical';
    state.cropMode.value = 'face_tracking';
    state.cropMap.value = [
      { time: 0, x: 960, mode: 'single' },
      { time: 5, x: 960, mode: 'split', top_x: 400, bottom_x: 1450 }
    ];
    state.currentTime.value = 1; // solo frame

    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: true,
          Layer: true,
          Label: true,
          Tag: true,
          Text: true,
          Rect: true,
          Transformer: true
        }
      }
    });

    // Solo frame shows static FACE TRACKING label without interactive split trigger pill
    expect(wrapper.text()).toContain('FACE TRACKING');
    expect(
      wrapper.find('[data-testid="enter-split-framing-pill"]').exists()
    ).toBe(false);

    // Seek onto split frame -> clickable trigger pill appears
    state.currentTime.value = 6;
    await nextTick();
    const triggerPill = wrapper.find(
      '[data-testid="enter-split-framing-pill"]'
    );
    expect(triggerPill.exists()).toBe(true);
    expect(triggerPill.text()).toContain('Split View');
    expect(triggerPill.text()).toContain('Adjust Framing');

    await triggerPill.trigger('click');
    await nextTick();
    expect(state.splitFramingMode.value).toBe(true);
    expect(wrapper.find('[data-testid="split-framing-overlay"]').exists()).toBe(
      true
    );
    expect(
      wrapper.find('[data-testid="enter-split-framing-pill"]').exists()
    ).toBe(false);
  });

  it('shows enter-gaming-framing-pill in gaming_split mode and opens GamingFramingOverlay in layout view on click', async () => {
    const state = useClipperState();
    state.videoUrl.value = 'http://localhost:8000/sample.mp4';
    state.videoLayout.value = 'gaming_split';
    state.folderName.value = 'Gaming_VOD_12345678901';
    useState<string | null>('hydratedSourceFacecamFolder', () => null).value =
      'Gaming_VOD_12345678901';
    state.sourceFacecamBox.value = { x: 0.02, y: 0.02, w: 0.25, h: 0.25 };
    state.currentTime.value = 1;

    const wrapper = mount(VideoPreview, {
      attachTo: document.body,
      global: {
        stubs: {
          Icon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: true,
          Layer: true,
          Label: true,
          Tag: true,
          Text: true,
          Rect: true,
          Transformer: true
        }
      }
    });

    const triggerPill = wrapper.find(
      '[data-testid="enter-gaming-framing-pill"]'
    );
    expect(triggerPill.exists()).toBe(true);
    expect(triggerPill.text()).toContain('Gaming Split');
    expect(triggerPill.text()).toContain('Adjust Framing');

    await triggerPill.trigger('click');
    await nextTick();
    expect(state.gamingFramingMode.value).toBe(true);
    expect(state.gamingFramingView.value).toBe('layout');
    expect(state.facecamRegionEditMode.value).toBe(false);
    expect(
      wrapper.find('[data-testid="gaming-framing-overlay"]').exists()
    ).toBe(true);
    expect(
      wrapper.find('[data-testid="enter-gaming-framing-pill"]').exists()
    ).toBe(false);
  });

  it('syncs on-canvas framing status pill icons with Crop Mode tiles', async () => {
    const state = useClipperState();
    state.videoUrl.value = 'http://localhost:8000/sample.mp4';
    state.videoLayout.value = 'vertical';
    state.cropMode.value = 'face_tracking';
    state.cropMap.value = [{ time: 0, x: 960, mode: 'single' }];
    state.currentTime.value = 1;

    const wrapper = mount(VideoPreview, {
      global: {
        stubs: {
          Icon: true,
          NuxtIcon: true,
          ClientOnly: { template: '<div><slot /></div>' },
          RemotionPlayer: true,
          Stage: true,
          Layer: true,
          Label: true,
          Tag: true,
          Text: true,
          Rect: true,
          Transformer: true
        }
      }
    });

    const faceTrackIcon = wrapper.find('[name="ri:body-scan-line"]');
    expect(faceTrackIcon.exists()).toBe(true);
    expect(faceTrackIcon.attributes('aria-hidden')).toBe('true');
    expect(wrapper.text()).toContain('FACE TRACKING');

    state.cropMode.value = 'manual';
    state.cropPercentX.value = 42;
    await nextTick();

    const manualPanIcon = wrapper.find('[name="ri:expand-left-right-line"]');
    expect(manualPanIcon.exists()).toBe(true);
    expect(manualPanIcon.attributes('aria-hidden')).toBe('true');
    expect(wrapper.text()).toContain('MANUAL PAN');

    wrapper.unmount();
  });

  it('makes Konva overlay stage click-through, supports wheel zoom, and auto-exits cleanly on KeepAlive deactivation', async () => {
    const state = useClipperState();
    state.videoUrl.value = 'http://localhost:8000/sample.mp4';
    state.videoLayout.value = 'vertical';
    state.cropMode.value = 'face_tracking';
    state.cropMap.value = [
      { time: 0, x: 960, mode: 'split', top_x: 400, bottom_x: 1450 }
    ];
    state.currentTime.value = 1;
    state.timelineTracks.value = [
      {
        id: 'text',
        name: 'Text 1',
        type: 'text',
        hidden: false,
        items: [{ id: 'txt-1', start: 0, duration: 5, content: 'Hello' }]
      },
      { id: 'video', name: 'Main Video', type: 'video', items: [] }
    ];

    const show = ref(true);
    const wrapper = mount(
      defineComponent({
        components: { KeepAlive, VideoPreview },
        setup() {
          return { show };
        },
        template: '<KeepAlive><VideoPreview v-if="show" /></KeepAlive>'
      }),
      {
        global: {
          stubs: {
            Icon: true,
            ClientOnly: { template: '<div><slot /></div>' },
            RemotionPlayer: true,
            Stage: {
              template: '<div data-testid="konva-stage"><slot /></div>'
            },
            Layer: {
              template: '<div data-testid="konva-layer"><slot /></div>'
            },
            Label: true,
            Tag: true,
            Text: true,
            Rect: true,
            Transformer: true
          }
        }
      }
    );

    const previewWrapper = wrapper.findComponent(VideoPreview);
    const stageWrapper = previewWrapper.find('.z-\\[45\\]');
    expect(stageWrapper.classes()).toContain('pointer-events-auto');

    // Enter Split Framing Mode -> Konva stage becomes click-through
    state.enterSplitFramingMode();
    await nextTick();
    expect(stageWrapper.classes()).toContain('pointer-events-none');

    // Mock container height so upper-half wheel focuses/zooms cleanly
    const rootEl = previewWrapper.element;
    if (!(rootEl instanceof HTMLElement)) {
      throw new Error('Expected VideoPreview root HTMLElement');
    }
    const rect: DOMRect = {
      top: 0,
      height: 600,
      left: 0,
      width: 338,
      bottom: 600,
      right: 338,
      x: 0,
      y: 0,
      toJSON: () => ({})
    };
    vi.spyOn(rootEl, 'getBoundingClientRect').mockReturnValue(rect);
    state.setSplitFramingTarget('bottom');
    const panContainer = previewWrapper.find('.z-30');
    await panContainer.trigger('wheel', { deltaY: -100, clientY: 100 });
    expect(state.splitFramingTarget.value).toBe('top');
    expect(state.splitZoomTop.value).toBe(1.05);

    // KeepAlive deactivation through public template toggle exits Split Framing Mode cleanly
    show.value = false;
    await nextTick();
    expect(state.splitFramingMode.value).toBe(false);
    expect(state.splitZoomTop.value).toBe(1.05);
  });

  describe('Cover Slide Preview Parity, Pick Mode, Pan Fix & Badge', () => {
    const coverStubs = {
      Icon: true,
      ClientOnly: { template: '<div><slot /></div>' },
      RemotionPlayer: true,
      Stage: {
        template: '<div data-testid="cover-konva-stage"><slot /></div>'
      },
      Layer: {
        template: '<div data-testid="cover-konva-layer"><slot /></div>'
      },
      Label: true,
      Tag: true,
      Text: true,
      Rect: {
        props: ['config'],
        emits: ['mousedown', 'touchstart'],
        template:
          "<div data-testid=\"thumb-bg-rect\" @mousedown=\"$emit('mousedown', { target: { name: () => config?.name || '' }, evt: $event })\" @touchstart=\"$emit('touchstart', { target: { name: () => config?.name || '' }, evt: $event })\"></div>"
      },
      Transformer: true
    };

    it('renders quiet frosted neutral Cover Slide Edit / Cover Slide badge and hides cover preview when isPickingCoverFrame is active', async () => {
      const state = useClipperState();
      state.coverEnabled.value = true;
      state.coverDuration.value = 1.5;
      state.coverUrl.value =
        'http://localhost:8000/assets/clips/folder/clip/cover.jpg';
      state.currentTime.value = 0.2;
      state.coverEditMode.value = false;
      state.activeSafeZone.value = 'none';
      state.isCapturingThumbnail.value = false;

      const wrapper = mount(VideoPreview, {
        global: { stubs: coverStubs }
      });
      await nextTick();

      const badge = wrapper.find('[data-testid="cover-slide-badge"]');
      expect(badge.exists()).toBe(true);
      expect(badge.element.closest('.w-\\[1080px\\]')).not.toBeNull();
      expect(badge.classes()).toContain('z-[80]');
      expect(badge.text()).toContain('Cover Slide');
      expect(badge.text()).not.toContain('THUMBNAIL');
      const innerBadge = badge.find('div');
      expect(innerBadge.classes()).toContain('rounded-full');
      expect(innerBadge.classes()).not.toContain('bg-emerald-500/90');
      expect(innerBadge.classes()).not.toContain('border-emerald-400/70');
      expect(innerBadge.classes()).not.toContain('text-emerald-300');
      expect(innerBadge.classes()).toContain('text-[28px]');
      expect(innerBadge.classes()).toContain('px-8');
      expect(innerBadge.classes()).toContain('py-2');
      expect(innerBadge.classes()).toContain('whitespace-nowrap');
      expect(innerBadge.classes()).toContain('border-white/20');
      expect(innerBadge.classes()).toContain('text-slate-100');
      expect(innerBadge.classes()).toContain('translate-y-6');

      // Enabling safe zone overlay reduces top offset to sit neatly above overlay header
      state.activeSafeZone.value = 'tiktok';
      await nextTick();
      expect(innerBadge.classes()).toContain('translate-y-4');
      expect(innerBadge.classes()).not.toContain('translate-y-6');

      state.activeSafeZone.value = 'none';
      await nextTick();
      expect(innerBadge.classes()).toContain('translate-y-6');

      // Enabling coverEditMode switches badge copy to Cover Slide Edit
      state.coverEditMode.value = true;
      await nextTick();
      expect(badge.text()).toContain('Cover Slide Edit');
      expect(badge.text()).not.toContain('THUMBNAIL EDIT MODE');

      // Capturing frame overlay hides cover-slide-badge even while coverEditMode is active
      if (!(badge.element instanceof HTMLElement)) {
        throw new Error('Expected badge element to be an HTMLElement');
      }
      state.isCapturingThumbnail.value = true;
      await nextTick();
      expect(badge.element.style.display).toBe('none');

      state.isCapturingThumbnail.value = false;
      await nextTick();
      expect(badge.element.style.display).not.toBe('none');

      // Enabling Pick from Video hides both cover-slide-preview and cover-slide-badge
      state.isPickingCoverFrame.value = true;
      await nextTick();
      expect(wrapper.find('[data-testid="cover-slide-preview"]').exists()).toBe(
        false
      );
      expect(badge.element.style.display).toBe('none');
    });

    it('applies Backdrop Dimming overlay between image and text and applies Backdrop Blur with edge scale compensation', async () => {
      const state = useClipperState();
      state.coverEnabled.value = true;
      state.coverEditMode.value = true;
      state.coverUrl.value =
        'http://localhost:8000/assets/clips/folder/clip/cover.jpg';
      state.coverBackgroundDim.value = 0;
      state.coverBackgroundBlur.value = 0;

      const wrapper = mount(VideoPreview, {
        global: { stubs: coverStubs }
      });
      await nextTick();

      expect(
        wrapper.find('[data-testid="cover-slide-dim-overlay"]').exists()
      ).toBe(false);

      state.coverBackgroundDim.value = 40;
      state.coverBackgroundBlur.value = 10;
      await nextTick();

      const preview = wrapper.find('[data-testid="cover-slide-preview"]');
      expect(preview.classes()).toContain('overflow-hidden');

      const img = wrapper.find('[data-testid="cover-slide-image"]');
      const imgStyle = img.attributes('style') || '';
      expect(imgStyle).toContain('blur(10px)');
      expect(imgStyle).toContain('scale(');

      const dimOverlay = wrapper.find(
        '[data-testid="cover-slide-dim-overlay"]'
      );
      expect(dimOverlay.exists()).toBe(true);
      expect(dimOverlay.attributes('style')).toContain('rgba(0, 0, 0, 0.4)');
    });

    it('allows horizontal background drag-panning in coverEditMode even outside cover intro window', async () => {
      const state = useClipperState();
      state.coverEnabled.value = true;
      state.coverDuration.value = 1.0;
      state.currentTime.value = 5.0; // outside 0..1.0 intro window
      state.coverEditMode.value = true;
      state.coverXOffset.value = 50;
      state.coverUrl.value =
        'http://localhost:8000/assets/clips/folder/clip/cover.jpg';

      const wrapper = mount(VideoPreview, {
        global: { stubs: coverStubs }
      });
      await nextTick();

      const preview = wrapper.find('[data-testid="cover-slide-preview"]');
      expect(preview.exists()).toBe(true);
      expect(preview.classes()).toContain('cursor-grab');

      const bgRect = wrapper.find('[data-testid="thumb-bg-rect"]');
      expect(bgRect.exists()).toBe(true);
      await bgRect.trigger('mousedown', { clientX: 200 });

      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 100 }));
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: 100 }));
      await nextTick();

      expect(state.coverXOffset.value).toBeGreaterThan(50);
    });

    it('renders align, lineHeight, letterSpacing, opacity, strokeWidth: 0, and dynamic shadow properties on Konva and inline Cover Slide overlays', async () => {
      const state = useClipperState();
      state.coverEnabled.value = true;
      state.coverEditMode.value = true;
      state.coverUrl.value =
        'http://localhost:8000/assets/clips/folder/clip/cover.jpg';

      const capturedConfigs: Array<Record<string, unknown>> = [];
      const dblClickHandlers: Array<() => void> = [];

      const wrapper = mount(VideoPreview, {
        global: {
          stubs: {
            ...coverStubs,
            Label: {
              props: ['config'],
              emits: ['dblclick'],
              setup(_props, { emit }) {
                const triggerDblClick = () => emit('dblclick');
                dblClickHandlers.push(triggerDblClick);
                return { triggerDblClick };
              },
              template:
                '<div data-testid="cover-konva-label" @dblclick="$emit(\'dblclick\')"><slot /></div>'
            },
            Text: {
              props: ['config'],
              setup(props) {
                capturedConfigs.push(props.config);
                return () => null;
              }
            }
          }
        }
      });

      state.coverTextOverlays.value = [
        {
          id: 'cov-legacy',
          text: 'Legacy Headline',
          fontFamily: 'Montserrat',
          fontSize: 100,
          fontWeight: 900,
          color: '#FFFFFF',
          textTransform: 'uppercase',
          x: 540,
          y: 960
        },
        {
          id: 'cov-custom',
          text: 'Styled Headline',
          fontFamily: 'Outfit',
          fontSize: 90,
          fontWeight: 700,
          color: '#ffd700',
          opacity: 0.45,
          lineHeight: 1.6,
          letterSpacing: 5,
          align: 'left',
          showStroke: true,
          strokeWidth: 0,
          strokeColor: '#000000',
          shadowBlur: 0,
          x: 120,
          y: 300
        }
      ];
      await nextTick();

      const legacyCfg = capturedConfigs.find(c => c.text === 'LEGACY HEADLINE');
      expect(legacyCfg).toBeDefined();
      expect(legacyCfg?.align).toBe('center');
      expect(legacyCfg?.lineHeight).toBe(1.1);
      expect(legacyCfg?.letterSpacing).toBe(0);
      expect(legacyCfg?.opacity).toBe(1);
      expect(legacyCfg?.shadowEnabled).toBe(true);
      expect(legacyCfg?.shadowBlur).toBe(15);
      expect(legacyCfg?.shadowColor).toBe('#000000');
      expect(legacyCfg?.shadowOpacity).toBe(0.6);
      expect(legacyCfg?.shadowOffset).toEqual({ x: 3, y: 5 });

      const customCfg = capturedConfigs.find(c => c.text === 'Styled Headline');
      expect(customCfg).toBeDefined();
      expect(customCfg?.align).toBe('left');
      expect(customCfg?.lineHeight).toBe(1.6);
      expect(customCfg?.letterSpacing).toBe(5);
      expect(customCfg?.opacity).toBe(0.45);
      expect(customCfg?.strokeEnabled).toBe(false);
      expect(customCfg?.strokeWidth).toBe(0);
      expect(customCfg?.shadowEnabled).toBe(false);
      expect(customCfg?.shadowBlur).toBe(0);

      // Double-clicking the second label opens inline HTML editor with matching styling and shadow disabled
      const labels = wrapper.findAll('[data-testid="cover-konva-label"]');
      expect(labels).toHaveLength(2);
      await labels[1]!.trigger('dblclick');
      await nextTick();

      const editorEl = wrapper.find('[contenteditable="true"]');
      expect(editorEl.exists()).toBe(true);
      expect(editorEl.classes()).not.toContain('text-center');
      const styleAttr = editorEl.attributes('style') || '';
      expect(styleAttr).toContain('text-align: left');
      expect(styleAttr).toContain('line-height: 1.6');
      expect(styleAttr).toContain('letter-spacing: 5px');
      expect(styleAttr).toContain('opacity: 0.45');
      expect(styleAttr).toContain('text-shadow: none');
    });

    it('switches activeCoverPanelTab to styling when selecting or dragging a Cover Text Overlay even if already active', async () => {
      const state = useClipperState();
      state.coverEnabled.value = true;
      state.coverEditMode.value = true;
      state.coverUrl.value =
        'http://localhost:8000/assets/clips/folder/clip/cover.jpg';
      state.activeCoverPanelTab.value = 'cover';
      state.activeCoverTextId.value = null;
      state.coverTextOverlays.value = [
        {
          id: 'ov-1',
          text: 'FIRST TEXT',
          fontFamily: 'Montserrat',
          fontSize: 100,
          fontWeight: 900,
          color: '#FFFFFF',
          x: 200,
          y: 400
        },
        {
          id: 'ov-2',
          text: 'SECOND TEXT',
          fontFamily: 'Montserrat',
          fontSize: 100,
          fontWeight: 900,
          color: '#ffd700',
          x: 200,
          y: 800
        }
      ];

      const wrapper = mount(VideoPreview, {
        global: {
          stubs: {
            ...coverStubs,
            Label: {
              props: ['config'],
              emits: ['mousedown', 'click', 'dragstart', 'dblclick'],
              template:
                '<div data-testid="cover-konva-label" @mousedown="$emit(\'mousedown\')" @click="$emit(\'click\')" @dragstart="$emit(\'dragstart\')" @dblclick="$emit(\'dblclick\')"><slot /></div>'
            }
          }
        }
      });
      await nextTick();

      const labels = wrapper.findAll('[data-testid="cover-konva-label"]');
      expect(labels).toHaveLength(2);

      // Initial click selects ov-1 and switches tab to styling
      await labels[0]!.trigger('mousedown');
      expect(state.activeCoverTextId.value).toBe('ov-1');
      expect(state.activeCoverPanelTab.value).toBe('styling');

      // Re-clicking already-active ov-1 from Cover tab still switches tab back to styling
      state.activeCoverPanelTab.value = 'cover';
      await nextTick();
      await labels[0]!.trigger('click');
      expect(state.activeCoverTextId.value).toBe('ov-1');
      expect(state.activeCoverPanelTab.value).toBe('styling');

      // Dragging ov-2 selects it and switches tab to styling
      state.activeCoverPanelTab.value = 'cover';
      await nextTick();
      await labels[1]!.trigger('dragstart');
      expect(state.activeCoverTextId.value).toBe('ov-2');
      expect(state.activeCoverPanelTab.value).toBe('styling');
    });

    it('switches activeCoverPanelTab to cover when clicking or touching Cover Frame background while preserving activeCoverTextId', async () => {
      const state = useClipperState();
      state.coverEnabled.value = true;
      state.coverEditMode.value = true;
      state.coverXOffset.value = 50;
      state.coverUrl.value =
        'http://localhost:8000/assets/clips/folder/clip/cover.jpg';
      state.coverTextOverlays.value = [
        {
          id: 'ov-1',
          text: 'KEEP SELECTED',
          fontFamily: 'Montserrat',
          fontSize: 100,
          fontWeight: 900,
          color: '#FFFFFF',
          x: 200,
          y: 400
        }
      ];
      state.activeCoverTextId.value = 'ov-1';
      state.activeCoverPanelTab.value = 'styling';

      const wrapper = mount(VideoPreview, {
        global: { stubs: coverStubs }
      });
      await nextTick();

      const bgRect = wrapper.find('[data-testid="thumb-bg-rect"]');
      await bgRect.trigger('mousedown', { clientX: 200 });
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 100 }));
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: 100 }));
      await nextTick();

      expect(state.activeCoverPanelTab.value).toBe('cover');
      expect(state.activeCoverTextId.value).toBe('ov-1');
      expect(state.coverXOffset.value).toBeGreaterThan(50);

      // Touch on Cover Frame background also switches back to cover while remembering activeCoverTextId
      state.activeCoverPanelTab.value = 'styling';
      await nextTick();

      await bgRect.trigger('touchstart', { touches: [{ clientX: 200 }] });
      window.dispatchEvent(new Event('touchend'));
      await nextTick();

      expect(state.activeCoverPanelTab.value).toBe('cover');
      expect(state.activeCoverTextId.value).toBe('ov-1');
    });

    it('keeps styling tab and skips pan-drag when clicking Cover Frame background to exit active inline text editing', async () => {
      const state = useClipperState();
      state.coverEnabled.value = true;
      state.coverEditMode.value = true;
      state.coverXOffset.value = 50;
      state.coverUrl.value =
        'http://localhost:8000/assets/clips/folder/clip/cover.jpg';
      state.activeCoverPanelTab.value = 'cover';
      state.coverTextOverlays.value = [
        {
          id: 'ov-1',
          text: 'INLINE TARGET',
          fontFamily: 'Montserrat',
          fontSize: 100,
          fontWeight: 900,
          color: '#FFFFFF',
          x: 200,
          y: 400
        }
      ];

      const wrapper = mount(VideoPreview, {
        global: {
          stubs: {
            ...coverStubs,
            Label: {
              props: ['config'],
              emits: ['mousedown', 'dblclick'],
              template:
                '<div data-testid="cover-konva-label" @mousedown="$emit(\'mousedown\')" @dblclick="$emit(\'dblclick\')"><slot /></div>'
            }
          }
        }
      });
      await nextTick();

      const label = wrapper.find('[data-testid="cover-konva-label"]');
      await label.trigger('dblclick');
      await nextTick();

      expect(state.activeCoverPanelTab.value).toBe('styling');
      const editorEl = wrapper.find('[contenteditable="true"]');
      expect(editorEl.exists()).toBe(true);

      // Mousedown/mousemove on thumb-bg-rect while inline editing is active keeps styling & skips pan-drag
      const bgRect = wrapper.find('[data-testid="thumb-bg-rect"]');
      await bgRect.trigger('mousedown', { clientX: 200 });
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 100 }));
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: 100 }));
      await nextTick();

      expect(state.activeCoverPanelTab.value).toBe('styling');
      expect(state.coverXOffset.value).toBe(50);

      // Touchstart while inline editing is active also keeps styling
      await bgRect.trigger('touchstart', { touches: [{ clientX: 200 }] });
      window.dispatchEvent(new Event('touchend'));
      await nextTick();
      expect(state.activeCoverPanelTab.value).toBe('styling');

      // Blur exits inline editing while keeping styling tab active
      await editorEl.trigger('blur');
      await nextTick();
      expect(wrapper.find('[contenteditable="true"]').exists()).toBe(false);
      expect(state.activeCoverPanelTab.value).toBe('styling');

      // Subsequent click/drag on thumb-bg-rect now switches to cover tab and pans normally
      await bgRect.trigger('mousedown', { clientX: 200 });
      window.dispatchEvent(new MouseEvent('mousemove', { clientX: 100 }));
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: 100 }));
      await nextTick();

      expect(state.activeCoverPanelTab.value).toBe('cover');
      expect(state.coverXOffset.value).toBeGreaterThan(50);
    });
  });
});
