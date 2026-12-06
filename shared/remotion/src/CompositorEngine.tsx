/** @jsxImportSource react */
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef
} from 'react';
import {
  AbsoluteFill,
  OffthreadVideo,
  Sequence,
  Video,
  useCurrentFrame,
  useRemotionEnvironment,
  type OnVideoFrame
} from 'remotion';
import { usePreviewMediaCallbacks } from './PreviewMediaContext';
import {
  TimelineFrameRetention,
  isInitialDecoderFrameAligned,
  useFrameRetention
} from './TimelineFrameRetention';
import type {
  TimelineFramingIndex,
  TimelineSegmentIndex
} from './TimelineFramingIndex';
import { blitVideoFrameToCanvas, type BlitBlurSurface } from './compositorBlit';

export type MainVideoVolume = number | ((mainVideoFrame: number) => number);

export interface CompositorEngineProps {
  videoSrc: string;
  segmentIndex: TimelineSegmentIndex;
  framingIndex: TimelineFramingIndex;
  volume: MainVideoVolume;
  landscapeBackground?: 'black' | 'blur';
  landscapeBlurRadius?: number;
  landscapeDarkness?: number;
}

const OVERFLOW_HIDDEN_STYLE: React.CSSProperties = { overflow: 'hidden' };
const Z_INDEX_1_STYLE: React.CSSProperties = { zIndex: 1 };
const Z_INDEX_1_OVERFLOW_HIDDEN_STYLE: React.CSSProperties = {
  zIndex: 1,
  overflow: 'hidden'
};

const PREVIEW_HIDDEN_VIDEO_STYLE: React.CSSProperties = {
  position: 'absolute',
  top: 0,
  left: 0,
  width: '100%',
  height: '100%',
  opacity: 0.001,
  pointerEvents: 'none',
  zIndex: -1
};

const HEADLESS_HIDDEN_VIDEO_STYLE: React.CSSProperties = {
  position: 'absolute',
  top: 0,
  left: 0,
  width: '1px',
  height: '1px',
  opacity: 0.001,
  pointerEvents: 'none',
  zIndex: -1
};

interface LandscapeTreatmentConfig {
  readonly background: 'black' | 'blur';
  readonly blurRadius: number;
  readonly darkness: number;
}

interface HeadlessRenderSnapshot {
  mediaTime: number;
  framingIndex: TimelineFramingIndex;
  landscape: LandscapeTreatmentConfig;
}

interface SegmentDriverSharedProps {
  videoSrc: string;
  volume: number | ((localFrame: number) => number);
  mediaStartFrame?: number;
  durationFrames?: number;
  fps: number;
  framingIndex: TimelineFramingIndex;
  landscape: LandscapeTreatmentConfig;
}

interface HeadlessDriverProps extends SegmentDriverSharedProps {
  segmentIndex: TimelineSegmentIndex;
}

interface PreviewVideoDriverProps extends SegmentDriverSharedProps {
  isActive: boolean;
}

interface PreviewSegmentSlotProps extends SegmentDriverSharedProps {
  segmentId: string | number;
  startFrame: number;
  endFrame: number;
}

function getCompositorCanvasStyle(
  containerWidth: number,
  containerHeight: number
): React.CSSProperties {
  return {
    position: 'absolute',
    top: 0,
    left: 0,
    width: `${containerWidth}px`,
    height: `${containerHeight}px`,
    pointerEvents: 'none',
    zIndex: 1
  };
}

function useCompositorCanvasSurface(
  onCanvasAttach?: (el: HTMLCanvasElement) => void
) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const blurSurfaceRef = useRef<BlitBlurSurface>({ canvas: null, ctx: null });

  const setCanvasRef = useCallback(
    (el: HTMLCanvasElement | null) => {
      if (canvasRef.current !== el) {
        canvasRef.current = el;
        ctxRef.current = el ? el.getContext('2d', { alpha: false }) : null;
      }
      if (el && onCanvasAttach) {
        onCanvasAttach(el);
      }
    },
    [onCanvasAttach]
  );

  useEffect(() => {
    return () => {
      blurSurfaceRef.current = { canvas: null, ctx: null };
    };
  }, []);

  return { canvasRef, ctxRef, blurSurfaceRef, setCanvasRef };
}

function resolveSegmentVolume(
  volume: MainVideoVolume,
  segmentStartFrame: number
): number | ((localFrame: number) => number) {
  if (typeof volume !== 'function') {
    return volume;
  }
  if (segmentStartFrame === 0) {
    return volume;
  }
  return (localFrame: number) => volume(segmentStartFrame + localFrame);
}

/**
 * Headless export driver: always mounts 1x <OffthreadVideo> per active segment and
 * blits each decoded frame onto the Canvas 2D surface inside onVideoFrame before continueRender.
 */
const HeadlessOffthreadDriver: React.FC<HeadlessDriverProps> = React.memo(
  ({
    videoSrc,
    volume,
    mediaStartFrame,
    durationFrames,
    fps,
    segmentIndex,
    framingIndex,
    landscape
  }) => {
    const localFrame = useCurrentFrame();
    const viewport = framingIndex.viewport;
    const mediaTime =
      mediaStartFrame !== undefined
        ? (mediaStartFrame + Math.max(0, localFrame)) / fps
        : segmentIndex.resolveMediaTime(localFrame);

    const { canvasRef, ctxRef, blurSurfaceRef, setCanvasRef } =
      useCompositorCanvasSurface();

    // Read by the referentially stable onVideoFrame callback without triggering Img.js re-decodes
    const snapshotRef = useRef<HeadlessRenderSnapshot>({
      mediaTime,
      framingIndex,
      landscape
    });
    snapshotRef.current = {
      mediaTime,
      framingIndex,
      landscape
    };

    const handleVideoFrame = useCallback<OnVideoFrame>(frame => {
      const canvas = canvasRef.current;
      if (!canvas) {
        return;
      }
      const ctx =
        ctxRef.current ??
        (ctxRef.current = canvas.getContext('2d', { alpha: false }));
      if (!ctx) {
        return;
      }
      const snap = snapshotRef.current;
      const framing = snap.framingIndex.computeFraming(snap.mediaTime);
      blitVideoFrameToCanvas({
        ctx,
        source: frame,
        viewport: snap.framingIndex.viewport,
        framing,
        landscapeBackground: snap.landscape.background,
        landscapeBlurRadius: snap.landscape.blurRadius,
        landscapeDarkness: snap.landscape.darkness,
        blurSurface: blurSurfaceRef.current
      });
    }, []);

    return (
      <AbsoluteFill style={OVERFLOW_HIDDEN_STYLE}>
        <canvas
          ref={setCanvasRef}
          data-testid="compositor-canvas"
          width={viewport.containerWidth}
          height={viewport.containerHeight}
          style={getCompositorCanvasStyle(
            viewport.containerWidth,
            viewport.containerHeight
          )}
        />
        <OffthreadVideo
          src={videoSrc}
          volume={volume}
          muted={volume === 0}
          startFrom={mediaStartFrame}
          endAt={
            durationFrames ? (mediaStartFrame ?? 0) + durationFrames : undefined
          }
          onVideoFrame={handleVideoFrame}
          style={HEADLESS_HIDDEN_VIDEO_STYLE}
        />
      </AbsoluteFill>
    );
  }
);
HeadlessOffthreadDriver.displayName = 'HeadlessOffthreadDriver';

/**
 * Interactive preview driver: preserves single-decoder <Video> playback with rVFC PTS authority,
 * seeking guard, premount 1-frame gating, cut-boundary frame retention, and PreviewMediaContext events.
 */
const PreviewVideoDriver: React.FC<PreviewVideoDriverProps> = React.memo(
  ({
    videoSrc,
    volume,
    mediaStartFrame,
    durationFrames,
    fps,
    framingIndex,
    landscape,
    isActive
  }) => {
    const frame = useCurrentFrame();
    const frameRef = useRef<number>(frame);
    frameRef.current = frame;

    const viewport = framingIndex.viewport;
    const videoRef = useRef<HTMLVideoElement>(null);
    const lastValidCanvasRef = useRef<HTMLCanvasElement | null>(null);

    const isActiveRef = useRef<boolean>(isActive);
    isActiveRef.current = isActive;

    const frameRetention = useFrameRetention();
    const hasRetention = Boolean(frameRetention);
    const frameRetentionRef = useRef(frameRetention);
    frameRetentionRef.current = frameRetention;

    const hasRenderedValidFrameRef = useRef<boolean>(false);
    const mountFallbackUnlockedRef = useRef<boolean>(false);
    const lastVideoSrcRef = useRef<string>(videoSrc);

    const previewMedia = usePreviewMediaCallbacks();
    const previewMediaRef = useRef(previewMedia);
    previewMediaRef.current = previewMedia;
    const prevMediaSrcRef = useRef<string | null>(null);

    if (lastVideoSrcRef.current !== videoSrc) {
      lastVideoSrcRef.current = videoSrc;
      hasRenderedValidFrameRef.current = false;
      mountFallbackUnlockedRef.current = false;
      lastValidCanvasRef.current = null;
    }

    const syncInitialCanvasOpacity = useCallback((el: HTMLCanvasElement) => {
      el.style.opacity =
        frameRetentionRef.current && !hasRenderedValidFrameRef.current
          ? '0'
          : '1';
    }, []);

    const { canvasRef, ctxRef, blurSurfaceRef, setCanvasRef } =
      useCompositorCanvasSurface(syncInitialCanvasOpacity);

    const draw = useCallback(
      (force: boolean = false, explicitMediaTime?: number) => {
        // Gate inactive premounted segments after priming 1 initial canvas frame
        if (!isActiveRef.current && hasRenderedValidFrameRef.current) {
          return;
        }

        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!video || !canvas || video.readyState < 2) {
          return;
        }

        if (!force && video.seeking) {
          return;
        }

        if (frameRetentionRef.current && !hasRenderedValidFrameRef.current) {
          const expectedMediaTime =
            ((mediaStartFrame ?? 0) + frameRef.current) / fps;
          if (
            !isInitialDecoderFrameAligned({
              currentTime: Number.isFinite(video.currentTime)
                ? video.currentTime
                : 0,
              expectedMediaTime,
              duration: video.duration,
              paused: video.paused,
              fallbackUnlocked: mountFallbackUnlockedRef.current
            })
          ) {
            return;
          }
        }

        const ctx =
          ctxRef.current ??
          (ctxRef.current = canvas.getContext('2d', { alpha: false }));
        if (!ctx) {
          return;
        }

        const currentTime =
          typeof explicitMediaTime === 'number' &&
          !Number.isNaN(explicitMediaTime) &&
          explicitMediaTime >= 0
            ? explicitMediaTime
            : !Number.isNaN(video.currentTime) && video.currentTime > 0
              ? video.currentTime
              : ((mediaStartFrame ?? 0) + frameRef.current) / fps;

        const framing = framingIndex.computeFraming(currentTime);
        const didDrawFrame = blitVideoFrameToCanvas({
          ctx,
          source: video,
          viewport,
          framing,
          landscapeBackground: landscape.background,
          landscapeBlurRadius: landscape.blurRadius,
          landscapeDarkness: landscape.darkness,
          blurSurface: blurSurfaceRef.current
        });

        if (didDrawFrame) {
          lastValidCanvasRef.current = canvas;
          if (!hasRenderedValidFrameRef.current) {
            hasRenderedValidFrameRef.current = true;
            canvas.style.opacity = '1';
          }
          if (isActiveRef.current && (force || video.paused)) {
            frameRetentionRef.current?.(canvas);
          }
        }
      },
      [viewport, framingIndex, landscape, mediaStartFrame, fps]
    );

    const drawRef = useRef(draw);
    drawRef.current = draw;

    useLayoutEffect(() => {
      const el = canvasRef.current;
      if (!el) {
        return;
      }
      el.style.opacity =
        frameRetentionRef.current && !hasRenderedValidFrameRef.current
          ? '0'
          : '1';
    }, [videoSrc, hasRetention]);

    useLayoutEffect(() => {
      if (!isActive) {
        return;
      }
      if (hasRenderedValidFrameRef.current) {
        drawRef.current(false);
      }
      return () => {
        const lastCanvas = lastValidCanvasRef.current ?? canvasRef.current;
        if (hasRenderedValidFrameRef.current && lastCanvas) {
          frameRetentionRef.current?.(lastCanvas);
        }
      };
    }, [isActive]);

    useEffect(() => {
      if (
        !isActive ||
        !frameRetentionRef.current ||
        hasRenderedValidFrameRef.current
      ) {
        return;
      }
      const timer = setTimeout(() => {
        if (!hasRenderedValidFrameRef.current) {
          mountFallbackUnlockedRef.current = true;
          drawRef.current(true);
        }
      }, 180);
      return () => clearTimeout(timer);
    }, [isActive, videoSrc, hasRetention]);

    useLayoutEffect(() => {
      const video = videoRef.current;
      if (!video) {
        return;
      }

      if (video.seeking) {
        let cancelled = false;
        const onSeeked = () => {
          if (!cancelled) {
            drawRef.current(true);
          }
        };
        video.addEventListener('seeked', onSeeked, { once: true });
        const timer = setTimeout(() => {
          if (!cancelled) {
            drawRef.current(true);
          }
        }, 150);
        return () => {
          cancelled = true;
          video.removeEventListener('seeked', onSeeked);
          clearTimeout(timer);
        };
      }

      // During active playback, requestVideoFrameCallback holds exclusive PTS draw authority
      if (!video.paused && !video.seeking) {
        return;
      }

      draw(false);
    }, [frame, draw]);

    useEffect(() => {
      const video = videoRef.current;
      if (!video) {
        return;
      }

      const isSrcSwitch =
        prevMediaSrcRef.current !== null &&
        prevMediaSrcRef.current !== videoSrc;
      prevMediaSrcRef.current = videoSrc;

      let metadataReported = false;
      let readyReported = false;

      const reportMetadata = () => {
        const width = video.videoWidth || 0;
        const height = video.videoHeight || 0;
        const duration =
          Number.isFinite(video.duration) && video.duration > 0
            ? video.duration
            : 0;
        if (width <= 0 && height <= 0 && duration <= 0) {
          return;
        }
        metadataReported = true;
        previewMediaRef.current?.onMediaMetadata?.({ width, height, duration });
      };

      const reportReady = () => {
        if (readyReported) {
          return;
        }
        readyReported = true;
        previewMediaRef.current?.onMediaReady?.();
      };

      const onLoadedMetadata = () => {
        reportMetadata();
      };
      const onMediaReadyEvent = () => {
        if (!metadataReported) {
          reportMetadata();
        }
        reportReady();
      };

      video.addEventListener('loadedmetadata', onLoadedMetadata);
      video.addEventListener('loadeddata', onMediaReadyEvent);
      video.addEventListener('canplay', onMediaReadyEvent);

      const srcAlreadyMatches =
        !isSrcSwitch ||
        (Boolean(video.currentSrc) && video.currentSrc === video.src);
      if (srcAlreadyMatches) {
        if (video.readyState >= 1) {
          reportMetadata();
        }
        if (video.readyState >= 2) {
          reportReady();
        }
      }

      return () => {
        video.removeEventListener('loadedmetadata', onLoadedMetadata);
        video.removeEventListener('loadeddata', onMediaReadyEvent);
        video.removeEventListener('canplay', onMediaReadyEvent);
      };
    }, [videoSrc]);

    useEffect(() => {
      const video = videoRef.current;
      if (!video) {
        return;
      }

      const handleSeeked = () => drawRef.current(true, video.currentTime);
      const handleTimeUpdate = () => {
        if (!video.paused && !video.seeking) {
          return;
        }
        drawRef.current(false, video.currentTime);
      };
      const handleLoadedData = () => drawRef.current();

      video.addEventListener('seeked', handleSeeked);
      video.addEventListener('timeupdate', handleTimeUpdate);
      video.addEventListener('loadeddata', handleLoadedData);

      return () => {
        video.removeEventListener('seeked', handleSeeked);
        video.removeEventListener('timeupdate', handleTimeUpdate);
        video.removeEventListener('loadeddata', handleLoadedData);
      };
    }, []);

    useEffect(() => {
      const video = videoRef.current;
      if (
        !video ||
        !('requestVideoFrameCallback' in video) ||
        typeof video.requestVideoFrameCallback !== 'function'
      ) {
        return;
      }

      let callbackId = 0;
      let isMounted = true;

      const onFrame = (
        _now: DOMHighResTimeStamp,
        metadata: VideoFrameCallbackMetadata
      ) => {
        if (!isMounted) {
          return;
        }
        const mediaTime =
          metadata && typeof metadata.mediaTime === 'number'
            ? metadata.mediaTime
            : undefined;
        drawRef.current(false, mediaTime);
        callbackId = video.requestVideoFrameCallback(onFrame);
      };

      callbackId = video.requestVideoFrameCallback(onFrame);

      return () => {
        isMounted = false;
        if (
          callbackId &&
          'cancelVideoFrameCallback' in video &&
          typeof video.cancelVideoFrameCallback === 'function'
        ) {
          video.cancelVideoFrameCallback(callbackId);
        }
      };
    }, []);

    return (
      <div style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
        <Video
          ref={videoRef}
          src={videoSrc}
          volume={volume}
          crossOrigin="anonymous"
          startFrom={mediaStartFrame}
          endAt={
            durationFrames ? (mediaStartFrame ?? 0) + durationFrames : undefined
          }
          style={PREVIEW_HIDDEN_VIDEO_STYLE}
        />
        <canvas
          ref={setCanvasRef}
          data-testid="compositor-canvas"
          width={viewport.containerWidth}
          height={viewport.containerHeight}
          style={getCompositorCanvasStyle(
            viewport.containerWidth,
            viewport.containerHeight
          )}
        />
      </div>
    );
  }
);
PreviewVideoDriver.displayName = 'PreviewVideoDriver';

const PreviewSegmentSlot: React.FC<PreviewSegmentSlotProps> = React.memo(
  ({
    segmentId,
    startFrame,
    endFrame,
    durationFrames,
    mediaStartFrame,
    fps,
    videoSrc,
    volume,
    framingIndex,
    landscape
  }) => {
    // Evaluate outside <Sequence premountFor> because Remotion freezes useCurrentFrame() at 0 while premounted
    const mainVideoFrame = useCurrentFrame();
    const isSegmentActive =
      mainVideoFrame >= startFrame && mainVideoFrame < endFrame;
    const premountFrames =
      startFrame > 0 ? Math.min(Math.round(fps * 1.5), startFrame) : 0;

    return (
      <Sequence
        from={startFrame}
        durationInFrames={durationFrames}
        premountFor={premountFrames > 0 ? premountFrames : undefined}
        name={`VideoSegment-${segmentId}`}
        style={Z_INDEX_1_STYLE}
      >
        <AbsoluteFill style={OVERFLOW_HIDDEN_STYLE}>
          <PreviewVideoDriver
            videoSrc={videoSrc}
            volume={volume}
            mediaStartFrame={mediaStartFrame}
            durationFrames={durationFrames}
            fps={fps}
            framingIndex={framingIndex}
            landscape={landscape}
            isActive={isSegmentActive}
          />
        </AbsoluteFill>
      </Sequence>
    );
  }
);
PreviewSegmentSlot.displayName = 'PreviewSegmentSlot';

/**
 * Unified single-decoder Compositor Engine orchestrating Timeline Video Segments across both
 * interactive editor preview (<Video>) and headless MP4 export (<OffthreadVideo onVideoFrame>).
 */
const CompositorEngineInner: React.FC<CompositorEngineProps> = ({
  videoSrc,
  segmentIndex,
  framingIndex,
  volume,
  landscapeBackground = 'black',
  landscapeBlurRadius = 25,
  landscapeDarkness = 35
}) => {
  const { isRendering } = useRemotionEnvironment();
  const viewport = framingIndex.viewport;
  const fps = segmentIndex.fps;

  const landscape = useMemo<LandscapeTreatmentConfig>(
    () => ({
      background: landscapeBackground,
      blurRadius: landscapeBlurRadius,
      darkness: landscapeDarkness
    }),
    [landscapeBackground, landscapeBlurRadius, landscapeDarkness]
  );

  const segmentVolumes = useMemo(
    () =>
      segmentIndex.windows.map(({ window }) =>
        resolveSegmentVolume(volume, window.startFrame)
      ),
    [segmentIndex, volume]
  );

  // Guard after hooks so dynamic transitions between empty-invalid and valid segments preserve hook order
  if (segmentIndex.windows.length === 0 && segmentIndex.hasRawItems) {
    return null;
  }

  if (isRendering) {
    if (segmentIndex.windows.length > 0) {
      return (
        <>
          {segmentIndex.windows.map(({ segment, window }, idx) => (
            <Sequence
              key={segment.id ?? `seg-${idx}`}
              from={window.startFrame}
              durationInFrames={window.durationFrames}
              name={`VideoSegment-${segment.id ?? idx}`}
              style={Z_INDEX_1_STYLE}
            >
              <HeadlessOffthreadDriver
                videoSrc={videoSrc}
                volume={segmentVolumes[idx] ?? volume}
                mediaStartFrame={window.mediaStartFrame}
                durationFrames={window.durationFrames}
                fps={fps}
                segmentIndex={segmentIndex}
                framingIndex={framingIndex}
                landscape={landscape}
              />
            </Sequence>
          ))}
        </>
      );
    }

    return (
      <AbsoluteFill style={Z_INDEX_1_OVERFLOW_HIDDEN_STYLE}>
        <HeadlessOffthreadDriver
          videoSrc={videoSrc}
          volume={volume}
          fps={fps}
          segmentIndex={segmentIndex}
          framingIndex={framingIndex}
          landscape={landscape}
        />
      </AbsoluteFill>
    );
  }

  return (
    <TimelineFrameRetention
      videoSrc={videoSrc}
      width={viewport.containerWidth}
      height={viewport.containerHeight}
      fps={fps}
      segmentIndex={segmentIndex}
    >
      {segmentIndex.windows.length > 0 ? (
        segmentIndex.windows.map(({ segment, window }, idx) => (
          <PreviewSegmentSlot
            key={segment.id ?? `seg-${idx}`}
            segmentId={segment.id ?? idx}
            startFrame={window.startFrame}
            endFrame={window.endFrame}
            durationFrames={window.durationFrames}
            mediaStartFrame={window.mediaStartFrame}
            fps={fps}
            videoSrc={videoSrc}
            volume={segmentVolumes[idx] ?? volume}
            framingIndex={framingIndex}
            landscape={landscape}
          />
        ))
      ) : (
        <AbsoluteFill style={Z_INDEX_1_OVERFLOW_HIDDEN_STYLE}>
          <PreviewVideoDriver
            videoSrc={videoSrc}
            volume={volume}
            fps={fps}
            framingIndex={framingIndex}
            landscape={landscape}
            isActive={true}
          />
        </AbsoluteFill>
      )}
    </TimelineFrameRetention>
  );
};

export const CompositorEngine = React.memo(CompositorEngineInner);
CompositorEngine.displayName = 'CompositorEngine';
