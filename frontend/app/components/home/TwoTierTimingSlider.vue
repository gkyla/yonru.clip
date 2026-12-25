<template>
  <div class="two-tier-timing-slider space-y-3 pt-1">
    <!-- Tier 1: Macro Source Video Overview -->
    <div class="space-y-1">
      <div
        class="flex items-center justify-between text-[9px] font-bold text-slate-400 uppercase tracking-wider"
      >
        <span class="flex items-center gap-1.5 text-slate-300">
          <Icon
            name="ri:film-line"
            class="text-xs text-accent-500"
            aria-hidden="true"
          />
          Full Video Overview
        </span>
        <span class="font-mono text-slate-400 tabular-nums">
          {{ formatDuration(0) }} /
          {{ formatDuration(safeVideoDuration) }}
        </span>
      </div>
      <div
        ref="macroTrackRef"
        data-test="macro-track"
        role="slider"
        tabindex="0"
        aria-label="Pan zoomed timeline window"
        :aria-valuemin="0"
        :aria-valuemax="effectiveTotalDuration"
        :aria-valuenow="Math.round((microWindowStart + microWindowEnd) / 2)"
        title="Click, drag, or use arrow keys to pan zoomed window"
        class="relative w-full h-3 [@media(pointer:coarse)]:min-h-[44px] px-1.5 flex items-center select-none bg-black/50 border border-white/5 rounded-lg overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/80"
        :class="isMacroPanning ? 'cursor-grabbing' : 'cursor-pointer'"
        @click="onMacroClick"
        @mousedown="startMacroPan"
        @touchstart.passive="startMacroPan"
        @keydown="onMacroKeydown"
      >
        <!-- Full Track -->
        <div
          class="relative w-full h-1 bg-surface-dark border border-surface-border/40 rounded-full overflow-hidden"
        >
          <!-- Macro Active Hook Range -->
          <div
            class="absolute h-full bg-accent-500 rounded-full"
            :style="{
              left: `${(clampedStartProp / effectiveTotalDuration) * 100}%`,
              width: `${Math.max(
                0.5,
                ((clampedEndProp - clampedStartProp) / effectiveTotalDuration) *
                  100
              )}%`
            }"
          ></div>
        </div>
        <!-- Zoom Window Viewport Bracket -->
        <div
          class="absolute top-0 bottom-0 border-x-2 border-accent-500/70 bg-accent-500/15 pointer-events-none transition-all duration-75"
          :style="{
            left: `${(microWindowStart / effectiveTotalDuration) * 100}%`,
            width: `${Math.max(
              1,
              ((microWindowEnd - microWindowStart) / effectiveTotalDuration) *
                100
            )}%`
          }"
        ></div>
        <!-- Macro Playhead Indicator -->
        <div
          v-if="resolvedCurrentTime !== undefined && resolvedCurrentTime >= 0"
          data-test="macro-playhead"
          class="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_4px_rgba(255,255,255,0.8)] pointer-events-none z-10"
          :style="{
            left: `${Math.max(
              0,
              Math.min(
                100,
                (resolvedCurrentTime / effectiveTotalDuration) * 100
              )
            )}%`
          }"
        ></div>
      </div>
    </div>

    <!-- Tier 2: Micro Context Timeline (Zoomed Boundary Adjustment) -->
    <div class="space-y-1.5">
      <div
        class="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider gap-2"
      >
        <span class="flex items-center gap-1.5 text-slate-300">
          <Icon
            name="ri:scissors-cut-line"
            class="text-xs text-accent-500"
            aria-hidden="true"
          />
          Adjust Hook Boundaries
        </span>
        <div class="flex items-center gap-1.5">
          <button
            v-if="isPannedAway"
            type="button"
            data-test="recenter-window-btn"
            aria-label="Re-center zoomed window on hook boundaries"
            class="inline-flex items-center gap-1 px-2 py-0.5 [@media(pointer:coarse)]:min-h-[44px] rounded bg-accent-500/15 hover:bg-accent-500/25 border border-accent-500/40 text-[9px] font-bold text-accent-400 transition-colors cursor-pointer normal-case tracking-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/80"
            @click="recenterToHook"
          >
            <Icon
              name="ri:focus-3-line"
              class="text-[11px]"
              aria-hidden="true"
            />
            <span>Re-center</span>
          </button>
          <span
            class="text-[9px] font-mono text-accent-400 font-bold bg-accent-500/10 border border-accent-500/20 px-1.5 py-0.5 rounded"
          >
            Zoomed Window
          </span>
        </div>
      </div>

      <div
        class="relative w-full h-10 px-2.5 flex items-center select-none bg-black/60 border border-surface-border/80 rounded-xl"
      >
        <div
          id="modal-hook-slider"
          ref="modalHookSliderRef"
          class="relative w-full h-full flex items-center cursor-pointer"
          @mousedown="onSliderClick"
          @touchstart="onSliderClick"
        >
          <!-- Clipped Track + Active Hook Range -->
          <div
            class="relative w-full h-2 bg-surface-dark border border-surface-border/60 rounded-full overflow-hidden pointer-events-none"
          >
            <div
              v-if="clippedRange.visible"
              data-test="micro-active-range"
              class="absolute inset-y-0 bg-accent-500 rounded-full shadow-[0_0_12px_rgba(255,215,0,0.3)]"
              :style="{
                left: `${clippedRange.leftPct}%`,
                width: `${clippedRange.widthPct}%`
              }"
            ></div>
          </div>

          <!-- Micro Playhead Indicator -->
          <div
            v-if="
              resolvedCurrentTime !== undefined &&
              resolvedCurrentTime >= microWindowStart &&
              resolvedCurrentTime <= microWindowEnd
            "
            data-test="micro-playhead"
            class="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_6px_rgba(255,255,255,0.9)] pointer-events-none z-20 -translate-x-1/2"
            :style="{
              left: `${((resolvedCurrentTime - microWindowStart) / microDuration) * 100}%`
            }"
          ></div>

          <!-- Start Handle -->
          <div
            v-if="isStartHandleVisible"
            data-test="start-handle"
            role="slider"
            tabindex="0"
            aria-label="Hook start boundary"
            :aria-valuemin="0"
            :aria-valuemax="Math.max(0, clampedEndProp - effectiveMinDuration)"
            :aria-valuenow="clampedStartProp"
            :aria-valuetext="formatDuration(clampedStartProp)"
            class="absolute w-5 h-5 [@media(pointer:coarse)]:w-7 [@media(pointer:coarse)]:h-7 rounded-full bg-accent-500 border-2 border-white cursor-ew-resize -translate-x-1/2 flex items-center justify-center shadow-lg hover:scale-125 active:scale-125 transition-transform z-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            :style="{
              left: `${((clampedStartProp - microWindowStart) / microDuration) * 100}%`
            }"
            @mousedown.stop="startDrag('start')"
            @touchstart.stop="startDrag('start')"
            @keydown.stop="onHandleKeydown('start', $event)"
            @blur="flushHandleKeyStep"
          >
            <div class="w-1.5 h-1.5 bg-black rounded-full"></div>
          </div>

          <!-- End Handle -->
          <div
            v-if="isEndHandleVisible"
            data-test="end-handle"
            role="slider"
            tabindex="0"
            aria-label="Hook end boundary"
            :aria-valuemin="
              Math.min(
                effectiveTotalDuration,
                clampedStartProp + effectiveMinDuration
              )
            "
            :aria-valuemax="effectiveTotalDuration"
            :aria-valuenow="clampedEndProp"
            :aria-valuetext="formatDuration(clampedEndProp)"
            class="absolute w-5 h-5 [@media(pointer:coarse)]:w-7 [@media(pointer:coarse)]:h-7 rounded-full bg-accent-500 border-2 border-white cursor-ew-resize -translate-x-1/2 flex items-center justify-center shadow-lg hover:scale-125 active:scale-125 transition-transform z-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            :style="{
              left: `${((clampedEndProp - microWindowStart) / microDuration) * 100}%`
            }"
            @mousedown.stop="startDrag('end')"
            @touchstart.stop="startDrag('end')"
            @keydown.stop="onHandleKeydown('end', $event)"
            @blur="flushHandleKeyStep"
          >
            <div class="w-1.5 h-1.5 bg-black rounded-full"></div>
          </div>
        </div>
      </div>

      <!-- Clickable Off-Screen Boundary Indicators -->
      <div
        v-if="offscreenIndicators.length > 0"
        class="flex items-center justify-between gap-2 text-[10px]"
      >
        <div
          v-for="group in indicatorGroups"
          :key="group.side"
          class="flex items-center gap-1.5"
          :class="{ 'ml-auto': group.side === 'right' }"
        >
          <button
            v-for="ind in group.items"
            :key="ind.testId"
            type="button"
            :data-test="ind.testId"
            :aria-label="ind.ariaLabel"
            class="inline-flex items-center gap-1 px-2 py-0.5 [@media(pointer:coarse)]:min-h-[44px] rounded bg-surface-dark hover:bg-surface-panel border border-surface-border hover:border-accent-500/50 text-slate-200 hover:text-accent-400 font-mono transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/80"
            @click="recenterToHook"
          >
            <Icon
              v-if="group.side === 'left'"
              name="ri:arrow-left-s-line"
              class="text-xs text-accent-500"
              aria-hidden="true"
            />
            <span>{{ ind.text }}</span>
            <Icon
              v-if="group.side === 'right'"
              name="ri:arrow-right-s-line"
              class="text-xs text-accent-500"
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      <!-- Time markers for micro window -->
      <div
        class="flex items-center justify-between text-[9px] text-slate-400 font-mono px-1 tabular-nums"
      >
        <span>{{ formatDuration(microWindowStart) }}</span>
        <span class="text-slate-300 font-bold">
          Clip Duration:
          {{ formatDuration(Math.max(0, clampedEndProp - clampedStartProp)) }}
        </span>
        <span>{{ formatDuration(microWindowEnd) }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onUnmounted } from 'vue';

interface OffscreenIndicator {
  side: 'left' | 'right';
  testId: string;
  text: string;
  ariaLabel: string;
}

const props = defineProps<{
  start: number;
  end: number;
  videoDuration: number;
  minDuration?: number;
  currentTime?: number;
  currentTimeSource?: () => number | undefined;
}>();

const resolvedCurrentTime = computed<number | undefined>(() =>
  props.currentTimeSource ? props.currentTimeSource() : props.currentTime
);

const emit = defineEmits<{
  (e: 'update:start' | 'update:end', val: number): void;
  (e: 'drag-start', mode: 'start' | 'end'): void;
  (
    e: 'drag-end',
    payload: {
      mode: 'start' | 'end';
      initialStart: number;
      initialEnd: number;
      start: number;
      end: number;
    }
  ): void;
}>();

const macroTrackRef = ref<HTMLElement | null>(null);
const modalHookSliderRef = ref<HTMLElement | null>(null);
const dragMode = ref<'start' | 'end' | null>(null);
const dragInitialStart = ref(0);
const dragInitialEnd = ref(0);
const currentStartVal = ref(snapToWholeSecond(props.start));
const currentEndVal = ref(snapToWholeSecond(props.end));
const microWindowStart = ref(0);
const microWindowEnd = ref(100);
const isPannedAway = ref(false);
const isMacroPanning = ref(false);
const edgeScrollDirection = ref<-1 | 1 | 0>(0);

let edgeScrollRaf: number | null = null;
let lastScrollTimestamp: number | null = null;
let edgeScrollFloatVal: number | null = null;

const KEY_STEP_DEBOUNCE_MS = 300;
let handleKeyStepTimer: ReturnType<typeof setTimeout> | null = null;
let pendingKeyStep: {
  mode: 'start' | 'end';
  initialStart: number;
  initialEnd: number;
  start: number;
  end: number;
} | null = null;

function clearHandleKeyStepTimer() {
  if (handleKeyStepTimer) {
    clearTimeout(handleKeyStepTimer);
    handleKeyStepTimer = null;
  }
}

function flushHandleKeyStep() {
  clearHandleKeyStepTimer();
  if (!pendingKeyStep) return;
  const finalStart = snapToWholeSecond(currentStartVal.value);
  const payload = {
    ...pendingKeyStep,
    start: finalStart,
    end: Math.max(
      finalStart + effectiveMinDuration.value,
      snapToWholeSecond(currentEndVal.value)
    )
  };
  pendingKeyStep = null;
  emit('drag-end', payload);
}

function snapToWholeSecond(val: number): number {
  return Number.isFinite(val) ? Math.max(0, Math.round(val)) : 0;
}

const safeVideoDuration = computed(() => {
  const raw = Number(props.videoDuration);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
});

const effectiveTotalDuration = computed(() => {
  if (safeVideoDuration.value > 0) return safeVideoDuration.value;
  return Math.max(Math.ceil(props.end) + 30, 100);
});

const effectiveMinDuration = computed(() => {
  const raw =
    typeof props.minDuration === 'number' && Number.isFinite(props.minDuration)
      ? Math.max(1, Math.round(props.minDuration))
      : 1;
  return Math.min(raw, Math.max(1, effectiveTotalDuration.value));
});

const clampedStartProp = computed(() => snapToWholeSecond(props.start));
const clampedEndProp = computed(() =>
  Math.max(clampedStartProp.value, snapToWholeSecond(props.end))
);

const microDuration = computed(() => {
  return Math.max(1, microWindowEnd.value - microWindowStart.value);
});

const isStartHandleVisible = computed(
  () =>
    clampedStartProp.value >= microWindowStart.value &&
    clampedStartProp.value <= microWindowEnd.value
);

const isEndHandleVisible = computed(
  () =>
    clampedEndProp.value >= microWindowStart.value &&
    clampedEndProp.value <= microWindowEnd.value
);

const clippedRange = computed(() => {
  const winStart = microWindowStart.value;
  const winEnd = microWindowEnd.value;
  const visStart = Math.max(winStart, Math.min(winEnd, clampedStartProp.value));
  const visEnd = Math.max(winStart, Math.min(winEnd, clampedEndProp.value));
  if (visEnd <= visStart) {
    return { visible: false, leftPct: 0, widthPct: 0 };
  }
  const dur = microDuration.value;
  return {
    visible: true,
    leftPct: ((visStart - winStart) / dur) * 100,
    widthPct: ((visEnd - visStart) / dur) * 100
  };
});

const offscreenIndicators = computed<OffscreenIndicator[]>(() => {
  const specs = [
    {
      prefix: 'Start',
      subject: 'start boundary',
      value: clampedStartProp.value,
      testId: 'offscreen-start-indicator'
    },
    {
      prefix: 'End',
      subject: 'end boundary',
      value: clampedEndProp.value,
      testId: 'offscreen-end-indicator'
    }
  ];
  const list: OffscreenIndicator[] = [];
  for (const item of specs) {
    const label = formatDuration(item.value);
    if (item.value < microWindowStart.value) {
      list.push({
        side: 'left',
        testId: item.testId,
        text: `${item.prefix} ${label}`,
        ariaLabel: `Jump back to ${item.subject} at ${label}`
      });
    } else if (item.value > microWindowEnd.value) {
      list.push({
        side: 'right',
        testId: item.testId,
        text: `${item.prefix} ${label}`,
        ariaLabel: `Jump forward to ${item.subject} at ${label}`
      });
    }
  }
  return list;
});

const indicatorGroups = computed(() => {
  const left = offscreenIndicators.value.filter(ind => ind.side === 'left');
  const right = offscreenIndicators.value.filter(ind => ind.side === 'right');
  return [
    { side: 'left' as const, items: left },
    { side: 'right' as const, items: right }
  ].filter(group => group.items.length > 0);
});

function formatDuration(sec: number): string {
  const safeSec = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
  const h = Math.floor(safeSec / 3600);
  const m = Math.floor((safeSec % 3600) / 60);
  const s = safeSec % 60;
  if (h > 0) {
    return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

function updateMicroWindow(startVal: number, endVal: number, padding = 30) {
  const total = effectiveTotalDuration.value;
  const safeStart = snapToWholeSecond(startVal);
  const safeEnd = Math.max(
    safeStart + effectiveMinDuration.value,
    snapToWholeSecond(endVal)
  );
  microWindowStart.value = Math.max(0, safeStart - padding);
  microWindowEnd.value = Math.min(total, safeEnd + padding);
  isPannedAway.value = false;
}

function panMicroWindowTo(centerSec: number) {
  const total = effectiveTotalDuration.value;
  const minWindowSpan = Math.min(total, 10);
  const currentSpan = Math.max(
    minWindowSpan,
    Math.min(total, Math.round(microWindowEnd.value - microWindowStart.value))
  );
  const maxStart = Math.max(0, total - currentSpan);
  const nextStart = Math.max(
    0,
    Math.min(maxStart, Math.round(centerSec - currentSpan / 2))
  );
  const nextEnd = Math.min(total, nextStart + currentSpan);
  if (
    nextStart === microWindowStart.value &&
    nextEnd === microWindowEnd.value
  ) {
    return;
  }
  microWindowStart.value = nextStart;
  microWindowEnd.value = nextEnd;
  isPannedAway.value = true;
}

function getClientX(e: MouseEvent | TouchEvent): number {
  return 'touches' in e ? (e.touches[0]?.clientX ?? 0) : e.clientX;
}

function recenterToHook() {
  updateMicroWindow(clampedStartProp.value, clampedEndProp.value);
}

// Keep micro window updated when start/end/duration change outside of dragging
watch(
  [() => props.start, () => props.end, () => props.videoDuration],
  ([newStart, newEnd], oldVals) => {
    if (!dragMode.value) {
      currentStartVal.value = snapToWholeSecond(newStart);
      currentEndVal.value = Math.max(
        currentStartVal.value + effectiveMinDuration.value,
        snapToWholeSecond(newEnd)
      );
      if (pendingKeyStep) {
        pendingKeyStep.start = currentStartVal.value;
        pendingKeyStep.end = currentEndVal.value;
      }
      const durationChanged = oldVals && oldVals[2] !== props.videoDuration;
      if (!isPannedAway.value || durationChanged) {
        updateMicroWindow(newStart, newEnd);
      }
    }
  },
  { immediate: true }
);

function stepEdgeAutoScroll(timestamp: number) {
  if (!edgeScrollDirection.value || !dragMode.value) {
    stopEdgeAutoScroll();
    return;
  }

  if (lastScrollTimestamp === null) {
    lastScrollTimestamp = timestamp;
  }
  const elapsedSec = Math.min(0.1, (timestamp - lastScrollTimestamp) / 1000);
  lastScrollTimestamp = timestamp;

  const scrollRate = 8; // 8 seconds of footage per second of dwell
  const delta = scrollRate * elapsedSec;
  const totalDuration = effectiveTotalDuration.value;

  if (edgeScrollDirection.value === 1 && dragMode.value === 'end') {
    const baseFloat =
      edgeScrollFloatVal !== null ? edgeScrollFloatVal : currentEndVal.value;
    if (baseFloat < totalDuration) {
      const nextFloat = Math.min(totalDuration, baseFloat + delta);
      const actualDelta = nextFloat - baseFloat;
      edgeScrollFloatVal = nextFloat;
      const snappedEnd = Math.max(
        currentStartVal.value + effectiveMinDuration.value,
        Math.min(totalDuration, snapToWholeSecond(nextFloat))
      );
      if (snappedEnd !== currentEndVal.value) {
        currentEndVal.value = snappedEnd;
        emit('update:end', snappedEnd);
      }

      microWindowEnd.value = Math.min(
        totalDuration,
        parseFloat((microWindowEnd.value + actualDelta).toFixed(2))
      );
      microWindowStart.value = Math.max(
        0,
        parseFloat((microWindowStart.value + actualDelta).toFixed(2))
      );
    } else {
      stopEdgeAutoScroll();
      return;
    }
  } else if (edgeScrollDirection.value === -1 && dragMode.value === 'start') {
    const baseFloat =
      edgeScrollFloatVal !== null ? edgeScrollFloatVal : currentStartVal.value;
    if (baseFloat > 0) {
      const nextFloat = Math.max(0, baseFloat - delta);
      const actualDelta = baseFloat - nextFloat;
      edgeScrollFloatVal = nextFloat;
      const maxStart = Math.max(
        0,
        currentEndVal.value - effectiveMinDuration.value
      );
      const snappedStart = Math.max(
        0,
        Math.min(maxStart, snapToWholeSecond(nextFloat))
      );
      if (snappedStart !== currentStartVal.value) {
        currentStartVal.value = snappedStart;
        emit('update:start', snappedStart);
      }

      microWindowStart.value = Math.max(
        0,
        parseFloat((microWindowStart.value - actualDelta).toFixed(2))
      );
      microWindowEnd.value = Math.min(
        totalDuration,
        Math.max(
          microWindowStart.value + Math.min(totalDuration, 10),
          parseFloat((microWindowEnd.value - actualDelta).toFixed(2))
        )
      );
    } else {
      stopEdgeAutoScroll();
      return;
    }
  }

  if (typeof window !== 'undefined') {
    edgeScrollRaf = requestAnimationFrame(stepEdgeAutoScroll);
  }
}

function startEdgeAutoScroll(direction: -1 | 1) {
  if (edgeScrollDirection.value === direction && edgeScrollRaf !== null) return;
  edgeScrollDirection.value = direction;
  lastScrollTimestamp = null;
  edgeScrollFloatVal =
    dragMode.value === 'end' ? currentEndVal.value : currentStartVal.value;
  if (edgeScrollRaf === null && typeof window !== 'undefined') {
    edgeScrollRaf = requestAnimationFrame(stepEdgeAutoScroll);
  }
}

function stopEdgeAutoScroll() {
  edgeScrollDirection.value = 0;
  lastScrollTimestamp = null;
  edgeScrollFloatVal = null;
  if (edgeScrollRaf !== null && typeof window !== 'undefined') {
    cancelAnimationFrame(edgeScrollRaf);
    edgeScrollRaf = null;
  }
}

function startDrag(
  mode: 'start' | 'end',
  initialStart?: number,
  initialEnd?: number
) {
  const inheritedKeyStep =
    pendingKeyStep && pendingKeyStep.mode === mode ? pendingKeyStep : null;
  if (inheritedKeyStep) {
    clearHandleKeyStepTimer();
    pendingKeyStep = null;
  } else {
    flushHandleKeyStep();
  }
  dragMode.value = mode;
  dragInitialStart.value = inheritedKeyStep
    ? inheritedKeyStep.initialStart
    : initialStart !== undefined
      ? snapToWholeSecond(initialStart)
      : clampedStartProp.value;
  dragInitialEnd.value = inheritedKeyStep
    ? inheritedKeyStep.initialEnd
    : initialEnd !== undefined
      ? Math.max(
          dragInitialStart.value + effectiveMinDuration.value,
          snapToWholeSecond(initialEnd)
        )
      : Math.max(
          dragInitialStart.value + effectiveMinDuration.value,
          clampedEndProp.value
        );
  currentStartVal.value = inheritedKeyStep
    ? inheritedKeyStep.start
    : dragInitialStart.value;
  currentEndVal.value = inheritedKeyStep
    ? inheritedKeyStep.end
    : dragInitialEnd.value;

  if (!inheritedKeyStep) {
    emit('drag-start', mode);
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('mousemove', onDragging);
    window.addEventListener('mouseup', stopDragging);
    window.addEventListener('touchmove', onDragging, { passive: false });
    window.addEventListener('touchend', stopDragging);
  }
}

function onDragging(e: MouseEvent | TouchEvent) {
  if (!dragMode.value) return;

  const slider =
    modalHookSliderRef.value || document.getElementById('modal-hook-slider');
  if (!slider) return;

  const rect = slider.getBoundingClientRect();
  if (!rect.width) return;
  const clientX = getClientX(e);
  const percentage = Math.max(
    0,
    Math.min(1, (clientX - rect.left) / rect.width)
  );
  const totalDuration = effectiveTotalDuration.value;
  const rawVal = microWindowStart.value + percentage * microDuration.value;
  const newVal = snapToWholeSecond(rawVal);

  const isAtRightEdge = percentage >= 0.98 || clientX >= rect.right - 4;
  const isAtLeftEdge = percentage <= 0.02 || clientX <= rect.left + 4;

  if (dragMode.value === 'start') {
    const minStart = Math.max(0, Math.ceil(microWindowStart.value));
    const maxStart = Math.max(
      0,
      snapToWholeSecond(currentEndVal.value) - effectiveMinDuration.value
    );
    if (minStart <= maxStart) {
      const clampedStart = Math.max(minStart, Math.min(maxStart, newVal));
      if (clampedStart !== currentStartVal.value) {
        currentStartVal.value = clampedStart;
        emit('update:start', clampedStart);
      }
    }

    if (isAtLeftEdge) {
      startEdgeAutoScroll(-1);
    } else {
      stopEdgeAutoScroll();
    }
  } else if (dragMode.value === 'end') {
    const minEnd =
      snapToWholeSecond(currentStartVal.value) + effectiveMinDuration.value;
    const maxEnd = Math.min(totalDuration, Math.floor(microWindowEnd.value));
    if (minEnd <= maxEnd) {
      const clampedEnd = Math.max(minEnd, Math.min(maxEnd, newVal));
      if (clampedEnd !== currentEndVal.value) {
        currentEndVal.value = clampedEnd;
        emit('update:end', clampedEnd);
      }
    }

    if (isAtRightEdge) {
      startEdgeAutoScroll(1);
    } else {
      stopEdgeAutoScroll();
    }
  }
}

function stopDragging() {
  stopEdgeAutoScroll();
  const currentDrag = dragMode.value;
  const initStart = dragInitialStart.value;
  const initEnd = dragInitialEnd.value;
  const finalStart = snapToWholeSecond(currentStartVal.value);
  const finalEnd = Math.max(
    finalStart + effectiveMinDuration.value,
    snapToWholeSecond(currentEndVal.value)
  );
  dragMode.value = null;

  if (typeof window !== 'undefined') {
    window.removeEventListener('mousemove', onDragging);
    window.removeEventListener('mouseup', stopDragging);
    window.removeEventListener('touchmove', onDragging);
    window.removeEventListener('touchend', stopDragging);
  }

  if (!currentDrag) return;

  // Re-center micro window with fresh context padding once drag finishes
  updateMicroWindow(finalStart, finalEnd);

  emit('drag-end', {
    mode: currentDrag,
    initialStart: initStart,
    initialEnd: initEnd,
    start: finalStart,
    end: finalEnd
  });
}

function onSliderClick(e: MouseEvent | TouchEvent) {
  const slider =
    modalHookSliderRef.value || document.getElementById('modal-hook-slider');
  if (!slider) return;

  const rect = slider.getBoundingClientRect();
  if (!rect.width) return;
  const clientX = getClientX(e);
  const percentage = Math.max(
    0,
    Math.min(1, (clientX - rect.left) / rect.width)
  );
  const clickVal = snapToWholeSecond(
    microWindowStart.value + percentage * microDuration.value
  );

  const effectiveStart = clampedStartProp.value;
  const effectiveEnd = Math.max(
    effectiveStart + effectiveMinDuration.value,
    clampedEndProp.value
  );
  const distStart = Math.abs(clickVal - effectiveStart);
  const distEnd = Math.abs(clickVal - effectiveEnd);

  const mode: 'start' | 'end' = distStart < distEnd ? 'start' : 'end';

  // Start drag BEFORE emitting boundary updates so watchers stay in drag mode
  startDrag(mode, effectiveStart, effectiveEnd);

  if (mode === 'start') {
    const maxStart = Math.max(0, effectiveEnd - effectiveMinDuration.value);
    const clampedStart = Math.max(0, Math.min(maxStart, clickVal));
    if (effectiveEnd - clampedStart >= effectiveMinDuration.value) {
      currentStartVal.value = clampedStart;
      emit('update:start', clampedStart);
    }
  } else {
    const minEnd = effectiveStart + effectiveMinDuration.value;
    const totalDuration = effectiveTotalDuration.value;
    if (totalDuration >= minEnd) {
      const clampedEnd = Math.min(totalDuration, Math.max(minEnd, clickVal));
      currentEndVal.value = clampedEnd;
      emit('update:end', clampedEnd);
    }
  }
}

function calcMacroCenterTime(clientX: number): number {
  const track = macroTrackRef.value;
  if (!track) return 0;
  const rect = track.getBoundingClientRect();
  if (!rect.width) return 0;
  const percentage = Math.max(
    0,
    Math.min(1, (clientX - rect.left) / rect.width)
  );
  return Math.round(percentage * effectiveTotalDuration.value);
}

function onMacroClick(e: MouseEvent) {
  if (dragMode.value) return;
  panMicroWindowTo(calcMacroCenterTime(e.clientX));
}

function startMacroPan(e: MouseEvent | TouchEvent) {
  if (dragMode.value) return;
  isMacroPanning.value = true;
  panMicroWindowTo(calcMacroCenterTime(getClientX(e)));

  if (typeof window !== 'undefined') {
    window.addEventListener('mousemove', onMacroPanMove);
    window.addEventListener('mouseup', stopMacroPan);
    window.addEventListener('touchmove', onMacroPanMove, { passive: false });
    window.addEventListener('touchend', stopMacroPan);
  }
}

function onMacroPanMove(e: MouseEvent | TouchEvent) {
  if (!isMacroPanning.value) return;
  panMicroWindowTo(calcMacroCenterTime(getClientX(e)));
}

function onMacroKeydown(e: KeyboardEvent) {
  const center = (microWindowStart.value + microWindowEnd.value) / 2;
  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    panMicroWindowTo(center - 10);
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    panMicroWindowTo(center + 10);
  } else if (e.key === 'Home') {
    e.preventDefault();
    panMicroWindowTo(0);
  } else if (e.key === 'End') {
    e.preventDefault();
    panMicroWindowTo(effectiveTotalDuration.value);
  } else if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    recenterToHook();
  }
}

function onHandleKeydown(mode: 'start' | 'end', e: KeyboardEvent) {
  if (dragMode.value) return;
  const step = e.shiftKey ? 5 : 1;
  let delta = 0;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
    delta = -step;
  } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
    delta = step;
  } else {
    return;
  }
  e.preventDefault();
  if (pendingKeyStep && pendingKeyStep.mode !== mode) {
    flushHandleKeyStep();
  }
  if (!pendingKeyStep) {
    const initialStart = clampedStartProp.value;
    const initialEnd = Math.max(
      initialStart + effectiveMinDuration.value,
      clampedEndProp.value
    );
    pendingKeyStep = {
      mode,
      initialStart,
      initialEnd,
      start: initialStart,
      end: initialEnd
    };
    emit('drag-start', mode);
  }

  if (mode === 'start') {
    const nextStart = Math.max(
      0,
      Math.min(
        pendingKeyStep.end - effectiveMinDuration.value,
        pendingKeyStep.start + delta
      )
    );
    pendingKeyStep.start = nextStart;
    currentStartVal.value = nextStart;
    emit('update:start', nextStart);
  } else {
    const nextEnd = Math.min(
      effectiveTotalDuration.value,
      Math.max(
        pendingKeyStep.start + effectiveMinDuration.value,
        pendingKeyStep.end + delta
      )
    );
    pendingKeyStep.end = nextEnd;
    currentEndVal.value = nextEnd;
    emit('update:end', nextEnd);
  }
  updateMicroWindow(pendingKeyStep.start, pendingKeyStep.end);
  clearHandleKeyStepTimer();
  handleKeyStepTimer = setTimeout(flushHandleKeyStep, KEY_STEP_DEBOUNCE_MS);
}

function stopMacroPan() {
  isMacroPanning.value = false;
  if (typeof window !== 'undefined') {
    window.removeEventListener('mousemove', onMacroPanMove);
    window.removeEventListener('mouseup', stopMacroPan);
    window.removeEventListener('touchmove', onMacroPanMove);
    window.removeEventListener('touchend', stopMacroPan);
  }
}

onUnmounted(() => {
  flushHandleKeyStep();
  stopEdgeAutoScroll();
  stopMacroPan();
  if (typeof window !== 'undefined') {
    window.removeEventListener('mousemove', onDragging);
    window.removeEventListener('mouseup', stopDragging);
    window.removeEventListener('touchmove', onDragging);
    window.removeEventListener('touchend', stopDragging);
  }
});

defineExpose({
  modalHookSliderRef,
  microWindowStart,
  microWindowEnd,
  isPannedAway,
  dragMode,
  dragInitialStart,
  dragInitialEnd,
  edgeScrollDirection,
  startDrag,
  stopDragging,
  stepEdgeAutoScroll,
  updateMicroWindow,
  panMicroWindowTo,
  recenterToHook,
  formatDuration
});
</script>
