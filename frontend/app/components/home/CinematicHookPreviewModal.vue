<template>
  <!-- Cinematic Modal Overlay -->
  <Transition
    enter-active-class="transition duration-200 ease-out"
    enter-from-class="opacity-0 scale-98"
    enter-to-class="opacity-100 scale-100"
    leave-active-class="transition duration-150 ease-in"
    leave-from-class="opacity-100 scale-100"
    leave-to-class="opacity-0 scale-98"
  >
    <div
      v-if="modelValue && currentHook"
      class="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      <!-- Backdrop -->
      <div
        class="absolute inset-0 bg-black/90 backdrop-blur-xl"
        @click="closeModal"
      ></div>

      <!-- Modal Content -->
      <div
        class="relative w-full max-w-5xl bg-surface-dark border border-surface-border rounded-2xl shadow-2xl flex flex-col overflow-hidden max-h-[90vh]"
      >
        <div class="absolute top-4 right-4 z-50">
          <button
            aria-label="Close modal"
            class="w-10 h-10 bg-black/50 hover:bg-black text-white rounded-full flex items-center justify-center backdrop-blur-md transition-all border border-white/10 hover:border-white/30 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/80"
            @click="closeModal"
          >
            <Icon name="ri:close-line" class="text-xl" />
          </button>
        </div>
        <div class="flex flex-col md:flex-row h-full overflow-hidden">
          <!-- Streamed Video Stage (50/50) -->
          <div
            class="w-full md:w-1/2 min-w-0 bg-black relative aspect-video md:aspect-auto flex-shrink-0 flex items-center justify-center"
          >
            <div
              ref="stageContainerRef"
              data-testid="modal-video-stage"
              class="relative w-full h-full bg-black overflow-hidden flex items-center justify-center select-none"
              @mousemove="onStageMouseMove"
              @mouseleave="onStageMouseLeave"
            >
              <!-- Poster Frame Fallback -->
              <img
                v-if="
                  resolvedPosterUrl &&
                  (!hasVideoFrame ||
                    player.isLoadingStream.value ||
                    Boolean(player.error.value))
                "
                data-testid="modal-video-poster"
                :src="resolvedPosterUrl"
                alt="Hook preview frame"
                class="absolute inset-0 block w-full h-full object-contain"
              />

              <!-- Active Video Element (DASH muted lockstep, muxed, or legacy local) -->
              <video
                v-show="Boolean(player.videoSrc.value) && !player.error.value"
                ref="modalVideoPlayer"
                data-testid="modal-video-element"
                :src="player.videoSrc.value || undefined"
                :muted="
                  player.streamMode.value === 'dash' || player.isMuted.value
                "
                playsinline
                preload="auto"
                class="block w-full h-full object-contain cursor-pointer relative z-10"
                @loadeddata="hasVideoFrame = true"
                @volumechange="onNativeVolumeChange"
                @click.stop="handleStageTogglePlay"
              ></video>

              <!-- Companion DASH Audio Element -->
              <audio
                v-if="player.streamMode.value === 'dash'"
                ref="modalAudioPlayer"
                data-testid="modal-audio-element"
                :src="player.audioSrc.value || undefined"
                :muted="player.isMuted.value"
                class="hidden"
                preload="auto"
              ></audio>

              <!-- Stream Quality Indicator Badge -->
              <div
                v-if="!player.error.value && player.streamMode.value !== 'idle'"
                data-testid="modal-stream-mode-badge"
                class="absolute top-4 left-4 z-20 px-2.5 py-1 rounded-md bg-black/80 border border-white/10 text-[11px] font-sans font-medium text-slate-200 pointer-events-none"
              >
                {{ streamBadgeLabel }}
              </div>

              <!-- Loading / Buffering Overlay -->
              <div
                v-if="
                  (player.isLoadingStream.value || player.isBuffering.value) &&
                  !player.error.value
                "
                data-testid="modal-stream-loading"
                role="status"
                aria-label="Loading stream"
                class="absolute inset-0 z-20 bg-black/55 flex flex-col items-center justify-center gap-2.5 pointer-events-none"
              >
                <div
                  class="w-9 h-9 rounded-full border-2 border-white/15 border-t-accent-500 animate-spin motion-reduce:animate-none"
                ></div>
                <span class="text-xs font-sans font-medium text-slate-200">
                  {{
                    player.isLoadingStream.value
                      ? 'Loading stream...'
                      : 'Buffering stream...'
                  }}
                </span>
              </div>

              <!-- Center Play/Pause Flash -->
              <Transition
                enter-active-class="transition duration-150 ease-out"
                enter-from-class="opacity-0 scale-75"
                enter-to-class="opacity-100 scale-100"
                leave-active-class="transition duration-300 ease-in"
                leave-from-class="opacity-100 scale-100"
                leave-to-class="opacity-0 scale-125"
              >
                <div
                  v-if="showCenterFlash && !player.error.value"
                  data-testid="modal-center-flash"
                  class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-30 pointer-events-none w-14 h-14 rounded-full bg-[#060608]/80 border border-white/15 flex items-center justify-center text-white"
                >
                  <Icon
                    :name="
                      player.isPlaying.value ? 'ri:play-fill' : 'ri:pause-fill'
                    "
                    class="text-2xl ml-0.5"
                    aria-hidden="true"
                  />
                </div>
              </Transition>

              <!-- Stream Unavailable / Error Overlay -->
              <div
                v-if="player.error.value"
                data-testid="modal-stream-error"
                role="alert"
                class="absolute inset-0 z-30 bg-[#060608]/90 flex flex-col items-center justify-center text-center px-6 py-4 gap-3"
              >
                <Icon
                  name="ri:film-line"
                  class="text-3xl text-slate-400"
                  aria-hidden="true"
                />
                <div class="space-y-1 max-w-xs">
                  <p class="text-sm font-semibold text-white">
                    Stream preview unavailable
                  </p>
                  <p class="text-xs text-slate-400 leading-relaxed">
                    {{ player.error.value }}
                  </p>
                </div>
                <div
                  class="flex flex-wrap items-center justify-center gap-2.5 pt-1"
                >
                  <button
                    type="button"
                    data-testid="modal-retry-stream-btn"
                    class="px-3.5 py-2 rounded-lg bg-accent-500 hover:bg-accent-400 text-black text-xs font-bold transition-colors cursor-pointer inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/80"
                    @click.stop="player.retryStream()"
                  >
                    <Icon
                      name="ri:refresh-line"
                      class="text-sm"
                      aria-hidden="true"
                    />
                    <span>Retry Stream</span>
                  </button>
                  <a
                    v-if="youtubeWatchHref"
                    data-testid="modal-youtube-link"
                    :href="youtubeWatchHref"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="px-3.5 py-2 rounded-lg bg-surface-dark hover:bg-surface-panel border border-surface-border text-slate-200 hover:text-white text-xs font-semibold transition-colors inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/80"
                  >
                    <Icon
                      name="ri:external-link-line"
                      class="text-sm text-accent-500"
                      aria-hidden="true"
                    />
                    <span>Watch on YouTube</span>
                  </a>
                </div>
              </div>

              <!-- Shared Obsidian Studio Playback Control Deck -->
              <div
                v-if="!player.error.value"
                class="absolute bottom-4 left-4 right-4 z-30 pointer-events-none"
              >
                <StudioPlaybackControlDeck
                  density="standard"
                  :is-playing="player.isPlaying.value"
                  :current-time-source="readDeckCurrentTime"
                  :duration="player.hookDuration.value"
                  :volume="player.volume.value"
                  :is-muted="player.isMuted.value"
                  :is-fullscreen="player.isFullscreen.value"
                  :is-visible="isDeckVisible"
                  @toggle-play="handleStageTogglePlay"
                  @seek="onDeckSeek"
                  @scrub-start="onDeckScrubStart"
                  @scrub-end="onDeckScrubEnd"
                  @toggle-mute="handleDeckToggleMute"
                  @set-volume="onDeckSetVolume"
                  @toggle-fullscreen="player.toggleFullscreen()"
                  @focus-change="onDeckFocusChange"
                />
              </div>
            </div>
          </div>

          <!-- Sidebar Info (50/50) -->
          <div
            class="md:w-1/2 min-w-0 p-6 md:p-8 flex flex-col border-t md:border-t-0 md:border-l border-surface-border bg-surface-panel/50 overflow-y-auto overscroll-contain custom-scrollbar select-text relative"
          >
            <div class="flex-1">
              <div class="flex items-center gap-3 mb-4">
                <!-- Virality Score Pill in Modal -->
                <div
                  v-if="currentHook.virality_score !== undefined"
                  class="px-2.5 py-0.5 rounded-lg text-xs font-black tracking-wider flex items-center gap-1.5 shadow-sm"
                  :class="{
                    'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40':
                      currentHook.virality_score >= 90,
                    'bg-cyan-500/20 text-cyan-400 border border-cyan-500/40':
                      currentHook.virality_score >= 75 &&
                      currentHook.virality_score < 90,
                    'bg-slate-700/40 text-slate-300 border border-slate-600/40':
                      currentHook.virality_score < 75
                  }"
                >
                  <Icon
                    :name="
                      currentHook.virality_score >= 90
                        ? 'ri:fire-fill'
                        : currentHook.virality_score >= 75
                          ? 'ri:flashlight-fill'
                          : 'ri:bar-chart-2-fill'
                    "
                    class="text-sm"
                  />
                  <span>VIRAL SCORE: {{ currentHook.virality_score }}/100</span>
                </div>

                <button
                  aria-label="Toggle Bookmark Hook"
                  title="Bookmark Hook"
                  class="text-slate-400 hover:text-amber-400 transition-colors ml-auto cursor-pointer"
                  @click.stop="toggleSaveHook"
                >
                  <Icon
                    :name="isSaved ? 'ri:bookmark-fill' : 'ri:bookmark-line'"
                    class="text-xl"
                    :class="{
                      'text-amber-400': isSaved
                    }"
                  />
                </button>
              </div>

              <p
                v-if="videoTitle"
                class="text-xs text-slate-400 font-medium mb-1 truncate"
              >
                {{ videoTitle }}
              </p>

              <h3
                class="text-xl md:text-2xl font-bold text-white mb-2 leading-tight"
              >
                {{ currentHook.theme || 'Untitled Hook' }}
              </h3>

              <div
                v-if="signalBadges.length > 0"
                data-testid="modal-signal-badges"
                class="flex flex-wrap items-center gap-1.5 mb-3"
              >
                <span
                  v-for="badge in signalBadges"
                  :key="badge.id"
                  class="inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px] font-semibold whitespace-nowrap shrink-0"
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

              <div class="flex flex-wrap items-center gap-2 mb-4">
                <div
                  class="flex items-center gap-2 bg-surface-dark border border-surface-border/50 px-3 py-2 rounded-lg w-max"
                >
                  <Icon
                    name="ri:time-line"
                    class="text-slate-400"
                    aria-hidden="true"
                  />
                  <span class="text-slate-300 font-mono text-xs"
                    >{{ state.formatDuration(effectiveStartSec) }} -
                    {{ state.formatDuration(effectiveEndSec) }}</span
                  >
                  <span class="text-accent-500 font-bold ml-1 text-xs">{{
                    formatHookDuration(effectiveStartSec, effectiveEndSec)
                  }}</span>
                </div>

                <button
                  ref="timingTriggerBtnRef"
                  type="button"
                  class="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-surface-dark hover:bg-surface-panel border border-surface-border hover:border-accent-500/50 text-slate-300 hover:text-accent-500 text-xs font-bold transition-all cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/80"
                  :class="{
                    'border-accent-500/50 text-accent-500 bg-surface-panel':
                      showAdjustDuration
                  }"
                  @click="showAdjustDuration = !showAdjustDuration"
                >
                  <Icon name="ri:settings-4-line" aria-hidden="true" />
                  Adjust Start - End
                  <Icon
                    name="ri:arrow-down-s-line"
                    class="text-xs transition-transform duration-200"
                    :class="{ 'rotate-180': showAdjustDuration }"
                    aria-hidden="true"
                  />
                </button>
              </div>

              <!-- Floating Timing Adjustment Panel Overlay -->
              <Transition
                enter-active-class="transition duration-150 ease-out"
                enter-from-class="transform -translate-y-2 opacity-0 scale-95"
                enter-to-class="transform translate-y-0 opacity-100 scale-100"
                leave-active-class="transition duration-100 ease-in"
                leave-from-class="transform translate-y-0 opacity-100 scale-100"
                leave-to-class="transform -translate-y-2 opacity-0 scale-95"
              >
                <div
                  v-if="showAdjustDuration"
                  ref="timingPanelRef"
                  class="absolute left-6 right-6 md:left-8 md:right-8 top-[148px] z-40 bg-[#141822] backdrop-blur-2xl border border-surface-border rounded-2xl p-4 md:p-5 shadow-[0_12px_40px_rgba(0,0,0,0.8)] space-y-4"
                >
                  <div class="flex items-center justify-between">
                    <span
                      class="text-[10px] font-black tracking-widest text-slate-400 uppercase"
                      >Adjust Clip Timing</span
                    >
                    <button
                      v-if="
                        currentHook &&
                        (currentHook.start !== currentHook.originalStart ||
                          currentHook.end !== currentHook.originalEnd)
                      "
                      type="button"
                      class="text-[9px] text-accent-400 hover:text-accent-300 font-bold uppercase tracking-widest flex items-center gap-1 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/80 rounded px-1 [@media(pointer:coarse)]:min-h-[44px]"
                      @click="resetToDefaultDuration"
                    >
                      <Icon name="ri:restart-line" aria-hidden="true" />
                      Reset to Default
                    </button>
                    <span
                      v-else
                      class="text-[9px] text-slate-400 font-mono tabular-nums"
                      >Total Video:
                      {{ formatTimecode(effectiveVideoDuration) }}</span
                    >
                  </div>

                  <div class="grid grid-cols-2 gap-4">
                    <div>
                      <label
                        for="hook-start-input"
                        class="text-[10px] font-bold text-slate-300 uppercase tracking-wider block mb-1"
                        >Start Time</label
                      >
                      <div class="relative flex items-center">
                        <input
                          id="hook-start-input"
                          v-model="startInputStr"
                          type="text"
                          :placeholder="timecodeMask"
                          class="w-full bg-surface-card border border-surface-border rounded-lg pl-3 pr-14 py-1.5 text-xs font-mono font-bold text-accent-500 focus:outline-none focus:border-accent-500 focus-visible:ring-2 focus-visible:ring-accent-500/80 tabular-nums"
                          @change="onTimeInputChange('start')"
                          @keydown.up.prevent="onTimeInputStep('start', 1)"
                          @keydown.down.prevent="onTimeInputStep('start', -1)"
                        />
                        <span
                          class="absolute right-2.5 text-[10px] text-slate-400 font-bold pointer-events-none"
                          >{{ timecodeMask }}</span
                        >
                      </div>
                      <span
                        class="text-[10px] text-slate-400 block mt-1 font-mono tabular-nums"
                        >{{ effectiveStartSec }}s</span
                      >
                    </div>
                    <div>
                      <label
                        for="hook-end-input"
                        class="text-[10px] font-bold text-slate-300 uppercase tracking-wider block mb-1"
                        >End Time</label
                      >
                      <div class="relative flex items-center">
                        <input
                          id="hook-end-input"
                          v-model="endInputStr"
                          type="text"
                          :placeholder="timecodeMask"
                          class="w-full bg-surface-card border border-surface-border rounded-lg pl-3 pr-14 py-1.5 text-xs font-mono font-bold text-accent-500 focus:outline-none focus:border-accent-500 focus-visible:ring-2 focus-visible:ring-accent-500/80 tabular-nums"
                          @change="onTimeInputChange('end')"
                          @keydown.up.prevent="onTimeInputStep('end', 1)"
                          @keydown.down.prevent="onTimeInputStep('end', -1)"
                        />
                        <span
                          class="absolute right-2.5 text-[10px] text-slate-400 font-bold pointer-events-none"
                          >{{ timecodeMask }}</span
                        >
                      </div>
                      <span
                        class="text-[10px] text-slate-400 block mt-1 font-mono tabular-nums"
                        >{{ effectiveEndSec }}s</span
                      >
                    </div>
                  </div>

                  <!-- Two-Tier Hook Timing Slider -->
                  <TwoTierTimingSlider
                    ref="timingSliderRef"
                    :start="effectiveStartSec"
                    :end="effectiveEndSec"
                    :video-duration="effectiveVideoDuration"
                    :current-time-source="readModalCurrentTime"
                    @drag-start="onSliderDragStart"
                    @update:start="onSliderUpdateStart"
                    @update:end="onSliderUpdateEnd"
                    @drag-end="onSliderDragEnd"
                  />

                  <div class="flex justify-end pt-1">
                    <button
                      type="button"
                      class="px-3 py-1.5 [@media(pointer:coarse)]:min-h-[44px] bg-accent-500 text-black text-[10px] font-black uppercase tracking-wider rounded-lg hover:bg-accent-400 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/80"
                      @click="showAdjustDuration = false"
                    >
                      Done
                    </button>
                  </div>
                </div>
              </Transition>

              <!-- Tabbed Switcher (Virality Breakdown [Tab 1 Default] vs Transcript Quote [Tab 2]) -->
              <div
                class="flex items-center p-1 bg-surface-dark/90 border border-surface-border/60 rounded-xl mb-4 select-none"
              >
                <button
                  class="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer outline-none focus:outline-none focus-visible:outline-none focus:ring-0 focus-visible:ring-0"
                  :class="
                    activeModalTab === 'breakdown'
                      ? 'bg-surface-panel text-accent-500 shadow-sm border border-surface-border'
                      : 'text-slate-400 hover:text-white hover:bg-white/5 border border-transparent'
                  "
                  @click="
                    e => {
                      activeModalTab = 'breakdown';
                      (e.currentTarget as HTMLElement)?.blur();
                    }
                  "
                >
                  <Icon name="ri:sparkling-fill" class="text-xs" />
                  <span>Virality Breakdown</span>
                </button>
                <button
                  class="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-bold transition-all cursor-pointer outline-none focus:outline-none focus-visible:outline-none focus:ring-0 focus-visible:ring-0"
                  :class="
                    activeModalTab === 'transcript'
                      ? 'bg-surface-panel text-accent-500 shadow-sm border border-surface-border'
                      : 'text-slate-400 hover:text-white hover:bg-white/5 border border-transparent'
                  "
                  @click="
                    e => {
                      activeModalTab = 'transcript';
                      (e.currentTarget as HTMLElement)?.blur();
                    }
                  "
                >
                  <Icon
                    :name="
                      hookSummary?.isCaptionlessFallback
                        ? 'ri:sparkling-line'
                        : 'ri:chat-quote-line'
                    "
                    class="text-xs"
                  />
                  <span>{{
                    hookSummary?.isCaptionlessFallback
                      ? 'Moment Summary'
                      : 'Transcript Quote'
                  }}</span>
                </button>
              </div>

              <!-- Tab 1: Virality Breakdown (Default) -->
              <div
                v-if="activeModalTab === 'breakdown'"
                class="animate-in fade-in duration-200"
              >
                <div
                  v-if="currentHook.virality_reason"
                  class="h-[210px] p-5 bg-black/40 border border-surface-border/80 rounded-xl text-left shadow-lg relative overflow-hidden group flex flex-col"
                >
                  <div
                    class="absolute -right-4 -bottom-4 opacity-5 group-hover:opacity-10 transition-opacity pointer-events-none"
                  >
                    <Icon
                      name="ri:sparkling-fill"
                      class="text-9xl text-accent-500"
                    />
                  </div>
                  <div
                    class="text-[10px] font-black text-accent-500 uppercase tracking-widest mb-2.5 flex items-center gap-1.5 shrink-0"
                  >
                    <Icon name="ri:sparkling-fill" class="text-xs" />
                    Virality Analysis
                  </div>
                  <div
                    class="flex-1 overflow-y-auto custom-scrollbar relative z-10 pr-1"
                  >
                    <p
                      class="text-xs md:text-sm text-slate-200 leading-relaxed font-normal"
                    >
                      {{ currentHook.virality_reason }}
                    </p>
                  </div>
                </div>
                <div
                  v-else
                  class="h-[210px] p-6 bg-black/20 border border-surface-border rounded-xl flex items-center justify-center text-center text-slate-500 text-xs"
                >
                  No virality breakdown available for this hook.
                </div>
              </div>

              <!-- Tab 2: Transcript Quote -->
              <div
                v-else-if="activeModalTab === 'transcript'"
                class="animate-in fade-in duration-200"
              >
                <div
                  class="h-[210px] p-5 bg-black/40 border border-surface-border/80 rounded-xl relative group overflow-hidden text-left flex flex-col"
                >
                  <Icon
                    name="ri:quote-text"
                    class="absolute -top-2 -right-2 text-6xl text-surface-border opacity-20 group-hover:text-accent-500/10 transition-colors pointer-events-none"
                  />
                  <div
                    class="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2.5 flex items-center gap-1.5 shrink-0"
                  >
                    <Icon
                      :name="
                        hookSummary?.isCaptionlessFallback
                          ? 'ri:sparkling-line'
                          : 'ri:mic-line'
                      "
                      class="text-xs text-slate-400"
                    />
                    {{
                      hookSummary?.isCaptionlessFallback
                        ? 'Moment Summary'
                        : 'Spoken Dialog'
                    }}
                  </div>
                  <div
                    class="flex-1 overflow-y-auto custom-scrollbar relative z-10 pr-1"
                  >
                    <p
                      v-if="hookSummary && !hookSummary.isCaptionlessFallback"
                      class="text-slate-200 text-sm italic leading-relaxed font-serif"
                    >
                      "{{ hookSummary.text }}"
                    </p>
                    <p
                      v-else
                      data-testid="modal-captionless-summary"
                      class="text-slate-200 text-sm leading-relaxed"
                    >
                      {{
                        hookSummary?.text ||
                        'Visual or audio highlight moment without spoken dialogue.'
                      }}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div class="mt-8 pt-6 border-t border-surface-border/50">
              <div
                v-if="isConfirmingReplace"
                data-testid="modal-replace-confirm"
                role="group"
                aria-labelledby="replace-clip-confirm-title"
                class="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 space-y-3"
              >
                <div class="flex items-start gap-2.5">
                  <Icon
                    name="ri:alert-line"
                    class="text-lg text-amber-300 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div class="space-y-1 min-w-0">
                    <p
                      id="replace-clip-confirm-title"
                      class="text-sm font-bold text-amber-200 leading-snug"
                    >
                      Replace existing Ready Clip?
                    </p>
                    <p class="text-xs text-slate-200 leading-relaxed">
                      {{
                        resolvedHasLocalVideo
                          ? 'Re-cutting this hook replaces the previous Ready Clip and removes its edits. Your existing clip stays safe until the new one finishes.'
                          : 'Re-fetching this hook replaces the previous Ready Clip and removes its edits. Your existing clip stays safe until the new one finishes.'
                      }}
                    </p>
                  </div>
                </div>
                <div class="flex flex-col sm:flex-row gap-2.5 pt-0.5">
                  <button
                    ref="replaceCancelBtnRef"
                    type="button"
                    class="flex-1 min-h-[44px] px-4 py-2.5 rounded-lg bg-surface-dark hover:bg-surface-panel border border-surface-border text-slate-100 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/80"
                    @click="cancelReplaceConfirm"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    class="flex-1 min-h-[44px] px-4 py-2.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-black text-xs font-bold transition-colors active:scale-[0.98] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/80"
                    @click="confirmReplaceAndOpenEditor"
                  >
                    Replace &amp; Open Editor
                  </button>
                </div>
              </div>

              <template v-else>
                <button
                  type="button"
                  class="w-full min-h-[44px] py-4 bg-accent-500 hover:bg-accent-400 text-black font-bold uppercase tracking-wider rounded-xl transition-colors active:scale-[0.98] flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/80"
                  @click="handleGoToEditor"
                >
                  <Icon
                    :name="
                      willReplaceReadyClip
                        ? 'ri:refresh-line'
                        : 'ri:scissors-cut-fill'
                    "
                    class="text-xl"
                    aria-hidden="true"
                  />
                  {{ primaryCtaLabel }}
                </button>
                <p
                  class="text-center text-[10px] text-slate-400 mt-4 uppercase tracking-widest font-bold"
                >
                  {{
                    willReplaceReadyClip
                      ? 'Replaces existing Ready Clip'
                      : 'Opens Subtitle Editor'
                  }}
                </p>
              </template>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import type {
  Hook,
  HookBoundsPersistencePayload,
  HookExtractOptions,
  ReadyClip
} from '../../types/clipper';
import {
  deriveHookCutBounds,
  findMatchingClip,
  parseClipCutBounds
} from '../../utils/hookClipMatcher';
import { resolveSourceThumbnailUrl } from '../../utils/pipelineStatus';
import {
  resolveDiscoverySignalBadges,
  resolveHookSummaryText
} from '../../utils/discoverySignals';
import { useStreamedHookPlayer } from '../../composables/useStreamedHookPlayer';
import TwoTierTimingSlider from './TwoTierTimingSlider.vue';
import StudioPlaybackControlDeck from '../shared/StudioPlaybackControlDeck.vue';

const props = withDefaults(
  defineProps<{
    modelValue: boolean;
    hook: Hook | null;
    videoId?: string | null;
    hasLocalVideo?: boolean;
    videoUrl?: string | null;
    posterUrl?: string | null;
    videoTitle?: string;
    readyClips?: ReadyClip[];
    folderName?: string | null;
    showAdjustDuration?: boolean;
  }>(),
  {
    videoId: undefined,
    hasLocalVideo: undefined,
    videoUrl: null,
    posterUrl: null,
    videoTitle: '',
    readyClips: () => [],
    folderName: null,
    showAdjustDuration: undefined
  }
);

const emit = defineEmits<{
  (e: 'update:modelValue' | 'update:showAdjustDuration', val: boolean): void;
  (e: 'openInEditor', hook: Hook, options?: HookExtractOptions): void;
  (e: 'saveHook' | 'removeSavedHook', hook: Hook): void;
}>();

const state = useWorkspaceShell();
const API_BASE = resolveApiBase();

function cloneHookDraft(hook: Hook | null): Hook | null {
  if (!hook) return null;
  return {
    ...hook,
    originalStart: hook.originalStart ?? hook.start,
    originalEnd: hook.originalEnd ?? hook.end
  };
}

const currentHook = ref<Hook | null>(cloneHookDraft(props.hook));
const isConfirmingReplace = ref(false);
const replaceCancelBtnRef = ref<HTMLButtonElement | null>(null);
const stageContainerRef = ref<HTMLElement | null>(null);
const modalVideoPlayer = ref<HTMLVideoElement | null>(null);
const modalAudioPlayer = ref<HTMLAudioElement | null>(null);
const hasVideoFrame = ref(false);
const isDeckScrubbing = ref(false);
const deckScrubPreviewTime = ref<number | null>(null);
const isDeckFocused = ref(false);
const isDeckPointerVisible = ref(true);
const showCenterFlash = ref(false);

let deckHideTimer: ReturnType<typeof setTimeout> | null = null;
let centerFlashTimer: ReturnType<typeof setTimeout> | null = null;
let wasPlayingBeforeDeckScrub = false;
let wasPlayingBeforeTimingDrag = false;
let timingStepTimer: ReturnType<typeof setTimeout> | null = null;
let pendingStepMode: 'start' | 'end' | null = null;
let wasPlayingBeforeStep = false;
let stepInitialStart: number | null = null;
let stepInitialEnd: number | null = null;

const timingSliderRef = ref<InstanceType<typeof TwoTierTimingSlider> | null>(
  null
);
const showAdjustDuration = ref(props.showAdjustDuration ?? false);
const timingPanelRef = ref<HTMLElement | null>(null);
const timingTriggerBtnRef = ref<HTMLElement | null>(null);
const isTimingStepDebouncing = ref(false);
const isSliderInteracting = ref(false);
const startInputStr = ref('00:00');
const endInputStr = ref('00:00');
const activeModalTab = ref<'breakdown' | 'transcript'>('breakdown');

const TIMING_STEP_DEBOUNCE_MS = 300;

watch(
  () => props.showAdjustDuration,
  val => {
    if (val !== undefined && val !== showAdjustDuration.value) {
      showAdjustDuration.value = val;
    }
  }
);

watch(showAdjustDuration, val => {
  emit('update:showAdjustDuration', val);
});

function snapToWholeSecond(val: number): number {
  return Number.isFinite(val) ? Math.max(0, Math.round(val)) : 0;
}

const effectiveCutBounds = computed(() => {
  if (!currentHook.value) return null;
  return deriveHookCutBounds(currentHook.value, state.startSafetyBuffer.value);
});

const effectiveStartSec = computed(() => {
  if (!currentHook.value) return 0;
  if (effectiveCutBounds.value) return effectiveCutBounds.value.start;
  return snapToWholeSecond(
    currentHook.value.start - state.startSafetyBuffer.value
  );
});

const effectiveEndSec = computed(() => {
  if (!currentHook.value) return 0;
  if (effectiveCutBounds.value) return effectiveCutBounds.value.end;
  return Math.max(
    effectiveStartSec.value,
    snapToWholeSecond(currentHook.value.end)
  );
});

const existingReadyClip = computed<ReadyClip | null>(() => {
  if (!props.hook) return null;
  return (
    findMatchingClip(
      props.hook,
      props.readyClips,
      props.folderName ?? state.folderName.value,
      state.startSafetyBuffer.value
    ) ?? null
  );
});

const existingReadyClipBounds = computed(() =>
  parseClipCutBounds(existingReadyClip.value?.clip_id)
);

const hasDraftTimingChanges = computed(() => {
  if (!props.hook || !currentHook.value) return false;
  return (
    Math.abs(currentHook.value.start - props.hook.start) > 1e-6 ||
    Math.abs(currentHook.value.end - props.hook.end) > 1e-6
  );
});

const willReplaceReadyClip = computed(() => {
  if (!existingReadyClip.value || !hasDraftTimingChanges.value) return false;
  const existingBounds = existingReadyClipBounds.value;
  if (!existingBounds) return true;
  return (
    effectiveStartSec.value !== existingBounds.start ||
    effectiveEndSec.value !== existingBounds.end
  );
});

const primaryCtaLabel = computed(() => {
  if (!willReplaceReadyClip.value) return 'Go to Editor';
  return resolvedHasLocalVideo.value
    ? 'Re-cut & Open Editor'
    : 'Re-fetch & Open Editor';
});

const resolvedVideoId = computed(() =>
  props.videoId !== undefined ? props.videoId : (state.videoId?.value ?? null)
);

const resolvedHasLocalVideo = computed(() =>
  props.hasLocalVideo !== undefined
    ? props.hasLocalVideo
    : Boolean(state.hasLocalVideo?.value)
);

const resolvedLocalVideoUrl = computed(() => {
  if (props.videoUrl) return props.videoUrl;
  if (resolvedHasLocalVideo.value) {
    if (state.videoUrl.value) return state.videoUrl.value;
    const folder = props.folderName ?? state.folderName.value;
    if (folder) {
      return `${API_BASE}/assets/sources/${folder}/full.mp4`;
    }
  }
  return null;
});

const player = useStreamedHookPlayer({
  apiBase: () => API_BASE,
  videoEl: modalVideoPlayer,
  audioEl: modalAudioPlayer,
  fullscreenEl: stageContainerRef,
  isScrubbing: () => isDeckScrubbing.value,
  isAdjustingBounds: () =>
    Boolean(
      isSliderInteracting.value ||
      timingSliderRef.value?.dragMode ||
      isTimingStepDebouncing.value
    ),
  autoplay: () => Boolean(props.modelValue && currentHook.value),
  enablePrefetch: true
});

const readDeckCurrentTime = (): number =>
  deckScrubPreviewTime.value ?? player.relativeTime.value;

const readModalCurrentTime = (): number => player.currentAbsoluteTime.value;

const isStreamedMode = computed(() => player.isStreamed.value);
const effectiveVideoDuration = computed(() => {
  const storeDur = Number(state.videoDuration.value);
  if (Number.isFinite(storeDur) && storeDur > 0) return storeDur;
  const playerDur = player.mediaDuration.value;
  if (Number.isFinite(playerDur) && playerDur > 0) return playerDur;
  const elDur = Number(modalVideoPlayer.value?.duration);
  if (Number.isFinite(elDur) && elDur > 0) return elDur;
  return 0;
});
const maxBoundaryDuration = computed(() => {
  if (effectiveVideoDuration.value > 0) {
    return Math.floor(effectiveVideoDuration.value);
  }
  const curEnd = currentHook.value ? Math.ceil(currentHook.value.end) : 0;
  return Math.max(curEnd + 300, 3600);
});
const timecodeMask = computed(() =>
  effectiveVideoDuration.value >= 3600 ? 'h:mm:ss' : 'mm:ss'
);

const modalVideoUrl = computed(() => player.videoSrc.value);
const hasVideoError = computed(() => Boolean(player.error.value));
const modalCurrentTime = player.currentAbsoluteTime;

const resolvedPosterUrl = computed(() => {
  if (props.posterUrl) return props.posterUrl;
  const hookThumb = resolveSourceThumbnailUrl(
    currentHook.value?.thumbnail_url,
    API_BASE
  );
  if (hookThumb) return hookThumb;
  return state.videoThumbnailUrl?.value ?? null;
});

const streamBadgeLabel = computed(() => {
  if (player.streamMode.value === 'local') return '1080p Local';
  if (
    player.streamMode.value === 'dash' ||
    player.streamMode.value === 'muxed'
  ) {
    const height = Number(player.streamInfo.value?.height);
    if (Number.isFinite(height) && height > 0) {
      return `${Math.round(height)}p Stream`;
    }
    return 'Stream';
  }
  return '';
});

const youtubeWatchHref = computed(() => {
  const vid = resolvedVideoId.value;
  if (!vid) return null;
  return `https://www.youtube.com/watch?v=${encodeURIComponent(vid)}&t=${Math.floor(effectiveStartSec.value)}s`;
});

const isDeckVisible = computed(
  () =>
    !player.isPlaying.value ||
    isDeckPointerVisible.value ||
    isDeckScrubbing.value ||
    isDeckFocused.value
);

function resetDeckHideTimer() {
  isDeckPointerVisible.value = true;
  if (deckHideTimer) {
    clearTimeout(deckHideTimer);
    deckHideTimer = null;
  }
  if (
    player.isPlaying.value &&
    !isDeckScrubbing.value &&
    !isDeckFocused.value
  ) {
    deckHideTimer = setTimeout(() => {
      if (!isDeckScrubbing.value && !isDeckFocused.value) {
        isDeckPointerVisible.value = false;
      }
    }, 2500);
  }
}

function triggerCenterFlash() {
  showCenterFlash.value = true;
  if (centerFlashTimer) clearTimeout(centerFlashTimer);
  centerFlashTimer = setTimeout(() => {
    showCenterFlash.value = false;
  }, 350);
}

function onStageMouseMove() {
  resetDeckHideTimer();
}

function onStageMouseLeave() {
  if (
    player.isPlaying.value &&
    !isDeckScrubbing.value &&
    !isDeckFocused.value
  ) {
    isDeckPointerVisible.value = false;
  }
}

function onDeckFocusChange(focused: boolean) {
  isDeckFocused.value = focused;
  if (focused) {
    isDeckPointerVisible.value = true;
    if (deckHideTimer) {
      clearTimeout(deckHideTimer);
      deckHideTimer = null;
    }
  } else {
    resetDeckHideTimer();
  }
}

function handleStageTogglePlay() {
  player.togglePlay();
  triggerCenterFlash();
  resetDeckHideTimer();
}

function onDeckSeek(relSec: number) {
  if (isStreamedMode.value && isDeckScrubbing.value) {
    deckScrubPreviewTime.value = relSec;
  } else {
    player.seekRelative(
      relSec,
      isStreamedMode.value ? { resume: player.isPlaying.value } : undefined
    );
  }
  resetDeckHideTimer();
}

function onDeckScrubStart() {
  isDeckScrubbing.value = true;
  isDeckPointerVisible.value = true;
  wasPlayingBeforeDeckScrub = consumeResumeIntent();
  if (isStreamedMode.value) {
    deckScrubPreviewTime.value = player.relativeTime.value;
    if (wasPlayingBeforeDeckScrub) {
      player.pause();
    }
  }
  resetDeckHideTimer();
}

function onDeckScrubEnd() {
  const pendingRel = deckScrubPreviewTime.value;
  const shouldResume = wasPlayingBeforeDeckScrub;
  wasPlayingBeforeDeckScrub = false;
  deckScrubPreviewTime.value = null;
  isDeckScrubbing.value = false;
  if (isStreamedMode.value && pendingRel !== null) {
    player.seekRelative(pendingRel, { resume: shouldResume });
  }
  resetDeckHideTimer();
}

function handleDeckToggleMute() {
  player.toggleMute();
  resetDeckHideTimer();
}

function onDeckSetVolume(newVol: number) {
  player.setVolume(newVol);
  resetDeckHideTimer();
}

function onNativeVolumeChange() {
  player.syncFromNativeVolume();
}

const isSaved = computed(() => {
  const target = props.hook ?? currentHook.value;
  if (!target) return false;
  return state.savedHooks.value.some(
    (h: Hook) =>
      Math.abs(h.start - target.start) < 0.1 &&
      Math.abs(h.end - target.end) < 0.1
  );
});

// Backward compatibility & delegation for TwoTierTimingSlider
const modalHookSliderRef = computed(
  () => timingSliderRef.value?.modalHookSliderRef ?? null
);
const dragMode = computed(() => timingSliderRef.value?.dragMode ?? null);
const dragInitialStart = computed(
  () => timingSliderRef.value?.dragInitialStart ?? 0
);
const dragInitialEnd = computed(
  () => timingSliderRef.value?.dragInitialEnd ?? 0
);
const microWindowStart = computed({
  get: () => timingSliderRef.value?.microWindowStart ?? 0,
  set: v => {
    if (timingSliderRef.value) timingSliderRef.value.microWindowStart = v;
  }
});
const microWindowEnd = computed({
  get: () => timingSliderRef.value?.microWindowEnd ?? 100,
  set: v => {
    if (timingSliderRef.value) timingSliderRef.value.microWindowEnd = v;
  }
});
const edgeScrollDirection = computed(
  () => timingSliderRef.value?.edgeScrollDirection ?? 0
);

function updateMicroWindow(start: number, end: number, padding = 30) {
  timingSliderRef.value?.updateMicroWindow?.(start, end, padding);
}

function startDrag(
  mode: 'start' | 'end',
  initialStart?: number,
  initialEnd?: number
) {
  timingSliderRef.value?.startDrag?.(mode, initialStart, initialEnd);
}

function stopDragging() {
  timingSliderRef.value?.stopDragging?.();
}

function stepEdgeAutoScroll(timestamp: number) {
  timingSliderRef.value?.stepEdgeAutoScroll?.(timestamp);
}

function cancelPendingTimingStep() {
  if (timingStepTimer) {
    clearTimeout(timingStepTimer);
    timingStepTimer = null;
  }
  pendingStepMode = null;
  isTimingStepDebouncing.value = false;
  wasPlayingBeforeStep = false;
  stepInitialStart = null;
  stepInitialEnd = null;
}

function consumeResumeIntent(): boolean {
  const shouldResume = isTimingStepDebouncing.value
    ? wasPlayingBeforeStep
    : player.isPlaying.value;
  cancelPendingTimingStep();
  return shouldResume;
}

function getCurrentPlaybackTime(): number {
  const vid = modalVideoPlayer.value;
  if (
    !isStreamedMode.value &&
    player.isPlaying.value &&
    vid &&
    !vid.seeking &&
    (vid.readyState > 0 || vid.currentTime > 0)
  ) {
    return vid.currentTime;
  }
  return player.currentAbsoluteTime.value;
}

function resetTransientInteractionState() {
  cancelPendingTimingStep();
  deckScrubPreviewTime.value = null;
  isDeckScrubbing.value = false;
  isSliderInteracting.value = false;
  wasPlayingBeforeDeckScrub = false;
  wasPlayingBeforeTimingDrag = false;
}

function commitTimingSeek(mode: 'start' | 'end', shouldResume: boolean) {
  if (!currentHook.value) return;
  const start = effectiveStartSec.value;
  if (mode === 'start') {
    player.seekAbsolute(start, { resume: shouldResume });
    return;
  }

  const end = effectiveEndSec.value;
  const cur = getCurrentPlaybackTime();
  if (cur >= start && cur < end) {
    player.currentAbsoluteTime.value = cur;
    if (shouldResume && !player.isPlaying.value) {
      void player.play();
    }
    return;
  }

  player.seekAbsolute(start, { resume: shouldResume });
}

function prefetchIfWindowExtended(
  initialStart: number,
  initialEnd: number,
  nextStart: number,
  nextEnd: number
) {
  if (
    isStreamedMode.value &&
    (nextStart < initialStart || nextEnd > initialEnd)
  ) {
    player.requestPrefetch(nextStart, nextEnd);
  }
}

const signalBadges = computed(() =>
  resolveDiscoverySignalBadges(currentHook.value?.signal_badges)
);

const hookSummary = computed(() =>
  currentHook.value ? resolveHookSummaryText(currentHook.value) : null
);

function applyHookStart(nextStartSec: number): number {
  if (!currentHook.value) return 0;
  const snapped = snapToWholeSecond(nextStartSec);
  const maxStart = Math.max(0, effectiveEndSec.value - 1);
  const clamped = Math.min(snapped, maxStart);
  currentHook.value.start = clamped + state.startSafetyBuffer.value;
  startInputStr.value = formatTimecode(clamped);
  player.updateBounds(effectiveStartSec.value, effectiveEndSec.value, {
    clampCurrentTime: false
  });
  return clamped;
}

function applyHookEnd(nextEndSec: number): number {
  if (!currentHook.value) return 0;
  const minEnd = Math.min(
    maxBoundaryDuration.value,
    effectiveStartSec.value + 1
  );
  const maxTotal = Math.max(minEnd, maxBoundaryDuration.value);
  const clamped = Math.min(
    maxTotal,
    Math.max(minEnd, snapToWholeSecond(nextEndSec))
  );
  currentHook.value.end = clamped;
  endInputStr.value = formatTimecode(clamped);
  player.updateBounds(effectiveStartSec.value, effectiveEndSec.value, {
    clampCurrentTime: false
  });
  return clamped;
}

function onSliderDragStart() {
  isSliderInteracting.value = true;
  wasPlayingBeforeTimingDrag = consumeResumeIntent();
  if (isStreamedMode.value && wasPlayingBeforeTimingDrag) {
    player.pause();
  }
}

function onSliderUpdateStart(newStart: number) {
  applyHookStart(newStart);
}

function onSliderUpdateEnd(newEnd: number) {
  applyHookEnd(newEnd);
}

function onSliderDragEnd(payload: {
  mode: 'start' | 'end';
  initialStart: number;
  initialEnd: number;
  start: number;
  end: number;
}) {
  isSliderInteracting.value = false;
  const shouldResume = wasPlayingBeforeTimingDrag;
  wasPlayingBeforeTimingDrag = false;
  if (modalVideoPlayer.value) {
    commitTimingSeek(payload.mode, shouldResume);
  }
  prefetchIfWindowExtended(
    payload.initialStart,
    payload.initialEnd,
    payload.start,
    payload.end
  );
}

function formatHookDuration(start: number, end: number) {
  const diff = Math.abs(end - start);
  if (diff < 60) return `(${Math.floor(diff)}s)`;
  const m = Math.floor(diff / 60);
  const s = Math.floor(diff % 60);
  if (s === 0) return `(${m}m)`;
  return `(${m}m ${s}s)`;
}

function formatTimecode(sec: number): string {
  const safeSec = snapToWholeSecond(sec);
  const h = Math.floor(safeSec / 3600);
  const m = Math.floor((safeSec % 3600) / 60);
  const s = safeSec % 60;
  if (h > 0) {
    return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

function parseTimeInput(rawStr: string): number | null {
  const trimmed = rawStr.trim();
  if (!trimmed) return null;
  const parts = trimmed.split(':');
  if (parts.length === 1) {
    const val = Number(trimmed);
    return Number.isFinite(val) && val >= 0 ? snapToWholeSecond(val) : null;
  }
  if (parts.length !== 2 && parts.length !== 3) return null;
  if (parts.some(p => !p)) return null;

  const nums = parts.map(Number);
  const lastIdx = nums.length - 1;
  const seconds = nums[lastIdx];
  const leading = nums.slice(0, lastIdx);
  if (
    seconds === undefined ||
    !Number.isFinite(seconds) ||
    seconds < 0 ||
    seconds >= 60 ||
    leading.some(n => !Number.isInteger(n) || n < 0)
  ) {
    return null;
  }
  if (nums.length === 3 && nums[1]! >= 60) {
    return null;
  }
  const totalSec =
    nums.length === 3
      ? nums[0]! * 3600 + nums[1]! * 60 + seconds
      : nums[0]! * 60 + seconds;
  return snapToWholeSecond(totalSec);
}

function toggleSaveHook() {
  const target = props.hook ?? currentHook.value;
  if (!target) return;
  if (isSaved.value) {
    emit('removeSavedHook', target);
  } else {
    emit('saveHook', target);
  }
}

function restoreModalVolume(el: HTMLVideoElement | null) {
  if (el) {
    el.volume = player.volume.value;
    el.muted = player.streamMode.value === 'dash' ? true : player.isMuted.value;
  }
  player.applyMediaVolume();
}

function resetToDefaultDuration() {
  if (
    currentHook.value &&
    currentHook.value.originalStart !== undefined &&
    currentHook.value.originalEnd !== undefined
  ) {
    const shouldResume = consumeResumeIntent();
    currentHook.value.start = currentHook.value.originalStart;
    currentHook.value.end = currentHook.value.originalEnd;
    const nextStart = effectiveStartSec.value;
    const nextEnd = effectiveEndSec.value;
    startInputStr.value = formatTimecode(nextStart);
    endInputStr.value = formatTimecode(nextEnd);
    player.updateBounds(nextStart, nextEnd, { clampCurrentTime: false });
    updateMicroWindow(nextStart, nextEnd);
    if (modalVideoPlayer.value) {
      player.seekAbsolute(nextStart, { resume: shouldResume });
    }
  }
}

function onTimeInputChange(mode: 'start' | 'end') {
  if (!currentHook.value) return;
  const shouldResume = consumeResumeIntent();

  const str = mode === 'start' ? startInputStr.value : endInputStr.value;
  const parsed = parseTimeInput(str);

  if (parsed === null) {
    if (mode === 'start') {
      startInputStr.value = formatTimecode(effectiveStartSec.value);
    } else {
      endInputStr.value = formatTimecode(effectiveEndSec.value);
    }
    return;
  }

  const initialStart = effectiveStartSec.value;
  const initialEnd = effectiveEndSec.value;
  if (mode === 'start') {
    applyHookStart(parsed);
  } else {
    applyHookEnd(parsed);
  }
  updateMicroWindow(effectiveStartSec.value, effectiveEndSec.value);
  if (modalVideoPlayer.value) {
    commitTimingSeek(mode, shouldResume);
  }
  prefetchIfWindowExtended(
    initialStart,
    initialEnd,
    effectiveStartSec.value,
    effectiveEndSec.value
  );
}

function onTimeInputStep(mode: 'start' | 'end', delta: number) {
  if (!currentHook.value) return;

  if (!isTimingStepDebouncing.value) {
    wasPlayingBeforeStep = player.isPlaying.value;
    stepInitialStart = effectiveStartSec.value;
    stepInitialEnd = effectiveEndSec.value;
    isTimingStepDebouncing.value = true;
    if (isStreamedMode.value && wasPlayingBeforeStep) {
      player.pause();
    }
  }

  if (mode === 'start') {
    applyHookStart(effectiveStartSec.value + delta);
  } else {
    applyHookEnd(effectiveEndSec.value + delta);
  }
  updateMicroWindow(effectiveStartSec.value, effectiveEndSec.value);

  pendingStepMode = mode;
  if (timingStepTimer) {
    clearTimeout(timingStepTimer);
  }
  timingStepTimer = setTimeout(() => {
    timingStepTimer = null;
    const commitMode = pendingStepMode ?? mode;
    const shouldResume = wasPlayingBeforeStep;
    const initialStart = stepInitialStart;
    const initialEnd = stepInitialEnd;
    pendingStepMode = null;
    isTimingStepDebouncing.value = false;
    wasPlayingBeforeStep = false;
    stepInitialStart = null;
    stepInitialEnd = null;
    if (modalVideoPlayer.value) {
      commitTimingSeek(commitMode, shouldResume);
    }
    if (initialStart !== null && initialEnd !== null) {
      prefetchIfWindowExtended(
        initialStart,
        initialEnd,
        effectiveStartSec.value,
        effectiveEndSec.value
      );
    }
  }, TIMING_STEP_DEBOUNCE_MS);
}

function buildHookBoundsUpdate(): HookBoundsPersistencePayload | null {
  if (!props.hook || !currentHook.value) return null;
  const payload: HookBoundsPersistencePayload = {
    previousStart: props.hook.start,
    previousEnd: props.hook.end,
    start: currentHook.value.start,
    end: currentHook.value.end,
    originalStart: currentHook.value.originalStart ?? props.hook.start,
    originalEnd: currentHook.value.originalEnd ?? props.hook.end
  };
  const hookId = props.hook._id ?? props.hook.id;
  if (hookId) {
    payload.hookId = hookId;
  }
  return payload;
}

function closeModal() {
  isConfirmingReplace.value = false;
  emit('update:modelValue', false);
}

function cancelReplaceConfirm() {
  isConfirmingReplace.value = false;
}

async function handleGoToEditor() {
  if (!currentHook.value || !props.hook) return;

  if (willReplaceReadyClip.value) {
    showAdjustDuration.value = false;
    isConfirmingReplace.value = true;
    await nextTick();
    replaceCancelBtnRef.value?.focus();
    return;
  }

  if (hasDraftTimingChanges.value) {
    const boundsUpdate = buildHookBoundsUpdate();
    emit(
      'openInEditor',
      { ...currentHook.value },
      boundsUpdate ? { hookBoundsUpdate: boundsUpdate } : undefined
    );
    closeModal();
    return;
  }

  emit('openInEditor', props.hook);
  closeModal();
}

function confirmReplaceAndOpenEditor() {
  if (!currentHook.value || !props.hook) return;
  const boundsUpdate = buildHookBoundsUpdate();
  emit(
    'openInEditor',
    { ...currentHook.value },
    {
      replaceClipId: existingReadyClip.value?.clip_id ?? null,
      hookBoundsUpdate: boundsUpdate
    }
  );
  closeModal();
}

function handleClickOutsideTiming(e: MouseEvent) {
  if (!showAdjustDuration.value || dragMode.value) return;
  const target = e.target as Node;
  if (
    timingPanelRef.value &&
    !timingPanelRef.value.contains(target) &&
    timingTriggerBtnRef.value &&
    !timingTriggerBtnRef.value.contains(target)
  ) {
    showAdjustDuration.value = false;
  }
}

function handleModalKeydown(e: KeyboardEvent) {
  if (!props.modelValue || !currentHook.value) return;

  const target = e.target as HTMLElement | null;
  if (
    target &&
    (target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable)
  ) {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (isConfirmingReplace.value) {
        isConfirmingReplace.value = false;
      } else {
        closeModal();
      }
    }
    return;
  }

  if (e.key === 'Escape') {
    e.preventDefault();
    if (isConfirmingReplace.value) {
      isConfirmingReplace.value = false;
    } else {
      closeModal();
    }
    return;
  }

  if (target?.getAttribute?.('role') === 'slider') {
    return;
  }

  if (e.ctrlKey || e.metaKey || e.altKey) {
    return;
  }

  if (e.key === ' ' || e.code === 'Space') {
    if (target?.tagName === 'BUTTON' || target?.tagName === 'A') return;
    e.preventDefault();
    handleStageTogglePlay();
  } else if (e.key === 'ArrowLeft') {
    e.preventDefault();
    player.seekAbsolute(
      player.currentAbsoluteTime.value - 5,
      isStreamedMode.value ? { resume: player.isPlaying.value } : undefined
    );
    resetDeckHideTimer();
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    player.seekAbsolute(
      player.currentAbsoluteTime.value + 5,
      isStreamedMode.value ? { resume: player.isPlaying.value } : undefined
    );
    resetDeckHideTimer();
  } else if (e.key === 'm' || e.key === 'M') {
    e.preventDefault();
    handleDeckToggleMute();
  } else if (e.key === 'f' || e.key === 'F') {
    e.preventDefault();
    player.toggleFullscreen();
  }
}

function buildActiveSourceKey(
  videoId: string | null | undefined,
  localVideoUrl: string | null | undefined
): string | null {
  const local = (localVideoUrl ?? '').trim();
  if (local) return `local:${local}`;
  const vid = (videoId ?? '').trim();
  if (vid) return `stream:${vid}`;
  return null;
}

let lastBoundHook: Hook | null | undefined;
let lastOpenedSourceKey: string | null = null;

watch(
  [
    () => props.modelValue,
    () => props.hook,
    resolvedVideoId,
    resolvedLocalVideoUrl
  ],
  ([isOpen, newHook, videoId, localVideoUrl]) => {
    const hookChanged = newHook !== lastBoundHook;
    if (hookChanged) {
      lastBoundHook = newHook;
      isConfirmingReplace.value = false;
      resetTransientInteractionState();
      currentHook.value = cloneHookDraft(newHook);
      if (currentHook.value) {
        const nextStart = effectiveStartSec.value;
        const nextEnd = effectiveEndSec.value;
        startInputStr.value = formatTimecode(nextStart);
        endInputStr.value = formatTimecode(nextEnd);
        updateMicroWindow(nextStart, nextEnd);
        activeModalTab.value = 'breakdown';
      } else {
        showAdjustDuration.value = false;
        activeModalTab.value = 'breakdown';
      }
    }

    if (!isOpen || !newHook) {
      lastOpenedSourceKey = null;
      lastBoundHook = undefined;
      isConfirmingReplace.value = false;
      hasVideoFrame.value = false;
      resetTransientInteractionState();
      player.close();
      if (deckHideTimer) {
        clearTimeout(deckHideTimer);
        deckHideTimer = null;
      }
      if (centerFlashTimer) {
        clearTimeout(centerFlashTimer);
        centerFlashTimer = null;
      }
      return;
    }

    const nextSourceKey = buildActiveSourceKey(videoId, localVideoUrl);
    const sameOpenSource =
      nextSourceKey !== null && nextSourceKey === lastOpenedSourceKey;
    if (!sameOpenSource) {
      hasVideoFrame.value = false;
    }
    lastOpenedSourceKey = nextSourceKey;
    isDeckPointerVisible.value = true;
    void player.openHook(
      videoId,
      effectiveStartSec.value,
      effectiveEndSec.value,
      { localVideoUrl }
    );
  },
  { immediate: true }
);

watch(
  [effectiveStartSec, effectiveEndSec],
  ([nextStart, nextEnd]) => {
    if (!props.modelValue || !currentHook.value) return;
    player.updateBounds(nextStart, nextEnd);
  },
  { flush: 'post' }
);

watch(willReplaceReadyClip, val => {
  if (!val) {
    isConfirmingReplace.value = false;
  }
});

watch(
  showAdjustDuration,
  val => {
    if (val && currentHook.value) {
      updateMicroWindow(effectiveStartSec.value, effectiveEndSec.value);
    } else if (!val) {
      isSliderInteracting.value = false;
      wasPlayingBeforeTimingDrag = false;
    }
  },
  { flush: 'post' }
);

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('mousedown', handleClickOutsideTiming);
    window.addEventListener('keydown', handleModalKeydown);
  }
});

onUnmounted(() => {
  cancelPendingTimingStep();
  player.close();
  if (deckHideTimer) {
    clearTimeout(deckHideTimer);
    deckHideTimer = null;
  }
  if (centerFlashTimer) {
    clearTimeout(centerFlashTimer);
    centerFlashTimer = null;
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('mousedown', handleClickOutsideTiming);
    window.removeEventListener('keydown', handleModalKeydown);
  }
});

defineExpose({
  modalHookSliderRef,
  dragMode,
  dragInitialStart,
  dragInitialEnd,
  microWindowStart,
  microWindowEnd,
  edgeScrollDirection,
  startDrag,
  stopDragging,
  stepEdgeAutoScroll,
  updateMicroWindow,
  currentHook,
  showAdjustDuration,
  modalVideoPlayer,
  modalAudioPlayer,
  startInputStr,
  endInputStr,
  activeModalTab,
  modalVideoUrl,
  hasVideoError,
  modalCurrentTime,
  streamMode: player.streamMode,
  toggleSaveHook,
  resetToDefaultDuration,
  restoreModalVolume,
  onTimeInputChange,
  onTimeInputStep,
  retryStream: player.retryStream
});
</script>
