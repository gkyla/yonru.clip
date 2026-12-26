import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const EnvState = {
  fps: 30,
  durationInFrames: 900,
  isRendering: false
};

const FrameContext = React.createContext<number>(0);
const capturedOnVideoFrames: Array<
  ((frame: CanvasImageSource) => void) | undefined
> = [];

vi.mock('remotion', () => {
  const ReactLib = React;
  return {
    registerRoot: vi.fn(),
    Composition: () => null,
    staticFile: (p: string) => p,
    delayRender: vi.fn(() => 1),
    continueRender: vi.fn(),
    spring: () => 1,
    interpolate: (v: number, _inRange: number[], outRange: number[]) =>
      outRange[0] ?? v,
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
      style,
      ...rest
    }: {
      children?: React.ReactNode;
      style?: React.CSSProperties;
      [key: string]: unknown;
    }) =>
      ReactLib.createElement(
        'div',
        {
          'data-abs-fill': 'true',
          style: { position: 'absolute', inset: 0, ...style },
          ...rest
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
    Video: ReactLib.forwardRef(
      (
        { src, style }: { src?: string; style?: React.CSSProperties },
        ref: React.Ref<HTMLVideoElement>
      ) =>
        ReactLib.createElement('video', {
          ref,
          src,
          'data-remotion-video': 'true',
          style
        })
    ),
    OffthreadVideo: ({
      src,
      onVideoFrame,
      style
    }: {
      src?: string;
      onVideoFrame?: (frame: CanvasImageSource) => void;
      style?: React.CSSProperties;
    }) => {
      capturedOnVideoFrames.push(onVideoFrame);
      return ReactLib.createElement('div', {
        'data-offthread-video': 'true',
        'data-src': src ?? '',
        style
      });
    },
    Img: ({ src, style }: { src?: string; style?: React.CSSProperties }) =>
      ReactLib.createElement('img', { src, style }),
    Audio: () => null
  };
});

import {
  CompositorEngine,
  YonruClip,
  createTimelineFramingIndex,
  createTimelineSegmentIndex,
  blitVideoFrameToCanvas,
  computeGamingSplitGeometry,
  clampGamingSplitRatio,
  clampGameplayPanX,
  normalizeFacecamBox
} from '@yonru/remotion';

interface FillRectCall {
  fillStyle: string;
  args: [number, number, number, number];
}

interface MockCanvas2DContext {
  save: ReturnType<typeof vi.fn>;
  restore: ReturnType<typeof vi.fn>;
  beginPath: ReturnType<typeof vi.fn>;
  rect: ReturnType<typeof vi.fn>;
  clip: ReturnType<typeof vi.fn>;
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
          beginPath: vi.fn(),
          rect: vi.fn(),
          clip: vi.fn(),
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

function createMockVideoElement(
  width: number,
  height: number
): HTMLVideoElement {
  const video = document.createElement('video');
  Object.defineProperty(video, 'videoWidth', {
    value: width,
    configurable: true
  });
  Object.defineProperty(video, 'videoHeight', {
    value: height,
    configurable: true
  });
  Object.defineProperty(video, 'readyState', { value: 4, configurable: true });
  Object.defineProperty(video, 'currentTime', {
    value: 0.5,
    configurable: true
  });
  Object.defineProperty(video, 'paused', { value: true, configurable: true });
  Object.defineProperty(video, 'seeking', { value: false, configurable: true });
  return video;
}

function createMockImageElement(
  width: number,
  height: number
): HTMLImageElement {
  const img = document.createElement('img');
  Object.defineProperty(img, 'naturalWidth', {
    value: width,
    configurable: true
  });
  Object.defineProperty(img, 'naturalHeight', {
    value: height,
    configurable: true
  });
  Object.defineProperty(img, 'width', { value: 1, configurable: true });
  Object.defineProperty(img, 'height', { value: 1, configurable: true });
  return img;
}

describe('Gaming Split compositor and seam-anchored subtitles', () => {
  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    EnvState.fps = 30;
    EnvState.durationInFrames = 900;
    EnvState.isRendering = false;
    capturedOnVideoFrames.length = 0;
  });

  it('clamps split ratio, gameplay pan, and facecam box coordinates', () => {
    expect(clampGamingSplitRatio(0.1)).toBe(0.3);
    expect(clampGamingSplitRatio(0.9)).toBe(0.5);
    expect(clampGamingSplitRatio(undefined)).toBe(0.35);
    expect(clampGameplayPanX(-10)).toBe(0);
    expect(clampGameplayPanX(120)).toBe(100);
    expect(clampGameplayPanX(undefined)).toBe(50);

    expect(normalizeFacecamBox({ x: 0.02, y: 0.04, w: 0.25, h: 0.25 })).toEqual(
      { x: 0.02, y: 0.04, w: 0.25, h: 0.25 }
    );
    expect(normalizeFacecamBox({ x: 0.9, y: 0.9, w: 0.3, h: 0.3 })).toBeNull();
    expect(normalizeFacecamBox({ x: 0, y: 0, w: 0, h: 0.2 })).toBeNull();
  });

  it('crops upper facecam strictly inside facecamBox without stretching and pans lower fill gameplay', () => {
    const { contextsByCanvas, getContextSpy } = createCanvasContextTracker();
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1080;
      canvas.height = 1920;
      const ctx = canvas.getContext('2d')!;
      const mockCtx = contextsByCanvas.get(canvas)!;

      const framingIndex = createTimelineFramingIndex({
        videoLayout: 'gaming_split',
        gamingSplitRatio: 0.35,
        gameplayMode: 'fill',
        gameplayPanX: 0,
        facecamBox: { x: 0.1, y: 0.05, w: 0.25, h: 0.25 },
        sourceWidth: 1920,
        sourceHeight: 1080
      });

      const source = createMockImageElement(1920, 1080);
      const geom = computeGamingSplitGeometry(
        1920,
        1080,
        framingIndex.viewport
      );

      // topPaneH = round(1920 * 0.35) = 672, bottomPaneH = 1248
      expect(geom.topPaneH).toBe(672);
      expect(geom.bottomPaneY).toBe(672);
      expect(geom.bottomPaneH).toBe(1248);

      // Facecam crop stays strictly inside normalized pixel box [192..672] x [54..324]
      expect(geom.facecamSourceRect.sx).toBeGreaterThanOrEqual(192);
      expect(geom.facecamSourceRect.sy).toBeGreaterThanOrEqual(54);
      expect(
        geom.facecamSourceRect.sx + geom.facecamSourceRect.sw
      ).toBeLessThanOrEqual(672 + 1e-6);
      expect(
        geom.facecamSourceRect.sy + geom.facecamSourceRect.sh
      ).toBeLessThanOrEqual(324 + 1e-6);

      // Aspect ratio of cropped region matches upper pane aspect (1080 / 672)
      expect(geom.facecamSourceRect.sw / geom.facecamSourceRect.sh).toBeCloseTo(
        1080 / 672,
        4
      );

      const didBlit = blitVideoFrameToCanvas({
        ctx,
        source,
        viewport: framingIndex.viewport,
        framing: framingIndex.computeFraming(0)
      });
      expect(didBlit).toBe(true);
      expect(mockCtx.drawImage).toHaveBeenCalledTimes(2);
      // Upper facecam pane
      expect(mockCtx.drawImage.mock.calls[0]!.slice(5)).toEqual([
        0, 0, 1080, 672
      ]);
      // Lower gameplay fill pane pinned left (panX=0)
      expect(mockCtx.drawImage.mock.calls[1]![1]).toBe(0);
      expect(mockCtx.drawImage.mock.calls[1]!.slice(5)).toEqual([
        0, 672, 1080, 1248
      ]);
      // Crisp 2px seam bar centered at splitRatio
      expect(mockCtx.fillRectCalls).toContainEqual({
        fillStyle: 'rgba(0, 0, 0, 0.85)',
        args: [0, 671, 1080, 2]
      });

      // Panning to 100 shifts gameplay crop all the way to the right edge
      const rightFraming = createTimelineFramingIndex({
        videoLayout: 'gaming_split',
        gamingSplitRatio: 0.35,
        gameplayMode: 'fill',
        gameplayPanX: 100,
        facecamBox: { x: 0.1, y: 0.05, w: 0.25, h: 0.25 },
        sourceWidth: 1920,
        sourceHeight: 1080
      });
      mockCtx.drawImage.mockClear();
      blitVideoFrameToCanvas({
        ctx,
        source,
        viewport: rightFraming.viewport,
        framing: rightFraming.computeFraming(0)
      });
      const [, gSx, , gSw] = mockCtx.drawImage.mock.calls[1]!;
      expect(gSx + gSw).toBeCloseTo(1920, 4);
      expect(gSx).toBeGreaterThan(0);
    } finally {
      getContextSpy.mockRestore();
    }
  });

  it('renders fit gameplay lower pane with black or 1/8-scale blurred background treatment', () => {
    const { contextsByCanvas, getContextSpy } = createCanvasContextTracker();
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1080;
      canvas.height = 1920;
      const ctx = canvas.getContext('2d')!;
      const mockCtx = contextsByCanvas.get(canvas)!;

      const framingIndex = createTimelineFramingIndex({
        videoLayout: 'gaming_split',
        gamingSplitRatio: 0.4,
        gameplayMode: 'fit',
        facecamBox: { x: 0.02, y: 0.02, w: 0.25, h: 0.25 },
        sourceWidth: 1920,
        sourceHeight: 1080
      });
      const source = createMockImageElement(1920, 1080);

      // Black background treatment
      blitVideoFrameToCanvas({
        ctx,
        source,
        viewport: framingIndex.viewport,
        framing: framingIndex.computeFraming(0),
        landscapeBackground: 'black'
      });

      const topPaneH = Math.round(1920 * 0.4); // 768
      const bottomPaneH = 1920 - topPaneH; // 1152
      expect(mockCtx.fillRectCalls).toContainEqual({
        fillStyle: '#000000',
        args: [0, topPaneH, 1080, bottomPaneH]
      });
      // Contain-fit 16:9 inside 1080x1152 -> 1080x607.5 centered at y = 768 + (1152 - 607.5)/2 = 1040.25
      expect(mockCtx.drawImage.mock.calls[1]).toEqual([
        source,
        0,
        0,
        1920,
        1080,
        0,
        topPaneH + (bottomPaneH - 607.5) / 2,
        1080,
        607.5
      ]);

      // Blur background treatment uses 1/8-scale offscreen surface + darkness overlay
      mockCtx.drawImage.mockClear();
      mockCtx.fillRectCalls.length = 0;
      const blurSurface: {
        canvas: HTMLCanvasElement | null;
        ctx: CanvasRenderingContext2D | null;
      } = { canvas: null, ctx: null };
      blitVideoFrameToCanvas({
        ctx,
        source,
        viewport: framingIndex.viewport,
        framing: framingIndex.computeFraming(0),
        landscapeBackground: 'blur',
        landscapeBlurRadius: 24,
        landscapeDarkness: 50,
        blurSurface
      });

      expect(blurSurface.canvas).not.toBeNull();
      expect(blurSurface.canvas!.width).toBe(Math.round(1080 / 8));
      expect(blurSurface.canvas!.height).toBe(Math.round(bottomPaneH / 8));
      expect(mockCtx.fillRectCalls).toContainEqual({
        fillStyle: 'rgba(0, 0, 0, 0.5)',
        args: [0, topPaneH, 1080, bottomPaneH]
      });
    } finally {
      getContextSpy.mockRestore();
    }
  });

  it('keeps preview and headless export blit coordinates identical with 1 decoder and stable callback', () => {
    const { contextsByCanvas, getContextSpy } = createCanvasContextTracker();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const framingIndex = createTimelineFramingIndex({
      videoLayout: 'gaming_split',
      gamingSplitRatio: 0.35,
      gameplayMode: 'fill',
      gameplayPanX: 25,
      facecamBox: { x: 0.72, y: 0.04, w: 0.24, h: 0.24 },
      sourceWidth: 1920,
      sourceHeight: 1080
    });
    const segmentIndex = createTimelineSegmentIndex(
      [{ id: 'seg-1', start: 0, duration: 5, mediaStart: 0 }],
      30
    );

    try {
      // Headless export
      EnvState.isRendering = true;
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 0 },
            React.createElement(CompositorEngine, {
              videoSrc: 'http://localhost/game.mp4',
              segmentIndex,
              framingIndex,
              volume: 1
            })
          )
        );
      });

      expect(
        container.querySelectorAll('[data-offthread-video="true"]')
      ).toHaveLength(1);
      const headlessCanvas = container.querySelector(
        '[data-testid="compositor-canvas"]'
      ) as HTMLCanvasElement;
      const headlessCtx = contextsByCanvas.get(headlessCanvas)!;
      const cb0 = capturedOnVideoFrames.at(-1)!;
      act(() => cb0(createMockImageElement(1920, 1080)));
      const headlessDraws = headlessCtx.drawImage.mock.calls.map(c =>
        c.slice(1)
      );

      // Re-render next frame: callback must stay referentially identical
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 1 },
            React.createElement(CompositorEngine, {
              videoSrc: 'http://localhost/game.mp4',
              segmentIndex,
              framingIndex,
              volume: 1
            })
          )
        );
      });
      expect(capturedOnVideoFrames.at(-1)).toBe(cb0);

      // Direct blit with a video element (preview source) produces identical coordinates
      const previewCanvas = document.createElement('canvas');
      previewCanvas.width = 1080;
      previewCanvas.height = 1920;
      const previewCtx = previewCanvas.getContext('2d')!;
      const previewMockCtx = contextsByCanvas.get(previewCanvas)!;
      blitVideoFrameToCanvas({
        ctx: previewCtx,
        source: createMockVideoElement(1920, 1080),
        viewport: framingIndex.viewport,
        framing: framingIndex.computeFraming(0)
      });
      const previewDraws = previewMockCtx.drawImage.mock.calls.map(c =>
        c.slice(1)
      );
      expect(previewDraws).toEqual(headlessDraws);
    } finally {
      act(() => root.unmount());
      container.remove();
      getContextSpy.mockRestore();
    }
  });

  it('returns the right subtitle seam ratio and anchors subtitles over the gaming split seam unless disabled', () => {
    const gamingIndex = createTimelineFramingIndex({
      videoLayout: 'gaming_split',
      gamingSplitRatio: 0.35,
      sourceWidth: 1920,
      sourceHeight: 1080
    });
    expect(gamingIndex.getSubtitleSeamRatio(0)).toBe(0.35);

    const verticalSplitIndex = createTimelineFramingIndex({
      videoLayout: 'vertical',
      cropMap: [{ time: 0, x: 960, mode: 'split', top_x: 400, bottom_x: 1400 }],
      sourceWidth: 1920,
      sourceHeight: 1080
    });
    expect(verticalSplitIndex.getSubtitleSeamRatio(0)).toBe(0.5);

    const landscapeIndex = createTimelineFramingIndex({
      videoLayout: 'landscape',
      sourceWidth: 1920,
      sourceHeight: 1080
    });
    expect(landscapeIndex.getSubtitleSeamRatio(0)).toBeNull();

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 15 },
            React.createElement(YonruClip, {
              videoPath: '',
              words: [{ start: 0, end: 2, word: 'NICE SHOT' }],
              cropX: 960,
              position: 'bottom',
              subtitleOffset: 80,
              videoLayout: 'gaming_split',
              gamingSplitRatio: 0.38,
              autoAdaptiveSubtitles: true
            })
          )
        );
      });

      const seamNode = container.querySelector(
        '[data-testid="seam-anchored-subtitles"]'
      ) as HTMLElement | null;
      expect(seamNode).not.toBeNull();
      expect(seamNode!.style.top).toBe('38%');
      expect(seamNode!.style.transform).toBe('translateY(-50%)');

      // When autoAdaptiveSubtitles is false, honor manual bottom position + offset
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 15 },
            React.createElement(YonruClip, {
              videoPath: '',
              words: [{ start: 0, end: 2, word: 'NICE SHOT' }],
              cropX: 960,
              position: 'bottom',
              subtitleOffset: 80,
              videoLayout: 'gaming_split',
              gamingSplitRatio: 0.38,
              autoAdaptiveSubtitles: false
            })
          )
        );
      });

      expect(
        container.querySelector('[data-testid="seam-anchored-subtitles"]')
      ).toBeNull();
      const absFills = Array.from(
        container.querySelectorAll('[data-abs-fill="true"]')
      ) as HTMLElement[];
      const subtitleFill = absFills.find(el => el.style.zIndex === '20');
      expect(subtitleFill).toBeDefined();
      expect(subtitleFill!.style.justifyContent).toBe('flex-end');
      expect(subtitleFill!.style.paddingBottom).toBe('80px');
    } finally {
      act(() => root.unmount());
      container.remove();
    }
  });

  it('center cover-crops non-16:9 corner facecam boxes strictly inside bounds across split ratios and 21:9 sources', () => {
    const cases = [
      {
        label: '1:1 small top-left corner on 16:9',
        sourceWidth: 1920,
        sourceHeight: 1080,
        facecamBox: { x: 0, y: 0.01, w: 0.09, h: 0.16 }
      },
      {
        label: '4:3 top-right corner on 16:9',
        sourceWidth: 1920,
        sourceHeight: 1080,
        facecamBox: { x: 0.8, y: 0.02, w: 0.2, h: 0.2667 }
      },
      {
        label: 'narrow corner cam on 21:9 ultrawide',
        sourceWidth: 2560,
        sourceHeight: 1080,
        facecamBox: { x: 0.01, y: 0.02, w: 0.12, h: 0.22 }
      }
    ];

    for (const c of cases) {
      for (const ratio of [0.3, 0.35, 0.5]) {
        const framingIndex = createTimelineFramingIndex({
          videoLayout: 'gaming_split',
          gamingSplitRatio: ratio,
          gameplayMode: 'fill',
          facecamBox: c.facecamBox,
          sourceWidth: c.sourceWidth,
          sourceHeight: c.sourceHeight
        });

        const geom = computeGamingSplitGeometry(
          c.sourceWidth,
          c.sourceHeight,
          framingIndex.viewport
        );
        const boxSx = c.facecamBox.x * c.sourceWidth;
        const boxSy = c.facecamBox.y * c.sourceHeight;
        const boxSw = c.facecamBox.w * c.sourceWidth;
        const boxSh = c.facecamBox.h * c.sourceHeight;
        const { sx, sy, sw, sh } = geom.facecamSourceRect;

        expect(sx, `${c.label} @ ${ratio}`).toBeGreaterThanOrEqual(
          boxSx - 1e-6
        );
        expect(sy, `${c.label} @ ${ratio}`).toBeGreaterThanOrEqual(
          boxSy - 1e-6
        );
        expect(sx + sw, `${c.label} @ ${ratio}`).toBeLessThanOrEqual(
          boxSx + boxSw + 1e-6
        );
        expect(sy + sh, `${c.label} @ ${ratio}`).toBeLessThanOrEqual(
          boxSy + boxSh + 1e-6
        );
        expect(sx + sw / 2, `${c.label} @ ${ratio}`).toBeCloseTo(
          boxSx + boxSw / 2,
          4
        );
        expect(sy + sh / 2, `${c.label} @ ${ratio}`).toBeCloseTo(
          boxSy + boxSh / 2,
          4
        );
        expect(sw / sh, `${c.label} @ ${ratio}`).toBeCloseTo(
          1080 / geom.topPaneH,
          4
        );
      }
    }
  });
});
