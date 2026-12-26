<template>
  <!-- Floating Subtitle Panel (Floating Card Overlay over Hooks Panel) -->
  <Transition
    enter-active-class="transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] transform"
    enter-from-class="translate-x-full opacity-0"
    enter-to-class="translate-x-0 opacity-100"
    leave-active-class="transition-all duration-200 ease-[cubic-bezier(0.4,0,1,1)] transform"
    leave-from-class="translate-x-0 opacity-100"
    leave-to-class="translate-x-full opacity-0"
  >
    <div
      v-if="isPanelOpen && state?.activeHook?.value"
      class="absolute right-0 top-0 bottom-0 w-[500px] z-40 bg-[#0e0e12]/95 backdrop-blur-2xl border border-b-0 border-r-0 border-t-0 border-white/15 shadow-[0_20px_60px_rgba(0,0,0,0.8)] flex flex-col overflow-hidden rounded-3xl p-0 text-white"
    >
      <Transition name="panel-tab-fade" mode="out-in">
        <!-- Edit Subtitles Tab -->
        <div
          v-if="editorTab === 'edit'"
          key="edit"
          class="flex flex-col h-full overflow-hidden p-0"
        >
          <!-- Subtitle Header Bar -->
          <div
            class="px-3 pt-3 pb-0 flex items-center justify-between gap-2 shrink-0"
          >
            <div class="flex items-center gap-2">
              <button
                class="h-8 px-2.5 rounded-xl border text-[9px] font-black uppercase tracking-wider transition-all flex items-center gap-1.5 shrink-0"
                :class="
                  isAutoScrollEnabled
                    ? 'bg-accent-500/10 text-accent-500 border-accent-500/30 shadow-[0_0_10px_rgba(255,215,0,0.1)]'
                    : 'bg-white/5 text-slate-400 border-white/10 hover:text-white'
                "
                :title="
                  isAutoScrollEnabled
                    ? 'Auto-Scroll Active'
                    : 'Auto-Scroll Paused'
                "
                @click="isAutoScrollEnabled = !isAutoScrollEnabled"
              >
                <Icon
                  :name="
                    isAutoScrollEnabled
                      ? 'ri:flashlight-fill'
                      : 'ri:flashlight-line'
                  "
                  class="text-xs"
                />
                <span
                  >Auto-Scroll {{ isAutoScrollEnabled ? 'ON' : 'OFF' }}</span
                >
              </button>

              <!-- Subtitle Visibility Toggle Switch -->
              <div
                class="flex items-center gap-1.5 h-8 px-2.5 rounded-xl border transition-all shrink-0 select-none"
                :class="
                  state.subtitlesEnabled?.value
                    ? 'bg-accent-500/10 border-accent-500/30'
                    : 'bg-white/5 border-white/10'
                "
              >
                <button
                  class="w-7 h-3.5 rounded-full transition-all relative shrink-0"
                  :class="
                    state.subtitlesEnabled?.value
                      ? 'bg-accent-500'
                      : 'bg-white/20'
                  "
                  :title="
                    state.subtitlesEnabled?.value
                      ? 'Disable Subtitles'
                      : 'Enable Subtitles'
                  "
                  @click="
                    state.toggleSubtitles
                      ? state.toggleSubtitles()
                      : (state.subtitlesEnabled.value =
                          !state.subtitlesEnabled.value)
                  "
                >
                  <div
                    class="absolute top-0.5 left-0.5 w-2.5 h-2.5 rounded-full bg-white transition-transform duration-200 shadow-sm"
                    :class="
                      state.subtitlesEnabled?.value
                        ? 'translate-x-3.5'
                        : 'translate-x-0'
                    "
                  ></div>
                </button>
                <span
                  class="text-[9px] font-black uppercase tracking-wider"
                  :class="
                    state.subtitlesEnabled?.value
                      ? 'text-accent-400'
                      : 'text-slate-400'
                  "
                >
                  {{ state.subtitlesEnabled?.value ? 'ON' : 'OFF' }}
                </span>
              </div>

              <div
                class="h-8 px-2.5 rounded-xl border border-white/10 bg-black/40 text-slate-400 text-[9px] font-bold uppercase tracking-wider flex items-center gap-1.5 shrink-0"
              >
                <Icon name="ri:chat-3-line" class="text-xs text-sky-400" />
                <span>{{ visibleSegments.length }} Segments</span>
              </div>
            </div>

            <div class="flex items-center gap-2">
              <!-- Live Auto-Save Status Badge -->
              <div
                class="h-8 px-2.5 rounded-xl border text-[9px] font-black uppercase tracking-wider transition-all flex items-center gap-1.5 shrink-0 select-none"
                :class="
                  isAutoSaving
                    ? 'bg-amber-500/10 text-amber-400 border-amber-500/30 animate-pulse'
                    : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30'
                "
              >
                <Icon
                  :name="
                    isAutoSaving
                      ? 'ri:loader-4-line'
                      : 'ri:checkbox-circle-line'
                  "
                  class="text-xs"
                  :class="{ 'animate-spin': isAutoSaving }"
                />
                <span>{{ isAutoSaving ? 'Saving...' : 'Saved' }}</span>
              </div>

              <!-- Close Button (X) -->
              <button
                class="w-8 h-8 flex items-center justify-center rounded-xl border border-white/10 text-slate-400 hover:text-white hover:bg-white/10 transition-colors shrink-0"
                title="Close Panel"
                @click="$emit('close')"
              >
                <Icon name="ri:close-line" class="text-base" />
              </button>
            </div>
          </div>

          <!-- Subtitle Disabled Notification Banner -->
          <div
            v-if="!state.subtitlesEnabled?.value"
            class="mx-3 mt-3 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-300 text-[10px] flex items-center justify-between gap-2 shrink-0 animate-fadeIn"
          >
            <div class="flex items-center gap-1.5 min-w-0 truncate">
              <Icon
                name="ri:eye-off-line"
                class="text-xs shrink-0 text-amber-400"
              />
              <span class="truncate font-medium"
                >Subtitles are hidden from preview & export</span
              >
            </div>
            <button
              class="text-[9px] font-bold underline hover:text-white shrink-0 uppercase tracking-wider"
              @click="
                state.toggleSubtitles
                  ? state.toggleSubtitles()
                  : (state.subtitlesEnabled.value = true)
              "
            >
              Turn ON
            </button>
          </div>

          <!-- Subtitle Segment List -->
          <div class="flex-1 min-h-0 overflow-hidden relative">
            <div
              ref="subtitleContainer"
              class="h-full overflow-y-auto p-3 space-y-1.5 custom-scrollbar scroll-smooth relative"
              @mouseenter="isHoveringSubtitles = true"
              @mouseleave="isHoveringSubtitles = false"
            >
              <div
                v-if="visibleSegments.length === 0"
                data-testid="empty-transcript-state"
                class="flex flex-col items-center justify-center text-center px-6 py-12 gap-2.5"
              >
                <div
                  class="w-10 h-10 rounded-full border border-white/10 bg-white/[0.04] flex items-center justify-center text-slate-300"
                >
                  <Icon
                    name="ri:volume-mute-line"
                    aria-hidden="true"
                    class="text-lg"
                  />
                </div>
                <p class="text-sm font-semibold text-slate-100">
                  No spoken words in this clip
                </p>
                <p class="text-xs text-slate-400 max-w-[300px] leading-relaxed">
                  This clip has no detected speech. You can still adjust layout,
                  timeline audio, or cover framing and export normally.
                </p>
              </div>

              <div
                v-for="(seg, i) in visibleSegments"
                :id="`seg-${i}`"
                :key="i"
                class="bg-[#14141a]/80 border rounded-xl p-2 transition-all duration-200 flex items-center gap-2.5 group relative"
                :class="[
                  activeSegIdx === i
                    ? 'border-accent-500/60 bg-accent-500/[0.1] shadow-[0_2px_16px_rgba(255,215,0,0.12)] ring-1 ring-accent-500/30'
                    : 'border-white/5 hover:border-white/20 hover:bg-[#1a1a24]/90'
                ]"
              >
                <!-- From-To Sec Timing Inputs -->
                <div
                  class="flex items-center gap-0.5 shrink-0 bg-black/50 border border-white/5 px-1.5 py-0.5 rounded-lg"
                >
                  <input
                    :value="seg.start"
                    type="number"
                    step="0.01"
                    class="bg-transparent text-[10px] text-slate-200 font-mono w-9 text-center focus:outline-none focus:text-accent-500 font-bold transition-colors [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    title="Start time (sec)"
                    @input="
                      e => {
                        const nextStart = parseFloat(
                          (e.target as HTMLInputElement).value
                        );
                        if (
                          Number.isFinite(nextStart) &&
                          layoutEngine.updateChunkStart(i, nextStart)
                        ) {
                          state?.bumpTranscriptRevision?.();
                          triggerDebouncedAutoSave();
                        }
                      }
                    "
                  />
                  <span class="text-[9px] text-slate-500 font-mono select-none"
                    >–</span
                  >
                  <input
                    :value="Number((seg.start + seg.duration).toFixed(2))"
                    type="number"
                    step="0.01"
                    class="bg-transparent text-[10px] text-slate-200 font-mono w-9 text-center focus:outline-none focus:text-accent-500 font-bold transition-colors [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    title="End time (sec)"
                    @input="
                      e => {
                        const newEnd = parseFloat(
                          (e.target as HTMLInputElement).value
                        );
                        if (Number.isFinite(newEnd) && newEnd > seg.start) {
                          const nextDuration = parseFloat(
                            (newEnd - seg.start).toFixed(2)
                          );
                          if (
                            layoutEngine.updateChunkDuration(i, nextDuration)
                          ) {
                            state?.bumpTranscriptRevision?.();
                            triggerDebouncedAutoSave();
                          }
                        }
                      }
                    "
                  />
                  <Icon
                    name="ri:time-line"
                    class="text-[11px] text-slate-400 shrink-0 ml-0.5"
                  />
                </div>

                <!-- Inline Subtitle Text Editor -->
                <textarea
                  :value="seg.text"
                  rows="1"
                  class="flex-1 bg-transparent border-none text-white text-xs focus:outline-none resize-none font-semibold leading-snug py-0.5"
                  placeholder="Enter subtitle text..."
                  @input="
                    e => {
                      if (
                        layoutEngine.updateChunkText(
                          i,
                          (e.target as HTMLTextAreaElement).value
                        )
                      ) {
                        state?.bumpTranscriptRevision?.();
                      }
                      autoGrow(e);
                      triggerDebouncedAutoSave();
                    }
                  "
                ></textarea>

                <!-- Jump to Segment Start Button -->
                <button
                  class="w-7 h-7 flex items-center justify-center text-slate-400 hover:text-accent-500 hover:bg-white/10 rounded-lg transition-all shrink-0 active:scale-95"
                  title="Play from this segment start"
                  @click="jumpTo(seg.mediaStart ?? seg.start)"
                >
                  <Icon name="ri:play-mini-fill" class="text-base" />
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- Raw Quote Tab -->
        <div
          v-else-if="editorTab === 'quote'"
          key="quote"
          class="flex flex-col h-full overflow-hidden p-0"
        >
          <!-- Header Bar -->
          <div
            class="px-3 pt-3 pb-1 flex items-center justify-between shrink-0"
          >
            <div class="flex items-center gap-2.5">
              <div class="flex items-center gap-1.5">
                <Icon
                  name="ri:chat-quote-line"
                  class="text-sky-400 text-base"
                />
                <span class="text-xs font-bold text-white tracking-wide"
                  >Raw Quote</span
                >
              </div>
              <span
                class="bg-sky-500/10 text-sky-400 border border-sky-500/20 px-2 py-0.5 rounded-md text-[9px] font-black uppercase tracking-widest flex items-center gap-1"
              >
                QUOTE #{{
                  String(
                    (activeHookIndex >= 0 ? activeHookIndex : 0) + 1
                  ).padStart(2, '0')
                }}
              </span>
            </div>

            <div class="flex items-center gap-2">
              <button
                class="h-8 px-3 flex items-center justify-center gap-1.5 bg-sky-500/10 hover:bg-sky-500/20 text-sky-400 border border-sky-500/30 rounded-xl text-[10px] font-black uppercase tracking-wider transition-all active:scale-95 shrink-0"
                title="Copy full quote text"
                @click="copyQuoteToClipboard"
              >
                <Icon
                  :name="copied ? 'ri:check-line' : 'ri:file-copy-line'"
                  class="text-xs"
                />
                <span>{{ copied ? 'Copied' : 'Copy Quote' }}</span>
              </button>
              <button
                class="w-8 h-8 flex items-center justify-center rounded-xl border border-white/10 text-slate-400 hover:text-white hover:bg-white/10 transition-colors shrink-0"
                title="Close Panel"
                @click="$emit('close')"
              >
                <Icon name="ri:close-line" class="text-base" />
              </button>
            </div>
          </div>

          <!-- Scrollable Raw Quote Body -->
          <div
            data-testid="quote-panel-scroll"
            class="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-3 custom-scrollbar"
          >
            <!-- Topic Banner -->
            <div
              class="bg-[#14141a]/90 border border-white/5 rounded-xl p-3 shrink-0 flex items-center gap-2.5"
            >
              <div
                class="w-7 h-7 rounded-lg bg-sky-500/10 border border-sky-500/20 flex items-center justify-center shrink-0"
              >
                <Icon name="ri:mic-line" class="text-sky-400 text-sm" />
              </div>
              <div class="flex-1 min-w-0">
                <div
                  class="text-[9px] font-black uppercase tracking-widest text-slate-400"
                >
                  Podcast Speaker Context
                </div>
                <div
                  class="text-xs text-slate-200 font-semibold truncate"
                  :title="state?.activeHook?.value?.theme || 'Untitled Hook'"
                >
                  {{ state?.activeHook?.value?.theme || 'Untitled Hook' }}
                </div>
              </div>
            </div>

            <!-- Transcript Quote Excerpt Card -->
            <div
              class="grow shrink-0 bg-[#14141a]/60 border border-white/10 border-l-4 border-l-sky-400 rounded-2xl relative overflow-hidden flex flex-col"
            >
              <div
                class="flex items-center justify-between px-4 pt-3 pb-2 border-b border-white/5 shrink-0"
              >
                <span
                  class="text-[10px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5"
                >
                  <Icon name="ri:volume-up-line" class="text-sky-400 text-xs" />
                  Audio Transcript Excerpt
                </span>
                <span class="text-[10px] font-mono text-slate-500">
                  {{ quoteWordCount }} words
                </span>
              </div>

              <div class="relative z-10 p-4 flex-1 w-full">
                <p
                  class="text-slate-100 text-sm leading-relaxed font-sans select-text whitespace-pre-wrap"
                >
                  {{
                    state?.activeHook?.value?.transcript_quote ||
                    'No transcript quote available for this segment.'
                  }}
                </p>
              </div>
            </div>
          </div>

          <!-- Metadata Stats -->
          <div class="flex items-center gap-2 shrink-0 px-3 pb-3 pt-1">
            <div
              class="bg-black/40 border border-white/5 rounded-xl px-2.5 py-1.5 flex items-center gap-1.5 text-[9px] text-slate-400 font-bold uppercase tracking-wider"
            >
              <Icon name="ri:text" class="text-sky-400 text-xs" />
              <span>{{ quoteWordCount }} Words</span>
            </div>
            <div
              class="bg-black/40 border border-white/5 rounded-xl px-2.5 py-1.5 flex items-center gap-1.5 text-[9px] text-slate-400 font-bold uppercase tracking-wider"
            >
              <Icon
                name="ri:character-recognition-line"
                class="text-sky-400 text-xs"
              />
              <span>{{ quoteCharCount }} Chars</span>
            </div>
            <div
              class="bg-black/40 border border-white/5 rounded-xl px-2.5 py-1.5 flex items-center gap-1.5 text-[9px] text-slate-400 font-bold uppercase tracking-wider"
            >
              <Icon name="ri:time-line" class="text-sky-400 text-xs" />
              <span>~{{ quoteReadingTime }}s Audio Read</span>
            </div>
          </div>
        </div>

        <!-- Cover Slide Editor Tab -->
        <div
          v-else-if="editorTab === 'thumbnail'"
          key="thumbnail"
          class="flex flex-col h-full overflow-hidden"
        >
          <CoverEditor @close="$emit('close')" />
        </div>
      </Transition>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { createSubtitleLayoutEngine } from '../../utils/subtitleChunker';
import {
  mapMediaTimeToTimelineTime,
  resolveActiveVideoMediaTime
} from '../../utils/timelineHelpers';
import type { Hook } from '../../types/clipper';
import { useClipperState } from '../../composables/useClipperState';

const props = defineProps<{
  isPanelOpen: boolean;
  editorTab: 'edit' | 'quote' | 'thumbnail';
}>();

defineEmits<{
  (e: 'close'): void;
}>();

const state = useClipperState();

const activeHookIndex = computed(() => {
  if (!state?.activeHook?.value) return -1;
  const active = state.activeHook.value;
  const aStart =
    typeof active.start === 'string' ? parseFloat(active.start) : active.start;
  const aEnd =
    typeof active.end === 'string' ? parseFloat(active.end) : active.end;

  let idx = state.hooks?.value?.findIndex((h: Hook) => {
    const hStart = typeof h.start === 'string' ? parseFloat(h.start) : h.start;
    const hEnd = typeof h.end === 'string' ? parseFloat(h.end) : h.end;
    return Math.abs(aStart - hStart) < 0.1 && Math.abs(aEnd - hEnd) < 0.1;
  });

  if (idx !== -1 && idx !== undefined) return idx;

  idx = state.savedHooks?.value?.findIndex((h: Hook) => {
    const hStart = typeof h.start === 'string' ? parseFloat(h.start) : h.start;
    const hEnd = typeof h.end === 'string' ? parseFloat(h.end) : h.end;
    return Math.abs(aStart - hStart) < 0.1 && Math.abs(aEnd - hEnd) < 0.1;
  });

  return idx !== undefined ? idx : -1;
});

const copied = ref(false);
function copyQuoteToClipboard() {
  if (!state?.activeHook?.value?.transcript_quote) return;
  navigator.clipboard.writeText(state.activeHook.value.transcript_quote);
  copied.value = true;
  setTimeout(() => {
    copied.value = false;
  }, 2000);
}

const quoteWordCount = computed(() => {
  const quote = state?.activeHook?.value?.transcript_quote || '';
  const clean = quote.trim();
  return clean ? clean.split(/\s+/).length : 0;
});

const quoteCharCount = computed(() => {
  return (state?.activeHook?.value?.transcript_quote || '').length;
});

const quoteReadingTime = computed(() => {
  return Math.max(1, Math.round(quoteWordCount.value / 3.3));
});

const subtitleContainer = ref<HTMLElement | null>(null);
const isHoveringSubtitles = ref(false);
const isAutoScrollEnabled = ref(true);
const isFallbackAutoSaving = ref(false);
const isAutoSaving = computed(() =>
  Boolean(state?.isSessionSaving?.value || isFallbackAutoSaving.value)
);

async function triggerDebouncedAutoSave() {
  if (state?.scheduleSessionSave) {
    state.scheduleSessionSave('transcript');
    return;
  }
  if (!state?.saveTranscript) return;
  isFallbackAutoSaving.value = true;
  try {
    await state.saveTranscript(true);
  } catch {
    // ignore
  } finally {
    isFallbackAutoSaving.value = false;
  }
}

const isEditPanelVisible = computed(
  () => props.isPanelOpen && props.editorTab === 'edit'
);

const layoutEngine = computed(() => {
  return createSubtitleLayoutEngine(
    state?.fullTranscript?.value || [],
    state?.subtitleMode?.value || 'word'
  );
});

const visibleSegments = computed(() => layoutEngine.value.chunks);

const activeSegIdx = computed(() => {
  if (!isEditPanelVisible.value) return -1;
  if (!state?.fullTranscript?.value || !state?.activeHook?.value) return -1;
  void state?.transcriptRevision?.value;
  const activeMediaTime = resolveActiveVideoMediaTime(
    state?.currentTime?.value || 0,
    Boolean(state?.thumbnailEnabled?.value),
    state?.thumbnailDuration?.value || 0,
    state?.timelineTracks?.value
  );
  if (activeMediaTime === null) return -1;
  return layoutEngine.value.findChunkIndexAt(activeMediaTime, {
    syncOffsetMs: state?.subtitleSyncOffset?.value || 0,
    hookStart: state?.activeHook?.value?.start || 0,
    thumbnailDuration: 0,
    useMediaTime: true
  });
});

watch(activeSegIdx, idx => {
  if (!isEditPanelVisible.value) return;
  if (
    isAutoScrollEnabled.value &&
    idx !== -1 &&
    subtitleContainer.value &&
    !isHoveringSubtitles.value
  ) {
    const el = document.getElementById(`seg-${idx}`);
    if (el) {
      el.scrollIntoView({
        behavior: 'smooth',
        block: 'center'
      });
    }
  }
});

function jumpTo(segmentStart: number) {
  if (!state?.currentTime) return;

  const firstSeg = state?.fullTranscript?.value?.[0];
  const firstStart = firstSeg?.mediaStart ?? firstSeg?.start ?? 0;
  const hookStart = state?.activeHook?.value?.start || 0;
  const isTranscriptZeroBased = firstStart < hookStart - 2;

  const relativeSegStart = isTranscriptZeroBased
    ? segmentStart
    : Math.max(0, segmentStart - hookStart);

  const targetTime = mapMediaTimeToTimelineTime(
    relativeSegStart,
    Boolean(state?.thumbnailEnabled?.value),
    state?.thumbnailDuration?.value || 0,
    state?.timelineTracks?.value
  );
  state.seekTo(targetTime);
}

function autoGrow(e: Event) {
  const target = e.target as HTMLTextAreaElement;
  if (target) {
    target.style.height = 'auto';
    target.style.height = target.scrollHeight + 'px';
  }
}
</script>

<style scoped>
.panel-tab-fade-enter-active,
.panel-tab-fade-leave-active {
  transition:
    opacity 0.18s ease,
    transform 0.18s ease;
}
.panel-tab-fade-enter-from {
  opacity: 0;
  transform: translateY(4px);
}
.panel-tab-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>
