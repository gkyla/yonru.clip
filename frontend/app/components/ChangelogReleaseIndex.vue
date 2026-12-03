<template>
  <div
    :data-testid="isRail ? 'release-index-rail' : 'release-index-bar'"
    :class="isRail ? 'flex flex-col' : 'flex items-center gap-2'"
  >
    <div v-if="isRail" class="text-xs font-semibold text-slate-400 mb-1.5">
      Releases
    </div>

    <button
      v-if="isRail"
      type="button"
      data-testid="changelog-toggle-all-btn"
      :aria-expanded="allExpanded"
      class="w-full text-left text-xs font-medium text-slate-400 hover:text-accent-400 hover:underline underline-offset-4 active:text-accent-300 pb-2.5 mb-2.5 [@media(pointer:coarse)]:min-h-[44px] border-b border-surface-border transition-colors cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
      @click="emit('toggle-all')"
    >
      {{ allExpanded ? 'Collapse all' : 'Expand all' }}
    </button>

    <nav
      ref="navRef"
      :aria-label="isRail ? 'Releases index' : 'Quick release jump'"
      class="changelog-scrollspy-nav"
      :class="
        isRail
          ? 'border-l border-surface-border'
          : 'flex-1 min-w-0 overflow-x-auto'
      "
    >
      <ul :class="isRail ? 'flex flex-col' : 'flex items-center gap-1'">
        <li
          v-for="item in items"
          :key="item.key"
          :class="{ 'shrink-0': !isRail }"
        >
          <a
            :href="`#${item.anchorId}`"
            :data-testid="
              isRail
                ? `release-index-link-${item.version}`
                : `release-index-bar-link-${item.version}`
            "
            :aria-current="activeKey === item.key ? 'true' : undefined"
            class="text-xs tabular-nums transition-colors cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-[-2px]"
            :class="[
              isRail
                ? 'changelog-rail-link -ml-px flex items-center justify-between gap-2 pl-3 pr-2 py-1.5 [@media(pointer:coarse)]:min-h-[44px] border-l-2 border-transparent text-slate-400 hover:text-white hover:bg-surface-dark/40 active:text-accent-300'
                : 'changelog-bar-link inline-flex items-center gap-1.5 px-2.5 py-2 [@media(pointer:coarse)]:min-h-[44px] border-b-2 border-transparent text-slate-400 hover:text-white hover:bg-surface-dark/40 active:text-accent-300 whitespace-nowrap',
              {
                'target-current': !usesNativeScrollSpy && activeKey === item.key
              }
            ]"
            @click.prevent="emit('select', item.key)"
          >
            <span>v{{ item.version }}</span>
            <template v-if="item.isAvailableUpdate">
              <span
                class="w-1.5 h-1.5 rounded-full bg-accent-500 shrink-0"
                aria-hidden="true"
              ></span>
              <span class="sr-only"> (Available Update)</span>
            </template>
            <template v-else-if="item.isInstalled">
              <span
                class="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
                aria-hidden="true"
              ></span>
              <span class="sr-only"> (Installed)</span>
            </template>
          </a>
        </li>
      </ul>
    </nav>

    <button
      v-if="!isRail"
      type="button"
      data-testid="changelog-toggle-all-bar-btn"
      :aria-expanded="allExpanded"
      class="shrink-0 pl-2.5 border-l border-surface-border [@media(pointer:coarse)]:min-h-[44px] py-2 text-xs font-medium text-slate-400 hover:text-accent-400 hover:underline underline-offset-4 active:text-accent-300 whitespace-nowrap transition-colors cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
      @click="emit('toggle-all')"
    >
      {{ allExpanded ? 'Collapse all' : 'Expand all' }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import type { ChangelogNavItem } from '~/composables/useChangelogNavigation';

const props = withDefaults(
  defineProps<{
    items: ChangelogNavItem[];
    activeKey: string;
    allExpanded: boolean;
    variant: 'rail' | 'bar';
    usesNativeScrollSpy?: boolean;
  }>(),
  {
    usesNativeScrollSpy: false
  }
);

const emit = defineEmits<{
  (e: 'select', key: string): void;
  (e: 'toggle-all'): void;
  (
    e: 'register-nav',
    el: HTMLElement | null,
    prevEl?: HTMLElement | null
  ): void;
}>();

const isRail = computed(() => props.variant === 'rail');
const navRef = ref<HTMLElement | null>(null);

onMounted(() => {
  emit('register-nav', navRef.value, null);
});

onBeforeUnmount(() => {
  emit('register-nav', null, navRef.value);
});
</script>

<style scoped>
.changelog-scrollspy-nav {
  scroll-target-group: auto;
}

/* Combine native :target-current with class fallback inside :is() so unsupported browsers still apply .target-current */
.changelog-rail-link:is(:target-current, .target-current) {
  border-left-color: #ffd700;
  color: #ffffff;
  font-weight: 600;
}

.changelog-bar-link:is(:target-current, .target-current) {
  border-bottom-color: #ffd700;
  color: #ffffff;
  font-weight: 600;
}
</style>
