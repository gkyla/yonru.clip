<template>
  <!-- Section 3: Workspace (Zero-Shift Anchor & Horizontal Unfold) -->
  <div class="flex flex-col shrink-0 relative w-full">
    <!-- Shared Separator / Header Slot (Fixed 20px Height + 8px Bottom Margin) -->
    <div
      data-testid="workspace-section-header"
      class="relative h-5 mb-2 flex items-center w-full shrink-0"
    >
      <div
        aria-hidden="true"
        class="absolute inset-y-0 left-0 w-10 flex items-center justify-center transition-opacity motion-reduce:transition-none pointer-events-none"
        :class="
          isCollapsed
            ? 'opacity-100 duration-150 delay-75'
            : 'opacity-0 duration-80'
        "
      >
        <span
          data-testid="workspace-collapsed-divider"
          class="w-7 border-t border-white/[0.08]"
        ></span>
      </div>

      <div
        data-testid="workspace-expanded-header"
        :aria-hidden="isCollapsed ? 'true' : undefined"
        class="absolute inset-y-0 -inset-x-3 flex items-center gap-2 overflow-hidden whitespace-nowrap transition-[opacity,transform] ease-in-out motion-reduce:transition-none motion-reduce:transform-none"
        :class="
          isCollapsed
            ? 'opacity-0 duration-80 -translate-x-1 pointer-events-none'
            : 'opacity-100 duration-200 delay-75 translate-x-0 pointer-events-auto'
        "
      >
        <span
          data-testid="workspace-header-leading-line"
          aria-hidden="true"
          class="w-3.5 shrink-0 border-t border-white/[0.08]"
        ></span>
        <span
          class="text-[11px] font-medium text-white/50 shrink-0 leading-none"
          >Workspace</span
        >
        <span
          data-testid="workspace-header-trailing-line"
          aria-hidden="true"
          class="flex-1 border-t border-white/[0.08]"
        ></span>
      </div>
    </div>

    <!-- Unified Workspace Card Container -->
    <div class="relative group w-full">
      <!-- Case 1: Active Job Processing -->
      <div
        v-if="isProcessing"
        data-testid="workspace-processing-row"
        class="flex items-start bg-transparent transition-colors duration-200 motion-reduce:transition-none"
        :class="rowLayoutClass"
      >
        <!-- Stationary Left Anchor -->
        <div
          class="w-10 h-10 shrink-0 flex items-center justify-center text-amber-400"
        >
          <Icon
            name="lucide:loader-2"
            class="text-lg animate-spin motion-reduce:animate-none text-amber-400"
            aria-hidden="true"
          />
        </div>

        <!-- Right Details (Horizontal Unfold) -->
        <div
          class="overflow-hidden whitespace-nowrap transition-all ease-in-out motion-reduce:transition-none min-w-0 flex-1"
          :class="unfoldContentClass"
        >
          <div class="flex flex-col justify-center min-w-0">
            <p
              class="text-[11px] font-medium leading-[14px] text-amber-400 truncate"
            >
              {{ workspaceView.eyebrow }}
            </p>
            <p
              class="text-[13px] font-medium leading-[17px] text-white truncate"
            >
              {{ workspaceView.title }}
            </p>
            <p class="text-[11px] leading-[14px] text-white/50 truncate">
              {{ workspaceView.subtitle }}
            </p>
          </div>
        </div>
      </div>

      <!-- Case 2: Continue Editing / Last Accessed Clip Available -->
      <button
        v-else-if="hasLastClip"
        type="button"
        data-testid="workspace-clip-button"
        :disabled="isCurrentClipActive"
        :aria-current="isCurrentClipActive ? 'page' : undefined"
        :aria-label="isCollapsed ? collapsedClipAriaLabel : undefined"
        class="peer [@media(pointer:coarse)]:min-h-[44px] flex items-start bg-transparent transition-[background-color,color,padding-left] duration-200 motion-reduce:transition-none text-left focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-accent-500"
        :class="[
          isCurrentClipActive
            ? 'cursor-not-allowed'
            : 'cursor-pointer hover:bg-white/[0.04]',
          clipRowLayoutClass
        ]"
        @click="isCurrentClipActive ? null : $emit('continue-editing')"
      >
        <!-- Media Anchor Wrapper (Stationary 40x40 Rail Column) -->
        <div
          class="w-10 h-10 shrink-0 bg-[#141419] overflow-hidden border border-white/[0.08] relative flex items-center justify-center transition-colors duration-200 motion-reduce:transition-none"
          :class="
            !isCurrentClipActive ? 'group-hover:border-accent-500/40' : ''
          "
        >
          <img
            v-if="lastClipThumbnail"
            :src="lastClipThumbnail"
            width="40"
            height="40"
            class="w-full h-full object-cover"
            alt="Clip Thumbnail"
            @error="$emit('thumbnail-error')"
          />
          <Icon
            v-else
            name="lucide:clapperboard"
            class="text-base text-white/60"
            aria-hidden="true"
          />
        </div>

        <!-- Right Details (Horizontal Unfold) -->
        <div
          class="overflow-hidden whitespace-nowrap transition-all ease-in-out motion-reduce:transition-none min-w-0 flex-1"
          :class="[unfoldContentClass, isCollapsed ? 'pl-0' : 'pl-2.5']"
        >
          <div class="flex flex-col justify-center min-w-0">
            <p
              class="text-[11px] font-medium leading-[14px] text-accent-500 truncate"
            >
              {{ workspaceView.eyebrow }}
            </p>
            <p
              class="text-[13px] font-medium leading-[17px] text-white truncate"
            >
              {{ workspaceView.title }}
            </p>
            <p class="text-[11px] leading-[14px] text-white/50 truncate">
              {{ workspaceView.subtitle }}
            </p>
          </div>
        </div>
      </button>

      <!-- Case 3: Empty State (No Recent Clip) -->
      <div
        v-else
        data-testid="workspace-empty-row"
        class="flex items-start bg-transparent"
        :class="rowLayoutClass"
      >
        <!-- Media Anchor -->
        <div
          class="w-10 h-10 shrink-0 flex items-center justify-center text-white/40"
        >
          <Icon name="lucide:clapperboard" class="text-lg" aria-hidden="true" />
        </div>

        <!-- Right Details (Horizontal Unfold) -->
        <div
          class="overflow-hidden whitespace-nowrap transition-all ease-in-out motion-reduce:transition-none min-w-0 flex-1"
          :class="unfoldContentClass"
        >
          <div class="flex flex-col justify-center min-h-[40px] min-w-0">
            <p
              class="text-[13px] font-medium leading-[18px] text-white/60 truncate"
            >
              {{ workspaceView.title }}
            </p>
            <p class="text-[11px] leading-[15px] text-white/50 truncate">
              {{ workspaceView.subtitle }}
            </p>
          </div>
        </div>
      </div>

      <!-- Collapsed Flyout Tooltip (Keyboard & Hover Accessible, Matches Changelog Style) -->
      <div
        v-if="isCollapsed"
        data-testid="workspace-collapsed-tooltip"
        aria-hidden="true"
        class="absolute left-full top-1/2 -translate-y-1/2 ml-3 bg-[#121216] border border-white/15 rounded-lg py-1.5 px-2.5 text-white shadow-xl opacity-0 pointer-events-none group-hover:opacity-100 peer-focus-visible:opacity-100 transition-all motion-reduce:transition-none motion-reduce:transform-none translate-x-1 group-hover:translate-x-0 peer-focus-visible:translate-x-0 z-[100] w-max max-w-[220px] flex flex-col items-start gap-0.5"
      >
        <span
          v-if="workspaceView.eyebrow"
          class="text-[10px] font-medium leading-tight"
          :class="workspaceView.eyebrowClass"
        >
          {{ workspaceView.eyebrow }}
        </span>
        <span
          class="text-[11px] font-semibold leading-tight max-w-full truncate"
          :class="workspaceView.tooltipTitleClass"
        >
          {{ workspaceView.title }}
        </span>
        <span
          class="text-[10px] leading-tight text-white/50 max-w-full truncate"
        >
          {{ workspaceView.subtitle }}
        </span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { CachedVideo, LastAccessedClip } from '~/types/clipper';

const props = defineProps<{
  isCollapsed: boolean;
  isProcessing: boolean;
  processingTitle?: string;
  processingStatus?: string;
  lastClip?: Partial<LastAccessedClip> | null;
  lastVideo?: Partial<CachedVideo> | null;
  lastClipThumbnail?: string | null;
  isCurrentClipActive: boolean;
}>();

defineEmits<{
  (e: 'continue-editing' | 'thumbnail-error'): void;
}>();

const rowLayoutClass = computed(() =>
  props.isCollapsed
    ? 'w-10 h-10 p-0 overflow-visible'
    : 'w-full py-1.5 -my-1.5 pr-2.5 overflow-hidden'
);

const clipRowLayoutClass = computed(() =>
  props.isCollapsed
    ? 'w-10 h-10 p-0 overflow-visible'
    : 'w-full py-1.5 -my-1.5 px-2.5 overflow-hidden'
);

const unfoldContentClass = computed(() =>
  props.isCollapsed
    ? 'max-w-0 opacity-0 duration-80 -translate-x-1 pointer-events-none'
    : 'max-w-[460px] opacity-100 duration-200 delay-75 translate-x-0'
);

const hasLastClip = computed(() =>
  Boolean(props.lastClip && (props.lastVideo || props.lastClip.video_title))
);

const workspaceView = computed(() => {
  if (props.isProcessing) {
    return {
      eyebrow: 'Active job',
      eyebrowClass: 'text-amber-400',
      title: props.processingTitle || 'Processing video',
      subtitle: props.processingStatus || 'Working',
      tooltipTitleClass: 'text-white'
    };
  }
  if (hasLastClip.value) {
    return {
      eyebrow: props.isCurrentClipActive ? 'Editing now' : 'Continue editing',
      eyebrowClass: 'text-accent-500',
      title: props.lastClip?.theme || props.lastClip?.title || 'Untitled Clip',
      subtitle:
        props.lastClip?.video_title ||
        props.lastVideo?.title ||
        'Untitled Video',
      tooltipTitleClass: 'text-white'
    };
  }
  return {
    eyebrow: null,
    eyebrowClass: '',
    title: 'No recent clip',
    subtitle: 'Open a clip to begin',
    tooltipTitleClass: 'text-white/70'
  };
});

const collapsedClipAriaLabel = computed(
  () =>
    `${workspaceView.value.eyebrow}: ${workspaceView.value.title}, ${workspaceView.value.subtitle}`
);
</script>
