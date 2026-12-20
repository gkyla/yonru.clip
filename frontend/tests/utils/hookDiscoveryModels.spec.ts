import { describe, it, expect } from 'vitest';
import {
  DEFAULT_HOOK_DISCOVERY_MODEL,
  DEFAULT_HOOK_DISCOVERY_THINKING_LEVEL,
  HOOK_DISCOVERY_MODELS,
  formatHookDiscoveryModelChipLabel,
  getHookDiscoveryModelOption,
  getSupportedThinkingLevelsForModel,
  getThinkingLevelLabel,
  getThinkingLevelOptionsForModel,
  groupHookDiscoveryModels,
  isHookDiscoveryModelId,
  normalizeHookDiscoveryModel,
  normalizeHookDiscoveryThinkingLevel
} from '../../app/utils/hookDiscoveryModels';

describe('hookDiscoveryModels catalog and helpers', () => {
  it('exposes all 7 models in capability-within-group order without free-tier copy or quotaNote', () => {
    expect(DEFAULT_HOOK_DISCOVERY_MODEL).toBe('gemini-helium');
    expect(HOOK_DISCOVERY_MODELS.map(m => m.id)).toEqual([
      'gemini-helium',
      'gemini-4-hydrogen',
      'gemini-3.8-flash',
      'gemini-3.6-flash',
      'gemini-3.5-flash-lite',
      'gemini-4-carbon',
      'gemini-4-neon'
    ]);

    expect(
      HOOK_DISCOVERY_MODELS.map(m => ({
        id: m.id,
        shortLabel: m.shortLabel,
        tier: m.tier,
        billingAccess: m.billingAccess,
        capabilityNote: m.capabilityNote,
        speedNote: m.speedNote
      }))
    ).toEqual([
      {
        id: 'gemini-helium',
        shortLabel: 'Helium',
        tier: 'Default',
        billingAccess: 'free_and_paid',
        capabilityNote: 'Strong reasoning',
        speedNote: 'Fast'
      },
      {
        id: 'gemini-4-hydrogen',
        shortLabel: '4 Hydrogen',
        tier: 'High Quality',
        billingAccess: 'free_and_paid',
        capabilityNote: 'Strong reasoning',
        speedNote: 'Deliberate'
      },
      {
        id: 'gemini-3.8-flash',
        shortLabel: '3.8 Flash',
        tier: 'High Quality',
        billingAccess: 'free_and_paid',
        capabilityNote: 'Deep narrative',
        speedNote: 'Deliberate'
      },
      {
        id: 'gemini-3.6-flash',
        shortLabel: '3.6 Flash',
        tier: 'Balanced',
        billingAccess: 'free_and_paid',
        capabilityNote: 'High recall',
        speedNote: 'Fast'
      },
      {
        id: 'gemini-3.5-flash-lite',
        shortLabel: '3.5 Lite',
        tier: 'Lightweight',
        billingAccess: 'free_and_paid',
        capabilityNote: 'Quick scan',
        speedNote: 'Fastest'
      },
      {
        id: 'gemini-4-carbon',
        shortLabel: '4 Carbon',
        tier: 'Flagship',
        billingAccess: 'paid_only',
        capabilityNote: 'Maximum reasoning',
        speedNote: 'Deliberate'
      },
      {
        id: 'gemini-4-neon',
        shortLabel: '4 Neon',
        tier: 'Frontier',
        billingAccess: 'paid_only',
        capabilityNote: 'Frontier reasoning',
        speedNote: 'Balanced'
      }
    ]);

    for (const model of HOOK_DISCOVERY_MODELS) {
      expect('quotaNote' in model).toBe(false);
      expect(model.desc.toLowerCase()).not.toContain('free-tier');
      expect(model.desc.toLowerCase()).not.toContain('free tier');
      expect(model.capabilityNote.toLowerCase()).not.toContain('free-tier');
      expect(model.capabilityNote.toLowerCase()).not.toContain('free tier');
      expect(model.speedNote.toLowerCase()).not.toContain('free-tier');
      expect(model.speedNote.toLowerCase()).not.toContain('free tier');
    }
  });

  it('groups models into Free Tier Available then Paid Only API and omits empty groups', () => {
    const groups = groupHookDiscoveryModels();
    expect(groups.map(g => g.billingAccess)).toEqual([
      'free_and_paid',
      'paid_only'
    ]);
    expect(groups.map(g => g.label)).toEqual([
      'Free Tier Available',
      'Paid Only API'
    ]);
    expect(groups.map(g => g.options.map(o => o.id))).toEqual([
      [
        'gemini-helium',
        'gemini-4-hydrogen',
        'gemini-3.8-flash',
        'gemini-3.6-flash',
        'gemini-3.5-flash-lite'
      ],
      ['gemini-4-carbon', 'gemini-4-neon']
    ]);

    const paidOnlySubset = HOOK_DISCOVERY_MODELS.filter(
      m => m.billingAccess === 'paid_only'
    );
    const singleGroup = groupHookDiscoveryModels(paidOnlySubset);
    expect(singleGroup.map(g => g.billingAccess)).toEqual(['paid_only']);
    expect(singleGroup.map(g => g.label)).toEqual(['Paid Only API']);
  });

  it('validates, normalizes, and resolves paid-only models and fallbacks', () => {
    expect(isHookDiscoveryModelId('gemini-helium')).toBe(true);
    expect(isHookDiscoveryModelId('gemini-4-carbon')).toBe(true);
    expect(isHookDiscoveryModelId('gemini-4-neon')).toBe(true);
    expect(isHookDiscoveryModelId('gemini-4-argon')).toBe(false);

    expect(normalizeHookDiscoveryModel('gemini-helium')).toBe('gemini-helium');
    expect(normalizeHookDiscoveryModel('gemini-4-carbon')).toBe(
      'gemini-4-carbon'
    );
    expect(normalizeHookDiscoveryModel(' "gemini-4-neon" ')).toBe(
      'gemini-4-neon'
    );
    expect(normalizeHookDiscoveryModel('gemini-2.5-flash')).toBe(
      'gemini-helium'
    );
    expect(normalizeHookDiscoveryModel('gemini-unknown')).toBe('gemini-helium');

    expect(getHookDiscoveryModelOption('gemini-helium').name).toBe(
      'Gemini Helium'
    );
    expect(getHookDiscoveryModelOption('gemini-helium').shortLabel).toBe(
      'Helium'
    );

    expect(getHookDiscoveryModelOption('gemini-4-carbon').name).toBe(
      'Gemini 4 Carbon'
    );
    expect(getHookDiscoveryModelOption('gemini-4-neon').shortLabel).toBe(
      '4 Neon'
    );
  });

  it('exposes per-model Thinking Level support, normalization, options, and chip label formatting', () => {
    expect(DEFAULT_HOOK_DISCOVERY_THINKING_LEVEL).toBe('auto');

    for (const modelId of [
      'gemini-4-hydrogen',
      'gemini-4-carbon',
      'gemini-4-neon',
      'gemini-3.8-flash'
    ] as const) {
      expect(getSupportedThinkingLevelsForModel(modelId)).toEqual([
        'low',
        'medium',
        'high'
      ]);
      expect(
        getThinkingLevelOptionsForModel(modelId).map(option => option.id)
      ).toEqual(['auto', 'low', 'medium', 'high']);
    }

    for (const modelId of [
      'gemini-helium',
      'gemini-3.6-flash',
      'gemini-3.5-flash-lite'
    ] as const) {
      expect(getSupportedThinkingLevelsForModel(modelId)).toEqual([
        'minimal',
        'low',
        'medium',
        'high'
      ]);
      expect(
        getThinkingLevelOptionsForModel(modelId).map(option => option.id)
      ).toEqual(['auto', 'minimal', 'low', 'medium', 'high']);
    }

    expect(
      normalizeHookDiscoveryThinkingLevel('minimal', 'gemini-helium')
    ).toBe('minimal');

    expect(
      normalizeHookDiscoveryThinkingLevel('minimal', 'gemini-3.6-flash')
    ).toBe('minimal');
    expect(
      normalizeHookDiscoveryThinkingLevel('minimal', 'gemini-4-hydrogen')
    ).toBe('auto');
    expect(normalizeHookDiscoveryThinkingLevel('HIGH', 'gemini-4-carbon')).toBe(
      'high'
    );
    expect(
      normalizeHookDiscoveryThinkingLevel(undefined, 'gemini-4-hydrogen')
    ).toBe('auto');
    expect(
      normalizeHookDiscoveryThinkingLevel('ultra', 'gemini-4-hydrogen')
    ).toBe('auto');

    for (const option of getThinkingLevelOptionsForModel('gemini-3.6-flash')) {
      expect(option.hint.toLowerCase()).not.toContain('timeout');
      expect(option.hint).not.toMatch(/\b\d+s\b/);
    }

    expect(getThinkingLevelLabel('auto')).toBe('Auto');
    expect(getThinkingLevelLabel('minimal')).toBe('Minimal');
    expect(getThinkingLevelLabel('high')).toBe('High');

    expect(formatHookDiscoveryModelChipLabel('gemini-4-hydrogen', 'auto')).toBe(
      'Gemini 4 Hydrogen'
    );
    expect(formatHookDiscoveryModelChipLabel('gemini-4-hydrogen', 'high')).toBe(
      'Gemini 4 Hydrogen · High'
    );
    expect(
      formatHookDiscoveryModelChipLabel('gemini-4-hydrogen', 'minimal')
    ).toBe('Gemini 4 Hydrogen');
    expect(
      formatHookDiscoveryModelChipLabel('gemini-3.6-flash', 'minimal')
    ).toBe('Gemini 3.6 Flash · Minimal');
  });
});
