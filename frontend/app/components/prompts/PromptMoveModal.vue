<template>
  <Transition name="modal-fade">
    <div
      v-if="show && prompt"
      class="fixed inset-0 z-[130] flex items-center justify-center p-4"
    >
      <div
        class="absolute inset-0 bg-black/80 cursor-pointer"
        @click="$emit('close')"
      ></div>

      <div
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        class="modal-dialog-card relative w-full max-w-md bg-surface-panel border border-surface-border p-6 sm:p-8 flex flex-col gap-4 z-[140]"
      >
        <div class="flex items-start justify-between gap-3">
          <div class="flex items-center gap-3">
            <div
              class="w-10 h-10 bg-surface-dark border border-surface-border text-accent-500 flex items-center justify-center shrink-0"
            >
              <Icon
                name="ri:folder-transfer-line"
                class="text-lg"
                aria-hidden="true"
              />
            </div>
            <div class="min-w-0">
              <h3 :id="titleId" class="text-base font-bold text-white">
                Move Prompt
              </h3>
              <p class="text-xs text-slate-400 truncate">
                {{ prompt.name }}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close modal"
            class="w-8 h-8 [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:min-w-[44px] bg-surface-dark hover:bg-surface-card border border-surface-border text-slate-400 hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500"
            @click="$emit('close')"
          >
            <Icon name="ri:close-line" class="text-base" aria-hidden="true" />
          </button>
        </div>

        <div class="flex flex-col gap-2">
          <label :for="selectId" class="text-xs font-semibold text-slate-300">
            Destination Folder
          </label>
          <div v-if="!isCreatingInlineFolder" class="relative">
            <select
              :id="selectId"
              v-model="targetFolderId"
              data-testid="move-prompt-folder-select"
              class="w-full appearance-none min-h-[42px] [@media(pointer:coarse)]:min-h-[44px] bg-surface-dark border border-surface-border hover:border-slate-500 text-white pl-3.5 pr-10 py-2.5 text-sm font-medium cursor-pointer transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
            >
              <option value="" class="bg-surface-dark text-slate-400">
                Select a folder...
              </option>
              <option
                v-for="folder in sortedFolders"
                :key="folder.id"
                :value="folder.id"
                :disabled="folder.id === prompt.folderId"
                class="bg-surface-dark text-slate-100"
              >
                {{
                  folder.id === prompt.folderId
                    ? `${folder.name} (Current)`
                    : folder.name
                }}
              </option>
            </select>
            <Icon
              name="ri:arrow-down-s-line"
              aria-hidden="true"
              class="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-300 text-base"
            />
          </div>

          <div v-if="isCreatingInlineFolder" class="flex flex-col gap-1.5">
            <div class="flex items-center gap-1.5">
              <input
                v-model="inlineFolderName"
                type="text"
                :maxlength="MAX_PROMPT_FOLDER_NAME_LENGTH"
                aria-label="New destination folder name"
                data-testid="move-prompt-inline-input"
                placeholder="New folder name"
                class="flex-1 min-w-0 min-h-[42px] bg-surface-dark border border-surface-border hover:border-slate-500 text-white px-3.5 py-2.5 text-sm font-medium placeholder-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
                @keydown.enter.prevent="submitInlineFolder"
              />
              <button
                type="button"
                :disabled="Boolean(inlineFolderError) || isCreatingFolder"
                class="min-h-[42px] px-3 py-2.5 [@media(pointer:coarse)]:min-h-[44px] bg-accent-500 hover:bg-accent-400 text-black font-bold text-xs cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500"
                @click="submitInlineFolder"
              >
                Create
              </button>
              <button
                type="button"
                class="min-h-[42px] px-3 py-2.5 [@media(pointer:coarse)]:min-h-[44px] bg-surface-dark border border-surface-border hover:border-slate-500 text-slate-300 hover:text-white text-xs cursor-pointer shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500"
                @click="cancelInlineFolder"
              >
                Cancel
              </button>
            </div>
            <p
              v-if="inlineFolderName.trim() && inlineFolderError"
              role="alert"
              class="text-[11px] text-red-300"
            >
              {{ inlineFolderError }}
            </p>
          </div>

          <button
            v-else
            type="button"
            class="self-start text-[11px] font-semibold text-accent-400 hover:text-accent-300 cursor-pointer flex items-center gap-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500"
            @click="isCreatingInlineFolder = true"
          >
            <Icon name="ri:add-line" class="text-xs" aria-hidden="true" />
            <span>New Folder</span>
          </button>
        </div>

        <div class="flex items-center gap-2.5 w-full pt-2">
          <button
            type="button"
            class="flex-1 py-2.5 px-4 [@media(pointer:coarse)]:min-h-[44px] bg-surface-dark border border-surface-border hover:bg-surface-card hover:border-slate-500 text-slate-200 hover:text-white text-xs font-semibold transition-colors cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
            @click="$emit('close')"
          >
            Cancel
          </button>
          <button
            type="button"
            :disabled="!canConfirm || isSubmitting"
            data-testid="move-prompt-confirm"
            class="flex-1 py-2.5 px-4 [@media(pointer:coarse)]:min-h-[44px] bg-accent-500 hover:bg-accent-400 text-black text-xs font-bold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
            @click="onConfirm"
          >
            {{ isSubmitting ? 'Moving...' : 'Move Prompt' }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { PromptFolder, PromptTemplate } from '../../types/clipper';
import {
  MAX_PROMPT_FOLDER_NAME_LENGTH,
  sortPromptFolders,
  validateFolderNameInput
} from '../../utils/promptPresets';

interface Props {
  show: boolean;
  prompt: PromptTemplate | null;
  folders: readonly PromptFolder[];
  onCreateFolder: (name: string) => Promise<PromptFolder | null>;
  isSubmitting?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  isSubmitting: false
});

const emit = defineEmits<{
  close: [];
  confirm: [targetFolderId: string];
}>();

const titleId = useId();
const selectId = useId();
const targetFolderId = ref('');
const isCreatingInlineFolder = ref(false);
const inlineFolderName = ref('');
const isCreatingFolder = ref(false);

const sortedFolders = computed(() => sortPromptFolders(props.folders));

const inlineFolderError = computed(() =>
  validateFolderNameInput(inlineFolderName.value, props.folders)
);

const canConfirm = computed(() => {
  if (!props.prompt || !targetFolderId.value) return false;
  if (targetFolderId.value === props.prompt.folderId) return false;
  return props.folders.some(f => f.id === targetFolderId.value);
});

watch(
  () => [props.show, props.prompt?.id] as const,
  ([isOpen]) => {
    if (isOpen) {
      const firstDifferent = sortedFolders.value.find(
        f => f.id !== props.prompt?.folderId
      );
      targetFolderId.value = firstDifferent?.id ?? '';
      isCreatingInlineFolder.value = !firstDifferent;
      inlineFolderName.value = '';
    }
  },
  { immediate: true }
);

function cancelInlineFolder() {
  isCreatingInlineFolder.value = false;
  inlineFolderName.value = '';
}

async function submitInlineFolder() {
  if (inlineFolderError.value || isCreatingFolder.value) return;
  isCreatingFolder.value = true;
  try {
    const created = await props.onCreateFolder(inlineFolderName.value.trim());
    if (created) {
      targetFolderId.value = created.id;
      isCreatingInlineFolder.value = false;
      inlineFolderName.value = '';
    }
  } finally {
    isCreatingFolder.value = false;
  }
}

function onConfirm() {
  if (!canConfirm.value || props.isSubmitting) return;
  emit('confirm', targetFolderId.value);
}
</script>
