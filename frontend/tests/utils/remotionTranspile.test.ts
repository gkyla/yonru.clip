import { describe, it, expect } from 'vitest';
import {
  YonruClip,
  CompositorEngine,
  AnimatedSubtitles,
  DEFAULT_SUBTITLE_STYLE
} from '@yonru/remotion';

describe('Shared Remotion TSX Transpilation', () => {
  it('resolves and exports React TSX components from @yonru/remotion', () => {
    expect(YonruClip).toBeDefined();
    expect(typeof YonruClip).toBe('function');

    expect(CompositorEngine).toBeDefined();
    expect(
      typeof CompositorEngine === 'function' ||
        (typeof CompositorEngine === 'object' &&
          CompositorEngine !== null &&
          typeof (CompositorEngine as { type?: unknown }).type === 'function')
    ).toBe(true);

    expect(AnimatedSubtitles).toBeDefined();
    expect(typeof AnimatedSubtitles).toBe('function');
  });

  it('resolves default styling constants from shared remotion package', () => {
    expect(DEFAULT_SUBTITLE_STYLE).toBeDefined();
    expect(DEFAULT_SUBTITLE_STYLE.fontFamily).toBe('Montserrat');
    expect(DEFAULT_SUBTITLE_STYLE.color).toBe('#FFFFFF');
  });
});
