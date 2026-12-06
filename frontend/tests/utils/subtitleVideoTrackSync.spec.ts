import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const EnvState = {
  fps: 30,
  durationInFrames: 900,
  isRendering: false
};

const FrameContext = React.createContext<number>(0);
const capturedSpringInputs: Array<{ frame: number; fps: number }> = [];

vi.mock('../../../shared/remotion/src/fonts', async () => {
  const actual = await vi.importActual<
    typeof import('../../../shared/remotion/src/fonts')
  >('../../../shared/remotion/src/fonts');
  return {
    ...actual,
    getFont: (name: string) => actual.getFont(name)
  };
});

vi.mock('@remotion/google-fonts/Montserrat', () => ({
  loadFont: () => ({ fontFamily: 'Montserrat' })
}));
vi.mock('@remotion/google-fonts/Outfit', () => ({
  loadFont: () => ({ fontFamily: 'Outfit' })
}));
vi.mock('@remotion/google-fonts/Poppins', () => ({
  loadFont: () => ({ fontFamily: 'Poppins' })
}));
vi.mock('@remotion/google-fonts/Oswald', () => ({
  loadFont: () => ({ fontFamily: 'Oswald' })
}));
vi.mock('@remotion/google-fonts/NotoSans', () => ({
  loadFont: () => ({ fontFamily: 'Noto Sans' })
}));
vi.mock('@remotion/google-fonts/PlusJakartaSans', () => ({
  loadFont: () => ({ fontFamily: 'Plus Jakarta Sans' })
}));
vi.mock('@remotion/google-fonts/SpaceGrotesk', () => ({
  loadFont: () => ({ fontFamily: 'Space Grotesk' })
}));
vi.mock('@remotion/google-fonts/Bangers', () => ({
  loadFont: () => ({ fontFamily: 'Bangers' })
}));

vi.mock('remotion', () => {
  const ReactLib = React;
  return {
    registerRoot: vi.fn(),
    Composition: () => null,
    staticFile: (p: string) => p,
    delayRender: () => 1,
    continueRender: vi.fn(),
    spring: (args: { frame: number; fps: number }) => {
      capturedSpringInputs.push({ frame: args.frame, fps: args.fps });
      return 1;
    },
    interpolate: (_v: number, _i: number[], out: number[]) =>
      Array.isArray(out) ? (out[out.length - 1] ?? 1) : 1,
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
          'data-z-index': String(style?.zIndex ?? ''),
          style: { position: 'absolute', inset: 0, ...style }
        },
        children
      ),
    Sequence: ({
      from = 0,
      durationInFrames = Infinity,
      premountFor = 0,
      layout,
      name,
      children,
      style
    }: {
      from?: number;
      durationInFrames?: number;
      premountFor?: number;
      layout?: 'absolute-fill' | 'none';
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
      const wrapperProps: Record<string, unknown> = {
        'data-sequence-name': name ?? '',
        'data-from': String(from),
        'data-duration': Number.isFinite(durationInFrames)
          ? String(durationInFrames)
          : '',
        'data-layout': layout ?? '',
        'data-premounted': isPremounted ? 'true' : 'false'
      };
      if (layout !== 'none') {
        wrapperProps.style = {
          position: 'absolute',
          inset: 0,
          ...style,
          ...(isPremounted ? { opacity: 0, pointerEvents: 'none' } : {})
        };
      }
      return ReactLib.createElement(
        FrameContext.Provider,
        { value: relFrame },
        ReactLib.createElement('div', wrapperProps, children)
      );
    },
    Video: ReactLib.forwardRef(() => ReactLib.createElement('video')),
    OffthreadVideo: () => ReactLib.createElement('div'),
    Audio: () => ReactLib.createElement('audio'),
    Img: () => null
  };
});

import { YonruClip, type YonruClipProps } from '@yonru/remotion';
import { SubtitleLayoutEngine } from '../../app/utils/subtitleChunker';
import {
  deleteTimelineItemWithRipple,
  mapMediaTimeToTimelineTime,
  resolveActiveVideoMediaTime
} from '../../app/utils/timelineHelpers';
import type { TimelineTrack, TranscriptSegment } from '../../app/types/clipper';

function createCanvasContextTracker() {
  const getContextSpy = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(
      () =>
        ({
          save: vi.fn(),
          restore: vi.fn(),
          fillRect: vi.fn(),
          clearRect: vi.fn(),
          drawImage: vi.fn(),
          fillStyle: '#000',
          filter: 'none',
          imageSmoothingEnabled: true
        }) as unknown as CanvasRenderingContext2D
    );
  return { getContextSpy };
}

describe('Subtitle synchronization with Main Video track segments', () => {
  beforeEach(() => {
    EnvState.fps = 30;
    EnvState.durationInFrames = 900;
    EnvState.isRendering = false;
    capturedSpringInputs.length = 0;
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
  });

  it('hides subtitles on blank timeline before/after moved Main Video block and aligns spring entry in preview & headless render', () => {
    const { getContextSpy } = createCanvasContextTracker();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const props: YonruClipProps = {
      videoPath: 'http://localhost/clip.mp4',
      timelineVideoItems: [{ id: 'v1', start: 4, duration: 10, mediaStart: 0 }],
      words: [
        { start: 0.5, end: 1.5, word: 'HELLO' },
        { start: 4.0, end: 5.5, word: 'LATER' }
      ],
      cropX: 960,
      position: 'bottom',
      fps: 30,
      sourceWidth: 1920,
      sourceHeight: 1080,
      hideSubtitles: false
    };

    try {
      for (const isRendering of [false, true]) {
        EnvState.isRendering = isRendering;

        // Frame 30 (1.0s): blank timeline before Main Video starts at 4.0s
        act(() => {
          root.render(
            React.createElement(
              FrameContext.Provider,
              { value: 30 },
              React.createElement(YonruClip, props)
            )
          );
        });
        expect(container.textContent).not.toContain('HELLO');

        // Frame 119 (3.967s): last blank frame right before Main Video start (frame 120)
        act(() => {
          root.render(
            React.createElement(
              FrameContext.Provider,
              { value: 119 },
              React.createElement(YonruClip, props)
            )
          );
        });
        expect(container.textContent).not.toContain('HELLO');

        // Frame 135 (4.5s): exact entry of HELLO at media 0.5s inside moved block
        capturedSpringInputs.length = 0;
        act(() => {
          root.render(
            React.createElement(
              FrameContext.Provider,
              { value: 135 },
              React.createElement(YonruClip, props)
            )
          );
        });
        expect(container.textContent).toContain('HELLO');
        expect(container.textContent).not.toContain('LATER');
        expect(capturedSpringInputs.length).toBeGreaterThan(0);
        expect(capturedSpringInputs.at(-1)!.frame).toBeCloseTo(0, 5);

        // Frame 420 (14.0s): past end of v1 [4s, 14s)
        act(() => {
          root.render(
            React.createElement(
              FrameContext.Provider,
              { value: 420 },
              React.createElement(YonruClip, props)
            )
          );
        });
        expect(container.textContent).toBe('');
      }
    } finally {
      act(() => root.unmount());
      container.remove();
      getContextSpy.mockRestore();
    }
  });

  it('hides subtitles across blank gaps between split Main Video segments and tracks media time on second block', () => {
    const { getContextSpy } = createCanvasContextTracker();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const props: YonruClipProps = {
      videoPath: 'http://localhost/clip.mp4',
      timelineVideoItems: [
        { id: 'v1', start: 0, duration: 4, mediaStart: 0 },
        { id: 'v2', start: 7, duration: 6, mediaStart: 4 }
      ],
      words: [
        { start: 0.5, end: 2.0, word: 'FIRST' },
        { start: 4.5, end: 6.0, word: 'SECOND' }
      ],
      cropX: 960,
      position: 'bottom',
      fps: 30,
      sourceWidth: 1920,
      sourceHeight: 1080,
      hideSubtitles: false
    };

    try {
      // Frame 30 (1.0s): inside v1 -> media 1.0s
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 30 },
            React.createElement(YonruClip, props)
          )
        );
      });
      expect(container.textContent).toContain('FIRST');

      // Frame 150 (5.0s): blank gap [4s, 7s)
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 150 },
            React.createElement(YonruClip, props)
          )
        );
      });
      expect(container.textContent).toBe('');

      // Frame 240 (8.0s): inside v2 (start=7, mediaStart=4 -> media 5.0s)
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 240 },
            React.createElement(YonruClip, props)
          )
        );
      });
      expect(container.textContent).toContain('SECOND');
      expect(container.textContent).not.toContain('FIRST');
    } finally {
      act(() => root.unmount());
      container.remove();
      getContextSpy.mockRestore();
    }
  });

  it('tracks trimmed mediaStart when Main Video segment is trimmed and moved', () => {
    const { getContextSpy } = createCanvasContextTracker();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const props: YonruClipProps = {
      videoPath: 'http://localhost/clip.mp4',
      timelineVideoItems: [{ id: 'v1', start: 2, duration: 4, mediaStart: 3 }],
      words: [
        { start: 0.2, end: 1.5, word: 'TRIMMED_BEFORE' },
        { start: 3.2, end: 4.5, word: 'TRIMMED_ACTIVE' },
        { start: 7.5, end: 9.0, word: 'TRIMMED_AFTER' }
      ],
      cropX: 960,
      position: 'bottom',
      fps: 30,
      sourceWidth: 1920,
      sourceHeight: 1080,
      hideSubtitles: false
    };

    try {
      // Frame 30 (1.0s): blank before v1
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 30 },
            React.createElement(YonruClip, props)
          )
        );
      });
      expect(container.textContent).toBe('');

      // Frame 75 (2.5s): inside v1 -> media 3 + (2.5 - 2) = 3.5s
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 75 },
            React.createElement(YonruClip, props)
          )
        );
      });
      expect(container.textContent).toContain('TRIMMED_ACTIVE');
      expect(container.textContent).not.toContain('TRIMMED_BEFORE');
      expect(container.textContent).not.toContain('TRIMMED_AFTER');

      // Frame 180 (6.0s): past end of v1 [2s, 6s)
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 180 },
            React.createElement(YonruClip, props)
          )
        );
      });
      expect(container.textContent).toBe('');
    } finally {
      act(() => root.unmount());
      container.remove();
      getContextSpy.mockRestore();
    }
  });

  it('respects Cover Slide intro offset combined with moved Main Video segment and keeps empty video track fallback intact', () => {
    const { getContextSpy } = createCanvasContextTracker();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const coverProps: YonruClipProps = {
      videoPath: 'http://localhost/clip.mp4',
      coverEnabled: true,
      coverDuration: 2,
      coverImagePath: 'cover.jpg',
      timelineVideoItems: [{ id: 'v1', start: 4, duration: 10, mediaStart: 0 }],
      words: [{ start: 0.5, end: 1.5, word: 'HELLO' }],
      cropX: 960,
      position: 'bottom',
      fps: 30,
      sourceWidth: 1920,
      sourceHeight: 1080,
      hideSubtitles: false
    };

    try {
      // Frame 30 (1.0s): inside Cover Slide -> no subtitle
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 30 },
            React.createElement(YonruClip, coverProps)
          )
        );
      });
      expect(container.textContent).toBe('');

      // Frame 90 (3.0s = 1.0s into blank MainVideo timeline before v1 at 4.0s)
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 90 },
            React.createElement(YonruClip, coverProps)
          )
        );
      });
      expect(container.textContent).toBe('');

      // Frame 195 (6.5s = 4.5s MainVideo -> 0.5s into v1)
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 195 },
            React.createElement(YonruClip, coverProps)
          )
        );
      });
      expect(container.textContent).toContain('HELLO');

      // Empty timelineVideoItems fallback keeps showing raw words at 1.0s
      act(() => {
        root.render(
          React.createElement(
            FrameContext.Provider,
            { value: 30 },
            React.createElement(YonruClip, {
              ...coverProps,
              coverEnabled: false,
              coverDuration: 0,
              coverImagePath: undefined,
              timelineVideoItems: []
            })
          )
        );
      });
      expect(container.textContent).toContain('HELLO');
    } finally {
      act(() => root.unmount());
      container.remove();
      getContextSpy.mockRestore();
    }
  });

  it('keeps subtitles synchronized after ripple delete + moving remaining Main Video segments (with and without word timings)', () => {
    const { getContextSpy } = createCanvasContextTracker();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const baseTracks: TimelineTrack[] = [
      {
        id: 'video',
        name: 'Main Video',
        type: 'video',
        items: [
          { id: 'v1', start: 0, duration: 5, mediaStart: 0 },
          { id: 'v2', start: 5, duration: 5, mediaStart: 5 },
          { id: 'v3', start: 10, duration: 5, mediaStart: 10 }
        ]
      }
    ];

    const transcriptWithWords: TranscriptSegment[] = [
      {
        id: 's1',
        start: 1,
        duration: 2,
        text: 'alpha one',
        words: [
          { text: 'alpha', start: 1, duration: 1, end: 2 },
          { text: 'one', start: 2, duration: 1, end: 3 }
        ]
      },
      {
        id: 's2',
        start: 6,
        duration: 2,
        text: 'cut middle',
        words: [
          { text: 'cut', start: 6, duration: 1, end: 7 },
          { text: 'middle', start: 7, duration: 1, end: 8 }
        ]
      },
      {
        id: 's3',
        start: 11,
        duration: 2,
        text: 'omega tail',
        words: [
          { text: 'omega', start: 11, duration: 1, end: 12 },
          { text: 'tail', start: 12, duration: 1, end: 13 }
        ]
      }
    ];

    const transcriptWithoutWords: TranscriptSegment[] = [
      { id: 's1', start: 1, duration: 2, text: 'alpha' },
      { id: 's2', start: 6, duration: 2, text: 'cut middle' },
      { id: 's3', start: 11, duration: 2, text: 'omega' }
    ];

    try {
      for (const transcript of [transcriptWithWords, transcriptWithoutWords]) {
        const ripple = deleteTimelineItemWithRipple(
          JSON.parse(JSON.stringify(baseTracks)),
          JSON.parse(JSON.stringify(transcript)),
          { id: 'v2', start: 5, duration: 5, mediaStart: 5 },
          'video',
          12,
          false,
          0
        );

        // After ripple, v3 moved to start=5 (mediaStart=10). Now drag v3 right by +5s -> start=10
        const v3 = ripple.updatedTracks[0]!.items.find(i => i.id === 'v3')!;
        v3.start += 5;

        const { wordsData, allWordTimings } =
          SubtitleLayoutEngine.extractRemotionProps(
            ripple.updatedTranscript,
            'word',
            0
          );

        const props: YonruClipProps = {
          videoPath: 'http://localhost/clip.mp4',
          timelineVideoItems: ripple.updatedTracks[0]!.items,
          words: wordsData,
          wordTimings: allWordTimings,
          cropX: 960,
          position: 'bottom',
          fps: 30,
          sourceWidth: 1920,
          sourceHeight: 1080,
          hideSubtitles: false
        };

        // Frame 210 (7.0s): inside blank gap [5s, 10s) after moving v3 -> no subtitle
        act(() => {
          root.render(
            React.createElement(
              FrameContext.Provider,
              { value: 210 },
              React.createElement(YonruClip, props)
            )
          );
        });
        expect(container.textContent).toBe('');

        // Frame 345 (11.5s): v3 start=10, mediaStart=10 -> media 11.5s -> omega
        act(() => {
          root.render(
            React.createElement(
              FrameContext.Provider,
              { value: 345 },
              React.createElement(YonruClip, props)
            )
          );
        });
        expect(container.textContent).toContain('omega');
      }
    } finally {
      act(() => root.unmount());
      container.remove();
      getContextSpy.mockRestore();
    }
  });

  it('splits overlapping s.words cleanly during ripple delete without retaining words from deleted window', () => {
    const tracks: TimelineTrack[] = [
      {
        id: 'video',
        name: 'Main Video',
        type: 'video',
        items: [
          { id: 'v1', start: 0, duration: 5, mediaStart: 0 },
          { id: 'v2', start: 5, duration: 5, mediaStart: 5 },
          { id: 'v3', start: 10, duration: 5, mediaStart: 10 }
        ]
      }
    ];
    const overlappingTranscript: TranscriptSegment[] = [
      {
        id: 's-overlap',
        start: 3,
        duration: 9,
        text: 'keep1 cut1 keep2',
        words: [
          { text: 'keep1', start: 3, duration: 1.5, end: 4.5 },
          { text: 'cut1', start: 6, duration: 2, end: 8 },
          { text: 'keep2', start: 10.5, duration: 1.5, end: 12 }
        ]
      }
    ];

    const ripple = deleteTimelineItemWithRipple(
      tracks,
      overlappingTranscript,
      { id: 'v2', start: 5, duration: 5, mediaStart: 5 },
      'video',
      6,
      false,
      0
    );

    expect(ripple.updatedTranscript).toHaveLength(2);
    expect(ripple.updatedTranscript[0].text).toBe('keep1');
    expect(ripple.updatedTranscript[0].words?.map((w: any) => w.text)).toEqual([
      'keep1'
    ]);
    expect(ripple.updatedTranscript[1].text).toBe('keep2');
    expect(ripple.updatedTranscript[1].start).toBeCloseTo(5.5, 5);
    expect(ripple.updatedTranscript[1].mediaStart).toBeCloseTo(10.5, 5);
    expect(ripple.updatedTranscript[1].words?.map((w: any) => w.text)).toEqual([
      'keep2'
    ]);
    expect(ripple.updatedTranscript[1].words?.[0]?.mediaStart).toBeCloseTo(
      10.5,
      5
    );
  });

  it('maps between global timeline time and active Main Video media time via pure helpers', () => {
    const tracks: TimelineTrack[] = [
      {
        id: 'video',
        name: 'Main Video',
        type: 'video',
        items: [
          { id: 'v1', start: 2, duration: 4, mediaStart: 3 },
          { id: 'v2', start: 8, duration: 5, mediaStart: 7 }
        ]
      }
    ];

    // Cover slide (2s): during cover -> null; blank [2..4s) -> null
    expect(resolveActiveVideoMediaTime(1.0, true, 2, tracks)).toBeNull();
    expect(resolveActiveVideoMediaTime(3.0, true, 2, tracks)).toBeNull();
    // Active v1 at relTime=2.5 (global=4.5) -> media 3.5
    expect(resolveActiveVideoMediaTime(4.5, true, 2, tracks)).toBeCloseTo(
      3.5,
      5
    );
    // Middle blank gap relTime=7.0 (global=9.0) -> null
    expect(resolveActiveVideoMediaTime(9.0, true, 2, tracks)).toBeNull();
    // Active v2 at relTime=9.5 (global=11.5) -> media 8.5
    expect(resolveActiveVideoMediaTime(11.5, true, 2, tracks)).toBeCloseTo(
      8.5,
      5
    );
    // Past end relTime=14.0 (global=16.0) -> null
    expect(resolveActiveVideoMediaTime(16.0, true, 2, tracks)).toBeNull();
    // Empty video track falls back to relTime
    expect(resolveActiveVideoMediaTime(3.5, true, 2, [])).toBeCloseTo(1.5, 5);

    // Reverse mapping from mediaTime back to global timeline coordinates
    expect(mapMediaTimeToTimelineTime(3.5, true, 2, tracks)).toBeCloseTo(
      4.5,
      5
    );
    expect(mapMediaTimeToTimelineTime(8.5, true, 2, tracks)).toBeCloseTo(
      11.5,
      5
    );
    expect(mapMediaTimeToTimelineTime(1.5, false, 0, [])).toBeCloseTo(1.5, 5);

    // In-place item mutations on the same video array must invalidate cached lookup bounds
    const videoItems = tracks[0]!.items;
    videoItems[0]!.start = 1;
    videoItems[0]!.mediaStart = 20;
    expect(resolveActiveVideoMediaTime(4.5, true, 2, tracks)).toBeCloseTo(
      21.5,
      5
    );
    expect(mapMediaTimeToTimelineTime(21.5, true, 2, tracks)).toBeCloseTo(
      4.5,
      5
    );
  });
});
