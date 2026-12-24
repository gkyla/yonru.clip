<template>
  <dialog
    ref="dialogRef"
    data-testid="self-update-dialog"
    aria-labelledby="self-update-dialog-title"
    :closedby="isProgressView ? 'none' : 'closerequest'"
    class="yonru-modal-dialog w-[calc(100%-2rem)] max-w-lg bg-surface-card border border-surface-border text-slate-100 p-0 shadow-2xl m-auto flex-col overflow-hidden"
    @cancel="handleCancel"
    @close="handleNativeClose"
  >
    <div class="p-6 flex flex-col gap-5">
      <!-- Header matching Yonru modal design -->
      <div class="flex items-start gap-4">
        <div
          class="w-11 h-11 shrink-0 border flex items-center justify-center"
          :class="headerIconClass"
        >
          <Icon :name="headerIconName" class="text-xl" aria-hidden="true" />
        </div>

        <div class="min-w-0 flex-1">
          <h2
            id="self-update-dialog-title"
            class="text-lg font-bold text-white tracking-tight"
          >
            {{ dialogTitle }}
          </h2>
          <p class="text-xs text-slate-400 mt-1 m-0 tabular-nums">
            {{ dialogSubtitle }}
          </p>
        </div>

        <button
          v-if="canDismiss"
          type="button"
          aria-label="Close update dialog"
          class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] bg-surface-dark hover:bg-surface-panel border border-surface-border text-slate-300 hover:text-white transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
          @click="emit('close')"
        >
          <Icon name="lucide:x" class="text-base" aria-hidden="true" />
        </button>
      </div>

      <!-- Failure / Timeout / Rollback Recovery View -->
      <template v-if="isErrorRecoveryView">
        <div
          role="alert"
          class="bg-red-500/5 border border-red-500/25 p-3.5 text-xs flex flex-col gap-1.5"
        >
          <p
            class="font-bold text-red-300 uppercase tracking-wider text-[11px] m-0"
          >
            {{ recoveryHeading }}
          </p>
          <p class="m-0 text-slate-300 leading-relaxed break-words">
            {{ updateError || updateStatus?.message }}
          </p>
        </div>

        <div
          v-if="isArchiveMode"
          data-testid="recovery-archive-fallback"
          class="flex flex-col gap-2.5"
        >
          <p class="text-xs text-slate-300 m-0 leading-relaxed">
            {{ SAFE_CREATOR_ITEMS }} stayed safe. You can also update manually
            using the release ZIP:
          </p>
          <a
            v-if="safeArchiveUrl"
            :href="safeArchiveUrl"
            target="_blank"
            rel="noopener noreferrer"
            data-testid="recovery-archive-download-link"
            class="self-start inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[36px] bg-surface-dark hover:bg-surface-panel border border-accent-500/40 text-accent-400 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
          >
            <Icon
              name="lucide:download"
              class="text-sm shrink-0"
              aria-hidden="true"
            />
            <span>Download v{{ targetVersion }} Release ZIP</span>
            <Icon
              name="lucide:external-link"
              class="text-xs shrink-0"
              aria-hidden="true"
            />
          </a>
          <ol
            class="m-0 bg-surface-dark border border-surface-border pl-7 pr-3.5 py-3 list-decimal space-y-1.5 text-xs text-slate-300 leading-relaxed"
          >
            <li v-for="(step, idx) in manualArchiveSteps" :key="idx">
              {{ step }}
            </li>
          </ol>
        </div>

        <div v-else class="flex flex-col gap-2">
          <p class="text-xs text-slate-300 m-0 leading-relaxed">
            {{ SAFE_CREATOR_ITEMS }} stayed safe. You can run the update
            manually in your terminal:
          </p>
          <pre
            class="m-0 bg-surface-dark border border-surface-border px-3.5 py-3 overflow-x-auto text-xs font-mono text-slate-200"
          ><code>{{ manualCommand }}</code></pre>
        </div>

        <div class="flex justify-end gap-3 pt-1">
          <button
            type="button"
            autofocus
            data-testid="dismiss-self-update-btn"
            class="px-4 py-2 min-h-[44px] sm:min-h-[40px] bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-white text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
            @click="emit('dismissFailure')"
          >
            Dismiss
          </button>
        </div>
      </template>

      <!-- Active Update / Restart Progress View -->
      <template v-else-if="isProgressView">
        <div class="flex flex-col gap-3">
          <div
            class="flex items-center justify-between gap-2 text-xs text-slate-200"
          >
            <span class="font-medium">
              {{
                isReconnecting
                  ? 'Restarting local servers and verifying the new version...'
                  : updateStatus?.message || 'Preparing update...'
              }}
            </span>
            <span
              class="font-mono text-xs text-accent-400 tabular-nums shrink-0"
            >
              {{ completedStepsCount }}/{{ totalStepsCount }}
            </span>
          </div>

          <progress
            :value="completedStepsCount"
            :max="Math.max(1, totalStepsCount)"
            class="self-update-progress w-full h-2 overflow-hidden"
          ></progress>
        </div>

        <ol
          v-if="updateStatus?.steps?.length"
          class="flex flex-col m-0 p-0 list-none border border-surface-border divide-y divide-surface-border bg-surface-dark"
        >
          <li
            v-for="step in updateStatus.steps"
            :key="step.id"
            class="flex items-center gap-3 px-3.5 py-2.5 text-xs"
            :class="[
              step.status === 'active'
                ? 'bg-accent-500/10 text-white'
                : step.status === 'done'
                  ? 'text-emerald-300'
                  : step.status === 'failed'
                    ? 'bg-red-500/10 text-red-200'
                    : 'text-slate-400'
            ]"
          >
            <Icon
              v-if="step.status === 'done'"
              name="lucide:check-circle-2"
              class="text-base text-emerald-400 shrink-0"
              aria-hidden="true"
            />
            <Icon
              v-else-if="step.status === 'active'"
              name="lucide:loader-2"
              class="text-base text-accent-400 shrink-0 animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
            <Icon
              v-else-if="step.status === 'failed'"
              name="lucide:x-circle"
              class="text-base text-red-400 shrink-0"
              aria-hidden="true"
            />
            <span
              v-else
              class="w-4 h-4 flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <span class="w-1.5 h-1.5 rounded-full bg-slate-600"></span>
            </span>
            <span class="font-medium">{{ step.label }}</span>
          </li>
        </ol>

        <p class="text-xs text-slate-400 m-0 leading-relaxed">
          Keep this window open while Yonru installs dependencies and restarts.
          The page will reload automatically once v{{ targetVersion }} is
          verified.
        </p>
      </template>

      <!-- Pre-Flight Confirmation View -->
      <template v-else>
        <p class="text-xs sm:text-sm text-slate-300 m-0 leading-relaxed">
          Update Yonru Clip from
          <strong class="text-white tabular-nums"
            >v{{ installedVersion }}</strong
          >
          to
          <strong class="text-white tabular-nums">v{{ targetVersion }}</strong
          ><template v-if="isArchiveMode">
            using the official GitHub release archive. Yonru will pause briefly
            while it restarts.</template
          ><template v-else
            >. Yonru will pause briefly while it restarts.</template
          >
        </p>

        <dl
          data-testid="update-impact-summary"
          class="m-0 bg-surface-dark border border-surface-border divide-y divide-surface-border text-xs"
        >
          <div class="flex items-start gap-3 p-3.5">
            <Icon
              name="lucide:refresh-cw"
              class="text-base text-amber-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div class="min-w-0 flex flex-col gap-1">
              <dt
                class="font-bold text-amber-300 uppercase tracking-wider text-[11px]"
              >
                Will be replaced or removed
              </dt>
              <dd class="m-0 text-slate-300 leading-relaxed">
                <template v-if="isArchiveMode">
                  Old Yonru app files (and any direct edits made to Yonru's
                  code).
                </template>
                <template v-else>
                  Yonru app files updated by the new release (uncommitted edits
                  block the update instead of being overwritten).
                </template>
              </dd>
            </div>
          </div>

          <div class="flex items-start gap-3 p-3.5">
            <Icon
              name="lucide:shield-check"
              class="text-base text-emerald-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div class="min-w-0 flex flex-col gap-1">
              <dt
                class="font-bold text-emerald-300 uppercase tracking-wider text-[11px]"
              >
                Stays safe
              </dt>
              <dd class="m-0 text-slate-300 leading-relaxed">
                {{ SAFE_CREATOR_ITEMS }}.
              </dd>
            </div>
          </div>
        </dl>

        <div
          v-if="isCheckingPreflight"
          class="flex items-center gap-2.5 p-3.5 bg-surface-dark border border-surface-border text-xs text-slate-300"
        >
          <Icon
            name="lucide:loader-2"
            class="text-sm text-accent-400 animate-spin motion-reduce:animate-none shrink-0"
            aria-hidden="true"
          />
          <span>Checking update readiness...</span>
        </div>

        <div
          v-if="blockMessage"
          role="alert"
          class="bg-red-500/5 border border-red-500/25 p-3.5 text-xs text-red-200 flex flex-col gap-1.5"
        >
          <p class="m-0 leading-relaxed">{{ blockMessage }}</p>
          <p v-if="showDirtyFilesNotice" class="m-0 text-[11px] text-slate-300">
            {{ preflight?.dirtyFiles.length }} modified app file(s) need to be
            saved or reverted before updating.
          </p>
        </div>

        <ul
          v-if="failedChecks.length"
          class="flex flex-col gap-2 m-0 p-0 list-none"
        >
          <li
            v-for="check in failedChecks"
            :key="check.id"
            class="flex items-start gap-2.5 p-3 border text-xs bg-red-500/5 border-red-500/25 text-red-200"
          >
            <Icon
              name="lucide:alert-circle"
              class="text-sm shrink-0 mt-0.5 text-red-400"
              aria-hidden="true"
            />
            <div class="flex flex-col gap-0.5">
              <span class="font-medium">{{ check.label }}</span>
              <span v-if="check.detail" class="text-[11px] text-slate-300">
                {{ check.detail }}
              </span>
            </div>
          </li>
        </ul>

        <div
          v-if="blockMessage"
          data-testid="modal-manual-fallback"
          class="flex flex-col gap-2.5"
        >
          <template v-if="isArchiveMode">
            <p class="text-xs text-slate-300 m-0">
              Manual archive update fallback:
            </p>
            <a
              v-if="safeArchiveUrl"
              :href="safeArchiveUrl"
              target="_blank"
              rel="noopener noreferrer"
              data-testid="modal-archive-download-link"
              class="self-start inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] sm:min-h-[36px] bg-surface-dark hover:bg-surface-panel border border-accent-500/40 text-accent-400 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
            >
              <Icon
                name="lucide:download"
                class="text-sm shrink-0"
                aria-hidden="true"
              />
              <span>Download v{{ targetVersion }} Release ZIP</span>
              <Icon
                name="lucide:external-link"
                class="text-xs shrink-0"
                aria-hidden="true"
              />
            </a>
            <ol
              class="m-0 bg-surface-dark border border-surface-border pl-7 pr-3.5 py-3 list-decimal space-y-1.5 text-xs text-slate-300 leading-relaxed"
            >
              <li v-for="(step, idx) in manualArchiveSteps" :key="idx">
                {{ step }}
              </li>
            </ol>
          </template>
          <template v-else>
            <p class="text-xs text-slate-300 m-0">
              Manual terminal update fallback:
            </p>
            <pre
              class="m-0 bg-surface-dark border border-surface-border px-3.5 py-3 overflow-x-auto text-xs font-mono text-slate-200"
            ><code>{{ manualCommand }}</code></pre>
          </template>
        </div>

        <!-- Action Buttons (Safe action gets autofocus) -->
        <div class="flex flex-wrap items-center justify-end gap-3 pt-1">
          <button
            type="button"
            autofocus
            data-testid="cancel-self-update-btn"
            class="px-4 py-2 min-h-[44px] sm:min-h-[40px] bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-white text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
            @click="emit('close')"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="confirm-self-update-btn"
            :disabled="!canConfirm"
            class="px-4 py-2 min-h-[44px] sm:min-h-[40px] bg-accent-500 hover:bg-accent-400 disabled:opacity-50 disabled:cursor-not-allowed text-black text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300"
            @click="emit('confirm')"
          >
            Confirm Update
          </button>
        </div>
      </template>
    </div>
  </dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import {
  SAFE_CREATOR_ITEMS,
  buildTagManualCommand,
  resolveArchiveFallbackState,
  type SelfUpdatePreflightResponse,
  type SelfUpdateStatusResponse
} from '~/composables/useSelfUpdate';
import { sanitizeExternalUrl } from '~/utils/changelogMarkdown';
import {
  attachLightDismiss,
  closeModalDialog,
  openModalDialog,
  supportsTopLayerExit
} from '~/utils/topLayerDialog';

const props = defineProps<{
  open: boolean;
  installedVersion: string;
  targetVersion: string;
  preflight: SelfUpdatePreflightResponse | null;
  preflightError: string | null;
  isCheckingPreflight: boolean;
  updateStatus: SelfUpdateStatusResponse | null;
  isUpdating: boolean;
  isReconnecting: boolean;
  updateError: string | null;
}>();

const emit = defineEmits<{
  close: [];
  confirm: [];
  dismissFailure: [];
}>();

const dialogRef = ref<HTMLDialogElement | null>(null);
let cleanupLightDismiss: (() => void) | null = null;

const isErrorRecoveryView = computed(() => {
  const s = props.updateStatus?.state;
  if (s === 'failed') {
    return true;
  }
  return Boolean(
    !props.isUpdating &&
    props.updateError &&
    (s === 'pending_restart' || s === 'updating' || s === 'restarting')
  );
});

const isProgressView = computed(() => {
  if (isErrorRecoveryView.value) {
    return false;
  }
  const s = props.updateStatus?.state;
  return (
    props.isUpdating ||
    s === 'pending_restart' ||
    s === 'updating' ||
    s === 'restarting'
  );
});

const canDismiss = computed(() => {
  return !isProgressView.value && !isErrorRecoveryView.value;
});

const headerIconName = computed(() => {
  if (isErrorRecoveryView.value) {
    return 'lucide:alert-circle';
  }
  if (isProgressView.value) {
    return 'lucide:loader-2';
  }
  return 'lucide:download';
});

const headerIconClass = computed(() => {
  if (isErrorRecoveryView.value) {
    return 'bg-red-500/10 border-red-500/30 text-red-400';
  }
  if (isProgressView.value) {
    return 'bg-surface-dark border-accent-500/40 text-accent-400 animate-pulse motion-reduce:animate-none';
  }
  return 'bg-surface-dark border-surface-border text-accent-500';
});

const dialogTitle = computed(() => {
  const v = props.targetVersion ? ` v${props.targetVersion}` : '';
  if (props.updateStatus?.state === 'failed') {
    return props.updateStatus.rolledBack
      ? `Update to${v} Rolled Back`
      : `Update to${v} Failed`;
  }
  if (isErrorRecoveryView.value) {
    return 'Update Verification Timed Out';
  }
  if (isProgressView.value) {
    return `Updating to${v}`;
  }
  return `Update Yonru Clip to${v}`;
});

const dialogSubtitle = computed(() => {
  if (isErrorRecoveryView.value) {
    return 'Review what happened and follow the recovery steps below.';
  }
  if (isProgressView.value) {
    return `Upgrading from v${props.installedVersion} to v${props.targetVersion}.`;
  }
  return `Installed v${props.installedVersion}. Confirm before restarting Yonru Clip.`;
});

const recoveryHeading = computed(() => {
  if (props.updateStatus?.rolledBack) {
    const version = props.updateStatus.currentVersion || props.installedVersion;
    return `Yonru rolled back safely to v${version}`;
  }
  if (props.updateStatus?.state === 'failed') {
    return 'Self-update stopped with an error';
  }
  return 'Could not confirm restart completion';
});

const archiveFallback = computed(() => {
  return resolveArchiveFallbackState(
    props.preflight,
    props.updateStatus,
    props.targetVersion,
    sanitizeExternalUrl
  );
});

const isArchiveMode = computed(() => archiveFallback.value.isArchiveMode);
const safeArchiveUrl = computed(() => archiveFallback.value.archiveUrl);
const manualArchiveSteps = computed(() => archiveFallback.value.manualSteps);

const manualCommand = computed(() => {
  return buildTagManualCommand(props.targetVersion);
});

const blockMessage = computed(() => {
  if (props.preflightError) {
    return props.preflightError;
  }
  if (props.updateError) {
    return props.updateError;
  }
  if (props.preflight && !props.preflight.canUpdate) {
    return (
      props.preflight.blockingReason ||
      (isArchiveMode.value
        ? 'Pre-flight checks failed. Use the manual archive steps below.'
        : 'Pre-flight checks failed. Use the manual commands below.')
    );
  }
  return null;
});

const failedChecks = computed(() => {
  return (props.preflight?.checks ?? []).filter(check => !check.passed);
});

const showDirtyFilesNotice = computed(() => {
  return Boolean(
    props.preflight?.dirtyFiles?.length &&
    !failedChecks.value.some(check => check.id === 'clean_tree')
  );
});

const canConfirm = computed(() => {
  return (
    !props.isCheckingPreflight &&
    !props.isUpdating &&
    Boolean(props.preflight?.canUpdate)
  );
});

const totalStepsCount = computed(() => props.updateStatus?.steps?.length ?? 0);
const completedStepsCount = computed(() => {
  const steps = props.updateStatus?.steps ?? [];
  return steps.filter(step => step.status === 'done').length;
});

watch(
  () => props.open,
  async isOpen => {
    if (isOpen) {
      await nextTick();
      openModalDialog(dialogRef.value);
      return;
    }
    await closeModalDialog(dialogRef.value);
  },
  { immediate: true, flush: 'post' }
);

onMounted(() => {
  const dialog = dialogRef.value;
  if (!dialog) return;
  cleanupLightDismiss = attachLightDismiss(
    dialog,
    () => emit('close'),
    () => canDismiss.value
  );
});

onUnmounted(() => {
  cleanupLightDismiss?.();
  cleanupLightDismiss = null;
});

function handleCancel(event: Event): void {
  if (isProgressView.value || isErrorRecoveryView.value) {
    event.preventDefault();
    return;
  }
  if (!supportsTopLayerExit()) {
    event.preventDefault();
  }
  emit('close');
}

function handleNativeClose(): void {
  if (props.open && canDismiss.value) {
    emit('close');
  }
}
</script>

<style scoped>
.self-update-progress::-webkit-progress-bar {
  background-color: #09090b;
  border: 1px solid #27272a;
}

.self-update-progress::-webkit-progress-value {
  background-color: #ffd700;
  transition: width 200ms ease;
}

.self-update-progress::-moz-progress-bar {
  background-color: #ffd700;
}

@media (prefers-reduced-motion: reduce) {
  .self-update-progress::-webkit-progress-value {
    transition: none;
  }
}
</style>
