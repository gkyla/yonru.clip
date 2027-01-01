import { ref, type ComputedRef } from 'vue';
import {
  formatStorageBytes,
  getTranscriptionEngineOption,
  normalizeTranscriptionEngine
} from '../utils/transcriptionEngines';
import {
  getWhisperModelOption,
  normalizeWhisperModel,
  parseWhisperModel
} from '../utils/whisperModels';
import {
  SHELL_STORAGE_KEYS,
  saveShellSetting
} from '../utils/shellPersistence';
import type {
  TinyASRCacheStatus,
  TranscriptionEngineId,
  WhisperModelDownloadState,
  WhisperModelId,
  WhisperModelsStatus
} from '../types/clipper';

export interface UseWhisperModelDownloadsOptions {
  apiBase: string;
  state: ReturnType<typeof useWorkspaceShell>;
  route: ReturnType<typeof useRoute>;
  router: ReturnType<typeof useRouter>;
  activeTranscriptionBadgeLabel: ComputedRef<string>;
  refreshSystemHealth: () => unknown;
  extractFetchErrorMessage: (error: unknown, fallback: string) => string;
}

export function isWhisperDownloadActiveStatus(
  status: string | undefined | null
): boolean {
  return status === 'downloading' || status === 'activating';
}

function isWhisperModelDownloadState(
  value: unknown
): value is WhisperModelDownloadState {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  return (
    'status' in value &&
    typeof value.status === 'string' &&
    'percent' in value &&
    typeof value.percent === 'number' &&
    'downloaded_bytes' in value &&
    typeof value.downloaded_bytes === 'number' &&
    'total_bytes' in value &&
    typeof value.total_bytes === 'number'
  );
}

interface TranscriptionRollbackSnapshot {
  engine: TranscriptionEngineId;
  whisperModel: WhisperModelId;
}

export function useWhisperModelDownloads(
  options: UseWhisperModelDownloadsOptions
) {
  const {
    apiBase,
    state,
    route,
    router,
    activeTranscriptionBadgeLabel,
    refreshSystemHealth,
    extractFetchErrorMessage
  } = options;

  const transcriptionEngineSyncVersion = useState<number>(
    'transcriptionEngineSyncVersion',
    () => 0
  );
  const whisperModelSyncVersion = useState<number>(
    'whisperModelSyncVersion',
    () => 0
  );

  let saveSeq = 0;
  let lastConfirmedSeq = 0;
  let lastRejectedLatestSeq = 0;
  let inFlightSaves = 0;
  let rollbackSnapshot: TranscriptionRollbackSnapshot = {
    engine: normalizeTranscriptionEngine(state.transcriptionEngine?.value),
    whisperModel: normalizeWhisperModel(state.whisperModel?.value)
  };

  const tinyasrCache = ref<TinyASRCacheStatus | null>(null);
  const loadingTinyasrCache = ref(false);
  const clearingTinyasrCache = ref(false);
  const tinyasrCacheError = ref<string | null>(null);

  const whisperModelsStatus = ref<WhisperModelsStatus | null>(null);
  const loadingWhisperModels = ref(false);
  const whisperModelsError = ref<string | null>(null);
  const deletingWhisperModelId = ref<WhisperModelId | null>(null);
  const cancellingWhisperDownload = ref(false);

  let activeDownloadEventSource: EventSource | null = null;
  let activeDownloadPollTimer: ReturnType<typeof setInterval> | null = null;

  function applyLocalTranscriptionEngine(engineId: TranscriptionEngineId) {
    if (state.transcriptionEngine) {
      state.transcriptionEngine.value = engineId;
    }
    saveShellSetting(SHELL_STORAGE_KEYS.TRANSCRIPTION_ENGINE, engineId);
  }

  function applyLocalWhisperModel(modelId: WhisperModelId) {
    if (state.whisperModel) {
      state.whisperModel.value = modelId;
    }
    saveShellSetting(SHELL_STORAGE_KEYS.MODEL, modelId);
  }

  function getTranscriptionSyncVersions() {
    return {
      engineVersion: transcriptionEngineSyncVersion.value,
      whisperVersion: whisperModelSyncVersion.value
    };
  }

  function applyHydratedTranscriptionConfig(params: {
    engine: TranscriptionEngineId | null;
    whisperModel: WhisperModelId | null;
    versionsBeforeFetch: { engineVersion: number; whisperVersion: number };
  }) {
    const { engine, whisperModel, versionsBeforeFetch } = params;
    if (
      engine &&
      transcriptionEngineSyncVersion.value === versionsBeforeFetch.engineVersion
    ) {
      applyLocalTranscriptionEngine(engine);
      rollbackSnapshot.engine = engine;
    }
    if (
      whisperModel &&
      whisperModelSyncVersion.value === versionsBeforeFetch.whisperVersion
    ) {
      applyLocalWhisperModel(whisperModel);
      rollbackSnapshot.whisperModel = whisperModel;
    }
  }

  async function commitTranscriptionSelection(config: {
    targetEngine: TranscriptionEngineId;
    targetWhisperModel?: WhisperModelId;
    body: Record<string, string>;
    successMessage: string;
    errorPrefix: string;
    errorFallback: string;
  }) {
    if (inFlightSaves === 0) {
      rollbackSnapshot = {
        engine: normalizeTranscriptionEngine(state.transcriptionEngine?.value),
        whisperModel: normalizeWhisperModel(state.whisperModel?.value)
      };
    }
    const updateWhisper = config.targetWhisperModel !== undefined;
    const nextSnapshot: TranscriptionRollbackSnapshot = {
      engine: config.targetEngine,
      whisperModel: updateWhisper
        ? config.targetWhisperModel!
        : rollbackSnapshot.whisperModel
    };

    inFlightSaves += 1;
    const seq = ++saveSeq;
    transcriptionEngineSyncVersion.value += 1;
    applyLocalTranscriptionEngine(config.targetEngine);
    if (updateWhisper) {
      whisperModelSyncVersion.value += 1;
      applyLocalWhisperModel(config.targetWhisperModel!);
    }

    try {
      await $fetch(`${apiBase}/api/system-settings`, {
        method: 'PUT',
        body: config.body
      });

      if (seq > lastConfirmedSeq) {
        lastConfirmedSeq = seq;
        rollbackSnapshot = {
          engine: config.targetEngine,
          whisperModel: updateWhisper
            ? config.targetWhisperModel!
            : rollbackSnapshot.whisperModel
        };
      }
      if (seq !== saveSeq) {
        if (lastRejectedLatestSeq === saveSeq && seq === lastConfirmedSeq) {
          transcriptionEngineSyncVersion.value += 1;
          applyLocalTranscriptionEngine(nextSnapshot.engine);
          if (updateWhisper) {
            whisperModelSyncVersion.value += 1;
            applyLocalWhisperModel(nextSnapshot.whisperModel);
          }
        }
        return;
      }

      state.showToast?.(config.successMessage, 'success');
      refreshSystemHealth();
    } catch (e: unknown) {
      if (seq !== saveSeq) return;
      lastRejectedLatestSeq = seq;
      transcriptionEngineSyncVersion.value += 1;
      applyLocalTranscriptionEngine(rollbackSnapshot.engine);
      if (updateWhisper) {
        whisperModelSyncVersion.value += 1;
        applyLocalWhisperModel(rollbackSnapshot.whisperModel);
      }
      const errMsg = extractFetchErrorMessage(e, config.errorFallback);
      state.showToast?.(`${config.errorPrefix}: ${errMsg}`, 'error');
    } finally {
      inFlightSaves = Math.max(0, inFlightSaves - 1);
    }
  }

  async function updateTranscriptionEngine(newEngine: TranscriptionEngineId) {
    const normalizedTarget = normalizeTranscriptionEngine(newEngine);
    if (
      normalizedTarget ===
      normalizeTranscriptionEngine(state.transcriptionEngine?.value)
    ) {
      return;
    }

    const label = getTranscriptionEngineOption(normalizedTarget).name;
    await commitTranscriptionSelection({
      targetEngine: normalizedTarget,
      body: { TRANSCRIPTION_ENGINE: normalizedTarget },
      successMessage: `Transcription engine switched to ${label}.`,
      errorPrefix: 'Failed to switch transcription engine',
      errorFallback: 'Failed to save transcription engine.'
    });
  }

  async function activateCachedWhisperModel(modelId: WhisperModelId) {
    const normalizedTarget = normalizeWhisperModel(modelId);
    if (
      normalizeTranscriptionEngine(state.transcriptionEngine?.value) ===
        'faster-whisper' &&
      state.whisperModel?.value === normalizedTarget
    ) {
      return;
    }

    const label = getWhisperModelOption(normalizedTarget).name;
    await commitTranscriptionSelection({
      targetEngine: 'faster-whisper',
      targetWhisperModel: normalizedTarget,
      body: {
        TRANSCRIPTION_ENGINE: 'faster-whisper',
        WHISPER_MODEL: normalizedTarget
      },
      successMessage: `Transcription switched to Whisper ${label}.`,
      errorPrefix: 'Failed to switch transcription model',
      errorFallback: 'Failed to switch transcription model.'
    });
  }

  function disconnectWhisperDownloadStream() {
    if (activeDownloadEventSource) {
      activeDownloadEventSource.close();
      activeDownloadEventSource = null;
    }
    if (activeDownloadPollTimer !== null) {
      clearInterval(activeDownloadPollTimer);
      activeDownloadPollTimer = null;
    }
  }

  async function handleDownloadStateUpdate(
    snapshot: WhisperModelDownloadState
  ) {
    if (whisperModelsStatus.value) {
      whisperModelsStatus.value = {
        ...whisperModelsStatus.value,
        active_download: snapshot
      };
    }
    if (snapshot.status === 'completed') {
      disconnectWhisperDownloadStream();
      if (snapshot.model_id) {
        transcriptionEngineSyncVersion.value += 1;
        whisperModelSyncVersion.value += 1;
        applyLocalTranscriptionEngine('faster-whisper');
        applyLocalWhisperModel(snapshot.model_id);
        rollbackSnapshot = {
          engine: 'faster-whisper',
          whisperModel: snapshot.model_id
        };
        const label = getWhisperModelOption(snapshot.model_id).name;
        state.showToast?.(
          `Whisper ${label} downloaded and activated.`,
          'success'
        );
      }
      await fetchWhisperModelsStatus({ reconnectStream: false });
      refreshSystemHealth();
    } else if (snapshot.status === 'cancelled') {
      disconnectWhisperDownloadStream();
      const activeLabel = activeTranscriptionBadgeLabel.value;
      state.showToast?.(
        `Download cancelled. ${activeLabel} remains active.`,
        'info'
      );
      await fetchWhisperModelsStatus({ reconnectStream: false });
    } else if (snapshot.status === 'error') {
      disconnectWhisperDownloadStream();
      state.showToast?.(
        snapshot.error || 'Failed to download Whisper model.',
        'error'
      );
      await fetchWhisperModelsStatus({ reconnectStream: false });
    } else if (snapshot.status === 'idle') {
      disconnectWhisperDownloadStream();
    }
  }

  function startWhisperDownloadPolling() {
    if (activeDownloadPollTimer !== null) return;
    activeDownloadPollTimer = setInterval(() => {
      void (async () => {
        try {
          const res = await $fetch<WhisperModelsStatus>(
            `${apiBase}/api/whisper/models`
          );
          whisperModelsStatus.value = res;
          if (!isWhisperDownloadActiveStatus(res.active_download.status)) {
            await handleDownloadStateUpdate(res.active_download);
          }
        } catch {
          // retry on next tick
        }
      })();
    }, 1000);
  }

  function connectWhisperDownloadStream() {
    disconnectWhisperDownloadStream();
    if (typeof window === 'undefined') return;

    if (typeof EventSource === 'function') {
      try {
        const es = new EventSource(
          `${apiBase}/api/whisper/models/download-stream`
        );
        activeDownloadEventSource = es;
        es.onmessage = event => {
          try {
            const parsed: unknown = JSON.parse(event.data);
            if (isWhisperModelDownloadState(parsed)) {
              void handleDownloadStateUpdate(parsed);
            }
          } catch {
            // ignore malformed heartbeat/frame
          }
        };
        es.onerror = () => {
          // Fall back to polling on transient SSE drop so progress never freezes.
          if (activeDownloadEventSource === es) {
            es.close();
            activeDownloadEventSource = null;
            startWhisperDownloadPolling();
          }
        };
        return;
      } catch {
        // fall through to polling fallback
      }
    }

    startWhisperDownloadPolling();
  }

  async function fetchWhisperModelsStatus(fetchOptions?: {
    reconnectStream?: boolean;
  }) {
    const reconnectStream = fetchOptions?.reconnectStream !== false;
    loadingWhisperModels.value = whisperModelsStatus.value === null;
    whisperModelsError.value = null;
    try {
      const res = await $fetch<WhisperModelsStatus>(
        `${apiBase}/api/whisper/models`
      );
      whisperModelsStatus.value = res;
      if (
        reconnectStream &&
        isWhisperDownloadActiveStatus(res.active_download?.status)
      ) {
        connectWhisperDownloadStream();
      }
    } catch (e: unknown) {
      whisperModelsError.value = extractFetchErrorMessage(
        e,
        'Could not load Whisper model cache status right now.'
      );
    } finally {
      loadingWhisperModels.value = false;
    }
  }

  async function startWhisperDownload(modelId: WhisperModelId) {
    const normalizedTarget = normalizeWhisperModel(modelId);
    try {
      const res = await $fetch<WhisperModelsStatus>(
        `${apiBase}/api/whisper/models/${normalizedTarget}/download`,
        { method: 'POST' }
      );
      whisperModelsStatus.value = res;
      if (isWhisperDownloadActiveStatus(res.active_download?.status)) {
        connectWhisperDownloadStream();
      } else if (res.active_download?.status === 'completed') {
        await handleDownloadStateUpdate(res.active_download);
      }
    } catch (e: unknown) {
      const errMsg = extractFetchErrorMessage(
        e,
        `Failed to start Whisper ${getWhisperModelOption(normalizedTarget).name} download.`
      );
      state.showToast?.(errMsg, 'error');
    }
  }

  async function handleSelectTranscriptionOption(
    option: 'tinyasr' | WhisperModelId
  ) {
    if (option === 'tinyasr') {
      await updateTranscriptionEngine('tinyasr');
      return;
    }

    if (!whisperModelsStatus.value) {
      await fetchWhisperModelsStatus({ reconnectStream: false });
    }

    const isDownloaded = Boolean(
      whisperModelsStatus.value?.models?.[option]?.downloaded
    );
    if (isDownloaded) {
      await activateCachedWhisperModel(option);
    } else {
      await startWhisperDownload(option);
    }
  }

  async function cancelWhisperDownload() {
    if (cancellingWhisperDownload.value) return;
    cancellingWhisperDownload.value = true;
    try {
      const res = await $fetch<{
        status: string;
        active_download: WhisperModelDownloadState;
      }>(`${apiBase}/api/whisper/models/download/cancel`, {
        method: 'POST'
      });
      await handleDownloadStateUpdate(res.active_download);
    } catch (e: unknown) {
      const errMsg = extractFetchErrorMessage(
        e,
        'Failed to cancel Whisper model download.'
      );
      state.showToast?.(errMsg, 'error');
    } finally {
      cancellingWhisperDownload.value = false;
    }
  }

  async function deleteWhisperModel(modelId: WhisperModelId) {
    if (deletingWhisperModelId.value) return;
    deletingWhisperModelId.value = modelId;
    try {
      const res = await $fetch<
        WhisperModelsStatus & {
          freed_bytes?: number;
          switched_to_tinyasr?: boolean;
        }
      >(`${apiBase}/api/whisper/models/${modelId}`, {
        method: 'DELETE'
      });
      whisperModelsStatus.value = {
        models: res.models,
        active_download: res.active_download
      };
      const label = getWhisperModelOption(modelId).name;
      const freedText =
        res.freed_bytes && res.freed_bytes > 0
          ? ` (${formatStorageBytes(res.freed_bytes)} freed)`
          : '';
      if (res.switched_to_tinyasr) {
        transcriptionEngineSyncVersion.value += 1;
        applyLocalTranscriptionEngine('tinyasr');
        rollbackSnapshot.engine = 'tinyasr';
        state.showToast?.(
          `Whisper ${label} deleted${freedText}. Switched back to TinyASR.`,
          'success'
        );
        refreshSystemHealth();
      } else {
        state.showToast?.(`Whisper ${label} deleted${freedText}.`, 'success');
      }
    } catch (e: unknown) {
      const errMsg = extractFetchErrorMessage(
        e,
        `Failed to delete Whisper ${getWhisperModelOption(modelId).name}.`
      );
      state.showToast?.(errMsg, 'error');
    } finally {
      deletingWhisperModelId.value = null;
    }
  }

  async function consumeDownloadModelQuery() {
    const raw = route.query.downloadModel;
    const target = typeof raw === 'string' ? parseWhisperModel(raw) : null;
    if (!target) return;

    const nextQuery = { ...route.query };
    delete nextQuery.downloadModel;
    const replacePromise = router.replace({ query: nextQuery }).catch(() => {});

    await fetchWhisperModelsStatus({ reconnectStream: true });
    await handleSelectTranscriptionOption(target);
    await replacePromise;
  }

  async function fetchTinyasrCache() {
    loadingTinyasrCache.value = true;
    tinyasrCacheError.value = null;
    try {
      const res = await $fetch<TinyASRCacheStatus>(
        `${apiBase}/api/tinyasr/cache`
      );
      tinyasrCache.value = res;
    } catch (e: unknown) {
      tinyasrCacheError.value = extractFetchErrorMessage(
        e,
        'Could not load TinyASR cache status right now.'
      );
    } finally {
      loadingTinyasrCache.value = false;
    }
  }

  async function clearTinyasrCache() {
    if (clearingTinyasrCache.value) return;
    clearingTinyasrCache.value = true;
    tinyasrCacheError.value = null;
    try {
      const res = await $fetch<TinyASRCacheStatus & { deleted_count?: number }>(
        `${apiBase}/api/tinyasr/cache`,
        { method: 'DELETE' }
      );
      tinyasrCache.value = {
        cache_dir: res.cache_dir,
        revision: res.revision,
        packs: res.packs ?? [],
        pack_count: res.pack_count ?? 0,
        total_size_bytes: res.total_size_bytes ?? 0
      };
      state.showToast?.('TinyASR model cache cleared.', 'success');
    } catch (e: unknown) {
      const errMsg = extractFetchErrorMessage(
        e,
        'Failed to clear TinyASR model cache.'
      );
      tinyasrCacheError.value = errMsg;
      state.showToast?.(errMsg, 'error');
    } finally {
      clearingTinyasrCache.value = false;
    }
  }

  return {
    tinyasrCache,
    loadingTinyasrCache,
    clearingTinyasrCache,
    tinyasrCacheError,
    whisperModelsStatus,
    loadingWhisperModels,
    whisperModelsError,
    deletingWhisperModelId,
    cancellingWhisperDownload,
    getTranscriptionSyncVersions,
    applyHydratedTranscriptionConfig,
    updateTranscriptionEngine,
    activateCachedWhisperModel,
    fetchTinyasrCache,
    clearTinyasrCache,
    fetchWhisperModelsStatus,
    startWhisperDownload,
    handleSelectTranscriptionOption,
    cancelWhisperDownload,
    deleteWhisperModel,
    consumeDownloadModelQuery,
    disconnectWhisperDownloadStream
  };
}
