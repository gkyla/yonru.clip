import type { Hook } from '../types/clipper';

export interface DiscoverySignalBadgeMeta {
  id: string;
  label: string;
  icon: string;
  toneClass: string;
}

const CANONICAL_SIGNAL_BADGES: Record<
  string,
  Omit<DiscoverySignalBadgeMeta, 'id'>
> = {
  audio_peak: {
    label: 'Audio Peak',
    icon: 'ri:volume-up-line',
    toneClass: 'bg-amber-500/12 text-amber-300 border-amber-500/30'
  },
  most_replayed: {
    label: 'Most Replayed',
    icon: 'ri:bar-chart-grouped-line',
    toneClass: 'bg-cyan-500/12 text-cyan-300 border-cyan-500/30'
  },
  chapter: {
    label: 'Chapter',
    icon: 'ri:bookmark-3-line',
    toneClass: 'bg-emerald-500/12 text-emerald-300 border-emerald-500/30'
  },
  visual_peek: {
    label: 'Visual Peek',
    icon: 'ri:eye-line',
    toneClass: 'bg-violet-500/12 text-violet-300 border-violet-500/30'
  }
};

function formatSignalSlug(slug: string): string {
  return slug
    .split(/[_-]+/)
    .filter(Boolean)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function resolveDiscoverySignalBadges(
  badges?: readonly string[] | null
): DiscoverySignalBadgeMeta[] {
  if (!Array.isArray(badges) || badges.length === 0) {
    return [];
  }

  const seen = new Set<string>();
  const resolved: DiscoverySignalBadgeMeta[] = [];

  for (const raw of badges) {
    if (typeof raw !== 'string') continue;
    const normalized = raw.trim().toLowerCase().replace(/\s+/g, '_');
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);

    const canonical = CANONICAL_SIGNAL_BADGES[normalized];
    if (canonical) {
      resolved.push({
        id: normalized,
        ...canonical
      });
    } else {
      resolved.push({
        id: normalized,
        label: formatSignalSlug(normalized),
        icon: 'ri:radar-line',
        toneClass: 'bg-slate-700/40 text-slate-200 border-slate-600/50'
      });
    }
  }

  return resolved;
}

export interface HookSummaryResult {
  text: string;
  isCaptionlessFallback: boolean;
  isEmpty: boolean;
}

export function resolveHookSummaryText(
  hook: Pick<Hook, 'transcript_quote' | 'virality_reason'>
): HookSummaryResult {
  const quote = (hook.transcript_quote ?? '').trim();
  if (quote) {
    return { text: quote, isCaptionlessFallback: false, isEmpty: false };
  }

  const reason = (hook.virality_reason ?? '').trim();
  if (reason) {
    return { text: reason, isCaptionlessFallback: true, isEmpty: false };
  }

  return {
    text: 'Visual or audio highlight moment without spoken dialogue.',
    isCaptionlessFallback: true,
    isEmpty: true
  };
}
