// @vitest-environment nuxt
import { nextTick } from 'vue';
import { describe, it, expect, beforeEach } from 'vitest';
import { useClipperState } from '../../app/composables/useClipperState';

describe('useSplitFramingMode Composable', () => {
  beforeEach(() => {
    const state = useClipperState();
    state.videoLayout.value = 'vertical';
    state.cropMode.value = 'face_tracking';
    state.cropMap.value = [
      { time: 0, x: 960, mode: 'single' },
      { time: 5, x: 960, mode: 'split', top_x: 420, bottom_x: 1460 },
      { time: 15, x: 960, mode: 'single' }
    ];
    state.timelineTracks.value = [
      { id: 'text', name: 'Text 1', type: 'text', items: [] },
      { id: 'image', name: 'Image 1', type: 'image', items: [] },
      { id: 'video', name: 'Main Video', type: 'video', items: [] },
      { id: 'audio', name: 'Audio 1', type: 'audio', items: [] }
    ];
    state.coverEnabled.value = false;
    state.coverDuration.value = 1.0;
    state.coverEditMode.value = false;
    state.isPlaying.value = false;
    state.currentTime.value = 0;
    state.selectedTimelineItem.value = null;
    state.clipId.value = 'clip-1';
    state.folderName.value = null;
    state.isSwitchingClip.value = false;
    state.renderStatus.value = 'idle';
    state.outputUrl.value = null;

    state.splitZoomTop.value = 1.0;
    state.splitZoomBottom.value = 1.0;
    state.splitOffsetXTop.value = 0;
    state.splitOffsetYTop.value = 0;
    state.splitOffsetXBottom.value = 0;
    state.splitOffsetYBottom.value = 0;
    state.splitFramingTarget.value = 'both';
    state.exitSplitFramingMode();
    state.resetSplitFramingHudPosition();
  });

  it('refuses entry when layout is landscape, cropMode is manual, or cropMap has no split windows', () => {
    const state = useClipperState();

    state.videoLayout.value = 'landscape';
    expect(state.enterSplitFramingMode()).toBe(false);
    expect(state.splitFramingMode.value).toBe(false);

    state.videoLayout.value = 'vertical';
    state.cropMode.value = 'manual';
    expect(state.enterSplitFramingMode()).toBe(false);
    expect(state.splitFramingMode.value).toBe(false);

    state.cropMode.value = 'face_tracking';
    state.cropMap.value = [{ time: 0, x: 960, mode: 'single' }];
    expect(state.enterSplitFramingMode()).toBe(false);
    expect(state.splitFramingMode.value).toBe(false);

    // Restoring split cropMap still blocks entry during render, preview output, or clip switching
    state.cropMap.value = [
      { time: 0, x: 960, mode: 'split', top_x: 420, bottom_x: 1460 }
    ];
    state.renderStatus.value = 'rendering';
    expect(state.enterSplitFramingMode()).toBe(false);

    state.renderStatus.value = 'idle';
    state.outputUrl.value = 'http://localhost:8000/output.mp4';
    expect(state.enterSplitFramingMode()).toBe(false);

    state.outputUrl.value = null;
    state.isSwitchingClip.value = true;
    expect(state.enterSplitFramingMode()).toBe(false);
  });

  it('pauses playback, clears overlays, jumps from solo/cover to split, and enters with matching target', () => {
    const state = useClipperState();
    state.isPlaying.value = true;
    state.coverEnabled.value = true;
    state.coverDuration.value = 2.0;
    state.coverEditMode.value = true;
    state.currentTime.value = 0.5;
    state.selectedTimelineItem.value = {
      id: 'txt-1',
      start: 0,
      duration: 3,
      content: 'Hi'
    };

    const entered = state.enterSplitFramingMode();

    expect(entered).toBe(true);
    expect(state.splitFramingMode.value).toBe(true);
    expect(state.isPlaying.value).toBe(false);
    expect(state.coverEditMode.value).toBe(false);
    expect(state.selectedTimelineItem.value).toBeNull();
    // Cover (2s) + split start (5s) + 0.05s safety offset = 7.05s
    expect(state.currentTime.value).toBeCloseTo(7.05, 2);
    expect(state.splitFramingTarget.value).toBe('both');
  });

  it('auto-selects top and preserves Mixed when top/bottom zooms differ until explicit zoom edit', () => {
    const state = useClipperState();
    state.currentTime.value = 6;
    state.splitZoomTop.value = 1.35;
    state.splitZoomBottom.value = 1.65;

    expect(state.enterSplitFramingMode()).toBe(true);
    expect(state.splitFramingTarget.value).toBe('top');
    expect(state.activeSplitZoomValue.value).toBeCloseTo(1.35, 2);

    // Switching to Both preserves distinct saved zooms and reports Mixed
    state.setSplitFramingTarget('both');
    expect(state.isSplitZoomMixed.value).toBe(true);
    expect(state.activeSplitZoomValue.value).toBeNull();
    expect(state.splitZoomTop.value).toBeCloseTo(1.35, 2);
    expect(state.splitZoomBottom.value).toBeCloseTo(1.65, 2);

    // Explicitly changing zoom while on Both syncs both halves
    state.applySplitZoom(1.5);
    expect(state.isSplitZoomMixed.value).toBe(false);
    expect(state.splitZoomTop.value).toBe(1.5);
    expect(state.splitZoomBottom.value).toBe(1.5);
  });

  it('handles wheel zoom on Both vs focusing hovered half on Top/Bottom', () => {
    const state = useClipperState();
    state.currentTime.value = 6;
    state.enterSplitFramingMode();

    // Target is Both: scrolling over top zooms both to 1.05x
    state.adjustSplitZoomByWheel(-100, 'top');
    expect(state.splitZoomTop.value).toBe(1.05);
    expect(state.splitZoomBottom.value).toBe(1.05);
    expect(state.splitFramingTarget.value).toBe('both');

    // Switch to Top, then wheel over Bottom -> focuses Bottom and zooms only Bottom
    state.setSplitFramingTarget('top');
    state.adjustSplitZoomByWheel(-100, 'bottom');
    expect(state.splitFramingTarget.value).toBe('bottom');
    expect(state.splitZoomTop.value).toBe(1.05);
    expect(state.splitZoomBottom.value).toBe(1.1);
  });

  it('allows horizontal nudging at 1.0x while guarding vertical nudging until zoom > 1.0x', () => {
    const state = useClipperState();
    state.currentTime.value = 6;
    state.enterSplitFramingMode();
    state.setSplitFramingTarget('top');

    state.nudgeSplitOffset(5, -5);
    expect(state.splitOffsetXTop.value).toBe(5);
    expect(state.splitOffsetYTop.value).toBe(0);

    // Zoom Top above 1.0x unlocks vertical offset
    state.applySplitZoom(1.25);
    state.nudgeSplitOffset(0, -10);
    expect(state.splitOffsetYTop.value).toBe(-10);

    // Clamp bounds
    state.setSplitOffset('top', 'x', 99);
    state.setSplitOffset('top', 'y', -99);
    expect(state.splitOffsetXTop.value).toBe(50);
    expect(state.splitOffsetYTop.value).toBe(-50);
  });

  it('supports target Reset, full Cancel rollback, Done commit, and safe auto-exit keeping edits', async () => {
    const state = useClipperState();
    state.currentTime.value = 6;
    state.splitZoomTop.value = 1.25;
    state.splitOffsetXTop.value = 8;
    state.splitZoomBottom.value = 1.5;
    state.splitOffsetYBottom.value = -12;

    state.enterSplitFramingMode();
    state.setSplitFramingTarget('top');
    state.applySplitZoom(2.0);
    state.setSplitOffset('top', 'x', -20);

    // Reset only Top target leaves Bottom untouched
    state.resetSplitFraming('target');
    expect(state.splitZoomTop.value).toBe(1.0);
    expect(state.splitOffsetXTop.value).toBe(0);
    expect(state.splitZoomBottom.value).toBe(1.5);
    expect(state.splitOffsetYBottom.value).toBe(-12);

    // Cancel restores initial entry snapshot
    state.cancelSplitFramingMode();
    expect(state.splitFramingMode.value).toBe(false);
    expect(state.splitZoomTop.value).toBe(1.25);
    expect(state.splitOffsetXTop.value).toBe(8);
    expect(state.splitZoomBottom.value).toBe(1.5);
    expect(state.splitOffsetYBottom.value).toBe(-12);

    // Done preserves edits
    state.enterSplitFramingMode();
    state.setSplitFramingTarget('bottom');
    state.applySplitZoom(1.75);
    state.exitSplitFramingMode();
    expect(state.splitFramingMode.value).toBe(false);
    expect(state.splitZoomBottom.value).toBe(1.75);

    // Safe auto-exit on switching to manual, landscape, coverEditMode, clipId change, render
    const triggers: Array<() => void> = [
      () => {
        state.cropMode.value = 'manual';
      },
      () => {
        state.videoLayout.value = 'landscape';
      },
      () => {
        state.coverEditMode.value = true;
      },
      () => {
        state.clipId.value = 'clip-2';
      },
      () => {
        state.folderName.value = 'folder-2';
      },
      () => {
        state.isSwitchingClip.value = true;
      },
      () => {
        state.renderStatus.value = 'rendering';
      }
    ];

    for (const trigger of triggers) {
      state.videoLayout.value = 'vertical';
      state.cropMode.value = 'face_tracking';
      state.coverEditMode.value = false;
      state.renderStatus.value = 'idle';
      state.outputUrl.value = null;
      state.isSwitchingClip.value = false;
      state.clipId.value = 'clip-1';
      state.folderName.value = 'folder-1';
      await nextTick();

      expect(state.enterSplitFramingMode()).toBe(true);
      state.setSplitFramingTarget('bottom');
      state.applySplitZoom(1.8);
      trigger();
      await nextTick();

      expect(state.splitFramingMode.value).toBe(false);
      // Edits must be preserved on auto-exit
      expect(state.splitZoomBottom.value).toBe(1.8);
    }
  });

  it('clears stale vertical offset when zooming back to 1.0x and jumps to the nearest split window', () => {
    const state = useClipperState();
    state.cropMap.value = [
      { time: 0, x: 960, mode: 'split', top_x: 420, bottom_x: 1460 },
      { time: 2, x: 960, mode: 'single' },
      { time: 20, x: 960, mode: 'split', top_x: 420, bottom_x: 1460 }
    ];
    state.currentTime.value = 3.5; // closer to 0..2 split than 20s split

    expect(state.enterSplitFramingMode()).toBe(true);
    expect(state.currentTime.value).toBeCloseTo(1.95, 2);
    expect(state.isSplitTargetAtDefault.value).toBe(true);
    expect(state.hasSplitOffsetAdjustment.value).toBe(false);

    state.setSplitFramingTarget('top');
    state.applySplitZoom(1.5);
    state.setSplitOffset('top', 'y', -25);
    expect(state.hasSplitOffsetAdjustment.value).toBe(true);
    expect(state.hasCustomSplitFraming.value).toBe(true);
    expect(state.isSplitTargetAtDefault.value).toBe(false);

    // Switching target to untouched Bottom shows Bottom as default while keeping Top customized
    state.setSplitFramingTarget('bottom');
    expect(state.isSplitTargetAtDefault.value).toBe(true);
    expect(state.hasCustomSplitFraming.value).toBe(true);

    // Zooming Top back to 1.0x clears vertical headroom so it won't stick or falsely flag customized
    state.setSplitFramingTarget('top');
    state.applySplitZoom(1.0);
    expect(state.splitOffsetYTop.value).toBe(0);
    expect(state.hasSplitOffsetAdjustment.value).toBe(false);
    expect(state.hasCustomSplitFraming.value).toBe(false);
    expect(state.isSplitTargetAtDefault.value).toBe(true);
  });

  it('persists HUD position across exit/re-entry and clears only on explicit reset', () => {
    const state = useClipperState();
    state.currentTime.value = 6;

    expect(state.splitFramingHudPosition.value).toBeNull();
    expect(state.enterSplitFramingMode()).toBe(true);

    state.setSplitFramingHudPosition({ x: 42.4, y: 88.6, width: 312.2 });
    expect(state.splitFramingHudPosition.value).toEqual({
      x: 42,
      y: 89,
      width: 312
    });

    // Exiting or cancelling Split Framing Mode preserves session HUD position
    state.exitSplitFramingMode();
    expect(state.splitFramingHudPosition.value).toEqual({
      x: 42,
      y: 89,
      width: 312
    });

    expect(state.enterSplitFramingMode()).toBe(true);
    state.cancelSplitFramingMode();
    expect(state.splitFramingHudPosition.value).toEqual({
      x: 42,
      y: 89,
      width: 312
    });

    state.resetSplitFramingHudPosition();
    expect(state.splitFramingHudPosition.value).toBeNull();
  });
});
