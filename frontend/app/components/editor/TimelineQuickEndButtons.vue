<template>
  <div
    data-testid="timing-quick-fit-row"
    class="grid grid-cols-2 gap-2"
    @mousedown.stop
    @focusin.stop
  >
    <button
      v-for="btn in buttons"
      :key="btn.key"
      type="button"
      :data-testid="btn.buttonTestId"
      :aria-disabled="!btn.option.enabled"
      :title="btn.option.tooltip"
      :aria-description="btn.option.tooltip"
      :class="buttonClass(btn.option.enabled)"
      @click.stop="handleApply(btn.option)"
    >
      <span
        class="text-[9px] font-bold uppercase tracking-wider whitespace-nowrap"
      >
        {{ btn.label }}
      </span>
      <span
        v-if="btn.option.enabled && btn.option.displayTargetEnd !== null"
        :data-testid="btn.valueTestId"
        :class="valueClass"
      >
        {{ btn.option.displayTargetEnd.toFixed(1) }}s
      </span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type {
  QuickEndTargetOption,
  QuickEndTargetsResult
} from '../../types/clipper';

type QuickEndAccent = 'emerald' | 'cyan' | 'blue' | 'violet';
type QuickEndRounded = 'none' | 'xl';

interface Props {
  targets: QuickEndTargetsResult;
  accent: QuickEndAccent;
  rounded?: QuickEndRounded;
}

const props = withDefaults(defineProps<Props>(), {
  rounded: 'none'
});

const emit = defineEmits<{
  apply: [targetDuration: number];
}>();

interface QuickEndButtonItem {
  key: 'next' | 'end';
  label: string;
  buttonTestId: string;
  valueTestId: string;
  option: QuickEndTargetOption;
}

const ROUNDED_CLASS_MAP: Record<QuickEndRounded, string> = {
  none: '',
  xl: 'rounded-xl'
};

interface QuickEndAccentStyle {
  focus: string;
  hover: string;
  value: string;
}

const ACCENT_STYLES: Record<QuickEndAccent, QuickEndAccentStyle> = {
  emerald: {
    focus: 'focus-visible:outline-emerald-400',
    hover:
      'hover:bg-emerald-500/15 hover:border-emerald-400/50 hover:text-emerald-300',
    value: 'text-emerald-300'
  },
  cyan: {
    focus: 'focus-visible:outline-cyan-400',
    hover: 'hover:bg-cyan-500/15 hover:border-cyan-400/50 hover:text-cyan-300',
    value: 'text-cyan-300'
  },
  blue: {
    focus: 'focus-visible:outline-blue-400',
    hover: 'hover:bg-blue-500/15 hover:border-blue-400/50 hover:text-blue-300',
    value: 'text-blue-300'
  },
  violet: {
    focus: 'focus-visible:outline-violet-400',
    hover:
      'hover:bg-violet-500/15 hover:border-violet-400/50 hover:text-violet-300',
    value: 'text-violet-300'
  }
};

const buttons = computed<QuickEndButtonItem[]>(() => [
  {
    key: 'next',
    label: 'To Next Item',
    buttonTestId: 'timing-fit-next-btn',
    valueTestId: 'timing-fit-next-value',
    option: props.targets.toNext
  },
  {
    key: 'end',
    label: 'To End',
    buttonTestId: 'timing-fit-end-btn',
    valueTestId: 'timing-fit-end-value',
    option: props.targets.toEnd
  }
]);

const valueClass = computed(() => [
  'text-[10px] font-mono tabular-nums whitespace-nowrap',
  ACCENT_STYLES[props.accent].value
]);

function buttonClass(enabled: boolean): string[] {
  const accentStyle = ACCENT_STYLES[props.accent];
  const base = [
    'w-full min-h-[30px] px-2.5 py-1.5 border flex items-center justify-between gap-1.5 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1',
    ROUNDED_CLASS_MAP[props.rounded],
    accentStyle.focus
  ];

  if (enabled) {
    base.push(
      'bg-white/5 border-white/15 text-slate-200 cursor-pointer active:scale-[0.98] motion-reduce:active:scale-100',
      accentStyle.hover
    );
  } else {
    base.push(
      'bg-white/[0.02] border-white/10 text-slate-400 opacity-50 cursor-not-allowed'
    );
  }

  return base.filter(Boolean);
}

function handleApply(option: QuickEndTargetOption) {
  if (!option.enabled || option.targetDuration === null) return;
  emit('apply', option.targetDuration);
}
</script>
