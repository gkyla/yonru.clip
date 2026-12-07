import type { Hook, ReadyClip } from '../types/clipper';

export interface HookClipMatcherOptions {
  readyClips?: ReadyClip[] | null;
  folderName?: string | null;
  safetyBuffer?: number;
  jobStatus?: string | null;
  activeHook?: Hook | null;
  clipId?: string | null;
}

export interface ClipHookLocation {
  hookIndex: number;
  tab: 'generated' | 'saved';
}

export interface CanonicalActiveHookOptions {
  incomingHook?: Hook | null;
  currentActiveHook?: Hook | null;
  clipId?: string | null;
  hooks?: Hook[] | null;
  savedHooks?: Hook[] | null;
  safetyBuffer?: number;
}

interface ScoredHookCandidate {
  hook: Hook;
  tier: 0 | 1 | 2;
  dist: number;
  currentMatchRank: number;
  matchesTheme: boolean;
}

function parseNumericBound(value: number | string | undefined): number | null {
  if (value === undefined) return null;
  const num = typeof value === 'string' ? parseFloat(value) : value;
  return Number.isFinite(num) ? num : null;
}

function normalizeThemeText(theme?: string | null): string {
  return (theme || '')
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function hooksHaveSameBounds(a?: Hook | null, b?: Hook | null): boolean {
  if (!a || !b) return false;
  const aStart = parseNumericBound(a.start);
  const aEnd = parseNumericBound(a.end);
  const bStart = parseNumericBound(b.start);
  const bEnd = parseNumericBound(b.end);
  if (aStart === null || aEnd === null || bStart === null || bEnd === null) {
    return false;
  }
  return Math.abs(aStart - bStart) < 0.1 && Math.abs(aEnd - bEnd) < 0.1;
}

function themesMatch(aTheme: string, bTheme: string): boolean {
  if (!aTheme || !bTheme) return false;
  return aTheme.includes(bTheme) || bTheme.includes(aTheme);
}

function mergeCanonicalHook(canonical: Hook, incoming?: Hook | null): Hook {
  const merged: Hook = { ...canonical };
  if (!merged.transcript_quote && incoming?.transcript_quote) {
    merged.transcript_quote = incoming.transcript_quote;
  }
  if (!merged.thumbnail_url && incoming?.thumbnail_url) {
    merged.thumbnail_url = incoming.thumbnail_url;
  }
  if (!merged.theme && incoming?.theme) {
    merged.theme = incoming.theme;
  }
  return merged;
}

function parseClipIdMetadata(clipId?: string | null): {
  start: number | null;
  end: number | null;
  theme: string;
} {
  if (!clipId) return { start: null, end: null, theme: '' };
  const parts = clipId.split('_');
  if (parts.length < 2) return { start: null, end: null, theme: '' };
  const start = parseNumericBound(parts[0]);
  const end = parseNumericBound(parts[1]);
  const theme =
    parts.length >= 3 ? parts.slice(2).join(' ').replace(/_/g, ' ') : '';
  return { start, end, theme };
}

function getCurrentHookMatchRank(
  candidate: Hook,
  currentActiveHook?: Hook | null
): number {
  if (
    !currentActiveHook ||
    !hooksHaveSameBounds(candidate, currentActiveHook)
  ) {
    return 0;
  }
  if (
    candidate === currentActiveHook ||
    (candidate._id &&
      currentActiveHook._id &&
      candidate._id === currentActiveHook._id)
  ) {
    return 4;
  }
  const candTheme = normalizeThemeText(candidate.theme);
  const curTheme = normalizeThemeText(currentActiveHook.theme);
  const exactThemeMatch = Boolean(
    candTheme && curTheme && candTheme === curTheme
  );
  const sameIdPresence =
    Boolean(candidate._id) === Boolean(currentActiveHook._id);

  if (exactThemeMatch && sameIdPresence) return 3;
  if (exactThemeMatch) return 2;
  if (sameIdPresence) return 1;
  return 0.5;
}

function scoreCanonicalHookCandidate(
  candidate: Hook,
  targetStart: number,
  targetEnd: number,
  targetTheme: string,
  safetyBuffer: number,
  currentActiveHook?: Hook | null
): ScoredHookCandidate | null {
  const hStart = parseNumericBound(candidate.start);
  const hEnd = parseNumericBound(candidate.end);
  if (hStart === null || hEnd === null) return null;

  const exactDiff = Math.abs(hStart - targetStart) + Math.abs(hEnd - targetEnd);
  const currentMatchRank = getCurrentHookMatchRank(
    candidate,
    currentActiveHook
  );
  const matchesTheme = themesMatch(
    normalizeThemeText(candidate.theme),
    targetTheme
  );

  // Tier 0: Exact boundary match
  if (
    Math.abs(hStart - targetStart) < 0.1 &&
    Math.abs(hEnd - targetEnd) < 0.1
  ) {
    return {
      hook: candidate,
      tier: 0,
      dist: exactDiff,
      currentMatchRank,
      matchesTheme
    };
  }

  // Tier 1: Forward safety-buffer projection (canonical hook -> buffered cut bounds)
  const expectedEnd = Math.ceil(hEnd);
  const startCandidates = [
    Math.max(0, Math.floor(hStart - safetyBuffer)),
    Math.max(0, Math.floor(hStart - 2.0)),
    Math.max(0, Math.floor(hStart))
  ];
  const minStartDiff = Math.min(
    ...startCandidates.map(s => Math.abs(targetStart - s))
  );
  const endDiff = Math.abs(targetEnd - expectedEnd);
  if (minStartDiff < 1.5 && endDiff < 1.5) {
    return {
      hook: candidate,
      tier: 1,
      dist: minStartDiff + endDiff,
      currentMatchRank,
      matchesTheme
    };
  }

  // Tier 2: General proximity match
  if (exactDiff < 5.0) {
    return {
      hook: candidate,
      tier: 2,
      dist: exactDiff,
      currentMatchRank,
      matchesTheme
    };
  }

  return null;
}

function isBetterHookMatch(
  candidate: ScoredHookCandidate,
  currentBest: ScoredHookCandidate | null
): boolean {
  if (!currentBest) return true;
  if (candidate.tier !== currentBest.tier) {
    return candidate.tier < currentBest.tier;
  }
  if (Math.abs(candidate.dist - currentBest.dist) > 0.01) {
    return candidate.dist < currentBest.dist;
  }
  if (candidate.currentMatchRank !== currentBest.currentMatchRank) {
    return candidate.currentMatchRank > currentBest.currentMatchRank;
  }
  if (candidate.matchesTheme !== currentBest.matchesTheme) {
    return candidate.matchesTheme;
  }
  return false;
}

/**
 * Reconciles a safety-buffered hydrated hook/clip against canonical generated or saved hooks
 * so card highlighting and save-state checks preserve original hook timestamps and metadata.
 */
export function resolveCanonicalActiveHook(
  options: CanonicalActiveHookOptions
): Hook | null {
  const {
    incomingHook,
    currentActiveHook,
    clipId,
    hooks,
    savedHooks,
    safetyBuffer = 2.0
  } = options;

  const clipMeta = parseClipIdMetadata(clipId);
  const incomingStart = parseNumericBound(incomingHook?.start);
  const incomingEnd = parseNumericBound(incomingHook?.end);
  const targetStart = incomingStart ?? clipMeta.start;
  const targetEnd = incomingEnd ?? clipMeta.end;

  if (targetStart === null || targetEnd === null) {
    return incomingHook ?? null;
  }

  const targetTheme = normalizeThemeText(incomingHook?.theme || clipMeta.theme);
  const candidates = [...(hooks ?? []), ...(savedHooks ?? [])];

  let best: ScoredHookCandidate | null = null;
  for (const candidate of candidates) {
    const scored = scoreCanonicalHookCandidate(
      candidate,
      targetStart,
      targetEnd,
      targetTheme,
      safetyBuffer,
      currentActiveHook
    );
    if (scored && isBetterHookMatch(scored, best)) {
      best = scored;
    }
  }

  if (best) {
    return mergeCanonicalHook(best.hook, incomingHook);
  }

  // Only preserve currentActiveHook when hook lists are absent and currentActiveHook projects
  // forward onto the buffered incoming bounds (never let an unsnapped fallback override a snapped hook).
  if (incomingHook && currentActiveHook) {
    const curStart = parseNumericBound(currentActiveHook.start);
    const curEnd = parseNumericBound(currentActiveHook.end);
    if (
      curStart !== null &&
      curEnd !== null &&
      curStart >= targetStart - 0.1 &&
      curEnd <= targetEnd + 1.0
    ) {
      const scoredCurrent = scoreCanonicalHookCandidate(
        currentActiveHook,
        targetStart,
        targetEnd,
        targetTheme,
        safetyBuffer,
        currentActiveHook
      );
      const curTheme = normalizeThemeText(currentActiveHook.theme);
      const themeCompatible =
        !curTheme || !targetTheme || themesMatch(curTheme, targetTheme);
      if (
        scoredCurrent &&
        (scoredCurrent.tier === 0 || scoredCurrent.tier === 1) &&
        themeCompatible
      ) {
        return mergeCanonicalHook(currentActiveHook, incomingHook);
      }
    }
  }

  return incomingHook ?? null;
}

function findBestMatchingHookIndex(
  list: Hook[] | null | undefined,
  targetStart: number,
  targetEnd: number
): { index: number; diff: number } {
  if (!Array.isArray(list) || list.length === 0) {
    return { index: -1, diff: 5.0 };
  }

  let bestIndex = -1;
  let minDiff = 5.0;
  list.forEach((hook, idx) => {
    const hStart =
      typeof hook.start === 'string' ? parseFloat(hook.start) : hook.start;
    const hEnd = typeof hook.end === 'string' ? parseFloat(hook.end) : hook.end;
    if (!Number.isFinite(hStart) || !Number.isFinite(hEnd)) return;
    const diff = Math.abs(hStart - targetStart) + Math.abs(hEnd - targetEnd);
    if (diff < minDiff) {
      minDiff = diff;
      bestIndex = idx;
    }
  });
  return { index: bestIndex, diff: minDiff };
}

/**
 * Resolves the matching hook index and sidebar tab ('generated' or 'saved')
 * for a given clip_id based on timestamp proximity.
 */
export function resolveClipHookLocation(
  clipId: string | null | undefined,
  hooks: Hook[] | null | undefined,
  savedHooks: Hook[] | null | undefined
): ClipHookLocation {
  if (!clipId) {
    return { hookIndex: 0, tab: 'generated' };
  }

  const parts = clipId.split('_');
  const part0 = parts[0];
  const part1 = parts[1];
  if (part0 === undefined || part1 === undefined) {
    return { hookIndex: 0, tab: 'generated' };
  }

  const clipStart = parseFloat(part0);
  const clipEnd = parseFloat(part1);
  if (Number.isNaN(clipStart) || Number.isNaN(clipEnd)) {
    return { hookIndex: 0, tab: 'generated' };
  }

  const savedMatch = findBestMatchingHookIndex(savedHooks, clipStart, clipEnd);
  const genMatch = findBestMatchingHookIndex(hooks, clipStart, clipEnd);

  if (
    savedMatch.index >= 0 &&
    (genMatch.index < 0 || savedMatch.diff <= genMatch.diff)
  ) {
    return { hookIndex: savedMatch.index, tab: 'saved' };
  }

  if (genMatch.index >= 0) {
    return { hookIndex: genMatch.index, tab: 'generated' };
  }

  return { hookIndex: 0, tab: 'generated' };
}

/**
 * Finds the matching ReadyClip for a given Hook based on:
 * 1. Timestamp boundaries matching custom safetyBuffer (tolerance < 1.5s)
 * 2. Timestamp boundaries matching default 2.0s buffer (tolerance < 1.5s)
 * 3. Timestamp boundaries matching zero buffer (tolerance < 1.5s)
 * 4. Overlap ratio >= 80% of hook duration
 * 5. Sanitized theme slug comparison
 */
export function findMatchingClip(
  hook: Hook | null | undefined,
  readyClips?: ReadyClip[] | null,
  folderName?: string | null,
  safetyBuffer: number = 2.0
): ReadyClip | undefined {
  if (!readyClips?.length || !folderName || !hook) {
    return undefined;
  }

  const hStart =
    typeof hook.start === 'string' ? parseFloat(hook.start) : hook.start;
  const hEnd = typeof hook.end === 'string' ? parseFloat(hook.end) : hook.end;
  if (isNaN(hStart) || isNaN(hEnd)) {
    return undefined;
  }

  const hookDuration = hEnd - hStart;

  return readyClips.find(c => {
    if (c.folder_name !== folderName) return false;
    const parts = c.clip_id.split('_');
    const part0 = parts[0];
    const part1 = parts[1];
    if (part0 === undefined || part1 === undefined) return false;
    const cStart = parseFloat(part0);
    const cEnd = parseFloat(part1);
    if (isNaN(cStart) || isNaN(cEnd)) return false;

    // 1. Custom safety buffer interval
    const expectedStart = Math.max(0, Math.floor(hStart - safetyBuffer));
    const expectedEnd = Math.ceil(hEnd);
    if (
      Math.abs(cStart - expectedStart) < 1.5 &&
      Math.abs(cEnd - expectedEnd) < 1.5
    ) {
      return true;
    }

    // 2. Default 2.0s safety buffer interval
    const expectedStartDefault = Math.max(0, Math.floor(hStart - 2.0));
    if (
      Math.abs(cStart - expectedStartDefault) < 1.5 &&
      Math.abs(cEnd - expectedEnd) < 1.5
    ) {
      return true;
    }

    // 3. Zero safety buffer interval
    const expectedStartNone = Math.max(0, Math.floor(hStart));
    if (
      Math.abs(cStart - expectedStartNone) < 1.5 &&
      Math.abs(cEnd - expectedEnd) < 1.5
    ) {
      return true;
    }

    // 4. Overlap ratio >= 80%
    if (hookDuration > 0) {
      const overlapStart = Math.max(cStart, hStart);
      const overlapEnd = Math.min(cEnd, hEnd);
      const overlap = overlapEnd - overlapStart;
      if (overlap > 0 && overlap / hookDuration >= 0.8) {
        return true;
      }
    }

    // 5. Theme slug matching
    if (hook.theme && parts.length >= 3) {
      const cleanHookTheme = hook.theme
        .toLowerCase()
        .replace(/[^\w\s-]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      const clipThemeStr = parts.slice(2).join(' ').replace(/_/g, ' ');
      const cleanClipTheme = clipThemeStr
        .toLowerCase()
        .replace(/[^\w\s-]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (
        cleanHookTheme &&
        cleanClipTheme &&
        (cleanClipTheme.includes(cleanHookTheme) ||
          cleanHookTheme.includes(cleanClipTheme))
      ) {
        return true;
      }
    }

    return false;
  });
}

/**
 * Determines if a Hook is considered already rendered into a ReadyClip.
 * Returns false if background extraction is currently running for this hook or matching clip.
 */
export function isHookRendered(
  hook: Hook | null | undefined,
  readyClips?: ReadyClip[] | null,
  folderName?: string | null,
  jobStatus?: string | null,
  activeHook?: Hook | null,
  clipId?: string | null,
  safetyBuffer: number = 2.0
): boolean {
  if (!hook) return false;

  const status = jobStatus || '';
  if (['cutting', 'transcribing', 'queued'].includes(status)) {
    if (activeHook) {
      const hStart =
        typeof hook.start === 'string' ? parseFloat(hook.start) : hook.start;
      const hEnd =
        typeof hook.end === 'string' ? parseFloat(hook.end) : hook.end;
      const aStart =
        typeof activeHook.start === 'string'
          ? parseFloat(activeHook.start)
          : activeHook.start;
      const aEnd =
        typeof activeHook.end === 'string'
          ? parseFloat(activeHook.end)
          : activeHook.end;
      if (Math.abs(aStart - hStart) < 0.1 && Math.abs(aEnd - hEnd) < 0.1) {
        return false;
      }
    }
  }

  const matchingClip = findMatchingClip(
    hook,
    readyClips,
    folderName,
    safetyBuffer
  );
  if (!matchingClip) return false;

  if (
    ['cutting', 'transcribing', 'queued'].includes(status) &&
    clipId === matchingClip.clip_id
  ) {
    return false;
  }

  return true;
}

/**
 * HookClipMatcher encapsulates hook-to-clip matching heuristics
 * and rendered state evaluation.
 */
export class HookClipMatcher {
  private options: HookClipMatcherOptions;

  constructor(options: HookClipMatcherOptions = {}) {
    this.options = options;
  }

  public findMatchingClip(
    hook: Hook | null | undefined,
    overrideBuffer?: number
  ): ReadyClip | undefined {
    return findMatchingClip(
      hook,
      this.options.readyClips,
      this.options.folderName,
      overrideBuffer ?? this.options.safetyBuffer ?? 2.0
    );
  }

  public isHookRendered(
    hook: Hook | null | undefined,
    overrideBuffer?: number
  ): boolean {
    return isHookRendered(
      hook,
      this.options.readyClips,
      this.options.folderName,
      this.options.jobStatus,
      this.options.activeHook,
      this.options.clipId,
      overrideBuffer ?? this.options.safetyBuffer ?? 2.0
    );
  }

  public static findMatchingClip = findMatchingClip;
  public static isHookRendered = isHookRendered;
  public static resolveClipHookLocation = resolveClipHookLocation;
  public static resolveCanonicalActiveHook = resolveCanonicalActiveHook;
}
