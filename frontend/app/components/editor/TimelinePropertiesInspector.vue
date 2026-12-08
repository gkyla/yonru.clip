<template>
  <Teleport to="body">
    <Transition
      enter-active-class="transition duration-300 ease-out"
      enter-from-class="opacity-0 translate-x-8"
      enter-to-class="opacity-100 translate-x-0"
      leave-active-class="transition duration-200 ease-in"
      leave-from-class="opacity-100 translate-x-0"
      leave-to-class="opacity-0 translate-x-8"
    >
      <div
        v-if="activeItem"
        class="fixed top-[50px] right-6 bottom-[243px] w-[460px] bg-[#111113]/95 backdrop-blur-xl border border-white/10 rounded-2xl shadow-2xl z-[60] flex flex-col overflow-hidden select-none"
        @pointerdown.capture="beginInspectorGestureIfNeeded($event.target)"
        @mousedown.capture="beginInspectorGestureIfNeeded($event.target)"
        @pointerup="handleInspectorPointerRelease"
        @mouseup="handleInspectorPointerRelease"
        @change="commitInspectorGesture"
        @focusout="handleInspectorFocusOut"
      >
        <!-- Header -->
        <div
          class="px-5 py-3.5 border-b border-white/5 flex items-center justify-between bg-white/[0.02] relative z-20"
        >
          <!-- Modern Header for Text Track Item (Cover Slide style) -->
          <div
            v-if="isTextTrackItem"
            class="flex items-center gap-2 min-w-0 pr-2"
          >
            <div
              class="w-3 h-3 rounded-full shrink-0 border border-white/20 shadow-sm"
              :style="{ backgroundColor: activeItem.color || '#ffffff' }"
            ></div>
            <span class="text-xs font-extrabold text-white tracking-wide"
              >Text</span
            >
            <span
              v-if="activeItem.content"
              class="text-[10px] text-slate-300 truncate max-w-[140px]"
            >
              "{{ activeItem.content }}"
            </span>
            <span v-else class="text-[10px] text-slate-400">Empty</span>
          </div>

          <!-- Modern Header for Audio Track Item -->
          <div
            v-else-if="isAudioItem"
            class="flex items-center gap-2 min-w-0 pr-2"
          >
            <div
              class="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse shrink-0"
            ></div>
            <span class="text-xs font-extrabold text-white tracking-wide"
              >Audio</span
            >
            <span
              v-if="activeItem.name"
              class="text-[10px] text-slate-300 truncate max-w-[140px]"
            >
              "{{ activeItem.name }}"
            </span>
          </div>

          <!-- Modern Header for Image Track Item -->
          <div
            v-else-if="isImageItem"
            class="flex items-center gap-2 min-w-0 pr-2"
          >
            <div class="w-2.5 h-2.5 rounded-full bg-cyan-400 shrink-0"></div>
            <span class="text-xs font-extrabold text-white tracking-wide"
              >Image</span
            >
            <span
              v-if="activeItem.name"
              class="text-[10px] text-slate-300 truncate max-w-[160px]"
            >
              {{ activeItem.name }}
            </span>
          </div>

          <!-- Modern Header for Main Video Segment -->
          <div
            v-else-if="isVideoItem"
            class="flex items-center gap-2 min-w-0 pr-2"
          >
            <div class="w-2.5 h-2.5 rounded-full bg-blue-400 shrink-0"></div>
            <span class="text-xs font-extrabold text-white tracking-wide"
              >Main Video</span
            >
            <span
              v-if="activeItem.name && activeItem.name !== 'Main Video'"
              class="text-[10px] text-slate-300 truncate max-w-[160px]"
            >
              {{ activeItem.name }}
            </span>
          </div>

          <!-- Default Header for Legacy Fallback Items -->
          <div v-else class="flex items-center gap-2">
            <div class="w-2 h-2 rounded-full bg-red-500 animate-pulse"></div>
            <span class="text-xs font-extrabold text-white tracking-wide"
              >Properties</span
            >
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <!-- Link with Global Style toggle (inline in header) -->
            <div
              v-if="
                !isAudioItem &&
                !isImageItem &&
                activeItem?.content !== undefined
              "
              class="relative group"
            >
              <button
                class="flex items-center gap-1.5 px-2.5 py-1 text-[9px] font-bold uppercase tracking-wider rounded-lg border transition-all duration-300 cursor-pointer"
                :class="
                  isLinkedToGlobal
                    ? 'bg-violet-500/15 text-violet-300 border-violet-500/30 hover:bg-violet-500/25'
                    : 'border-white/10 text-slate-400 hover:text-slate-200 hover:bg-white/5'
                "
                @click="toggleGlobalLink()"
              >
                <Icon
                  :name="isLinkedToGlobal ? 'ri:link' : 'ri:link-unlink'"
                  class="text-[10px]"
                />
                {{ isLinkedToGlobal ? 'LINKED' : 'CUSTOM' }}
              </button>

              <!-- Tooltip -->
              <div
                class="absolute right-0 top-full mt-2 w-56 bg-slate-950 border border-white/10 rounded-lg p-2.5 shadow-2xl text-[10px] text-slate-300 normal-case leading-normal pointer-events-none opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-200 z-[70] origin-top-right backdrop-blur-md"
              >
                <div v-if="isLinkedToGlobal">
                  <span class="font-bold text-violet-400 block mb-0.5"
                    >Linked Mode</span
                  >
                  This text inherits styles from global settings. Editing any
                  styling below will automatically unlink it.
                </div>
                <div v-else>
                  <span class="font-bold text-amber-400 block mb-0.5"
                    >Custom Mode</span
                  >
                  This subtitle has unique custom styling. Click to link it back
                  and reset it to global style settings.
                </div>
              </div>
            </div>

            <!-- Delete Item Button -->
            <button
              type="button"
              data-testid="inspector-delete-btn"
              class="text-slate-400 hover:text-red-400 p-1 rounded-lg hover:bg-red-500/10 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/60"
              :title="deleteActionLabel"
              :aria-label="deleteActionLabel"
              @click="deleteItem"
            >
              <Icon
                name="ri:delete-bin-line"
                class="text-sm"
                aria-hidden="true"
              />
            </button>

            <div class="h-3.5 w-px bg-white/10" aria-hidden="true"></div>

            <!-- Close Button -->
            <button
              type="button"
              class="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-white/5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/30"
              title="Close"
              aria-label="Close"
              @click="closePanel"
            >
              <Icon name="ri:close-line" class="text-sm" aria-hidden="true" />
            </button>
          </div>
        </div>

        <!-- Scrollable Body Content -->
        <div class="flex-1 overflow-y-auto p-4 space-y-3 custom-scrollbar">
          <!-- ========================================================= -->
          <!-- MODE A: TIMELINE TEXT TRACK (Segmented Mini Tabs UI)      -->
          <!-- ========================================================= -->
          <template v-if="isTextTrackItem">
            <!-- Segmented Mini Tabs Navigation -->
            <div
              class="flex bg-white/5 rounded-xl p-0.5 gap-0.5 border border-white/5 select-none"
            >
              <button
                v-for="t in [
                  { id: 'text', icon: 'ri:text-wrap', label: 'Text' },
                  { id: 'style', icon: 'ri:font-size-2', label: 'Style' },
                  { id: 'box', icon: 'ri:square-line', label: 'Box' },
                  { id: 'layout', icon: 'ri:drag-move-2-line', label: 'Layout' }
                ]"
                :key="t.id"
                class="flex-1 py-1.5 text-[9px] font-bold rounded-lg transition-colors flex items-center justify-center gap-1.5 border focus:outline-none cursor-pointer"
                :class="
                  activeTab === t.id
                    ? 'bg-emerald-500/20 text-emerald-400 font-extrabold border-emerald-500/30 shadow-sm'
                    : 'border-transparent text-slate-400 hover:text-white hover:bg-white/5'
                "
                @click="activeTab = t.id as any"
              >
                <Icon :name="t.icon" class="text-xs" />
                <span>{{ t.label }}</span>
              </button>
            </div>

            <!-- TAB 1: TEXT TAB -->
            <div
              v-if="activeTab === 'text'"
              class="space-y-3 animate-in fade-in duration-150 w-full"
            >
              <div>
                <label
                  class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                  >Content</label
                >
                <textarea
                  v-model="itemContent"
                  rows="4"
                  class="w-full bg-black/40 border border-white/10 rounded-xl p-2.5 text-white text-xs focus:outline-none focus:border-emerald-500/50 resize-none transition-all placeholder:text-slate-600"
                  placeholder="Type text content here..."
                  @mousedown="commitHistory"
                  @focusin="commitHistory"
                ></textarea>
              </div>

              <div class="space-y-1">
                <label
                  class="block text-[9px] font-bold uppercase tracking-wider text-slate-400"
                  >Capitalization</label
                >
                <div class="grid grid-cols-4 gap-1 w-full">
                  <button
                    v-for="t in [
                      'uppercase',
                      'lowercase',
                      'capitalize',
                      'none'
                    ]"
                    :key="t"
                    class="py-1.5 rounded-lg text-[9px] font-bold transition-colors border flex items-center justify-center focus:outline-none active:scale-95 cursor-pointer"
                    :class="
                      activeItem.textTransform === t
                        ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-400 font-extrabold shadow-sm'
                        : 'bg-white/5 border-transparent text-slate-400 hover:text-white hover:bg-white/10'
                    "
                    @click="applyTextTransform(t)"
                  >
                    {{
                      t === 'none'
                        ? 'None'
                        : t === 'uppercase'
                          ? 'AA'
                          : t === 'lowercase'
                            ? 'aa'
                            : 'Aa'
                    }}
                  </button>
                </div>
              </div>

              <!-- Timing: Start & Duration -->
              <div class="pt-3 border-t border-white/5 space-y-3">
                <div class="flex items-center justify-between">
                  <label
                    class="block text-[9px] font-bold uppercase tracking-wider text-slate-300"
                    >Timeline Timing</label
                  >
                  <span
                    class="text-[10px] font-mono tabular-nums text-slate-300"
                  >
                    {{ displayStart.toFixed(1) }}s to
                    {{ displayEnd.toFixed(1) }}s
                  </span>
                </div>
                <div class="grid grid-cols-2 gap-3">
                  <div>
                    <div class="flex justify-between items-center mb-1">
                      <label
                        class="text-[9px] font-bold uppercase tracking-wider text-slate-400"
                        >Start</label
                      >
                      <span
                        class="text-[10px] font-mono font-bold tabular-nums text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20"
                      >
                        {{ displayStart.toFixed(1) }}s
                      </span>
                    </div>
                    <input
                      v-model.number="displayStart"
                      type="number"
                      :min="isAudioItem ? 0 : coverOffsetSec"
                      step="0.1"
                      class="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white font-mono tabular-nums focus:outline-none focus:border-emerald-500/50"
                      @mousedown="commitHistory"
                      @focusin="commitHistory"
                    />
                  </div>
                  <div>
                    <div class="flex justify-between items-center mb-1">
                      <label
                        class="text-[9px] font-bold uppercase tracking-wider text-slate-400"
                        >Duration</label
                      >
                      <span
                        class="text-[10px] font-mono font-bold tabular-nums text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20"
                      >
                        {{ Number(activeItem.duration ?? 3).toFixed(1) }}s
                      </span>
                    </div>
                    <input
                      v-model.number="displayDuration"
                      type="number"
                      min="0.1"
                      step="0.1"
                      class="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white font-mono tabular-nums focus:outline-none focus:border-emerald-500/50"
                      @mousedown="commitHistory"
                      @focusin="commitHistory"
                    />
                  </div>
                </div>
                <TimelineQuickEndButtons
                  :targets="quickEndTargets"
                  accent="emerald"
                  rounded="xl"
                  @apply="applyQuickEndDuration"
                />
              </div>
            </div>

            <!-- TAB 2: STYLE TAB -->
            <div
              v-else-if="activeTab === 'style'"
              class="space-y-3.5 animate-in fade-in duration-150 w-full"
              @mousedown="handleStyleInteraction"
              @focusin="handleStyleInteraction"
              @input="handleStyleInteraction"
              @change="handleStyleInteraction"
            >
              <!-- 1. TYPOGRAPHY GROUP -->
              <div class="space-y-2.5">
                <span
                  class="text-[9px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5"
                >
                  <Icon
                    name="ri:font-size-2"
                    class="text-xs text-emerald-400"
                  />
                  Typography
                </span>

                <!-- Font Family -->
                <div>
                  <label
                    class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                    >Font Family</label
                  >
                  <div class="relative">
                    <select
                      v-model="itemFont"
                      class="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-1.5 text-white text-xs focus:outline-none focus:border-emerald-500/50 appearance-none cursor-pointer pr-8"
                    >
                      <option v-for="f in fontOptions" :key="f" :value="f">
                        {{ f }}
                      </option>
                    </select>
                    <Icon
                      name="ri:arrow-down-s-line"
                      class="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none text-xs"
                    />
                  </div>
                </div>

                <!-- Size & Weight -->
                <div class="grid grid-cols-2 gap-3">
                  <div>
                    <div class="flex justify-between items-center mb-1">
                      <label
                        class="text-[9px] font-bold uppercase tracking-wider text-slate-400"
                        >Size</label
                      >
                      <span
                        class="text-[10px] font-mono font-bold tabular-nums text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20"
                      >
                        {{ activeItem.fontSize ?? 80 }}px
                      </span>
                    </div>
                    <input
                      v-model.number="itemFontSize"
                      type="range"
                      min="20"
                      max="200"
                      step="5"
                      class="w-full accent-emerald-500 h-1.5 bg-white/10 rounded-lg appearance-none cursor-pointer"
                    />
                  </div>
                  <div>
                    <div class="flex justify-between items-center mb-1">
                      <label
                        class="text-[9px] font-bold uppercase tracking-wider text-slate-400"
                        >Weight</label
                      >
                      <span
                        class="text-[10px] font-mono font-bold tabular-nums text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20"
                      >
                        {{ activeItem.fontWeight ?? 900 }}
                      </span>
                    </div>
                    <input
                      v-model.number="itemFontWeightNumber"
                      type="range"
                      min="100"
                      max="900"
                      step="100"
                      class="w-full accent-emerald-500 h-1.5 bg-white/10 rounded-lg appearance-none cursor-pointer"
                    />
                  </div>
                </div>

                <!-- Line Height & Letter Spacing -->
                <div class="grid grid-cols-2 gap-3">
                  <div>
                    <div class="flex justify-between items-center mb-1">
                      <label
                        class="text-[9px] font-bold uppercase tracking-wider text-slate-400"
                        >Line Height</label
                      >
                      <span
                        class="text-[10px] font-mono font-bold tabular-nums text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20"
                      >
                        {{ activeItem.lineHeight ?? 1.1 }}
                      </span>
                    </div>
                    <input
                      v-model.number="itemLineHeight"
                      type="range"
                      min="0.8"
                      max="2.5"
                      step="0.05"
                      class="w-full accent-emerald-500 h-1.5 bg-white/10 rounded-lg appearance-none cursor-pointer"
                    />
                  </div>
                  <div>
                    <div class="flex justify-between items-center mb-1">
                      <label
                        class="text-[9px] font-bold uppercase tracking-wider text-slate-400"
                        >Letter Spacing</label
                      >
                      <span
                        class="text-[10px] font-mono font-bold tabular-nums text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20"
                      >
                        {{ activeItem.letterSpacing ?? 0 }}px
                      </span>
                    </div>
                    <input
                      v-model.number="itemLetterSpacing"
                      type="range"
                      min="-10"
                      max="30"
                      step="1"
                      class="w-full accent-emerald-500 h-1.5 bg-white/10 rounded-lg appearance-none cursor-pointer"
                    />
                  </div>
                </div>
              </div>

              <!-- 2. COLOR & FILL GROUP -->
              <div class="pt-2.5 border-t border-white/5 space-y-2.5">
                <span
                  class="text-[9px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5"
                >
                  <Icon
                    name="ri:palette-line"
                    class="text-xs text-emerald-400"
                  />
                  Color & Fill
                </span>

                <div class="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                      >Text Color</label
                    >
                    <div class="flex items-center gap-2">
                      <div
                        class="w-8 h-8 rounded-xl overflow-hidden border border-white/10 relative shrink-0"
                      >
                        <input
                          v-model="itemColor"
                          type="color"
                          class="w-12 h-12 -top-2 -left-2 absolute cursor-pointer bg-transparent border-none"
                        />
                      </div>
                      <input
                        v-model="itemColor"
                        type="text"
                        class="flex-1 bg-black/40 border border-white/10 rounded-xl px-2.5 py-1 text-xs text-white font-mono tabular-nums focus:outline-none focus:border-emerald-500/50"
                      />
                    </div>
                  </div>
                  <div>
                    <div class="flex justify-between items-center mb-1">
                      <label
                        class="text-[9px] font-bold uppercase tracking-wider text-slate-400"
                        >Fill Opacity</label
                      >
                      <span
                        class="text-[10px] font-mono font-bold tabular-nums text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20"
                      >
                        {{ Math.round((activeItem.opacity ?? 1) * 100) }}%
                      </span>
                    </div>
                    <input
                      v-model.number="itemOpacity"
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      class="w-full accent-emerald-500 h-1.5 mt-2 bg-white/10 rounded-lg appearance-none cursor-pointer"
                    />
                  </div>
                </div>
              </div>

              <!-- 3. OUTLINE -->
              <div class="pt-2.5 border-t border-white/5 space-y-2.5">
                <div class="flex items-center justify-between">
                  <span
                    class="text-[9px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5"
                  >
                    <Icon
                      name="ri:edit-box-line"
                      class="text-xs text-emerald-400"
                    />
                    Enable Outline
                  </span>
                  <button
                    class="relative w-10 h-5 rounded-full transition-colors duration-300 cursor-pointer"
                    :class="
                      activeItem.showStroke ? 'bg-emerald-500' : 'bg-white/10'
                    "
                    @click="toggleStroke"
                  >
                    <div
                      class="absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform duration-300 shadow-md"
                      :class="
                        activeItem.showStroke
                          ? 'translate-x-5'
                          : 'translate-x-0'
                      "
                    ></div>
                  </button>
                </div>
                <div
                  v-if="activeItem.showStroke"
                  class="space-y-3 pt-2.5 border-t border-white/5 animate-in fade-in duration-150"
                >
                  <div class="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                        >Outline Color</label
                      >
                      <div class="flex items-center gap-2">
                        <div
                          class="w-8 h-8 rounded-xl overflow-hidden border border-white/10 relative shrink-0"
                        >
                          <input
                            v-model="itemStrokeColor"
                            type="color"
                            class="w-12 h-12 -top-2 -left-2 absolute cursor-pointer bg-transparent border-none"
                          />
                        </div>
                        <input
                          v-model="itemStrokeColor"
                          type="text"
                          class="flex-1 bg-black/40 border border-white/10 rounded-xl px-2.5 py-1 text-xs text-white font-mono tabular-nums focus:outline-none focus:border-emerald-500/50"
                        />
                      </div>
                    </div>
                    <div>
                      <div class="flex justify-between items-center mb-1">
                        <label
                          class="text-[9px] font-bold uppercase tracking-wider text-slate-400"
                          >Outline Width</label
                        >
                        <span
                          class="text-[10px] font-mono font-bold tabular-nums text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20"
                        >
                          {{ activeItem.strokeWidth ?? 5 }}px
                        </span>
                      </div>
                      <input
                        v-model.number="itemStrokeWidth"
                        type="range"
                        min="0"
                        max="30"
                        step="1"
                        class="w-full accent-emerald-500 h-1.5 mt-2 bg-white/10 rounded-lg appearance-none cursor-pointer"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <!-- 4. SHADOW -->
              <div class="pt-2.5 border-t border-white/5 space-y-2.5">
                <div class="flex items-center justify-between">
                  <span
                    class="text-[9px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5"
                  >
                    <Icon
                      name="ri:shadow-line"
                      class="text-xs text-emerald-400"
                    />
                    Enable Shadow
                  </span>
                  <button
                    class="relative w-10 h-5 rounded-full transition-colors duration-300 cursor-pointer"
                    :class="
                      (activeItem.shadowBlur ?? 0) > 0
                        ? 'bg-emerald-500'
                        : 'bg-white/10'
                    "
                    @click="toggleShadow"
                  >
                    <div
                      class="absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform duration-300 shadow-md"
                      :class="
                        (activeItem.shadowBlur ?? 0) > 0
                          ? 'translate-x-5'
                          : 'translate-x-0'
                      "
                    ></div>
                  </button>
                </div>
                <div
                  v-if="(activeItem.shadowBlur ?? 0) > 0"
                  class="space-y-3 pt-2.5 border-t border-white/5 animate-in fade-in duration-150"
                >
                  <!-- Row 1: Color & Blur -->
                  <div class="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                        >Shadow Color</label
                      >
                      <div class="flex items-center gap-2">
                        <div
                          class="w-8 h-8 rounded-xl overflow-hidden border border-white/10 relative shrink-0"
                        >
                          <input
                            v-model="itemShadowColor"
                            type="color"
                            class="w-12 h-12 -top-2 -left-2 absolute cursor-pointer bg-transparent border-none"
                          />
                        </div>
                        <input
                          v-model="itemShadowColor"
                          type="text"
                          class="flex-1 bg-black/40 border border-white/10 rounded-xl px-2.5 py-1 text-xs text-white font-mono tabular-nums focus:outline-none focus:border-emerald-500/50"
                        />
                      </div>
                    </div>
                    <div>
                      <div class="flex justify-between items-center mb-1">
                        <label
                          class="text-[9px] font-bold uppercase tracking-wider text-slate-400"
                          >Blur</label
                        >
                        <span
                          class="text-[10px] font-mono font-bold tabular-nums text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20"
                        >
                          {{ activeItem.shadowBlur ?? 10 }}px
                        </span>
                      </div>
                      <input
                        v-model.number="itemShadowBlur"
                        type="range"
                        min="1"
                        max="50"
                        step="1"
                        class="w-full accent-emerald-500 h-1.5 mt-2 bg-white/10 rounded-lg appearance-none cursor-pointer"
                      />
                    </div>
                  </div>

                  <!-- Row 2: Shadow Opacity -->
                  <div>
                    <div class="flex justify-between items-center mb-1">
                      <label
                        class="text-[9px] font-bold uppercase tracking-wider text-slate-400"
                        >Shadow Opacity</label
                      >
                      <span
                        class="text-[10px] font-mono font-bold tabular-nums text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20"
                      >
                        {{
                          Math.round((activeItem.shadowOpacity ?? 0.5) * 100)
                        }}%
                      </span>
                    </div>
                    <input
                      v-model.number="itemShadowOpacity"
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      class="w-full accent-emerald-500 h-1.5 bg-white/10 rounded-lg appearance-none cursor-pointer"
                    />
                  </div>

                  <!-- Row 3: Offsets X and Y -->
                  <div class="grid grid-cols-2 gap-3">
                    <div>
                      <label
                        class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                        >Offset X</label
                      >
                      <input
                        v-model.number="itemShadowOffsetX"
                        type="number"
                        class="w-full bg-black/40 border border-white/10 rounded-xl px-2.5 py-1 text-xs text-white font-mono tabular-nums focus:outline-none focus:border-emerald-500/50"
                      />
                    </div>
                    <div>
                      <label
                        class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                        >Offset Y</label
                      >
                      <input
                        v-model.number="itemShadowOffsetY"
                        type="number"
                        class="w-full bg-black/40 border border-white/10 rounded-xl px-2.5 py-1 text-xs text-white font-mono tabular-nums focus:outline-none focus:border-emerald-500/50"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- TAB 3: BOX TAB -->
            <div
              v-else-if="activeTab === 'box'"
              class="space-y-3 animate-in fade-in duration-150 w-full"
              @mousedown="handleStyleInteraction"
              @focusin="handleStyleInteraction"
              @input="handleStyleInteraction"
              @change="handleStyleInteraction"
            >
              <div class="flex items-center justify-between">
                <span
                  class="text-[9px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5"
                >
                  <Icon
                    name="ri:checkbox-blank-line"
                    class="text-xs text-emerald-400"
                  />
                  Enable Background Box
                </span>
                <button
                  class="relative w-10 h-5 rounded-full transition-colors duration-300 cursor-pointer"
                  :class="
                    activeItem.showBackground ? 'bg-emerald-500' : 'bg-white/10'
                  "
                  @click="toggleBackground"
                >
                  <div
                    class="absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform duration-300 shadow-md"
                    :class="
                      activeItem.showBackground
                        ? 'translate-x-5'
                        : 'translate-x-0'
                    "
                  ></div>
                </button>
              </div>
              <div
                v-if="activeItem.showBackground"
                class="space-y-3 pt-2 border-t border-white/5 animate-in fade-in duration-150"
              >
                <div class="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                      >Box Color</label
                    >
                    <div class="flex items-center gap-2">
                      <div
                        class="w-8 h-8 rounded-xl overflow-hidden border border-white/10 relative shrink-0"
                      >
                        <input
                          v-model="itemBackgroundColor"
                          type="color"
                          class="w-12 h-12 -top-2 -left-2 absolute cursor-pointer bg-transparent border-none"
                        />
                      </div>
                      <input
                        v-model="itemBackgroundColor"
                        type="text"
                        class="flex-1 bg-black/40 border border-white/10 rounded-xl px-2.5 py-1 text-xs text-white font-mono tabular-nums focus:outline-none focus:border-emerald-500/50"
                      />
                    </div>
                  </div>
                  <div>
                    <div class="flex justify-between items-center mb-1">
                      <label
                        class="text-[9px] font-bold uppercase tracking-wider text-slate-400"
                        >Opacity</label
                      >
                      <span
                        class="text-[10px] font-mono font-bold tabular-nums text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20"
                      >
                        {{
                          Math.round(
                            (activeItem.backgroundOpacity ?? 0.7) * 100
                          )
                        }}%
                      </span>
                    </div>
                    <input
                      v-model.number="itemBackgroundOpacity"
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      class="w-full accent-emerald-500 h-1.5 mt-2 bg-white/10 rounded-lg appearance-none cursor-pointer"
                    />
                  </div>
                </div>
                <div>
                  <div class="flex justify-between items-center mb-1">
                    <label
                      class="text-[9px] font-bold uppercase tracking-wider text-slate-400"
                      >Padding</label
                    >
                    <span
                      class="text-[10px] font-mono font-bold tabular-nums text-emerald-400 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20"
                    >
                      {{ activeItem.backgroundPadding ?? 10 }}px
                    </span>
                  </div>
                  <input
                    v-model.number="itemBackgroundPadding"
                    type="range"
                    min="0"
                    max="100"
                    step="1"
                    class="w-full accent-emerald-500 h-1.5 bg-white/10 rounded-lg appearance-none cursor-pointer"
                  />
                </div>
              </div>
            </div>

            <!-- TAB 4: LAYOUT TAB -->
            <div
              v-else-if="activeTab === 'layout'"
              class="space-y-3 animate-in fade-in duration-150 w-full"
            >
              <!-- Alignment -->
              <div>
                <label
                  class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1.5"
                  >Text Alignment</label
                >
                <div
                  class="grid grid-cols-3 gap-1 bg-black/40 p-1 rounded-xl border border-white/10"
                >
                  <button
                    v-for="align in ['left', 'center', 'right'] as const"
                    :key="align"
                    class="py-1.5 text-[9px] font-bold uppercase tracking-wider rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1"
                    :class="
                      (activeItem.align || 'center') === align
                        ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 font-extrabold shadow-sm'
                        : 'text-slate-400 hover:text-white'
                    "
                    @click="setTextAlign(align)"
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
                    />
                    <span>{{ align }}</span>
                  </button>
                </div>
              </div>

              <!-- Canvas Drag Hint with Coordinates -->
              <div
                class="flex items-center gap-2.5 text-[10px] text-slate-300 bg-white/5 px-3 py-2.5 rounded-xl border border-white/10"
              >
                <Icon
                  name="ri:drag-move-2-line"
                  class="text-sm text-emerald-400 shrink-0"
                />
                <span class="leading-normal">
                  Drag overlay in video canvas to position
                  <span class="font-mono tabular-nums"
                    >(X: {{ Math.round(activeItem.x ?? 540) }}, Y:
                    {{ Math.round(activeItem.y ?? 960) }})</span
                  >
                </span>
              </div>

              <!-- Blank Zone Alignment Snap for Landscape Mode -->
              <div
                v-if="currentVideoLayout === 'landscape'"
                class="pt-2 border-t border-white/5 space-y-2"
              >
                <label
                  class="block text-[9px] font-bold uppercase tracking-wider text-emerald-400 flex items-center justify-between"
                >
                  <span>Blank Zone Snap</span>
                  <Icon
                    name="ri:layout-grid-line"
                    class="text-emerald-400 text-xs"
                  />
                </label>
                <div class="grid grid-cols-2 gap-2">
                  <button
                    class="py-2 px-2.5 bg-surface-dark/80 hover:bg-surface-card border border-emerald-500/30 hover:border-emerald-500 text-emerald-400 rounded-xl text-[9px] font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-sm active:scale-95"
                    title="Snap text overlay to top blank zone center"
                    @click="snapTopZone"
                  >
                    <Icon name="ri:align-top" class="text-xs" />
                    <span>Snap Top Zone</span>
                  </button>
                  <button
                    class="py-2 px-2.5 bg-surface-dark/80 hover:bg-surface-card border border-emerald-500/30 hover:border-emerald-500 text-emerald-400 rounded-xl text-[9px] font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-sm active:scale-95"
                    title="Snap text overlay to bottom blank zone center"
                    @click="snapBottomZone"
                  >
                    <Icon name="ri:align-bottom" class="text-xs" />
                    <span>Snap Bottom Zone</span>
                  </button>
                </div>
              </div>
            </div>
          </template>

          <!-- ========================================================= -->
          <!-- MODE B-IMG: TIMELINE IMAGE LAYER INSPECTOR               -->
          <!-- ========================================================= -->
          <template v-else-if="isImageItem">
            <!-- Asset Preview & Metadata -->
            <div
              class="border border-white/10 bg-black/30 p-3 flex items-center gap-3"
            >
              <button
                type="button"
                data-testid="image-preview-trigger"
                aria-label="Inspect full-size image"
                :title="activeItem.src ? 'Inspect full-size image' : undefined"
                :disabled="!activeItem.src"
                class="group relative w-16 h-16 shrink-0 image-checkerboard border border-white/15 hover:border-cyan-400/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:ring-offset-1 focus-visible:ring-offset-[#09090B] flex items-center justify-center overflow-hidden p-1 transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-white/15"
                @click="openImagePreview"
              >
                <div
                  v-if="activeItem.src"
                  class="relative overflow-hidden max-w-full max-h-full pointer-events-none"
                  :style="imagePreviewContainerStyle"
                >
                  <img
                    :src="activeItem.src"
                    alt=""
                    :width="imageNaturalWidth"
                    :height="imageNaturalHeight"
                    class="absolute max-w-none block"
                    :style="croppedPreviewStyles"
                  />
                </div>
                <Icon
                  v-else
                  name="ri:image-line"
                  class="text-slate-500 text-lg pointer-events-none"
                  aria-hidden="true"
                />
                <span
                  v-if="activeItem.src"
                  aria-hidden="true"
                  class="absolute bottom-1 right-1 w-5 h-5 bg-[#09090B]/80 border border-white/15 text-slate-300 group-hover:text-cyan-300 group-hover:border-cyan-400/60 group-hover:bg-[#09090B]/95 group-focus-visible:text-cyan-300 group-focus-visible:border-cyan-400/60 flex items-center justify-center transition-colors pointer-events-none"
                >
                  <Icon name="ri:fullscreen-line" class="text-xs" />
                </span>
              </button>
              <div class="min-w-0 flex-1 space-y-1">
                <p class="text-xs font-bold text-white truncate">
                  {{ activeItem.name || 'Image Layer' }}
                </p>
                <div class="flex items-center gap-2 flex-wrap">
                  <span
                    class="text-[10px] font-mono tabular-nums text-cyan-300"
                  >
                    {{ imageNaturalWidth }} x {{ imageNaturalHeight }} px
                  </span>
                  <span
                    v-if="hasCustomCrop"
                    class="text-[9px] font-bold uppercase tracking-wider bg-cyan-500/15 border border-cyan-400/35 text-cyan-300 px-1.5 py-0.5"
                  >
                    Cropped
                  </span>
                </div>
              </div>
            </div>

            <!-- Timing Section -->
            <div
              class="border border-white/10 bg-black/25 p-3 space-y-2"
              @mousedown="commitHistory"
              @focusin="commitHistory"
            >
              <div class="flex items-center justify-between">
                <span
                  class="text-[9px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5"
                >
                  <Icon
                    name="ri:time-line"
                    class="text-cyan-400 text-xs"
                    aria-hidden="true"
                  />
                  Timing
                </span>
                <span class="text-[10px] font-mono tabular-nums text-slate-300">
                  {{ displayStart.toFixed(1) }}s to {{ displayEnd.toFixed(1) }}s
                </span>
              </div>
              <div class="grid grid-cols-2 gap-3">
                <div>
                  <label
                    for="image-prop-start"
                    class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                  >
                    Start (s)
                  </label>
                  <input
                    id="image-prop-start"
                    v-model.number="displayStart"
                    type="number"
                    :min="coverOffsetSec"
                    step="0.1"
                    class="w-full bg-black/50 border border-white/15 px-2.5 py-1.5 text-xs text-white font-mono tabular-nums focus-visible:outline-none focus-visible:border-cyan-400"
                  />
                </div>
                <div>
                  <label
                    for="image-prop-duration"
                    class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                  >
                    Duration (s)
                  </label>
                  <input
                    id="image-prop-duration"
                    v-model.number="displayDuration"
                    type="number"
                    min="0.1"
                    step="0.1"
                    class="w-full bg-black/50 border border-white/15 px-2.5 py-1.5 text-xs text-white font-mono tabular-nums focus-visible:outline-none focus-visible:border-cyan-400"
                  />
                </div>
              </div>
              <TimelineQuickEndButtons
                :targets="quickEndTargets"
                accent="cyan"
                @apply="applyQuickEndDuration"
              />
            </div>

            <!-- Position & Size Section -->
            <div
              class="border border-white/10 bg-black/25 p-3 space-y-2.5"
              @mousedown="commitHistory"
              @focusin="commitHistory"
            >
              <span
                class="text-[9px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5"
              >
                <Icon
                  name="ri:aspect-ratio-line"
                  class="text-cyan-400 text-xs"
                  aria-hidden="true"
                />
                Position &amp; Size
              </span>
              <div class="grid grid-cols-2 gap-3">
                <div>
                  <label
                    for="image-prop-x"
                    class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                  >
                    X (px)
                  </label>
                  <input
                    id="image-prop-x"
                    v-model.number="imagePosX"
                    data-testid="image-prop-x"
                    type="number"
                    step="1"
                    class="w-full bg-black/50 border border-white/15 px-2.5 py-1.5 text-xs text-white font-mono tabular-nums focus-visible:outline-none focus-visible:border-cyan-400"
                  />
                </div>
                <div>
                  <label
                    for="image-prop-y"
                    class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                  >
                    Y (px)
                  </label>
                  <input
                    id="image-prop-y"
                    v-model.number="imagePosY"
                    data-testid="image-prop-y"
                    type="number"
                    step="1"
                    class="w-full bg-black/50 border border-white/15 px-2.5 py-1.5 text-xs text-white font-mono tabular-nums focus-visible:outline-none focus-visible:border-cyan-400"
                  />
                </div>
                <div>
                  <label
                    for="image-prop-width"
                    class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                  >
                    Width (px)
                  </label>
                  <input
                    id="image-prop-width"
                    v-model.number="imageWidth"
                    data-testid="image-prop-width"
                    type="number"
                    min="48"
                    max="2160"
                    step="1"
                    class="w-full bg-black/50 border border-white/15 px-2.5 py-1.5 text-xs text-white font-mono tabular-nums focus-visible:outline-none focus-visible:border-cyan-400"
                  />
                </div>
                <div>
                  <label
                    for="image-prop-height"
                    class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                  >
                    Height (px)
                  </label>
                  <input
                    id="image-prop-height"
                    v-model.number="imageHeight"
                    data-testid="image-prop-height"
                    type="number"
                    min="48"
                    step="1"
                    class="w-full bg-black/50 border border-white/15 px-2.5 py-1.5 text-xs text-white font-mono tabular-nums focus-visible:outline-none focus-visible:border-cyan-400"
                  />
                </div>
              </div>

              <div class="flex items-end gap-1.5">
                <div class="flex-1 min-w-0">
                  <label
                    for="image-prop-rotation"
                    class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                  >
                    Rotation (°)
                  </label>
                  <input
                    id="image-prop-rotation"
                    v-model.number="imageRotation"
                    data-testid="image-prop-rotation"
                    type="number"
                    min="-180"
                    max="180"
                    step="1"
                    class="w-full bg-black/50 border border-white/15 px-2.5 py-1.5 text-xs text-white font-mono tabular-nums focus-visible:outline-none focus-visible:border-cyan-400"
                  />
                </div>
                <button
                  type="button"
                  data-testid="image-reset-rotation-btn"
                  :disabled="imageRotation === 0"
                  class="py-1.5 px-2.5 bg-white/5 hover:bg-cyan-500/15 disabled:opacity-40 disabled:pointer-events-none border border-white/15 hover:border-cyan-400/50 text-slate-200 hover:text-cyan-300 text-[9px] font-bold uppercase tracking-wider transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                  @click.stop="resetImageLayerRotation"
                >
                  0°
                </button>
              </div>

              <div class="grid grid-cols-3 gap-1.5 pt-1">
                <button
                  type="button"
                  data-testid="image-center-btn"
                  class="py-1.5 px-2 bg-white/5 hover:bg-cyan-500/15 border border-white/15 hover:border-cyan-400/50 text-slate-200 hover:text-cyan-300 text-[9px] font-bold uppercase tracking-wider transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                  @click.stop="centerImageLayer"
                >
                  Center
                </button>
                <button
                  type="button"
                  data-testid="image-fit-width-btn"
                  class="py-1.5 px-2 bg-white/5 hover:bg-cyan-500/15 border border-white/15 hover:border-cyan-400/50 text-slate-200 hover:text-cyan-300 text-[9px] font-bold uppercase tracking-wider transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                  @click.stop="fitWidthImageLayer"
                >
                  Fit Width
                </button>
                <button
                  type="button"
                  data-testid="image-fill-canvas-btn"
                  class="py-1.5 px-2 bg-white/5 hover:bg-cyan-500/15 border border-white/15 hover:border-cyan-400/50 text-slate-200 hover:text-cyan-300 text-[9px] font-bold uppercase tracking-wider transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                  @click.stop="fillCanvasImageLayer"
                >
                  Fill Canvas
                </button>
              </div>
            </div>

            <!-- Crop Controls -->
            <div class="border border-white/10 bg-black/25 p-3 space-y-2">
              <span
                class="text-[9px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5"
              >
                <Icon
                  name="ri:crop-line"
                  class="text-cyan-400 text-xs"
                  aria-hidden="true"
                />
                Crop
              </span>
              <div class="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="image-crop-btn"
                  class="py-1.5 px-3 bg-cyan-500/15 hover:bg-cyan-400 hover:text-black border border-cyan-400/40 text-cyan-300 text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer flex items-center justify-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                  @click="emit('open-crop', activeItem)"
                >
                  <Icon
                    name="ri:crop-line"
                    class="text-xs"
                    aria-hidden="true"
                  />
                  <span>Crop Image</span>
                </button>
                <button
                  type="button"
                  data-testid="image-reset-crop-btn"
                  :disabled="!hasCustomCrop"
                  class="py-1.5 px-3 bg-white/5 hover:bg-white/10 border border-white/15 text-slate-200 hover:text-white disabled:opacity-40 disabled:pointer-events-none text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                  @click="resetImageLayerCrop"
                >
                  Reset Crop
                </button>
              </div>
            </div>

            <!-- Opacity Control -->
            <div
              class="border border-white/10 bg-black/25 p-3 space-y-2"
              @mousedown="commitHistory"
              @focusin="commitHistory"
            >
              <div class="flex items-center justify-between">
                <label
                  for="image-prop-opacity"
                  class="text-[9px] font-bold uppercase tracking-wider text-slate-300"
                >
                  Opacity
                </label>
                <span
                  class="text-[10px] font-mono font-bold tabular-nums text-cyan-300 bg-cyan-500/10 border border-cyan-400/25 px-1.5 py-0.5"
                >
                  {{ Math.round((activeItem.opacity ?? 1) * 100) }}%
                </span>
              </div>
              <input
                id="image-prop-opacity"
                v-model.number="imageOpacity"
                data-testid="image-prop-opacity"
                type="range"
                aria-label="Image opacity"
                min="0"
                max="1"
                step="0.01"
                class="w-full accent-cyan-400 h-1.5 bg-white/15 cursor-pointer"
              />
            </div>
          </template>

          <!-- ========================================================= -->
          <!-- MODE B-MEDIA: AUDIO & MAIN VIDEO TIMING INSPECTOR         -->
          <!-- ========================================================= -->
          <template v-else-if="isAudioItem || isVideoItem">
            <!-- Timing Section -->
            <div
              data-testid="media-timing-section"
              class="border border-white/10 bg-black/25 p-3 space-y-2"
              @mousedown="commitHistory"
              @focusin="commitHistory"
            >
              <div class="flex items-center justify-between">
                <span
                  class="text-[9px] font-bold uppercase tracking-wider text-slate-300 flex items-center gap-1.5"
                >
                  <Icon
                    name="ri:time-line"
                    class="text-xs"
                    :class="isAudioItem ? 'text-emerald-400' : 'text-blue-400'"
                    aria-hidden="true"
                  />
                  Timing
                </span>
                <span class="text-[10px] font-mono tabular-nums text-slate-300">
                  {{ displayStart.toFixed(1) }}s to {{ displayEnd.toFixed(1) }}s
                </span>
              </div>
              <div class="grid grid-cols-2 gap-3">
                <div>
                  <label
                    :for="isAudioItem ? 'audio-prop-start' : 'video-prop-start'"
                    class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                  >
                    Start (s)
                  </label>
                  <input
                    :id="isAudioItem ? 'audio-prop-start' : 'video-prop-start'"
                    v-model.number="displayStart"
                    type="number"
                    :min="isAudioItem ? 0 : coverOffsetSec"
                    step="0.1"
                    class="w-full bg-black/50 border border-white/15 px-2.5 py-1.5 text-xs text-white font-mono tabular-nums focus-visible:outline-none"
                    :class="
                      isAudioItem
                        ? 'focus-visible:border-emerald-400'
                        : 'focus-visible:border-blue-400'
                    "
                  />
                </div>
                <div>
                  <label
                    :for="
                      isAudioItem
                        ? 'audio-prop-duration'
                        : 'video-prop-duration'
                    "
                    class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                  >
                    Duration (s)
                  </label>
                  <input
                    :id="
                      isAudioItem
                        ? 'audio-prop-duration'
                        : 'video-prop-duration'
                    "
                    v-model.number="displayDuration"
                    type="number"
                    min="0.1"
                    step="0.1"
                    class="w-full bg-black/50 border border-white/15 px-2.5 py-1.5 text-xs text-white font-mono tabular-nums focus-visible:outline-none"
                    :class="
                      isAudioItem
                        ? 'focus-visible:border-emerald-400'
                        : 'focus-visible:border-blue-400'
                    "
                  />
                </div>
              </div>
              <TimelineQuickEndButtons
                :targets="quickEndTargets"
                :accent="isAudioItem ? 'emerald' : 'blue'"
                @apply="applyQuickEndDuration"
              />
            </div>

            <!-- Volume Section -->
            <div
              data-testid="media-volume-section"
              class="border border-white/10 bg-black/25 p-3 space-y-2.5"
            >
              <div class="flex items-center justify-between gap-2">
                <label
                  :for="mediaVolumeInputId"
                  class="text-[9px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5 cursor-pointer"
                >
                  <Icon
                    :name="
                      mediaVolumePercent === 0
                        ? 'ri:volume-mute-line'
                        : 'ri:volume-up-line'
                    "
                    class="text-xs"
                    :class="isAudioItem ? 'text-emerald-400' : 'text-blue-400'"
                    aria-hidden="true"
                  />
                  Volume
                </label>
                <div class="flex items-center gap-1.5 shrink-0">
                  <span
                    v-if="isActiveTrackMuted"
                    data-testid="media-track-muted-badge"
                    role="status"
                    class="text-[9px] font-bold uppercase tracking-wider whitespace-nowrap px-1.5 py-0.5 border border-amber-400/35 bg-amber-500/15 text-amber-300"
                    >Track Muted</span
                  >
                  <span
                    data-testid="media-volume-readout"
                    class="text-[10px] font-mono font-bold tabular-nums whitespace-nowrap px-1.5 py-0.5 border"
                    :class="
                      isAudioItem
                        ? 'text-emerald-300 bg-emerald-500/10 border-emerald-400/25'
                        : 'text-blue-300 bg-blue-500/10 border-blue-400/25'
                    "
                    >{{ mediaVolumePercent }}%</span
                  >
                </div>
              </div>
              <div class="flex items-center gap-2.5">
                <button
                  type="button"
                  data-testid="media-volume-mute-btn"
                  :aria-label="
                    mediaVolumePercent === 0
                      ? 'Unmute item volume'
                      : 'Mute item volume'
                  "
                  :aria-pressed="mediaVolumePercent === 0"
                  :title="mediaVolumePercent === 0 ? 'Unmute' : 'Mute'"
                  class="w-7 h-7 shrink-0 flex items-center justify-center border border-white/15 bg-black/50 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2"
                  :class="[
                    mediaVolumePercent === 0
                      ? 'text-amber-300 border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25'
                      : 'text-slate-300 hover:text-white hover:bg-white/10',
                    isAudioItem
                      ? 'focus-visible:ring-emerald-400'
                      : 'focus-visible:ring-blue-400'
                  ]"
                  @click="toggleMediaItemMute"
                >
                  <Icon
                    :name="
                      mediaVolumePercent === 0
                        ? 'ri:volume-mute-line'
                        : 'ri:volume-up-line'
                    "
                    class="text-xs"
                    aria-hidden="true"
                  />
                </button>
                <input
                  :id="mediaVolumeInputId"
                  v-model.number="mediaVolumeSliderPercent"
                  data-testid="media-prop-volume"
                  type="range"
                  min="0"
                  max="100"
                  step="1"
                  :aria-valuetext="mediaVolumeAriaValueText"
                  class="media-volume-slider flex-1"
                  :style="mediaVolumeSliderStyle"
                  @pointerdown="commitHistory"
                  @mousedown="commitHistory"
                  @focusin="commitHistory"
                />
              </div>
            </div>
          </template>

          <!-- ========================================================= -->
          <!-- MODE B: LEGACY DEFAULT INSPECTOR (Fallback Text Items)    -->
          <!-- ========================================================= -->
          <template v-else>
            <!-- SECTION 1: TIMING & SPACING -->
            <div
              class="border rounded-xl bg-black/20 overflow-hidden transition-all duration-300"
              :class="
                activeSections.timing
                  ? 'border-sky-500/20 shadow-[0_0_12px_rgba(56,189,248,0.03)]'
                  : 'border-white/5'
              "
              @mousedown="commitHistory"
              @focusin="commitHistory"
            >
              <button
                class="w-full px-3 py-2 flex items-center justify-between bg-white/[0.02] hover:bg-white/[0.05] transition-colors text-[9px] font-bold uppercase tracking-wider text-slate-300 cursor-pointer"
                @click="toggleSection('timing')"
              >
                <span class="flex items-center gap-2"
                  ><Icon name="ri:time-line" class="text-sky-400 text-xs" />
                  Timing & Spacing</span
                >
                <Icon
                  name="ri:arrow-down-s-line"
                  class="text-xs transition-transform duration-300"
                  :class="{ 'rotate-180': activeSections.timing }"
                />
              </button>
              <div
                class="grid transition-[grid-template-rows] duration-300 ease-in-out"
                :class="
                  activeSections.timing ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
                "
              >
                <div class="overflow-hidden">
                  <div class="p-3 space-y-2.5 border-t border-white/5">
                    <!-- Text Content & Casing -->
                    <div
                      v-if="!isAudioItem && activeItem.content !== undefined"
                    >
                      <div class="flex justify-between items-center mb-1.5">
                        <label
                          class="block text-[9px] font-bold uppercase tracking-wider text-slate-400"
                          >Text Content</label
                        >
                        <div class="flex gap-1">
                          <button
                            class="px-1.5 py-0.5 bg-white/5 hover:bg-white/10 border border-white/10 text-white rounded text-[9px] font-mono font-bold uppercase tracking-wider transition-all cursor-pointer"
                            title="Convert to uppercase"
                            @click="transformCase('upper')"
                          >
                            UPPER
                          </button>
                          <button
                            class="px-1.5 py-0.5 bg-white/5 hover:bg-white/10 border border-white/10 text-white rounded text-[9px] font-mono font-bold uppercase tracking-wider transition-all cursor-pointer"
                            title="Convert to lowercase"
                            @click="transformCase('lower')"
                          >
                            lower
                          </button>
                          <button
                            class="px-1.5 py-0.5 bg-white/5 hover:bg-white/10 border border-white/10 text-white rounded text-[9px] font-mono font-bold uppercase tracking-wider transition-all cursor-pointer"
                            title="Convert to title case"
                            @click="transformCase('title')"
                          >
                            Title
                          </button>
                        </div>
                      </div>
                      <textarea
                        v-model="itemContent"
                        class="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-red-500/50 resize-none"
                        rows="2"
                      ></textarea>
                    </div>

                    <!-- Start & Duration Inputs -->
                    <div class="grid grid-cols-2 gap-3">
                      <div>
                        <label
                          class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                          >Start (s)</label
                        >
                        <input
                          v-model.number="displayStart"
                          type="number"
                          :min="isAudioItem ? 0 : coverOffsetSec"
                          step="0.1"
                          class="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label
                          class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                          >Duration (s)</label
                        >
                        <input
                          v-model.number="displayDuration"
                          type="number"
                          min="0.1"
                          step="0.1"
                          class="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white font-mono tabular-nums"
                        />
                      </div>
                    </div>
                    <TimelineQuickEndButtons
                      :targets="quickEndTargets"
                      accent="emerald"
                      rounded="xl"
                      @apply="applyQuickEndDuration"
                    />

                    <!-- Alignment Buttons -->
                    <div v-if="!isAudioItem && activeItem.align !== undefined">
                      <label
                        class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                        >Alignment</label
                      >
                      <div
                        class="grid grid-cols-3 gap-1 bg-black/40 p-0.5 rounded-lg border border-white/10"
                      >
                        <button
                          v-for="align in ['left', 'center', 'right'] as const"
                          :key="align"
                          class="py-1 text-[9px] font-bold uppercase tracking-wider rounded-md transition-colors cursor-pointer"
                          :class="
                            activeItem.align === align
                              ? 'bg-red-500/20 text-red-400 border border-red-500/30'
                              : 'text-slate-400 hover:text-slate-200'
                          "
                          @click="setTextAlign(align)"
                        >
                          {{ align }}
                        </button>
                      </div>
                    </div>

                    <!-- Blank Zone Alignment Snap for Landscape Mode -->
                    <div
                      v-if="
                        !isAudioItem &&
                        !isVideoItem &&
                        currentVideoLayout === 'landscape'
                      "
                      class="pt-2 border-t border-white/5 space-y-1"
                    >
                      <label
                        class="block text-[9px] font-bold uppercase tracking-wider text-accent-500 flex items-center justify-between"
                      >
                        <span>Blank Zone Snap</span>
                        <Icon
                          name="ri:layout-grid-line"
                          class="text-accent-500 text-[10px]"
                        />
                      </label>
                      <div class="grid grid-cols-2 gap-1.5">
                        <button
                          class="py-1 px-2 bg-surface-dark/80 hover:bg-surface-card border border-accent-500/30 hover:border-accent-500 text-accent-500 rounded-lg text-[9px] font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-1 cursor-pointer"
                          title="Snap text overlay to top blank zone center"
                          @click="snapTopZone"
                        >
                          <Icon name="ri:align-top" class="text-xs" />
                          <span>Snap Top Zone</span>
                        </button>
                        <button
                          class="py-1 px-2 bg-surface-dark/80 hover:bg-surface-card border border-accent-500/30 hover:border-accent-500 text-accent-500 rounded-lg text-[9px] font-bold uppercase tracking-wider transition-all flex items-center justify-center gap-1 cursor-pointer"
                          title="Snap text overlay to bottom blank zone center"
                          @click="snapBottomZone"
                        >
                          <Icon name="ri:align-bottom" class="text-xs" />
                          <span>Snap Bottom Zone</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- STYLE SECTIONS WRAPPER (dimmed when linked) -->
            <div
              v-if="!isAudioItem && activeItem?.content !== undefined"
              class="space-y-3 transition-all duration-300 relative"
              :class="isLinkedToGlobal ? 'opacity-50' : 'opacity-100'"
              @mousedown="handleStyleInteraction"
              @focusin="handleStyleInteraction"
              @input="handleStyleInteraction"
              @change="handleStyleInteraction"
            >
              <!-- Inherited badge overlay -->
              <div v-if="isLinkedToGlobal" class="absolute -top-1 right-0 z-10">
                <span
                  class="text-[9px] font-bold uppercase tracking-wider text-violet-400 bg-violet-500/10 border border-violet-500/20 rounded-full px-2 py-0.5"
                >
                  <Icon
                    name="ri:arrow-down-s-line"
                    class="text-[10px] inline"
                  />
                  Inherited
                </span>
              </div>

              <!-- SECTION 2: TYPOGRAPHY -->
              <div
                class="border rounded-xl bg-black/20 overflow-hidden transition-all duration-300"
                :class="
                  activeSections.typography
                    ? 'border-amber-500/20 shadow-[0_0_12px_rgba(245,158,11,0.03)]'
                    : 'border-white/5'
                "
              >
                <button
                  class="w-full px-3 py-2 flex items-center justify-between bg-white/[0.02] hover:bg-white/[0.05] transition-colors text-[9px] font-bold uppercase tracking-wider text-slate-300 cursor-pointer"
                  @click="toggleSection('typography')"
                >
                  <span class="flex items-center gap-2"
                    ><Icon
                      name="ri:font-size-2"
                      class="text-amber-400 text-xs"
                    />
                    Typography</span
                  >
                  <Icon
                    name="ri:arrow-down-s-line"
                    class="text-xs transition-transform duration-300"
                    :class="{ 'rotate-180': activeSections.typography }"
                  />
                </button>
                <div
                  class="grid transition-[grid-template-rows] duration-300 ease-in-out"
                  :class="
                    activeSections.typography
                      ? 'grid-rows-[1fr]'
                      : 'grid-rows-[0fr]'
                  "
                >
                  <div class="overflow-hidden">
                    <div class="p-3 space-y-2.5 border-t border-white/5">
                      <div>
                        <label
                          class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                          >Font Family</label
                        >
                        <select
                          v-model="itemFont"
                          class="w-full bg-black border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none"
                        >
                          <option v-for="f in fontOptions" :key="f" :value="f">
                            {{ f }}
                          </option>
                        </select>
                      </div>
                      <div>
                        <label
                          class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                          >Font Size ({{ activeItem.fontSize ?? 80 }})</label
                        >
                        <input
                          v-model.number="itemFontSize"
                          type="range"
                          min="20"
                          max="250"
                          class="w-full accent-red-500 h-1"
                        />
                      </div>
                      <div class="grid grid-cols-2 gap-3">
                        <div>
                          <label
                            class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                            >Weight</label
                          >
                          <select
                            v-model="itemFontWeight"
                            class="w-full bg-black border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none"
                          >
                            <option value="100">100 (Thin)</option>
                            <option value="300">300 (Light)</option>
                            <option value="400">400 (Regular)</option>
                            <option value="500">500 (Medium)</option>
                            <option value="700">700 (Bold)</option>
                            <option value="900">900 (Black)</option>
                          </select>
                        </div>
                        <div>
                          <label
                            class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                            >Case</label
                          >
                          <select
                            v-model="itemTextTransform"
                            class="w-full bg-black border border-white/10 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none"
                          >
                            <option value="none">Normal</option>
                            <option value="uppercase">UPPERCASE</option>
                            <option value="lowercase">lowercase</option>
                            <option value="capitalize">Capitalize</option>
                          </select>
                        </div>
                      </div>
                      <div>
                        <label
                          class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                          >Line Height ({{
                            activeItem.lineHeight ?? 1.1
                          }})</label
                        >
                        <input
                          v-model.number="itemLineHeight"
                          type="range"
                          min="0.8"
                          max="2.5"
                          step="0.05"
                          class="w-full accent-red-500 h-1"
                        />
                      </div>
                      <div>
                        <label
                          class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                          >Letter Spacing ({{
                            activeItem.letterSpacing ?? 0
                          }}px)</label
                        >
                        <input
                          v-model.number="itemLetterSpacing"
                          type="range"
                          min="-10"
                          max="30"
                          step="1"
                          class="w-full accent-red-500 h-1"
                        />
                      </div>
                      <div>
                        <label
                          class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                          >Word Spacing ({{
                            activeItem.wordSpacing ?? 0
                          }}px)</label
                        >
                        <input
                          v-model.number="itemWordSpacing"
                          type="range"
                          min="-10"
                          max="50"
                          step="1"
                          class="w-full accent-red-500 h-1"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <!-- SECTION 3: COLORS & BORDERS -->
              <div
                class="border rounded-xl bg-black/20 overflow-hidden transition-all duration-300"
                :class="
                  activeSections.colors
                    ? 'border-rose-500/20 shadow-[0_0_12px_rgba(244,63,94,0.03)]'
                    : 'border-white/5'
                "
              >
                <button
                  class="w-full px-3 py-2 flex items-center justify-between bg-white/[0.02] hover:bg-white/[0.05] transition-colors text-[9px] font-bold uppercase tracking-wider text-slate-300 cursor-pointer"
                  @click="toggleSection('colors')"
                >
                  <span class="flex items-center gap-2"
                    ><Icon
                      name="ri:palette-line"
                      class="text-rose-400 text-xs"
                    />
                    Colors & Borders</span
                  >
                  <Icon
                    name="ri:arrow-down-s-line"
                    class="text-xs transition-transform duration-300"
                    :class="{ 'rotate-180': activeSections.colors }"
                  />
                </button>
                <div
                  class="grid transition-[grid-template-rows] duration-300 ease-in-out"
                  :class="
                    activeSections.colors
                      ? 'grid-rows-[1fr]'
                      : 'grid-rows-[0fr]'
                  "
                >
                  <div class="overflow-hidden">
                    <div class="p-3 space-y-2.5 border-t border-white/5">
                      <div>
                        <label
                          class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                          >Text Color</label
                        >
                        <div class="flex gap-2">
                          <input
                            v-model="itemColor"
                            type="color"
                            class="w-7 h-7 rounded-lg cursor-pointer bg-transparent border-none"
                          />
                          <input
                            v-model="itemColor"
                            type="text"
                            class="flex-1 bg-black/40 border border-white/10 rounded-lg px-3 py-1 text-xs text-white font-mono tabular-nums"
                          />
                        </div>
                      </div>
                      <div>
                        <label
                          class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                          >Opacity ({{
                            Math.round((activeItem.opacity ?? 1) * 100)
                          }}%)</label
                        >
                        <input
                          v-model.number="itemOpacity"
                          type="range"
                          min="0"
                          max="1"
                          step="0.05"
                          class="w-full accent-red-500 h-1"
                        />
                      </div>
                      <div class="flex items-center justify-between py-1">
                        <span
                          class="text-[9px] font-bold uppercase tracking-wider text-slate-300"
                          >Show Stroke</span
                        >
                        <button
                          class="px-2.5 py-1 text-[9px] font-bold uppercase tracking-wider rounded-lg border transition-all cursor-pointer"
                          :class="
                            activeItem.showStroke
                              ? 'bg-red-500/20 text-red-400 border-red-500/30'
                              : 'border-white/10 text-slate-400 hover:text-slate-200'
                          "
                          @click="toggleStroke"
                        >
                          {{ activeItem.showStroke ? 'ON' : 'OFF' }}
                        </button>
                      </div>
                      <div
                        v-if="activeItem.showStroke"
                        class="space-y-2.5 bg-black/20 p-2.5 rounded-lg border border-white/5"
                      >
                        <div>
                          <label
                            class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                            >Stroke Color</label
                          >
                          <div class="flex gap-2">
                            <input
                              v-model="itemStrokeColor"
                              type="color"
                              class="w-7 h-7 rounded-lg cursor-pointer bg-transparent border-none"
                            />
                            <input
                              v-model="itemStrokeColor"
                              type="text"
                              class="flex-1 bg-black/40 border border-white/10 rounded-lg px-3 py-1 text-xs text-white font-mono tabular-nums"
                            />
                          </div>
                        </div>
                        <div>
                          <label
                            class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                            >Stroke Width ({{
                              activeItem.strokeWidth ?? 5
                            }}px)</label
                          >
                          <input
                            v-model.number="itemStrokeWidth"
                            type="range"
                            min="1"
                            max="25"
                            step="1"
                            class="w-full accent-red-500 h-1"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <!-- SECTION 4: BACKGROUND BOX -->
              <div
                class="border rounded-xl bg-black/20 overflow-hidden transition-all duration-300"
                :class="
                  activeSections.box
                    ? 'border-emerald-500/20 shadow-[0_0_12px_rgba(16,185,129,0.03)]'
                    : 'border-white/5'
                "
              >
                <button
                  class="w-full px-3 py-2 flex items-center justify-between bg-white/[0.02] hover:bg-white/[0.05] transition-colors text-[9px] font-bold uppercase tracking-wider text-slate-300 cursor-pointer"
                  @click="toggleSection('box')"
                >
                  <span class="flex items-center gap-2"
                    ><Icon
                      name="ri:checkbox-blank-line"
                      class="text-emerald-400 text-xs"
                    />
                    Background Box</span
                  >
                  <Icon
                    name="ri:arrow-down-s-line"
                    class="text-xs transition-transform duration-300"
                    :class="{ 'rotate-180': activeSections.box }"
                  />
                </button>
                <div
                  class="grid transition-[grid-template-rows] duration-300 ease-in-out"
                  :class="
                    activeSections.box ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
                  "
                >
                  <div class="overflow-hidden">
                    <div class="p-3 space-y-2.5 border-t border-white/5">
                      <div class="flex items-center justify-between py-1">
                        <span
                          class="text-[9px] font-bold uppercase tracking-wider text-slate-300"
                          >Show Background</span
                        >
                        <button
                          class="px-2.5 py-1 text-[9px] font-bold uppercase tracking-wider rounded-lg border transition-all cursor-pointer"
                          :class="
                            activeItem.showBackground
                              ? 'bg-red-500/20 text-red-400 border-red-500/30'
                              : 'border-white/10 text-slate-400 hover:text-slate-200'
                          "
                          @click="toggleBackground"
                        >
                          {{ activeItem.showBackground ? 'ON' : 'OFF' }}
                        </button>
                      </div>
                      <div
                        v-if="activeItem.showBackground"
                        class="space-y-2.5 bg-black/20 p-2.5 rounded-lg border border-white/5"
                      >
                        <div>
                          <label
                            class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                            >BG Color</label
                          >
                          <div class="flex gap-2">
                            <input
                              v-model="itemBackgroundColor"
                              type="color"
                              class="w-7 h-7 rounded-lg cursor-pointer bg-transparent border-none"
                            />
                            <input
                              v-model="itemBackgroundColor"
                              type="text"
                              class="flex-1 bg-black/40 border border-white/10 rounded-lg px-3 py-1 text-xs text-white font-mono tabular-nums"
                            />
                          </div>
                        </div>
                        <div>
                          <label
                            class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                            >BG Opacity ({{
                              Math.round(
                                (activeItem.backgroundOpacity ?? 0.7) * 100
                              )
                            }}%)</label
                          >
                          <input
                            v-model.number="itemBackgroundOpacity"
                            type="range"
                            min="0"
                            max="1"
                            step="0.05"
                            class="w-full accent-red-500 h-1"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <!-- SECTION 5: SHADOWS -->
              <div
                class="border rounded-xl bg-black/20 overflow-hidden transition-all duration-300"
                :class="
                  activeSections.shadows
                    ? 'border-indigo-500/20 shadow-[0_0_12px_rgba(99,102,241,0.03)]'
                    : 'border-white/5'
                "
              >
                <button
                  class="w-full px-3 py-2 flex items-center justify-between bg-white/[0.02] hover:bg-white/[0.05] transition-colors text-[9px] font-bold uppercase tracking-wider text-slate-300 cursor-pointer"
                  @click="toggleSection('shadows')"
                >
                  <span class="flex items-center gap-2"
                    ><Icon
                      name="ri:shadow-line"
                      class="text-indigo-400 text-xs"
                    />
                    Text Shadows</span
                  >
                  <Icon
                    name="ri:arrow-down-s-line"
                    class="text-xs transition-transform duration-300"
                    :class="{ 'rotate-180': activeSections.shadows }"
                  />
                </button>
                <div
                  class="grid transition-[grid-template-rows] duration-300 ease-in-out"
                  :class="
                    activeSections.shadows
                      ? 'grid-rows-[1fr]'
                      : 'grid-rows-[0fr]'
                  "
                >
                  <div class="overflow-hidden">
                    <div class="p-3 space-y-2.5 border-t border-white/5">
                      <div>
                        <label
                          class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                          >Shadow Color</label
                        >
                        <div class="flex gap-2">
                          <input
                            v-model="itemShadowColor"
                            type="color"
                            class="w-7 h-7 rounded-lg cursor-pointer bg-transparent border-none"
                          />
                          <input
                            v-model="itemShadowColor"
                            type="text"
                            class="flex-1 bg-black/40 border border-white/10 rounded-lg px-3 py-1 text-xs text-white font-mono tabular-nums"
                          />
                        </div>
                      </div>
                      <div>
                        <label
                          class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                          >Shadow Blur ({{
                            activeItem.shadowBlur ?? 10
                          }}px)</label
                        >
                        <input
                          v-model.number="itemShadowBlur"
                          type="range"
                          min="0"
                          max="50"
                          step="1"
                          class="w-full accent-red-500 h-1"
                        />
                      </div>
                      <div>
                        <label
                          class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                          >Shadow Opacity ({{
                            Math.round((activeItem.shadowOpacity ?? 0.5) * 100)
                          }}%)</label
                        >
                        <input
                          v-model.number="itemShadowOpacity"
                          type="range"
                          min="0"
                          max="1"
                          step="0.05"
                          class="w-full accent-red-500 h-1"
                        />
                      </div>
                      <div class="grid grid-cols-2 gap-3">
                        <div>
                          <label
                            class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                            >Offset X</label
                          >
                          <input
                            v-model.number="itemShadowOffsetX"
                            type="number"
                            class="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white font-mono tabular-nums"
                          />
                        </div>
                        <div>
                          <label
                            class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
                            >Offset Y</label
                          >
                          <input
                            v-model.number="itemShadowOffsetY"
                            type="number"
                            class="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white font-mono tabular-nums"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <!-- end style sections wrapper -->
          </template>
        </div>

        <!-- Panel Footer (Text global-style actions only) -->
        <div
          v-if="hasStyleFooterActions"
          data-testid="inspector-footer"
          class="p-4 border-t border-white/5 bg-white/[0.01]"
        >
          <div class="flex gap-2">
            <button
              v-if="!isLinkedToGlobal"
              class="flex-1 py-2 rounded-lg bg-violet-600/15 border border-violet-500/25 text-violet-400 text-[9px] font-bold uppercase tracking-wider hover:bg-violet-500/25 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
              @click="relinkToGlobal"
            >
              <Icon name="ri:link" class="text-xs" /> Reset to Global Style
            </button>
            <button
              class="flex-1 py-2 rounded-lg bg-red-600/15 border border-red-500/25 text-red-400 text-[9px] font-bold uppercase tracking-wider hover:bg-red-500 hover:text-white transition-colors cursor-pointer"
              @click="saveAsDefaultStyle"
            >
              Save as Default Style
            </button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { computeCroppedImageStyles } from '@yonru/remotion/TimelineFramingIndex';
import * as clipperStateModule from '../../composables/useClipperState';
import TimelineQuickEndButtons from './TimelineQuickEndButtons.vue';
import {
  clampMediaVolume,
  findTrackByItemId,
  fromGlobalTimelineStart,
  hasTrackIntervalOverlap,
  isAudioTrack,
  isImageTrack,
  isTextTrack,
  isVideoTrack,
  resolveAudioSourceDuration,
  resolveCoverOffsetSec,
  resolveEffectiveTimelineDuration,
  resolveTimelineItemQuickEndTargets,
  roundTimelineMs,
  toGlobalTimelineStart
} from '../../utils/timelineHelpers';
import {
  applyCropInPlace,
  clampImagePosition,
  clampImageWidth,
  computeCenterImageBox,
  computeEffectiveAspectRatio,
  computeFillCanvasImageBox,
  computeFitWidthImageBox,
  computeProportionalImageHeight,
  isCropModified,
  normalizeImageRotation
} from '../../utils/imageLayerHelpers';
import type { TimelineGestureHandle } from '../../utils/timelineMutationEngine';
import type {
  QuickEndTargetsResult,
  TimelineTrack,
  TimelineTrackItem,
  TimelineTrackType
} from '../../types/clipper';

interface Props {
  modelValue?: any | null;
  videoLayout?: string;
  trackId?: string;
  coverEnabled?: boolean;
  coverDuration?: number;
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: undefined,
  videoLayout: undefined,
  trackId: undefined,
  coverEnabled: undefined,
  coverDuration: undefined
});

const emit = defineEmits<{
  'update:modelValue': [value: any];
  close: [];
  delete: [item: any];
  'commit-history': [];
  'sync-global': [item: any];
  'open-crop': [item: TimelineTrackItem];
  'open-preview': [item: TimelineTrackItem];
}>();

// Opportunistically obtain state if available in context
let state: any = null;
try {
  const resolveState =
    (clipperStateModule as any)?.useClipperState ??
    (typeof useClipperState !== 'undefined' ? useClipperState : null);
  if (resolveState) {
    state = resolveState();
  }
} catch {
  // Graceful fallback for isolated unit tests
}

const activeItem = computed({
  get() {
    if (props.modelValue !== undefined) {
      return props.modelValue;
    }
    return state?.selectedTimelineItem?.value ?? null;
  },
  set(val) {
    emit('update:modelValue', val);
    if (props.modelValue === undefined && state?.selectedTimelineItem) {
      state.selectedTimelineItem.value = val;
    }
  }
});

const coverOffsetSec = computed(() => {
  const enabled =
    props.coverEnabled ??
    state?.coverEnabled?.value ??
    state?.thumbnailEnabled?.value ??
    false;
  const duration =
    props.coverDuration ??
    state?.coverDuration?.value ??
    state?.thumbnailDuration?.value ??
    0;
  return resolveCoverOffsetSec(enabled, duration);
});

const activeTrack = computed<TimelineTrack | undefined>(() => {
  const itemId = activeItem.value?.id;
  if (!itemId || !state?.timelineTracks?.value) return undefined;
  return findTrackByItemId(state.timelineTracks.value, itemId);
});

function wouldOverlapSibling(nextStart: number, nextDuration: number): boolean {
  const track = activeTrack.value;
  const itemId = activeItem.value?.id;
  if (!track || !itemId) return false;
  return hasTrackIntervalOverlap(track.items, nextStart, nextDuration, itemId);
}

const isAudioItem = computed(() => {
  if (isAudioTrack(props.trackId)) return true;
  if (props.trackId && !isAudioTrack(props.trackId)) return false;
  if (
    isAudioTrack(activeItem.value?.type) ||
    isAudioTrack(activeItem.value?.trackId)
  )
    return true;
  return isAudioTrack(activeTrack.value);
});

const isImageItem = computed(() => {
  if (isImageTrack(props.trackId)) return true;
  if (props.trackId && !isImageTrack(props.trackId)) return false;
  if (
    isImageTrack(activeItem.value?.type) ||
    isImageTrack(activeItem.value?.trackId)
  )
    return true;
  return isImageTrack(activeTrack.value);
});

const imageNaturalWidth = computed(
  () =>
    Number(activeItem.value?.naturalWidth) ||
    Number(activeItem.value?.width) ||
    540
);
const imageNaturalHeight = computed(
  () =>
    Number(activeItem.value?.naturalHeight) ||
    Number(activeItem.value?.height) ||
    540
);
const hasCustomCrop = computed(() =>
  isCropModified(activeItem.value?.crop ?? null)
);
const imageEffectiveAspect = computed(() =>
  computeEffectiveAspectRatio(
    imageNaturalWidth.value,
    imageNaturalHeight.value,
    activeItem.value?.crop
  )
);
const croppedPreviewStyles = computed(() =>
  computeCroppedImageStyles(activeItem.value?.crop)
);
const imagePreviewContainerStyle = computed(() => {
  const aspect = imageEffectiveAspect.value;
  if (aspect >= 1) {
    return { width: '100%', aspectRatio: String(aspect) };
  }
  return { height: '100%', aspectRatio: String(aspect) };
});

function resolveActiveTrackType(): TimelineTrackType | undefined {
  if (isAudioItem.value) return 'audio';
  if (isImageItem.value) return 'image';
  if (isVideoItem.value) return 'video';
  if (isTextTrackItem.value || activeItem.value?.content !== undefined) {
    return 'text';
  }
  return undefined;
}

function patchActiveItem(
  updates: Partial<TimelineTrackItem>,
  options?: { decouple?: boolean }
) {
  const item = activeItem.value;
  if (!item) return;
  const merged: Partial<TimelineTrackItem> =
    options?.decouple && item.linkToGlobal !== false
      ? { ...updates, linkToGlobal: false }
      : updates;
  if (typeof state?.patchTimelineItem === 'function') {
    const trackType = resolveActiveTrackType();
    state.patchTimelineItem(item, merged, trackType ? { trackType } : {});
  } else {
    Object.assign(item, merged);
  }
}

let activeInspectorGesture: TimelineGestureHandle | null = null;
let activeInspectorInputType: 'range' | 'color' | null = null;
let activeInspectorInputEl: HTMLInputElement | null = null;
let hasWindowReleaseListeners = false;

function handleWindowRelease() {
  if (activeInspectorInputType === 'range') {
    commitInspectorGesture();
  }
}

function detachWindowReleaseListeners() {
  if (typeof window === 'undefined' || !hasWindowReleaseListeners) return;
  window.removeEventListener('pointerup', handleWindowRelease);
  window.removeEventListener('mouseup', handleWindowRelease);
  hasWindowReleaseListeners = false;
}

function beginInspectorGestureIfNeeded(target: EventTarget | null) {
  if (
    !(target instanceof HTMLInputElement) ||
    (target.type !== 'range' && target.type !== 'color')
  ) {
    // Commit any pending native color-picker gesture before another control runs
    if (activeInspectorGesture) {
      commitInspectorGesture();
    }
    return;
  }

  if (activeInspectorGesture) {
    if (activeInspectorInputEl === target) return;
    commitInspectorGesture();
  }

  if (typeof state?.beginTimelineGesture === 'function') {
    activeInspectorGesture = state.beginTimelineGesture('inspector');
    activeInspectorInputType = target.type;
    activeInspectorInputEl = target;
    if (
      target.type === 'range' &&
      typeof window !== 'undefined' &&
      !hasWindowReleaseListeners
    ) {
      window.addEventListener('pointerup', handleWindowRelease);
      window.addEventListener('mouseup', handleWindowRelease);
      hasWindowReleaseListeners = true;
    }
  }
}

function handleInspectorPointerRelease() {
  if (activeInspectorInputType === 'range') {
    commitInspectorGesture();
  }
}

function handleInspectorFocusOut(event: FocusEvent) {
  if (
    activeInspectorInputType === 'range' &&
    event.target === activeInspectorInputEl
  ) {
    commitInspectorGesture();
  }
}

function commitInspectorGesture() {
  detachWindowReleaseListeners();
  activeInspectorInputType = null;
  activeInspectorInputEl = null;
  if (!activeInspectorGesture) return;
  state?.commitTimelineGesture?.(activeInspectorGesture);
  activeInspectorGesture = null;
}

watch(
  () => activeItem.value?.id,
  () => {
    commitInspectorGesture();
  }
);

onBeforeUnmount(() => {
  commitInspectorGesture();
});

function itemFieldModel<K extends keyof TimelineTrackItem>(
  field: K,
  options?: { decouple?: boolean; numeric?: boolean }
) {
  return computed<TimelineTrackItem[K] | undefined>({
    get: () => activeItem.value?.[field],
    set: (val: TimelineTrackItem[K] | undefined) => {
      if (options?.numeric) {
        const num = Number(val);
        if (!Number.isFinite(num)) return;
        patchActiveItem(
          { [field]: num } as Partial<TimelineTrackItem>,
          options
        );
        return;
      }
      patchActiveItem({ [field]: val } as Partial<TimelineTrackItem>, options);
    }
  });
}

const itemContent = itemFieldModel('content');
const itemFont = itemFieldModel('font', { decouple: true });
const itemFontSize = itemFieldModel('fontSize', {
  decouple: true,
  numeric: true
});
const itemFontWeight = itemFieldModel('fontWeight', { decouple: true });
const itemFontWeightNumber = itemFieldModel('fontWeight', {
  decouple: true,
  numeric: true
});
const itemTextTransform = itemFieldModel('textTransform', { decouple: true });
const itemLineHeight = itemFieldModel('lineHeight', {
  decouple: true,
  numeric: true
});
const itemLetterSpacing = itemFieldModel('letterSpacing', {
  decouple: true,
  numeric: true
});
const itemWordSpacing = itemFieldModel('wordSpacing', {
  decouple: true,
  numeric: true
});
const itemColor = itemFieldModel('color', { decouple: true });
const itemOpacity = itemFieldModel('opacity', {
  decouple: true,
  numeric: true
});
const itemStrokeColor = itemFieldModel('strokeColor', { decouple: true });
const itemStrokeWidth = itemFieldModel('strokeWidth', {
  decouple: true,
  numeric: true
});
const itemShadowColor = itemFieldModel('shadowColor', { decouple: true });
const itemShadowBlur = itemFieldModel('shadowBlur', {
  decouple: true,
  numeric: true
});
const itemShadowOpacity = itemFieldModel('shadowOpacity', {
  decouple: true,
  numeric: true
});
const itemShadowOffsetX = itemFieldModel('shadowOffsetX', {
  decouple: true,
  numeric: true
});
const itemShadowOffsetY = itemFieldModel('shadowOffsetY', {
  decouple: true,
  numeric: true
});
const itemBackgroundColor = itemFieldModel('backgroundColor', {
  decouple: true
});
const itemBackgroundOpacity = itemFieldModel('backgroundOpacity', {
  decouple: true,
  numeric: true
});
const itemBackgroundPadding = itemFieldModel('backgroundPadding', {
  decouple: true,
  numeric: true
});

function setTextAlign(align: 'left' | 'center' | 'right') {
  patchActiveItem({ align });
}

function updateImageBoxGeometry(next: {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}) {
  const item = activeItem.value;
  if (!item) return;
  const width = next.width ?? (Number(item.width) || 540);
  const height = next.height ?? (Number(item.height) || 540);
  const clamped = clampImagePosition(
    next.x ?? Number(item.x ?? 0),
    next.y ?? Number(item.y ?? 0),
    width,
    height
  );
  patchActiveItem({
    width,
    height,
    x: clamped.x,
    y: clamped.y
  });
}

const imagePosX = computed({
  get: () => Math.round(Number(activeItem.value?.x ?? 0)),
  set: (val: number) => {
    const num = Number(val);
    if (!Number.isFinite(num)) return;
    updateImageBoxGeometry({ x: Math.round(num) });
  }
});

const imagePosY = computed({
  get: () => Math.round(Number(activeItem.value?.y ?? 0)),
  set: (val: number) => {
    const num = Number(val);
    if (!Number.isFinite(num)) return;
    updateImageBoxGeometry({ y: Math.round(num) });
  }
});

const imageWidth = computed({
  get: () => Math.round(Number(activeItem.value?.width ?? 540)),
  set: (val: number) => {
    const item = activeItem.value;
    const num = Number(val);
    if (!item || !Number.isFinite(num)) return;
    const nextW = clampImageWidth(num);
    const nextH = computeProportionalImageHeight(
      nextW,
      imageNaturalWidth.value,
      imageNaturalHeight.value,
      item.crop
    );
    updateImageBoxGeometry({ width: nextW, height: nextH });
  }
});

const imageHeight = computed({
  get: () => Math.round(Number(activeItem.value?.height ?? 540)),
  set: (val: number) => {
    const item = activeItem.value;
    const num = Number(val);
    if (!item || !Number.isFinite(num)) return;
    const aspect = imageEffectiveAspect.value;
    const nextW = clampImageWidth(Math.round(num * aspect));
    const nextH = computeProportionalImageHeight(
      nextW,
      imageNaturalWidth.value,
      imageNaturalHeight.value,
      item.crop
    );
    updateImageBoxGeometry({ width: nextW, height: nextH });
  }
});

const imageOpacity = computed({
  get: () => Number(activeItem.value?.opacity ?? 1),
  set: (val: number) => {
    const item = activeItem.value;
    const num = Number(val);
    if (!item || !Number.isFinite(num)) return;
    patchActiveItem({
      opacity: Math.max(0, Math.min(1, Math.round(num * 100) / 100))
    });
  }
});

const imageRotation = computed({
  get: () => normalizeImageRotation(Number(activeItem.value?.rotation ?? 0)),
  set: (val: number) => {
    const item = activeItem.value;
    const num = Number(val);
    if (!item || !Number.isFinite(num)) return;
    patchActiveItem({ rotation: normalizeImageRotation(num) });
  }
});

function resetImageLayerRotation() {
  const item = activeItem.value;
  if (!item) return;
  commitHistory();
  patchActiveItem({ rotation: 0 });
}

function centerImageLayer() {
  const item = activeItem.value;
  if (!item) return;
  commitHistory();
  const w = Number(item.width) || 540;
  const h = Number(item.height) || 540;
  const pos = computeCenterImageBox(w, h);
  patchActiveItem({ x: pos.x, y: pos.y });
}

function fitWidthImageLayer() {
  const item = activeItem.value;
  if (!item) return;
  commitHistory();
  const box = computeFitWidthImageBox(
    imageNaturalWidth.value,
    imageNaturalHeight.value,
    item.crop
  );
  patchActiveItem({
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height
  });
}

function fillCanvasImageLayer() {
  const item = activeItem.value;
  if (!item) return;
  commitHistory();
  const box = computeFillCanvasImageBox(
    imageNaturalWidth.value,
    imageNaturalHeight.value,
    item.crop
  );
  patchActiveItem({
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height
  });
}

function resetImageLayerCrop() {
  const item = activeItem.value;
  if (!item) return;
  commitHistory();
  const next = applyCropInPlace(item, null);
  patchActiveItem({
    x: next.x,
    y: next.y,
    width: next.width,
    height: next.height,
    crop: next.crop
  });
}

function openImagePreview(): void {
  const item = activeItem.value;
  if (!item || !item.src) return;
  emit('open-preview', item);
}

const isVideoItem = computed(() => {
  if (isVideoTrack(props.trackId)) return true;
  if (
    activeItem.value?.type === 'video' ||
    activeItem.value?.id === 'main-video'
  )
    return true;
  return isVideoTrack(activeTrack.value);
});

const displayStart = computed({
  get() {
    if (!activeItem.value) return 0;
    if (isAudioItem.value) {
      return activeItem.value.start ?? 0;
    }
    return toGlobalTimelineStart(
      activeItem.value.start ?? 0,
      coverOffsetSec.value > 0,
      coverOffsetSec.value
    );
  },
  set(val: number) {
    if (!activeItem.value) return;
    const numericVal = Number(val);
    if (Number.isNaN(numericVal)) return;
    const curDuration = Number(activeItem.value.duration ?? 0) || 0;
    const nextStart = isAudioItem.value
      ? Math.max(0, Math.round(numericVal * 1000) / 1000)
      : fromGlobalTimelineStart(
          numericVal,
          coverOffsetSec.value > 0,
          coverOffsetSec.value
        );
    if (wouldOverlapSibling(nextStart, curDuration)) return;
    patchActiveItem({ start: nextStart });
  }
});

const displayDuration = computed({
  get() {
    return activeItem.value?.duration ?? 0;
  },
  set(val: number) {
    if (!activeItem.value) return;
    const numericVal = Number(val);
    if (Number.isNaN(numericVal) || numericVal < 0.1) return;
    const nextDuration = Math.round(numericVal * 1000) / 1000;
    const curStart = Number(activeItem.value.start ?? 0) || 0;
    if (wouldOverlapSibling(curStart, nextDuration)) return;
    patchActiveItem({ duration: nextDuration });
  }
});

const displayEnd = computed(() => {
  const dur = Number(activeItem.value?.duration ?? 0) || 0;
  return Math.round((displayStart.value + dur) * 1000) / 1000;
});

const EMPTY_QUICK_END_TARGETS: QuickEndTargetsResult = {
  toNext: {
    enabled: false,
    targetDuration: null,
    displayTargetEnd: null,
    tooltip: 'No active timeline item'
  },
  toEnd: {
    enabled: false,
    targetDuration: null,
    displayTargetEnd: null,
    tooltip: 'No active timeline item'
  }
};

const resolvedVideoDuration = computed(() => {
  const raw = Number(state?.videoDuration?.value ?? 0);
  return Number.isFinite(raw) && raw > 0 ? raw : 0;
});

const resolvedTimelineDuration = computed(() =>
  resolveEffectiveTimelineDuration(
    state?.timelineDuration?.value,
    state?.timelineTracks?.value,
    coverOffsetSec.value,
    resolvedVideoDuration.value
  )
);

const hasRequestedAudioLibrary = ref(false);

watch(
  () => isAudioItem.value && Boolean(activeItem.value),
  activeAudio => {
    if (!activeAudio || hasRequestedAudioLibrary.value) return;
    const lib = state?.audioLibrary?.value;
    if (Array.isArray(lib) && lib.length > 0) {
      hasRequestedAudioLibrary.value = true;
      return;
    }
    if (typeof state?.fetchAudioLibrary === 'function') {
      hasRequestedAudioLibrary.value = true;
      void Promise.resolve(state.fetchAudioLibrary()).catch(() => {});
    }
  },
  { immediate: true }
);

const resolvedSourceDuration = computed<number | null>(() => {
  if (!activeItem.value) return null;
  if (isVideoItem.value) {
    return resolvedVideoDuration.value > 0 ? resolvedVideoDuration.value : null;
  }
  if (isAudioItem.value) {
    const lib = Array.isArray(state?.audioLibrary?.value)
      ? state.audioLibrary.value
      : [];
    return resolveAudioSourceDuration(activeItem.value, lib);
  }
  return null;
});

const quickEndTargets = computed<QuickEndTargetsResult>(() => {
  const item = activeItem.value;
  if (!item) return EMPTY_QUICK_END_TARGETS;
  return resolveTimelineItemQuickEndTargets({
    item,
    track: activeTrack.value ?? null,
    isAudio: isAudioItem.value,
    timelineDuration: resolvedTimelineDuration.value,
    coverOffsetSec: coverOffsetSec.value,
    sourceDuration: resolvedSourceDuration.value
  });
});

function applyQuickEndDuration(nextDuration: number) {
  const item = activeItem.value;
  if (!item || !Number.isFinite(nextDuration) || nextDuration < 0.1) return;
  const rounded = roundTimelineMs(nextDuration);
  const curStart = Number(item.start ?? 0) || 0;
  if (wouldOverlapSibling(curStart, rounded)) return;
  commitHistory();
  patchActiveItem({ duration: rounded });
}

const lastNonZeroVolumeByItemId = new Map<string, number>();

const isActiveTrackMuted = computed(() => Boolean(activeTrack.value?.muted));

const mediaVolumeInputId = computed(() =>
  isAudioItem.value ? 'audio-prop-volume' : 'video-prop-volume'
);

const mediaVolumeValue = computed(() =>
  clampMediaVolume(activeItem.value?.volume, 1)
);

const mediaVolumePercent = computed(() =>
  Math.round(mediaVolumeValue.value * 100)
);

const mediaVolumeAriaValueText = computed(() => {
  const pct = mediaVolumePercent.value;
  if (pct === 0) {
    return isActiveTrackMuted.value ? '0% (Muted, Track muted)' : '0% (Muted)';
  }
  return isActiveTrackMuted.value ? `${pct}% (Track muted)` : `${pct}%`;
});

const mediaVolumeSliderStyle = computed<Record<string, string>>(() => {
  const accentColor = isAudioItem.value ? '#34d399' : '#60a5fa';
  return {
    '--slider-fill-color': accentColor,
    '--slider-thumb-color': accentColor,
    '--slider-track-color': 'rgba(255, 255, 255, 0.38)',
    '--slider-progress': `${mediaVolumePercent.value}%`
  };
});

const mediaVolumeSliderPercent = computed({
  get: () => mediaVolumePercent.value,
  set: (val: number) => {
    const item = activeItem.value;
    const num = Number(val);
    if (!item || !Number.isFinite(num)) return;
    const clampedPct = Math.max(0, Math.min(100, Math.round(num)));
    const nextVolume = clampedPct / 100;
    if (nextVolume > 0 && item.id) {
      lastNonZeroVolumeByItemId.set(item.id, nextVolume);
    }
    patchActiveItem({ volume: nextVolume });
  }
});

function toggleMediaItemMute() {
  const item = activeItem.value;
  if (!item) return;
  commitHistory();
  const currentVol = mediaVolumeValue.value;
  if (currentVol > 0) {
    if (item.id) {
      lastNonZeroVolumeByItemId.set(item.id, currentVol);
    }
    patchActiveItem({ volume: 0 });
  } else {
    const remembered = item.id
      ? lastNonZeroVolumeByItemId.get(item.id)
      : undefined;
    const restored =
      remembered !== undefined && remembered > 0 ? remembered : 1;
    patchActiveItem({ volume: restored });
  }
}

const currentVideoLayout = computed(() => {
  if (props.videoLayout !== undefined) {
    return props.videoLayout;
  }
  return state?.videoLayout?.value ?? 'vertical';
});

const fontOptions = (clipperStateModule as any)?.FONT_OPTIONS ?? [
  'Inter',
  'Montserrat',
  'Roboto',
  'Open Sans',
  'Poppins',
  'Arial'
];

const activeTab = ref<'text' | 'style' | 'box' | 'layout'>('text');

const isTextTrackItem = computed(() => {
  if (isTextTrack(props.trackId)) return true;
  if (props.trackId && !isTextTrack(props.trackId)) return false;
  if (
    activeItem.value?.type === 'text' ||
    isTextTrack(activeItem.value?.trackId)
  )
    return true;
  return isTextTrack(activeTrack.value);
});

const hasStyleFooterActions = computed(
  () =>
    !isAudioItem.value &&
    !isImageItem.value &&
    activeItem.value?.content !== undefined
);

const deleteActionLabel = computed(() => {
  if (isAudioItem.value) return 'Delete Audio';
  if (isImageItem.value) return 'Delete Image';
  if (isVideoItem.value) return 'Delete Video Segment';
  if (isTextTrackItem.value || activeItem.value?.content !== undefined) {
    return 'Delete Text';
  }
  return 'Delete Item';
});

const activeSections = ref<Record<string, boolean>>({
  timing: true,
  typography: true,
  colors: true,
  shadows: true,
  box: true
});

function toggleSection(key: string) {
  activeSections.value[key] = !activeSections.value[key];
}

// --- Global Style Link/Decouple ---
const isLinkedToGlobal = computed(() => {
  const item = activeItem.value;
  if (!item || item.content === undefined) return false;
  return item.linkToGlobal !== false;
});

function commitHistory() {
  emit('commit-history');
  state?.commitToHistory?.();
}

function decoupleItem() {
  const item = activeItem.value;
  if (item && item.linkToGlobal !== false) {
    patchActiveItem({ linkToGlobal: false });
  }
}

function snapTopZone() {
  patchActiveItem({ y: 328 }, { decouple: true });
}

function snapBottomZone() {
  patchActiveItem({ y: 1592 }, { decouple: true });
}

function toggleStroke() {
  const item = activeItem.value;
  if (!item) return;
  patchActiveItem({ showStroke: !item.showStroke }, { decouple: true });
}

function toggleBackground() {
  const item = activeItem.value;
  if (!item) return;
  patchActiveItem({ showBackground: !item.showBackground }, { decouple: true });
}

function toggleShadow() {
  const item = activeItem.value;
  if (!item) return;
  if ((item.shadowBlur ?? 0) > 0) {
    patchActiveItem({ shadowBlur: 0 }, { decouple: true });
  } else {
    patchActiveItem(
      {
        shadowBlur: 10,
        ...(item.shadowColor ? {} : { shadowColor: '#000000' }),
        ...(item.shadowOpacity === undefined ? { shadowOpacity: 0.5 } : {}),
        ...(item.shadowOffsetX === undefined ? { shadowOffsetX: 5 } : {}),
        ...(item.shadowOffsetY === undefined ? { shadowOffsetY: 5 } : {})
      },
      { decouple: true }
    );
  }
}

function computeTransformedContent(
  content: string,
  mode: 'upper' | 'lower' | 'title'
): string {
  if (mode === 'upper') return content.toUpperCase();
  if (mode === 'lower') return content.toLowerCase();
  return content.toLowerCase().replace(/\b\w/g, (c: string) => c.toUpperCase());
}

function applyTextTransform(transform: string) {
  const item = activeItem.value;
  if (!item) return;
  commitHistory();
  const caseMode =
    transform === 'uppercase'
      ? 'upper'
      : transform === 'lowercase'
        ? 'lower'
        : transform === 'capitalize'
          ? 'title'
          : null;
  const nextContent =
    caseMode && typeof item.content === 'string'
      ? computeTransformedContent(item.content, caseMode)
      : undefined;
  patchActiveItem(
    {
      textTransform: transform,
      ...(nextContent !== undefined ? { content: nextContent } : {})
    },
    { decouple: true }
  );
}

function handleStyleInteraction(e: Event) {
  const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
  if (['input', 'select', 'textarea'].includes(tag)) {
    if (e.type === 'mousedown' || e.type === 'focusin') {
      commitHistory();
    }
    decoupleItem();
  }
}

function toggleGlobalLink() {
  const item = activeItem.value;
  if (!item) return;
  if (item.linkToGlobal !== false) {
    patchActiveItem({ linkToGlobal: false });
  } else {
    relinkToGlobal();
  }
}

function relinkToGlobal() {
  const item = activeItem.value;
  if (!item) return;
  emit('sync-global', item);
  state?.syncGlobalStylesToItem?.(item);
}

function transformCase(mode: 'upper' | 'lower' | 'title') {
  const item = activeItem.value;
  if (!item || typeof item.content !== 'string') return;
  commitHistory();
  patchActiveItem({
    content: computeTransformedContent(item.content, mode)
  });
}

function saveAsDefaultStyle() {
  const item = activeItem.value;
  if (!item) return;
  state?.saveTimelineTextStyleAsDefault?.(item);
}

function closePanel() {
  emit('close');
  if (props.modelValue === undefined && state?.selectedTimelineItem) {
    state.selectedTimelineItem.value = null;
  }
}

function deleteItem() {
  const item = activeItem.value;
  emit('delete', item);
  if (props.modelValue === undefined && state?.selectedTimelineItem) {
    state.selectedTimelineItem.value = null;
  }
}
</script>

<style scoped>
.media-volume-slider {
  --slider-track-size: 0.375rem;
  --slider-thumb-size: 0.875rem;
  --slider-track-radius: 999px;
  --slider-thumb-radius: 50%;
  --slider-track-color: rgba(255, 255, 255, 0.38);
  --slider-fill-color: #60a5fa;
  --slider-thumb-color: var(--slider-fill-color);
  --slider-direction: to right;
  appearance: none;
  -webkit-appearance: none;
  inline-size: 100%;
  block-size: 2rem;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}

.media-volume-slider:focus-visible {
  outline: 2px solid var(--slider-fill-color);
  outline-offset: 2px;
}

.media-volume-slider::-webkit-slider-runnable-track {
  block-size: var(--slider-track-size);
  border: 0;
  border-radius: var(--slider-track-radius);
  background: linear-gradient(
    var(--slider-direction),
    var(--slider-fill-color) var(--slider-progress, 100%),
    var(--slider-track-color) var(--slider-progress, 100%)
  );
}

.media-volume-slider::-webkit-slider-thumb {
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

.media-volume-slider::-moz-range-track {
  block-size: var(--slider-track-size);
  border: 0;
  border-radius: var(--slider-track-radius);
  background: var(--slider-track-color);
}

.media-volume-slider::-moz-range-progress {
  block-size: var(--slider-track-size);
  border-radius: var(--slider-track-radius);
  background: var(--slider-fill-color);
}

.media-volume-slider::-moz-range-thumb {
  inline-size: var(--slider-thumb-size);
  block-size: var(--slider-thumb-size);
  border: 0;
  border-radius: var(--slider-thumb-radius);
  background: var(--slider-thumb-color);
}
</style>
