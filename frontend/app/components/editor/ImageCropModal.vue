<template>
  <dialog
    ref="dialogRef"
    data-testid="image-crop-modal"
    aria-labelledby="image-crop-modal-title"
    closedby="any"
    class="yonru-modal-dialog w-[calc(100%-2rem)] max-w-2xl bg-surface-dark border border-surface-border text-slate-100 p-0 shadow-2xl m-auto flex-col overflow-hidden"
    @cancel="handleCancel"
    @close="handleNativeClose"
  >
    <div v-if="shouldRenderContent" class="flex flex-col">
      <!-- Header -->
      <div
        class="px-5 py-3.5 border-b border-white/10 flex items-center justify-between gap-3 bg-white/[0.02]"
      >
        <div class="flex items-center gap-2.5 min-w-0">
          <Icon
            name="ri:crop-line"
            class="text-cyan-400 text-lg shrink-0"
            aria-hidden="true"
          />
          <div class="min-w-0">
            <h3
              id="image-crop-modal-title"
              class="text-sm font-bold text-white tracking-tight"
            >
              Crop Image
            </h3>
            <p class="text-[11px] text-slate-400 truncate">
              {{ displayed.imageName }} ({{ safeNatW }} x {{ safeNatH }} px)
            </p>
          </div>
        </div>

        <button
          type="button"
          data-testid="image-crop-close-btn"
          aria-label="Close crop dialog"
          class="w-7 h-7 text-slate-300 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          @click="emit('close')"
        >
          <Icon name="ri:close-line" class="text-base" aria-hidden="true" />
        </button>
      </div>

      <!-- Preset & Output Dimension Bar -->
      <div
        class="px-5 py-2.5 border-b border-white/10 bg-[#121216] flex flex-wrap items-center justify-between gap-2"
      >
        <div class="flex items-center gap-1 flex-wrap">
          <button
            v-for="preset in CROP_PRESETS"
            :key="preset.id"
            type="button"
            :data-testid="`crop-preset-${preset.id}`"
            :aria-pressed="activePreset === preset.id"
            class="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
            :class="
              activePreset === preset.id
                ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-300'
                : 'bg-white/[0.04] border-white/10 text-slate-300 hover:text-white hover:bg-white/10'
            "
            @click="applyPreset(preset.id)"
          >
            {{ preset.label }}
          </button>
          <button
            type="button"
            data-testid="crop-reset-btn"
            class="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider border border-white/10 bg-white/[0.03] hover:bg-white/10 text-slate-300 hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ml-1"
            @click="resetCrop"
          >
            Reset Crop
          </button>
        </div>

        <span
          data-testid="crop-pixel-readout"
          class="text-xs font-mono font-medium tabular-nums text-slate-300 whitespace-nowrap shrink-0"
        >
          {{ cropPixelW }} x {{ cropPixelH }} px
        </span>
      </div>

      <!-- Crop Stage -->
      <div
        class="p-5 bg-[#09090b] flex items-center justify-center select-none overflow-hidden"
      >
        <div
          ref="stageRef"
          class="relative image-checkerboard border border-white/15 max-h-[360px] w-full overflow-hidden"
          :style="stageBoxStyle"
        >
          <img
            :src="displayed.imageSrc"
            :alt="displayed.imageName"
            :width="safeNatW"
            :height="safeNatH"
            draggable="false"
            class="w-full h-full object-fill block select-none pointer-events-none"
          />

          <!-- Dark Scrim Outside Crop Selection -->
          <div
            class="absolute left-0 right-0 top-0 bg-[#09090b]/75 pointer-events-none"
            :style="{ height: `${crop.y * 100}%` }"
          ></div>
          <div
            class="absolute left-0 right-0 bottom-0 bg-[#09090b]/75 pointer-events-none"
            :style="{ top: `${(crop.y + crop.height) * 100}%` }"
          ></div>
          <div
            class="absolute left-0 bg-[#09090b]/75 pointer-events-none"
            :style="{
              top: `${crop.y * 100}%`,
              height: `${crop.height * 100}%`,
              width: `${crop.x * 100}%`
            }"
          ></div>
          <div
            class="absolute right-0 bg-[#09090b]/75 pointer-events-none"
            :style="{
              top: `${crop.y * 100}%`,
              height: `${crop.height * 100}%`,
              left: `${(crop.x + crop.width) * 100}%`
            }"
          ></div>

          <!-- Active Crop Selection Box -->
          <div
            data-testid="crop-selection-box"
            tabindex="0"
            aria-label="Crop selection area. Use arrow keys to move, Shift plus arrow keys for larger steps."
            class="absolute border-2 border-cyan-400 cursor-move focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200"
            :style="selectionBoxStyle"
            @pointerdown="startMoveDrag"
            @keydown="handleCropKeydown"
          >
            <!-- Rule of Thirds Grid -->
            <div
              class="absolute top-0 bottom-0 left-1/3 w-px bg-white/25 pointer-events-none"
            ></div>
            <div
              class="absolute top-0 bottom-0 left-2/3 w-px bg-white/25 pointer-events-none"
            ></div>
            <div
              class="absolute left-0 right-0 top-1/3 h-px bg-white/25 pointer-events-none"
            ></div>
            <div
              class="absolute left-0 right-0 top-2/3 h-px bg-white/25 pointer-events-none"
            ></div>

            <!-- 8 Corner & Edge Handles -->
            <button
              v-for="handle in CROP_HANDLES"
              :key="handle.id"
              type="button"
              :aria-label="handle.ariaLabel"
              class="absolute w-3 h-3 bg-white border-2 border-cyan-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200"
              :class="handle.positionClass"
              @pointerdown.stop="startResizeDrag(handle.id, $event)"
            ></button>
          </div>
        </div>
      </div>

      <!-- Accessible Numeric Crop Inputs -->
      <div
        class="px-5 py-3 border-t border-white/10 bg-[#121216] grid grid-cols-4 gap-3"
      >
        <div>
          <label
            for="crop-input-x"
            class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
          >
            Left (%)
          </label>
          <input
            id="crop-input-x"
            v-model.number="cropXPercent"
            data-testid="crop-input-x"
            type="number"
            min="0"
            max="95"
            step="1"
            class="w-full bg-black/50 border border-white/15 px-2.5 py-1 text-xs font-mono tabular-nums text-white focus-visible:outline-none focus-visible:border-cyan-400"
          />
        </div>
        <div>
          <label
            for="crop-input-y"
            class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
          >
            Top (%)
          </label>
          <input
            id="crop-input-y"
            v-model.number="cropYPercent"
            data-testid="crop-input-y"
            type="number"
            min="0"
            max="95"
            step="1"
            class="w-full bg-black/50 border border-white/15 px-2.5 py-1 text-xs font-mono tabular-nums text-white focus-visible:outline-none focus-visible:border-cyan-400"
          />
        </div>
        <div>
          <label
            for="crop-input-w"
            class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
          >
            Width (%)
          </label>
          <input
            id="crop-input-w"
            v-model.number="cropWPercent"
            data-testid="crop-input-w"
            type="number"
            min="5"
            max="100"
            step="1"
            class="w-full bg-black/50 border border-white/15 px-2.5 py-1 text-xs font-mono tabular-nums text-white focus-visible:outline-none focus-visible:border-cyan-400"
          />
        </div>
        <div>
          <label
            for="crop-input-h"
            class="block text-[9px] font-bold uppercase tracking-wider text-slate-400 mb-1"
          >
            Height (%)
          </label>
          <input
            id="crop-input-h"
            v-model.number="cropHPercent"
            data-testid="crop-input-h"
            type="number"
            min="5"
            max="100"
            step="1"
            class="w-full bg-black/50 border border-white/15 px-2.5 py-1 text-xs font-mono tabular-nums text-white focus-visible:outline-none focus-visible:border-cyan-400"
          />
        </div>
      </div>

      <!-- Footer Actions -->
      <div
        class="px-5 py-3.5 border-t border-white/10 bg-white/[0.02] flex items-center justify-end gap-2.5"
      >
        <button
          type="button"
          autofocus
          data-testid="image-crop-cancel-btn"
          class="px-4 py-2 border border-white/15 bg-white/[0.05] hover:bg-white/[0.12] text-slate-200 hover:text-white text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          @click="emit('close')"
        >
          Cancel
        </button>
        <button
          type="button"
          data-testid="image-crop-apply-btn"
          class="px-4 py-2 bg-cyan-400 hover:bg-cyan-300 text-black text-xs font-extrabold uppercase tracking-wider transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200"
          @click="handleApply"
        >
          {{ displayed.mode === 'add' ? 'Add to Timeline' : 'Apply Crop' }}
        </button>
      </div>
    </div>
  </dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import type { ImageCropRect } from '../../types/clipper';
import {
  isCropModified,
  normalizeCropRect
} from '../../utils/imageLayerHelpers';
import {
  attachLightDismiss,
  closeModalDialog,
  openModalDialog,
  supportsTopLayerExit
} from '../../utils/topLayerDialog';

type CropPresetId = 'free' | '1-1' | '4-3' | '16-9' | '9-16';
type CropHandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const MIN_CROP_SIZE = 0.05;

const CROP_PRESETS: ReadonlyArray<{
  id: CropPresetId;
  label: string;
  ratio: number | null;
}> = [
  { id: 'free', label: 'Free', ratio: null },
  { id: '1-1', label: '1:1', ratio: 1 },
  { id: '4-3', label: '4:3', ratio: 4 / 3 },
  { id: '16-9', label: '16:9', ratio: 16 / 9 },
  { id: '9-16', label: '9:16', ratio: 9 / 16 }
];

const CROP_HANDLES: ReadonlyArray<{
  id: CropHandleId;
  ariaLabel: string;
  positionClass: string;
}> = [
  {
    id: 'nw',
    ariaLabel: 'Resize top left corner',
    positionClass: '-top-1.5 -left-1.5 cursor-nwse-resize'
  },
  {
    id: 'n',
    ariaLabel: 'Resize top edge',
    positionClass: '-top-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize'
  },
  {
    id: 'ne',
    ariaLabel: 'Resize top right corner',
    positionClass: '-top-1.5 -right-1.5 cursor-nesw-resize'
  },
  {
    id: 'e',
    ariaLabel: 'Resize right edge',
    positionClass: 'top-1/2 -translate-y-1/2 -right-1.5 cursor-ew-resize'
  },
  {
    id: 'se',
    ariaLabel: 'Resize bottom right corner',
    positionClass: '-bottom-1.5 -right-1.5 cursor-nwse-resize'
  },
  {
    id: 's',
    ariaLabel: 'Resize bottom edge',
    positionClass: '-bottom-1.5 left-1/2 -translate-x-1/2 cursor-ns-resize'
  },
  {
    id: 'sw',
    ariaLabel: 'Resize bottom left corner',
    positionClass: '-bottom-1.5 -left-1.5 cursor-nesw-resize'
  },
  {
    id: 'w',
    ariaLabel: 'Resize left edge',
    positionClass: 'top-1/2 -translate-y-1/2 -left-1.5 cursor-ew-resize'
  }
];

const props = withDefaults(
  defineProps<{
    open: boolean;
    mode: 'add' | 'edit';
    imageSrc: string;
    imageName: string;
    naturalWidth: number;
    naturalHeight: number;
    initialCrop?: ImageCropRect | null;
  }>(),
  {
    initialCrop: null
  }
);

const emit = defineEmits<{
  close: [];
  apply: [crop: ImageCropRect | null];
}>();

interface DisplayedCropData {
  mode: 'add' | 'edit';
  imageSrc: string;
  imageName: string;
  naturalWidth: number;
  naturalHeight: number;
}

function readDisplayedProps(): DisplayedCropData {
  return {
    mode: props.mode,
    imageSrc: props.imageSrc,
    imageName: props.imageName,
    naturalWidth: props.naturalWidth,
    naturalHeight: props.naturalHeight
  };
}

const dialogRef = ref<HTMLDialogElement | null>(null);
const stageRef = ref<HTMLElement | null>(null);
const shouldRenderContent = ref(props.open);
const displayed = ref<DisplayedCropData>(readDisplayedProps());
const activePreset = ref<CropPresetId>('free');
const crop = ref<ImageCropRect>(normalizeCropRect(props.initialCrop));
let cleanupLightDismiss: (() => void) | null = null;

watch(
  [
    () => props.open,
    () => props.mode,
    () => props.imageSrc,
    () => props.imageName,
    () => props.naturalWidth,
    () => props.naturalHeight
  ],
  ([isOpen]) => {
    if (isOpen) {
      displayed.value = readDisplayedProps();
    }
  },
  { immediate: true }
);

const safeNatW = computed(() =>
  Number.isFinite(displayed.value.naturalWidth) &&
  displayed.value.naturalWidth > 0
    ? Math.round(displayed.value.naturalWidth)
    : 540
);
const safeNatH = computed(() =>
  Number.isFinite(displayed.value.naturalHeight) &&
  displayed.value.naturalHeight > 0
    ? Math.round(displayed.value.naturalHeight)
    : 540
);

const stageBoxStyle = computed(() => {
  const aspect = safeNatW.value / safeNatH.value;
  return {
    aspectRatio: `${safeNatW.value} / ${safeNatH.value}`,
    maxWidth: `${Math.round(360 * aspect)}px`
  };
});

const selectionBoxStyle = computed(() => ({
  left: `${crop.value.x * 100}%`,
  top: `${crop.value.y * 100}%`,
  width: `${crop.value.width * 100}%`,
  height: `${crop.value.height * 100}%`
}));

const cropPixelW = computed(() =>
  Math.max(1, Math.round(crop.value.width * safeNatW.value))
);
const cropPixelH = computed(() =>
  Math.max(1, Math.round(crop.value.height * safeNatH.value))
);

const activeRatio = computed(
  () => CROP_PRESETS.find(p => p.id === activePreset.value)?.ratio ?? null
);

function round4(val: number): number {
  return Math.round(val * 10000) / 10000;
}

function clampRect(next: ImageCropRect): ImageCropRect {
  const width = Math.max(MIN_CROP_SIZE, Math.min(1, next.width));
  const height = Math.max(MIN_CROP_SIZE, Math.min(1, next.height));
  const x = Math.max(0, Math.min(1 - width, next.x));
  const y = Math.max(0, Math.min(1 - height, next.y));
  return {
    x: round4(x),
    y: round4(y),
    width: round4(width),
    height: round4(height)
  };
}

function applyPreset(presetId: CropPresetId): void {
  activePreset.value = presetId;
  const targetRatio = CROP_PRESETS.find(p => p.id === presetId)?.ratio ?? null;
  if (!targetRatio) {
    return;
  }
  const imgAspect = safeNatW.value / safeNatH.value;
  let width: number;
  let height: number;
  if (targetRatio >= imgAspect) {
    width = 1;
    height = imgAspect / targetRatio;
  } else {
    height = 1;
    width = targetRatio / imgAspect;
  }
  crop.value = clampRect({
    x: (1 - width) / 2,
    y: (1 - height) / 2,
    width,
    height
  });
}

function resetCrop(): void {
  activePreset.value = 'free';
  crop.value = { x: 0, y: 0, width: 1, height: 1 };
}

function syncFromProps(): void {
  activePreset.value = 'free';
  crop.value = props.initialCrop
    ? clampRect(normalizeCropRect(props.initialCrop))
    : { x: 0, y: 0, width: 1, height: 1 };
}

watch(
  [() => props.open, () => props.imageSrc, () => props.initialCrop],
  ([isOpen]) => {
    if (isOpen) {
      syncFromProps();
    }
  },
  { immediate: true }
);

watch(
  () => props.open,
  async isOpen => {
    if (isOpen) {
      shouldRenderContent.value = true;
      await nextTick();
      openModalDialog(dialogRef.value);
      return;
    }

    await closeModalDialog(dialogRef.value);
    if (!props.open) {
      shouldRenderContent.value = false;
    }
  },
  { immediate: true, flush: 'post' }
);

const cropXPercent = computed({
  get: () => Math.round(crop.value.x * 1000) / 10,
  set: (val: number) => {
    const num = Number(val);
    if (!Number.isFinite(num)) return;
    crop.value = clampRect({
      ...crop.value,
      x: Math.max(0, Math.min(1 - crop.value.width, num / 100))
    });
  }
});

const cropYPercent = computed({
  get: () => Math.round(crop.value.y * 1000) / 10,
  set: (val: number) => {
    const num = Number(val);
    if (!Number.isFinite(num)) return;
    crop.value = clampRect({
      ...crop.value,
      y: Math.max(0, Math.min(1 - crop.value.height, num / 100))
    });
  }
});

const cropWPercent = computed({
  get: () => Math.round(crop.value.width * 1000) / 10,
  set: (val: number) => {
    const num = Number(val);
    if (!Number.isFinite(num)) return;
    activePreset.value = 'free';
    const nextW = Math.max(MIN_CROP_SIZE, Math.min(1, num / 100));
    const nextX = Math.min(crop.value.x, 1 - nextW);
    crop.value = clampRect({
      ...crop.value,
      x: nextX,
      width: nextW
    });
  }
});

const cropHPercent = computed({
  get: () => Math.round(crop.value.height * 1000) / 10,
  set: (val: number) => {
    const num = Number(val);
    if (!Number.isFinite(num)) return;
    activePreset.value = 'free';
    const nextH = Math.max(MIN_CROP_SIZE, Math.min(1, num / 100));
    const nextY = Math.min(crop.value.y, 1 - nextH);
    crop.value = clampRect({
      ...crop.value,
      y: nextY,
      height: nextH
    });
  }
});

function handleCropKeydown(e: KeyboardEvent): void {
  const step = e.shiftKey ? 0.05 : 0.01;
  let dx = 0;
  let dy = 0;
  if (e.key === 'ArrowLeft') dx = -step;
  else if (e.key === 'ArrowRight') dx = step;
  else if (e.key === 'ArrowUp') dy = -step;
  else if (e.key === 'ArrowDown') dy = step;
  else return;

  e.preventDefault();
  crop.value = clampRect({
    ...crop.value,
    x: crop.value.x + dx,
    y: crop.value.y + dy
  });
}

let activeDrag: {
  kind: 'move' | CropHandleId;
  startX: number;
  startY: number;
  stageW: number;
  stageH: number;
  startCrop: ImageCropRect;
} | null = null;

function stopCropPointerDrag(): void {
  activeDrag = null;
  if (typeof window !== 'undefined') {
    window.removeEventListener('pointermove', onCropPointerMove);
    window.removeEventListener('pointerup', stopCropPointerDrag);
    window.removeEventListener('pointercancel', stopCropPointerDrag);
  }
}

function startMoveDrag(e: PointerEvent): void {
  beginDrag('move', e);
}

function startResizeDrag(handle: CropHandleId, e: PointerEvent): void {
  beginDrag(handle, e);
}

function beginDrag(kind: 'move' | CropHandleId, e: PointerEvent): void {
  if (!stageRef.value || typeof window === 'undefined') return;
  const rect = stageRef.value.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  stopCropPointerDrag();
  activeDrag = {
    kind,
    startX: e.clientX,
    startY: e.clientY,
    stageW: rect.width,
    stageH: rect.height,
    startCrop: { ...crop.value }
  };
  window.addEventListener('pointermove', onCropPointerMove);
  window.addEventListener('pointerup', stopCropPointerDrag);
  window.addEventListener('pointercancel', stopCropPointerDrag);
}

function onCropPointerMove(e: PointerEvent): void {
  if (!activeDrag) return;
  const dx = (e.clientX - activeDrag.startX) / activeDrag.stageW;
  const dy = (e.clientY - activeDrag.startY) / activeDrag.stageH;
  const s = activeDrag.startCrop;

  if (activeDrag.kind === 'move') {
    crop.value = clampRect({
      ...s,
      x: s.x + dx,
      y: s.y + dy
    });
    return;
  }

  let left = s.x;
  let top = s.y;
  let right = s.x + s.width;
  let bottom = s.y + s.height;

  if (activeDrag.kind.includes('w')) {
    left = Math.max(0, Math.min(right - MIN_CROP_SIZE, s.x + dx));
  }
  if (activeDrag.kind.includes('e')) {
    right = Math.min(1, Math.max(left + MIN_CROP_SIZE, s.x + s.width + dx));
  }
  if (activeDrag.kind.includes('n')) {
    top = Math.max(0, Math.min(bottom - MIN_CROP_SIZE, s.y + dy));
  }
  if (activeDrag.kind.includes('s')) {
    bottom = Math.min(1, Math.max(top + MIN_CROP_SIZE, s.y + s.height + dy));
  }

  let nextWidth = right - left;
  let nextHeight = bottom - top;

  const targetRatio = activeRatio.value;
  if (targetRatio !== null) {
    const normFactor = targetRatio / (safeNatW.value / safeNatH.value);
    const minHeightForRatio = Math.max(
      MIN_CROP_SIZE,
      MIN_CROP_SIZE / normFactor
    );
    const minWidthForRatio = minHeightForRatio * normFactor;
    const maxHeightForRatio = Math.min(1, 1 / normFactor);
    const maxWidthForRatio = maxHeightForRatio * normFactor;

    if (activeDrag.kind === 'n' || activeDrag.kind === 's') {
      nextHeight = Math.max(
        minHeightForRatio,
        Math.min(maxHeightForRatio, nextHeight)
      );
      if (activeDrag.kind === 'n') {
        top = bottom - nextHeight;
        if (top < 0) {
          top = 0;
          nextHeight = Math.max(minHeightForRatio, bottom);
        }
      } else if (top + nextHeight > 1) {
        nextHeight = Math.max(minHeightForRatio, 1 - top);
      }
      nextWidth = nextHeight * normFactor;
      const centerX = s.x + s.width / 2;
      left = Math.max(0, Math.min(1 - nextWidth, centerX - nextWidth / 2));
    } else {
      nextWidth = Math.max(
        minWidthForRatio,
        Math.min(maxWidthForRatio, nextWidth)
      );
      nextHeight = nextWidth / normFactor;
      if (activeDrag.kind.includes('n')) {
        top = bottom - nextHeight;
        if (top < 0) {
          top = 0;
          nextHeight = Math.max(minHeightForRatio, bottom);
          nextWidth = Math.min(maxWidthForRatio, nextHeight * normFactor);
          nextHeight = nextWidth / normFactor;
        }
      } else if (top + nextHeight > 1) {
        nextHeight = Math.max(minHeightForRatio, 1 - top);
        nextWidth = Math.min(maxWidthForRatio, nextHeight * normFactor);
        nextHeight = nextWidth / normFactor;
        top = Math.min(top, 1 - nextHeight);
      }
      if (activeDrag.kind.includes('w')) {
        left = Math.max(0, right - nextWidth);
      }
      left = Math.max(0, Math.min(1 - nextWidth, left));
    }
  }

  crop.value = clampRect({
    x: left,
    y: top,
    width: nextWidth,
    height: nextHeight
  });
}

function handleApply(): void {
  if (!isCropModified(crop.value)) {
    emit('apply', null);
    return;
  }
  emit('apply', clampRect(crop.value));
}

function handleCancel(event: Event): void {
  if (!supportsTopLayerExit()) {
    event.preventDefault();
  }
  emit('close');
}

function handleNativeClose(): void {
  if (props.open) {
    emit('close');
  }
}

onMounted(() => {
  const dialog = dialogRef.value;
  if (!dialog) return;
  cleanupLightDismiss = attachLightDismiss(dialog, () => emit('close'));
});

onUnmounted(() => {
  stopCropPointerDrag();
  cleanupLightDismiss?.();
  cleanupLightDismiss = null;
});
</script>
