<template>
  <Transition name="modal-fade">
    <div
      v-if="show"
      class="fixed inset-0 z-[130] flex items-center justify-center p-4"
    >
      <div
        class="absolute inset-0 bg-black/80 cursor-pointer"
        @click="$emit('close')"
      ></div>

      <form
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        class="modal-dialog-card relative w-full max-w-md bg-surface-panel border border-surface-border p-6 sm:p-8 flex flex-col gap-5 z-[140]"
        @submit.prevent="onSubmit"
      >
        <div class="flex items-start justify-between gap-3">
          <div class="flex items-center gap-3">
            <div
              class="w-10 h-10 bg-surface-dark border border-surface-border text-accent-500 flex items-center justify-center shrink-0"
            >
              <Icon
                :name="
                  mode === 'create' ? 'ri:folder-add-line' : 'ri:edit-line'
                "
                class="text-lg"
                aria-hidden="true"
              />
            </div>
            <div>
              <h3 :id="titleId" class="text-base font-bold text-white">
                {{ mode === 'create' ? 'New Folder' : 'Rename Folder' }}
              </h3>
              <p class="text-xs text-slate-400">
                {{
                  mode === 'create'
                    ? 'Group related custom prompt templates together.'
                    : 'Templates inside keep their link automatically.'
                }}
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

        <div class="flex flex-col gap-1.5">
          <div class="flex items-baseline justify-between gap-2">
            <label :for="inputId" class="text-xs font-semibold text-slate-300">
              Folder Name
            </label>
            <span
              class="text-[11px] font-mono tabular-nums"
              :class="
                trimmedLength >= MAX_PROMPT_FOLDER_NAME_LENGTH
                  ? 'text-amber-300'
                  : 'text-slate-400'
              "
            >
              {{ trimmedLength }} / {{ MAX_PROMPT_FOLDER_NAME_LENGTH }}
            </span>
          </div>
          <input
            :id="inputId"
            ref="inputRef"
            v-model="draftName"
            type="text"
            :maxlength="MAX_PROMPT_FOLDER_NAME_LENGTH"
            data-testid="folder-name-input"
            placeholder="e.g. Podcast"
            :aria-invalid="Boolean(showValidationError)"
            :aria-describedby="showValidationError ? errorId : undefined"
            class="w-full bg-surface-dark border border-surface-border hover:border-slate-600 text-white px-3 py-2.5 text-xs font-medium placeholder-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2 transition-colors"
            @blur="touched = true"
          />
          <p
            v-if="showValidationError"
            :id="errorId"
            role="alert"
            class="text-xs text-red-300"
          >
            {{ validationError }}
          </p>
        </div>

        <div class="flex items-center gap-2.5 w-full">
          <button
            type="button"
            class="flex-1 py-2.5 px-4 [@media(pointer:coarse)]:min-h-[44px] bg-surface-dark border border-surface-border hover:bg-surface-card hover:border-slate-500 text-slate-200 hover:text-white text-xs font-semibold transition-colors cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
            @click="$emit('close')"
          >
            Cancel
          </button>
          <button
            type="submit"
            :disabled="Boolean(validationError) || isSubmitting"
            data-testid="folder-modal-submit"
            class="flex-1 py-2.5 px-4 [@media(pointer:coarse)]:min-h-[44px] bg-accent-500 hover:bg-accent-400 text-black text-xs font-bold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
          >
            {{
              isSubmitting
                ? 'Saving...'
                : mode === 'create'
                  ? 'Create Folder'
                  : 'Save Name'
            }}
          </button>
        </div>
      </form>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue';
import type { PromptFolder } from '../../types/clipper';
import {
  MAX_PROMPT_FOLDER_NAME_LENGTH,
  validateFolderNameInput
} from '../../utils/promptPresets';

interface Props {
  show: boolean;
  mode: 'create' | 'rename';
  initialName?: string;
  existingFolders: readonly PromptFolder[];
  excludeFolderId?: string | null;
  isSubmitting?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  initialName: '',
  excludeFolderId: null,
  isSubmitting: false
});

const emit = defineEmits<{
  close: [];
  submit: [name: string];
}>();

const titleId = useId();
const inputId = useId();
const errorId = useId();
const inputRef = ref<HTMLInputElement | null>(null);
const draftName = ref('');
const touched = ref(false);

const trimmedLength = computed(() => draftName.value.trim().length);
const validationError = computed(() =>
  validateFolderNameInput(
    draftName.value,
    props.existingFolders,
    props.excludeFolderId
  )
);
const showValidationError = computed(
  () =>
    Boolean(validationError.value) &&
    (touched.value || draftName.value.trim().length > 0)
);

watch(
  () => props.show,
  async isOpen => {
    if (isOpen) {
      draftName.value = props.initialName || '';
      touched.value = false;
      await nextTick();
      inputRef.value?.focus();
      inputRef.value?.select();
    }
  },
  { immediate: true }
);

function onSubmit() {
  touched.value = true;
  if (validationError.value || props.isSubmitting) return;
  emit('submit', draftName.value.trim());
}
</script>
