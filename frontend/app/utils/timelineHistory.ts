/**
 * TimelineTransactionEngine — Encapsulates state snapshots, structural sharing,
 * and undo/redo stack lifecycles for the Transcription Editor.
 * Reuses unchanged track items and transcript segments across snapshots to avoid
 * expensive JSON deep-clones and out-of-sync state drifts.
 */

import { markRaw, toRaw } from 'vue';
import type {
  TimelineTrack,
  TimelineTrackItem,
  TranscriptSegment,
  TranscriptWord
} from '../types/clipper';

export interface TimelineSnapshot {
  tracks: TimelineTrack[];
  transcript: TranscriptSegment[];
  selectedId: string | null;
}

function areCropRectsEqual(cropA: unknown, cropB: unknown): boolean {
  const rawA =
    cropA !== null && typeof cropA === 'object' ? toRaw(cropA) : cropA;
  const rawB =
    cropB !== null && typeof cropB === 'object' ? toRaw(cropB) : cropB;
  if (rawA === rawB) return true;
  const isObjA =
    rawA !== null && typeof rawA === 'object' && !Array.isArray(rawA);
  const isObjB =
    rawB !== null && typeof rawB === 'object' && !Array.isArray(rawB);
  if (!isObjA && !isObjB) return true;
  if (!isObjA || !isObjB) return false;
  const entriesB = new Map<string, unknown>(Object.entries(rawB));
  for (const [k, v] of Object.entries(rawA)) {
    if (k === 'x' || k === 'y' || k === 'width' || k === 'height') {
      if (v !== entriesB.get(k)) return false;
    }
  }
  for (const k of ['x', 'y', 'width', 'height'] as const) {
    if (entriesB.has(k) && !Object.prototype.hasOwnProperty.call(rawA, k)) {
      return false;
    }
  }
  return true;
}

function countComparablePrimitiveKeys(obj: object): number {
  let count = 0;
  for (const [, val] of Object.entries(obj)) {
    if (Array.isArray(val) || (val !== null && typeof val === 'object')) {
      continue;
    }
    count++;
  }
  return count;
}

function areItemsShallowEqual(
  a: TimelineTrackItem,
  b: TimelineTrackItem
): boolean {
  const rawA = toRaw(a);
  const rawB = toRaw(b);
  if (rawA === rawB) return true;
  if (!rawA || !rawB) return false;

  if (
    countComparablePrimitiveKeys(rawA) !== countComparablePrimitiveKeys(rawB)
  ) {
    return false;
  }

  const entriesB = new Map<string, unknown>(Object.entries(rawB));
  for (const [k, valA] of Object.entries(rawA)) {
    if (Array.isArray(valA) || (valA !== null && typeof valA === 'object')) {
      continue;
    }
    if (valA !== entriesB.get(k)) return false;
  }

  return areCropRectsEqual(rawA.crop, rawB.crop);
}

function areWordsEqual(
  wordsA: TranscriptWord[] | undefined,
  wordsB: TranscriptWord[] | undefined
): boolean {
  const rawA = wordsA ? toRaw(wordsA) : wordsA;
  const rawB = wordsB ? toRaw(wordsB) : wordsB;
  if (rawA === rawB) return true;
  if (!rawA && !rawB) return true;
  if (!rawA || !rawB) return false;
  if (rawA.length !== rawB.length) return false;

  for (let i = 0; i < rawA.length; i++) {
    const wA = rawA[i] ? toRaw(rawA[i]) : rawA[i];
    const wB = rawB[i] ? toRaw(rawB[i]) : rawB[i];
    if (wA === wB) continue;
    if (!wA || !wB) return false;
    if (
      wA.text !== wB.text ||
      wA.start !== wB.start ||
      wA.duration !== wB.duration ||
      wA.end !== wB.end ||
      wA.mediaStart !== wB.mediaStart ||
      wA.rawText !== wB.rawText ||
      wA.isMasked !== wB.isMasked
    ) {
      return false;
    }
  }
  return true;
}

function areTranscriptSegmentsEqual(
  segA: TranscriptSegment | undefined,
  segB: TranscriptSegment | undefined
): boolean {
  const rawA = segA ? toRaw(segA) : segA;
  const rawB = segB ? toRaw(segB) : segB;
  if (rawA === rawB) return true;
  if (!rawA || !rawB) return false;
  return (
    rawA.id === rawB.id &&
    rawA.start === rawB.start &&
    rawA.duration === rawB.duration &&
    rawA.mediaStart === rawB.mediaStart &&
    rawA.text === rawB.text &&
    rawA.rawText === rawB.rawText &&
    areWordsEqual(rawA.words, rawB.words)
  );
}

export function areTranscriptsEqual(
  a: TranscriptSegment[] | undefined,
  b: TranscriptSegment[] | undefined
): boolean {
  const rawA = a ? toRaw(a) : a;
  const rawB = b ? toRaw(b) : b;
  if (rawA === rawB) return true;
  if (!rawA || !rawB) return false;
  if (rawA.length !== rawB.length) return false;

  for (let i = 0; i < rawA.length; i++) {
    if (!areTranscriptSegmentsEqual(rawA[i], rawB[i])) {
      return false;
    }
  }
  return true;
}

export class TimelineTransactionEngine {
  private maxStackSize: number;
  private _undoStack: TimelineSnapshot[] = [];
  private _redoStack: TimelineSnapshot[] = [];

  constructor(
    maxStackSize = 50,
    initialUndo: TimelineSnapshot[] = [],
    initialRedo: TimelineSnapshot[] = []
  ) {
    this.maxStackSize = maxStackSize;
    this._undoStack = initialUndo.map(s => markRaw(s));
    this._redoStack = initialRedo.map(s => markRaw(s));
  }

  public get undoStack(): TimelineSnapshot[] {
    return this._undoStack;
  }

  public get redoStack(): TimelineSnapshot[] {
    return this._redoStack;
  }

  public get canUndo(): boolean {
    return this._undoStack.length > 0;
  }

  public get canRedo(): boolean {
    return this._redoStack.length > 0;
  }

  public get undoCount(): number {
    return this._undoStack.length;
  }

  public get redoCount(): number {
    return this._redoStack.length;
  }

  private cloneTrack(
    track: TimelineTrack,
    items: TimelineTrackItem[]
  ): TimelineTrack {
    const cloned: TimelineTrack = {
      id: track.id,
      name: track.name,
      type: track.type,
      items
    };
    if (track.muted !== undefined) {
      cloned.muted = track.muted;
    }
    if (track.hidden !== undefined) {
      cloned.hidden = track.hidden;
    }
    return cloned;
  }

  private cloneTimelineItem(item: TimelineTrackItem): TimelineTrackItem {
    const rawItem = toRaw(item);
    const cloned: TimelineTrackItem = { ...rawItem };
    if (
      rawItem.crop !== null &&
      rawItem.crop !== undefined &&
      typeof rawItem.crop === 'object'
    ) {
      cloned.crop = { ...toRaw(rawItem.crop) };
    }
    return cloned;
  }

  private cloneTranscriptSegment(seg: TranscriptSegment): TranscriptSegment {
    const raw = toRaw(seg);
    const cloned: TranscriptSegment = {
      text: raw.text,
      start: raw.start,
      duration: raw.duration
    };
    if (raw.id !== undefined) {
      cloned.id = raw.id;
    }
    if (typeof raw.mediaStart === 'number' && Number.isFinite(raw.mediaStart)) {
      cloned.mediaStart = raw.mediaStart;
    }
    if (raw.rawText !== undefined) {
      cloned.rawText = raw.rawText;
    }
    if (raw.words) {
      cloned.words = raw.words.map((w: TranscriptWord) => {
        const rawWord = toRaw(w);
        const clonedWord: TranscriptWord = {
          text: rawWord.text,
          start: rawWord.start,
          duration: rawWord.duration
        };
        if (
          typeof rawWord.mediaStart === 'number' &&
          Number.isFinite(rawWord.mediaStart)
        ) {
          clonedWord.mediaStart = rawWord.mediaStart;
        }
        if (rawWord.end !== undefined) {
          clonedWord.end = rawWord.end;
        }
        if (rawWord.rawText !== undefined) {
          clonedWord.rawText = rawWord.rawText;
        }
        if (rawWord.isMasked !== undefined) {
          clonedWord.isMasked = rawWord.isMasked;
        }
        return clonedWord;
      });
    }
    return cloned;
  }

  private _cloneTracksForLive(tracks: TimelineTrack[]): TimelineTrack[] {
    return tracks.map(track =>
      this.cloneTrack(
        track,
        track.items.map(item => this.cloneTimelineItem(item))
      )
    );
  }

  private _cloneTranscriptForLive(
    transcript: TranscriptSegment[]
  ): TranscriptSegment[] {
    return transcript.map(seg => this.cloneTranscriptSegment(seg));
  }

  private _buildSharedSnapshot(
    referenceSnapshot: TimelineSnapshot | undefined,
    currentTracks: TimelineTrack[],
    currentTranscript: TranscriptSegment[],
    selectedId: string | null
  ): {
    snapshot: TimelineSnapshot;
    tracksUnchanged: boolean;
    transcriptUnchanged: boolean;
  } {
    const newTracks = currentTracks.map(
      (track: TimelineTrack): TimelineTrack => {
        const lastTrack = referenceSnapshot?.tracks.find(
          (t: TimelineTrack) => t.id === track.id
        );

        const newItems = track.items.map(
          (item: TimelineTrackItem): TimelineTrackItem => {
            const lastItem = lastTrack?.items.find(
              (i: TimelineTrackItem) => i.id === item.id
            );
            if (lastItem && areItemsShallowEqual(item, lastItem)) {
              return lastItem;
            }
            return this.cloneTimelineItem(item);
          }
        );

        const isTrackMetadataSame =
          lastTrack &&
          track.name === lastTrack.name &&
          track.type === lastTrack.type &&
          Boolean(track.muted) === Boolean(lastTrack.muted) &&
          Boolean(track.hidden) === Boolean(lastTrack.hidden);
        const isItemsArrayIdentical =
          isTrackMetadataSame &&
          newItems.length === lastTrack.items.length &&
          newItems.every(
            (item: TimelineTrackItem, idx: number) =>
              item === lastTrack.items[idx]
          );

        if (isItemsArrayIdentical) {
          return lastTrack;
        }

        return this.cloneTrack(track, newItems);
      }
    );

    const tracksUnchanged = Boolean(
      referenceSnapshot &&
      newTracks.length === referenceSnapshot.tracks.length &&
      newTracks.every((track, idx) => track === referenceSnapshot.tracks[idx])
    );
    const finalTracks = tracksUnchanged ? referenceSnapshot!.tracks : newTracks;

    const rawCurrentTranscript = currentTranscript
      ? toRaw(currentTranscript)
      : [];
    const rawRefTranscript = referenceSnapshot?.transcript
      ? toRaw(referenceSnapshot.transcript)
      : undefined;

    let finalTranscript: TranscriptSegment[];
    let transcriptUnchanged: boolean;

    if (rawRefTranscript && rawCurrentTranscript === rawRefTranscript) {
      finalTranscript = referenceSnapshot!.transcript;
      transcriptUnchanged = true;
    } else {
      const mappedTranscript = rawCurrentTranscript.map(
        (seg: TranscriptSegment, idx: number): TranscriptSegment => {
          const refSeg = rawRefTranscript?.[idx];
          if (refSeg && areTranscriptSegmentsEqual(seg, refSeg)) {
            return refSeg;
          }
          return this.cloneTranscriptSegment(seg);
        }
      );

      transcriptUnchanged = Boolean(
        rawRefTranscript &&
        mappedTranscript.length === rawRefTranscript.length &&
        mappedTranscript.every((seg, idx) => seg === rawRefTranscript[idx])
      );
      finalTranscript = transcriptUnchanged
        ? referenceSnapshot!.transcript
        : mappedTranscript;
    }

    return {
      snapshot: markRaw({
        tracks: finalTracks,
        transcript: finalTranscript,
        selectedId
      }),
      tracksUnchanged,
      transcriptUnchanged
    };
  }

  private _resolveHistoryArgs(
    arg1: TimelineSnapshot[] | TimelineTrack[],
    arg2?: TimelineSnapshot[] | TranscriptSegment[],
    arg3?: TimelineTrack[] | string | null,
    arg4?: TranscriptSegment[],
    arg5?: string | null
  ): {
    undoStack: TimelineSnapshot[];
    redoStack: TimelineSnapshot[];
    tracks: TimelineTrack[];
    transcript: TranscriptSegment[];
    selectedId: string | null;
  } {
    if (Array.isArray(arg3)) {
      return {
        undoStack: arg1 as TimelineSnapshot[],
        redoStack: (arg2 as TimelineSnapshot[]) || [],
        tracks: arg3 as TimelineTrack[],
        transcript: (arg4 as TranscriptSegment[]) || [],
        selectedId: arg5 || null
      };
    }
    return {
      undoStack: this._undoStack,
      redoStack: this._redoStack,
      tracks: arg1 as TimelineTrack[],
      transcript: (arg2 as TranscriptSegment[]) || [],
      selectedId: (arg3 as string | null) || null
    };
  }

  /**
   * Commits the current state to the undo stack, using structural sharing.
   * Supports both clean commit(tracks, transcript, selectedId) and legacy commit(undoStack, redoStack, tracks, transcript, selectedId).
   */
  public commit(
    arg1: TimelineSnapshot[] | TimelineTrack[],
    arg2?: TimelineSnapshot[] | TranscriptSegment[],
    arg3?: TimelineTrack[] | string | null,
    arg4?: TranscriptSegment[],
    arg5?: string | null
  ): boolean {
    const args = this._resolveHistoryArgs(arg1, arg2, arg3, arg4, arg5);
    return this._executeCommit(
      args.undoStack,
      args.redoStack,
      args.tracks,
      args.transcript,
      args.selectedId
    );
  }

  private _executeCommit(
    undoStack: TimelineSnapshot[],
    redoStack: TimelineSnapshot[],
    currentTracks: TimelineTrack[],
    currentTranscript: TranscriptSegment[],
    selectedId: string | null
  ): boolean {
    const lastSnapshot = undoStack[undoStack.length - 1];
    const { snapshot, tracksUnchanged, transcriptUnchanged } =
      this._buildSharedSnapshot(
        lastSnapshot,
        currentTracks,
        currentTranscript,
        selectedId
      );

    if (lastSnapshot && tracksUnchanged && transcriptUnchanged) {
      return false;
    }

    undoStack.push(snapshot);
    if (undoStack.length > this.maxStackSize) {
      undoStack.shift();
    }

    // Clear redo stack on new commit
    redoStack.length = 0;
    return true;
  }

  /**
   * Pops the previous state from the undo stack and pushes the current state to the redo stack.
   * Returns the popped snapshot or null.
   */
  public undo(
    arg1: TimelineSnapshot[] | TimelineTrack[],
    arg2?: TimelineSnapshot[] | TranscriptSegment[],
    arg3?: TimelineTrack[] | string | null,
    arg4?: TranscriptSegment[],
    arg5?: string | null
  ): TimelineSnapshot | null {
    const args = this._resolveHistoryArgs(arg1, arg2, arg3, arg4, arg5);
    return this._transferSnapshot(
      args.undoStack,
      args.redoStack,
      args.tracks,
      args.transcript,
      args.selectedId
    );
  }

  private _transferSnapshot(
    sourceStack: TimelineSnapshot[],
    targetStack: TimelineSnapshot[],
    currentTracks: TimelineTrack[],
    currentTranscript: TranscriptSegment[],
    selectedId: string | null
  ): TimelineSnapshot | null {
    const targetSnapshot = sourceStack.pop();
    if (!targetSnapshot) return null;

    const { snapshot: currentState, transcriptUnchanged } =
      this._buildSharedSnapshot(
        targetSnapshot,
        currentTracks,
        currentTranscript,
        selectedId
      );

    targetStack.push(currentState);
    // Keep non-transcript restores zero-clone (useTimelineState skips reassigning
    // fullTranscript when transcriptChanged is false); clone when transcript changed
    // so live edits cannot mutate archived snapshots.
    return {
      tracks: this._cloneTracksForLive(targetSnapshot.tracks),
      transcript: transcriptUnchanged
        ? targetSnapshot.transcript
        : this._cloneTranscriptForLive(targetSnapshot.transcript),
      selectedId: targetSnapshot.selectedId
    };
  }

  /**
   * Pops the next state from the redo stack and pushes the current state to the undo stack.
   * Returns the popped snapshot or null.
   */
  public redo(
    arg1: TimelineSnapshot[] | TimelineTrack[],
    arg2?: TimelineSnapshot[] | TranscriptSegment[],
    arg3?: TimelineTrack[] | string | null,
    arg4?: TranscriptSegment[],
    arg5?: string | null
  ): TimelineSnapshot | null {
    const args = this._resolveHistoryArgs(arg1, arg2, arg3, arg4, arg5);
    return this._transferSnapshot(
      args.redoStack,
      args.undoStack,
      args.tracks,
      args.transcript,
      args.selectedId
    );
  }

  public hydrate(
    undoStack: TimelineSnapshot[],
    redoStack: TimelineSnapshot[]
  ): void {
    this._undoStack = undoStack.map(s => markRaw(s));
    this._redoStack = redoStack.map(s => markRaw(s));
  }

  public exportStacks(): {
    undo_stack: TimelineSnapshot[];
    redo_stack: TimelineSnapshot[];
  } {
    return {
      undo_stack: [...this._undoStack],
      redo_stack: [...this._redoStack]
    };
  }

  public clear(): void {
    this._undoStack.length = 0;
    this._redoStack.length = 0;
  }
}

// Backward compatibility alias
export const TimelineHistoryManager = TimelineTransactionEngine;
