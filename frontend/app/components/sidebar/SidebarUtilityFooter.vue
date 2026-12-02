<template>
  <!-- Section 5: Utility Footer (Dual-Layer Fixed Anchor) -->
  <div
    data-testid="sidebar-utility-footer"
    class="border-t border-white/[0.08] shrink-0 relative overflow-visible h-[96px]"
  >
    <!-- Collapsed Footer Layer (Vertical 40px Rail Stack) -->
    <div
      data-testid="footer-collapsed-layer"
      class="absolute inset-y-0 left-3 w-10 pt-1 flex flex-col items-center justify-center gap-1.5 overflow-visible transition-[opacity,visibility] ease-in-out motion-reduce:transition-none"
      :aria-hidden="!isCollapsed ? 'true' : undefined"
      :class="
        isCollapsed
          ? 'opacity-100 visible duration-150 delay-100 pointer-events-auto'
          : 'opacity-0 invisible duration-75 pointer-events-none'
      "
    >
      <!-- Saweria Button -->
      <div class="relative group">
        <a
          href="https://saweria.co/gitkyla"
          target="_blank"
          rel="noopener noreferrer"
          data-testid="footer-saweria-collapsed"
          :tabindex="isCollapsed ? 0 : -1"
          title="Support @gitkyla on Saweria"
          aria-label="Support @gitkyla on Saweria"
          class="peer w-10 h-10 [@media(pointer:coarse)]:min-h-[44px] flex items-center justify-center border border-transparent hover:border-accent-500/60 focus-visible:border-accent-500/60 active:border-accent-500/80 active:bg-white/[0.06] transition-colors duration-200 motion-reduce:transition-none cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-accent-500"
        >
          <img
            :src="SAWERIA_LOGO"
            alt=""
            aria-hidden="true"
            width="18"
            height="18"
            class="w-[18px] h-[18px] object-contain"
          />
        </a>
        <div
          data-testid="footer-collapsed-saweria-tooltip"
          aria-hidden="true"
          class="absolute left-full top-1/2 -translate-y-1/2 ml-3 bg-[#121216] border border-accent-500/30 py-1 px-2.5 text-[10px] font-bold text-white shadow-xl opacity-0 pointer-events-none group-hover:opacity-100 peer-focus-visible:opacity-100 transition-all motion-reduce:transition-none motion-reduce:transform-none translate-x-1 group-hover:translate-x-0 peer-focus-visible:translate-x-0 z-[100] whitespace-nowrap flex items-center gap-1.5"
        >
          <span class="w-1.5 h-1.5 rounded-full bg-accent-500"></span>
          <span>Saweria (@gitkyla)</span>
        </div>
      </div>

      <!-- Status Dot -->
      <div class="relative group flex justify-center">
        <div
          data-testid="footer-collapsed-status-trigger"
          role="status"
          :tabindex="isCollapsed ? 0 : -1"
          :aria-label="`Pipeline status: ${statusLabel}`"
          class="peer w-10 h-6 flex items-center justify-center cursor-help focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-accent-500"
        >
          <span
            class="w-2.5 h-2.5 rounded-full"
            :class="statusColor"
            aria-hidden="true"
          ></span>
        </div>
        <div
          data-testid="footer-collapsed-status-tooltip"
          aria-hidden="true"
          class="absolute left-full top-1/2 -translate-y-1/2 ml-3 bg-[#121216] border border-white/15 py-1 px-2.5 text-[10px] font-bold text-white shadow-xl opacity-0 pointer-events-none group-hover:opacity-100 peer-focus-visible:opacity-100 transition-all motion-reduce:transition-none motion-reduce:transform-none translate-x-1 group-hover:translate-x-0 peer-focus-visible:translate-x-0 z-[100] whitespace-nowrap flex items-center gap-1.5"
        >
          <span class="w-1.5 h-1.5 rounded-full" :class="statusColor"></span>
          <span>{{ statusLabel }}</span>
        </div>
      </div>
    </div>

    <!-- Expanded Footer Layer -->
    <div
      data-testid="footer-expanded-layer"
      :aria-hidden="isCollapsed ? 'true' : undefined"
      class="absolute inset-0 p-3 flex flex-col justify-center gap-2 transition-[opacity,visibility] ease-in-out motion-reduce:transition-none"
      :class="
        isCollapsed
          ? 'opacity-0 invisible duration-75 pointer-events-none overflow-hidden'
          : 'opacity-100 visible duration-200 delay-100 pointer-events-auto overflow-visible'
      "
    >
      <!-- Support on Section -->
      <a
        href="https://saweria.co/gitkyla"
        target="_blank"
        rel="noopener noreferrer"
        data-testid="footer-saweria-expanded"
        :tabindex="isCollapsed ? -1 : 0"
        class="group w-full min-h-[44px] py-1.5 px-2.5 flex items-center gap-2.5 bg-white/[0.03] active:bg-white/[0.06] border border-white/[0.10] hover:border-accent-500/60 focus-visible:border-accent-500/60 active:border-accent-500/80 text-white/90 hover:text-white transition-colors duration-200 motion-reduce:transition-none cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-accent-500"
        title="Support @gitkyla on Saweria"
      >
        <img
          :src="SAWERIA_LOGO"
          alt=""
          aria-hidden="true"
          width="20"
          height="20"
          class="w-5 h-5 object-contain shrink-0"
        />
        <div class="flex flex-col justify-center min-w-0 flex-1 gap-0.5">
          <span
            class="text-xs font-semibold leading-[15px] text-white/90 group-hover:text-white truncate"
          >
            Support me on Saweria
          </span>
          <span
            class="text-[11px] font-medium leading-[14px] text-white/55 group-hover:text-white/80 group-focus-visible:text-white/80 transition-colors duration-200 motion-reduce:transition-none truncate"
          >
            @gitkyla
          </span>
        </div>
        <Icon
          name="lucide:arrow-up-right"
          class="text-sm text-white/45 group-hover:text-white/80 group-focus-visible:text-white/80 transition-colors duration-200 motion-reduce:transition-none shrink-0"
          aria-hidden="true"
        />
      </a>

      <!-- Status & Version Row -->
      <div
        data-testid="footer-status-version-row"
        class="flex items-center justify-between gap-2 px-1 mb-1 whitespace-nowrap"
      >
        <div class="flex items-center gap-2 min-w-0">
          <span
            class="w-2 h-2 rounded-full shrink-0"
            :class="statusColor"
            aria-hidden="true"
          ></span>
          <span
            class="text-[10px] leading-[14px] font-medium text-white/80 truncate"
            >{{ statusLabel }}</span
          >
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <span
            v-if="hasAvailableUpdate"
            data-testid="footer-update-indicator"
            class="w-1.5 h-1.5 rounded-full bg-accent-500"
            :title="updateTooltip"
          ></span>
          <span class="text-[9px] leading-[14px] text-white/60 font-mono">{{
            formattedVersion
          }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import pkg from '../../../package.json';
import { SAWERIA_LOGO } from '~/utils/donationLogos';
import { normalizeVersion } from '~/utils/changelogMarkdown';

const props = withDefaults(
  defineProps<{
    isCollapsed: boolean;
    statusColor: string;
    statusLabel: string;
    version?: string;
    hasAvailableUpdate?: boolean;
    latestAvailableVersion?: string | null;
  }>(),
  {
    version: () => normalizeVersion(pkg.version || '0.3.0'),
    hasAvailableUpdate: false,
    latestAvailableVersion: null
  }
);

const formattedVersion = computed(() => {
  const norm = normalizeVersion(props.version || pkg.version || '0.3.0');
  return `v${norm}`;
});

const updateTooltip = computed(() => {
  if (props.latestAvailableVersion) {
    return `Update available: v${normalizeVersion(props.latestAvailableVersion)}`;
  }
  return 'Update available';
});
</script>
