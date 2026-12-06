import { describe, it, expect } from 'vitest';
import {
  SubtitleLayoutEngine,
  createSubtitleLayoutEngine,
  parseSubtitleWords
} from '../../app/utils/subtitleChunker';
import type { TranscriptSegment } from '../../app/types/clipper';

describe('Subtitle Chunker & LayoutEngine Unit Tests', () => {
  describe('SubtitleLayoutEngine Class', () => {
    it('groups chunks, aligns text, updates start/duration, and redistributes text without circular mutations', () => {
      const segments: TranscriptSegment[] = [
        { text: 'hello', start: 0.0, duration: 1.0 },
        { text: 'world', start: 1.0, duration: 1.0 },
        { text: 'test', start: 2.0, duration: 1.5 }
      ];

      // 1. 1-word mode
      const engine1 = createSubtitleLayoutEngine(segments, 'word');
      expect(engine1.chunks).toHaveLength(3);
      expect(engine1.chunks[0]!.text).toBe('hello');
      expect(engine1.chunks[0]!.words).toHaveLength(1);

      // 2. 3-words mode & updateChunkText
      const engine3 = createSubtitleLayoutEngine(segments, '3_words');
      expect(engine3.chunks).toHaveLength(1);
      expect(engine3.chunks[0]!.text).toBe('hello world test');
      expect(engine3.chunks[0]!.start).toBe(0.0);
      expect(engine3.chunks[0]!.end).toBe(3.5);
      expect(engine3.chunks[0]!.duration).toBe(3.5);
      expect(engine3.chunks[0]!.words).toHaveLength(3);

      expect(engine3.updateChunkText(0, 'hi world check')).toBe(true);
      expect(engine3.chunks[0]!.text).toBe('hi world check');
      expect(segments[0]!.text).toBe('hi');
      expect(segments[1]!.text).toBe('world');
      expect(segments[2]!.text).toBe('check');

      // 3. updateChunkStart
      const startTranscript: TranscriptSegment[] = [
        {
          text: 'first second',
          start: 10.0,
          duration: 2.0,
          words: [
            { text: 'first', start: 10.0, end: 11.0, duration: 1.0 },
            { text: 'second', start: 11.0, end: 12.0, duration: 1.0 }
          ]
        }
      ];
      const startEngine = new SubtitleLayoutEngine(startTranscript, '3_words');
      expect(startEngine.updateChunkStart(0, 9.0)).toBe(true);
      expect(startEngine.chunks[0]!.start).toBe(9.0);
      expect(startTranscript[0]!.words![0]!.start).toBe(9.0);
      expect(startTranscript[0]!.words![0]!.end).toBe(10.0);
      expect(startTranscript[0]!.words![1]!.start).toBe(10.0);
      expect(startTranscript[0]!.words![1]!.end).toBe(11.0);
      expect(startTranscript[0]!.start).toBe(9.0);
      expect(startTranscript[0]!.duration).toBe(2.0);

      // 4. updateChunkDuration
      const durationTranscript: TranscriptSegment[] = [
        {
          text: 'a b',
          start: 0.0,
          duration: 2.0,
          words: [
            { text: 'a', start: 0.0, end: 1.0, duration: 1.0 },
            { text: 'b', start: 1.0, end: 2.0, duration: 1.0 }
          ]
        }
      ];
      const durationEngine = new SubtitleLayoutEngine(
        durationTranscript,
        '3_words'
      );
      expect(durationEngine.updateChunkDuration(0, 4.0)).toBe(true);
      expect(durationEngine.chunks[0]!.duration).toBe(4.0);
      expect(durationTranscript[0]!.words![0]!.duration).toBe(2.0);
      expect(durationTranscript[0]!.words![0]!.start).toBe(0.0);
      expect(durationTranscript[0]!.words![0]!.end).toBe(2.0);
      expect(durationTranscript[0]!.words![1]!.duration).toBe(2.0);
      expect(durationTranscript[0]!.words![1]!.start).toBe(2.0);
      expect(durationTranscript[0]!.words![1]!.end).toBe(4.0);
      expect(durationTranscript[0]!.duration).toBe(4.0);

      // 5. redistributeBulkText
      const masterList: TranscriptSegment[] = [
        { text: 'old', start: 0.0, duration: 1.0 },
        { text: 'text', start: 1.0, duration: 1.0 }
      ];
      const bulkEngine = new SubtitleLayoutEngine(masterList, 'word');
      bulkEngine.redistributeBulkText('brand new content');
      expect(masterList[0]!.text).toBe('brand new');
      expect(masterList[1]!.text).toBe('content');

      // 6. Deleting middle word
      const deleteList: TranscriptSegment[] = [
        { text: 'hello', start: 0.0, duration: 1.0 },
        { text: 'brave', start: 1.0, duration: 1.0 },
        { text: 'world', start: 2.0, duration: 1.0 }
      ];
      const deleteEngine = createSubtitleLayoutEngine(deleteList, '3_words');
      expect(deleteEngine.chunks).toHaveLength(1);
      deleteEngine.updateChunkText(0, 'hello world');
      expect(deleteList[0]!.text).toBe('hello');
      expect(deleteList[1]!.text).toBe('');
      expect(deleteList[2]!.text).toBe('world');
    });
    it('initializes with default word mode and builds chunks', () => {
      const transcript: TranscriptSegment[] = [
        { text: 'one', start: 0.0, duration: 1.0 },
        { text: 'two', start: 1.0, duration: 1.0 },
        { text: 'three', start: 2.0, duration: 1.0 },
        { text: 'four', start: 3.0, duration: 1.0 }
      ];

      const engine = new SubtitleLayoutEngine(transcript, '2_words');
      expect(engine.mode).toBe('2_words');
      expect(engine.chunks).toHaveLength(2);
      expect(engine.chunks[0]!.text).toBe('one two');
      expect(engine.chunks[1]!.text).toBe('three four');
    });

    it('dynamically switches chunking modes and updates chunks', () => {
      const transcript: TranscriptSegment[] = [
        { text: 'one', start: 0.0, duration: 1.0 },
        { text: 'two', start: 1.0, duration: 1.0 },
        { text: 'three', start: 2.0, duration: 1.0 }
      ];

      const engine = createSubtitleLayoutEngine(transcript, 'word');
      expect(engine.chunks).toHaveLength(3);

      engine.mode = '3_words';
      expect(engine.chunks).toHaveLength(1);
      expect(engine.chunks[0]!.text).toBe('one two three');
      expect(engine.chunks[0]!.duration).toBe(3.0);

      engine.mode = 'full';
      expect(engine.chunks).toHaveLength(1);
      expect(engine.chunks[0]!.text).toBe('one two three');
    });

    it('accurately finds active chunk index across playback timestamps', () => {
      const transcript: TranscriptSegment[] = [
        { text: 'first', start: 10.0, duration: 2.0 },
        { text: 'second', start: 12.0, duration: 3.0 }
      ];

      const engine = new SubtitleLayoutEngine(transcript, '1_word');

      // Zero-based lookup (relative to hookStart = 10.0)
      expect(
        engine.findChunkIndexAt(0.5, { hookStart: 10.0, isZeroBased: false })
      ).toBe(0);
      expect(
        engine.findChunkIndexAt(2.5, { hookStart: 10.0, isZeroBased: false })
      ).toBe(1);
      expect(
        engine.findChunkIndexAt(6.0, { hookStart: 10.0, isZeroBased: false })
      ).toBe(-1);

      // Direct lookup on zero-based transcript
      const zeroTranscript: TranscriptSegment[] = [
        { text: 'start', start: 0.0, duration: 2.0 },
        { text: 'end', start: 2.0, duration: 2.0 }
      ];
      const zeroEngine = new SubtitleLayoutEngine(zeroTranscript, '1_word');
      expect(zeroEngine.findChunkIndexAt(1.0)).toBe(0);
      expect(zeroEngine.findChunkIndexAt(3.0)).toBe(1);
      expect(zeroEngine.getChunkAt(3.0)?.text).toBe('end');
    });

    it('performs Needleman-Wunsch text updates and syncs master transcript', () => {
      const transcript: TranscriptSegment[] = [
        { text: 'quick', start: 0.0, duration: 1.0 },
        { text: 'brown', start: 1.0, duration: 1.0 },
        { text: 'fox', start: 2.0, duration: 1.0 }
      ];

      const engine = new SubtitleLayoutEngine(transcript, '3_words');
      expect(engine.chunks[0]!.text).toBe('quick brown fox');

      // Edit chunk text: replace 'brown' with 'red'
      engine.updateChunkText(0, 'quick red fox');
      expect(engine.chunks[0]!.text).toBe('quick red fox');
      expect(engine.masterTranscript[0]!.text).toBe('quick');
      expect(engine.masterTranscript[1]!.text).toBe('red');
      expect(engine.masterTranscript[2]!.text).toBe('fox');
    });

    it('handles start and duration updates via engine methods', () => {
      const transcript: TranscriptSegment[] = [
        { text: 'alpha beta', start: 5.0, duration: 2.0 }
      ];

      const engine = new SubtitleLayoutEngine(transcript, 'word');

      // Shift start from 5.0 to 6.0
      engine.updateChunkStart(0, 6.0);
      expect(engine.chunks[0]!.start).toBe(6.0);
      expect(engine.masterTranscript[0]!.start).toBe(6.0);

      // Scale duration from 2.0 to 4.0
      engine.updateChunkDuration(0, 4.0);
      expect(engine.chunks[0]!.duration).toBe(4.0);
      expect(engine.masterTranscript[0]!.duration).toBe(4.0);
    });

    it('supports splitChunk and mergeChunks operations', () => {
      const transcript: TranscriptSegment[] = [
        { text: 'hello world', start: 0.0, duration: 4.0 },
        { text: 'another line', start: 4.0, duration: 2.0 }
      ];

      const engine = new SubtitleLayoutEngine(transcript, '1_word');

      // Split first segment at 2.0s
      const splitOk = engine.splitChunk(0, 2.0);
      expect(splitOk).toBe(true);
      expect(engine.masterTranscript).toHaveLength(3);
      expect(engine.masterTranscript[0]!.text).toBe('hello');
      expect(engine.masterTranscript[0]!.duration).toBe(2.0);
      expect(engine.masterTranscript[1]!.text).toBe('world');
      expect(engine.masterTranscript[1]!.start).toBe(2.0);

      // Merge first two segments back
      const mergeOk = engine.mergeChunks(0, 1);
      expect(mergeOk).toBe(true);
      expect(engine.masterTranscript).toHaveLength(2);
      expect(engine.masterTranscript[0]!.text).toBe('hello world');
    });

    it('redistributes bulk text across all master segments', () => {
      const transcript: TranscriptSegment[] = [
        { text: 'a', start: 0.0, duration: 2.0 },
        { text: 'b', start: 2.0, duration: 2.0 }
      ];

      const engine = new SubtitleLayoutEngine(transcript, '1_word');
      engine.redistributeBulkText('the quick brown fox');

      expect(engine.masterTranscript[0]!.text).toBe('the quick');
      expect(engine.masterTranscript[1]!.text).toBe('brown fox');
    });

    it('preserves acoustic word map (words array) during chunk building and master export', () => {
      const transcript: TranscriptSegment[] = [
        {
          text: 'one two',
          start: 0.0,
          duration: 2.0,
          words: [
            { text: 'one', start: 0.1, duration: 0.8 },
            { text: 'two', start: 1.0, duration: 0.9 }
          ]
        }
      ];

      const engine = new SubtitleLayoutEngine(transcript, '1_word');
      expect(engine.chunks).toHaveLength(2);
      expect(engine.chunks[0]!.start).toBe(0.1);
      expect(engine.chunks[0]!.duration).toBe(0.8);
      expect(engine.chunks[1]!.start).toBe(1.0);
      expect(engine.chunks[1]!.duration).toBe(0.9);

      const exported = engine.exportMaster();
      expect(exported[0]!.words).toBeDefined();
      expect(exported[0]!.words).toHaveLength(2);
      expect(exported[0]!.words![0]!.start).toBe(0.1);
    });

    it('uses monotonic binary search for ordered chunks and falls back cleanly for unsorted or overlapping timestamps', () => {
      const orderedTranscript: TranscriptSegment[] = Array.from(
        { length: 200 },
        (_, i) => ({
          text: `word${i}`,
          start: i * 1.0,
          duration: 0.8
        })
      );
      const monotonicEngine = new SubtitleLayoutEngine(
        orderedTranscript,
        '1_word'
      );
      expect(monotonicEngine.isMonotonic).toBe(true);
      expect(monotonicEngine.findChunkIndexAt(0.2)).toBe(0);
      expect(monotonicEngine.findChunkIndexAt(0.9)).toBe(-1); // gap between [0..0.8) and [1..1.8)
      expect(monotonicEngine.findChunkIndexAt(142.3)).toBe(142);
      expect(monotonicEngine.findChunkIndexAt(199.7)).toBe(199);
      expect(monotonicEngine.findChunkIndexAt(250)).toBe(-1);

      // Re-evaluates monotonicity after in-place chunk edits
      monotonicEngine.updateChunkStart(0, 5.0); // now chunk 0 overlaps chunk 5
      expect(monotonicEngine.isMonotonic).toBe(false);
      expect(monotonicEngine.findChunkIndexAt(5.2)).toBe(0);

      // Unsorted / overlapping transcript uses linear scan fallback
      const unsortedTranscript: TranscriptSegment[] = [
        { text: 'late', start: 10.0, duration: 2.0 },
        { text: 'early', start: 2.0, duration: 2.0 },
        { text: 'overlap', start: 3.0, duration: 3.0 }
      ];
      const fallbackEngine = new SubtitleLayoutEngine(
        unsortedTranscript,
        '1_word'
      );
      expect(fallbackEngine.isMonotonic).toBe(false);
      expect(fallbackEngine.findChunkIndexAt(10.5)).toBe(0);
      expect(fallbackEngine.findChunkIndexAt(2.5)).toBe(1);
      expect(fallbackEngine.findChunkIndexAt(4.5)).toBe(2);
      expect(fallbackEngine.findChunkIndexAt(0.5)).toBe(-1);
    });

    it('keeps binary search active across IEEE-754 float drift on contiguous decimal Whisper timestamps', () => {
      const whisperLike: TranscriptSegment[] = Array.from(
        { length: 500 },
        (_, i) => ({
          text: `word${i}`,
          start: Number((i * 0.24).toFixed(4)),
          duration: 0.24
        })
      );
      const engine = new SubtitleLayoutEngine(whisperLike, 'word');
      expect(engine.isMonotonic).toBe(true);
      // 2.16 + 0.24 === 2.4000000000000004 (> 2.4); query on float seam matches linear findIndex (chunk 9)
      expect(engine.findChunkIndexAt(2.4)).toBe(9);
      expect(engine.findChunkIndexAt(2.4001)).toBe(10);

      // Genuine overlap beyond float tolerance disables monotonic binary search and preserves linear first-match
      const realOverlap = new SubtitleLayoutEngine(
        [
          { text: 'first', start: 0, duration: 1.01 },
          { text: 'second', start: 1.0, duration: 1.0 }
        ],
        'word'
      );
      expect(realOverlap.isMonotonic).toBe(false);
      expect(realOverlap.findChunkIndexAt(1.005)).toBe(0);
    });

    it('keeps masterTranscript deeply unmutated and free of circular flatWords/originalSegment references', () => {
      const w1 = Object.freeze({ text: 'alpha', start: 0.0, duration: 0.5 });
      const w2 = Object.freeze({ text: 'beta', start: 0.6, duration: 0.6 });
      const frozenWords = Object.freeze([
        w1,
        w2
      ]) as unknown as TranscriptSegment['words'];
      const frozenSeg1 = Object.freeze({
        text: 'alpha beta',
        start: 0.0,
        duration: 1.2,
        words: frozenWords
      });
      const frozenSeg2 = Object.freeze({
        text: 'gamma',
        start: 1.5,
        duration: 0.8
      });
      const transcript = Object.freeze([
        frozenSeg1,
        frozenSeg2
      ]) as unknown as TranscriptSegment[];

      const engine = new SubtitleLayoutEngine(transcript, '3_words');
      expect(engine.chunks).toHaveLength(1);
      expect(engine.chunks[0]!.text).toBe('alpha beta gamma');

      expect(Object.keys(frozenSeg1)).not.toContain('flatWords');
      expect(Object.keys(frozenSeg2)).not.toContain('flatWords');
      for (const word of engine.chunks[0]!.words ?? []) {
        expect(Object.keys(word)).not.toContain('originalSegment');
      }

      expect(() => JSON.stringify(transcript)).not.toThrow();
      expect(() => JSON.stringify(engine.chunks)).not.toThrow();
    });

    it('uses O(1) cursor and O(log N) binary search for monotonic useMediaTime lookups and handles IEEE-754 float seams', () => {
      const whisperMedia = Array.from({ length: 500 }, (_, i) => ({
        text: `mw${i}`,
        start: Number((i * 0.24).toFixed(4)),
        mediaStart: Number((i * 0.24).toFixed(4)),
        duration: 0.24
      }));
      const engine = new SubtitleLayoutEngine(whisperMedia, 'word');
      expect(engine.isMediaMonotonic).toBe(true);

      // Sequential forward scans, IEEE-754 float seam, backward seek, gap -> -1
      expect(engine.findChunkIndexAt(0.1, { useMediaTime: true })).toBe(0);
      expect(engine.findChunkIndexAt(0.3, { useMediaTime: true })).toBe(1);
      expect(engine.findChunkIndexAt(2.4, { useMediaTime: true })).toBe(9);
      expect(engine.findChunkIndexAt(2.4001, { useMediaTime: true })).toBe(10);
      expect(
        engine.findChunkIndexAt(350 * 0.24 + 0.05, { useMediaTime: true })
      ).toBe(350);
      expect(engine.findChunkIndexAt(1.0, { useMediaTime: true })).toBe(4);
      expect(engine.findChunkIndexAt(999, { useMediaTime: true })).toBe(-1);

      // Non-monotonic queries & NaN return clean results
      expect(engine.findChunkIndexAt(Number.NaN, { useMediaTime: true })).toBe(
        -1
      );
      expect(engine.findChunkIndexAt(Number.NaN)).toBe(-1);

      // Overlap created via updateChunkStart flips isMediaMonotonic off and preserves earliest match
      engine.updateChunkStart(0, 0.24);
      expect(engine.isMediaMonotonic).toBe(false);
      expect(engine.findChunkIndexAt(0.3, { useMediaTime: true })).toBe(0);
    });

    it('syncs Whisper seg.words when editing text, start, or duration so Remotion extraction reflects all edits', () => {
      const transcript: TranscriptSegment[] = [
        {
          text: 'hello world',
          start: 1.0,
          mediaStart: 10.0,
          duration: 2.0,
          words: [
            {
              text: 'hello',
              start: 1.0,
              mediaStart: 10.0,
              duration: 0.8,
              end: 1.8
            },
            {
              text: 'world',
              start: 1.8,
              mediaStart: 10.8,
              duration: 1.2,
              end: 3.0
            }
          ]
        }
      ];

      const engine = new SubtitleLayoutEngine(transcript, '3_words');
      expect(engine.updateChunkText(0, 'hey planet')).toBe(true);
      expect(transcript[0]!.text).toBe('hey planet');
      expect(transcript[0]!.words![0]!.text).toBe('hey');
      expect(transcript[0]!.words![1]!.text).toBe('planet');

      expect(engine.updateChunkStart(0, 2.0)).toBe(true);
      expect(transcript[0]!.start).toBe(2.0);
      expect(transcript[0]!.mediaStart).toBeCloseTo(11.0, 6);
      expect(transcript[0]!.words![0]!.start).toBe(2.0);
      expect(transcript[0]!.words![0]!.mediaStart).toBeCloseTo(11.0, 6);
      expect(transcript[0]!.words![1]!.start).toBe(2.8);

      expect(engine.updateChunkDuration(0, 4.0)).toBe(true);
      expect(transcript[0]!.duration).toBeCloseTo(4.0, 6);
      expect(transcript[0]!.words![0]!.duration).toBeCloseTo(1.6, 6);
      expect(transcript[0]!.words![1]!.duration).toBeCloseTo(2.4, 6);

      const extracted = SubtitleLayoutEngine.extractRemotionProps(
        transcript,
        'word',
        0
      );
      expect(extracted.words.map(w => w.word)).toEqual(['hey', 'planet']);
      expect(extracted.words[0]!.start).toBeCloseTo(11.0, 6);
      expect(extracted.words[0]!.end).toBeCloseTo(12.6, 6);
      expect(extracted.words[1]!.start).toBeCloseTo(12.6, 6);
      expect(extracted.words[1]!.end).toBeCloseTo(15.0, 6);

      // Moving a non-initial word in word mode must not corrupt originalSeg.mediaStart
      const multiWordSeg: TranscriptSegment[] = [
        {
          text: 'one two',
          start: 1.0,
          mediaStart: 10.0,
          duration: 2.0,
          words: [
            {
              text: 'one',
              start: 1.0,
              mediaStart: 10.0,
              duration: 1.0,
              end: 2.0
            },
            {
              text: 'two',
              start: 2.0,
              mediaStart: 11.0,
              duration: 1.0,
              end: 3.0
            }
          ]
        }
      ];
      const wordEngine = new SubtitleLayoutEngine(multiWordSeg, 'word');
      wordEngine.updateChunkStart(1, 2.5);
      expect(multiWordSeg[0]!.mediaStart).toBeCloseTo(10.0, 6);
      expect(multiWordSeg[0]!.words![1]!.start).toBeCloseTo(2.5, 6);
    });
  });

  describe('Remotion Timing Projections (Deep Interface)', () => {
    it('flattens transcript segments into individual words with default mode', () => {
      const transcript: TranscriptSegment[] = [
        { text: 'hello world', start: 1.0, duration: 2.0 }
      ];
      const result = SubtitleLayoutEngine.extractRemotionProps(
        transcript,
        'word',
        0
      );

      expect(result.words).toHaveLength(2);
      expect(result.words[0]).toEqual({ word: 'hello', start: 1.0, end: 2.0 });
      expect(result.words[1]).toEqual({ word: 'world', start: 2.0, end: 3.0 });
      expect(result.wordTimings).toEqual(result.words);
    });

    it('shifts word timings accurately based on syncOffsetMs', () => {
      const transcript: TranscriptSegment[] = [
        { text: 'test offset', start: 5.0, duration: 1.0 }
      ];
      const result = SubtitleLayoutEngine.extractRemotionProps(
        transcript,
        'word',
        -500
      );

      expect(result.words).toHaveLength(2);
      expect(result.words[0]!.start).toBeCloseTo(4.5);
      expect(result.words[0]!.end).toBeCloseTo(5.0);
      expect(result.words[1]!.start).toBeCloseTo(5.0);
      expect(result.words[1]!.end).toBeCloseTo(5.5);
    });

    it('supports chunking multiple words based on mode (e.g. 3_words)', () => {
      const transcript: TranscriptSegment[] = [
        { text: 'one two three four five six', start: 10.0, duration: 6.0 }
      ];
      const result = SubtitleLayoutEngine.extractRemotionProps(
        transcript,
        '3_words',
        0
      );

      expect(result.wordTimings).toHaveLength(6);
      expect(result.wordTimings[0]!.word).toBe('one');
      expect(result.words).toHaveLength(2);
      expect(result.words[0]).toEqual({
        word: 'one two three',
        start: 10.0,
        end: 13.0
      });
      expect(result.words[1]).toEqual({
        word: 'four five six',
        start: 13.0,
        end: 16.0
      });
    });

    it('handles uneven multi-word chunking gracefully', () => {
      const transcript: TranscriptSegment[] = [
        { text: 'one two three four', start: 10.0, duration: 4.0 }
      ];
      const result = SubtitleLayoutEngine.extractRemotionProps(
        transcript,
        '3_words',
        0
      );

      expect(result.words).toHaveLength(2);
      expect(result.words[0]!.word).toBe('one two three');
      expect(result.words[1]!.word).toBe('four');
      expect(result.words[1]!.start).toBeCloseTo(13.0);
      expect(result.words[1]!.end).toBeCloseTo(14.0);
    });

    it('handles empty, null, or invalid inputs safely without throwing', () => {
      expect(SubtitleLayoutEngine.extractRemotionProps([], 'word', 0)).toEqual({
        words: [],
        wordTimings: [],
        wordsData: [],
        allWordTimings: []
      });
      expect(
        SubtitleLayoutEngine.extractRemotionProps(null, 'word', 100)
      ).toEqual({
        words: [],
        wordTimings: [],
        wordsData: [],
        allWordTimings: []
      });
      expect(
        SubtitleLayoutEngine.extractRemotionProps(undefined, '3_words', 0)
      ).toEqual({
        words: [],
        wordTimings: [],
        wordsData: [],
        allWordTimings: []
      });
    });

    it('skips empty whitespace segments and non-positive durations', () => {
      const transcript: TranscriptSegment[] = [
        { text: '   ', start: 1.0, duration: 2.0 },
        { text: 'valid segment', start: 3.0, duration: 0 },
        { text: 'hello  world', start: 4.0, duration: 2.0 }
      ];
      const result = SubtitleLayoutEngine.extractRemotionProps(
        transcript,
        'word',
        0
      );
      expect(result.words).toHaveLength(2);
      expect(result.words[0]!.word).toBe('hello');
      expect(result.words[1]!.word).toBe('world');
    });

    it('strictly preserves true acoustic Whisper word timestamps (seg.words) over uniform distribution', () => {
      const transcript: TranscriptSegment[] = [
        {
          text: 'precise acoustic timing',
          start: 2.0,
          duration: 3.0,
          words: [
            { text: 'precise', start: 2.1, duration: 0.5 },
            { text: 'acoustic', start: 2.8, duration: 1.1 },
            { text: 'timing', start: 4.2, duration: 0.6 }
          ]
        }
      ];

      const result = SubtitleLayoutEngine.extractRemotionProps(
        transcript,
        '1_word',
        100
      );

      expect(result.words).toHaveLength(3);
      // 2.1 + 0.1s offset = 2.2
      expect(result.words[0]!.start).toBeCloseTo(2.2);
      expect(result.words[0]!.end).toBeCloseTo(2.7);
      // 2.8 + 0.1s offset = 2.9
      expect(result.words[1]!.start).toBeCloseTo(2.9);
      expect(result.words[1]!.end).toBeCloseTo(4.0);
      // 4.2 + 0.1s offset = 4.3
      expect(result.words[2]!.start).toBeCloseTo(4.3);
      expect(result.words[2]!.end).toBeCloseTo(4.9);
    });

    it('supports instance method getRemotionTimings on SubtitleLayoutEngine', () => {
      const transcript: TranscriptSegment[] = [
        { text: 'instance test', start: 0.0, duration: 2.0 }
      ];
      const engine = new SubtitleLayoutEngine(transcript, 'word');
      const timings = engine.getRemotionTimings({ syncOffsetMs: 200 });

      expect(timings.words).toHaveLength(2);
      expect(timings.words[0]!.start).toBeCloseTo(0.2);
      expect(timings.words[0]!.end).toBeCloseTo(1.2);
      expect(timings.words[1]!.start).toBeCloseTo(1.2);
      expect(timings.words[1]!.end).toBeCloseTo(2.2);
    });

    it('works identically via parseSubtitleWords procedural bridge', () => {
      const transcript: TranscriptSegment[] = [
        { text: 'bridge test', start: 1.0, duration: 2.0 }
      ];
      const bridged = parseSubtitleWords(transcript, 0, 'word');
      expect(bridged.wordsData).toHaveLength(2);
      expect(bridged.wordsData[0]!.word).toBe('bridge');
    });
  });
});
