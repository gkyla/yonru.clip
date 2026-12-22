<template>
  <div
    data-testid="studio-control-deck"
    class="z-40 bg-[#060608]/90 backdrop-blur-2xl border border-white/10 flex items-center shadow-2xl transition-opacity duration-300 ease-out pointer-events-auto"
    :class="[
      isCanvas
        ? 'absolute bottom-10 left-8 right-8 rounded-[32px] px-8 py-5 gap-6'
        : 'rounded-2xl px-3.5 py-2.5 gap-3 w-full',
      isVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
    ]"
    @focusin="onDeckFocusIn"
    @focusout="onDeckFocusOut"
  >
    <!-- Play / Pause Button -->
    <button
      type="button"
      data-testid="player-play-btn"
      :aria-label="isPlaying ? 'Pause preview' : 'Play preview'"
      :aria-pressed="isPlaying"
      class="text-white hover:text-accent-500 transition-colors shrink-0 flex items-center justify-center rounded-xl active:scale-95 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/80"
      :class="isCanvas ? 'p-2' : 'p-1.5 min-w-[44px] min-h-[44px]'"
      @click.stop="emit('toggle-play')"
    >
      <Icon
        :name="isPlaying ? 'ri:pause-fill' : 'ri:play-fill'"
        :class="isCanvas ? 'text-[44px]' : 'text-xl'"
        aria-hidden="true"
      />
    </button>

    <!-- Scrubber Container -->
    <div
      ref="scrubberTrackRef"
      data-testid="player-scrubber"
      role="slider"
      tabindex="0"
      aria-label="Playback position"
      :aria-valuemin="0"
      :aria-valuemax="Math.max(0, safeDuration)"
      :aria-valuenow="clampedCurrentTime"
      :aria-valuetext="`${formatTimeDisplay(clampedCurrentTime)} of ${formatTimeDisplay(safeDuration)}`"
      class="flex-1 relative flex items-center cursor-pointer group/scrub rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/80"
      :class="isCanvas ? 'h-12' : 'h-8'"
      @mousedown="startScrub"
      @touchstart.passive="startScrubTouch"
      @keydown="onScrubberKeydown"
    >
      <!-- Background Track -->
      <div
        class="w-full bg-white/20 rounded-full overflow-hidden transition-all"
        :class="
          isCanvas ? 'h-3 group-hover/scrub:h-4' : 'h-1.5 group-hover/scrub:h-2'
        "
      >
        <!-- Filled Progress Track (Matte Gold, no glow) -->
        <div
          class="h-full bg-accent-500 rounded-full"
          :style="{ width: `${progressPercent}%` }"
        ></div>
      </div>

      <!-- Scrubber Thumb -->
      <div
        class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 rounded-full bg-white border-2 border-black/40 shadow-md group-hover/scrub:scale-125 transition-transform pointer-events-none"
        :class="isCanvas ? 'w-7 h-7' : 'w-3.5 h-3.5'"
        :style="{ left: `${progressPercent}%` }"
      ></div>
    </div>

    <!-- Time Display (Sans-serif, Tabular Nums, no monospace) -->
    <div
      data-testid="player-time-display"
      class="text-slate-300 font-sans font-medium tabular-nums tracking-normal shrink-0 select-none whitespace-nowrap"
      :class="isCanvas ? 'text-[26px]' : 'text-xs'"
    >
      {{ formatTimeDisplay(clampedCurrentTime) }} /
      {{ formatTimeDisplay(safeDuration) }}
    </div>

    <!-- Volume Control with Vertical Slider Popover -->
    <div
      data-testid="player-volume-control"
      class="relative shrink-0 flex items-center justify-center group/volume"
      @mouseenter="onVolumeMouseEnter"
      @mouseleave="onVolumeMouseLeave"
    >
      <!-- Vertical Volume Slider Popover -->
      <div
        data-testid="player-volume-popover"
        class="absolute bottom-full left-1/2 -translate-x-1/2 bg-[#060608]/95 backdrop-blur-2xl border border-white/10 flex flex-col items-center shadow-2xl select-none z-50 transition-all duration-200"
        :class="[
          isCanvas
            ? 'mb-4 rounded-[24px] py-4 px-3 gap-3 w-16'
            : 'mb-3 rounded-2xl py-3 px-2.5 gap-2 w-11',
          isVolumePopoverOpen
            ? 'opacity-100 translate-y-0 pointer-events-auto'
            : 'opacity-0 translate-y-2 pointer-events-none group-hover/volume:opacity-100 group-hover/volume:translate-y-0 group-hover/volume:pointer-events-auto group-focus-within/volume:opacity-100 group-focus-within/volume:translate-y-0 group-focus-within/volume:pointer-events-auto'
        ]"
      >
        <span
          data-testid="player-volume-percent"
          class="font-sans font-medium tabular-nums text-slate-300"
          :class="isCanvas ? 'text-[20px]' : 'text-[11px]'"
        >
          {{ displayedVolumePercent }}%
        </span>

        <!-- Vertical Track Container -->
        <div
          ref="volumeTrackRef"
          data-testid="player-vertical-volume-bar"
          role="slider"
          tabindex="0"
          aria-label="Volume"
          :aria-valuemin="0"
          :aria-valuemax="100"
          :aria-valuenow="displayedVolumePercent"
          class="relative flex items-center justify-center cursor-pointer group/vtrack py-1 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/80"
          :class="isCanvas ? 'w-8 h-36' : 'w-6 h-24'"
          @mousedown="startVolumeScrub"
          @touchstart.passive="startVolumeScrubTouch"
          @keydown="onVolumeKeydown"
        >
          <div
            class="h-full bg-white/20 rounded-full relative overflow-hidden transition-all flex flex-col justify-end"
            :class="
              isCanvas
                ? 'w-2.5 group-hover/vtrack:w-3.5'
                : 'w-1.5 group-hover/vtrack:w-2'
            "
          >
            <!-- Filled Level Track (Matte Gold) -->
            <div
              class="w-full bg-accent-500 rounded-full transition-all"
              :style="{ height: `${displayedVolumePercent}%` }"
            ></div>
          </div>

          <!-- Volume Thumb Handle -->
          <div
            class="absolute left-1/2 -translate-x-1/2 rounded-full bg-white border-2 border-black/40 shadow-md group-hover/vtrack:scale-125 transition-transform pointer-events-none"
            :class="isCanvas ? 'w-6 h-6' : 'w-3.5 h-3.5'"
            :style="{
              bottom: `calc(${displayedVolumePercent}% - ${isCanvas ? 12 : 7}px)`
            }"
          ></div>
        </div>
      </div>

      <!-- Mute / Unmute Button -->
      <button
        type="button"
        data-testid="player-mute-btn"
        :aria-label="isMuted ? 'Unmute preview' : 'Mute preview'"
        :aria-pressed="isMuted"
        class="text-slate-300 hover:text-white transition-colors rounded-xl active:scale-95 flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/80"
        :class="isCanvas ? 'p-2' : 'p-1.5 min-w-[44px] min-h-[44px]'"
        @click.stop="emit('toggle-mute')"
      >
        <Icon
          :name="volumeIcon"
          :class="isCanvas ? 'text-[36px]' : 'text-lg'"
          aria-hidden="true"
        />
      </button>
    </div>

    <!-- Fullscreen Button -->
    <button
      v-if="showFullscreen"
      type="button"
      data-testid="player-fullscreen-btn"
      :aria-label="isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'"
      :aria-pressed="isFullscreen"
      class="text-slate-300 hover:text-white transition-colors shrink-0 rounded-xl active:scale-95 cursor-pointer flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/80"
      :class="isCanvas ? 'p-2' : 'p-1.5 min-w-[44px] min-h-[44px]'"
      @click.stop="emit('toggle-fullscreen')"
    >
      <Icon
        :name="isFullscreen ? 'ri:fullscreen-exit-line' : 'ri:fullscreen-line'"
        :class="isCanvas ? 'text-[36px]' : 'text-lg'"
        aria-hidden="true"
      />
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';

const props = withDefaults(
  defineProps<{
    isPlaying: boolean;
    currentTime?: number;
    currentTimeSource?: () => number;
    duration: number;
    volume: number;
    isMuted: boolean;
    isFullscreen?: boolean;
    showFullscreen?: boolean;
    isVisible?: boolean;
    density?: 'standard' | 'canvas';
  }>(),
  {
    currentTime: 0,
    currentTimeSource: undefined,
    isFullscreen: false,
    showFullscreen: true,
    isVisible: true,
    density: 'standard'
  }
);

const emit = defineEmits<{
  (
    e:
      | 'toggle-play'
      | 'scrub-start'
      | 'scrub-end'
      | 'toggle-mute'
      | 'toggle-fullscreen'
  ): void;
  (e: 'seek' | 'set-volume', value: number): void;
  (e: 'focus-change', focused: boolean): void;
}>();

const scrubberTrackRef = ref<HTMLElement | null>(null);
const volumeTrackRef = ref<HTMLElement | null>(null);
const isVolumePopoverOpen = ref(false);
const isScrubbing = ref(false);
const isScrubbingVolume = ref(false);

let volumePopoverTimer: ReturnType<typeof setTimeout> | null = null;

const isCanvas = computed(() => props.density === 'canvas');

const safeDuration = computed(() =>
  Number.isFinite(props.duration) && props.duration > 0 ? props.duration : 0
);

const rawCurrentTime = computed(() =>
  props.currentTimeSource ? props.currentTimeSource() : props.currentTime
);

const clampedCurrentTime = computed(() => {
  const current = rawCurrentTime.value;
  if (!Number.isFinite(current) || current < 0) return 0;
  if (safeDuration.value > 0) {
    return Math.min(safeDuration.value, current);
  }
  return current;
});

const progressPercent = computed(() => {
  if (safeDuration.value <= 0) return 0;
  return Math.min(
    100,
    Math.max(0, (clampedCurrentTime.value / safeDuration.value) * 100)
  );
});

const clampedVolume = computed(() =>
  Number.isFinite(props.volume) ? Math.max(0, Math.min(1, props.volume)) : 1
);

const displayedVolumePercent = computed(() =>
  Math.round((props.isMuted ? 0 : clampedVolume.value) * 100)
);

const volumeIcon = computed(() => {
  if (props.isMuted || clampedVolume.value === 0) {
    return 'ri:volume-mute-fill';
  }
  if (clampedVolume.value < 0.5) {
    return 'ri:volume-down-fill';
  }
  return 'ri:volume-up-fill';
});

function formatTimeDisplay(seconds: number): string {
  if (!seconds || isNaN(seconds) || seconds < 0) return '00:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

function onDeckFocusIn() {
  emit('focus-change', true);
}

function onDeckFocusOut(e: FocusEvent) {
  const container = e.currentTarget as HTMLElement | null;
  const next = e.relatedTarget as Node | null;
  if (!container || !next || !container.contains(next)) {
    emit('focus-change', false);
  }
}

function calculateScrubTime(clientX: number): number {
  if (!scrubberTrackRef.value || safeDuration.value <= 0) return 0;
  const rect = scrubberTrackRef.value.getBoundingClientRect();
  if (!rect.width) return 0;
  const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  return pct * safeDuration.value;
}

function startScrub(e: MouseEvent) {
  isScrubbing.value = true;
  emit('scrub-start');
  emit('seek', calculateScrubTime(e.clientX));
  if (typeof window !== 'undefined') {
    window.addEventListener('mousemove', onScrubMove);
    window.addEventListener('mouseup', stopScrub);
  }
}

function onScrubMove(e: MouseEvent) {
  if (!isScrubbing.value) return;
  emit('seek', calculateScrubTime(e.clientX));
}

function stopScrub() {
  if (!isScrubbing.value) return;
  isScrubbing.value = false;
  if (typeof window !== 'undefined') {
    window.removeEventListener('mousemove', onScrubMove);
    window.removeEventListener('mouseup', stopScrub);
  }
  emit('scrub-end');
}

function startScrubTouch(e: TouchEvent) {
  if (!e.touches[0]) return;
  isScrubbing.value = true;
  emit('scrub-start');
  emit('seek', calculateScrubTime(e.touches[0].clientX));
  if (typeof window !== 'undefined') {
    window.addEventListener('touchmove', onScrubTouchMove, { passive: false });
    window.addEventListener('touchend', stopScrubTouch);
  }
}

function onScrubTouchMove(e: TouchEvent) {
  if (!isScrubbing.value || !e.touches[0]) return;
  emit('seek', calculateScrubTime(e.touches[0].clientX));
}

function stopScrubTouch() {
  if (!isScrubbing.value) return;
  isScrubbing.value = false;
  if (typeof window !== 'undefined') {
    window.removeEventListener('touchmove', onScrubTouchMove);
    window.removeEventListener('touchend', stopScrubTouch);
  }
  emit('scrub-end');
}

function onScrubberKeydown(e: KeyboardEvent) {
  if (safeDuration.value <= 0) return;
  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    emit('seek', Math.max(0, clampedCurrentTime.value - 5));
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    emit('seek', Math.min(safeDuration.value, clampedCurrentTime.value + 5));
  } else if (e.key === 'Home') {
    e.preventDefault();
    emit('seek', 0);
  } else if (e.key === 'End') {
    e.preventDefault();
    emit('seek', safeDuration.value);
  }
}

function onVolumeMouseEnter() {
  isVolumePopoverOpen.value = true;
  if (volumePopoverTimer) {
    clearTimeout(volumePopoverTimer);
    volumePopoverTimer = null;
  }
}

function onVolumeMouseLeave() {
  volumePopoverTimer = setTimeout(() => {
    if (!isScrubbingVolume.value) {
      isVolumePopoverOpen.value = false;
    }
  }, 350);
}

function calculateVolumeFromY(clientY: number): number {
  if (!volumeTrackRef.value) return 1;
  const rect = volumeTrackRef.value.getBoundingClientRect();
  if (!rect.height) return 1;
  const pct = (rect.bottom - clientY) / rect.height;
  return Math.max(0, Math.min(1, pct));
}

function startVolumeScrub(e: MouseEvent) {
  isScrubbingVolume.value = true;
  isVolumePopoverOpen.value = true;
  emit('set-volume', calculateVolumeFromY(e.clientY));
  if (typeof window !== 'undefined') {
    window.addEventListener('mousemove', onVolumeScrubMove);
    window.addEventListener('mouseup', stopVolumeScrub);
  }
}

function onVolumeScrubMove(e: MouseEvent) {
  if (!isScrubbingVolume.value) return;
  emit('set-volume', calculateVolumeFromY(e.clientY));
}

function stopVolumeScrub() {
  if (!isScrubbingVolume.value) return;
  isScrubbingVolume.value = false;
  if (typeof window !== 'undefined') {
    window.removeEventListener('mousemove', onVolumeScrubMove);
    window.removeEventListener('mouseup', stopVolumeScrub);
  }
}

function startVolumeScrubTouch(e: TouchEvent) {
  if (!e.touches[0]) return;
  isScrubbingVolume.value = true;
  isVolumePopoverOpen.value = true;
  emit('set-volume', calculateVolumeFromY(e.touches[0].clientY));
  if (typeof window !== 'undefined') {
    window.addEventListener('touchmove', onVolumeScrubTouchMove, {
      passive: false
    });
    window.addEventListener('touchend', stopVolumeScrubTouch);
  }
}

function onVolumeScrubTouchMove(e: TouchEvent) {
  if (!isScrubbingVolume.value || !e.touches[0]) return;
  emit('set-volume', calculateVolumeFromY(e.touches[0].clientY));
}

function stopVolumeScrubTouch() {
  if (!isScrubbingVolume.value) return;
  isScrubbingVolume.value = false;
  if (typeof window !== 'undefined') {
    window.removeEventListener('touchmove', onVolumeScrubTouchMove);
    window.removeEventListener('touchend', stopVolumeScrubTouch);
  }
}

function onVolumeKeydown(e: KeyboardEvent) {
  const base = props.isMuted ? 0 : clampedVolume.value;
  if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
    e.preventDefault();
    emit('set-volume', Math.min(1, parseFloat((base + 0.1).toFixed(2))));
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
    e.preventDefault();
    emit('set-volume', Math.max(0, parseFloat((base - 0.1).toFixed(2))));
  }
}

onUnmounted(() => {
  if (volumePopoverTimer) {
    clearTimeout(volumePopoverTimer);
    volumePopoverTimer = null;
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('mousemove', onScrubMove);
    window.removeEventListener('mouseup', stopScrub);
    window.removeEventListener('touchmove', onScrubTouchMove);
    window.removeEventListener('touchend', stopScrubTouch);
    window.removeEventListener('mousemove', onVolumeScrubMove);
    window.removeEventListener('mouseup', stopVolumeScrub);
    window.removeEventListener('touchmove', onVolumeScrubTouchMove);
    window.removeEventListener('touchend', stopVolumeScrubTouch);
  }
});
</script>
