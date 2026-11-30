<template>
  <Teleport to="body">
    <div
      v-if="modelValue"
      class="fixed inset-0 z-[65]"
      @mousedown.self="emit('close')"
    >
      <div
        data-testid="image-library-popover"
        class="image-library-popover fixed w-[380px] h-[480px] max-h-[calc(100vh-260px)] min-h-[360px] bg-[#111113]/95 backdrop-blur-xl border border-b-0 border-white/10 flex flex-col overflow-hidden select-none z-[66] mb-0.5"
        :style="popoverPositionStyle"
        @mousedown.stop
      >
        <!-- Header -->
        <div
          class="px-3.5 py-2.5 border-b border-white/10 flex items-center justify-between bg-white/[0.02]"
        >
          <div class="flex items-center gap-1.5 min-w-0">
            <div class="w-6 h-6 flex items-center justify-center shrink-0">
              <Icon
                name="ri:image-line"
                class="text-cyan-400 text-xs"
                aria-hidden="true"
              />
            </div>
            <div class="flex items-center gap-1.5 min-w-0">
              <span class="text-[11px] font-extrabold text-white tracking-wide">
                Image Library
              </span>
              <span
                class="text-[9px] font-mono font-bold px-1.5 py-0.5 bg-white/5 text-slate-300 border border-white/10 tabular-nums"
              >
                {{ items.length }}
              </span>
            </div>
          </div>

          <div class="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="image-library-upload-btn"
              class="px-2.5 py-1.5 bg-surface-card hover:bg-surface-border text-slate-200 hover:text-white border border-surface-border text-[9px] font-bold tracking-wider transition-colors flex items-center gap-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              @click="emit('trigger-upload')"
            >
              <span aria-hidden="true">+</span>
              <span>Add Image</span>
            </button>
            <button
              type="button"
              data-testid="image-library-close-btn"
              aria-label="Close image library"
              title="Close (Esc)"
              class="w-6 h-6 hover:bg-white/10 text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              @click="emit('close')"
            >
              <Icon name="ri:close-line" class="text-sm" aria-hidden="true" />
            </button>
          </div>
        </div>

        <!-- Duplicate Confirmation Dialog (Inline Overlay) -->
        <div
          v-if="duplicatePrompt"
          data-testid="image-duplicate-confirm-dialog"
          class="p-4 bg-[#16161a] border-b border-amber-500/25 flex flex-col gap-3"
        >
          <div class="flex items-start gap-2.5">
            <div
              class="w-7 h-7 bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0 mt-0.5"
            >
              <Icon
                name="ri:alert-line"
                class="text-amber-400 text-sm"
                aria-hidden="true"
              />
            </div>
            <div class="flex-1 min-w-0">
              <p class="text-[11px] font-bold text-white leading-snug">
                Image "{{ duplicatePrompt.existingItem.name }}" already exists
                in the Image Library
              </p>
              <p class="text-[10px] text-slate-300 mt-1 leading-relaxed">
                Replace the saved file in the library with the new version, or
                insert the existing image?
              </p>
            </div>
          </div>

          <div class="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              data-testid="image-duplicate-cancel-btn"
              class="px-2.5 py-1.5 border border-white/15 text-slate-300 hover:text-white hover:bg-white/5 text-[10px] font-bold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              @click="emit('cancel-duplicate')"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="image-duplicate-use-existing-btn"
              class="px-2.5 py-1.5 bg-white/5 hover:bg-white/10 border border-white/15 text-slate-100 text-[10px] font-bold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              @click="emit('confirm-use-existing')"
            >
              Use Existing
            </button>
            <button
              type="button"
              data-testid="image-duplicate-replace-btn"
              class="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-black text-[10px] font-extrabold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              @click="emit('confirm-replace')"
            >
              Replace
            </button>
          </div>
        </div>

        <!-- Search Input -->
        <div
          v-if="items.length > 0 && !duplicatePrompt"
          class="px-3 py-2 border-b border-white/10 bg-black/20"
        >
          <div class="relative flex items-center">
            <Icon
              name="ri:search-line"
              class="text-slate-400 text-xs absolute left-2.5 pointer-events-none"
              aria-hidden="true"
            />
            <input
              v-model="searchQuery"
              data-testid="image-library-search"
              type="text"
              aria-label="Search image library"
              placeholder="Search image library..."
              class="w-full pl-7 pr-7 py-1.5 bg-white/[0.04] border border-white/10 focus:border-cyan-400/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-cyan-400 text-[11px] text-slate-100 placeholder-slate-400"
            />
            <button
              v-if="searchQuery"
              type="button"
              aria-label="Clear search"
              class="absolute right-2 text-slate-300 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 cursor-pointer"
              @click="searchQuery = ''"
            >
              <Icon
                name="ri:close-circle-fill"
                class="text-xs"
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        <!-- Library Body -->
        <div
          v-if="!duplicatePrompt"
          class="flex-1 overflow-y-auto p-2.5 custom-scrollbar min-h-[160px] flex flex-col"
        >
          <!-- Loading State -->
          <div
            v-if="loading"
            class="flex-1 flex flex-col items-center justify-center gap-2 text-slate-300 py-8"
          >
            <Icon
              name="ri:loader-4-line"
              class="text-lg text-cyan-400 animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
            <span class="text-[11px] font-medium"
              >Loading image library...</span
            >
          </div>

          <!-- Error State -->
          <div
            v-else-if="error && items.length === 0"
            class="flex-1 flex flex-col items-center justify-center text-center gap-2.5 py-6 px-4"
          >
            <div
              class="w-10 h-10 bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-rose-400"
            >
              <Icon
                name="ri:error-warning-line"
                class="text-lg"
                aria-hidden="true"
              />
            </div>
            <p class="text-[11px] font-bold text-rose-300">
              {{ error }}
            </p>
            <button
              type="button"
              data-testid="image-library-retry-btn"
              class="mt-1 px-3 py-1.5 bg-surface-card hover:bg-surface-border text-slate-200 hover:text-white border border-surface-border text-[10px] font-bold tracking-wider transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              @click="emit('retry')"
            >
              Retry
            </button>
          </div>

          <!-- Empty State -->
          <div
            v-else-if="items.length === 0"
            class="flex-1 flex flex-col items-center justify-center text-center gap-2.5 py-6 px-4"
          >
            <div
              class="w-10 h-10 bg-cyan-500/10 border border-cyan-400/25 flex items-center justify-center text-cyan-400"
            >
              <Icon
                name="ri:image-add-line"
                class="text-lg"
                aria-hidden="true"
              />
            </div>
            <p class="text-[11px] font-bold text-slate-200">
              Image Library is empty
            </p>
            <p class="text-[10px] text-slate-400 max-w-[240px] leading-relaxed">
              Upload static PNG, JPG, or WebP files to reuse them across your
              clips.
            </p>
            <button
              type="button"
              data-testid="image-library-empty-upload-btn"
              class="mt-1 px-3.5 py-1.5 bg-surface-card hover:bg-surface-border text-slate-200 hover:text-white border border-surface-border text-[9.5px] font-bold tracking-wider transition-colors flex items-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              @click="emit('trigger-upload')"
            >
              <span aria-hidden="true">+</span>
              <span>Add First Image</span>
            </button>
          </div>

          <!-- No Search Match State -->
          <div
            v-else-if="filteredItems.length === 0"
            class="flex-1 flex flex-col items-center justify-center text-center gap-2 py-8 px-4"
          >
            <p class="text-[11px] text-slate-300">
              No image matching "{{ searchQuery }}"
            </p>
            <button
              type="button"
              data-testid="image-library-clear-search-btn"
              class="px-2.5 py-1 border border-white/15 bg-white/5 hover:bg-white/10 text-[10px] font-bold text-slate-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              @click="searchQuery = ''"
            >
              Clear search
            </button>
          </div>

          <!-- 2-Column Image Thumbnail Grid -->
          <div
            v-else
            data-testid="image-library-grid"
            class="grid grid-cols-2 gap-2"
          >
            <div
              v-for="item in filteredItems"
              :key="item.id"
              data-testid="image-library-item"
              class="group bg-white/[0.03] hover:bg-white/[0.06] border border-white/10 hover:border-cyan-400/50 transition-colors flex flex-col overflow-hidden"
            >
              <button
                type="button"
                data-testid="image-library-insert-btn"
                class="w-full text-left flex flex-col cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cyan-400"
                title="Insert image at playhead"
                @click="emit('insert', item)"
              >
                <div
                  class="aspect-[4/3] w-full image-checkerboard flex items-center justify-center overflow-hidden p-1.5 border-b border-white/10"
                >
                  <img
                    :src="item.src"
                    :alt="item.name"
                    :width="item.width || 160"
                    :height="item.height || 120"
                    loading="lazy"
                    decoding="async"
                    class="w-full h-full object-contain pointer-events-none"
                  />
                </div>
                <div class="px-2 pt-1.5 pb-1 min-w-0">
                  <p
                    class="text-[10.5px] font-bold text-slate-200 group-hover:text-white truncate"
                  >
                    {{ item.name }}
                  </p>
                  <div class="flex items-center justify-between gap-1 mt-0.5">
                    <span
                      class="text-[9px] font-mono tabular-nums text-cyan-300"
                    >
                      {{ item.width }} x {{ item.height }}
                    </span>
                    <span
                      v-if="item.size"
                      class="text-[9px] font-mono tabular-nums text-slate-400"
                    >
                      {{ formatFileSize(item.size) }}
                    </span>
                  </div>
                </div>
              </button>

              <div
                class="px-2 pb-1.5 pt-1 flex items-center justify-between gap-1 border-t border-white/5 bg-black/20"
              >
                <button
                  type="button"
                  data-testid="image-library-crop-add-btn"
                  class="px-2 py-1 bg-cyan-500/15 hover:bg-cyan-400 hover:text-black border border-cyan-400/30 text-cyan-300 text-[9px] font-bold uppercase tracking-wider transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                  @click.stop="emit('crop-and-add', item)"
                >
                  Crop &amp; Add
                </button>
                <button
                  type="button"
                  data-testid="image-library-delete-btn"
                  :aria-label="'Remove ' + item.name"
                  title="Remove from Image Library"
                  class="w-6 h-6 text-slate-300 hover:text-rose-400 hover:bg-rose-500/15 flex items-center justify-center opacity-70 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                  @click.stop="emit('delete', item.id)"
                >
                  <Icon
                    name="ri:delete-bin-6-line"
                    class="text-xs"
                    aria-hidden="true"
                  />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import type {
  AnchorRect,
  DuplicateImagePrompt,
  ImageLibraryItem
} from '../../types/clipper';

const props = defineProps<{
  modelValue: boolean;
  items: ImageLibraryItem[];
  loading?: boolean;
  error?: string | null;
  anchorRect?: AnchorRect | null;
  duplicatePrompt?: DuplicateImagePrompt | null;
}>();

const emit = defineEmits<{
  'update:modelValue': [val: boolean];
  close: [];
  insert: [item: ImageLibraryItem];
  'crop-and-add': [item: ImageLibraryItem];
  delete: [id: string];
  'trigger-upload': [];
  retry: [];
  'confirm-replace': [];
  'confirm-use-existing': [];
  'cancel-duplicate': [];
}>();

const searchQuery = ref('');
let isEscapeAttached = false;

const filteredItems = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return props.items;
  return props.items.filter(item => item.name.toLowerCase().includes(q));
});

const popoverPositionStyle = computed(() => {
  const rect = props.anchorRect;
  if (!rect || typeof window === 'undefined') {
    return {
      bottom: '264px',
      left: '148px'
    };
  }
  const viewportHeight = window.innerHeight || 800;
  const viewportWidth = window.innerWidth || 1280;
  const bottomOffset = Math.max(16, viewportHeight - rect.top + 8);
  const clampedLeft = Math.min(
    Math.max(12, rect.left),
    Math.max(12, viewportWidth - 396)
  );
  return {
    bottom: `${bottomOffset}px`,
    left: `${clampedLeft}px`
  };
});

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function handleEscapeKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || !props.modelValue) return;
  if (props.duplicatePrompt) {
    emit('cancel-duplicate');
    return;
  }
  emit('close');
}

function attachEscapeListener(): void {
  if (typeof window === 'undefined' || isEscapeAttached) return;
  window.addEventListener('keydown', handleEscapeKey);
  isEscapeAttached = true;
}

function detachEscapeListener(): void {
  if (typeof window === 'undefined' || !isEscapeAttached) return;
  window.removeEventListener('keydown', handleEscapeKey);
  isEscapeAttached = false;
}

watch(
  () => props.modelValue,
  isOpen => {
    if (isOpen) {
      attachEscapeListener();
    } else {
      detachEscapeListener();
      searchQuery.value = '';
    }
  },
  { immediate: true }
);

onUnmounted(() => {
  detachEscapeListener();
});
</script>

<style scoped>
.image-library-popover {
  border-bottom: none !important;
  box-shadow:
    0 -20px 25px -5px rgba(0, 0, 0, 0.8),
    -16px -8px 20px -6px rgba(0, 0, 0, 0.7),
    16px -8px 20px -6px rgba(0, 0, 0, 0.7);
}

@supports (position-area: block-start) {
  .image-library-popover {
    position-try-fallbacks:
      flip-block,
      flip-inline,
      flip-block flip-inline;
  }
}
</style>
