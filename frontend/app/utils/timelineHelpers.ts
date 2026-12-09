import {
  clampUnitVolume,
  getOrCreateCropMapIndex,
  getOrCreateTimelineSegmentIndex
} from '@yonru/remotion/TimelineFramingIndex';
import type {
  AudioLibraryItem,
  CropMapPoint,
  QuickEndTargetOption,
  QuickEndTargetParams,
  QuickEndTargetsResult,
  TimelineTrack,
  TimelineTrackItem,
  TimelineTrackType,
  TranscriptSegment
} from '../types/clipper';

export type TimelineItem = TimelineTrackItem;
export type TrackRef =
  TimelineTrack | { id?: string; type?: string } | string | undefined | null;

export interface RulerTick {
  pos: number;
  major: boolean;
  label: string | null;
}

export interface RulerTickRange {
  startSec?: number;
  endSec?: number;
  startPx?: number;
  endPx?: number;
}

export function resolveCoverOffsetSec(
  coverEnabled?: boolean,
  coverDuration?: number
): number {
  return coverEnabled ? Math.max(0, Number(coverDuration) || 0) : 0;
}

/** Clamp an item volume scalar to [0, 1] rounded to 1% steps, falling back to fallback (default 1). */
export function clampMediaVolume(value: unknown, fallback: number = 1): number {
  return Math.round(clampUnitVolume(value, fallback) * 100) / 100;
}

export function resolveTrackType(track: TrackRef): TimelineTrackType | null {
  if (!track) return null;
  if (typeof track === 'string') {
    if (track === 'video') return 'video';
    if (track === 'audio' || track.startsWith('audio-')) return 'audio';
    if (track === 'text' || track.startsWith('text-')) return 'text';
    if (track === 'image' || track.startsWith('image-')) return 'image';
    return null;
  }
  if (
    track.type === 'video' ||
    track.type === 'audio' ||
    track.type === 'text' ||
    track.type === 'image'
  ) {
    return track.type;
  }
  if (typeof track.id === 'string') {
    return resolveTrackType(track.id);
  }
  return null;
}

export function isAudioTrack(track: TrackRef): boolean {
  return resolveTrackType(track) === 'audio';
}

export function isTextTrack(track: TrackRef): boolean {
  return resolveTrackType(track) === 'text';
}

export function isImageTrack(track: TrackRef): boolean {
  return resolveTrackType(track) === 'image';
}

export function isVideoTrack(track: TrackRef): boolean {
  return resolveTrackType(track) === 'video';
}

export function findVideoTrack(
  tracks: ReadonlyArray<TimelineTrack> | undefined | null
): TimelineTrack | undefined {
  return tracks?.find(t => isVideoTrack(t));
}

export function findTrackByItemId(
  tracks: ReadonlyArray<TimelineTrack> | undefined | null,
  itemId: string
): TimelineTrack | undefined {
  return tracks?.find(t => t.items?.some(i => i.id === itemId));
}

export function createDefaultTimelineTracks(): TimelineTrack[] {
  return [
    { id: 'text', name: 'Text 1', type: 'text', items: [] },
    { id: 'image', name: 'Image 1', type: 'image', items: [] },
    { id: 'video', name: 'Main Video', type: 'video', items: [] },
    { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
  ];
}

const LAYER_TRACK_DEFAULTS = {
  text: { legacyName: 'Text layers', prefix: 'Text', flag: 'hidden' },
  image: { legacyName: 'Image layers', prefix: 'Image', flag: 'hidden' },
  audio: { legacyName: 'Audio layers', prefix: 'Audio', flag: 'muted' }
} as const;

type OverlayTrackType = keyof typeof LAYER_TRACK_DEFAULTS;

function normalizeLayerTrack(
  raw: {
    name?: string;
    muted?: boolean;
    hidden?: boolean;
  },
  type: OverlayTrackType,
  index: number,
  items: TimelineTrackItem[],
  id: string
): TimelineTrack {
  const cfg = LAYER_TRACK_DEFAULTS[type];
  const isLegacyName = !raw.name || raw.name === cfg.legacyName;
  const normalized: TimelineTrack = {
    id,
    name: isLegacyName ? `${cfg.prefix} ${index + 1}` : raw.name!,
    type,
    items
  };
  if (raw[cfg.flag] !== undefined) {
    normalized[cfg.flag] = Boolean(raw[cfg.flag]);
  }
  return normalized;
}

export function normalizeTimelineTracks(
  rawTracks?: ReadonlyArray<{
    id?: string;
    name?: string;
    type?: string;
    items?: TimelineTrackItem[];
    muted?: boolean;
    hidden?: boolean;
  }> | null
): TimelineTrack[] {
  if (!Array.isArray(rawTracks) || rawTracks.length === 0) {
    return createDefaultTimelineTracks();
  }

  const textTracks: TimelineTrack[] = [];
  const imageTracks: TimelineTrack[] = [];
  const videoTracks: TimelineTrack[] = [];
  const audioTracks: TimelineTrack[] = [];

  for (const raw of rawTracks) {
    if (!raw || raw.id === 'subtitle' || raw.type === 'subtitle') continue;
    const type = resolveTrackType(raw);
    if (!type) continue;

    const items = Array.isArray(raw.items) ? raw.items : [];
    const id = raw.id || type;

    if (type === 'video') {
      const normalizedVideo: TimelineTrack = {
        id,
        name: raw.name || 'Main Video',
        type: 'video',
        items
      };
      if (raw.muted !== undefined) {
        normalizedVideo.muted = Boolean(raw.muted);
      }
      videoTracks.push(normalizedVideo);
    } else if (type === 'text') {
      textTracks.push(
        normalizeLayerTrack(raw, 'text', textTracks.length, items, id)
      );
    } else if (type === 'image') {
      imageTracks.push(
        normalizeLayerTrack(raw, 'image', imageTracks.length, items, id)
      );
    } else {
      audioTracks.push(
        normalizeLayerTrack(raw, 'audio', audioTracks.length, items, id)
      );
    }
  }

  if (textTracks.length === 0) {
    textTracks.push({ id: 'text', name: 'Text 1', type: 'text', items: [] });
  }
  if (imageTracks.length === 0) {
    imageTracks.push({
      id: 'image',
      name: 'Image 1',
      type: 'image',
      items: []
    });
  }
  const videoTrack = videoTracks[0] ?? {
    id: 'video',
    name: 'Main Video',
    type: 'video',
    items: []
  };
  if (audioTracks.length === 0) {
    audioTracks.push({
      id: 'audio',
      name: 'Audio 1',
      type: 'audio',
      items: []
    });
  }

  return [...textTracks, ...imageTracks, videoTrack, ...audioTracks];
}

function getNextTrackNumber(
  tracksOfType: ReadonlyArray<TimelineTrack>,
  type: OverlayTrackType
): number {
  const prefix = LAYER_TRACK_DEFAULTS[type].prefix;
  const nameRegex = new RegExp(`^${prefix}\\s+(\\d+)$`, 'i');
  const idRegex = new RegExp(`^${type}-(\\d+)$`, 'i');
  let maxNum = tracksOfType.length;

  for (const t of tracksOfType) {
    const nameMatch = t.name?.match(nameRegex);
    if (nameMatch?.[1]) {
      maxNum = Math.max(maxNum, Number(nameMatch[1]));
    }
    const idMatch = t.id?.match(idRegex);
    if (idMatch?.[1]) {
      maxNum = Math.max(maxNum, Number(idMatch[1]));
    }
  }
  return maxNum + 1;
}

export function canDeleteTimelineTrack(
  tracks: ReadonlyArray<TimelineTrack>,
  trackId: string
): boolean {
  const target = tracks.find(t => t.id === trackId);
  if (!target || isVideoTrack(target)) return false;
  const targetType = resolveTrackType(target);
  if (!targetType) return false;
  const sameTypeCount = tracks.filter(
    t => resolveTrackType(t) === targetType
  ).length;
  return sameTypeCount > 1;
}

export function addTimelineTrack(
  tracks: ReadonlyArray<TimelineTrack>,
  type: OverlayTrackType
): { tracks: TimelineTrack[]; newTrack: TimelineTrack } {
  const normalized = normalizeTimelineTracks(tracks);
  const sameTypeTracks = normalized.filter(t => t.type === type);
  const existingIds = new Set(normalized.map(t => t.id));
  const prefix = LAYER_TRACK_DEFAULTS[type].prefix;

  let nextNum = getNextTrackNumber(sameTypeTracks, type);
  let candidateId = `${type}-${nextNum}`;
  while (existingIds.has(candidateId)) {
    nextNum += 1;
    candidateId = `${type}-${nextNum}`;
  }

  const newTrack: TimelineTrack = {
    id: candidateId,
    name: `${prefix} ${nextNum}`,
    type,
    items: []
  };

  const textTracks = normalized.filter(t => t.type === 'text');
  const imageTracks = normalized.filter(t => t.type === 'image');
  const videoTrack = normalized.find(t => t.type === 'video')!;
  const audioTracks = normalized.filter(t => t.type === 'audio');

  let updatedTracks: TimelineTrack[];
  if (type === 'text') {
    updatedTracks = [
      newTrack,
      ...textTracks,
      ...imageTracks,
      videoTrack,
      ...audioTracks
    ];
  } else if (type === 'image') {
    updatedTracks = [
      ...textTracks,
      newTrack,
      ...imageTracks,
      videoTrack,
      ...audioTracks
    ];
  } else {
    updatedTracks = [
      ...textTracks,
      ...imageTracks,
      videoTrack,
      ...audioTracks,
      newTrack
    ];
  }

  return { tracks: updatedTracks, newTrack };
}

export function deleteTimelineTrack(
  tracks: ReadonlyArray<TimelineTrack>,
  trackId: string
): {
  tracks: TimelineTrack[];
  deleted: boolean;
  removedTrack: TimelineTrack | null;
} {
  if (!canDeleteTimelineTrack(tracks, trackId)) {
    return { tracks: [...tracks], deleted: false, removedTrack: null };
  }
  const removedTrack = tracks.find(t => t.id === trackId) ?? null;
  const remaining = tracks.filter(t => t.id !== trackId);
  return { tracks: remaining, deleted: true, removedTrack };
}

export function hasTrackIntervalOverlap(
  items: ReadonlyArray<Pick<TimelineTrackItem, 'id' | 'start' | 'duration'>>,
  start: number,
  duration: number,
  excludeItemId?: string,
  epsilon = 0.001
): boolean {
  const end = start + duration;
  return items.some(existing => {
    if (excludeItemId && existing.id === excludeItemId) return false;
    const existingEnd = existing.start + existing.duration;
    return start < existingEnd - epsilon && end > existing.start + epsilon;
  });
}

function appendItemToTrack(
  tracks: ReadonlyArray<TimelineTrack>,
  targetTrackId: string,
  item: TimelineTrackItem
): TimelineTrack[] {
  return tracks.map(t =>
    t.id === targetTrackId ? { ...t, items: [...t.items, item] } : t
  );
}

export function insertItemWithAutoRoute(
  tracks: ReadonlyArray<TimelineTrack>,
  targetTrackIdOrType: string,
  item: TimelineTrackItem,
  options?: { forceTrack?: boolean; preferredTrackId?: string | null }
): {
  tracks: TimelineTrack[];
  targetTrackId: string | null;
  createdTrack: TimelineTrack | null;
} {
  const explicitTrack = tracks.find(t => t.id === targetTrackIdOrType);
  const trackType = resolveTrackType(explicitTrack ?? targetTrackIdOrType);
  if (!trackType) {
    return { tracks: [...tracks], targetTrackId: null, createdTrack: null };
  }

  const sameTypeTracks = tracks.filter(t => resolveTrackType(t) === trackType);
  const typedItem: TimelineTrackItem = { ...item, type: trackType };

  if (options?.forceTrack || trackType === 'video') {
    const target = explicitTrack ?? sameTypeTracks[0];
    if (!target) {
      return { tracks: [...tracks], targetTrackId: null, createdTrack: null };
    }
    return {
      tracks: appendItemToTrack(tracks, target.id, typedItem),
      targetTrackId: target.id,
      createdTrack: null
    };
  }

  const preferred = options?.preferredTrackId
    ? sameTypeTracks.find(t => t.id === options.preferredTrackId)
    : explicitTrack;
  const orderedFallback =
    trackType === 'text' || trackType === 'image'
      ? [...sameTypeTracks].reverse()
      : sameTypeTracks;

  const candidates: TimelineTrack[] = [];
  if (preferred) candidates.push(preferred);
  for (const cand of orderedFallback) {
    if (!candidates.some(c => c.id === cand.id)) {
      candidates.push(cand);
    }
  }

  const freeTrack = candidates.find(
    cand =>
      !hasTrackIntervalOverlap(cand.items, typedItem.start, typedItem.duration)
  );

  if (freeTrack) {
    return {
      tracks: appendItemToTrack(tracks, freeTrack.id, typedItem),
      targetTrackId: freeTrack.id,
      createdTrack: null
    };
  }

  const { tracks: withNewTrack, newTrack } = addTimelineTrack(
    tracks,
    trackType
  );
  return {
    tracks: appendItemToTrack(withNewTrack, newTrack.id, typedItem),
    targetTrackId: newTrack.id,
    createdTrack: newTrack
  };
}

export function moveTimelineItemToTrack(
  tracks: ReadonlyArray<TimelineTrack>,
  itemId: string,
  sourceTrackId: string,
  targetTrackId: string,
  newStart?: number,
  newDuration?: number
): {
  tracks: TimelineTrack[];
  movedItem: TimelineTrackItem | null;
  success: boolean;
  reason?: 'not-found' | 'type-mismatch' | 'overlap';
} {
  const sourceTrack = tracks.find(t => t.id === sourceTrackId);
  const targetTrack = tracks.find(t => t.id === targetTrackId);
  if (!sourceTrack || !targetTrack) {
    return {
      tracks: [...tracks],
      movedItem: null,
      success: false,
      reason: 'not-found'
    };
  }

  const sourceType = resolveTrackType(sourceTrack);
  const targetType = resolveTrackType(targetTrack);
  if (!sourceType || sourceType !== targetType) {
    return {
      tracks: [...tracks],
      movedItem: null,
      success: false,
      reason: 'type-mismatch'
    };
  }

  const item = sourceTrack.items.find(i => i.id === itemId);
  if (!item) {
    return {
      tracks: [...tracks],
      movedItem: null,
      success: false,
      reason: 'not-found'
    };
  }

  const candidateStart =
    newStart !== undefined ? Math.max(0, newStart) : item.start;
  const candidateDuration =
    newDuration !== undefined ? Math.max(0.1, newDuration) : item.duration;

  if (
    hasTrackIntervalOverlap(
      targetTrack.items,
      candidateStart,
      candidateDuration,
      itemId
    )
  ) {
    return {
      tracks: [...tracks],
      movedItem: null,
      success: false,
      reason: 'overlap'
    };
  }

  const movedItem: TimelineTrackItem = {
    ...item,
    start: candidateStart,
    duration: candidateDuration,
    type: targetType
  };

  const updatedTracks = tracks.map(t => {
    if (sourceTrackId === targetTrackId && t.id === targetTrackId) {
      return {
        ...t,
        items: t.items.map(i => (i.id === itemId ? movedItem : i))
      };
    }
    if (t.id === sourceTrackId) {
      return {
        ...t,
        items: t.items.filter(i => i.id !== itemId)
      };
    }
    if (t.id === targetTrackId) {
      return {
        ...t,
        items: [...t.items, movedItem]
      };
    }
    return t;
  });

  return {
    tracks: updatedTracks,
    movedItem,
    success: true
  };
}

export const SUPPORTED_AUDIO_EXTENSIONS = [
  '.mp3',
  '.wav',
  '.ogg',
  '.aac',
  '.m4a',
  '.flac'
] as const;

export const SUPPORTED_AUDIO_MIME_TYPES = [
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/ogg',
  'audio/aac',
  'audio/x-m4a',
  'audio/m4a',
  'audio/flac',
  'audio/x-flac'
] as const;

export const AUDIO_INPUT_ACCEPT = [
  ...SUPPORTED_AUDIO_EXTENSIONS,
  ...SUPPORTED_AUDIO_MIME_TYPES
].join(',');

export function isValidAudioFile(
  file?: {
    name?: string;
    type?: string;
  } | null
): boolean {
  if (!file || !file.name) return false;

  const fileName = file.name.trim();
  const lowerName = fileName.toLowerCase();

  // Explicitly reject video container formats (especially MP4)
  if (
    lowerName.endsWith('.mp4') ||
    lowerName.endsWith('.mov') ||
    lowerName.endsWith('.webm') ||
    lowerName.endsWith('.mkv') ||
    lowerName.endsWith('.avi')
  ) {
    return false;
  }

  // Reject any video/ MIME type
  if (file.type && file.type.toLowerCase().startsWith('video/')) {
    return false;
  }

  // Check if extension is one of the supported audio extensions
  const hasSupportedExtension = SUPPORTED_AUDIO_EXTENSIONS.some(ext =>
    lowerName.endsWith(ext)
  );

  if (!hasSupportedExtension) {
    return false;
  }

  // If MIME type is present and non-empty, ensure it's not a disallowed container
  if (file.type) {
    const lowerType = file.type.toLowerCase();
    // In macOS, .mp4 files can report 'audio/mp4'. Reject audio/mp4 container.
    if (lowerType === 'audio/mp4') {
      return false;
    }
  }

  return true;
}

export function resolveAudioFileDuration(
  source: File | Blob | string,
  timeoutMs = typeof process !== 'undefined' &&
  (process.env?.VITEST || process.env?.NODE_ENV === 'test')
    ? 20
    : 1500
): Promise<number> {
  return new Promise(resolve => {
    // If not in a browser environment, return default 5.0
    if (typeof window === 'undefined' || typeof Audio === 'undefined') {
      resolve(5.0);
      return;
    }

    let urlToRevoke: string | null = null;
    let resolved = false;

    const cleanup = () => {
      if (urlToRevoke) {
        URL.revokeObjectURL(urlToRevoke);
        urlToRevoke = null;
      }
    };

    const safeResolve = (duration: number) => {
      if (!resolved) {
        resolved = true;
        cleanup();
        const validDuration =
          Number.isFinite(duration) && duration > 0
            ? Math.round(duration * 10) / 10
            : 5.0;
        resolve(validDuration);
      }
    };

    const timer = setTimeout(() => {
      safeResolve(5.0);
    }, timeoutMs);

    try {
      let src = '';
      if (typeof source === 'string') {
        src = source;
      } else if (source instanceof Blob) {
        urlToRevoke = URL.createObjectURL(source);
        src = urlToRevoke;
      } else {
        safeResolve(5.0);
        return;
      }

      const audio = new Audio();
      audio.preload = 'metadata';

      audio.onloadedmetadata = () => {
        clearTimeout(timer);
        safeResolve(audio.duration);
      };

      audio.onerror = () => {
        clearTimeout(timer);
        safeResolve(5.0);
      };

      audio.src = src;
    } catch {
      clearTimeout(timer);
      safeResolve(5.0);
    }
  });
}

export interface SourceCensoredInterval {
  start: number;
  duration?: number;
  end?: number;
  word?: string;
  text?: string;
}

export interface SegmentLocalCensoredMarker<
  T extends SourceCensoredInterval = SourceCensoredInterval
> {
  source: T;
  localStart: number;
  timelineStart: number;
  duration: number;
}

export type ProjectedCensoredSegment = {
  start: number;
  duration: number;
  word?: string;
  text?: string;
};

export function resolveTranscriptBaseOffset(
  transcript?: ReadonlyArray<{ start?: number; mediaStart?: number }> | null,
  activeHook?: { start?: number } | null
): number {
  const hookStart = Number(activeHook?.start) || 0;
  if (!activeHook || hookStart <= 0) return 0;
  const firstEntry = transcript?.[0];
  const firstStart = Number(firstEntry?.mediaStart ?? firstEntry?.start) || 0;
  const isTranscriptZeroBased = firstStart < hookStart - 2;
  return isTranscriptZeroBased ? 0 : hookStart;
}

export function projectCensoredSegmentsForVideoItem<
  T extends SourceCensoredInterval
>(
  item:
    Pick<TimelineItem, 'start' | 'duration' | 'mediaStart'> | null | undefined,
  flaggedSegments: ReadonlyArray<T> | null | undefined,
  baseOffset: number = 0
): SegmentLocalCensoredMarker<T>[] {
  if (
    !item ||
    typeof item.duration !== 'number' ||
    !Number.isFinite(item.duration) ||
    item.duration <= 0 ||
    !flaggedSegments ||
    flaggedSegments.length === 0
  ) {
    return [];
  }

  const segStart = Number.isFinite(item.start) ? item.start : 0;
  const segMediaStart =
    typeof item.mediaStart === 'number' && Number.isFinite(item.mediaStart)
      ? item.mediaStart
      : 0;
  const segMediaEnd = segMediaStart + item.duration;
  const markers: SegmentLocalCensoredMarker<T>[] = [];

  for (const seg of flaggedSegments) {
    if (!seg || typeof seg.start !== 'number' || !Number.isFinite(seg.start)) {
      continue;
    }
    const rawDuration =
      typeof seg.duration === 'number' && Number.isFinite(seg.duration)
        ? seg.duration
        : typeof seg.end === 'number' && Number.isFinite(seg.end)
          ? seg.end - seg.start
          : 0;
    if (rawDuration <= 0) continue;

    const sourceStart = seg.start - baseOffset;
    const sourceEnd = sourceStart + rawDuration;
    const overlapStart = Math.max(segMediaStart, sourceStart);
    const overlapEnd = Math.min(segMediaEnd, sourceEnd);
    const overlapDuration =
      Math.round((overlapEnd - overlapStart) * 1000) / 1000;
    if (overlapDuration <= 0) continue;

    const localStart = Math.round((overlapStart - segMediaStart) * 1000) / 1000;
    const timelineStart = Math.round((segStart + localStart) * 1000) / 1000;
    markers.push({
      source: seg,
      localStart,
      timelineStart,
      duration: overlapDuration
    });
  }

  return markers;
}

export function projectCensoredSegmentsToVideoTimeline<
  T extends SourceCensoredInterval
>(
  videoItems:
    | ReadonlyArray<Pick<TimelineItem, 'start' | 'duration' | 'mediaStart'>>
    | null
    | undefined,
  flaggedSegments: ReadonlyArray<T> | null | undefined,
  baseOffset: number = 0
): ProjectedCensoredSegment[] {
  if (!flaggedSegments || flaggedSegments.length === 0) {
    return [];
  }

  const validItems = (videoItems ?? []).filter(
    item =>
      item &&
      typeof item.duration === 'number' &&
      Number.isFinite(item.duration) &&
      item.duration > 0
  );

  if (validItems.length === 0) {
    return flaggedSegments.map(seg => {
      if (baseOffset === 0) {
        return { ...seg } as unknown as ProjectedCensoredSegment;
      }
      const next: SourceCensoredInterval = {
        ...seg,
        start: Math.max(0, Math.round((seg.start - baseOffset) * 1000) / 1000)
      };
      if (typeof seg.end === 'number' && Number.isFinite(seg.end)) {
        next.end = Math.max(
          0,
          Math.round((seg.end - baseOffset) * 1000) / 1000
        );
      }
      return next as unknown as ProjectedCensoredSegment;
    });
  }

  const sortedItems = [...validItems].sort((a, b) => a.start - b.start);
  const projected: ProjectedCensoredSegment[] = [];

  for (const item of sortedItems) {
    const markers = projectCensoredSegmentsForVideoItem(
      item,
      flaggedSegments,
      baseOffset
    );
    for (const marker of markers) {
      const entry: ProjectedCensoredSegment = {
        start: marker.timelineStart,
        duration: marker.duration
      };
      if (marker.source.word !== undefined) {
        entry.word = marker.source.word;
      }
      if (marker.source.text !== undefined) {
        entry.text = marker.source.text;
      }
      projected.push(entry);
    }
  }

  projected.sort((a, b) => a.start - b.start);
  return projected;
}

export function getItemLeftPx(
  track:
    TimelineTrack | { id?: string; type?: string } | string | undefined | null,
  startSec: number,
  pxPerSec: number,
  coverActive: boolean,
  thumbOffsetPx: number
): number {
  const base = (Number(startSec) || 0) * pxPerSec;
  return isAudioTrack(track) || !coverActive ? base : base + thumbOffsetPx;
}

export function toGlobalTimelineStart(
  relativeStart: number,
  coverEnabled?: boolean,
  coverDuration?: number
): number {
  const start = Number(relativeStart) || 0;
  const offset = resolveCoverOffsetSec(coverEnabled, coverDuration);
  return Math.round((start + offset) * 1000) / 1000;
}

export function fromGlobalTimelineStart(
  globalStart: number,
  coverEnabled?: boolean,
  coverDuration?: number
): number {
  const globalSec = Number(globalStart) || 0;
  const offset = resolveCoverOffsetSec(coverEnabled, coverDuration);
  return Math.max(0, Math.round((globalSec - offset) * 1000) / 1000);
}

export function isTimelineItemActiveAtTime(
  item: { start: number; duration: number },
  currentTime: number,
  coverEnabled?: boolean,
  coverDuration?: number
): boolean {
  const offset = resolveCoverOffsetSec(coverEnabled, coverDuration);
  if (offset > 0 && currentTime < offset) {
    return false;
  }
  const relTime = currentTime - offset;
  const start = Number(item.start) || 0;
  const duration = Number(item.duration) || 0;
  if (duration <= 0) return false;
  return relTime >= start && relTime < start + duration;
}

function isTimelineDurationTrack(track: TimelineTrack): boolean {
  // Audio layers MUST NEVER extend the timeline duration past the video clip
  // Hidden overlay tracks are excluded from preview/render output and duration
  return (
    !isAudioTrack(track) &&
    !((isTextTrack(track) || isImageTrack(track)) && track.hidden)
  );
}

export function calculateTimelineDuration(
  tracks: TimelineTrack[],
  thumbnailEnabled: boolean,
  thumbnailDuration: number,
  videoDuration: number
): number {
  let maxGlobal = 0;
  let hasItems = false;
  const offset = thumbnailEnabled ? thumbnailDuration : 0;

  tracks.forEach(track => {
    if (!isTimelineDurationTrack(track)) return;

    if (track.items && track.items.length > 0) hasItems = true;
    track.items.forEach(item => {
      const end = item.start + item.duration + offset;
      maxGlobal = Math.max(maxGlobal, end);
    });
  });

  if (hasItems) {
    return maxGlobal > 0 ? maxGlobal : 1 + offset;
  }
  return (videoDuration > 0 ? videoDuration : 60) + offset;
}

export function resolveEffectiveTimelineDuration(
  explicitDuration: number | null | undefined,
  tracks: ReadonlyArray<TimelineTrack> | null | undefined,
  coverOffsetSec: number,
  videoDuration: number
): number {
  if (
    typeof explicitDuration === 'number' &&
    Number.isFinite(explicitDuration) &&
    explicitDuration > 0
  ) {
    return explicitDuration;
  }
  const safeVideo =
    Number.isFinite(videoDuration) && videoDuration > 0 ? videoDuration : 0;
  if (Array.isArray(tracks)) {
    const hasVisibleNonAudioItem = tracks.some(
      track => isTimelineDurationTrack(track) && track.items.length > 0
    );
    if (hasVisibleNonAudioItem || safeVideo > 0) {
      return calculateTimelineDuration(
        [...tracks],
        coverOffsetSec > 0,
        coverOffsetSec,
        safeVideo
      );
    }
  }
  return 0;
}

export function calculateVideoTime(
  currentTime: number,
  thumbnailEnabled: boolean,
  thumbnailDuration: number,
  tracks: ReadonlyArray<TimelineTrack> | undefined | null
): number {
  const thumbSec = thumbnailEnabled ? thumbnailDuration : 0;
  const t = Math.max(0, currentTime - thumbSec);
  const videoTrack = findVideoTrack(tracks);
  if (!videoTrack || !videoTrack.items || videoTrack.items.length === 0) {
    return t;
  }

  return getOrCreateTimelineSegmentIndex(
    videoTrack.items
  ).resolvePlaybackMediaTimeSec(t);
}

/**
 * Resolves the active source media time (seconds) under the playhead, or null
 * when the playhead rests in the Cover Slide intro or a blank gap on Main Video.
 */
export function resolveActiveVideoMediaTime(
  currentTime: number,
  thumbnailEnabled: boolean,
  thumbnailDuration: number,
  tracks?: ReadonlyArray<TimelineTrack> | null
): number | null {
  const thumbSec = resolveCoverOffsetSec(thumbnailEnabled, thumbnailDuration);
  const relTime = currentTime - thumbSec;
  if (relTime < 0) return null;

  const videoTrack = findVideoTrack(tracks);
  if (!videoTrack || !videoTrack.items || videoTrack.items.length === 0) {
    return relTime;
  }

  return getOrCreateTimelineSegmentIndex(
    videoTrack.items
  ).resolveActiveMediaTimeSec(relTime);
}

/**
 * Maps a source media timestamp back onto the global timeline coordinate inside
 * the matching Main Video segment, accounting for Cover Slide offset.
 */
export function mapMediaTimeToTimelineTime(
  mediaTime: number,
  thumbnailEnabled: boolean,
  thumbnailDuration: number,
  tracks?: ReadonlyArray<TimelineTrack> | null
): number {
  const thumbSec = resolveCoverOffsetSec(thumbnailEnabled, thumbnailDuration);
  const videoTrack = findVideoTrack(tracks);
  if (videoTrack?.items && videoTrack.items.length > 0) {
    const relTimeline = getOrCreateTimelineSegmentIndex(
      videoTrack.items
    ).mapMediaTimeToTimelineSec(mediaTime);
    if (relTimeline !== null) {
      return Math.round((thumbSec + relTimeline) * 1000) / 1000;
    }
  }

  return Math.max(0, thumbSec + mediaTime);
}

export function getCropEntryAtMediaTime(
  cropMap: ReadonlyArray<CropMapPoint> | undefined,
  mediaTime: number
): CropMapPoint | null {
  return getOrCreateCropMapIndex(cropMap).getEntryAt(mediaTime);
}

export function hasSplitFramingInCropMap(
  cropMap: ReadonlyArray<CropMapPoint> | undefined
): boolean {
  return getOrCreateCropMapIndex(cropMap).getSplitWindows().length > 0;
}

export function isSplitFramingAtTimelineTime(
  cropMap: ReadonlyArray<CropMapPoint> | undefined,
  currentTime: number,
  thumbnailEnabled: boolean,
  thumbnailDuration: number,
  tracks: TimelineTrack[]
): boolean {
  if (!cropMap || cropMap.length === 0) {
    return false;
  }
  const thumbOffset = thumbnailEnabled
    ? Math.max(0, Number(thumbnailDuration) || 0)
    : 0;
  if (thumbOffset > 0 && currentTime < thumbOffset) {
    return false;
  }
  const mediaTime = calculateVideoTime(
    currentTime,
    thumbnailEnabled,
    thumbnailDuration,
    tracks
  );
  const active = getCropEntryAtMediaTime(cropMap, mediaTime);
  return active?.mode === 'split';
}

export function resolveSplitPointerHalf(
  containerEl: HTMLElement | null | undefined,
  clientY: number
): 'top' | 'bottom' {
  if (!containerEl) return 'top';
  const rect = containerEl.getBoundingClientRect();
  const midY = rect.top + rect.height / 2;
  return clientY < midY ? 'top' : 'bottom';
}

interface SplitTimelineInterval {
  start: number;
  end: number;
  jumpPoint: number;
}

function collectSplitTimelineIntervals(
  cropMap: ReadonlyArray<CropMapPoint> | undefined,
  thumbnailEnabled: boolean,
  thumbnailDuration: number,
  tracks: TimelineTrack[]
): SplitTimelineInterval[] {
  if (!cropMap || cropMap.length === 0) {
    return [];
  }

  const thumbOffset = thumbnailEnabled ? thumbnailDuration : 0;
  const videoTrack = findVideoTrack(tracks);
  const videoItems = getOrCreateTimelineSegmentIndex(
    videoTrack?.items
  ).sortedSegments;
  const splitWindows = getOrCreateCropMapIndex(cropMap).getSplitWindows();

  if (splitWindows.length === 0) {
    return [];
  }

  const intervals: SplitTimelineInterval[] = [];

  if (videoItems.length === 0) {
    for (const win of splitWindows) {
      const start = thumbOffset + win.start;
      const end = Number.isFinite(win.end)
        ? thumbOffset + win.end
        : Number.POSITIVE_INFINITY;
      const span = Number.isFinite(end)
        ? Math.max(0, end - start)
        : Number.POSITIVE_INFINITY;
      intervals.push({
        start,
        end,
        jumpPoint: Number.isFinite(end)
          ? Math.min(start + 0.05, start + span / 2)
          : start + 0.05
      });
    }
  } else {
    for (const seg of videoItems) {
      const segMediaStart =
        seg.mediaStart !== undefined ? seg.mediaStart : seg.start;
      const segMediaEnd = segMediaStart + seg.duration;
      for (const win of splitWindows) {
        const overlapStart = Math.max(segMediaStart, win.start);
        const overlapEnd = Math.min(segMediaEnd, win.end);
        if (overlapEnd - overlapStart > 0.01) {
          const timelineEntry =
            thumbOffset + seg.start + (overlapStart - segMediaStart);
          const segTimelineEnd = thumbOffset + seg.start + seg.duration;
          const timelineExit = Math.min(
            segTimelineEnd,
            thumbOffset + seg.start + (overlapEnd - segMediaStart)
          );
          const safeEnd = Math.max(timelineEntry, timelineExit);
          const span = safeEnd - timelineEntry;
          intervals.push({
            start: timelineEntry,
            end: safeEnd,
            jumpPoint: Math.min(
              timelineEntry + 0.05,
              timelineEntry + span / 2,
              Math.max(timelineEntry, segTimelineEnd - 0.01)
            )
          });
        }
      }
    }
  }

  intervals.sort((a, b) => a.start - b.start);
  return intervals;
}

export function findSplitTimelineJumpTime(
  cropMap: ReadonlyArray<CropMapPoint> | undefined,
  currentTime: number,
  thumbnailEnabled: boolean,
  thumbnailDuration: number,
  tracks: TimelineTrack[]
): number | null {
  const intervals = collectSplitTimelineIntervals(
    cropMap,
    thumbnailEnabled,
    thumbnailDuration,
    tracks
  );
  if (intervals.length === 0) {
    return null;
  }

  const nextInterval = intervals.find(
    interval => interval.jumpPoint > currentTime + 0.02
  );
  return nextInterval ? nextInterval.jumpPoint : intervals[0]!.jumpPoint;
}

export function findNearestSplitTimelineJumpTime(
  cropMap: ReadonlyArray<CropMapPoint> | undefined,
  currentTime: number,
  thumbnailEnabled: boolean,
  thumbnailDuration: number,
  tracks: TimelineTrack[]
): number | null {
  const intervals = collectSplitTimelineIntervals(
    cropMap,
    thumbnailEnabled,
    thumbnailDuration,
    tracks
  );
  if (intervals.length === 0) {
    return null;
  }

  let bestTarget = intervals[0]!.jumpPoint;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const interval of intervals) {
    if (currentTime >= interval.start && currentTime < interval.end) {
      return currentTime;
    }

    const distToStart = Math.abs(interval.start - currentTime);
    if (distToStart < bestDistance) {
      bestDistance = distToStart;
      bestTarget = interval.jumpPoint;
    }

    if (Number.isFinite(interval.end)) {
      const distToEnd = Math.abs(interval.end - currentTime);
      if (distToEnd < bestDistance) {
        bestDistance = distToEnd;
        const span = Math.max(0, interval.end - interval.start);
        bestTarget =
          span > 0
            ? Math.max(interval.start + span / 2, interval.end - 0.05)
            : interval.start;
      }
    }
  }

  return bestTarget;
}

export function splitTimelineItem(
  item: TimelineItem,
  cutTime: number,
  newIdGenerator: () => string = () => Math.random().toString(36).substr(2, 9)
): { firstItem: TimelineItem; secondItem: TimelineItem } | null {
  if (cutTime <= item.start || cutTime >= item.start + item.duration) {
    return null;
  }

  const splitOffset = cutTime - item.start;
  const originalMediaStart =
    item.mediaStart !== undefined ? item.mediaStart : 0;
  const newMediaStart = originalMediaStart + splitOffset;
  const dur2 = item.start + item.duration - cutTime;

  const firstItem: TimelineItem = {
    ...item,
    duration: cutTime - item.start
  };

  const secondItem: TimelineItem = {
    ...item,
    id: newIdGenerator(),
    start: cutTime,
    duration: dur2,
    mediaStart: newMediaStart
  };

  return { firstItem, secondItem };
}

export function deleteTimelineItemWithRipple(
  tracks: TimelineTrack[],
  transcript: any[],
  itemToDelete: TimelineItem,
  trackId: string,
  currentTime: number,
  thumbnailEnabled: boolean,
  thumbnailDuration: number
): {
  updatedTracks: TimelineTrack[];
  updatedTranscript: any[];
  updatedCurrentTime: number;
} {
  // 1. Remove deleted item from tracks
  const updatedTracks: TimelineTrack[] = tracks.map(track => ({
    ...track,
    items: track.items.filter(i => i.id !== itemToDelete.id)
  }));

  let updatedCurrentTime = currentTime;
  let updatedTranscript = transcript ? [...transcript] : [];

  const deletedTrack = tracks.find(t => t.id === trackId);
  const isVideoDeletion = isVideoTrack(deletedTrack) || isVideoTrack(trackId);

  // ONLY perform ripple edit if we deleted a video segment!
  if (isVideoDeletion) {
    // Ripple edit: shift all items starting at or after deleted item to the left
    updatedTracks.forEach(track => {
      track.items.forEach(item => {
        if (item.start >= itemToDelete.start - 0.001) {
          item.start = Math.max(0, item.start - itemToDelete.duration);
        }
      });
    });

    // Update playhead position
    const offset = thumbnailEnabled ? thumbnailDuration : 0;
    const relTime = currentTime - offset;

    if (relTime > itemToDelete.start + itemToDelete.duration) {
      updatedCurrentTime = Math.max(0, currentTime - itemToDelete.duration);
    } else if (relTime >= itemToDelete.start) {
      updatedCurrentTime = itemToDelete.start + offset;
    }

    // Subtitle ripple edit
    if (transcript && transcript.length > 0) {
      const newTranscript: any[] = [];
      const delStart = itemToDelete.start;
      const delEnd = itemToDelete.start + itemToDelete.duration;

      transcript.forEach(s => {
        const segStart = s.start + offset;
        const segEnd = s.start + s.duration + offset;
        const segMediaStart =
          typeof s.mediaStart === 'number' && Number.isFinite(s.mediaStart)
            ? s.mediaStart
            : s.start;

        // Case 1: completely before deleted window
        if (segEnd <= delStart + 0.001) {
          newTranscript.push(s);
        }
        // Case 2: completely after deleted window
        else if (segStart >= delEnd - 0.001) {
          const shiftedWords = Array.isArray(s.words)
            ? s.words.map((w: any) => {
                const wStart = Number(w.start) || 0;
                const wMediaStart =
                  typeof w.mediaStart === 'number' &&
                  Number.isFinite(w.mediaStart)
                    ? w.mediaStart
                    : wStart;
                return {
                  ...w,
                  start: Math.max(0, wStart - itemToDelete.duration),
                  ...(w.end !== undefined
                    ? {
                        end: Math.max(
                          0,
                          (Number(w.end) || 0) - itemToDelete.duration
                        )
                      }
                    : {}),
                  mediaStart: wMediaStart
                };
              })
            : undefined;
          newTranscript.push({
            ...s,
            start: Math.max(0, s.start - itemToDelete.duration),
            mediaStart: segMediaStart,
            ...(shiftedWords ? { words: shiftedWords } : {})
          });
        }
        // Case 3: overlaps with deleted window
        else if (Array.isArray(s.words) && s.words.length > 0) {
          const block1Words: any[] = [];
          const block2Words: any[] = [];

          s.words.forEach((w: any) => {
            const wStart =
              typeof w.start === 'string'
                ? parseFloat(w.start)
                : Number(w.start) || 0;
            const wDur =
              typeof w.duration === 'string'
                ? parseFloat(w.duration)
                : Number(w.duration) || 0;
            const wEnd =
              w.end !== undefined
                ? typeof w.end === 'string'
                  ? parseFloat(w.end)
                  : Number(w.end) || wStart + wDur
                : wStart + wDur;
            const wMediaStart =
              typeof w.mediaStart === 'number' && Number.isFinite(w.mediaStart)
                ? w.mediaStart
                : wStart;

            if (wEnd + offset <= delStart + 0.001) {
              block1Words.push({ ...w, mediaStart: wMediaStart });
            } else if (wStart + offset >= delEnd - 0.001) {
              block2Words.push({
                ...w,
                start: Math.max(0, wStart - itemToDelete.duration),
                ...(w.end !== undefined
                  ? { end: Math.max(0, wEnd - itemToDelete.duration) }
                  : {}),
                mediaStart: wMediaStart
              });
            }
          });

          if (block1Words.length > 0) {
            const first1 = block1Words[0]!;
            const last1 = block1Words[block1Words.length - 1]!;
            const last1End =
              last1.end !== undefined
                ? Number(last1.end)
                : Number(last1.start) + (Number(last1.duration) || 0);
            newTranscript.push({
              ...s,
              text: block1Words
                .map(w => (w.text || '').trim())
                .filter(Boolean)
                .join(' '),
              start: Number(first1.start) || 0,
              duration: Math.max(0, last1End - (Number(first1.start) || 0)),
              mediaStart: first1.mediaStart,
              words: block1Words
            });
          }

          if (block2Words.length > 0) {
            const first2 = block2Words[0]!;
            const last2 = block2Words[block2Words.length - 1]!;
            const last2End =
              last2.end !== undefined
                ? Number(last2.end)
                : Number(last2.start) + (Number(last2.duration) || 0);
            newTranscript.push({
              ...s,
              id: s.id + '_shifted',
              text: block2Words
                .map(w => (w.text || '').trim())
                .filter(Boolean)
                .join(' '),
              start: Number(first2.start) || 0,
              duration: Math.max(0, last2End - (Number(first2.start) || 0)),
              mediaStart: first2.mediaStart,
              words: block2Words
            });
          }
        }
        // Case 3 fallback (no word-level timings): whitespace distribution
        else {
          const rawWords = (s.text || '').trim().split(/\s+/);
          if (!rawWords.length || !(s.text || '').trim()) return;
          const wordDur = s.duration / rawWords.length;

          const block1Words: string[] = [];
          const block2Words: string[] = [];
          let block2StartIndex = -1;

          rawWords.forEach((w: string, i: number) => {
            const wordStart = segStart + i * wordDur;
            const wordEnd = wordStart + wordDur;

            if (wordEnd <= delStart + 0.001) {
              block1Words.push(w);
            } else if (wordStart >= delEnd - 0.001) {
              block2Words.push(w);
              if (block2StartIndex === -1) block2StartIndex = i;
            }
          });

          const { words: _unusedWords, ...segWithoutWords } = s;

          if (block1Words.length > 0) {
            newTranscript.push({
              ...segWithoutWords,
              text: block1Words.join(' '),
              duration: block1Words.length * wordDur,
              mediaStart: segMediaStart
            });
          }

          if (block2Words.length > 0) {
            const originalStart =
              segStart + block2StartIndex * wordDur - offset;
            newTranscript.push({
              ...segWithoutWords,
              id: s.id + '_shifted',
              text: block2Words.join(' '),
              start: Math.max(0, originalStart - itemToDelete.duration),
              duration: block2Words.length * wordDur,
              mediaStart: segMediaStart + block2StartIndex * wordDur
            });
          }
        }
      });
      updatedTranscript = newTranscript;
    }
  }

  return {
    updatedTracks,
    updatedTranscript,
    updatedCurrentTime
  };
}

export function calculateSnapTime(
  val: number,
  snapEnabled: boolean,
  pxPerSec: number,
  currentTime: number,
  tracks: TimelineTrack[],
  thumbnailEnabled: boolean,
  thumbnailDuration: number,
  activeDraggingItemId?: string,
  isAudio?: boolean
): number {
  if (!snapEnabled) return val;
  const tolerance = 5 / pxPerSec;

  const targets: number[] = [];

  // 1. Ruler interval snap
  let step = 1;
  if (pxPerSec >= 200) step = 0.1;
  else if (pxPerSec >= 100) step = 0.25;
  else if (pxPerSec >= 50) step = 0.5;

  const nearestRuler = Math.round(val / step) * step;
  targets.push(nearestRuler);

  const offset = thumbnailEnabled ? thumbnailDuration : 0;

  if (isAudio) {
    // 2. Audio magnetic snap targets: 0.0s, coverDuration (if cover active), and global currentTime
    targets.push(0.0);
    if (offset > 0) {
      targets.push(offset);
    }
    targets.push(currentTime);

    // 3. Audio clip edges: other audio items (in global ruler time) & non-audio items (shifted to global time)
    tracks.forEach(track => {
      const isOtherAudio = isAudioTrack(track);
      track.items.forEach(item => {
        if (activeDraggingItemId && item.id === activeDraggingItemId) return;
        const start = isOtherAudio ? item.start : item.start + offset;
        targets.push(start);
        targets.push(start + item.duration);
      });
    });
  } else {
    // 2. Playhead snap (video-relative coordinates)
    targets.push(currentTime - offset);

    // 3. Clip edge snap
    tracks.forEach(track => {
      const isOtherAudio = isAudioTrack(track);
      track.items.forEach(item => {
        if (activeDraggingItemId && item.id === activeDraggingItemId) return;
        if (isOtherAudio) {
          if (item.start >= offset) {
            targets.push(item.start - offset);
          }
          if (item.start + item.duration >= offset) {
            targets.push(item.start + item.duration - offset);
          }
        } else {
          targets.push(item.start);
          targets.push(item.start + item.duration);
        }
      });
    });
  }

  // Find closest target within tolerance
  let closest = val;
  let minDist = tolerance;
  for (const t of targets) {
    const dist = Math.abs(val - t);
    if (dist < minDist) {
      minDist = dist;
      closest = t;
    }
  }
  return closest;
}

export function calculateDragBounds(
  mode: 'move' | 'start' | 'end',
  startVal: number,
  dx: number,
  currentItem: TimelineItem,
  snapFn: (val: number) => number
): { newStart: number; newDuration: number } {
  if (mode === 'start') {
    let newStart = Math.max(0, startVal + dx);
    newStart = snapFn(newStart);
    const diff = currentItem.start - newStart;
    if (currentItem.duration + diff > 0.1) {
      return {
        newStart,
        newDuration: currentItem.duration + diff
      };
    }
    return {
      newStart: currentItem.start,
      newDuration: currentItem.duration
    };
  }

  if (mode === 'end') {
    let newDur = Math.max(0.1, startVal + dx);
    const newEnd = currentItem.start + newDur;
    const snappedEnd = snapFn(newEnd);
    newDur = Math.max(0.1, snappedEnd - currentItem.start);
    return {
      newStart: currentItem.start,
      newDuration: newDur
    };
  }

  // mode === 'move'
  let newStart = Math.max(0, startVal + dx);
  newStart = snapFn(newStart);
  return {
    newStart,
    newDuration: currentItem.duration
  };
}

export function calculateRulerTicks(
  totalW: number,
  pxPerSec: number,
  range?: RulerTickRange
): RulerTick[] {
  if (totalW <= 0 || pxPerSec <= 0) return [];
  const ticks: RulerTick[] = [];
  const dur = totalW / pxPerSec;
  let step: number;
  let labelEvery: number;

  if (pxPerSec >= 200) {
    step = 0.1;
    labelEvery = 1;
  } else if (pxPerSec >= 100) {
    step = 0.25;
    labelEvery = 1;
  } else if (pxPerSec >= 50) {
    step = 0.5;
    labelEvery = 5;
  } else {
    step = 1;
    labelEvery = 5;
  }

  let minSec = 0;
  let maxSec = dur;
  if (range) {
    if (typeof range.startSec === 'number') {
      minSec = Math.max(0, range.startSec);
    } else if (typeof range.startPx === 'number') {
      minSec = Math.max(0, range.startPx / pxPerSec);
    }
    if (typeof range.endSec === 'number') {
      maxSec = Math.min(dur, range.endSec);
    } else if (typeof range.endPx === 'number') {
      maxSec = Math.min(dur, range.endPx / pxPerSec);
    }
  }
  if (maxSec < minSec) return [];

  const startIndex = Math.max(0, Math.floor(minSec / step + 1e-9));
  const endIndex = Math.floor(maxSec / step + 1e-9);

  for (let i = startIndex; i <= endIndex; i++) {
    const t = Math.round(i * step * 1000) / 1000;
    if (t > dur + 1e-9) break;
    const pos = t * pxPerSec;
    const isMajor =
      Math.abs(t % labelEvery) < 0.001 ||
      Math.abs((t % labelEvery) - labelEvery) < 0.001;
    const showLabel = isMajor && t > 0;
    const m = Math.floor(t / 60);
    const s = Math.floor(t % 60);
    const ms = Math.round((t % 1) * 10);
    const label = showLabel
      ? t >= 60
        ? `${m}:${s.toString().padStart(2, '0')}`
        : t % 1 === 0
          ? `${s}s`
          : `${s}.${ms}s`
      : null;
    ticks.push({ pos, major: isMajor, label });
  }
  return ticks;
}

const QUICK_END_MIN_DURATION = 0.1;
const QUICK_END_EPSILON = 0.001;

type QuickEndKind = 'next' | 'end';

const QUICK_END_COPY: Record<
  QuickEndKind,
  {
    targetNoun: string;
    tooShort: string;
    alreadyAtTarget: string;
    uncappedPrefix: string;
  }
> = {
  next: {
    targetNoun: 'next item on this track',
    tooShort: 'Next item is too close (minimum duration 0.1s)',
    alreadyAtTarget: 'Already meets next item on this track',
    uncappedPrefix: 'next item starts at'
  },
  end: {
    targetNoun: 'timeline end',
    tooShort: 'Less than 0.1s remaining before timeline end',
    alreadyAtTarget: 'Already at timeline end',
    uncappedPrefix: 'timeline ends at'
  }
};

function normalizeAssetPathname(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('data:') || lower.startsWith('blob:')) {
    return '';
  }
  const withoutHash = trimmed.split('#')[0] ?? '';
  const withoutQuery = withoutHash.split('?')[0] ?? '';
  if (lower.startsWith('http://') || lower.startsWith('https://')) {
    try {
      return new URL(withoutQuery).pathname;
    } catch {
      return withoutQuery;
    }
  }
  return withoutQuery;
}

export function resolveAudioSourceDuration(
  item: Pick<TimelineTrackItem, 'assetId' | 'src'> | null | undefined,
  audioLibrary: ReadonlyArray<AudioLibraryItem> | null | undefined
): number | null {
  if (!item || !audioLibrary || audioLibrary.length === 0) {
    return null;
  }

  if (typeof item.assetId === 'string' && item.assetId.trim().length > 0) {
    const byId = audioLibrary.find(entry => entry.id === item.assetId);
    if (byId && Number.isFinite(byId.duration) && byId.duration > 0) {
      return byId.duration;
    }
  }

  if (typeof item.src === 'string' && item.src.trim().length > 0) {
    const normalizedItemSrc = normalizeAssetPathname(item.src);
    if (normalizedItemSrc) {
      const bySrc = audioLibrary.find(entry => {
        const entrySrc =
          typeof entry.src === 'string'
            ? normalizeAssetPathname(entry.src)
            : '';
        const entryUrl =
          typeof entry.url === 'string'
            ? normalizeAssetPathname(entry.url)
            : '';
        return (
          (entrySrc.length > 0 && entrySrc === normalizedItemSrc) ||
          (entryUrl.length > 0 && entryUrl === normalizedItemSrc)
        );
      });
      if (bySrc && Number.isFinite(bySrc.duration) && bySrc.duration > 0) {
        return bySrc.duration;
      }
    }
  }

  return null;
}

export function roundTimelineMs(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function formatSec(value: number): string {
  return `${value.toFixed(1)}s`;
}

function disabledQuickEndOption(tooltip: string): QuickEndTargetOption {
  return {
    enabled: false,
    targetDuration: null,
    displayTargetEnd: null,
    tooltip
  };
}

interface FinalizeQuickEndContext {
  kind: QuickEndKind;
  rawTargetDuration: number;
  currentDuration: number;
  itemStart: number;
  coverOffset: number;
  maxSourceDuration: number | null;
  trackItems:
    | ReadonlyArray<Pick<TimelineTrackItem, 'id' | 'start' | 'duration'>>
    | undefined;
  itemId: string;
}

function finalizeQuickEndOption(
  ctx: FinalizeQuickEndContext
): QuickEndTargetOption {
  const {
    kind,
    rawTargetDuration,
    currentDuration,
    itemStart,
    coverOffset,
    maxSourceDuration,
    trackItems,
    itemId
  } = ctx;
  const copy = QUICK_END_COPY[kind];

  if (rawTargetDuration < QUICK_END_MIN_DURATION) {
    return disabledQuickEndOption(copy.tooShort);
  }

  const isCappedBySource =
    maxSourceDuration !== null &&
    maxSourceDuration < rawTargetDuration - QUICK_END_EPSILON;
  const finalDuration =
    isCappedBySource && maxSourceDuration !== null
      ? maxSourceDuration
      : rawTargetDuration;

  if (
    isCappedBySource &&
    (finalDuration < QUICK_END_MIN_DURATION ||
      (finalDuration <= currentDuration + QUICK_END_EPSILON &&
        rawTargetDuration > currentDuration + QUICK_END_EPSILON))
  ) {
    return disabledQuickEndOption('At source media limit');
  }

  if (Math.abs(finalDuration - currentDuration) <= QUICK_END_EPSILON) {
    return disabledQuickEndOption(
      isCappedBySource ? 'At source media limit' : copy.alreadyAtTarget
    );
  }

  if (
    trackItems &&
    hasTrackIntervalOverlap(trackItems, itemStart, finalDuration, itemId)
  ) {
    return disabledQuickEndOption('Blocked by another item on this track');
  }

  const displayTargetEnd = roundTimelineMs(
    itemStart + coverOffset + finalDuration
  );
  const rawDisplayEnd = roundTimelineMs(
    itemStart + coverOffset + rawTargetDuration
  );
  const verb = finalDuration < currentDuration ? 'Trim' : 'Extend';
  const tooltip = isCappedBySource
    ? `${verb} end to source media limit (${formatSec(displayTargetEnd)}; ${copy.uncappedPrefix} ${formatSec(rawDisplayEnd)})`
    : `${verb} end to ${copy.targetNoun} (${formatSec(displayTargetEnd)})`;

  return {
    enabled: true,
    targetDuration: finalDuration,
    displayTargetEnd,
    tooltip
  };
}

export function resolveTimelineItemQuickEndTargets(
  params: QuickEndTargetParams
): QuickEndTargetsResult {
  const {
    item,
    track,
    isAudio,
    timelineDuration,
    coverOffsetSec,
    sourceDuration
  } = params;
  const itemStart = roundTimelineMs(Math.max(0, Number(item.start) || 0));
  const currentDuration = roundTimelineMs(
    Math.max(0, Number(item.duration) || 0)
  );
  const coverOffset = isAudio ? 0 : Math.max(0, Number(coverOffsetSec) || 0);
  const mediaStart = Math.max(0, Number(item.mediaStart ?? 0) || 0);
  const maxSourceDuration =
    typeof sourceDuration === 'number' &&
    Number.isFinite(sourceDuration) &&
    sourceDuration > 0
      ? roundTimelineMs(Math.max(0, sourceDuration - mediaStart))
      : null;

  let nextSiblingStart: number | null = null;
  for (const other of track?.items ?? []) {
    if (other.id === item.id) continue;
    const otherStart = Number(other.start);
    if (
      !Number.isFinite(otherStart) ||
      otherStart <= itemStart + QUICK_END_EPSILON
    ) {
      continue;
    }
    if (nextSiblingStart === null || otherStart < nextSiblingStart) {
      nextSiblingStart = otherStart;
    }
  }

  const toNext =
    nextSiblingStart === null
      ? disabledQuickEndOption('No later item on this track')
      : finalizeQuickEndOption({
          kind: 'next',
          rawTargetDuration: roundTimelineMs(nextSiblingStart - itemStart),
          currentDuration,
          itemStart,
          coverOffset,
          maxSourceDuration,
          trackItems: track?.items,
          itemId: item.id
        });

  let toEnd = disabledQuickEndOption('Timeline duration unavailable');
  if (Number.isFinite(timelineDuration) && timelineDuration > 0) {
    if (nextSiblingStart !== null) {
      toEnd = disabledQuickEndOption('Blocked by a later item on this track');
    } else {
      const trackTimelineEnd = isAudio
        ? roundTimelineMs(Math.max(0, timelineDuration))
        : roundTimelineMs(Math.max(0, timelineDuration - coverOffset));
      if (itemStart >= trackTimelineEnd - QUICK_END_EPSILON) {
        toEnd = disabledQuickEndOption('Starts at or after timeline end');
      } else {
        toEnd = finalizeQuickEndOption({
          kind: 'end',
          rawTargetDuration: roundTimelineMs(trackTimelineEnd - itemStart),
          currentDuration,
          itemStart,
          coverOffset,
          maxSourceDuration,
          trackItems: track?.items,
          itemId: item.id
        });
      }
    }
  }

  return { toNext, toEnd };
}
