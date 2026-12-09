import { describe, it, expect } from 'vitest';
import {
  SubtitleStyleCoordinator,
  DEFAULT_SUBTITLE_STYLES,
  getOuterStrokeShadow,
  resolveEffectiveHighlightMode
} from '../../app/utils/subtitleStyleCoordinator';
import type { SubtitleStyleSettings } from '../../app/types/clipper';
import {
  SUBTITLE_PRESETS,
  type SubtitlePreset
} from '../../app/constants/subtitlePresets';

describe('SubtitleStyleCoordinator Domain Engine', () => {
  it('initializes with canonical default style settings', () => {
    const coordinator = new SubtitleStyleCoordinator();
    const settings = coordinator.getSettings();

    expect(settings.font).toBe('Montserrat');
    expect(settings.fontSize).toBe(50);
    expect(settings.videoLayout).toBe('vertical');
    expect(settings.subtitlePreset).toBe('bold-podcast');
    expect(settings.subtitlesEnabled).toBe(true);
    expect(settings.autoAdaptiveSubtitles).toBe(true);
  });

  it('correctly merges partial overrides without losing base properties', () => {
    const coordinator = new SubtitleStyleCoordinator({
      font: 'Outfit',
      fontSize: 60
    });

    const settings = coordinator.getSettings();
    expect(settings.font).toBe('Outfit');
    expect(settings.fontSize).toBe(60);
    expect(settings.subtitlePosition).toBe('center'); // preserved from default
    expect(settings.videoLayout).toBe('vertical'); // preserved
  });

  it('safely handles null and undefined in merge', () => {
    const coordinator = new SubtitleStyleCoordinator();
    const result1 = coordinator.merge(DEFAULT_SUBTITLE_STYLES, null);
    const result2 = coordinator.merge(DEFAULT_SUBTITLE_STYLES, undefined);

    expect(result1.font).toBe('Montserrat');
    expect(result2.font).toBe('Montserrat');
  });

  it('updates settings incrementally with update()', () => {
    const coordinator = new SubtitleStyleCoordinator();
    coordinator.update({
      subtitleHighlightColor: '#FF0000',
      subtitleAnimation: 'slide-up'
    });

    const settings = coordinator.getSettings();
    expect(settings.subtitleHighlightColor).toBe('#FF0000');
    expect(settings.subtitleAnimation).toBe('slide-up');
    expect(settings.font).toBe('Montserrat'); // unchanged
  });

  it('applies a preset by ID or object and updates typography and animation', () => {
    const coordinator = new SubtitleStyleCoordinator();
    const cleanVlogPreset = SUBTITLE_PRESETS.find(p => p.id === 'clean-vlog')!;

    coordinator.applyPreset('clean-vlog');
    const settings = coordinator.getSettings();

    expect(settings.subtitlePreset).toBe('clean-vlog');
    expect(settings.font).toBe(cleanVlogPreset.font);
    expect(settings.subtitleTextColor).toBe(cleanVlogPreset.color);
    expect(settings.subtitleHighlightColor).toBe(
      cleanVlogPreset.highlightColor
    );
  });

  it('ignores invalid preset ID gracefully', () => {
    const coordinator = new SubtitleStyleCoordinator();
    const before = coordinator.getSettings();

    coordinator.applyPreset('non-existent-preset-xyz');
    const after = coordinator.getSettings();

    expect(after).toEqual(before);
  });

  it('preserves non-typographic settings (layout, pacing, position) when applying a preset', () => {
    const coordinator = new SubtitleStyleCoordinator({
      videoLayout: 'landscape',
      landscapeBackground: 'blur',
      subtitlePosition: 'top',
      subtitleOffset: 85,
      subtitleSyncOffset: 220,
      subtitleMode: '3_words'
    });

    coordinator.applyPreset('clean-vlog');
    const settings = coordinator.getSettings();

    // Typographic fields updated
    expect(settings.subtitlePreset).toBe('clean-vlog');
    expect(settings.font).toBe('Outfit');

    // Non-typographic fields strictly preserved
    expect(settings.videoLayout).toBe('landscape');
    expect(settings.landscapeBackground).toBe('blur');
    expect(settings.subtitlePosition).toBe('top');
    expect(settings.subtitleOffset).toBe(85);
    expect(settings.subtitleSyncOffset).toBe(220);
    expect(settings.subtitleMode).toBe('3_words');
  });

  it('resets back to canonical default settings', () => {
    const coordinator = new SubtitleStyleCoordinator({
      font: 'Arial',
      fontSize: 100,
      videoLayout: 'landscape'
    });

    expect(coordinator.getSettings().font).toBe('Arial');
    coordinator.reset();
    expect(coordinator.getSettings().font).toBe('Montserrat');
    expect(coordinator.getSettings().videoLayout).toBe('vertical');
  });

  it('assembles RemotionStyleBundle with exact structure expected by Remotion Player', () => {
    const coordinator = new SubtitleStyleCoordinator({
      font: 'Bebas Neue',
      fontSize: 70,
      subtitleMode: '3_words',
      subtitlePosition: 'bottom',
      subtitleOffset: 40,
      subtitleTextColor: '#FFFFFF',
      subtitleHighlightColor: '#00FF00',
      landscapeBackground: 'blur'
    });

    const remotionBundle = coordinator.toRemotionProps();

    expect(remotionBundle.position).toBe('bottom');
    expect(remotionBundle.landscapeBackground).toBe('blur');
    expect(remotionBundle.subtitleOffset).toBe(40);
    expect(remotionBundle.subtitleStyle).toEqual({
      fontFamily: 'Bebas Neue',
      fontSize: 70,
      fontWeight: 900,
      color: '#FFFFFF',
      highlightColor: '#00FF00',
      strokeColor: '#000000',
      strokeWidth: 0,
      textTransform: 'uppercase',
      animation: 'pop',
      highlightMode: 'color',
      background: 'none',
      backgroundOpacity: 0.7,
      wordSpacing: 0
    });
  });

  it('assembles BackendRenderStylePayload with snake_case fields matching RenderRequest', () => {
    const coordinator = new SubtitleStyleCoordinator({
      font: 'Inter',
      fontSize: 48,
      videoLayout: 'landscape',
      landscapeBackground: 'blur',
      landscapeBlurRadius: 30,
      landscapeDarkness: 40,
      subtitlePosition: 'top',
      subtitleOffset: 60,
      subtitleSyncOffset: 200,
      subtitleMode: '3_words'
    });

    const payload = coordinator.toRenderPayload();

    expect(payload.font).toBe('Inter');
    expect(payload.font_size).toBe(48);
    expect(payload.video_layout).toBe('landscape');
    expect(payload.landscape_background).toBe('blur');
    expect(payload.landscape_blur_radius).toBe(30);
    expect(payload.landscape_darkness).toBe(40);
    expect(payload.subtitle_position).toBe('top');
    expect(payload.subtitle_offset).toBe(60);
    expect(payload.subtitle_sync_offset).toBe(200);
    expect(payload.subtitle_mode).toBe('3_words');
    expect(payload.subtitles_enabled).toBe(true);
  });

  it('static extractRemotionProps works from ad-hoc partial settings', () => {
    const bundle = SubtitleStyleCoordinator.extractRemotionProps({
      font: 'Roboto',
      fontSize: 42
    });

    expect(bundle.subtitleStyle.fontFamily).toBe('Roboto');
    expect(bundle.subtitleStyle.fontSize).toBe(42);
    expect(bundle.position).toBe('center');
  });

  it('static extractRenderPayload works from ad-hoc partial settings', () => {
    const payload = SubtitleStyleCoordinator.extractRenderPayload({
      font: 'Roboto',
      fontSize: 42,
      videoLayout: 'vertical'
    });

    expect(payload.font).toBe('Roboto');
    expect(payload.font_size).toBe(42);
    expect(payload.video_layout).toBe('vertical');
  });

  it('omits clip-specific cropMap and retired global volume from DEFAULT_SUBTITLE_STYLES and merge output (ADR-0008, ADR-0041)', () => {
    expect(DEFAULT_SUBTITLE_STYLES).not.toHaveProperty('cropMap');
    expect(DEFAULT_SUBTITLE_STYLES).not.toHaveProperty('volume');

    const coordinator = new SubtitleStyleCoordinator({ font: 'Inter' });
    expect(coordinator.getSettings()).not.toHaveProperty('cropMap');
    expect(coordinator.getSettings()).not.toHaveProperty('volume');

    const merged = SubtitleStyleCoordinator.merge(DEFAULT_SUBTITLE_STYLES, {
      font: 'Outfit',
      cropMap: [{ time: 0, x: 500 }],
      volume: 0.4
    } as any);
    expect(merged).not.toHaveProperty('cropMap');
    expect(merged).not.toHaveProperty('volume');
  });

  it('preserves subtitleAnimation "none" across merge, applyPreset, extractRemotionProps, and extractRenderPayload', () => {
    const merged = SubtitleStyleCoordinator.merge(DEFAULT_SUBTITLE_STYLES, {
      subtitleAnimation: 'none'
    });
    expect(merged.subtitleAnimation).toBe('none');

    const remotionBundle = SubtitleStyleCoordinator.extractRemotionProps({
      subtitleAnimation: 'none'
    });
    expect(remotionBundle.subtitleStyle.animation).toBe('none');

    const renderPayload = SubtitleStyleCoordinator.extractRenderPayload({
      subtitleAnimation: 'none'
    });
    expect(renderPayload.subtitle_animation).toBe('none');

    const coordinator = new SubtitleStyleCoordinator();
    const customNonePreset: SubtitlePreset = {
      ...SUBTITLE_PRESETS[0]!,
      animation: 'none'
    };
    const updated = coordinator.applyPreset(customNonePreset);
    expect(updated.subtitleAnimation).toBe('none');
  });

  it('suppresses highlightMode non-destructively when subtitleMode is 1-word pacing across animations including karaoke', () => {
    for (const mode of ['word', '1_word'] as const) {
      for (const highlightMode of [
        'color',
        'scale',
        'box',
        'underline'
      ] as const) {
        expect(resolveEffectiveHighlightMode(mode, highlightMode)).toBe('none');
        for (const animation of ['pop', 'karaoke'] as const) {
          const subtitleMode = mode as SubtitleStyleSettings['subtitleMode'];
          const bundle = SubtitleStyleCoordinator.extractRemotionProps({
            subtitleMode,
            subtitleHighlightMode: highlightMode,
            subtitleAnimation: animation
          });
          expect(bundle.subtitleStyle.highlightMode).toBe('none');

          const payload = SubtitleStyleCoordinator.extractRenderPayload({
            subtitleMode,
            subtitleHighlightMode: highlightMode,
            subtitleAnimation: animation
          });
          expect(payload.subtitle_highlight_mode).toBe('none');
        }
      }
    }

    const coordinator = new SubtitleStyleCoordinator({
      subtitleMode: '3_words',
      subtitleHighlightMode: 'color',
      subtitleAnimation: 'karaoke'
    });
    expect(coordinator.toRemotionProps().subtitleStyle.highlightMode).toBe(
      'color'
    );
    expect(coordinator.toRenderPayload().subtitle_highlight_mode).toBe('color');

    coordinator.update({ subtitleMode: 'word' });
    expect(coordinator.getSettings().subtitleHighlightMode).toBe('color');
    expect(coordinator.toRemotionProps().subtitleStyle.highlightMode).toBe(
      'none'
    );
    expect(coordinator.toRenderPayload().subtitle_highlight_mode).toBe('none');

    coordinator.update({ subtitleMode: '4_words' });
    expect(coordinator.toRemotionProps().subtitleStyle.highlightMode).toBe(
      'color'
    );
    expect(coordinator.toRenderPayload().subtitle_highlight_mode).toBe('color');
  });

  describe('getOuterStrokeShadow calculation & projection', () => {
    it('returns subtle ambient shadow when strokeWidth is 0 or undefined', () => {
      expect(getOuterStrokeShadow(0)).toBe('0 1px 3px rgba(0,0,0,0.8)');
      expect(getOuterStrokeShadow(undefined)).toBe('0 1px 3px rgba(0,0,0,0.8)');
    });

    it('generates multi-directional outer shadow rays when strokeWidth > 0', () => {
      const shadow = SubtitleStyleCoordinator.getOuterStrokeShadow(
        3,
        '#000000'
      );
      expect(shadow).toContain('-1.4px -1.4px 0 #000000');
      expect(shadow).toContain('1.4px 1.4px 0 #000000');
      expect(shadow).toContain('0 0 1.4px #000000');
      expect(shadow).toContain('0 2px 4px rgba(0,0,0,0.95)');
    });

    it('supports custom stroke colors', () => {
      const shadow = getOuterStrokeShadow(2, '#FFFFFF');
      expect(shadow).toContain('0 #FFFFFF');
    });

    it('instance method getOuterStrokeShadow uses coordinator settings', () => {
      const coordinator = new SubtitleStyleCoordinator({
        subtitleStrokeWidth: 4,
        subtitleStrokeColor: '#FF0000'
      });

      const shadow = coordinator.getOuterStrokeShadow();
      expect(shadow).toContain('#FF0000');
      expect(shadow).toContain('-1.8px -1.8px 0 #FF0000');
    });
  });
});
