<template>
  <dialog
    ref="dialogRef"
    data-testid="image-preview-modal"
    :aria-labelledby="titleId"
    closedby="any"
    class="yonru-modal-dialog w-auto max-w-[90vw] max-h-[90vh] bg-surface-dark border border-surface-border text-slate-100 p-0 shadow-2xl m-auto flex-col overflow-hidden"
    @cancel="handleCancel"
    @close="handleNativeClose"
  >
    <div v-if="shouldRenderContent" class="flex flex-col">
      <!-- Header -->
      <div
        class="px-4 sm:px-5 py-3 border-b border-white/10 bg-white/[0.02] flex flex-wrap items-center justify-between gap-2.5"
      >
        <div class="flex items-center gap-2 min-w-0 flex-1">
          <Icon
            name="ri:image-line"
            class="text-cyan-400 text-base shrink-0"
            aria-hidden="true"
          />
          <h1
            :id="titleId"
            class="text-sm font-bold text-white tracking-tight truncate"
          >
            {{ displayTitle }}
          </h1>
        </div>

        <div class="flex items-center gap-2.5 sm:gap-3 shrink-0">
          <div
            v-if="hasCustomCrop"
            role="group"
            aria-label="Image view mode"
            data-testid="image-preview-view-toggle"
            class="inline-flex border border-white/15 bg-black/40 p-0.5"
          >
            <button
              v-for="option in VIEW_MODE_OPTIONS"
              :key="option.id"
              type="button"
              :data-testid="`image-preview-mode-${option.id}`"
              :aria-pressed="viewMode === option.id"
              class="min-h-[44px] sm:min-h-[28px] px-2.5 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              :class="
                viewMode === option.id
                  ? 'bg-cyan-500/20 border border-cyan-400/60 text-cyan-300'
                  : 'border border-transparent text-slate-300 hover:text-white hover:bg-white/10'
              "
              @click="viewMode = option.id"
            >
              {{ option.label }}
            </button>
          </div>

          <span
            data-testid="image-preview-dimensions"
            class="text-xs font-mono font-medium tabular-nums text-slate-300 whitespace-nowrap shrink-0"
          >
            {{ activePixelW }} x {{ activePixelH }} px
          </span>

          <button
            type="button"
            autofocus
            data-testid="image-preview-close-btn"
            aria-label="Close image preview"
            class="min-w-[44px] min-h-[44px] sm:min-w-[32px] sm:min-h-[32px] text-slate-300 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
            @click="emit('close')"
          >
            <Icon name="ri:close-line" class="text-base" aria-hidden="true" />
          </button>
        </div>
      </div>

      <!-- Stage -->
      <div
        class="p-4 sm:p-5 bg-[#09090b] flex items-center justify-center overflow-hidden min-h-[180px] min-w-[min(320px,calc(90vw-2px))]"
      >
        <div
          v-if="!hasImageSrc"
          data-testid="image-preview-empty"
          class="flex flex-col items-center justify-center gap-2 py-8 px-6 text-center text-slate-300"
        >
          <Icon
            name="ri:image-line"
            class="text-2xl text-slate-400"
            aria-hidden="true"
          />
          <p class="text-xs font-medium">No image source available.</p>
        </div>

        <div
          v-else-if="hasLoadError"
          role="alert"
          data-testid="image-preview-error"
          class="flex flex-col items-center justify-center gap-3 py-8 px-6 text-center max-w-xs"
        >
          <Icon
            name="ri:error-warning-line"
            class="text-2xl text-rose-400"
            aria-hidden="true"
          />
          <div class="space-y-1">
            <p class="text-xs font-semibold text-white">
              Unable to load this image.
            </p>
            <p class="text-xs text-slate-300">
              Check that the asset is still available in the Image Library.
            </p>
          </div>
          <button
            type="button"
            data-testid="image-preview-retry-btn"
            class="min-h-[44px] sm:min-h-[32px] px-3 border border-white/15 bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
            @click="retryLoad"
          >
            Retry
          </button>
        </div>

        <div
          v-else
          data-testid="image-preview-frame"
          class="relative box-content image-checkerboard border border-white/15 overflow-hidden shrink-0"
          :style="frameStyle"
        >
          <div
            v-if="isImageLoading"
            data-testid="image-preview-loading"
            class="absolute inset-0 flex items-center justify-center bg-black/25 pointer-events-none z-10"
          >
            <Icon
              name="ri:loader-4-line"
              class="text-lg text-slate-300 motion-safe:animate-spin"
              aria-hidden="true"
            />
          </div>
          <img
            :key="`${displayed.imageSrc}-${reloadNonce}`"
            ref="imgRef"
            data-testid="image-preview-img"
            :src="displayed.imageSrc"
            :alt="displayTitle"
            :width="safeNatW"
            :height="safeNatH"
            draggable="false"
            :class="
              isShowingCropped
                ? 'absolute max-w-none block select-none opacity-100'
                : 'w-full h-full block object-fill select-none opacity-100'
            "
            :style="isShowingCropped ? croppedImageStyles : undefined"
            @load="handleImageLoad"
            @error="handleImageError"
          />
        </div>
      </div>
    </div>
  </dialog>
</template>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  useId,
  watch
} from 'vue';
import { computeCroppedImageStyles } from '@yonru/remotion/TimelineFramingIndex';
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

type PreviewViewMode = 'cropped' | 'original';

const VIEW_MODE_OPTIONS: ReadonlyArray<{
  id: PreviewViewMode;
  label: string;
}> = [
  { id: 'cropped', label: 'Cropped' },
  { id: 'original', label: 'Original' }
];

const DEFAULT_IMAGE_DIMENSION = 540;

function resolvePositiveDimension(value: number): number {
  return Number.isFinite(value) && value > 0
    ? Math.round(value)
    : DEFAULT_IMAGE_DIMENSION;
}

const props = withDefaults(
  defineProps<{
    open: boolean;
    imageSrc: string;
    imageName: string;
    naturalWidth: number;
    naturalHeight: number;
    crop?: ImageCropRect | null;
  }>(),
  {
    crop: null
  }
);

const emit = defineEmits<{
  close: [];
}>();

interface DisplayedPreviewData {
  imageSrc: string;
  imageName: string;
  naturalWidth: number;
  naturalHeight: number;
  crop: ImageCropRect | null;
}

function readDisplayedProps(): DisplayedPreviewData {
  return {
    imageSrc: props.imageSrc,
    imageName: props.imageName,
    naturalWidth: props.naturalWidth,
    naturalHeight: props.naturalHeight,
    crop: props.crop ? { ...props.crop } : null
  };
}

const titleId = useId();
const dialogRef = ref<HTMLDialogElement | null>(null);
const imgRef = ref<HTMLImageElement | null>(null);
const shouldRenderContent = ref(props.open);
const displayed = ref<DisplayedPreviewData>(readDisplayedProps());
const viewMode = ref<PreviewViewMode>('cropped');
const isImageLoading = ref(false);
const hasLoadError = ref(false);
const reloadNonce = ref(0);
let cleanupLightDismiss: (() => void) | null = null;

watch(
  [
    () => props.open,
    () => props.imageSrc,
    () => props.imageName,
    () => props.naturalWidth,
    () => props.naturalHeight,
    () => props.crop
  ],
  ([isOpen]) => {
    if (isOpen) {
      displayed.value = readDisplayedProps();
    }
  },
  { immediate: true }
);

const hasImageSrc = computed(() => displayed.value.imageSrc.trim().length > 0);
const displayTitle = computed(
  () => displayed.value.imageName?.trim() || 'Image Preview'
);

const safeNatW = computed(() =>
  resolvePositiveDimension(displayed.value.naturalWidth)
);
const safeNatH = computed(() =>
  resolvePositiveDimension(displayed.value.naturalHeight)
);

const hasCustomCrop = computed(() => isCropModified(displayed.value.crop));
const normCrop = computed(() => normalizeCropRect(displayed.value.crop));
const isShowingCropped = computed(
  () => hasCustomCrop.value && viewMode.value === 'cropped'
);

const activePixelW = computed(() =>
  isShowingCropped.value
    ? Math.max(1, Math.round(safeNatW.value * normCrop.value.width))
    : safeNatW.value
);

const activePixelH = computed(() =>
  isShowingCropped.value
    ? Math.max(1, Math.round(safeNatH.value * normCrop.value.height))
    : safeNatH.value
);

const croppedImageStyles = computed(() =>
  computeCroppedImageStyles(displayed.value.crop)
);

const viewportW = ref(typeof window !== 'undefined' ? window.innerWidth : 1280);
const viewportH = ref(typeof window !== 'undefined' ? window.innerHeight : 800);

function syncViewportSize(): void {
  if (typeof window === 'undefined') return;
  viewportW.value = window.innerWidth;
  viewportH.value = window.innerHeight;
}

const frameStyle = computed(() => {
  const w = activePixelW.value;
  const h = activePixelH.value;
  const maxStageW = Math.max(160, Math.floor(viewportW.value * 0.9 - 50));
  const maxStageH = Math.max(120, Math.floor(viewportH.value * 0.9 - 142));
  const scale = Math.min(1, maxStageW / w, maxStageH / h);
  const displayW = Math.max(1, Math.round(w * scale));
  const displayH = Math.max(1, Math.round(h * scale));
  return {
    width: `${displayW}px`,
    height: `${displayH}px`,
    aspectRatio: `${w} / ${h}`
  };
});

function beginImageLoad(): void {
  hasLoadError.value = false;
  isImageLoading.value = hasImageSrc.value;
}

function syncImageState(): void {
  beginImageLoad();
  reloadNonce.value = 0;
}

function clearCachedImageLoading(): void {
  if (imgRef.value?.complete && imgRef.value.naturalWidth > 0) {
    isImageLoading.value = false;
  }
}

function handleImageLoad(): void {
  isImageLoading.value = false;
  hasLoadError.value = false;
}

function handleImageError(): void {
  isImageLoading.value = false;
  hasLoadError.value = true;
}

function retryLoad(): void {
  beginImageLoad();
  reloadNonce.value += 1;
}

watch(
  [() => props.open, () => props.imageSrc, () => props.crop],
  ([isOpen]) => {
    if (isOpen) {
      viewMode.value = 'cropped';
    }
  },
  { immediate: true }
);

watch(
  [() => props.open, () => props.imageSrc],
  async ([isOpen], prevValues) => {
    const prevOpen = prevValues?.[0];
    const prevSrc = prevValues?.[1];
    if (isOpen && (!prevOpen || props.imageSrc !== prevSrc)) {
      syncViewportSize();
      syncImageState();
      await nextTick();
      clearCachedImageLoading();
    }
  },
  { immediate: true, flush: 'post' }
);

watch(
  () => props.open,
  async isOpen => {
    if (isOpen) {
      shouldRenderContent.value = true;
      await nextTick();
      openModalDialog(dialogRef.value);
      clearCachedImageLoading();
      return;
    }

    await closeModalDialog(dialogRef.value);
    if (!props.open) {
      shouldRenderContent.value = false;
    }
  },
  { immediate: true, flush: 'post' }
);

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
  syncViewportSize();
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', syncViewportSize);
  }
  const dialog = dialogRef.value;
  if (!dialog) return;
  cleanupLightDismiss = attachLightDismiss(dialog, () => {
    if (props.open) {
      emit('close');
    }
  });
});

onUnmounted(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', syncViewportSize);
  }
  cleanupLightDismiss?.();
  cleanupLightDismiss = null;
});
</script>
