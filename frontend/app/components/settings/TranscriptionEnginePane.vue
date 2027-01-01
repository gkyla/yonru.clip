<template>
  <div
    id="settings-whisper"
    key="whisper"
    class="scroll-mt-24 flex flex-col gap-5"
  >
    <div>
      <h2 class="text-base font-bold text-white mb-0.5 flex items-center gap-2">
        <Icon
          name="codicon:voice-mode"
          class="text-accent-500 text-base"
          aria-hidden="true"
        />
        <span>Transcription</span>
      </h2>
      <p class="text-xs text-slate-400 leading-relaxed">
        TinyASR runs locally on CPU out of the box. Optional Faster-Whisper
        models download on demand for NVIDIA CUDA 12 GPUs.
      </p>
    </div>

    <!-- Hardware Status Bar -->
    <div
      v-if="detectingHardware"
      aria-live="polite"
      class="flex items-center gap-2.5 px-3 py-2.5 bg-surface-dark/60 border border-surface-border text-xs text-slate-200"
    >
      <Icon
        name="ri:loader-4-line"
        class="motion-safe:animate-spin text-accent-500 text-sm shrink-0"
        aria-hidden="true"
      />
      <span class="font-medium">
        Analyzing CPU, memory, and GPU CUDA 12 capabilities...
      </span>
    </div>

    <div
      v-else-if="hardwareError"
      role="alert"
      class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3 py-2.5 border border-red-500/35 bg-red-500/10 text-xs"
    >
      <div class="flex items-start gap-2 text-red-200">
        <Icon
          name="ri:error-warning-fill"
          class="text-red-400 text-sm shrink-0 mt-0.5"
          aria-hidden="true"
        />
        <span class="leading-relaxed">{{ hardwareError }}</span>
      </div>
      <button
        type="button"
        :disabled="detectingHardware"
        class="px-3 py-1.5 [@media(pointer:coarse)]:min-h-[44px] border border-red-400/40 bg-red-500/15 hover:bg-red-500/25 text-red-100 text-xs font-semibold transition-colors cursor-pointer shrink-0 self-start sm:self-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
        @click="emit('detectHardware')"
      >
        Retry scan
      </button>
    </div>

    <div
      v-else-if="hardwareProfile"
      class="flex flex-col border border-surface-border bg-surface-dark/70 text-xs"
    >
      <div
        class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3"
      >
        <dl class="flex flex-wrap items-center gap-x-4 gap-y-1.5 min-w-0">
          <div class="flex items-center gap-1.5 min-w-0">
            <dt class="text-slate-400">CPU:</dt>
            <dd
              class="font-medium text-slate-100 truncate"
              :title="hardwareProfile.cpu.brand"
            >
              {{ hardwareProfile.cpu.brand }}
              <span class="text-slate-400 font-mono text-[11px]">
                ({{ hardwareProfile.cpu.cores }} cores)
              </span>
            </dd>
          </div>

          <div class="flex items-center gap-1.5">
            <dt class="text-slate-400">Memory:</dt>
            <dd class="font-medium text-slate-100">
              {{ hardwareProfile.memory.total_gb }} GB RAM
            </dd>
          </div>

          <div class="flex items-center gap-1.5 min-w-0">
            <dt class="text-slate-400">GPU:</dt>
            <dd
              class="font-medium text-slate-100 truncate flex items-center gap-1.5"
              :title="hardwareProfile.gpu.name"
            >
              <span class="truncate">{{ hardwareProfile.gpu.name }}</span>
              <span
                v-if="
                  hardwareProfile.gpu.type === 'cuda' &&
                  hardwareProfile.gpu.vram_gb
                "
                class="text-slate-400 font-mono text-[11px] shrink-0"
              >
                ({{ hardwareProfile.gpu.vram_gb }} GB)
              </span>
              <span
                v-if="
                  hardwareProfile.gpu.type === 'cuda' &&
                  hardwareProfile.gpu.cuda_available
                "
                data-testid="cuda-ready-badge"
                class="text-[10px] font-semibold px-1.5 py-0.5 border border-emerald-500/40 bg-emerald-500/15 text-emerald-200 shrink-0"
              >
                CUDA 12 ready
              </span>
            </dd>
          </div>
        </dl>

        <button
          type="button"
          :disabled="detectingHardware"
          class="inline-flex items-center justify-center gap-1.5 text-xs text-slate-200 hover:text-white px-2.5 py-1.5 [@media(pointer:coarse)]:min-h-[44px] bg-surface-dark hover:bg-surface-card border border-surface-border hover:border-slate-600 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed font-medium shrink-0 self-start sm:self-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
          @click="emit('detectHardware')"
        >
          <Icon
            name="ri:refresh-line"
            :class="{ 'motion-safe:animate-spin': detectingHardware }"
            class="text-accent-500 text-xs"
            aria-hidden="true"
          />
          <span>Re-scan</span>
        </button>
      </div>

      <div
        v-if="
          hardwareProfile.gpu.type === 'cuda' &&
          hardwareProfile.gpu.cuda_available === false &&
          hardwareProfile.gpu.cuda_unavailable_reason
        "
        data-testid="cuda-unavailable-note"
        class="px-3 py-2 border-t border-surface-border/70 bg-surface-dark/40 flex items-start gap-2 text-[11px] text-slate-300 leading-relaxed"
      >
        <Icon
          name="ri:information-line"
          class="text-amber-400 text-xs shrink-0 mt-0.5"
          aria-hidden="true"
        />
        <span>{{ hardwareProfile.gpu.cuda_unavailable_reason }}</span>
      </div>
    </div>

    <div
      v-else
      class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3 py-2.5 bg-surface-dark/50 border border-surface-border text-xs"
    >
      <div class="flex items-center gap-2 text-slate-300">
        <Icon
          name="ri:time-line"
          class="text-accent-500 text-sm shrink-0"
          aria-hidden="true"
        />
        <span class="leading-relaxed">
          Scan hardware to check CUDA 12 GPU support and calibrated speed
          estimates.
        </span>
      </div>
      <button
        type="button"
        :disabled="detectingHardware"
        class="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 [@media(pointer:coarse)]:min-h-[44px] bg-accent-500 hover:bg-accent-400 text-black font-bold text-xs transition-colors shrink-0 cursor-pointer self-start sm:self-center disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
        @click="emit('detectHardware')"
      >
        <Icon name="ri:speed-up-line" class="text-xs" aria-hidden="true" />
        <span>Calculate Speed</span>
      </button>
    </div>

    <!-- Unified 3-Card Engine & Model Selector -->
    <div class="flex flex-col gap-2">
      <div class="flex items-baseline justify-between gap-2 flex-wrap">
        <h3 class="text-xs font-semibold text-slate-200">
          Transcription Engine
        </h3>
        <span
          v-if="isAnyDownloadActive"
          class="text-[11px] text-slate-400 leading-snug"
        >
          Current active engine stays in use until the download finishes.
        </span>
      </div>

      <div
        role="radiogroup"
        aria-label="Transcription engine"
        class="grid grid-cols-1 lg:grid-cols-3 gap-3"
      >
        <div
          v-for="(option, index) in unifiedOptions"
          :key="option.id"
          :data-testid="`transcription-card-${option.id}`"
          class="flex flex-col border transition-colors"
          :class="
            isOptionActive(option.id)
              ? 'bg-accent-500/10 border-accent-500'
              : isOptionDownloading(option.id)
                ? 'bg-surface-dark/70 border-accent-500/60'
                : 'bg-surface-dark/50 border-surface-border hover:border-slate-500'
          "
        >
          <!-- Selectable Radio Area (never nests buttons) -->
          <button
            :ref="el => setOptionCardRef(index, el)"
            type="button"
            role="radio"
            :aria-checked="isOptionActive(option.id)"
            :aria-disabled="isOptionBlockedByOtherDownload(option.id)"
            :disabled="isOptionBlockedByOtherDownload(option.id)"
            :tabindex="getOptionTabIndex(option.id, index)"
            class="flex-1 flex flex-col items-stretch p-3.5 text-left group cursor-pointer disabled:cursor-not-allowed disabled:opacity-65 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-[-2px]"
            @click="onSelectOption(option.id)"
            @keydown="onOptionKeydown(index, $event)"
          >
            <div class="flex items-start justify-between gap-2 mb-2 w-full">
              <div class="flex flex-col items-start gap-1.5 min-w-0">
                <span
                  class="text-[13px] font-semibold leading-tight"
                  :class="
                    isOptionActive(option.id) ? 'text-accent-400' : 'text-white'
                  "
                >
                  {{ option.title }}
                </span>
                <div class="flex flex-wrap items-center gap-1.5">
                  <span
                    class="text-[10px] font-medium px-1.5 py-0.5 border border-surface-border bg-surface-dark text-slate-300 shrink-0"
                  >
                    {{ option.roleLabel }}
                  </span>
                  <span
                    v-if="isOptionRecommended(option.id)"
                    :data-testid="`recommended-badge-${option.id}`"
                    class="text-[10px] font-semibold px-1.5 py-0.5 border border-accent-500/50 bg-accent-500/15 text-accent-300 shrink-0"
                  >
                    Recommended
                  </span>
                </div>
              </div>

              <Icon
                :name="
                  isOptionActive(option.id)
                    ? 'ri:checkbox-circle-fill'
                    : isOptionDownloading(option.id)
                      ? 'ri:loader-4-line'
                      : 'ri:checkbox-blank-circle-line'
                "
                class="text-sm shrink-0 mt-0.5 transition-colors"
                :class="
                  isOptionActive(option.id)
                    ? 'text-accent-500'
                    : isOptionDownloading(option.id)
                      ? 'text-accent-400 motion-safe:animate-spin'
                      : 'text-slate-500 group-hover:text-slate-300'
                "
                aria-hidden="true"
              />
            </div>

            <!-- Speed Estimate -->
            <div class="flex items-center gap-1.5 mb-2 text-[11px] font-medium">
              <span
                v-if="getOptionEstimateText(option.id)"
                class="text-accent-400 font-mono font-semibold flex items-center gap-1"
              >
                <Icon name="ri:timer-line" class="text-xs" aria-hidden="true" />
                <span>{{ getOptionEstimateText(option.id) }}</span>
              </span>
              <span v-else class="text-slate-300 flex items-center gap-1">
                <Icon name="ri:speed-line" class="text-xs" aria-hidden="true" />
                <span>{{ option.speedFallback }}</span>
              </span>
            </div>

            <p class="text-[11px] leading-relaxed text-slate-300 mb-3">
              {{ option.desc }}
            </p>

            <!-- Readiness / Footprint Line -->
            <div
              class="mt-auto flex items-center justify-between gap-2 text-[11px] pt-2 border-t border-surface-border/60"
            >
              <span
                v-if="option.id === 'tinyasr'"
                class="text-slate-300 font-medium flex items-center gap-1.5"
              >
                <Icon
                  name="ri:check-line"
                  class="text-emerald-400 text-xs shrink-0"
                  aria-hidden="true"
                />
                <span>Ready (~35 MB/pack)</span>
              </span>
              <span
                v-else-if="isWhisperModelDownloaded(option.id)"
                class="text-emerald-300 font-medium flex items-center gap-1.5"
              >
                <Icon
                  name="ri:hard-drive-2-line"
                  class="text-emerald-400 text-xs shrink-0"
                  aria-hidden="true"
                />
                <span> Ready ({{ formatWhisperSize(option.id) }}) </span>
              </span>
              <span
                v-else-if="isOptionDownloading(option.id)"
                class="text-accent-300 font-medium flex items-center gap-1.5"
              >
                <span>Downloading...</span>
              </span>
              <span
                v-else
                class="text-slate-300 font-medium flex items-center gap-1.5"
              >
                <Icon
                  name="ri:download-2-line"
                  class="text-slate-400 text-xs shrink-0"
                  aria-hidden="true"
                />
                <span>Download ({{ option.estimatedSizeLabel }})</span>
              </span>

              <span
                v-if="isOptionActive(option.id)"
                class="text-[10px] font-semibold text-accent-400 shrink-0"
              >
                Active
              </span>
            </div>
          </button>

          <!-- Sibling: Live Download Progress Footer -->
          <div
            v-if="isOptionDownloading(option.id) && activeDownload"
            :data-testid="`download-progress-${option.id}`"
            class="px-3.5 py-3 border-t border-accent-500/35 bg-surface-dark/70 flex flex-col gap-2"
          >
            <div class="flex items-center justify-between gap-2 text-[11px]">
              <span class="font-mono font-semibold text-accent-300">
                {{ Math.round(activeDownload.percent) }}%
              </span>
              <span class="font-mono text-slate-300">
                {{ formatStorageBytes(activeDownload.downloaded_bytes) }} /
                {{ formatStorageBytes(activeDownload.total_bytes) }}
              </span>
            </div>

            <div
              role="progressbar"
              :aria-valuenow="Math.round(activeDownload.percent)"
              aria-valuemin="0"
              aria-valuemax="100"
              :aria-label="`Downloading ${option.title}`"
              class="w-full h-1.5 bg-surface-border overflow-hidden"
            >
              <div
                class="h-full bg-accent-500 transition-[width] duration-150"
                :style="{
                  width: `${Math.min(100, Math.max(0, activeDownload.percent))}%`
                }"
              />
            </div>

            <div class="flex items-center justify-between gap-2">
              <span
                class="text-[10px] font-mono text-slate-400 truncate"
                :title="activeDownload.current_file || ''"
              >
                {{ activeDownload.current_file || 'Preparing download...' }}
              </span>
              <button
                type="button"
                :disabled="
                  cancellingWhisperDownload ||
                  activeDownload.status === 'activating'
                "
                class="px-2.5 py-1 [@media(pointer:coarse)]:min-h-[44px] border border-surface-border hover:border-red-400/50 bg-surface-dark hover:bg-red-500/15 text-slate-200 hover:text-red-200 text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
                @click="emit('cancelWhisperDownload')"
              >
                {{
                  activeDownload.status === 'activating'
                    ? 'Activating...'
                    : cancellingWhisperDownload
                      ? 'Cancelling...'
                      : 'Cancel'
                }}
              </button>
            </div>
          </div>

          <!-- Sibling: Download Error Footer -->
          <div
            v-else-if="
              isOptionDownloadError(option.id) && activeDownload?.error
            "
            :data-testid="`download-error-${option.id}`"
            role="alert"
            class="px-3.5 py-2.5 border-t border-red-500/35 bg-red-500/10 flex flex-col gap-2 text-[11px] text-red-200"
          >
            <p class="leading-snug">{{ activeDownload.error }}</p>
            <button
              type="button"
              class="self-start px-2.5 py-1 [@media(pointer:coarse)]:min-h-[44px] border border-red-400/40 bg-red-500/15 hover:bg-red-500/25 text-red-100 text-[11px] font-semibold transition-colors cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
              @click="onSelectOption(option.id)"
            >
              Retry download
            </button>
          </div>

          <!-- Sibling: Heavy Hardware Warning Footer -->
          <div
            v-if="getHeavyModelWarning(option.id)"
            data-testid="heavy-model-warning"
            class="px-3.5 py-2.5 border-t flex items-start gap-2 text-[11px] text-amber-300 font-medium leading-normal"
            :class="
              isOptionActive(option.id)
                ? 'border-accent-500/30 bg-surface-dark/30'
                : 'border-surface-border/60 bg-surface-dark/40'
            "
          >
            <Icon
              name="ri:alert-line"
              class="text-xs shrink-0 text-amber-400 mt-0.5"
              aria-hidden="true"
            />
            <span>{{ getHeavyModelWarning(option.id) }}</span>
          </div>
        </div>
      </div>

      <div
        v-if="hardwareProfile?.recommendation_reason"
        data-testid="hardware-recommendation-note"
        class="px-3 py-2 border border-surface-border bg-surface-dark/40 text-[11px] text-slate-300 leading-relaxed"
      >
        {{ hardwareProfile.recommendation_reason }}
      </div>
    </div>

    <!-- Unified Local Model Storage Panel -->
    <section
      data-testid="local-storage-panel"
      aria-label="Local model storage"
      class="flex flex-col border border-surface-border bg-surface-dark/60"
    >
      <!-- Whisper Models Storage -->
      <div
        data-testid="whisper-cache-panel"
        class="p-3.5 border-b border-surface-border/70 flex flex-col gap-3"
      >
        <div class="flex items-center justify-between gap-3 flex-wrap">
          <div class="flex items-baseline gap-2 min-w-0">
            <h3 class="text-xs font-semibold text-slate-200">
              Downloaded Whisper Models
            </h3>
            <span
              v-if="
                whisperModelsStatus &&
                !loadingWhisperModels &&
                !whisperModelsError &&
                downloadedWhisperTotalBytes > 0
              "
              class="text-[11px] font-mono text-slate-400"
            >
              {{ formatStorageBytes(downloadedWhisperTotalBytes) }}
            </span>
          </div>
        </div>

        <div
          v-if="loadingWhisperModels"
          aria-live="polite"
          class="flex items-center gap-2 text-xs text-slate-300 py-1"
        >
          <Icon
            name="ri:loader-4-line"
            class="motion-safe:animate-spin text-accent-500 text-sm shrink-0"
            aria-hidden="true"
          />
          <span>Checking downloaded Whisper models...</span>
        </div>

        <div
          v-else-if="whisperModelsError"
          role="alert"
          class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3 py-2.5 border border-red-500/35 bg-red-500/10 text-xs"
        >
          <div class="flex items-start gap-2 text-red-200">
            <Icon
              name="ri:error-warning-fill"
              class="text-red-400 text-sm shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span class="leading-relaxed">{{ whisperModelsError }}</span>
          </div>
          <button
            type="button"
            class="px-3 py-1.5 [@media(pointer:coarse)]:min-h-[44px] border border-red-400/40 bg-red-500/15 hover:bg-red-500/25 text-red-100 text-xs font-semibold transition-colors cursor-pointer shrink-0 self-start sm:self-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
            @click="emit('refreshWhisperModels')"
          >
            Retry
          </button>
        </div>

        <div
          v-else-if="downloadedWhisperEntries.length === 0"
          class="text-xs text-slate-400 leading-relaxed"
        >
          No optional Whisper models downloaded yet. TinyASR handles
          transcription automatically without downloading large model files.
        </div>

        <ul
          v-else
          class="divide-y divide-surface-border/60 border border-surface-border/70 bg-surface-dark/40"
        >
          <li
            v-for="entry in downloadedWhisperEntries"
            :key="entry.model_id"
            class="flex items-center justify-between gap-3 px-3 py-2.5 text-xs"
          >
            <div class="flex flex-col min-w-0">
              <div class="flex items-center gap-2 min-w-0">
                <span class="text-slate-100 font-medium">
                  Whisper {{ getWhisperModelLabel(entry.model_id) }}
                </span>
                <span
                  v-if="isOptionActive(entry.model_id)"
                  class="text-[10px] font-semibold px-1.5 py-0.5 border border-accent-500/40 bg-accent-500/15 text-accent-300"
                >
                  Active
                </span>
              </div>
              <span class="text-[11px] font-mono text-slate-400 truncate">
                {{ entry.repo_id }}
              </span>
            </div>

            <div class="flex items-center gap-3 shrink-0">
              <span class="text-[11px] font-mono text-slate-300">
                {{
                  formatStorageBytes(
                    entry.size_bytes || entry.estimated_size_bytes
                  )
                }}
              </span>
              <button
                type="button"
                :data-testid="`delete-whisper-${entry.model_id}`"
                :disabled="deletingWhisperModelId === entry.model_id"
                class="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 [@media(pointer:coarse)]:min-h-[44px] border border-surface-border bg-surface-dark hover:bg-red-500/15 hover:border-red-400/50 text-slate-200 hover:text-red-200 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
                @click="emit('deleteWhisperModel', entry.model_id)"
              >
                <Icon
                  :name="
                    deletingWhisperModelId === entry.model_id
                      ? 'ri:loader-4-line'
                      : 'ri:delete-bin-6-line'
                  "
                  :class="{
                    'motion-safe:animate-spin':
                      deletingWhisperModelId === entry.model_id
                  }"
                  class="text-xs shrink-0"
                  aria-hidden="true"
                />
                <span>
                  {{
                    deletingWhisperModelId === entry.model_id
                      ? 'Deleting...'
                      : 'Delete'
                  }}
                </span>
              </button>
            </div>
          </li>
        </ul>
      </div>

      <!-- TinyASR Language Packs Storage -->
      <div data-testid="tinyasr-cache-panel" class="p-3.5 flex flex-col gap-3">
        <div class="flex items-center justify-between gap-3 flex-wrap">
          <div class="flex items-baseline gap-2 min-w-0">
            <h3 class="text-xs font-semibold text-slate-200">
              TinyASR Language Packs
            </h3>
            <span
              v-if="tinyasrCache && !loadingTinyasrCache && !tinyasrCacheError"
              class="text-[11px] font-mono text-slate-400"
            >
              {{ formatStorageBytes(tinyasrCache.total_size_bytes) }}
            </span>
          </div>

          <button
            type="button"
            :disabled="
              clearingTinyasrCache ||
              loadingTinyasrCache ||
              !tinyasrCache ||
              tinyasrCache.pack_count === 0
            "
            class="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 [@media(pointer:coarse)]:min-h-[44px] border border-surface-border bg-surface-dark hover:bg-surface-card hover:border-slate-500 text-slate-200 hover:text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
            @click="emit('clearTinyasrCache')"
          >
            <Icon
              :name="
                clearingTinyasrCache
                  ? 'ri:loader-4-line'
                  : 'ri:delete-bin-6-line'
              "
              :class="{ 'motion-safe:animate-spin': clearingTinyasrCache }"
              class="text-xs shrink-0"
              aria-hidden="true"
            />
            <span>
              {{ clearingTinyasrCache ? 'Clearing...' : 'Clear Cache' }}
            </span>
          </button>
        </div>

        <div
          v-if="loadingTinyasrCache"
          aria-live="polite"
          class="flex items-center gap-2 text-xs text-slate-300 py-1"
        >
          <Icon
            name="ri:loader-4-line"
            class="motion-safe:animate-spin text-accent-500 text-sm shrink-0"
            aria-hidden="true"
          />
          <span>Checking local TinyASR cache...</span>
        </div>

        <div
          v-else-if="tinyasrCacheError"
          role="alert"
          class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3 py-2.5 border border-red-500/35 bg-red-500/10 text-xs"
        >
          <div class="flex items-start gap-2 text-red-200">
            <Icon
              name="ri:error-warning-fill"
              class="text-red-400 text-sm shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <span class="leading-relaxed">{{ tinyasrCacheError }}</span>
          </div>
          <button
            type="button"
            class="px-3 py-1.5 [@media(pointer:coarse)]:min-h-[44px] border border-red-400/40 bg-red-500/15 hover:bg-red-500/25 text-red-100 text-xs font-semibold transition-colors cursor-pointer shrink-0 self-start sm:self-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-500 focus-visible:outline-offset-2"
            @click="emit('refreshTinyasrCache')"
          >
            Retry
          </button>
        </div>

        <div
          v-else-if="!tinyasrCache || tinyasrCache.pack_count === 0"
          class="text-xs text-slate-400 leading-relaxed"
        >
          No language packs downloaded yet. TinyASR fetches the needed pack
          automatically on first clip use (~35 MB per language).
        </div>

        <ul
          v-else
          class="divide-y divide-surface-border/60 border border-surface-border/70 bg-surface-dark/40"
        >
          <li
            v-for="pack in tinyasrCache.packs"
            :key="pack.file"
            class="flex items-center justify-between gap-3 px-3 py-2 text-xs"
          >
            <div class="flex flex-col min-w-0">
              <span class="text-slate-100 font-medium truncate">
                {{ pack.label }}
              </span>
              <span class="text-[11px] font-mono text-slate-400 truncate">
                {{ pack.file }}
              </span>
            </div>
            <span class="text-[11px] font-mono text-slate-300 shrink-0">
              {{ formatStorageBytes(pack.size_bytes) }}
            </span>
          </li>
        </ul>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ComponentPublicInstance } from 'vue';
import {
  formatStorageBytes,
  normalizeTranscriptionEngine
} from '../../utils/transcriptionEngines';
import {
  WHISPER_MODELS,
  getWhisperModelOption,
  normalizeWhisperModel
} from '../../utils/whisperModels';
import type {
  HardwareProfile,
  TinyASRCacheStatus,
  TranscriptionEngineId,
  WhisperModelCacheEntry,
  WhisperModelDownloadState,
  WhisperModelId,
  WhisperModelsStatus
} from '../../types/clipper';

type UnifiedOptionId = 'tinyasr' | WhisperModelId;

interface UnifiedCardOption {
  id: UnifiedOptionId;
  title: string;
  roleLabel: string;
  speedFallback: string;
  estimatedSizeLabel: string;
  desc: string;
}

const props = withDefaults(
  defineProps<{
    hardwareProfile: HardwareProfile | null;
    detectingHardware: boolean;
    hardwareError?: string | null;
    tinyasrCache?: TinyASRCacheStatus | null;
    loadingTinyasrCache?: boolean;
    clearingTinyasrCache?: boolean;
    tinyasrCacheError?: string | null;
    whisperModelsStatus?: WhisperModelsStatus | null;
    loadingWhisperModels?: boolean;
    whisperModelsError?: string | null;
    deletingWhisperModelId?: WhisperModelId | null;
    cancellingWhisperDownload?: boolean;
  }>(),
  {
    hardwareError: null,
    tinyasrCache: null,
    loadingTinyasrCache: false,
    clearingTinyasrCache: false,
    tinyasrCacheError: null,
    whisperModelsStatus: null,
    loadingWhisperModels: false,
    whisperModelsError: null,
    deletingWhisperModelId: null,
    cancellingWhisperDownload: false
  }
);

const emit = defineEmits<{
  detectHardware: [];
  selectOption: [option: UnifiedOptionId];
  refreshTinyasrCache: [];
  clearTinyasrCache: [];
  refreshWhisperModels: [];
  cancelWhisperDownload: [];
  deleteWhisperModel: [modelId: WhisperModelId];
}>();

const state = useWorkspaceShell();

const unifiedOptions = computed<UnifiedCardOption[]>(() => [
  {
    id: 'tinyasr',
    title: 'TinyASR',
    roleLabel: 'Default',
    speedFallback: 'Fast on CPU',
    estimatedSizeLabel: '~35 MB/pack',
    desc: 'Automatic 75-language detection on CPU via WebAssembly (~120 MB RAM).'
  },
  ...WHISPER_MODELS.map(model => ({
    id: model.id as UnifiedOptionId,
    title: `Whisper ${model.name}`,
    roleLabel: 'Optional',
    speedFallback: model.speed,
    estimatedSizeLabel: model.estimatedSizeLabel,
    desc: model.desc
  }))
]);

const activeEngine = computed<TranscriptionEngineId>(() =>
  normalizeTranscriptionEngine(state.transcriptionEngine?.value)
);

const activeWhisperModel = computed<WhisperModelId>(() =>
  normalizeWhisperModel(state.whisperModel?.value)
);

const activeOptionId = computed<UnifiedOptionId>(() =>
  activeEngine.value === 'tinyasr' ? 'tinyasr' : activeWhisperModel.value
);

const activeDownload = computed<WhisperModelDownloadState | null>(
  () => props.whisperModelsStatus?.active_download ?? null
);

const isAnyDownloadActive = computed(
  () =>
    activeDownload.value?.status === 'downloading' ||
    activeDownload.value?.status === 'activating'
);

const downloadedWhisperEntries = computed<WhisperModelCacheEntry[]>(() => {
  const models = props.whisperModelsStatus?.models;
  if (!models) return [];
  return WHISPER_MODELS.map(m => models[m.id]).filter(
    (entry): entry is WhisperModelCacheEntry => Boolean(entry?.downloaded)
  );
});

const downloadedWhisperTotalBytes = computed(() =>
  downloadedWhisperEntries.value.reduce(
    (sum, entry) => sum + (entry.size_bytes || entry.estimated_size_bytes || 0),
    0
  )
);

const optionCardRefs = ref<Array<HTMLButtonElement | null>>([]);

function isOptionActive(optionId: UnifiedOptionId): boolean {
  return activeOptionId.value === optionId;
}

function isOptionRecommended(optionId: UnifiedOptionId): boolean {
  if (!props.hardwareProfile) return false;
  if (props.hardwareProfile.recommended_option) {
    return props.hardwareProfile.recommended_option === optionId;
  }
  if (optionId === 'tinyasr') {
    return props.hardwareProfile.recommended_engine === 'tinyasr';
  }
  return (
    props.hardwareProfile.recommended_engine === 'faster-whisper' &&
    props.hardwareProfile.recommended_model === optionId
  );
}

function isWhisperModelDownloaded(optionId: UnifiedOptionId): boolean {
  if (optionId === 'tinyasr') return true;
  return Boolean(props.whisperModelsStatus?.models?.[optionId]?.downloaded);
}

function formatWhisperSize(optionId: UnifiedOptionId): string {
  if (optionId === 'tinyasr') return '';
  const entry = props.whisperModelsStatus?.models?.[optionId];
  if (entry?.size_bytes && entry.size_bytes > 0) {
    return formatStorageBytes(entry.size_bytes);
  }
  return getWhisperModelOption(optionId).estimatedSizeLabel;
}

function isOptionDownloading(optionId: UnifiedOptionId): boolean {
  return (
    optionId !== 'tinyasr' &&
    (activeDownload.value?.status === 'downloading' ||
      activeDownload.value?.status === 'activating') &&
    activeDownload.value.model_id === optionId
  );
}

function isOptionDownloadError(optionId: UnifiedOptionId): boolean {
  return (
    optionId !== 'tinyasr' &&
    activeDownload.value?.status === 'error' &&
    activeDownload.value.model_id === optionId
  );
}

function isOptionBlockedByOtherDownload(optionId: UnifiedOptionId): boolean {
  if (!isAnyDownloadActive.value) return false;
  if (optionId === 'tinyasr') return false;
  if (activeDownload.value?.model_id === optionId) return true;
  return !isWhisperModelDownloaded(optionId);
}

function getOptionEstimateText(optionId: UnifiedOptionId): string | null {
  if (!props.hardwareProfile) return null;
  if (optionId === 'tinyasr') {
    return (
      props.hardwareProfile.engine_estimates?.tinyasr?.display_text ?? null
    );
  }
  return (
    props.hardwareProfile.model_estimates?.[optionId]?.display_text ?? null
  );
}

function getHeavyModelWarning(optionId: UnifiedOptionId): string | null {
  if (optionId === 'tinyasr') return null;
  const capacity = props.hardwareProfile?.model_capacities?.[optionId];
  if (capacity?.status !== 'heavy') return null;
  return capacity.warning || 'May be slow on your PC.';
}

function getWhisperModelLabel(modelId: WhisperModelId): string {
  return getWhisperModelOption(modelId).name;
}

function getOptionTabIndex(optionId: UnifiedOptionId, index: number): number {
  if (isOptionActive(optionId)) return 0;
  return !unifiedOptions.value.some(opt => isOptionActive(opt.id)) &&
    index === 0
    ? 0
    : -1;
}

function resolveButtonEl(
  el: Element | ComponentPublicInstance | null
): HTMLButtonElement | null {
  if (el instanceof HTMLButtonElement) return el;
  if (el && '$el' in el && el.$el instanceof HTMLButtonElement) return el.$el;
  return null;
}

function setOptionCardRef(
  index: number,
  el: Element | ComponentPublicInstance | null
) {
  optionCardRefs.value[index] = resolveButtonEl(el);
}

function onSelectOption(optionId: UnifiedOptionId) {
  if (isOptionBlockedByOtherDownload(optionId)) return;
  emit('selectOption', optionId);
}

function onOptionKeydown(index: number, event: KeyboardEvent) {
  const count = unifiedOptions.value.length;
  if (count === 0) return;

  let step = 0;
  if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
    step = 1;
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
    step = -1;
  }
  if (step === 0) return;

  event.preventDefault();
  for (let i = 1; i <= count; i++) {
    const nextIndex = (index + step * i + count) % count;
    const nextOpt = unifiedOptions.value[nextIndex];
    if (nextOpt && !isOptionBlockedByOtherDownload(nextOpt.id)) {
      optionCardRefs.value[nextIndex]?.focus();
      onSelectOption(nextOpt.id);
      return;
    }
  }
}
</script>
