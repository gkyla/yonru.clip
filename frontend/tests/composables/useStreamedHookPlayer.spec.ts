import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { effectScope, nextTick, ref } from 'vue';
import {
  useStreamedHookPlayer,
  type StreamInfoFetcher
} from '../../app/composables/useStreamedHookPlayer';
import {
  CATALOG_TTLS,
  WorkspaceCatalogCache,
  buildStreamInfoCacheKey
} from '../../app/utils/workspaceCatalogCache';
import type { StreamPreviewInfo } from '../../app/types/clipper';

function createFakeMediaElement<T extends 'video' | 'audio'>(tag: T) {
  const listeners = new Map<string, Set<EventListener>>();
  const el = {
    tagName: tag.toUpperCase(),
    currentTime: 0,
    duration: 0,
    seeking: false,
    playbackRate: 1,
    volume: 1,
    muted: false,
    paused: true,
    ended: false,
    src: '',
    play: vi.fn(async () => {
      el.paused = false;
      emit('playing');
    }),
    pause: vi.fn(() => {
      el.paused = true;
      emit('pause');
    }),
    load: vi.fn(),
    removeAttribute: vi.fn((attr: string) => {
      if (attr === 'src') el.src = '';
    }),
    requestFullscreen: vi.fn(async () => {}),
    addEventListener: vi.fn((type: string, fn: EventListener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    }),
    removeEventListener: vi.fn((type: string, fn: EventListener) => {
      listeners.get(type)?.delete(fn);
    })
  };

  function emit(type: string) {
    for (const fn of listeners.get(type) ?? []) {
      fn(new Event(type));
    }
  }

  return {
    el: el as unknown as T extends 'video'
      ? HTMLVideoElement
      : HTMLAudioElement,
    emit
  };
}

const originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(
  document,
  'visibilityState'
);

function installMockVisibilityState(
  initial: DocumentVisibilityState = 'visible'
) {
  let state: DocumentVisibilityState = initial;
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state
  });
  return {
    set(next: DocumentVisibilityState, dispatch = true) {
      state = next;
      if (dispatch) {
        document.dispatchEvent(new Event('visibilitychange'));
      }
    }
  };
}

async function createStartedDashPlayer(options?: {
  effectiveStart?: number;
  hookEnd?: number;
  onLoop?: () => void;
}) {
  const scope = effectScope();
  const fakeVideo = createFakeMediaElement('video');
  const fakeAudio = createFakeMediaElement('audio');
  const videoEl = ref<HTMLVideoElement | null>(fakeVideo.el);
  const audioEl = ref<HTMLAudioElement | null>(fakeAudio.el);

  const fetcher = vi.fn().mockResolvedValueOnce({
    video_id: 'abc12345678',
    mode: 'dash',
    video_url: '/api/stream/abc12345678/video',
    audio_url: '/api/stream/abc12345678/audio'
  } satisfies StreamPreviewInfo);

  const player = scope.run(() =>
    useStreamedHookPlayer({
      apiBase: 'http://localhost:8000',
      fetcher,
      videoEl,
      audioEl,
      autoplay: false,
      onLoop: options?.onLoop
    })
  )!;

  void player.openHook(
    'abc12345678',
    options?.effectiveStart ?? 10,
    options?.hookEnd ?? 40
  );

  await vi.waitFor(() => {
    expect(player.streamMode.value).toBe('dash');
  });

  fakeVideo.emit('loadedmetadata');
  await player.play();

  return { scope, fakeVideo, fakeAudio, player };
}

describe('useStreamedHookPlayer', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (originalVisibilityDescriptor) {
      Object.defineProperty(
        document,
        'visibilityState',
        originalVisibilityDescriptor
      );
    }
  });

  it('bypasses stream proxy when localVideoUrl is provided', async () => {
    const scope = effectScope();
    const fetcher = vi.fn();
    const fakeVideo = createFakeMediaElement('video');
    const videoEl = ref<HTMLVideoElement | null>(fakeVideo.el);
    const audioEl = ref<HTMLAudioElement | null>(null);

    const player = scope.run(() =>
      useStreamedHookPlayer({
        apiBase: 'http://localhost:8000',
        fetcher,
        videoEl,
        audioEl
      })
    )!;

    await player.openHook('vid-local-1', 10, 40, {
      localVideoUrl: 'http://localhost:8000/assets/sources/f1/full.mp4'
    });
    await nextTick();

    expect(fetcher).not.toHaveBeenCalled();
    expect(player.streamMode.value).toBe('local');
    expect(player.videoSrc.value).toBe(
      'http://localhost:8000/assets/sources/f1/full.mp4'
    );
    expect(player.audioSrc.value).toBeNull();
    expect(player.hookDuration.value).toBe(30);

    scope.stop();
  });

  it('resolves DASH 720p stream info, prefixes base URL, and locks video muted with audio lockstep', async () => {
    const scope = effectScope();
    const fakeVideo = createFakeMediaElement('video');
    const fakeAudio = createFakeMediaElement('audio');
    const videoEl = ref<HTMLVideoElement | null>(fakeVideo.el);
    const audioEl = ref<HTMLAudioElement | null>(fakeAudio.el);

    const streamResponse: StreamPreviewInfo = {
      video_id: 'abc12345678',
      mode: 'dash',
      video_url: '/api/stream/abc12345678/video',
      audio_url: '/api/stream/abc12345678/audio',
      video_mime: 'video/mp4',
      audio_mime: 'audio/mp4',
      width: 1280,
      height: 720,
      duration: 300
    };

    const fetcher = vi.fn().mockResolvedValueOnce(streamResponse);

    const player = scope.run(() =>
      useStreamedHookPlayer({
        apiBase: 'http://localhost:8000',
        fetcher,
        videoEl,
        audioEl
      })
    )!;

    void player.openHook('abc12345678', 18, 48);

    await vi.waitFor(() => {
      expect(player.streamMode.value).toBe('dash');
    });

    expect(fetcher).toHaveBeenCalledWith(
      'http://localhost:8000/api/stream/abc12345678/info',
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
    expect(player.videoSrc.value).toBe(
      'http://localhost:8000/api/stream/abc12345678/video'
    );
    expect(player.audioSrc.value).toBe(
      'http://localhost:8000/api/stream/abc12345678/audio'
    );
    expect(fakeVideo.el.muted).toBe(true);
    expect(fakeAudio.el.muted).toBe(false);

    // Seek to initial metadata start and play both elements
    fakeVideo.emit('loadedmetadata');
    expect(fakeVideo.el.currentTime).toBe(18);
    expect(fakeAudio.el.currentTime).toBe(18);

    await player.play();
    expect(fakeVideo.el.play).toHaveBeenCalled();
    expect(fakeAudio.el.play).toHaveBeenCalled();
    expect(player.isPlaying.value).toBe(true);

    // Drift > 0.12s clamps audio to video
    fakeVideo.el.currentTime = 22.0;
    fakeAudio.el.currentTime = 21.5;
    fakeVideo.emit('timeupdate');
    expect(fakeAudio.el.currentTime).toBe(22.0);
    expect(player.currentAbsoluteTime.value).toBe(22.0);
    expect(player.relativeTime.value).toBe(4.0);

    // Reaching hookEnd loops back to effectiveStart
    fakeVideo.el.currentTime = 48.0;
    fakeVideo.emit('timeupdate');
    expect(fakeVideo.el.currentTime).toBe(18);
    expect(fakeAudio.el.currentTime).toBe(18);

    // Seeking or playing before effectiveStart snaps back to effectiveStart
    fakeVideo.el.currentTime = 12.0;
    fakeVideo.emit('timeupdate');
    expect(fakeVideo.el.currentTime).toBe(18);
    expect(fakeAudio.el.currentTime).toBe(18);

    // Buffering on audio pauses video without clearing playing intent, then resumes on canplay
    fakeAudio.emit('waiting');
    expect(player.isBuffering.value).toBe(true);
    expect(fakeVideo.el.pause).toHaveBeenCalled();

    fakeAudio.emit('canplay');
    expect(player.isBuffering.value).toBe(false);

    scope.stop();
  });

  it('supports muxed fallback without separate audio element', async () => {
    const scope = effectScope();
    const fakeVideo = createFakeMediaElement('video');
    const videoEl = ref<HTMLVideoElement | null>(fakeVideo.el);
    const audioEl = ref<HTMLAudioElement | null>(null);

    const fetcher = vi.fn().mockResolvedValueOnce({
      video_id: 'mux12345678',
      mode: 'muxed',
      video_url: '/api/stream/mux12345678/muxed',
      audio_url: null
    } satisfies StreamPreviewInfo);

    const player = scope.run(() =>
      useStreamedHookPlayer({
        apiBase: 'http://localhost:8000',
        fetcher,
        videoEl,
        audioEl
      })
    )!;

    void player.openHook('mux12345678', 5, 25);

    await vi.waitFor(() => {
      expect(player.streamMode.value).toBe('muxed');
    });
    expect(fakeVideo.el.muted).toBe(false);
    expect(player.audioSrc.value).toBeNull();

    player.toggleMute();
    expect(player.isMuted.value).toBe(true);
    expect(fakeVideo.el.muted).toBe(true);

    scope.stop();
  });

  it('aborts in-flight stream info request when videoId changes or scope disposes', async () => {
    const scope = effectScope();
    const fakeVideo = createFakeMediaElement('video');
    const videoEl = ref<HTMLVideoElement | null>(fakeVideo.el);
    const audioEl = ref<HTMLAudioElement | null>(null);

    const signals: AbortSignal[] = [];
    const fetcher = vi
      .fn()
      .mockImplementation((_url: string, opts?: { signal?: AbortSignal }) => {
        if (opts?.signal) signals.push(opts.signal);
        return new Promise(() => {});
      });

    const player = scope.run(() =>
      useStreamedHookPlayer({
        apiBase: 'http://localhost:8000',
        fetcher,
        videoEl,
        audioEl
      })
    )!;

    void player.openHook('vid-first', 0, 20);
    expect(signals).toHaveLength(1);
    expect(signals[0]!.aborted).toBe(false);

    void player.openHook('vid-second', 0, 20);
    await nextTick();
    expect(signals[0]!.aborted).toBe(true);
    expect(signals).toHaveLength(2);

    scope.stop();
    expect(signals[1]!.aborted).toBe(true);
    expect(fakeVideo.el.removeAttribute).toHaveBeenCalledWith('src');
    expect(fakeVideo.el.load).toHaveBeenCalled();
  });

  it('sets error state on fetch failure and recovers on retryStream()', async () => {
    const scope = effectScope();
    const fakeVideo = createFakeMediaElement('video');
    const videoEl = ref<HTMLVideoElement | null>(fakeVideo.el);
    const audioEl = ref<HTMLAudioElement | null>(null);

    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new Error('YouTube 403 forbidden'))
      .mockResolvedValueOnce({
        video_id: 'retry-vid',
        mode: 'muxed',
        video_url: '/api/stream/retry-vid/muxed',
        audio_url: null
      });

    const player = scope.run(() =>
      useStreamedHookPlayer({
        apiBase: 'http://localhost:8000',
        fetcher,
        videoEl,
        audioEl
      })
    )!;

    void player.openHook('retry-vid', 0, 20);

    await vi.waitFor(() => {
      expect(player.error.value).toBe('YouTube 403 forbidden');
    });
    expect(player.streamMode.value).toBe('idle');

    player.retryStream();
    await vi.waitFor(() => {
      expect(player.streamMode.value).toBe('muxed');
    });
    expect(player.error.value).toBeNull();

    scope.stop();
  });

  it('persists volume and muted flags in localStorage and restores non-zero volume on unmute', async () => {
    localStorage.setItem('yonru_preview_volume', '0.6');
    localStorage.setItem('yonru_preview_muted', 'false');

    const scope = effectScope();
    const fakeVideo = createFakeMediaElement('video');
    const videoEl = ref<HTMLVideoElement | null>(fakeVideo.el);
    const audioEl = ref<HTMLAudioElement | null>(null);

    const player = scope.run(() =>
      useStreamedHookPlayer({
        videoEl,
        audioEl
      })
    )!;

    await player.openHook(null, 0, 30, { localVideoUrl: '/local.mp4' });

    expect(player.volume.value).toBe(0.6);
    expect(player.isMuted.value).toBe(false);

    player.setVolume(0);
    expect(localStorage.getItem('yonru_preview_volume')).toBe('0');

    player.toggleMute();
    expect(player.isMuted.value).toBe(true);
    expect(localStorage.getItem('yonru_preview_muted')).toBe('true');

    player.toggleMute();
    expect(player.isMuted.value).toBe(false);
    expect(player.volume.value).toBe(0.6);

    scope.stop();
  });

  it('does not re-seek DASH audio on minor offset when resuming from canplay', async () => {
    const scope = effectScope();
    const fakeVideo = createFakeMediaElement('video');
    const fakeAudio = createFakeMediaElement('audio');
    const videoEl = ref<HTMLVideoElement | null>(fakeVideo.el);
    const audioEl = ref<HTMLAudioElement | null>(fakeAudio.el);

    let internalAudioTime = 0;
    let audioSeekCount = 0;
    Object.defineProperty(fakeAudio.el, 'currentTime', {
      configurable: true,
      get: () => internalAudioTime,
      set: (val: number) => {
        internalAudioTime = val;
        audioSeekCount += 1;
        fakeAudio.emit('seeking');
        fakeAudio.emit('waiting');
      }
    });

    const fetcher = vi.fn().mockResolvedValueOnce({
      video_id: 'abc12345678',
      mode: 'dash',
      video_url: '/api/stream/abc12345678/video',
      audio_url: '/api/stream/abc12345678/audio'
    } satisfies StreamPreviewInfo);

    const player = scope.run(() =>
      useStreamedHookPlayer({
        apiBase: 'http://localhost:8000',
        fetcher,
        videoEl,
        audioEl
      })
    )!;

    void player.openHook('abc12345678', 18, 48);

    await vi.waitFor(() => {
      expect(player.streamMode.value).toBe('dash');
    });

    fakeVideo.emit('loadedmetadata');
    await player.play();

    // Simulate minor 2ms clock skew when audio pauses to buffer and later resumes via canplay
    fakeVideo.el.currentTime = 18.002;
    fakeAudio.emit('waiting');

    audioSeekCount = 0;
    (fakeVideo.el.play as ReturnType<typeof vi.fn>).mockClear();
    (fakeVideo.el.pause as ReturnType<typeof vi.fn>).mockClear();

    fakeAudio.emit('canplay');
    await Promise.resolve();
    await Promise.resolve();

    expect(audioSeekCount).toBe(0);
    expect(player.isBuffering.value).toBe(false);
    expect(fakeVideo.el.play).toHaveBeenCalledTimes(1);
    expect(fakeVideo.el.pause).not.toHaveBeenCalled();

    scope.stop();
  });

  it('uses playbackRate nudging for moderate drift, guards seeking, and hard-resyncs large drift', async () => {
    const scope = effectScope();
    const fakeVideo = createFakeMediaElement('video');
    const fakeAudio = createFakeMediaElement('audio');
    const videoEl = ref<HTMLVideoElement | null>(fakeVideo.el);
    const audioEl = ref<HTMLAudioElement | null>(fakeAudio.el);

    const fetcher = vi.fn().mockResolvedValueOnce({
      video_id: 'abc12345678',
      mode: 'dash',
      video_url: '/api/stream/abc12345678/video',
      audio_url: '/api/stream/abc12345678/audio'
    } satisfies StreamPreviewInfo);

    const player = scope.run(() =>
      useStreamedHookPlayer({
        apiBase: 'http://localhost:8000',
        fetcher,
        videoEl,
        audioEl
      })
    )!;

    void player.openHook('abc12345678', 18, 48);

    await vi.waitFor(() => {
      expect(player.streamMode.value).toBe('dash');
    });

    fakeVideo.emit('loadedmetadata');
    await player.play();

    // Moderate drift (0.15s): adjust playbackRate smoothly without hard seeking audio
    fakeVideo.el.currentTime = 20.15;
    fakeAudio.el.currentTime = 20.0;
    fakeVideo.emit('timeupdate');
    expect(fakeAudio.el.currentTime).toBe(20.0);
    expect(fakeAudio.el.playbackRate).toBe(1.04);

    // Settled drift (0.02s): restore playbackRate to 1
    fakeAudio.el.currentTime = 20.13;
    fakeVideo.emit('timeupdate');
    expect(fakeAudio.el.playbackRate).toBe(1);

    // Seeking guard: never overwrite audio.currentTime while audio is seeking
    (fakeAudio.el as unknown as { seeking: boolean }).seeking = true;
    fakeVideo.el.currentTime = 22.0;
    fakeAudio.el.currentTime = 20.0;
    fakeVideo.emit('timeupdate');
    expect(fakeAudio.el.currentTime).toBe(20.0);

    // Large drift (> 0.35s) once settled: hard-resync audio and reset rate
    (fakeAudio.el as unknown as { seeking: boolean }).seeking = false;
    fakeVideo.emit('timeupdate');
    expect(fakeAudio.el.currentTime).toBe(22.0);
    expect(fakeAudio.el.playbackRate).toBe(1);

    scope.stop();
  });

  it('preserves playback intent when a peer buffer pause triggers AbortError during play()', async () => {
    const scope = effectScope();
    const fakeVideo = createFakeMediaElement('video');
    const fakeAudio = createFakeMediaElement('audio');
    const videoEl = ref<HTMLVideoElement | null>(fakeVideo.el);
    const audioEl = ref<HTMLAudioElement | null>(fakeAudio.el);

    let playCalls = 0;
    fakeVideo.el.play = vi.fn(async () => {
      playCalls += 1;
      if (playCalls === 1) {
        fakeAudio.emit('waiting');
        const abortErr = new Error(
          'The play() request was interrupted by a call to pause().'
        );
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      (fakeVideo.el as unknown as { paused: boolean }).paused = false;
      fakeVideo.emit('playing');
    });

    const fetcher = vi.fn().mockResolvedValueOnce({
      video_id: 'abc12345678',
      mode: 'dash',
      video_url: '/api/stream/abc12345678/video',
      audio_url: '/api/stream/abc12345678/audio'
    } satisfies StreamPreviewInfo);

    const player = scope.run(() =>
      useStreamedHookPlayer({
        apiBase: 'http://localhost:8000',
        fetcher,
        videoEl,
        audioEl,
        autoplay: false
      })
    )!;

    void player.openHook('abc12345678', 18, 48);

    await vi.waitFor(() => {
      expect(player.streamMode.value).toBe('dash');
    });

    fakeVideo.emit('loadedmetadata');
    await player.play();
    expect(player.isPlaying.value).toBe(false);

    fakeAudio.emit('canplay');
    await vi.waitFor(() => {
      expect(player.isPlaying.value).toBe(true);
    });
    expect(playCalls).toBe(2);

    scope.stop();
  });

  it('avoids duplicate initial audio seeks when audio metadata loads before video metadata', async () => {
    const scope = effectScope();
    const fakeVideo = createFakeMediaElement('video');
    const fakeAudio = createFakeMediaElement('audio');
    const videoEl = ref<HTMLVideoElement | null>(fakeVideo.el);
    const audioEl = ref<HTMLAudioElement | null>(fakeAudio.el);

    let internalAudioTime = 0;
    const audioWrites: number[] = [];
    Object.defineProperty(fakeAudio.el, 'currentTime', {
      configurable: true,
      get: () => internalAudioTime,
      set: (val: number) => {
        internalAudioTime = val;
        audioWrites.push(val);
      }
    });

    const fetcher = vi.fn().mockResolvedValueOnce({
      video_id: 'abc12345678',
      mode: 'dash',
      video_url: '/api/stream/abc12345678/video',
      audio_url: '/api/stream/abc12345678/audio'
    } satisfies StreamPreviewInfo);

    const player = scope.run(() =>
      useStreamedHookPlayer({
        apiBase: 'http://localhost:8000',
        fetcher,
        videoEl,
        audioEl,
        autoplay: false
      })
    )!;

    void player.openHook('abc12345678', 18, 48);

    await vi.waitFor(() => {
      expect(player.streamMode.value).toBe('dash');
    });

    fakeAudio.emit('loadedmetadata');
    fakeVideo.emit('loadedmetadata');

    expect(audioWrites).toEqual([18]);

    scope.stop();
  });

  it('syncs DASH video forward to audio on tab return instead of rewinding audio', async () => {
    const vis = installMockVisibilityState('visible');
    const { scope, fakeVideo, fakeAudio, player } =
      await createStartedDashPlayer({ effectiveStart: 10, hookEnd: 40 });

    fakeVideo.el.currentTime = 12.0;
    fakeAudio.el.currentTime = 12.0;
    fakeAudio.el.playbackRate = 1.04;

    vis.set('hidden', true);
    (fakeVideo.el as unknown as { paused: boolean }).paused = true;
    fakeVideo.emit('pause');

    expect(fakeAudio.el.playbackRate).toBe(1);
    expect(player.isPlaying.value).toBe(true);

    fakeAudio.el.currentTime = 14.5;
    vis.set('visible', true);
    (fakeVideo.el as unknown as { paused: boolean }).paused = false;
    fakeVideo.emit('playing');
    fakeVideo.emit('timeupdate');

    expect(fakeVideo.el.currentTime).toBe(14.5);
    expect(fakeAudio.el.currentTime).toBe(14.5);

    scope.stop();
  });

  it('syncs DASH video forward when video timeupdate fires on return before visibilitychange', async () => {
    const vis = installMockVisibilityState('visible');
    const { scope, fakeVideo, fakeAudio } = await createStartedDashPlayer({
      effectiveStart: 10,
      hookEnd: 40
    });

    fakeVideo.el.currentTime = 12.0;
    fakeAudio.el.currentTime = 12.0;

    vis.set('hidden', true);
    (fakeVideo.el as unknown as { paused: boolean }).paused = true;
    fakeVideo.emit('pause');

    fakeAudio.el.currentTime = 14.5;
    vis.set('visible', false);
    (fakeVideo.el as unknown as { paused: boolean }).paused = false;
    fakeVideo.emit('timeupdate');

    expect(fakeVideo.el.currentTime).toBe(14.5);
    expect(fakeAudio.el.currentTime).toBe(14.5);

    scope.stop();
  });

  it('loops background DASH audio at hookEnd while hidden video is suspended', async () => {
    const vis = installMockVisibilityState('visible');
    const onLoop = vi.fn();
    const { scope, fakeVideo, fakeAudio } = await createStartedDashPlayer({
      effectiveStart: 10,
      hookEnd: 40,
      onLoop
    });

    fakeVideo.el.currentTime = 12.0;
    fakeAudio.el.currentTime = 12.0;

    vis.set('hidden', true);
    (fakeVideo.el as unknown as { paused: boolean }).paused = true;
    fakeVideo.emit('pause');

    (fakeVideo.el.pause as ReturnType<typeof vi.fn>).mockClear();
    fakeAudio.el.currentTime = 40.2;
    fakeAudio.emit('timeupdate');

    expect(onLoop).toHaveBeenCalledTimes(1);
    expect(fakeAudio.el.currentTime).toBe(10);
    expect(fakeVideo.el.pause).not.toHaveBeenCalled();

    fakeAudio.el.currentTime = 11.2;
    vis.set('visible', true);
    expect(fakeVideo.el.currentTime).toBe(11.2);

    scope.stop();
  });

  it('does not auto-resume after manual pause or external audio pause while hidden', async () => {
    const vis = installMockVisibilityState('visible');
    const { scope, fakeVideo, fakeAudio, player } =
      await createStartedDashPlayer({ effectiveStart: 10, hookEnd: 40 });

    player.pause();
    (fakeVideo.el.play as ReturnType<typeof vi.fn>).mockClear();
    (fakeAudio.el.play as ReturnType<typeof vi.fn>).mockClear();

    vis.set('hidden', true);
    vis.set('visible', true);
    expect(fakeVideo.el.play).not.toHaveBeenCalled();
    expect(fakeAudio.el.play).not.toHaveBeenCalled();

    // Resume, then hide and simulate external audio pause (e.g. OS audio control)
    await player.play();
    (fakeVideo.el.play as ReturnType<typeof vi.fn>).mockClear();
    (fakeAudio.el.play as ReturnType<typeof vi.fn>).mockClear();

    vis.set('hidden', true);
    (fakeVideo.el as unknown as { paused: boolean }).paused = true;
    fakeVideo.emit('pause');
    expect(player.isPlaying.value).toBe(true);

    (fakeAudio.el as unknown as { paused: boolean }).paused = true;
    fakeAudio.emit('pause');

    expect(player.isPlaying.value).toBe(false);

    vis.set('visible', true);
    expect(fakeVideo.el.play).not.toHaveBeenCalled();
    expect(fakeAudio.el.play).not.toHaveBeenCalled();

    scope.stop();
  });

  it('removes document visibilitychange listener when scope is disposed', async () => {
    const removeSpy = vi.spyOn(document, 'removeEventListener');
    const { scope } = await createStartedDashPlayer();

    scope.stop();

    expect(removeSpy).toHaveBeenCalledWith(
      'visibilitychange',
      expect.any(Function)
    );
  });

  it('keeps audio playing and hides buffering overlay when video fires waiting during tab-return catch-up', async () => {
    const vis = installMockVisibilityState('visible');
    const { scope, fakeVideo, fakeAudio, player } =
      await createStartedDashPlayer({ effectiveStart: 10, hookEnd: 40 });

    let internalVideoTime = 12.0;
    Object.defineProperty(fakeVideo.el, 'currentTime', {
      configurable: true,
      get: () => internalVideoTime,
      set: (val: number) => {
        internalVideoTime = val;
        (fakeVideo.el as unknown as { seeking: boolean }).seeking = true;
      }
    });
    fakeAudio.el.currentTime = 12.0;

    vis.set('hidden', true);
    (fakeVideo.el as unknown as { paused: boolean }).paused = true;
    fakeVideo.emit('pause');

    fakeAudio.el.currentTime = 16.0;
    (fakeAudio.el.pause as ReturnType<typeof vi.fn>).mockClear();

    vis.set('visible', true);
    fakeVideo.emit('waiting');

    expect(fakeVideo.el.currentTime).toBe(16.0);
    expect(fakeAudio.el.pause).not.toHaveBeenCalled();
    expect(fakeAudio.el.paused).toBe(false);
    expect(player.isBuffering.value).toBe(false);
    expect(player.isPlaying.value).toBe(true);

    (fakeVideo.el as unknown as { seeking: boolean }).seeking = false;
    fakeVideo.emit('seeked');
    fakeVideo.emit('canplay');
    fakeVideo.emit('playing');

    // Once catch-up completes, normal video stalls pause audio and show buffering again
    fakeVideo.emit('waiting');
    expect(player.isBuffering.value).toBe(true);
    expect(fakeAudio.el.pause).toHaveBeenCalledTimes(1);

    scope.stop();
  });

  it('performs a second in-memory video hop when audio advances during slow video fetch without rewinding audio', async () => {
    const vis = installMockVisibilityState('visible');
    const { scope, fakeVideo, fakeAudio, player } =
      await createStartedDashPlayer({ effectiveStart: 10, hookEnd: 40 });

    let internalVideoTime = 12.0;
    const videoWrites: number[] = [];
    Object.defineProperty(fakeVideo.el, 'currentTime', {
      configurable: true,
      get: () => internalVideoTime,
      set: (val: number) => {
        internalVideoTime = val;
        videoWrites.push(val);
        (fakeVideo.el as unknown as { seeking: boolean }).seeking = true;
      }
    });
    fakeAudio.el.currentTime = 12.0;

    vis.set('hidden', true);
    (fakeVideo.el as unknown as { paused: boolean }).paused = true;
    fakeVideo.emit('pause');

    fakeAudio.el.currentTime = 15.0;
    (fakeAudio.el.pause as ReturnType<typeof vi.fn>).mockClear();

    vis.set('visible', true);
    fakeVideo.emit('waiting');
    expect(videoWrites).toEqual([15.0]);

    // Audio keeps playing while video chunk is downloading
    fakeAudio.el.currentTime = 15.8;
    fakeAudio.emit('timeupdate');
    expect(player.currentAbsoluteTime.value).toBe(15.8);
    expect(player.isBuffering.value).toBe(false);
    expect(fakeAudio.el.pause).not.toHaveBeenCalled();

    // Hop 0 finishes at stale 15.0 -> immediately triggers Hop 1 to 15.8 without rewinding audio
    (fakeVideo.el as unknown as { seeking: boolean }).seeking = false;
    fakeVideo.emit('seeked');

    expect(fakeVideo.el.currentTime).toBe(15.8);
    expect(videoWrites).toEqual([15.0, 15.8]);
    expect(fakeAudio.el.currentTime).toBe(15.8);
    expect(player.isBuffering.value).toBe(false);
    expect(fakeAudio.el.pause).not.toHaveBeenCalled();

    // Hop 1 completes in-memory with negligible drift (0.03s)
    fakeAudio.el.currentTime = 15.83;
    (fakeVideo.el as unknown as { seeking: boolean }).seeking = false;
    fakeVideo.emit('seeked');
    fakeVideo.emit('canplay');

    expect(fakeAudio.el.currentTime).toBe(15.83);
    expect(player.isBuffering.value).toBe(false);
    expect(player.isPlaying.value).toBe(true);

    scope.stop();
  });

  it('falls back to normal buffering if video catch-up stalls past 1500ms timeout', async () => {
    vi.useFakeTimers();
    const vis = installMockVisibilityState('visible');
    const { scope, fakeVideo, fakeAudio, player } =
      await createStartedDashPlayer({ effectiveStart: 10, hookEnd: 40 });

    let internalVideoTime = 12.0;
    Object.defineProperty(fakeVideo.el, 'currentTime', {
      configurable: true,
      get: () => internalVideoTime,
      set: (val: number) => {
        internalVideoTime = val;
        (fakeVideo.el as unknown as { seeking: boolean }).seeking = true;
      }
    });
    fakeAudio.el.currentTime = 12.0;

    vis.set('hidden', true);
    (fakeVideo.el as unknown as { paused: boolean }).paused = true;
    fakeVideo.emit('pause');

    fakeAudio.el.currentTime = 18.0;
    (fakeAudio.el.pause as ReturnType<typeof vi.fn>).mockClear();

    vis.set('visible', true);
    fakeVideo.emit('waiting');

    fakeAudio.el.currentTime = 19.2;
    vi.advanceTimersByTime(1000);
    expect(player.isBuffering.value).toBe(false);
    expect(fakeAudio.el.pause).not.toHaveBeenCalled();

    vi.advanceTimersByTime(600);
    expect(fakeAudio.el.pause).toHaveBeenCalledTimes(1);
    expect(fakeAudio.el.paused).toBe(true);
    expect(player.isBuffering.value).toBe(true);
    expect(fakeVideo.el.currentTime).toBe(19.2);

    (fakeVideo.el as unknown as { seeking: boolean }).seeking = false;
    fakeVideo.emit('canplay');
    await Promise.resolve();
    await Promise.resolve();

    expect(player.isBuffering.value).toBe(false);
    expect(fakeAudio.el.currentTime).toBe(19.2);
    expect(fakeAudio.el.paused).toBe(false);
    expect(fakeVideo.el.paused).toBe(false);
    expect(player.isPlaying.value).toBe(true);

    scope.stop();
  });

  it('handles max-hop exhaustion smoothly for small drift and escalates for large drift', async () => {
    // Case A: Small leftover drift (<= 0.35s) after 2 hops exits catch-up without pausing audio
    {
      const vis = installMockVisibilityState('visible');
      const { scope, fakeVideo, fakeAudio, player } =
        await createStartedDashPlayer({ effectiveStart: 10, hookEnd: 40 });

      let internalVideoTime = 12.0;
      Object.defineProperty(fakeVideo.el, 'currentTime', {
        configurable: true,
        get: () => internalVideoTime,
        set: (val: number) => {
          internalVideoTime = val;
          (fakeVideo.el as unknown as { seeking: boolean }).seeking = true;
        }
      });
      fakeAudio.el.currentTime = 12.0;

      vis.set('hidden', true);
      (fakeVideo.el as unknown as { paused: boolean }).paused = true;
      fakeVideo.emit('pause');

      fakeAudio.el.currentTime = 15.0;
      (fakeAudio.el.pause as ReturnType<typeof vi.fn>).mockClear();
      vis.set('visible', true);

      // Hop 0 -> 15.0 finishes while audio moved to 15.5 -> Hop 1
      fakeAudio.el.currentTime = 15.5;
      (fakeVideo.el as unknown as { seeking: boolean }).seeking = false;
      fakeVideo.emit('seeked');
      expect(fakeVideo.el.currentTime).toBe(15.5);

      // Hop 1 -> 15.5 finishes while audio moved to 15.9 -> Hop 2
      fakeAudio.el.currentTime = 15.9;
      (fakeVideo.el as unknown as { seeking: boolean }).seeking = false;
      fakeVideo.emit('seeked');
      expect(fakeVideo.el.currentTime).toBe(15.9);

      // Hop 2 -> 15.9 finishes with 0.25s drift (<= 0.35s) -> exits catch-up without pause
      fakeAudio.el.currentTime = 16.15;
      (fakeVideo.el as unknown as { seeking: boolean }).seeking = false;
      fakeVideo.emit('seeked');
      fakeVideo.emit('canplay');

      expect(fakeAudio.el.pause).not.toHaveBeenCalled();
      expect(player.isBuffering.value).toBe(false);

      // Normal syncDashAudioDrift can now nudge audio playbackRate smoothly
      fakeVideo.emit('timeupdate');
      expect(fakeAudio.el.playbackRate).toBe(0.96);

      scope.stop();
    }

    // Case B: Large leftover drift (> 0.35s) after 2 hops escalates to buffering
    {
      const vis = installMockVisibilityState('visible');
      const { scope, fakeVideo, fakeAudio, player } =
        await createStartedDashPlayer({ effectiveStart: 10, hookEnd: 40 });

      let internalVideoTime = 12.0;
      Object.defineProperty(fakeVideo.el, 'currentTime', {
        configurable: true,
        get: () => internalVideoTime,
        set: (val: number) => {
          internalVideoTime = val;
          (fakeVideo.el as unknown as { seeking: boolean }).seeking = true;
        }
      });
      fakeAudio.el.currentTime = 12.0;

      vis.set('hidden', true);
      (fakeVideo.el as unknown as { paused: boolean }).paused = true;
      fakeVideo.emit('pause');

      fakeAudio.el.currentTime = 15.0;
      (fakeAudio.el.pause as ReturnType<typeof vi.fn>).mockClear();
      vis.set('visible', true);

      // Hop 0 -> Hop 1 -> Hop 2
      fakeAudio.el.currentTime = 15.5;
      (fakeVideo.el as unknown as { seeking: boolean }).seeking = false;
      fakeVideo.emit('seeked');

      fakeAudio.el.currentTime = 16.0;
      (fakeVideo.el as unknown as { seeking: boolean }).seeking = false;
      fakeVideo.emit('seeked');

      // Hop 2 finishes with 0.7s drift (> 0.35s) -> escalates to buffering
      fakeAudio.el.currentTime = 16.7;
      (fakeVideo.el as unknown as { seeking: boolean }).seeking = false;
      fakeVideo.emit('seeked');

      expect(fakeAudio.el.pause).toHaveBeenCalledTimes(1);
      expect(player.isBuffering.value).toBe(true);
      expect(fakeVideo.el.currentTime).toBe(16.7);

      scope.stop();
    }
  });

  it('cancels catch-up cleanly on tab re-hide, togglePlay, manual seek, audio waiting, and external audio pause', async () => {
    vi.useFakeTimers();

    // 1. Tab re-hide cancels catch-up timer
    {
      const vis = installMockVisibilityState('visible');
      const { scope, fakeVideo, fakeAudio, player } =
        await createStartedDashPlayer({ effectiveStart: 10, hookEnd: 40 });

      fakeVideo.el.currentTime = 12.0;
      fakeAudio.el.currentTime = 12.0;

      vis.set('hidden', true);
      (fakeVideo.el as unknown as { paused: boolean }).paused = true;
      fakeVideo.emit('pause');

      fakeAudio.el.currentTime = 16.0;
      (fakeVideo.el as unknown as { seeking: boolean }).seeking = true;
      (fakeAudio.el.pause as ReturnType<typeof vi.fn>).mockClear();
      vis.set('visible', true);

      vis.set('hidden', true);
      vi.advanceTimersByTime(2000);
      expect(fakeAudio.el.pause).not.toHaveBeenCalled();
      expect(player.isBuffering.value).toBe(false);

      scope.stop();
    }

    // 2. togglePlay while video is paused and audio is playing pauses both instead of calling play()
    {
      const vis = installMockVisibilityState('visible');
      const { scope, fakeVideo, fakeAudio, player } =
        await createStartedDashPlayer({ effectiveStart: 10, hookEnd: 40 });

      fakeVideo.el.currentTime = 12.0;
      fakeAudio.el.currentTime = 12.0;

      vis.set('hidden', true);
      (fakeVideo.el as unknown as { paused: boolean }).paused = true;
      fakeVideo.emit('pause');

      fakeAudio.el.currentTime = 15.0;
      (fakeVideo.el as unknown as { paused: boolean }).paused = true;
      (fakeVideo.el as unknown as { seeking: boolean }).seeking = true;
      vis.set('visible', true);
      (fakeVideo.el as unknown as { paused: boolean }).paused = true;
      (fakeVideo.el.play as ReturnType<typeof vi.fn>).mockClear();
      (fakeAudio.el.play as ReturnType<typeof vi.fn>).mockClear();

      player.togglePlay();
      expect(fakeVideo.el.play).not.toHaveBeenCalled();
      expect(fakeAudio.el.play).not.toHaveBeenCalled();
      expect(fakeAudio.el.pause).toHaveBeenCalled();
      expect(player.isPlaying.value).toBe(false);

      scope.stop();
    }

    // 3. Manual seek cancels catch-up timer
    {
      const vis = installMockVisibilityState('visible');
      const { scope, fakeVideo, fakeAudio, player } =
        await createStartedDashPlayer({ effectiveStart: 10, hookEnd: 40 });

      fakeVideo.el.currentTime = 12.0;
      fakeAudio.el.currentTime = 12.0;

      vis.set('hidden', true);
      (fakeVideo.el as unknown as { paused: boolean }).paused = true;
      fakeVideo.emit('pause');

      fakeAudio.el.currentTime = 15.0;
      (fakeVideo.el as unknown as { seeking: boolean }).seeking = true;
      (fakeAudio.el.pause as ReturnType<typeof vi.fn>).mockClear();
      vis.set('visible', true);

      player.seekAbsolute(22.0);
      expect(fakeVideo.el.currentTime).toBe(22.0);
      expect(fakeAudio.el.currentTime).toBe(22.0);

      vi.advanceTimersByTime(2000);
      expect(fakeAudio.el.pause).not.toHaveBeenCalled();
      expect(player.isBuffering.value).toBe(false);

      scope.stop();
    }

    // 4. Audio waiting cancels catch-up, sets buffering, aligns video, and resumes together on canplay
    {
      const vis = installMockVisibilityState('visible');
      const { scope, fakeVideo, fakeAudio, player } =
        await createStartedDashPlayer({ effectiveStart: 10, hookEnd: 40 });

      fakeVideo.el.currentTime = 12.0;
      fakeAudio.el.currentTime = 12.0;

      vis.set('hidden', true);
      (fakeVideo.el as unknown as { paused: boolean }).paused = true;
      fakeVideo.emit('pause');

      fakeAudio.el.currentTime = 15.0;
      (fakeVideo.el as unknown as { seeking: boolean }).seeking = true;
      vis.set('visible', true);

      fakeAudio.el.currentTime = 15.6;
      fakeAudio.emit('waiting');

      expect(player.isBuffering.value).toBe(true);
      expect(fakeVideo.el.pause).toHaveBeenCalled();
      expect(fakeVideo.el.currentTime).toBe(15.6);

      (fakeVideo.el as unknown as { seeking: boolean }).seeking = false;
      fakeAudio.emit('canplay');
      await Promise.resolve();
      await Promise.resolve();

      expect(player.isBuffering.value).toBe(false);
      expect(fakeAudio.el.currentTime).toBe(15.6);
      expect(player.isPlaying.value).toBe(true);

      scope.stop();
    }

    // 5. External audio pause during catch-up (even with videoWaiting=true) stops playback without auto-resuming
    {
      const vis = installMockVisibilityState('visible');
      const { scope, fakeVideo, fakeAudio, player } =
        await createStartedDashPlayer({ effectiveStart: 10, hookEnd: 40 });

      fakeVideo.el.currentTime = 12.0;
      fakeAudio.el.currentTime = 12.0;

      vis.set('hidden', true);
      (fakeVideo.el as unknown as { paused: boolean }).paused = true;
      fakeVideo.emit('pause');

      fakeAudio.el.currentTime = 15.0;
      (fakeVideo.el as unknown as { seeking: boolean }).seeking = true;
      vis.set('visible', true);
      fakeVideo.emit('waiting');

      (fakeAudio.el as unknown as { paused: boolean }).paused = true;
      fakeAudio.emit('pause');

      expect(player.isPlaying.value).toBe(false);
      (fakeAudio.el.play as ReturnType<typeof vi.fn>).mockClear();

      (fakeVideo.el as unknown as { seeking: boolean }).seeking = false;
      fakeVideo.emit('canplay');
      await Promise.resolve();
      expect(fakeAudio.el.play).not.toHaveBeenCalled();
      expect(player.isPlaying.value).toBe(false);

      scope.stop();
    }
  });

  it('ignores stale timeupdate events while video element is seeking', async () => {
    const { scope, fakeVideo, fakeAudio, player } =
      await createStartedDashPlayer({ effectiveStart: 10, hookEnd: 40 });

    fakeVideo.el.currentTime = 20;
    fakeAudio.el.currentTime = 20;
    fakeVideo.emit('timeupdate');
    expect(player.currentAbsoluteTime.value).toBe(20);

    // While video is mid-seek, stale timeupdate values outside [10, 40] must not snap back
    (fakeVideo.el as unknown as { seeking: boolean }).seeking = true;
    fakeVideo.el.currentTime = 5;
    fakeVideo.emit('timeupdate');
    expect(player.currentAbsoluteTime.value).toBe(20);
    expect(fakeVideo.el.currentTime).toBe(5);
    expect(fakeAudio.el.currentTime).toBe(20);

    fakeVideo.el.currentTime = 45;
    fakeVideo.emit('timeupdate');
    expect(player.currentAbsoluteTime.value).toBe(20);
    expect(fakeVideo.el.currentTime).toBe(45);
    expect(fakeAudio.el.currentTime).toBe(20);

    scope.stop();
  });

  it('clears isBuffering when seeked completes while paused without auto-playing', async () => {
    const { scope, fakeVideo, fakeAudio, player } =
      await createStartedDashPlayer({ effectiveStart: 10, hookEnd: 40 });

    player.pause();
    (fakeVideo.el.play as ReturnType<typeof vi.fn>).mockClear();
    (fakeAudio.el.play as ReturnType<typeof vi.fn>).mockClear();

    (fakeVideo.el as unknown as { seeking: boolean }).seeking = true;
    (fakeAudio.el as unknown as { seeking: boolean }).seeking = true;
    player.seekAbsolute(20);

    fakeVideo.emit('waiting');
    fakeAudio.emit('waiting');
    expect(player.isBuffering.value).toBe(true);

    // Video finishes seeking while audio is still seeking -> remain buffering
    (fakeVideo.el as unknown as { seeking: boolean }).seeking = false;
    fakeVideo.emit('seeked');
    expect(player.isBuffering.value).toBe(true);
    expect(fakeVideo.el.play).not.toHaveBeenCalled();

    // Audio finishes seeking -> buffering clears cleanly without resuming play
    (fakeAudio.el as unknown as { seeking: boolean }).seeking = false;
    fakeAudio.emit('seeked');
    expect(player.isBuffering.value).toBe(false);
    expect(fakeVideo.el.play).not.toHaveBeenCalled();
    expect(fakeAudio.el.play).not.toHaveBeenCalled();

    scope.stop();
  });

  it('clears buffering state cleanly when pause() is called during stall', async () => {
    const { scope, fakeVideo, player } = await createStartedDashPlayer({
      effectiveStart: 10,
      hookEnd: 40
    });

    fakeVideo.emit('waiting');
    expect(player.isBuffering.value).toBe(true);

    player.pause();
    expect(player.isBuffering.value).toBe(false);
    expect(player.isPlaying.value).toBe(false);

    scope.stop();
  });

  it('coordinates seekAbsolute resume and paused modes across both DASH tracks', async () => {
    const { scope, fakeVideo, fakeAudio, player } =
      await createStartedDashPlayer({ effectiveStart: 10, hookEnd: 40 });

    let internalVidTime = 12;
    let internalAudTime = 12;
    Object.defineProperty(fakeVideo.el, 'currentTime', {
      configurable: true,
      get: () => internalVidTime,
      set: (val: number) => {
        internalVidTime = val;
        (fakeVideo.el as unknown as { seeking: boolean }).seeking = true;
      }
    });
    Object.defineProperty(fakeAudio.el, 'currentTime', {
      configurable: true,
      get: () => internalAudTime,
      set: (val: number) => {
        internalAudTime = val;
        (fakeAudio.el as unknown as { seeking: boolean }).seeking = true;
      }
    });

    (fakeVideo.el.play as ReturnType<typeof vi.fn>).mockClear();
    (fakeAudio.el.play as ReturnType<typeof vi.fn>).mockClear();
    (fakeVideo.el.pause as ReturnType<typeof vi.fn>).mockClear();
    (fakeAudio.el.pause as ReturnType<typeof vi.fn>).mockClear();

    // Coordinated resume seek: pauses active DASH tracks first and waits for both seeked events before play()
    player.seekAbsolute(25, { resume: true });
    expect(fakeVideo.el.pause).toHaveBeenCalled();
    expect(fakeAudio.el.pause).toHaveBeenCalled();
    expect(fakeVideo.el.currentTime).toBe(25);
    expect(fakeAudio.el.currentTime).toBe(25);
    expect(player.isBuffering.value).toBe(true);
    expect(fakeVideo.el.play).not.toHaveBeenCalled();
    expect(fakeAudio.el.play).not.toHaveBeenCalled();

    // Video finishes seeking first -> still wait for audio
    (fakeVideo.el as unknown as { seeking: boolean }).seeking = false;
    fakeVideo.emit('seeked');
    expect(player.isBuffering.value).toBe(true);
    expect(fakeVideo.el.play).not.toHaveBeenCalled();

    // Audio finishes seeking -> buffering clears and both tracks play once
    (fakeAudio.el as unknown as { seeking: boolean }).seeking = false;
    fakeAudio.emit('seeked');
    await Promise.resolve();
    await Promise.resolve();

    expect(player.isBuffering.value).toBe(false);
    expect(fakeVideo.el.play).toHaveBeenCalledTimes(1);
    expect(fakeAudio.el.play).toHaveBeenCalledTimes(1);

    // Paused seek mode ({ resume: false }): seeks both tracks without calling play() and clears buffering on seeked
    (fakeVideo.el.play as ReturnType<typeof vi.fn>).mockClear();
    (fakeAudio.el.play as ReturnType<typeof vi.fn>).mockClear();
    player.seekAbsolute(30, { resume: false });
    expect(fakeVideo.el.currentTime).toBe(30);
    expect(fakeAudio.el.currentTime).toBe(30);
    expect(fakeVideo.el.play).not.toHaveBeenCalled();

    (fakeVideo.el as unknown as { seeking: boolean }).seeking = false;
    fakeVideo.emit('seeked');
    (fakeAudio.el as unknown as { seeking: boolean }).seeking = false;
    fakeAudio.emit('seeked');
    expect(player.isBuffering.value).toBe(false);
    expect(fakeVideo.el.play).not.toHaveBeenCalled();
    expect(fakeAudio.el.play).not.toHaveBeenCalled();

    scope.stop();
  });

  it('exposes mediaDuration from streamInfo or video element duration and resets on teardown', async () => {
    // 1. Uses streamInfo.duration when provided
    {
      const scope = effectScope();
      const fakeVideo = createFakeMediaElement('video');
      const videoEl = ref<HTMLVideoElement | null>(fakeVideo.el);
      const audioEl = ref<HTMLAudioElement | null>(null);
      const fetcher = vi.fn().mockResolvedValueOnce({
        video_id: 'dur123',
        mode: 'muxed',
        video_url: '/api/stream/dur123/muxed',
        audio_url: null,
        duration: 420
      } satisfies StreamPreviewInfo);

      const player = scope.run(() =>
        useStreamedHookPlayer({
          apiBase: 'http://localhost:8000',
          fetcher,
          videoEl,
          audioEl
        })
      )!;

      void player.openHook('dur123', 10, 40);

      await vi.waitFor(() => {
        expect(player.streamMode.value).toBe('muxed');
      });
      expect(player.mediaDuration.value).toBe(420);

      player.close();
      expect(player.mediaDuration.value).toBe(0);
      scope.stop();
    }

    // 2. Falls back to videoEl.duration via loadedmetadata / durationchange in local or missing-duration stream mode
    {
      const scope = effectScope();
      const fakeVideo = createFakeMediaElement('video');
      (fakeVideo.el as unknown as { duration: number }).duration = 512;
      const videoEl = ref<HTMLVideoElement | null>(fakeVideo.el);
      const audioEl = ref<HTMLAudioElement | null>(null);
      const fetcher = vi.fn();

      const player = scope.run(() =>
        useStreamedHookPlayer({
          apiBase: 'http://localhost:8000',
          fetcher,
          videoEl,
          audioEl
        })
      )!;

      await player.openHook('vid-local-dur', 0, 20, {
        localVideoUrl: 'http://localhost:8000/assets/sources/f1/full.mp4'
      });
      await nextTick();
      expect(player.mediaDuration.value).toBe(0);

      fakeVideo.emit('loadedmetadata');
      expect(player.mediaDuration.value).toBe(512);

      (fakeVideo.el as unknown as { duration: number }).duration = 600;
      fakeVideo.emit('durationchange');
      expect(player.mediaDuration.value).toBe(600);

      player.close();
      expect(player.mediaDuration.value).toBe(0);
      scope.stop();
    }
  });

  it('keeps currentAbsoluteTime live while suppressing boundary seeks when isAdjustingBounds is true, and freezes it when isScrubbing is true', async () => {
    const scope = effectScope();
    const fakeVideo = createFakeMediaElement('video');
    (fakeVideo.el as unknown as { duration: number }).duration = 120;
    const videoEl = ref<HTMLVideoElement | null>(fakeVideo.el);
    const audioEl = ref<HTMLAudioElement | null>(null);
    const isScrubbing = ref(false);
    const isAdjustingBounds = ref(true);

    const player = scope.run(() =>
      useStreamedHookPlayer({
        apiBase: 'http://localhost:8000',
        fetcher: vi.fn(),
        videoEl,
        audioEl,
        isScrubbing,
        isAdjustingBounds
      })
    )!;

    await player.openHook('vid-bounds-live', 10, 40, {
      localVideoUrl: 'http://localhost:8000/assets/sources/f1/full.mp4'
    });
    await nextTick();
    fakeVideo.emit('loadedmetadata');
    fakeVideo.el.currentTime = 22;
    fakeVideo.emit('timeupdate');
    expect(player.currentAbsoluteTime.value).toBe(22);

    // Adjusting bounds: playhead keeps advancing past shortened hookEnd with zero seeks
    player.updateBounds(10, 28);
    fakeVideo.el.currentTime = 32;
    fakeVideo.emit('timeupdate');
    await nextTick();
    expect(player.currentAbsoluteTime.value).toBe(32);
    expect(fakeVideo.el.currentTime).toBe(32);

    // Deck scrubbing: playhead stays frozen and ignores timeupdate
    isAdjustingBounds.value = false;
    isScrubbing.value = true;
    fakeVideo.el.currentTime = 35;
    fakeVideo.emit('timeupdate');
    expect(player.currentAbsoluteTime.value).toBe(32);

    player.close();
    scope.stop();
  });

  it('schedules bounded prefetch after playback settles and cancels on teardown or switch', async () => {
    vi.useFakeTimers();
    const calls: Array<{ url: string; method: string; body?: unknown }> = [];
    const fetcherImpl = vi.fn((url: string, opts?: Record<string, unknown>) => {
      const method = String(opts?.method ?? 'GET');
      calls.push({ url, method, body: opts?.body });
      if (url.endsWith('/info')) {
        return Promise.resolve({
          video_id: 'prefVid1234',
          mode: 'dash',
          video_url: '/api/stream/prefVid1234/video',
          audio_url: '/api/stream/prefVid1234/audio',
          width: 1920,
          height: 1080
        });
      }
      return Promise.resolve({ status: 'ok' });
    });
    const fetcher: StreamInfoFetcher = async <T>(
      url: string,
      opts?: Record<string, unknown>
    ): Promise<T> => (await fetcherImpl(url, opts)) as T;

    const fakeVideo = createFakeMediaElement('video');
    const fakeAudio = createFakeMediaElement('audio');
    const scope = effectScope();
    const player = scope.run(() =>
      useStreamedHookPlayer({
        apiBase: 'http://localhost:8000',
        fetcher,
        videoEl: ref(fakeVideo.el),
        audioEl: ref(fakeAudio.el),
        enablePrefetch: true
      })
    )!;

    void player.openHook('prefVid1234', 12, 42);

    await Promise.resolve();
    await Promise.resolve();
    await nextTick();
    fakeVideo.emit('playing');
    await nextTick();

    // Before settle delay completes: no prefetch POST yet
    vi.advanceTimersByTime(1000);
    expect(calls.filter(c => c.method === 'POST')).toHaveLength(0);

    // After settle delay (1200ms): triggers bounded prefetch POST
    vi.advanceTimersByTime(250);
    expect(calls.filter(c => c.method === 'POST')).toEqual([
      {
        url: 'http://localhost:8000/api/stream/prefVid1234/prefetch',
        method: 'POST',
        body: { start: 12, end: 42 }
      }
    ]);

    // Close cancels active prefetch via DELETE
    player.close();
    expect(
      calls.some(
        c =>
          c.url === 'http://localhost:8000/api/stream/prefVid1234/prefetch' &&
          c.method === 'DELETE'
      )
    ).toBe(true);

    scope.stop();
    vi.useRealTimers();
  });

  it('pauses and clears prior media during resolveSource() and reloads identical URL on retryStream()', async () => {
    const scope = effectScope();
    const fakeVideo = createFakeMediaElement('video');
    const fakeAudio = createFakeMediaElement('audio');
    const videoEl = ref<HTMLVideoElement | null>(fakeVideo.el);
    const audioEl = ref<HTMLAudioElement | null>(fakeAudio.el);

    let resolveNext: ((val: StreamPreviewInfo) => void) | null = null;
    const fetcher: StreamInfoFetcher = vi
      .fn()
      .mockResolvedValueOnce({
        video_id: 'vid-a',
        mode: 'dash',
        video_url: '/api/stream/vid-a/video',
        audio_url: '/api/stream/vid-a/audio'
      })
      .mockImplementationOnce(
        () =>
          new Promise<StreamPreviewInfo>(resolve => {
            resolveNext = resolve;
          })
      );

    const player = scope.run(() =>
      useStreamedHookPlayer({
        apiBase: 'http://localhost:8000',
        fetcher,
        videoEl,
        audioEl
      })
    )!;

    void player.openHook('vid-a', 0, 20);

    await vi.waitFor(() => {
      expect(player.videoSrc.value).toBe(
        'http://localhost:8000/api/stream/vid-a/video'
      );
    });
    // Simulate media playing then failing with identical URL retry
    fakeVideo.el.src = 'http://localhost:8000/api/stream/vid-a/video';
    fakeAudio.el.src = 'http://localhost:8000/api/stream/vid-a/audio';
    Object.defineProperty(fakeVideo.el, 'paused', {
      value: false,
      configurable: true
    });
    vi.mocked(fakeVideo.el.load).mockClear();
    vi.mocked(fakeVideo.el.pause).mockClear();
    vi.mocked(fakeAudio.el.load).mockClear();
    vi.mocked(fakeAudio.el.pause).mockClear();

    player.retryStream();

    // Old media must be paused and cleared immediately while resolveSource() is in flight
    expect(fakeVideo.el.pause).toHaveBeenCalled();
    expect(fakeAudio.el.pause).toHaveBeenCalled();
    expect(player.videoSrc.value).toBeNull();
    expect(player.audioSrc.value).toBeNull();

    // Resolving identical URL must reload the media elements
    resolveNext!({
      video_id: 'vid-a',
      mode: 'dash',
      video_url: '/api/stream/vid-a/video',
      audio_url: '/api/stream/vid-a/audio'
    });
    await vi.waitFor(() => {
      expect(player.videoSrc.value).toBe(
        'http://localhost:8000/api/stream/vid-a/video'
      );
    });
    expect(fakeVideo.el.src).toBe(
      'http://localhost:8000/api/stream/vid-a/video'
    );
    expect(fakeVideo.el.load).toHaveBeenCalledTimes(2); // clear + reload
    expect(fakeAudio.el.src).toBe(
      'http://localhost:8000/api/stream/vid-a/audio'
    );
    expect(fakeAudio.el.load).toHaveBeenCalledTimes(2);

    scope.stop();
  });

  it('clears catch-up, resets audio playbackRate, and pauses both tracks on media error', async () => {
    const scope = effectScope();
    const fakeVideo = createFakeMediaElement('video');
    const fakeAudio = createFakeMediaElement('audio');
    const videoEl = ref<HTMLVideoElement | null>(
      fakeVideo.el as HTMLVideoElement
    );
    const audioEl = ref<HTMLAudioElement | null>(
      fakeAudio.el as HTMLAudioElement
    );
    const fetcher: StreamInfoFetcher = vi.fn().mockResolvedValue({
      video_id: 'err-vid',
      mode: 'dash',
      video_url: '/api/stream/err-vid/video',
      audio_url: '/api/stream/err-vid/audio'
    });

    const player = scope.run(() =>
      useStreamedHookPlayer({
        apiBase: 'http://localhost:8000',
        fetcher,
        videoEl,
        audioEl
      })
    )!;

    void player.openHook('err-vid', 0, 20);

    await vi.waitFor(() => {
      expect(player.videoSrc.value).toContain('/api/stream/err-vid/video');
    });

    fakeAudio.el.playbackRate = 1.5;
    Object.defineProperty(fakeVideo.el, 'paused', {
      value: false,
      configurable: true
    });
    Object.defineProperty(fakeAudio.el, 'paused', {
      value: false,
      configurable: true
    });
    vi.mocked(fakeVideo.el.pause).mockClear();
    vi.mocked(fakeAudio.el.pause).mockClear();

    fakeVideo.emit('error');

    expect(player.error.value).toBe(
      'Stream playback failed. Retry loading the stream.'
    );
    expect(fakeAudio.el.playbackRate).toBe(1);
    expect(fakeVideo.el.pause).toHaveBeenCalled();
    expect(fakeAudio.el.pause).toHaveBeenCalled();
    scope.stop();
  });

  it('aborts in-flight prefetch POST before sending DELETE', async () => {
    const scope = effectScope();
    const videoEl = ref<HTMLVideoElement | null>(
      createFakeMediaElement('video').el as HTMLVideoElement
    );
    const audioEl = ref<HTMLAudioElement | null>(
      createFakeMediaElement('audio').el as HTMLAudioElement
    );
    let postSignal: AbortSignal | undefined;
    let abortedBeforeDelete = false;
    let deleteCalled = false;

    const fetcher = vi.fn((url: string, opts?: Record<string, unknown>) => {
      if (url.endsWith('/info')) {
        return Promise.resolve({
          video_id: 'abort-vid',
          mode: 'dash',
          video_url: '/api/stream/abort-vid/video',
          audio_url: '/api/stream/abort-vid/audio'
        });
      }
      if (opts?.method === 'POST') {
        postSignal = opts.signal as AbortSignal | undefined;
        return new Promise(() => {});
      }
      if (opts?.method === 'DELETE') {
        abortedBeforeDelete = Boolean(postSignal?.aborted);
        deleteCalled = true;
        return Promise.resolve({});
      }
      return Promise.resolve({});
    }) as unknown as StreamInfoFetcher;

    const player = scope.run(() =>
      useStreamedHookPlayer({
        apiBase: 'http://localhost:8000',
        enablePrefetch: true,
        fetcher,
        videoEl,
        audioEl
      })
    )!;

    void player.openHook('abort-vid', 0, 20);

    await vi.waitFor(() => {
      expect(player.isStreamed.value).toBe(true);
    });

    player.requestPrefetch(0, 30);
    expect(postSignal).toBeDefined();
    expect(postSignal?.aborted).toBe(false);

    player.cancelPrefetch();
    expect(deleteCalled).toBe(true);
    expect(postSignal?.aborted).toBe(true);
    expect(abortedBeforeDelete).toBe(true);
    scope.stop();
  });

  it('closes idempotently with zero extra /info fetches and reuses cached info across close and reopen until TTL expires', async () => {
    let nowMs = 10_000;
    const catalogCache = new WorkspaceCatalogCache({ now: () => nowMs });
    const fakeVideo = createFakeMediaElement('video');
    const fakeAudio = createFakeMediaElement('audio');
    const fetcher: StreamInfoFetcher = vi.fn().mockResolvedValue({
      video_id: 'cache-vid-1',
      mode: 'dash',
      video_url: '/api/stream/cache-vid-1/video',
      audio_url: '/api/stream/cache-vid-1/audio'
    } satisfies StreamPreviewInfo);

    const scope = effectScope();
    const player = scope.run(() =>
      useStreamedHookPlayer({
        apiBase: 'http://localhost:8000',
        fetcher,
        catalogCache,
        videoEl: ref(fakeVideo.el),
        audioEl: ref(fakeAudio.el)
      })
    )!;

    await player.openHook('cache-vid-1', 10, 40);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(player.streamMode.value).toBe('dash');

    vi.mocked(fakeVideo.el.removeAttribute).mockClear();
    vi.mocked(fakeVideo.el.load).mockClear();

    player.close();
    expect(player.streamMode.value).toBe('idle');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fakeVideo.el.removeAttribute).toHaveBeenCalledTimes(1);
    expect(fakeVideo.el.load).toHaveBeenCalledTimes(1);

    // Calling close() again is an idempotent no-op
    player.close();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fakeVideo.el.removeAttribute).toHaveBeenCalledTimes(1);
    expect(fakeVideo.el.load).toHaveBeenCalledTimes(1);

    // Reopen Hook 2 on same videoId inside TTL: cache hit, zero extra /info calls
    await player.openHook('cache-vid-1', 80, 110);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(player.streamMode.value).toBe('dash');
    expect(player.currentAbsoluteTime.value).toBe(80);
    expect(player.hookDuration.value).toBe(30);

    // Advance past TTL and reopen: fetches fresh /info
    player.close();
    nowMs += CATALOG_TTLS.streamInfo + 1;
    await player.openHook('cache-vid-1', 120, 150);
    expect(fetcher).toHaveBeenCalledTimes(2);
    scope.stop();
  });

  it('keeps buffered media elements intact, seeks immediately, and refreshes prefetch when switching hooks on the same videoId', async () => {
    vi.useFakeTimers();
    const calls: Array<{ url: string; method: string; body?: unknown }> = [];
    const fetcherImpl = vi.fn((url: string, opts?: Record<string, unknown>) => {
      const method = String(opts?.method ?? 'GET');
      calls.push({ url, method, body: opts?.body });
      if (url.endsWith('/info')) {
        return Promise.resolve({
          video_id: 'same-vid-1',
          mode: 'dash',
          video_url: '/api/stream/same-vid-1/video',
          audio_url: '/api/stream/same-vid-1/audio'
        } satisfies StreamPreviewInfo);
      }
      return Promise.resolve({ status: 'ok' });
    });
    const fetcher: StreamInfoFetcher = async <T>(
      url: string,
      opts?: Record<string, unknown>
    ): Promise<T> => (await fetcherImpl(url, opts)) as T;

    const fakeVideo = createFakeMediaElement('video');
    const fakeAudio = createFakeMediaElement('audio');
    const scope = effectScope();
    const player = scope.run(() =>
      useStreamedHookPlayer({
        apiBase: 'http://localhost:8000',
        fetcher,
        catalogCache: new WorkspaceCatalogCache(),
        enablePrefetch: true,
        autoplay: false,
        videoEl: ref(fakeVideo.el),
        audioEl: ref(fakeAudio.el)
      })
    )!;

    await player.openHook('same-vid-1', 10, 40);
    fakeVideo.emit('loadedmetadata');
    await player.play();
    vi.advanceTimersByTime(1250);
    expect(
      calls.filter(c => c.url.endsWith('/prefetch') && c.method === 'POST')
    ).toEqual([
      {
        url: 'http://localhost:8000/api/stream/same-vid-1/prefetch',
        method: 'POST',
        body: { start: 10, end: 40 }
      }
    ]);

    vi.mocked(fakeVideo.el.removeAttribute).mockClear();
    vi.mocked(fakeVideo.el.load).mockClear();
    vi.mocked(fakeAudio.el.removeAttribute).mockClear();
    vi.mocked(fakeAudio.el.load).mockClear();

    await player.openHook('same-vid-1', 80, 110);

    // Same videoId stays buffered: zero media reset, zero extra /info fetches
    expect(calls.filter(c => c.url.endsWith('/info'))).toHaveLength(1);
    expect(fakeVideo.el.removeAttribute).not.toHaveBeenCalled();
    expect(fakeVideo.el.load).not.toHaveBeenCalled();
    expect(fakeAudio.el.removeAttribute).not.toHaveBeenCalled();
    expect(fakeAudio.el.load).not.toHaveBeenCalled();
    expect(fakeVideo.el.currentTime).toBe(80);
    expect(fakeAudio.el.currentTime).toBe(80);
    expect(player.currentAbsoluteTime.value).toBe(80);
    expect(player.hookDuration.value).toBe(30);
    expect(player.relativeTime.value).toBe(0);

    // Hook 1 prefetch cancelled and Hook 2 prefetch scheduled after settle delay
    expect(
      calls.some(c => c.url.endsWith('/prefetch') && c.method === 'DELETE')
    ).toBe(true);
    vi.advanceTimersByTime(1250);
    expect(
      calls.filter(c => c.url.endsWith('/prefetch') && c.method === 'POST')
    ).toHaveLength(2);
    expect(
      calls.filter(c => c.url.endsWith('/prefetch') && c.method === 'POST')[1]
        ?.body
    ).toEqual({ start: 80, end: 110 });

    scope.stop();
    vi.useRealTimers();
  });

  it('invalidates cached streamInfo on media error and on retryStream()', async () => {
    const catalogCache = new WorkspaceCatalogCache();
    const fakeVideo = createFakeMediaElement('video');
    const fakeAudio = createFakeMediaElement('audio');
    const fetcher: StreamInfoFetcher = vi.fn().mockResolvedValue({
      video_id: 'inv-vid',
      mode: 'dash',
      video_url: '/api/stream/inv-vid/video',
      audio_url: '/api/stream/inv-vid/audio'
    } satisfies StreamPreviewInfo);

    const scope = effectScope();
    const player = scope.run(() =>
      useStreamedHookPlayer({
        apiBase: 'http://localhost:8000',
        fetcher,
        catalogCache,
        videoEl: ref(fakeVideo.el),
        audioEl: ref(fakeAudio.el)
      })
    )!;

    await player.openHook('inv-vid', 0, 20);
    expect(
      catalogCache.hasFresh(
        buildStreamInfoCacheKey('inv-vid'),
        CATALOG_TTLS.streamInfo
      )
    ).toBe(true);

    fakeVideo.emit('error');
    expect(
      catalogCache.hasFresh(
        buildStreamInfoCacheKey('inv-vid'),
        CATALOG_TTLS.streamInfo
      )
    ).toBe(false);

    // Closing and reopening refetches /info fresh
    player.close();
    await player.openHook('inv-vid', 0, 20);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(
      catalogCache.hasFresh(
        buildStreamInfoCacheKey('inv-vid'),
        CATALOG_TTLS.streamInfo
      )
    ).toBe(true);

    // retryStream() invalidates cache and forces a fresh /info fetch
    player.retryStream();
    await vi.waitFor(() => {
      expect(fetcher).toHaveBeenCalledTimes(3);
    });

    scope.stop();
  });

  it('evicts aborted in-flight /info cache entry so reopening the same videoId fetches cleanly', async () => {
    const catalogCache = new WorkspaceCatalogCache();
    const fakeVideo = createFakeMediaElement('video');
    let firstSignal: AbortSignal | undefined;
    const fetcher: StreamInfoFetcher = vi
      .fn()
      .mockImplementationOnce(
        (_url: string, opts?: Record<string, unknown>) => {
          firstSignal = opts?.signal as AbortSignal | undefined;
          return new Promise(() => {});
        }
      )
      .mockResolvedValueOnce({
        video_id: 'abort-reopen',
        mode: 'muxed',
        video_url: '/api/stream/abort-reopen/muxed',
        audio_url: null
      } satisfies StreamPreviewInfo);

    const scope = effectScope();
    const player = scope.run(() =>
      useStreamedHookPlayer({
        apiBase: 'http://localhost:8000',
        fetcher,
        catalogCache,
        videoEl: ref(fakeVideo.el),
        audioEl: ref(null)
      })
    )!;

    void player.openHook('abort-reopen', 5, 25);
    expect(firstSignal?.aborted).toBe(false);
    player.close();
    expect(firstSignal?.aborted).toBe(true);

    await player.openHook('abort-reopen', 5, 25);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(player.streamMode.value).toBe('muxed');
    scope.stop();
  });

  it('clamps currentAbsoluteTime on updateBounds unless clampCurrentTime is false or adjusting bounds', async () => {
    const fakeVideo = createFakeMediaElement('video');
    const isAdjustingBounds = ref(false);
    const scope = effectScope();
    const player = scope.run(() =>
      useStreamedHookPlayer({
        apiBase: 'http://localhost:8000',
        fetcher: vi.fn(),
        videoEl: ref(fakeVideo.el),
        audioEl: ref(null),
        isAdjustingBounds
      })
    )!;

    await player.openHook('bounds-vid', 10, 40, {
      localVideoUrl: 'http://localhost:8000/local.mp4'
    });
    fakeVideo.el.currentTime = 35;
    fakeVideo.emit('timeupdate');
    expect(player.currentAbsoluteTime.value).toBe(35);

    player.updateBounds(10, 30, { clampCurrentTime: false });
    expect(player.hookDuration.value).toBe(20);
    expect(player.currentAbsoluteTime.value).toBe(35);

    player.updateBounds(10, 28);
    expect(player.currentAbsoluteTime.value).toBe(28);
    expect(fakeVideo.el.currentTime).toBe(28);

    isAdjustingBounds.value = true;
    player.updateBounds(10, 20);
    expect(player.currentAbsoluteTime.value).toBe(28);
    scope.stop();
  });
});
