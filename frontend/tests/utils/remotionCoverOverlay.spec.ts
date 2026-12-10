import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect, vi } from 'vitest';

const FrameContext = React.createContext<number>(0);

vi.mock('../../../shared/remotion/src/fonts', () => ({
  getFont: (name: string) => name || 'Montserrat'
}));

vi.mock('../../../shared/remotion/src/AnimatedSubtitles', () => ({
  AnimatedSubtitles: () => null
}));

vi.mock('remotion', () => {
  const ReactLib = React;
  return {
    registerRoot: vi.fn(),
    Composition: () => null,
    staticFile: (p: string) => p,
    delayRender: () => 1,
    continueRender: vi.fn(),
    spring: () => 1,
    interpolate: (_v: number, _i: number[], out: number[]) =>
      Array.isArray(out) ? (out[0] ?? 0) : 0,
    useCurrentFrame: () => ReactLib.useContext(FrameContext),
    useVideoConfig: () => ({
      fps: 30,
      width: 1080,
      height: 1920,
      durationInFrames: 300
    }),
    useRemotionEnvironment: () => ({
      isRendering: true,
      isStudio: false,
      isPlayer: false
    }),
    AbsoluteFill: ({
      children,
      style
    }: {
      children?: React.ReactNode;
      style?: React.CSSProperties;
    }) =>
      ReactLib.createElement(
        'div',
        {
          'data-abs-fill': 'true',
          style: { position: 'absolute', inset: 0, ...style }
        },
        children
      ),
    Sequence: ({
      from = 0,
      durationInFrames = Infinity,
      children,
      style
    }: {
      from?: number;
      durationInFrames?: number;
      children?: React.ReactNode;
      style?: React.CSSProperties;
    }) => {
      const parentFrame = ReactLib.useContext(FrameContext);
      const relFrame = parentFrame - from;
      if (relFrame < 0 || relFrame >= durationInFrames) {
        return null;
      }
      return ReactLib.createElement(
        FrameContext.Provider,
        { value: relFrame },
        ReactLib.createElement(
          'div',
          { style: { position: 'absolute', inset: 0, ...style } },
          children
        )
      );
    },
    Video: () => null,
    OffthreadVideo: () => null,
    Audio: () => null,
    Img: () => null
  };
});

import { YonruClip } from '../../../shared/remotion/src/Composition';
import type {
  ThumbnailTextOverlay,
  YonruClipProps
} from '../../../shared/remotion/src/types';
import { SubtitleStyleCoordinator } from '../../app/utils/subtitleStyleCoordinator';

function renderCoverMarkup(overlays: ThumbnailTextOverlay[]): string {
  const props: YonruClipProps = {
    videoPath: 'http://localhost:8000/video.mp4',
    words: [],
    wordTimings: [],
    cropX: 960,
    sourceWidth: 1920,
    sourceHeight: 1080,
    position: 'bottom',
    videoLayout: 'vertical',
    subtitleOffset: 100,
    autoAdaptiveSubtitles: true,
    hideSubtitles: false,
    volume: 1,
    coverEnabled: true,
    coverDuration: 2,
    coverImagePath: 'cover.jpg',
    coverTextOverlays: overlays,
    timelineVideoItems: [{ id: 'v1', start: 0, duration: 10, mediaStart: 0 }],
    subtitleStyle: SubtitleStyleCoordinator.extractRenderPayload(
      {}
    ) as unknown as YonruClipProps['subtitleStyle']
  };

  return renderToStaticMarkup(
    React.createElement(
      FrameContext.Provider,
      { value: 0 },
      React.createElement(YonruClip, props)
    )
  );
}

describe('Remotion Cover Slide Text Overlay Parity', () => {
  it('applies legacy-safe default shadow and text defaults when styling fields are omitted', () => {
    const markup = renderCoverMarkup([
      {
        id: 'cov-legacy',
        text: 'Legacy Cover',
        x: 540,
        y: 960,
        fontSize: 100,
        fontFamily: 'Montserrat',
        fontWeight: 900,
        color: '#FFFFFF',
        strokeColor: '#000000',
        strokeWidth: 5,
        textTransform: 'uppercase',
        rotation: 0
      }
    ]);

    expect(markup).toContain('LEGACY COVER');
    expect(markup).toContain('text-shadow:3px 5px 15px rgba(0, 0, 0, 0.6)');
    expect(markup).toContain('text-align:center');
    expect(markup).toContain('line-height:1.1');
    expect(markup).toContain('letter-spacing:0px');
    expect(markup).toContain('opacity:1');
  });

  it('omits text-shadow when shadowBlur is 0 and isolates text fill opacity from background box', () => {
    const markup = renderCoverMarkup([
      {
        id: 'cov-off',
        text: 'Clean Flat',
        x: 120,
        y: 340,
        fontSize: 90,
        fontFamily: 'Outfit',
        fontWeight: 700,
        color: '#FFFFFF',
        opacity: 0.4,
        lineHeight: 1.5,
        letterSpacing: 6,
        align: 'right',
        strokeColor: '#000000',
        strokeWidth: 0,
        showStroke: true,
        shadowBlur: 0,
        textTransform: 'none',
        rotation: 0,
        showBackground: true,
        backgroundColor: '#000',
        backgroundOpacity: 0.7,
        backgroundPadding: 24
      }
    ]);

    expect(markup).toContain('background-color:rgba(0, 0, 0, 0.7)');
    expect(markup).toContain('opacity:0.4');
    expect(markup).toContain('text-align:right');
    expect(markup).toContain('line-height:1.5');
    expect(markup).toContain('letter-spacing:6px');
    expect(markup).toContain('text-shadow:none');
    expect(markup).not.toMatch(/-webkit-text-stroke:/i);
    expect(markup).not.toMatch(/paint-order:/i);
  });

  it('renders custom hex shadow color, opacity, blur, and offsets cleanly', () => {
    const markup = renderCoverMarkup([
      {
        id: 'cov-custom-shadow',
        text: 'Glow Cover',
        x: 200,
        y: 400,
        fontSize: 100,
        fontFamily: 'Montserrat',
        fontWeight: 900,
        color: '#ffd700',
        strokeColor: '#000000',
        strokeWidth: 4,
        showStroke: true,
        shadowBlur: 20,
        shadowColor: '#ff0000',
        shadowOpacity: 0.8,
        shadowOffsetX: -4,
        shadowOffsetY: 8,
        textTransform: 'none',
        rotation: 0
      }
    ]);

    expect(markup).toContain('text-shadow:-4px 8px 20px rgba(255, 0, 0, 0.8)');
    expect(markup).toContain('paint-order:stroke fill');
    expect(markup).toContain('-webkit-text-stroke:8px #000000');
  });
});
