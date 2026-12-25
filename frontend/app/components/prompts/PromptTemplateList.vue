<template>
  <aside
    class="w-full min-w-0 lg:w-[300px] lg:sticky lg:top-2 flex flex-col gap-3 shrink-0 self-start"
  >
    <div
      class="bg-surface-panel border border-surface-border p-3 sm:p-3.5 flex flex-col gap-3"
    >
      <!-- Search bar -->
      <div class="relative w-full">
        <input
          :value="searchQuery"
          type="text"
          aria-label="Search prompts or folders"
          placeholder="Search prompts or folders..."
          class="w-full bg-surface-dark border border-surface-border hover:border-slate-600 text-white pl-9 pr-8 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2 transition-colors text-xs font-medium placeholder-slate-500"
          @input="onSearchInput"
        />
        <Icon
          name="ri:search-2-line"
          class="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-sm"
          aria-hidden="true"
        />
        <button
          v-if="searchQuery"
          type="button"
          aria-label="Clear search"
          class="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white transition-colors cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500"
          @click="clearSearch"
        >
          <Icon
            name="ri:close-circle-fill"
            class="text-xs"
            aria-hidden="true"
          />
        </button>
      </div>

      <!-- Folder Header Strip -->
      <div class="flex items-center justify-between gap-2 px-1">
        <span class="text-[11px] font-semibold text-slate-400">Folders</span>
        <button
          type="button"
          data-testid="sidebar-new-folder-btn"
          class="px-2 py-1 [@media(pointer:coarse)]:min-h-[44px] bg-transparent hover:bg-surface-dark/60 active:bg-surface-dark text-slate-300 hover:text-white text-[11px] font-semibold transition-colors cursor-pointer flex items-center gap-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500"
          @click="$emit('create-folder')"
        >
          <Icon name="ri:folder-add-line" class="text-xs" aria-hidden="true" />
          <span>New Folder</span>
        </button>
      </div>

      <!-- Loading State -->
      <div
        v-if="isLoading && presets.length === 0 && prompts.length === 0"
        role="status"
        aria-live="polite"
        class="flex flex-col gap-2 py-2"
      >
        <span class="sr-only">Loading prompt folders...</span>
        <div class="h-8 bg-surface-dark border border-surface-border"></div>
        <div class="h-8 bg-surface-dark/70 ml-4"></div>
        <div class="h-8 bg-surface-dark/70 ml-4"></div>
      </div>

      <!-- Error State -->
      <div
        v-else-if="errorMessage"
        role="alert"
        class="bg-red-500/10 border border-red-500/30 p-3 flex flex-col gap-2 text-xs"
      >
        <p class="text-red-200 leading-relaxed">{{ errorMessage }}</p>
        <button
          type="button"
          class="self-start px-2.5 py-1.5 [@media(pointer:coarse)]:min-h-[44px] bg-surface-dark border border-red-500/40 text-red-200 hover:bg-red-500/20 font-semibold transition-colors cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500"
          @click="$emit('retry')"
        >
          Retry
        </button>
      </div>

      <!-- Folder Tree -->
      <div
        v-else
        class="flex flex-col gap-1.5 max-h-[600px] overflow-y-auto custom-scrollbar w-full pr-0.5"
      >
        <!-- Empty Search Result -->
        <div
          v-if="
            normalizedQuery &&
            filteredPresets.length === 0 &&
            filteredCustomGroups.length === 0
          "
          class="text-center py-8 text-xs text-slate-400"
        >
          No prompts or folders match your search.
        </div>

        <!-- Pinned Read-Only Presets Folder -->
        <section
          v-if="filteredPresets.length > 0 || !normalizedQuery"
          data-testid="presets-folder-section"
          aria-label="Presets folder"
          class="flex flex-col"
        >
          <button
            type="button"
            data-testid="folder-toggle-presets"
            :aria-expanded="isFolderExpanded(PRESETS_FOLDER_KEY)"
            :aria-controls="presetsPanelId"
            class="w-full px-3 py-2 min-h-[38px] [@media(pointer:coarse)]:min-h-[44px] flex items-center justify-between gap-2 bg-surface-dark/45 hover:bg-surface-dark/80 text-left transition-colors cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-[-2px]"
            @click="toggleFolder(PRESETS_FOLDER_KEY)"
          >
            <div class="flex items-center gap-2 min-w-0">
              <Icon
                name="ri:arrow-right-s-line"
                class="text-base text-slate-400 shrink-0 transition-transform duration-200 ease-out motion-reduce:transition-none"
                :class="{ 'rotate-90': isFolderExpanded(PRESETS_FOLDER_KEY) }"
                aria-hidden="true"
              />
              <Icon
                name="ri:lock-line"
                class="text-sm text-accent-500 shrink-0"
                aria-hidden="true"
              />
              <span class="text-[13px] font-bold text-white truncate">
                Presets
              </span>
            </div>
            <span
              class="text-xs font-mono tabular-nums text-slate-400 shrink-0"
            >
              {{ filteredPresets.length }}
            </span>
          </button>

          <div
            :id="presetsPanelId"
            data-testid="folder-panel-presets"
            class="grid transition-[grid-template-rows,opacity,visibility] duration-200 ease-out motion-reduce:transition-none"
            :class="
              isFolderExpanded(PRESETS_FOLDER_KEY)
                ? 'grid-rows-[1fr] opacity-100 visible'
                : 'grid-rows-[0fr] opacity-0 invisible pointer-events-none'
            "
            :aria-hidden="!isFolderExpanded(PRESETS_FOLDER_KEY)"
            :inert="!isFolderExpanded(PRESETS_FOLDER_KEY)"
          >
            <div class="overflow-hidden min-h-0 flex flex-col gap-2 pt-1.5">
              <div
                v-for="modeGroup in presetModeGroups"
                :key="modeGroup.mode"
                :data-testid="`preset-mode-group-${modeGroup.mode}`"
                class="flex flex-col"
              >
                <div
                  class="px-5 py-1 flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400"
                >
                  <Icon
                    :name="modeGroup.icon"
                    class="text-xs shrink-0"
                    aria-hidden="true"
                  />
                  <span>{{ modeGroup.label }}</span>
                </div>
                <ul role="list" class="list-none flex flex-col ml-5 pt-0.5">
                  <li
                    v-for="(preset, index) in modeGroup.presets"
                    :key="preset.id"
                    class="relative pl-4 py-0.5"
                  >
                    <template v-if="index < modeGroup.presets.length - 1">
                      <span
                        aria-hidden="true"
                        data-testid="tree-connector-trunk"
                        class="pointer-events-none absolute left-0 bottom-0 w-px bg-[#323236]"
                        :class="index === 0 ? '-top-1' : 'top-0'"
                      ></span>
                      <span
                        aria-hidden="true"
                        data-testid="tree-connector-branch"
                        class="pointer-events-none absolute left-px top-[19px] [@media(pointer:coarse)]:top-[24px] w-[11px] h-px bg-[#323236]"
                      ></span>
                    </template>
                    <span
                      v-else
                      aria-hidden="true"
                      data-testid="tree-connector-last"
                      class="pointer-events-none absolute left-0 w-3 border-l border-b border-[#323236]"
                      :class="
                        index === 0
                          ? '-top-1 h-[24px] [@media(pointer:coarse)]:h-[29px]'
                          : 'top-0 h-[20px] [@media(pointer:coarse)]:h-[25px]'
                      "
                    ></span>
                    <button
                      type="button"
                      :data-testid="`preset-item-${preset.id}`"
                      :aria-current="
                        isPresetSelected(preset.id) ? 'page' : undefined
                      "
                      class="w-full text-left px-2.5 py-2 [@media(pointer:coarse)]:min-h-[44px] cursor-pointer transition-colors flex flex-col justify-center gap-0.5 select-none border-l-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-[-2px]"
                      :class="
                        isPresetSelected(preset.id)
                          ? 'border-accent-500 bg-surface-dark/70 text-white'
                          : 'border-transparent text-slate-300 hover:text-white hover:bg-surface-dark/45'
                      "
                      @click="$emit('select-preset', preset)"
                    >
                      <div
                        class="flex items-center justify-between gap-2 w-full"
                      >
                        <span class="flex items-center gap-2 min-w-0">
                          <Icon
                            :name="preset.icon"
                            class="text-sm shrink-0 transition-colors motion-reduce:transition-none"
                            :class="
                              isPresetSelected(preset.id)
                                ? 'text-accent-500'
                                : 'text-slate-400'
                            "
                            aria-hidden="true"
                          />
                          <span
                            class="text-[13px] truncate leading-snug"
                            :class="
                              isPresetSelected(preset.id)
                                ? 'font-semibold'
                                : 'font-medium'
                            "
                          >
                            {{ preset.name }}
                          </span>
                        </span>
                        <Icon
                          v-if="isPresetSelected(preset.id)"
                          name="ri:checkbox-circle-fill"
                          data-testid="preset-selected-icon"
                          class="text-accent-500 text-xs shrink-0"
                          aria-hidden="true"
                        />
                      </div>
                      <p
                        v-if="shouldShowDescription(preset.description)"
                        data-testid="prompt-search-description"
                        class="text-[11px] text-slate-400 leading-snug truncate w-full pl-[22px]"
                      >
                        {{ preset.description.trim() }}
                      </p>
                    </button>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </section>

        <!-- Custom Folders Empty Invite (Fresh Install) -->
        <div
          v-if="!normalizedQuery && filteredCustomGroups.length === 0"
          data-testid="custom-folders-empty-state"
          class="bg-surface-dark/40 border border-dashed border-surface-border px-3 py-5 text-center flex flex-col items-center gap-2.5"
        >
          <p class="text-xs text-slate-400 leading-relaxed">
            Create a folder for your custom prompts.
          </p>
          <button
            type="button"
            class="px-3 py-1.5 [@media(pointer:coarse)]:min-h-[44px] bg-surface-dark hover:bg-surface-card border border-surface-border hover:border-slate-500 text-slate-200 hover:text-white text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500"
            @click="$emit('create-folder')"
          >
            <Icon
              name="ri:folder-add-line"
              class="text-xs"
              aria-hidden="true"
            />
            <span>New Folder</span>
          </button>
        </div>

        <!-- Custom Folders (A-Z) -->
        <section
          v-for="group in filteredCustomGroups"
          :key="group.folder.id"
          :data-testid="`custom-folder-section-${group.folder.id}`"
          :aria-label="`${group.folder.name} folder`"
          class="flex flex-col"
        >
          <div
            class="folder-row relative group/folder min-h-[38px] [@media(pointer:coarse)]:min-h-[44px] flex items-center justify-between gap-1 bg-transparent hover:bg-surface-dark/60 transition-colors"
          >
            <button
              type="button"
              :data-testid="`folder-toggle-${group.folder.id}`"
              :aria-expanded="isFolderExpanded(group.folder.id)"
              :aria-controls="`${folderPanelPrefix}-${group.folder.id}`"
              class="flex-1 min-w-0 px-3 py-2 [@media(pointer:coarse)]:min-h-[44px] flex items-center gap-2 text-left cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-[-2px]"
              @click="toggleFolder(group.folder.id)"
            >
              <Icon
                name="ri:arrow-right-s-line"
                class="text-base text-slate-400 shrink-0 transition-transform duration-200 ease-out motion-reduce:transition-none"
                :class="{ 'rotate-90': isFolderExpanded(group.folder.id) }"
                aria-hidden="true"
              />
              <Icon
                :name="
                  isFolderExpanded(group.folder.id)
                    ? 'ri:folder-open-line'
                    : 'ri:folder-3-line'
                "
                class="text-sm text-slate-400 shrink-0"
                aria-hidden="true"
              />
              <span
                class="text-[13px] font-semibold text-slate-100 truncate min-w-0 flex-1"
                :class="{
                  'folder-name-swappable': group.folder.id !== '__unassigned__'
                }"
              >
                {{ group.folder.name }}
              </span>
              <span
                class="text-xs font-mono tabular-nums text-slate-400 shrink-0 transition-opacity motion-reduce:transition-none"
                :class="{
                  'folder-count-swappable': group.folder.id !== '__unassigned__'
                }"
              >
                {{ group.prompts.length }}
              </span>
            </button>

            <div
              v-if="group.folder.id !== '__unassigned__'"
              :data-testid="`folder-actions-${group.folder.id}`"
              class="folder-actions flex items-center gap-0.5 shrink-0 transition-opacity motion-reduce:transition-none"
            >
              <button
                type="button"
                :aria-label="`Add prompt to ${group.folder.name}`"
                title="Add prompt"
                :data-testid="`folder-add-prompt-${group.folder.id}`"
                class="w-7 h-7 [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:min-w-[44px] flex items-center justify-center text-slate-400 hover:text-accent-400 hover:bg-surface-panel transition-colors cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500"
                @click="$emit('create-prompt-in-folder', group.folder.id)"
              >
                <Icon name="ri:add-line" class="text-sm" aria-hidden="true" />
              </button>
              <button
                type="button"
                :aria-label="`Rename ${group.folder.name}`"
                title="Rename folder"
                :data-testid="`folder-rename-${group.folder.id}`"
                class="w-7 h-7 [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:min-w-[44px] flex items-center justify-center text-slate-400 hover:text-white hover:bg-surface-panel transition-colors cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500"
                @click="$emit('rename-folder', group.folder)"
              >
                <Icon name="ri:edit-line" class="text-sm" aria-hidden="true" />
              </button>
              <button
                type="button"
                :aria-label="`Delete ${group.folder.name}`"
                title="Delete folder"
                :data-testid="`folder-delete-${group.folder.id}`"
                class="w-7 h-7 [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:min-w-[44px] flex items-center justify-center text-slate-400 hover:text-red-300 hover:bg-red-500/10 transition-colors cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500"
                @click="$emit('delete-folder', group.folder)"
              >
                <Icon
                  name="ri:delete-bin-line"
                  class="text-sm"
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>

          <div
            :id="`${folderPanelPrefix}-${group.folder.id}`"
            :data-testid="`folder-panel-${group.folder.id}`"
            class="grid transition-[grid-template-rows,opacity,visibility] duration-200 ease-out motion-reduce:transition-none"
            :class="
              isFolderExpanded(group.folder.id)
                ? 'grid-rows-[1fr] opacity-100 visible'
                : 'grid-rows-[0fr] opacity-0 invisible pointer-events-none'
            "
            :aria-hidden="!isFolderExpanded(group.folder.id)"
            :inert="!isFolderExpanded(group.folder.id)"
          >
            <div class="overflow-hidden min-h-0">
              <ul role="list" class="list-none flex flex-col ml-5 pt-1">
                <li
                  v-if="group.prompts.length === 0"
                  class="relative pl-4 py-0.5"
                >
                  <span
                    aria-hidden="true"
                    data-testid="tree-connector-last"
                    class="pointer-events-none absolute left-0 -top-1 h-[24px] [@media(pointer:coarse)]:h-[29px] w-3 border-l border-b border-[#323236]"
                  ></span>
                  <div
                    class="px-2.5 py-2 min-h-[34px] [@media(pointer:coarse)]:min-h-[44px] flex items-center justify-between gap-2 text-[11px] text-slate-400"
                  >
                    <span>No prompts yet</span>
                    <button
                      type="button"
                      class="text-accent-400 hover:text-accent-300 font-semibold cursor-pointer [@media(pointer:coarse)]:min-h-[44px] flex items-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500"
                      @click="$emit('create-prompt-in-folder', group.folder.id)"
                    >
                      + Add prompt
                    </button>
                  </div>
                </li>

                <template v-else>
                  <li
                    v-for="(p, index) in group.prompts"
                    :key="p.id"
                    class="relative pl-4 py-0.5"
                  >
                    <template v-if="index < group.prompts.length - 1">
                      <span
                        aria-hidden="true"
                        data-testid="tree-connector-trunk"
                        class="pointer-events-none absolute left-0 bottom-0 w-px bg-[#323236]"
                        :class="index === 0 ? '-top-1' : 'top-0'"
                      ></span>
                      <span
                        aria-hidden="true"
                        data-testid="tree-connector-branch"
                        class="pointer-events-none absolute left-px top-[19px] [@media(pointer:coarse)]:top-[24px] w-[11px] h-px bg-[#323236]"
                      ></span>
                    </template>
                    <span
                      v-else
                      aria-hidden="true"
                      data-testid="tree-connector-last"
                      class="pointer-events-none absolute left-0 w-3 border-l border-b border-[#323236]"
                      :class="
                        index === 0
                          ? '-top-1 h-[24px] [@media(pointer:coarse)]:h-[29px]'
                          : 'top-0 h-[20px] [@media(pointer:coarse)]:h-[25px]'
                      "
                    ></span>
                    <div
                      class="prompt-item-row relative group/item flex items-center border-l-2 transition-colors"
                      :class="
                        selectedId === p.id
                          ? 'border-accent-500 bg-surface-dark/70'
                          : 'border-transparent hover:bg-surface-dark/45'
                      "
                    >
                      <button
                        type="button"
                        :aria-current="selectedId === p.id ? 'page' : undefined"
                        class="flex-1 min-w-0 text-left px-2.5 py-2 [@media(pointer:coarse)]:min-h-[44px] cursor-pointer flex flex-col justify-center gap-0.5 select-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-[-2px]"
                        @click="onSelect(p)"
                      >
                        <div
                          class="flex justify-between items-center w-full gap-2"
                        >
                          <span
                            class="flex items-center gap-2 min-w-0"
                            :class="
                              group.folder.id !== '__unassigned__'
                                ? selectedId === p.id
                                  ? 'prompt-item-title-selected'
                                  : 'prompt-item-title-idle'
                                : ''
                            "
                          >
                            <Icon
                              name="ri:file-text-line"
                              class="text-sm shrink-0 transition-colors motion-reduce:transition-none"
                              :class="
                                selectedId === p.id
                                  ? 'text-accent-500'
                                  : 'text-slate-400 group-hover/item:text-slate-300'
                              "
                              aria-hidden="true"
                            />
                            <span
                              class="text-[13px] truncate leading-snug transition-colors"
                              :class="
                                selectedId === p.id
                                  ? 'font-semibold text-white'
                                  : 'font-medium text-slate-300 group-hover/item:text-white'
                              "
                            >
                              {{ p.name }}
                            </span>
                          </span>
                          <Icon
                            v-if="selectedId === p.id"
                            name="ri:checkbox-circle-fill"
                            data-testid="prompt-selected-icon"
                            class="text-accent-500 text-xs shrink-0 transition-opacity motion-reduce:transition-none"
                            :class="{
                              'prompt-selected-check-swappable':
                                group.folder.id !== '__unassigned__'
                            }"
                            aria-hidden="true"
                          />
                        </div>
                        <p
                          v-if="shouldShowDescription(p.description)"
                          data-testid="prompt-search-description"
                          class="text-[11px] text-slate-400 leading-snug truncate w-full pl-[22px]"
                        >
                          {{ p.description?.trim() }}
                        </p>
                      </button>

                      <button
                        v-if="group.folder.id !== '__unassigned__'"
                        type="button"
                        :aria-label="`Move ${p.name} to another folder`"
                        title="Move to..."
                        :data-testid="`prompt-move-${p.id}`"
                        class="prompt-move-btn w-7 h-7 [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:min-w-[44px] flex items-center justify-center text-slate-400 hover:text-accent-400 hover:bg-surface-panel/80 transition-all motion-reduce:transition-none cursor-pointer shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-[-2px]"
                        @click.stop="$emit('move-prompt', p)"
                      >
                        <Icon
                          name="ri:folder-transfer-line"
                          class="text-xs"
                          aria-hidden="true"
                        />
                      </button>
                    </div>
                  </li>
                </template>
              </ul>
            </div>
          </div>
        </section>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue';
import type { PromptFolder, PromptPreset } from '../../types/clipper';
import {
  formatContentModeLabel,
  groupPresetsByContentMode,
  groupPromptsByFolder,
  normalizeContentMode,
  type PromptFolderGroup
} from '../../utils/promptPresets';

const COLLAPSE_STORAGE_KEY = 'yonru_prompt_folder_collapsed_v1';
const PRESETS_FOLDER_KEY = '__presets__';

export interface PromptTemplateItem {
  id: string;
  name: string;
  description?: string;
  prompt?: string;
  numHooks?: number;
  autoHooks?: boolean;
  folderId?: string;
}

interface Props {
  presets?: readonly PromptPreset[];
  folders?: readonly PromptFolder[];
  prompts: PromptTemplateItem[];
  selectedId: string | null;
  selectedPresetId?: string | null;
  searchQuery?: string;
  isLoading?: boolean;
  errorMessage?: string | null;
}

const props = withDefaults(defineProps<Props>(), {
  presets: () => [],
  folders: () => [],
  selectedPresetId: null,
  searchQuery: '',
  isLoading: false,
  errorMessage: null
});

const emit = defineEmits<{
  'update:searchQuery': [val: string];
  select: [prompt: PromptTemplateItem];
  'select-preset': [preset: PromptPreset];
  'create-folder': [];
  'rename-folder': [folder: PromptFolder];
  'delete-folder': [folder: PromptFolder];
  'create-prompt-in-folder': [folderId: string];
  'move-prompt': [prompt: PromptTemplateItem];
  retry: [];
}>();

const presetsPanelId = useId();
const folderPanelPrefix = useId();
const collapsedFolders = ref<Record<string, boolean>>({});

function loadCollapsedState() {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const raw = window.localStorage.getItem(COLLAPSE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const clean: Record<string, boolean> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === 'boolean') {
          clean[key] = value;
        }
      }
      collapsedFolders.value = clean;
    }
  } catch {
    collapsedFolders.value = {};
  }
}

function saveCollapsedState() {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      COLLAPSE_STORAGE_KEY,
      JSON.stringify(collapsedFolders.value)
    );
  } catch {
    // Ignore storage write errors
  }
}

onMounted(() => {
  loadCollapsedState();
});

const normalizedQuery = computed(() =>
  (props.searchQuery || '').trim().toLowerCase()
);

function isFolderExpanded(folderKey: string): boolean {
  if (normalizedQuery.value) {
    return true;
  }
  return !collapsedFolders.value[folderKey];
}

function toggleFolder(folderKey: string) {
  collapsedFolders.value = {
    ...collapsedFolders.value,
    [folderKey]: !collapsedFolders.value[folderKey]
  };
  saveCollapsedState();
}

const filteredPresets = computed(() => {
  const query = normalizedQuery.value;
  if (!query) return [...props.presets];
  if ('presets'.includes(query)) {
    return [...props.presets];
  }
  return props.presets.filter(preset => {
    const nameMatch = preset.name.toLowerCase().includes(query);
    const descMatch = preset.description.toLowerCase().includes(query);
    const idMatch = preset.id.toLowerCase().includes(query);
    const modeSlug = normalizeContentMode(preset.content_mode);
    const modeLabel = formatContentModeLabel(modeSlug).toLowerCase();
    return (
      nameMatch ||
      descMatch ||
      idMatch ||
      modeSlug.includes(query) ||
      modeLabel.includes(query)
    );
  });
});

const presetModeGroups = computed(() =>
  groupPresetsByContentMode(filteredPresets.value)
);

const allCustomGroups = computed<PromptFolderGroup[]>(() =>
  groupPromptsByFolder(
    props.folders,
    props.prompts.map(p => ({
      id: p.id,
      name: p.name,
      description: p.description ?? '',
      prompt: p.prompt,
      numHooks: p.numHooks,
      autoHooks: p.autoHooks,
      folderId: p.folderId
    })),
    { includeEmptyFolders: true }
  )
);

const filteredCustomGroups = computed<PromptFolderGroup[]>(() => {
  const query = normalizedQuery.value;
  if (!query) return allCustomGroups.value;
  const matched: PromptFolderGroup[] = [];
  for (const group of allCustomGroups.value) {
    const folderMatch = group.folder.name.toLowerCase().includes(query);
    if (folderMatch) {
      matched.push(group);
      continue;
    }
    const matchingPrompts = group.prompts.filter(p => {
      const nameMatch = (p.name || '').toLowerCase().includes(query);
      const descMatch = (p.description || '').toLowerCase().includes(query);
      return nameMatch || descMatch;
    });
    if (matchingPrompts.length > 0) {
      matched.push({ folder: group.folder, prompts: matchingPrompts });
    }
  }
  return matched;
});

const filteredPrompts = computed(() =>
  filteredCustomGroups.value.flatMap(g => g.prompts)
);

function isPresetSelected(presetId: string): boolean {
  return props.selectedPresetId === presetId && !props.selectedId;
}

function shouldShowDescription(description?: string): boolean {
  const query = normalizedQuery.value;
  if (!query) return false;
  const trimmed = (description || '').trim();
  if (!trimmed) return false;
  return trimmed.toLowerCase().includes(query);
}

function onSearchInput(e: Event) {
  emit('update:searchQuery', (e.target as HTMLInputElement).value);
}

function clearSearch() {
  emit('update:searchQuery', '');
}

function onSelect(prompt: PromptTemplateItem) {
  emit('select', prompt);
}

defineExpose({
  filteredPrompts,
  filteredPresets,
  filteredCustomGroups,
  toggleFolder
});
</script>

<style scoped>
.folder-actions {
  position: absolute;
  right: 0.375rem;
  top: 50%;
  transform: translateY(-50%);
  opacity: 0;
  pointer-events: none;
}

.folder-row:has(:focus-visible) {
  background-color: rgb(9 9 11 / 0.6);
}

.folder-row:hover .folder-actions,
.folder-row:has(:focus-visible) .folder-actions {
  opacity: 1;
  pointer-events: auto;
}

.folder-row:hover .folder-count-swappable,
.folder-row:has(:focus-visible) .folder-count-swappable {
  opacity: 0;
}

.folder-row:hover .folder-name-swappable,
.folder-row:has(:focus-visible) .folder-name-swappable {
  padding-right: 4.25rem;
}

.prompt-move-btn {
  position: absolute;
  right: 0.25rem;
  top: 0.1875rem;
  opacity: 0;
  pointer-events: none;
}

.prompt-item-row:hover .prompt-move-btn,
.prompt-item-row:has(:focus-visible) .prompt-move-btn {
  opacity: 1;
  pointer-events: auto;
}

.prompt-item-row:hover .prompt-selected-check-swappable,
.prompt-item-row:has(:focus-visible) .prompt-selected-check-swappable {
  opacity: 0;
}

.prompt-item-row:hover .prompt-item-title-idle,
.prompt-item-row:has(:focus-visible) .prompt-item-title-idle {
  padding-right: 1.625rem;
}

.prompt-item-row:hover .prompt-item-title-selected,
.prompt-item-row:has(:focus-visible) .prompt-item-title-selected {
  padding-right: 0.375rem;
}

@media (pointer: coarse) {
  .folder-actions {
    position: static;
    transform: none;
    opacity: 1;
    pointer-events: auto;
    padding-right: 0.25rem;
  }

  .folder-row:hover .folder-count-swappable,
  .folder-row:has(:focus-visible) .folder-count-swappable {
    opacity: 1;
  }

  .folder-row:hover .folder-name-swappable,
  .folder-row:has(:focus-visible) .folder-name-swappable {
    padding-right: 0;
  }

  .prompt-move-btn {
    position: static;
    opacity: 1;
    pointer-events: auto;
  }

  .prompt-item-row:hover .prompt-selected-check-swappable,
  .prompt-item-row:has(:focus-visible) .prompt-selected-check-swappable {
    opacity: 1;
  }

  .prompt-item-row:hover .prompt-item-title-idle,
  .prompt-item-row:has(:focus-visible) .prompt-item-title-idle,
  .prompt-item-row:hover .prompt-item-title-selected,
  .prompt-item-row:has(:focus-visible) .prompt-item-title-selected {
    padding-right: 0;
  }
}
</style>
