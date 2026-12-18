// Reactive HTML5 media controller for 720p DASH / muxed proxy streaming and legacy local preview.
import {
  computed,
  onScopeDispose,
  ref,
  toValue,
  watch,
  type ComputedRef,
  type MaybeRefOrGetter,
  type Ref
} from 'vue';
import type { StreamPreviewInfo } from '../types/clipper';
import { resolveApiBase } from '../utils/apiBase';

export type StreamPlayerMode = 'idle' | 'local' | 'dash' | 'muxed';

export type StreamInfoFetcher = <T>(
  url: string,
  opts?: Record<string, unknown>
) => Promise<T>;

export interface UseStreamedHookPlayerOptions {
  videoId: MaybeRefOrGetter<string | null | undefined>;
  localVideoUrl: MaybeRefOrGetter<string | null | undefined>;
  effectiveStart: MaybeRefOrGetter<number>;
  hookEnd: MaybeRefOrGetter<number>;
  apiBase?: MaybeRefOrGetter<string>;
  fetcher?: StreamInfoFetcher;
  videoEl: Ref<HTMLVideoElement | null>;
  audioEl: Ref<HTMLAudioElement | null>;
  fullscreenEl?: Ref<HTMLElement | null>;
  isScrubbing?: MaybeRefOrGetter<boolean>;
  autoplay?: MaybeRefOrGetter<boolean>;
  onLoop?: () => void;
}

const VOLUME_STORAGE_KEY = 'yonru_preview_volume';
const MUTED_STORAGE_KEY = 'yonru_preview_muted';
const DASH_SOFT_DRIFT_THRESHOLD_SEC = 0.08;
const DASH_DRIFT_SETTLE_THRESHOLD_SEC = 0.04;
const DASH_HARD_RESYNC_THRESHOLD_SEC = 0.35;
const DASH_CATCHUP_RESEEK_THRESHOLD_SEC = 0.15;
const DASH_VISIBILITY_CATCHUP_TIMEOUT_MS = 1500;
const DASH_VISIBILITY_CATCHUP_MAX_HOPS = 2;
const INITIAL_SEEK_TOLERANCE_SEC = 0.05;
const DASH_CATCHUP_RATE_FAST = 1.04;
const DASH_CATCHUP_RATE_SLOW = 0.96;

function readStoredVolume(): number {
  if (typeof localStorage === 'undefined') return 1;
  try {
    const raw = localStorage.getItem(VOLUME_STORAGE_KEY);
    if (raw === null) return 1;
    const parsed = parseFloat(raw);
    return Number.isFinite(parsed) ? Math.max(0, Math.min(1, parsed)) : 1;
  } catch {
    return 1;
  }
}

function readStoredMuted(): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    return localStorage.getItem(MUTED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function persistAudioPrefs(vol: number, muted: boolean): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(VOLUME_STORAGE_KEY, String(vol));
    localStorage.setItem(MUTED_STORAGE_KEY, String(muted));
  } catch {
    // Ignore storage quota / private browsing errors
  }
}

function safeSetCurrentTime(el: HTMLMediaElement | null, time: number): void {
  if (!el) return;
  try {
    el.currentTime = time;
  } catch {
    // Ignore happy-dom or unready media element state
  }
}

function resetMediaPlaybackRate(el: HTMLMediaElement | null): void {
  if (!el) return;
  try {
    if (el.playbackRate !== 1) {
      el.playbackRate = 1;
    }
  } catch {
    // Ignore happy-dom or unready media element state
  }
}

function isAbortError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: unknown }).name === 'AbortError'
  );
}

function clearMediaElement(el: HTMLMediaElement | null): void {
  if (!el) return;
  try {
    el.pause?.();
    el.removeAttribute?.('src');
    el.load?.();
  } catch {
    // Ignore cleanup errors on torn-down nodes
  }
}

function defaultStreamFetcher<T>(
  url: string,
  opts?: Record<string, unknown>
): Promise<T> {
  return $fetch<T>(url, opts);
}

/**
 * Coordinates ad-free 720p DASH (separate <video muted> + <audio>) and muxed/local playback
 * locked strictly inside a hook's [effectiveStart, hookEnd] window.
 */
export function useStreamedHookPlayer(options: UseStreamedHookPlayerOptions) {
  const initialVol = readStoredVolume();
  const initialMuted = readStoredMuted();

  const streamMode = ref<StreamPlayerMode>('idle');
  const streamInfo = ref<StreamPreviewInfo | null>(null);
  const videoSrc = ref<string | null>(null);
  const audioSrc = ref<string | null>(null);
  const isLoadingStream = ref(false);
  const isBuffering = ref(false);
  const isPlaying = ref(false);
  const currentAbsoluteTime = ref(
    Math.max(0, Number(toValue(options.effectiveStart)) || 0)
  );
  const volume = ref(initialVol);
  const lastUnmutedVolume = ref(initialVol > 0 ? initialVol : 0.8);
  const isMuted = ref(initialMuted);
  const isFullscreen = ref(false);
  const error = ref<string | null>(null);

  const safeStart: ComputedRef<number> = computed(() =>
    Math.max(0, Number(toValue(options.effectiveStart)) || 0)
  );
  const safeEnd: ComputedRef<number> = computed(() => {
    const raw = Number(toValue(options.hookEnd));
    return Number.isFinite(raw) && raw > safeStart.value
      ? raw
      : safeStart.value;
  });
  const hookDuration: ComputedRef<number> = computed(() =>
    Math.max(0, safeEnd.value - safeStart.value)
  );
  const relativeTime: ComputedRef<number> = computed(() => {
    const offset = currentAbsoluteTime.value - safeStart.value;
    if (hookDuration.value <= 0) return Math.max(0, offset);
    return Math.max(0, Math.min(hookDuration.value, offset));
  });

  let resolveSeq = 0;
  let activeAbortController: AbortController | null = null;
  let wantsPlay = false;
  let backgroundVideoSuspended = false;
  let videoCatchupActive = false;
  let videoCatchupHops = 0;
  let videoCatchupTimer: ReturnType<typeof setTimeout> | null = null;
  let hasAppliedInitialSeek = false;
  let videoWaiting = false;
  let audioWaiting = false;
  let isVideoListenerAttached = false;
  let isAudioListenerAttached = false;
  let attachedVideoEl: HTMLVideoElement | null = null;
  let attachedAudioEl: HTMLAudioElement | null = null;
  let isDisposed = false;

  const isDash = () => streamMode.value === 'dash';

  function isDocumentHidden(): boolean {
    return (
      typeof document !== 'undefined' && document.visibilityState === 'hidden'
    );
  }

  function resolveBase(): string {
    const raw = toValue(options.apiBase) || resolveApiBase();
    return raw.replace(/\/$/, '');
  }

  function prefixBaseUrl(
    base: string,
    url: string | null | undefined
  ): string | null {
    if (!url) return null;
    if (url.startsWith('http://') || url.startsWith('https://')) return url;
    return `${base}${url.startsWith('/') ? '' : '/'}${url}`;
  }

  function applyMediaVolume(): void {
    const vid = options.videoEl.value;
    const aud = options.audioEl.value;
    if (vid) {
      if (isDash()) {
        vid.muted = true;
      } else {
        vid.muted = isMuted.value;
        vid.volume = volume.value;
      }
    }
    if (aud) {
      aud.muted = isMuted.value;
      aud.volume = volume.value;
    }
  }

  function clampAbsoluteTime(absSec: number): number {
    const start = safeStart.value;
    const end = safeEnd.value;
    if (end > start) {
      return Math.max(start, Math.min(end, absSec));
    }
    return Math.max(start, absSec);
  }

  function seekAbsolute(absSec: number): void {
    clearVideoCatchup();
    if (!isDocumentHidden()) {
      backgroundVideoSuspended = false;
    }
    const clamped = clampAbsoluteTime(absSec);
    currentAbsoluteTime.value = clamped;
    safeSetCurrentTime(options.videoEl.value, clamped);
    if (isDash()) {
      resetMediaPlaybackRate(options.audioEl.value);
      safeSetCurrentTime(options.audioEl.value, clamped);
    }
  }

  function seekRelative(relSec: number): void {
    seekAbsolute(safeStart.value + relSec);
  }

  async function callMediaPlay(el: HTMLMediaElement | null): Promise<void> {
    if (!el) return;
    const result = el.play?.();
    if (result && typeof result.then === 'function') {
      await result;
    }
  }

  async function play(): Promise<void> {
    const vid = options.videoEl.value;
    if (!vid || error.value) return;
    wantsPlay = true;
    applyMediaVolume();

    const aud = isDash() ? options.audioEl.value : null;
    if (aud && backgroundVideoSuspended && !isDocumentHidden()) {
      backgroundVideoSuspended = false;
      if (!aud.paused) {
        startVideoCatchup();
      }
      syncVideoForwardToAudio(vid, aud);
    }

    if (aud && isDocumentHidden()) {
      resetMediaPlaybackRate(aud);
      try {
        if (aud.paused !== false) {
          await callMediaPlay(aud);
        }
        if (!wantsPlay || isDisposed) {
          vid.pause?.();
          aud.pause?.();
          isPlaying.value = false;
          return;
        }
        isPlaying.value = !aud.paused;
      } catch (err: unknown) {
        const isBufferAbort =
          (audioWaiting || isBuffering.value) && isAbortError(err);
        if (!isBufferAbort) {
          wantsPlay = false;
        }
        isPlaying.value = false;
      }
      return;
    }

    if (aud) {
      resetMediaPlaybackRate(aud);
      // Only hard-seek audio on large divergence; seeking on minor skew restarts Chromium's waiting->pause cycle
      if (
        !videoCatchupActive &&
        !aud.seeking &&
        Math.abs(aud.currentTime - vid.currentTime) >
          DASH_HARD_RESYNC_THRESHOLD_SEC
      ) {
        safeSetCurrentTime(aud, vid.currentTime);
      }
    }

    try {
      if (aud) {
        await Promise.all([
          vid.paused !== false ? callMediaPlay(vid) : Promise.resolve(),
          aud.paused !== false ? callMediaPlay(aud) : Promise.resolve()
        ]);
      } else if (vid.paused !== false) {
        await callMediaPlay(vid);
      }
      if (!wantsPlay || isDisposed) {
        vid.pause?.();
        aud?.pause?.();
        isPlaying.value = false;
        return;
      }
      isPlaying.value = videoCatchupActive
        ? !vid.paused || Boolean(aud && !aud.paused)
        : !vid.paused;
    } catch (err: unknown) {
      if (isDash() && videoCatchupActive && isAbortError(err)) {
        isPlaying.value = Boolean(aud && !aud.paused);
        return;
      }
      const isBufferAbort =
        (videoWaiting || audioWaiting || isBuffering.value) &&
        isAbortError(err);
      if (!isBufferAbort) {
        wantsPlay = false;
      }
      isPlaying.value = false;
    }
  }

  function pause(): void {
    clearVideoCatchup();
    wantsPlay = false;
    backgroundVideoSuspended = false;
    isPlaying.value = false;
    options.videoEl.value?.pause?.();
    if (isDash()) {
      resetMediaPlaybackRate(options.audioEl.value);
      options.audioEl.value?.pause?.();
    }
  }

  function togglePlay(): void {
    const vid = options.videoEl.value;
    const aud = isDash() ? options.audioEl.value : null;
    if ((vid && !vid.paused) || (aud && !aud.paused) || isPlaying.value) {
      pause();
    } else {
      void play();
    }
  }

  function setVolume(vol: number): void {
    const clamped = Number.isFinite(vol) ? Math.max(0, Math.min(1, vol)) : 1;
    volume.value = clamped;
    if (clamped > 0) {
      lastUnmutedVolume.value = clamped;
      if (isMuted.value) {
        isMuted.value = false;
      }
    }
    applyMediaVolume();
    persistAudioPrefs(volume.value, isMuted.value);
  }

  function syncFromNativeVolume(): void {
    const vid = options.videoEl.value;
    if (!vid || isDash()) return;
    const clampedVol = Number.isFinite(vid.volume)
      ? Math.max(0, Math.min(1, vid.volume))
      : volume.value;
    volume.value = clampedVol;
    if (clampedVol > 0) {
      lastUnmutedVolume.value = clampedVol;
    }
    isMuted.value = Boolean(vid.muted);
    persistAudioPrefs(volume.value, isMuted.value);
  }

  function toggleMute(): void {
    if (isMuted.value) {
      isMuted.value = false;
      if (volume.value === 0) {
        volume.value = lastUnmutedVolume.value || 0.8;
      }
    } else {
      if (volume.value > 0) {
        lastUnmutedVolume.value = volume.value;
      }
      isMuted.value = true;
    }
    applyMediaVolume();
    persistAudioPrefs(volume.value, isMuted.value);
  }

  function toggleFullscreen(): void {
    if (typeof document === 'undefined') return;
    const target = options.fullscreenEl?.value ?? options.videoEl.value;
    if (!target) return;
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
      isFullscreen.value = false;
    } else {
      target.requestFullscreen?.().catch(() => {});
      isFullscreen.value = true;
    }
  }

  function clearVideoCatchup(): void {
    videoCatchupActive = false;
    videoCatchupHops = 0;
    if (videoCatchupTimer) {
      clearTimeout(videoCatchupTimer);
      videoCatchupTimer = null;
    }
  }

  function finishVideoCatchup(vid: HTMLVideoElement): void {
    clearVideoCatchup();
    videoWaiting = false;
    if (!audioWaiting) {
      isBuffering.value = false;
    }
    if (wantsPlay && !error.value && !isDisposed && vid.paused) {
      void play();
    }
  }

  function escalateVideoCatchupToBuffering(): void {
    if (
      !videoCatchupActive ||
      isDisposed ||
      isDocumentHidden() ||
      !wantsPlay ||
      error.value
    ) {
      clearVideoCatchup();
      return;
    }
    const vid = options.videoEl.value;
    const aud = options.audioEl.value;
    if (!isDash() || !vid || !aud) {
      clearVideoCatchup();
      return;
    }
    // Clear catch-up before pausing audio so onAudioPause treats this as internal buffering
    clearVideoCatchup();
    resetMediaPlaybackRate(aud);
    if (!aud.paused) {
      aud.pause?.();
    }
    videoWaiting = true;
    isBuffering.value = true;
    syncVideoForwardToAudio(vid, aud);
  }

  function startVideoCatchup(): void {
    clearVideoCatchup();
    videoCatchupActive = true;
    videoCatchupTimer = setTimeout(() => {
      videoCatchupTimer = null;
      if (!videoCatchupActive) return;
      const vid = options.videoEl.value;
      const aud = options.audioEl.value;
      if (
        vid &&
        aud &&
        !vid.seeking &&
        !videoWaiting &&
        Math.abs(clampAbsoluteTime(aud.currentTime) - vid.currentTime) <=
          DASH_HARD_RESYNC_THRESHOLD_SEC
      ) {
        finishVideoCatchup(vid);
        return;
      }
      escalateVideoCatchupToBuffering();
    }, DASH_VISIBILITY_CATCHUP_TIMEOUT_MS);
  }

  function resolveVideoCatchup(): void {
    if (!videoCatchupActive) return;
    if (isDocumentHidden()) {
      clearVideoCatchup();
      if (isDash() && (wantsPlay || isPlaying.value)) {
        backgroundVideoSuspended = true;
        resetMediaPlaybackRate(options.audioEl.value);
      }
      return;
    }
    const vid = options.videoEl.value;
    const aud = options.audioEl.value;
    if (!isDash() || !vid || !aud || !wantsPlay || error.value || isDisposed) {
      clearVideoCatchup();
      return;
    }
    if (vid.seeking) return;

    const start = safeStart.value;
    const end = safeEnd.value;
    if (end > start && aud.currentTime >= end) {
      options.onLoop?.();
      resetMediaPlaybackRate(aud);
      currentAbsoluteTime.value = start;
      safeSetCurrentTime(aud, start);
      safeSetCurrentTime(vid, start);
      videoCatchupHops += 1;
      return;
    }

    const target = clampAbsoluteTime(aud.currentTime);
    const absDrift = Math.abs(target - vid.currentTime);
    if (absDrift > DASH_CATCHUP_RESEEK_THRESHOLD_SEC) {
      if (videoCatchupHops < DASH_VISIBILITY_CATCHUP_MAX_HOPS) {
        videoCatchupHops += 1;
        currentAbsoluteTime.value = target;
        safeSetCurrentTime(vid, target);
        return;
      }
      if (absDrift > DASH_HARD_RESYNC_THRESHOLD_SEC) {
        escalateVideoCatchupToBuffering();
        return;
      }
    }

    if (videoWaiting && (vid.readyState ?? 4) < 3) return;
    currentAbsoluteTime.value = target;
    finishVideoCatchup(vid);
  }

  function syncVideoForwardToAudio(
    vid: HTMLVideoElement,
    aud: HTMLAudioElement
  ): void {
    resetMediaPlaybackRate(aud);
    const rawAudioTime = aud.currentTime;
    const start = safeStart.value;
    const end = safeEnd.value;
    if (end > start && rawAudioTime >= end) {
      options.onLoop?.();
      currentAbsoluteTime.value = start;
      safeSetCurrentTime(vid, start);
      safeSetCurrentTime(aud, start);
      return;
    }
    const target = clampAbsoluteTime(rawAudioTime);
    if (Math.abs(target - vid.currentTime) > DASH_SOFT_DRIFT_THRESHOLD_SEC) {
      safeSetCurrentTime(vid, target);
    }
    if (Math.abs(rawAudioTime - target) > INITIAL_SEEK_TOLERANCE_SEC) {
      safeSetCurrentTime(aud, target);
    }
    currentAbsoluteTime.value = target;
  }

  function recoverFromBackgroundVisibility(): void {
    if (!backgroundVideoSuspended || isDocumentHidden()) return;
    backgroundVideoSuspended = false;
    if (!isDash() || !wantsPlay || error.value || isDisposed) return;
    const vid = options.videoEl.value;
    const aud = options.audioEl.value;
    if (!vid || !aud) return;

    const rawAudioTime = aud.currentTime;
    const start = safeStart.value;
    const end = safeEnd.value;
    const needsLoop = end > start && rawAudioTime >= end;
    const target = needsLoop ? start : clampAbsoluteTime(rawAudioTime);
    const needsSeek =
      needsLoop ||
      Math.abs(target - vid.currentTime) > DASH_SOFT_DRIFT_THRESHOLD_SEC;

    if (!aud.paused && (needsSeek || vid.paused)) {
      startVideoCatchup();
    }

    syncVideoForwardToAudio(vid, aud);

    if (vid.paused || aud.paused) {
      void play();
    }
  }

  function onVisibilityChange(): void {
    if (isDocumentHidden()) {
      clearVideoCatchup();
      if (isDash() && (wantsPlay || isPlaying.value)) {
        backgroundVideoSuspended = true;
        resetMediaPlaybackRate(options.audioEl.value);
      }
      return;
    }
    recoverFromBackgroundVisibility();
  }

  function onFullscreenChange(): void {
    if (typeof document === 'undefined') return;
    isFullscreen.value = Boolean(document.fullscreenElement);
  }

  function onVideoLoadedMetadata(): void {
    const vid = options.videoEl.value;
    if (!vid) return;
    applyMediaVolume();
    if (!hasAppliedInitialSeek) {
      hasAppliedInitialSeek = true;
      const start = safeStart.value;
      if (Math.abs(vid.currentTime - start) > INITIAL_SEEK_TOLERANCE_SEC) {
        safeSetCurrentTime(vid, start);
      }
      const aud = options.audioEl.value;
      if (
        isDash() &&
        aud &&
        !aud.seeking &&
        Math.abs(aud.currentTime - start) > INITIAL_SEEK_TOLERANCE_SEC
      ) {
        safeSetCurrentTime(aud, start);
      }
      currentAbsoluteTime.value = start;
    }
    if (toValue(options.autoplay) || wantsPlay) {
      void play();
    }
  }

  function onAudioLoadedMetadata(): void {
    const aud = options.audioEl.value;
    if (!aud) return;
    applyMediaVolume();
    if (isDash() && options.videoEl.value) {
      const target = clampAbsoluteTime(
        options.videoEl.value.currentTime || safeStart.value
      );
      if (
        !aud.seeking &&
        Math.abs(aud.currentTime - target) > INITIAL_SEEK_TOLERANCE_SEC
      ) {
        safeSetCurrentTime(aud, target);
      }
    }
  }

  function onVideoWaiting(): void {
    if (isDash() && isDocumentHidden()) return;
    videoWaiting = true;
    if (isDash() && videoCatchupActive) return;
    isBuffering.value = true;
    if (isDash() && options.audioEl.value) {
      resetMediaPlaybackRate(options.audioEl.value);
      if (!options.audioEl.value.paused) {
        options.audioEl.value.pause?.();
      }
    }
  }

  function onAudioWaiting(): void {
    const wasCatchingUp = videoCatchupActive;
    clearVideoCatchup();
    audioWaiting = true;
    isBuffering.value = true;
    if (isDash()) {
      const vid = options.videoEl.value;
      const aud = options.audioEl.value;
      resetMediaPlaybackRate(aud);
      if (vid && !vid.paused) {
        vid.pause?.();
      }
      if (wasCatchingUp && vid && aud) {
        syncVideoForwardToAudio(vid, aud);
      }
    }
  }

  function tryResumeAfterBuffering(): void {
    if (videoWaiting || (isDash() && audioWaiting)) return;
    isBuffering.value = false;
    if (wantsPlay && !error.value) {
      void play();
    }
  }

  function onVideoCanPlay(): void {
    videoWaiting = false;
    if (videoCatchupActive) {
      resolveVideoCatchup();
      return;
    }
    tryResumeAfterBuffering();
  }

  function onVideoSeeked(): void {
    if (videoCatchupActive) {
      resolveVideoCatchup();
    }
  }

  function onAudioCanPlay(): void {
    audioWaiting = false;
    tryResumeAfterBuffering();
  }

  function onVideoPlaying(): void {
    videoWaiting = false;
    if (backgroundVideoSuspended && !isDocumentHidden()) {
      recoverFromBackgroundVisibility();
      isPlaying.value = true;
      return;
    }
    if (videoCatchupActive) {
      resolveVideoCatchup();
      isPlaying.value = true;
      return;
    }
    if (!isDash() || !audioWaiting) {
      isBuffering.value = false;
    }
    isPlaying.value = true;
  }

  function onVideoPause(): void {
    // Preserve playback state while Chromium suspends hidden video or catches up to live DASH audio
    if (
      isDash() &&
      (isDocumentHidden() || videoCatchupActive) &&
      wantsPlay &&
      options.audioEl.value &&
      !options.audioEl.value.paused
    ) {
      if (isDocumentHidden()) {
        backgroundVideoSuspended = true;
      }
      resetMediaPlaybackRate(options.audioEl.value);
      return;
    }
    // Do not clear isPlaying during peer-buffer synchronization
    if (!isBuffering.value) {
      isPlaying.value = false;
    }
  }

  function syncDashAudioDrift(
    vid: HTMLVideoElement,
    aud: HTMLAudioElement,
    cur: number
  ): void {
    if (
      vid.paused ||
      aud.paused ||
      vid.seeking ||
      aud.seeking ||
      videoWaiting ||
      audioWaiting
    ) {
      return;
    }
    const diff = cur - aud.currentTime;
    const absDrift = Math.abs(diff);
    if (absDrift > DASH_HARD_RESYNC_THRESHOLD_SEC) {
      resetMediaPlaybackRate(aud);
      safeSetCurrentTime(aud, cur);
      return;
    }
    if (absDrift > DASH_SOFT_DRIFT_THRESHOLD_SEC) {
      const targetRate =
        diff > 0 ? DASH_CATCHUP_RATE_FAST : DASH_CATCHUP_RATE_SLOW;
      if (aud.playbackRate !== targetRate) {
        aud.playbackRate = targetRate;
      }
      return;
    }
    if (absDrift <= DASH_DRIFT_SETTLE_THRESHOLD_SEC && aud.playbackRate !== 1) {
      resetMediaPlaybackRate(aud);
    }
  }

  function onVideoTimeUpdate(): void {
    const vid = options.videoEl.value;
    if (!vid) return;
    if (backgroundVideoSuspended && !isDocumentHidden()) {
      recoverFromBackgroundVisibility();
      return;
    }
    if (videoCatchupActive) {
      resolveVideoCatchup();
      return;
    }
    const cur = vid.currentTime;

    if (isDash() && options.audioEl.value) {
      syncDashAudioDrift(vid, options.audioEl.value, cur);
    }

    if (toValue(options.isScrubbing)) return;

    currentAbsoluteTime.value = cur;
    const start = safeStart.value;
    const end = safeEnd.value;
    if (cur < start - 0.25) {
      seekAbsolute(start);
      return;
    }
    if (end > start && cur >= end) {
      options.onLoop?.();
      seekAbsolute(start);
    }
  }

  function loopAudioOnly(aud: HTMLAudioElement, start: number): void {
    options.onLoop?.();
    resetMediaPlaybackRate(aud);
    safeSetCurrentTime(aud, start);
    currentAbsoluteTime.value = start;
  }

  function onAudioTimeUpdate(): void {
    if (
      !isDash() ||
      (!backgroundVideoSuspended && !videoCatchupActive && !isDocumentHidden())
    ) {
      return;
    }
    const vid = options.videoEl.value;
    const aud = options.audioEl.value;
    if (
      !aud ||
      aud.paused ||
      aud.seeking ||
      (!videoCatchupActive && vid && !vid.paused && !isDocumentHidden())
    ) {
      return;
    }
    if (toValue(options.isScrubbing)) return;

    const cur = aud.currentTime;
    const start = safeStart.value;
    const end = safeEnd.value;
    currentAbsoluteTime.value = clampAbsoluteTime(cur);
    if (cur < start - 0.25) {
      resetMediaPlaybackRate(aud);
      safeSetCurrentTime(aud, start);
      if (videoCatchupActive && vid) {
        safeSetCurrentTime(vid, start);
      }
      currentAbsoluteTime.value = start;
      return;
    }
    if (end > start && cur >= end) {
      loopAudioOnly(aud, start);
      if (videoCatchupActive && vid) {
        safeSetCurrentTime(vid, start);
      }
    }
  }

  function onAudioEnded(): void {
    if (
      !isDash() ||
      (!backgroundVideoSuspended && !videoCatchupActive && !isDocumentHidden())
    ) {
      return;
    }
    const aud = options.audioEl.value;
    if (!aud) return;
    const start = safeStart.value;
    loopAudioOnly(aud, start);
    if (videoCatchupActive && options.videoEl.value) {
      safeSetCurrentTime(options.videoEl.value, start);
    }
    if (wantsPlay && !error.value) {
      void play();
    } else {
      isPlaying.value = false;
    }
  }

  function onAudioPause(): void {
    if (options.audioEl.value?.ended) return;
    if (
      isDash() &&
      (videoCatchupActive ||
        ((backgroundVideoSuspended || isDocumentHidden()) &&
          !isBuffering.value &&
          !videoWaiting))
    ) {
      clearVideoCatchup();
      wantsPlay = false;
      isPlaying.value = false;
      backgroundVideoSuspended = false;
      if (options.videoEl.value && !options.videoEl.value.paused) {
        options.videoEl.value.pause?.();
      }
    }
  }

  function onVideoEnded(): void {
    const start = safeStart.value;
    options.onLoop?.();
    seekAbsolute(start);
    if (wantsPlay && !error.value) {
      void play();
    } else {
      isPlaying.value = false;
    }
  }

  function onMediaError(): void {
    wantsPlay = false;
    isPlaying.value = false;
    isBuffering.value = false;
    error.value = 'Stream playback failed. Retry loading the stream.';
  }

  function detachVideoListeners(el: HTMLVideoElement | null): void {
    if (!el || !isVideoListenerAttached) return;
    if (typeof el.removeEventListener === 'function') {
      el.removeEventListener('loadedmetadata', onVideoLoadedMetadata);
      el.removeEventListener('waiting', onVideoWaiting);
      el.removeEventListener('canplay', onVideoCanPlay);
      el.removeEventListener('seeked', onVideoSeeked);
      el.removeEventListener('playing', onVideoPlaying);
      el.removeEventListener('pause', onVideoPause);
      el.removeEventListener('timeupdate', onVideoTimeUpdate);
      el.removeEventListener('ended', onVideoEnded);
      el.removeEventListener('error', onMediaError);
    }
    isVideoListenerAttached = false;
    attachedVideoEl = null;
  }

  function attachVideoListeners(el: HTMLVideoElement | null): void {
    if (attachedVideoEl && attachedVideoEl !== el) {
      detachVideoListeners(attachedVideoEl);
    }
    if (
      !el ||
      isVideoListenerAttached ||
      typeof el.addEventListener !== 'function'
    ) {
      return;
    }
    el.addEventListener('loadedmetadata', onVideoLoadedMetadata);
    el.addEventListener('waiting', onVideoWaiting);
    el.addEventListener('canplay', onVideoCanPlay);
    el.addEventListener('seeked', onVideoSeeked);
    el.addEventListener('playing', onVideoPlaying);
    el.addEventListener('pause', onVideoPause);
    el.addEventListener('timeupdate', onVideoTimeUpdate);
    el.addEventListener('ended', onVideoEnded);
    el.addEventListener('error', onMediaError);
    isVideoListenerAttached = true;
    attachedVideoEl = el;
    applyMediaVolume();
  }

  function detachAudioListeners(el: HTMLAudioElement | null): void {
    if (!el || !isAudioListenerAttached) return;
    if (typeof el.removeEventListener === 'function') {
      el.removeEventListener('loadedmetadata', onAudioLoadedMetadata);
      el.removeEventListener('waiting', onAudioWaiting);
      el.removeEventListener('canplay', onAudioCanPlay);
      el.removeEventListener('pause', onAudioPause);
      el.removeEventListener('timeupdate', onAudioTimeUpdate);
      el.removeEventListener('ended', onAudioEnded);
      el.removeEventListener('error', onMediaError);
    }
    isAudioListenerAttached = false;
    attachedAudioEl = null;
  }

  function attachAudioListeners(el: HTMLAudioElement | null): void {
    if (attachedAudioEl && attachedAudioEl !== el) {
      detachAudioListeners(attachedAudioEl);
    }
    if (
      !el ||
      isAudioListenerAttached ||
      typeof el.addEventListener !== 'function'
    ) {
      return;
    }
    el.addEventListener('loadedmetadata', onAudioLoadedMetadata);
    el.addEventListener('waiting', onAudioWaiting);
    el.addEventListener('canplay', onAudioCanPlay);
    el.addEventListener('pause', onAudioPause);
    el.addEventListener('timeupdate', onAudioTimeUpdate);
    el.addEventListener('ended', onAudioEnded);
    el.addEventListener('error', onMediaError);
    isAudioListenerAttached = true;
    attachedAudioEl = el;
    applyMediaVolume();
  }

  watch(
    options.videoEl,
    el => {
      attachVideoListeners(el);
    },
    { immediate: true }
  );

  watch(
    options.audioEl,
    el => {
      attachAudioListeners(el);
    },
    { immediate: true }
  );

  if (typeof document !== 'undefined') {
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  async function resolveSource(): Promise<void> {
    if (isDisposed) return;
    const seq = ++resolveSeq;
    activeAbortController?.abort();
    activeAbortController = null;

    wantsPlay = false;
    backgroundVideoSuspended = false;
    clearVideoCatchup();
    isPlaying.value = false;
    isBuffering.value = false;
    videoWaiting = false;
    audioWaiting = false;
    hasAppliedInitialSeek = false;
    error.value = null;

    const localUrl = (toValue(options.localVideoUrl) || '').trim();
    if (localUrl) {
      streamInfo.value = null;
      streamMode.value = 'local';
      videoSrc.value = localUrl;
      audioSrc.value = null;
      isLoadingStream.value = false;
      currentAbsoluteTime.value = safeStart.value;
      applyMediaVolume();
      return;
    }

    const vid = (toValue(options.videoId) || '').trim();
    if (!vid) {
      streamInfo.value = null;
      streamMode.value = 'idle';
      videoSrc.value = null;
      audioSrc.value = null;
      isLoadingStream.value = false;
      return;
    }

    const controller = new AbortController();
    activeAbortController = controller;
    isLoadingStream.value = true;

    const fetchFn = options.fetcher ?? defaultStreamFetcher;
    const base = resolveBase();

    try {
      const info = await fetchFn<StreamPreviewInfo>(
        `${base}/api/stream/${encodeURIComponent(vid)}/info`,
        { signal: controller.signal }
      );
      if (seq !== resolveSeq || controller.signal.aborted || isDisposed) {
        return;
      }
      if (!info || !info.video_url) {
        throw new Error('Preview stream unavailable for this video');
      }

      const resolvedVideo = prefixBaseUrl(base, info.video_url);
      const resolvedAudio =
        info.mode === 'dash' && info.audio_url
          ? prefixBaseUrl(base, info.audio_url)
          : null;

      streamInfo.value = info;
      streamMode.value = resolvedAudio ? 'dash' : 'muxed';
      videoSrc.value = resolvedVideo;
      audioSrc.value = resolvedAudio;
      currentAbsoluteTime.value = safeStart.value;
      isLoadingStream.value = false;
      applyMediaVolume();
    } catch (err: unknown) {
      if (
        seq !== resolveSeq ||
        controller.signal.aborted ||
        isDisposed ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        return;
      }
      streamInfo.value = null;
      streamMode.value = 'idle';
      videoSrc.value = null;
      audioSrc.value = null;
      isLoadingStream.value = false;
      error.value =
        err instanceof Error
          ? err.message
          : 'Failed to resolve YouTube stream preview.';
    }
  }

  watch(
    [() => toValue(options.videoId), () => toValue(options.localVideoUrl)],
    () => {
      void resolveSource();
    },
    { immediate: true }
  );

  watch(
    [safeStart, safeEnd],
    () => {
      if (toValue(options.isScrubbing)) return;
      const clamped = clampAbsoluteTime(currentAbsoluteTime.value);
      if (Math.abs(clamped - currentAbsoluteTime.value) > 0.05) {
        seekAbsolute(clamped);
      }
    },
    { flush: 'post' }
  );

  function retryStream(): void {
    void resolveSource();
  }

  function teardown(): void {
    resolveSeq += 1;
    activeAbortController?.abort();
    activeAbortController = null;
    wantsPlay = false;
    backgroundVideoSuspended = false;
    clearVideoCatchup();
    isPlaying.value = false;
    isBuffering.value = false;
    isLoadingStream.value = false;
    videoWaiting = false;
    audioWaiting = false;

    resetMediaPlaybackRate(options.audioEl.value);
    clearMediaElement(options.videoEl.value);
    clearMediaElement(options.audioEl.value);
    videoSrc.value = null;
    audioSrc.value = null;
    streamMode.value = 'idle';
    streamInfo.value = null;
  }

  onScopeDispose(() => {
    isDisposed = true;
    teardown();
    detachVideoListeners(attachedVideoEl);
    detachAudioListeners(attachedAudioEl);
    if (typeof document !== 'undefined') {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
  });

  return {
    streamMode,
    streamInfo,
    videoSrc,
    audioSrc,
    isLoadingStream,
    isBuffering,
    isPlaying,
    currentAbsoluteTime,
    relativeTime,
    hookDuration,
    volume,
    isMuted,
    isFullscreen,
    error,
    play,
    pause,
    togglePlay,
    seekAbsolute,
    seekRelative,
    setVolume,
    toggleMute,
    toggleFullscreen,
    retryStream,
    teardown,
    applyMediaVolume,
    syncFromNativeVolume
  };
}
