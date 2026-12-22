// Reactive HTML5 media controller for up-to-1080p DASH / muxed proxy streaming and legacy local preview.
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
import {
  CATALOG_TTLS,
  type WorkspaceCatalogCache,
  buildStreamInfoCacheKey,
  getWorkspaceCatalogCache
} from '../utils/workspaceCatalogCache';

export type StreamPlayerMode = 'idle' | 'local' | 'dash' | 'muxed';

export type StreamInfoFetcher = <T>(
  url: string,
  opts?: Record<string, unknown>
) => Promise<T>;

export interface SeekOptions {
  resume?: boolean;
}

export interface OpenHookOptions {
  localVideoUrl?: string | null;
}

export interface UpdateBoundsOptions {
  clampCurrentTime?: boolean;
}

export interface UseStreamedHookPlayerOptions {
  apiBase?: MaybeRefOrGetter<string>;
  fetcher?: StreamInfoFetcher;
  catalogCache?: WorkspaceCatalogCache;
  videoEl: Ref<HTMLVideoElement | null>;
  audioEl: Ref<HTMLAudioElement | null>;
  fullscreenEl?: Ref<HTMLElement | null>;
  isScrubbing?: MaybeRefOrGetter<boolean>;
  isAdjustingBounds?: MaybeRefOrGetter<boolean>;
  autoplay?: MaybeRefOrGetter<boolean>;
  enablePrefetch?: MaybeRefOrGetter<boolean>;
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
const PENDING_SEEK_TIMEOUT_MS = 2500;
const PREFETCH_SETTLE_DELAY_MS = 1200;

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
 * Coordinates ad-free up-to-1080p DASH (separate <video muted> + <audio>) and muxed/local playback
 * locked strictly inside a hook's [effectiveStart, hookEnd] window.
 */
export function useStreamedHookPlayer(options: UseStreamedHookPlayerOptions) {
  const initialVol = readStoredVolume();
  const initialMuted = readStoredMuted();

  const isOpen = ref(false);
  const activeVideoId = ref<string | null>(null);
  const activeLocalVideoUrl = ref<string | null>(null);
  const hookStartRef = ref(0);
  const hookEndRef = ref(0);
  const catalogCache = options.catalogCache ?? getWorkspaceCatalogCache();

  const streamMode = ref<StreamPlayerMode>('idle');
  const streamInfo = ref<StreamPreviewInfo | null>(null);
  const elementDuration = ref(0);
  const videoSrc = ref<string | null>(null);
  const audioSrc = ref<string | null>(null);
  const isLoadingStream = ref(false);
  const isBuffering = ref(false);
  const isPlaying = ref(false);
  const currentAbsoluteTime = ref(0);
  const volume = ref(initialVol);
  const lastUnmutedVolume = ref(initialVol > 0 ? initialVol : 0.8);
  const isMuted = ref(initialMuted);
  const isFullscreen = ref(false);
  const error = ref<string | null>(null);

  const safeStart: ComputedRef<number> = computed(() =>
    Math.max(0, Number(hookStartRef.value) || 0)
  );
  const safeEnd: ComputedRef<number> = computed(() => {
    const raw = Number(hookEndRef.value);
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

  const isStreamed: ComputedRef<boolean> = computed(
    () => streamMode.value === 'dash' || streamMode.value === 'muxed'
  );
  const mediaDuration: ComputedRef<number> = computed(() => {
    const infoDur = Number(streamInfo.value?.duration);
    if (Number.isFinite(infoDur) && infoDur > 0) return infoDur;
    const elDur = elementDuration.value;
    if (Number.isFinite(elDur) && elDur > 0) return elDur;
    return 0;
  });

  let resolveSeq = 0;
  let activeAbortController: AbortController | null = null;
  let inFlightInfoVideoId: string | null = null;
  let wantsPlay = false;
  let backgroundVideoSuspended = false;
  let videoCatchupActive = false;
  let videoCatchupHops = 0;
  let videoCatchupTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingSeekResume = false;
  let pendingSeekTimer: ReturnType<typeof setTimeout> | null = null;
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

  function seekAbsolute(absSec: number, seekOpts?: SeekOptions): void {
    clearVideoCatchup();
    clearPendingSeekResume();
    if (!isDocumentHidden()) {
      backgroundVideoSuspended = false;
    }
    const clamped = clampAbsoluteTime(absSec);
    currentAbsoluteTime.value = clamped;

    const vid = options.videoEl.value;
    const aud = isDash() ? options.audioEl.value : null;

    if (seekOpts?.resume === false) {
      wantsPlay = false;
      isPlaying.value = false;
      videoWaiting = false;
      audioWaiting = false;
      isBuffering.value = false;
      vid?.pause?.();
      if (aud) {
        resetMediaPlaybackRate(aud);
        aud.pause?.();
      }
    } else if (seekOpts?.resume === true) {
      wantsPlay = true;
      videoWaiting = false;
      audioWaiting = false;
      if (isStreamed.value) {
        // Set flag before pausing active elements so onVideoPause does not flicker isPlaying
        pendingSeekResume = true;
        if (vid && !vid.paused) {
          vid.pause?.();
        }
        if (aud) {
          resetMediaPlaybackRate(aud);
          if (!aud.paused) {
            aud.pause?.();
          }
        }
      }
    }

    safeSetCurrentTime(vid, clamped);
    if (aud) {
      resetMediaPlaybackRate(aud);
      safeSetCurrentTime(aud, clamped);
    }

    if (seekOpts?.resume === true) {
      const needsSeekSettle =
        isStreamed.value && Boolean(vid?.seeking || aud?.seeking);
      if (needsSeekSettle) {
        pendingSeekResume = true;
        isBuffering.value = true;
        pendingSeekTimer = setTimeout(() => {
          pendingSeekTimer = null;
          if (!pendingSeekResume || isDisposed) return;
          pendingSeekResume = false;
          videoWaiting = false;
          audioWaiting = false;
          isBuffering.value = false;
          if (wantsPlay && !error.value) {
            void play();
          }
        }, PENDING_SEEK_TIMEOUT_MS);
      } else {
        clearPendingSeekResume();
        isBuffering.value = false;
        void play();
      }
    }
  }

  function seekRelative(relSec: number, seekOpts?: SeekOptions): void {
    seekAbsolute(safeStart.value + relSec, seekOpts);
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
    clearPendingSeekResume();
    wantsPlay = false;
    backgroundVideoSuspended = false;
    videoWaiting = false;
    audioWaiting = false;
    isBuffering.value = false;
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

  function resetPlaybackState(): void {
    wantsPlay = false;
    backgroundVideoSuspended = false;
    clearVideoCatchup();
    clearPendingSeekResume();
    elementDuration.value = 0;
    isPlaying.value = false;
    isBuffering.value = false;
    videoWaiting = false;
    audioWaiting = false;
  }

  function clearVideoCatchup(): void {
    videoCatchupActive = false;
    videoCatchupHops = 0;
    if (videoCatchupTimer) {
      clearTimeout(videoCatchupTimer);
      videoCatchupTimer = null;
    }
  }

  function clearPendingSeekResume(): void {
    pendingSeekResume = false;
    if (pendingSeekTimer) {
      clearTimeout(pendingSeekTimer);
      pendingSeekTimer = null;
    }
  }

  function maybeFinishCoordinatedSeek(): void {
    if (!pendingSeekResume) return;
    const vid = options.videoEl.value;
    const aud = isDash() ? options.audioEl.value : null;
    if (
      vid?.seeking ||
      videoWaiting ||
      (aud && (aud.seeking || audioWaiting))
    ) {
      return;
    }
    clearPendingSeekResume();
    isBuffering.value = false;
    if (wantsPlay && !error.value && !isDisposed) {
      void play();
    }
  }

  function syncElementDuration(el: HTMLMediaElement | null): void {
    if (!el) return;
    const dur = Number(el.duration);
    if (Number.isFinite(dur) && dur > 0) {
      elementDuration.value = dur;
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
    syncElementDuration(vid);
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

  function onVideoDurationChange(): void {
    syncElementDuration(options.videoEl.value);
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
    const vid = options.videoEl.value;
    const aud = isDash() ? options.audioEl.value : null;
    if (
      videoWaiting ||
      vid?.seeking ||
      (aud && (audioWaiting || aud.seeking))
    ) {
      return;
    }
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
    if (pendingSeekResume) {
      maybeFinishCoordinatedSeek();
      return;
    }
    tryResumeAfterBuffering();
  }

  function finishSeekEvent(track: 'video' | 'audio'): void {
    if (track === 'video') {
      videoWaiting = false;
    } else {
      audioWaiting = false;
    }
    const peer =
      track === 'video'
        ? isDash()
          ? options.audioEl.value
          : null
        : options.videoEl.value;
    const peerWaiting = track === 'video' ? audioWaiting : videoWaiting;
    if (!peer || (!peerWaiting && !peer.seeking)) {
      isBuffering.value = false;
    }
    if (pendingSeekResume) {
      maybeFinishCoordinatedSeek();
      return;
    }
    tryResumeAfterBuffering();
  }

  function onVideoSeeked(): void {
    if (videoCatchupActive) {
      resolveVideoCatchup();
      return;
    }
    finishSeekEvent('video');
  }

  function onAudioCanPlay(): void {
    audioWaiting = false;
    if (pendingSeekResume) {
      maybeFinishCoordinatedSeek();
      return;
    }
    tryResumeAfterBuffering();
  }

  function onAudioSeeked(): void {
    finishSeekEvent('audio');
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
    // Do not clear isPlaying during peer-buffer synchronization or coordinated seek
    if (!isBuffering.value && !pendingSeekResume) {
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
    if (vid.seeking) return;
    const cur = vid.currentTime;

    if (isDash() && options.audioEl.value) {
      syncDashAudioDrift(vid, options.audioEl.value, cur);
    }

    if (toValue(options.isScrubbing)) return;

    currentAbsoluteTime.value = cur;
    if (toValue(options.isAdjustingBounds)) return;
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
    const isAdjustingBounds = Boolean(toValue(options.isAdjustingBounds));

    const cur = aud.currentTime;
    const start = safeStart.value;
    const end = safeEnd.value;
    currentAbsoluteTime.value = isAdjustingBounds
      ? cur
      : clampAbsoluteTime(cur);
    if (isAdjustingBounds) return;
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

  function invalidateStreamInfoCache(vid?: string | null): void {
    const normalized = (vid ?? activeVideoId.value ?? '').trim();
    if (!normalized) return;
    catalogCache.invalidate(buildStreamInfoCacheKey(normalized));
  }

  function invalidateActiveStreamInfo(): void {
    if (!activeLocalVideoUrl.value && activeVideoId.value) {
      invalidateStreamInfoCache(activeVideoId.value);
    }
  }

  function abortActiveInfoRequest(): void {
    const abortedVid = inFlightInfoVideoId;
    inFlightInfoVideoId = null;
    if (activeAbortController) {
      activeAbortController.abort();
      activeAbortController = null;
      if (abortedVid) {
        invalidateStreamInfoCache(abortedVid);
      }
    }
  }

  function applyBounds(start: number, end: number): void {
    const nextStart = Math.max(0, Number(start) || 0);
    const rawEnd = Number(end);
    hookStartRef.value = nextStart;
    hookEndRef.value =
      Number.isFinite(rawEnd) && rawEnd > nextStart ? rawEnd : nextStart;
  }

  function onMediaError(): void {
    clearPendingSeekResume();
    clearVideoCatchup();
    videoWaiting = false;
    audioWaiting = false;
    wantsPlay = false;
    isPlaying.value = false;
    isBuffering.value = false;
    resetMediaPlaybackRate(options.audioEl.value);
    options.videoEl.value?.pause?.();
    options.audioEl.value?.pause?.();
    invalidateActiveStreamInfo();
    error.value = 'Stream playback failed. Retry loading the stream.';
  }

  function detachVideoListeners(el: HTMLVideoElement | null): void {
    if (!el || !isVideoListenerAttached) return;
    if (typeof el.removeEventListener === 'function') {
      el.removeEventListener('loadedmetadata', onVideoLoadedMetadata);
      el.removeEventListener('durationchange', onVideoDurationChange);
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
    el.addEventListener('durationchange', onVideoDurationChange);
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
      el.removeEventListener('seeked', onAudioSeeked);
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
    el.addEventListener('seeked', onAudioSeeked);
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

  let prefetchTimer: ReturnType<typeof setTimeout> | null = null;
  let activePrefetchVideoId: string | null = null;
  let lastPrefetchKey: string | null = null;
  let prefetchAbortController: AbortController | null = null;

  function clearPrefetchTimer(): void {
    if (prefetchTimer !== null) {
      clearTimeout(prefetchTimer);
      prefetchTimer = null;
    }
  }

  function sendPrefetchRequest(vid: string, start: number, end: number): void {
    prefetchAbortController?.abort();
    const controller = new AbortController();
    prefetchAbortController = controller;
    const fetchFn = options.fetcher ?? defaultStreamFetcher;
    const base = resolveBase();
    activePrefetchVideoId = vid;
    lastPrefetchKey = `${vid}:${start}:${end}`;
    void fetchFn(`${base}/api/stream/${encodeURIComponent(vid)}/prefetch`, {
      method: 'POST',
      body: { start, end },
      signal: controller.signal
    })
      .catch(() => {})
      .finally(() => {
        if (prefetchAbortController === controller) {
          prefetchAbortController = null;
        }
      });
  }

  function requestPrefetch(start: number, end: number): void {
    clearPrefetchTimer();
    if (!toValue(options.enablePrefetch) || !isStreamed.value) return;
    const vid = (activeVideoId.value || '').trim();
    if (
      !vid ||
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      end <= start
    ) {
      return;
    }
    const safeS = Math.max(0, start);
    const key = `${vid}:${safeS}:${end}`;
    if (key === lastPrefetchKey) return;
    sendPrefetchRequest(vid, safeS, end);
  }

  function cancelPrefetch(): void {
    clearPrefetchTimer();
    prefetchAbortController?.abort();
    prefetchAbortController = null;
    const vid = activePrefetchVideoId;
    activePrefetchVideoId = null;
    lastPrefetchKey = null;
    if (!vid) return;
    const fetchFn = options.fetcher ?? defaultStreamFetcher;
    const base = resolveBase();
    void fetchFn(`${base}/api/stream/${encodeURIComponent(vid)}/prefetch`, {
      method: 'DELETE'
    }).catch(() => {});
  }

  function scheduleSettledPrefetch(): void {
    clearPrefetchTimer();
    if (
      !toValue(options.enablePrefetch) ||
      !isStreamed.value ||
      !isPlaying.value ||
      toValue(options.isAdjustingBounds)
    ) {
      return;
    }
    const vid = (activeVideoId.value || '').trim();
    if (!vid || safeEnd.value <= safeStart.value) return;
    const start = safeStart.value;
    const end = safeEnd.value;
    if (`${vid}:${start}:${end}` === lastPrefetchKey) return;
    prefetchTimer = setTimeout(() => {
      prefetchTimer = null;
      if (
        isDisposed ||
        !isStreamed.value ||
        !isPlaying.value ||
        toValue(options.isAdjustingBounds)
      ) {
        return;
      }
      requestPrefetch(start, end);
    }, PREFETCH_SETTLE_DELAY_MS);
  }

  function applyResolvedStreamInfo(
    info: StreamPreviewInfo,
    base: string,
    prevVideoSrc: string | null,
    prevAudioSrc: string | null
  ): void {
    const resolvedVideo = prefixBaseUrl(base, info.video_url);
    const resolvedAudio =
      info.mode === 'dash' && info.audio_url
        ? prefixBaseUrl(base, info.audio_url)
        : null;

    streamInfo.value = info;
    streamMode.value = resolvedAudio ? 'dash' : 'muxed';
    videoSrc.value = resolvedVideo;
    audioSrc.value = resolvedAudio;
    if (
      resolvedVideo &&
      prevVideoSrc === resolvedVideo &&
      options.videoEl.value
    ) {
      options.videoEl.value.src = resolvedVideo;
      options.videoEl.value.load?.();
    }
    if (
      resolvedAudio &&
      prevAudioSrc === resolvedAudio &&
      options.audioEl.value
    ) {
      options.audioEl.value.src = resolvedAudio;
      options.audioEl.value.load?.();
    }
    currentAbsoluteTime.value = safeStart.value;
    isLoadingStream.value = false;
    applyMediaVolume();
  }

  async function resolveSource(resolveOpts?: {
    forceRefresh?: boolean;
  }): Promise<void> {
    if (isDisposed || !isOpen.value) return;
    const forceRefresh = resolveOpts?.forceRefresh === true;
    const seq = ++resolveSeq;
    abortActiveInfoRequest();
    cancelPrefetch();

    const prevVideoSrc = videoSrc.value;
    const prevAudioSrc = audioSrc.value;
    resetPlaybackState();
    resetMediaPlaybackRate(options.audioEl.value);
    clearMediaElement(options.videoEl.value);
    clearMediaElement(options.audioEl.value);
    videoSrc.value = null;
    audioSrc.value = null;
    hasAppliedInitialSeek = false;
    error.value = null;

    const localUrl = (activeLocalVideoUrl.value || '').trim();
    if (localUrl) {
      streamInfo.value = null;
      streamMode.value = 'local';
      videoSrc.value = localUrl;
      audioSrc.value = null;
      if (prevVideoSrc === localUrl && options.videoEl.value) {
        options.videoEl.value.src = localUrl;
        options.videoEl.value.load?.();
      }
      isLoadingStream.value = false;
      currentAbsoluteTime.value = safeStart.value;
      applyMediaVolume();
      return;
    }

    const vid = (activeVideoId.value || '').trim();
    if (!vid) {
      streamInfo.value = null;
      streamMode.value = 'idle';
      videoSrc.value = null;
      audioSrc.value = null;
      isLoadingStream.value = false;
      return;
    }

    const cacheKey = buildStreamInfoCacheKey(vid);
    const base = resolveBase();

    if (!forceRefresh) {
      const cached = catalogCache.peek<StreamPreviewInfo>(
        cacheKey,
        CATALOG_TTLS.streamInfo
      );
      if (cached?.video_url) {
        applyResolvedStreamInfo(cached, base, prevVideoSrc, prevAudioSrc);
        return;
      }
    }

    const controller = new AbortController();
    activeAbortController = controller;
    inFlightInfoVideoId = vid;
    isLoadingStream.value = true;

    const fetchFn = options.fetcher ?? defaultStreamFetcher;

    try {
      const result = await catalogCache.loadWithMeta<StreamPreviewInfo>(
        cacheKey,
        async () => {
          const info = await fetchFn<StreamPreviewInfo>(
            `${base}/api/stream/${encodeURIComponent(vid)}/info`,
            { signal: controller.signal }
          );
          if (!info || !info.video_url) {
            throw new Error('Preview stream unavailable for this video');
          }
          return info;
        },
        {
          ttlMs: CATALOG_TTLS.streamInfo,
          force: forceRefresh
        }
      );
      if (seq !== resolveSeq || controller.signal.aborted || isDisposed) {
        return;
      }
      if (
        result.stale &&
        !catalogCache.hasFresh(cacheKey, CATALOG_TTLS.streamInfo)
      ) {
        isLoadingStream.value = false;
        return;
      }
      applyResolvedStreamInfo(result.value, base, prevVideoSrc, prevAudioSrc);
    } catch (err: unknown) {
      if (
        seq !== resolveSeq ||
        controller.signal.aborted ||
        isDisposed ||
        isAbortError(err)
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
    } finally {
      if (activeAbortController === controller) {
        activeAbortController = null;
        inFlightInfoVideoId = null;
      }
    }
  }

  async function openHook(
    videoId: string | null | undefined,
    start: number,
    end: number,
    openOpts?: OpenHookOptions
  ): Promise<void> {
    if (isDisposed) return;
    const normalizedVid = (videoId ?? '').trim() || null;
    const normalizedLocalUrl = (openOpts?.localVideoUrl ?? '').trim() || null;
    if (!normalizedLocalUrl && !normalizedVid) {
      close();
      return;
    }

    const sameLocalSource =
      isOpen.value &&
      Boolean(normalizedLocalUrl) &&
      activeLocalVideoUrl.value === normalizedLocalUrl &&
      streamMode.value === 'local' &&
      videoSrc.value === normalizedLocalUrl &&
      !error.value;
    const isSameStreamedVideo =
      isOpen.value &&
      !normalizedLocalUrl &&
      !activeLocalVideoUrl.value &&
      Boolean(normalizedVid) &&
      activeVideoId.value === normalizedVid;
    const sameStreamedSourceReady =
      isSameStreamedVideo &&
      isStreamed.value &&
      Boolean(videoSrc.value) &&
      !error.value;
    const sameStreamedSourceLoading =
      isSameStreamedVideo &&
      isLoadingStream.value &&
      activeAbortController !== null;

    applyBounds(start, end);

    if (sameStreamedSourceLoading) {
      cancelPrefetch();
      currentAbsoluteTime.value = safeStart.value;
      return;
    }

    if (sameLocalSource || sameStreamedSourceReady) {
      cancelPrefetch();
      const shouldResume = Boolean(
        toValue(options.autoplay) || wantsPlay || isPlaying.value
      );
      if (hasAppliedInitialSeek) {
        seekAbsolute(safeStart.value, { resume: shouldResume });
        if (isStreamed.value && isPlaying.value) {
          scheduleSettledPrefetch();
        }
      } else {
        seekAbsolute(safeStart.value);
        if (shouldResume) {
          wantsPlay = true;
        }
      }
      return;
    }

    isOpen.value = true;
    activeVideoId.value = normalizedVid;
    activeLocalVideoUrl.value = normalizedLocalUrl;
    await resolveSource();
  }

  function updateBounds(
    start: number,
    end: number,
    updateOpts?: UpdateBoundsOptions
  ): void {
    applyBounds(start, end);
    if (
      updateOpts?.clampCurrentTime === false ||
      !isOpen.value ||
      toValue(options.isScrubbing) ||
      toValue(options.isAdjustingBounds)
    ) {
      return;
    }
    const clamped = clampAbsoluteTime(currentAbsoluteTime.value);
    if (Math.abs(clamped - currentAbsoluteTime.value) > 0.05) {
      seekAbsolute(clamped);
    }
  }

  watch([isPlaying, isStreamed], ([playing, streamed]) => {
    if (!streamed) {
      cancelPrefetch();
    } else if (playing) {
      scheduleSettledPrefetch();
    } else {
      clearPrefetchTimer();
    }
  });

  function retryStream(): void {
    if (!isOpen.value) return;
    invalidateActiveStreamInfo();
    void resolveSource({ forceRefresh: true });
  }

  function close(): void {
    if (
      !isOpen.value &&
      streamMode.value === 'idle' &&
      !activeAbortController &&
      !videoSrc.value &&
      !audioSrc.value &&
      !isLoadingStream.value &&
      !error.value &&
      !activePrefetchVideoId
    ) {
      return;
    }
    isOpen.value = false;
    activeVideoId.value = null;
    activeLocalVideoUrl.value = null;
    resolveSeq += 1;
    abortActiveInfoRequest();
    cancelPrefetch();
    resetPlaybackState();
    isLoadingStream.value = false;

    resetMediaPlaybackRate(options.audioEl.value);
    clearMediaElement(options.videoEl.value);
    clearMediaElement(options.audioEl.value);
    videoSrc.value = null;
    audioSrc.value = null;
    streamMode.value = 'idle';
    streamInfo.value = null;
    error.value = null;
    hasAppliedInitialSeek = false;
  }

  onScopeDispose(() => {
    isDisposed = true;
    close();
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
    isStreamed,
    mediaDuration,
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
    openHook,
    updateBounds,
    close,
    play,
    pause,
    togglePlay,
    seekAbsolute,
    seekRelative,
    setVolume,
    toggleMute,
    toggleFullscreen,
    retryStream,
    requestPrefetch,
    cancelPrefetch,
    applyMediaVolume,
    syncFromNativeVolume
  };
}
