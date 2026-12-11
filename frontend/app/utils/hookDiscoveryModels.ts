import type {
  HookDiscoveryBillingAccess,
  HookDiscoveryModelGroup,
  HookDiscoveryModelId,
  HookDiscoveryModelOption
} from '../types/clipper';

export const DEFAULT_HOOK_DISCOVERY_MODEL: HookDiscoveryModelId =
  'gemini-4-hydrogen';

const DEFAULT_MODEL_OPTION: HookDiscoveryModelOption = {
  id: 'gemini-4-hydrogen',
  provider: 'gemini',
  providerLabel: 'Gemini',
  name: 'Gemini 4 Hydrogen',
  shortLabel: '4 Hydrogen',
  tier: 'Default',
  billingAccess: 'free_and_paid',
  capabilityNote: 'Strong reasoning',
  speedNote: 'Deliberate',
  desc: 'Strong Gemini 4 reasoning for sharp hook nuance and tight start/end boundaries, trading some speed for precision.'
};

export const HOOK_DISCOVERY_MODELS: readonly HookDiscoveryModelOption[] = [
  DEFAULT_MODEL_OPTION,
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
    desc: 'Deep hook reasoning for complex long-form discussions with strong boundary accuracy at a deliberate pace.'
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
    desc: 'Balanced narrative reasoning and high hook recall across long-form podcasts with fast analysis.'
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
    desc: 'Fastest, lightest hook scan for quick passes and straightforward transcripts.'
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
    desc: 'Deepest Gemini 4 reasoning for subtle storytelling and layered debates, taking more time for maximum hook precision.'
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
    desc: 'Frontier Gemini 4 reasoning with high narrative recall and faster turnaround than Carbon on long transcripts.'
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
