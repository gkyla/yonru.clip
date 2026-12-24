<template>
  <div class="w-full min-w-0 max-w-6xl z-10 flex flex-col mt-6 mb-16 gap-5">
    <!-- Header Section -->
    <header
      class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 min-w-0 mb-3"
    >
      <div>
        <div class="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 mb-1.5">
          <h1 class="text-3xl font-bold tracking-tight text-white">
            Changelog
          </h1>
          <span
            data-testid="changelog-installed-version"
            class="text-sm font-normal text-slate-400 tabular-nums whitespace-nowrap"
          >
            (installed v{{ installedVersion }})
          </span>
        </div>
        <p class="text-slate-400 text-sm">
          Follow the progress and new capabilities of Yonru Clip as we evolve
          the platform.
        </p>
      </div>

      <!-- Quick Actions -->
      <div class="flex flex-wrap items-center gap-2.5 shrink-0">
        <button
          type="button"
          data-testid="changelog-refresh-btn"
          class="inline-flex items-center gap-2 px-3.5 py-2 min-h-[44px] sm:min-h-[36px] rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-white text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/70"
          :disabled="isRefreshing"
          @click="handleCheckForUpdates()"
        >
          <Icon
            name="lucide:refresh-cw"
            class="text-sm text-slate-300"
            :class="{ 'animate-spin text-accent-400': isRefreshing }"
            aria-hidden="true"
          />
          <span>{{ isRefreshing ? 'Checking...' : 'Check for Updates' }}</span>
        </button>

        <a
          href="https://github.com/gkyla/yonru.clip/releases"
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-2 px-3.5 py-2 min-h-[44px] sm:min-h-[36px] rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-white text-xs font-medium transition-colors cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/70"
        >
          <Icon
            name="lucide:github"
            class="text-base text-slate-300 group-hover:text-white transition-colors"
            aria-hidden="true"
          />
          <span>GitHub Releases</span>
          <Icon
            name="lucide:external-link"
            class="text-xs text-slate-400 group-hover:text-white transition-colors"
            aria-hidden="true"
          />
        </a>
      </div>
    </header>

    <!-- Non-blocking Offline Notice -->
    <div
      v-if="isOffline && remoteError"
      data-testid="remote-offline-notice"
      role="status"
      class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl bg-amber-500/[0.08] border border-amber-500/25 text-amber-200 text-xs"
    >
      <div class="flex items-center gap-2.5">
        <Icon
          name="lucide:wifi-off"
          class="text-sm text-amber-400 shrink-0"
          aria-hidden="true"
        />
        <span>{{ remoteError }}</span>
      </div>
      <button
        type="button"
        class="self-start sm:self-auto px-2.5 py-1 min-h-[44px] sm:min-h-[32px] rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-200 font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70"
        @click="handleCheckForUpdates()"
      >
        Retry
      </button>
    </div>

    <!-- Informational Available Update Banner -->
    <section
      v-if="hasAvailableUpdate && latestAvailableRelease"
      data-testid="available-update-banner"
      aria-label="Available Update"
      class="bg-surface-panel border border-accent-500/40 p-5"
    >
      <div
        class="flex flex-col sm:flex-row sm:items-center justify-between gap-3"
      >
        <div class="flex flex-col gap-1 min-w-0">
          <h2 class="text-base sm:text-lg font-bold text-white tracking-tight">
            Yonru Clip v{{ latestAvailableVersion }} is available
          </h2>
          <p class="text-xs sm:text-sm text-slate-400 tabular-nums m-0">
            Installed v{{ installedVersion }}
          </p>
        </div>

        <div
          class="flex flex-wrap items-center gap-2.5 shrink-0 self-start sm:self-center"
        >
          <button
            type="button"
            data-testid="update-now-btn"
            :disabled="isUpdating"
            class="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] sm:min-h-[38px] bg-accent-500 hover:bg-accent-400 disabled:opacity-60 disabled:cursor-not-allowed text-black text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300"
            @click="openUpdateDialog"
          >
            <Icon name="lucide:download" class="text-sm" aria-hidden="true" />
            <span>Update Now</span>
          </button>

          <a
            v-if="latestReleaseUrl"
            :href="latestReleaseUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] sm:min-h-[38px] bg-surface-dark hover:bg-surface-card border border-surface-border hover:border-slate-500 text-slate-200 hover:text-white text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
          >
            <span>View v{{ latestAvailableVersion }} on GitHub</span>
            <Icon
              name="lucide:external-link"
              class="text-xs"
              aria-hidden="true"
            />
          </a>
        </div>
      </div>
    </section>

    <!-- Native Top-Layer Self-Update Dialog -->
    <SelfUpdateDialog
      :open="shouldDialogBeOpen"
      :installed-version="installedVersion"
      :target-version="activeDialogTargetVersion"
      :preflight="updatePreflight"
      :preflight-error="preflightError"
      :is-checking-preflight="isCheckingPreflight"
      :update-status="updateStatus"
      :is-updating="isUpdating"
      :is-reconnecting="isReconnecting"
      :update-error="updateError"
      @close="closeUpdateDialog"
      @confirm="handleConfirmUpdate"
      @dismiss-failure="handleDismissFailure"
    />

    <!-- Timeline Container -->
    <main class="relative mt-2">
      <!-- Loading State -->
      <div v-if="status === 'pending'" class="flex flex-col gap-8 py-4">
        <div
          v-for="i in 2"
          :key="i"
          class="grid grid-cols-1 md:grid-cols-[136px_minmax(0,1fr)] gap-4 md:gap-6 animate-pulse motion-reduce:animate-none"
        >
          <div class="flex flex-col md:items-end gap-2 pt-1">
            <div class="h-5 w-16 bg-white/10"></div>
            <div class="h-3.5 w-24 bg-white/5"></div>
          </div>
          <div class="border border-surface-border bg-surface-panel">
            <div
              class="px-6 py-4 bg-surface-card border-b border-surface-border"
            >
              <div class="h-6 w-2/3 bg-white/10"></div>
            </div>
            <div class="p-6 space-y-2.5">
              <div class="h-4 w-full bg-white/5"></div>
              <div class="h-4 w-5/6 bg-white/5"></div>
              <div class="h-4 w-2/3 bg-white/5"></div>
            </div>
          </div>
        </div>
      </div>

      <!-- Error State -->
      <div
        v-else-if="status === 'error'"
        class="bg-surface-panel border border-rose-500/30 rounded-2xl p-10 text-center my-6 flex flex-col items-center gap-3"
      >
        <Icon
          name="lucide:alert-circle"
          class="text-4xl text-rose-400"
          aria-hidden="true"
        />
        <h3 class="text-lg font-bold text-white">Failed to Load Changelog</h3>
        <p class="text-sm text-slate-300 max-w-md">
          Local release documents could not be read. Try refreshing the
          changelog.
        </p>
        <button
          type="button"
          data-testid="changelog-retry-btn"
          class="mt-1 px-4 py-2 min-h-[44px] sm:min-h-[36px] rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-white text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          @click="refreshReleases()"
        >
          Retry
        </button>
      </div>

      <!-- Empty State -->
      <div
        v-else-if="!releases || releases.length === 0"
        class="bg-surface-panel border border-surface-border rounded-2xl p-12 text-center my-6"
      >
        <Icon
          name="lucide:history"
          class="text-4xl text-slate-500 mb-3 mx-auto"
          aria-hidden="true"
        />
        <h3 class="text-lg font-bold text-white mb-1">No Releases Found</h3>
        <p class="text-sm text-slate-400 max-w-sm mx-auto">
          No changelog markdown documents were discovered in the repository.
        </p>
      </div>

      <!-- Responsive Release Index + Timeline Releases Feed -->
      <div v-else class="w-full min-w-0">
        <!-- Mobile / Tablet Sticky Horizontal Release Index -->
        <div
          class="lg:hidden sticky top-0 z-20 -mx-2 px-2 py-1.5 mb-6 bg-[#060608]/95 border-b border-surface-border"
        >
          <ChangelogReleaseIndex
            variant="bar"
            :items="navItems"
            :active-key="activeReleaseKey"
            :all-expanded="allExpanded"
            :uses-native-scroll-spy="usesNativeScrollSpy"
            @select="jumpToRelease"
            @toggle-all="toggleAll"
            @register-nav="registerNavElement"
          />
        </div>

        <!-- Desktop 2-Pane Timeline Feed + Sticky Release Index Rail -->
        <div
          :ref="el => registerFeedElement(unwrapElement(el))"
          class="flex flex-col lg:flex-row gap-8 items-start w-full min-w-0"
        >
          <div class="flex-1 min-w-0 w-full space-y-10">
            <ChangelogReleaseCard
              v-for="(release, index) in releases"
              :key="getReleaseKey(release, index)"
              :ref="
                el =>
                  setReleaseElement(
                    getReleaseKey(release, index),
                    unwrapElement(el)
                  )
              "
              :release="release"
              :index="index"
              :is-last="index === releases.length - 1"
              :anchor-id="getReleaseAnchorId(release, index)"
              :is-expanded="isExpanded(release, index)"
              :formatted-date="formatDate(release.date)"
              @toggle="toggleRelease(release, index)"
              @expand="expandRelease(getReleaseKey(release, index))"
            />
          </div>

          <aside
            class="hidden lg:block lg:sticky lg:top-6 self-start w-[160px] shrink-0"
          >
            <ChangelogReleaseIndex
              variant="rail"
              :items="navItems"
              :active-key="activeReleaseKey"
              :all-expanded="allExpanded"
              :uses-native-scroll-spy="usesNativeScrollSpy"
              @select="jumpToRelease"
              @toggle-all="toggleAll"
              @register-nav="registerNavElement"
            />
          </aside>
        </div>
      </div>
    </main>
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  onMounted,
  onUnmounted,
  ref,
  watch,
  type ComponentPublicInstance
} from 'vue';
import ChangelogReleaseCard from './ChangelogReleaseCard.vue';
import ChangelogReleaseIndex from './ChangelogReleaseIndex.vue';
import SelfUpdateDialog from './SelfUpdateDialog.vue';
import { useChangelog } from '~/composables/useChangelog';
import {
  getReleaseAnchorId,
  getReleaseKey,
  useChangelogNavigation
} from '~/composables/useChangelogNavigation';
import { useAppNotifier } from '~/composables/useAppNotifier';
import { useSelfUpdate } from '~/composables/useSelfUpdate';
import { sanitizeExternalUrl } from '~/utils/changelogMarkdown';

const {
  releases,
  status,
  installedVersion,
  hasAvailableUpdate,
  latestAvailableVersion,
  latestAvailableRelease,
  isRefreshing,
  isOffline,
  remoteError,
  fetchReleases,
  refreshReleases
} = useChangelog();

const {
  preflight: updatePreflight,
  preflightError,
  isCheckingPreflight,
  status: updateStatus,
  isUpdating,
  isReconnecting,
  updateError,
  runPreflight,
  startUpdate,
  dismissFailure,
  reconcileStatusOnMount
} = useSelfUpdate();

const {
  navItems,
  activeReleaseKey,
  usesNativeScrollSpy,
  allExpanded,
  isExpanded,
  toggleRelease,
  expandRelease,
  toggleAll,
  registerFeedElement,
  registerNavElement,
  setReleaseElement,
  jumpToRelease
} = useChangelogNavigation(releases);

function unwrapElement(
  el: Element | ComponentPublicInstance | null
): HTMLElement | null {
  if (typeof HTMLElement === 'undefined' || !el) return null;
  if (el instanceof HTMLElement) return el;
  if ('$el' in el && el.$el instanceof HTMLElement) {
    return el.$el;
  }
  return null;
}

const notifier = useAppNotifier();

let isUnmounted = false;
let manualCheckSeq = 0;

const isDialogRequestedOpen = ref<boolean>(false);

const latestReleaseUrl = computed(() => {
  return (
    sanitizeExternalUrl(latestAvailableRelease.value?.githubReleaseUrl) ??
    'https://github.com/gkyla/yonru.clip/releases'
  );
});

const activeDialogTargetVersion = computed(() => {
  return (
    updateStatus.value?.targetVersion ||
    updatePreflight.value?.targetVersion ||
    latestAvailableVersion.value ||
    ''
  );
});

const shouldDialogBeOpen = computed(() => {
  const s = updateStatus.value?.state;
  const hasActiveOrTerminalUpdate =
    isUpdating.value ||
    s === 'pending_restart' ||
    s === 'updating' ||
    s === 'restarting' ||
    s === 'failed';
  return isDialogRequestedOpen.value || hasActiveOrTerminalUpdate;
});

watch(
  [hasAvailableUpdate, latestAvailableVersion],
  ([hasUpdate, version]) => {
    if (hasUpdate && version) {
      void runPreflight(version);
    }
  },
  { immediate: true }
);

onMounted(() => {
  fetchReleases();
  void reconcileStatusOnMount({
    onCompleted: async () => {
      await refreshReleases();
    }
  });
});

onUnmounted(() => {
  isUnmounted = true;
});

async function handleCheckForUpdates() {
  const seq = ++manualCheckSeq;
  const result = await refreshReleases();
  if (isUnmounted || seq !== manualCheckSeq) {
    return;
  }

  if (result.status === 'up_to_date') {
    notifier.showToast?.(
      `Yonru Clip is up to date (v${result.installedVersion}).`,
      'success'
    );
  } else if (result.status === 'update_available') {
    notifier.showToast?.(`Update available: v${result.latestVersion}.`, 'info');
  }
}

async function openUpdateDialog() {
  isDialogRequestedOpen.value = true;
  if (latestAvailableVersion.value) {
    await runPreflight(latestAvailableVersion.value);
  }
}

function closeUpdateDialog() {
  isDialogRequestedOpen.value = false;
}

async function handleConfirmUpdate() {
  const target = activeDialogTargetVersion.value;
  if (
    !target ||
    isCheckingPreflight.value ||
    isUpdating.value ||
    !updatePreflight.value?.canUpdate
  ) {
    return;
  }
  await startUpdate(target);
}

async function handleDismissFailure() {
  isDialogRequestedOpen.value = false;
  await dismissFailure();
}

function formatDate(dateStr: string): string {
  if (!dateStr) return '';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    }).format(d);
  } catch {
    return dateStr;
  }
}
</script>
