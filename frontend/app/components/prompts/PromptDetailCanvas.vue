<template>
  <main
    class="flex-1 min-w-0 w-full bg-surface-panel border border-surface-border p-6 sm:p-8 min-h-[560px] flex flex-col self-start relative"
  >
    <Transition
      :name="enableTransition ? 'section-fade' : 'section-fade-instant'"
      mode="out-in"
    >
      <!-- Read-Only Built-In Prompt Preset View -->
      <div
        v-if="selectedPreset && !editingId && !isCreatingNew"
        :key="`preset-${selectedPreset.id}`"
        data-testid="preset-readonly-view"
        class="flex flex-col gap-5 flex-1 w-full h-full"
      >
        <div
          class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-surface-border/60 pb-4"
        >
          <div class="flex items-start gap-3 min-w-0">
            <div
              class="w-10 h-10 bg-surface-dark border border-surface-border text-accent-500 flex items-center justify-center shrink-0"
            >
              <Icon
                :name="selectedPreset.icon"
                class="text-lg"
                aria-hidden="true"
              />
            </div>
            <div class="flex flex-col gap-1 min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <h2 class="text-base font-bold text-white leading-snug">
                  {{ selectedPreset.name }}
                </h2>
                <span
                  data-testid="preset-content-mode-badge"
                  class="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider bg-surface-dark border border-surface-border text-slate-300 whitespace-nowrap"
                >
                  {{ formatContentModeLabel(selectedPreset.content_mode) }}
                </span>
              </div>
              <p class="text-xs text-slate-400 leading-relaxed">
                {{ selectedPreset.description }}
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="duplicate-preset-btn"
            class="px-3.5 py-2 [@media(pointer:coarse)]:min-h-[44px] bg-accent-500 hover:bg-accent-400 text-black font-bold text-xs transition-colors cursor-pointer shrink-0 flex items-center justify-center gap-1.5 self-start sm:self-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
            @click="$emit('duplicate-preset', selectedPreset)"
          >
            <Icon name="ri:file-copy-line" class="text-sm" aria-hidden="true" />
            <span>Duplicate to Folder...</span>
          </button>
        </div>

        <div class="flex flex-col gap-2 flex-1 min-h-[380px]">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-semibold text-slate-300">
              Prompt Instructions
            </span>
            <span class="text-[11px] text-slate-400">
              Duplicate to edit a custom copy
            </span>
          </div>
          <pre
            data-testid="preset-instructions-readonly"
            class="flex-1 w-full bg-surface-dark border border-surface-border p-4 text-xs text-slate-200 font-sans font-medium leading-relaxed whitespace-pre-wrap select-text overflow-y-auto custom-scrollbar"
            >{{ selectedPreset.prompt }}</pre>
        </div>
      </div>

      <!-- Empty Selection State -->
      <div
        v-else-if="!editingId && !isCreatingNew"
        key="empty"
        class="flex-1 w-full h-full flex flex-col items-center justify-center text-center p-8"
      >
        <div
          class="w-12 h-12 bg-surface-dark border border-surface-border flex items-center justify-center mb-3 text-slate-400"
        >
          <Icon name="ri:chat-quote-line" class="text-xl" aria-hidden="true" />
        </div>
        <h2 class="text-white font-bold text-sm mb-1">No Template Selected</h2>
        <p class="text-slate-400 text-xs max-w-sm leading-relaxed mb-5">
          Choose a preset or custom prompt from the left folder tree, or create
          a new one.
        </p>
        <button
          type="button"
          class="px-3.5 py-2 [@media(pointer:coarse)]:min-h-[44px] bg-surface-dark hover:bg-surface-card border border-surface-border hover:border-slate-500 text-slate-200 hover:text-white font-semibold text-xs transition-colors cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
          @click="$emit('start-new')"
        >
          + Create New Template
        </button>
      </div>

      <!-- Editor Form Canvas -->
      <div
        v-else
        :key="resolvedTransitionKey"
        class="flex flex-col gap-4 flex-1 w-full h-full"
      >
        <!-- Editor Title & Action Bar -->
        <div
          class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-surface-border/60 pb-3.5"
        >
          <div class="flex items-center gap-2.5 flex-wrap">
            <h2 class="text-sm font-bold text-white">
              {{
                editingId
                  ? 'Modify Prompt Template'
                  : 'New Prompt Configuration'
              }}
            </h2>
            <span
              v-if="isDirty"
              data-testid="prompt-unsaved-status"
              class="inline-flex items-center gap-1.5 text-xs font-medium text-amber-300"
            >
              <span
                class="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                aria-hidden="true"
              ></span>
              <span>Unsaved</span>
            </span>
          </div>
          <div class="flex items-center gap-2 flex-wrap self-end sm:self-auto">
            <!-- Duplicate existing custom template -->
            <button
              v-if="editingId"
              type="button"
              data-testid="duplicate-custom-btn"
              class="px-3 py-1.5 [@media(pointer:coarse)]:min-h-[44px] bg-surface-dark hover:bg-surface-card border border-surface-border hover:border-slate-500 text-slate-300 hover:text-white text-xs font-medium transition-colors cursor-pointer flex items-center gap-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
              @click="$emit('duplicate-custom')"
            >
              <Icon
                name="ri:file-copy-line"
                class="text-xs"
                aria-hidden="true"
              />
              <span>Duplicate</span>
            </button>

            <!-- When editing existing template: Delete Button -->
            <button
              v-if="editingId"
              type="button"
              class="px-3 py-1.5 [@media(pointer:coarse)]:min-h-[44px] bg-surface-dark border border-surface-border text-slate-300 hover:text-red-300 hover:border-red-500/40 hover:bg-red-500/10 text-xs font-medium transition-colors cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
              @click="$emit('delete')"
            >
              Delete
            </button>

            <!-- When editing existing template: Revert Button -->
            <button
              v-if="editingId"
              type="button"
              :disabled="!isDirty"
              class="px-3 py-1.5 [@media(pointer:coarse)]:min-h-[44px] bg-surface-dark hover:bg-surface-card border border-surface-border hover:border-slate-500 text-slate-300 hover:text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:text-slate-300 disabled:hover:border-surface-border flex items-center gap-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
              title="Revert modifications to saved version"
              @click="$emit('revert')"
            >
              <Icon name="ri:restart-line" class="text-xs" aria-hidden="true" />
              <span>Revert</span>
            </button>

            <!-- When creating new template: Cancel Button -->
            <button
              v-else
              type="button"
              class="px-3 py-1.5 [@media(pointer:coarse)]:min-h-[44px] bg-surface-dark hover:bg-surface-card border border-surface-border hover:border-slate-500 text-slate-300 hover:text-white text-xs font-medium transition-colors cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
              @click="$emit('cancel')"
            >
              Cancel
            </button>

            <button
              type="button"
              :disabled="!canSave"
              data-testid="prompt-save-btn"
              class="px-3.5 py-1.5 [@media(pointer:coarse)]:min-h-[44px] bg-accent-500 hover:bg-accent-400 text-black font-bold text-xs disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
              @click="$emit('save')"
            >
              {{ editingId ? 'Update Prompt' : 'Save Prompt' }}
            </button>
          </div>
        </div>

        <!-- Row 1: Prompt Name & Required Folder -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-start">
          <div class="flex flex-col gap-1.5">
            <label
              :for="nameInputId"
              class="text-xs font-semibold text-slate-300 leading-5"
            >
              Prompt Name
            </label>
            <input
              :id="nameInputId"
              name="promptName"
              :value="promptName"
              type="text"
              placeholder="e.g. Comedy Podcast Hooks"
              class="w-full min-h-[42px] bg-surface-dark border border-surface-border hover:border-slate-500 text-white px-3.5 py-2.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2 transition-colors text-sm font-medium placeholder-slate-500"
              @input="onNameInput"
            />
          </div>

          <div class="flex flex-col gap-1.5">
            <div class="flex items-center justify-between gap-2 min-h-[20px]">
              <label
                :for="folderSelectId"
                class="text-xs font-semibold text-slate-300 leading-5"
              >
                Folder
              </label>
              <button
                v-if="!isAddingFolderInline"
                type="button"
                data-testid="inline-new-folder-toggle"
                class="text-[11px] font-semibold text-accent-400 hover:text-accent-300 cursor-pointer flex items-center gap-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500"
                @click="openInlineFolder"
              >
                <Icon name="ri:add-line" class="text-xs" aria-hidden="true" />
                <span>New Folder</span>
              </button>
            </div>

            <div v-if="isAddingFolderInline" class="flex flex-col gap-1">
              <div class="flex items-center gap-1.5">
                <input
                  ref="inlineFolderInputRef"
                  v-model="inlineFolderName"
                  type="text"
                  :maxlength="MAX_PROMPT_FOLDER_NAME_LENGTH"
                  aria-label="New folder name"
                  data-testid="inline-new-folder-input"
                  placeholder="e.g. Podcast"
                  class="flex-1 min-w-0 min-h-[42px] bg-surface-dark border border-surface-border hover:border-slate-500 text-white px-3.5 py-2.5 text-sm font-medium placeholder-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
                  @keydown.enter.prevent="submitInlineFolder"
                  @keydown.escape.prevent="cancelInlineFolder"
                />
                <button
                  type="button"
                  :disabled="Boolean(inlineFolderError) || isCreatingFolder"
                  data-testid="inline-new-folder-submit"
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

            <div v-else class="flex flex-col gap-1">
              <LibraryDropdown
                :model-value="folderId"
                :open="isFolderDropdownOpen"
                :options="folderDropdownOptions"
                label="Folder"
                placeholder="Select a folder..."
                placeholder-icon="ri:folder-3-line"
                empty-text="No custom folders yet. Create one to save."
                :trigger-id="folderSelectId"
                :invalid="highlightFolderPicker"
                size="form"
                trigger-class="w-full"
                panel-class="w-full left-0 right-0"
                test-id="prompt-folder-select"
                @update:model-value="onFolderSelect"
                @update:open="isFolderDropdownOpen = $event"
              />
              <p
                v-if="highlightFolderPicker"
                class="text-[11px] text-amber-300"
              >
                Choose a custom folder or create a new one before saving.
              </p>
            </div>
          </div>
        </div>

        <!-- Row 2: Description -->
        <div class="flex flex-col gap-1.5">
          <div class="flex items-baseline justify-between gap-2">
            <label
              :for="descriptionInputId"
              class="text-xs font-semibold text-slate-300"
            >
              Description
              <span class="font-normal text-slate-400">(optional)</span>
            </label>
            <span
              :id="descriptionCounterId"
              class="text-[11px] font-mono tabular-nums transition-colors"
              :class="
                description.length >= MAX_DESCRIPTION_LENGTH
                  ? 'text-amber-300'
                  : 'text-slate-400'
              "
            >
              {{ description.length }} / {{ MAX_DESCRIPTION_LENGTH }}
            </span>
          </div>
          <textarea
            :id="descriptionInputId"
            name="promptDescription"
            data-testid="prompt-description-input"
            :value="description"
            rows="1"
            :maxlength="MAX_DESCRIPTION_LENGTH"
            :aria-describedby="descriptionCounterId"
            enterkeyhint="done"
            placeholder="e.g. Best for candid podcasts, personal stories, and bold opinions"
            class="w-full bg-surface-dark border border-surface-border hover:border-slate-600 text-white px-3 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2 transition-colors text-xs font-medium leading-relaxed placeholder-slate-500 whitespace-pre overflow-x-auto overflow-y-hidden resize-none"
            @keydown="onDescriptionKeydown"
            @input="onDescriptionInput"
          ></textarea>
        </div>

        <!-- Row 3: Content Style Editor Canvas -->
        <div class="flex flex-col gap-1.5 flex-1 min-h-[420px]">
          <label
            :for="instructionsInputId"
            class="text-xs font-semibold text-slate-300"
          >
            Prompt Instructions
          </label>
          <textarea
            :id="instructionsInputId"
            name="promptInstructions"
            data-testid="prompt-instructions-input"
            :value="promptText"
            placeholder="Describe the moments to find, tone, key phrases, or rules..."
            class="w-full flex-1 min-h-[380px] bg-surface-dark border border-surface-border hover:border-slate-500 text-slate-200 p-4 font-sans font-medium text-xs leading-relaxed placeholder-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2 transition-colors resize-y custom-scrollbar"
            @input="onPromptTextInput"
          ></textarea>
        </div>
      </div>
    </Transition>
  </main>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue';
import type { PromptFolder, PromptPreset } from '../../types/clipper';
import LibraryDropdown, {
  type LibraryDropdownOption
} from '../home/LibraryDropdown.vue';
import {
  MAX_PROMPT_FOLDER_NAME_LENGTH,
  formatContentModeLabel,
  sortPromptFolders,
  validateFolderNameInput
} from '../../utils/promptPresets';

const MAX_DESCRIPTION_LENGTH = 160;

interface Props {
  editingId: string | null;
  isCreatingNew: boolean;
  isDuplicating?: boolean;
  selectedPreset?: PromptPreset | null;
  folders?: readonly PromptFolder[];
  folderId?: string;
  promptName: string;
  description: string;
  promptText: string;
  isDirty: boolean;
  transitionKey?: string | number;
  enableTransition?: boolean;
  onCreateFolder?: (name: string) => Promise<PromptFolder | null>;
}

const props = withDefaults(defineProps<Props>(), {
  isDuplicating: false,
  selectedPreset: null,
  folders: () => [],
  folderId: '',
  transitionKey: undefined,
  enableTransition: true,
  onCreateFolder: undefined
});

const emit = defineEmits<{
  'update:promptName': [val: string];
  'update:description': [val: string];
  'update:promptText': [val: string];
  'update:folderId': [val: string];
  'start-new': [];
  'duplicate-preset': [preset: PromptPreset];
  'duplicate-custom': [];
  delete: [];
  revert: [];
  cancel: [];
  save: [];
}>();

const nameInputId = useId();
const folderSelectId = useId();
const descriptionInputId = useId();
const descriptionCounterId = useId();
const instructionsInputId = useId();

const isAddingFolderInline = ref(false);
const isFolderDropdownOpen = ref(false);
const inlineFolderName = ref('');
const inlineFolderInputRef = ref<HTMLInputElement | null>(null);
const isCreatingFolder = ref(false);

const sortedFolders = computed(() => sortPromptFolders(props.folders));

const folderDropdownOptions = computed<LibraryDropdownOption[]>(() =>
  sortedFolders.value.map(folder => ({
    value: folder.id,
    label: folder.name,
    icon: 'ri:folder-3-line'
  }))
);

watch(
  [() => props.editingId, () => props.isCreatingNew, () => props.transitionKey],
  () => {
    isFolderDropdownOpen.value = false;
  }
);

const hasValidFolder = computed(() =>
  Boolean(props.folderId && props.folders.some(f => f.id === props.folderId))
);

const highlightFolderPicker = computed(
  () =>
    !hasValidFolder.value && (props.isDuplicating || props.folders.length === 0)
);

const inlineFolderError = computed(() =>
  validateFolderNameInput(inlineFolderName.value, props.folders)
);

function normalizePromptBody(text: string): string {
  return (text || '').trim();
}

const canSave = computed(() =>
  Boolean(
    props.promptName.trim() &&
    normalizePromptBody(props.promptText) &&
    hasValidFolder.value
  )
);

const resolvedTransitionKey = computed(() =>
  props.transitionKey !== undefined
    ? `editor-${props.transitionKey}`
    : props.editingId
      ? `prompt-${props.editingId}`
      : 'new'
);

function onNameInput(e: Event) {
  emit('update:promptName', (e.target as HTMLInputElement).value);
}

function onFolderSelect(value: string) {
  emit('update:folderId', value);
}

async function openInlineFolder() {
  isFolderDropdownOpen.value = false;
  isAddingFolderInline.value = true;
  inlineFolderName.value = '';
  await nextTick();
  inlineFolderInputRef.value?.focus();
}

function cancelInlineFolder() {
  isAddingFolderInline.value = false;
  inlineFolderName.value = '';
}

async function submitInlineFolder() {
  if (
    !props.onCreateFolder ||
    inlineFolderError.value ||
    isCreatingFolder.value
  )
    return;
  isCreatingFolder.value = true;
  try {
    const created = await props.onCreateFolder(inlineFolderName.value.trim());
    if (created) {
      emit('update:folderId', created.id);
      isAddingFolderInline.value = false;
      inlineFolderName.value = '';
    }
  } finally {
    isCreatingFolder.value = false;
  }
}

function onDescriptionKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter') {
    if (e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
  }
}

function onDescriptionInput(e: Event) {
  const target = e.target as HTMLTextAreaElement;
  const normalized = target.value
    .replace(/\r?\n+/g, ' ')
    .slice(0, MAX_DESCRIPTION_LENGTH);
  if (target.value !== normalized) {
    target.value = normalized;
  }
  emit('update:description', normalized);
}

function onPromptTextInput(e: Event) {
  emit('update:promptText', (e.target as HTMLTextAreaElement).value);
}
</script>

<style scoped>
/* Cross-fade transition for switching prompt templates */
@media (prefers-reduced-motion: no-preference) {
  .section-fade-enter-active,
  .section-fade-leave-active {
    transition:
      opacity 0.16s ease,
      transform 0.16s ease;
  }

  .section-fade-enter-from {
    opacity: 0;
    transform: translateY(4px);
  }

  .section-fade-leave-to {
    opacity: 0;
    transform: translateY(-4px);
  }
}
</style>
