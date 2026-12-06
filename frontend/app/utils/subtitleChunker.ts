/**
 * SubtitleLayoutEngine — Deep Domain Engine for Subtitle Chunking,
 * Needleman-Wunsch Word Alignment, Start/Duration Scaling, and Timestamp Lookups.
 */

import type { TranscriptSegment, TranscriptWord } from '../types/clipper';

export interface ChunkerFlatWord {
  text: string;
  start: number;
  mediaStart?: number;
  duration: number;
  end: number;
}

export interface ChunkerSegment {
  text: string;
  start: number;
  mediaStart?: number;
  duration: number;
  end?: number;
  words?: ChunkerFlatWord[];
  id?: string;
}

export type SubtitleChunk = ChunkerSegment;

interface FlatWordBinding {
  segment: TranscriptSegment;
  sourceWord?: TranscriptWord;
}

export interface ChunkLookupOptions {
  syncOffsetMs?: number;
  isZeroBased?: boolean;
  hookStart?: number;
  thumbnailDuration?: number;
  useMediaTime?: boolean;
}

export interface RemotionWord {
  word: string;
  start: number;
  end: number;
}

export interface RemotionSubtitleTiming {
  words: RemotionWord[];
  wordTimings: RemotionWord[];
  wordsData: RemotionWord[];
  allWordTimings: RemotionWord[];
}

export type RemotionTranscriptSegment = TranscriptSegment;

const MONOTONIC_FLOAT_EPSILON = 1e-9;

/**
 * Deep Subtitle Layout Engine encapsulating transcript grouping,
 * sequence alignment, duration scaling, and time searches.
 */
export class SubtitleLayoutEngine {
  private _masterTranscript: TranscriptSegment[] = [];
  private _mode: string = 'word';
  private _flatWords: ChunkerFlatWord[] = [];
  private _chunks: SubtitleChunk[] = [];
  private _wordBindings = new Map<ChunkerFlatWord, FlatWordBinding>();
  private _segmentWords = new Map<TranscriptSegment, ChunkerFlatWord[]>();
  private _isMonotonic: boolean = true;
  private _isMediaMonotonic: boolean = true;
  private _timelineCursor: number = 0;
  private _mediaCursor: number = 0;

  constructor(
    masterTranscript: TranscriptSegment[] = [],
    mode: string = 'word'
  ) {
    this._mode = mode || 'word';
    this.setTranscript(masterTranscript);
  }

  // --- Getters & Setters ---

  public get masterTranscript(): TranscriptSegment[] {
    return this._masterTranscript;
  }

  public get mode(): string {
    return this._mode;
  }

  public set mode(newMode: string) {
    this._mode = newMode || 'word';
    this._rebuildChunks();
  }

  public get chunks(): SubtitleChunk[] {
    return this._chunks;
  }

  public get flatWords(): ChunkerFlatWord[] {
    return this._flatWords;
  }

  public get isMonotonic(): boolean {
    return this._isMonotonic;
  }

  public get isMediaMonotonic(): boolean {
    return this._isMediaMonotonic;
  }

  public setTranscript(segments: TranscriptSegment[]): void {
    this._masterTranscript = segments || [];
    this._rebuildChunks();
  }

  /**
   * Project Remotion words (chunked display) and wordTimings (flat word-level timings)
   * honoring syncOffsetMs and prioritizing true acoustic Whisper timestamps when present.
   */
  public getRemotionTimings(options?: {
    syncOffsetMs?: number;
  }): RemotionSubtitleTiming {
    return SubtitleLayoutEngine.extractRemotionProps(
      this._masterTranscript,
      this._mode,
      options?.syncOffsetMs ?? 0
    );
  }

  /**
   * Static entry point: projects Remotion words and wordTimings from a transcript snapshot.
   * If seg.words exists (Whisper word-level timestamps), acoustic timestamps are strictly preserved.
   * If missing, words are cleanly synthesized from whitespace distribution across segment duration.
   */
  public static extractRemotionProps(
    transcript: TranscriptSegment[] | null | undefined,
    mode: string = 'word',
    syncOffsetMs: number = 0
  ): RemotionSubtitleTiming {
    const wordsData: RemotionWord[] = [];
    const allWordTimings: RemotionWord[] = [];

    const syncOffsetSec = (syncOffsetMs || 0) / 1000;

    const flatWords: Array<{
      text: string;
      start: number;
      duration: number;
      end: number;
    }> = [];

    if (transcript && Array.isArray(transcript)) {
      transcript.forEach(seg => {
        if (!seg) return;
        const segText = (seg.text || '').trim();
        if (!segText) return;

        const segmentDuration =
          typeof seg.duration === 'string'
            ? parseFloat(seg.duration)
            : seg.duration;
        const rawSegmentStart =
          typeof seg.start === 'string' ? parseFloat(seg.start) : seg.start;
        const segmentStart =
          typeof seg.mediaStart === 'number' && Number.isFinite(seg.mediaStart)
            ? seg.mediaStart
            : rawSegmentStart;
        if (segmentDuration <= 0) return;

        const relativeStart = segmentStart + syncOffsetSec;

        // 1. Acoustic Whisper timestamps take absolute priority
        if (seg.words && Array.isArray(seg.words) && seg.words.length > 0) {
          seg.words.forEach(w => {
            const wText = (w.text || '').trim();
            if (!wText) return;
            const hasMediaStart =
              typeof w.mediaStart === 'number' && Number.isFinite(w.mediaStart);
            const rawWordStart =
              typeof w.start === 'string' ? parseFloat(w.start) : w.start;
            const wStartRaw = hasMediaStart ? w.mediaStart! : rawWordStart;
            const wDurRaw =
              typeof w.duration === 'string'
                ? parseFloat(w.duration)
                : w.duration;
            const wStart = (wStartRaw || 0) + syncOffsetSec;
            let wDur = wDurRaw || 0;
            let wEnd: number;
            if (hasMediaStart) {
              const rawEnd =
                w.end !== undefined
                  ? typeof w.end === 'string'
                    ? parseFloat(w.end)
                    : w.end
                  : (rawWordStart || 0) + wDur;
              const resolvedDur =
                wDur > 0 ? wDur : Math.max(0, rawEnd - (rawWordStart || 0));
              wDur = resolvedDur;
              wEnd = wStart + resolvedDur;
            } else {
              wEnd =
                w.end !== undefined
                  ? (typeof w.end === 'string' ? parseFloat(w.end) : w.end) +
                    syncOffsetSec
                  : wStart + wDur;
            }

            flatWords.push({
              text: wText,
              start: wStart,
              duration: wDur,
              end: wEnd
            });

            allWordTimings.push({
              word: wText,
              start: wStart,
              end: wEnd
            });
          });
        } else {
          // 2. Synthesized fallback: uniform distribution across segment duration
          const rawWords = segText.split(/\s+/).filter(w => w.length > 0);
          if (rawWords.length === 0) return;

          const wordDur = segmentDuration / rawWords.length;

          rawWords.forEach((w: string, idx: number) => {
            const wStart = relativeStart + idx * wordDur;
            const wEnd = relativeStart + (idx + 1) * wordDur;

            flatWords.push({
              text: w,
              start: wStart,
              duration: wordDur,
              end: wEnd
            });

            allWordTimings.push({
              word: w,
              start: wStart,
              end: wEnd
            });
          });
        }
      });
    }

    if (flatWords.length > 0) {
      const activeMode = mode || 'word';

      if (activeMode === 'word' || activeMode === '1_word') {
        flatWords.forEach(w => {
          wordsData.push({
            word: w.text,
            start: w.start,
            end: w.end
          });
        });
      } else if (activeMode.endsWith('_words')) {
        let numWords = 1;
        const match = activeMode.match(/^(\d+)_(?:word|words)$/);
        if (match && match[1]) {
          numWords = parseInt(match[1], 10) || 1;
        }

        for (let i = 0; i < flatWords.length; i += numWords) {
          const chunk = flatWords.slice(i, i + numWords);
          if (chunk.length > 0) {
            const first = chunk[0];
            const last = chunk[chunk.length - 1];
            if (first && last) {
              const start = first.start;
              const end = last.end;
              const text = chunk.map(w => w.text).join(' ');
              wordsData.push({
                word: text,
                start,
                end
              });
            }
          }
        }
      } else {
        flatWords.forEach(w => {
          wordsData.push({
            word: w.text,
            start: w.start,
            end: w.end
          });
        });
      }
    }

    return {
      words: wordsData,
      wordTimings: allWordTimings,
      wordsData,
      allWordTimings
    };
  }

  // --- Chunk Building & Layout Logic ---

  private _getChunkBounds(
    chunk: SubtitleChunk,
    useMediaTime: boolean
  ): { start: number; end: number } {
    if (useMediaTime) {
      const hasMediaStart =
        typeof chunk.mediaStart === 'number' &&
        Number.isFinite(chunk.mediaStart);
      const start = hasMediaStart ? chunk.mediaStart! : chunk.start;
      const end = hasMediaStart
        ? start + chunk.duration
        : (chunk.end ?? chunk.start + chunk.duration);
      return { start, end };
    }
    const start = chunk.start;
    const end = chunk.end ?? chunk.start + chunk.duration;
    return { start, end };
  }

  private _isAxisMonotonic(useMediaTime: boolean): boolean {
    let prevStart = -Infinity;
    let prevEnd = -Infinity;
    for (let i = 0; i < this._chunks.length; i++) {
      const { start, end } = this._getChunkBounds(
        this._chunks[i]!,
        useMediaTime
      );
      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        end < start ||
        start < prevStart ||
        end < prevEnd ||
        start < prevEnd - MONOTONIC_FLOAT_EPSILON
      ) {
        return false;
      }
      prevStart = start;
      prevEnd = end;
    }
    return true;
  }

  private _recomputeMonotonic(): void {
    this._isMonotonic = this._isAxisMonotonic(false);
    this._isMediaMonotonic = this._isAxisMonotonic(true);
    this._timelineCursor = 0;
    this._mediaCursor = 0;
  }

  private _rebuildChunks(): void {
    this._wordBindings.clear();
    this._segmentWords.clear();
    this._timelineCursor = 0;
    this._mediaCursor = 0;

    if (!this._masterTranscript || this._masterTranscript.length === 0) {
      this._flatWords = [];
      this._chunks = [];
      this._isMonotonic = true;
      this._isMediaMonotonic = true;
      return;
    }

    const flatWords: ChunkerFlatWord[] = [];

    this._masterTranscript.forEach(seg => {
      const segFlatWords: ChunkerFlatWord[] = [];
      this._segmentWords.set(seg, segFlatWords);

      if (seg.words && Array.isArray(seg.words) && seg.words.length > 0) {
        seg.words.forEach(w => {
          const wText = (w.text || '').trim();
          if (!wText) return;
          const wStart = Number(w.start) || 0;
          const wDuration = Number(w.duration) || 0;
          const wordObj: ChunkerFlatWord = {
            text: wText,
            start: wStart,
            ...(typeof w.mediaStart === 'number' &&
            Number.isFinite(w.mediaStart)
              ? { mediaStart: w.mediaStart }
              : {}),
            duration: wDuration,
            end: w.end !== undefined ? Number(w.end) : wStart + wDuration
          };
          this._wordBindings.set(wordObj, { segment: seg, sourceWord: w });
          flatWords.push(wordObj);
          segFlatWords.push(wordObj);
        });
      } else {
        const wordObj: ChunkerFlatWord = {
          text: seg.text || '',
          start: seg.start,
          ...(typeof seg.mediaStart === 'number' &&
          Number.isFinite(seg.mediaStart)
            ? { mediaStart: seg.mediaStart }
            : {}),
          duration: seg.duration,
          end: seg.start + seg.duration
        };
        this._wordBindings.set(wordObj, { segment: seg });
        flatWords.push(wordObj);
        segFlatWords.push(wordObj);
      }
    });

    this._flatWords = flatWords;

    const mode = this._mode || 'word';
    let grouped: SubtitleChunk[] = [];

    if (mode === 'word' || mode === '1_word') {
      grouped = flatWords.map(w => ({
        text: w.text,
        start: w.start,
        ...(typeof w.mediaStart === 'number' && Number.isFinite(w.mediaStart)
          ? { mediaStart: w.mediaStart }
          : {}),
        duration: w.duration,
        end: w.end,
        words: [w]
      }));
    } else if (mode.endsWith('_words')) {
      let numWords = 1;
      const match = mode.match(/^(\d+)_(?:word|words)$/);
      if (match && match[1]) {
        numWords = parseInt(match[1], 10) || 1;
      }

      for (let i = 0; i < flatWords.length; i += numWords) {
        const chunk = flatWords.slice(i, i + numWords);
        const first = chunk[0];
        const last = chunk[chunk.length - 1];
        if (first && last) {
          grouped.push({
            text: chunk
              .map(w => w.text)
              .filter(t => t.length > 0)
              .join(' '),
            start: first.start,
            ...(typeof first.mediaStart === 'number' &&
            Number.isFinite(first.mediaStart)
              ? { mediaStart: first.mediaStart }
              : {}),
            duration: last.end - first.start,
            end: last.end,
            words: chunk
          });
        }
      }
    } else if (mode === 'full') {
      if (flatWords.length > 0) {
        const first = flatWords[0]!;
        const last = flatWords[flatWords.length - 1]!;
        grouped = [
          {
            text: flatWords
              .map(w => w.text)
              .filter(t => t.length > 0)
              .join(' '),
            start: first.start,
            ...(typeof first.mediaStart === 'number' &&
            Number.isFinite(first.mediaStart)
              ? { mediaStart: first.mediaStart }
              : {}),
            duration: last.end - first.start,
            end: last.end,
            words: [...flatWords]
          }
        ];
      }
    } else {
      grouped = flatWords.map(w => ({
        text: w.text,
        start: w.start,
        ...(typeof w.mediaStart === 'number' && Number.isFinite(w.mediaStart)
          ? { mediaStart: w.mediaStart }
          : {}),
        duration: w.duration,
        end: w.end,
        words: [w]
      }));
    }

    this._chunks = grouped;
    this._recomputeMonotonic();
  }

  // --- Playback & Time Lookups ---

  private _chunkContainsTime(
    idx: number,
    searchTime: number,
    useMediaTime: boolean
  ): boolean {
    const chunk = this._chunks[idx];
    if (!chunk) return false;
    const { start, end } = this._getChunkBounds(chunk, useMediaTime);
    return searchTime >= start && searchTime < end;
  }

  private _backtrackFirstMatch(
    idx: number,
    searchTime: number,
    useMediaTime: boolean
  ): number {
    let match = idx;
    while (
      match > 0 &&
      this._chunkContainsTime(match - 1, searchTime, useMediaTime)
    ) {
      match--;
    }
    return match;
  }

  public findChunkIndexAt(
    currentTime: number,
    options: ChunkLookupOptions = {}
  ): number {
    if (!this._chunks || this._chunks.length === 0) return -1;

    const offsetSec = (options.syncOffsetMs || 0) / 1000;
    const thumbSec = options.thumbnailDuration || 0;
    const relativeTime = Math.max(0, currentTime - thumbSec);
    const useMediaTime = Boolean(options.useMediaTime);

    const firstSeg = this._masterTranscript[0];
    const firstStart = useMediaTime
      ? (firstSeg?.mediaStart ?? firstSeg?.start ?? 0)
      : (firstSeg?.start ?? 0);
    const hookStart = options.hookStart || 0;
    const isZeroBased = options.isZeroBased ?? firstStart < hookStart - 2;

    const searchTime = isZeroBased
      ? relativeTime + offsetSec
      : hookStart + relativeTime + offsetSec;

    if (!Number.isFinite(searchTime)) return -1;

    const isAxisMonotonic = useMediaTime
      ? this._isMediaMonotonic
      : this._isMonotonic;

    if (isAxisMonotonic) {
      const len = this._chunks.length;
      const c = useMediaTime ? this._mediaCursor : this._timelineCursor;
      const setCursor = (pos: number) => {
        if (useMediaTime) {
          this._mediaCursor = pos;
        } else {
          this._timelineCursor = pos;
        }
      };

      if (c >= 0 && c < len) {
        const { start: cStart, end: cEnd } = this._getChunkBounds(
          this._chunks[c]!,
          useMediaTime
        );
        if (searchTime >= cStart && searchTime < cEnd) {
          const match = this._backtrackFirstMatch(c, searchTime, useMediaTime);
          setCursor(match);
          return match;
        }
        if (searchTime >= cEnd) {
          if (c + 1 >= len) {
            return -1;
          }
          const { start: nextStart, end: nextEnd } = this._getChunkBounds(
            this._chunks[c + 1]!,
            useMediaTime
          );
          if (searchTime < nextStart) {
            return -1;
          }
          if (searchTime < nextEnd) {
            const match = this._backtrackFirstMatch(
              c + 1,
              searchTime,
              useMediaTime
            );
            setCursor(match);
            return match;
          }
        } else if (
          c - 1 >= 0 &&
          this._chunkContainsTime(c - 1, searchTime, useMediaTime)
        ) {
          const match = this._backtrackFirstMatch(
            c - 1,
            searchTime,
            useMediaTime
          );
          setCursor(match);
          return match;
        }
      }

      const { start: firstChunkStart } = this._getChunkBounds(
        this._chunks[0]!,
        useMediaTime
      );
      if (searchTime < firstChunkStart) {
        setCursor(0);
        return -1;
      }

      let lo = 0;
      let hi = len - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >>> 1;
        const { start, end } = this._getChunkBounds(
          this._chunks[mid]!,
          useMediaTime
        );
        if (searchTime < start) {
          hi = mid - 1;
        } else if (searchTime >= end) {
          lo = mid + 1;
        } else {
          const match = this._backtrackFirstMatch(
            mid,
            searchTime,
            useMediaTime
          );
          setCursor(match);
          return match;
        }
      }
      setCursor(Math.max(0, Math.min(len - 1, hi)));
      return -1;
    }

    return this._chunks.findIndex((_, idx) =>
      this._chunkContainsTime(idx, searchTime, useMediaTime)
    );
  }

  public getChunkAt(
    currentTime: number,
    options: ChunkLookupOptions = {}
  ): SubtitleChunk | null {
    const idx = this.findChunkIndexAt(currentTime, options);
    return idx !== -1 && this._chunks[idx] ? this._chunks[idx] : null;
  }

  // --- Word Alignment & Text Edits (Needleman-Wunsch) ---

  public updateChunkText(chunkIndex: number, newText: string): boolean {
    const chunk = this._chunks[chunkIndex];
    if (!chunk) return false;

    chunk.text = newText;
    if (!chunk.words || !chunk.words.length) return true;

    const words = newText.split(/\s+/).filter(w => w.length > 0);
    const flatWordsInSeg = chunk.words;

    if (!words.length) {
      flatWordsInSeg.forEach(w => {
        w.text = '';
        const binding = this._wordBindings.get(w);
        if (binding?.sourceWord) {
          binding.sourceWord.text = '';
        }
      });
    } else {
      const m = flatWordsInSeg.length;
      const n = words.length;

      const dp: number[][] = Array.from({ length: m + 1 }, () =>
        Array(n + 1).fill(-Infinity)
      );
      const parent: (string | null)[][] = Array.from({ length: m + 1 }, () =>
        Array(n + 1).fill(null)
      );

      dp[0]![0] = 0;

      for (let i = 1; i <= m; i++) {
        dp[i]![0] = i * -0.1;
        parent[i]![0] = 'skip_orig';
      }

      for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
          const origWord = (flatWordsInSeg[i - 1]!.text || '')
            .toLowerCase()
            .replace(/[.,/#!$%^&*;:{}=\-_`~()]/g, '');
          const newWord = words[j - 1]!.toLowerCase().replace(
            /[.,/#!$%^&*;:{}=\-_`~()]/g,
            ''
          );

          let matchScore = -1.0;
          if (origWord === newWord) {
            matchScore = 2.0;
          } else if (
            origWord &&
            (origWord.includes(newWord) || newWord.includes(origWord))
          ) {
            matchScore = 0.5;
          }
          const scoreMatch = dp[i - 1]![j - 1]! + matchScore;
          const scoreSkipOrig = dp[i - 1]![j]! - 0.1;

          if (scoreMatch >= scoreSkipOrig) {
            dp[i]![j] = scoreMatch;
            parent[i]![j] = 'match';
          } else {
            dp[i]![j] = scoreSkipOrig;
            parent[i]![j] = 'skip_orig';
          }
        }
      }

      const assignment: string[] = Array(m).fill('');
      let i = m;
      let j = n;

      while (i > 0) {
        const action = parent[i]![j];
        if (action === 'match' && j > 0) {
          assignment[i - 1] = words[j - 1]!;
          i--;
          j--;
        } else {
          assignment[i - 1] = '';
          i--;
        }
      }

      if (j > 0) {
        const remaining = words.slice(0, j);
        assignment[0] = (
          remaining.join(' ') +
          ' ' +
          (assignment[0] || '')
        ).trim();
      }

      flatWordsInSeg.forEach((w, idx) => {
        const updatedText = assignment[idx] ?? '';
        w.text = updatedText;
        const binding = this._wordBindings.get(w);
        if (binding?.sourceWord) {
          binding.sourceWord.text = updatedText;
        }
      });
    }

    // Re-assemble text for each affected master segment from private bindings
    const affectedSegments = new Set<TranscriptSegment>();
    flatWordsInSeg.forEach(w => {
      const binding = this._wordBindings.get(w);
      if (binding) {
        affectedSegments.add(binding.segment);
      }
    });

    affectedSegments.forEach(originalSeg => {
      const segWords = this._segmentWords.get(originalSeg);
      if (segWords && segWords.length) {
        originalSeg.text = segWords
          .map(w => w.text)
          .filter(t => t.length > 0)
          .join(' ');
      }
    });

    return true;
  }

  // --- Timing & Duration Updates ---

  private _syncAffectedSegmentBounds(
    affectedSegments: Set<TranscriptSegment>,
    movedWords?: readonly ChunkerFlatWord[],
    mediaDelta: number = 0
  ): void {
    affectedSegments.forEach(originalSeg => {
      const segWords = this._segmentWords.get(originalSeg);
      if (!segWords || segWords.length === 0) return;
      const first = segWords[0];
      const last = segWords[segWords.length - 1];
      if (!first || !last) return;

      originalSeg.start = first.start;
      if (
        mediaDelta !== 0 &&
        movedWords?.includes(first) &&
        typeof originalSeg.mediaStart === 'number' &&
        Number.isFinite(originalSeg.mediaStart)
      ) {
        originalSeg.mediaStart += mediaDelta;
      }
      originalSeg.duration = last.end - first.start;
    });
  }

  public updateChunkStart(chunkIndex: number, newStart: number): boolean {
    const chunk = this._chunks[chunkIndex];
    if (!chunk || !Number.isFinite(newStart)) return false;

    const delta = newStart - chunk.start;
    chunk.start = newStart;
    if (
      typeof chunk.mediaStart === 'number' &&
      Number.isFinite(chunk.mediaStart)
    ) {
      chunk.mediaStart += delta;
    }
    if (chunk.end !== undefined) {
      chunk.end = chunk.end + delta;
    }

    const affectedSegments = new Set<TranscriptSegment>();
    if (chunk.words && chunk.words.length) {
      chunk.words.forEach(w => {
        w.start += delta;
        if (typeof w.mediaStart === 'number' && Number.isFinite(w.mediaStart)) {
          w.mediaStart += delta;
        }
        w.end += delta;

        const binding = this._wordBindings.get(w);
        if (binding) {
          affectedSegments.add(binding.segment);
          if (binding.sourceWord) {
            binding.sourceWord.start = w.start;
            binding.sourceWord.end = w.end;
            if (
              typeof w.mediaStart === 'number' &&
              Number.isFinite(w.mediaStart)
            ) {
              binding.sourceWord.mediaStart = w.mediaStart;
            }
          }
        }
      });
    }

    this._syncAffectedSegmentBounds(affectedSegments, chunk.words, delta);

    this._recomputeMonotonic();
    return true;
  }

  public updateChunkDuration(chunkIndex: number, newDuration: number): boolean {
    const chunk = this._chunks[chunkIndex];
    if (
      !chunk ||
      chunk.duration <= 0 ||
      !Number.isFinite(newDuration) ||
      newDuration <= 0
    ) {
      return false;
    }

    const ratio = newDuration / chunk.duration;
    chunk.duration = newDuration;
    chunk.end = chunk.start + newDuration;

    const affectedSegments = new Set<TranscriptSegment>();
    if (chunk.words && chunk.words.length) {
      let currentStart = chunk.start;
      chunk.words.forEach(w => {
        const prevStart = w.start;
        w.duration = w.duration * ratio;
        w.start = currentStart;
        const wordDelta = currentStart - prevStart;
        if (typeof w.mediaStart === 'number' && Number.isFinite(w.mediaStart)) {
          w.mediaStart += wordDelta;
        }
        w.end = currentStart + w.duration;
        currentStart = w.end;

        const binding = this._wordBindings.get(w);
        if (binding) {
          affectedSegments.add(binding.segment);
          if (binding.sourceWord) {
            binding.sourceWord.duration = w.duration;
            binding.sourceWord.start = w.start;
            if (
              typeof w.mediaStart === 'number' &&
              Number.isFinite(w.mediaStart)
            ) {
              binding.sourceWord.mediaStart = w.mediaStart;
            }
            binding.sourceWord.end = w.end;
          }
        }
      });
    }

    this._syncAffectedSegmentBounds(affectedSegments);

    this._recomputeMonotonic();
    return true;
  }

  // --- Bulk Text Redistribution ---

  public redistributeBulkText(newBulkText: string): void {
    const words = newBulkText.split(/\s+/).filter(w => w.length > 0);
    if (!words.length || !this._masterTranscript.length) return;

    const totalDuration = this._masterTranscript.reduce(
      (acc, s) => acc + s.duration,
      0
    );
    if (totalDuration <= 0) return;

    let wordIdx = 0;
    this._masterTranscript.forEach((seg, i) => {
      if (i === this._masterTranscript.length - 1) {
        seg.text = words.slice(wordIdx).join(' ');
        return;
      }

      const quota = Math.max(
        1,
        Math.round((seg.duration / totalDuration) * words.length)
      );
      seg.text = words.slice(wordIdx, wordIdx + quota).join(' ');
      wordIdx += quota;
    });

    this._rebuildChunks();
  }

  // --- Split / Merge Operations ---

  public splitChunk(chunkIndex: number, splitTime: number): boolean {
    const chunk = this._chunks[chunkIndex];
    if (
      !chunk ||
      splitTime <= chunk.start ||
      splitTime >= chunk.start + chunk.duration
    ) {
      return false;
    }

    const words = (chunk.text || '').split(/\s+/).filter(w => w.length > 0);
    if (words.length <= 1) return false;

    const mid = Math.floor(words.length / 2);
    const text1 = words.slice(0, mid).join(' ');
    const text2 = words.slice(mid).join(' ');

    const dur1 = splitTime - chunk.start;
    const dur2 = chunk.start + chunk.duration - splitTime;

    const newSeg1: TranscriptSegment = {
      text: text1,
      start: chunk.start,
      duration: dur1
    };
    const newSeg2: TranscriptSegment = {
      text: text2,
      start: splitTime,
      duration: dur2
    };

    const originalIdx = this._masterTranscript.findIndex(
      s => s.start === chunk.start
    );
    if (originalIdx !== -1) {
      this._masterTranscript.splice(originalIdx, 1, newSeg1, newSeg2);
      this._rebuildChunks();
      return true;
    }

    return false;
  }

  public mergeChunks(firstIndex: number, secondIndex: number): boolean {
    const chunk1 = this._chunks[firstIndex];
    const chunk2 = this._chunks[secondIndex];
    if (!chunk1 || !chunk2) return false;

    const mergedText = `${chunk1.text || ''} ${chunk2.text || ''}`.trim();
    const mergedStart = Math.min(chunk1.start, chunk2.start);
    const mergedEnd = Math.max(
      chunk1.start + chunk1.duration,
      chunk2.start + chunk2.duration
    );
    const mergedDur = mergedEnd - mergedStart;

    const orig1Idx = this._masterTranscript.findIndex(
      s => s.start === chunk1.start
    );
    const orig2Idx = this._masterTranscript.findIndex(
      s => s.start === chunk2.start
    );

    if (orig1Idx !== -1 && orig2Idx !== -1) {
      const minIdx = Math.min(orig1Idx, orig2Idx);
      const maxIdx = Math.max(orig1Idx, orig2Idx);

      this._masterTranscript.splice(maxIdx, 1);
      this._masterTranscript.splice(minIdx, 1, {
        text: mergedText,
        start: mergedStart,
        duration: mergedDur
      });
      this._rebuildChunks();
      return true;
    }

    return false;
  }

  public exportMaster(): TranscriptSegment[] {
    return this._masterTranscript.map(s => ({
      text: s.text,
      start: s.start,
      ...(typeof s.mediaStart === 'number' && Number.isFinite(s.mediaStart)
        ? { mediaStart: s.mediaStart }
        : {}),
      duration: s.duration,
      ...(s.words ? { words: s.words.map(w => ({ ...w })) } : {}),
      ...(s.id ? { id: s.id } : {})
    }));
  }

  public exportChunks(): SubtitleChunk[] {
    return this._chunks.map(c => ({
      text: c.text,
      start: c.start,
      duration: c.duration,
      end: c.end
    }));
  }
}

export function createSubtitleLayoutEngine(
  masterTranscript: TranscriptSegment[] = [],
  mode: string = 'word'
): SubtitleLayoutEngine {
  return new SubtitleLayoutEngine(masterTranscript, mode);
}

/**
 * Procedural bridge for parseSubtitleWords delegating directly to SubtitleLayoutEngine.
 */
export function parseSubtitleWords(
  transcript: TranscriptSegment[] | null | undefined,
  syncOffsetMs: number,
  subtitleMode: string
): RemotionSubtitleTiming {
  return SubtitleLayoutEngine.extractRemotionProps(
    transcript,
    subtitleMode,
    syncOffsetMs
  );
}
