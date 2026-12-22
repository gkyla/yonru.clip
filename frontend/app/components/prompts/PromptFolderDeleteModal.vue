<template>
  <Transition name="modal-fade">
    <div
      v-if="show && folder"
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
        <div
          class="w-11 h-11 bg-surface-dark border border-surface-border text-red-400 flex items-center justify-center"
        >
          <Icon
            name="ri:delete-bin-2-line"
            class="text-xl"
            aria-hidden="true"
          />
        </div>

        <div>
          <h3 :id="titleId" class="text-lg font-bold text-white mb-1">
            Delete "{{ folder.name }}"?
          </h3>
          <p v-if="promptCount === 0" class="text-xs text-slate-400">
            This folder is empty and will be removed right away.
          </p>
          <p v-else class="text-xs text-slate-300 leading-relaxed">
            This folder holds
            <strong class="text-white">{{ promptCount }}</strong>
            {{ promptCount === 1 ? 'prompt' : 'prompts' }}. Choose what should
            happen to {{ promptCount === 1 ? 'it' : 'them' }} before deleting.
          </p>
        </div>

        <fieldset v-if="promptCount > 0" class="flex flex-col gap-3">
          <legend class="sr-only">Action for prompts inside folder</legend>

          <!-- Option 1: Move prompts to another folder -->
          <label
            class="flex flex-col gap-2 p-3 border transition-colors cursor-pointer"
            :class="
              strategy === 'move'
                ? 'bg-surface-dark border-accent-500/60'
                : 'bg-surface-dark/50 border-surface-border hover:border-slate-600'
            "
          >
            <div class="flex items-start gap-2.5">
              <input
                v-model="strategy"
                type="radio"
                name="folderDeleteStrategy"
                value="move"
                class="mt-0.5 accent-accent-500 cursor-pointer"
              />
              <div class="flex flex-col">
                <span class="text-xs font-semibold text-white">
                  Move prompts to another folder, then delete
                </span>
                <span class="text-[11px] text-slate-400">
                  Keep all {{ promptCount }}
                  {{ promptCount === 1 ? 'template' : 'templates' }} safe in a
                  different folder.
                </span>
              </div>
            </div>

            <div
              v-if="strategy === 'move'"
              class="pl-6 flex flex-col gap-2"
              @click.stop
            >
              <div
                v-if="!isCreatingInlineFolder && otherFolders.length > 0"
                class="relative"
              >
                <select
                  v-model="targetFolderId"
                  aria-label="Destination folder"
                  data-testid="folder-delete-target-select"
                  class="w-full appearance-none min-h-[42px] [@media(pointer:coarse)]:min-h-[44px] bg-surface-panel border border-surface-border hover:border-slate-500 text-white pl-3.5 pr-10 py-2.5 text-sm font-medium cursor-pointer transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
                >
                  <option value="" class="bg-surface-panel text-slate-400">
                    Select a destination folder...
                  </option>
                  <option
                    v-for="item in otherFolders"
                    :key="item.id"
                    :value="item.id"
                    class="bg-surface-panel text-slate-100"
                  >
                    {{ item.name }}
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
                    data-testid="folder-delete-inline-input"
                    placeholder="New folder name"
                    class="flex-1 min-w-0 min-h-[42px] bg-surface-panel border border-surface-border hover:border-slate-500 text-white px-3.5 py-2.5 text-sm font-medium placeholder-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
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
                    v-if="otherFolders.length > 0"
                    type="button"
                    class="min-h-[42px] px-3 py-2.5 [@media(pointer:coarse)]:min-h-[44px] bg-surface-panel border border-surface-border hover:border-slate-500 text-slate-300 hover:text-white text-xs cursor-pointer shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500"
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
          </label>

          <!-- Option 2: Delete folder and all prompts inside it -->
          <label
            class="flex items-start gap-2.5 p-3 border transition-colors cursor-pointer"
            :class="
              strategy === 'delete_all'
                ? 'bg-red-500/10 border-red-500/50'
                : 'bg-surface-dark/50 border-surface-border hover:border-slate-600'
            "
          >
            <input
              v-model="strategy"
              type="radio"
              name="folderDeleteStrategy"
              value="delete_all"
              class="mt-0.5 accent-red-500 cursor-pointer"
            />
            <div class="flex flex-col">
              <span class="text-xs font-semibold text-red-200">
                Delete folder and all {{ promptCount }}
                {{ promptCount === 1 ? 'prompt' : 'prompts' }}
              </span>
              <span class="text-[11px] text-slate-300">
                This permanently removes every template in this folder.
              </span>
            </div>
          </label>
        </fieldset>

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
            data-testid="folder-delete-confirm"
            class="flex-1 py-2.5 px-4 [@media(pointer:coarse)]:min-h-[44px] bg-red-500/15 border border-red-500/40 hover:bg-red-500/25 text-red-200 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
            @click="onConfirm"
          >
            {{
              isSubmitting
                ? 'Deleting...'
                : promptCount === 0
                  ? 'Delete Folder'
                  : strategy === 'move'
                    ? 'Move & Delete'
                    : 'Delete All'
            }}
          </button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { PromptFolder } from '../../types/clipper';
import {
  MAX_PROMPT_FOLDER_NAME_LENGTH,
  sortPromptFolders,
  validateFolderNameInput
} from '../../utils/promptPresets';

interface Props {
  show: boolean;
  folder: PromptFolder | null;
  promptCount: number;
  allFolders: readonly PromptFolder[];
  onCreateFolder: (name: string) => Promise<PromptFolder | null>;
  isSubmitting?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  isSubmitting: false
});

const emit = defineEmits<{
  close: [];
  confirm: [payload: { moveToFolderId?: string; deletePrompts?: boolean }];
}>();

const titleId = useId();
const strategy = ref<'move' | 'delete_all'>('move');
const targetFolderId = ref('');
const isCreatingInlineFolder = ref(false);
const inlineFolderName = ref('');
const isCreatingFolder = ref(false);

const otherFolders = computed(() =>
  sortPromptFolders(props.allFolders.filter(f => f.id !== props.folder?.id))
);

const inlineFolderError = computed(() =>
  validateFolderNameInput(inlineFolderName.value, props.allFolders)
);

const canConfirm = computed(() => {
  if (props.promptCount === 0) return true;
  if (strategy.value === 'delete_all') return true;
  return Boolean(
    targetFolderId.value &&
    otherFolders.value.some(f => f.id === targetFolderId.value)
  );
});

watch(
  () => [props.show, props.folder?.id] as const,
  ([isOpen]) => {
    if (isOpen) {
      strategy.value = 'move';
      targetFolderId.value = otherFolders.value[0]?.id ?? '';
      isCreatingInlineFolder.value = otherFolders.value.length === 0;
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
  if (props.promptCount === 0) {
    emit('confirm', {});
    return;
  }
  if (strategy.value === 'move') {
    emit('confirm', { moveToFolderId: targetFolderId.value });
  } else {
    emit('confirm', { deletePrompts: true });
  }
}
</script>
