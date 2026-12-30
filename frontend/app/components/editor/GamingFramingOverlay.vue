<template>
  <div
    ref="overlayRef"
    data-testid="gaming-framing-overlay"
    class="gaming-framing-overlay-root absolute inset-0 z-[49] pointer-events-none select-none"
  >
    <!-- Live polite screen-reader announcement -->
    <div class="sr-only" aria-live="polite" aria-atomic="true">
      {{ liveAnnouncement }}
    </div>

    <!-- 16:9 Source Facecam Region Stage -->
    <FacecamRegionStage
      v-if="activeView === 'facecam'"
      :source-width="sourceWidth"
      :source-height="sourceHeight"
      @announce="announce"
      @cancel="handleCancel"
    />

    <!-- 9:16 Live Gaming Split Layout Guides & Direct Ratio Handle -->
    <template v-else>
      <!-- Subtle pane frames with optical corner labels -->
      <div
        data-testid="gaming-facecam-frame-guide"
        aria-hidden="true"
        class="absolute border border-accent-500/70 pointer-events-none"
        :style="facecamFrameStyle"
      >
        <span
          class="absolute top-1.5 left-1.5 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider bg-[#09090B]/85 text-accent-400 border border-accent-500/50"
        >
          Facecam
        </span>
      </div>

      <div
        data-testid="gaming-gameplay-frame-guide"
        aria-hidden="true"
        class="absolute border border-white/25 pointer-events-none"
        :style="gameplayFrameStyle"
      >
        <span
          class="absolute top-1.5 left-1.5 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider bg-[#09090B]/80 text-slate-300 border border-white/20"
        >
          Gameplay
        </span>
      </div>

      <!-- Direct Ratio Drag Handle: full-width dividing seam in Fill, facing edge of Facecam in Fit -->
      <button
        type="button"
        role="slider"
        tabindex="0"
        :data-testid="
          gameplayMode === 'fit'
            ? 'gaming-facecam-edge-handle'
            : 'gaming-split-seam-handle'
        "
        aria-label="Adjust gaming split ratio"
        aria-valuemin="30"
        aria-valuemax="50"
        :aria-valuenow="gamingSplitRatioPercent"
        :aria-valuetext="gamingSplitRatioAriaText"
        class="pointer-events-auto absolute h-5 -translate-y-1/2 flex items-center justify-center cursor-ns-resize touch-none bg-transparent group focus-visible:outline-none"
        :style="ratioHandleStyle"
        @pointerdown.stop="startRatioDrag"
        @pointermove.stop="onRatioPointerMove"
        @pointerup.stop="endRatioDrag"
        @pointercancel.stop="endRatioDrag"
        @lostpointercapture.stop="endRatioDrag"
        @mousedown.stop
        @touchstart.stop
        @wheel.stop
        @keydown="onRatioHandleKeydown"
        @focus="isRatioHandleFocused = true"
        @blur="isRatioHandleFocused = false"
      >
        <span
          aria-hidden="true"
          class="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[2px] transition-colors motion-reduce:transition-none"
          :class="
            isDraggingRatio || isRatioHandleFocused
              ? 'bg-accent-400'
              : 'bg-accent-500/80 group-hover:bg-accent-400'
          "
        ></span>
        <span
          aria-hidden="true"
          class="relative z-10 h-2.5 w-11 flex items-center justify-center bg-[#09090B]/95 border transition-colors motion-reduce:transition-none group-focus-visible:ring-2 group-focus-visible:ring-accent-400"
          :class="
            isDraggingRatio || isRatioHandleFocused
              ? 'border-accent-400'
              : 'border-accent-500/80 group-hover:border-accent-400'
          "
        >
          <span class="w-5 h-[2px] bg-accent-500"></span>
        </span>
        <span
          v-if="isDraggingRatio || isRatioHandleFocused"
          data-testid="gaming-seam-ratio-badge"
          aria-hidden="true"
          class="absolute -top-5 left-1/2 -translate-x-1/2 px-1.5 py-0.5 text-[10px] font-bold font-mono-numbers whitespace-nowrap bg-[#09090B]/95 text-accent-400 border border-accent-500/70"
        >
          {{ gamingSplitRatioLabel }}
        </span>
      </button>
    </template>

    <!-- Unscaled Dockable Unified Viewfinder HUD -->
    <Teleport to="body" :disabled="!isHudFloating">
      <div
        ref="hudRef"
        data-testid="gaming-framing-hud"
        role="region"
        aria-label="Gaming Framing Controls"
        class="gaming-framing-hud-panel pointer-events-auto bg-[#09090B]/95 backdrop-blur-md border shadow-[0_14px_32px_rgba(0,0,0,0.75)] text-slate-200 flex flex-col overflow-hidden"
        :class="
          isHudFloating
            ? [
                'fixed z-[70] max-w-[calc(100vw-16px)] max-h-[calc(100vh-16px)]',
                isDraggingHud ? 'border-accent-500/80' : 'border-surface-border'
              ]
            : 'absolute bottom-2 left-1/2 -translate-x-1/2 z-[60] w-[calc(100%-12px)] max-w-[356px] max-h-[calc(100%-16px)] border-surface-border'
        "
        :style="hudFloatingStyle"
        @mousedown.stop
        @touchstart.stop
        @wheel.stop
      >
        <!-- Drag Handle Strip -->
        <div
          class="shrink-0 flex items-center justify-between gap-2 px-2.5 py-1.5 border-b select-none transition-colors motion-reduce:transition-none"
          :class="
            isDraggingHud
              ? 'border-accent-500/70 bg-surface-panel'
              : 'border-surface-border bg-surface-card/90 hover:bg-surface-panel/80'
          "
        >
          <button
            ref="dragHandleRef"
            type="button"
            data-testid="gaming-framing-hud-handle"
            aria-roledescription="draggable handle"
            aria-label="Move gaming framing controls. Drag or use arrow keys to move, press Enter or Space to toggle float and dock, double-click or press 0 to dock."
            title="Drag to move (double-click to snap back)"
            class="flex-1 min-w-0 flex items-center gap-1.5 py-0.5 text-left touch-none active:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
            :class="isDraggingHud ? 'cursor-grabbing' : 'cursor-grab'"
            @pointerdown="startHudDrag"
            @dblclick.stop="resetHudPosition"
            @keydown="onHandleKeydown"
          >
            <Icon
              name="ri:draggable"
              aria-hidden="true"
              class="text-xs shrink-0"
              :class="isDraggingHud ? 'text-accent-400' : 'text-slate-400'"
            />
            <span
              class="text-[10px] font-semibold uppercase tracking-wider text-slate-300 truncate"
            >
              Gaming Framing
            </span>
            <span
              v-if="!isHudFloating"
              class="ml-auto text-[10px] text-slate-400 shrink-0"
            >
              Drag to move
            </span>
          </button>

          <button
            v-if="isHudFloating"
            type="button"
            data-testid="gaming-hud-dock-btn"
            aria-label="Dock gaming framing controls back to preview"
            class="cursor-pointer shrink-0 px-2 py-1 text-[10px] font-medium border border-surface-border bg-surface-panel text-slate-300 hover:text-white hover:border-accent-500/60 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
            @click="resetHudPosition"
          >
            Dock
          </button>
        </div>

        <div class="p-2.5 space-y-2 overflow-y-auto">
          <!-- Row 1 (always visible): Layout | Facecam Region switcher -->
          <div
            role="group"
            aria-label="Gaming framing view"
            class="grid grid-cols-2 border border-surface-border bg-surface-card p-0.5"
          >
            <button
              type="button"
              data-testid="gaming-view-layout-btn"
              :aria-pressed="activeView === 'layout'"
              class="cursor-pointer py-1 px-2 text-[11px] font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              :class="
                activeView === 'layout'
                  ? 'bg-accent-500 text-surface-dark hover:bg-accent-400'
                  : 'text-slate-300 hover:text-white hover:bg-surface-panel'
              "
              @click="switchView('layout')"
            >
              Layout
            </button>
            <button
              type="button"
              data-testid="gaming-view-facecam-btn"
              :aria-pressed="activeView === 'facecam'"
              class="cursor-pointer py-1 px-2 text-[11px] font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              :class="
                activeView === 'facecam'
                  ? 'bg-accent-500 text-surface-dark hover:bg-accent-400'
                  : 'text-slate-300 hover:text-white hover:bg-surface-panel'
              "
              @click="switchView('facecam')"
            >
              Facecam Region
            </button>
          </div>

          <!-- ==================== LAYOUT VIEW ==================== -->
          <template v-if="activeView === 'layout'">
            <!-- Row 2 (always visible): Compact Cam Position + Cam/Game Fill/Fit toggles -->
            <div class="grid grid-cols-3 gap-1.5">
              <div class="space-y-1">
                <span
                  class="block text-[9.5px] uppercase tracking-wider text-slate-400 font-semibold"
                >
                  Cam Pos
                </span>
                <div
                  role="group"
                  aria-label="Facecam position"
                  class="grid grid-cols-2 border border-surface-border bg-surface-card p-0.5"
                >
                  <button
                    type="button"
                    data-testid="gaming-hud-position-top"
                    :aria-pressed="facecamPosition === 'top'"
                    aria-label="Place facecam on top"
                    class="cursor-pointer py-1 text-[10px] font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                    :class="
                      facecamPosition === 'top'
                        ? 'bg-accent-500 text-surface-dark'
                        : 'text-slate-300 hover:text-white hover:bg-surface-panel'
                    "
                    @click="selectFacecamPosition('top')"
                  >
                    Top
                  </button>
                  <button
                    type="button"
                    data-testid="gaming-hud-position-bottom"
                    :aria-pressed="facecamPosition === 'bottom'"
                    aria-label="Place facecam on bottom"
                    class="cursor-pointer py-1 text-[10px] font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                    :class="
                      facecamPosition === 'bottom'
                        ? 'bg-accent-500 text-surface-dark'
                        : 'text-slate-300 hover:text-white hover:bg-surface-panel'
                    "
                    @click="selectFacecamPosition('bottom')"
                  >
                    Bot
                  </button>
                </div>
              </div>

              <div class="space-y-1">
                <span
                  class="block text-[9.5px] uppercase tracking-wider text-slate-400 font-semibold"
                >
                  Facecam
                </span>
                <div
                  role="group"
                  aria-label="Facecam framing"
                  class="grid grid-cols-2 border border-surface-border bg-surface-card p-0.5"
                >
                  <button
                    type="button"
                    data-testid="gaming-hud-facecam-fill"
                    :aria-pressed="facecamMode === 'fill'"
                    class="cursor-pointer py-1 text-[10px] font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                    :class="
                      facecamMode === 'fill'
                        ? 'bg-accent-500 text-surface-dark'
                        : 'text-slate-300 hover:text-white hover:bg-surface-panel'
                    "
                    @click="selectFacecamMode('fill')"
                  >
                    Fill
                  </button>
                  <button
                    type="button"
                    data-testid="gaming-hud-facecam-fit"
                    :aria-pressed="facecamMode === 'fit'"
                    class="cursor-pointer py-1 text-[10px] font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                    :class="
                      facecamMode === 'fit'
                        ? 'bg-accent-500 text-surface-dark'
                        : 'text-slate-300 hover:text-white hover:bg-surface-panel'
                    "
                    @click="selectFacecamMode('fit')"
                  >
                    Fit
                  </button>
                </div>
              </div>

              <div class="space-y-1">
                <span
                  class="block text-[9.5px] uppercase tracking-wider text-slate-400 font-semibold"
                >
                  Gameplay
                </span>
                <div
                  role="group"
                  aria-label="Gameplay framing"
                  class="grid grid-cols-2 border border-surface-border bg-surface-card p-0.5"
                >
                  <button
                    type="button"
                    data-testid="gaming-hud-gameplay-fill"
                    :aria-pressed="gameplayMode === 'fill'"
                    class="cursor-pointer py-1 text-[10px] font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                    :class="
                      gameplayMode === 'fill'
                        ? 'bg-accent-500 text-surface-dark'
                        : 'text-slate-300 hover:text-white hover:bg-surface-panel'
                    "
                    @click="selectGameplayMode('fill')"
                  >
                    Fill
                  </button>
                  <button
                    type="button"
                    data-testid="gaming-hud-gameplay-fit"
                    :aria-pressed="gameplayMode === 'fit'"
                    class="cursor-pointer py-1 text-[10px] font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                    :class="
                      gameplayMode === 'fit'
                        ? 'bg-accent-500 text-surface-dark'
                        : 'text-slate-300 hover:text-white hover:bg-surface-panel'
                    "
                    @click="selectGameplayMode('fit')"
                  >
                    Fit
                  </button>
                </div>
              </div>
            </div>

            <!-- Row 3 (always visible): Split Ratio chips + slim slider -->
            <div class="space-y-1.5">
              <div class="flex items-center justify-between gap-2">
                <label
                  for="gaming-hud-ratio-slider"
                  class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold"
                >
                  {{ gamingSplitRatioHeading }}
                </label>
                <span
                  data-testid="gaming-hud-ratio-readout"
                  class="font-mono-numbers text-[11px] font-semibold text-accent-400 bg-surface-card border border-surface-border px-1.5 py-0.5"
                >
                  {{ gamingSplitRatioLabel }}
                </span>
              </div>

              <div class="flex items-center gap-1.5">
                <div
                  role="group"
                  aria-label="Split ratio presets"
                  class="grid grid-cols-3 gap-1 shrink-0"
                >
                  <button
                    v-for="chip in ratioChips"
                    :key="chip.pct"
                    type="button"
                    :data-testid="`gaming-ratio-chip-${chip.pct}`"
                    :aria-pressed="gamingSplitRatioPercent === chip.pct"
                    class="cursor-pointer px-1.5 py-1 text-[10px] font-mono-numbers font-semibold border transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                    :class="
                      gamingSplitRatioPercent === chip.pct
                        ? 'bg-accent-500/20 border-accent-500 text-accent-400'
                        : 'bg-surface-card border-surface-border text-slate-300 hover:text-white hover:border-white/30'
                    "
                    @click="setSplitRatioPercent(chip.pct)"
                  >
                    {{ chip.label }}
                  </button>
                </div>

                <input
                  id="gaming-hud-ratio-slider"
                  data-testid="gaming-hud-ratio-slider"
                  type="range"
                  min="30"
                  max="50"
                  step="1"
                  :value="gamingSplitRatioPercent"
                  :aria-valuetext="gamingSplitRatioAriaText"
                  class="flex-1 min-w-0 h-1.5 bg-surface-border accent-accent-500 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                  @input="onRatioSliderInput"
                />
              </div>
            </div>

            <!-- Collapsible Mutually Exclusive Drawer Panels -->
            <div
              v-if="activeDrawer === 'position'"
              data-testid="gaming-drawer-position-panel"
              class="bg-surface-card border border-surface-border p-2 space-y-2"
            >
              <template v-if="gameplayMode === 'fill'">
                <div class="space-y-1">
                  <div class="flex items-center justify-between gap-2">
                    <label
                      for="gaming-hud-pan-slider"
                      class="text-[11px] text-slate-300 font-medium"
                    >
                      Gameplay Pan
                    </label>
                    <span
                      data-testid="gaming-hud-pan-readout"
                      class="font-mono-numbers text-[11px] font-semibold text-accent-400"
                    >
                      {{ Math.round(gameplayPanX) }}%
                    </span>
                  </div>
                  <input
                    id="gaming-hud-pan-slider"
                    data-testid="gaming-hud-pan-slider"
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    :value="Math.round(gameplayPanX)"
                    :aria-valuetext="`Gameplay horizontal pan ${Math.round(gameplayPanX)} percent`"
                    class="w-full h-1.5 bg-surface-border accent-accent-500 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                    @input="onGameplayPanInput"
                  />
                  <div
                    class="flex justify-between text-[9px] text-slate-400 font-semibold uppercase"
                  >
                    <span>Left</span>
                    <span>Center</span>
                    <span>Right</span>
                  </div>
                </div>
              </template>

              <template v-else>
                <div class="flex items-center justify-between gap-2">
                  <span
                    class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold"
                  >
                    Vertical Position
                  </span>
                  <button
                    v-if="!isGamingVerticalDefault"
                    type="button"
                    data-testid="gaming-hud-vertical-reset-btn"
                    class="cursor-pointer px-1.5 py-0.5 text-[10px] font-semibold border border-surface-border bg-surface-panel text-slate-300 hover:text-white hover:border-white/30 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                    @click="handleResetGamingVertical"
                  >
                    Reset
                  </button>
                </div>

                <div class="space-y-1">
                  <div class="flex items-center justify-between gap-2">
                    <label
                      for="gaming-hud-facecam-vertical-slider"
                      class="text-[11px] text-slate-300 font-medium"
                    >
                      Facecam Vertical
                    </label>
                    <span
                      data-testid="gaming-hud-facecam-vertical-readout"
                      class="font-mono-numbers text-[11px] font-semibold text-accent-400"
                    >
                      {{ facecamVerticalPercent }}%
                    </span>
                  </div>
                  <input
                    id="gaming-hud-facecam-vertical-slider"
                    data-testid="gaming-hud-facecam-vertical-slider"
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    :value="facecamVerticalPercent"
                    :aria-valuetext="`Facecam vertical position ${facecamVerticalPercent} percent`"
                    class="w-full h-1.5 bg-surface-border accent-accent-500 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                    @input="onGamingVerticalInput('facecam', $event)"
                  />
                </div>

                <div class="space-y-1">
                  <div class="flex items-center justify-between gap-2">
                    <label
                      for="gaming-hud-gameplay-vertical-slider"
                      class="text-[11px] text-slate-300 font-medium"
                    >
                      Gameplay Vertical
                    </label>
                    <span
                      data-testid="gaming-hud-gameplay-vertical-readout"
                      class="font-mono-numbers text-[11px] font-semibold text-accent-400"
                    >
                      {{ gameplayVerticalPercent }}%
                    </span>
                  </div>
                  <input
                    id="gaming-hud-gameplay-vertical-slider"
                    data-testid="gaming-hud-gameplay-vertical-slider"
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    :value="gameplayVerticalPercent"
                    :aria-valuetext="`Gameplay vertical position ${gameplayVerticalPercent} percent`"
                    class="w-full h-1.5 bg-surface-border accent-accent-500 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                    @input="onGamingVerticalInput('gameplay', $event)"
                  />
                </div>
              </template>
            </div>

            <div
              v-if="activeDrawer === 'backdrop' && showBackdropDrawer"
              data-testid="gaming-drawer-backdrop-panel"
              class="bg-surface-card border border-surface-border p-2 space-y-2"
            >
              <div
                role="group"
                aria-label="Background treatment"
                class="grid grid-cols-2 border border-surface-border bg-surface-panel p-0.5"
              >
                <button
                  type="button"
                  data-testid="gaming-hud-bg-black"
                  :aria-pressed="landscapeBackground === 'black'"
                  class="cursor-pointer py-1 px-2 text-[10.5px] font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                  :class="
                    landscapeBackground === 'black'
                      ? 'bg-accent-500 text-surface-dark'
                      : 'text-slate-300 hover:text-white hover:bg-surface-card'
                  "
                  @click="setLandscapeBackground('black')"
                >
                  Solid Black
                </button>
                <button
                  type="button"
                  data-testid="gaming-hud-bg-blur"
                  :aria-pressed="landscapeBackground === 'blur'"
                  class="cursor-pointer py-1 px-2 text-[10.5px] font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                  :class="
                    landscapeBackground === 'blur'
                      ? 'bg-accent-500 text-surface-dark'
                      : 'text-slate-300 hover:text-white hover:bg-surface-card'
                  "
                  @click="setLandscapeBackground('blur')"
                >
                  Blurred Video
                </button>
              </div>

              <template v-if="landscapeBackground === 'blur'">
                <div class="space-y-1">
                  <div class="flex items-center justify-between gap-2">
                    <label
                      for="gaming-hud-blur-slider"
                      class="text-[11px] text-slate-300 font-medium"
                    >
                      Blur Radius
                    </label>
                    <span
                      class="font-mono-numbers text-[11px] font-semibold text-accent-400"
                    >
                      {{ landscapeBlurRadius }}px
                    </span>
                  </div>
                  <input
                    id="gaming-hud-blur-slider"
                    data-testid="gaming-hud-blur-slider"
                    type="range"
                    min="5"
                    max="50"
                    step="1"
                    :value="landscapeBlurRadius"
                    :aria-valuetext="`Blur radius ${landscapeBlurRadius} pixels`"
                    class="w-full h-1.5 bg-surface-border accent-accent-500 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                    @input="onBlurRadiusInput"
                  />
                </div>

                <div class="space-y-1">
                  <div class="flex items-center justify-between gap-2">
                    <label
                      for="gaming-hud-darkness-slider"
                      class="text-[11px] text-slate-300 font-medium"
                    >
                      Dimming Overlay
                    </label>
                    <span
                      class="font-mono-numbers text-[11px] font-semibold text-accent-400"
                    >
                      {{ landscapeDarkness }}%
                    </span>
                  </div>
                  <input
                    id="gaming-hud-darkness-slider"
                    data-testid="gaming-hud-darkness-slider"
                    type="range"
                    min="0"
                    max="80"
                    step="5"
                    :value="landscapeDarkness"
                    :aria-valuetext="`Dimming overlay ${landscapeDarkness} percent`"
                    class="w-full h-1.5 bg-surface-border accent-accent-500 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                    @input="onDarknessInput"
                  />
                </div>
              </template>
            </div>

            <!-- Inline Error Alert (e.g. failed source Facecam save on Done) -->
            <p
              v-if="saveError"
              role="alert"
              class="text-[11px] text-red-300 bg-red-950/60 border border-red-500/40 px-2 py-1 leading-snug"
            >
              {{ saveError }}
            </p>

            <!-- Layout Footer: Drawers + Reset | Cancel + Done -->
            <div
              class="flex items-center justify-between gap-1.5 pt-1 border-t border-surface-border/70"
            >
              <div class="flex items-center gap-1">
                <button
                  type="button"
                  data-testid="gaming-drawer-position-btn"
                  :aria-expanded="activeDrawer === 'position'"
                  class="cursor-pointer px-2 py-1 text-[10.5px] font-medium border transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                  :class="
                    activeDrawer === 'position'
                      ? 'bg-surface-panel border-accent-500/70 text-white'
                      : 'bg-surface-card border-surface-border text-slate-300 hover:text-white hover:border-white/30'
                  "
                  @click="toggleDrawer('position')"
                >
                  Position
                </button>
                <button
                  v-if="showBackdropDrawer"
                  type="button"
                  data-testid="gaming-drawer-backdrop-btn"
                  :aria-expanded="activeDrawer === 'backdrop'"
                  class="cursor-pointer px-2 py-1 text-[10.5px] font-medium border transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                  :class="
                    activeDrawer === 'backdrop'
                      ? 'bg-surface-panel border-accent-500/70 text-white'
                      : 'bg-surface-card border-surface-border text-slate-300 hover:text-white hover:border-white/30'
                  "
                  @click="toggleDrawer('backdrop')"
                >
                  Backdrop
                </button>
                <button
                  type="button"
                  data-testid="gaming-hud-reset-btn"
                  :disabled="!hasCustomGamingFraming || isSaving"
                  class="px-2 py-1 text-[10.5px] font-medium border border-surface-border bg-surface-card text-slate-300 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                  :class="
                    !hasCustomGamingFraming || isSaving
                      ? 'opacity-45 cursor-not-allowed'
                      : 'cursor-pointer hover:text-white hover:border-white/30 active:bg-surface-panel'
                  "
                  @click="handleReset"
                >
                  Reset
                </button>
              </div>

              <div class="flex items-center gap-1">
                <button
                  type="button"
                  data-testid="gaming-hud-cancel-btn"
                  class="cursor-pointer px-2 py-1 text-[11px] font-medium border border-surface-border bg-surface-card text-slate-300 hover:text-white hover:border-white/30 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                  @click="handleCancel"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="gaming-hud-done-btn"
                  :disabled="isSaving || isRedetecting"
                  class="cursor-pointer px-2.5 py-1 text-[11px] font-semibold bg-accent-500 text-surface-dark hover:bg-accent-400 active:bg-accent-600 disabled:opacity-50 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400"
                  @click="handleDone"
                >
                  {{ isSaving ? 'Saving...' : 'Done' }}
                </button>
              </div>
            </div>
          </template>

          <!-- ==================== FACECAM REGION VIEW ==================== -->
          <template v-else>
            <!-- Aspect Ratio Presets -->
            <div class="flex items-center justify-between gap-2">
              <span
                class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold w-12 shrink-0"
              >
                Aspect
              </span>
              <div
                role="group"
                aria-label="Aspect ratio presets"
                class="flex items-center gap-1 flex-1 min-w-0"
              >
                <button
                  v-for="preset in ASPECT_PRESETS"
                  :key="preset.id"
                  type="button"
                  :data-testid="`facecam-aspect-${preset.testId}`"
                  :aria-pressed="aspectPreset === preset.id"
                  class="cursor-pointer flex-1 min-w-0 py-1 px-1 text-[10px] font-semibold whitespace-nowrap border transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                  :class="
                    aspectPreset === preset.id
                      ? 'bg-accent-500 border-accent-500 text-surface-dark'
                      : 'bg-surface-card border-surface-border text-slate-300 hover:text-white hover:border-white/30'
                  "
                  @click="selectAspectPreset(preset.id, preset.label)"
                >
                  {{ preset.label }}
                </button>
              </div>
            </div>

            <!-- Save Scope Selector -->
            <div class="flex items-center justify-between gap-2">
              <span
                class="text-[10px] uppercase tracking-wider text-slate-400 font-semibold w-12 shrink-0"
              >
                Save to
              </span>
              <div
                role="group"
                aria-label="Save scope"
                class="grid grid-cols-2 flex-1 min-w-0 border border-surface-border bg-surface-card p-0.5"
              >
                <button
                  type="button"
                  data-testid="facecam-scope-source"
                  :aria-pressed="saveScope === 'source'"
                  class="cursor-pointer py-1 px-2 text-[10.5px] font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                  :class="
                    saveScope === 'source'
                      ? 'bg-accent-500 text-surface-dark'
                      : 'text-slate-300 hover:text-white hover:bg-surface-panel'
                  "
                  @click="setScope('source')"
                >
                  Source Video
                </button>
                <button
                  type="button"
                  data-testid="facecam-scope-clip"
                  :aria-pressed="saveScope === 'clip'"
                  class="cursor-pointer py-1 px-2 text-[10.5px] font-semibold transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                  :class="
                    saveScope === 'clip'
                      ? 'bg-accent-500 text-surface-dark'
                      : 'text-slate-300 hover:text-white hover:bg-surface-panel'
                  "
                  @click="setScope('clip')"
                >
                  This Clip
                </button>
              </div>
            </div>

            <!-- Inline Error Alert -->
            <p
              v-if="saveError"
              role="alert"
              class="text-[11px] text-red-300 bg-red-950/60 border border-red-500/40 px-2 py-1 leading-snug"
            >
              {{ saveError }}
            </p>

            <!-- Detection Status Notice -->
            <p
              v-else-if="noticeMessage"
              data-testid="facecam-redetect-notice"
              role="status"
              class="text-[11px] text-amber-200 bg-amber-950/50 border border-amber-500/40 px-2 py-1 leading-snug"
            >
              {{ noticeMessage }}
            </p>

            <!-- Facecam Footer Actions -->
            <div
              class="flex items-center justify-between gap-2 pt-1 border-t border-surface-border/70"
            >
              <button
                type="button"
                data-testid="facecam-redetect-btn"
                :disabled="isRedetecting || isSaving || !canRedetect"
                :aria-busy="isRedetecting"
                class="cursor-pointer inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium border border-surface-border bg-surface-card text-slate-200 hover:text-white hover:border-white/30 active:bg-surface-panel disabled:opacity-50 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                @click="handleRedetect"
              >
                <Icon
                  :name="isRedetecting ? 'ri:loader-4-line' : 'ri:focus-3-line'"
                  aria-hidden="true"
                  class="text-xs shrink-0"
                  :class="{
                    'animate-spin motion-reduce:animate-none': isRedetecting
                  }"
                />
                <span>{{ isRedetecting ? 'Detecting...' : 'Re-detect' }}</span>
              </button>
              <div class="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="facecam-cancel-btn"
                  class="cursor-pointer px-2.5 py-1 text-[11px] font-medium border border-surface-border bg-surface-card text-slate-300 hover:text-white hover:border-white/30 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                  @click="handleCancel"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="facecam-save-btn"
                  :disabled="isSaving || isRedetecting"
                  class="cursor-pointer px-3 py-1 text-[11px] font-semibold bg-accent-500 text-surface-dark hover:bg-accent-400 active:bg-accent-600 disabled:opacity-50 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400"
                  @click="handleDone"
                >
                  {{ isSaving ? 'Saving...' : 'Done' }}
                </button>
              </div>
            </div>
          </template>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import {
  DEFAULT_FACECAM_BOX,
  GAMING_SPLIT_RATIO_DEFAULT,
  GAMING_SPLIT_RATIO_MAX,
  GAMING_SPLIT_RATIO_MIN,
  clampGamingSplitRatio,
  computeGamingFitVerticalMetrics,
  isDefaultGamingVerticalPlacement,
  resolveGamingFitVerticalOrder
} from '@yonru/remotion';
import FacecamRegionStage from './FacecamRegionStage.vue';
import { useClipperState } from '../../composables/useClipperState';
import { useDraggableHud } from '../../composables/useDraggableHud';
import {
  areFacecamBoxesEqual,
  clampFacecamBox,
  resolveFacecamPresetPixelAspect
} from '../../composables/useFacecamRegionMode';
import type {
  FacecamAspectPreset,
  FacecamBox,
  FacecamMode,
  FacecamPosition,
  FacecamSaveScope,
  GameplayMode,
  GamingFramingDrawer,
  GamingFramingView
} from '../../types/clipper';

interface Props {
  sourceWidth?: number;
  sourceHeight?: number;
}

const props = withDefaults(defineProps<Props>(), {
  sourceWidth: 1920,
  sourceHeight: 1080
});

const CANVAS_WIDTH = 1080;
const CANVAS_HEIGHT = 1920;

const state = useClipperState();
const overlayRef = ref<HTMLElement | null>(null);
const hudRef = ref<HTMLElement | null>(null);
const dragHandleRef = ref<HTMLElement | null>(null);
const liveAnnouncement = ref('');
const activeDrawer = ref<GamingFramingDrawer>(null);
const isRatioHandleFocused = ref(false);
const isDraggingRatio = ref(false);

const ASPECT_PRESETS: ReadonlyArray<{
  id: FacecamAspectPreset;
  label: string;
  testId: string;
}> = [
  { id: 'free', label: 'Free', testId: 'free' },
  { id: 'pane', label: 'Match Pane', testId: 'pane' },
  { id: '16:9', label: '16:9', testId: '16-9' },
  { id: '4:3', label: '4:3', testId: '4-3' },
  { id: '1:1', label: '1:1', testId: '1-1' }
];

const activeView = computed<GamingFramingView>(() =>
  state.gamingFramingView?.value === 'facecam' ? 'facecam' : 'layout'
);

const draft = computed<FacecamBox>(
  () =>
    state.facecamRegionDraft?.value ??
    state.effectiveFacecamBox?.value ??
    DEFAULT_FACECAM_BOX
);

const gamingSplitRatio = computed<number>(() =>
  clampGamingSplitRatio(
    state.gamingSplitRatio?.value ?? GAMING_SPLIT_RATIO_DEFAULT
  )
);
const gamingSplitRatioPercent = computed<number>(() =>
  Math.round(gamingSplitRatio.value * 100)
);
const facecamPosition = computed<FacecamPosition>(() =>
  state.facecamPosition?.value === 'bottom' ? 'bottom' : 'top'
);
const isFacecamBottom = computed<boolean>(
  () => facecamPosition.value === 'bottom'
);
const facecamMode = computed<FacecamMode>(() =>
  state.facecamMode?.value === 'fit' ? 'fit' : 'fill'
);
const gameplayMode = computed<GameplayMode>(() =>
  state.gameplayMode?.value === 'fit' ? 'fit' : 'fill'
);
const gameplayPanX = computed<number>(() => state.gameplayPanX?.value ?? 50);
const landscapeBackground = computed<'black' | 'blur'>(() =>
  state.landscapeBackground?.value === 'blur' ? 'blur' : 'black'
);
const landscapeBlurRadius = computed<number>(
  () => state.landscapeBlurRadius?.value ?? 25
);
const landscapeDarkness = computed<number>(
  () => state.landscapeDarkness?.value ?? 35
);

const showBackdropDrawer = computed<boolean>(
  () => facecamMode.value === 'fit' || gameplayMode.value === 'fit'
);

watch(showBackdropDrawer, visible => {
  if (!visible && activeDrawer.value === 'backdrop') {
    activeDrawer.value = null;
  }
});

const gamingSplitRatioHeading = computed<string>(() =>
  isFacecamBottom.value
    ? 'Split Ratio (Game / Cam)'
    : 'Split Ratio (Cam / Game)'
);

const gamingSplitRatioLabel = computed<string>(() =>
  isFacecamBottom.value
    ? `${100 - gamingSplitRatioPercent.value}/${gamingSplitRatioPercent.value}`
    : `${gamingSplitRatioPercent.value}/${100 - gamingSplitRatioPercent.value}`
);

const gamingSplitRatioAriaText = computed<string>(() =>
  isFacecamBottom.value
    ? `Top gameplay ${100 - gamingSplitRatioPercent.value} percent, bottom facecam ${gamingSplitRatioPercent.value} percent`
    : `Top facecam ${gamingSplitRatioPercent.value} percent, bottom gameplay ${100 - gamingSplitRatioPercent.value} percent`
);

const ratioChips = computed(() =>
  [35, 40, 50].map(pct => ({
    pct,
    label: isFacecamBottom.value ? `${100 - pct}/${pct}` : `${pct}/${100 - pct}`
  }))
);

const gamingVerticalOrder = computed(() =>
  resolveGamingFitVerticalOrder(
    facecamPosition.value,
    state.facecamVerticalY?.value,
    state.gameplayVerticalY?.value
  )
);
const facecamVerticalPercent = computed<number>(() =>
  Math.round(gamingVerticalOrder.value.facecamPct)
);
const gameplayVerticalPercent = computed<number>(() =>
  Math.round(gamingVerticalOrder.value.gameplayPct)
);
const isGamingVerticalDefault = computed<boolean>(() =>
  isDefaultGamingVerticalPlacement(
    state.facecamVerticalY?.value,
    state.gameplayVerticalY?.value
  )
);

const fitMetrics = computed(() => {
  if (gameplayMode.value !== 'fit') return null;
  return computeGamingFitVerticalMetrics(
    props.sourceWidth,
    props.sourceHeight,
    {
      videoLayout: 'gaming_split',
      isLandscape: false,
      gamingSplitRatio: gamingSplitRatio.value,
      facecamPosition: facecamPosition.value,
      facecamMode: facecamMode.value,
      gameplayMode: 'fit',
      gameplayPanX: gameplayPanX.value,
      facecamVerticalY: state.facecamVerticalY?.value ?? null,
      gameplayVerticalY: state.gameplayVerticalY?.value ?? null,
      facecamBox: draft.value,
      containerWidth: CANVAS_WIDTH,
      containerHeight: CANVAS_HEIGHT,
      panelHeight: CANVAS_HEIGHT / 2,
      videoDisplayWidth: CANVAS_WIDTH,
      videoDisplayHeight: CANVAS_HEIGHT,
      sourceWidth: props.sourceWidth,
      sourceHeight: props.sourceHeight
    }
  );
});

function destRectToPercentStyle(rect: {
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}) {
  return {
    left: `${(rect.dx / CANVAS_WIDTH) * 100}%`,
    top: `${(rect.dy / CANVAS_HEIGHT) * 100}%`,
    width: `${(rect.dw / CANVAS_WIDTH) * 100}%`,
    height: `${(rect.dh / CANVAS_HEIGHT) * 100}%`
  };
}

const facecamFrameStyle = computed(() => {
  if (gameplayMode.value === 'fit' && fitMetrics.value) {
    return destRectToPercentStyle(fitMetrics.value.facecamDestRect);
  }
  const heightPct = gamingSplitRatio.value * 100;
  return {
    left: '0%',
    width: '100%',
    top: isFacecamBottom.value ? `${100 - heightPct}%` : '0%',
    height: `${heightPct}%`
  };
});

const gameplayFrameStyle = computed(() => {
  if (gameplayMode.value === 'fit' && fitMetrics.value) {
    return destRectToPercentStyle(fitMetrics.value.gameplayDestRect);
  }
  const facecamPct = gamingSplitRatio.value * 100;
  return {
    left: '0%',
    width: '100%',
    top: isFacecamBottom.value ? '0%' : `${facecamPct}%`,
    height: `${100 - facecamPct}%`
  };
});

const ratioHandleStyle = computed(() => {
  if (gameplayMode.value === 'fit' && fitMetrics.value) {
    const r = fitMetrics.value.facecamDestRect;
    const edgeY = isFacecamBottom.value ? r.dy : r.dy + r.dh;
    return {
      left: `${(r.dx / CANVAS_WIDTH) * 100}%`,
      width: `${(r.dw / CANVAS_WIDTH) * 100}%`,
      top: `${(edgeY / CANVAS_HEIGHT) * 100}%`
    };
  }
  const seamPct = isFacecamBottom.value
    ? (1 - gamingSplitRatio.value) * 100
    : gamingSplitRatio.value * 100;
  return {
    left: '0%',
    width: '100%',
    top: `${seamPct}%`
  };
});

const aspectPreset = computed<FacecamAspectPreset>(
  () => state.facecamRegionAspectPreset?.value ?? 'free'
);
const activeLockedPixelAspect = computed<number | null>(() =>
  resolveFacecamPresetPixelAspect(aspectPreset.value, gamingSplitRatio.value)
);

const saveScope = computed<FacecamSaveScope>(
  () => state.facecamRegionSaveScope?.value ?? 'source'
);
const isSaving = computed<boolean>(() =>
  Boolean(state.isSavingSourceFacecamBox?.value)
);
const isRedetecting = computed<boolean>(() =>
  Boolean(state.isRedetectingFacecamBox?.value)
);
const canRedetect = computed<boolean>(() => Boolean(state.folderName?.value));
const saveError = computed<string | null>(
  () => state.facecamRegionSaveError?.value ?? null
);
const noticeMessage = computed<string | null>(
  () => state.facecamRegionNotice?.value ?? null
);
const hasCustomGamingFraming = computed<boolean>(() =>
  Boolean(state.hasCustomGamingFraming?.value)
);

watch(
  [() => props.sourceWidth, () => props.sourceHeight, gamingSplitRatio],
  ([srcW, srcH]) => {
    const currentDraft = state.facecamRegionDraft?.value;
    if (!state.gamingFramingMode?.value || !currentDraft) return;
    if (aspectPreset.value === 'pane') {
      state.setFacecamAspectPreset?.('pane', srcW, srcH);
      return;
    }
    const lockedAspect = activeLockedPixelAspect.value;
    const clamped = clampFacecamBox(currentDraft, srcW, srcH, lockedAspect);
    if (!areFacecamBoxesEqual(currentDraft, clamped, 0.0001)) {
      state.updateFacecamRegionDraft?.(clamped, srcW, srcH, lockedAspect);
    }
  },
  { immediate: true }
);

const {
  isHudFloating,
  isDraggingHud,
  hudFloatingStyle,
  startHudDrag,
  resetHudPosition,
  onHandleKeydown
} = useDraggableHud({
  hudRef,
  dragHandleRef,
  position: computed(() => state.facecamRegionHudPosition?.value ?? null),
  setPosition: pos => state.setFacecamRegionHudPosition?.(pos),
  resetPosition: () => state.resetFacecamRegionHudPosition?.(),
  reclampTriggers: [
    activeView,
    activeDrawer,
    gameplayMode,
    facecamMode,
    landscapeBackground,
    saveError,
    noticeMessage,
    saveScope,
    aspectPreset
  ]
});

function announce(message: string) {
  liveAnnouncement.value = message;
}

function switchView(view: GamingFramingView) {
  state.setGamingFramingView?.(view);
  announce(
    view === 'facecam'
      ? 'Switched to Facecam Region view'
      : 'Switched to Gaming Split Layout view'
  );
}

function toggleDrawer(drawer: Exclude<GamingFramingDrawer, null>) {
  activeDrawer.value = activeDrawer.value === drawer ? null : drawer;
}

function selectFacecamPosition(position: FacecamPosition) {
  state.setFacecamPosition?.(position);
}

function selectFacecamMode(mode: FacecamMode) {
  state.setFacecamMode?.(mode, {
    sourceWidth: props.sourceWidth,
    sourceHeight: props.sourceHeight,
    facecamBox: draft.value
  });
  announce(
    mode === 'fit'
      ? 'Facecam framing set to Fit. Full cut shown without cropping.'
      : 'Facecam framing set to Fill.'
  );
}

function selectGameplayMode(mode: GameplayMode) {
  if (state.gameplayMode) {
    state.gameplayMode.value = mode;
  }
}

function setSplitRatioPercent(pct: number) {
  const clamped = Math.max(
    GAMING_SPLIT_RATIO_MIN * 100,
    Math.min(GAMING_SPLIT_RATIO_MAX * 100, Math.round(pct))
  );
  state.setGamingSplitRatio?.(clamped / 100, {
    sourceWidth: props.sourceWidth,
    sourceHeight: props.sourceHeight,
    facecamBox: draft.value
  });
}

function onRatioSliderInput(event: Event) {
  if (!(event.target instanceof HTMLInputElement)) return;
  const pct = Number(event.target.value);
  if (!Number.isFinite(pct)) return;
  setSplitRatioPercent(pct);
}

function onGameplayPanInput(event: Event) {
  if (!(event.target instanceof HTMLInputElement)) return;
  const val = Number(event.target.value);
  if (!Number.isFinite(val)) return;
  if (state.gameplayPanX) {
    state.gameplayPanX.value = Math.max(0, Math.min(100, Math.round(val)));
  }
}

function onGamingVerticalInput(target: 'facecam' | 'gameplay', event: Event) {
  if (!(event.target instanceof HTMLInputElement)) return;
  const pct = Number(event.target.value);
  if (!Number.isFinite(pct)) return;
  state.setGamingVerticalPosition?.(target, pct);
}

function handleResetGamingVertical() {
  state.resetGamingVerticalPositions?.();
}

function setLandscapeBackground(mode: 'black' | 'blur') {
  if (state.landscapeBackground) {
    state.landscapeBackground.value = mode;
  }
}

function onBlurRadiusInput(event: Event) {
  if (!(event.target instanceof HTMLInputElement)) return;
  const val = Number(event.target.value);
  if (!Number.isFinite(val)) return;
  if (state.landscapeBlurRadius) {
    state.landscapeBlurRadius.value = val;
  }
}

function onDarknessInput(event: Event) {
  if (!(event.target instanceof HTMLInputElement)) return;
  const val = Number(event.target.value);
  if (!Number.isFinite(val)) return;
  if (state.landscapeDarkness) {
    state.landscapeDarkness.value = val;
  }
}

function selectAspectPreset(preset: FacecamAspectPreset, label: string) {
  state.setFacecamAspectPreset?.(preset, props.sourceWidth, props.sourceHeight);
  announce(`Aspect ratio set to ${label}`);
}

function setScope(scope: FacecamSaveScope) {
  state.setFacecamRegionSaveScope?.(scope);
}

function handleReset() {
  state.resetGamingFraming?.(props.sourceWidth, props.sourceHeight);
  announce('Gaming Split framing reset to defaults');
}

function handleCancel() {
  state.cancelGamingFramingMode?.();
}

async function handleDone() {
  await state.commitGamingFramingMode?.({ scope: saveScope.value });
}

async function handleRedetect() {
  const detected = await state.redetectFacecamRegion?.(
    props.sourceWidth,
    props.sourceHeight
  );
  if (detected) {
    announce('Facecam region updated from auto-detection');
  } else if (state.facecamRegionSaveError?.value) {
    announce('Facecam detection failed');
  } else {
    announce('No corner facecam detected');
  }
}

// Direct ratio seam / edge handle drag logic
let ratioPointerId: number | null = null;
let ratioDragStartY = 0;
let ratioDragStartRatio = GAMING_SPLIT_RATIO_DEFAULT;
let ratioDragOverlayHeight = 1;

function startRatioDrag(event: PointerEvent) {
  if (event.button !== 0) return;
  const overlayEl = overlayRef.value;
  if (!overlayEl) return;
  const rect = overlayEl.getBoundingClientRect();
  if (rect.height <= 0) return;

  isDraggingRatio.value = true;
  ratioPointerId = event.pointerId;
  ratioDragStartY = event.clientY;
  ratioDragStartRatio = gamingSplitRatio.value;
  ratioDragOverlayHeight = rect.height;

  const target = event.currentTarget;
  if (target instanceof HTMLElement) {
    target.setPointerCapture?.(event.pointerId);
  }
}

function onRatioPointerMove(event: PointerEvent) {
  if (!isDraggingRatio.value) return;
  if (ratioPointerId !== null && event.pointerId !== ratioPointerId) return;

  const deltaY = event.clientY - ratioDragStartY;
  const signedDelta =
    (isFacecamBottom.value ? -deltaY : deltaY) / ratioDragOverlayHeight;
  const nextPct = Math.round((ratioDragStartRatio + signedDelta) * 100);
  setSplitRatioPercent(nextPct);
}

function endRatioDrag(event: PointerEvent) {
  if (ratioPointerId !== null && event.pointerId !== ratioPointerId) return;
  const target = event.currentTarget;
  if (target instanceof HTMLElement) {
    target.releasePointerCapture?.(event.pointerId);
  }
  isDraggingRatio.value = false;
  ratioPointerId = null;
}

function onRatioHandleKeydown(event: KeyboardEvent) {
  const step = event.shiftKey ? 5 : 1;
  if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
    event.preventDefault();
    const delta = isFacecamBottom.value ? -step : step;
    setSplitRatioPercent(gamingSplitRatioPercent.value + delta);
  } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
    event.preventDefault();
    const delta = isFacecamBottom.value ? step : -step;
    setSplitRatioPercent(gamingSplitRatioPercent.value + delta);
  }
}

function hasOpenModalOverlay(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector('dialog[open], [aria-modal="true"]'));
}

function onGamingFramingKeydown(e: KeyboardEvent) {
  if (
    e.defaultPrevented ||
    state.isEditorLocked?.value ||
    hasOpenModalOverlay()
  ) {
    return;
  }

  if (e.key === 'Escape') {
    e.preventDefault();
    handleCancel();
    return;
  }

  if (
    (e.key === ' ' || e.code === 'Space') &&
    e.target instanceof HTMLInputElement &&
    e.target.type === 'range'
  ) {
    e.preventDefault();
    if (state.isPlaying) {
      state.isPlaying.value = !state.isPlaying.value;
    }
  }
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', onGamingFramingKeydown);
  }
});

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onGamingFramingKeydown);
  }
});
</script>

<style scoped>
@media (pointer: coarse) {
  .gaming-framing-overlay-root button,
  .gaming-framing-hud-panel button {
    min-height: 44px;
    min-width: 44px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .gaming-framing-overlay-root *,
  .gaming-framing-hud-panel,
  .gaming-framing-hud-panel * {
    transition-duration: 0ms !important;
  }
}
</style>
