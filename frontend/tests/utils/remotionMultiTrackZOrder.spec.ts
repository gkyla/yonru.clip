import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const FrameContext = React.createContext<number>(30);
const sequenceRenderCounts = new Map<string, number>();

vi.mock('../../../shared/remotion/src/fonts', () => ({
  getFont: (name: string) => name || 'Outfit'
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
          'data-z-index': String(style?.zIndex ?? ''),
          style: { position: 'absolute', inset: 0, ...style }
        },
        children
      ),
    Sequence: ({
      from = 0,
      durationInFrames = Infinity,
      name,
      children,
      style
    }: {
      from?: number;
      durationInFrames?: number;
      name?: string;
      children?: React.ReactNode;
      style?: React.CSSProperties;
    }) => {
      if (name) {
        sequenceRenderCounts.set(
          name,
          (sequenceRenderCounts.get(name) ?? 0) + 1
        );
      }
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
          {
            'data-sequence-name': name ?? '',
            style: { position: 'absolute', inset: 0, ...style }
          },
          children
        )
      );
    },
    Video: () => null,
    OffthreadVideo: () => null,
    Audio: ({ src, volume }: { src?: string; volume?: number }) =>
      ReactLib.createElement('audio', {
        'data-remotion-audio': 'true',
        src,
        'data-volume': String(volume ?? 1)
      }),
    Img: ({ src, style }: { src?: string; style?: React.CSSProperties }) =>
      ReactLib.createElement('img', {
        'data-remotion-img': 'true',
        src,
        style
      })
  };
});

import { YonruClip } from '../../../shared/remotion/src/Composition';
import type { YonruClipProps } from '../../../shared/remotion/src/types';
import { SubtitleStyleCoordinator } from '../../app/utils/subtitleStyleCoordinator';

describe('Remotion Multi-Track Z-Order & Audio Mixing', () => {
  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
  });

  it('assigns strictly increasing zIndex bottom-to-top for overlapping text tracks and mounts multi-track audio concurrently', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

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
      coverEnabled: false,
      coverDuration: 0,
      timelineVideoItems: [{ id: 'v1', start: 0, duration: 10, mediaStart: 0 }],
      timelineTextItems: [
        {
          id: 't-bottom',
          content: 'Bottom Track Text',
          start: 0,
          duration: 5,
          x: 100,
          y: 200
        },
        {
          id: 't-top',
          content: 'Top Track Text',
          start: 0,
          duration: 5,
          x: 100,
          y: 200
        }
      ],
      timelineAudioItems: [
        {
          id: 'a1',
          name: 'bgm.mp3',
          src: 'http://localhost:8000/bgm.mp3',
          start: 0,
          duration: 8,
          volume: 0.4
        },
        {
          id: 'a2',
          name: 'sfx.mp3',
          src: 'http://localhost:8000/sfx.mp3',
          start: 0.5,
          duration: 3,
          volume: 0.9
        }
      ],
      subtitleStyle: SubtitleStyleCoordinator.extractRenderPayload(
        {}
      ) as unknown as YonruClipProps['subtitleStyle']
    };

    await act(async () => {
      root.render(
        React.createElement(
          FrameContext.Provider,
          { value: 30 },
          React.createElement(YonruClip, props)
        )
      );
    });

    const leafFills = Array.from(
      container.querySelectorAll<HTMLElement>('[data-abs-fill="true"]')
    ).filter(el => !el.querySelector('[data-abs-fill="true"]'));
    const bottomFill = leafFills.find(el =>
      el.textContent?.includes('Bottom Track Text')
    );
    const topFill = leafFills.find(el =>
      el.textContent?.includes('Top Track Text')
    );

    expect(bottomFill).toBeDefined();
    expect(topFill).toBeDefined();

    const bottomZ = Number(bottomFill!.getAttribute('data-z-index'));
    const topZ = Number(topFill!.getAttribute('data-z-index'));
    expect(bottomZ).toBeGreaterThan(20);
    expect(topZ).toBeGreaterThan(bottomZ);

    const audios = Array.from(
      container.querySelectorAll('audio[data-remotion-audio="true"]')
    );
    expect(audios.map(a => a.getAttribute('src'))).toEqual([
      'http://localhost:8000/bgm.mp3',
      'http://localhost:8000/sfx.mp3'
    ]);

    await act(async () => root.unmount());
    container.remove();
  });

  it('renders TimelineImageLayers strictly beneath Subtitles and Text Layers with non-destructive crop and excludes them during Cover Slide', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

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
      timelineVideoItems: [{ id: 'v1', start: 0, duration: 10, mediaStart: 0 }],
      timelineImageItems: [
        {
          id: 'img-bottom',
          src: 'http://localhost:8000/assets/image_library/bottom.png',
          start: 0,
          duration: 5,
          x: 120,
          y: 240,
          width: 400,
          height: 200,
          opacity: 0.75,
          crop: { x: 0.25, y: 0.5, width: 0.5, height: 0.5 }
        },
        {
          id: 'img-top',
          src: 'http://localhost:8000/assets/image_library/top.png',
          start: 0,
          duration: 5,
          x: 200,
          y: 300,
          width: 300,
          height: 300,
          opacity: 1
        }
      ],
      timelineTextItems: [
        {
          id: 't1',
          content: 'Above Image',
          start: 0,
          duration: 5,
          x: 100,
          y: 200
        }
      ],
      subtitleStyle: SubtitleStyleCoordinator.extractRenderPayload(
        {}
      ) as unknown as YonruClipProps['subtitleStyle']
    };

    // During Cover Slide (frame 30 = 1.0s < 2.0s coverDuration), timeline images must NOT mount inside MainVideo
    await act(async () => {
      root.render(
        React.createElement(
          FrameContext.Provider,
          { value: 30 },
          React.createElement(YonruClip, props)
        )
      );
    });
    const imgsDuringCover = Array.from(
      container.querySelectorAll('img[data-remotion-img="true"]')
    );
    expect(
      imgsDuringCover.filter(img =>
        (img.getAttribute('src') || '').includes('image_library')
      )
    ).toHaveLength(0);

    // Inside MainVideo (frame 75 = 2.5s = 0.5s after cover), timeline images render inside band zIndex 18 < Subtitles (20) < Text (21+)
    await act(async () => {
      root.render(
        React.createElement(
          FrameContext.Provider,
          { value: 75 },
          React.createElement(YonruClip, props)
        )
      );
    });

    const imageBandFill = Array.from(
      container.querySelectorAll<HTMLElement>('[data-abs-fill="true"]')
    ).find(el => el.getAttribute('data-z-index') === '18');
    expect(imageBandFill).toBeDefined();

    const imgs = Array.from(
      imageBandFill!.querySelectorAll<HTMLImageElement>(
        'img[data-remotion-img="true"]'
      )
    );
    expect(imgs.map(i => i.getAttribute('src'))).toEqual([
      'http://localhost:8000/assets/image_library/bottom.png',
      'http://localhost:8000/assets/image_library/top.png'
    ]);

    // Check bottom-to-top internal zIndex inside band and non-destructive crop CSS
    const bottomImg = imgs[0]!;
    expect(bottomImg.style.left).toBe('-50%');
    expect(bottomImg.style.top).toBe('-100%');
    expect(bottomImg.style.width).toBe('200%');
    expect(bottomImg.style.height).toBe('200%');

    const bottomViewport = bottomImg.parentElement!;
    expect(bottomViewport.style.overflow).toBe('hidden');
    expect(bottomViewport.style.left).toBe('0px');
    expect(bottomViewport.style.top).toBe('0px');
    expect(bottomViewport.style.transform).toBe('translate3d(120px, 240px, 0)');
    expect(bottomViewport.style.transformOrigin).toBe('center center');
    expect(bottomViewport.style.width).toBe('400px');
    expect(bottomViewport.style.height).toBe('200px');
    expect(bottomViewport.style.opacity).toBe('0.75');

    const subtitleFill = Array.from(
      container.querySelectorAll<HTMLElement>('[data-abs-fill="true"]')
    ).find(el => el.getAttribute('data-z-index') === '20');
    const leafFills = Array.from(
      container.querySelectorAll<HTMLElement>('[data-abs-fill="true"]')
    ).filter(el => !el.querySelector('[data-abs-fill="true"]'));
    const textFill = leafFills.find(el =>
      el.textContent?.includes('Above Image')
    );

    const imgFills = Array.from(
      imageBandFill!.querySelectorAll<HTMLElement>('[data-abs-fill="true"]')
    );
    expect(imgFills).toHaveLength(2);
    expect(Number(imgFills[0]!.getAttribute('data-z-index'))).toBeLessThan(
      Number(imgFills[1]!.getAttribute('data-z-index'))
    );

    expect(subtitleFill).toBeDefined();
    expect(textFill).toBeDefined();
    expect(Number(imageBandFill!.getAttribute('data-z-index'))).toBeLessThan(
      Number(subtitleFill!.getAttribute('data-z-index'))
    );
    expect(Number(subtitleFill!.getAttribute('data-z-index'))).toBeLessThan(
      Number(textFill!.getAttribute('data-z-index'))
    );

    await act(async () => root.unmount());
    container.remove();
  });

  it('skips re-rendering unchanged sibling image slots via React.memo and combines GPU translate3d with rotation', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const staticBottom = {
      id: 'img-bottom',
      src: 'http://localhost:8000/assets/image_library/bottom.png',
      start: 0,
      duration: 5,
      x: 120,
      y: 240,
      width: 400,
      height: 200,
      opacity: 1
    };
    const movingTop = {
      id: 'img-top',
      src: 'http://localhost:8000/assets/image_library/top.png',
      start: 0,
      duration: 5,
      x: 200,
      y: 300,
      width: 300,
      height: 300,
      rotation: 0,
      opacity: 1
    };

    const baseProps: YonruClipProps = {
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
      coverEnabled: false,
      coverDuration: 0,
      timelineVideoItems: [{ id: 'v1', start: 0, duration: 10, mediaStart: 0 }],
      timelineImageItems: [staticBottom, movingTop],
      subtitleStyle: SubtitleStyleCoordinator.extractRenderPayload(
        {}
      ) as unknown as YonruClipProps['subtitleStyle']
    };

    sequenceRenderCounts.clear();
    await act(async () => {
      root.render(
        React.createElement(
          FrameContext.Provider,
          { value: 30 },
          React.createElement(YonruClip, baseProps)
        )
      );
    });

    expect(sequenceRenderCounts.get('ImageLayer-img-bottom')).toBe(1);
    expect(sequenceRenderCounts.get('ImageLayer-img-top')).toBe(1);

    const imgsBefore = Array.from(
      container.querySelectorAll<HTMLImageElement>(
        'img[data-remotion-img="true"]'
      )
    );
    const bottomViewportBefore = imgsBefore[0]!.parentElement!;

    // Move and rotate only img-top while reusing the exact staticBottom === ref
    sequenceRenderCounts.clear();
    await act(async () => {
      root.render(
        React.createElement(
          FrameContext.Provider,
          { value: 30 },
          React.createElement(YonruClip, {
            ...baseProps,
            timelineImageItems: [
              staticBottom,
              { ...movingTop, x: 450, y: 600, rotation: 45 }
            ]
          })
        )
      );
    });

    expect(sequenceRenderCounts.get('ImageLayer-img-bottom') ?? 0).toBe(0);
    expect(sequenceRenderCounts.get('ImageLayer-img-top')).toBe(1);

    const imgsAfter = Array.from(
      container.querySelectorAll<HTMLImageElement>(
        'img[data-remotion-img="true"]'
      )
    );
    expect(imgsAfter[0]!.parentElement).toBe(bottomViewportBefore);
    const topViewportAfter = imgsAfter[1]!.parentElement!;
    expect(topViewportAfter.style.left).toBe('0px');
    expect(topViewportAfter.style.top).toBe('0px');
    expect(topViewportAfter.style.transform).toBe(
      'translate3d(450px, 600px, 0) rotate(45deg)'
    );
    expect(topViewportAfter.style.transformOrigin).toBe('center center');

    await act(async () => root.unmount());
    container.remove();
  });
});
