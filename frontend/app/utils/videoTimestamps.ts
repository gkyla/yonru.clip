import type { CachedVideo } from '../types/clipper';

export interface VideoTimestampDisplay {
  relative: string;
  tooltip: string;
}

export function formatRelativeTime(timestamp?: number): string {
  if (!timestamp) return 'Recently';
  const ms = timestamp < 1e11 ? timestamp * 1000 : timestamp;
  const now = Date.now();
  const diffSec = Math.floor((now - ms) / 1000);

  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour}h ago`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay === 1) return 'Yesterday';
  if (diffDay < 7) return `${diffDay}d ago`;

  const date = new Date(ms);
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}

export function formatFullDateTime(
  timestamp?: number,
  label: 'Added' | 'Analyzed' = 'Added'
): string {
  if (!timestamp) return `${label} timestamp unavailable`;
  const ms = timestamp < 1e11 ? timestamp * 1000 : timestamp;
  const date = new Date(ms);
  return `${label} on ${date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  })}`;
}

export function getAddedTimestampDisplay(
  video: Pick<CachedVideo, 'added_at' | 'mtime'>
): VideoTimestampDisplay {
  const fallback = video.added_at ?? video.mtime;
  return {
    relative: formatRelativeTime(fallback),
    tooltip: formatFullDateTime(fallback, 'Added')
  };
}

export function getLastAnalyzedTimestampDisplay(
  video: Pick<CachedVideo, 'last_analyzed_at' | 'has_hooks'> | null | undefined
): VideoTimestampDisplay | null {
  if (!video || video.has_hooks === false) return null;
  const analyzedAt = video.last_analyzed_at;
  if (
    typeof analyzedAt !== 'number' ||
    !Number.isFinite(analyzedAt) ||
    analyzedAt <= 0
  ) {
    return null;
  }
  return {
    relative: formatRelativeTime(analyzedAt),
    tooltip: formatFullDateTime(analyzedAt, 'Analyzed')
  };
}
