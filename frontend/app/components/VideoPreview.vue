<template>
  <div
    v-if="state"
    ref="container"
    class="relative shrink-0 flex items-center justify-center transition-all duration-500 self-center mx-auto"
    :style="containerStyle"
  >
    <!-- 1080x1920 Canvas scaled to fit container -->
    <div
      class="absolute top-1/2 left-1/2 w-[1080px] h-[1920px] overflow-hidden rounded-[36px] bg-black"
      :style="contentStyle"
    >
      <!-- Rendered video output (Rendered Clip Preview Canvas) -->
      <div
        v-if="state?.outputUrl?.value"
        data-testid="rendered-clip-preview"
        class="absolute inset-0 z-50 bg-black flex flex-col items-center justify-center select-none overflow-hidden"
        @mousemove="onPlayerMouseMove"
        @mouseleave="onPlayerMouseLeave"
      >
        <!-- The Rendered Video Element -->
        <video
          ref="renderedVideo"
          data-testid="rendered-video-element"
          :src="state?.outputUrl?.value"
          class="w-full h-full object-contain cursor-pointer"
          playsinline
          preload="auto"
          @timeupdate="onRenderedTimeUpdate"
          @loadedmetadata="onRenderedLoadedMetadata"
          @ended="onRenderedEnded"
          @click="toggleRenderedPlayback"
        ></video>

        <!-- Center Play/Pause Flash Indicator -->
        <Transition
          enter-active-class="transition duration-150 ease-out"
          enter-from-class="opacity-0 scale-75"
          enter-to-class="opacity-100 scale-100"
          leave-active-class="transition duration-300 ease-in"
          leave-from-class="opacity-100 scale-100"
          leave-to-class="opacity-0 scale-125"
        >
          <div
            v-if="showCenterPlayFlash"
            class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none z-40 w-36 h-36 rounded-full bg-black/60 backdrop-blur-md border border-white/20 flex items-center justify-center text-white"
          >
            <Icon
              :name="isRenderedPlaying ? 'ri:play-fill' : 'ri:pause-fill'"
              class="text-6xl text-white ml-1"
            />
          </div>
        </Transition>

        <!-- Top Floating Header Action Bar -->
        <div
          class="absolute top-10 left-10 right-10 z-40 flex items-center justify-between pointer-events-auto transition-opacity duration-300 ease-out"
          :class="
            isControlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
          "
        >
          <!-- Back to Editor button -->
          <button
            data-testid="back-to-editor-btn"
            class="bg-surface-dark/90 hover:bg-surface-panel/90 border border-surface-border text-white text-[28px] font-bold px-7 py-3.5 rounded-2xl flex items-center gap-3 transition-all backdrop-blur-md shadow-xl hover:scale-[1.02] active:scale-[0.98]"
            @click="exitRenderPreview"
          >
            <Icon
              name="ri:arrow-left-line"
              class="text-[32px] text-accent-500"
            />
            <span>Back to Editor</span>
          </button>

          <!-- Right Action Pill: Open Folder & Download -->
          <div class="flex items-center gap-4">
            <button
              data-testid="open-folder-canvas-btn"
              class="bg-surface-dark/90 hover:bg-surface-panel/90 border border-surface-border text-slate-200 hover:text-white text-[28px] font-bold px-7 py-3.5 rounded-2xl flex items-center gap-3 transition-all backdrop-blur-md shadow-xl hover:scale-[1.02] active:scale-[0.98]"
              @click="openRenderFolder"
            >
              <Icon
                name="ri:folder-open-line"
                class="text-[32px] text-accent-400"
              />
              <span>Open Folder</span>
            </button>
            <a
              data-testid="download-canvas-btn"
              :href="state?.outputUrl?.value"
              download
              class="bg-accent-500 hover:bg-accent-400 text-black text-[28px] font-extrabold px-8 py-3.5 rounded-2xl flex items-center gap-3 transition-all shadow-xl hover:scale-[1.02] active:scale-[0.98]"
            >
              <Icon name="ri:download-2-fill" class="text-[32px]" />
              <span>Download</span>
            </a>
          </div>
        </div>

        <!-- Studio Playback Control Deck (Bottom Floating Deck) -->
        <div
          data-testid="studio-control-deck"
          class="absolute bottom-10 left-8 right-8 z-40 bg-[#060608]/90 backdrop-blur-2xl border border-white/10 rounded-[32px] px-8 py-5 flex items-center gap-6 shadow-2xl transition-opacity duration-300 ease-out pointer-events-auto"
          :class="
            isControlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
          "
        >
          <!-- Play / Pause Button -->
          <button
            data-testid="player-play-btn"
            class="text-white hover:text-accent-500 transition-colors shrink-0 flex items-center justify-center p-2 rounded-xl active:scale-95"
            @click.stop="toggleRenderedPlayback"
          >
            <Icon
              :name="isRenderedPlaying ? 'ri:pause-fill' : 'ri:play-fill'"
              class="text-[44px]"
            />
          </button>

          <!-- Scrubber Container -->
          <div
            ref="scrubberTrackRef"
            data-testid="player-scrubber"
            class="flex-1 relative flex items-center h-12 cursor-pointer group/scrub"
            @mousedown="startRenderedScrub"
            @touchstart.passive="startRenderedScrubTouch"
          >
            <!-- Background Track -->
            <div
              class="w-full h-3 bg-white/20 rounded-full overflow-hidden group-hover/scrub:h-4 transition-all"
            >
              <!-- Filled Progress Track (Matte Gold, NO glow) -->
              <div
                class="h-full bg-accent-500 rounded-full"
                :style="{ width: `${renderedProgressPercent}%` }"
              ></div>
            </div>

            <!-- Scrubber Thumb (White circle) -->
            <div
              class="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-7 h-7 rounded-full bg-white border-2 border-black/40 shadow-md group-hover/scrub:scale-125 transition-transform pointer-events-none"
              :style="{ left: `${renderedProgressPercent}%` }"
            ></div>
          </div>

          <!-- Time Display (Sans-serif, Tabular Nums, NO Monospace) -->
          <div
            data-testid="player-time-display"
            class="text-slate-300 font-sans font-medium tabular-nums text-[26px] tracking-normal shrink-0 select-none whitespace-nowrap"
          >
            {{ formatTimeDisplay(renderedCurrentTime) }} /
            {{ formatTimeDisplay(renderedDuration) }}
          </div>

          <!-- Volume Control with Vertical Slider Popover -->
          <div
            data-testid="player-volume-control"
            class="relative shrink-0 flex items-center justify-center group/volume"
            @mouseenter="onVolumeMouseEnter"
            @mouseleave="onVolumeMouseLeave"
          >
            <!-- Vertical Volume Slider Popover -->
            <div
              data-testid="player-volume-popover"
              class="absolute bottom-full mb-4 left-1/2 -translate-x-1/2 bg-[#060608]/95 backdrop-blur-2xl border border-white/10 rounded-[24px] py-4 px-3 flex flex-col items-center gap-3 shadow-2xl select-none z-50 w-16 transition-all duration-200"
              :class="
                isVolumePopoverOpen
                  ? 'opacity-100 translate-y-0 pointer-events-auto'
                  : 'opacity-0 translate-y-2 pointer-events-none group-hover/volume:opacity-100 group-hover/volume:translate-y-0 group-hover/volume:pointer-events-auto'
              "
            >
              <!-- Percentage text (clean sans-serif, tabular-nums, no monospace) -->
              <span
                data-testid="player-volume-percent"
                class="text-[20px] font-sans font-medium tabular-nums text-slate-300"
              >
                {{ Math.round((isRenderedMuted ? 0 : renderedVolume) * 100) }}%
              </span>

              <!-- Vertical Track Container -->
              <div
                ref="volumeTrackRef"
                data-testid="player-vertical-volume-bar"
                class="w-8 h-36 relative flex items-center justify-center cursor-pointer group/vtrack py-1"
                @mousedown="startVolumeScrub"
                @touchstart.passive="startVolumeScrubTouch"
              >
                <!-- Background Track -->
                <div
                  class="w-2.5 h-full bg-white/20 rounded-full relative overflow-hidden group-hover/vtrack:w-3.5 transition-all flex flex-col justify-end"
                >
                  <!-- Filled Level Track (Matte Gold) -->
                  <div
                    class="w-full bg-accent-500 rounded-full transition-all"
                    :style="{
                      height: `${isRenderedMuted ? 0 : renderedVolume * 100}%`
                    }"
                  ></div>
                </div>

                <!-- Volume Thumb Handle -->
                <div
                  class="absolute left-1/2 -translate-x-1/2 w-6 h-6 rounded-full bg-white border-2 border-black/40 shadow-md group-hover/vtrack:scale-125 transition-transform pointer-events-none"
                  :style="{
                    bottom: `calc(${isRenderedMuted ? 0 : renderedVolume * 100}% - 12px)`
                  }"
                ></div>
              </div>
            </div>

            <!-- Mute / Unmute Button -->
            <button
              data-testid="player-mute-btn"
              class="text-slate-300 hover:text-white transition-colors p-2 rounded-xl active:scale-95 flex items-center justify-center"
              @click.stop="toggleRenderedMute"
            >
              <Icon :name="renderedVolumeIcon" class="text-[36px]" />
            </button>
          </div>

          <!-- Fullscreen Button -->
          <button
            data-testid="player-fullscreen-btn"
            class="text-slate-300 hover:text-white transition-colors shrink-0 p-2 rounded-xl active:scale-95"
            @click.stop="toggleRenderedFullscreen"
          >
            <Icon
              :name="
                isRenderedFullscreen
                  ? 'ri:fullscreen-exit-line'
                  : 'ri:fullscreen-line'
              "
              class="text-[36px]"
            />
          </button>
        </div>
      </div>

      <!-- Draggable crop preview -->
      <div
        v-if="state?.videoUrl?.value && !state?.outputUrl?.value"
        class="absolute inset-0 z-30 bg-black select-none"
        :class="
          canDragCanvas
            ? 'cursor-grab active:cursor-grabbing'
            : 'cursor-default'
        "
        @mousedown="startDrag"
        @mousemove="onDrag"
        @mouseup="stopDrag"
        @mouseleave="stopDrag"
        @touchstart.prevent="startDragTouch"
        @touchmove.prevent="onDragTouch"
        @touchend="stopDrag"
        @wheel="handleCanvasWheel"
      >
        <!-- Remotion In-Memory Player -->
        <ClientOnly>
          <RemotionPlayer
            :bridge="preview.bridge"
            class="absolute inset-0 w-full h-full pointer-events-none z-20 opacity-100 transition-opacity duration-300"
          />
          <template #fallback>
            <div
              class="absolute inset-0 w-full h-full bg-black/40 flex items-center justify-center pointer-events-none z-20"
            >
              <div
                class="flex items-center gap-3 text-slate-400 text-[20px] font-mono"
              >
                <Icon
                  name="ri:loader-4-line"
                  class="animate-spin text-[28px] text-accent-500"
                />
                <span>Loading video player...</span>
              </div>
            </div>
          </template>
        </ClientOnly>

        <!-- Crop guide lines (Vertical only) -->
        <div
          v-if="state?.videoLayout?.value !== 'landscape'"
          class="absolute inset-0 pointer-events-none z-10"
        >
          <div
            class="absolute inset-y-0 w-[3px] bg-white/20"
            style="left: 33.33%"
          ></div>
          <div
            class="absolute inset-y-0 w-[3px] bg-white/20"
            style="left: 66.66%"
          ></div>
          <div
            class="absolute inset-x-0 h-[3px] bg-white/20"
            style="top: 33.33%"
          ></div>
          <div
            class="absolute inset-x-0 h-[3px] bg-white/20"
            style="top: 66.66%"
          ></div>
        </div>
      </div>

      <!-- Empty state -->
      <div
        v-if="
          !state.videoUrl.value &&
          !state.outputUrl.value &&
          !isProcessing &&
          !state.isMediaLoading.value
        "
        class="text-center flex flex-col items-center justify-center text-slate-500 p-12 absolute inset-0 z-0 bg-surface-dark/80 text-[42px]"
      >
        <div
          class="w-[192px] h-[192px] rounded-full bg-surface-panel border-[3px] border-surface-border flex items-center justify-center mb-12"
        >
          <Icon name="ri:play-line" class="text-[96px] text-slate-400" />
        </div>
        <h3 class="font-medium text-slate-300">NO MEDIA LOADED</h3>
        <p
          class="text-[32px] mt-4 max-w-[600px] text-slate-500 leading-relaxed"
        >
          Paste a YouTube URL and click extract to begin processing.
        </p>
      </div>

      <!-- Interactive Overlay Layers (Konva: Image hitboxes + Text Layers) -->
      <ClientOnly>
        <div
          v-if="
            state.videoUrl.value &&
            (hasVisibleTimelineTextItems || hasVisibleTimelineImageItems) &&
            !state.thumbnailEditMode.value &&
            !isInThumbnailWindow &&
            !state.outputUrl?.value
          "
          class="absolute inset-0 z-[45]"
          :class="
            !state.splitFramingMode?.value &&
            (activeTextItems.length > 0 || activeImageItems.length > 0)
              ? 'pointer-events-auto'
              : 'pointer-events-none'
          "
          :style="
            !state.splitFramingMode?.value && isRotatingImage
              ? { cursor: ROTATE_CURSOR }
              : undefined
          "
        >
          <v-stage
            ref="mainStageRef"
            :config="{ width: 1080, height: 1920 }"
            @click="handleStageClick"
            @tap="handleStageClick"
          >
            <v-layer>
              <!-- Image Hitboxes render before Text Labels so text stays interactive on top -->
              <v-rect
                v-for="item in activeImageItems"
                :key="'img-hit-' + item.id"
                data-testid="image-hitbox"
                :config="{
                  x: (item.x ?? 0) + (item.width ?? 540) / 2,
                  y: (item.y ?? 0) + (item.height ?? 540) / 2,
                  offsetX: (item.width ?? 540) / 2,
                  offsetY: (item.height ?? 540) / 2,
                  width: item.width ?? 540,
                  height: item.height ?? 540,
                  rotation: item.rotation ?? 0,
                  fill: 'rgba(0, 0, 0, 0.001)',
                  name: 'img-' + item.id,
                  draggable: true
                }"
                @mousedown="selectImageItem(item)"
                @touchstart="selectImageItem(item)"
                @click="selectImageItem(item)"
                @tap="selectImageItem(item)"
                @dragstart="onImageDragStart($event, item)"
                @dragmove="onImageDragMove($event, item)"
                @dragend="onImageDragEnd($event, item)"
                @transformstart="onImageTransformStart($event, item)"
                @transform="onImageTransform($event, item)"
                @transformend="onImageTransformEnd($event, item)"
                @mouseenter="handleMouseEnterLabel"
                @mouseleave="handleMouseLeaveLabel"
              />
              <v-label
                v-for="item in activeTextItems"
                :key="item.id"
                :config="{
                  x: item.x ?? 540,
                  y: item.y ?? 960,
                  name: item.id,
                  draggable: true,
                  offset: { x: 0, y: 0 },
                  visible: editingItemId !== item.id
                }"
                @dragstart="onTextDragStart($event, item)"
                @dragmove="onTextDragMove($event, item)"
                @dragend="onTextDragEnd($event, item)"
                @transformstart="onTextTransformStart($event, item)"
                @transform="handleTransform($event, item)"
                @transformend="onTextTransformEnd($event, item)"
                @click="selectItem(item)"
                @tap="selectItem(item)"
                @dblclick="startEditing(item)"
                @dbltap="startEditing(item)"
                @mouseenter="handleMouseEnterLabel"
                @mouseleave="handleMouseLeaveLabel"
                @draw="onLabelRender"
              >
                <v-tag
                  :config="{
                    fill: item.backgroundColor || '#000000',
                    opacity: item.showBackground
                      ? (item.backgroundOpacity ?? 0.7)
                      : 0,
                    cornerRadius: 10,
                    padding: 0,
                    listening: false
                  }"
                />
                <v-text
                  :config="{
                    text: transformText(
                      item.content || 'NEW TEXT',
                      item.textTransform
                    ),
                    fontSize: item.fontSize || 80,
                    fill: item.color || '#FFFFFF',
                    fontFamily: item.font || 'Outfit',
                    fontStyle: item.fontWeight
                      ? String(item.fontWeight)
                      : '900',
                    align: item.align || 'center',
                    verticalAlign: 'middle',
                    lineHeight: item.lineHeight ?? 1.1,
                    stroke: item.strokeColor || '#000000',
                    strokeWidth: item.showStroke
                      ? (item.strokeWidth ?? 5) * 2
                      : 0,
                    strokeEnabled:
                      Boolean(item.showStroke) && (item.strokeWidth ?? 5) > 0,
                    fillAfterStrokeEnabled: true,
                    shadowColor: item.shadowColor || '#000000',
                    shadowBlur:
                      (item.shadowBlur ?? 0) > 0 ? item.shadowBlur : 0,
                    shadowOffset: {
                      x: item.shadowOffsetX ?? 5,
                      y: item.shadowOffsetY ?? 5
                    },
                    shadowOpacity: item.shadowOpacity ?? 0.5,
                    shadowEnabled:
                      (item.shadowBlur ?? 0) > 0 &&
                      (item.shadowOpacity ?? 0.5) > 0,
                    letterSpacing: item.letterSpacing ?? 0,
                    opacity: item.opacity ?? 1,
                    padding: 15,
                    perfectDrawEnabled: false
                  }"
                />
              </v-label>
              <v-transformer
                v-if="isTimelineTextActiveAndSelected"
                ref="transformerRef"
                :config="{
                  enabledAnchors: [
                    'top-left',
                    'top-right',
                    'bottom-left',
                    'bottom-right'
                  ],
                  rotateEnabled: false,
                  keepRatio: true,
                  borderStroke: '#ef4444',
                  anchorStroke: '#ef4444',
                  anchorFill: '#ffffff',
                  anchorSize: 12,
                  borderDash: [3, 3]
                }"
              />
              <v-transformer
                v-if="isTimelineImageActiveAndSelected"
                ref="imageTransformerRef"
                data-testid="image-transformer"
                :config="{
                  enabledAnchors: [
                    'top-left',
                    'top-right',
                    'bottom-left',
                    'bottom-right'
                  ],
                  rotateEnabled: true,
                  rotateAnchorOffset: 28,
                  rotateAnchorCursor: ROTATE_CURSOR,
                  keepRatio: true,
                  borderStroke: '#22d3ee',
                  anchorStroke: '#22d3ee',
                  anchorFill: '#ffffff',
                  anchorSize: 14,
                  anchorCornerRadius: 7,
                  borderDash: [4, 4],
                  boundBoxFunc: imageTransformerBoundBoxFunc
                }"
              />
            </v-layer>
          </v-stage>

          <!-- HTML Text Editor Overlay for 1:1 editing -->
          <template v-for="item in activeTextItems" :key="'edit-' + item.id">
            <div
              v-if="editingItemId === item.id"
              :ref="setEditingInputRef"
              contenteditable="true"
              class="absolute z-[48] outline-none border-none resize-none overflow-hidden select-text whitespace-pre text-center"
              :style="getEditingStyle(item)"
              @blur="stopEditing(item, true)"
              @keydown="handleEditingKeydown($event, item)"
              @input="onEditingInput($event, item)"
            ></div>
          </template>
        </div>
      </ClientOnly>

      <!-- Framing Mode Trigger Pill / Status Indicator (Vertical only, above Konva hitboxes) -->
      <div
        v-if="
          state.videoUrl.value &&
          !state.outputUrl?.value &&
          !state.isSwitchingClip?.value &&
          state?.videoLayout?.value !== 'landscape' &&
          !state.thumbnailEditMode.value &&
          !isInThumbnailWindow &&
          !isSplitFramingOverlayVisible
        "
        class="absolute bottom-16 left-1/2 -translate-x-1/2 z-[46] pointer-events-none flex flex-col items-center gap-2"
      >
        <button
          v-if="state.cropMode.value === 'face_tracking' && isSplitActive"
          type="button"
          data-testid="enter-split-framing-pill"
          class="pointer-events-auto cursor-pointer bg-black/85 hover:bg-[#09090B] active:bg-surface-panel px-8 py-4 rounded-full border-[3px] border-accent-500/70 hover:border-accent-500 active:border-accent-400 text-[28px] font-sans font-semibold text-white flex items-center gap-4 shadow-xl transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent-500"
          @mousedown.stop
          @touchstart.stop
          @click="state.enterSplitFramingMode?.()"
        >
          <Icon name="ri:layout-row-line" class="text-accent-500 text-[34px]" />
          <span>Split View</span>
          <span aria-hidden="true" class="w-[2px] h-7 bg-white/25"></span>
          <span class="text-accent-400 font-bold">Adjust Framing</span>
        </button>

        <div
          v-else
          class="bg-black/75 px-8 py-4 rounded-full border-[3px] border-white/20 text-[28px] font-sans font-semibold text-white flex items-center gap-3 shadow-xl"
        >
          <Icon
            :name="
              state.cropMode.value === 'face_tracking'
                ? 'ri:body-scan-line'
                : 'ri:expand-left-right-line'
            "
            aria-hidden="true"
            class="text-accent-500 text-[34px]"
          />
          <span
            v-if="state.cropMode.value === 'face_tracking'"
            class="text-white/90 ml-2"
          >
            FACE TRACKING
          </span>
          <span v-else class="font-mono-numbers">
            MANUAL PAN • {{ Math.round(state.cropPercentX.value) }}%
          </span>
        </div>
      </div>

      <!-- Thumbnail Preview Mode (active in edit mode OR during thumbnail time window) -->
      <Transition
        v-if="!state.outputUrl?.value"
        :css="shouldAnimateCoverTransition"
        enter-active-class="transition duration-300 ease-out"
        enter-from-class="opacity-0"
        enter-to-class="opacity-100"
        leave-active-class="transition duration-200 ease-in"
        leave-from-class="opacity-100"
        leave-to-class="opacity-0"
      >
        <div
          v-if="isCoverPreviewVisible"
          data-testid="cover-slide-preview"
          class="absolute inset-0 z-[50] bg-black overflow-hidden select-none"
          :class="
            isCoverPreviewVisible
              ? isThumbBgDragging
                ? 'cursor-grabbing'
                : 'cursor-grab'
              : 'cursor-default'
          "
        >
          <!-- Cover Slide Background Image -->
          <img
            ref="coverSlideImgRef"
            data-testid="cover-slide-image"
            :src="activeCoverUrl"
            class="absolute inset-0 w-full h-full object-cover select-none"
            :style="coverImageBackdropStyle"
            @load="onCoverSlideImageSettled"
            @error="onCoverSlideImageSettled"
          />

          <!-- Backdrop Dimming Overlay -->
          <div
            v-if="coverBackdropDim > 0"
            data-testid="cover-slide-dim-overlay"
            aria-hidden="true"
            class="absolute inset-0 pointer-events-none"
            :style="{
              backgroundColor: `rgba(0, 0, 0, ${coverBackdropDim / 100})`
            }"
          ></div>

          <!-- Thumbnail Text Overlays (Konva for dragging) -->
          <ClientOnly>
            <div class="absolute inset-0 z-[55]">
              <v-stage
                ref="coverStageRef"
                :config="{ width: 1080, height: 1920 }"
              >
                <v-layer>
                  <!-- Background click/drag area for panning the background image -->
                  <v-rect
                    :config="{
                      width: 1080,
                      height: 1920,
                      fill: 'transparent',
                      name: 'thumb-bg-rect'
                    }"
                    @mousedown="startThumbBgDrag"
                    @touchstart="startThumbBgDragTouch"
                  />
                  <v-label
                    v-for="overlay in state.thumbnailTextOverlays.value"
                    :key="overlay.id"
                    :config="{
                      x: overlay.x ?? 540,
                      y: overlay.y ?? 960,
                      rotation: overlay.rotation ?? 0,
                      draggable: true,
                      offset: { x: 0, y: 0 },
                      visible: editingThumbOverlayId !== overlay.id
                    }"
                    @mousedown="selectThumbnailOverlay(overlay)"
                    @touchstart="selectThumbnailOverlay(overlay)"
                    @pointerdown="selectThumbnailOverlay(overlay)"
                    @click="selectThumbnailOverlay(overlay)"
                    @tap="selectThumbnailOverlay(overlay)"
                    @dragstart="selectThumbnailOverlay(overlay)"
                    @dragmove="onThumbnailLabelDragMove($event, overlay)"
                    @dragend="onThumbnailLabelDragEnd($event, overlay)"
                    @dblclick="startEditingThumbOverlay(overlay)"
                    @dbltap="startEditingThumbOverlay(overlay)"
                    @mouseenter="handleMouseEnterLabel"
                    @mouseleave="handleMouseLeaveLabel"
                  >
                    <v-tag
                      :config="{
                        fill: overlay.backgroundColor || '#000000',
                        opacity: overlay.showBackground
                          ? (overlay.backgroundOpacity ?? 0.7)
                          : 0,
                        cornerRadius: 10,
                        padding: 0,
                        listening: false
                      }"
                    />
                    <v-text :config="getCoverOverlayTextConfig(overlay)" />
                  </v-label>
                </v-layer>
              </v-stage>
            </div>
          </ClientOnly>

          <!-- HTML Text Editor Overlay for 1:1 Thumbnail editing -->
          <template
            v-for="overlay in state.thumbnailTextOverlays.value"
            :key="'edit-thumb-' + overlay.id"
          >
            <div
              v-if="editingThumbOverlayId === overlay.id"
              :ref="setEditingThumbInputRef"
              contenteditable="true"
              class="absolute z-[56] outline-none border-none resize-none overflow-hidden select-text whitespace-pre"
              :style="getThumbOverlayEditingStyle(overlay)"
              @blur="stopEditingThumbOverlay(overlay, true)"
              @keydown="handleEditingThumbKeydown($event, overlay)"
              @input="onEditingThumbInput($event, overlay)"
            ></div>
          </template>
        </div>
      </Transition>

      <!-- Cover Slide status badge (outside z-[50] preview container to escape its stacking context) -->
      <Transition
        v-if="!state.outputUrl?.value"
        :css="shouldAnimateCoverTransition"
        enter-active-class="transition duration-300 ease-out"
        enter-from-class="opacity-0"
        enter-to-class="opacity-100"
        leave-active-class="transition duration-200 ease-in"
        leave-from-class="opacity-100"
        leave-to-class="opacity-0"
      >
        <div
          v-show="isCoverBadgeVisible"
          data-testid="cover-slide-badge"
          class="absolute left-1/2 -translate-x-1/2 z-[80] pointer-events-none"
        >
          <div
            class="bg-[#09090B]/90 backdrop-blur-md text-slate-100 border-2 border-white/20 px-8 py-2 rounded-full text-[28px] font-bold uppercase tracking-widest whitespace-nowrap flex items-center gap-3 shadow-[0_12px_28px_rgba(0,0,0,0.65)] transition-transform motion-reduce:transition-none"
            :class="{
              'translate-y-6': activeSafeZone === 'none',
              'translate-y-4': activeSafeZone !== 'none'
            }"
          >
            <Icon
              name="ri:image-edit-line"
              aria-hidden="true"
              class="text-[32px] shrink-0 text-slate-300"
            />
            <span>{{
              isCoverEditActive ? 'COVER SLIDE EDIT' : 'COVER SLIDE'
            }}</span>
          </div>
        </div>
      </Transition>

      <!-- Premium Glassmorphic Capturing Overlay -->
      <Transition
        enter-active-class="transition duration-300 ease-out"
        enter-from-class="opacity-0"
        enter-to-class="opacity-100"
        leave-active-class="transition duration-500 ease-in-out"
        leave-from-class="opacity-100"
        leave-to-class="opacity-0"
      >
        <div
          v-show="state.isCapturingThumbnail.value"
          class="absolute inset-0 z-[90] flex items-center justify-center bg-black/90 backdrop-blur-3xl"
        >
          <div
            class="flex flex-col items-center justify-center bg-black/60 border border-white/10 p-12 rounded-[48px] max-w-[650px] shadow-[0_24px_50px_-12px_rgba(0,0,0,0.8)]"
          >
            <!-- Spinner Container -->
            <div
              class="relative w-32 h-32 flex items-center justify-center mb-8"
            >
              <!-- Background Ring -->
              <div
                class="absolute inset-0 rounded-full border-[8px] border-emerald-500/20"
              ></div>
              <!-- Spinning Ring -->
              <div
                class="absolute inset-0 rounded-full border-[8px] border-transparent border-t-emerald-500 animate-spin"
              ></div>
              <!-- Inner Pulsing Glow -->
              <div
                class="w-16 h-16 rounded-full bg-emerald-500/10 border border-emerald-500/30 animate-pulse flex items-center justify-center"
              >
                <Icon
                  name="ri:camera-lens-line"
                  class="text-[36px] text-emerald-400"
                />
              </div>
            </div>
            <!-- Typography -->
            <h3
              class="text-[32px] font-black text-white tracking-widest text-center animate-pulse mb-3"
            >
              CAPTURING FRAME...
            </h3>
            <p
              class="text-[24px] font-medium text-slate-400 text-center px-4 leading-relaxed"
            >
              Generating high-quality cover slide preview from frame
            </p>
          </div>
        </div>
      </Transition>

      <!-- Title safe area -->
      <div
        v-if="!state.outputUrl?.value"
        class="absolute border-[6px] border-red-500/20 pointer-events-none rounded-[24px] z-10 mix-blend-screen border-dashed"
        style="top: 10%; bottom: 15%; left: 10%; right: 10%"
      ></div>

      <!-- TikTok Safe Zone Simulation Overlay -->
      <TikTokSafeZoneOverlay
        v-if="!state.outputUrl?.value && activeSafeZone === 'tiktok'"
        :opacity="safeZoneOpacity"
      />

      <!-- Instagram Reels Safe Zone Simulation Overlay -->
      <ReelsSafeZoneOverlay
        v-else-if="!state.outputUrl?.value && activeSafeZone === 'reels'"
        :opacity="safeZoneOpacity"
      />

      <!-- YouTube Shorts Safe Zone Simulation Overlay -->
      <YouTubeShortsSafeZoneOverlay
        v-else-if="!state.outputUrl?.value && activeSafeZone === 'shorts'"
        :opacity="safeZoneOpacity"
      />

      <!-- Canvas Snapping Guides (Dynamic Alignment & Boundaries) -->
      <svg
        v-if="snapping.isSnappingEnabled.value && !state.outputUrl?.value"
        data-testid="canvas-snapping-guides"
        class="absolute inset-0 w-full h-full pointer-events-none z-[70]"
        viewBox="0 0 1080 1920"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <!-- Vertical Guide Line -->
        <Transition
          enter-active-class="transition-opacity duration-150 ease-out"
          enter-from-class="opacity-0"
          enter-to-class="opacity-100"
          leave-active-class="transition-opacity duration-150 ease-in"
          leave-from-class="opacity-100"
          leave-to-class="opacity-0"
        >
          <line
            v-if="snapping.activeGuides.value.vertical"
            data-guide="vertical"
            :x1="snapping.activeGuides.value.vertical.position"
            y1="0"
            :x2="snapping.activeGuides.value.vertical.position"
            y2="1920"
            :stroke="
              snapping.activeGuides.value.vertical.type === 'center'
                ? '#06b6d4'
                : '#ffd700'
            "
            stroke-width="3"
            :class="
              snapping.activeGuides.value.vertical.type === 'center'
                ? 'drop-shadow-[0_0_8px_rgba(6,182,212,0.8)]'
                : 'drop-shadow-[0_0_8px_rgba(255,215,0,0.8)]'
            "
          />
        </Transition>

        <!-- Horizontal Guide Line -->
        <Transition
          enter-active-class="transition-opacity duration-150 ease-out"
          enter-from-class="opacity-0"
          enter-to-class="opacity-100"
          leave-active-class="transition-opacity duration-150 ease-in"
          leave-from-class="opacity-100"
          leave-to-class="opacity-0"
        >
          <line
            v-if="snapping.activeGuides.value.horizontal"
            data-guide="horizontal"
            x1="0"
            :y1="snapping.activeGuides.value.horizontal.position"
            x2="1080"
            :y2="snapping.activeGuides.value.horizontal.position"
            :stroke="
              snapping.activeGuides.value.horizontal.type === 'center'
                ? '#06b6d4'
                : '#ffd700'
            "
            stroke-width="3"
            :class="
              snapping.activeGuides.value.horizontal.type === 'center'
                ? 'drop-shadow-[0_0_8px_rgba(6,182,212,0.8)]'
                : 'drop-shadow-[0_0_8px_rgba(255,215,0,0.8)]'
            "
          />
        </Transition>
      </svg>
    </div>

    <!-- Unscaled Split Framing Mode Overlay & Floating Viewfinder HUD -->
    <SplitFramingOverlay
      v-if="isSplitFramingOverlayVisible"
      :is-current-split="isSplitActive && !isInThumbnailWindow"
    />

    <!-- Clip Switch Transition (scoped strictly to Video Preview canvas) -->
    <Transition name="clip-switch-curtain">
      <div
        v-if="isSwitchCurtainVisible"
        data-testid="clip-switch-transition"
        role="status"
        aria-live="polite"
        class="clip-switch-curtain absolute inset-0 z-40 overflow-hidden bg-[#060608]/80 backdrop-blur-md flex items-center justify-center select-none pointer-events-auto"
        :style="{ borderRadius: containerStyle.borderRadius }"
      >
        <div
          class="relative w-10 h-10 rounded-full border-2 border-white/15"
          aria-hidden="true"
        >
          <div
            class="clip-switch-spinner-arc absolute inset-[-2px] rounded-full border-2 border-transparent border-t-accent-500"
          ></div>
        </div>
        <span class="sr-only">Switching clip</span>
      </div>
    </Transition>
  </div>
</template>

<script setup lang="ts">
import {
  ref,
  computed,
  watch,
  onMounted,
  onActivated,
  onDeactivated,
  onUnmounted,
  nextTick
} from 'vue';
import { useClipperState } from '../composables/useClipperState';
import { useCropDrag } from '../composables/useCropDrag';
import { usePreviewProjection } from '../composables/usePreviewProjection';
import { useInteractiveText } from '../composables/useInteractiveText';
import {
  useInteractiveImage,
  type KonvaComponentRef,
  type KonvaTransformerNodeLike
} from '../composables/useInteractiveImage';
import { buildImageRotateCursor } from '../utils/imageLayerHelpers';
import {
  CoverCompositionCoordinator,
  resolveCoverOverlayShadow
} from '../utils/coverEngine';
import { hexToRgba, transformText } from '../utils/styleHelpers';
import type { CoverTextOverlay } from '../types/clipper';
import {
  getCropEntryAtMediaTime,
  resolveSplitPointerHalf
} from '../utils/timelineHelpers';
import {
  Stage as VStage,
  Layer as VLayer,
  Label as VLabel,
  Tag as VTag,
  Text as VText,
  Rect as VRect,
  Transformer as VTransformer
} from 'vue-konva';
import RemotionPlayer from './RemotionPlayer.client.vue';
import TikTokSafeZoneOverlay from './preview/TikTokSafeZoneOverlay.vue';
import ReelsSafeZoneOverlay from './preview/ReelsSafeZoneOverlay.vue';
import YouTubeShortsSafeZoneOverlay from './preview/YouTubeShortsSafeZoneOverlay.vue';
import SplitFramingOverlay from './editor/SplitFramingOverlay.vue';

const state = useClipperState();
const { activeSafeZone, safeZoneOpacity, safeZoneColor } = state;

const renderedVideo = ref<HTMLVideoElement | null>(null);
const mainStageRef = ref<{ getNode?: () => unknown } | null>(null);
const coverStageRef = ref<{ getNode?: () => unknown } | null>(null);
const transformerRef = ref<any>(null);
const imageTransformerRef =
  ref<KonvaComponentRef<KonvaTransformerNodeLike> | null>(null);

// --- RENDERED VIDEO CUSTOM STUDIO PLAYBACK DECK ---
const isRenderedPlaying = ref(false);
const renderedCurrentTime = ref(0);
const renderedDuration = ref(0);
const renderedVolume = ref(1);
const lastUnmutedVolume = ref(1);
const isRenderedMuted = ref(false);
const isRenderedFullscreen = ref(false);
const isControlsVisible = ref(true);
const isVolumePopoverOpen = ref(false);
const showCenterPlayFlash = ref(false);
const isScrubbingRendered = ref(false);
const scrubberTrackRef = ref<HTMLElement | null>(null);
const isScrubbingVolume = ref(false);
const volumeTrackRef = ref<HTMLElement | null>(null);

let controlsHideTimer: ReturnType<typeof setTimeout> | null = null;
let centerFlashTimer: ReturnType<typeof setTimeout> | null = null;
let volumePopoverTimer: ReturnType<typeof setTimeout> | null = null;

function onVolumeMouseEnter() {
  isVolumePopoverOpen.value = true;
  if (volumePopoverTimer) {
    clearTimeout(volumePopoverTimer);
    volumePopoverTimer = null;
  }
}

function onVolumeMouseLeave() {
  volumePopoverTimer = setTimeout(() => {
    if (!isScrubbingVolume.value) {
      isVolumePopoverOpen.value = false;
    }
  }, 350);
}

const renderedVolumeIcon = computed(() => {
  if (isRenderedMuted.value || renderedVolume.value === 0) {
    return 'ri:volume-mute-fill';
  }
  if (renderedVolume.value < 0.5) {
    return 'ri:volume-down-fill';
  }
  return 'ri:volume-up-fill';
});

function resetControlsHideTimer() {
  isControlsVisible.value = true;
  if (controlsHideTimer) {
    clearTimeout(controlsHideTimer);
    controlsHideTimer = null;
  }
  if (isRenderedPlaying.value) {
    controlsHideTimer = setTimeout(() => {
      isControlsVisible.value = false;
    }, 2500);
  }
}

function onPlayerMouseMove() {
  resetControlsHideTimer();
}

function onPlayerMouseLeave() {
  if (isRenderedPlaying.value) {
    isControlsVisible.value = false;
  }
}

function triggerCenterFlash() {
  showCenterPlayFlash.value = true;
  if (centerFlashTimer) clearTimeout(centerFlashTimer);
  centerFlashTimer = setTimeout(() => {
    showCenterPlayFlash.value = false;
  }, 350);
}

function toggleRenderedPlayback() {
  if (!renderedVideo.value) return;
  if (renderedVideo.value.paused) {
    renderedVideo.value
      .play()
      .then(() => {
        isRenderedPlaying.value = true;
        triggerCenterFlash();
        resetControlsHideTimer();
      })
      .catch(() => {});
  } else {
    renderedVideo.value.pause();
    isRenderedPlaying.value = false;
    triggerCenterFlash();
    isControlsVisible.value = true;
    if (controlsHideTimer) {
      clearTimeout(controlsHideTimer);
      controlsHideTimer = null;
    }
  }
}

function onRenderedTimeUpdate() {
  if (!renderedVideo.value || isScrubbingRendered.value) return;
  renderedCurrentTime.value = renderedVideo.value.currentTime;
}

function onRenderedLoadedMetadata() {
  if (!renderedVideo.value) return;
  renderedDuration.value = renderedVideo.value.duration || 0;
  isRenderedMuted.value = renderedVideo.value.muted;
  renderedVolume.value = renderedVideo.value.volume;
}

function onRenderedEnded() {
  isRenderedPlaying.value = false;
  isControlsVisible.value = true;
  if (controlsHideTimer) {
    clearTimeout(controlsHideTimer);
    controlsHideTimer = null;
  }
}

function toggleRenderedMute() {
  if (!renderedVideo.value) return;
  if (isRenderedMuted.value) {
    renderedVideo.value.muted = false;
    isRenderedMuted.value = false;
    if (renderedVolume.value === 0) {
      renderedVolume.value = lastUnmutedVolume.value || 0.8;
      renderedVideo.value.volume = renderedVolume.value;
    }
  } else {
    lastUnmutedVolume.value = renderedVolume.value;
    renderedVideo.value.muted = true;
    isRenderedMuted.value = true;
  }
  resetControlsHideTimer();
}

function calculateVolumeFromY(clientY: number): number {
  if (!volumeTrackRef.value) return 1;
  const rect = volumeTrackRef.value.getBoundingClientRect();
  if (!rect.height) return 1;
  const pct = (rect.bottom - clientY) / rect.height;
  return Math.max(0, Math.min(1, pct));
}

function setVolumeFromEvent(clientY: number) {
  const newVol = calculateVolumeFromY(clientY);
  renderedVolume.value = newVol;
  if (renderedVideo.value) {
    renderedVideo.value.volume = newVol;
    if (newVol > 0 && isRenderedMuted.value) {
      renderedVideo.value.muted = false;
      isRenderedMuted.value = false;
    }
  }
}

function startVolumeScrub(e: MouseEvent) {
  isScrubbingVolume.value = true;
  isVolumePopoverOpen.value = true;
  setVolumeFromEvent(e.clientY);
  window.addEventListener('mousemove', onVolumeScrubMove);
  window.addEventListener('mouseup', stopVolumeScrub);
}

function onVolumeScrubMove(e: MouseEvent) {
  if (!isScrubbingVolume.value) return;
  setVolumeFromEvent(e.clientY);
}

function stopVolumeScrub() {
  isScrubbingVolume.value = false;
  window.removeEventListener('mousemove', onVolumeScrubMove);
  window.removeEventListener('mouseup', stopVolumeScrub);
  resetControlsHideTimer();
}

function startVolumeScrubTouch(e: TouchEvent) {
  if (!e.touches[0]) return;
  isScrubbingVolume.value = true;
  isVolumePopoverOpen.value = true;
  setVolumeFromEvent(e.touches[0].clientY);
  window.addEventListener('touchmove', onVolumeScrubTouchMove, {
    passive: false
  });
  window.addEventListener('touchend', stopVolumeScrubTouch);
}

function onVolumeScrubTouchMove(e: TouchEvent) {
  if (!isScrubbingVolume.value || !e.touches[0]) return;
  setVolumeFromEvent(e.touches[0].clientY);
}

function stopVolumeScrubTouch() {
  isScrubbingVolume.value = false;
  window.removeEventListener('touchmove', onVolumeScrubTouchMove);
  window.removeEventListener('touchend', stopVolumeScrubTouch);
  resetControlsHideTimer();
}

function toggleRenderedFullscreen() {
  if (!renderedVideo.value) return;
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
    isRenderedFullscreen.value = false;
  } else {
    renderedVideo.value.requestFullscreen?.().catch(() => {});
    isRenderedFullscreen.value = true;
  }
  resetControlsHideTimer();
}

const renderedProgressPercent = computed(() => {
  if (!renderedDuration.value || renderedDuration.value <= 0) return 0;
  return Math.min(
    100,
    Math.max(0, (renderedCurrentTime.value / renderedDuration.value) * 100)
  );
});

function formatTimeDisplay(seconds: number): string {
  if (!seconds || isNaN(seconds) || seconds < 0) return '00:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

function calculateScrubTime(clientX: number): number {
  if (!scrubberTrackRef.value || !renderedDuration.value) return 0;
  const rect = scrubberTrackRef.value.getBoundingClientRect();
  const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  return pct * renderedDuration.value;
}

function startRenderedScrub(e: MouseEvent) {
  isScrubbingRendered.value = true;
  const newTime = calculateScrubTime(e.clientX);
  renderedCurrentTime.value = newTime;
  if (renderedVideo.value) {
    renderedVideo.value.currentTime = newTime;
  }
  window.addEventListener('mousemove', onRenderedScrubMove);
  window.addEventListener('mouseup', stopRenderedScrub);
}

function onRenderedScrubMove(e: MouseEvent) {
  if (!isScrubbingRendered.value) return;
  const newTime = calculateScrubTime(e.clientX);
  renderedCurrentTime.value = newTime;
  if (renderedVideo.value) {
    renderedVideo.value.currentTime = newTime;
  }
}

function stopRenderedScrub() {
  isScrubbingRendered.value = false;
  window.removeEventListener('mousemove', onRenderedScrubMove);
  window.removeEventListener('mouseup', stopRenderedScrub);
  resetControlsHideTimer();
}

function startRenderedScrubTouch(e: TouchEvent) {
  if (!e.touches[0]) return;
  isScrubbingRendered.value = true;
  const newTime = calculateScrubTime(e.touches[0].clientX);
  renderedCurrentTime.value = newTime;
  if (renderedVideo.value) {
    renderedVideo.value.currentTime = newTime;
  }
  window.addEventListener('touchmove', onRenderedScrubTouchMove, {
    passive: false
  });
  window.addEventListener('touchend', stopRenderedScrubTouch);
}

function onRenderedScrubTouchMove(e: TouchEvent) {
  if (!isScrubbingRendered.value || !e.touches[0]) return;
  const newTime = calculateScrubTime(e.touches[0].clientX);
  renderedCurrentTime.value = newTime;
  if (renderedVideo.value) {
    renderedVideo.value.currentTime = newTime;
  }
}

function stopRenderedScrubTouch() {
  isScrubbingRendered.value = false;
  window.removeEventListener('touchmove', onRenderedScrubTouchMove);
  window.removeEventListener('touchend', stopRenderedScrubTouch);
  resetControlsHideTimer();
}

function exitRenderPreview() {
  if (controlsHideTimer) {
    clearTimeout(controlsHideTimer);
    controlsHideTimer = null;
  }
  if (centerFlashTimer) {
    clearTimeout(centerFlashTimer);
    centerFlashTimer = null;
  }
  if (renderedVideo.value) {
    try {
      renderedVideo.value.pause();
    } catch {
      // ignore
    }
  }
  isRenderedPlaying.value = false;
  if (state?.outputUrl) {
    state.outputUrl.value = null;
  }
}

async function openRenderFolder() {
  if (state?.openRenderFolder) {
    await state.openRenderFolder(state.outputUrl?.value);
  }
}

function handleRenderedKeydown(e: KeyboardEvent) {
  if (!state?.outputUrl?.value) return;

  const target = e.target as HTMLElement | null;
  if (
    target &&
    (target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.isContentEditable)
  ) {
    return;
  }

  if (e.key === ' ' || e.code === 'Space') {
    e.preventDefault();
    toggleRenderedPlayback();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    exitRenderPreview();
  }
}

let isRenderedKeydownAttached = false;

function attachRenderedKeydown() {
  if (typeof window === 'undefined' || isRenderedKeydownAttached) return;
  window.addEventListener('keydown', handleRenderedKeydown);
  isRenderedKeydownAttached = true;
}

function detachRenderedKeydown() {
  if (typeof window === 'undefined' || !isRenderedKeydownAttached) return;
  window.removeEventListener('keydown', handleRenderedKeydown);
  isRenderedKeydownAttached = false;
}

watch(
  () => state?.shouldPlayRendered?.value,
  async shouldPlay => {
    if (shouldPlay) {
      await nextTick();
      if (renderedVideo.value) {
        renderedVideo.value
          .play()
          .then(() => {
            isRenderedPlaying.value = true;
            resetControlsHideTimer();
          })
          .catch(() => {});
      }
      if (state?.shouldPlayRendered) {
        state.shouldPlayRendered.value = false;
      }
    }
  }
);

// --- LAYOUT & SIZING LOGIC ---
const sourceWidth = ref(1920);
const sourceHeight = ref(1080);
const videoAspect = computed(() => sourceWidth.value / sourceHeight.value);
const container = ref<HTMLElement | null>(null);
const containerHeight = ref(640);
const previewScale = computed(() => containerHeight.value / 1920);
const displayWidth = computed(() => 1080 * previewScale.value);

// 1080x1920 literal canvas parameters
const CONTAINER_W = 1080;
const CONTAINER_H = 1920;
const videoDisplayW = computed(() => CONTAINER_H * videoAspect.value);
const maxOffset = computed(() =>
  Math.max(0, videoDisplayW.value - CONTAINER_W)
);

const containerStyle = computed(() => ({
  height: '100%',
  maxHeight: '90vh',
  width: `${displayWidth.value}px`,
  outline: '1px solid rgba(255,255,255,0.1)',
  outlineOffset: '6px',
  boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)',
  borderRadius: `${Math.round(36 * previewScale.value)}px`
}));

const contentStyle = computed(() => ({
  transform: `translate(-50%, -50%) scale(${previewScale.value})`
}));

// Observe height changes
const updateSize = () => {
  if (container.value) {
    const h = container.value.offsetHeight;
    if (h > 0) {
      containerHeight.value = h;
    }
  }
};

let containerResizeObserver: ResizeObserver | null = null;
let isResizeAttached = false;

function attachResizeListeners() {
  if (!import.meta.client || isResizeAttached) return;
  if (typeof ResizeObserver !== 'undefined') {
    containerResizeObserver = new ResizeObserver(updateSize);
    if (container.value) {
      containerResizeObserver.observe(container.value);
    }
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('resize', updateSize);
  }
  isResizeAttached = true;
  updateSize();
}

function detachResizeListeners() {
  if (!isResizeAttached) return;
  if (containerResizeObserver) {
    containerResizeObserver.disconnect();
    containerResizeObserver = null;
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('resize', updateSize);
  }
  isResizeAttached = false;
}

// --- TIMING & THUMBNAIL TIMINGS ---
const isCoverActive = computed(
  () => state.coverEnabled?.value ?? state.thumbnailEnabled.value ?? false
);
const activeCoverDuration = computed(
  () => state.coverDuration?.value ?? state.thumbnailDuration.value ?? 0
);
const thumbOffset = computed(() =>
  isCoverActive.value ? activeCoverDuration.value : 0
);
const isInThumbnailWindow = computed(
  () =>
    isCoverActive.value &&
    state.currentTime.value < thumbOffset.value &&
    !state.isCapturingThumbnail.value
);
const isCoverEditActive = computed(() =>
  Boolean(state.coverEditMode?.value ?? state.thumbnailEditMode?.value)
);
const activeCoverUrl = computed(
  () => state.coverUrl?.value ?? state.thumbnailUrl?.value ?? undefined
);
const activeCoverXOffset = computed(
  () => state.coverXOffset?.value ?? state.thumbnailXOffset?.value ?? 50
);
const isCoverPreviewVisible = computed(
  () =>
    !state.isPickingCoverFrame?.value &&
    (isCoverEditActive.value || isInThumbnailWindow.value) &&
    Boolean(activeCoverUrl.value)
);
const isCoverBadgeVisible = computed(
  () => isCoverPreviewVisible.value && !state.isCapturingThumbnail.value
);
const coverBackdropDim = computed(() =>
  CoverCompositionCoordinator.clampCoverDim(
    state.coverBackgroundDim?.value ?? 0
  )
);
const coverBackdropBlur = computed(() =>
  CoverCompositionCoordinator.clampCoverBlur(
    state.coverBackgroundBlur?.value ?? 0
  )
);
const coverImageBackdropStyle = computed(() => {
  const blur = coverBackdropBlur.value;
  return {
    objectPosition: `${activeCoverXOffset.value}% center`,
    ...(blur > 0
      ? {
          filter: `blur(${blur}px)`,
          transform: `scale(${(1 + blur * 0.008).toFixed(4)})`
        }
      : {})
  };
});

// --- SUB-COMPOSABLES INSTANTIATION ---
const textState = useInteractiveText(transformerRef, {
  mainStageRef,
  coverStageRef
});
const {
  activeTextItems,
  hasVisibleTimelineTextItems,
  isTimelineTextActiveAndSelected,
  editingItemId,
  editingInputRef,
  setEditingInputRef,
  onLabelRender,
  getEditingStyle,
  stopEditing,
  handleEditingKeydown,
  onEditingInput,
  handleMouseEnterLabel,
  handleMouseLeaveLabel,
  handleStageClick,
  onTextDragStart,
  onTextDragMove,
  onTextDragEnd,
  snapping,
  onTextTransformStart,
  handleTransform,
  onTextTransformEnd,
  selectItem,
  startEditing
} = textState;

const imageState = useInteractiveImage(imageTransformerRef);
const {
  activeImageItems,
  hasVisibleTimelineImageItems,
  isTimelineImageActiveAndSelected,
  isRotatingImage,
  selectImageItem,
  onImageDragStart,
  onImageDragMove,
  onImageDragEnd,
  onImageTransformStart,
  onImageTransform,
  onImageTransformEnd,
  imageTransformerBoundBoxFunc
} = imageState;

const ROTATE_CURSOR = buildImageRotateCursor();

const isProcessing = computed(() => {
  return [
    'queued',
    'checking_transcript',
    'downloading_video',
    'downloading_ai_models',
    'transcribing',
    'generating_hooks',
    'cutting',
    'extracting_video'
  ].includes(state.jobStatus.value);
});

const cropState = useCropDrag(
  computed(() => previewScale.value),
  computed(() => maxOffset.value),
  computed(
    () => activeTextItems.value.length > 0 || activeImageItems.value.length > 0
  ),
  container
);
const { isDragging, startDrag, onDrag, stopDrag, startDragTouch, onDragTouch } =
  cropState;

const preview = usePreviewProjection();

const CLIP_SWITCH_MIN_BEAT_MS = 220;
const CLIP_SWITCH_SAFETY_TIMEOUT_MS = 4000;

const isOverlayVisible = useState<boolean>('isOverlayVisible', () => false);
const isSwitchCurtainVisible = ref(false);
const isCoverTransitionSuppressed = ref(false);
const coverSlideImgRef = ref<HTMLImageElement | null>(null);
let switchStartVideoUrl: string | null = null;
let hasSwitchedVideoUrl = false;
let isMinBeatComplete = false;
let awaitingMediaFrame = false;
let awaitingCoverImageUrl: string | null = null;
let coverCheckSeq = 0;
let coverTransitionReleaseSeq = 0;
let minBeatTimer: ReturnType<typeof setTimeout> | null = null;
let switchSafetyTimer: ReturnType<typeof setTimeout> | null = null;

const shouldAnimateCoverTransition = computed(
  () =>
    !isSwitchCurtainVisible.value &&
    !state.isSwitchingClip?.value &&
    !isCoverTransitionSuppressed.value
);

function releaseCoverTransitionSuppression() {
  if (!isCoverTransitionSuppressed.value) return;
  const releaseSeq = ++coverTransitionReleaseSeq;
  nextTick(() => {
    if (releaseSeq !== coverTransitionReleaseSeq) return;
    if (!isSwitchCurtainVisible.value && !state.isSwitchingClip?.value) {
      isCoverTransitionSuppressed.value = false;
    }
  });
}

function clearClipSwitchTimers() {
  if (minBeatTimer) {
    clearTimeout(minBeatTimer);
    minBeatTimer = null;
  }
  if (switchSafetyTimer) {
    clearTimeout(switchSafetyTimer);
    switchSafetyTimer = null;
  }
}

function shouldAbortClipSwitch() {
  const status = state.jobStatus?.value || 'idle';
  return (
    ['cutting', 'transcribing', 'error'].includes(status) ||
    Boolean(isOverlayVisible.value) ||
    Boolean(state.isNavigatingToEditor?.value) ||
    Boolean(state.outputUrl?.value)
  );
}

function abortClipSwitch() {
  clearClipSwitchTimers();
  isSwitchCurtainVisible.value = false;
  releaseCoverTransitionSuppression();
  switchStartVideoUrl = null;
  hasSwitchedVideoUrl = false;
  isMinBeatComplete = false;
  awaitingMediaFrame = false;
  awaitingCoverImageUrl = null;
  coverCheckSeq++;
}

function tryFinishClipSwitch() {
  if (!isSwitchCurtainVisible.value) return;
  if (state.isSwitchingClip?.value) return;
  if (!isMinBeatComplete || awaitingMediaFrame) return;
  clearClipSwitchTimers();
  isSwitchCurtainVisible.value = false;
  releaseCoverTransitionSuppression();
  switchStartVideoUrl = null;
  hasSwitchedVideoUrl = false;
  isMinBeatComplete = false;
  awaitingCoverImageUrl = null;
  coverCheckSeq++;
}

function startClipSwitchCurtain() {
  if (shouldAbortClipSwitch()) {
    abortClipSwitch();
    return;
  }
  clearClipSwitchTimers();
  isSwitchCurtainVisible.value = true;
  coverTransitionReleaseSeq++;
  isCoverTransitionSuppressed.value = true;
  switchStartVideoUrl = state.videoUrl.value;
  hasSwitchedVideoUrl = false;
  isMinBeatComplete = false;
  awaitingMediaFrame = true;
  awaitingCoverImageUrl = null;
  coverCheckSeq++;

  minBeatTimer = setTimeout(() => {
    isMinBeatComplete = true;
    minBeatTimer = null;
    tryFinishClipSwitch();
  }, CLIP_SWITCH_MIN_BEAT_MS);

  switchSafetyTimer = setTimeout(() => {
    abortClipSwitch();
  }, CLIP_SWITCH_SAFETY_TIMEOUT_MS);
}

// --- SINGLE-DECODER MEDIA METADATA & READINESS ---
let safetyTimeout: ReturnType<typeof setTimeout> | null = null;

function completeCoverSlideMediaReadiness() {
  awaitingCoverImageUrl = null;
  coverCheckSeq++;
  if (safetyTimeout) {
    clearTimeout(safetyTimeout);
    safetyTimeout = null;
  }
  if (state.isMediaLoading.value) {
    state.isMediaLoading.value = false;
  }
  if (awaitingMediaFrame && !state.isSwitchingClip?.value) {
    awaitingMediaFrame = false;
    tryFinishClipSwitch();
  }
}

function scheduleCoverSlideReadinessCheck() {
  if (state.isSwitchingClip?.value) return;
  if (!isInThumbnailWindow.value) {
    awaitingCoverImageUrl = null;
    coverCheckSeq++;
    return;
  }

  const targetCoverUrl = state.thumbnailUrl.value;
  if (!targetCoverUrl) {
    // Cover Slide window is active (Remotion MainVideo is unmounted at frame 0)
    // and no cover image URL exists to load.
    completeCoverSlideMediaReadiness();
    return;
  }

  awaitingCoverImageUrl = targetCoverUrl;
  const seq = ++coverCheckSeq;

  nextTick(() => {
    if (seq !== coverCheckSeq) return;
    if (state.isSwitchingClip?.value) return;
    if (!isInThumbnailWindow.value) return;
    if (awaitingCoverImageUrl !== targetCoverUrl) return;
    if (state.thumbnailUrl.value !== targetCoverUrl) return;

    const img = coverSlideImgRef.value;
    if (!img) return;
    const attrSrc = img.getAttribute('src');
    const resolvedMatches =
      attrSrc === targetCoverUrl &&
      (!img.currentSrc || img.currentSrc === img.src);
    if (resolvedMatches && img.complete && img.naturalWidth > 0) {
      completeCoverSlideMediaReadiness();
    }
  });
}

function onCoverSlideImageSettled(event: Event) {
  if (state.isSwitchingClip?.value) return;
  if (!awaitingCoverImageUrl) return;
  const img = event.target as HTMLImageElement | null;
  const attrSrc = img?.getAttribute('src') ?? null;
  if (attrSrc !== awaitingCoverImageUrl) return;
  completeCoverSlideMediaReadiness();
}
const stopPreviewMediaListener = preview.bridge.onMessage(event => {
  if (event.type === 'REMOTION_MEDIA_METADATA') {
    if (event.width > 0 && event.height > 0) {
      sourceWidth.value = event.width;
      sourceHeight.value = event.height;
    }
  } else if (
    event.type === 'REMOTION_MEDIA_READY' ||
    event.type === 'IFRAME_READY'
  ) {
    if (safetyTimeout) {
      clearTimeout(safetyTimeout);
      safetyTimeout = null;
    }
    if (awaitingMediaFrame && !state.isSwitchingClip?.value) {
      awaitingMediaFrame = false;
      tryFinishClipSwitch();
    }
  }
});

watch(
  () => state.videoUrl.value,
  url => {
    if (safetyTimeout) {
      clearTimeout(safetyTimeout);
      safetyTimeout = null;
    }
    if (url) {
      if (
        isSwitchCurtainVisible.value &&
        url !== switchStartVideoUrl &&
        !hasSwitchedVideoUrl
      ) {
        hasSwitchedVideoUrl = true;
        awaitingMediaFrame = true;
      }
      state.isMediaLoading.value = true;
      safetyTimeout = setTimeout(() => {
        if (state.isMediaLoading.value) state.isMediaLoading.value = false;
      }, 4000);
      scheduleCoverSlideReadinessCheck();
    }
  },
  { immediate: true }
);

watch(
  [
    () => state.isSwitchingClip?.value ?? false,
    () => state.clipSwitchGeneration?.value ?? 0
  ],
  ([switching, gen], [prevSwitching, prevGen]) => {
    if (switching) {
      if (!isSwitchCurtainVisible.value || !prevSwitching || gen !== prevGen) {
        startClipSwitchCurtain();
      }
      return;
    }
    if (prevSwitching && isSwitchCurtainVisible.value) {
      if (
        state.videoUrl.value &&
        state.videoUrl.value !== switchStartVideoUrl
      ) {
        if (!hasSwitchedVideoUrl) {
          hasSwitchedVideoUrl = true;
          awaitingMediaFrame = true;
          state.isMediaLoading.value = true;
        }
        if (
          awaitingMediaFrame &&
          isInThumbnailWindow.value &&
          (!state.thumbnailUrl.value ||
            awaitingCoverImageUrl !== state.thumbnailUrl.value)
        ) {
          scheduleCoverSlideReadinessCheck();
        }
      } else {
        awaitingMediaFrame = false;
      }
      tryFinishClipSwitch();
    }
  },
  { immediate: true }
);

watch(
  () => state.isMediaLoading.value,
  loading => {
    if (!loading && awaitingMediaFrame && !state.isSwitchingClip?.value) {
      awaitingMediaFrame = false;
      tryFinishClipSwitch();
    }
  }
);

watch(
  () => state.thumbnailUrl.value,
  url => {
    if (state.isSwitchingClip?.value) return;
    if (!isInThumbnailWindow.value) return;
    if (url && awaitingCoverImageUrl !== url) {
      if (awaitingMediaFrame || state.isMediaLoading.value) {
        scheduleCoverSlideReadinessCheck();
      }
      return;
    }
    if (!url && awaitingCoverImageUrl) {
      completeCoverSlideMediaReadiness();
    }
  }
);

watch(
  [
    () => state.jobStatus?.value ?? 'idle',
    () => isOverlayVisible.value,
    () => state.isNavigatingToEditor?.value ?? false,
    () => Boolean(state.outputUrl?.value)
  ],
  () => {
    if (isSwitchCurtainVisible.value && shouldAbortClipSwitch()) {
      abortClipSwitch();
    }
  }
);

// --- THUMBNAIL BACKGROUND INTERACTION ---
const isThumbBgDragging = ref(false);
const thumbBgDragStartX = ref(0);
const thumbBgDragStartOffset = ref(50);

function handleWindowMouseMove(e: MouseEvent) {
  if (!isThumbBgDragging.value) return;
  const dx = e.clientX - thumbBgDragStartX.value;
  const scaledDx = dx / previewScale.value;
  const srcW = sourceWidth.value || 1920;
  const srcH = sourceHeight.value || 1080;
  const imgWidth = 1920 * (srcW / srcH);
  const excessWidth = Math.max(1, imgWidth - 1080);
  const percentDelta = (scaledDx / excessWidth) * -100;
  state.thumbnailXOffset.value = Math.max(
    0,
    Math.min(100, thumbBgDragStartOffset.value + percentDelta)
  );
}

function handleWindowMouseUp() {
  if (isThumbBgDragging.value) {
    isThumbBgDragging.value = false;
    window.removeEventListener('mousemove', handleWindowMouseMove);
    window.removeEventListener('mouseup', handleWindowMouseUp);
  }
}

function startThumbBgDrag(e: any) {
  if (!isCoverPreviewVisible.value) return;
  if (e.target.name() !== 'thumb-bg-rect') return;
  if (editingThumbOverlayId.value !== null) return;
  if (state?.activeCoverPanelTab) {
    state.activeCoverPanelTab.value = 'cover';
  }
  const evt = e.evt || e;
  isThumbBgDragging.value = true;
  thumbBgDragStartX.value = evt.clientX;
  thumbBgDragStartOffset.value = state.thumbnailXOffset.value;
  window.addEventListener('mousemove', handleWindowMouseMove);
  window.addEventListener('mouseup', handleWindowMouseUp);
}

function handleWindowTouchMove(e: TouchEvent) {
  if (!isThumbBgDragging.value || !e.touches.length) return;
  const touch = e.touches[0];
  if (touch) {
    const dx = touch.clientX - thumbBgDragStartX.value;
    const scaledDx = dx / previewScale.value;
    const srcW = sourceWidth.value || 1920;
    const srcH = sourceHeight.value || 1080;
    const imgWidth = 1920 * (srcW / srcH);
    const excessWidth = Math.max(1, imgWidth - 1080);
    const percentDelta = (scaledDx / excessWidth) * -100;
    state.thumbnailXOffset.value = Math.max(
      0,
      Math.min(100, thumbBgDragStartOffset.value + percentDelta)
    );
  }
}

function handleWindowTouchEnd() {
  if (isThumbBgDragging.value) {
    isThumbBgDragging.value = false;
    window.removeEventListener('touchmove', handleWindowTouchMove);
    window.removeEventListener('touchend', handleWindowTouchEnd);
  }
}

function startThumbBgDragTouch(e: any) {
  if (!isCoverPreviewVisible.value) return;
  if (e.target.name() !== 'thumb-bg-rect') return;
  if (editingThumbOverlayId.value !== null) return;
  const evt = e.evt || e;
  if (!evt.touches || !evt.touches.length) return;
  if (state?.activeCoverPanelTab) {
    state.activeCoverPanelTab.value = 'cover';
  }
  isThumbBgDragging.value = true;
  thumbBgDragStartX.value = evt.touches[0].clientX;
  thumbBgDragStartOffset.value = state.thumbnailXOffset.value;
  window.addEventListener('touchmove', handleWindowTouchMove);
  window.addEventListener('touchend', handleWindowTouchEnd);
}

function selectThumbnailOverlay(overlay: any) {
  if (!overlay?.id) return;
  if (state?.activeCoverTextId) {
    state.activeCoverTextId.value = overlay.id;
  } else if (state?.activeThumbnailTextId) {
    state.activeThumbnailTextId.value = overlay.id;
  }
  if (state?.activeCoverPanelTab) {
    state.activeCoverPanelTab.value = 'styling';
  }
}

function onThumbnailLabelDragMove(e: any, _overlay: any) {
  const node = e.target;
  const isAltPressed = !!(
    e.evt &&
    (e.evt.altKey || e.evt.metaKey || (e.evt as MouseEvent).altKey)
  );
  const { snappedX, snappedY } = snapping.calculateSnap({
    x: node.x(),
    y: node.y(),
    width: node.width(),
    height: node.height(),
    isCentered: false,
    platform: activeSafeZone.value,
    isAltPressed
  });
  node.position({ x: snappedX, y: snappedY });
}

function onThumbnailLabelDragEnd(e: any, overlay: any) {
  selectThumbnailOverlay(overlay);
  overlay.x = e.target.x();
  overlay.y = e.target.y();
  snapping.clearGuides();
}

// --- THUMBNAIL TEXT DIRECT EDITING ---
const editingThumbOverlayId = ref<string | null>(null);
const originalThumbContent = ref<string>('');
const editingThumbInputRef = ref<HTMLElement | null>(null);

function setEditingThumbInputRef(el: any) {
  editingThumbInputRef.value = el;
}

function startEditingThumbOverlay(overlay: any) {
  selectThumbnailOverlay(overlay);
  editingThumbOverlayId.value = overlay.id;
  originalThumbContent.value = overlay.text || '';
  nextTick(() => {
    const el = editingThumbInputRef.value;
    if (el) {
      el.innerText = overlay.text || '';
      el.focus();

      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
  });
}

function stopEditingThumbOverlay(overlay: any, shouldSave = true) {
  if (editingThumbOverlayId.value === overlay.id) {
    if (shouldSave) {
      const el = editingThumbInputRef.value;
      if (el) {
        overlay.text = el.innerText.trim() || 'YOUR TEXT';
      }
    } else {
      overlay.text = originalThumbContent.value;
    }
    editingThumbOverlayId.value = null;
  }
}

function handleEditingThumbKeydown(e: KeyboardEvent, overlay: any) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    stopEditingThumbOverlay(overlay, true);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    stopEditingThumbOverlay(overlay, false);
  }
}

function onEditingThumbInput(e: any, overlay: any) {
  overlay.text = e.target.innerText;
}

function getCoverOverlayTextConfig(overlay: CoverTextOverlay) {
  const showStroke = overlay.showStroke !== false;
  const rawStrokeWidth = overlay.strokeWidth ?? 5;
  const hasOutline = showStroke && rawStrokeWidth > 0;
  const shadow = resolveCoverOverlayShadow(overlay);

  return {
    text: transformText(overlay.text || '', overlay.textTransform),
    fontSize: overlay.fontSize ?? 100,
    fill: overlay.color || '#FFFFFF',
    fontFamily: overlay.fontFamily || 'Montserrat',
    fontStyle: overlay.fontWeight ? String(overlay.fontWeight) : '900',
    align: overlay.align || 'center',
    verticalAlign: 'middle',
    lineHeight: overlay.lineHeight ?? 1.1,
    letterSpacing: overlay.letterSpacing ?? 0,
    opacity: overlay.opacity ?? 1,
    stroke: overlay.strokeColor || '#000000',
    strokeWidth: hasOutline ? rawStrokeWidth * 2 : 0,
    strokeEnabled: hasOutline,
    fillAfterStrokeEnabled: true,
    shadowColor: shadow.color,
    shadowBlur: shadow.blur,
    shadowOffset: { x: shadow.offsetX, y: shadow.offsetY },
    shadowOpacity: shadow.opacity,
    shadowEnabled: shadow.enabled,
    offsetX: 0,
    offsetY: 0,
    padding: overlay.backgroundPadding ?? 20,
    perfectDrawEnabled: false
  };
}

function getThumbOverlayEditingStyle(overlay: Partial<CoverTextOverlay>) {
  const showBackground = overlay.showBackground;
  const bgColor = overlay.backgroundColor || '#000000';
  const bgOpacity = overlay.showBackground
    ? (overlay.backgroundOpacity ?? 0.7)
    : 0;
  const color = overlay.color || '#FFFFFF';
  const fontSize = overlay.fontSize ?? 100;
  const fontFamily = overlay.fontFamily || 'Montserrat';
  const fontWeight = overlay.fontWeight ? String(overlay.fontWeight) : '900';
  const textTransform = overlay.textTransform || 'none';
  const align = overlay.align || ('center' as const);
  const lineHeight = overlay.lineHeight ?? 1.1;
  const letterSpacing = overlay.letterSpacing ?? 0;
  const opacity = overlay.opacity ?? 1;
  const padding = `${overlay.backgroundPadding ?? 20}px`;

  const showStroke = overlay.showStroke !== false;
  const rawStrokeWidth = overlay.strokeWidth ?? 5;
  const hasOutline = showStroke && rawStrokeWidth > 0;
  const strokeWidth = hasOutline ? rawStrokeWidth : 0;
  const strokeColor = overlay.strokeColor || '#000000';

  const shadow = resolveCoverOverlayShadow(overlay);
  const rgbaBg = showBackground ? hexToRgba(bgColor, bgOpacity) : 'transparent';
  const rgbaShadow = hexToRgba(shadow.color, shadow.opacity);

  return {
    position: 'absolute' as const,
    left: `${overlay.x ?? 540}px`,
    top: `${overlay.y ?? 960}px`,
    transform: overlay.rotation
      ? `rotate(${overlay.rotation ?? 0}deg)`
      : undefined,
    transformOrigin: 'top left',

    fontFamily: `"${fontFamily}", sans-serif`,
    fontSize: `${fontSize}px`,
    fontWeight: fontWeight,
    textTransform: textTransform,
    textAlign: align,
    lineHeight: String(lineHeight),
    letterSpacing: `${letterSpacing}px`,
    opacity: opacity,
    color: color,

    backgroundColor: rgbaBg,
    borderRadius: '10px',
    padding: padding,

    paintOrder: hasOutline ? ('stroke fill' as const) : undefined,
    '-webkit-text-stroke': hasOutline
      ? `${strokeWidth * 2}px ${strokeColor}`
      : 'none',
    textShadow: shadow.enabled
      ? `${shadow.offsetX}px ${shadow.offsetY}px ${shadow.blur}px ${rgbaShadow}`
      : 'none',

    caretColor: color,
    minWidth: '100px',
    minHeight: '1em',
    maxWidth: '1000px',
    display: 'inline-block',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word' as const
  };
}

function cleanupTransientPreviewListeners() {
  handleWindowMouseUp();
  handleWindowTouchEnd();
  if (controlsHideTimer) {
    clearTimeout(controlsHideTimer);
    controlsHideTimer = null;
  }
  if (centerFlashTimer) {
    clearTimeout(centerFlashTimer);
    centerFlashTimer = null;
  }
  if (volumePopoverTimer) {
    clearTimeout(volumePopoverTimer);
    volumePopoverTimer = null;
  }
  isScrubbingRendered.value = false;
  isScrubbingVolume.value = false;
  if (typeof window !== 'undefined') {
    window.removeEventListener('mousemove', onRenderedScrubMove);
    window.removeEventListener('mouseup', stopRenderedScrub);
    window.removeEventListener('touchmove', onRenderedScrubTouchMove);
    window.removeEventListener('touchend', stopRenderedScrubTouch);
    window.removeEventListener('mousemove', onVolumeScrubMove);
    window.removeEventListener('mouseup', stopVolumeScrub);
    window.removeEventListener('touchmove', onVolumeScrubTouchMove);
    window.removeEventListener('touchend', stopVolumeScrubTouch);
  }
}

onMounted(() => {
  attachRenderedKeydown();
  attachResizeListeners();
});

onActivated(() => {
  attachRenderedKeydown();
  attachResizeListeners();
});

onDeactivated(() => {
  if (state?.isPlaying) {
    state.isPlaying.value = false;
  }
  if (renderedVideo.value && !renderedVideo.value.paused) {
    try {
      renderedVideo.value.pause();
    } catch {
      // ignore
    }
  }
  isRenderedPlaying.value = false;
  state?.exitSplitFramingMode?.();
  abortClipSwitch();
  detachRenderedKeydown();
  detachResizeListeners();
  cleanupTransientPreviewListeners();
});

onUnmounted(() => {
  stopPreviewMediaListener();
  abortClipSwitch();
  if (safetyTimeout) {
    clearTimeout(safetyTimeout);
    safetyTimeout = null;
  }
  detachRenderedKeydown();
  detachResizeListeners();
  cleanupTransientPreviewListeners();
});

const statusLabel = computed(() => {
  if (state.renderStatus.value === 'rendering') return 'RENDERING VIDEO...';
  const map: Record<string, string> = {
    queued: 'QUEUED...',
    downloading_video: 'DOWNLOADING 1080p...',
    extracting_audio: 'EXTRACTING AUDIO...',
    downloading_ai_models: 'FETCHING AI MODELS...',
    transcribing: 'TRANSCRIBING (WHISPER)...',
    generating_hooks: 'AI ANALYZING...',
    cutting: 'CUTTING SEGMENT...'
  };
  return map[state.jobStatus.value] || 'PROCESSING...';
});

const progressWidth = computed(() => {
  if (state.renderStatus.value === 'rendering') return '90%';
  const map: Record<string, string> = {
    queued: '5%',
    downloading_video: '20%',
    extracting_audio: '35%',
    downloading_ai_models: '50%',
    transcribing: '65%',
    generating_hooks: '80%',
    cutting: '95%',
    ready: '100%'
  };
  return map[state.jobStatus.value] || '0%';
});

const isSplitActive = computed(() => {
  if (!state.cropMap?.value || state.cropMap.value.length === 0) return false;
  const active = getCropEntryAtMediaTime(
    state.cropMap.value,
    state.videoTime.value
  );
  return active?.mode === 'split';
});

const isSplitFramingOverlayVisible = computed(
  () =>
    Boolean(state?.splitFramingMode?.value) &&
    Boolean(state?.videoUrl?.value) &&
    !state?.outputUrl?.value &&
    !state?.isSwitchingClip?.value &&
    !state?.thumbnailEditMode?.value &&
    state?.videoLayout?.value !== 'landscape' &&
    state?.cropMode?.value === 'face_tracking'
);

function handleCanvasWheel(e: WheelEvent) {
  if (
    !isSplitFramingOverlayVisible.value ||
    !isSplitActive.value ||
    isInThumbnailWindow.value ||
    !container.value
  ) {
    return;
  }
  e.preventDefault();
  const hoveredHalf = resolveSplitPointerHalf(container.value, e.clientY);
  state?.adjustSplitZoomByWheel?.(e.deltaY, hoveredHalf);
}

const canDragCanvas = computed(() => {
  if (state?.videoLayout?.value === 'landscape') return false;
  if (state?.cropMode?.value === 'manual') return true;
  if (state?.cropMode?.value === 'face_tracking') {
    return (
      Boolean(state.splitFramingMode?.value) &&
      isSplitActive.value &&
      !isInThumbnailWindow.value
    );
  }
  return false;
});
</script>

<style scoped>
@keyframes clipSwitchSpin {
  to {
    transform: rotate(360deg);
  }
}

.clip-switch-curtain-enter-active {
  transition: opacity 120ms ease-out;
}

.clip-switch-curtain-leave-active {
  transition: opacity 180ms ease-out;
}

.clip-switch-curtain-enter-from,
.clip-switch-curtain-leave-to {
  opacity: 0;
}

@media (prefers-reduced-motion: no-preference) {
  .clip-switch-spinner-arc {
    animation: clipSwitchSpin 0.85s linear infinite;
  }
}

@media (prefers-reduced-motion: reduce) {
  .clip-switch-curtain-enter-active,
  .clip-switch-curtain-leave-active {
    transition-duration: 80ms;
  }
}
</style>
