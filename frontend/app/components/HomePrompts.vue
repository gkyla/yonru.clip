<template>
  <div class="w-full min-w-0 max-w-5xl z-10 flex flex-col mt-6 mb-10 gap-5">
    <!-- Header Section -->
    <div
      class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 min-w-0 mb-3"
    >
      <div>
        <h1 class="text-2xl font-bold tracking-tight text-white mb-0.5">
          Prompt Templates
        </h1>
        <p class="text-slate-400 text-xs leading-relaxed">
          Browse Yonru presets and organize custom prompts in folders.
        </p>
      </div>
      <!-- Quick "+ Create New" button -->
      <button
        type="button"
        class="px-3.5 py-2 [@media(pointer:coarse)]:min-h-[44px] bg-accent-500 hover:bg-accent-400 text-black font-bold text-xs transition-colors flex items-center gap-1.5 self-start sm:self-auto cursor-pointer shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
        :class="{ 'ring-2 ring-accent-500/50': isCreatingNew && !editingId }"
        @click="onStartNewPrompt()"
      >
        <Icon name="ri:add-line" class="text-sm" aria-hidden="true" />
        <span>Create New</span>
      </button>
    </div>

    <!-- Main Workspace: Split Pane -->
    <div class="flex flex-col lg:flex-row gap-5 items-start w-full min-w-0">
      <!-- Left Column: Collapsible Folder Tree -->
      <PromptTemplateList
        :presets="resolvedPresets"
        :folders="folders"
        :prompts="state.promptsList.value"
        :selected-id="editingId"
        :selected-preset-id="selectedPresetId"
        :search-query="searchQuery"
        :is-loading="Boolean(state.isPromptsLoading?.value)"
        :error-message="state.promptsError?.value ?? null"
        @update:search-query="searchQuery = $event"
        @select="onSelectPrompt"
        @select-preset="onSelectPreset"
        @create-folder="openCreateFolderModal"
        @rename-folder="openRenameFolderModal"
        @delete-folder="openDeleteFolderModal"
        @create-prompt-in-folder="onStartNewPrompt"
        @move-prompt="openMovePromptModal"
        @retry="retryFetchPrompts"
      />

      <!-- Right Column: Read-Only Preset View or Editor Detail Canvas -->
      <PromptDetailCanvas
        :editing-id="editingId"
        :is-creating-new="isCreatingNew"
        :is-duplicating="isDuplicating"
        :selected-preset="selectedPreset"
        :folders="folders"
        :folder-id="promptFolderId"
        :prompt-name="promptName"
        :description="promptDescription"
        :prompt-text="promptText"
        :is-dirty="isDirty"
        :transition-key="canvasTransitionKey"
        :enable-transition="isCanvasTransitionReady"
        :on-create-folder="handleCreateFolderInline"
        @update:prompt-name="promptName = $event"
        @update:description="promptDescription = $event"
        @update:prompt-text="promptText = $event"
        @update:folder-id="promptFolderId = $event"
        @start-new="onStartNewPrompt()"
        @duplicate-preset="onDuplicatePreset"
        @duplicate-custom="onDuplicateCustom"
        @delete="showDeleteModal = true"
        @revert="onRevertClick"
        @cancel="onCancelNewPrompt"
        @save="handleSaveButtonClick"
      />
    </div>

    <!-- Modals -->
    <PromptUnsavedModal
      :show="showUnsavedModal"
      :prompt-name="promptName"
      :pending-action-description="pendingActionDescription"
      :can-save="canSaveCurrent"
      @keep-editing="keepEditing"
      @save-and-proceed="confirmSaveAndProceed"
      @discard-and-proceed="confirmDiscardAndProceed"
    />

    <PromptRevertModal
      :show="showRevertModal"
      :prompt-name="promptName"
      @close="showRevertModal = false"
      @confirm="executeRevertPrompt"
    />

    <PromptDiscardNewModal
      :show="showDiscardNewModal"
      :prompt-name="promptName"
      @close="showDiscardNewModal = false"
      @confirm="confirmDiscardNew"
    />

    <PromptDeleteModal
      :show="showDeleteModal"
      :prompt-name="promptName"
      @close="showDeleteModal = false"
      @confirm="executeDeletePrompt"
    />

    <PromptFolderModal
      :show="showFolderModal"
      :mode="folderModalMode"
      :initial-name="folderModalTarget?.name ?? ''"
      :existing-folders="folders"
      :exclude-folder-id="folderModalTarget?.id ?? null"
      :is-submitting="isFolderSubmitting"
      @close="showFolderModal = false"
      @submit="handleFolderModalSubmit"
    />

    <PromptFolderDeleteModal
      :show="showFolderDeleteModal"
      :folder="folderDeleteTarget"
      :prompt-count="folderDeletePromptCount"
      :all-folders="folders"
      :on-create-folder="handleCreateFolderInline"
      :is-submitting="isFolderSubmitting"
      @close="showFolderDeleteModal = false"
      @confirm="executeDeleteFolder"
    />

    <PromptMoveModal
      :show="showMoveModal"
      :prompt="moveTargetPrompt"
      :folders="folders"
      :on-create-folder="handleCreateFolderInline"
      :is-submitting="isMoveSubmitting"
      @close="showMoveModal = false"
      @confirm="executeMovePrompt"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import type {
  PromptFolder,
  PromptPreset,
  PromptTemplate
} from '../types/clipper';
import { resolvePromptPresets } from '../utils/promptPresets';
import PromptTemplateList, {
  type PromptTemplateItem
} from './prompts/PromptTemplateList.vue';
import PromptDetailCanvas from './prompts/PromptDetailCanvas.vue';
import PromptUnsavedModal from './prompts/PromptUnsavedModal.vue';
import PromptRevertModal from './prompts/PromptRevertModal.vue';
import PromptDiscardNewModal from './prompts/PromptDiscardNewModal.vue';
import PromptDeleteModal from './prompts/PromptDeleteModal.vue';
import PromptFolderModal from './prompts/PromptFolderModal.vue';
import PromptFolderDeleteModal from './prompts/PromptFolderDeleteModal.vue';
import PromptMoveModal from './prompts/PromptMoveModal.vue';

const state = useWorkspaceShell();

const resolvedPresets = computed<readonly PromptPreset[]>(() =>
  resolvePromptPresets(state.promptPresets?.value)
);
const folders = computed<PromptFolder[]>(() => [
  ...(state.promptFolders?.value ?? [])
]);

const editingId = ref<string | null>(null);
const selectedPresetId = ref<string | null>(null);
const isCreatingNew = ref(false);
const isDuplicating = ref(false);

const promptName = ref('');
const promptDescription = ref('');
const promptText = ref('');
const promptFolderId = ref('');
const numHooks = ref(10);
const autoHooks = ref(true);

const selectedPreset = computed<PromptPreset | null>(() => {
  if (!selectedPresetId.value) return null;
  return (
    resolvedPresets.value.find(p => p.id === selectedPresetId.value) ?? null
  );
});

// Baseline Snapshot & Dirty State Tracking
interface PromptSnapshot {
  name: string;
  description: string;
  prompt: string;
  folderId: string;
}

const baselineSnapshot = ref<PromptSnapshot | null>(null);
const showUnsavedModal = ref(false);
const showRevertModal = ref(false);
const showDiscardNewModal = ref(false);
const showDeleteModal = ref(false);

// Folder & Move modal state
const showFolderModal = ref(false);
const folderModalMode = ref<'create' | 'rename'>('create');
const folderModalTarget = ref<PromptFolder | null>(null);
const isFolderSubmitting = ref(false);

const showFolderDeleteModal = ref(false);
const folderDeleteTarget = ref<PromptFolder | null>(null);

const showMoveModal = ref(false);
const moveTargetPrompt = ref<PromptTemplate | null>(null);
const isMoveSubmitting = ref(false);

const folderDeletePromptCount = computed(() => {
  if (!folderDeleteTarget.value) return 0;
  return state.promptsList.value.filter(
    p => p.folderId === folderDeleteTarget.value?.id
  ).length;
});

type PendingAction =
  | { type: 'switch_prompt'; prompt: PromptTemplateItem }
  | { type: 'switch_preset'; preset: PromptPreset }
  | { type: 'create_new'; folderId?: string }
  | {
      type: 'duplicate';
      sourceName: string;
      sourceDescription: string;
      sourcePrompt: string;
    }
  | { type: 'cancel_edit' }
  | { type: 'route_leave'; to: string };

const pendingAction = ref<PendingAction | null>(null);

function normalizeDescription(text: string): string {
  return (text || '').replace(/\s*[\r\n]+\s*/g, ' ').trim();
}

function normalizePromptText(text: string): string {
  return (text || '').trim();
}

function updateBaselineSnapshot() {
  baselineSnapshot.value = {
    name: promptName.value,
    description: promptDescription.value,
    prompt: promptText.value,
    folderId: promptFolderId.value
  };
}

const hasValidFolder = computed(() =>
  Boolean(
    promptFolderId.value &&
    folders.value.some(f => f.id === promptFolderId.value)
  )
);

const canSaveCurrent = computed(() =>
  Boolean(
    promptName.value.trim() &&
    normalizePromptText(promptText.value) &&
    hasValidFolder.value
  )
);

const isDirty = computed(() => {
  if (!editingId.value && !isCreatingNew.value) return false;
  if (!baselineSnapshot.value) return false;

  const nameChanged =
    promptName.value.trim() !== baselineSnapshot.value.name.trim();
  const textChanged =
    normalizePromptText(promptText.value) !==
    normalizePromptText(baselineSnapshot.value.prompt);
  const descriptionChanged =
    normalizeDescription(promptDescription.value) !==
    normalizeDescription(baselineSnapshot.value.description);
  const folderChanged =
    promptFolderId.value !== baselineSnapshot.value.folderId;

  return nameChanged || textChanged || descriptionChanged || folderChanged;
});

const pendingActionDescription = computed(() => {
  if (!pendingAction.value) return '';
  if (pendingAction.value.type === 'switch_prompt') {
    return `Switch to "${pendingAction.value.prompt.name}"`;
  }
  if (pendingAction.value.type === 'switch_preset') {
    return `Inspect preset "${pendingAction.value.preset.name}"`;
  }
  if (pendingAction.value.type === 'create_new') {
    return 'Create New Template';
  }
  if (pendingAction.value.type === 'duplicate') {
    return `Duplicate "${pendingAction.value.sourceName}"`;
  }
  if (pendingAction.value.type === 'cancel_edit') {
    return 'Cancel & Close Editor';
  }
  if (pendingAction.value.type === 'route_leave') {
    return `Navigate to ${pendingAction.value.to}`;
  }
  return '';
});

// Search State
const searchQuery = ref('');

// Canvas Switch Transition State
const canvasTransitionKey = ref(0);
const isCanvasTransitionReady = ref(false);

function handleBeforeUnload(e: BeforeUnloadEvent) {
  if (isDirty.value) {
    e.preventDefault();
    e.returnValue = '';
    return '';
  }
}

function handleRouteLeave(
  to: string | { fullPath?: string; path?: string },
  _from?: unknown
): boolean {
  if (isDirty.value) {
    const target = typeof to === 'string' ? to : to.fullPath || to.path || '/';
    pendingAction.value = { type: 'route_leave', to: target };
    showUnsavedModal.value = true;
    return false;
  }
  return true;
}

function handleKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    if (showUnsavedModal.value) {
      keepEditing();
    } else if (showRevertModal.value) {
      showRevertModal.value = false;
    } else if (showDiscardNewModal.value) {
      showDiscardNewModal.value = false;
    } else if (showDeleteModal.value) {
      showDeleteModal.value = false;
    } else if (showFolderModal.value) {
      showFolderModal.value = false;
    } else if (showFolderDeleteModal.value) {
      showFolderDeleteModal.value = false;
    } else if (showMoveModal.value) {
      showMoveModal.value = false;
    }
  }
}

function selectDefaultInitialItem() {
  const firstPrompt = state.promptsList.value[0];
  if (firstPrompt) {
    editExistingPrompt(firstPrompt);
    return;
  }
  const firstPreset = resolvedPresets.value[0];
  if (firstPreset) {
    viewPreset(firstPreset);
  }
}

async function retryFetchPrompts() {
  await state.fetchPrompts({ force: true });
  if (!editingId.value && !isCreatingNew.value && !selectedPresetId.value) {
    selectDefaultInitialItem();
  }
}

onMounted(async () => {
  try {
    if (state.promptsList.value.length === 0) {
      await state.fetchPrompts();
    }
    if (!editingId.value && !isCreatingNew.value && !selectedPresetId.value) {
      selectDefaultInitialItem();
    }
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('keydown', handleKeyDown);
  } finally {
    await nextTick();
    isCanvasTransitionReady.value = true;
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', handleBeforeUnload);
  window.removeEventListener('keydown', handleKeyDown);
});

// Guarded Interaction Handlers
function onSelectPrompt(p: PromptTemplateItem) {
  if (p.id === editingId.value) return;
  if (isDirty.value) {
    pendingAction.value = { type: 'switch_prompt', prompt: p };
    showUnsavedModal.value = true;
  } else {
    editExistingPrompt(p);
  }
}

function onSelectPreset(preset: PromptPreset) {
  if (
    selectedPresetId.value === preset.id &&
    !editingId.value &&
    !isCreatingNew.value
  ) {
    return;
  }
  if (isDirty.value) {
    pendingAction.value = { type: 'switch_preset', preset };
    showUnsavedModal.value = true;
  } else {
    viewPreset(preset);
  }
}

function onStartNewPrompt(folderId?: string) {
  if (
    isCreatingNew.value &&
    !editingId.value &&
    !isDuplicating.value &&
    (folderId ?? '') === promptFolderId.value
  ) {
    return;
  }
  if (isDirty.value) {
    pendingAction.value = { type: 'create_new', folderId };
    showUnsavedModal.value = true;
  } else {
    startNewPrompt(folderId);
  }
}

function onDuplicatePreset(preset: PromptPreset) {
  startDuplicateDraft(preset.name, preset.description, preset.prompt);
}

function onDuplicateCustom() {
  if (!editingId.value) return;
  if (isDirty.value) {
    pendingAction.value = {
      type: 'duplicate',
      sourceName: promptName.value,
      sourceDescription: promptDescription.value,
      sourcePrompt: promptText.value
    };
    showUnsavedModal.value = true;
  } else {
    startDuplicateDraft(
      promptName.value,
      promptDescription.value,
      promptText.value
    );
  }
}

function onRevertClick() {
  if (!isDirty.value) return;
  showRevertModal.value = true;
}

function executeRevertPrompt() {
  if (!baselineSnapshot.value) return;
  promptName.value = baselineSnapshot.value.name;
  promptDescription.value = baselineSnapshot.value.description;
  promptText.value = baselineSnapshot.value.prompt;
  promptFolderId.value = baselineSnapshot.value.folderId;
  showRevertModal.value = false;
}

function onCancelNewPrompt() {
  if (isDirty.value) {
    showDiscardNewModal.value = true;
  } else {
    cancelEdit();
  }
}

function confirmDiscardNew() {
  showDiscardNewModal.value = false;
  cancelEdit();
}

function viewPreset(preset: PromptPreset) {
  editingId.value = null;
  isCreatingNew.value = false;
  isDuplicating.value = false;
  selectedPresetId.value = preset.id;
  baselineSnapshot.value = null;
  canvasTransitionKey.value += 1;
}

function editExistingPrompt(p: PromptTemplateItem) {
  selectedPresetId.value = null;
  editingId.value = p.id;
  isCreatingNew.value = false;
  isDuplicating.value = false;
  promptName.value = p.name;
  promptDescription.value = normalizeDescription(p.description || '');
  promptText.value = p.prompt || '';
  promptFolderId.value = p.folderId || '';
  numHooks.value = p.numHooks ?? 10;
  autoHooks.value = p.autoHooks ?? true;
  updateBaselineSnapshot();
  canvasTransitionKey.value += 1;
}

function startNewPrompt(folderId?: string) {
  selectedPresetId.value = null;
  editingId.value = null;
  isCreatingNew.value = true;
  isDuplicating.value = false;
  promptName.value = '';
  promptDescription.value = '';
  promptText.value = '';
  promptFolderId.value = folderId ?? '';
  numHooks.value = 10;
  autoHooks.value = true;
  updateBaselineSnapshot();
  canvasTransitionKey.value += 1;
}

function startDuplicateDraft(
  sourceName: string,
  sourceDescription: string,
  sourcePrompt: string
) {
  selectedPresetId.value = null;
  editingId.value = null;
  isCreatingNew.value = true;
  isDuplicating.value = true;
  promptName.value = `${sourceName.trim()} (Copy)`;
  promptDescription.value = normalizeDescription(sourceDescription || '');
  promptText.value = sourcePrompt || '';
  promptFolderId.value = '';
  numHooks.value = 10;
  autoHooks.value = true;
  updateBaselineSnapshot();
  canvasTransitionKey.value += 1;
}

function cancelEdit() {
  editingId.value = null;
  isCreatingNew.value = false;
  isDuplicating.value = false;
  baselineSnapshot.value = null;
}

function executePendingAction() {
  const action = pendingAction.value;
  pendingAction.value = null;
  if (!action) return;

  if (action.type === 'switch_prompt') {
    editExistingPrompt(action.prompt);
  } else if (action.type === 'switch_preset') {
    viewPreset(action.preset);
  } else if (action.type === 'create_new') {
    startNewPrompt(action.folderId);
  } else if (action.type === 'duplicate') {
    startDuplicateDraft(
      action.sourceName,
      action.sourceDescription,
      action.sourcePrompt
    );
  } else if (action.type === 'cancel_edit') {
    cancelEdit();
  } else if (action.type === 'route_leave') {
    cancelEdit();
    try {
      const router = useRouter();
      router.push(action.to);
    } catch {
      window.location.href = action.to;
    }
  }
}

function confirmDiscardAndProceed() {
  showUnsavedModal.value = false;
  executePendingAction();
}

async function confirmSaveAndProceed() {
  if (!canSaveCurrent.value) return;
  const success = await savePrompt(false);
  if (success !== false) {
    showUnsavedModal.value = false;
    executePendingAction();
  }
}

function keepEditing() {
  showUnsavedModal.value = false;
  pendingAction.value = null;
}

function handleSaveButtonClick() {
  savePrompt(true);
}

async function savePrompt(keepEditingActive: boolean = true): Promise<boolean> {
  if (!canSaveCurrent.value) return false;

  const cleanedDescription = normalizeDescription(promptDescription.value);
  const targetFolderId = promptFolderId.value;

  if (editingId.value) {
    const success = await state.editPrompt(
      editingId.value,
      promptName.value,
      cleanedDescription,
      promptText.value,
      10,
      true,
      { folderId: targetFolderId }
    );
    if (success) {
      promptDescription.value = cleanedDescription;
      updateBaselineSnapshot();
      return true;
    }
    return false;
  } else {
    const createFn = state.createPrompt ?? state.addPrompt;
    const success = await createFn(
      promptName.value,
      cleanedDescription,
      promptText.value,
      10,
      true,
      {
        folderId: targetFolderId,
        onCreated: (id?: string) => {
          if (id) {
            editingId.value = id;
            isCreatingNew.value = false;
            isDuplicating.value = false;
          }
        }
      }
    );
    if (!success) {
      return false;
    }
    promptDescription.value = cleanedDescription;
    updateBaselineSnapshot();
    if (!keepEditingActive) {
      cancelEdit();
    }
    return true;
  }
}

async function executeDeletePrompt() {
  if (!editingId.value) return;
  const success = await state.deletePrompt(editingId.value);
  if (success) {
    editingId.value = null;
    isCreatingNew.value = false;
    isDuplicating.value = false;
    showDeleteModal.value = false;
    promptName.value = '';
    promptText.value = '';
    promptDescription.value = '';
    promptFolderId.value = '';
    numHooks.value = 10;
    autoHooks.value = false;
    baselineSnapshot.value = null;
  }
}

// Folder CRUD & Quick Move handlers
async function handleCreateFolderInline(
  name: string
): Promise<PromptFolder | null> {
  if (!state.createFolder) return null;
  return await state.createFolder(name);
}

function openCreateFolderModal() {
  folderModalMode.value = 'create';
  folderModalTarget.value = null;
  showFolderModal.value = true;
}

function openRenameFolderModal(folder: PromptFolder) {
  folderModalMode.value = 'rename';
  folderModalTarget.value = folder;
  showFolderModal.value = true;
}

async function handleFolderModalSubmit(name: string) {
  isFolderSubmitting.value = true;
  try {
    if (folderModalMode.value === 'create') {
      const created = await state.createFolder?.(name);
      if (created) {
        showFolderModal.value = false;
      }
    } else if (folderModalTarget.value) {
      const renamed = await state.renameFolder?.(
        folderModalTarget.value.id,
        name
      );
      if (renamed) {
        showFolderModal.value = false;
      }
    }
  } finally {
    isFolderSubmitting.value = false;
  }
}

function openDeleteFolderModal(folder: PromptFolder) {
  folderDeleteTarget.value = folder;
  showFolderDeleteModal.value = true;
}

async function executeDeleteFolder(payload: {
  moveToFolderId?: string;
  deletePrompts?: boolean;
}) {
  const target = folderDeleteTarget.value;
  if (!target || !state.deleteFolder) return;
  isFolderSubmitting.value = true;
  try {
    const ok = await state.deleteFolder(target.id, payload);
    if (!ok) return;

    showFolderDeleteModal.value = false;
    folderDeleteTarget.value = null;

    if (editingId.value) {
      const updatedActive = state.promptsList.value.find(
        p => p.id === editingId.value
      );
      if (!updatedActive) {
        cancelEdit();
        selectDefaultInitialItem();
      } else if (promptFolderId.value === target.id && payload.moveToFolderId) {
        promptFolderId.value = updatedActive.folderId || payload.moveToFolderId;
        if (baselineSnapshot.value) {
          baselineSnapshot.value = {
            ...baselineSnapshot.value,
            folderId: promptFolderId.value
          };
        }
      }
    } else if (isCreatingNew.value && promptFolderId.value === target.id) {
      promptFolderId.value = payload.moveToFolderId ?? '';
      if (baselineSnapshot.value) {
        baselineSnapshot.value = {
          ...baselineSnapshot.value,
          folderId: promptFolderId.value
        };
      }
    }
  } finally {
    isFolderSubmitting.value = false;
  }
}

function openMovePromptModal(prompt: PromptTemplateItem) {
  moveTargetPrompt.value = {
    id: prompt.id,
    name: prompt.name,
    description: prompt.description ?? '',
    prompt: prompt.prompt,
    numHooks: prompt.numHooks,
    autoHooks: prompt.autoHooks,
    folderId: prompt.folderId
  };
  showMoveModal.value = true;
}

async function executeMovePrompt(targetFolderId: string) {
  const target = moveTargetPrompt.value;
  if (!target || !state.movePrompt) return;
  isMoveSubmitting.value = true;
  try {
    const ok = await state.movePrompt(target.id, targetFolderId);
    if (!ok) return;
    showMoveModal.value = false;
    moveTargetPrompt.value = null;
    if (editingId.value === target.id) {
      promptFolderId.value = targetFolderId;
      if (baselineSnapshot.value) {
        baselineSnapshot.value = {
          ...baselineSnapshot.value,
          folderId: targetFolderId
        };
      }
    }
  } finally {
    isMoveSubmitting.value = false;
  }
}

defineExpose({
  isDirty,
  showUnsavedModal,
  showRevertModal,
  showDiscardNewModal,
  showDeleteModal,
  showFolderModal,
  showFolderDeleteModal,
  showMoveModal,
  handleRouteLeave,
  keepEditing,
  executeRevertPrompt,
  confirmDiscardNew,
  confirmDiscardAndProceed,
  confirmSaveAndProceed,
  editingId,
  selectedPresetId,
  isCreatingNew,
  isDuplicating,
  promptName,
  promptDescription,
  promptFolderId,
  autoHooks,
  promptText,
  pendingActionDescription,
  onStartNewPrompt,
  startNewPrompt,
  cancelEdit,
  savePrompt,
  executeDeletePrompt,
  onDuplicatePreset,
  onDuplicateCustom
});
</script>

<style scoped>
/* Dialog Modal Transitions */
.modal-fade-enter-active,
.modal-fade-leave-active {
  transition: opacity 240ms cubic-bezier(0.16, 1, 0.3, 1);
}

.modal-fade-enter-active .modal-dialog-card,
.modal-fade-leave-active .modal-dialog-card {
  transition:
    transform 240ms cubic-bezier(0.16, 1, 0.3, 1),
    opacity 240ms cubic-bezier(0.16, 1, 0.3, 1);
}

.modal-fade-enter-from {
  opacity: 0;
}

.modal-fade-enter-from .modal-dialog-card {
  opacity: 0;
  transform: scale(0.95) translateY(10px);
}

.modal-fade-leave-to {
  opacity: 0;
}

.modal-fade-leave-to .modal-dialog-card {
  opacity: 0;
  transform: scale(0.96) translateY(8px);
}

.custom-scrollbar::-webkit-scrollbar {
  width: 6px;
}
.custom-scrollbar::-webkit-scrollbar-track {
  background: transparent;
}
.custom-scrollbar::-webkit-scrollbar-thumb {
  background: #334155;
  border-radius: 0;
}

.custom-horizontal-scrollbar::-webkit-scrollbar {
  height: 4px;
}
.custom-horizontal-scrollbar::-webkit-scrollbar-track {
  background: transparent;
}
.custom-horizontal-scrollbar::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.08);
  border-radius: 4px;
}
</style>
