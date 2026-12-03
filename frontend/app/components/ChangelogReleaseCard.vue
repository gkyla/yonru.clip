<template>
  <article
    :id="anchorId"
    tabindex="-1"
    class="relative scroll-mt-16 lg:scroll-mt-8 grid grid-cols-1 md:grid-cols-[136px_minmax(0,1fr)] gap-3 md:gap-6 items-start group focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500/70 focus-visible:outline-offset-4"
  >
    <!-- Left Meta Column (Borderless Version, Status, Badge, Date) -->
    <div
      data-testid="release-meta-column"
      class="flex flex-row flex-wrap md:flex-col items-baseline md:items-end justify-between md:justify-start gap-x-3 gap-y-1.5 md:sticky md:top-6 self-start md:text-right pt-1"
    >
      <div
        class="flex flex-wrap md:flex-col items-baseline md:items-end gap-x-3 gap-y-1.5"
      >
        <!-- Version Link or Plain Heading Text -->
        <component
          :is="safeReleaseUrl ? 'a' : 'span'"
          :href="safeReleaseUrl || undefined"
          :target="safeReleaseUrl ? '_blank' : undefined"
          :rel="safeReleaseUrl ? 'noopener noreferrer' : undefined"
          data-testid="release-meta-version"
          class="text-base sm:text-lg font-bold tracking-tight tabular-nums inline-flex items-center gap-1 transition-colors group/ver"
          :class="[
            index === 0 || release.isAvailableUpdate
              ? 'text-accent-400'
              : 'text-white',
            safeReleaseUrl
              ? 'hover:text-accent-300 hover:underline underline-offset-4 cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2'
              : ''
          ]"
        >
          <span>v{{ release.version }}</span>
          <Icon
            v-if="safeReleaseUrl"
            name="lucide:external-link"
            class="text-[11px] opacity-60 group-hover/ver:opacity-100 shrink-0"
            aria-hidden="true"
          />
          <span v-if="safeReleaseUrl" class="sr-only">
            (View GitHub release)
          </span>
        </component>

        <!-- Available Update Status -->
        <span
          v-if="release.isAvailableUpdate"
          data-testid="release-meta-status"
          class="inline-flex items-center gap-1.5 text-xs font-medium text-accent-400"
        >
          <span
            class="w-1.5 h-1.5 rounded-full bg-accent-500 shrink-0"
            aria-hidden="true"
          ></span>
          <span>Available Update</span>
        </span>

        <!-- Installed Status -->
        <span
          v-if="release.isInstalled"
          data-testid="release-meta-status"
          class="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-300"
        >
          <span
            class="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
            aria-hidden="true"
          ></span>
          <span>Installed</span>
        </span>

        <!-- Curated Label (Latest suppressed when Installed is shown) -->
        <span
          v-if="displayBadge"
          data-testid="release-meta-badge"
          class="text-xs font-medium text-slate-300"
        >
          {{ displayBadge }}
        </span>
      </div>

      <!-- Release Date -->
      <time
        :datetime="release.date"
        data-testid="release-meta-date"
        class="text-xs text-slate-400 tabular-nums"
      >
        {{ formattedDate }}
      </time>
    </div>

    <!-- Right Column: Vertical Timeline Spine + Release Card -->
    <div class="relative pl-5 md:pl-7 min-w-0">
      <div
        aria-hidden="true"
        class="absolute left-0 top-3.5 w-px bg-surface-border pointer-events-none"
        :class="isLast ? 'bottom-6' : '-bottom-10'"
      ></div>

      <div
        aria-hidden="true"
        class="absolute left-0 top-3.5 -translate-x-1/2 z-10"
      >
        <div
          class="w-2.5 h-2.5 rounded-full border transition-colors"
          :class="
            index === 0 || release.isAvailableUpdate
              ? 'bg-accent-500 border-accent-400'
              : 'bg-surface-dark border-slate-500 group-hover:border-accent-500/70'
          "
        ></div>
      </div>

      <!-- Release Card -->
      <div
        data-testid="release-card"
        class="border bg-surface-panel overflow-hidden transition-colors"
        :class="
          release.isAvailableUpdate
            ? 'border-accent-500/40'
            : 'border-surface-border'
        "
      >
        <!-- Darker Title Header Band -->
        <div
          data-testid="release-card-header"
          class="flex items-center justify-between gap-3 px-5 py-4 sm:px-6 bg-surface-card border-b border-surface-border"
        >
          <h2
            class="text-lg sm:text-xl font-bold text-white tracking-tight leading-snug min-w-0"
          >
            {{ release.title }}
          </h2>

          <button
            type="button"
            data-testid="release-toggle-btn"
            :aria-expanded="isExpanded"
            :aria-controls="bodyId"
            :aria-label="
              isExpanded
                ? `Collapse release v${release.version}`
                : `Expand release v${release.version}`
            "
            :title="
              isExpanded ? 'Collapse release notes' : 'Expand release notes'
            "
            class="inline-flex items-center justify-center w-8 h-8 [@media(pointer:coarse)]:min-w-[44px] [@media(pointer:coarse)]:min-h-[44px] shrink-0 text-slate-400 hover:text-white active:text-accent-400 bg-surface-panel/60 hover:bg-surface-panel active:bg-surface-dark border border-surface-border hover:border-slate-500 transition-colors cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
            @click="emit('toggle')"
          >
            <Icon
              name="lucide:chevron-down"
              class="text-base transition-transform duration-300 ease-out motion-reduce:transition-none"
              :class="{ 'rotate-180': isExpanded }"
              aria-hidden="true"
            />
          </button>
        </div>

        <!-- Always-Mounted Markdown Body (Clamped Preview when Collapsed) -->
        <div
          :id="bodyId"
          ref="bodyRef"
          data-testid="release-card-body"
          class="release-card-body relative overflow-hidden px-5 py-5 sm:px-6 sm:py-6"
          :class="
            isExpanded
              ? 'release-card-body--expanded'
              : 'release-card-body--collapsed'
          "
          @focusin="handleBodyFocusIn"
        >
          <div class="changelog-content text-slate-300">
            <ChangelogMarkdownRenderer
              v-if="release.source === 'remote'"
              :markdown="release.rawBody || ''"
            />
            <ContentRenderer
              v-else
              :value="release"
              :components="{ h3: ChangelogCategoryHeading }"
            />
          </div>

          <Transition name="release-fade">
            <div
              v-if="!isExpanded"
              data-testid="release-card-fade"
              aria-hidden="true"
              class="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-surface-panel via-surface-panel/85 to-transparent"
            ></div>
          </Transition>
        </div>

        <!-- Collapsed Footer Expand Bar -->
        <Transition name="release-footer">
          <button
            v-if="!isExpanded"
            type="button"
            data-testid="release-expand-footer-btn"
            :aria-expanded="false"
            :aria-controls="bodyId"
            class="release-expand-footer-btn w-full flex items-center justify-center gap-1.5 px-5 py-2.5 [@media(pointer:coarse)]:min-h-[44px] border-t border-surface-border bg-surface-card/70 hover:bg-surface-card active:bg-surface-card text-xs font-medium text-slate-300 hover:text-accent-400 hover:underline underline-offset-4 transition-colors cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-[-2px]"
            @click="emit('expand')"
          >
            <span>Show full release notes</span>
            <span class="sr-only"> for v{{ release.version }}</span>
            <Icon
              name="lucide:chevron-down"
              class="text-sm"
              aria-hidden="true"
            />
          </button>
        </Transition>
      </div>
    </div>
  </article>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import ChangelogCategoryHeading from './ChangelogCategoryHeading.vue';
import ChangelogMarkdownRenderer from './ChangelogMarkdownRenderer.vue';
import type { ChangelogItem } from '~/composables/useChangelog';
import { sanitizeExternalUrl } from '~/utils/changelogMarkdown';

const props = defineProps<{
  release: ChangelogItem;
  index: number;
  isLast: boolean;
  anchorId: string;
  isExpanded: boolean;
  formattedDate: string;
}>();

const emit = defineEmits<{
  (e: 'toggle' | 'expand'): void;
}>();

const bodyId = computed(() => `${props.anchorId}-body`);

const safeReleaseUrl = computed(() =>
  sanitizeExternalUrl(props.release.githubReleaseUrl)
);

const displayBadge = computed<string | null>(() => {
  const trimmed = props.release.badge?.trim() || '';
  if (!trimmed) return null;
  if (props.release.isAvailableUpdate) return null;
  // Suppress redundant "Latest" text whenever Installed already marks this version.
  if (props.release.isInstalled && trimmed.toLowerCase() === 'latest') {
    return null;
  }
  return trimmed;
});

const COLLAPSED_PREVIEW_REM = 17.5;
const FALLBACK_CLEANUP_MS = 380;

const bodyRef = ref<HTMLElement | null>(null);
let activeCleanup: (() => void) | null = null;

function supportsNativeSizeAnimation(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('block-size', 'calc-size(auto, min(size, 17.5rem))')
  );
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function getCollapsedPreviewPx(): number {
  if (
    typeof document === 'undefined' ||
    typeof getComputedStyle !== 'function'
  ) {
    return COLLAPSED_PREVIEW_REM * 16;
  }
  const rootFontSize = parseFloat(
    getComputedStyle(document.documentElement).fontSize || '16'
  );
  const basePx =
    Number.isFinite(rootFontSize) && rootFontSize > 0 ? rootFontSize : 16;
  return COLLAPSED_PREVIEW_REM * basePx;
}

function clearFallbackAnimation(resetStyles: boolean): void {
  if (activeCleanup) {
    activeCleanup();
    activeCleanup = null;
  }
  if (resetStyles && bodyRef.value) {
    bodyRef.value.style.blockSize = '';
    bodyRef.value.style.maxBlockSize = '';
  }
}

watch(
  () => props.isExpanded,
  expanded => {
    const el = bodyRef.value;
    if (!el || supportsNativeSizeAnimation() || prefersReducedMotion()) {
      clearFallbackAnimation(true);
      return;
    }

    clearFallbackAnimation(false);

    const startHeight = el.getBoundingClientRect().height;
    const fullHeight = el.scrollHeight;
    const targetHeight = expanded
      ? fullHeight
      : Math.min(fullHeight, getCollapsedPreviewPx());

    if (Math.abs(targetHeight - startHeight) < 1) {
      clearFallbackAnimation(true);
      return;
    }

    el.style.maxBlockSize = 'none';
    el.style.blockSize = `${startHeight}px`;
    // Force reflow so the browser commits the starting block-size before transitioning.
    void el.offsetHeight;
    el.style.blockSize = `${targetHeight}px`;

    let finished = false;
    const finalize = () => {
      if (finished) return;
      finished = true;
      clearFallbackAnimation(true);
    };

    const onTransitionEnd = (event: TransitionEvent) => {
      if (
        event.target === el &&
        (event.propertyName === 'block-size' || event.propertyName === 'height')
      ) {
        finalize();
      }
    };

    el.addEventListener('transitionend', onTransitionEnd);
    const timer = setTimeout(finalize, FALLBACK_CLEANUP_MS);

    activeCleanup = () => {
      el.removeEventListener('transitionend', onTransitionEnd);
      clearTimeout(timer);
    };
  },
  { flush: 'pre' }
);

onBeforeUnmount(() => {
  clearFallbackAnimation(false);
});

function handleBodyFocusIn(): void {
  if (!props.isExpanded) {
    emit('expand');
  }
}
</script>

<style scoped>
.release-card-body {
  interpolate-size: allow-keywords;
  block-size: auto;
  transition: block-size 300ms cubic-bezier(0.22, 1, 0.36, 1);
}

.release-card-body--collapsed {
  max-block-size: 17.5rem;
}

@supports (block-size: calc-size(auto, min(size, 17.5rem))) {
  .release-card-body--collapsed {
    max-block-size: none;
    block-size: calc-size(auto, min(size, 17.5rem));
  }

  .release-card-body--expanded {
    block-size: auto;
    block-size: calc-size(auto, size);
  }
}

.release-fade-enter-active,
.release-fade-leave-active {
  transition: opacity 220ms ease;
}

.release-fade-enter-from,
.release-fade-leave-to {
  opacity: 0;
}

.release-footer-enter-active,
.release-footer-leave-active {
  overflow: hidden;
  max-block-size: 4rem;
  transition:
    opacity 180ms ease,
    max-block-size 220ms cubic-bezier(0.22, 1, 0.36, 1),
    padding-block 220ms cubic-bezier(0.22, 1, 0.36, 1),
    border-top-width 220ms cubic-bezier(0.22, 1, 0.36, 1);
}

.release-footer-enter-from,
.release-footer-leave-to {
  opacity: 0;
  max-block-size: 0;
  min-block-size: 0;
  padding-block: 0;
  border-top-width: 0;
}

@media (prefers-reduced-motion: reduce) {
  .release-card-body,
  .release-fade-enter-active,
  .release-fade-leave-active,
  .release-footer-enter-active,
  .release-footer-leave-active {
    transition: none;
  }
}

:deep(.changelog-content) {
  font-size: 0.9375rem;
  line-height: 1.7;
  max-width: 72ch;
}

:deep(.changelog-content p) {
  margin-top: 0;
  margin-bottom: 1.5rem;
  color: #e2e8f0;
  line-height: 1.7;
}

:deep(.changelog-content li p),
:deep(.changelog-content p:last-child) {
  margin-bottom: 0;
}

:deep(.changelog-content h3 a) {
  color: inherit;
  text-decoration: none;
  cursor: default;
  pointer-events: none;
}

:deep(.changelog-content ul) {
  list-style-type: none;
  padding-left: 0;
  margin-top: 0.25rem;
  margin-bottom: 1.25rem;
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
}

:deep(.changelog-content li) {
  position: relative;
  padding-left: 1.25rem;
  color: #cbd5e1;
}

:deep(.changelog-content li::before) {
  content: '';
  position: absolute;
  left: 0.2rem;
  top: 0.65rem;
  width: 5px;
  height: 5px;
  border-radius: 9999px;
  background-color: rgba(255, 255, 255, 0.38);
}

/* Clean sub-list indentation without vertical border lines per ADR 0027 */
:deep(.changelog-content ul ul) {
  position: relative;
  margin-top: 0.45rem;
  margin-bottom: 0.25rem;
  margin-left: 0;
  padding-left: 0.5rem;
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

:deep(.changelog-content ul ul li) {
  padding-left: 0.9rem;
  color: #cbd5e1;
  font-size: 0.875rem;
  line-height: 1.65;
}

:deep(.changelog-content ul ul li::before) {
  left: 0.1rem;
  top: 0.55rem;
  width: 4px;
  height: 4px;
  border-radius: 9999px;
  background-color: rgba(255, 255, 255, 0.45);
}

:deep(.changelog-content strong) {
  color: #ffffff;
  font-weight: 600;
}

:deep(.changelog-content p a),
:deep(.changelog-content li a) {
  color: #ffd700;
  text-decoration: underline;
  text-underline-offset: 3px;
}

:deep(.changelog-content p a:hover),
:deep(.changelog-content li a:hover) {
  color: #ffe033;
}

:deep(.changelog-content code) {
  background-color: rgba(255, 255, 255, 0.06);
  border: 1px solid #27272a;
  padding: 0.1rem 0.35rem;
  font-size: 0.8125rem;
  font-family: 'Fira Code', monospace;
  color: #ffe033;
}

:deep(.changelog-content pre code) {
  background-color: transparent;
  border: 0;
  padding: 0;
  font-size: inherit;
  color: inherit;
}
</style>
