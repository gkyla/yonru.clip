import type {
  HookDiscoveryBillingAccess,
  HookDiscoveryExplicitThinkingLevel,
  HookDiscoveryModelGroup,
  HookDiscoveryModelId,
  HookDiscoveryModelOption,
  HookDiscoveryThinkingLevel,
  HookDiscoveryThinkingLevelOption
} from '../types/clipper';

export const DEFAULT_HOOK_DISCOVERY_MODEL: HookDiscoveryModelId =
  'gemini-helium';

export const DEFAULT_HOOK_DISCOVERY_THINKING_LEVEL: HookDiscoveryThinkingLevel =
  'auto';

const STANDARD_THINKING_LEVELS: readonly HookDiscoveryExplicitThinkingLevel[] =
  ['low', 'medium', 'high'];

const EXTENDED_THINKING_LEVELS: readonly HookDiscoveryExplicitThinkingLevel[] =
  ['minimal', 'low', 'medium', 'high'];

export const HOOK_DISCOVERY_THINKING_LEVEL_OPTIONS: readonly HookDiscoveryThinkingLevelOption[] =
  [
    {
      id: 'auto',
      label: 'Auto',
      hint: 'Uses the model default balance of speed and reasoning.'
    },
    {
      id: 'minimal',
      label: 'Minimal',
      hint: 'Fastest pass with minimal reasoning.'
    },
    {
      id: 'low',
      label: 'Low',
      hint: 'Faster analysis with lighter reasoning.'
    },
    {
      id: 'medium',
      label: 'Medium',
      hint: 'Balanced speed and reasoning.'
    },
    {
      id: 'high',
      label: 'High',
      hint: 'Deepest reasoning, taking more time for nuanced hooks.'
    }
  ];

const DEFAULT_MODEL_OPTION: HookDiscoveryModelOption = {
  id: 'gemini-helium',
  provider: 'gemini',
  providerLabel: 'Gemini',
  name: 'Gemini Helium',
  shortLabel: 'Helium',
  tier: 'Default',
  billingAccess: 'free_and_paid',
  capabilityNote: 'Strong reasoning',
  speedNote: 'Fast',
  desc: 'Fast, high-efficiency reasoning for sharp hook boundaries.',
  supportedThinkingLevels: EXTENDED_THINKING_LEVELS
};

export const HOOK_DISCOVERY_MODELS: readonly HookDiscoveryModelOption[] = [
  DEFAULT_MODEL_OPTION,
  {
    id: 'gemini-4-hydrogen',
    provider: 'gemini',
    providerLabel: 'Gemini',
    name: 'Gemini 4 Hydrogen',
    shortLabel: '4 Hydrogen',
    tier: 'High Quality',
    billingAccess: 'free_and_paid',
    capabilityNote: 'Strong reasoning',
    speedNote: 'Deliberate',
    desc: 'Strong reasoning for sharp hook boundaries.',
    supportedThinkingLevels: STANDARD_THINKING_LEVELS
  },
  {
    id: 'gemini-3.8-flash',
    provider: 'gemini',
    providerLabel: 'Gemini',
    name: 'Gemini 3.8 Flash',
    shortLabel: '3.8 Flash',
    tier: 'High Quality',
    billingAccess: 'free_and_paid',
    capabilityNote: 'Deep narrative',
    speedNote: 'Deliberate',
    desc: 'Deep narrative reasoning for complex long-form videos.',
    supportedThinkingLevels: STANDARD_THINKING_LEVELS
  },
  {
    id: 'gemini-3.6-flash',
    provider: 'gemini',
    providerLabel: 'Gemini',
    name: 'Gemini 3.6 Flash',
    shortLabel: '3.6 Flash',
    tier: 'Balanced',
    billingAccess: 'free_and_paid',
    capabilityNote: 'High recall',
    speedNote: 'Fast',
    desc: 'Fast, balanced reasoning with high hook recall.',
    supportedThinkingLevels: EXTENDED_THINKING_LEVELS
  },
  {
    id: 'gemini-3.5-flash-lite',
    provider: 'gemini',
    providerLabel: 'Gemini',
    name: 'Gemini 3.5 Flash-Lite',
    shortLabel: '3.5 Lite',
    tier: 'Lightweight',
    billingAccess: 'free_and_paid',
    capabilityNote: 'Quick scan',
    speedNote: 'Fastest',
    desc: 'Fastest, lightest scan for simple transcripts.',
    supportedThinkingLevels: EXTENDED_THINKING_LEVELS
  },
  {
    id: 'gemini-4-carbon',
    provider: 'gemini',
    providerLabel: 'Gemini',
    name: 'Gemini 4 Carbon',
    shortLabel: '4 Carbon',
    tier: 'Flagship',
    billingAccess: 'paid_only',
    capabilityNote: 'Maximum reasoning',
    speedNote: 'Deliberate',
    desc: 'Deepest reasoning for subtle stories and layered debates.',
    supportedThinkingLevels: STANDARD_THINKING_LEVELS
  },
  {
    id: 'gemini-4-neon',
    provider: 'gemini',
    providerLabel: 'Gemini',
    name: 'Gemini 4 Neon',
    shortLabel: '4 Neon',
    tier: 'Frontier',
    billingAccess: 'paid_only',
    capabilityNote: 'Frontier reasoning',
    speedNote: 'Balanced',
    desc: 'Frontier reasoning with faster turnaround than Carbon.',
    supportedThinkingLevels: STANDARD_THINKING_LEVELS
  }
];

const HOOK_DISCOVERY_BILLING_GROUPS: readonly {
  billingAccess: HookDiscoveryBillingAccess;
  label: string;
}[] = [
  { billingAccess: 'free_and_paid', label: 'Free Tier Available' },
  { billingAccess: 'paid_only', label: 'Paid Only API' }
];

export function groupHookDiscoveryModels(
  models: readonly HookDiscoveryModelOption[] = HOOK_DISCOVERY_MODELS
): HookDiscoveryModelGroup[] {
  return HOOK_DISCOVERY_BILLING_GROUPS.map(group => ({
    billingAccess: group.billingAccess,
    label: group.label,
    options: models.filter(m => m.billingAccess === group.billingAccess)
  })).filter(group => group.options.length > 0);
}

export function isHookDiscoveryModelId(
  value: unknown
): value is HookDiscoveryModelId {
  return (
    typeof value === 'string' && HOOK_DISCOVERY_MODELS.some(m => m.id === value)
  );
}

export function normalizeHookDiscoveryModel(
  rawModel: string | null | undefined
): HookDiscoveryModelId {
  if (!rawModel) return DEFAULT_HOOK_DISCOVERY_MODEL;
  const cleaned = rawModel.trim().replace(/^["']|["']$/g, '');
  if (!cleaned || cleaned === 'gemini-2.5-flash') {
    return DEFAULT_HOOK_DISCOVERY_MODEL;
  }
  return isHookDiscoveryModelId(cleaned)
    ? cleaned
    : DEFAULT_HOOK_DISCOVERY_MODEL;
}

export function getHookDiscoveryModelOption(
  rawModel: string | null | undefined
): HookDiscoveryModelOption {
  const normalized = normalizeHookDiscoveryModel(rawModel);
  return (
    HOOK_DISCOVERY_MODELS.find(m => m.id === normalized) ?? DEFAULT_MODEL_OPTION
  );
}

export function isHookDiscoveryThinkingLevel(
  value: unknown
): value is HookDiscoveryThinkingLevel {
  return (
    typeof value === 'string' &&
    HOOK_DISCOVERY_THINKING_LEVEL_OPTIONS.some(option => option.id === value)
  );
}

export function getSupportedThinkingLevelsForModel(
  rawModel: string | null | undefined
): readonly HookDiscoveryExplicitThinkingLevel[] {
  return getHookDiscoveryModelOption(rawModel).supportedThinkingLevels;
}

export function getThinkingLevelOptionsForModel(
  model: HookDiscoveryModelOption | string | null | undefined
): HookDiscoveryThinkingLevelOption[] {
  const supported =
    typeof model === 'object' && model !== null
      ? model.supportedThinkingLevels
      : getSupportedThinkingLevelsForModel(model);
  if (supported.length === 0) {
    return [];
  }
  return HOOK_DISCOVERY_THINKING_LEVEL_OPTIONS.filter(
    option => option.id === 'auto' || supported.includes(option.id)
  );
}

export function normalizeHookDiscoveryThinkingLevel(
  rawLevel: string | null | undefined,
  rawModel: string | null | undefined
): HookDiscoveryThinkingLevel {
  if (!rawLevel) return DEFAULT_HOOK_DISCOVERY_THINKING_LEVEL;
  const cleaned = rawLevel
    .trim()
    .replace(/^["']|["']$/g, '')
    .toLowerCase();
  if (!cleaned || cleaned === DEFAULT_HOOK_DISCOVERY_THINKING_LEVEL) {
    return DEFAULT_HOOK_DISCOVERY_THINKING_LEVEL;
  }
  const supported = getSupportedThinkingLevelsForModel(rawModel);
  const match = supported.find(level => level === cleaned);
  return match ?? DEFAULT_HOOK_DISCOVERY_THINKING_LEVEL;
}

export function getThinkingLevelLabel(
  level: HookDiscoveryThinkingLevel
): string {
  return (
    HOOK_DISCOVERY_THINKING_LEVEL_OPTIONS.find(option => option.id === level)
      ?.label ?? 'Auto'
  );
}

export function formatHookDiscoveryModelChipLabel(
  rawModel: string | null | undefined,
  rawThinkingLevel: string | null | undefined
): string {
  const modelOption = getHookDiscoveryModelOption(rawModel);
  const normalizedLevel = normalizeHookDiscoveryThinkingLevel(
    rawThinkingLevel,
    modelOption.id
  );
  if (normalizedLevel === DEFAULT_HOOK_DISCOVERY_THINKING_LEVEL) {
    return modelOption.name;
  }
  return `${modelOption.name} · ${getThinkingLevelLabel(normalizedLevel)}`;
}
