import { describe, it, expect } from 'vitest';
import {
  resolveDiscoverySignalBadges,
  resolveHookSummaryText
} from '../../app/utils/discoverySignals';

describe('discoverySignals', () => {
  it('maps canonical slugs, deduplicates, ignores blanks, and formats unknown slugs', () => {
    const badges = resolveDiscoverySignalBadges([
      'audio_peak',
      '  ',
      'most_replayed',
      'AUDIO_PEAK',
      'chapter',
      'visual_peek',
      'chat-spike'
    ]);

    expect(badges.map(b => ({ id: b.id, label: b.label }))).toEqual([
      { id: 'audio_peak', label: 'Audio Peak' },
      { id: 'most_replayed', label: 'Most Replayed' },
      { id: 'chapter', label: 'Chapter' },
      { id: 'visual_peek', label: 'Visual Peek' },
      { id: 'chat-spike', label: 'Chat Spike' }
    ]);
    expect(resolveDiscoverySignalBadges(undefined)).toEqual([]);
    expect(resolveDiscoverySignalBadges([])).toEqual([]);
  });

  it('prefers spoken quote, falls back to virality rationale, then captionless default text', () => {
    expect(
      resolveHookSummaryText({
        transcript_quote: '  What a clutch round!  ',
        virality_reason: 'High tension finish.'
      })
    ).toEqual({
      text: 'What a clutch round!',
      isCaptionlessFallback: false,
      isEmpty: false
    });

    expect(
      resolveHookSummaryText({
        transcript_quote: '   ',
        virality_reason: 'Sudden spike in audio energy during 1v4 ace.'
      })
    ).toEqual({
      text: 'Sudden spike in audio energy during 1v4 ace.',
      isCaptionlessFallback: true,
      isEmpty: false
    });

    expect(
      resolveHookSummaryText({
        transcript_quote: '',
        virality_reason: ''
      })
    ).toEqual({
      text: 'Visual or audio highlight moment without spoken dialogue.',
      isCaptionlessFallback: true,
      isEmpty: true
    });
  });
});
