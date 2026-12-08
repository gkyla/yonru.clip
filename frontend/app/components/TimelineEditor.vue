<template>
  <div
    class="flex-1 flex flex-col bg-[#0a0a0c] overflow-hidden h-full transition-all duration-300"
    :class="{
      'opacity-40 pointer-events-none':
        isOverlayVisible ||
        state?.renderStatus?.value === 'rendering' ||
        state?.isRenderPreviewActive?.value ||
        state?.isEditorLocked?.value
    }"
  >
    <!-- Toolbar -->
    <div
      class="h-10 flex items-center justify-between px-4 bg-[#111113] border-b border-white/5"
    >
      <div class="flex items-center gap-2">
        <div
          class="flex items-center gap-0.5 bg-black/40 rounded p-0.5 border border-white/5"
        >
          <button
            class="px-2 py-1 rounded hover:bg-white/5 text-slate-400 text-[9px] font-bold tracking-wider flex items-center gap-1.5"
            @click="addText"
          >
            <Icon name="ri:text" class="text-violet-400 text-xs" /> TEXT
          </button>
          <button
            ref="audioBtnEl"
            type="button"
            class="px-2 py-1 rounded hover:bg-white/5 text-[9px] font-bold tracking-wider flex items-center gap-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            :class="
              isAudioLibraryOpen
                ? 'bg-emerald-500/15 text-emerald-300'
                : 'text-slate-400'
            "
            @click="toggleAudioLibrary"
          >
            <Icon name="ri:music-2-line" class="text-green-400 text-xs" /> AUDIO
          </button>
          <button
            ref="imageBtnEl"
            type="button"
            data-testid="toolbar-image-btn"
            class="px-2 py-1 rounded hover:bg-white/5 text-[9px] font-bold tracking-wider flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
            :class="
              isImageLibraryOpen
                ? 'bg-cyan-500/15 text-cyan-300'
                : 'text-slate-300'
            "
            @click="toggleImageLibrary"
          >
            <Icon
              name="ri:image-add-line"
              class="text-cyan-400 text-xs"
              aria-hidden="true"
            />
            <span>IMAGE</span>
          </button>
        </div>
        <div class="h-4 w-px bg-white/10"></div>
        <button
          :disabled="!state.selectedTimelineItem.value"
          class="p-1 rounded hover:bg-white/10 text-slate-500 disabled:opacity-20"
          title="Split (K)"
          @click="splitSelected"
        >
          <Icon name="ri:scissors-cut-line" class="text-sm" />
        </button>
        <button
          :disabled="!state.selectedTimelineItem.value"
          class="p-1 rounded hover:bg-red-500/20 text-red-400/60 disabled:opacity-20"
          title="Delete"
          @click="deleteSelected"
        >
          <Icon name="ri:delete-bin-line" class="text-sm" />
        </button>
        <div class="h-4 w-px bg-white/10"></div>
        <button
          class="p-1 rounded text-[9px] font-bold flex items-center gap-1"
          :class="
            snapEnabled
              ? 'bg-sky-500/20 text-sky-400'
              : 'text-slate-600 hover:bg-white/5'
          "
          @click="snapEnabled = !snapEnabled"
        >
          <Icon name="ri:drag-move-2-line" class="text-sm" /> SNAP
        </button>
        <div class="h-4 w-px bg-white/10"></div>
        <button
          :disabled="!state.canUndo.value"
          class="relative group p-1 rounded hover:bg-white/10 text-slate-500 disabled:opacity-20 transition-all text-[10px] font-bold flex items-center gap-1"
          @click="state.undo()"
        >
          <Icon name="ri:arrow-go-back-line" class="text-sm" /> Undo
          <span
            class="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 hidden group-hover:block bg-slate-900 text-slate-200 text-[9px] px-2 py-0.5 rounded shadow-xl whitespace-nowrap pointer-events-none z-50 border border-white/10 font-medium"
          >
            Cmd + Z / Ctrl + Z
          </span>
        </button>
        <button
          :disabled="!state.canRedo.value"
          class="relative group p-1 rounded hover:bg-white/10 text-slate-500 disabled:opacity-20 transition-all text-[10px] font-bold flex items-center gap-1"
          @click="state.redo()"
        >
          <Icon name="ri:arrow-go-forward-line" class="text-sm" /> Redo
          <span
            class="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 hidden group-hover:block bg-slate-900 text-slate-200 text-[9px] px-2 py-0.5 rounded shadow-xl whitespace-nowrap pointer-events-none z-50 border border-white/10 font-medium"
          >
            Cmd + Shift + Z / Ctrl + Shift + Z
          </span>
        </button>
        <!-- Saving indicator -->
        <Transition
          enter-active-class="transition duration-300 ease-out"
          enter-from-class="opacity-0 translate-x-[-4px]"
          enter-to-class="opacity-100 translate-x-0"
          leave-active-class="transition duration-200 ease-in"
          leave-from-class="opacity-100"
          leave-to-class="opacity-0"
        >
          <div
            v-if="state.isSavingHistory.value"
            class="flex items-center gap-2"
          >
            <div class="h-4 w-px bg-white/10"></div>
            <span
              class="flex items-center gap-1 text-[9px] text-amber-400/80 font-bold uppercase tracking-wider"
            >
              <Icon name="ri:loader-4-line" class="text-xs animate-spin" />
              Saving...
            </span>
          </div>
        </Transition>
      </div>
      <div class="flex items-center gap-4">
        <div
          class="flex items-center gap-2 bg-black/30 px-3 py-1 rounded-full border border-white/5"
        >
          <button class="text-white hover:text-red-400" @click="togglePlay">
            <Icon
              :name="state.isPlaying.value ? 'ri:pause-fill' : 'ri:play-fill'"
              class="text-base"
            />
          </button>
          <TimelineTimecode />
        </div>
        <div class="flex items-center gap-0.5 bg-white/5 rounded p-0.5">
          <button
            class="p-1 hover:bg-white/10 rounded text-slate-500"
            @click="zoomOut"
          >
            <Icon name="ri:subtract-line" class="text-xs" />
          </button>
          <div class="w-8 text-center text-[8px] mono text-slate-600">
            {{ Math.round(pxPerSec) }}
          </div>
          <button
            class="p-1 hover:bg-white/10 rounded text-slate-500"
            @click="zoomIn"
          >
            <Icon name="ri:add-line" class="text-xs" />
          </button>
        </div>
      </div>
    </div>

    <!-- Timeline Body -->
    <div class="flex-1 flex overflow-hidden relative select-none min-h-0">
      <!-- Track Headers Rail (Pinned corner + synced vertical scroll) -->
      <div
        class="w-40 bg-[#111113] border-r border-white/5 flex flex-col shrink-0 z-40 min-h-0"
      >
        <div
          ref="addTrackMenuEl"
          class="relative h-6 shrink-0 border-b border-white/5 bg-[#0d0d0f] px-2 flex items-center justify-between gap-1"
        >
          <span
            class="text-[9px] font-bold uppercase tracking-wider text-slate-400"
          >
            Tracks
          </span>
          <button
            type="button"
            data-testid="add-track-dropdown-btn"
            :aria-expanded="isAddTrackMenuOpen"
            aria-controls="add-track-dropdown-panel"
            title="Add Timeline Track"
            class="px-2 py-0.5 bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-slate-200 hover:text-white text-[9px] font-bold tracking-wide flex items-center gap-1 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
            @click.stop="toggleAddTrackMenu"
          >
            <Icon name="ri:add-line" class="text-[10px]" aria-hidden="true" />
            <span>Track</span>
            <Icon
              name="ri:arrow-down-s-line"
              class="text-[10px] transition-transform duration-150"
              :class="{ 'rotate-180': isAddTrackMenuOpen }"
              aria-hidden="true"
            />
          </button>

          <div
            v-if="isAddTrackMenuOpen"
            id="add-track-dropdown-panel"
            data-testid="add-track-dropdown-panel"
            class="absolute left-2 right-2 top-full mt-0.5 bg-[#141418] border border-white/15 shadow-2xl z-50 p-1 flex flex-col gap-0.5"
          >
            <button
              type="button"
              data-testid="add-text-track-btn"
              class="w-full px-2 py-1 text-left bg-violet-500/10 hover:bg-violet-500/25 text-violet-300 text-[10px] font-bold tracking-wide flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
              @click="selectAddTrack('text')"
            >
              <Icon name="ri:text" class="text-[11px]" aria-hidden="true" />
              <span>Text Track</span>
            </button>
            <button
              type="button"
              data-testid="add-image-track-btn"
              class="w-full px-2 py-1 text-left bg-cyan-500/10 hover:bg-cyan-500/25 text-cyan-300 text-[10px] font-bold tracking-wide flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              @click="selectAddTrack('image')"
            >
              <Icon
                name="ri:image-line"
                class="text-[11px]"
                aria-hidden="true"
              />
              <span>Image Track</span>
            </button>
            <button
              type="button"
              data-testid="add-audio-track-btn"
              class="w-full px-2 py-1 text-left bg-emerald-500/10 hover:bg-emerald-500/25 text-emerald-300 text-[10px] font-bold tracking-wide flex items-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
              @click="selectAddTrack('audio')"
            >
              <Icon
                name="ri:music-2-line"
                class="text-[11px]"
                aria-hidden="true"
              />
              <span>Audio Track</span>
            </button>
          </div>
        </div>

        <div
          ref="headerScrollEl"
          data-testid="track-headers-scroll"
          class="flex-1 overflow-y-auto overflow-x-hidden tl-header-scroll min-h-0"
          @scroll="onHeaderScroll"
        >
          <div
            v-for="track in state.timelineTracks.value"
            :key="track.id"
            :data-testid="'track-header-' + track.id"
            :data-track-id="track.id"
            :data-active-track="isTrackActive(track) ? 'true' : 'false'"
            class="border-b border-white/5 px-2.5 flex items-center gap-1.5 relative transition-colors"
            :class="[
              trackHeaderRowClass(track),
              !isVideoTrack(track) ? 'cursor-pointer' : ''
            ]"
            :style="{ height: trackH + 'px' }"
            @click="handleSelectTrack(track)"
          >
            <div
              class="absolute left-0 top-0 bottom-0"
              :class="[
                trackBorderColor(track),
                isTrackActive(track) ? 'w-[3px]' : 'w-[2px] opacity-60'
              ]"
            ></div>
            <Icon
              :name="trackIcon(track)"
              class="text-[10px] shrink-0"
              :class="trackColor(track)"
            />
            <span
              class="text-[9px] font-bold uppercase tracking-wider truncate flex-1 text-slate-300"
            >
              {{ track.name }}
            </span>
            <div class="flex items-center gap-0.5 shrink-0" @click.stop>
              <button
                v-if="isAudioTrack(track) || isVideoTrack(track)"
                type="button"
                :data-testid="'toggle-mute-' + track.id"
                :aria-label="(track.muted ? 'Unmute ' : 'Mute ') + track.name"
                :aria-pressed="Boolean(track.muted)"
                :title="track.muted ? 'Unmute Track' : 'Mute Track'"
                class="p-1 rounded transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                :class="
                  track.muted
                    ? 'text-amber-300 bg-amber-500/15 hover:bg-amber-500/25'
                    : 'text-slate-400 hover:text-white hover:bg-white/10'
                "
                @click="handleToggleMute(track.id)"
              >
                <Icon
                  :name="
                    track.muted ? 'ri:volume-mute-line' : 'ri:volume-up-line'
                  "
                  class="text-[11px]"
                  aria-hidden="true"
                />
              </button>
              <button
                v-if="isTextTrack(track) || isImageTrack(track)"
                type="button"
                :data-testid="'toggle-hide-' + track.id"
                :aria-label="(track.hidden ? 'Show ' : 'Hide ') + track.name"
                :aria-pressed="Boolean(track.hidden)"
                :title="track.hidden ? 'Show Track' : 'Hide Track'"
                class="p-1 rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
                :class="
                  track.hidden
                    ? isImageTrack(track)
                      ? 'text-cyan-300 bg-cyan-500/15 hover:bg-cyan-500/25'
                      : 'text-violet-300 bg-violet-500/15 hover:bg-violet-500/25'
                    : 'text-slate-400 hover:text-white hover:bg-white/10'
                "
                @click="handleToggleVisibility(track.id)"
              >
                <Icon
                  :name="track.hidden ? 'ri:eye-off-line' : 'ri:eye-line'"
                  class="text-[11px]"
                  aria-hidden="true"
                />
              </button>
              <button
                v-if="!isVideoTrack(track)"
                type="button"
                :data-testid="'delete-track-' + track.id"
                :disabled="!isTrackDeletable(track.id)"
                :aria-label="'Delete ' + track.name"
                :title="
                  isTrackDeletable(track.id)
                    ? 'Delete Track'
                    : 'At least 1 track required'
                "
                class="p-1 rounded text-slate-400 hover:text-rose-400 hover:bg-rose-500/15 disabled:opacity-25 disabled:pointer-events-none transition-colors"
                @click="handleDeleteTrack(track.id)"
              >
                <Icon name="ri:delete-bin-line" class="text-[11px]" />
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Scrollable Timeline -->
      <div
        ref="scrollEl"
        class="flex-1 overflow-auto relative tl-scroll min-h-0"
        @scroll="onScroll"
        @wheel="onWheel"
      >
        <!-- Sticky Time Ruler & Pinned Scrubbing Head -->
        <TimelineRuler
          ref="timelineRulerRef"
          :total-w="totalW"
          :px-per-sec="pxPerSec"
          :container-w="containerW"
          :get-scroll-left="getScrollLeft"
          @scrub-start="startRulerScrub"
        />

        <!-- Track Content Area -->
        <div
          data-testid="timeline-tracks-canvas"
          class="relative"
          :style="{
            width: totalW + 'px',
            minHeight: 'calc(100% - 24px)'
          }"
          @mousedown="onTrackBgClick"
        >
          <div
            v-for="track in state.timelineTracks.value"
            :key="track.id"
            :data-testid="'track-lane-' + track.id"
            :data-track-id="track.id"
            :data-track-type="resolveTrackType(track) || track.type"
            class="relative border-b border-white/[0.03] transition-colors"
            :class="trackLaneClass(track)"
            :style="{ height: trackH + 'px' }"
          >
            <!-- Cover Slide block -->
            <div
              v-if="isVideoTrack(track) && isCoverActive"
              class="absolute top-[4px] rounded-[3px] border-l-[3px] border-emerald-500 flex items-center px-2 gap-1 pointer-events-none"
              :style="{
                left: 0,
                width: thumbW + 'px',
                height: trackH - 8 + 'px',
                background: '#064e3b'
              }"
              title="Cover Slide"
            >
              <Icon
                name="ri:image-edit-fill"
                class="text-emerald-400 text-[10px] shrink-0"
              />
              <span
                class="text-[7px] font-bold text-emerald-400 truncate tracking-wider"
                >Cover Slide</span
              >
            </div>
            <div
              v-else-if="isCoverActive && thumbW > 0 && !isAudioTrack(track)"
              data-testid="cover-slide-zone"
              class="absolute top-[4px] rounded-[3px] border-r border-dashed border-emerald-500/25 flex items-center px-2 gap-1 pointer-events-none overflow-hidden"
              :style="{
                left: 0,
                width: thumbW + 'px',
                height: trackH - 8 + 'px',
                background:
                  'repeating-linear-gradient(-45deg, rgba(6,78,59,0.18), rgba(6,78,59,0.18) 4px, rgba(6,78,59,0.06) 4px, rgba(6,78,59,0.06) 8px)'
              }"
              title="Cover Slide Intro Zone"
            >
              <span
                class="text-[7px] font-semibold text-emerald-400/70 truncate tracking-wider"
                >Cover</span
              >
            </div>
            <!-- Track items -->
            <div
              v-for="item in track.items"
              :key="item.id"
              :data-testid="'timeline-item-' + item.id"
              class="absolute top-[4px] rounded-[3px] cursor-move flex items-center px-2 gap-1.5 overflow-hidden border-l-[3px] transition-opacity duration-200"
              :class="[
                itemClasses(track.type, item),
                (!isVideoTrack(track) && track.muted) || track.hidden
                  ? 'opacity-45'
                  : ''
              ]"
              :style="itemStyle(track, item)"
              @mousedown.stop="startMove($event, track.id, item)"
            >
              <div
                v-if="
                  isImageTrack(track) &&
                  typeof item.src === 'string' &&
                  item.src
                "
                class="w-[22px] h-[22px] shrink-0 image-checkerboard-sm border border-white/20 overflow-hidden flex items-center justify-center"
              >
                <img
                  :src="item.src"
                  :alt="item.name || 'Image layer'"
                  width="22"
                  height="22"
                  class="w-full h-full object-contain pointer-events-none"
                />
              </div>
              <span class="text-[8px] font-bold truncate opacity-90">{{
                item.content ||
                item.name ||
                resolveTrackType(track) ||
                track.type
              }}</span>
              <div class="ml-auto shrink-0 flex items-center gap-1">
                <template v-if="isVideoTrack(track) || isAudioTrack(track)">
                  <span
                    v-if="
                      (isVideoTrack(track) && track.muted) ||
                      getItemVolumePercent(item) === 0
                    "
                    data-testid="item-volume-muted-badge"
                    :title="
                      isVideoTrack(track) && track.muted
                        ? 'Track Muted'
                        : 'Muted (0%)'
                    "
                    class="inline-flex items-center px-1 py-[0.5px] rounded-[2px] whitespace-nowrap shrink-0"
                    :class="
                      isVideoTrack(track) && track.muted
                        ? 'bg-amber-500/20 border border-amber-400/35 text-amber-300'
                        : 'bg-black/45 border border-white/15 text-slate-300'
                    "
                  >
                    <Icon
                      name="ri:volume-mute-line"
                      class="text-[9px]"
                      aria-hidden="true"
                    />
                  </span>
                  <span
                    v-else-if="getItemVolumePercent(item) < 100"
                    data-testid="item-volume-badge"
                    class="text-[7px] font-mono tabular-nums whitespace-nowrap shrink-0 px-1 py-[0.5px] rounded-[2px] bg-black/45 border border-white/15 text-slate-200"
                  >
                    {{ getItemVolumePercent(item) }}%
                  </span>
                </template>
                <span class="text-[7px] mono opacity-60 shrink-0"
                  >{{ item.duration.toFixed(1) }}s</span
                >
              </div>
              <!-- Flagged bleep markers anchored to each Main Video segment block -->
              <template
                v-if="isVideoTrack(track) && flaggedSegments.length > 0"
              >
                <div
                  v-for="(marker, i) in getItemFlaggedMarkers(item)"
                  :key="`${item.id}-bleep-${i}`"
                  data-testid="bleep-marker"
                  class="absolute inset-y-0 rounded-[2px] bg-rose-500/25 border-x border-rose-500/50 pointer-events-none z-[5]"
                  :style="{
                    left: marker.localStart * pxPerSec + 'px',
                    width: Math.max(2, marker.duration * pxPerSec) + 'px'
                  }"
                >
                  <div
                    class="absolute top-[1px] left-1/2 -translate-x-1/2 w-1.5 h-1.5 bg-rose-500 rounded-full shadow-[0_0_8px_rgba(244,63,94,0.8)]"
                  ></div>
                </div>
              </template>
              <!-- Resize handles -->
              <div
                class="absolute left-0 top-0 bottom-0 w-[5px] cursor-col-resize z-10 hover:bg-white/10"
                @mousedown.stop="startResize($event, track.id, item, 'start')"
              >
                <div
                  class="absolute right-[1px] top-1/2 -translate-y-1/2 w-[1px] h-3 bg-white/20 rounded"
                ></div>
              </div>
              <div
                class="absolute right-0 top-0 bottom-0 w-[5px] cursor-col-resize z-10 hover:bg-white/10"
                @mousedown.stop="startResize($event, track.id, item, 'end')"
              >
                <div
                  class="absolute left-[1px] top-1/2 -translate-y-1/2 w-[1px] h-3 bg-white/20 rounded"
                ></div>
              </div>
            </div>
          </div>

          <!-- Playhead vertical guide across all track lanes down to the bottom layer -->
          <TimelinePlayhead variant="line" :px-per-sec="pxPerSec" />
        </div>
      </div>
    </div>

    <!-- Properties Inspector Panel (Extracted Deep Module) -->
    <TimelinePropertiesInspector
      :cover-enabled="isCoverActive"
      :cover-duration="activeCoverDuration"
      @delete="deleteSelected"
      @commit-history="state.commitToHistory"
      @open-crop="openEditCropModal"
      @open-preview="openImagePreviewModal"
    />

    <!-- Workspace Audio Library Popover -->
    <AudioLibraryPopover
      v-model="isAudioLibraryOpen"
      :items="state.audioLibrary?.value || []"
      :loading="state.isAudioLibraryLoading?.value || false"
      :anchor-rect="audioAnchorRect"
      :duplicate-prompt="duplicateAudioPrompt"
      @close="closeAudioLibrary"
      @insert="insertAudioFromLibrary"
      @delete="handleDeleteLibraryAudio"
      @trigger-upload="triggerAudioUpload"
      @confirm-replace="confirmReplaceDuplicateAudio"
      @confirm-use-existing="confirmUseExistingDuplicateAudio"
      @cancel-duplicate="duplicateAudioPrompt = null"
    />

    <!-- Workspace Image Library Popover -->
    <ImageLibraryPopover
      v-model="isImageLibraryOpen"
      :items="state.imageLibrary?.value || []"
      :loading="state.isImageLibraryLoading?.value || false"
      :error="state.imageLibraryError?.value ?? null"
      :anchor-rect="imageAnchorRect"
      :duplicate-prompt="duplicateImagePrompt"
      @close="closeImageLibrary"
      @insert="insertImageFromLibrary"
      @crop-and-add="openAddCropModal"
      @delete="handleDeleteLibraryImage"
      @trigger-upload="triggerImageUpload"
      @retry="retryFetchImageLibrary"
      @confirm-replace="confirmReplaceDuplicateImage"
      @confirm-use-existing="confirmUseExistingDuplicateImage"
      @cancel-duplicate="cancelDuplicateImage"
    />

    <!-- Optional Non-Destructive Image Crop Modal -->
    <ImageCropModal
      :open="Boolean(cropModalContext)"
      :mode="cropModalContext?.mode || 'add'"
      :image-src="cropModalContext?.imageSrc || ''"
      :image-name="cropModalContext?.imageName || ''"
      :natural-width="cropModalContext?.naturalWidth || 540"
      :natural-height="cropModalContext?.naturalHeight || 540"
      :initial-crop="cropModalContext?.initialCrop ?? null"
      @close="closeCropModal"
      @apply="handleApplyImageCrop"
    />

    <!-- Full-Size Read-Only Image Preview Modal -->
    <ImagePreviewModal
      :open="Boolean(previewModalContext)"
      :image-src="previewModalContext?.imageSrc || ''"
      :image-name="previewModalContext?.imageName || ''"
      :natural-width="previewModalContext?.naturalWidth || 540"
      :natural-height="previewModalContext?.naturalHeight || 540"
      :crop="previewModalContext?.crop ?? null"
      @close="closeImagePreviewModal"
    />

    <input
      ref="audioInput"
      type="file"
      class="hidden"
      :accept="AUDIO_INPUT_ACCEPT"
      @change="handleAudioFile"
    />
    <input
      ref="imageInput"
      data-testid="image-file-input"
      type="file"
      multiple
      class="hidden"
      :accept="IMAGE_INPUT_ACCEPT"
      @change="handleImageFiles"
    />
  </div>
</template>

<script setup lang="ts">
import {
  ref,
  computed,
  onMounted,
  onActivated,
  onDeactivated,
  onUnmounted,
  watch
} from 'vue';
import type { TimelineGestureHandle } from '../utils/timelineMutationEngine';
import {
  calculateSnapTime,
  calculateDragBounds,
  splitTimelineItem,
  deleteTimelineItemWithRipple,
  findTrackByItemId,
  getItemLeftPx,
  projectCensoredSegmentsForVideoItem,
  resolveTranscriptBaseOffset,
  canDeleteTimelineTrack,
  clampMediaVolume,
  hasTrackIntervalOverlap,
  isAudioTrack,
  isImageTrack,
  isTextTrack,
  isVideoTrack,
  resolveTrackType,
  AUDIO_INPUT_ACCEPT,
  isValidAudioFile,
  resolveAudioFileDuration
} from '../utils/timelineHelpers';
import {
  IMAGE_INPUT_ACCEPT,
  applyCropInPlace,
  computeInitialImagePlacement,
  isValidImageFile
} from '../utils/imageLayerHelpers';
import type { TrackRef } from '../utils/timelineHelpers';
import type {
  TimelineTrack,
  TimelineTrackItem,
  TimelineTrackType,
  AudioLibraryItem,
  ImageLibraryItem,
  ImageCropRect,
  AnchorRect,
  DuplicateAudioPrompt,
  DuplicateImagePrompt
} from '../types/clipper';

import TimelinePropertiesInspector from './editor/TimelinePropertiesInspector.vue';
import AudioLibraryPopover from './editor/AudioLibraryPopover.vue';
import ImageLibraryPopover from './editor/ImageLibraryPopover.vue';
import ImageCropModal from './editor/ImageCropModal.vue';
import ImagePreviewModal from './editor/ImagePreviewModal.vue';
import TimelineTimecode from './editor/TimelineTimecode.vue';
import TimelinePlayhead from './editor/TimelinePlayhead.vue';
import TimelineRuler, {
  type RulerScrubStartPayload
} from './editor/TimelineRuler.vue';

const state = useClipperState();
const isOverlayVisible = useState<boolean>('isOverlayVisible', () => false);
const flaggedSegments = computed(
  () =>
    state.flaggedSegments?.value ??
    state.contentAudit?.value?.flaggedSegments ??
    []
);
const transcriptBaseOffset = computed(() =>
  resolveTranscriptBaseOffset(
    state.fullTranscript?.value,
    state.activeHook?.value
  )
);

const pxPerSec = ref(100);
const scrollEl = ref<HTMLElement | null>(null);
const headerScrollEl = ref<HTMLElement | null>(null);
const timelineRulerRef = ref<InstanceType<typeof TimelineRuler> | null>(null);
const audioInput = ref<HTMLInputElement | null>(null);
const audioBtnEl = ref<HTMLElement | null>(null);
const isAudioLibraryOpen = ref(false);
const audioAnchorRect = ref<AnchorRect | null>(null);
const duplicateAudioPrompt = ref<DuplicateAudioPrompt | null>(null);

const imageInput = ref<HTMLInputElement | null>(null);
const imageBtnEl = ref<HTMLElement | null>(null);
const isImageLibraryOpen = ref(false);
const imageAnchorRect = ref<AnchorRect | null>(null);
const duplicateImagePrompt = ref<DuplicateImagePrompt | null>(null);
const pendingImageUploadQueue = ref<File[]>([]);
const pendingAutoInsertOnResolve = ref(false);

interface ImageModalDisplayFields {
  imageSrc: string;
  imageName: string;
  naturalWidth: number;
  naturalHeight: number;
}

interface CropModalContext extends ImageModalDisplayFields {
  mode: 'add' | 'edit';
  libraryItem?: ImageLibraryItem;
  trackItem?: TimelineTrackItem;
  initialCrop: ImageCropRect | null;
}

interface ImagePreviewModalContext extends ImageModalDisplayFields {
  crop: ImageCropRect | null;
}

const cropModalContext = ref<CropModalContext | null>(null);
const previewModalContext = ref<ImagePreviewModalContext | null>(null);

const addTrackMenuEl = ref<HTMLElement | null>(null);
const isAddTrackMenuOpen = ref(false);
const snapEnabled = ref(true);
const trackH = 40;
const isUserScrolling = ref(false);
const dragTargetTrackId = ref<string | null>(null);
const dragTargetValid = ref(true);
let scrollTimeout: any = null;
let isProgrammaticScroll = false;

// --- Cover Slide ---
const isCoverActive = computed(
  () => state.coverEnabled?.value ?? state.thumbnailEnabled.value ?? false
);
const activeCoverDuration = computed(
  () => state.coverDuration?.value ?? state.thumbnailDuration.value ?? 3
);
const thumbW = computed(() =>
  isCoverActive.value ? activeCoverDuration.value * pxPerSec.value : 0
);
const thumbOffsetPx = computed(() => thumbW.value);

function getItemLeft(
  track: TimelineTrack | { id?: string; type?: string },
  item: TimelineTrackItem | { start: number }
) {
  return getItemLeftPx(
    track,
    item.start,
    pxPerSec.value,
    isCoverActive.value,
    thumbOffsetPx.value
  );
}

function getItemFlaggedMarkers(item: TimelineTrackItem) {
  return projectCensoredSegmentsForVideoItem(
    item,
    flaggedSegments.value,
    transcriptBaseOffset.value
  );
}

// --- Layout ---
const totalW = computed(() => {
  return Math.max(state.timelineDuration.value * pxPerSec.value, 2000);
});

const containerW = ref(800);
let scrollResizeObserver: ResizeObserver | null = null;

function updateContainerWidth() {
  if (scrollEl.value && scrollEl.value.clientWidth > 0) {
    containerW.value = scrollEl.value.clientWidth;
  }
}

function attachScrollResizeObserver() {
  if (
    typeof ResizeObserver === 'undefined' ||
    !scrollEl.value ||
    scrollResizeObserver
  ) {
    return;
  }
  scrollResizeObserver = new ResizeObserver(() => {
    updateContainerWidth();
  });
  scrollResizeObserver.observe(scrollEl.value);
}

function detachScrollResizeObserver() {
  if (scrollResizeObserver) {
    scrollResizeObserver.disconnect();
    scrollResizeObserver = null;
  }
}

function getScrollLeft(): number {
  return scrollEl.value?.scrollLeft ?? 0;
}

// --- Track helpers ---
interface TrackStyleConfig {
  icon: string;
  color: string;
  borderColor: string;
  activeBg: string;
  itemBg: string;
  itemBorder: string;
}

const TRACK_STYLES: Record<TimelineTrackType, TrackStyleConfig> = {
  video: {
    icon: 'ri:film-line',
    color: 'text-blue-400',
    borderColor: 'bg-blue-500',
    activeBg: '',
    itemBg: '#172554',
    itemBorder: '#3b82f6'
  },
  image: {
    icon: 'ri:image-line',
    color: 'text-cyan-400',
    borderColor: 'bg-cyan-400',
    activeBg: 'bg-cyan-500/10',
    itemBg: '#083344',
    itemBorder: '#22d3ee'
  },
  audio: {
    icon: 'ri:volume-up-line',
    color: 'text-green-400',
    borderColor: 'bg-green-500',
    activeBg: 'bg-emerald-500/10',
    itemBg: '#1a3a1a',
    itemBorder: '#38a169'
  },
  text: {
    icon: 'ri:text',
    color: 'text-violet-400',
    borderColor: 'bg-violet-500',
    activeBg: 'bg-violet-500/10',
    itemBg: '#2d1b5e',
    itemBorder: '#805ad5'
  }
};

function trackTypeOf(track: TrackRef): TimelineTrackType {
  return resolveTrackType(track) || 'text';
}
function trackIcon(track: TrackRef) {
  return TRACK_STYLES[trackTypeOf(track)].icon;
}
function trackColor(track: TrackRef) {
  return TRACK_STYLES[trackTypeOf(track)].color;
}
function trackBorderColor(track: TrackRef) {
  return TRACK_STYLES[trackTypeOf(track)].borderColor;
}
function isTrackActive(track: TimelineTrack) {
  const t = trackTypeOf(track);
  if (t !== 'text' && t !== 'image' && t !== 'audio') return false;
  return state?.activeTrackIds?.value?.[t] === track.id;
}
function isTrackDeletable(trackId: string) {
  if (state?.canDeleteTrack) {
    return state.canDeleteTrack(trackId);
  }
  return canDeleteTimelineTrack(state.timelineTracks.value || [], trackId);
}
function trackHeaderRowClass(track: TimelineTrack) {
  if (!isTrackActive(track)) return '';
  return TRACK_STYLES[trackTypeOf(track)].activeBg;
}
function trackLaneClass(track: TimelineTrack) {
  if (dragTargetTrackId.value === track.id) {
    return dragTargetValid.value
      ? 'bg-white/[0.04] ring-1 ring-inset ring-sky-400/60'
      : 'bg-rose-500/10 ring-1 ring-inset ring-rose-500/70';
  }
  if (isTrackActive(track)) {
    return 'bg-white/[0.015]';
  }
  return '';
}
function handleSelectTrack(track: TimelineTrack) {
  const t = trackTypeOf(track);
  if (t === 'text' || t === 'image' || t === 'audio') {
    state.setActiveTrack?.(track.id);
  }
}
function handleAddTrack(type: 'text' | 'image' | 'audio') {
  state.addTrack?.(type);
}

let isAddTrackListenersAttached = false;
function onAddTrackDocumentMouseDown(e: MouseEvent) {
  if (!isAddTrackMenuOpen.value) return;
  const target = e.target as Node | null;
  if (addTrackMenuEl.value && target && addTrackMenuEl.value.contains(target)) {
    return;
  }
  closeAddTrackMenu();
}
function onAddTrackEscapeKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && isAddTrackMenuOpen.value) {
    closeAddTrackMenu();
  }
}
function attachAddTrackListeners() {
  if (typeof window === 'undefined' || isAddTrackListenersAttached) return;
  window.addEventListener('mousedown', onAddTrackDocumentMouseDown);
  window.addEventListener('keydown', onAddTrackEscapeKey);
  isAddTrackListenersAttached = true;
}
function detachAddTrackListeners() {
  if (typeof window === 'undefined' || !isAddTrackListenersAttached) return;
  window.removeEventListener('mousedown', onAddTrackDocumentMouseDown);
  window.removeEventListener('keydown', onAddTrackEscapeKey);
  isAddTrackListenersAttached = false;
}
function closeAddTrackMenu() {
  isAddTrackMenuOpen.value = false;
  detachAddTrackListeners();
}
function toggleAddTrackMenu() {
  if (isAddTrackMenuOpen.value) {
    closeAddTrackMenu();
    return;
  }
  isAudioLibraryOpen.value = false;
  isImageLibraryOpen.value = false;
  isAddTrackMenuOpen.value = true;
  attachAddTrackListeners();
}
function selectAddTrack(type: 'text' | 'image' | 'audio') {
  handleAddTrack(type);
  closeAddTrackMenu();
}
function handleDeleteTrack(trackId: string) {
  if (!isTrackDeletable(trackId)) return;
  state.deleteTrack?.(trackId);
}
function handleToggleMute(trackId: string) {
  state.toggleTrackMute?.(trackId);
}
function handleToggleVisibility(trackId: string) {
  state.toggleTrackVisibility?.(trackId);
}

function itemClasses(_type: string, item: TimelineTrackItem) {
  return item.id === state.selectedTimelineItem.value?.id
    ? 'border border-white/80'
    : 'border border-transparent';
}

function itemStyle(track: TimelineTrack, item: TimelineTrackItem) {
  const styleCfg = TRACK_STYLES[trackTypeOf(track)];
  return {
    left: getItemLeft(track, item) + 'px',
    width: item.duration * pxPerSec.value + 'px',
    height: trackH - 8 + 'px',
    background: styleCfg.itemBg,
    borderLeftColor: styleCfg.itemBorder
  };
}

function getItemVolumePercent(item: TimelineTrackItem): number {
  return Math.round(clampMediaVolume(item.volume, 1) * 100);
}

// --- Zoom ---
function zoomIn() {
  pxPerSec.value = Math.min(500, pxPerSec.value * 1.25);
}
function zoomOut() {
  pxPerSec.value = Math.max(10, pxPerSec.value / 1.25);
}

function onWheel(e: WheelEvent) {
  if (e.ctrlKey || e.metaKey) {
    // Pinch-to-zoom
    e.preventDefault();
    if (e.deltaY < 0) zoomIn();
    else zoomOut();
    return;
  }
  if (!scrollEl.value) return;

  const hasVerticalOverflow =
    scrollEl.value.scrollHeight > scrollEl.value.clientHeight + 1;
  const isHorizontalGesture =
    e.shiftKey ||
    Math.abs(e.deltaX) > Math.abs(e.deltaY) ||
    !hasVerticalOverflow;

  e.preventDefault();
  if (isHorizontalGesture) {
    if (state.isPlaying.value) {
      isUserScrolling.value = true;
      if (scrollTimeout) clearTimeout(scrollTimeout);
      scrollTimeout = setTimeout(() => {
        // Smooth glide back to playhead, then resume 60fps auto-follow
        smoothCenterPlayhead();
        setTimeout(() => {
          isUserScrolling.value = false;
        }, 400);
      }, 1200);
    }
    scrollEl.value.scrollLeft += e.shiftKey
      ? e.deltaY + e.deltaX
      : e.deltaX || e.deltaY;
  } else {
    scrollEl.value.scrollTop += e.deltaY;
  }
}

// --- Scroll (Timeline Viewport Panning + Synced Vertical Header Scroll) ---
function syncVerticalScroll(
  source: HTMLElement | null,
  target: HTMLElement | null
) {
  if (!source || !target) return;
  if (Math.abs(target.scrollTop - source.scrollTop) >= 1) {
    target.scrollTop = source.scrollTop;
  }
}

function onHeaderScroll() {
  syncVerticalScroll(headerScrollEl.value, scrollEl.value);
}

function clearScrollTimeout() {
  if (scrollTimeout) {
    clearTimeout(scrollTimeout);
    scrollTimeout = null;
  }
}

function onScroll() {
  if (!scrollEl.value) return;
  syncVerticalScroll(scrollEl.value, headerScrollEl.value);
  timelineRulerRef.value?.syncScrollLeft(scrollEl.value.scrollLeft);
  if (isProgrammaticScroll || state.isPlaying.value) return;
  isUserScrolling.value = true;
  clearScrollTimeout();
  scrollTimeout = setTimeout(() => {
    isUserScrolling.value = false;
  }, 150);
}

// --- Ruler Drag-to-Scrub ---
const isRulerDragging = ref(false);
let edgeScrollRafId: number | null = null;
let latestScrubClientX = 0;
let cachedScrollRect: DOMRect | null = null;
let activeScrubComputeTime:
  ((clientX: number, currentScrollLeft?: number) => number) | null = null;
let activeScrubMouseMove: ((e: MouseEvent) => void) | null = null;
let activeScrubMouseUp: (() => void) | null = null;

function seekAtClientX(clientX: number) {
  if (!activeScrubComputeTime) return;
  const maxTime = state.timelineDuration.value || 0;
  const rawTime = activeScrubComputeTime(
    clientX,
    scrollEl.value?.scrollLeft ?? 0
  );
  const targetTime = Math.min(maxTime, Math.max(0, rawTime));
  state.seekTo(targetTime);
}

function smoothCenterPlayhead(targetTime?: number) {
  if (!scrollEl.value) return;
  const time =
    typeof targetTime === 'number' ? targetTime : state.currentTime.value;
  const visibleW = scrollEl.value.clientWidth || containerW.value;
  const targetPx = time * pxPerSec.value;
  const targetScroll = Math.max(0, targetPx - visibleW / 2);

  isProgrammaticScroll = true;
  scrollEl.value.scrollTo({
    left: targetScroll,
    behavior: 'smooth'
  });
  timelineRulerRef.value?.syncScrollLeft(targetScroll);
  setTimeout(() => {
    isProgrammaticScroll = false;
  }, 400);
}

function stopEdgeScroll() {
  if (edgeScrollRafId) {
    cancelAnimationFrame(edgeScrollRafId);
    edgeScrollRafId = null;
  }
}

function checkEdgeScroll(clientX: number) {
  if (!scrollEl.value) return;
  const rect = cachedScrollRect ?? scrollEl.value.getBoundingClientRect();
  const edgeZone = 60;
  const leftDist = clientX - rect.left;
  const rightDist = rect.right - clientX;

  let speed = 0;

  if (leftDist < edgeZone) {
    const factor = Math.max(0, 1 - leftDist / edgeZone);
    speed = -Math.min(25, 4 + factor * 21);
  } else if (rightDist < edgeZone) {
    const factor = Math.max(0, 1 - rightDist / edgeZone);
    speed = Math.min(25, 4 + factor * 21);
  }

  if (speed !== 0) {
    if (!edgeScrollRafId) {
      const step = () => {
        if (!isRulerDragging.value || !scrollEl.value) {
          stopEdgeScroll();
          return;
        }
        const nextScrollLeft = Math.max(0, scrollEl.value.scrollLeft + speed);
        scrollEl.value.scrollLeft = nextScrollLeft;
        timelineRulerRef.value?.syncScrollLeft(nextScrollLeft);
        seekAtClientX(latestScrubClientX);
        edgeScrollRafId = requestAnimationFrame(step);
      };
      edgeScrollRafId = requestAnimationFrame(step);
    }
  } else {
    stopEdgeScroll();
  }
}

function cancelRulerScrub() {
  isRulerDragging.value = false;
  stopEdgeScroll();
  if (typeof window !== 'undefined') {
    if (activeScrubMouseMove) {
      window.removeEventListener('mousemove', activeScrubMouseMove);
    }
    if (activeScrubMouseUp) {
      window.removeEventListener('mouseup', activeScrubMouseUp);
    }
  }
  activeScrubMouseMove = null;
  activeScrubMouseUp = null;
  activeScrubComputeTime = null;
  cachedScrollRect = null;
}

function startRulerScrub(payload: RulerScrubStartPayload) {
  const { event: e, computeTimeFromClientX } = payload;
  if (e.button !== 0) return;
  cancelRulerScrub();
  isRulerDragging.value = true;
  state.selectedTimelineItem.value = null;
  latestScrubClientX = e.clientX;
  cachedScrollRect = scrollEl.value?.getBoundingClientRect() ?? null;
  activeScrubComputeTime = computeTimeFromClientX;

  seekAtClientX(e.clientX);

  const onMouseMove = (moveEvent: MouseEvent) => {
    if (!isRulerDragging.value) return;
    latestScrubClientX = moveEvent.clientX;
    seekAtClientX(moveEvent.clientX);
    checkEdgeScroll(moveEvent.clientX);
  };

  const onMouseUp = () => {
    cancelRulerScrub();

    // Smooth glide to center playhead on release (Option A)
    smoothCenterPlayhead();
  };

  activeScrubMouseMove = onMouseMove;
  activeScrubMouseUp = onMouseUp;
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', onMouseUp);
}

// During playback, auto-scroll to keep playhead centered
let rafId: number | null = null;

function startRaf() {
  if (rafId) return;
  const loop = () => {
    if (!state.isPlaying.value || typeof document === 'undefined') {
      stopRaf();
      return;
    }

    // Stop playback if end of timeline reached
    if (state.currentTime.value >= state.timelineDuration.value) {
      state.isPlaying.value = false;
      stopRaf();
      return;
    }

    // Auto-scroll to center playhead
    if (scrollEl.value && !isUserScrolling.value) {
      const visibleW = scrollEl.value.clientWidth || containerW.value;
      const playheadPosPx = state.currentTime.value * pxPerSec.value;
      const targetScroll = Math.max(0, playheadPosPx - visibleW / 2);
      if (Math.abs(scrollEl.value.scrollLeft - targetScroll) >= 0.5) {
        scrollEl.value.scrollLeft = targetScroll;
        timelineRulerRef.value?.syncScrollLeft(targetScroll);
      }
    }
    rafId = requestAnimationFrame(loop);
  };
  rafId = requestAnimationFrame(loop);
}

function stopRaf() {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

// Bring playhead into visible viewport if it moves outside visible area
function ensurePlayheadInView() {
  if (!scrollEl.value) return;
  const currentScroll = scrollEl.value.scrollLeft;
  const visibleWidth = scrollEl.value.clientWidth || containerW.value;
  const playhead = state.currentTime.value * pxPerSec.value;

  if (playhead < currentScroll || playhead > currentScroll + visibleWidth) {
    const targetScroll = Math.max(0, playhead - visibleWidth / 2);
    isProgrammaticScroll = true;
    scrollEl.value.scrollLeft = targetScroll;
    timelineRulerRef.value?.syncScrollLeft(targetScroll);
    setTimeout(() => {
      isProgrammaticScroll = false;
    }, 50);
  }
}

watch(
  () => state.isPlaying.value,
  playing => {
    if (playing) {
      ensurePlayheadInView();
      startRaf();
    } else {
      stopRaf();
    }
  },
  { immediate: true }
);

// --- Play ---
function togglePlay() {
  state.isPlaying.value = !state.isPlaying.value;
}

function onTrackBgClick(e: MouseEvent) {
  if (e.target !== e.currentTarget) return;
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const x = e.clientX - rect.left;
  const targetTime = Math.max(0, x / pxPerSec.value);
  state.seekTo(targetTime);
  state.selectedTimelineItem.value = null;
  smoothCenterPlayhead(targetTime);
}

// --- Add items ---
function addText() {
  state.commitToHistory();
  state.addTimelineItem('text', {
    content: 'NEW TEXT',
    color: '#ffd700',
    fontSize: 80,
    x: 540,
    y: 960
  });
}
function updateAudioAnchorRect() {
  if (!audioBtnEl.value) return;
  const r = audioBtnEl.value.getBoundingClientRect();
  audioAnchorRect.value = {
    top: r.top,
    left: r.left,
    bottom: r.bottom,
    right: r.right,
    width: r.width,
    height: r.height
  };
}

async function toggleAudioLibrary() {
  if (isAudioLibraryOpen.value) {
    closeAudioLibrary();
    return;
  }
  closeAddTrackMenu();
  closeImageLibrary();
  updateAudioAnchorRect();
  duplicateAudioPrompt.value = null;
  isAudioLibraryOpen.value = true;
  if (typeof state.fetchAudioLibrary === 'function') {
    await state.fetchAudioLibrary();
  }
}

function closeAudioLibrary() {
  isAudioLibraryOpen.value = false;
  duplicateAudioPrompt.value = null;
}

function insertAudioFromLibrary(item: AudioLibraryItem) {
  state.commitToHistory();
  state.addTimelineItem('audio', {
    assetId: item.id,
    name: item.name,
    src: item.src,
    duration: item.duration
  });
  closeAudioLibrary();
}

async function handleDeleteLibraryAudio(id: string) {
  if (typeof state.deleteAudioItem === 'function') {
    await state.deleteAudioItem(id);
  }
}

async function confirmReplaceDuplicateAudio() {
  const prompt = duplicateAudioPrompt.value;
  if (!prompt || typeof state.uploadAudioFile !== 'function') return;
  const res = await state.uploadAudioFile(
    prompt.file,
    prompt.duration,
    'replace'
  );
  duplicateAudioPrompt.value = null;
  if (res?.item) {
    insertAudioFromLibrary(res.item);
  }
}

function confirmUseExistingDuplicateAudio() {
  const prompt = duplicateAudioPrompt.value;
  if (!prompt) return;
  duplicateAudioPrompt.value = null;
  insertAudioFromLibrary(prompt.existingItem);
}

function triggerAudioUpload() {
  audioInput.value?.click();
}

async function handleAudioFile(e: Event) {
  const inputEl = e.target as HTMLInputElement;
  const file = inputEl.files?.[0];
  if (!file) return;

  if (!isValidAudioFile(file)) {
    state.showToast(
      'Hanya file audio (.mp3, .wav, .ogg, .aac, .m4a, .flac) yang didukung.',
      'error'
    );
    inputEl.value = '';
    return;
  }

  const duration = await resolveAudioFileDuration(file);

  if (typeof state.uploadAudioFile === 'function') {
    const res = await state.uploadAudioFile(file, duration, 'prompt');
    inputEl.value = '';
    if (!res) return;

    if (res.status === 'duplicate') {
      updateAudioAnchorRect();
      duplicateAudioPrompt.value = {
        file,
        duration,
        existingItem: res.item
      };
      isAudioLibraryOpen.value = true;
      return;
    }

    insertAudioFromLibrary(res.item);
    return;
  }

  const reader = new FileReader();
  reader.onload = ev => {
    state.commitToHistory();
    state.addTimelineItem('audio', {
      name: file.name,
      src: ev.target?.result,
      duration
    });
  };
  reader.readAsDataURL(file);
  inputEl.value = '';
}

// --- Image Library & Crop ---
function updateImageAnchorRect() {
  if (!imageBtnEl.value) return;
  const r = imageBtnEl.value.getBoundingClientRect();
  imageAnchorRect.value = {
    top: r.top,
    left: r.left,
    bottom: r.bottom,
    right: r.right,
    width: r.width,
    height: r.height
  };
}

async function toggleImageLibrary() {
  if (isImageLibraryOpen.value) {
    closeImageLibrary();
    return;
  }
  closeAddTrackMenu();
  closeAudioLibrary();
  updateImageAnchorRect();
  duplicateImagePrompt.value = null;
  isImageLibraryOpen.value = true;
  if (typeof state.fetchImageLibrary === 'function') {
    await state.fetchImageLibrary();
  }
}

async function retryFetchImageLibrary() {
  if (typeof state.fetchImageLibrary === 'function') {
    await state.fetchImageLibrary({ force: true });
  }
}

function closeImageLibrary() {
  isImageLibraryOpen.value = false;
  duplicateImagePrompt.value = null;
  pendingImageUploadQueue.value = [];
  pendingAutoInsertOnResolve.value = false;
}

function insertImageFromLibrary(
  item: ImageLibraryItem,
  crop?: ImageCropRect | null
) {
  const natW = item.width || 540;
  const natH = item.height || 540;
  const placement = computeInitialImagePlacement(natW, natH, crop);
  const coverOffset = isCoverActive.value ? activeCoverDuration.value : 0;
  const videoRelStart = Math.max(
    0,
    Number(state.currentTime.value || 0) - coverOffset
  );
  const remaining = Math.max(
    0.5,
    Math.max(0.5, Number(state.timelineDuration.value || 60) - coverOffset) -
      videoRelStart
  );
  const duration = Math.round(Math.min(5, remaining) * 1000) / 1000;

  state.commitToHistory();
  state.addTimelineItem('image', {
    assetId: item.id,
    name: item.name,
    src: item.src,
    duration,
    x: placement.x,
    y: placement.y,
    width: placement.width,
    height: placement.height,
    naturalWidth: natW,
    naturalHeight: natH,
    opacity: 1,
    ...(placement.crop ? { crop: placement.crop } : {})
  });
  closeImageLibrary();
}

async function handleDeleteLibraryImage(id: string) {
  if (typeof state.deleteImageItem === 'function') {
    await state.deleteImageItem(id);
  }
}

function triggerImageUpload() {
  imageInput.value?.click();
}

async function processImageUploadQueue(
  files: File[],
  autoInsertSingle: boolean
) {
  if (typeof state.uploadImageFile !== 'function') return;
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (!file) continue;
    const res = await state.uploadImageFile(file, 'prompt');
    if (!res) continue;

    if (res.status === 'duplicate') {
      updateImageAnchorRect();
      pendingImageUploadQueue.value = files.slice(i + 1);
      pendingAutoInsertOnResolve.value = autoInsertSingle;
      duplicateImagePrompt.value = {
        file,
        existingItem: res.item
      };
      isImageLibraryOpen.value = true;
      return;
    }

    if (autoInsertSingle) {
      insertImageFromLibrary(res.item);
      return;
    }
  }

  pendingImageUploadQueue.value = [];
  pendingAutoInsertOnResolve.value = false;
  if (!autoInsertSingle) {
    updateImageAnchorRect();
    isImageLibraryOpen.value = true;
  }
}

async function handleImageFiles(e: Event) {
  const inputEl = e.target as HTMLInputElement;
  const rawFiles = Array.from(inputEl.files || []);
  inputEl.value = '';
  if (rawFiles.length === 0) return;

  const validFiles = rawFiles.filter(isValidImageFile);
  if (validFiles.length < rawFiles.length) {
    state.showToast(
      'Only static PNG, JPG, and static WebP images up to 20 MB are supported.',
      'error'
    );
  }
  if (validFiles.length === 0) return;

  const autoInsertSingle = rawFiles.length === 1 && validFiles.length === 1;
  await processImageUploadQueue(validFiles, autoInsertSingle);
}

async function confirmReplaceDuplicateImage() {
  const prompt = duplicateImagePrompt.value;
  if (!prompt || typeof state.uploadImageFile !== 'function') return;
  const res = await state.uploadImageFile(prompt.file, 'replace');
  duplicateImagePrompt.value = null;

  if (pendingAutoInsertOnResolve.value && res?.item) {
    pendingAutoInsertOnResolve.value = false;
    pendingImageUploadQueue.value = [];
    insertImageFromLibrary(res.item);
    return;
  }

  const remainingQueue = [...pendingImageUploadQueue.value];
  pendingImageUploadQueue.value = [];
  pendingAutoInsertOnResolve.value = false;
  if (remainingQueue.length > 0) {
    await processImageUploadQueue(remainingQueue, false);
  }
}

async function confirmUseExistingDuplicateImage() {
  const prompt = duplicateImagePrompt.value;
  if (!prompt) return;
  duplicateImagePrompt.value = null;

  if (pendingAutoInsertOnResolve.value) {
    pendingAutoInsertOnResolve.value = false;
    pendingImageUploadQueue.value = [];
    insertImageFromLibrary(prompt.existingItem);
    return;
  }

  const remainingQueue = [...pendingImageUploadQueue.value];
  pendingImageUploadQueue.value = [];
  pendingAutoInsertOnResolve.value = false;
  if (remainingQueue.length > 0) {
    await processImageUploadQueue(remainingQueue, false);
  }
}

async function cancelDuplicateImage() {
  duplicateImagePrompt.value = null;
  const remainingQueue = [...pendingImageUploadQueue.value];
  pendingImageUploadQueue.value = [];
  pendingAutoInsertOnResolve.value = false;
  if (remainingQueue.length > 0) {
    await processImageUploadQueue(remainingQueue, false);
  }
}

function openAddCropModal(item: ImageLibraryItem) {
  isImageLibraryOpen.value = false;
  cropModalContext.value = {
    mode: 'add',
    libraryItem: item,
    imageSrc: item.src,
    imageName: item.name,
    naturalWidth: item.width || 540,
    naturalHeight: item.height || 540,
    initialCrop: null
  };
}

function resolveTrackItemImageFields(
  item: TimelineTrackItem
): ImageModalDisplayFields {
  return {
    imageSrc: typeof item.src === 'string' ? item.src : '',
    imageName: item.name || 'Image Layer',
    naturalWidth: Number(item.naturalWidth) || Number(item.width) || 540,
    naturalHeight: Number(item.naturalHeight) || Number(item.height) || 540
  };
}

function openEditCropModal(item: TimelineTrackItem) {
  cropModalContext.value = {
    mode: 'edit',
    trackItem: item,
    ...resolveTrackItemImageFields(item),
    initialCrop: item.crop ? { ...item.crop } : null
  };
}

function closeCropModal() {
  cropModalContext.value = null;
}

function openImagePreviewModal(item: TimelineTrackItem) {
  const fields = resolveTrackItemImageFields(item);
  if (!fields.imageSrc) return;
  previewModalContext.value = {
    ...fields,
    crop: item.crop ? { ...item.crop } : null
  };
}

function closeImagePreviewModal() {
  previewModalContext.value = null;
}

function handleApplyImageCrop(crop: ImageCropRect | null) {
  const ctx = cropModalContext.value;
  if (!ctx) return;

  if (ctx.mode === 'add' && ctx.libraryItem) {
    const libraryItem = ctx.libraryItem;
    closeCropModal();
    insertImageFromLibrary(libraryItem, crop);
    return;
  }

  if (ctx.mode === 'edit' && ctx.trackItem) {
    state.commitToHistory();
    const next = applyCropInPlace(ctx.trackItem, crop);
    const cropUpdates = {
      x: next.x,
      y: next.y,
      width: next.width,
      height: next.height,
      crop: next.crop
    };
    if (typeof state.patchTimelineItem === 'function') {
      state.patchTimelineItem(ctx.trackItem, cropUpdates, {
        trackType: 'image'
      });
    } else {
      Object.assign(ctx.trackItem, cropUpdates);
    }
    closeCropModal();
  }
}

// --- Snap logic ---
function snapValue(val: number, trackId?: string): number {
  const track = state.timelineTracks.value.find(
    (t: TimelineTrack) => t.id === (trackId || dragTrackId)
  );
  const isAudio =
    isAudioTrack(track) ||
    isAudioTrack(trackId) ||
    isAudioTrack(dragTrackId) ||
    isAudioTrack(draggingItem?.type);
  return calculateSnapTime(
    val,
    snapEnabled.value,
    pxPerSec.value,
    state.currentTime.value,
    state.timelineTracks.value,
    isCoverActive.value,
    activeCoverDuration.value,
    draggingItem?.id,
    isAudio
  );
}

// --- Drag/Resize ---
let draggingItem: any = null;
let draggingEl: HTMLElement | null = null;
let draggingDurationEl: HTMLElement | null = null;
let dragStartX = 0;
let dragStartY = 0;
let dragStartScrollTop = 0;
let dragSourceTrackIndex = -1;
let dragCandidateTrackIndex = -1;
let dragSourceType = '';
let dragStartVal = 0;
let initialItemStart = 0;
let initialItemDuration = 0;
let pendingStart = 0;
let pendingDuration = 0;
let resizeMode: 'start' | 'end' | null = null;
let dragTrackId = '';
let activeTimelineGesture: TimelineGestureHandle | null = null;

function resolveCandidateTrackIndex(clientY: number): number {
  const tracks = state.timelineTracks.value || [];
  if (resizeMode || dragSourceTrackIndex < 0 || tracks.length === 0) {
    return dragSourceTrackIndex;
  }
  const currentScrollTop = scrollEl.value?.scrollTop ?? 0;
  const dy = clientY - dragStartY + (currentScrollTop - dragStartScrollTop);
  const rowDelta = Math.round(dy / trackH);
  return Math.max(
    0,
    Math.min(tracks.length - 1, dragSourceTrackIndex + rowDelta)
  );
}

function evaluateDragPlacement(
  candidateIdx: number,
  newStart: number,
  newDuration: number
) {
  const tracks = state.timelineTracks.value || [];
  const candidateTrack = candidateIdx >= 0 ? tracks[candidateIdx] : undefined;
  if (!candidateTrack) {
    dragTargetTrackId.value = null;
    dragTargetValid.value = true;
    dragCandidateTrackIndex = dragSourceTrackIndex;
    return;
  }

  const isSameTrack = candidateTrack.id === dragTrackId;
  const sameType =
    isSameTrack || resolveTrackType(candidateTrack) === dragSourceType;
  const overlaps = hasTrackIntervalOverlap(
    candidateTrack.items || [],
    newStart,
    newDuration,
    draggingItem?.id
  );
  const valid = sameType && !overlaps;

  if (isSameTrack) {
    dragTargetTrackId.value = valid ? null : candidateTrack.id;
    dragTargetValid.value = valid;
    dragCandidateTrackIndex = dragSourceTrackIndex;
    return;
  }

  dragTargetTrackId.value = candidateTrack.id;
  dragTargetValid.value = valid;
  dragCandidateTrackIndex = valid ? candidateIdx : dragSourceTrackIndex;
}

function restoreDraggedElementStyles() {
  if (!draggingEl) return;
  draggingEl.style.transform = '';
  const leftPx = getItemLeftPx(
    dragTrackId,
    initialItemStart,
    pxPerSec.value,
    isCoverActive.value,
    thumbOffsetPx.value
  );
  draggingEl.style.left = `${leftPx}px`;
  draggingEl.style.width = `${initialItemDuration * pxPerSec.value}px`;
  if (draggingDurationEl) {
    draggingDurationEl.textContent = `${initialItemDuration.toFixed(1)}s`;
  }
}

function initDragSession(
  e: MouseEvent,
  trackId: string,
  item: TimelineTrackItem,
  targetEl: HTMLElement | null,
  mode: 'start' | 'end' | null
) {
  state.selectedTimelineItem.value = item;
  if (typeof state.beginTimelineGesture === 'function') {
    if (activeTimelineGesture) {
      state.cancelTimelineGesture?.(activeTimelineGesture);
      activeTimelineGesture = null;
    }
    activeTimelineGesture = state.beginTimelineGesture('timeline');
  } else if (state.isDraggingTimelineItem) {
    state.isDraggingTimelineItem.value = true;
  }
  draggingItem = item;
  draggingEl = targetEl;
  draggingDurationEl = draggingEl?.querySelector('.mono') || null;
  dragTrackId = trackId;
  dragStartX = e.clientX;
  dragStartY = e.clientY ?? 0;
  dragStartScrollTop = scrollEl.value?.scrollTop ?? 0;
  const tracks = state.timelineTracks.value || [];
  dragSourceTrackIndex = tracks.findIndex(
    (t: TimelineTrack) => t.id === trackId
  );
  dragCandidateTrackIndex = dragSourceTrackIndex;
  dragSourceType =
    resolveTrackType(tracks[dragSourceTrackIndex] ?? trackId) || '';
  dragTargetTrackId.value = null;
  dragTargetValid.value = true;
  dragStartVal = mode === 'end' ? item.duration : item.start;
  initialItemStart = item.start;
  initialItemDuration = item.duration;
  pendingStart = item.start;
  pendingDuration = item.duration;
  resizeMode = mode;
  window.addEventListener('mousemove', onDrag);
  window.addEventListener('mouseup', stopDrag);
}

function startMove(e: MouseEvent, trackId: string, item: TimelineTrackItem) {
  initDragSession(
    e,
    trackId,
    item,
    (e.currentTarget as HTMLElement) || null,
    null
  );
}

function startResize(
  e: MouseEvent,
  trackId: string,
  item: TimelineTrackItem,
  mode: 'start' | 'end'
) {
  initDragSession(
    e,
    trackId,
    item,
    (e.currentTarget as HTMLElement)?.parentElement || null,
    mode
  );
}

function onDrag(e: MouseEvent) {
  if (!draggingItem) return;
  const dx = (e.clientX - dragStartX) / pxPerSec.value;
  const tracks = state.timelineTracks.value || [];
  const candidateIdx = resolveCandidateTrackIndex(e.clientY ?? dragStartY);
  const candidateTrack = candidateIdx >= 0 ? tracks[candidateIdx] : undefined;
  const sameTypeAsSource = Boolean(
    candidateTrack && resolveTrackType(candidateTrack) === dragSourceType
  );
  const previewTrackId =
    !resizeMode && candidateTrack && sameTypeAsSource
      ? candidateTrack.id
      : dragTrackId;

  const bounds = calculateDragBounds(
    resizeMode || 'move',
    dragStartVal,
    dx,
    {
      ...draggingItem,
      start: pendingStart,
      duration: pendingDuration
    },
    val => snapValue(val, previewTrackId)
  );
  pendingStart = bounds.newStart;
  pendingDuration = bounds.newDuration;

  evaluateDragPlacement(candidateIdx, pendingStart, pendingDuration);

  if (draggingEl) {
    const leftPx = getItemLeftPx(
      previewTrackId,
      pendingStart,
      pxPerSec.value,
      isCoverActive.value,
      thumbOffsetPx.value
    );
    draggingEl.style.left = `${leftPx}px`;
    draggingEl.style.width = `${pendingDuration * pxPerSec.value}px`;
    if (!resizeMode && dragSourceTrackIndex >= 0) {
      const rowOffsetPx =
        (dragCandidateTrackIndex - dragSourceTrackIndex) * trackH;
      draggingEl.style.transform =
        rowOffsetPx !== 0 ? `translateY(${rowOffsetPx}px)` : '';
    }
    if (draggingDurationEl && resizeMode) {
      draggingDurationEl.textContent = `${pendingDuration.toFixed(1)}s`;
    }
  }
}

function stopDrag() {
  window.removeEventListener('mousemove', onDrag);
  window.removeEventListener('mouseup', stopDrag);

  const targetTrackId = dragTargetTrackId.value;
  const isTargetValid = dragTargetValid.value;
  dragTargetTrackId.value = null;
  dragTargetValid.value = true;

  if (draggingEl) {
    draggingEl.style.transform = '';
  }

  if (draggingItem) {
    const hasTimeChanged =
      Math.abs(pendingStart - initialItemStart) > 0.0001 ||
      Math.abs(pendingDuration - initialItemDuration) > 0.0001;
    const isCrossTrack = Boolean(
      targetTrackId && targetTrackId !== dragTrackId
    );
    let didCommitChange = false;

    if (isCrossTrack && targetTrackId) {
      if (isTargetValid && state.moveTimelineItemToTrack) {
        state.commitToHistory?.();
        const moved = state.moveTimelineItemToTrack(
          draggingItem.id,
          dragTrackId,
          targetTrackId,
          pendingStart,
          pendingDuration
        );
        if (moved) {
          didCommitChange = true;
        } else {
          restoreDraggedElementStyles();
        }
      } else {
        restoreDraggedElementStyles();
      }
    } else if (hasTimeChanged) {
      const tracks = state.timelineTracks.value || [];
      const sourceTrack = tracks.find(
        (t: TimelineTrack) => t.id === dragTrackId
      );
      const overlapsSameTrack =
        sourceTrack &&
        hasTrackIntervalOverlap(
          sourceTrack.items || [],
          pendingStart,
          pendingDuration,
          draggingItem.id
        );
      if (isTargetValid && !overlapsSameTrack) {
        state.commitToHistory?.();
        if (typeof state.patchTimelineItem === 'function') {
          state.patchTimelineItem(
            { trackId: dragTrackId, itemId: draggingItem.id },
            { start: pendingStart, duration: pendingDuration }
          );
        } else {
          if (state.isDraggingTimelineItem) {
            state.isDraggingTimelineItem.value = false;
          }
          draggingItem.start = pendingStart;
          draggingItem.duration = pendingDuration;
        }
        didCommitChange = true;
      } else {
        restoreDraggedElementStyles();
      }
    }

    if (activeTimelineGesture) {
      if (
        didCommitChange &&
        typeof state.commitTimelineGesture === 'function'
      ) {
        state.commitTimelineGesture(activeTimelineGesture);
      } else if (typeof state.cancelTimelineGesture === 'function') {
        state.cancelTimelineGesture(activeTimelineGesture);
      }
      activeTimelineGesture = null;
    } else if (state.isDraggingTimelineItem) {
      state.isDraggingTimelineItem.value = false;
    }

    draggingItem = null;
    draggingEl = null;
    draggingDurationEl = null;
  } else if (activeTimelineGesture) {
    state.cancelTimelineGesture?.(activeTimelineGesture);
    activeTimelineGesture = null;
  } else if (state.isDraggingTimelineItem) {
    state.isDraggingTimelineItem.value = false;
  }
}

// --- Delete / Split ---
function deleteSelected() {
  if (!state.selectedTimelineItem.value) return;
  state.commitToHistory();
  const itemToDelete = { ...state.selectedTimelineItem.value };
  const track = findTrackByItemId(state.timelineTracks.value, itemToDelete.id);
  const trackId = track?.id || '';

  const result = deleteTimelineItemWithRipple(
    state.timelineTracks.value,
    state.fullTranscript?.value || [],
    itemToDelete,
    trackId,
    state.currentTime.value,
    isCoverActive.value,
    activeCoverDuration.value
  );

  if (typeof state.replaceTimelineTracks === 'function') {
    state.replaceTimelineTracks(result.updatedTracks);
  } else {
    state.timelineTracks.value = result.updatedTracks;
  }
  state.currentTime.value = result.updatedCurrentTime;
  if (isVideoTrack(track || trackId) && state.fullTranscript) {
    state.fullTranscript.value = result.updatedTranscript;
  }
  state.selectedTimelineItem.value = null;
}

function splitSelected() {
  const item = state.selectedTimelineItem.value;
  if (!item) return;
  const track = findTrackByItemId(state.timelineTracks.value, item.id);
  const isAudio = isAudioTrack(track) || isAudioTrack(item.type);
  const offset =
    isCoverActive.value && !isAudio ? activeCoverDuration.value : 0;
  const cut = state.currentTime.value - offset;

  const splitResult = splitTimelineItem(item, cut);
  if (splitResult) {
    state.commitToHistory();
    if (typeof state.patchTimelineItem === 'function') {
      state.patchTimelineItem(
        { trackId: track?.id, itemId: item.id },
        { duration: splitResult.firstItem.duration },
        { persist: !track }
      );
    } else {
      item.duration = splitResult.firstItem.duration;
    }
    if (track) {
      state.addTimelineItem(track.id, splitResult.secondItem, {
        forceTrack: true
      });
      const updatedTrack = state.timelineTracks.value.find(
        (t: TimelineTrack) => t.id === track.id
      );
      const insertedSecondItem = updatedTrack?.items.find(
        (i: TimelineTrackItem) => i.id === splitResult.secondItem.id
      );
      state.selectedTimelineItem.value =
        insertedSecondItem ?? splitResult.secondItem;
    }
  }
}

// --- Keyboard ---
function onKeyDown(e: KeyboardEvent) {
  if (
    isOverlayVisible.value ||
    cropModalContext.value !== null ||
    previewModalContext.value !== null ||
    state?.renderStatus?.value === 'rendering' ||
    state?.isRenderPreviewActive?.value ||
    state?.isEditorLocked?.value
  ) {
    return;
  }
  if (
    e.target instanceof HTMLTextAreaElement ||
    e.target instanceof HTMLInputElement
  )
    return;
  if (e.target instanceof HTMLElement && e.target.isContentEditable) return;

  const isMeta = e.metaKey || e.ctrlKey;
  if (isMeta && e.key?.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) {
      state.redo();
    } else {
      state.undo();
    }
    return;
  } else if (isMeta && e.key?.toLowerCase() === 'y') {
    e.preventDefault();
    state.redo();
    return;
  }

  if (e.key === ' ' || e.code === 'Space') {
    e.preventDefault();
    togglePlay();
  } else if (e.key === 'Delete' || e.key === 'Backspace') deleteSelected();
  else if (e.key === 'k' || e.key === 'K') splitSelected();
}

let isKeydownAttached = false;

function attachKeydown() {
  if (typeof window === 'undefined' || isKeydownAttached) return;
  window.addEventListener('keydown', onKeyDown);
  isKeydownAttached = true;
}

function detachKeydown() {
  if (typeof window === 'undefined' || !isKeydownAttached) return;
  window.removeEventListener('keydown', onKeyDown);
  isKeydownAttached = false;
}

onMounted(() => {
  attachKeydown();
  updateContainerWidth();
  attachScrollResizeObserver();
});

onActivated(() => {
  attachKeydown();
  updateContainerWidth();
  attachScrollResizeObserver();
});

onDeactivated(() => {
  detachKeydown();
  closeAddTrackMenu();
  if (state?.isPlaying) {
    state.isPlaying.value = false;
  }
  stopRaf();
  stopEdgeScroll();
  cancelRulerScrub();
  clearScrollTimeout();
  if (draggingItem) {
    stopDrag();
  }
});

onUnmounted(() => {
  detachKeydown();
  closeAddTrackMenu();
  detachScrollResizeObserver();
  if (typeof window !== 'undefined') {
    window.removeEventListener('mousemove', onDrag);
    window.removeEventListener('mouseup', stopDrag);
  }
  if (activeTimelineGesture) {
    state.cancelTimelineGesture?.(activeTimelineGesture);
    activeTimelineGesture = null;
  }
  stopRaf();
  stopEdgeScroll();
  cancelRulerScrub();
  clearScrollTimeout();
});
</script>

<style scoped>
.tl-scroll::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}
.tl-scroll::-webkit-scrollbar-track {
  background: transparent;
}
.tl-scroll::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.08);
  border-radius: 0;
}
.tl-scroll::-webkit-scrollbar-thumb:hover {
  background: rgba(255, 255, 255, 0.16);
}
.tl-header-scroll {
  scrollbar-width: none;
  -ms-overflow-style: none;
}
.tl-header-scroll::-webkit-scrollbar {
  display: none;
}
</style>
