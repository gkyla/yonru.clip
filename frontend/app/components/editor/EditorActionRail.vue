<template>
  <!-- Editor Workspace Action Rail (Positioned directly beside VideoPreview at top right) -->
  <div
    v-if="state?.activeHook?.value || state?.videoUrl?.value"
    class="flex flex-col items-center gap-3 relative"
  >
    <!-- Subtitles Button -->
    <div class="relative z-20">
      <button
        type="button"
        aria-label="Subtitles"
        class="cursor-pointer w-9 h-9 flex items-center justify-center border transition-colors motion-reduce:transition-none shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
        style="border-radius: 10px"
        :class="
          isPanelOpen && editorTab === 'edit'
            ? 'bg-white/15 text-white border-white/40 shadow-[0_0_14px_rgba(255,255,255,0.2)]'
            : 'bg-[#0e0e12]/90 border-white/10 text-slate-300 hover:text-white hover:border-white/30 hover:bg-[#14141a]'
        "
        @click="$emit('toggleTab', 'edit')"
        @mouseenter="showTooltip('edit', $event)"
        @mouseleave="hideTooltip"
      >
        <Icon
          :name="
            isPanelOpen && editorTab === 'edit'
              ? 'ri:closed-captioning-fill'
              : 'ri:closed-captioning-line'
          "
          aria-hidden="true"
          class="text-lg transition-colors duration-200"
          :class="
            state?.subtitlesEnabled?.value === false ? 'text-amber-400/80' : ''
          "
        />
      </button>
    </div>

    <!-- Cover Slide Button -->
    <div class="relative z-20">
      <button
        type="button"
        aria-label="Cover Slide"
        class="cursor-pointer w-9 h-9 flex items-center justify-center border transition-colors motion-reduce:transition-none shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
        style="border-radius: 10px"
        :class="
          isPanelOpen && editorTab === 'thumbnail'
            ? 'bg-white/15 text-white border-white/40 shadow-[0_0_14px_rgba(255,255,255,0.2)]'
            : 'bg-[#0e0e12]/90 border-white/10 text-slate-300 hover:text-white hover:border-white/30 hover:bg-[#14141a]'
        "
        @click="$emit('toggleTab', 'thumbnail')"
        @mouseenter="showTooltip('thumbnail', $event)"
        @mouseleave="hideTooltip"
      >
        <Icon
          name="ri:image-line"
          aria-hidden="true"
          class="text-lg transition-colors duration-200"
        />
      </button>
    </div>

    <!-- Raw Quote Button -->
    <div class="relative z-20">
      <button
        type="button"
        aria-label="Raw Quote"
        class="cursor-pointer w-9 h-9 flex items-center justify-center border transition-colors motion-reduce:transition-none shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
        style="border-radius: 10px"
        :class="
          isPanelOpen && editorTab === 'quote'
            ? 'bg-white/15 text-white border-white/40 shadow-[0_0_14px_rgba(255,255,255,0.2)]'
            : 'bg-[#0e0e12]/90 border-white/10 text-slate-300 hover:text-white hover:border-white/30 hover:bg-[#14141a]'
        "
        @click="$emit('toggleTab', 'quote')"
        @mouseenter="showTooltip('quote', $event)"
        @mouseleave="hideTooltip"
      >
        <Icon
          name="ri:double-quotes-l"
          aria-hidden="true"
          class="text-lg transition-colors duration-200"
        />
      </button>
    </div>

    <!-- Preview Guide Tools Divider -->
    <div
      role="separator"
      aria-orientation="horizontal"
      class="w-5 h-px bg-white/15"
    ></div>

    <!-- Canvas Snapping Guides Magnet Toggle Button -->
    <div class="relative z-20">
      <button
        type="button"
        data-testid="snapping-toggle-btn"
        aria-label="Canvas Snapping Guides"
        :aria-pressed="snapping.isSnappingEnabled.value"
        class="cursor-pointer w-9 h-9 flex items-center justify-center border transition-colors motion-reduce:transition-none shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
        style="border-radius: 10px"
        :class="
          snapping.isSnappingEnabled.value
            ? 'bg-cyan-500/20 text-cyan-400 border-cyan-500/40 shadow-[0_0_14px_rgba(6,182,212,0.25)]'
            : 'bg-[#0e0e12]/90 border-white/10 text-slate-500 hover:text-slate-300 hover:border-white/20 hover:bg-[#14141a]'
        "
        @click="snapping.toggleSnapping()"
        @mouseenter="showTooltip('snapping', $event)"
        @mouseleave="hideTooltip"
      >
        <svg
          aria-hidden="true"
          class="w-4 h-4 transition-transform motion-reduce:transition-none duration-200"
          :class="snapping.isSnappingEnabled.value ? 'scale-110' : 'opacity-60'"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path
            d="M4 10V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v5a3 3 0 0 0 6 0V5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v5a8 8 0 0 1-16 0Z"
          />
          <line x1="4" y1="8" x2="9" y2="8" />
          <line x1="15" y1="8" x2="20" y2="8" />
        </svg>
      </button>
    </div>

    <!-- Platform Safe Zone Overlay Button -->
    <div class="relative z-20">
      <button
        ref="safeZoneBtnRef"
        type="button"
        data-testid="safe-zone-toggle-btn"
        aria-label="Platform Safe Zone Overlay"
        aria-haspopup="dialog"
        :aria-expanded="isSafeZoneOpen"
        class="cursor-pointer w-9 h-9 flex items-center justify-center border transition-colors motion-reduce:transition-none shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
        style="border-radius: 10px"
        :class="
          isSafeZoneActive
            ? 'bg-accent-500/20 text-accent-400 border-accent-500/50 shadow-[0_0_14px_rgba(255,215,0,0.2)]'
            : isSafeZoneOpen
              ? 'bg-white/15 text-white border-white/40 shadow-[0_0_14px_rgba(255,255,255,0.16)]'
              : 'bg-[#0e0e12]/90 border-white/10 text-slate-400 hover:text-white hover:border-white/30 hover:bg-[#14141a]'
        "
        @click="toggleSafeZonePopover"
        @mouseenter="showTooltip('safeZone', $event)"
        @mouseleave="hideTooltip"
      >
        <Icon
          name="ri:layout-grid-line"
          aria-hidden="true"
          class="text-lg transition-colors duration-200"
        />
      </button>
    </div>

    <!-- Teleported Floating Safe Zone Popover -->
    <Teleport to="body">
      <Transition
        enter-active-class="transition duration-150 ease-out motion-reduce:transition-none"
        enter-from-class="opacity-0 scale-95"
        enter-to-class="opacity-100 scale-100"
        leave-active-class="transition duration-100 ease-in motion-reduce:transition-none"
        leave-from-class="opacity-100 scale-100"
        leave-to-class="opacity-0 scale-95"
      >
        <div
          v-if="isSafeZoneOpen && state?.renderStatus?.value !== 'rendering'"
          ref="safeZonePopoverRef"
          data-testid="safe-zone-popover"
          role="dialog"
          aria-label="Platform Safe Zone Overlay"
          class="fixed z-[9998] w-[228px] max-w-[calc(100vw-24px)] rounded-xl bg-[#0e0e12]/95 border border-surface-border shadow-[0_14px_32px_rgba(0,0,0,0.8)] p-3 space-y-3 text-slate-200"
          :style="{
            top: `${popoverCoords.top}px`,
            left: `${popoverCoords.left}px`
          }"
          @pointerdown.stop
          @mousedown.stop
          @touchstart.stop
          @wheel.stop
        >
          <div class="flex items-center justify-between gap-2">
            <span
              class="text-[10px] uppercase tracking-widest font-bold text-slate-300"
            >
              Safe Zone Overlay
            </span>
            <button
              type="button"
              aria-label="Close safe zone controls"
              class="cursor-pointer w-6 h-6 flex items-center justify-center rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              @click="closeSafeZonePopover(true)"
            >
              <Icon name="ri:close-line" aria-hidden="true" class="text-sm" />
            </button>
          </div>

          <!-- Platform Selector -->
          <div
            role="group"
            aria-label="Safe zone platform"
            class="grid grid-cols-4 gap-1"
          >
            <button
              v-for="platform in SAFE_ZONE_PLATFORMS"
              :key="platform.id"
              type="button"
              :data-testid="`safe-zone-option-${platform.id}`"
              :aria-pressed="activeSafeZoneValue === platform.id"
              class="cursor-pointer rounded-lg py-1.5 px-1 border text-center text-[9px] font-bold tracking-wide transition-colors motion-reduce:transition-none flex flex-col items-center justify-center gap-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
              :class="
                activeSafeZoneValue === platform.id
                  ? 'border-accent-500 text-accent-400 bg-accent-500/10'
                  : 'bg-surface-dark/60 border-surface-border text-slate-300 hover:border-white/30 hover:text-white'
              "
              @click="setSafeZonePlatform(platform.id)"
            >
              <Icon :name="platform.icon" aria-hidden="true" class="text-sm" />
              <span>{{ platform.label }}</span>
            </button>
          </div>

          <!-- Opacity & Color Controls (visible when a platform is active) -->
          <div
            v-if="isSafeZoneActive"
            class="space-y-2.5 pt-2 border-t border-surface-border/70"
          >
            <div class="space-y-1">
              <div class="flex items-center justify-between gap-2">
                <label
                  for="rail-safe-zone-opacity"
                  class="text-[10px] font-bold uppercase tracking-wider text-slate-300"
                >
                  Overlay Opacity
                </label>
                <span
                  data-testid="safe-zone-opacity-readout"
                  class="font-mono-numbers text-[10px] font-bold text-accent-400 bg-accent-500/10 px-1.5 py-0.5 rounded"
                >
                  {{ safeZoneOpacityValue }}%
                </span>
              </div>
              <input
                id="rail-safe-zone-opacity"
                data-testid="safe-zone-opacity-slider"
                type="range"
                min="10"
                max="100"
                step="5"
                :value="safeZoneOpacityValue"
                :aria-valuetext="`Overlay opacity ${safeZoneOpacityValue} percent`"
                class="w-full h-1.5 bg-surface-border rounded-lg appearance-none cursor-pointer accent-accent-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                @input="onSafeZoneOpacityInput"
              />
            </div>

            <div class="space-y-1.5">
              <div class="flex items-center justify-between">
                <span
                  class="text-[10px] font-bold uppercase tracking-wider text-slate-300"
                >
                  Overlay Color
                </span>
                <span
                  aria-hidden="true"
                  class="w-3.5 h-3.5 rounded border border-white/25"
                  :style="{ background: safeZoneColorValue }"
                ></span>
              </div>
              <div class="flex items-center gap-1.5 flex-wrap">
                <button
                  v-for="(color, index) in SAFE_ZONE_COLORS"
                  :key="color"
                  type="button"
                  :data-testid="`safe-zone-color-${index}`"
                  :aria-label="`Set overlay color to ${color}`"
                  :aria-pressed="safeZoneColorValue === color"
                  class="cursor-pointer w-6 h-6 rounded-md border-2 transition-transform motion-reduce:transition-none hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                  :class="
                    safeZoneColorValue === color
                      ? 'border-accent-500 scale-105'
                      : 'border-white/20'
                  "
                  :style="{ background: color }"
                  @click="setSafeZoneColor(color)"
                ></button>
                <input
                  data-testid="safe-zone-color-picker"
                  type="color"
                  aria-label="Custom overlay color"
                  :value="safeZoneColorValue"
                  class="w-6 h-6 rounded-md border border-white/20 cursor-pointer bg-transparent p-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
                  @input="onSafeZoneColorInput"
                />
              </div>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- Teleported Floating Tooltip -->
    <Teleport to="body">
      <Transition
        enter-active-class="transition duration-150 ease-out motion-reduce:transition-none"
        enter-from-class="opacity-0 scale-95"
        enter-to-class="opacity-100 scale-100"
        leave-active-class="transition duration-100 ease-in motion-reduce:transition-none"
        leave-from-class="opacity-100 scale-100"
        leave-to-class="opacity-0 scale-95"
      >
        <div
          v-if="
            hoveredTab &&
            !(hoveredTab === 'safeZone' && isSafeZoneOpen) &&
            (state?.activeHook?.value || state?.videoUrl?.value) &&
            state?.renderStatus?.value !== 'rendering'
          "
          class="fixed -translate-y-1/2 whitespace-nowrap bg-black/95 text-white text-[10px] font-bold px-2.5 py-1 border border-white/15 shadow-[0_4px_20px_rgba(0,0,0,0.8)] pointer-events-none rounded-lg z-[9999]"
          :style="{
            top: `${tooltipCoords.top}px`,
            left: `${tooltipCoords.left}px`
          }"
        >
          {{ tooltipText }}
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useClipperState } from '../../composables/useClipperState';
import { useSnappingGuides } from '../../composables/useSnappingGuides';
import type { SafeZonePlatform } from '../../types/clipper';

type RailTooltipTab = 'edit' | 'quote' | 'thumbnail' | 'snapping' | 'safeZone';

const SAFE_ZONE_PLATFORMS: ReadonlyArray<{
  id: SafeZonePlatform;
  label: string;
  icon: string;
}> = [
  { id: 'none', label: 'None', icon: 'ri:eye-off-line' },
  { id: 'tiktok', label: 'TikTok', icon: 'ri:tiktok-fill' },
  { id: 'reels', label: 'Reels', icon: 'ri:instagram-line' },
  { id: 'shorts', label: 'Shorts', icon: 'ri:youtube-fill' }
];

const SAFE_ZONE_COLORS: ReadonlyArray<string> = [
  '#000000',
  '#ef4444',
  '#3b82f6',
  '#10b981',
  '#f59e0b'
];

const POPOVER_WIDTH = 228;
const POPOVER_GAP = 10;
const VIEWPORT_MARGIN = 12;

defineProps<{
  isPanelOpen: boolean;
  editorTab: 'edit' | 'quote' | 'thumbnail';
}>();

defineEmits<{
  (e: 'toggleTab', tab: 'edit' | 'quote' | 'thumbnail'): void;
}>();

const state = useClipperState();
const snapping = useSnappingGuides();

const hoveredTab = ref<RailTooltipTab | null>(null);
const tooltipCoords = ref({ top: 0, left: 0 });
const isSafeZoneOpen = ref(false);
const safeZoneBtnRef = ref<HTMLButtonElement | null>(null);
const safeZonePopoverRef = ref<HTMLElement | null>(null);
const popoverCoords = ref({ top: 0, left: 0 });

const activeSafeZoneValue = computed<string>(
  () => state?.activeSafeZone?.value || 'none'
);
const isSafeZoneActive = computed<boolean>(
  () => activeSafeZoneValue.value !== 'none'
);
const safeZoneOpacityValue = computed<number>(
  () => state?.safeZoneOpacity?.value ?? 100
);
const safeZoneColorValue = computed<string>(
  () => state?.safeZoneColor?.value ?? '#000000'
);

const tooltipText = computed<string>(() => {
  switch (hoveredTab.value) {
    case 'edit':
      return state?.subtitlesEnabled?.value === false
        ? 'Subtitles (OFF)'
        : 'Subtitles';
    case 'thumbnail':
      return 'Cover Slide';
    case 'quote':
      return 'Raw Quote';
    case 'snapping':
      return snapping.isSnappingEnabled.value
        ? 'Snapping Guides (ON - Hold Alt to bypass)'
        : 'Snapping Guides (OFF)';
    case 'safeZone': {
      const platform = SAFE_ZONE_PLATFORMS.find(
        p => p.id === activeSafeZoneValue.value
      );
      if (!platform || platform.id === 'none') {
        return 'Safe Zone Overlay (OFF)';
      }
      return `Safe Zone Overlay (${platform.label})`;
    }
    default:
      return '';
  }
});

function positionSafeZonePopover() {
  const btn = safeZoneBtnRef.value;
  if (!btn || typeof window === 'undefined') return;
  const rect = btn.getBoundingClientRect();
  const fitsRight =
    rect.right + POPOVER_GAP + POPOVER_WIDTH <=
    window.innerWidth - VIEWPORT_MARGIN;
  const left = fitsRight
    ? rect.right + POPOVER_GAP
    : Math.max(VIEWPORT_MARGIN, rect.left - POPOVER_GAP - POPOVER_WIDTH);
  const estimatedHeight = isSafeZoneActive.value ? 236 : 120;
  const maxTop = Math.max(
    VIEWPORT_MARGIN,
    window.innerHeight - estimatedHeight - VIEWPORT_MARGIN
  );
  const top = Math.max(VIEWPORT_MARGIN, Math.min(rect.top, maxTop));
  popoverCoords.value = { top: Math.round(top), left: Math.round(left) };
}

function toggleSafeZonePopover() {
  if (isSafeZoneOpen.value) {
    closeSafeZonePopover(false);
    return;
  }
  hideTooltip();
  positionSafeZonePopover();
  isSafeZoneOpen.value = true;
  void nextTick(() => {
    const activeBtn =
      safeZonePopoverRef.value?.querySelector<HTMLButtonElement>(
        '[aria-pressed="true"], button'
      );
    activeBtn?.focus();
  });
}

function closeSafeZonePopover(restoreFocus: boolean) {
  if (!isSafeZoneOpen.value) return;
  isSafeZoneOpen.value = false;
  if (restoreFocus) {
    safeZoneBtnRef.value?.focus();
  }
}

function setSafeZonePlatform(platform: SafeZonePlatform) {
  if (state?.activeSafeZone) {
    state.activeSafeZone.value = platform;
  }
}

function onSafeZoneOpacityInput(event: Event) {
  if (!(event.target instanceof HTMLInputElement)) return;
  const value = Number(event.target.value);
  if (Number.isFinite(value) && state?.safeZoneOpacity) {
    state.safeZoneOpacity.value = value;
  }
}

function setSafeZoneColor(color: string) {
  if (state?.safeZoneColor) {
    state.safeZoneColor.value = color;
  }
}

function onSafeZoneColorInput(event: Event) {
  if (!(event.target instanceof HTMLInputElement)) return;
  if (state?.safeZoneColor) {
    state.safeZoneColor.value = event.target.value;
  }
}

function showTooltip(tab: RailTooltipTab, event: MouseEvent) {
  const target = event.currentTarget as HTMLElement;
  if (!target) return;
  const rect = target.getBoundingClientRect();
  tooltipCoords.value = {
    top: rect.top + rect.height / 2,
    left: rect.right + 10
  };
  hoveredTab.value = tab;
}

function hideTooltip() {
  hoveredTab.value = null;
}

function onDocumentPointerDown(event: PointerEvent) {
  if (!isSafeZoneOpen.value) return;
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (safeZonePopoverRef.value?.contains(target)) return;
  if (safeZoneBtnRef.value?.contains(target)) return;
  closeSafeZonePopover(false);
}

function onDocumentKeydown(event: KeyboardEvent) {
  if (!isSafeZoneOpen.value) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    closeSafeZonePopover(true);
  }
}

function onWindowResize() {
  if (isSafeZoneOpen.value) {
    positionSafeZonePopover();
  }
}

watch(
  () => state?.renderStatus?.value,
  status => {
    if (status === 'rendering') {
      closeSafeZonePopover(false);
    }
  }
);

watch(isSafeZoneActive, () => {
  if (isSafeZoneOpen.value) {
    positionSafeZonePopover();
  }
});

onMounted(() => {
  if (typeof document !== 'undefined') {
    document.addEventListener('pointerdown', onDocumentPointerDown);
    document.addEventListener('keydown', onDocumentKeydown);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', onWindowResize);
  }
});

onUnmounted(() => {
  if (typeof document !== 'undefined') {
    document.removeEventListener('pointerdown', onDocumentPointerDown);
    document.removeEventListener('keydown', onDocumentKeydown);
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', onWindowResize);
  }
});
</script>
