import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const FrameContext = React.createContext<number>(0);

vi.mock('remotion', () => {
  const ReactLib = React;
  return {
    registerRoot: vi.fn(),
    Composition: () => null,
    staticFile: (p: string) => p,
    delayRender: () => 1,
    continueRender: vi.fn(),
    useCurrentFrame: () => ReactLib.useContext(FrameContext),
    useVideoConfig: () => ({
      fps: 30,
      width: 1080,
      height: 1920,
      durationInFrames: 600
    }),
    useRemotionEnvironment: () => ({
      isRendering: false,
      isStudio: false,
      isPlayer: true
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
        { style: { position: 'absolute', inset: 0, ...style } },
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
          startFrom,
          endAt,
          style
        }: {
          src?: string;
          startFrom?: number;
          endAt?: number;
          style?: React.CSSProperties;
        },
        ref: React.Ref<HTMLVideoElement>
      ) =>
        ReactLib.createElement('video', {
          ref,
          src,
          'data-remotion-video': 'true',
          'data-start-from': startFrom ?? 0,
          'data-end-at': endAt ?? '',
          style
        })
    ),
    OffthreadVideo: () => null
  };
});

import {
  CompositorEngine,
  coalesceContiguousVideoSegments,
  createTimelineFramingIndex,
  createTimelineSegmentIndex,
  getSegmentFrameWindow,
  isMainVideoFrameCovered
} from '@yonru/remotion';

function configureMockVideo(
  video: HTMLVideoElement,
  {
    currentTime,
    paused = true,
    readyState = 4,
    seeking = false,
    duration = 15
  }: {
    currentTime: number;
    paused?: boolean;
    readyState?: number;
    seeking?: boolean;
    duration?: number;
  }
) {
  Object.defineProperty(video, 'readyState', {
    value: readyState,
    configurable: true
  });
  Object.defineProperty(video, 'videoWidth', {
    value: 1920,
    configurable: true
  });
  Object.defineProperty(video, 'videoHeight', {
    value: 1080,
    configurable: true
  });
  Object.defineProperty(video, 'seeking', {
    value: seeking,
    configurable: true
  });
  Object.defineProperty(video, 'paused', {
    value: paused,
    configurable: true
  });
  Object.defineProperty(video, 'duration', {
    value: duration,
    configurable: true
  });
  Object.defineProperty(video, 'currentTime', {
    value: currentTime,
    writable: true,
    configurable: true
  });
}

describe('Timeline Frame Retention & Contiguous Segment Coalescing', () => {
  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
  });

  it('coalesces unsorted contiguous split segments while preserving trimmed jump cuts and timeline gaps', () => {
    const rawItems = [
      { id: 'main-video', start: 0, mediaStart: 0, duration: 1.38 },
      { id: 'bd2nfay38', start: 4.87, mediaStart: 10.78, duration: 51.22 },
      {
        id: 'a0xad3cjp',
        start: 1.38,
        mediaStart: 1.38,
        duration: 2.8200000000000003
      }
    ];

    const coalesced = coalesceContiguousVideoSegments(rawItems);
    expect(coalesced).toHaveLength(2);
    expect(coalesced[0]?.id).toBe('main-video');
    expect(coalesced[0]?.start).toBeCloseTo(0, 6);
    expect(coalesced[0]?.mediaStart).toBeCloseTo(0, 6);
    expect(coalesced[0]?.duration).toBeCloseTo(4.2, 6);

    expect(coalesced[1]?.id).toBe('bd2nfay38');
    expect(coalesced[1]?.start).toBeCloseTo(4.87, 6);
    expect(coalesced[1]?.mediaStart).toBeCloseTo(10.78, 6);
    expect(coalesced[1]?.duration).toBeCloseTo(51.22, 6);

    // Adjacent on timeline, but mediaStart jumps (trimmed ripple delete): MUST NOT coalesce
    const jumpCutItems = [
      { id: 'seg-1', start: 0, mediaStart: 0, duration: 4.2 },
      { id: 'seg-2', start: 4.2, mediaStart: 10.78, duration: 5.0 }
    ];
    expect(coalesceContiguousVideoSegments(jumpCutItems)).toHaveLength(2);

    // Contiguous mediaStart, but separated by timeline gap: MUST NOT coalesce
    const gappedItems = [
      { id: 'seg-1', start: 0, mediaStart: 0, duration: 4.2 },
      { id: 'seg-2', start: 4.5, mediaStart: 4.2, duration: 5.0 }
    ];
    expect(coalesceContiguousVideoSegments(gappedItems)).toHaveLength(2);
  });

  it('computes exact half-open frame partitions without 1-frame rounding gaps or overlaps', () => {
    const fps = 30;
    const fractionalJumpSegments = [
      { id: 'seg-1', start: 0, duration: 0.51, mediaStart: 0 },
      { id: 'seg-2', start: 0.51, duration: 0.51, mediaStart: 3.0 }
    ];
    const win1 = getSegmentFrameWindow(fractionalJumpSegments[0]!, fps);
    const win2 = getSegmentFrameWindow(fractionalJumpSegments[1]!, fps);

    expect(win1.startFrame).toBe(0);
    expect(win1.endFrame).toBe(15);
    expect(win1.durationFrames).toBe(15);

    expect(win2.startFrame).toBe(15);
    expect(win2.endFrame).toBe(31);
    expect(win2.durationFrames).toBe(16);

    expect(isMainVideoFrameCovered(15, fractionalJumpSegments, fps)).toBe(true);
    expect(isMainVideoFrameCovered(30, fractionalJumpSegments, fps)).toBe(true);
    expect(isMainVideoFrameCovered(31, fractionalJumpSegments, fps)).toBe(
      false
    );

    const overlapProneSegments = [
      { id: 's1', start: 0, duration: 0.49, mediaStart: 0 },
      { id: 's2', start: 0.49, duration: 0.49, mediaStart: 2 },
      { id: 's3', start: 0.98, duration: 1.02, mediaStart: 5 }
    ];
    const w2 = getSegmentFrameWindow(overlapProneSegments[1]!, fps);
    const w3 = getSegmentFrameWindow(overlapProneSegments[2]!, fps);
    expect(w2.endFrame).toBe(w3.startFrame);
  });

  it('treats adjacent cut boundaries as covered while marking empty timeline gaps as uncovered', () => {
    const fps = 30;
    const adjacentSegments = [
      { id: 'seg-1', start: 0, duration: 5, mediaStart: 0 },
      { id: 'seg-2', start: 5, duration: 5, mediaStart: 8 }
    ];

    expect(isMainVideoFrameCovered(0, adjacentSegments, fps)).toBe(true);
    expect(isMainVideoFrameCovered(149, adjacentSegments, fps)).toBe(true);
    expect(isMainVideoFrameCovered(150, adjacentSegments, fps)).toBe(true);
    expect(isMainVideoFrameCovered(299, adjacentSegments, fps)).toBe(true);
    expect(isMainVideoFrameCovered(300, adjacentSegments, fps)).toBe(false);

    const gappedSegments = [
      { id: 'seg-1', start: 0, duration: 4, mediaStart: 0 },
      { id: 'seg-2', start: 6, duration: 4, mediaStart: 4 }
    ];
    expect(isMainVideoFrameCovered(119, gappedSegments, fps)).toBe(true);
    expect(isMainVideoFrameCovered(150, gappedSegments, fps)).toBe(false);
    expect(isMainVideoFrameCovered(180, gappedSegments, fps)).toBe(true);

    expect(isMainVideoFrameCovered(42, [], fps)).toBe(true);
    expect(isMainVideoFrameCovered(-1, adjacentSegments, fps)).toBe(false);
  });

  it('guards against unseeked 0.0s frames on backward segment mount while allowing aligned and near-end clamped frames via CompositorEngine', () => {
    const drawImageSpy = vi.fn();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({
        drawImage: drawImageSpy,
        fillRect: vi.fn(),
        save: vi.fn(),
        restore: vi.fn()
      } as unknown as CanvasRenderingContext2D);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const framingIndex = createTimelineFramingIndex({
      isLandscape: false,
      sourceWidth: 1920,
      sourceHeight: 1080,
      cropX: 960
    });
    const segments = [
      { id: 'seg-1', start: 0, duration: 10, mediaStart: 0 },
      { id: 'seg-2', start: 10, duration: 2, mediaStart: 12 }
    ];
    const segmentIndex = createTimelineSegmentIndex(segments, 30);

    try {
      // Frame 148 (~4.93s) inside seg-1 when multi-segment retention is active: unseeked 0.0s stays hidden
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 148 },
            React.createElement(CompositorEngine, {
              videoSrc: 'http://localhost/clip-a.mp4',
              segmentIndex,
              framingIndex,
              volume: 1
            })
          )
        );
      });

      const seg1Seq = container.querySelector(
        '[data-sequence-name="VideoSegment-seg-1"]'
      ) as HTMLElement;
      const seg1Video = seg1Seq.querySelector('video') as HTMLVideoElement;
      const seg1Canvas = seg1Seq.querySelector(
        '[data-testid="compositor-canvas"]'
      ) as HTMLCanvasElement;

      configureMockVideo(seg1Video, {
        currentTime: 0,
        readyState: 2,
        duration: 15,
        paused: true
      });
      drawImageSpy.mockClear();
      act(() => {
        seg1Video.dispatchEvent(new Event('loadeddata'));
      });
      expect(seg1Canvas.style.opacity).toBe('0');
      expect(drawImageSpy).not.toHaveBeenCalled();

      // Aligned seek at 4.94s reveals the canvas immediately
      seg1Video.currentTime = 4.94;
      act(() => {
        seg1Video.dispatchEvent(new Event('seeked'));
      });
      expect(seg1Canvas.style.opacity).toBe('1');
      expect(drawImageSpy).toHaveBeenCalledTimes(2); // 1 foreground blit + 1 retention snapshot

      // Remount near tail of clipped duration (expected 9.99s, duration 9.85s, actual 9.8s) reveals cleanly
      act(() => root.render(null));
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 299 },
            React.createElement(CompositorEngine, {
              videoSrc: 'http://localhost/clip-tail.mp4',
              segmentIndex,
              framingIndex,
              volume: 1
            })
          )
        );
      });
      const tailSeq = container.querySelector(
        '[data-sequence-name="VideoSegment-seg-1"]'
      ) as HTMLElement;
      const tailVideo = tailSeq.querySelector('video') as HTMLVideoElement;
      const tailCanvas = tailSeq.querySelector(
        '[data-testid="compositor-canvas"]'
      ) as HTMLCanvasElement;
      configureMockVideo(tailVideo, {
        currentTime: 9.8,
        readyState: 4,
        duration: 9.85,
        paused: true
      });
      act(() => {
        tailVideo.dispatchEvent(new Event('seeked'));
      });
      expect(tailCanvas.style.opacity).toBe('1');
    } finally {
      act(() => root.unmount());
      container.remove();
      getContextSpy.mockRestore();
    }
  });

  it('retains last composited frame across adjacent segment unmounts, hides on timeline gaps, and resets on videoSrc change', () => {
    const drawImageSpy = vi.fn();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({
        drawImage: drawImageSpy,
        fillRect: vi.fn(),
        save: vi.fn(),
        restore: vi.fn()
      } as unknown as CanvasRenderingContext2D);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const framingIndex = createTimelineFramingIndex({
      isLandscape: false,
      sourceWidth: 1920,
      sourceHeight: 1080,
      cropX: 960
    });
    const segments = [
      { id: 'seg-1', start: 0, duration: 5, mediaStart: 0 },
      { id: 'seg-2', start: 5, duration: 1, mediaStart: 8 },
      { id: 'seg-3', start: 7, duration: 3, mediaStart: 12 }
    ];
    const segmentIndex = createTimelineSegmentIndex(segments, 30);

    const renderScene = (frame: number, src: string) => {
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: frame },
            React.createElement(CompositorEngine, {
              videoSrc: src,
              segmentIndex,
              framingIndex,
              volume: 1
            })
          )
        );
      });
    };

    try {
      renderScene(149, 'http://localhost/clip-a.mp4');
      const retentionCanvas = container.querySelector(
        '[data-testid="timeline-retention-canvas"]'
      ) as HTMLCanvasElement;
      expect(retentionCanvas).toBeTruthy();
      expect(retentionCanvas.style.opacity).toBe('0');

      const seg1Seq = container.querySelector(
        '[data-sequence-name="VideoSegment-seg-1"]'
      ) as HTMLElement;
      const seg1Video = seg1Seq.querySelector('video') as HTMLVideoElement;
      const seg1Canvas = seg1Seq.querySelector(
        '[data-testid="compositor-canvas"]'
      ) as HTMLCanvasElement;
      configureMockVideo(seg1Video, {
        currentTime: 149 / 30,
        readyState: 4,
        paused: true
      });
      act(() => {
        seg1Video.dispatchEvent(new Event('seeked'));
      });
      expect(drawImageSpy).toHaveBeenCalledWith(seg1Canvas, 0, 0, 1080, 1920);
      expect(retentionCanvas.style.opacity).toBe('1');

      // Cut into seg-2 (unmounts seg-1): retains last frame cleanly
      renderScene(150, 'http://localhost/clip-a.mp4');
      expect(
        container.querySelector('[data-sequence-name="VideoSegment-seg-1"]')
      ).toBeNull();
      expect(retentionCanvas.style.opacity).toBe('1');

      // Gap [6s..7s) hides retention canvas
      renderScene(195, 'http://localhost/clip-a.mp4');
      expect(retentionCanvas.style.opacity).toBe('0');

      // Resuming seg-3 at frame 210 shows retained frame until seg-3 reveals
      renderScene(210, 'http://localhost/clip-a.mp4');
      expect(retentionCanvas.style.opacity).toBe('1');

      // Switching source video clears stale retention frame
      renderScene(0, 'http://localhost/clip-b.mp4');
      expect(retentionCanvas.style.opacity).toBe('0');
    } finally {
      act(() => root.unmount());
      container.remove();
      getContextSpy.mockRestore();
    }
  });

  it('skips mounting retention canvas and retention blits when given 0 or 1 coalesced segment', () => {
    const drawImageSpy = vi.fn();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({
        drawImage: drawImageSpy,
        fillRect: vi.fn(),
        save: vi.fn(),
        restore: vi.fn()
      } as unknown as CanvasRenderingContext2D);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const framingIndex = createTimelineFramingIndex({
      isLandscape: false,
      sourceWidth: 1920,
      sourceHeight: 1080,
      cropX: 960
    });

    const renderWithItems = (
      items: Array<{
        id: string;
        start: number;
        duration: number;
        mediaStart: number;
      }>
    ) => {
      const segIdx = createTimelineSegmentIndex(items, 30);
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 10 },
            React.createElement(CompositorEngine, {
              videoSrc: 'http://localhost/single.mp4',
              segmentIndex: segIdx,
              framingIndex,
              volume: 1
            })
          )
        );
      });
    };

    try {
      renderWithItems([]);
      expect(
        container.querySelector('[data-testid="timeline-retention-canvas"]')
      ).toBeNull();
      const emptyVideo = container.querySelector('video') as HTMLVideoElement;
      configureMockVideo(emptyVideo, { currentTime: 10 / 30, paused: true });
      drawImageSpy.mockClear();
      act(() => {
        emptyVideo.dispatchEvent(new Event('seeked'));
      });
      // Only foreground blit, zero retention copy
      expect(drawImageSpy).toHaveBeenCalledTimes(1);

      renderWithItems([
        { id: 'seg-1', start: 0, duration: 5, mediaStart: 0 },
        { id: 'seg-2', start: 5, duration: 5, mediaStart: 5 }
      ]);
      expect(
        container.querySelector('[data-testid="timeline-retention-canvas"]')
      ).toBeNull();
    } finally {
      act(() => root.unmount());
      container.remove();
      getContextSpy.mockRestore();
    }
  });
});
