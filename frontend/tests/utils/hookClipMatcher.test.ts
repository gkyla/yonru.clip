import { describe, it, expect } from 'vitest';
import {
  deriveHookCutBounds,
  parseClipCutBounds,
  findMatchingClip,
  isHookRendered,
  resolveClipHookLocation,
  resolveCanonicalActiveHook,
  indexHooksByBounds,
  findHookByBoundsInIndex,
  HookClipMatcher
} from '../../app/utils/hookClipMatcher';
import type { Hook, ReadyClip } from '../../app/types/clipper';

describe('HookClipMatcher Domain Engine (TDD)', () => {
  const sampleFolder = 'test-folder-123';

  const baseHook: Hook = {
    start: 10,
    end: 25,
    theme: 'Viral Coding Tips',
    virality_score: 95
  };

  describe('deriveHookCutBounds and parseClipCutBounds', () => {
    it('derives exact integer cut bounds with floor/ceil and float epsilon', () => {
      expect(deriveHookCutBounds({ start: 10, end: 25 }, 2.0)).toEqual({
        start: 8,
        end: 25
      });
      expect(deriveHookCutBounds({ start: 10.4, end: 25.3 }, 2.0)).toEqual({
        start: 8,
        end: 26
      });
      expect(deriveHookCutBounds({ start: 1, end: 15 }, 2.0)).toEqual({
        start: 0,
        end: 15
      });
      expect(deriveHookCutBounds({ start: 10.0, end: 25.0 }, 2.0)).toEqual({
        start: 8,
        end: 25
      });
      expect(deriveHookCutBounds(null, 2.0)).toBeNull();
      expect(deriveHookCutBounds({ start: NaN, end: 25 }, 2.0)).toBeNull();
      // Supports 1s/2s effective user-trimmed clips where raw end <= start because of 2s safety buffer
      expect(deriveHookCutBounds({ start: 2620, end: 2620 }, 2.0)).toEqual({
        start: 2618,
        end: 2620
      });
      expect(deriveHookCutBounds({ start: 2620, end: 2619 }, 2.0)).toEqual({
        start: 2618,
        end: 2619
      });
      // Rejects truly inverted or zero-length effective clips
      expect(deriveHookCutBounds({ start: 20, end: 15 }, 2.0)).toBeNull();
      expect(deriveHookCutBounds({ start: 10, end: 10 }, 0.0)).toBeNull();
    });

    it('matches 1s and 2s effective user-trimmed clips while rejecting zero-length clips', () => {
      const clips: ReadyClip[] = [
        { folder_name: sampleFolder, clip_id: '2618_2620_short_two' },
        { folder_name: sampleFolder, clip_id: '2618_2619_short_one' },
        { folder_name: sampleFolder, clip_id: '10_10_degenerate' }
      ];
      expect(
        findMatchingClip(
          { start: 2620, end: 2620, theme: 'Short Two' },
          clips,
          sampleFolder,
          2.0
        )?.clip_id
      ).toBe('2618_2620_short_two');
      expect(
        findMatchingClip(
          { start: 2620, end: 2619, theme: 'Short One' },
          clips,
          sampleFolder,
          2.0
        )?.clip_id
      ).toBe('2618_2619_short_one');
      expect(
        findMatchingClip(
          { start: 10, end: 10, theme: 'Degenerate' },
          clips,
          sampleFolder,
          0.0
        )
      ).toBeUndefined();
    });

    it('parses clip cut bounds from clip_id safely', () => {
      expect(parseClipCutBounds('8_26_viral_hook')).toEqual({
        start: 8,
        end: 26
      });
      expect(parseClipCutBounds('10_25')).toEqual({ start: 10, end: 25 });
      expect(parseClipCutBounds('invalid')).toBeNull();
      expect(parseClipCutBounds('abc_25_hook')).toBeNull();
      expect(parseClipCutBounds('10_nan_hook')).toBeNull();
      expect(parseClipCutBounds(null)).toBeNull();
    });
  });

  describe('findMatchingClip', () => {
    it('returns undefined if hook is null or undefined', () => {
      expect(findMatchingClip(null, [], sampleFolder)).toBeUndefined();
      expect(findMatchingClip(undefined, [], sampleFolder)).toBeUndefined();
    });

    it('returns undefined if readyClips is empty, null, or undefined', () => {
      expect(findMatchingClip(baseHook, [], sampleFolder)).toBeUndefined();
      expect(findMatchingClip(baseHook, null, sampleFolder)).toBeUndefined();
      expect(
        findMatchingClip(baseHook, undefined, sampleFolder)
      ).toBeUndefined();
    });

    it('returns undefined if folderName is missing or mismatched', () => {
      const clips: ReadyClip[] = [
        { folder_name: 'other-folder', clip_id: '8_25_clip' }
      ];
      expect(findMatchingClip(baseHook, clips, '')).toBeUndefined();
      expect(findMatchingClip(baseHook, clips, null)).toBeUndefined();
      expect(findMatchingClip(baseHook, clips, sampleFolder)).toBeUndefined();
    });

    it('ignores clips with malformed or non-numeric clip_id timestamps', () => {
      const clips: ReadyClip[] = [
        { folder_name: sampleFolder, clip_id: 'invalid' },
        { folder_name: sampleFolder, clip_id: 'abc_def_clip' },
        { folder_name: sampleFolder, clip_id: '10_notanumber_clip' },
        { folder_name: sampleFolder, clip_id: 'nan_25_clip' }
      ];
      expect(findMatchingClip(baseHook, clips, sampleFolder)).toBeUndefined();
    });

    it('matches clip using exact custom safetyBuffer interval calculation', () => {
      // hook: start: 10, end: 25, safetyBuffer: 3.0 -> expectedStart: 7, expectedEnd: 25
      const clips: ReadyClip[] = [
        { folder_name: sampleFolder, clip_id: '7_25_custom_buffer' }
      ];
      const match = findMatchingClip(baseHook, clips, sampleFolder, 3.0);
      expect(match).toBeDefined();
      expect(match?.clip_id).toBe('7_25_custom_buffer');
    });

    it('matches clip using exact fractional cut bounds (floor start - buffer, ceil end)', () => {
      const fractionalHook: Hook = {
        start: 10.4,
        end: 25.3,
        theme: 'Fractional Hook'
      };
      const clips: ReadyClip[] = [
        { folder_name: sampleFolder, clip_id: '8_26_fractional_hook' }
      ];
      expect(
        findMatchingClip(fractionalHook, clips, sampleFolder, 2.0)?.clip_id
      ).toBe('8_26_fractional_hook');
      // 8_25 does NOT match 10.4..25.3 because ceil(25.3) is 26
      expect(
        findMatchingClip(
          fractionalHook,
          [{ folder_name: sampleFolder, clip_id: '8_25_fractional_hook' }],
          sampleFolder,
          2.0
        )
      ).toBeUndefined();
    });

    it('matches clip using default 2.0s safetyBuffer interval calculation', () => {
      // hook: start: 10, end: 25 -> expectedStartDefault: 8, expectedEnd: 25
      const clips: ReadyClip[] = [
        { folder_name: sampleFolder, clip_id: '8_25_default_buffer' }
      ];
      // Even if custom safetyBuffer is set to 5.0, default 2.0 fallback still matches
      const match = findMatchingClip(baseHook, clips, sampleFolder, 5.0);
      expect(match).toBeDefined();
      expect(match?.clip_id).toBe('8_25_default_buffer');
    });

    it('matches clip using zero safetyBuffer interval calculation', () => {
      // hook: start: 10, end: 25 -> expectedStartNone: 10, expectedEnd: 25
      const clips: ReadyClip[] = [
        { folder_name: sampleFolder, clip_id: '10_25_zero_buffer' }
      ];
      const match = findMatchingClip(baseHook, clips, sampleFolder, 5.0);
      expect(match).toBeDefined();
      expect(match?.clip_id).toBe('10_25_zero_buffer');
    });

    it('prefers exact safetyBuffer match over legacy 0s buffer and breaks exact ties by theme', () => {
      const hook: Hook = { start: 8, end: 25, theme: 'Alpha Hook' };
      const clips: ReadyClip[] = [
        { folder_name: sampleFolder, clip_id: '8_25_alpha_hook' },
        { folder_name: sampleFolder, clip_id: '6_25_alpha_hook' }
      ];
      expect(findMatchingClip(hook, clips, sampleFolder, 2.0)?.clip_id).toBe(
        '6_25_alpha_hook'
      );

      const tiedClips: ReadyClip[] = [
        { folder_name: sampleFolder, clip_id: '6_25_other_hook' },
        { folder_name: sampleFolder, clip_id: '6_25_alpha_hook' }
      ];
      expect(
        findMatchingClip(hook, tiedClips, sampleFolder, 2.0)?.clip_id
      ).toBe('6_25_alpha_hook');
    });

    it('handles hook starting near 0 where Math.max(0, start - buffer) clamps to 0', () => {
      const nearZeroHook: Hook = { start: 1, end: 15, theme: 'Intro' };
      // buffer 2.0 -> Math.max(0, 1 - 2) = 0
      const clips: ReadyClip[] = [
        { folder_name: sampleFolder, clip_id: '0_15_intro' }
      ];
      const match = findMatchingClip(nearZeroHook, clips, sampleFolder, 2.0);
      expect(match).toBeDefined();
      expect(match?.clip_id).toBe('0_15_intro');
    });

    it('rejects clips with 1-second drift in start or end bounds', () => {
      const driftedClips: ReadyClip[] = [
        { folder_name: sampleFolder, clip_id: '9_25_start_drift' },
        { folder_name: sampleFolder, clip_id: '7_25_start_drift' },
        { folder_name: sampleFolder, clip_id: '8_26_end_drift' },
        { folder_name: sampleFolder, clip_id: '8_24_end_drift' }
      ];
      expect(
        findMatchingClip(baseHook, driftedClips, sampleFolder, 2.0)
      ).toBeUndefined();
    });

    it('rejects clips that only overlap >= 80% without exact cut bounds', () => {
      const clips: ReadyClip[] = [
        { folder_name: sampleFolder, clip_id: '12_25_overlap_clip' },
        { folder_name: sampleFolder, clip_id: '15_25_insufficient_overlap' }
      ];
      expect(findMatchingClip(baseHook, clips, sampleFolder)).toBeUndefined();
    });

    it('rejects clip when hook duration is zero or negative', () => {
      const invalidHook: Hook = { start: 20, end: 15, theme: 'Negative' };
      const clips: ReadyClip[] = [
        { folder_name: sampleFolder, clip_id: '10_20_clip' }
      ];
      expect(
        findMatchingClip(invalidHook, clips, sampleFolder)
      ).toBeUndefined();
    });

    it('rejects clips that only match normalized theme slug at different timestamps', () => {
      const clips: ReadyClip[] = [
        { folder_name: sampleFolder, clip_id: '50_60_viral_coding_tips_clip' },
        {
          folder_name: sampleFolder,
          clip_id: '0_10_advanced_typescript_masterclass'
        }
      ];
      expect(findMatchingClip(baseHook, clips, sampleFolder)).toBeUndefined();
      expect(
        findMatchingClip(
          {
            start: 100,
            end: 120,
            theme: 'Advanced TypeScript Masterclass & Architecture'
          },
          clips,
          sampleFolder
        )
      ).toBeUndefined();
    });

    it('returns undefined if hook start or end is NaN', () => {
      const nanHook = { start: NaN, end: 20, theme: 'NaN' } as Hook;
      const clips: ReadyClip[] = [
        { folder_name: sampleFolder, clip_id: '8_20_clip' }
      ];
      expect(findMatchingClip(nanHook, clips, sampleFolder)).toBeUndefined();
    });

    it('supports string representation of start and end in hook', () => {
      const stringHook = {
        start: '10' as any,
        end: '25' as any,
        theme: 'String Hook'
      } as Hook;
      const clips: ReadyClip[] = [
        { folder_name: sampleFolder, clip_id: '8_25_string_clip' }
      ];
      const match = findMatchingClip(stringHook, clips, sampleFolder);
      expect(match).toBeDefined();
      expect(match?.clip_id).toBe('8_25_string_clip');
    });
  });

  describe('isHookRendered', () => {
    const readyClips: ReadyClip[] = [
      { folder_name: sampleFolder, clip_id: '8_25_rendered_clip' }
    ];

    it('returns false when hook is null or undefined', () => {
      expect(isHookRendered(null, readyClips, sampleFolder)).toBe(false);
      expect(isHookRendered(undefined, readyClips, sampleFolder)).toBe(false);
    });

    it('returns false when active extraction is running and hook matches activeHook within 0.1s', () => {
      const activeHook: Hook = {
        start: 10.05,
        end: 24.95,
        theme: 'Extracting Now'
      };
      const rendered = isHookRendered(
        baseHook,
        readyClips,
        sampleFolder,
        'cutting',
        activeHook,
        'other_clip'
      );
      expect(rendered).toBe(false);
    });

    it('supports string timestamps for activeHook and hook comparison', () => {
      const activeHook = {
        start: '10.02' as any,
        end: '25.01' as any,
        theme: 'String Active'
      } as Hook;
      const hook = {
        start: '10.00' as any,
        end: '25.00' as any,
        theme: 'String Hook'
      } as Hook;
      const rendered = isHookRendered(
        hook,
        readyClips,
        sampleFolder,
        'transcribing',
        activeHook
      );
      expect(rendered).toBe(false);
    });

    it('returns false when active extraction is running and clipId matches matchingClip.clip_id', () => {
      const otherActiveHook: Hook = { start: 99, end: 110, theme: 'Other' };
      const rendered = isHookRendered(
        baseHook,
        readyClips,
        sampleFolder,
        'queued',
        otherActiveHook,
        '8_25_rendered_clip' // matches clip_id
      );
      expect(rendered).toBe(false);
    });

    it('returns false when no matching clip is found', () => {
      const unrenderedHook: Hook = {
        start: 100,
        end: 120,
        theme: 'Unrendered'
      };
      expect(isHookRendered(unrenderedHook, readyClips, sampleFolder)).toBe(
        false
      );
    });

    it('returns true when matching clip exists and job is ready/idle', () => {
      const rendered = isHookRendered(
        baseHook,
        readyClips,
        sampleFolder,
        'ready',
        null,
        null
      );
      expect(rendered).toBe(true);
    });

    it('returns true when active extraction is running for an unrelated hook and unrelated clipId', () => {
      const unrelatedActiveHook: Hook = {
        start: 99,
        end: 110,
        theme: 'Unrelated'
      };
      const rendered = isHookRendered(
        baseHook,
        readyClips,
        sampleFolder,
        'cutting',
        unrelatedActiveHook,
        'unrelated_clip_id'
      );
      expect(rendered).toBe(true);
    });
  });

  describe('HookClipMatcher Class Encapsulation', () => {
    const readyClips: ReadyClip[] = [
      { folder_name: sampleFolder, clip_id: '8_25_class_clip' }
    ];

    it('provides static findMatchingClip and isHookRendered methods', () => {
      const match = HookClipMatcher.findMatchingClip(
        baseHook,
        readyClips,
        sampleFolder
      );
      expect(match?.clip_id).toBe('8_25_class_clip');

      const rendered = HookClipMatcher.isHookRendered(
        baseHook,
        readyClips,
        sampleFolder,
        'ready'
      );
      expect(rendered).toBe(true);
    });

    it('provides instance methods with bound context', () => {
      const matcher = new HookClipMatcher({
        readyClips,
        folderName: sampleFolder,
        safetyBuffer: 2.0,
        jobStatus: 'ready'
      });

      const match = matcher.findMatchingClip(baseHook);
      expect(match?.clip_id).toBe('8_25_class_clip');

      const rendered = matcher.isHookRendered(baseHook);
      expect(rendered).toBe(true);

      // Test overrideBuffer
      const customClips: ReadyClip[] = [
        { folder_name: sampleFolder, clip_id: '5_25_custom' }
      ];
      const customMatcher = new HookClipMatcher({
        readyClips: customClips,
        folderName: sampleFolder,
        safetyBuffer: 2.0,
        jobStatus: 'ready'
      });
      // default 2.0 safetyBuffer gives expected 8_25, so 5_25 doesn't match default buffer without override
      // but with overrideBuffer = 5.0 (10 - 5 = 5), expected is 5_25:
      expect(customMatcher.findMatchingClip(baseHook, 5.0)?.clip_id).toBe(
        '5_25_custom'
      );
      expect(customMatcher.isHookRendered(baseHook, 5.0)).toBe(true);
    });

    it('handles empty constructor without options gracefully', () => {
      const emptyMatcher = new HookClipMatcher();
      expect(emptyMatcher.findMatchingClip(baseHook)).toBeUndefined();
      expect(emptyMatcher.isHookRendered(baseHook)).toBe(false);
      expect(emptyMatcher.isActiveHook(baseHook)).toBe(false);
    });

    it('pre-indexes clips for strict cut-bounds matching and exposes isActiveHook', () => {
      const matcherClips: ReadyClip[] = [
        { folder_name: 'other-folder', clip_id: '8_25_wrong_folder' },
        { folder_name: sampleFolder, clip_id: 'invalid_id' },
        { folder_name: sampleFolder, clip_id: '7_25_custom_buf' },
        { folder_name: sampleFolder, clip_id: '12_25_overlap_match' },
        { folder_name: sampleFolder, clip_id: '50_60_viral_coding_tips_slug' }
      ];
      const matcher = new HookClipMatcher({
        readyClips: matcherClips,
        folderName: sampleFolder,
        safetyBuffer: 3.0,
        jobStatus: 'ready',
        activeHook: {
          start: '10.04' as unknown as number,
          end: 24.95,
          theme: 'Active'
        }
      });

      expect(matcher.findMatchingClip(baseHook)?.clip_id).toBe(
        '7_25_custom_buf'
      );
      expect(
        matcher.findMatchingClip({
          start: 100,
          end: 120,
          theme: 'Viral Coding Tips!'
        })
      ).toBeUndefined();
      expect(matcher.isHookRendered(baseHook)).toBe(true);

      expect(matcher.isActiveHook(baseHook)).toBe(true);
      expect(
        matcher.isActiveHook({
          start: '9.96' as unknown as number,
          end: '25.02' as unknown as number,
          theme: 'String'
        })
      ).toBe(true);
      expect(matcher.isActiveHook({ start: 60, end: 80, theme: 'Other' })).toBe(
        false
      );
      expect(matcher.isActiveHook(null)).toBe(false);
    });

    it('caches default matches per hook while invalidating when hook fields mutate and isolating overrideBuffer', () => {
      const clips: ReadyClip[] = [
        { folder_name: sampleFolder, clip_id: '10_22_override' },
        { folder_name: sampleFolder, clip_id: '18_22_default' },
        { folder_name: sampleFolder, clip_id: '18_22_fresh_theme_slug' }
      ];
      const matcher = new HookClipMatcher({
        readyClips: clips,
        folderName: sampleFolder,
        safetyBuffer: 2.0,
        jobStatus: 'ready'
      });

      const mutableHook: Hook = {
        start: 20,
        end: 22,
        theme: 'Mutable Hook'
      };

      expect(matcher.findMatchingClip(mutableHook)?.clip_id).toBe(
        '18_22_default'
      );
      // overrideBuffer=10.0 matches exact 10_22_override without poisoning default cache
      expect(matcher.findMatchingClip(mutableHook, 10.0)?.clip_id).toBe(
        '10_22_override'
      );
      expect(matcher.findMatchingClip(mutableHook)?.clip_id).toBe(
        '18_22_default'
      );

      // Mutating theme in place invalidates cache and selects exact-bound theme tie-breaker
      mutableHook.theme = 'Fresh Theme Slug';
      expect(matcher.findMatchingClip(mutableHook)?.clip_id).toBe(
        '18_22_fresh_theme_slug'
      );

      // Mutating hook timestamps in place invalidates the entry
      mutableHook.start = 200;
      mutableHook.end = 220;
      expect(matcher.findMatchingClip(mutableHook)).toBeUndefined();
      expect(matcher.isHookRendered(mutableHook)).toBe(false);
    });

    it('supports runtimeOverride on isHookRendered without discarding cached clip matches and indexes bounds across rounded integer boundaries', () => {
      const clips: ReadyClip[] = [
        { folder_name: sampleFolder, clip_id: '8_25_cached' }
      ];
      const matcher = new HookClipMatcher({
        readyClips: clips,
        folderName: sampleFolder,
        safetyBuffer: 2.0
      });

      expect(
        matcher.isHookRendered(baseHook, undefined, { jobStatus: 'idle' })
      ).toBe(true);
      expect(
        matcher.isHookRendered(baseHook, undefined, {
          jobStatus: 'cutting',
          activeHook: baseHook
        })
      ).toBe(false);
      expect(
        matcher.isHookRendered(baseHook, undefined, {
          jobStatus: 'cutting',
          activeHook: { start: 99, end: 110, theme: 'Other' },
          clipId: '8_25_cached'
        })
      ).toBe(false);

      const savedA: Hook = {
        _id: 'a',
        start: 10.49,
        end: 30,
        theme: 'Boundary A'
      };
      const savedIndex = indexHooksByBounds([savedA]);
      expect(
        findHookByBoundsInIndex(savedIndex, {
          start: 10.55,
          end: 30,
          theme: 'Query'
        })?._id
      ).toBe('a');
      expect(
        findHookByBoundsInIndex(savedIndex, {
          start: 10.7,
          end: 30,
          theme: 'Too Far'
        })
      ).toBeUndefined();
    });
  });

  describe('resolveClipHookLocation', () => {
    it('matches generated hooks by start and end proximity', () => {
      const hooks: Hook[] = [
        { start: 5, end: 20, theme: 'First' },
        { start: 42, end: 70, theme: 'Second' }
      ];
      expect(resolveClipHookLocation('40_70_second', hooks, [])).toEqual({
        hookIndex: 1,
        tab: 'generated'
      });
    });

    it('matches saved hooks and prefers saved tab on tie', () => {
      const hooks: Hook[] = [{ start: 10, end: 25, theme: 'Generated' }];
      const savedHooks: Hook[] = [
        { _id: 's1', start: 10, end: 25, theme: 'Saved Same' }
      ];
      expect(
        resolveClipHookLocation('8_25_same_clip', hooks, savedHooks)
      ).toEqual({
        hookIndex: 0,
        tab: 'saved'
      });
    });

    it('returns default generated index 0 for malformed clip_id or empty lists', () => {
      expect(resolveClipHookLocation(null, [], [])).toEqual({
        hookIndex: 0,
        tab: 'generated'
      });
      expect(resolveClipHookLocation('invalid', [baseHook], [])).toEqual({
        hookIndex: 0,
        tab: 'generated'
      });
      expect(resolveClipHookLocation('200_250_far', [baseHook], [])).toEqual({
        hookIndex: 0,
        tab: 'generated'
      });
    });
  });

  describe('resolveCanonicalActiveHook', () => {
    it('resolves safety-buffered incoming hook to canonical generated hook while backfilling missing quote', () => {
      const canonicalGen: Hook = {
        start: 60,
        end: 80,
        theme: 'Hook C',
        virality_score: 88,
        transcript_quote: ''
      };
      const incoming: Hook = {
        start: 58,
        end: 80,
        duration: 22,
        theme: 'Hook C',
        transcript_quote: 'Quote C'
      };

      const resolved = resolveCanonicalActiveHook({
        incomingHook: incoming,
        clipId: '58_80_Hook_C',
        hooks: [baseHook, canonicalGen],
        savedHooks: [],
        safetyBuffer: 2.0
      });

      expect(resolved).toEqual({
        start: 60,
        end: 80,
        theme: 'Hook C',
        virality_score: 88,
        transcript_quote: 'Quote C'
      });
    });

    it('resolves safety-buffered incoming hook to canonical saved hook with fractional bounds', () => {
      const canonicalSaved: Hook = {
        _id: 's1',
        start: 60.4,
        end: 80.3,
        theme: 'Saved Hook C',
        virality_score: 91,
        transcript_quote: 'Original Saved Quote'
      };
      const incoming: Hook = {
        start: 58,
        end: 81,
        duration: 23,
        theme: 'Saved Hook C',
        transcript_quote: 'Cut Transcript Quote'
      };

      const resolved = resolveCanonicalActiveHook({
        incomingHook: incoming,
        clipId: '58_81_Saved_Hook_C',
        hooks: [baseHook],
        savedHooks: [canonicalSaved],
        safetyBuffer: 2.0
      });

      expect(resolved).toEqual(canonicalSaved);
      expect(HookClipMatcher.resolveCanonicalActiveHook).toBe(
        resolveCanonicalActiveHook
      );
    });

    it('handles custom safetyBuffer and zero buffer with fractional bounds', () => {
      const genHook: Hook = {
        start: 60,
        end: 80,
        theme: 'Custom Buffer Hook'
      };
      const resolvedCustom = resolveCanonicalActiveHook({
        incomingHook: {
          start: 55,
          end: 80,
          theme: 'Custom Buffer Hook'
        },
        clipId: '55_80_Custom_Buffer_Hook',
        hooks: [genHook],
        savedHooks: [],
        safetyBuffer: 5.0
      });
      expect(resolvedCustom).toMatchObject({ start: 60, end: 80 });

      const fractionalSaved: Hook = {
        _id: 's-frac',
        start: 60.4,
        end: 80.3,
        theme: 'Fractional Hook'
      };
      const resolvedZeroBuffer = resolveCanonicalActiveHook({
        incomingHook: {
          start: 60,
          end: 81,
          theme: 'Fractional Hook'
        },
        clipId: '60_81_Fractional_Hook',
        hooks: [],
        savedHooks: [fractionalSaved],
        safetyBuffer: 0
      });
      expect(resolvedZeroBuffer).toMatchObject({
        _id: 's-frac',
        start: 60.4,
        end: 80.3
      });
    });

    it('uses currentActiveHook as tie-breaker when generated and saved hooks share near-identical bounds', () => {
      const genHook: Hook = {
        start: 10,
        end: 25,
        theme: 'Generated Copy'
      };
      const savedHook: Hook = {
        _id: 's-tie',
        start: 10,
        end: 25,
        theme: 'Saved Copy'
      };

      const resolved = resolveCanonicalActiveHook({
        incomingHook: { start: 8, end: 25, theme: 'Clip' },
        currentActiveHook: savedHook,
        clipId: '8_25_Clip',
        hooks: [genHook],
        savedHooks: [savedHook],
        safetyBuffer: 2.0
      });

      expect(resolved).toMatchObject({
        _id: 's-tie',
        theme: 'Saved Copy',
        start: 10,
        end: 25
      });
    });

    it('falls back to forward-projected currentActiveHook when hook lists are empty, without overriding snapped incomingHook', () => {
      const selectedHook: Hook = {
        start: 60,
        end: 80,
        theme: 'Hook C',
        virality_score: 84
      };
      const bufferedIncoming: Hook = {
        start: 58,
        end: 80,
        duration: 22,
        theme: 'Hook C',
        transcript_quote: 'Quote C'
      };

      const resolvedFromBuffered = resolveCanonicalActiveHook({
        incomingHook: bufferedIncoming,
        currentActiveHook: selectedHook,
        clipId: '58_80_Hook_C',
        hooks: [],
        savedHooks: [],
        safetyBuffer: 2.0
      });
      expect(resolvedFromBuffered).toEqual({
        start: 60,
        end: 80,
        theme: 'Hook C',
        virality_score: 84,
        transcript_quote: 'Quote C'
      });

      const unsnappedFallback: Hook = {
        start: 58,
        end: 80,
        theme: 'Hook C'
      };
      const snappedIncoming: Hook = {
        start: 60,
        end: 80,
        theme: 'Hook C',
        transcript_quote: 'Quote C'
      };

      const resolvedFromSnapped = resolveCanonicalActiveHook({
        incomingHook: snappedIncoming,
        currentActiveHook: unsnappedFallback,
        clipId: '58_80_Hook_C',
        hooks: [],
        savedHooks: [],
        safetyBuffer: 2.0
      });
      expect(resolvedFromSnapped).toEqual(snappedIncoming);
    });

    it('returns incomingHook for standalone clips and null when neither incomingHook nor clipId matches', () => {
      const standaloneIncoming: Hook = {
        start: 100,
        end: 120,
        theme: 'Standalone Clip',
        transcript_quote: 'Solo Quote'
      };

      expect(
        resolveCanonicalActiveHook({
          incomingHook: standaloneIncoming,
          currentActiveHook: baseHook,
          clipId: '100_120_Standalone_Clip',
          hooks: [baseHook],
          savedHooks: [],
          safetyBuffer: 2.0
        })
      ).toEqual(standaloneIncoming);

      expect(
        resolveCanonicalActiveHook({
          incomingHook: undefined,
          currentActiveHook: baseHook,
          clipId: '100_120_Unknown_Clip',
          hooks: [baseHook],
          savedHooks: [],
          safetyBuffer: 2.0
        })
      ).toBeNull();
    });
  });
});
