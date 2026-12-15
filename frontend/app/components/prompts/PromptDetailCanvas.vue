<template>
  <main
    class="flex-1 min-w-0 w-full bg-surface-panel border border-surface-border p-6 sm:p-8 min-h-[560px] flex flex-col self-start relative"
  >
    <Transition
      :name="enableTransition ? 'section-fade' : 'section-fade-instant'"
      mode="out-in"
    >
      <!-- Empty Selection State -->
      <div
        v-if="!editingId && !isCreatingNew"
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
          Choose a prompt from the left list to edit, or create a new one.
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
          <div class="flex items-center gap-2 self-end sm:self-auto">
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
              :disabled="!promptName || !promptText"
              class="px-3.5 py-1.5 [@media(pointer:coarse)]:min-h-[44px] bg-accent-500 hover:bg-accent-400 text-black font-bold text-xs disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
              @click="$emit('save')"
            >
              {{ editingId ? 'Update Prompt' : 'Save Prompt' }}
            </button>
          </div>
        </div>

        <!-- Row 1: Prompt Name -->
        <div class="flex flex-col gap-1.5">
          <label
            :for="nameInputId"
            class="text-xs font-semibold text-slate-300"
          >
            Prompt Name
          </label>
          <input
            :id="nameInputId"
            name="promptName"
            :value="promptName"
            type="text"
            placeholder="e.g. Comedy Podcast Hooks"
            class="w-full bg-surface-dark border border-surface-border hover:border-slate-600 text-white px-3 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2 transition-colors text-xs font-medium placeholder-slate-500"
            @input="onNameInput"
          />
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
            rows="2"
            :maxlength="MAX_DESCRIPTION_LENGTH"
            :aria-describedby="descriptionCounterId"
            enterkeyhint="done"
            placeholder="e.g. Best for candid podcasts, personal stories, and bold opinions"
            class="w-full bg-surface-dark border border-surface-border hover:border-slate-600 text-white px-3 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2 transition-colors text-xs font-medium leading-relaxed placeholder-slate-500 resize-none"
            @keydown="onDescriptionKeydown"
            @input="onDescriptionInput"
          ></textarea>
        </div>

        <!-- Row 3: Content Style Editor Canvas -->
        <div class="flex flex-col gap-1.5 flex-1 min-h-[420px]">
          <label class="text-xs font-semibold text-slate-300">
            Prompt Instructions
          </label>
          <PromptEditor
            ref="promptEditorRef"
            :model-value="promptText"
            class="font-mono flex-1 flex flex-col w-full"
            @update:model-value="$emit('update:promptText', $event)"
          />
        </div>
      </div>
    </Transition>
  </main>
</template>

<script setup lang="ts">
import { computed, ref, useId } from 'vue';

const MAX_DESCRIPTION_LENGTH = 160;

interface Props {
  editingId: string | null;
  isCreatingNew: boolean;
  promptName: string;
  description: string;
  promptText: string;
  isDirty: boolean;
  transitionKey?: string | number;
  enableTransition?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  transitionKey: undefined,
  enableTransition: true
});

const resolvedTransitionKey = computed(() =>
  props.transitionKey !== undefined
    ? `editor-${props.transitionKey}`
    : props.editingId
      ? `prompt-${props.editingId}`
      : 'new'
);

const emit = defineEmits<{
  'update:promptName': [val: string];
  'update:description': [val: string];
  'update:promptText': [val: string];
  'start-new': [];
  delete: [];
  revert: [];
  cancel: [];
  save: [];
}>();

const nameInputId = useId();
const descriptionInputId = useId();
const descriptionCounterId = useId();
const promptEditorRef = ref<unknown>(null);

function onNameInput(e: Event) {
  emit('update:promptName', (e.target as HTMLInputElement).value);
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

defineExpose({
  promptEditorRef
});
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
