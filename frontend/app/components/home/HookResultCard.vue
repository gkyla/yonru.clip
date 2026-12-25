<template>
  <div
    ref="cardRef"
    data-testid="hook-result-card"
    class="bg-surface-panel border border-surface-border rounded-2xl cursor-pointer group transition-all hover:bg-surface-card relative shadow-xl flex flex-col overflow-visible hover:z-30"
    :class="
      activeTab === 'saved'
        ? 'hover:border-amber-400/50'
        : 'hover:border-accent-500/50'
    "
    @click="emit('select', hook)"
    @mouseenter="onPointerEnter"
    @mouseleave="onPointerLeave"
  >
    <div
      class="absolute inset-0 bg-gradient-to-br opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none rounded-2xl z-0"
      :class="
        activeTab === 'saved'
          ? 'from-amber-400/0 to-amber-400/5'
          : 'from-accent-500/0 to-accent-500/5'
      "
    ></div>

    <!-- Video Preview Area -->
    <div
      class="w-full aspect-video bg-black relative rounded-t-2xl shrink-0 border-b border-surface-border z-10"
    >
      <div
        class="absolute inset-0 overflow-hidden rounded-t-2xl"
        style="
          backface-visibility: hidden;
          transform: translate3d(0, 0, 0);
          -webkit-backface-visibility: hidden;
          -webkit-transform: translate3d(0, 0, 0);
        "
      >
        <Icon
          name="ri:film-line"
          class="absolute inset-0 m-auto text-slate-700 text-3xl opacity-50 group-hover:opacity-20 transition-opacity"
        />
        <img
          v-if="resolvedThumbnailSrc && (usingClipThumbnail || !thumbnailError)"
          :src="resolvedThumbnailSrc"
          loading="lazy"
          decoding="async"
          class="absolute inset-0 w-full h-full object-cover z-10 select-none pointer-events-none transition-transform duration-500 group-hover:scale-105"
          alt="Hook thumbnail"
          @error="onThumbnailError"
        />
        <video
          v-else-if="shouldMountFallbackVideo && segmentVideoSrc"
          data-testid="hook-card-fallback-video"
          :src="segmentVideoSrc"
          muted
          playsinline
          preload="metadata"
          class="absolute inset-0 w-full h-full object-cover z-10 focus:outline-none select-none pointer-events-none transition-transform duration-500 group-hover:scale-105"
          style="
            backface-visibility: hidden;
            transform: translate3d(0, 0, 0);
            -webkit-backface-visibility: hidden;
            -webkit-transform: translate3d(0, 0, 0);
          "
          @error="fallbackVideoError = true"
        ></video>

        <!-- Hover-Intent Video Preview (Mounted only after 150ms hover) -->
        <video
          v-if="isHoverPreviewMounted && segmentVideoSrc"
          ref="hoverVideoRef"
          data-testid="hook-card-hover-video"
          :src="segmentVideoSrc"
          muted
          playsinline
          preload="auto"
          class="absolute inset-0 w-full h-full object-cover z-10 focus:outline-none select-none pointer-events-none transition-opacity duration-200 group-hover:scale-105"
          :class="isHoverVideoReady ? 'opacity-100' : 'opacity-0'"
          style="
            backface-visibility: hidden;
            transform: translate3d(0, 0, 0);
            -webkit-backface-visibility: hidden;
            -webkit-transform: translate3d(0, 0, 0);
          "
          @canplay="onCanPlay"
          @timeupdate="onTimeUpdate"
          @error="clearHoverPreview"
        ></video>

        <!-- Play Icon Overlay on Hover -->
        <div
          class="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-all duration-300 z-20 pointer-events-none"
        >
          <div
            class="w-12 h-12 rounded-full bg-black/60 backdrop-blur-md border border-white/20 flex items-center justify-center shadow-2xl scale-90 group-hover:scale-100 transition-transform"
            :class="
              activeTab === 'saved' ? 'text-amber-400' : 'text-accent-500'
            "
          >
            <Icon
              name="ri:play-circle-fill"
              class="text-3xl"
              :class="
                activeTab === 'saved' ? 'text-amber-400' : 'text-accent-500'
              "
            />
          </div>
        </div>
      </div>

      <!-- Top-Left Media Badge (Unified Hook Score Pill) -->
      <div
        class="absolute top-2.5 left-2.5 z-40 flex items-center gap-1.5 pointer-events-auto"
      >
        <div
          class="flex items-center bg-black border border-white/10 rounded-lg p-0.5 shadow-lg select-none"
        >
          <span
            class="px-2 py-0.5 text-[9px] font-mono font-black tracking-widest"
            :class="
              activeTab === 'saved' ? 'text-amber-400' : 'text-accent-500'
            "
          >
            {{
              (activeTab === 'saved' ? 'SAVED ' : 'HOOK ') +
              String(index + 1).padStart(2, '0')
            }}
          </span>

          <!-- Virality Score Sub-Pill -->
          <div
            v-if="hook.virality_score !== undefined"
            class="relative group/viral flex items-center"
          >
            <div
              class="px-1.5 py-0.5 rounded text-[9px] font-black tracking-wider flex items-center gap-1 cursor-help transition-all"
              :class="{
                'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 shadow-[0_0_8px_rgba(16,185,129,0.2)]':
                  hook.virality_score >= 90,
                'bg-cyan-500/20 text-cyan-400 border border-cyan-500/40 shadow-[0_0_8px_rgba(6,182,212,0.2)]':
                  hook.virality_score >= 75 && hook.virality_score < 90,
                'bg-slate-700/50 text-slate-300 border border-slate-600/40':
                  hook.virality_score < 75
              }"
            >
              <Icon
                :name="
                  hook.virality_score >= 90
                    ? 'ri:fire-fill'
                    : hook.virality_score >= 75
                      ? 'ri:flashlight-fill'
                      : 'ri:bar-chart-2-fill'
                "
                class="text-[10px]"
              />
              <span>{{ hook.virality_score }}</span>
            </div>

            <!-- Virality Explanation Tooltip -->
            <div
              v-if="hook.virality_reason"
              class="absolute top-full left-0 mt-2 w-72 bg-[#171a21] border border-surface-border text-[11px] text-slate-200 p-3.5 rounded-xl shadow-[0_10px_40px_rgba(0,0,0,0.8)] opacity-0 pointer-events-none group-hover/viral:opacity-100 group-hover/viral:pointer-events-auto transition-all duration-200 -translate-y-1 group-hover/viral:translate-y-0 z-50 font-medium normal-case tracking-normal text-left"
            >
              <div
                class="absolute bottom-full left-4 -mb-[1px] border-4 border-transparent border-b-[#171a21]"
              ></div>
              <div
                class="text-[10px] font-bold text-accent-500 uppercase tracking-widest mb-1 flex items-center gap-1"
              >
                <Icon name="ri:sparkling-fill" class="text-xs" />
                Virality Breakdown ({{ hook.virality_score }}/100)
              </div>
              <div class="text-slate-300 leading-snug">
                {{ hook.virality_reason }}
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Top-Right Media Badge (Ready Indicator & Bookmark Action) -->
      <div
        class="absolute top-2.5 right-2.5 z-40 flex items-center gap-2 pointer-events-auto"
      >
        <!-- Ambient Ready Indicator -->
        <div v-if="isRendered" class="relative group/tooltip flex items-center">
          <div
            class="px-2 py-1 bg-black border border-emerald-500/30 rounded-lg text-emerald-400 text-[9px] font-black uppercase tracking-wider flex items-center gap-1.5 cursor-help shadow-lg"
          >
            <span
              class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"
            ></span>
            <span>Ready</span>
          </div>
          <div
            class="absolute top-full right-0 mt-2 w-56 bg-slate-900 border border-emerald-500/30 text-[10px] text-slate-200 p-2.5 rounded-xl shadow-[0_10px_40px_rgba(0,0,0,0.8)] opacity-0 pointer-events-none group-hover/tooltip:opacity-100 group-hover/tooltip:pointer-events-auto transition-all -translate-y-1 group-hover/tooltip:translate-y-0 z-50 font-medium normal-case tracking-normal text-center"
          >
            <div
              class="absolute bottom-full right-4 -mb-[1px] border-4 border-transparent border-b-slate-900"
            ></div>
            This clip has already been cut and transcribed, ready for editing!
          </div>
        </div>

        <!-- Bookmark Toggle Button -->
        <button
          aria-label="Bookmark Hook"
          class="w-7 h-7 rounded-lg bg-black border border-white/10 hover:border-amber-400/40 flex items-center justify-center transition-all hover:scale-105 active:scale-95 shadow-lg cursor-pointer"
          :class="
            isSaved
              ? 'text-amber-400 border-amber-400/30'
              : 'text-slate-400 hover:text-amber-300'
          "
          @click.stop="emit('toggle-bookmark', hook)"
        >
          <Icon
            :name="isSaved ? 'ri:bookmark-fill' : 'ri:bookmark-line'"
            class="text-sm"
          />
        </button>
      </div>

      <!-- Bottom-Right Duration Badge -->
      <div
        class="absolute bottom-2.5 right-2.5 bg-black px-2 py-0.5 rounded-md text-[10px] text-white font-mono font-bold tracking-widest backdrop-blur-md z-20 border border-white/10 shadow-lg"
      >
        {{ durationLabel }}
      </div>
    </div>

    <!-- Streamlined Editorial Card Body -->
    <div class="p-4 flex-1 flex flex-col relative z-10">
      <h4
        class="text-white font-bold mb-2 text-base leading-snug transition-colors line-clamp-2 min-h-[2.75rem] cursor-text select-text"
        :class="
          activeTab === 'saved'
            ? 'group-hover:text-amber-400'
            : 'group-hover:text-accent-500'
        "
      >
        {{ hook.theme || 'Untitled Hook' }}
      </h4>

      <div
        v-if="signalBadges.length > 0"
        data-testid="hook-signal-badges"
        class="flex flex-wrap items-center gap-1.5 mb-2"
      >
        <span
          v-for="badge in signalBadges"
          :key="badge.id"
          class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap shrink-0"
          :class="badge.toneClass"
        >
          <Icon
            :name="badge.icon"
            class="text-[11px] shrink-0"
            aria-hidden="true"
          />
          <span>{{ badge.label }}</span>
        </span>
      </div>

      <div class="py-0.5 my-1 transition-colors flex-1">
        <p
          v-if="!hookSummary.isCaptionlessFallback"
          class="text-slate-400 text-xs line-clamp-2 italic leading-relaxed cursor-text select-text"
        >
          "{{ hookSummary.text }}"
        </p>
        <p
          v-else
          data-testid="hook-captionless-summary"
          class="text-slate-300 text-xs line-clamp-2 leading-relaxed cursor-text select-text"
        >
          {{ hookSummary.text }}
        </p>
      </div>

      <div
        class="mt-3 pt-3 border-t border-surface-border/40 flex items-center justify-between text-[11px]"
      >
        <span
          class="text-slate-400 font-mono font-semibold text-[11px] flex items-center gap-1.5"
        >
          <Icon name="ri:time-line" class="text-xs text-slate-500" />
          {{ formattedStart }}
          <span class="text-slate-600">→</span>
          {{ formattedEnd }}
        </span>

        <div
          class="text-[10px] font-black uppercase tracking-widest transition-colors flex items-center gap-1"
          :class="
            activeTab === 'saved'
              ? 'text-slate-400 group-hover:text-amber-400'
              : 'text-slate-400 group-hover:text-accent-500'
          "
        >
          <span>Preview Segment</span>
          <Icon
            name="ri:arrow-right-line"
            class="text-xs group-hover:translate-x-0.5 transition-transform"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Hook } from '../../types/clipper';
import { resolveSourceThumbnailUrl } from '../../utils/pipelineStatus';
import {
  resolveDiscoverySignalBadges,
  resolveHookSummaryText
} from '../../utils/discoverySignals';
import { useViewportVisibility } from '../../composables/useViewportVisibility';
import { useHoverVideoPreview } from '../../composables/useHoverVideoPreview';

const props = defineProps<{
  hook: Hook;
  index: number;
  activeTab: 'generated' | 'saved';
  apiBase: string;
  previewVideoUrl: string | null;
  matchedClipThumbnailUrl?: string | null;
  effectiveStart: number;
  durationLabel: string;
  formattedStart: string;
  formattedEnd: string;
  isRendered: boolean;
  isSaved: boolean;
  previewDisabled: boolean;
}>();

const emit = defineEmits<{
  select: [hook: Hook];
  'toggle-bookmark': [hook: Hook];
}>();

const cardRef = ref<HTMLElement | null>(null);
const thumbnailError = ref(false);
const clipThumbnailError = ref(false);
const fallbackVideoError = ref(false);

const signalBadges = computed(() =>
  resolveDiscoverySignalBadges(props.hook.signal_badges)
);

const hookSummary = computed(() => resolveHookSummaryText(props.hook));

const resolvedClipThumbnailSrc = computed(() =>
  resolveSourceThumbnailUrl(props.matchedClipThumbnailUrl, props.apiBase)
);

const resolvedHookThumbnailSrc = computed(() =>
  resolveSourceThumbnailUrl(props.hook.thumbnail_url, props.apiBase)
);

const usingClipThumbnail = computed(
  () => Boolean(resolvedClipThumbnailSrc.value) && !clipThumbnailError.value
);

const resolvedThumbnailSrc = computed(() =>
  usingClipThumbnail.value
    ? resolvedClipThumbnailSrc.value
    : resolvedHookThumbnailSrc.value
);

function onThumbnailError() {
  if (usingClipThumbnail.value) {
    clipThumbnailError.value = true;
    return;
  }
  thumbnailError.value = true;
}

const segmentVideoSrc = computed(() =>
  props.previewVideoUrl
    ? `${props.previewVideoUrl}#t=${props.effectiveStart}`
    : null
);

const needsFallbackVideo = computed(
  () =>
    (!resolvedThumbnailSrc.value ||
      (!usingClipThumbnail.value && thumbnailError.value)) &&
    Boolean(segmentVideoSrc.value) &&
    !fallbackVideoError.value
);

const { isVisible: isFallbackVisible } = useViewportVisibility(cardRef, {
  rootMargin: '200px 0px',
  enabled: needsFallbackVideo
});

const shouldMountFallbackVideo = computed(
  () => needsFallbackVideo.value && isFallbackVisible.value
);

const {
  hoverVideoRef,
  isHoverPreviewMounted,
  isHoverVideoReady,
  onPointerEnter,
  onPointerLeave,
  onCanPlay,
  onTimeUpdate,
  clear: clearHoverPreview
} = useHoverVideoPreview({
  videoSrc: segmentVideoSrc,
  disabled: () => props.previewDisabled,
  delayMs: 150,
  segmentStart: () => props.effectiveStart,
  segmentEnd: () => Number(props.hook.end)
});

watch(
  () => props.matchedClipThumbnailUrl,
  () => {
    clipThumbnailError.value = false;
  }
);

watch(
  () => props.hook.thumbnail_url,
  () => {
    thumbnailError.value = false;
  }
);

watch(segmentVideoSrc, () => {
  fallbackVideoError.value = false;
});
</script>
