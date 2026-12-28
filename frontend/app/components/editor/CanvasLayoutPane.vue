<template>
  <div class="space-y-4">
    <!-- Video Layout Mode (Target Ratio) -->
    <div>
      <h2
        class="text-[10px] uppercase tracking-widest text-slate-500 font-bold mb-1.5 flex items-center justify-between"
      >
        <span>Video Layout Mode</span>
        <Icon name="ri:aspect-ratio-line" class="text-slate-400" />
      </h2>
      <div class="grid grid-cols-3 gap-1.5">
        <button
          v-for="option in VIDEO_LAYOUT_OPTIONS"
          :key="option.id"
          type="button"
          :aria-pressed="
            isModeOptionActive('videoLayout', option.id, 'vertical')
          "
          :class="getModeTileClasses('videoLayout', option.id, 'vertical')"
          @click="selectModeOption('videoLayout', option.id)"
        >
          <Icon
            :name="option.icon"
            aria-hidden="true"
            class="text-base shrink-0"
          />
          <span>{{ option.label }}</span>
        </button>
      </div>
    </div>

    <!-- Gaming Split Controls (Gaming Split Only) -->
    <Transition
      :css="false"
      @enter="onCropEnter"
      @after-enter="onCropAfterEnter"
      @leave="onCropLeave"
    >
      <div v-if="state.videoLayout?.value === 'gaming_split'" class="space-y-3">
        <hr class="border-surface-border/40" />

        <!-- Facecam Position (Top / Bottom Swap) -->
        <div>
          <h2
            class="text-[10px] uppercase tracking-widest text-slate-500 font-bold mb-1.5 flex items-center justify-between"
          >
            <span>Facecam Position</span>
            <Icon
              name="ri:layout-row-line"
              aria-hidden="true"
              class="text-slate-400"
            />
          </h2>
          <div
            role="group"
            aria-label="Facecam position"
            class="grid grid-cols-2 gap-1.5"
          >
            <button
              v-for="option in FACECAM_POSITION_OPTIONS"
              :key="option.id"
              type="button"
              :data-testid="`facecam-position-${option.id}-btn`"
              :aria-pressed="
                isModeOptionActive('facecamPosition', option.id, 'top')
              "
              :class="getModeTileClasses('facecamPosition', option.id, 'top')"
              @click="selectFacecamPosition(option.id)"
            >
              <Icon
                :name="option.icon"
                aria-hidden="true"
                class="text-base shrink-0"
              />
              <span>{{ option.label }}</span>
            </button>
          </div>
        </div>

        <!-- Split Ratio Slider -->
        <div
          class="bg-surface-dark/50 border border-surface-border rounded-xl p-2.5 space-y-1.5"
        >
          <div class="flex items-center justify-between gap-2">
            <label
              for="gaming-split-ratio-slider"
              class="text-[9px] uppercase tracking-wider font-bold text-slate-400"
            >
              {{ gamingSplitRatioHeading }}
            </label>
            <span
              data-testid="gaming-split-ratio-readout"
              class="font-mono-numbers text-[10px] font-bold text-accent-500 bg-accent-500/10 px-1.5 py-0.5 rounded"
              >{{ gamingSplitRatioLabel }}</span
            >
          </div>
          <input
            id="gaming-split-ratio-slider"
            data-testid="gaming-split-ratio-slider"
            type="range"
            min="30"
            max="50"
            step="1"
            :value="gamingSplitRatioPercent"
            :aria-valuetext="gamingSplitRatioAriaText"
            class="w-full h-1 bg-surface-border rounded-lg appearance-none cursor-pointer accent-accent-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500"
            @input="onGamingSplitRatioInput"
          />
          <div
            class="flex justify-between text-[8px] text-slate-500 mono font-bold"
          >
            <span v-for="tick in gamingSplitRatioTicks" :key="tick">{{
              tick
            }}</span>
          </div>
        </div>

        <!-- Facecam Fill / Fit Toggle -->
        <div>
          <h2
            class="text-[10px] uppercase tracking-widest text-slate-500 font-bold mb-1.5 flex items-center justify-between"
          >
            <span>Facecam Framing</span>
            <Icon
              name="ri:camera-lens-line"
              aria-hidden="true"
              class="text-slate-400"
            />
          </h2>
          <div
            role="group"
            aria-label="Facecam framing"
            class="grid grid-cols-2 gap-1.5"
          >
            <button
              v-for="option in FACECAM_MODE_OPTIONS"
              :key="option.id"
              type="button"
              :data-testid="`facecam-mode-${option.id}-btn`"
              :aria-pressed="
                isModeOptionActive('facecamMode', option.id, 'fill')
              "
              :class="getModeTileClasses('facecamMode', option.id, 'fill')"
              @click="selectFacecamMode(option.id)"
            >
              <Icon
                :name="option.icon"
                aria-hidden="true"
                class="text-base shrink-0"
              />
              <span>{{ option.label }}</span>
            </button>
          </div>
        </div>

        <!-- Facecam Region Summary Card -->
        <div
          data-testid="facecam-region-summary-card"
          class="bg-surface-dark/70 border border-surface-border p-2.5 space-y-2"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-semibold text-white">
              Facecam Region
            </span>
            <span
              class="text-[11px] font-medium"
              :class="
                hasClipFacecamOverride ? 'text-accent-400' : 'text-slate-400'
              "
            >
              {{ hasClipFacecamOverride ? 'Clip override' : 'From source' }}
            </span>
          </div>
          <p class="text-[11px] font-mono-numbers text-slate-300">
            {{ facecamSummaryLabel }}
          </p>
          <div class="flex items-center gap-1.5 pt-0.5">
            <button
              type="button"
              data-testid="edit-facecam-region-btn"
              class="flex-1 cursor-pointer py-1.5 px-2.5 text-xs font-semibold border transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              :class="
                isFacecamRegionEditing
                  ? 'bg-surface-panel border-accent-500 text-accent-400 hover:bg-surface-card'
                  : 'bg-accent-500 border-accent-500 text-surface-dark hover:bg-accent-400 active:bg-accent-600'
              "
              @click="handleEditFacecamRegion"
            >
              {{
                isFacecamRegionEditing
                  ? 'Editing Region'
                  : 'Edit Facecam Region'
              }}
            </button>
            <button
              v-if="hasClipFacecamOverride"
              type="button"
              data-testid="reset-facecam-override-btn"
              class="cursor-pointer py-1.5 px-2.5 text-xs font-medium border border-surface-border bg-surface-card text-slate-300 hover:text-white hover:border-white/30 active:bg-surface-panel transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              @click="handleResetFacecamOverride"
            >
              Use Source
            </button>
          </div>
        </div>

        <!-- Gameplay Fill / Fit Toggle -->
        <div>
          <h2
            class="text-[10px] uppercase tracking-widest text-slate-500 font-bold mb-1.5 flex items-center justify-between"
          >
            <span>Gameplay Framing</span>
            <Icon
              name="ri:gamepad-line"
              aria-hidden="true"
              class="text-slate-400"
            />
          </h2>
          <div
            role="group"
            aria-label="Gameplay framing"
            class="grid grid-cols-2 gap-1.5"
          >
            <button
              v-for="option in GAMEPLAY_MODE_OPTIONS"
              :key="option.id"
              type="button"
              :data-testid="`gameplay-mode-${option.id}-btn`"
              :aria-pressed="
                isModeOptionActive('gameplayMode', option.id, 'fill')
              "
              :class="getModeTileClasses('gameplayMode', option.id, 'fill')"
              @click="selectModeOption('gameplayMode', option.id)"
            >
              <Icon
                :name="option.icon"
                aria-hidden="true"
                class="text-base shrink-0"
              />
              <span>{{ option.label }}</span>
            </button>
          </div>
        </div>

        <!-- Gameplay Horizontal Pan (Fill mode) / Vertical Position (Fit mode) -->
        <div
          v-if="(state.gameplayMode?.value || 'fill') === 'fill'"
          class="bg-surface-dark/50 border border-surface-border rounded-xl p-2.5 space-y-1"
        >
          <div class="flex items-center justify-between gap-2">
            <label
              for="gaming-pan-x-slider"
              class="text-[9px] uppercase tracking-wider font-bold text-slate-400"
            >
              Gameplay Pan
            </label>
            <span
              class="font-mono-numbers text-[10px] font-bold text-accent-500"
              >{{ Math.round(state.gameplayPanX?.value ?? 50) }}%</span
            >
          </div>
          <input
            v-if="state.gameplayPanX"
            id="gaming-pan-x-slider"
            v-model.number="state.gameplayPanX.value"
            type="range"
            min="0"
            max="100"
            step="1"
            :aria-valuetext="`Gameplay horizontal pan ${Math.round(state.gameplayPanX?.value ?? 50)} percent`"
            class="w-full accent-accent-500 h-1 bg-surface-border rounded-lg appearance-none cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500"
          />
          <div
            class="flex justify-between text-[8px] text-slate-500 mt-0.5 mono font-bold"
          >
            <span>LEFT</span>
            <span>CENTER</span>
            <span>RIGHT</span>
          </div>
        </div>

        <div
          v-else
          data-testid="gaming-vertical-position-card"
          class="bg-surface-dark/50 border border-surface-border rounded-xl p-2.5 space-y-2.5"
        >
          <div class="flex items-center justify-between gap-2">
            <span
              class="text-[9px] uppercase tracking-wider font-bold text-slate-400"
            >
              Vertical Position
            </span>
            <button
              v-if="!isGamingVerticalDefault"
              type="button"
              data-testid="gaming-vertical-reset-btn"
              :disabled="state.renderStatus?.value === 'rendering'"
              class="cursor-pointer rounded border border-surface-border bg-surface-card px-1.5 py-0.5 text-[10px] font-semibold text-slate-300 transition-colors motion-reduce:transition-none hover:border-white/30 hover:text-white active:text-accent-400 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              @click="handleResetGamingVertical"
            >
              Reset
            </button>
          </div>

          <div class="space-y-1">
            <div class="flex items-center justify-between gap-2">
              <label
                for="gaming-facecam-vertical-slider"
                class="text-[10px] font-semibold text-slate-300"
                >Facecam Vertical</label
              >
              <span
                data-testid="gaming-facecam-vertical-readout"
                class="font-mono-numbers text-[10px] font-bold text-accent-500 bg-accent-500/10 px-1.5 py-0.5 rounded"
                >{{ facecamVerticalPercent }}%</span
              >
            </div>
            <input
              id="gaming-facecam-vertical-slider"
              data-testid="gaming-facecam-vertical-slider"
              type="range"
              min="0"
              max="100"
              step="1"
              :disabled="state.renderStatus?.value === 'rendering'"
              :value="facecamVerticalPercent"
              :aria-valuetext="facecamVerticalAriaText"
              class="w-full h-1 bg-surface-border rounded-lg appearance-none cursor-pointer accent-accent-500 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
              @input="onGamingVerticalInput('facecam', $event)"
            />
          </div>

          <div class="space-y-1">
            <div class="flex items-center justify-between gap-2">
              <label
                for="gaming-gameplay-vertical-slider"
                class="text-[10px] font-semibold text-slate-300"
                >Gameplay Vertical</label
              >
              <span
                data-testid="gaming-gameplay-vertical-readout"
                class="font-mono-numbers text-[10px] font-bold text-accent-500 bg-accent-500/10 px-1.5 py-0.5 rounded"
                >{{ gameplayVerticalPercent }}%</span
              >
            </div>
            <input
              id="gaming-gameplay-vertical-slider"
              data-testid="gaming-gameplay-vertical-slider"
              type="range"
              min="0"
              max="100"
              step="1"
              :disabled="state.renderStatus?.value === 'rendering'"
              :value="gameplayVerticalPercent"
              :aria-valuetext="gameplayVerticalAriaText"
              class="w-full h-1 bg-surface-border rounded-lg appearance-none cursor-pointer accent-accent-500 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
              @input="onGamingVerticalInput('gameplay', $event)"
            />
          </div>

          <div
            class="flex justify-between text-[8px] text-slate-500 mono font-bold"
          >
            <span>TOP</span>
            <span>CENTER</span>
            <span>BOTTOM</span>
          </div>
        </div>
      </div>
    </Transition>

    <!-- Landscape Background Treatment (Landscape or Gaming Split Fit) -->
    <Transition
      :css="false"
      @enter="onCropEnter"
      @after-enter="onCropAfterEnter"
      @leave="onCropLeave"
    >
      <div v-if="showBackgroundTreatment" class="space-y-3">
        <hr class="border-surface-border/40" />
        <div>
          <h2
            class="text-[10px] uppercase tracking-widest text-slate-500 font-bold mb-1.5 flex items-center justify-between"
          >
            <span>Background Treatment</span>
            <Icon name="ri:drop-line" class="text-slate-400" />
          </h2>
          <div class="grid grid-cols-2 gap-1.5">
            <button
              v-for="option in LANDSCAPE_BACKGROUND_OPTIONS"
              :key="option.id"
              type="button"
              :aria-pressed="
                isModeOptionActive('landscapeBackground', option.id, 'black')
              "
              :class="
                getModeTileClasses('landscapeBackground', option.id, 'black')
              "
              @click="selectModeOption('landscapeBackground', option.id)"
            >
              <Icon
                :name="option.icon"
                aria-hidden="true"
                class="text-base shrink-0"
              />
              <span>{{ option.label }}</span>
            </button>
          </div>
        </div>

        <!-- Blurred Video Fine-Tuning Sliders -->
        <div
          v-if="state.landscapeBackground?.value === 'blur'"
          class="space-y-2.5 pt-1 border-t border-surface-border/30"
        >
          <!-- Blur Radius Slider -->
          <div>
            <div
              class="flex items-center justify-between text-[9px] uppercase tracking-wider font-bold mb-1"
            >
              <span class="text-slate-400">Blur Radius</span>
              <span class="text-accent-500 font-mono"
                >{{ state.landscapeBlurRadius?.value ?? 25 }}px</span
              >
            </div>
            <input
              v-if="state.landscapeBlurRadius"
              v-model.number="state.landscapeBlurRadius.value"
              type="range"
              min="5"
              max="50"
              step="1"
              class="w-full h-1 bg-surface-dark rounded-lg appearance-none cursor-pointer accent-accent-500"
            />
          </div>

          <!-- Overlay Dimming / Darkness Slider -->
          <div>
            <div
              class="flex items-center justify-between text-[9px] uppercase tracking-wider font-bold mb-1"
            >
              <span class="text-slate-400">Dimming Overlay</span>
              <span class="text-accent-500 font-mono"
                >{{ state.landscapeDarkness?.value ?? 35 }}%</span
              >
            </div>
            <input
              v-if="state.landscapeDarkness"
              v-model.number="state.landscapeDarkness.value"
              type="range"
              min="0"
              max="80"
              step="5"
              class="w-full h-1 bg-surface-dark rounded-lg appearance-none cursor-pointer accent-accent-500"
            />
          </div>
        </div>
      </div>
    </Transition>

    <!-- Crop Mode (Vertical Only) -->
    <Transition
      :css="false"
      @enter="onCropEnter"
      @after-enter="onCropAfterEnter"
      @leave="onCropLeave"
    >
      <div
        v-if="(state.videoLayout?.value || 'vertical') === 'vertical'"
        class="space-y-3"
      >
        <hr class="border-surface-border/40" />
        <div>
          <h2
            class="text-[10px] uppercase tracking-widest text-slate-500 font-bold mb-1.5 flex items-center justify-between"
          >
            <span>Crop Mode</span>
            <Icon name="ri:crop-line" class="text-slate-400" />
          </h2>
          <div class="grid grid-cols-2 gap-1.5">
            <button
              v-for="option in CROP_MODE_OPTIONS"
              :key="option.id"
              type="button"
              :aria-pressed="isModeOptionActive('cropMode', option.id)"
              :class="getModeTileClasses('cropMode', option.id)"
              @click="selectModeOption('cropMode', option.id)"
            >
              <Icon
                :name="option.icon"
                aria-hidden="true"
                class="text-base shrink-0"
              />
              <span>{{ option.label }}</span>
            </button>
          </div>
        </div>

        <Transition
          :css="false"
          @enter="onSlideEnter"
          @after-enter="onSlideAfterEnter"
          @leave="onSlideLeave"
        >
          <div
            v-if="state.cropMode?.value === 'manual'"
            class="overflow-hidden space-y-2"
          >
            <div
              class="bg-surface-dark/50 border border-surface-border rounded-xl p-2 mt-2"
            >
              <label
                class="text-[9px] text-slate-400 flex justify-between uppercase font-bold tracking-wider mb-1"
              >
                <span>Horizontal Position</span>
                <span class="mono text-accent-500 font-bold"
                  >{{ Math.round(state.cropPercentX?.value ?? 50) }}%</span
                >
              </label>
              <input
                v-if="state.cropPercentX"
                v-model.number="state.cropPercentX.value"
                type="range"
                min="0"
                max="100"
                step="1"
                class="w-full accent-accent-500 h-1 bg-surface-border rounded-lg appearance-none cursor-pointer"
              />
              <div
                class="flex justify-between text-[8px] text-slate-500 mt-0.5 mono font-bold"
              >
                <span>LEFT</span>
                <span>CENTER</span>
                <span>RIGHT</span>
              </div>
            </div>
          </div>
        </Transition>

        <Transition :css="false" @enter="onFadeEnter" @leave="onFadeLeave">
          <div
            v-if="state.cropMode?.value === 'face_tracking'"
            class="overflow-hidden space-y-2 mt-2"
          >
            <div
              v-if="isCurrentSplit || hasAnySplit"
              data-testid="split-framing-summary-card"
              class="bg-surface-dark/70 border border-surface-border p-2.5 space-y-2"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-semibold text-white">
                  Split Speaker Framing
                </span>
                <span
                  data-testid="split-framing-status-tag"
                  class="text-[11px] font-medium"
                  :class="isCurrentSplit ? 'text-accent-400' : 'text-slate-400'"
                >
                  {{
                    isCurrentSplit ? 'Split active' : 'Applies to split shots'
                  }}
                </span>
              </div>

              <div class="space-y-0.5">
                <p
                  data-testid="split-zoom-summary"
                  class="text-xs font-mono-numbers text-slate-200 font-medium"
                >
                  {{ splitZoomSummaryLabel }}
                </p>
                <p
                  v-if="hasSplitOffsetAdjustment"
                  data-testid="split-offset-summary"
                  class="text-[11px] text-slate-400"
                >
                  Offset adjusted
                </p>
              </div>

              <div class="flex items-center gap-1.5 pt-0.5">
                <button
                  type="button"
                  data-testid="adjust-split-framing-btn"
                  class="flex-1 cursor-pointer py-1.5 px-2.5 text-xs font-semibold border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                  :class="
                    isSplitFramingActive
                      ? 'bg-surface-panel border-accent-500 text-accent-400 hover:bg-surface-card active:bg-surface-dark active:border-accent-400'
                      : 'bg-accent-500 border-accent-500 text-surface-dark hover:bg-accent-400 active:bg-accent-600'
                  "
                  @click="toggleSplitFramingMode"
                >
                  {{
                    isSplitFramingActive ? 'Finish Framing' : 'Adjust on Canvas'
                  }}
                </button>
                <button
                  v-if="hasCustomSplitFraming"
                  type="button"
                  data-testid="reset-split-framing-btn"
                  title="Reset All Zoom & Framing"
                  class="cursor-pointer py-1.5 px-2.5 text-xs font-medium border border-surface-border bg-surface-card text-slate-300 hover:text-white hover:border-white/30 active:bg-surface-panel active:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                  @click="handleResetSplitFraming"
                >
                  Reset
                </button>
              </div>
            </div>

            <p v-else class="text-xs text-slate-400 leading-relaxed">
              Face Track follows the active speaker automatically. Split framing
              unlocks when two speakers appear in wide shots.
            </p>
          </div>
        </Transition>
      </div>
    </Transition>

    <hr class="border-surface-border/40" />

    <!-- Safe Zone Overlay -->
    <div>
      <h2
        class="text-[10px] uppercase tracking-widest text-slate-500 font-bold mb-2 flex items-center justify-between"
      >
        <span>Safe Zone Overlay</span>
        <Icon name="ri:layout-grid-line" class="text-slate-400" />
      </h2>
      <div class="space-y-2.5">
        <!-- Platform Selector Grid -->
        <div class="grid grid-cols-4 gap-1.5">
          <button
            v-for="platform in [
              { id: 'none', label: 'None', icon: 'ri:eye-off-line' },
              { id: 'tiktok', label: 'TikTok', icon: 'ri:tiktok-fill' },
              {
                id: 'reels',
                label: 'Reels',
                icon: 'ri:instagram-line'
              },
              {
                id: 'shorts',
                label: 'Shorts',
                icon: 'ri:youtube-fill'
              }
            ]"
            :key="platform.id"
            class="bg-surface-dark/50 border border-surface-border rounded-lg py-1.5 px-1 text-center text-[8.5px] font-bold uppercase tracking-wider transition-all grid place-items-center gap-1 hover:bg-surface-card cursor-pointer"
            :class="
              activeSafeZone === platform.id
                ? 'border-accent-500 text-accent-500 bg-accent-500/5 shadow-[inset_0_0_8px_rgba(255,215,0,0.1)]'
                : 'text-slate-400 hover:border-accent-500/40 hover:text-white'
            "
            @click="activeSafeZone = platform.id"
          >
            <Icon :name="platform.icon" class="text-xs" />
            <span>{{ platform.label }}</span>
          </button>
        </div>

        <!-- Customizations (only visible if platform is selected) -->
        <div
          v-if="activeSafeZone !== 'none'"
          class="space-y-2.5 pt-2 border-t border-surface-border/30 animate-in fade-in duration-150"
        >
          <div>
            <label
              class="text-[9px] text-slate-400 flex justify-between mb-1 font-bold uppercase tracking-wider"
            >
              <span>Overlay Opacity</span>
              <span class="mono text-accent-500 bg-accent-500/10 px-1 rounded"
                >{{ safeZoneOpacity }}%</span
              >
            </label>
            <input
              v-model.number="safeZoneOpacity"
              type="range"
              min="10"
              max="100"
              step="5"
              class="w-full accent-accent-500 h-1 bg-surface-border rounded-lg appearance-none cursor-pointer"
            />
          </div>

          <div>
            <label
              class="text-[9px] text-slate-400 flex items-center justify-between mb-1 font-bold uppercase tracking-wider"
            >
              <span>Overlay Color</span>
              <div
                class="w-3 h-3 rounded border border-white/20"
                :style="{ background: safeZoneColor }"
              ></div>
            </label>
            <div class="flex gap-1.5 flex-wrap">
              <button
                v-for="c in [
                  '#000000',
                  '#ef4444',
                  '#3b82f6',
                  '#10b981',
                  '#f59e0b'
                ]"
                :key="'sz-color-' + c"
                class="w-5 h-5 rounded-md border-2 transition-all hover:scale-110 cursor-pointer"
                :class="
                  safeZoneColor === c
                    ? 'border-accent-500 scale-110'
                    : 'border-transparent'
                "
                :style="{ background: c }"
                @click="safeZoneColor = c"
              ></button>
              <input
                v-model="safeZoneColor"
                type="color"
                class="w-5 h-5 rounded-md border-0 cursor-pointer bg-transparent"
                title="Custom color"
              />
            </div>
          </div>
        </div>
      </div>
    </div>

    <hr class="border-surface-border/40" />

    <!-- Positioning & Y-Offset -->
    <div class="space-y-2.5">
      <h2
        class="text-[10px] uppercase tracking-widest text-slate-500 font-bold flex items-center justify-between"
      >
        <span>Subtitle Positioning</span>
        <Icon name="ri:align-center" class="text-slate-400" />
      </h2>

      <div class="grid grid-cols-3 gap-1.5">
        <button
          v-for="pos in ['top', 'center', 'bottom']"
          :key="pos"
          :disabled="state.renderStatus?.value === 'rendering'"
          class="bg-surface-dark/50 border border-surface-border rounded-lg p-1.5 text-center text-[9px] font-bold tracking-wider transition-all flex items-center justify-center capitalize hover:bg-surface-card disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          :class="
            state.subtitlePosition?.value === pos
              ? 'border-accent-500 text-accent-500 bg-accent-500/5 shadow-[inset_0_0_8px_rgba(255,215,0,0.1)]'
              : 'text-slate-400 hover:border-accent-500/40 hover:text-white'
          "
          @click="state.subtitlePosition.value = pos"
        >
          {{ pos }}
        </button>
      </div>

      <!-- Auto-Adaptive Subtitle Placement Toggle -->
      <div
        class="bg-surface-dark/40 border border-surface-border/80 rounded-xl p-2.5 space-y-1.5"
      >
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-1.5">
            <Icon name="ri:magic-line" class="text-accent-500 text-xs" />
            <span class="text-[10px] text-slate-300 font-bold"
              >Auto-Adaptive Subtitle</span
            >
          </div>
          <button
            type="button"
            class="w-8 h-4 rounded-full transition-colors relative flex items-center p-0.5 cursor-pointer"
            :class="
              (state.autoAdaptiveSubtitles?.value ?? true)
                ? 'bg-accent-500'
                : 'bg-surface-border'
            "
            @click="toggleAutoAdaptiveSubtitles"
          >
            <div
              class="w-3 h-3 rounded-full bg-black shadow-md transition-transform transform"
              :class="
                (state.autoAdaptiveSubtitles?.value ?? true)
                  ? 'translate-x-4'
                  : 'translate-x-0'
              "
            ></div>
          </button>
        </div>
        <p class="text-[10.5px] text-slate-400 leading-tight">
          {{ autoAdaptiveSubtitleHint }}
        </p>
      </div>

      <div
        class="bg-surface-dark/40 border border-surface-border/80 rounded-xl p-2 space-y-1"
      >
        <div class="flex justify-between items-center">
          <span
            class="text-[9px] text-slate-400 font-bold uppercase tracking-wider"
            >Y-Offset (Vertical)</span
          >
          <span
            class="mono text-[9px] text-accent-500 font-bold bg-accent-500/10 px-1 rounded"
            >{{ state.subtitleOffset?.value }}px</span
          >
        </div>
        <input
          v-if="state.subtitleOffset"
          v-model.number="state.subtitleOffset.value"
          :disabled="state.renderStatus?.value === 'rendering'"
          type="range"
          min="0"
          max="500"
          class="w-full accent-accent-500 h-1 bg-surface-border rounded-lg appearance-none cursor-pointer disabled:opacity-30"
        />
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, useAttrs } from 'vue';
import {
  clampGamingSplitRatio,
  isDefaultGamingVerticalPlacement,
  resolveGamingFitVerticalOrder
} from '@yonru/remotion';
import { useClipperState } from '../../composables/useClipperState';
import {
  areSplitZoomsEqual,
  isDefaultSplitZoom
} from '../../composables/useSplitFramingMode';
import {
  hasSplitFramingInCropMap,
  isSplitFramingAtTimelineTime
} from '../../utils/timelineHelpers';

const props = defineProps({
  clipperState: {
    type: Object,
    default: null
  }
});

const attrs = useAttrs();

let defaultState = null;
try {
  defaultState = useClipperState();
} catch {
  // Graceful fallback for test environments
}

const state = props.clipperState || attrs.state || defaultState;

const activeSafeZone = state?.activeSafeZone;
const safeZoneOpacity = state?.safeZoneOpacity;
const safeZoneColor = state?.safeZoneColor;

const MODE_TILE_BASE_CLASS =
  'border rounded-lg py-2 px-1.5 min-h-[44px] text-center text-[9px] font-bold uppercase tracking-wider leading-tight transition-all motion-reduce:transition-none flex flex-col items-center justify-center gap-1 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-1';

const MODE_TILE_ACTIVE_CLASS =
  'border-accent-500 text-accent-500 bg-accent-500/5 hover:bg-accent-500/10 active:bg-accent-500/15 active:border-accent-400 shadow-[inset_0_0_8px_rgba(255,215,0,0.1)]';

const MODE_TILE_INACTIVE_CLASS =
  'bg-surface-dark/50 border-surface-border text-slate-400 hover:bg-surface-card hover:border-accent-500/40 hover:text-white active:bg-surface-panel active:text-white active:border-white/30';

const VIDEO_LAYOUT_OPTIONS = [
  { id: 'vertical', label: 'Vertical (9:16)', icon: 'ri:smartphone-line' },
  { id: 'landscape', label: 'Landscape (Fit)', icon: 'ri:tv-2-line' },
  { id: 'gaming_split', label: 'Gaming Split', icon: 'ri:layout-top-2-line' }
];

const FACECAM_POSITION_OPTIONS = [
  { id: 'top', label: 'Top', icon: 'ri:layout-top-2-line' },
  { id: 'bottom', label: 'Bottom', icon: 'ri:layout-bottom-2-line' }
];

const FACECAM_MODE_OPTIONS = [
  { id: 'fill', label: 'Fill', icon: 'ri:fullscreen-line' },
  { id: 'fit', label: 'Fit', icon: 'ri:aspect-ratio-line' }
];

const GAMEPLAY_MODE_OPTIONS = [
  { id: 'fill', label: 'Fill Frame', icon: 'ri:fullscreen-line' },
  { id: 'fit', label: 'Fit (16:9)', icon: 'ri:aspect-ratio-line' }
];

const CROP_MODE_OPTIONS = [
  { id: 'face_tracking', label: 'Face Track', icon: 'ri:body-scan-line' },
  { id: 'manual', label: 'Manual Pan', icon: 'ri:expand-left-right-line' }
];

const LANDSCAPE_BACKGROUND_OPTIONS = [
  { id: 'black', label: 'Solid Black', icon: 'ri:square-fill' },
  { id: 'blur', label: 'Blurred Video', icon: 'ri:mist-line' }
];

function isModeOptionActive(stateKey, optionId, fallbackId = null) {
  return (state?.[stateKey]?.value || fallbackId) === optionId;
}

function getModeTileClasses(stateKey, optionId, fallbackId = null) {
  return isModeOptionActive(stateKey, optionId, fallbackId)
    ? [MODE_TILE_BASE_CLASS, MODE_TILE_ACTIVE_CLASS]
    : [MODE_TILE_BASE_CLASS, MODE_TILE_INACTIVE_CLASS];
}

function selectModeOption(stateKey, optionId) {
  if (state?.[stateKey]) {
    state[stateKey].value = optionId;
  }
}

function selectFacecamMode(optionId) {
  state?.setFacecamMode?.(optionId);
}

function selectFacecamPosition(optionId) {
  state?.setFacecamPosition?.(optionId);
}

const isCurrentSplit = computed(() => {
  if (!state?.cropMap?.value || state.cropMap.value.length === 0) return false;
  const coverActive = Boolean(
    state.coverEnabled?.value ?? state.thumbnailEnabled?.value ?? false
  );
  const coverDur = Math.max(
    0,
    Number(state.coverDuration?.value ?? state.thumbnailDuration?.value) || 0
  );
  return isSplitFramingAtTimelineTime(
    state.cropMap.value,
    state.currentTime?.value || 0,
    coverActive,
    coverDur,
    state.timelineTracks?.value ?? []
  );
});

const hasAnySplit = computed(() => {
  return hasSplitFramingInCropMap(state?.cropMap?.value);
});

function toggleAutoAdaptiveSubtitles() {
  if (state?.autoAdaptiveSubtitles) {
    state.autoAdaptiveSubtitles.value = !state.autoAdaptiveSubtitles.value;
  }
}

const splitZoomTopVal = computed(() => state?.splitZoomTop?.value ?? 1.0);
const splitZoomBottomVal = computed(() => state?.splitZoomBottom?.value ?? 1.0);

const hasSplitOffsetAdjustment = computed(() =>
  Boolean(state?.hasSplitOffsetAdjustment?.value)
);

const hasCustomSplitFraming = computed(() =>
  Boolean(state?.hasCustomSplitFraming?.value)
);

const splitZoomSummaryLabel = computed(() => {
  const top = splitZoomTopVal.value;
  const bottom = splitZoomBottomVal.value;
  if (isDefaultSplitZoom(top) && isDefaultSplitZoom(bottom)) {
    return 'Default (1.00x)';
  }
  if (areSplitZoomsEqual(top, bottom)) {
    return `Both ${top.toFixed(2)}x`;
  }
  return `Top ${top.toFixed(2)}x / Bottom ${bottom.toFixed(2)}x`;
});

const isSplitFramingActive = computed(() =>
  Boolean(state?.splitFramingMode?.value)
);

const showBackgroundTreatment = computed(() => {
  const layout = state?.videoLayout?.value || 'vertical';
  if (layout === 'landscape') return true;
  if (layout === 'gaming_split') {
    return (
      (state?.facecamMode?.value || 'fill') === 'fit' ||
      (state?.gameplayMode?.value || 'fill') === 'fit'
    );
  }
  return false;
});

const gamingSplitRatioPercent = computed(() =>
  Math.round(clampGamingSplitRatio(state?.gamingSplitRatio?.value) * 100)
);

const isFacecamBottom = computed(
  () => (state?.facecamPosition?.value || 'top') === 'bottom'
);

const gamingSplitRatioHeading = computed(() =>
  isFacecamBottom.value
    ? 'Split Ratio (Game / Cam)'
    : 'Split Ratio (Cam / Game)'
);

const gamingSplitRatioLabel = computed(() =>
  isFacecamBottom.value
    ? `${100 - gamingSplitRatioPercent.value}/${gamingSplitRatioPercent.value}`
    : `${gamingSplitRatioPercent.value}/${100 - gamingSplitRatioPercent.value}`
);

const gamingSplitRatioAriaText = computed(() =>
  isFacecamBottom.value
    ? `Top gameplay ${100 - gamingSplitRatioPercent.value} percent, bottom facecam ${gamingSplitRatioPercent.value} percent`
    : `Top facecam ${gamingSplitRatioPercent.value} percent, bottom gameplay ${100 - gamingSplitRatioPercent.value} percent`
);

const gamingSplitRatioTicks = computed(() =>
  isFacecamBottom.value
    ? ['70/30', '60/40', '50/50']
    : ['30/70', '40/60', '50/50']
);

function onGamingSplitRatioInput(event) {
  const target = event?.target;
  const pct = Number(target?.value);
  if (!Number.isFinite(pct)) return;
  state?.setGamingSplitRatio?.(Math.round(pct) / 100);
}

const gamingVerticalOrder = computed(() =>
  resolveGamingFitVerticalOrder(
    state?.facecamPosition?.value || 'top',
    state?.facecamVerticalY?.value,
    state?.gameplayVerticalY?.value
  )
);

const facecamVerticalPercent = computed(() =>
  Math.round(gamingVerticalOrder.value.facecamPct)
);

const gameplayVerticalPercent = computed(() =>
  Math.round(gamingVerticalOrder.value.gameplayPct)
);

const isGamingVerticalDefault = computed(() =>
  isDefaultGamingVerticalPlacement(
    state?.facecamVerticalY?.value,
    state?.gameplayVerticalY?.value
  )
);

const facecamVerticalAriaText = computed(
  () => `Facecam vertical position ${facecamVerticalPercent.value} percent`
);

const gameplayVerticalAriaText = computed(
  () => `Gameplay vertical position ${gameplayVerticalPercent.value} percent`
);

function onGamingVerticalInput(target, event) {
  const pct = Number(event?.target?.value);
  if (!Number.isFinite(pct)) return;
  state?.setGamingVerticalPosition?.(target, pct);
}

function handleResetGamingVertical() {
  state?.resetGamingVerticalPositions?.();
}

const hasClipFacecamOverride = computed(() =>
  Boolean(state?.hasClipFacecamOverride?.value ?? state?.facecamBox?.value)
);

const isFacecamRegionEditing = computed(() =>
  Boolean(state?.facecamRegionEditMode?.value)
);

const facecamSummaryLabel = computed(() => {
  const box =
    state?.effectiveFacecamBox?.value ??
    state?.facecamBox?.value ??
    state?.sourceFacecamBox?.value;
  if (!box) {
    return 'Default corner box';
  }
  return `${Math.round(box.w * 100)}% × ${Math.round(box.h * 100)}% at (${Math.round(box.x * 100)}%, ${Math.round(box.y * 100)}%)`;
});

const autoAdaptiveSubtitleHint = computed(() => {
  if (!(state?.autoAdaptiveSubtitles?.value ?? true)) {
    return 'Fixed to custom position presets regardless of video framing.';
  }
  if (state?.videoLayout?.value === 'gaming_split') {
    if ((state?.gameplayMode?.value || 'fill') === 'fit') {
      return 'Centers subtitles on the seam or inside any vertical gap between frames.';
    }
    return 'Automatically anchors subtitles on the Gaming Split seam.';
  }
  return 'Automatically positions to center when in split mode.';
});

function handleEditFacecamRegion() {
  if (isFacecamRegionEditing.value) {
    state?.cancelFacecamRegionMode?.();
    return;
  }
  state?.enterFacecamRegionMode?.();
}

function handleResetFacecamOverride() {
  state?.resetClipFacecamToSource?.();
}

function toggleSplitFramingMode() {
  if (isSplitFramingActive.value) {
    state?.exitSplitFramingMode?.();
    return;
  }
  state?.enterSplitFramingMode?.();
}

function handleResetSplitFraming() {
  state?.resetSplitFraming?.('all');
}

function onCropEnter(el, done) {
  el.style.height = '0px';
  el.style.opacity = '0';
  el.style.overflow = 'hidden';
  el.style.marginTop = '0px';
  void el.offsetHeight; // trigger reflow

  const targetHeight = el.scrollHeight;
  el.style.transition =
    'height 0.3s cubic-bezier(0.32, 0.72, 0, 1), opacity 0.25s ease-out, margin-top 0.3s cubic-bezier(0.32, 0.72, 0, 1)';
  el.style.height = `${targetHeight}px`;
  el.style.opacity = '1';
  el.style.marginTop = '';

  let finished = false;
  const handleEnd = e => {
    if (e && e.target !== el) return;
    if (!finished) {
      finished = true;
      el.removeEventListener('transitionend', handleEnd);
      done();
    }
  };
  el.addEventListener('transitionend', handleEnd);
  setTimeout(() => handleEnd(), 350);
}

function onCropAfterEnter(el) {
  el.style.height = '';
  el.style.opacity = '';
  el.style.overflow = '';
  el.style.marginTop = '';
  el.style.transition = '';
}

function onCropLeave(el, done) {
  el.style.height = `${el.offsetHeight}px`;
  el.style.opacity = '1';
  el.style.overflow = 'hidden';
  void el.offsetHeight; // trigger reflow

  el.style.transition =
    'height 0.28s cubic-bezier(0.32, 0.72, 0, 1), opacity 0.22s ease-in, margin-top 0.28s cubic-bezier(0.32, 0.72, 0, 1)';
  el.style.height = '0px';
  el.style.opacity = '0';
  el.style.marginTop = '0px';

  let finished = false;
  const handleEnd = e => {
    if (e && e.target !== el) return;
    if (!finished) {
      finished = true;
      el.removeEventListener('transitionend', handleEnd);
      done();
    }
  };
  el.addEventListener('transitionend', handleEnd);
  setTimeout(() => handleEnd(), 330);
}

function onSlideEnter(el, done) {
  el.style.height = '0px';
  el.style.opacity = '0';
  el.style.overflow = 'hidden';
  void el.offsetHeight; // trigger reflow

  const targetHeight = el.scrollHeight;
  el.style.transition =
    'height 0.3s cubic-bezier(0.32, 0.72, 0, 1), opacity 0.25s ease-out';
  el.style.height = `${targetHeight}px`;
  el.style.opacity = '1';

  let finished = false;
  const handleEnd = e => {
    if (e && e.target !== el) return;
    if (!finished) {
      finished = true;
      el.removeEventListener('transitionend', handleEnd);
      done();
    }
  };
  el.addEventListener('transitionend', handleEnd);
  setTimeout(() => handleEnd(), 350);
}

function onSlideAfterEnter(el) {
  el.style.height = '';
  el.style.opacity = '';
  el.style.overflow = '';
  el.style.transition = '';
}

function onSlideLeave(el, done) {
  el.style.height = `${el.offsetHeight}px`;
  el.style.opacity = '1';
  el.style.overflow = 'hidden';
  void el.offsetHeight; // trigger reflow

  el.style.transition =
    'height 0.25s cubic-bezier(0.32, 0.72, 0, 1), opacity 0.2s ease-in';
  el.style.height = '0px';
  el.style.opacity = '0';

  let finished = false;
  const handleEnd = e => {
    if (e && e.target !== el) return;
    if (!finished) {
      finished = true;
      el.removeEventListener('transitionend', handleEnd);
      done();
    }
  };
  el.addEventListener('transitionend', handleEnd);
  setTimeout(() => handleEnd(), 300);
}

function onFadeEnter(el, done) {
  el.style.height = '0px';
  el.style.opacity = '0';
  el.style.overflow = 'hidden';
  void el.offsetHeight;

  const targetHeight = el.scrollHeight;
  el.style.transition =
    'height 0.25s cubic-bezier(0.32, 0.72, 0, 1), opacity 0.22s ease-out';
  el.style.height = `${targetHeight}px`;
  el.style.opacity = '1';

  let finished = false;
  const handleEnd = () => {
    if (!finished) {
      finished = true;
      el.removeEventListener('transitionend', handleEnd);
      done();
    }
  };
  el.addEventListener('transitionend', handleEnd);
  setTimeout(handleEnd, 300);
}

function onFadeLeave(el, done) {
  el.style.height = `${el.offsetHeight}px`;
  el.style.opacity = '1';
  el.style.overflow = 'hidden';
  void el.offsetHeight;

  el.style.transition =
    'height 0.2s cubic-bezier(0.32, 0.72, 0, 1), opacity 0.15s ease-in';
  el.style.height = '0px';
  el.style.opacity = '0';

  let finished = false;
  const handleEnd = () => {
    if (!finished) {
      finished = true;
      el.removeEventListener('transitionend', handleEnd);
      done();
    }
  };
  el.addEventListener('transitionend', handleEnd);
  setTimeout(handleEnd, 250);
}
</script>
