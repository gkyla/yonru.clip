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

export interface HookCutBounds {
  start: number;
  end: number;
}

interface HookMatchContext {
  expectedStart: number;
  expectedStartDefault: number;
  expectedStartNone: number;
  expectedEnd: number;
  rawTheme: string;
  normalizedTheme: string | null;
}

const CUT_BOUNDS_EPSILON = 1e-9;

export function deriveHookCutBounds(
  hook: Pick<Hook, 'start' | 'end'> | null | undefined,
  safetyBuffer: number = 2.0
): HookCutBounds | null {
  if (!hook) return null;
  const hStart = parseNumericBound(hook.start);
  const hEnd = parseNumericBound(hook.end);
  if (hStart === null || hEnd === null || hStart < 0 || hEnd <= 0) {
    return null;
  }
  const start = Math.max(
    0,
    Math.floor(hStart - safetyBuffer + CUT_BOUNDS_EPSILON)
  );
  const end = Math.ceil(hEnd - CUT_BOUNDS_EPSILON);
  if (end <= start) return null;
  return { start, end };
}

export function parseClipCutBounds(
  clipId: string | null | undefined
): HookCutBounds | null {
  if (!clipId) return null;
  const parts = clipId.split('_');
  if (parts.length < 2) return null;
  const start = parseNumericBound(parts[0]);
  const end = parseNumericBound(parts[1]);
  if (start === null || end === null) return null;
  return { start, end };
}

interface IndexedReadyClip {
  clip: ReadyClip;
  start: number;
  end: number;
  normalizedTheme: string;
}

interface HookMatchCacheEntry {
  start: number | string | undefined;
  end: number | string | undefined;
  theme: string | undefined;
  match: ReadyClip | undefined;
}

const ACTIVE_EXTRACTION_STATUSES = new Set([
  'fetching',
  'cutting',
  'transcribing',
  'queued'
]);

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

function boundsWithinEpsilon(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
  epsilon: number = 0.1
): boolean {
  return Math.abs(aStart - bStart) < epsilon && Math.abs(aEnd - bEnd) < epsilon;
}

export function hooksHaveSameBounds(a?: Hook | null, b?: Hook | null): boolean {
  if (!a || !b) return false;
  const aStart = parseNumericBound(a.start);
  const aEnd = parseNumericBound(a.end);
  const bStart = parseNumericBound(b.start);
  const bEnd = parseNumericBound(b.end);
  if (aStart === null || aEnd === null || bStart === null || bEnd === null) {
    return false;
  }
  return boundsWithinEpsilon(aStart, aEnd, bStart, bEnd);
}

export type HookBoundsIndex = Map<number, Hook[]>;

/**
 * Buckets hooks by rounded start second so bound-equality checks run in O(1).
 */
export function indexHooksByBounds(
  hooksList: Hook[] | null | undefined
): HookBoundsIndex {
  const index: HookBoundsIndex = new Map();
  if (!hooksList?.length) return index;
  for (const hook of hooksList) {
    const hStart = parseNumericBound(hook.start);
    const hEnd = parseNumericBound(hook.end);
    if (hStart === null || hEnd === null) continue;
    const bucket = Math.round(hStart);
    const list = index.get(bucket);
    if (list) {
      list.push(hook);
    } else {
      index.set(bucket, [hook]);
    }
  }
  return index;
}

/**
 * Finds the first hook matching target bounds (< 0.1s) in an indexed bucket map.
 */
export function findHookByBoundsInIndex(
  index: HookBoundsIndex,
  target: Hook | null | undefined
): Hook | undefined {
  if (!target || index.size === 0) return undefined;
  const tStart = parseNumericBound(target.start);
  const tEnd = parseNumericBound(target.end);
  if (tStart === null || tEnd === null) return undefined;

  const center = Math.round(tStart);
  for (let b = center - 1; b <= center + 1; b++) {
    const candidates = index.get(b);
    if (!candidates) continue;
    for (const candidate of candidates) {
      const cStart = parseNumericBound(candidate.start);
      const cEnd = parseNumericBound(candidate.end);
      if (
        cStart !== null &&
        cEnd !== null &&
        boundsWithinEpsilon(cStart, cEnd, tStart, tEnd)
      ) {
        return candidate;
      }
    }
  }
  return undefined;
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

function buildHookMatchContext(
  hook: Hook | null | undefined,
  safetyBuffer: number
): HookMatchContext | null {
  if (!hook) return null;
  const hStart = parseNumericBound(hook.start);
  const hEnd = parseNumericBound(hook.end);
  if (hStart === null || hEnd === null || hStart < 0 || hEnd <= 0) {
    return null;
  }
  const expectedStart = Math.max(
    0,
    Math.floor(hStart - safetyBuffer + CUT_BOUNDS_EPSILON)
  );
  const expectedStartDefault = Math.max(
    0,
    Math.floor(hStart - 2.0 + CUT_BOUNDS_EPSILON)
  );
  const expectedStartNone = Math.max(
    0,
    Math.floor(hStart + CUT_BOUNDS_EPSILON)
  );
  const expectedEnd = Math.ceil(hEnd - CUT_BOUNDS_EPSILON);
  if (
    expectedEnd <=
    Math.min(expectedStart, expectedStartDefault, expectedStartNone)
  ) {
    return null;
  }
  return {
    expectedStart,
    expectedStartDefault,
    expectedStartNone,
    expectedEnd,
    rawTheme: hook.theme || '',
    normalizedTheme: null
  };
}

interface ClipMatchRank {
  bufferTier: 0 | 1 | 2;
  themeRank: 0 | 1;
}

function scoreClipMatch(
  ctx: HookMatchContext,
  cStart: number,
  cEnd: number,
  getNormalizedClipTheme: () => string
): ClipMatchRank | null {
  if (Math.abs(cEnd - ctx.expectedEnd) >= 1e-6) {
    return null;
  }

  let bufferTier: 0 | 1 | 2 | null = null;
  if (
    ctx.expectedEnd > ctx.expectedStart &&
    Math.abs(cStart - ctx.expectedStart) < 1e-6
  ) {
    bufferTier = 0;
  } else if (
    ctx.expectedEnd > ctx.expectedStartDefault &&
    Math.abs(cStart - ctx.expectedStartDefault) < 1e-6
  ) {
    bufferTier = 1;
  } else if (
    ctx.expectedEnd > ctx.expectedStartNone &&
    Math.abs(cStart - ctx.expectedStartNone) < 1e-6
  ) {
    bufferTier = 2;
  }

  if (bufferTier === null) {
    return null;
  }

  let themeRank: 0 | 1 = 1;
  if (ctx.rawTheme) {
    const cleanClipTheme = getNormalizedClipTheme();
    if (cleanClipTheme) {
      if (ctx.normalizedTheme === null) {
        ctx.normalizedTheme = normalizeThemeText(ctx.rawTheme);
      }
      if (themesMatch(ctx.normalizedTheme, cleanClipTheme)) {
        themeRank = 0;
      }
    }
  }

  return { bufferTier, themeRank };
}

function isBetterClipRank(
  candidate: ClipMatchRank,
  best: ClipMatchRank | null
): boolean {
  if (!best) return true;
  if (candidate.bufferTier !== best.bufferTier) {
    return candidate.bufferTier < best.bufferTier;
  }
  return candidate.themeRank < best.themeRank;
}

function indexClipsForFolder(
  readyClips: ReadyClip[] | null | undefined,
  folderName: string | null | undefined
): IndexedReadyClip[] {
  if (!readyClips?.length || !folderName) {
    return [];
  }
  const indexed: IndexedReadyClip[] = [];
  for (const clip of readyClips) {
    if (clip.folder_name !== folderName) continue;
    const bounds = parseClipCutBounds(clip.clip_id);
    if (!bounds || bounds.end <= bounds.start) continue;
    const parts = clip.clip_id.split('_');
    const normalizedTheme =
      parts.length >= 3
        ? normalizeThemeText(parts.slice(2).join(' ').replace(/_/g, ' '))
        : '';
    indexed.push({
      clip,
      start: bounds.start,
      end: bounds.end,
      normalizedTheme
    });
  }
  return indexed;
}

/**
 * Finds the matching ReadyClip for a given Hook using strict exact derived cut bounds:
 * 1. Exact custom safetyBuffer cut bounds (floor(start - buffer), ceil(end))
 * 2. Exact default 2.0s buffer cut bounds
 * 3. Exact legacy 0s buffer cut bounds
 * Ties on identical exact cut bounds are broken by normalized theme match.
 */
export function findMatchingClip(
  hook: Hook | null | undefined,
  readyClips?: ReadyClip[] | null,
  folderName?: string | null,
  safetyBuffer: number = 2.0
): ReadyClip | undefined {
  if (!readyClips?.length || !folderName) {
    return undefined;
  }

  const ctx = buildHookMatchContext(hook, safetyBuffer);
  if (!ctx) {
    return undefined;
  }

  let bestClip: ReadyClip | undefined;
  let bestRank: ClipMatchRank | null = null;
  for (const c of readyClips) {
    if (c.folder_name !== folderName) continue;
    const bounds = parseClipCutBounds(c.clip_id);
    if (!bounds) continue;
    const parts = c.clip_id.split('_');

    const rank = scoreClipMatch(ctx, bounds.start, bounds.end, () =>
      parts.length >= 3
        ? normalizeThemeText(parts.slice(2).join(' ').replace(/_/g, ' '))
        : ''
    );
    if (rank && isBetterClipRank(rank, bestRank)) {
      bestRank = rank;
      bestClip = c;
    }
  }
  return bestClip;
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

  const isExtracting = ACTIVE_EXTRACTION_STATUSES.has(jobStatus || '');
  if (isExtracting && hooksHaveSameBounds(hook, activeHook)) {
    return false;
  }

  const matchingClip = findMatchingClip(
    hook,
    readyClips,
    folderName,
    safetyBuffer
  );
  if (!matchingClip) return false;

  if (isExtracting && clipId === matchingClip.clip_id) {
    return false;
  }

  return true;
}

export interface HookMatcherRuntimeState {
  jobStatus?: string | null;
  activeHook?: Hook | null;
  clipId?: string | null;
}

/**
 * HookClipMatcher pre-indexes folder-scoped ReadyClips so callers reuse the index
 * and WeakMap match cache across transient jobStatus, activeHook, or clipId updates.
 */
export class HookClipMatcher {
  private readonly indexedClips: IndexedReadyClip[];
  private readonly defaultSafetyBuffer: number;
  private readonly runtimeState: HookMatcherRuntimeState;
  private readonly matchCache = new WeakMap<Hook, HookMatchCacheEntry>();

  constructor(options: HookClipMatcherOptions = {}) {
    this.indexedClips = indexClipsForFolder(
      options.readyClips,
      options.folderName
    );
    this.defaultSafetyBuffer = options.safetyBuffer ?? 2.0;
    this.runtimeState = {
      jobStatus: options.jobStatus,
      activeHook: options.activeHook,
      clipId: options.clipId
    };
  }

  public isActiveHook(
    hook: Hook | null | undefined,
    activeHookOverride?: Hook | null
  ): boolean {
    const targetActive =
      activeHookOverride !== undefined
        ? activeHookOverride
        : this.runtimeState.activeHook;
    return hooksHaveSameBounds(hook, targetActive);
  }

  private lookupAgainstIndex(
    hook: Hook | null | undefined,
    safetyBuffer: number
  ): ReadyClip | undefined {
    const ctx = buildHookMatchContext(hook, safetyBuffer);
    if (!ctx || this.indexedClips.length === 0) {
      return undefined;
    }
    let bestClip: ReadyClip | undefined;
    let bestRank: ClipMatchRank | null = null;
    for (const entry of this.indexedClips) {
      const rank = scoreClipMatch(
        ctx,
        entry.start,
        entry.end,
        () => entry.normalizedTheme
      );
      if (rank && isBetterClipRank(rank, bestRank)) {
        bestRank = rank;
        bestClip = entry.clip;
      }
    }
    return bestClip;
  }

  public findMatchingClip(
    hook: Hook | null | undefined,
    overrideBuffer?: number
  ): ReadyClip | undefined {
    if (!hook || this.indexedClips.length === 0) {
      return undefined;
    }

    const useDefaultCache =
      overrideBuffer === undefined ||
      overrideBuffer === this.defaultSafetyBuffer;

    if (useDefaultCache) {
      const cached = this.matchCache.get(hook);
      if (
        cached &&
        cached.start === hook.start &&
        cached.end === hook.end &&
        cached.theme === hook.theme
      ) {
        return cached.match;
      }
    }

    const safetyBuffer = overrideBuffer ?? this.defaultSafetyBuffer;
    const match = this.lookupAgainstIndex(hook, safetyBuffer);

    if (useDefaultCache) {
      this.matchCache.set(hook, {
        start: hook.start,
        end: hook.end,
        theme: hook.theme,
        match
      });
    }

    return match;
  }

  public isHookRendered(
    hook: Hook | null | undefined,
    overrideBuffer?: number,
    runtimeOverride?: HookMatcherRuntimeState
  ): boolean {
    if (!hook) return false;
    const jobStatus = runtimeOverride
      ? runtimeOverride.jobStatus
      : this.runtimeState.jobStatus;
    const activeHook = runtimeOverride
      ? runtimeOverride.activeHook
      : this.runtimeState.activeHook;
    const clipId = runtimeOverride
      ? runtimeOverride.clipId
      : this.runtimeState.clipId;

    const isExtracting = ACTIVE_EXTRACTION_STATUSES.has(jobStatus || '');
    if (isExtracting && hooksHaveSameBounds(hook, activeHook)) {
      return false;
    }

    const matchingClip = this.findMatchingClip(hook, overrideBuffer);
    if (!matchingClip) return false;

    if (isExtracting && clipId === matchingClip.clip_id) {
      return false;
    }

    return true;
  }

  public static findMatchingClip = findMatchingClip;
  public static isHookRendered = isHookRendered;
  public static resolveClipHookLocation = resolveClipHookLocation;
  public static resolveCanonicalActiveHook = resolveCanonicalActiveHook;
}
