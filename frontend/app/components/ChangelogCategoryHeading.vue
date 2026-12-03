<template>
  <h3
    :id="id"
    class="changelog-category-header flex items-center gap-2 text-sm sm:text-base font-semibold tracking-tight mt-6 pt-5 border-t border-surface-border/70 mb-3"
  >
    <Icon
      v-if="categoryMeta.icon"
      :name="categoryMeta.icon"
      :class="categoryMeta.iconColor"
      class="text-base shrink-0"
      aria-hidden="true"
    />
    <span
      class="changelog-category-title font-semibold tracking-tight text-white"
    >
      <slot />
    </span>
  </h3>
</template>

<script setup lang="ts">
import { computed } from 'vue';

const props = defineProps<{
  id?: string;
}>();

interface CategoryConfig {
  icon?: string;
  iconColor?: string;
}

const categoryMeta = computed<CategoryConfig>(() => {
  const headingId = (props.id || '').toLowerCase();

  // Features category icon (per ADR 0025 category taxonomy)
  if (headingId.includes('feature') || headingId.includes('new')) {
    return {
      icon: 'lucide:sparkles',
      iconColor: 'text-accent-400'
    };
  }

  // Improvements / Performance category icon
  if (
    headingId.includes('improve') ||
    headingId.includes('perf') ||
    headingId.includes('enhanc')
  ) {
    return {
      icon: 'lucide:wrench',
      iconColor: 'text-sky-400'
    };
  }

  // Bug Fixes category icon
  if (headingId.includes('fix') || headingId.includes('bug')) {
    return {
      icon: 'lucide:bug',
      iconColor: 'text-rose-400'
    };
  }

  // Fallback for standard headings
  return {};
});
</script>

<style scoped>
/* Omit top divider on the first category heading even when preceded by an intro paragraph */
.changelog-category-header:first-of-type {
  margin-top: 0;
  padding-top: 0;
  border-top-width: 0;
}

/* Keep clear breathing room between an intro description and the first category section */
.changelog-category-header:first-of-type:not(:first-child) {
  margin-top: 1.75rem;
}
</style>
