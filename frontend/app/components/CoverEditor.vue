<template>
  <div
    v-if="state"
    class="flex flex-col h-full overflow-hidden p-0 select-none"
  >
    <!-- Header -->
    <div
      class="px-3 py-3 border-b border-white/10 flex items-center justify-between gap-2 shrink-0"
    >
      <div class="flex items-center gap-2.5 min-w-0">
        <div class="flex items-center gap-2 min-w-0">
          <span
            data-testid="cover-status-dot"
            aria-hidden="true"
            class="w-2.5 h-2.5 rounded-full shrink-0 transition-colors"
            :class="
              state.coverEnabled.value ? 'bg-emerald-400' : 'bg-slate-600'
            "
          ></span>
          <h2 class="text-xs font-extrabold text-white tracking-wide truncate">
            Cover Slide
          </h2>
        </div>

        <button
          type="button"
          role="switch"
          data-testid="cover-enabled-toggle"
          aria-label="Toggle Cover Slide"
          :aria-checked="Boolean(state.coverEnabled.value)"
          :title="
            state.coverEnabled.value
              ? 'Disable Cover Slide'
              : 'Enable Cover Slide'
          "
          class="w-7 h-3.5 rounded-full transition-colors duration-200 motion-reduce:transition-none relative shrink-0 cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 after:content-[''] after:absolute after:-inset-y-2 after:-inset-x-1 [@media(pointer:coarse)]:after:-inset-y-3.5 [@media(pointer:coarse)]:after:-inset-x-2"
          :class="
            state.coverEnabled.value
              ? 'bg-emerald-500 hover:bg-emerald-400 active:bg-emerald-600'
              : 'bg-white/20 hover:bg-white/30 active:bg-white/25'
          "
          @click="state.toggleCover()"
        >
          <span
            data-testid="cover-enabled-switch-thumb"
            aria-hidden="true"
            class="pointer-events-none absolute top-0.5 left-0.5 w-2.5 h-2.5 rounded-full bg-white transition-transform duration-200 motion-reduce:transition-none shadow-sm"
            :class="
              state.coverEnabled.value ? 'translate-x-3.5' : 'translate-x-0'
            "
          ></span>
        </button>
      </div>

      <div class="flex items-center gap-2 shrink-0">
        <div
          data-testid="cover-autosave-status"
          aria-live="polite"
          class="text-[10px] font-medium flex items-center gap-1.5 transition-colors"
          :class="
            state.isSessionSaving?.value ? 'text-slate-200' : 'text-slate-400'
          "
        >
          <Icon
            v-if="state.isSessionSaving?.value"
            name="ri:loader-4-line"
            aria-hidden="true"
            class="text-xs animate-spin motion-reduce:animate-none"
          />
          <span>{{
            state.isSessionSaving?.value ? 'Saving...' : 'Saved'
          }}</span>
        </div>

        <div class="h-3.5 w-px bg-white/10" aria-hidden="true"></div>

        <button
          type="button"
          data-testid="cover-close-btn"
          aria-label="Close Cover Slide panel"
          title="Close"
          class="text-slate-400 hover:text-white p-1 hover:bg-white/5 transition-colors cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-emerald-400"
          @click="emit('close')"
        >
          <Icon name="ri:close-line" aria-hidden="true" class="text-sm" />
        </button>
      </div>
    </div>

    <!-- Top-Level Segmented Tabs (Cover | Styling) -->
    <div
      v-if="state.coverEnabled.value"
      role="tablist"
      aria-label="Cover Slide sections"
      data-testid="cover-main-tabs"
      class="grid grid-cols-2 border border-white/10 bg-black/30 p-1 gap-1 shrink-0 mx-3 mt-3"
    >
      <button
        v-for="(tab, index) in MAIN_TABS"
        :id="`cover-main-tab-${tab.id}`"
        :key="tab.id"
        :ref="el => setMainTabRef(index, el)"
        type="button"
        role="tab"
        :data-testid="`cover-main-tab-${tab.id}`"
        :aria-selected="activeMainTab === tab.id"
        :aria-controls="`cover-main-panel-${tab.id}`"
        :tabindex="activeMainTab === tab.id ? 0 : -1"
        class="py-1.5 px-2 text-[9px] font-bold uppercase tracking-wider transition-colors flex items-center justify-center gap-1 border cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-emerald-400"
        :class="
          activeMainTab === tab.id
            ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50 font-extrabold'
            : 'border-transparent text-slate-400 hover:text-white hover:bg-white/5'
        "
        @click="activeMainTab = tab.id"
        @keydown="
          handleTablistKeydown(
            $event,
            index,
            MAIN_TABS,
            mainTabRefs,
            selectMainTab
          )
        "
      >
        <span>{{ tab.label }}</span>
        <span
          v-if="
            tab.id === 'styling' && state.coverTextOverlays.value.length > 0
          "
          class="text-[9px] font-mono tabular-nums opacity-75"
          >({{ state.coverTextOverlays.value.length }})</span
        >
      </button>
    </div>

    <!-- Panel Body -->
    <template v-if="state.coverEnabled.value">
      <!-- COVER TAB -->
      <div
        v-if="activeMainTab === 'cover'"
        id="cover-main-panel-cover"
        role="tabpanel"
        aria-labelledby="cover-main-tab-cover"
        class="cover-editor-scroll flex-1 min-h-0 overflow-y-auto p-3 custom-scrollbar space-y-3"
      >
        <!-- 0. Cover Frame Preview & Metadata Card -->
        <div
          data-testid="cover-frame-preview-card"
          class="border border-white/10 bg-black/30 p-3 flex items-center gap-3"
        >
          <div
            data-testid="cover-frame-preview-frame"
            :aria-busy="Boolean(state.isCapturingCover.value)"
            class="relative w-14 aspect-[9/16] shrink-0 rounded-none border bg-black overflow-hidden flex items-center justify-center"
            :class="
              !state.coverUrl.value && hasCoverFrameLoadError
                ? 'border-red-400/35'
                : 'border-white/15'
            "
          >
            <template v-if="state.coverUrl.value">
              <img
                data-testid="cover-frame-preview-image"
                :src="state.coverUrl.value"
                alt="Captured cover frame"
                width="56"
                height="100"
                class="w-full h-full object-cover select-none pointer-events-none block"
                :style="coverFramePreviewImageStyle"
                @error="handleCoverFramePreviewError"
              />
              <div
                v-if="coverFramePreviewDim > 0"
                data-testid="cover-frame-preview-dim"
                aria-hidden="true"
                class="absolute inset-0 pointer-events-none"
                :style="{
                  backgroundColor: `rgba(0, 0, 0, ${coverFramePreviewDim / 100})`
                }"
              ></div>
            </template>
            <div
              v-else-if="hasCoverFrameLoadError"
              data-testid="cover-frame-preview-error"
              class="flex flex-col items-center justify-center gap-1 px-1 text-center text-red-300"
            >
              <Icon
                name="ri:error-warning-line"
                class="text-sm text-red-400"
                aria-hidden="true"
              />
              <span
                class="text-[8px] font-bold uppercase tracking-wider leading-tight text-red-300"
              >
                Load Error
              </span>
            </div>
            <div
              v-else
              data-testid="cover-frame-preview-empty"
              class="flex flex-col items-center justify-center gap-1 px-1 text-center text-slate-400"
            >
              <Icon
                name="ri:image-add-line"
                class="text-sm text-slate-400"
                aria-hidden="true"
              />
              <span
                class="text-[8px] font-bold uppercase tracking-wider leading-tight text-slate-400"
              >
                No Frame
              </span>
            </div>

            <div
              v-if="state.isCapturingCover.value"
              data-testid="cover-frame-preview-loading"
              role="status"
              aria-label="Capturing cover frame"
              class="absolute inset-0 bg-black/65 flex items-center justify-center"
            >
              <Icon
                name="ri:loader-4-line"
                aria-hidden="true"
                class="text-base text-emerald-300 animate-spin motion-reduce:animate-none"
              />
            </div>
          </div>

          <div class="min-w-0 flex-1 space-y-1.5">
            <div class="flex items-center justify-between gap-2">
              <p
                data-testid="cover-frame-preview-title"
                class="text-xs font-bold text-white truncate"
              >
                {{
                  state.coverUrl.value
                    ? 'Cover Frame'
                    : hasCoverFrameLoadError
                      ? 'Frame Unavailable'
                      : 'No Cover Frame'
                }}
              </p>
              <button
                v-if="state.coverUrl.value"
                type="button"
                data-testid="cover-reset-btn"
                aria-label="Reset Cover Slide"
                title="Reset Cover Slide"
                :disabled="state.isCapturingCover.value"
                class="shrink-0 text-[9px] font-bold uppercase tracking-wider text-slate-400 hover:text-red-400 hover:underline underline-offset-2 active:opacity-75 active:translate-y-px disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-emerald-400"
                @click="state.deleteCover()"
              >
                Reset
              </button>
            </div>

            <p
              v-if="state.coverUrl.value"
              data-testid="cover-frame-preview-timestamp"
              class="text-[10px] font-mono tabular-nums text-emerald-300"
            >
              Captured at
              {{ Number(state.coverScreenshotTime.value || 0).toFixed(1) }}s
            </p>
            <p
              v-else-if="hasCoverFrameLoadError"
              data-testid="cover-frame-preview-error-message"
              role="alert"
              class="text-[10px] text-red-300 leading-snug"
            >
              Could not load frame. Capture a new frame below.
            </p>
            <p
              v-else
              data-testid="cover-frame-preview-hint"
              class="text-[10px] text-slate-400 leading-snug"
            >
              Capture a frame below to start
            </p>

            <div
              v-if="coverFramePreviewChips.length > 0"
              data-testid="cover-frame-preview-chips"
              class="flex items-center gap-1.5 flex-wrap pt-0.5"
            >
              <span
                v-for="chip in coverFramePreviewChips"
                :key="chip"
                data-testid="cover-frame-preview-chip"
                class="text-[9px] font-bold uppercase tracking-wider bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 px-1.5 py-0.5 tabular-nums whitespace-nowrap"
              >
                {{ chip }}
              </span>
            </div>
          </div>
        </div>

        <!-- 1. Frame & Timing Card -->
        <div
          data-testid="cover-frame-timing-section"
          class="border border-white/10 bg-black/25 p-3 space-y-3"
        >
          <div class="flex items-center justify-between gap-2">
            <span
              class="text-[9px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5"
            >
              <Icon
                name="ri:film-line"
                class="text-xs text-emerald-400"
                aria-hidden="true"
              />
              Frame &amp; Timing
            </span>
          </div>

          <!-- Frame Action Bar (Neutral 3-Column Strip; Current Frame turns emerald in pick mode) -->
          <div class="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              data-testid="cover-pick-frame-btn"
              :aria-pressed="Boolean(state.isPickingCoverFrame?.value)"
              class="min-w-0 h-8 px-2 border text-[9px] font-bold uppercase tracking-wider transition-colors flex items-center justify-center gap-1 cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-emerald-400"
              :class="
                state.isPickingCoverFrame?.value
                  ? 'border-white/35 bg-white/15 text-white hover:bg-white/20'
                  : 'border-white/15 bg-white/5 text-slate-200 hover:text-white hover:bg-white/10'
              "
              @click="state.togglePickFromVideo()"
            >
              <Icon
                :name="
                  state.isPickingCoverFrame?.value
                    ? 'ri:close-circle-line'
                    : 'ri:vidicon-line'
                "
                aria-hidden="true"
                class="text-xs shrink-0"
              />
              <span class="truncate">{{
                state.isPickingCoverFrame?.value
                  ? 'Cancel Pick'
                  : 'Pick from Video'
              }}</span>
            </button>

            <button
              type="button"
              data-testid="cover-random-frame-btn"
              :disabled="state.isCapturingCover.value"
              class="min-w-0 h-8 px-2 border border-white/15 bg-white/5 text-slate-200 hover:text-white hover:bg-white/10 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-1 cursor-pointer text-[9px] font-bold uppercase tracking-wider focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-emerald-400"
              @click="state.captureScreenshot()"
            >
              <Icon
                :name="
                  state.isCapturingCover.value
                    ? 'ri:loader-4-line'
                    : 'ri:refresh-line'
                "
                aria-hidden="true"
                class="text-xs shrink-0"
                :class="{
                  'animate-spin motion-reduce:animate-none':
                    state.isCapturingCover.value
                }"
              />
              <span class="truncate">Random Frame</span>
            </button>

            <button
              type="button"
              data-testid="cover-current-frame-btn"
              :disabled="state.isCapturingCover.value"
              class="min-w-0 h-8 px-2 border disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-1 cursor-pointer text-[9px] font-bold uppercase tracking-wider focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-emerald-400"
              :class="
                state.isPickingCoverFrame?.value
                  ? 'border-emerald-400 bg-emerald-400 text-black hover:bg-emerald-300 font-extrabold'
                  : 'border-white/15 bg-white/5 text-slate-200 hover:text-white hover:bg-white/10'
              "
              @click="state.captureScreenshot(state.videoTime.value)"
            >
              <Icon
                :name="
                  state.isCapturingCover.value
                    ? 'ri:loader-4-line'
                    : 'ri:focus-3-line'
                "
                aria-hidden="true"
                class="text-xs shrink-0"
                :class="{
                  'animate-spin motion-reduce:animate-none':
                    state.isCapturingCover.value
                }"
              />
              <span class="truncate">Current Frame</span>
            </button>
          </div>

          <div
            v-if="state.isPickingCoverFrame?.value"
            class="border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-1.5 text-[10px] text-emerald-200"
          >
            Scrub the timeline to find a frame, then click Current Frame.
          </div>

          <!-- Duration Control (Unified 0.5s - 5.0s, step 0.1) -->
          <div class="pt-2.5 border-t border-white/10 space-y-1">
            <div class="flex items-center justify-between gap-2">
              <label
                for="cover-duration-range"
                class="text-[9px] font-bold uppercase tracking-wider text-slate-400 cursor-pointer"
                >Duration</label
              >
              <div
                class="flex items-center gap-0.5 text-[10px] font-mono font-bold tabular-nums text-emerald-300 bg-emerald-500/10 border border-emerald-400/25 px-1.5 py-0.5 focus-within:border-emerald-400"
              >
                <input
                  id="cover-duration-input"
                  aria-label="Cover duration in seconds"
                  :value="state.coverDuration.value"
                  type="number"
                  min="0.5"
                  max="5"
                  step="0.1"
                  class="w-9 bg-transparent text-right text-[10px] font-mono tabular-nums text-emerald-300 font-bold focus-visible:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  @input="
                    updateCoverNumberField(
                      $event,
                      state.coverDuration,
                      0.5,
                      5,
                      1
                    )
                  "
                  @change="
                    commitClampedField(
                      $event,
                      state.coverDuration,
                      CoverCompositionCoordinator.clampCoverDuration,
                      true
                    )
                  "
                  @blur="
                    commitClampedField(
                      $event,
                      state.coverDuration,
                      CoverCompositionCoordinator.clampCoverDuration,
                      true
                    )
                  "
                />
                <span class="text-[10px] font-mono font-bold text-emerald-300"
                  >s</span
                >
              </div>
            </div>
            <input
              id="cover-duration-range"
              :value="state.coverDuration.value"
              type="range"
              min="0.5"
              max="5"
              step="0.1"
              :aria-valuetext="`${Number(state.coverDuration.value || 1).toFixed(1)} seconds`"
              class="inspector-range-slider inspector-range-compact"
              :style="coverSliderStyles.duration"
              @input="
                commitClampedField(
                  $event,
                  state.coverDuration,
                  CoverCompositionCoordinator.clampCoverDuration
                )
              "
            />
          </div>

          <!-- Horizontal Position Control -->
          <div
            class="pt-2.5 border-t border-white/10 space-y-1"
            :class="{ 'opacity-60': !state.coverUrl.value }"
          >
            <div class="flex items-center justify-between gap-2">
              <label
                for="cover-xoffset-range"
                class="text-[9px] font-bold uppercase tracking-wider text-slate-400 cursor-pointer"
                >Horizontal Position</label
              >
              <div class="flex items-center gap-2">
                <button
                  v-if="
                    state.coverUrl.value &&
                    Math.round(state.coverXOffset.value) !== 50
                  "
                  type="button"
                  data-testid="cover-xoffset-center-btn"
                  aria-label="Center horizontal position"
                  class="text-[9px] font-bold uppercase tracking-wider text-slate-400 hover:text-emerald-300 transition-colors cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-emerald-400"
                  @click="state.coverXOffset.value = 50"
                >
                  Center
                </button>
                <div
                  class="flex items-center gap-0.5 text-[10px] font-mono font-bold tabular-nums text-emerald-300 bg-emerald-500/10 border border-emerald-400/25 px-1.5 py-0.5 focus-within:border-emerald-400"
                >
                  <input
                    id="cover-xoffset-input"
                    aria-label="Horizontal position percentage"
                    :value="Math.round(state.coverXOffset.value)"
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    :disabled="!state.coverUrl.value"
                    class="w-8 bg-transparent text-right text-[10px] font-mono tabular-nums text-emerald-300 font-bold focus-visible:outline-none disabled:cursor-not-allowed [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    @input="
                      updateCoverNumberField(
                        $event,
                        state.coverXOffset,
                        0,
                        100,
                        0
                      )
                    "
                    @change="
                      commitClampedField(
                        $event,
                        state.coverXOffset,
                        CoverCompositionCoordinator.clampCoverXOffset,
                        true
                      )
                    "
                    @blur="
                      commitClampedField(
                        $event,
                        state.coverXOffset,
                        CoverCompositionCoordinator.clampCoverXOffset,
                        true
                      )
                    "
                  />
                  <span class="text-[10px] font-mono font-bold text-emerald-300"
                    >%</span
                  >
                </div>
              </div>
            </div>
            <input
              id="cover-xoffset-range"
              :value="state.coverXOffset.value"
              type="range"
              min="0"
              max="100"
              step="1"
              :disabled="!state.coverUrl.value"
              :aria-valuetext="`${Math.round(state.coverXOffset.value)} percent`"
              class="inspector-range-slider inspector-range-compact disabled:cursor-not-allowed"
              :style="coverSliderStyles.xOffset"
              @input="
                commitClampedField(
                  $event,
                  state.coverXOffset,
                  CoverCompositionCoordinator.clampCoverXOffset
                )
              "
            />
          </div>
        </div>

        <!-- 2. Backdrop Card -->
        <div
          data-testid="cover-backdrop-section"
          class="border border-white/10 bg-black/25 p-3 space-y-2.5"
        >
          <div class="flex items-center justify-between gap-2">
            <span
              class="text-[9px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5"
            >
              <Icon
                name="ri:contrast-drop-2-line"
                class="text-xs text-emerald-400"
                aria-hidden="true"
              />
              Backdrop
            </span>
            <button
              v-if="
                state.coverBackgroundDim.value > 0 ||
                state.coverBackgroundBlur.value > 0
              "
              type="button"
              data-testid="cover-backdrop-reset-btn"
              aria-label="Reset backdrop adjustments"
              class="text-[9px] font-bold uppercase tracking-wider text-slate-400 hover:text-emerald-300 transition-colors cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-emerald-400"
              @click="resetBackdrop"
            >
              Reset
            </button>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div>
              <div class="flex justify-between items-center mb-1">
                <label
                  for="cover-dim-range"
                  class="text-[9px] font-bold uppercase tracking-wider text-slate-400 cursor-pointer"
                  >Dimming</label
                >
                <span
                  class="text-[10px] font-mono font-bold tabular-nums text-emerald-300 bg-emerald-500/10 border border-emerald-400/25 px-1.5 py-0.5"
                  >{{ Math.round(state.coverBackgroundDim.value) }}%</span
                >
              </div>
              <input
                id="cover-dim-range"
                data-testid="cover-dim-range"
                :value="state.coverBackgroundDim.value"
                type="range"
                min="0"
                max="80"
                step="1"
                :aria-valuetext="`${Math.round(state.coverBackgroundDim.value)} percent`"
                class="inspector-range-slider inspector-range-compact"
                :style="coverSliderStyles.dim"
                @input="
                  commitClampedField(
                    $event,
                    state.coverBackgroundDim,
                    CoverCompositionCoordinator.clampCoverDim
                  )
                "
              />
            </div>

            <div>
              <div class="flex justify-between items-center mb-1">
                <label
                  for="cover-blur-range"
                  class="text-[9px] font-bold uppercase tracking-wider text-slate-400 cursor-pointer"
                  >Blur</label
                >
                <span
                  class="text-[10px] font-mono font-bold tabular-nums text-emerald-300 bg-emerald-500/10 border border-emerald-400/25 px-1.5 py-0.5"
                  >{{ Math.round(state.coverBackgroundBlur.value) }}px</span
                >
              </div>
              <input
                id="cover-blur-range"
                data-testid="cover-blur-range"
                :value="state.coverBackgroundBlur.value"
                type="range"
                min="0"
                max="20"
                step="1"
                :aria-valuetext="`${Math.round(state.coverBackgroundBlur.value)} pixels`"
                class="inspector-range-slider inspector-range-compact"
                :style="coverSliderStyles.blur"
                @input="
                  commitClampedField(
                    $event,
                    state.coverBackgroundBlur,
                    CoverCompositionCoordinator.clampCoverBlur
                  )
                "
              />
            </div>
          </div>
        </div>
      </div>

      <!-- STYLING TAB -->
      <div
        v-else
        id="cover-main-panel-styling"
        role="tabpanel"
        aria-labelledby="cover-main-tab-styling"
        class="flex-1 min-h-0 flex flex-col"
      >
        <template v-if="activeOverlay">
          <!-- Pinned Overlay Switcher & 4-Tab Bar -->
          <div
            data-testid="cover-styling-pinned-header"
            class="shrink-0 space-y-2.5 px-3 pt-3 relative z-30"
          >
            <!-- Compact Overlay Selector Bar -->
            <div
              ref="overlaySwitcherRef"
              data-testid="cover-overlay-switcher"
              class="relative flex items-center gap-2"
            >
              <button
                v-if="hasMultipleOverlays"
                ref="overlayTriggerRef"
                type="button"
                data-testid="cover-overlay-selector-trigger"
                aria-haspopup="listbox"
                :aria-expanded="isOverlayMenuOpen"
                :aria-controls="overlayListboxId"
                :title="activeOverlayFullTitle"
                class="h-8 flex-1 min-w-0 px-2.5 bg-black/25 border text-left transition-colors flex items-center justify-between gap-2 cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-emerald-400"
                :class="
                  isOverlayMenuOpen
                    ? 'border-emerald-400/60 bg-emerald-500/10 text-white'
                    : 'border-white/15 hover:border-white/30 text-slate-200 hover:text-white'
                "
                @click="toggleOverlayMenu"
                @keydown="handleOverlayTriggerKeydown"
              >
                <span class="flex items-center gap-2 min-w-0">
                  <span class="sr-only">Active text overlay: </span>
                  <span
                    aria-hidden="true"
                    class="w-2.5 h-2.5 border border-white/30 shrink-0"
                    :style="{
                      backgroundColor: activeOverlay.color || '#ffffff'
                    }"
                  ></span>
                  <span
                    class="text-[10px] font-mono font-bold text-emerald-300 tabular-nums shrink-0"
                    >#{{ activeOverlayIndex + 1 }}</span
                  >
                  <span
                    class="text-[11px] truncate"
                    :class="
                      hasOverlayText(activeOverlay)
                        ? 'font-semibold text-white'
                        : 'italic text-slate-400'
                    "
                    >{{ formatOverlayPreview(activeOverlay) }}</span
                  >
                </span>
                <span class="flex items-center gap-1.5 shrink-0">
                  <span
                    data-testid="cover-overlay-count"
                    class="text-[10px] font-mono tabular-nums text-slate-400"
                    >{{ activeOverlayIndex + 1 }}/{{
                      state.coverTextOverlays.value.length
                    }}</span
                  >
                  <Icon
                    name="ri:arrow-down-s-line"
                    aria-hidden="true"
                    class="text-sm transition-transform duration-150 motion-reduce:transition-none"
                    :class="
                      isOverlayMenuOpen
                        ? 'rotate-180 text-emerald-300'
                        : 'text-slate-400'
                    "
                  />
                </span>
              </button>

              <div
                v-else
                data-testid="cover-overlay-single-label"
                :title="activeOverlayFullTitle"
                class="h-8 flex-1 min-w-0 px-2.5 bg-black/25 border border-white/10 flex items-center gap-2 text-slate-200"
              >
                <span
                  aria-hidden="true"
                  class="w-2.5 h-2.5 border border-white/30 shrink-0"
                  :style="{ backgroundColor: activeOverlay.color || '#ffffff' }"
                ></span>
                <span
                  class="text-[10px] font-mono font-bold text-emerald-300 tabular-nums shrink-0"
                  >#{{ activeOverlayIndex + 1 }}</span
                >
                <span
                  class="text-[11px] truncate"
                  :class="
                    hasOverlayText(activeOverlay)
                      ? 'font-semibold text-white'
                      : 'italic text-slate-400'
                  "
                  >{{ formatOverlayPreview(activeOverlay) }}</span
                >
              </div>

              <div class="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  data-testid="cover-add-text-btn"
                  class="h-8 px-2.5 flex items-center gap-1 bg-white/5 hover:bg-emerald-500/15 text-slate-200 hover:text-emerald-200 border border-white/15 hover:border-emerald-400/40 text-[9px] font-bold uppercase tracking-wider transition-colors cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-emerald-400"
                  @click="addNewOverlay"
                >
                  <Icon name="ri:add-line" aria-hidden="true" class="text-xs" />
                  <span>Add</span>
                </button>

                <div class="h-4 w-px bg-white/10" aria-hidden="true"></div>

                <button
                  type="button"
                  data-testid="cover-duplicate-overlay-btn"
                  aria-label="Duplicate Text Overlay"
                  title="Duplicate Text Overlay"
                  class="h-8 w-8 flex items-center justify-center bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white border border-white/10 transition-colors cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-emerald-400"
                  @click="duplicateActiveOverlay"
                >
                  <Icon
                    name="ri:file-copy-line"
                    aria-hidden="true"
                    class="text-xs"
                  />
                </button>

                <button
                  type="button"
                  data-testid="cover-delete-overlay-btn"
                  aria-label="Delete Text Overlay"
                  title="Delete Text Overlay"
                  class="h-8 w-8 flex items-center justify-center bg-white/5 hover:bg-red-500/15 text-slate-400 hover:text-red-400 border border-white/10 hover:border-red-400/40 transition-colors cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-red-400"
                  @click="deleteActiveOverlay"
                >
                  <Icon
                    name="ri:delete-bin-line"
                    aria-hidden="true"
                    class="text-xs"
                  />
                </button>
              </div>

              <!-- Overlay Listbox Popover -->
              <Transition
                enter-active-class="transition duration-100 ease-out motion-reduce:transition-none"
                enter-from-class="-translate-y-1 opacity-0"
                enter-to-class="translate-y-0 opacity-100"
                leave-active-class="transition duration-75 ease-in motion-reduce:transition-none"
                leave-from-class="translate-y-0 opacity-100"
                leave-to-class="-translate-y-1 opacity-0"
              >
                <div
                  v-if="isOverlayMenuOpen && hasMultipleOverlays"
                  :id="overlayListboxId"
                  role="listbox"
                  aria-label="Text Overlays"
                  data-testid="cover-overlay-listbox"
                  class="absolute left-0 right-0 top-full mt-1.5 bg-[#12141a] border border-emerald-400/40 shadow-2xl py-1 z-50"
                  @keydown="handleOverlayListboxKeydown"
                >
                  <div class="overflow-y-auto max-h-60 custom-scrollbar">
                    <button
                      v-for="(overlay, idx) in state.coverTextOverlays.value"
                      :key="overlay.id"
                      :ref="el => setOverlayOptionRef(Number(idx), el)"
                      type="button"
                      role="option"
                      data-testid="cover-overlay-option"
                      :data-overlay-id="overlay.id"
                      :aria-selected="activeOverlay.id === overlay.id"
                      :tabindex="
                        Number(idx) === focusedOverlayOptionIndex ? 0 : -1
                      "
                      class="w-full min-h-[34px] px-2.5 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:bg-emerald-500/20 focus-visible:text-emerald-100"
                      :class="
                        activeOverlay.id === overlay.id
                          ? 'bg-emerald-500/15 text-emerald-200 font-extrabold'
                          : 'text-slate-300 font-medium hover:bg-white/5 hover:text-white'
                      "
                      @click="selectOverlayFromMenu(overlay.id)"
                    >
                      <span class="flex items-center gap-2 min-w-0">
                        <span
                          aria-hidden="true"
                          class="w-2.5 h-2.5 border border-white/30 shrink-0"
                          :style="{
                            backgroundColor: overlay.color || '#ffffff'
                          }"
                        ></span>
                        <span
                          class="text-[10px] font-mono font-bold tabular-nums shrink-0"
                          :class="
                            activeOverlay.id === overlay.id
                              ? 'text-emerald-300'
                              : 'text-slate-400'
                          "
                          >#{{ Number(idx) + 1 }}</span
                        >
                        <span
                          class="text-[11px] truncate"
                          :class="
                            hasOverlayText(overlay)
                              ? ''
                              : 'italic text-slate-400'
                          "
                          >{{ formatOverlayPreview(overlay) }}</span
                        >
                      </span>
                      <Icon
                        v-if="activeOverlay.id === overlay.id"
                        name="ri:check-line"
                        aria-hidden="true"
                        class="text-xs text-emerald-300 shrink-0"
                      />
                    </button>
                  </div>
                </div>
              </Transition>
            </div>

            <!-- Boxed Sharp 4-Tab Bar (Text | Style | Box | Layout) -->
            <div
              role="tablist"
              aria-label="Cover text overlay properties"
              data-testid="cover-overlay-tabs"
              class="grid grid-cols-4 border border-white/10 bg-black/30 p-1 gap-1 select-none"
            >
              <button
                v-for="(t, index) in OVERLAY_TABS"
                :id="`cover-tab-${t.id}`"
                :key="t.id"
                :ref="el => setOverlayTabRef(index, el)"
                type="button"
                role="tab"
                :data-testid="`cover-tab-${t.id}`"
                :aria-selected="activeOverlayTab === t.id"
                :aria-controls="`cover-tabpanel-${t.id}`"
                :tabindex="activeOverlayTab === t.id ? 0 : -1"
                class="py-1.5 px-2 text-[9px] font-bold uppercase tracking-wider transition-colors flex items-center justify-center gap-1.5 border cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-emerald-400"
                :class="
                  activeOverlayTab === t.id
                    ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50 font-extrabold'
                    : 'border-transparent text-slate-400 hover:text-white hover:bg-white/5'
                "
                @click="selectOverlayTab(t.id)"
                @keydown="
                  handleTablistKeydown(
                    $event,
                    index,
                    OVERLAY_TABS,
                    overlayTabRefs,
                    selectOverlayTab
                  )
                "
              >
                <Icon :name="t.icon" class="text-xs" aria-hidden="true" />
                <span>{{ t.label }}</span>
              </button>
            </div>
          </div>

          <!-- Scrollable Overlay Property Cards -->
          <div
            class="cover-editor-scroll flex-1 min-h-0 overflow-y-auto p-3 custom-scrollbar space-y-3"
          >
            <!-- TAB 1: TEXT TAB -->
            <div
              v-if="activeOverlayTab === 'text'"
              id="cover-tabpanel-text"
              role="tabpanel"
              aria-labelledby="cover-tab-text"
              class="space-y-3 w-full"
            >
              <div
                data-testid="cover-content-section"
                class="border border-white/10 bg-black/25 p-3 space-y-2.5"
              >
                <div>
                  <label
                    for="cover-overlay-content"
                    class="text-[9px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5 mb-1.5 cursor-pointer"
                  >
                    <Icon
                      name="ri:text-wrap"
                      class="text-xs text-emerald-400"
                      aria-hidden="true"
                    />
                    Content
                  </label>
                  <textarea
                    id="cover-overlay-content"
                    v-model="overlayText"
                    rows="4"
                    class="w-full bg-black/50 border border-white/15 p-2.5 text-white text-xs focus-visible:outline-none focus-visible:border-emerald-400 resize-none transition-colors placeholder:text-slate-400"
                    placeholder="Type cover text overlay..."
                  ></textarea>
                </div>

                <div class="space-y-1.5">
                  <span
                    class="block text-[9px] font-bold uppercase tracking-wider text-slate-400"
                  >
                    Capitalization
                  </span>
                  <div class="grid grid-cols-4 gap-1.5 w-full">
                    <button
                      v-for="t in TEXT_TRANSFORM_OPTIONS"
                      :key="t.value"
                      type="button"
                      :aria-pressed="
                        (activeOverlay.textTransform ?? 'none') === t.value
                      "
                      :aria-label="`${t.label} (${t.title})`"
                      :title="t.title"
                      class="py-1.5 text-[9px] font-bold transition-colors border flex items-center justify-center focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-emerald-400 cursor-pointer"
                      :class="
                        (activeOverlay.textTransform ?? 'none') === t.value
                          ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200 font-extrabold'
                          : 'bg-white/5 border-white/15 text-slate-300 hover:text-white hover:bg-white/10'
                      "
                      @click="applyActiveTextTransform(t.value)"
                    >
                      {{ t.label }}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <!-- TAB 2: STYLE TAB -->
            <div
              v-else-if="activeOverlayTab === 'style'"
              id="cover-tabpanel-style"
              role="tabpanel"
              aria-labelledby="cover-tab-style"
              class="space-y-3 w-full"
            >
              <!-- 1. TYPOGRAPHY CARD -->
              <div
                data-testid="cover-typography-section"
                class="border border-white/10 bg-black/25 p-3 space-y-2.5"
              >
                <span
                  class="text-[9px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5"
                >
                  <Icon
                    name="ri:font-size-2"
                    class="text-xs text-emerald-400"
                    aria-hidden="true"
                  />
                  Typography
                </span>

                <div>
                  <label
                    for="cover-overlay-font"
                    class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1 cursor-pointer"
                    >Font Family</label
                  >
                  <div class="relative">
                    <select
                      id="cover-overlay-font"
                      v-model="overlayFontFamily"
                      class="w-full bg-black/50 border border-white/15 px-2.5 py-1.5 text-white text-xs focus-visible:outline-none focus-visible:border-emerald-400 appearance-none cursor-pointer pr-8"
                    >
                      <option
                        v-for="f in fontOptions"
                        :key="f"
                        :value="f"
                        class="bg-[#111113] text-white"
                      >
                        {{ f }}
                      </option>
                    </select>
                    <Icon
                      name="ri:arrow-down-s-line"
                      aria-hidden="true"
                      class="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none text-xs"
                    />
                  </div>
                </div>

                <!-- Size & Weight -->
                <div class="grid grid-cols-2 gap-3">
                  <div>
                    <div class="flex justify-between items-center mb-1">
                      <label
                        for="cover-overlay-size"
                        class="text-[9px] font-bold uppercase tracking-wider text-slate-400 cursor-pointer"
                        >Size</label
                      >
                      <span
                        class="text-[10px] font-mono font-bold tabular-nums text-emerald-300 bg-emerald-500/10 border border-emerald-400/25 px-1.5 py-0.5"
                        >{{ overlayFontSize }}px</span
                      >
                    </div>
                    <input
                      id="cover-overlay-size"
                      v-model.number="overlayFontSize"
                      type="range"
                      min="20"
                      max="200"
                      step="5"
                      :aria-valuetext="`${overlayFontSize} pixels`"
                      class="inspector-range-slider inspector-range-compact w-full"
                      :style="coverSliderStyles.fontSize"
                    />
                  </div>

                  <div v-if="!SINGLE_WEIGHT_FONTS.has(overlayFontFamily)">
                    <div class="flex justify-between items-center mb-1">
                      <label
                        for="cover-overlay-weight"
                        class="text-[9px] font-bold uppercase tracking-wider text-slate-400 cursor-pointer"
                        >Weight</label
                      >
                      <span
                        class="text-[10px] font-mono font-bold tabular-nums text-emerald-300 bg-emerald-500/10 border border-emerald-400/25 px-1.5 py-0.5"
                        >{{ overlayFontWeight }}</span
                      >
                    </div>
                    <input
                      id="cover-overlay-weight"
                      v-model.number="overlayFontWeight"
                      type="range"
                      min="100"
                      max="900"
                      step="100"
                      :aria-valuetext="`${overlayFontWeight}`"
                      class="inspector-range-slider inspector-range-compact w-full"
                      :style="coverSliderStyles.fontWeight"
                    />
                  </div>
                  <div v-else>
                    <span
                      class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                      >Weight</span
                    >
                    <div
                      class="text-[10px] text-slate-300 font-bold uppercase tracking-wider bg-black/40 py-1.5 px-2.5 border border-white/10"
                    >
                      Fixed Weight
                    </div>
                  </div>
                </div>

                <!-- Line Height & Letter Spacing -->
                <div class="grid grid-cols-2 gap-3">
                  <div>
                    <div class="flex justify-between items-center mb-1">
                      <label
                        for="cover-overlay-line-height"
                        class="text-[9px] font-bold uppercase tracking-wider text-slate-400 cursor-pointer"
                        >Line Height</label
                      >
                      <span
                        class="text-[10px] font-mono font-bold tabular-nums text-emerald-300 bg-emerald-500/10 border border-emerald-400/25 px-1.5 py-0.5"
                        >{{ overlayLineHeight }}</span
                      >
                    </div>
                    <input
                      id="cover-overlay-line-height"
                      v-model.number="overlayLineHeight"
                      type="range"
                      min="0.8"
                      max="2.5"
                      step="0.05"
                      :aria-valuetext="`${overlayLineHeight}`"
                      class="inspector-range-slider inspector-range-compact w-full"
                      :style="coverSliderStyles.lineHeight"
                    />
                  </div>

                  <div>
                    <div class="flex justify-between items-center mb-1">
                      <label
                        for="cover-overlay-letter-spacing"
                        class="text-[9px] font-bold uppercase tracking-wider text-slate-400 cursor-pointer"
                        >Letter Spacing</label
                      >
                      <span
                        class="text-[10px] font-mono font-bold tabular-nums text-emerald-300 bg-emerald-500/10 border border-emerald-400/25 px-1.5 py-0.5"
                        >{{ overlayLetterSpacing }}px</span
                      >
                    </div>
                    <input
                      id="cover-overlay-letter-spacing"
                      v-model.number="overlayLetterSpacing"
                      type="range"
                      min="-10"
                      max="30"
                      step="1"
                      :aria-valuetext="`${overlayLetterSpacing} pixels`"
                      class="inspector-range-slider inspector-range-compact w-full"
                      :style="coverSliderStyles.letterSpacing"
                    />
                  </div>
                </div>
              </div>

              <!-- 2. COLOR & FILL CARD -->
              <div
                data-testid="cover-color-section"
                class="border border-white/10 bg-black/25 p-3 space-y-2.5"
              >
                <span
                  class="text-[9px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5"
                >
                  <Icon
                    name="ri:palette-line"
                    class="text-xs text-emerald-400"
                    aria-hidden="true"
                  />
                  Color &amp; Fill
                </span>

                <div class="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      for="cover-overlay-color-hex"
                      class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1 cursor-pointer"
                      >Text Color</label
                    >
                    <div class="flex items-center gap-2">
                      <div
                        class="w-8 h-8 overflow-hidden border border-white/15 relative shrink-0 focus-within:border-emerald-400"
                      >
                        <input
                          v-model="overlayColor"
                          type="color"
                          aria-label="Text color swatch"
                          class="w-12 h-12 -top-2 -left-2 absolute cursor-pointer bg-transparent border-none"
                        />
                      </div>
                      <input
                        id="cover-overlay-color-hex"
                        v-model="overlayColor"
                        type="text"
                        class="flex-1 min-w-0 bg-black/50 border border-white/15 px-2.5 py-1.5 text-xs text-white font-mono tabular-nums focus-visible:outline-none focus-visible:border-emerald-400"
                      />
                    </div>
                  </div>

                  <div>
                    <div class="flex justify-between items-center mb-1">
                      <label
                        for="cover-overlay-opacity"
                        class="text-[9px] font-bold uppercase tracking-wider text-slate-400 cursor-pointer"
                        >Fill Opacity</label
                      >
                      <span
                        class="text-[10px] font-mono font-bold tabular-nums text-emerald-300 bg-emerald-500/10 border border-emerald-400/25 px-1.5 py-0.5"
                        >{{ Math.round(overlayOpacity * 100) }}%</span
                      >
                    </div>
                    <input
                      id="cover-overlay-opacity"
                      v-model.number="overlayOpacity"
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      :aria-valuetext="`${Math.round(overlayOpacity * 100)} percent`"
                      class="inspector-range-slider inspector-range-compact w-full mt-0.5"
                      :style="coverSliderStyles.opacity"
                    />
                  </div>
                </div>
              </div>

              <!-- 3. OUTLINE CARD -->
              <div
                data-testid="cover-outline-section"
                class="border border-white/10 bg-black/25 p-3 space-y-2.5"
              >
                <div class="flex items-center justify-between gap-2">
                  <span
                    id="cover-outline-label"
                    class="text-[9px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5"
                  >
                    <Icon
                      name="ri:edit-box-line"
                      class="text-xs text-emerald-400"
                      aria-hidden="true"
                    />
                    Outline
                  </span>
                  <button
                    type="button"
                    data-testid="cover-outline-toggle"
                    aria-labelledby="cover-outline-label"
                    :aria-pressed="isOutlineEnabled"
                    :class="emeraldToggleButtonClass(isOutlineEnabled)"
                    @click="toggleOutline"
                  >
                    {{ isOutlineEnabled ? 'ON' : 'OFF' }}
                  </button>
                </div>

                <div
                  v-if="isOutlineEnabled"
                  class="grid grid-cols-2 gap-3 pt-2.5 border-t border-white/10"
                >
                  <div>
                    <label
                      for="cover-overlay-stroke-hex"
                      class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1 cursor-pointer"
                      >Outline Color</label
                    >
                    <div class="flex items-center gap-2">
                      <div
                        class="w-8 h-8 overflow-hidden border border-white/15 relative shrink-0 focus-within:border-emerald-400"
                      >
                        <input
                          v-model="overlayStrokeColor"
                          type="color"
                          aria-label="Outline color swatch"
                          class="w-12 h-12 -top-2 -left-2 absolute cursor-pointer bg-transparent border-none"
                        />
                      </div>
                      <input
                        id="cover-overlay-stroke-hex"
                        v-model="overlayStrokeColor"
                        type="text"
                        class="flex-1 min-w-0 bg-black/50 border border-white/15 px-2.5 py-1.5 text-xs text-white font-mono tabular-nums focus-visible:outline-none focus-visible:border-emerald-400"
                      />
                    </div>
                  </div>
                  <div>
                    <div class="flex justify-between items-center mb-1">
                      <label
                        for="cover-overlay-stroke-width"
                        class="text-[9px] font-bold uppercase tracking-wider text-slate-400 cursor-pointer"
                        >Outline Width</label
                      >
                      <span
                        class="text-[10px] font-mono font-bold tabular-nums text-emerald-300 bg-emerald-500/10 border border-emerald-400/25 px-1.5 py-0.5"
                        >{{ overlayStrokeWidth }}px</span
                      >
                    </div>
                    <input
                      id="cover-overlay-stroke-width"
                      v-model.number="overlayStrokeWidth"
                      type="range"
                      min="0"
                      max="30"
                      step="1"
                      :aria-valuetext="`${overlayStrokeWidth} pixels`"
                      class="inspector-range-slider inspector-range-compact w-full mt-0.5"
                      :style="coverSliderStyles.strokeWidth"
                    />
                  </div>
                </div>
              </div>

              <!-- 4. SHADOW CARD -->
              <div
                data-testid="cover-shadow-section"
                class="border border-white/10 bg-black/25 p-3 space-y-2.5"
              >
                <div class="flex items-center justify-between gap-2">
                  <span
                    id="cover-shadow-label"
                    class="text-[9px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5"
                  >
                    <Icon
                      name="ri:shadow-line"
                      class="text-xs text-emerald-400"
                      aria-hidden="true"
                    />
                    Shadow
                  </span>
                  <button
                    type="button"
                    data-testid="cover-shadow-toggle"
                    aria-labelledby="cover-shadow-label"
                    :aria-pressed="isShadowEnabled"
                    :class="emeraldToggleButtonClass(isShadowEnabled)"
                    @click="toggleShadow"
                  >
                    {{ isShadowEnabled ? 'ON' : 'OFF' }}
                  </button>
                </div>

                <div
                  v-if="isShadowEnabled"
                  class="space-y-2.5 pt-2.5 border-t border-white/10"
                >
                  <!-- Row 1: Color & Blur -->
                  <div class="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        for="cover-overlay-shadow-color-hex"
                        class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1 cursor-pointer"
                        >Shadow Color</label
                      >
                      <div class="flex items-center gap-2">
                        <div
                          class="w-8 h-8 overflow-hidden border border-white/15 relative shrink-0 focus-within:border-emerald-400"
                        >
                          <input
                            v-model="overlayShadowColor"
                            type="color"
                            aria-label="Shadow color swatch"
                            class="w-12 h-12 -top-2 -left-2 absolute cursor-pointer bg-transparent border-none"
                          />
                        </div>
                        <input
                          id="cover-overlay-shadow-color-hex"
                          v-model="overlayShadowColor"
                          type="text"
                          class="flex-1 min-w-0 bg-black/50 border border-white/15 px-2.5 py-1.5 text-xs text-white font-mono tabular-nums focus-visible:outline-none focus-visible:border-emerald-400"
                        />
                      </div>
                    </div>

                    <div>
                      <div class="flex justify-between items-center mb-1">
                        <label
                          for="cover-overlay-shadow-blur"
                          class="text-[9px] font-bold uppercase tracking-wider text-slate-400 cursor-pointer"
                          >Blur</label
                        >
                        <span
                          class="text-[10px] font-mono font-bold tabular-nums text-emerald-300 bg-emerald-500/10 border border-emerald-400/25 px-1.5 py-0.5"
                          >{{ overlayShadowBlur }}px</span
                        >
                      </div>
                      <input
                        id="cover-overlay-shadow-blur"
                        v-model.number="overlayShadowBlur"
                        type="range"
                        min="1"
                        max="50"
                        step="1"
                        :aria-valuetext="`${overlayShadowBlur} pixels`"
                        class="inspector-range-slider inspector-range-compact w-full mt-0.5"
                        :style="coverSliderStyles.shadowBlur"
                      />
                    </div>
                  </div>

                  <!-- Row 2: Shadow Opacity -->
                  <div>
                    <div class="flex justify-between items-center mb-1">
                      <label
                        for="cover-overlay-shadow-opacity"
                        class="text-[9px] font-bold uppercase tracking-wider text-slate-400 cursor-pointer"
                        >Shadow Opacity</label
                      >
                      <span
                        class="text-[10px] font-mono font-bold tabular-nums text-emerald-300 bg-emerald-500/10 border border-emerald-400/25 px-1.5 py-0.5"
                        >{{ Math.round(overlayShadowOpacity * 100) }}%</span
                      >
                    </div>
                    <input
                      id="cover-overlay-shadow-opacity"
                      v-model.number="overlayShadowOpacity"
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      :aria-valuetext="`${Math.round(overlayShadowOpacity * 100)} percent`"
                      class="inspector-range-slider inspector-range-compact w-full"
                      :style="coverSliderStyles.shadowOpacity"
                    />
                  </div>

                  <!-- Row 3: Offsets X & Y -->
                  <div class="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        for="cover-overlay-shadow-offset-x"
                        class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                        >Offset X</label
                      >
                      <input
                        id="cover-overlay-shadow-offset-x"
                        v-model.number="overlayShadowOffsetX"
                        type="number"
                        class="w-full bg-black/50 border border-white/15 px-2.5 py-1.5 text-xs text-white font-mono tabular-nums focus-visible:outline-none focus-visible:border-emerald-400"
                      />
                    </div>
                    <div>
                      <label
                        for="cover-overlay-shadow-offset-y"
                        class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                        >Offset Y</label
                      >
                      <input
                        id="cover-overlay-shadow-offset-y"
                        v-model.number="overlayShadowOffsetY"
                        type="number"
                        class="w-full bg-black/50 border border-white/15 px-2.5 py-1.5 text-xs text-white font-mono tabular-nums focus-visible:outline-none focus-visible:border-emerald-400"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- TAB 3: BOX TAB -->
            <div
              v-else-if="activeOverlayTab === 'box'"
              id="cover-tabpanel-box"
              role="tabpanel"
              aria-labelledby="cover-tab-box"
              class="space-y-3 w-full"
            >
              <div
                data-testid="cover-box-section"
                class="border border-white/10 bg-black/25 p-3 space-y-2.5"
              >
                <div class="flex items-center justify-between gap-2">
                  <span
                    id="cover-box-label"
                    class="text-[9px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5"
                  >
                    <Icon
                      name="ri:checkbox-blank-line"
                      class="text-xs text-emerald-400"
                      aria-hidden="true"
                    />
                    Background Box
                  </span>
                  <button
                    type="button"
                    data-testid="cover-box-toggle"
                    aria-labelledby="cover-box-label"
                    :aria-pressed="Boolean(activeOverlay.showBackground)"
                    :class="
                      emeraldToggleButtonClass(
                        Boolean(activeOverlay.showBackground)
                      )
                    "
                    @click="toggleBackground"
                  >
                    {{ activeOverlay.showBackground ? 'ON' : 'OFF' }}
                  </button>
                </div>

                <div
                  v-if="activeOverlay.showBackground"
                  class="space-y-2.5 pt-2.5 border-t border-white/10"
                >
                  <div class="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        for="cover-overlay-box-hex"
                        class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1 cursor-pointer"
                        >Box Color</label
                      >
                      <div class="flex items-center gap-2">
                        <div
                          class="w-8 h-8 overflow-hidden border border-white/15 relative shrink-0 focus-within:border-emerald-400"
                        >
                          <input
                            v-model="overlayBackgroundColor"
                            type="color"
                            aria-label="Box color swatch"
                            class="w-12 h-12 -top-2 -left-2 absolute cursor-pointer bg-transparent border-none"
                          />
                        </div>
                        <input
                          id="cover-overlay-box-hex"
                          v-model="overlayBackgroundColor"
                          type="text"
                          class="flex-1 min-w-0 bg-black/50 border border-white/15 px-2.5 py-1.5 text-xs text-white font-mono tabular-nums focus-visible:outline-none focus-visible:border-emerald-400"
                        />
                      </div>
                    </div>

                    <div>
                      <div class="flex justify-between items-center mb-1">
                        <label
                          for="cover-overlay-box-opacity"
                          class="text-[9px] font-bold uppercase tracking-wider text-slate-400 cursor-pointer"
                          >Opacity</label
                        >
                        <span
                          class="text-[10px] font-mono font-bold tabular-nums text-emerald-300 bg-emerald-500/10 border border-emerald-400/25 px-1.5 py-0.5"
                          >{{
                            Math.round(overlayBackgroundOpacity * 100)
                          }}%</span
                        >
                      </div>
                      <input
                        id="cover-overlay-box-opacity"
                        v-model.number="overlayBackgroundOpacity"
                        type="range"
                        min="0"
                        max="1"
                        step="0.05"
                        :aria-valuetext="`${Math.round(overlayBackgroundOpacity * 100)} percent`"
                        class="inspector-range-slider inspector-range-compact w-full mt-0.5"
                        :style="coverSliderStyles.backgroundOpacity"
                      />
                    </div>
                  </div>

                  <div>
                    <div class="flex justify-between items-center mb-1">
                      <label
                        for="cover-overlay-box-padding"
                        class="text-[9px] font-bold uppercase tracking-wider text-slate-400 cursor-pointer"
                        >Padding</label
                      >
                      <span
                        class="text-[10px] font-mono font-bold tabular-nums text-emerald-300 bg-emerald-500/10 border border-emerald-400/25 px-1.5 py-0.5"
                        >{{ overlayBackgroundPadding }}px</span
                      >
                    </div>
                    <input
                      id="cover-overlay-box-padding"
                      v-model.number="overlayBackgroundPadding"
                      type="range"
                      min="0"
                      max="200"
                      step="1"
                      :aria-valuetext="`${overlayBackgroundPadding} pixels`"
                      class="inspector-range-slider inspector-range-compact w-full"
                      :style="coverSliderStyles.backgroundPadding"
                    />
                  </div>
                </div>
              </div>
            </div>

            <!-- TAB 4: LAYOUT TAB -->
            <div
              v-else-if="activeOverlayTab === 'layout'"
              id="cover-tabpanel-layout"
              role="tabpanel"
              aria-labelledby="cover-tab-layout"
              class="space-y-3 w-full"
            >
              <!-- 1. Text Alignment Card -->
              <div
                data-testid="cover-alignment-section"
                class="border border-white/10 bg-black/25 p-3 space-y-2.5"
              >
                <span
                  class="text-[9px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5"
                >
                  <Icon
                    name="ri:align-center"
                    class="text-xs text-emerald-400"
                    aria-hidden="true"
                  />
                  Text Alignment
                </span>
                <div class="grid grid-cols-3 gap-1.5">
                  <button
                    v-for="align in ALIGN_OPTIONS"
                    :key="align"
                    type="button"
                    :data-testid="`cover-align-${align}`"
                    :aria-pressed="overlayAlign === align"
                    class="py-1.5 px-2 text-[9px] font-bold uppercase tracking-wider border transition-colors cursor-pointer flex items-center justify-center gap-1.5 focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-emerald-400"
                    :class="
                      overlayAlign === align
                        ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50 font-extrabold'
                        : 'bg-white/5 border-white/15 text-slate-300 hover:text-white hover:bg-white/10'
                    "
                    @click="setOverlayAlign(align)"
                  >
                    <Icon
                      :name="
                        align === 'left'
                          ? 'ri:align-left'
                          : align === 'right'
                            ? 'ri:align-right'
                            : 'ri:align-center'
                      "
                      class="text-xs"
                      aria-hidden="true"
                    />
                    <span>{{ align }}</span>
                  </button>
                </div>
              </div>

              <!-- 2. Rotation Card -->
              <div
                data-testid="cover-rotation-section"
                class="border border-white/10 bg-black/25 p-3 space-y-2"
              >
                <div class="flex justify-between items-center gap-2">
                  <label
                    for="cover-overlay-rotation"
                    class="text-[9px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Icon
                      name="ri:anticlockwise-line"
                      class="text-xs text-emerald-400"
                      aria-hidden="true"
                    />
                    Rotation
                  </label>
                  <div class="flex items-center gap-2">
                    <button
                      v-if="overlayRotation !== 0"
                      type="button"
                      aria-label="Reset rotation"
                      class="text-[9px] font-bold uppercase tracking-wider text-slate-400 hover:text-emerald-300 transition-colors cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-emerald-400"
                      @click="resetOverlayRotation"
                    >
                      Reset
                    </button>
                    <span
                      class="text-[10px] font-mono font-bold tabular-nums text-emerald-300 bg-emerald-500/10 border border-emerald-400/25 px-1.5 py-0.5"
                      >{{ overlayRotation }}°</span
                    >
                  </div>
                </div>
                <input
                  id="cover-overlay-rotation"
                  v-model.number="overlayRotation"
                  type="range"
                  min="-45"
                  max="45"
                  step="1"
                  :aria-valuetext="`${overlayRotation} degrees`"
                  class="inspector-range-slider inspector-range-compact w-full"
                  :style="coverSliderStyles.rotation"
                />
              </div>

              <!-- 3. Canvas Position Card -->
              <div
                data-testid="cover-position-section"
                class="border border-white/10 bg-black/25 p-3 space-y-2.5"
              >
                <div class="flex items-center justify-between gap-2">
                  <span
                    class="text-[9px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5"
                  >
                    <Icon
                      name="ri:drag-move-2-line"
                      class="text-xs text-emerald-400"
                      aria-hidden="true"
                    />
                    Canvas Position
                  </span>
                  <span
                    class="text-[10px] font-mono tabular-nums text-emerald-300"
                    >(X: {{ Math.round(activeOverlay.x ?? 540) }}px, Y:
                    {{ Math.round(activeOverlay.y ?? 960) }}px)</span
                  >
                </div>
                <p class="text-[10px] text-slate-300 leading-normal">
                  Drag overlay in video canvas to position
                </p>
                <button
                  type="button"
                  data-testid="cover-center-overlay-btn"
                  class="w-full py-2 px-2.5 bg-white/5 hover:bg-emerald-500/15 border border-white/15 hover:border-emerald-400/50 text-slate-200 hover:text-emerald-300 text-[9px] font-bold uppercase tracking-wider transition-colors flex items-center justify-center gap-1.5 cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-emerald-400"
                  @click="centerActiveOverlay"
                >
                  Center on Canvas
                </button>
              </div>
            </div>
          </div>
        </template>

        <!-- No Text Overlays Empty State -->
        <div
          v-else
          class="cover-editor-scroll flex-1 min-h-0 overflow-y-auto p-3 custom-scrollbar"
        >
          <div
            class="text-center py-7 px-4 text-slate-300 border border-dashed border-white/15 bg-black/25 flex flex-col items-center justify-center"
          >
            <div
              class="w-9 h-9 bg-emerald-500/10 flex items-center justify-center mb-2.5 border border-emerald-400/25 text-emerald-400"
            >
              <Icon name="ri:text" aria-hidden="true" class="text-base" />
            </div>
            <p
              class="text-[10px] uppercase tracking-wider font-bold text-white mb-1"
            >
              No Text Overlays
            </p>
            <p
              class="text-[10px] text-slate-400 max-w-[240px] mb-3 leading-relaxed"
            >
              Add a heading overlay to appear on your cover slide frame.
            </p>
            <button
              type="button"
              data-testid="cover-add-first-btn"
              class="flex items-center gap-1.5 bg-emerald-500/15 hover:bg-emerald-400 hover:text-black border border-emerald-400/40 text-emerald-300 px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
              @click="state.addCoverText()"
            >
              <Icon name="ri:add-line" aria-hidden="true" class="text-sm" />
              <span>Add First Text Overlay</span>
            </button>
          </div>
        </div>
      </div>
    </template>

    <!-- Disabled Empty State -->
    <div
      v-else
      class="cover-editor-scroll flex-1 min-h-0 overflow-y-auto p-3 custom-scrollbar"
    >
      <div
        class="h-full flex flex-col items-center justify-center text-center p-6 bg-black/25 border border-dashed border-white/15 min-h-[280px]"
      >
        <div
          class="w-11 h-11 bg-emerald-500/10 border border-emerald-400/25 flex items-center justify-center mb-3 text-emerald-400"
        >
          <Icon name="ri:image-line" aria-hidden="true" class="text-lg" />
        </div>
        <h3 class="text-xs font-bold text-white mb-1 tracking-wide">
          Cover Slide Disabled
        </h3>
        <p
          class="text-[10px] text-slate-400 max-w-[230px] mb-4 leading-relaxed"
        >
          Enable cover slide to prepend an intro title card and overlay custom
          text headings before video playback.
        </p>
        <button
          type="button"
          data-testid="cover-enable-cta"
          class="flex items-center gap-1.5 bg-emerald-500/15 hover:bg-emerald-400 hover:text-black border border-emerald-400/40 text-emerald-300 px-4 py-2 text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
          @click="state.toggleCover()"
        >
          <Icon name="ri:power-flash-line" aria-hidden="true" class="text-sm" />
          <span>Enable Cover Slide</span>
        </button>
      </div>
    </div>

    <!-- Sticky Bottom Footer (Default Cover Style, scoped to Styling tab) -->
    <div
      v-if="
        state.coverEnabled.value &&
        activeMainTab === 'styling' &&
        state.coverTextOverlays.value.length > 0
      "
      data-testid="cover-default-style-footer"
      class="p-3 border-t border-white/10 bg-white/[0.01] shrink-0"
    >
      <div
        class="grid gap-2"
        :class="state.defaultCoverStyle.value ? 'grid-cols-2' : 'grid-cols-1'"
      >
        <button
          v-if="state.defaultCoverStyle.value"
          type="button"
          data-testid="cover-apply-default-btn"
          class="w-full py-2 px-3 bg-white/5 hover:bg-white/10 border border-white/15 text-slate-200 hover:text-white text-[9px] font-bold uppercase tracking-wider transition-colors flex items-center justify-center gap-1.5 cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-emerald-400"
          title="Apply saved default style to this text overlay"
          @click="applyDefaultToActiveOverlay"
        >
          <Icon name="ri:refresh-line" aria-hidden="true" class="text-xs" />
          <span>Apply Default</span>
        </button>
        <button
          type="button"
          data-testid="cover-save-default-btn"
          class="w-full py-2 px-3 bg-emerald-500/15 hover:bg-emerald-400 hover:text-black border border-emerald-400/40 text-emerald-300 text-[9px] font-bold uppercase tracking-wider transition-colors flex items-center justify-center gap-1.5 cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-1 focus-visible:outline-emerald-400"
          @click="saveDefaultFromActiveOverlay"
        >
          Save as Default Style
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  ref,
  computed,
  watch,
  nextTick,
  onBeforeUpdate,
  onMounted,
  onUnmounted,
  useId,
  type ComponentPublicInstance
} from 'vue';
import { FONT_OPTIONS } from '../composables/useClipperState';
import {
  CoverCompositionCoordinator,
  DEFAULT_COVER_SHADOW,
  resolveCoverOverlayShadow
} from '../utils/coverEngine';
import { transformText } from '../utils/styleHelpers';
import type { CoverPanelTab, CoverTextOverlay } from '../types/clipper';

type MainTabId = CoverPanelTab;
type OverlayTabId = 'text' | 'style' | 'box' | 'layout';
type TextAlignOption = 'left' | 'center' | 'right';
type TextTransformOption = 'uppercase' | 'lowercase' | 'capitalize' | 'none';

const emit = defineEmits(['close']);
const state = useClipperState();
const fontOptions = FONT_OPTIONS;

const SINGLE_WEIGHT_FONTS = new Set([
  'Bebas Neue',
  'Anton',
  'Bangers',
  'Permanent Marker',
  'Russo One',
  'Luckiest Guy',
  'Titan One',
  'Lilita One',
  'Passion One'
]);

const MAIN_TABS: ReadonlyArray<{ id: MainTabId; label: string }> = [
  { id: 'cover', label: 'Cover' },
  { id: 'styling', label: 'Styling' }
];

const OVERLAY_TABS: ReadonlyArray<{
  id: OverlayTabId;
  icon: string;
  label: string;
}> = [
  { id: 'text', icon: 'ri:text-wrap', label: 'Text' },
  { id: 'style', icon: 'ri:font-size-2', label: 'Style' },
  { id: 'box', icon: 'ri:square-line', label: 'Box' },
  { id: 'layout', icon: 'ri:drag-move-2-line', label: 'Layout' }
];

const TEXT_TRANSFORM_OPTIONS = [
  { value: 'uppercase', label: 'AA', title: 'Uppercase' },
  { value: 'lowercase', label: 'aa', title: 'Lowercase' },
  { value: 'capitalize', label: 'Aa', title: 'Capitalize Words' },
  { value: 'none', label: 'None', title: 'No capitalization change' }
] as const;

const ALIGN_OPTIONS: readonly TextAlignOption[] = ['left', 'center', 'right'];

const fallbackMainTab = ref<MainTabId>('cover');
const activeMainTab = computed<MainTabId>({
  get: () => state?.activeCoverPanelTab?.value ?? fallbackMainTab.value,
  set: (tabId: MainTabId) => {
    if (state?.activeCoverPanelTab) {
      state.activeCoverPanelTab.value = tabId;
    } else {
      fallbackMainTab.value = tabId;
    }
  }
});
const mainTabRefs: Array<HTMLButtonElement | null> = [];

function setMainTabRef(index: number, el: unknown) {
  mainTabRefs[index] = el instanceof HTMLButtonElement ? el : null;
}

function selectMainTab(tabId: MainTabId) {
  activeMainTab.value = tabId;
}

const activeOverlayId = computed({
  get: () => state?.activeCoverTextId?.value || null,
  set: (val: string | null) => {
    if (state?.activeCoverTextId) {
      state.activeCoverTextId.value = val;
    }
  }
});

watch(
  () => state.coverTextOverlays.value,
  newOverlays => {
    if (newOverlays && newOverlays.length > 0) {
      const exists = newOverlays.some(
        o => o.id === state.activeCoverTextId.value
      );
      if (!exists && newOverlays[0]?.id) {
        state.activeCoverTextId.value = newOverlays[0].id;
      }
    } else if (state?.activeCoverTextId) {
      state.activeCoverTextId.value = null;
    }
  },
  { immediate: true }
);

const activeOverlay = computed<CoverTextOverlay | null>(() => {
  if (!state?.coverTextOverlays?.value?.length) return null;
  return (
    state.coverTextOverlays.value.find(o => o.id === activeOverlayId.value) ||
    state.coverTextOverlays.value[0] ||
    null
  );
});

function hasOverlayText(overlay: CoverTextOverlay): boolean {
  return Boolean(overlay.text && overlay.text.trim());
}

function formatOverlayPreview(overlay: CoverTextOverlay): string {
  if (!hasOverlayText(overlay)) {
    return 'Empty text';
  }
  return overlay.text.replace(/\s+/g, ' ').trim();
}

const activeOverlayIndex = computed(() => {
  const overlays = state?.coverTextOverlays?.value;
  if (!overlays?.length) return -1;
  const idx = overlays.findIndex(o => o.id === activeOverlayId.value);
  return idx >= 0 ? idx : 0;
});

const hasMultipleOverlays = computed(
  () => (state?.coverTextOverlays?.value?.length ?? 0) > 1
);

const activeOverlayFullTitle = computed(() => {
  const ov = activeOverlay.value;
  if (!ov || activeOverlayIndex.value < 0) return '';
  return `#${activeOverlayIndex.value + 1} ${formatOverlayPreview(ov)}`;
});

const overlayListboxId = useId();
const overlaySwitcherRef = ref<HTMLElement | null>(null);
const overlayTriggerRef = ref<HTMLButtonElement | null>(null);
const overlayOptionRefs = ref<HTMLButtonElement[]>([]);
const isOverlayMenuOpen = ref(false);
const focusedOverlayOptionIndex = ref(0);
const pendingFocusOverlayOption = ref(false);

onBeforeUpdate(() => {
  overlayOptionRefs.value = [];
});

function setOverlayOptionRef(
  index: number,
  el: Element | ComponentPublicInstance | null
) {
  if (el instanceof HTMLButtonElement) {
    overlayOptionRefs.value[index] = el;
  }
}

function focusOverlayOption(index: number) {
  const overlays = state?.coverTextOverlays?.value ?? [];
  if (overlays.length === 0) return;
  const clamped =
    ((index % overlays.length) + overlays.length) % overlays.length;
  focusedOverlayOptionIndex.value = clamped;
  overlayOptionRefs.value[clamped]?.focus();
}

function closeOverlayMenu(restoreFocus = false) {
  isOverlayMenuOpen.value = false;
  if (restoreFocus && hasMultipleOverlays.value) {
    overlayTriggerRef.value?.focus();
  }
}

function toggleOverlayMenu() {
  if (!hasMultipleOverlays.value) return;
  pendingFocusOverlayOption.value = false;
  isOverlayMenuOpen.value = !isOverlayMenuOpen.value;
}

function selectOverlayFromMenu(id: string) {
  activeOverlayId.value = id;
  closeOverlayMenu(true);
}

function handleOverlayOutsidePointerDown(event: PointerEvent) {
  if (!(event.target instanceof Node)) return;
  if (
    overlaySwitcherRef.value &&
    !overlaySwitcherRef.value.contains(event.target)
  ) {
    closeOverlayMenu(false);
  }
}

function attachOverlayOutsideListener() {
  if (typeof document !== 'undefined') {
    document.addEventListener('pointerdown', handleOverlayOutsidePointerDown);
  }
}

function detachOverlayOutsideListener() {
  if (typeof document !== 'undefined') {
    document.removeEventListener(
      'pointerdown',
      handleOverlayOutsidePointerDown
    );
  }
}

watch(
  isOverlayMenuOpen,
  async isOpen => {
    if (isOpen) {
      if (!pendingFocusOverlayOption.value) {
        focusedOverlayOptionIndex.value = Math.max(0, activeOverlayIndex.value);
      }
      attachOverlayOutsideListener();
      if (pendingFocusOverlayOption.value) {
        pendingFocusOverlayOption.value = false;
        await nextTick();
        focusOverlayOption(focusedOverlayOptionIndex.value);
      }
      return;
    }

    pendingFocusOverlayOption.value = false;
    detachOverlayOutsideListener();
  },
  { immediate: true }
);

watch(
  [
    activeMainTab,
    hasMultipleOverlays,
    () => state?.coverEnabled?.value ?? false
  ],
  ([tab, multi, enabled]) => {
    if (tab !== 'styling' || !multi || !enabled) {
      closeOverlayMenu(false);
    }
  }
);

watch(activeOverlayId, () => {
  if (isOverlayMenuOpen.value) {
    closeOverlayMenu(false);
  }
});

function handleOverlayTriggerKeydown(event: KeyboardEvent) {
  if (!hasMultipleOverlays.value) return;

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const targetIdx = Math.max(0, activeOverlayIndex.value);
    if (isOverlayMenuOpen.value) {
      focusOverlayOption(targetIdx);
      return;
    }
    focusedOverlayOptionIndex.value = targetIdx;
    pendingFocusOverlayOption.value = true;
    isOverlayMenuOpen.value = true;
    return;
  }

  if (event.key === 'Escape' && isOverlayMenuOpen.value) {
    event.preventDefault();
    event.stopPropagation();
    closeOverlayMenu(false);
    return;
  }

  if (event.key === 'Tab' && isOverlayMenuOpen.value) {
    closeOverlayMenu(false);
  }
}

function handleOverlayListboxKeydown(event: KeyboardEvent) {
  const overlays = state?.coverTextOverlays?.value ?? [];
  if (overlays.length === 0) return;

  switch (event.key) {
    case 'ArrowDown':
      event.preventDefault();
      focusOverlayOption(focusedOverlayOptionIndex.value + 1);
      break;
    case 'ArrowUp':
      event.preventDefault();
      focusOverlayOption(focusedOverlayOptionIndex.value - 1);
      break;
    case 'Home':
      event.preventDefault();
      focusOverlayOption(0);
      break;
    case 'End':
      event.preventDefault();
      focusOverlayOption(overlays.length - 1);
      break;
    case 'Enter':
    case ' ': {
      event.preventDefault();
      const option = overlays[focusedOverlayOptionIndex.value];
      if (option) {
        selectOverlayFromMenu(option.id);
      }
      break;
    }
    case 'Escape':
      event.preventDefault();
      event.stopPropagation();
      closeOverlayMenu(true);
      break;
    case 'Tab':
      closeOverlayMenu(false);
      break;
  }
}

const activeOverlayTab = ref<OverlayTabId>('text');
const overlayTabRefs: Array<HTMLButtonElement | null> = [];

watch(activeOverlayTab, () => {
  closeOverlayMenu(false);
});

function setOverlayTabRef(index: number, el: unknown) {
  overlayTabRefs[index] = el instanceof HTMLButtonElement ? el : null;
}

function selectOverlayTab(tab: OverlayTabId) {
  activeOverlayTab.value = tab;
}

/** Keyboard ArrowLeft/ArrowRight/Home/End navigation for ARIA tablists. */
function handleTablistKeydown<T extends string>(
  event: KeyboardEvent,
  index: number,
  tabs: ReadonlyArray<{ id: T }>,
  tabRefs: Array<HTMLButtonElement | null>,
  selectTab: (tabId: T) => void
) {
  const count = tabs.length;
  let nextIndex: number | null = null;
  if (event.key === 'ArrowRight') nextIndex = (index + 1) % count;
  else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + count) % count;
  else if (event.key === 'Home') nextIndex = 0;
  else if (event.key === 'End') nextIndex = count - 1;
  if (nextIndex === null) return;
  const nextTab = tabs[nextIndex];
  if (!nextTab) return;
  event.preventDefault();
  selectTab(nextTab.id);
  tabRefs[nextIndex]?.focus();
}

function emeraldToggleButtonClass(enabled: boolean): string[] {
  return [
    'min-w-[44px]',
    'px-2.5',
    'py-1',
    'text-[9px]',
    'font-bold',
    'uppercase',
    'tracking-wider',
    'border',
    'transition-colors',
    'cursor-pointer',
    'focus-visible:outline',
    'focus-visible:outline-1',
    'focus-visible:outline-offset-1',
    'focus-visible:outline-emerald-400',
    enabled
      ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/50 hover:bg-emerald-500/30'
      : 'bg-white/5 text-slate-300 border-white/15 hover:text-white hover:bg-white/10'
  ];
}

// --- Active Overlay Null-Safe Getters/Setters & Actions ---

const overlayText = computed({
  get: () => activeOverlay.value?.text ?? '',
  set: (val: string) => {
    if (activeOverlay.value) {
      activeOverlay.value.text = val;
    }
  }
});

const overlayFontFamily = computed({
  get: () => activeOverlay.value?.fontFamily || 'Montserrat',
  set: (val: string) => {
    if (activeOverlay.value) {
      activeOverlay.value.fontFamily = val;
    }
  }
});

const overlayFontSize = computed({
  get: () => activeOverlay.value?.fontSize ?? 100,
  set: (val: number) => {
    if (activeOverlay.value && Number.isFinite(val)) {
      activeOverlay.value.fontSize = val;
    }
  }
});

const overlayFontWeight = computed({
  get: () => {
    const parsed = Number(activeOverlay.value?.fontWeight ?? 900);
    return Number.isFinite(parsed) ? parsed : 900;
  },
  set: (val: number) => {
    if (activeOverlay.value && Number.isFinite(val)) {
      activeOverlay.value.fontWeight = val;
    }
  }
});

const overlayLineHeight = computed({
  get: () => activeOverlay.value?.lineHeight ?? 1.1,
  set: (val: number) => {
    if (activeOverlay.value && Number.isFinite(val)) {
      activeOverlay.value.lineHeight = val;
    }
  }
});

const overlayLetterSpacing = computed({
  get: () => activeOverlay.value?.letterSpacing ?? 0,
  set: (val: number) => {
    if (activeOverlay.value && Number.isFinite(val)) {
      activeOverlay.value.letterSpacing = val;
    }
  }
});

const overlayColor = computed({
  get: () => activeOverlay.value?.color || '#FFFFFF',
  set: (val: string) => {
    if (activeOverlay.value) {
      activeOverlay.value.color = val;
    }
  }
});

const overlayOpacity = computed({
  get: () => activeOverlay.value?.opacity ?? 1,
  set: (val: number) => {
    if (activeOverlay.value && Number.isFinite(val)) {
      activeOverlay.value.opacity = val;
    }
  }
});

const isOutlineEnabled = computed(() => {
  const ov = activeOverlay.value;
  return ov ? ov.showStroke !== false : true;
});

function toggleOutline() {
  const ov = activeOverlay.value;
  if (!ov) return;
  const nextEnabled = ov.showStroke === false;
  ov.showStroke = nextEnabled;
  if (nextEnabled) {
    if (!ov.strokeColor) ov.strokeColor = '#000000';
    if (ov.strokeWidth === undefined) ov.strokeWidth = 5;
  }
}

const overlayStrokeColor = computed({
  get: () => activeOverlay.value?.strokeColor || '#000000',
  set: (val: string) => {
    if (activeOverlay.value) {
      activeOverlay.value.strokeColor = val;
    }
  }
});

const overlayStrokeWidth = computed({
  get: () => activeOverlay.value?.strokeWidth ?? 5,
  set: (val: number) => {
    if (activeOverlay.value && Number.isFinite(val)) {
      activeOverlay.value.strokeWidth = val;
    }
  }
});

const isShadowEnabled = computed(
  () => resolveCoverOverlayShadow(activeOverlay.value).isToggleOn
);

function toggleShadow() {
  const ov = activeOverlay.value;
  if (!ov) return;
  if (resolveCoverOverlayShadow(ov).isToggleOn) {
    ov.shadowBlur = 0;
  } else {
    ov.shadowBlur = DEFAULT_COVER_SHADOW.blur;
    if (!ov.shadowColor) ov.shadowColor = DEFAULT_COVER_SHADOW.color;
    if (ov.shadowOpacity === undefined) {
      ov.shadowOpacity = DEFAULT_COVER_SHADOW.opacity;
    }
    if (ov.shadowOffsetX === undefined) {
      ov.shadowOffsetX = DEFAULT_COVER_SHADOW.offsetX;
    }
    if (ov.shadowOffsetY === undefined) {
      ov.shadowOffsetY = DEFAULT_COVER_SHADOW.offsetY;
    }
  }
}

const overlayShadowColor = computed({
  get: () => activeOverlay.value?.shadowColor || DEFAULT_COVER_SHADOW.color,
  set: (val: string) => {
    if (activeOverlay.value) {
      activeOverlay.value.shadowColor = val;
    }
  }
});

const overlayShadowBlur = computed({
  get: () => resolveCoverOverlayShadow(activeOverlay.value).blur,
  set: (val: number) => {
    if (activeOverlay.value && Number.isFinite(val)) {
      activeOverlay.value.shadowBlur = val;
    }
  }
});

const overlayShadowOpacity = computed({
  get: () => resolveCoverOverlayShadow(activeOverlay.value).opacity,
  set: (val: number) => {
    if (activeOverlay.value && Number.isFinite(val)) {
      activeOverlay.value.shadowOpacity = val;
    }
  }
});

const overlayShadowOffsetX = computed({
  get: () => resolveCoverOverlayShadow(activeOverlay.value).offsetX,
  set: (val: number) => {
    if (activeOverlay.value && Number.isFinite(val)) {
      activeOverlay.value.shadowOffsetX = val;
    }
  }
});

const overlayShadowOffsetY = computed({
  get: () => resolveCoverOverlayShadow(activeOverlay.value).offsetY,
  set: (val: number) => {
    if (activeOverlay.value && Number.isFinite(val)) {
      activeOverlay.value.shadowOffsetY = val;
    }
  }
});

function toggleBackground() {
  const ov = activeOverlay.value;
  if (!ov) return;
  const nextEnabled = !ov.showBackground;
  ov.showBackground = nextEnabled;
  if (nextEnabled) {
    if (!ov.backgroundColor) ov.backgroundColor = '#000000';
    if (ov.backgroundOpacity === undefined) ov.backgroundOpacity = 0.7;
    if (ov.backgroundPadding === undefined) ov.backgroundPadding = 20;
  }
}

const overlayBackgroundColor = computed({
  get: () => activeOverlay.value?.backgroundColor || '#000000',
  set: (val: string) => {
    if (activeOverlay.value) {
      activeOverlay.value.backgroundColor = val;
    }
  }
});

const overlayBackgroundOpacity = computed({
  get: () => activeOverlay.value?.backgroundOpacity ?? 0.7,
  set: (val: number) => {
    if (activeOverlay.value && Number.isFinite(val)) {
      activeOverlay.value.backgroundOpacity = val;
    }
  }
});

const overlayBackgroundPadding = computed({
  get: () => activeOverlay.value?.backgroundPadding ?? 20,
  set: (val: number) => {
    if (activeOverlay.value && Number.isFinite(val)) {
      activeOverlay.value.backgroundPadding = val;
    }
  }
});

const overlayAlign = computed<TextAlignOption>(
  () => activeOverlay.value?.align || 'center'
);

function setOverlayAlign(align: TextAlignOption) {
  const ov = activeOverlay.value;
  if (!ov) return;
  ov.align = align;
}

const overlayRotation = computed({
  get: () => activeOverlay.value?.rotation ?? 0,
  set: (val: number) => {
    if (activeOverlay.value && Number.isFinite(val)) {
      activeOverlay.value.rotation = val;
    }
  }
});

function resetOverlayRotation() {
  const ov = activeOverlay.value;
  if (!ov) return;
  ov.rotation = 0;
}

function addNewOverlay() {
  closeOverlayMenu(false);
  state.addCoverText();
}

function duplicateActiveOverlay() {
  closeOverlayMenu(false);
  const ov = activeOverlay.value;
  if (!ov) return;
  state.duplicateCoverText(ov.id);
}

function deleteActiveOverlay() {
  closeOverlayMenu(false);
  const ov = activeOverlay.value;
  if (!ov) return;
  state.removeCoverText(ov.id);
}

function centerActiveOverlay() {
  const ov = activeOverlay.value;
  if (!ov) return;
  state.centerCoverText(ov.id);
}

function applyDefaultToActiveOverlay() {
  state.applyDefaultCoverStyle(activeOverlay.value?.id);
}

function saveDefaultFromActiveOverlay() {
  state.saveDefaultCoverStyle(activeOverlay.value?.id);
}

function applyActiveTextTransform(mode: TextTransformOption) {
  const ov = activeOverlay.value;
  if (!ov) return;
  ov.textTransform = mode;
  if (!ov.text) return;
  ov.text = transformText(
    mode === 'capitalize' ? ov.text.toLowerCase() : ov.text,
    mode
  );
}

function readInputElement(event: Event): HTMLInputElement | null {
  return event.target instanceof HTMLInputElement ? event.target : null;
}

function updateCoverNumberField(
  event: Event,
  targetRef: { value: number },
  min: number,
  max: number,
  decimals = 0
) {
  const input = readInputElement(event);
  if (!input || input.value === '') return;
  const parsed = Number(input.value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return;
  targetRef.value =
    decimals > 0
      ? Math.round(parsed * 10 ** decimals) / 10 ** decimals
      : Math.round(parsed);
}

function commitClampedField(
  event: Event,
  targetRef: { value: number },
  clampFn: (val: unknown) => number,
  syncElement = false
) {
  const input = readInputElement(event);
  if (!input) return;
  const clamped = clampFn(input.value);
  targetRef.value = clamped;
  if (syncElement) {
    input.value = String(clamped);
  }
}

function resetBackdrop() {
  state.coverBackgroundDim.value = 0;
  state.coverBackgroundBlur.value = 0;
}

const coverFramePreviewXOffset = computed(() =>
  CoverCompositionCoordinator.clampCoverXOffset(state.coverXOffset.value)
);

const coverFramePreviewDim = computed(() =>
  CoverCompositionCoordinator.clampCoverDim(state.coverBackgroundDim.value)
);

const coverFramePreviewBlur = computed(() =>
  CoverCompositionCoordinator.clampCoverBlur(state.coverBackgroundBlur.value)
);

const coverFramePreviewImageStyle = computed<Record<string, string>>(() => {
  const style: Record<string, string> = {
    objectPosition: `${coverFramePreviewXOffset.value}% center`
  };
  const blur = coverFramePreviewBlur.value;
  if (blur > 0) {
    const scaledBlur = Math.max(0.5, Number((blur * 0.12).toFixed(2)));
    const edgeScale = Number((1 + scaledBlur * 0.06).toFixed(4));
    style.filter = `blur(${scaledBlur}px)`;
    style.transform = `scale(${edgeScale})`;
  }
  return style;
});

const coverFramePreviewChips = computed<string[]>(() => {
  if (!state.coverUrl.value) return [];
  const chips: string[] = [];
  if (coverFramePreviewDim.value > 0) {
    chips.push(`Dim ${coverFramePreviewDim.value}%`);
  }
  if (coverFramePreviewBlur.value > 0) {
    chips.push(`Blur ${coverFramePreviewBlur.value}px`);
  }
  return chips;
});

const hasCoverFrameLoadError = ref(false);

watch(
  [
    () => state.coverUrl.value,
    () => state.isCapturingCover.value,
    () => state.coverEnabled.value
  ],
  ([url, capturing, enabled]) => {
    if (url || capturing || !enabled) {
      hasCoverFrameLoadError.value = false;
    }
  }
);

function handleCoverFramePreviewError() {
  hasCoverFrameLoadError.value = true;
  state.coverUrl.value = null;
}

/** Build emerald inspector CSS variable styles for range sliders. */
function buildEmeraldSliderStyle(
  value: unknown,
  min: number,
  max: number,
  fallback: number
): Record<string, string> {
  const numeric = Number(value);
  const resolved = Number.isFinite(numeric) ? numeric : fallback;
  const span = max - min;
  const pct = span > 0 ? ((resolved - min) / span) * 100 : 0;
  const clampedPct = Math.max(0, Math.min(100, pct));
  return {
    '--slider-fill-color': '#34d399',
    '--slider-thumb-color': '#34d399',
    '--slider-track-color': 'rgba(255, 255, 255, 0.38)',
    '--slider-progress': `${clampedPct}%`
  };
}

const coverSliderStyles = computed(() => {
  const ov = activeOverlay.value;
  return {
    duration: buildEmeraldSliderStyle(state.coverDuration.value, 0.5, 5, 1),
    xOffset: buildEmeraldSliderStyle(state.coverXOffset.value, 0, 100, 50),
    dim: buildEmeraldSliderStyle(state.coverBackgroundDim.value, 0, 80, 0),
    blur: buildEmeraldSliderStyle(state.coverBackgroundBlur.value, 0, 20, 0),
    fontSize: buildEmeraldSliderStyle(ov?.fontSize, 20, 200, 100),
    fontWeight: buildEmeraldSliderStyle(ov?.fontWeight, 100, 900, 900),
    lineHeight: buildEmeraldSliderStyle(ov?.lineHeight, 0.8, 2.5, 1.1),
    letterSpacing: buildEmeraldSliderStyle(ov?.letterSpacing, -10, 30, 0),
    opacity: buildEmeraldSliderStyle(ov?.opacity, 0, 1, 1),
    strokeWidth: buildEmeraldSliderStyle(ov?.strokeWidth, 0, 30, 5),
    shadowBlur: buildEmeraldSliderStyle(
      ov?.shadowBlur,
      1,
      50,
      DEFAULT_COVER_SHADOW.blur
    ),
    shadowOpacity: buildEmeraldSliderStyle(
      ov?.shadowOpacity,
      0,
      1,
      DEFAULT_COVER_SHADOW.opacity
    ),
    backgroundOpacity: buildEmeraldSliderStyle(
      ov?.backgroundOpacity,
      0,
      1,
      0.7
    ),
    backgroundPadding: buildEmeraldSliderStyle(
      ov?.backgroundPadding,
      0,
      200,
      20
    ),
    rotation: buildEmeraldSliderStyle(ov?.rotation, -45, 45, 0)
  };
});

onMounted(() => {
  if (state?.coverEnabled?.value) {
    state.coverEditMode.value = true;
  }
});

watch(
  () => state?.coverEnabled?.value,
  enabled => {
    if (enabled) {
      state.coverEditMode.value = true;
    } else {
      state.coverEditMode.value = false;
      state.isPickingCoverFrame.value = false;
    }
  }
);

onUnmounted(() => {
  detachOverlayOutsideListener();
  if (state?.coverEditMode) {
    state.coverEditMode.value = false;
  }
  if (state?.isPickingCoverFrame) {
    state.isPickingCoverFrame.value = false;
  }
});
</script>

<style scoped>
.cover-editor-scroll {
  scroll-padding-bottom: 4.5rem;
}

.inspector-range-slider {
  --slider-track-size: 0.375rem;
  --slider-thumb-size: 0.875rem;
  --slider-track-radius: 999px;
  --slider-thumb-radius: 50%;
  --slider-track-color: rgba(255, 255, 255, 0.38);
  --slider-fill-color: #34d399;
  --slider-thumb-color: #34d399;
  --slider-direction: to right;
  appearance: none;
  -webkit-appearance: none;
  inline-size: 100%;
  block-size: var(--slider-block-size, 2rem);
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.inspector-range-slider:disabled {
  cursor: not-allowed;
}

.inspector-range-slider:dir(rtl) {
  --slider-direction: to left;
}

.inspector-range-compact {
  --slider-block-size: 1.5rem;
}

.inspector-range-slider:focus-visible {
  outline: 2px solid var(--slider-thumb-color);
  outline-offset: 2px;
}

.inspector-range-slider::-webkit-slider-runnable-track {
  block-size: var(--slider-track-size);
  border: 0;
  border-radius: var(--slider-track-radius);
  background: linear-gradient(
    var(--slider-direction),
    var(--slider-fill-color) var(--slider-progress, 100%),
    var(--slider-track-color) var(--slider-progress, 100%)
  );
}

.inspector-range-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  inline-size: var(--slider-thumb-size);
  block-size: var(--slider-thumb-size);
  margin-block-start: calc(
    (var(--slider-track-size) - var(--slider-thumb-size)) / 2
  );
  border: 0;
  border-radius: var(--slider-thumb-radius);
  background: var(--slider-thumb-color);
}

.inspector-range-slider::-moz-range-track {
  block-size: var(--slider-track-size);
  border: 0;
  border-radius: var(--slider-track-radius);
  background: var(--slider-track-color);
}

.inspector-range-slider::-moz-range-progress {
  block-size: var(--slider-track-size);
  border-radius: var(--slider-track-radius);
  background: var(--slider-fill-color);
}

.inspector-range-slider::-moz-range-thumb {
  inline-size: var(--slider-thumb-size);
  block-size: var(--slider-thumb-size);
  border: 0;
  border-radius: var(--slider-thumb-radius);
  background: var(--slider-thumb-color);
}
</style>
