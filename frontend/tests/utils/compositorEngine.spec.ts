import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const EnvState = {
  fps: 30,
  durationInFrames: 900,
  isRendering: false
};

const FrameContext = React.createContext<number>(0);
const delayRenderSpy = vi.fn(() => 1);
const continueRenderSpy = vi.fn();
const capturedOnVideoFrames: Array<
  ((frame: CanvasImageSource) => void) | undefined
> = [];

vi.mock('remotion', () => {
  const ReactLib = React;
  return {
    registerRoot: vi.fn(),
    Composition: () => null,
    staticFile: (p: string) => p,
    delayRender: () => delayRenderSpy(),
    continueRender: () => continueRenderSpy(),
    useCurrentFrame: () => ReactLib.useContext(FrameContext),
    useVideoConfig: () => ({
      fps: EnvState.fps,
      width: 1080,
      height: 1920,
      durationInFrames: EnvState.durationInFrames
    }),
    useRemotionEnvironment: () => ({
      isRendering: EnvState.isRendering,
      isStudio: false,
      isPlayer: !EnvState.isRendering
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
      premountFor = 0,
      name,
      children,
      style
    }: {
      from?: number;
      durationInFrames?: number;
      premountFor?: number;
      name?: string;
      children?: React.ReactNode;
      style?: React.CSSProperties;
    }) => {
      const parentFrame = ReactLib.useContext(FrameContext);
      const isPremounted =
        premountFor > 0 &&
        parentFrame >= from - premountFor &&
        parentFrame < from;
      const relFrame = isPremounted ? 0 : parentFrame - from;
      if (!isPremounted && (relFrame < 0 || relFrame >= durationInFrames)) {
        return null;
      }
      return ReactLib.createElement(
        FrameContext.Provider,
        { value: relFrame },
        ReactLib.createElement(
          'div',
          {
            'data-sequence-name': name ?? '',
            'data-premounted': isPremounted ? 'true' : 'false',
            style: {
              position: 'absolute',
              inset: 0,
              ...style,
              ...(isPremounted ? { opacity: 0, pointerEvents: 'none' } : {})
            }
          },
          children
        )
      );
    },
    Video: ReactLib.forwardRef(
      (
        {
          src,
          volume,
          startFrom,
          endAt,
          style
        }: {
          src?: string;
          volume?: number | ((f: number) => number);
          startFrom?: number;
          endAt?: number;
          style?: React.CSSProperties;
        },
        ref: React.Ref<HTMLVideoElement>
      ) => {
        const relFrame = ReactLib.useContext(FrameContext);
        const resolvedVolume =
          typeof volume === 'function' ? volume(relFrame) : (volume ?? 1);
        return ReactLib.createElement('video', {
          ref,
          src,
          'data-remotion-video': 'true',
          'data-start-from': startFrom ?? 0,
          'data-end-at': endAt ?? '',
          'data-resolved-volume': String(resolvedVolume),
          style
        });
      }
    ),
    OffthreadVideo: ({
      src,
      volume,
      startFrom = 0,
      endAt,
      onVideoFrame,
      style
    }: {
      src?: string;
      volume?: number | ((f: number) => number);
      startFrom?: number;
      endAt?: number;
      onVideoFrame?: (frame: CanvasImageSource) => void;
      style?: React.CSSProperties;
    }) => {
      capturedOnVideoFrames.push(onVideoFrame);
      const relFrame = ReactLib.useContext(FrameContext);
      const resolvedVolume =
        typeof volume === 'function' ? volume(relFrame) : (volume ?? 1);
      return ReactLib.createElement('div', {
        'data-offthread-video': 'true',
        'data-src': src ?? '',
        'data-start-from': String(startFrom ?? 0),
        'data-end-at': endAt !== undefined ? String(endAt) : '',
        'data-resolved-volume': String(resolvedVolume),
        'data-has-on-video-frame': onVideoFrame ? 'true' : 'false',
        style
      });
    }
  };
});

import {
  CompositorEngine,
  createTimelineFramingIndex,
  createTimelineSegmentIndex
} from '@yonru/remotion';

interface FillRectCall {
  fillStyle: string;
  args: [number, number, number, number];
}

interface MockCanvas2DContext {
  save: ReturnType<typeof vi.fn>;
  restore: ReturnType<typeof vi.fn>;
  fillRect: ReturnType<typeof vi.fn>;
  clearRect: ReturnType<typeof vi.fn>;
  drawImage: ReturnType<typeof vi.fn>;
  fillRectCalls: FillRectCall[];
  fillStyle: string;
  filter: string;
  imageSmoothingEnabled: boolean;
}

function createCanvasContextTracker() {
  const contextsByCanvas = new Map<HTMLCanvasElement, MockCanvas2DContext>();
  const getContextSpy = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(function (this: HTMLCanvasElement) {
      let ctx = contextsByCanvas.get(this);
      if (!ctx) {
        const fillRectCalls: FillRectCall[] = [];
        const mockCtx: MockCanvas2DContext = {
          save: vi.fn(),
          restore: vi.fn(),
          fillRectCalls,
          fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
            fillRectCalls.push({
              fillStyle: mockCtx.fillStyle,
              args: [x, y, w, h]
            });
          }),
          clearRect: vi.fn(),
          drawImage: vi.fn(),
          fillStyle: '#000000',
          filter: 'none',
          imageSmoothingEnabled: false
        };
        ctx = mockCtx;
        contextsByCanvas.set(this, ctx);
      }
      return ctx as unknown as CanvasRenderingContext2D;
    });

  return { contextsByCanvas, getContextSpy };
}

function createMockImageElement(
  naturalWidth: number,
  naturalHeight: number,
  boxWidth = 1,
  boxHeight = 1
): HTMLImageElement {
  const img = document.createElement('img');
  Object.defineProperty(img, 'naturalWidth', {
    value: naturalWidth,
    configurable: true
  });
  Object.defineProperty(img, 'naturalHeight', {
    value: naturalHeight,
    configurable: true
  });
  Object.defineProperty(img, 'width', {
    value: boxWidth,
    configurable: true
  });
  Object.defineProperty(img, 'height', {
    value: boxHeight,
    configurable: true
  });
  return img;
}

describe('CompositorEngine Unified Single-Decoder Seam', () => {
  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    EnvState.fps = 30;
    EnvState.durationInFrames = 900;
    EnvState.isRendering = false;
    delayRenderSpy.mockClear();
    continueRenderSpy.mockClear();
    capturedOnVideoFrames.length = 0;
  });

  it('mounts 1x hidden OffthreadVideo with referentially stable onVideoFrame across single/split and paints crisp 2px editor seam with clamping', () => {
    const { contextsByCanvas, getContextSpy } = createCanvasContextTracker();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    EnvState.isRendering = true;

    const cropMap = [
      { time: 0, x: 960, mode: 'single' as const },
      {
        time: 2,
        x: 960,
        mode: 'split' as const,
        top_x: 400,
        bottom_x: 1400
      }
    ];
    const framingIndex = createTimelineFramingIndex({
      cropMap,
      cropX: 960,
      isLandscape: false,
      sourceWidth: 1920,
      sourceHeight: 1080
    });
    const segmentIndex = createTimelineSegmentIndex(
      [{ id: 'seg-1', start: 0, duration: 5, mediaStart: 0 }],
      30
    );

    const renderFrame = (frame: number, activeFraming = framingIndex) => {
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: frame },
            React.createElement(CompositorEngine, {
              videoSrc: 'http://localhost/clip.mp4',
              segmentIndex,
              framingIndex: activeFraming,
              volume: 0.75
            })
          )
        );
      });
    };

    try {
      // Frame 30 (1.0s): single framing
      renderFrame(30);

      const offthreadsAt30 = container.querySelectorAll(
        '[data-offthread-video="true"]'
      );
      expect(offthreadsAt30).toHaveLength(1);
      const hiddenVideo = offthreadsAt30[0] as HTMLElement;
      expect(hiddenVideo.style.width).toBe('1px');
      expect(hiddenVideo.style.height).toBe('1px');
      expect(hiddenVideo.style.opacity).toBe('0.001');
      expect(hiddenVideo.style.zIndex).toBe('-1');
      expect(delayRenderSpy).not.toHaveBeenCalled();

      const mainCanvas = container.querySelector(
        '[data-testid="compositor-canvas"]'
      ) as HTMLCanvasElement;
      expect(mainCanvas).not.toBeNull();
      expect(mainCanvas.width).toBe(1080);
      expect(mainCanvas.height).toBe(1920);
      const mainCtx = contextsByCanvas.get(mainCanvas)!;
      expect(getContextSpy).toHaveBeenCalledTimes(1);

      const cbAt30 = capturedOnVideoFrames.at(-1);
      expect(typeof cbAt30).toBe('function');

      // Simulated 1920x1080 natural image inside 1x1 hidden DOM node must blit single crop using natural dims
      const mockImg = createMockImageElement(1920, 1080, 1, 1);
      act(() => {
        cbAt30!(mockImg);
      });

      expect(mainCtx.drawImage).toHaveBeenCalledTimes(1);
      expect(mainCtx.fillRect).not.toHaveBeenCalled();
      const singleDraw = mainCtx.drawImage.mock.calls[0]!;
      expect(singleDraw[0]).toBe(mockImg);
      expect(singleDraw[5]).toBe(0);
      expect(singleDraw[6]).toBe(0);
      expect(singleDraw[7]).toBe(1080);
      expect(singleDraw[8]).toBe(1920);

      // Frame 60 (2.0s): Stacked Multi-Speaker Reframe - STILL 1x OffthreadVideo and === callback
      renderFrame(60);
      expect(
        container.querySelectorAll('[data-offthread-video="true"]')
      ).toHaveLength(1);
      const cbAt60 = capturedOnVideoFrames.at(-1);
      expect(cbAt60).toBe(cbAt30);
      expect(delayRenderSpy).not.toHaveBeenCalled();

      mainCtx.drawImage.mockClear();
      mainCtx.fillRect.mockClear();
      mainCtx.fillRectCalls.length = 0;

      act(() => {
        cbAt60!(mockImg);
      });

      expect(mainCtx.drawImage).toHaveBeenCalledTimes(2);
      // Top panel [0, 0, 1080, 960], Bottom panel [0, 960, 1080, 960]
      expect(mainCtx.drawImage.mock.calls[0]!.slice(5)).toEqual([
        0, 0, 1080, 960
      ]);
      expect(mainCtx.drawImage.mock.calls[1]!.slice(5)).toEqual([
        0, 960, 1080, 960
      ]);
      // Crisp 2px dark center seam matching editor preview (no shadow)
      expect(mainCtx.fillRectCalls).toEqual([
        { fillStyle: 'rgba(0, 0, 0, 0.85)', args: [0, 959, 1080, 2] }
      ]);
      expect(getContextSpy).toHaveBeenCalledTimes(1);

      // Portrait 720x1600 source must clamp sw/sh and sx/sy strictly within [0, 720] x [0, 1600]
      const portraitFraming = createTimelineFramingIndex({
        cropMap: [
          { time: 0, x: 100, mode: 'single' as const },
          {
            time: 1,
            x: 360,
            mode: 'split' as const,
            top_x: 100,
            bottom_x: 650
          }
        ],
        cropX: 360,
        isLandscape: false,
        sourceWidth: 720,
        sourceHeight: 1600
      });
      const portraitImg = createMockImageElement(720, 1600, 1, 1);

      renderFrame(0, portraitFraming);
      mainCtx.drawImage.mockClear();
      act(() => {
        capturedOnVideoFrames.at(-1)!(portraitImg);
      });
      const [, pSx, pSy, pSw, pSh] = mainCtx.drawImage.mock.calls[0]!;
      expect(pSx).toBeGreaterThanOrEqual(0);
      expect(pSy).toBeGreaterThanOrEqual(0);
      expect(pSx + pSw).toBeLessThanOrEqual(720 + 1e-6);
      expect(pSh).toBeLessThanOrEqual(1600 + 1e-6);
      expect(pSy + pSh).toBeLessThanOrEqual(1600 + 1e-6);

      renderFrame(35, portraitFraming);
      mainCtx.drawImage.mockClear();
      act(() => {
        capturedOnVideoFrames.at(-1)!(portraitImg);
      });
      for (const call of mainCtx.drawImage.mock.calls) {
        const [, sx, sy, sw, sh] = call;
        expect(sx).toBeGreaterThanOrEqual(0);
        expect(sy).toBeGreaterThanOrEqual(0);
        expect(sx + sw).toBeLessThanOrEqual(720 + 1e-6);
        expect(sy + sh).toBeLessThanOrEqual(1600 + 1e-6);
      }
    } finally {
      act(() => root.unmount());
      container.remove();
      getContextSpy.mockRestore();
    }
  });

  it('blits headless landscape blur onto main canvas using a cached 1/8-scale offscreen blur surface without main ctx.filter', () => {
    const { contextsByCanvas, getContextSpy } = createCanvasContextTracker();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    EnvState.isRendering = true;

    const framingIndex = createTimelineFramingIndex({
      isLandscape: true,
      sourceWidth: 1920,
      sourceHeight: 1080
    });
    const segmentIndex = createTimelineSegmentIndex(
      [{ id: 'v1', start: 0, duration: 5, mediaStart: 0 }],
      30
    );

    const renderBlur = (frame: number) => {
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: frame },
            React.createElement(CompositorEngine, {
              videoSrc: 'http://localhost/landscape.mp4',
              segmentIndex,
              framingIndex,
              volume: 1,
              landscapeBackground: 'blur',
              landscapeBlurRadius: 25,
              landscapeDarkness: 40
            })
          )
        );
      });
    };

    try {
      renderBlur(0);
      expect(
        container.querySelectorAll('[data-offthread-video="true"]')
      ).toHaveLength(1);
      const mainCanvas = container.querySelector(
        '[data-testid="compositor-canvas"]'
      ) as HTMLCanvasElement;
      const mainCtx = contextsByCanvas.get(mainCanvas)!;
      const cbFrame0 = capturedOnVideoFrames.at(-1)!;
      const mockImg = createMockImageElement(1920, 1080, 1, 1);

      act(() => {
        cbFrame0(mockImg);
      });

      expect(getContextSpy).toHaveBeenCalledTimes(2);
      expect(contextsByCanvas.size).toBe(2);

      const blurEntry = Array.from(contextsByCanvas.entries()).find(
        ([el]) => el !== mainCanvas
      )!;
      const [blurCanvas, blurCtx] = blurEntry;
      expect(blurCanvas.width).toBe(135);
      expect(blurCanvas.height).toBe(240);
      expect(blurCtx.filter).toBe('blur(3px)');
      expect(mainCtx.filter).toBe('none');
      expect(mainCtx.imageSmoothingEnabled).toBe(true);

      expect(mainCtx.fillRectCalls).toEqual([
        { fillStyle: 'rgba(0, 0, 0, 0.4)', args: [0, 0, 1080, 1920] }
      ]);
      expect(mainCtx.drawImage).toHaveBeenCalledTimes(2);
      expect(mainCtx.drawImage.mock.calls[0]).toEqual([
        blurCanvas,
        0,
        0,
        135,
        240,
        0,
        0,
        1080,
        1920
      ]);
      expect(mainCtx.drawImage.mock.calls[1]).toEqual([
        mockImg,
        0,
        0,
        1920,
        1080,
        0,
        656.25,
        1080,
        607.5
      ]);

      // Advance frames 1..3: callback remains === and reuses cached offscreen context
      for (const f of [1, 2, 3]) {
        renderBlur(f);
        const cbNext = capturedOnVideoFrames.at(-1)!;
        expect(cbNext).toBe(cbFrame0);
        act(() => {
          cbNext(mockImg);
        });
      }
      expect(getContextSpy).toHaveBeenCalledTimes(2);
      expect(blurCtx.drawImage).toHaveBeenCalledTimes(4);
    } finally {
      act(() => root.unmount());
      container.remove();
      getContextSpy.mockRestore();
    }
  });

  it('blits headless landscape black with 1 canvas context and contain-fits ultra-tall sources cleanly', () => {
    const { contextsByCanvas, getContextSpy } = createCanvasContextTracker();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    EnvState.isRendering = true;

    const framingIndex = createTimelineFramingIndex({
      isLandscape: true,
      sourceWidth: 1080,
      sourceHeight: 2520
    });
    const segmentIndex = createTimelineSegmentIndex(
      [{ id: 'v1', start: 0, duration: 5, mediaStart: 0 }],
      30
    );

    try {
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 0 },
            React.createElement(CompositorEngine, {
              videoSrc: 'http://localhost/tall.mp4',
              segmentIndex,
              framingIndex,
              volume: 1,
              landscapeBackground: 'black'
            })
          )
        );
      });

      const mainCanvas = container.querySelector(
        '[data-testid="compositor-canvas"]'
      ) as HTMLCanvasElement;
      const mainCtx = contextsByCanvas.get(mainCanvas)!;
      const tallImg = createMockImageElement(1080, 2520, 1, 1);

      act(() => {
        capturedOnVideoFrames.at(-1)!(tallImg);
      });

      expect(getContextSpy).toHaveBeenCalledTimes(1);
      expect(mainCtx.fillRectCalls).toEqual([
        { fillStyle: '#000000', args: [0, 0, 1080, 1920] }
      ]);
      expect(mainCtx.drawImage).toHaveBeenCalledTimes(1);
      const [, , , , , dx, dy, dw, dh] = mainCtx.drawImage.mock.calls[0]!;
      expect(dx).toBeGreaterThan(0);
      expect(dy).toBeCloseTo(0, 6);
      expect(dx + dw).toBeLessThanOrEqual(1080 + 1e-6);
      expect(dh).toBeCloseTo(1920, 6);
    } finally {
      act(() => root.unmount());
      container.remove();
      getContextSpy.mockRestore();
    }
  });

  it('shifts MainVideoVolume local frames internally per jump-cut segment across preview and headless modes', () => {
    const { getContextSpy } = createCanvasContextTracker();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const framingIndex = createTimelineFramingIndex({
      isLandscape: false,
      sourceWidth: 1920,
      sourceHeight: 1080,
      cropX: 960
    });
    const segmentIndex = createTimelineSegmentIndex(
      [
        { id: 's1', start: 0, duration: 5, mediaStart: 0 },
        { id: 's2', start: 5, duration: 5, mediaStart: 8 }
      ],
      30
    );
    const volumeFn = (mainVideoFrame: number) =>
      mainVideoFrame === 217 ? 0 : 0.8;

    try {
      for (const isRendering of [false, true]) {
        act(() => {
          root.render(null);
        });
        EnvState.isRendering = isRendering;
        const selector = isRendering
          ? '[data-offthread-video="true"]'
          : '[data-remotion-video="true"]';

        // MainVideo frame 217 -> s2 (startFrame=150, localFrame=67) => shifted 217 -> 0
        act(() => {
          root.render(
            React.createElement(
              FrameContext.Provider,
              { value: 217 },
              React.createElement(CompositorEngine, {
                videoSrc: 'http://localhost/clip.mp4',
                segmentIndex,
                framingIndex,
                volume: volumeFn
              })
            )
          );
        });
        const s2Media = container
          .querySelector('[data-sequence-name="VideoSegment-s2"]')
          ?.querySelector(selector) as HTMLElement | null;
        expect(s2Media?.getAttribute('data-resolved-volume')).toBe('0');

        // MainVideo frame 67 -> s1 (startFrame=0, localFrame=67) => 0.8
        act(() => {
          root.render(
            React.createElement(
              FrameContext.Provider,
              { value: 67 },
              React.createElement(CompositorEngine, {
                videoSrc: 'http://localhost/clip.mp4',
                segmentIndex,
                framingIndex,
                volume: volumeFn
              })
            )
          );
        });
        const s1Media = container
          .querySelector('[data-sequence-name="VideoSegment-s1"]')
          ?.querySelector(selector) as HTMLElement | null;
        expect(s1Media?.getAttribute('data-resolved-volume')).toBe('0.8');
      }
    } finally {
      act(() => root.unmount());
      container.remove();
      getContextSpy.mockRestore();
    }
  });

  it('resolves media time internally when timelineVideoItems is empty in headless mode with 1x OffthreadVideo', () => {
    const { contextsByCanvas, getContextSpy } = createCanvasContextTracker();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    EnvState.isRendering = true;

    const framingIndex = createTimelineFramingIndex({
      cropMap: [
        { time: 0, x: 960, mode: 'single' },
        { time: 2, x: 960, mode: 'split', top_x: 400, bottom_x: 1400 }
      ],
      cropX: 960,
      isLandscape: false,
      sourceWidth: 1920,
      sourceHeight: 1080
    });
    const emptySegments = createTimelineSegmentIndex([], 30);

    const renderEmpty = (frame: number) => {
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: frame },
            React.createElement(CompositorEngine, {
              videoSrc: 'http://localhost/clip.mp4',
              segmentIndex: emptySegments,
              framingIndex,
              volume: 1
            })
          )
        );
      });
    };

    try {
      const mockImg = createMockImageElement(1920, 1080, 1, 1);

      renderEmpty(30);
      expect(
        container.querySelectorAll('[data-offthread-video="true"]')
      ).toHaveLength(1);
      const mainCanvas = container.querySelector(
        '[data-testid="compositor-canvas"]'
      ) as HTMLCanvasElement;
      const mainCtx = contextsByCanvas.get(mainCanvas)!;
      act(() => {
        capturedOnVideoFrames.at(-1)!(mockImg);
      });
      expect(mainCtx.drawImage).toHaveBeenCalledTimes(1);

      renderEmpty(60);
      expect(
        container.querySelectorAll('[data-offthread-video="true"]')
      ).toHaveLength(1);
      mainCtx.drawImage.mockClear();
      mainCtx.fillRectCalls.length = 0;
      act(() => {
        capturedOnVideoFrames.at(-1)!(mockImg);
      });
      expect(mainCtx.drawImage).toHaveBeenCalledTimes(2);
      expect(mainCtx.fillRectCalls).toEqual([
        { fillStyle: 'rgba(0, 0, 0, 0.85)', args: [0, 959, 1080, 2] }
      ]);
    } finally {
      act(() => root.unmount());
      container.remove();
      getContextSpy.mockRestore();
    }
  });

  it('preserves React hook order when timelineVideoItems transitions between invalid-empty and valid segments', () => {
    const { getContextSpy } = createCanvasContextTracker();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    EnvState.isRendering = false;

    const framingIndex = createTimelineFramingIndex({
      isLandscape: false,
      sourceWidth: 1920,
      sourceHeight: 1080,
      cropX: 960
    });
    const invalidNonEmptySegments = createTimelineSegmentIndex(
      [{ id: 'zero', start: 0, duration: 0, mediaStart: 0 }],
      30
    );
    const validSegments = createTimelineSegmentIndex(
      [{ id: 'v1', start: 0, duration: 5, mediaStart: 0 }],
      30
    );

    try {
      expect(() => {
        act(() => {
          root.render(
            React.createElement(CompositorEngine, {
              videoSrc: 'http://localhost/clip.mp4',
              segmentIndex: invalidNonEmptySegments,
              framingIndex,
              volume: 1
            })
          );
        });
        expect(container.innerHTML).toBe('');

        act(() => {
          root.render(
            React.createElement(CompositorEngine, {
              videoSrc: 'http://localhost/clip.mp4',
              segmentIndex: validSegments,
              framingIndex,
              volume: 1
            })
          );
        });
        expect(
          container.querySelector('[data-testid="compositor-canvas"]')
        ).not.toBeNull();

        act(() => {
          root.render(
            React.createElement(CompositorEngine, {
              videoSrc: 'http://localhost/clip.mp4',
              segmentIndex: invalidNonEmptySegments,
              framingIndex,
              volume: 1
            })
          );
        });
        expect(container.innerHTML).toBe('');
      }).not.toThrow();
    } finally {
      act(() => root.unmount());
      container.remove();
      getContextSpy.mockRestore();
    }
  });
});
