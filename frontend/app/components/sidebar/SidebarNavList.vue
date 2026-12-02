<template>
  <!-- Section 2: Main Navigation Items & Persistent Single Active Indicator -->
  <div class="flex flex-col shrink-0">
    <!-- Navigation Buttons Stack -->
    <div class="relative flex flex-col gap-2 w-full">
      <!-- Persistent Single Sliding Active Indicator -->
      <Transition name="nav-indicator-fade">
        <span
          v-if="activeNavIndex >= 0"
          data-testid="sidebar-nav-active-indicator"
          aria-hidden="true"
          class="sidebar-nav-active-indicator absolute -left-3 w-0.5 bg-accent-500 transition-all duration-300 ease-[cubic-bezier(0.25,1,0.5,1)] motion-reduce:transition-none pointer-events-none z-10"
          :style="activeIndicatorStyle"
        ></span>
      </Transition>

      <!-- Persistent Navigation Item Hitboxes -->
      <div
        v-for="item in navItemsConfig"
        :key="item.id"
        class="relative group w-full"
      >
        <button
          type="button"
          class="peer h-10 [@media(pointer:coarse)]:min-h-[44px] flex items-center rounded-xl transition-colors duration-200 motion-reduce:transition-none cursor-pointer w-full overflow-hidden focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-accent-500"
          :class="[
            activeView === item.id
              ? 'bg-transparent text-white font-semibold'
              : 'text-white/70 font-medium hover:text-white hover:bg-white/[0.04]'
          ]"
          :aria-current="activeView === item.id ? 'page' : undefined"
          :aria-label="isCollapsed ? item.label : undefined"
          :title="isCollapsed ? item.label : undefined"
          @click="$emit('navigate', item.id)"
        >
          <!-- 40px Stationary Icon Hitbox -->
          <div
            class="w-10 h-10 shrink-0 flex items-center justify-center relative"
          >
            <Icon
              :name="item.icon"
              class="text-lg group-hover:scale-105 transition-transform motion-reduce:transition-none motion-reduce:transform-none"
              :class="
                activeView === item.id
                  ? 'text-accent-500'
                  : 'text-white/70 group-hover:text-white'
              "
              aria-hidden="true"
            />
            <div
              v-if="item.id === 'settings' && isAnyPrerequisiteMissing"
              class="absolute top-2 right-2 w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse-amber"
              title="Prerequisite setup requires attention in Settings"
            ></div>
          </div>

          <!-- Horizontally Collapsing Label -->
          <div
            class="overflow-hidden whitespace-nowrap transition-all ease-in-out motion-reduce:transition-none min-w-0"
            :class="
              isCollapsed
                ? 'max-w-0 opacity-0 duration-80 -translate-x-1 pointer-events-none'
                : 'max-w-[160px] opacity-100 duration-200 delay-75 translate-x-0'
            "
          >
            <span class="text-sm pr-3">{{ item.label }}</span>
          </div>
        </button>

        <!-- Collapsed Flyout Tooltip -->
        <div
          v-if="isCollapsed"
          class="absolute left-full top-1/2 -translate-y-1/2 ml-3 bg-[#121216] border border-white/10 backdrop-blur-md rounded-lg py-1 px-2.5 text-[10px] font-bold text-white shadow-xl opacity-0 pointer-events-none group-hover:opacity-100 peer-focus-visible:opacity-100 transition-all motion-reduce:transition-none motion-reduce:transform-none translate-x-1 group-hover:translate-x-0 peer-focus-visible:translate-x-0 z-[100] whitespace-nowrap"
        >
          {{ item.label }}
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{
  isCollapsed: boolean;
  activeView: string;
  isAnyPrerequisiteMissing?: boolean;
}>();

defineEmits<{
  (e: 'navigate', view: string): void;
}>();

const navItemsConfig = [
  { id: 'home', label: 'Home', icon: 'lucide:home' },
  { id: 'prompts', label: 'Prompts', icon: 'carbon:prompt-template' },
  { id: 'docs', label: 'Documentation', icon: 'lucide:book-open' },
  { id: 'settings', label: 'Settings', icon: 'lucide:settings' }
] as const;

const activeNavIndex = computed(() => {
  return navItemsConfig.findIndex(item => item.id === props.activeView);
});

const activeIndicatorStyle = computed<Record<string, string | number>>(() => ({
  top: `${activeNavIndex.value * 48 + 5}px`,
  height: '30px',
  '--nav-active-index': activeNavIndex.value
}));
</script>

<style scoped>
@media (pointer: coarse) {
  .sidebar-nav-active-indicator {
    top: calc(var(--nav-active-index) * 52px + 7px) !important;
    height: 30px !important;
  }
}

@keyframes pulse-amber {
  0%,
  100% {
    transform: scale(1);
    opacity: 1;
    box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.7);
  }
  50% {
    transform: scale(1.2);
    opacity: 0.7;
    box-shadow: 0 0 0 4px rgba(245, 158, 11, 0);
  }
}
.animate-pulse-amber {
  animation: pulse-amber 2s infinite;
}

@keyframes nav-indicator-fade-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.sidebar-nav-active-indicator {
  animation: nav-indicator-fade-in 280ms ease-out 40ms backwards;
}

.nav-indicator-fade-leave-active {
  animation: none;
  transition: opacity 200ms ease-in;
}

.nav-indicator-fade-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .animate-pulse-amber {
    animation: none;
  }

  .sidebar-nav-active-indicator {
    animation: none;
  }

  .nav-indicator-fade-leave-active {
    transition: none;
  }
}
</style>
