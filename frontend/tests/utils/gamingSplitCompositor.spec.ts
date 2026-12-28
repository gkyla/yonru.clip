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
  computeGamingFitVerticalMetrics,
  resolveFacecamBoxSourceRect,
  reprojectGamingVerticalPositions,
  clampGamingSplitRatio,
  clampGameplayPanX,
  normalizeFacecamBox,
  normalizeGamingVerticalY,
  resolveGamingFitVerticalOrder,
  resolveGamingVerticalMove,
  mirrorGamingVerticalPositions,
  isDefaultGamingVerticalPlacement,
  type BlitBlurSurface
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

      // facecamPaneH = round(1920 * 0.35) = 672, gameplayPaneH = 1248
      expect(geom.facecamPaneH).toBe(672);
      expect(geom.seamY).toBe(672);
      expect(geom.gameplayPaneY).toBe(672);
      expect(geom.gameplayPaneH).toBe(1248);

      // Facecam crop stays strictly inside normalized pixel box [192..672] x [54..324]
      expect(geom.facecamRect.mode).toBe('fill');
      expect(geom.facecamRect.sourceRect.sx).toBeGreaterThanOrEqual(192);
      expect(geom.facecamRect.sourceRect.sy).toBeGreaterThanOrEqual(54);
      expect(
        geom.facecamRect.sourceRect.sx + geom.facecamRect.sourceRect.sw
      ).toBeLessThanOrEqual(672 + 1e-6);
      expect(
        geom.facecamRect.sourceRect.sy + geom.facecamRect.sourceRect.sh
      ).toBeLessThanOrEqual(324 + 1e-6);

      // Aspect ratio of cropped region matches upper pane aspect (1080 / 672)
      expect(
        geom.facecamRect.sourceRect.sw / geom.facecamRect.sourceRect.sh
      ).toBeCloseTo(1080 / 672, 4);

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
      const gameplayDrawH = 607.5;
      const freeSpace = 1920 - topPaneH - gameplayDrawH; // 544.5
      const expectedFacecamY = freeSpace / 2; // 272.25
      const expectedGameplayY = expectedFacecamY + topPaneH; // 1040.25

      // Unified full-canvas black backdrop behind centered flush frames
      expect(mockCtx.fillRectCalls).toContainEqual({
        fillStyle: '#000000',
        args: [0, 0, 1080, 1920]
      });
      // Facecam Fill drawn at centered docked y=272.25, Gameplay Fit flush below at y=1040.25
      expect(mockCtx.drawImage.mock.calls[0]!.slice(5)).toEqual([
        0,
        expectedFacecamY,
        1080,
        topPaneH
      ]);
      expect(mockCtx.drawImage.mock.calls[1]).toEqual([
        source,
        0,
        0,
        1920,
        1080,
        0,
        expectedGameplayY,
        1080,
        gameplayDrawH
      ]);
      // Flush seam drawn in Facecam Fill mode
      expect(mockCtx.fillRectCalls.at(-1)?.args).toEqual([
        0,
        expectedGameplayY - 1,
        1080,
        2
      ]);

      // Blur background treatment uses one unified full-canvas 1/8-scale surface + darkness overlay
      mockCtx.drawImage.mockClear();
      mockCtx.fillRectCalls.length = 0;
      const blurSurface: BlitBlurSurface = { canvas: null, ctx: null };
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
      expect(blurSurface.canvas!.height).toBe(Math.round(1920 / 8));
      expect(mockCtx.fillRectCalls).toContainEqual({
        fillStyle: 'rgba(0, 0, 0, 0.5)',
        args: [0, 0, 1080, 1920]
      });
      expect(bottomPaneH).toBe(1152);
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
        expect(geom.facecamRect.mode).toBe('fill');
        const { sx, sy, sw, sh } = geom.facecamRect.sourceRect;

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
          1080 / geom.facecamPaneH,
          4
        );
      }
    }
  });

  it('computes uncropped fit geometry for square, tall, and ultra-wide facecam boxes across 16:9 and 21:9 sources', () => {
    const cases = [
      {
        label: '1:1 square on 16:9',
        sourceWidth: 1920,
        sourceHeight: 1080,
        ratio: 0.35,
        facecamBox: { x: 0.02, y: 0.04, w: 0.15, h: 0.2667 }
      },
      {
        label: '3:4 tall portrait cam on 16:9',
        sourceWidth: 1920,
        sourceHeight: 1080,
        ratio: 0.35,
        facecamBox: { x: 0.8, y: 0.05, w: 0.12, h: 0.2844 }
      },
      {
        label: '3:1 ultra-wide strip on 21:9',
        sourceWidth: 2560,
        sourceHeight: 1080,
        ratio: 0.45,
        facecamBox: { x: 0.05, y: 0.02, w: 0.45, h: 0.3556 }
      }
    ];

    for (const c of cases) {
      const framingIndex = createTimelineFramingIndex({
        videoLayout: 'gaming_split',
        gamingSplitRatio: c.ratio,
        facecamMode: 'fit',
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

      expect(geom.facecamRect.mode, c.label).toBe('fit');
      if (geom.facecamRect.mode !== 'fit') continue;

      const { sourceRect, destRect } = geom.facecamRect;
      expect(sourceRect.sx, c.label).toBeCloseTo(boxSx, 4);
      expect(sourceRect.sy, c.label).toBeCloseTo(boxSy, 4);
      expect(sourceRect.sw, c.label).toBeCloseTo(boxSw, 4);
      expect(sourceRect.sh, c.label).toBeCloseTo(boxSh, 4);

      expect(destRect.dw / destRect.dh, c.label).toBeCloseTo(boxSw / boxSh, 4);
      expect(destRect.dx, c.label).toBeGreaterThanOrEqual(-1e-6);
      expect(destRect.dy, c.label).toBeGreaterThanOrEqual(-1e-6);
      expect(destRect.dx + destRect.dw, c.label).toBeLessThanOrEqual(
        1080 + 1e-6
      );
      expect(destRect.dy + destRect.dh, c.label).toBeLessThanOrEqual(
        geom.facecamPaneH + 1e-6
      );
      expect(destRect.dx + destRect.dw / 2, c.label).toBeCloseTo(540, 4);
      expect(destRect.dy + destRect.dh / 2, c.label).toBeCloseTo(
        geom.facecamPaneH / 2,
        4
      );
    }
  });

  it('blurs strictly inside facecamBox in fit mode, uses one unified full-canvas blur surface when both panes fit, and supports solid black', () => {
    const { contextsByCanvas, getContextSpy } = createCanvasContextTracker();
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1080;
      canvas.height = 1920;
      const ctx = canvas.getContext('2d')!;
      const mockCtx = contextsByCanvas.get(canvas)!;
      const source = createMockImageElement(1920, 1080);

      const box = { x: 0.1, y: 0.05, w: 0.15, h: 0.25 };
      const boxSx = 0.1 * 1920; // 192
      const boxSy = 0.05 * 1080; // 54
      const boxSw = 0.15 * 1920; // 288
      const boxSh = 0.25 * 1080; // 270

      // 1. Facecam Fit + Gameplay Fill + Blur background
      const fitCamOnly = createTimelineFramingIndex({
        videoLayout: 'gaming_split',
        gamingSplitRatio: 0.35,
        facecamMode: 'fit',
        gameplayMode: 'fill',
        facecamBox: box,
        sourceWidth: 1920,
        sourceHeight: 1080
      });
      const topPaneH = Math.round(1920 * 0.35); // 672
      const bottomPaneH = 1920 - topPaneH; // 1248
      const blurSurface: BlitBlurSurface = { canvas: null, ctx: null };

      blitVideoFrameToCanvas({
        ctx,
        source,
        viewport: fitCamOnly.viewport,
        framing: fitCamOnly.computeFraming(0),
        landscapeBackground: 'blur',
        landscapeBlurRadius: 24,
        landscapeDarkness: 40,
        blurSurface
      });

      expect(blurSurface.canvas).not.toBeNull();
      expect(blurSurface.canvas!.width).toBe(Math.round(1080 / 8));
      expect(blurSurface.canvas!.height).toBe(Math.round(topPaneH / 8));
      const topBlurCtx = contextsByCanvas.get(blurSurface.canvas!)!;
      expect(topBlurCtx.drawImage.mock.calls[0]!.slice(0, 5)).toEqual([
        source,
        boxSx,
        boxSy,
        boxSw,
        boxSh
      ]);
      // Main canvas clipped strictly to top pane and dimmed with 40% overlay
      expect(mockCtx.rect).toHaveBeenCalledWith(0, 0, 1080, topPaneH);
      expect(mockCtx.clip).toHaveBeenCalled();
      expect(mockCtx.fillRectCalls).toContainEqual({
        fillStyle: 'rgba(0, 0, 0, 0.4)',
        args: [0, 0, 1080, topPaneH]
      });
      // Sharp uncropped facecam drawn flush at contain-fit destRect
      const geom = computeGamingSplitGeometry(1920, 1080, fitCamOnly.viewport);
      expect(geom.facecamRect.mode).toBe('fit');
      if (geom.facecamRect.mode === 'fit') {
        const { dx, dy, dw, dh } = geom.facecamRect.destRect;
        expect(mockCtx.drawImage.mock.calls[1]).toEqual([
          source,
          boxSx,
          boxSy,
          boxSw,
          boxSh,
          dx,
          dy,
          dw,
          dh
        ]);
      }

      // 2. Simultaneous Facecam Fit + Gameplay Fit + Blur uses one unified full-canvas blur surface
      mockCtx.drawImage.mockClear();
      mockCtx.rect.mockClear();
      mockCtx.fillRectCalls.length = 0;
      const dualBlurSurface: BlitBlurSurface = { canvas: null, ctx: null };
      const dualFit = createTimelineFramingIndex({
        videoLayout: 'gaming_split',
        gamingSplitRatio: 0.35,
        facecamMode: 'fit',
        gameplayMode: 'fit',
        facecamBox: box,
        sourceWidth: 1920,
        sourceHeight: 1080
      });

      blitVideoFrameToCanvas({
        ctx,
        source,
        viewport: dualFit.viewport,
        framing: dualFit.computeFraming(0),
        landscapeBackground: 'blur',
        landscapeBlurRadius: 24,
        landscapeDarkness: 30,
        blurSurface: dualBlurSurface
      });

      expect(dualBlurSurface.canvas).not.toBeNull();
      expect(dualBlurSurface.canvas!.width).toBe(Math.round(1080 / 8));
      expect(dualBlurSurface.canvas!.height).toBe(Math.round(1920 / 8));
      expect(mockCtx.rect).not.toHaveBeenCalled();

      const mainBlurCtx = contextsByCanvas.get(dualBlurSurface.canvas!)!;
      expect(mainBlurCtx.drawImage.mock.calls[0]!.slice(0, 5)).toEqual([
        source,
        0,
        0,
        1920,
        1080
      ]);
      // No 2px seam divider when Facecam is in Fit mode
      expect(mockCtx.fillRectCalls.some(call => call.args[3] === 2)).toBe(
        false
      );
      expect(bottomPaneH).toBe(1248);

      // 3. Solid Black background treatment in Facecam Fit mode
      mockCtx.drawImage.mockClear();
      mockCtx.fillRectCalls.length = 0;
      blitVideoFrameToCanvas({
        ctx,
        source,
        viewport: fitCamOnly.viewport,
        framing: fitCamOnly.computeFraming(0),
        landscapeBackground: 'black'
      });
      expect(mockCtx.fillRectCalls).toContainEqual({
        fillStyle: '#000000',
        args: [0, 0, 1080, topPaneH]
      });
      if (geom.facecamRect.mode === 'fit') {
        const { dx, dy, dw, dh } = geom.facecamRect.destRect;
        expect(mockCtx.drawImage.mock.calls[0]).toEqual([
          source,
          boxSx,
          boxSy,
          boxSw,
          boxSh,
          dx,
          dy,
          dw,
          dh
        ]);
      }
    } finally {
      getContextSpy.mockRestore();
    }
  });

  it('keeps preview and headless export blit coordinates identical in facecam fit mode and forwards facecamMode in YonruClip', () => {
    const { contextsByCanvas, getContextSpy } = createCanvasContextTracker();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const framingIndex = createTimelineFramingIndex({
      videoLayout: 'gaming_split',
      gamingSplitRatio: 0.35,
      facecamMode: 'fit',
      gameplayMode: 'fill',
      gameplayPanX: 40,
      facecamBox: { x: 0.02, y: 0.03, w: 0.14, h: 0.25 },
      sourceWidth: 1920,
      sourceHeight: 1080
    });
    const segmentIndex = createTimelineSegmentIndex(
      [{ id: 'seg-1', start: 0, duration: 5, mediaStart: 0 }],
      30
    );

    try {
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
              volume: 1,
              landscapeBackground: 'blur',
              landscapeBlurRadius: 20,
              landscapeDarkness: 35
            })
          )
        );
      });

      const headlessCanvas = container.querySelector(
        '[data-testid="compositor-canvas"]'
      ) as HTMLCanvasElement;
      const headlessCtx = contextsByCanvas.get(headlessCanvas)!;
      const cb = capturedOnVideoFrames.at(-1)!;
      act(() => cb(createMockImageElement(1920, 1080)));
      const headlessDraws = headlessCtx.drawImage.mock.calls.map(c =>
        c.slice(1)
      );

      const previewCanvas = document.createElement('canvas');
      previewCanvas.width = 1080;
      previewCanvas.height = 1920;
      const previewCtx = previewCanvas.getContext('2d')!;
      const previewMockCtx = contextsByCanvas.get(previewCanvas)!;
      blitVideoFrameToCanvas({
        ctx: previewCtx,
        source: createMockVideoElement(1920, 1080),
        viewport: framingIndex.viewport,
        framing: framingIndex.computeFraming(0),
        landscapeBackground: 'blur',
        landscapeBlurRadius: 20,
        landscapeDarkness: 35,
        blurSurface: { canvas: null, ctx: null }
      });
      const previewDraws = previewMockCtx.drawImage.mock.calls.map(c =>
        c.slice(1)
      );
      expect(previewDraws).toEqual(headlessDraws);

      // YonruClip forwards facecamMode to CompositorEngine
      capturedOnVideoFrames.length = 0;
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 0 },
            React.createElement(YonruClip, {
              videoPath: 'http://localhost/game.mp4',
              words: [],
              cropX: 960,
              position: 'bottom',
              videoLayout: 'gaming_split',
              gamingSplitRatio: 0.35,
              facecamMode: 'fit',
              gameplayMode: 'fill',
              facecamBox: { x: 0.02, y: 0.03, w: 0.14, h: 0.25 },
              landscapeBackground: 'black',
              sourceWidth: 1920,
              sourceHeight: 1080
            })
          )
        );
      });
      const clipCanvas = container.querySelector(
        '[data-testid="compositor-canvas"]'
      ) as HTMLCanvasElement;
      const clipCtx = contextsByCanvas.get(clipCanvas)!;
      const clipCb = capturedOnVideoFrames.at(-1)!;
      act(() => clipCb(createMockImageElement(1920, 1080)));
      const expectedGeom = computeGamingSplitGeometry(
        1920,
        1080,
        framingIndex.viewport
      );
      expect(expectedGeom.facecamRect.mode).toBe('fit');
      if (expectedGeom.facecamRect.mode === 'fit') {
        expect(clipCtx.drawImage.mock.calls[0]!.slice(1)).toEqual([
          expectedGeom.facecamRect.sourceRect.sx,
          expectedGeom.facecamRect.sourceRect.sy,
          expectedGeom.facecamRect.sourceRect.sw,
          expectedGeom.facecamRect.sourceRect.sh,
          expectedGeom.facecamRect.destRect.dx,
          expectedGeom.facecamRect.destRect.dy,
          expectedGeom.facecamRect.destRect.dw,
          expectedGeom.facecamRect.destRect.dh
        ]);
      }
    } finally {
      act(() => root.unmount());
      container.remove();
      getContextSpy.mockRestore();
    }
  });

  it('swaps Facecam and Gameplay panes cleanly when facecamPosition is bottom while keeping gamingSplitRatio as Facecam share', () => {
    const { contextsByCanvas, getContextSpy } = createCanvasContextTracker();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      const box = { x: 0.02, y: 0.03, w: 0.14, h: 0.25 };
      const topFraming = createTimelineFramingIndex({
        videoLayout: 'gaming_split',
        gamingSplitRatio: 0.35,
        facecamPosition: 'top',
        facecamMode: 'fill',
        gameplayMode: 'fill',
        gameplayPanX: 50,
        facecamBox: box,
        sourceWidth: 1920,
        sourceHeight: 1080
      });
      const bottomFillFraming = createTimelineFramingIndex({
        videoLayout: 'gaming_split',
        gamingSplitRatio: 0.35,
        facecamPosition: 'bottom',
        facecamMode: 'fill',
        gameplayMode: 'fill',
        gameplayPanX: 50,
        facecamBox: box,
        sourceWidth: 1920,
        sourceHeight: 1080
      });

      const topGeom = computeGamingSplitGeometry(
        1920,
        1080,
        topFraming.viewport
      );
      const bottomGeom = computeGamingSplitGeometry(
        1920,
        1080,
        bottomFillFraming.viewport
      );
      expect(bottomGeom.facecamPosition).toBe('bottom');
      expect(bottomGeom.facecamPaneH).toBe(672);
      expect(bottomGeom.gameplayPaneH).toBe(1248);
      expect(bottomGeom.gameplayPaneY).toBe(0);
      expect(bottomGeom.facecamPaneY).toBe(1248);
      expect(bottomGeom.seamY).toBe(1248);
      // Fill source crop stays identical because Facecam pane dimensions are unchanged
      expect(bottomGeom.facecamRect.sourceRect).toEqual(
        topGeom.facecamRect.sourceRect
      );

      // Fill + Fill blit order: gameplay on top (0..1248), facecam on bottom (1248..1920), seam at 1247
      const fillCanvas = document.createElement('canvas');
      fillCanvas.width = 1080;
      fillCanvas.height = 1920;
      const fillCtx = fillCanvas.getContext('2d')!;
      const fillMockCtx = contextsByCanvas.get(fillCanvas)!;
      const source = createMockImageElement(1920, 1080);

      blitVideoFrameToCanvas({
        ctx: fillCtx,
        source,
        viewport: bottomFillFraming.viewport,
        framing: bottomFillFraming.computeFraming(0)
      });

      expect(fillMockCtx.drawImage.mock.calls[0]!.slice(5)).toEqual([
        0, 1248, 1080, 672
      ]);
      expect(fillMockCtx.drawImage.mock.calls[1]!.slice(5)).toEqual([
        0, 0, 1080, 1248
      ]);
      expect(fillMockCtx.fillRectCalls.at(-1)?.args).toEqual([
        0, 1247, 1080, 2
      ]);

      // Dual Fit + Blurred Video uses one unified full-canvas backdrop and docks centered flush
      const dualFitFraming = createTimelineFramingIndex({
        videoLayout: 'gaming_split',
        gamingSplitRatio: 0.35,
        facecamPosition: 'bottom',
        facecamMode: 'fit',
        gameplayMode: 'fit',
        facecamBox: box,
        sourceWidth: 1920,
        sourceHeight: 1080
      });
      const dualFitGeom = computeGamingSplitGeometry(
        1920,
        1080,
        dualFitFraming.viewport
      );
      expect(dualFitGeom.facecamRect.mode).toBe('fit');
      expect(dualFitGeom.gameplayRect.mode).toBe('fit');
      expect(dualFitGeom.drawSeam).toBe(false);
      expect(dualFitGeom.verticalGap).toBeCloseTo(0, 4);
      if (
        dualFitGeom.facecamRect.mode === 'fit' &&
        dualFitGeom.gameplayRect.mode === 'fit'
      ) {
        const freeSpace =
          1920 -
          dualFitGeom.gameplayRect.destRect.dh -
          dualFitGeom.facecamRect.destRect.dh;
        expect(dualFitGeom.gameplayRect.destRect.dy).toBeCloseTo(
          freeSpace / 2,
          4
        );
        expect(dualFitGeom.facecamRect.destRect.dy).toBeCloseTo(
          freeSpace / 2 + dualFitGeom.gameplayRect.destRect.dh,
          4
        );
      }

      const fitCanvas = document.createElement('canvas');
      fitCanvas.width = 1080;
      fitCanvas.height = 1920;
      const fitCtx = fitCanvas.getContext('2d')!;
      const fitMockCtx = contextsByCanvas.get(fitCanvas)!;
      const dualBlurSurface: BlitBlurSurface = { canvas: null, ctx: null };

      blitVideoFrameToCanvas({
        ctx: fitCtx,
        source,
        viewport: dualFitFraming.viewport,
        framing: dualFitFraming.computeFraming(0),
        landscapeBackground: 'blur',
        landscapeBlurRadius: 20,
        landscapeDarkness: 35,
        blurSurface: dualBlurSurface
      });

      expect(dualBlurSurface.canvas?.height).toBe(Math.round(1920 / 8));
      expect(fitMockCtx.rect).not.toHaveBeenCalled();
      expect(fitMockCtx.fillRectCalls.some(call => call.args[3] === 2)).toBe(
        false
      );

      const mainCtx = contextsByCanvas.get(dualBlurSurface.canvas!)!;
      expect(mainCtx.drawImage.mock.calls[0]!.slice(1, 5)).toEqual([
        0, 0, 1920, 1080
      ]);

      // YonruClip renders seam-anchored subtitles at 65% for bottom facecam at 0.35 ratio
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 0 },
            React.createElement(YonruClip, {
              videoPath: 'http://localhost/game.mp4',
              words: [{ start: 0, end: 2, word: 'CLUTCH' }],
              cropX: 960,
              position: 'bottom',
              videoLayout: 'gaming_split',
              gamingSplitRatio: 0.35,
              facecamPosition: 'bottom',
              autoAdaptiveSubtitles: true,
              facecamBox: box,
              sourceWidth: 1920,
              sourceHeight: 1080
            })
          )
        );
      });
      const seamWrapper = container.querySelector(
        '[data-subtitle-seam-ratio]'
      ) as HTMLElement | null;
      expect(seamWrapper?.getAttribute('data-subtitle-seam-ratio')).toBe(
        '0.6500'
      );
      const seamEl = container.querySelector(
        '[data-testid="seam-anchored-subtitles"]'
      ) as HTMLElement | null;
      expect(seamEl?.style.top).toBe('65%');

      // 50/50 split uses centered seam positioning in bottom mode
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 0 },
            React.createElement(YonruClip, {
              videoPath: 'http://localhost/game.mp4',
              words: [{ start: 0, end: 2, word: 'EVEN' }],
              cropX: 960,
              position: 'bottom',
              videoLayout: 'gaming_split',
              gamingSplitRatio: 0.5,
              facecamPosition: 'bottom',
              autoAdaptiveSubtitles: true,
              facecamBox: box,
              sourceWidth: 1920,
              sourceHeight: 1080
            })
          )
        );
      });
      expect(
        container.querySelector('[data-testid="seam-anchored-subtitles"]')
      ).toBeNull();
    } finally {
      act(() => root.unmount());
      container.remove();
      getContextSpy.mockRestore();
    }
  });

  it('positions Gaming Split Fit frames vertically with push-on-contact, Fit height bounds, seam rules, mirroring, and YonruClip parity', () => {
    const { contextsByCanvas, getContextSpy } = createCanvasContextTracker();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      // Pure helper validation
      expect(normalizeGamingVerticalY(null)).toBeNull();
      expect(normalizeGamingVerticalY(undefined)).toBeNull();
      expect(normalizeGamingVerticalY(Number.NaN)).toBeNull();
      expect(normalizeGamingVerticalY(-12)).toBe(0);
      expect(normalizeGamingVerticalY(120)).toBe(100);
      expect(normalizeGamingVerticalY(33.337)).toBe(33.34);

      expect(isDefaultGamingVerticalPlacement(null, null)).toBe(true);
      expect(isDefaultGamingVerticalPlacement(50, 50)).toBe(true);
      expect(isDefaultGamingVerticalPlacement(49.96, 50.04)).toBe(true);
      expect(isDefaultGamingVerticalPlacement(40, 50)).toBe(false);

      expect(resolveGamingFitVerticalOrder('top', null, null)).toEqual({
        facecamPct: 50,
        gameplayPct: 50,
        upperPct: 50,
        lowerPct: 50
      });
      // Inverted values collapse cleanly to midpoint so upper <= lower always holds
      expect(resolveGamingFitVerticalOrder('top', 80, 40)).toEqual({
        facecamPct: 60,
        gameplayPct: 60,
        upperPct: 60,
        lowerPct: 60
      });

      // Push-on-contact moving top facecam down past bottom gameplay
      expect(
        resolveGamingVerticalMove({
          facecamPosition: 'top',
          currentFacecamY: 15,
          currentGameplayY: 60,
          target: 'facecam',
          nextPercent: 80
        })
      ).toEqual({
        facecamVerticalY: 80,
        gameplayVerticalY: 80
      });
      // Push-on-contact moving bottom facecam up past top gameplay
      expect(
        resolveGamingVerticalMove({
          facecamPosition: 'bottom',
          currentFacecamY: 85,
          currentGameplayY: 40,
          target: 'facecam',
          nextPercent: 20
        })
      ).toEqual({
        facecamVerticalY: 20,
        gameplayVerticalY: 20
      });

      // Mirror preserves untouched default or swaps values
      expect(mirrorGamingVerticalPositions(null, null)).toEqual({
        facecamVerticalY: null,
        gameplayVerticalY: null
      });
      expect(mirrorGamingVerticalPositions(15, 85)).toEqual({
        facecamVerticalY: 85,
        gameplayVerticalY: 15
      });

      // 16:9 facecam in Fit mode uses actual rendered height 607.5 (not 672 pane height)
      const cam16x9 = { x: 0.02, y: 0.02, w: 0.25, h: 0.25 };
      const fitMetrics = computeGamingFitVerticalMetrics(1920, 1080, {
        videoLayout: 'gaming_split',
        isLandscape: false,
        gamingSplitRatio: 0.35,
        facecamPosition: 'top',
        facecamMode: 'fit',
        gameplayMode: 'fit',
        gameplayPanX: 50,
        facecamVerticalY: null,
        gameplayVerticalY: null,
        facecamBox: cam16x9,
        containerWidth: 1080,
        containerHeight: 1920,
        panelHeight: 960,
        videoDisplayWidth: 1080,
        videoDisplayHeight: 1920,
        sourceWidth: 1920,
        sourceHeight: 1080
      });
      expect(fitMetrics.facecamDestRect.dh).toBeCloseTo(607.5, 4);
      expect(fitMetrics.gameplayDestRect.dh).toBeCloseTo(607.5, 4);
      expect(fitMetrics.freeSpace).toBeCloseTo(705, 4);
      expect(fitMetrics.facecamDestRect.dy).toBeCloseTo(352.5, 4);
      expect(fitMetrics.gameplayDestRect.dy).toBeCloseTo(960, 4);
      expect(fitMetrics.verticalGap).toBeCloseTo(0, 4);
      expect(fitMetrics.drawSeam).toBe(false);

      // Separated Fill facecam hides seam and mirrors margins exactly on Top <-> Bottom swap
      const topGapFraming = createTimelineFramingIndex({
        videoLayout: 'gaming_split',
        gamingSplitRatio: 0.35,
        facecamPosition: 'top',
        facecamMode: 'fill',
        gameplayMode: 'fit',
        facecamVerticalY: 0,
        gameplayVerticalY: 100,
        facecamBox: cam16x9,
        sourceWidth: 1920,
        sourceHeight: 1080
      });
      const topGapGeom = computeGamingSplitGeometry(
        1920,
        1080,
        topGapFraming.viewport
      );
      expect(topGapGeom.facecamDestRect.dy).toBeCloseTo(0, 4);
      expect(topGapGeom.gameplayDestRect.dy).toBeCloseTo(1312.5, 4);
      expect(topGapGeom.verticalGap).toBeCloseTo(640.5, 4);
      expect(topGapGeom.seamY).toBeCloseTo(992.25, 4);
      expect(topGapGeom.subtitleSeamRatio).toBe(0.5168);
      expect(topGapGeom.drawSeam).toBe(false);

      const bottomGapFraming = createTimelineFramingIndex({
        videoLayout: 'gaming_split',
        gamingSplitRatio: 0.35,
        facecamPosition: 'bottom',
        facecamMode: 'fill',
        gameplayMode: 'fit',
        facecamVerticalY: 100,
        gameplayVerticalY: 0,
        facecamBox: cam16x9,
        sourceWidth: 1920,
        sourceHeight: 1080
      });
      const bottomGapGeom = computeGamingSplitGeometry(
        1920,
        1080,
        bottomGapFraming.viewport
      );
      expect(bottomGapGeom.gameplayDestRect.dy).toBeCloseTo(0, 4);
      expect(bottomGapGeom.facecamDestRect.dy).toBeCloseTo(1248, 4);
      expect(bottomGapGeom.verticalGap).toBeCloseTo(topGapGeom.verticalGap, 4);

      // Preview vs headless export parity with custom vertical positions
      const segmentIndex = createTimelineSegmentIndex(
        [{ id: 'seg-1', start: 0, duration: 5, mediaStart: 0 }],
        30
      );
      EnvState.isRendering = true;
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 0 },
            React.createElement(CompositorEngine, {
              videoSrc: 'http://localhost/game.mp4',
              segmentIndex,
              framingIndex: topGapFraming,
              volume: 1,
              landscapeBackground: 'blur',
              landscapeBlurRadius: 20,
              landscapeDarkness: 35
            })
          )
        );
      });
      const headlessCanvas = container.querySelector(
        '[data-testid="compositor-canvas"]'
      ) as HTMLCanvasElement;
      const headlessCtx = contextsByCanvas.get(headlessCanvas)!;
      const cb = capturedOnVideoFrames.at(-1)!;
      act(() => cb(createMockImageElement(1920, 1080)));
      const headlessDraws = headlessCtx.drawImage.mock.calls.map(c =>
        c.slice(1)
      );

      const previewCanvas = document.createElement('canvas');
      previewCanvas.width = 1080;
      previewCanvas.height = 1920;
      const previewCtx = previewCanvas.getContext('2d')!;
      const previewMockCtx = contextsByCanvas.get(previewCanvas)!;
      blitVideoFrameToCanvas({
        ctx: previewCtx,
        source: createMockVideoElement(1920, 1080),
        viewport: topGapFraming.viewport,
        framing: topGapFraming.computeFraming(0),
        landscapeBackground: 'blur',
        landscapeBlurRadius: 20,
        landscapeDarkness: 35,
        blurSurface: { canvas: null, ctx: null }
      });
      expect(previewMockCtx.drawImage.mock.calls.map(c => c.slice(1))).toEqual(
        headlessDraws
      );
      // No seam line drawn because verticalGap > 1px
      expect(
        previewMockCtx.fillRectCalls.some(call => call.args[3] === 2)
      ).toBe(false);

      // YonruClip forwards facecamVerticalY/gameplayVerticalY and centers subtitles inside the vertical gap
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 0 },
            React.createElement(YonruClip, {
              videoPath: 'http://localhost/game.mp4',
              words: [{ start: 0, end: 2, word: 'GAP' }],
              cropX: 960,
              position: 'bottom',
              videoLayout: 'gaming_split',
              gamingSplitRatio: 0.35,
              facecamPosition: 'top',
              facecamMode: 'fill',
              gameplayMode: 'fit',
              facecamVerticalY: 0,
              gameplayVerticalY: 100,
              autoAdaptiveSubtitles: true,
              facecamBox: cam16x9,
              sourceWidth: 1920,
              sourceHeight: 1080
            })
          )
        );
      });
      const seamWrapper = container.querySelector(
        '[data-subtitle-seam-ratio]'
      ) as HTMLElement | null;
      expect(seamWrapper?.getAttribute('data-subtitle-seam-ratio')).toBe(
        '0.5168'
      );
      const seamEl = container.querySelector(
        '[data-testid="seam-anchored-subtitles"]'
      ) as HTMLElement | null;
      expect(parseFloat(seamEl?.style.top ?? '')).toBeCloseTo(51.68, 4);
    } finally {
      act(() => root.unmount());
      container.remove();
      getContextSpy.mockRestore();
    }
  });

  it('re-projects Gaming Split Fit vertical positions across height changes while clamping and preserving defaults', () => {
    // resolveFacecamBoxSourceRect clamps invalid source dims and falls back to default box
    const fallbackRect = resolveFacecamBoxSourceRect(0, -10, null);
    expect(fallbackRect.sx).toBeGreaterThanOrEqual(0);
    expect(fallbackRect.sy).toBeGreaterThanOrEqual(0);
    expect(fallbackRect.sw).toBeGreaterThanOrEqual(1);
    expect(fallbackRect.sh).toBeGreaterThanOrEqual(1);

    const cam16x9 = { x: 0.02, y: 0.02, w: 0.25, h: 0.25 };
    const makeViewport = (
      overrides: Partial<
        ReturnType<typeof createTimelineFramingIndex>['viewport']
      >
    ) => ({
      videoLayout: 'gaming_split' as const,
      isLandscape: false,
      gamingSplitRatio: 0.35,
      facecamPosition: 'top' as const,
      facecamMode: 'fit' as const,
      gameplayMode: 'fit' as const,
      gameplayPanX: 50,
      facecamVerticalY: null as number | null,
      gameplayVerticalY: null as number | null,
      facecamBox: cam16x9,
      containerWidth: 1080,
      containerHeight: 1920,
      panelHeight: 960,
      videoDisplayWidth: 1080,
      videoDisplayHeight: 1920,
      sourceWidth: 1920,
      sourceHeight: 1080,
      ...overrides
    });

    // 1. Untouched null/null default stays null/null
    expect(
      reprojectGamingVerticalPositions({
        sourceWidth: 1920,
        sourceHeight: 1080,
        currentViewport: makeViewport({}),
        nextGamingSplitRatio: 0.45
      })
    ).toEqual({ facecamVerticalY: null, gameplayVerticalY: null });

    expect(
      reprojectGamingVerticalPositions({
        sourceWidth: 1920,
        sourceHeight: 1080,
        currentViewport: makeViewport({}),
        nextFacecamMode: 'fill'
      })
    ).toEqual({ facecamVerticalY: null, gameplayVerticalY: null });

    // 2. Uncontacted Gameplay stays anchored at its exact pixel Y across fit -> fill and ratio growth (top facecam)
    const startVp = makeViewport({
      facecamVerticalY: 0,
      gameplayVerticalY: 90
    });
    const startMetrics = computeGamingFitVerticalMetrics(1920, 1080, startVp);
    const afterFill = reprojectGamingVerticalPositions({
      sourceWidth: 1920,
      sourceHeight: 1080,
      currentViewport: startVp,
      nextFacecamMode: 'fill'
    });
    const afterFillVp = makeViewport({
      facecamMode: 'fill',
      facecamVerticalY: afterFill.facecamVerticalY,
      gameplayVerticalY: afterFill.gameplayVerticalY
    });
    const afterFillMetrics = computeGamingFitVerticalMetrics(
      1920,
      1080,
      afterFillVp
    );
    expect(afterFillMetrics.gameplayDestRect.dy).toBeCloseTo(
      startMetrics.gameplayDestRect.dy,
      0
    );

    const afterRatio = reprojectGamingVerticalPositions({
      sourceWidth: 1920,
      sourceHeight: 1080,
      currentViewport: afterFillVp,
      nextGamingSplitRatio: 0.45
    });
    const afterRatioMetrics = computeGamingFitVerticalMetrics(
      1920,
      1080,
      makeViewport({
        facecamMode: 'fill',
        gamingSplitRatio: 0.45,
        facecamVerticalY: afterRatio.facecamVerticalY,
        gameplayVerticalY: afterRatio.gameplayVerticalY
      })
    );
    expect(afterRatioMetrics.gameplayDestRect.dy).toBeCloseTo(
      startMetrics.gameplayDestRect.dy,
      0
    );

    // 3. Bottom facecam anchors bottom edge of facecam and holds upper gameplay stationary
    const bottomVp = makeViewport({
      facecamPosition: 'bottom',
      facecamVerticalY: 100,
      gameplayVerticalY: 10
    });
    const bottomStart = computeGamingFitVerticalMetrics(1920, 1080, bottomVp);
    const bottomAfterFill = reprojectGamingVerticalPositions({
      sourceWidth: 1920,
      sourceHeight: 1080,
      currentViewport: bottomVp,
      nextFacecamMode: 'fill'
    });
    const bottomAfterMetrics = computeGamingFitVerticalMetrics(
      1920,
      1080,
      makeViewport({
        facecamPosition: 'bottom',
        facecamMode: 'fill',
        facecamVerticalY: bottomAfterFill.facecamVerticalY,
        gameplayVerticalY: bottomAfterFill.gameplayVerticalY
      })
    );
    expect(bottomAfterMetrics.gameplayDestRect.dy).toBeCloseTo(
      bottomStart.gameplayDestRect.dy,
      0
    );
    expect(
      bottomAfterMetrics.facecamDestRect.dy +
        bottomAfterMetrics.facecamDestRect.dh
    ).toBeCloseTo(1920, 0);

    // 4. Growing docked facecam pushes gameplay on contact
    const dockedVp = makeViewport({
      facecamVerticalY: 0,
      gameplayVerticalY: 0
    });
    const dockedAfterFill = reprojectGamingVerticalPositions({
      sourceWidth: 1920,
      sourceHeight: 1080,
      currentViewport: dockedVp,
      nextFacecamMode: 'fill'
    });
    expect(dockedAfterFill).toEqual({
      facecamVerticalY: 0,
      gameplayVerticalY: 0
    });
    const dockedAfterMetrics = computeGamingFitVerticalMetrics(
      1920,
      1080,
      makeViewport({
        facecamMode: 'fill',
        facecamVerticalY: dockedAfterFill.facecamVerticalY,
        gameplayVerticalY: dockedAfterFill.gameplayVerticalY
      })
    );
    expect(dockedAfterMetrics.gameplayDestRect.dy).toBeCloseTo(672, 1);

    // 5. Clamps inside 0..1920 without overlap when pushed against canvas bottom edge
    const edgeVp = makeViewport({
      facecamMode: 'fill',
      facecamVerticalY: 95,
      gameplayVerticalY: 100
    });
    const edgeAfter = reprojectGamingVerticalPositions({
      sourceWidth: 1920,
      sourceHeight: 1080,
      currentViewport: edgeVp,
      nextGamingSplitRatio: 0.5
    });
    const edgeMetrics = computeGamingFitVerticalMetrics(
      1920,
      1080,
      makeViewport({
        facecamMode: 'fill',
        gamingSplitRatio: 0.5,
        facecamVerticalY: edgeAfter.facecamVerticalY,
        gameplayVerticalY: edgeAfter.gameplayVerticalY
      })
    );
    expect(
      edgeMetrics.facecamDestRect.dy + edgeMetrics.facecamDestRect.dh
    ).toBeLessThanOrEqual(edgeMetrics.gameplayDestRect.dy + 0.01);
    expect(
      edgeMetrics.gameplayDestRect.dy + edgeMetrics.gameplayDestRect.dh
    ).toBeLessThanOrEqual(1920.01);

    // 6. Handles freeSpace <= 0 safely without NaN
    const zeroSpaceVp = makeViewport({
      sourceWidth: 540,
      sourceHeight: 1080,
      gamingSplitRatio: 0.5,
      facecamMode: 'fill',
      facecamVerticalY: 20,
      gameplayVerticalY: 80
    });
    const zeroSpaceResult = reprojectGamingVerticalPositions({
      sourceWidth: 540,
      sourceHeight: 1080,
      currentViewport: zeroSpaceVp,
      nextFacecamMode: 'fill'
    });
    expect(Number.isNaN(zeroSpaceResult.facecamVerticalY)).toBe(false);
    expect(Number.isNaN(zeroSpaceResult.gameplayVerticalY)).toBe(false);
    expect(zeroSpaceResult).toEqual({
      facecamVerticalY: 20,
      gameplayVerticalY: 80
    });
  });
});
