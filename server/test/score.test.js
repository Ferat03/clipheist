import { describe, expect, it } from 'vitest';

import {
  BIN_SECONDS,
  MAX_CLIP_SECONDS,
  MIN_CLIP_SECONDS,
  binCount,
  captionSeries,
  chatSeries,
  clipBounds,
  clipsWanted,
  downsample,
  combineSeries,
  findClips,
  formatClock,
  hypeScore,
  pickPeaks,
  replaySeries,
  robustNormalize,
  smooth,
  snapToCue,
  titleFor
} from '../src/engine/score.js';

const seeded = (seed) => () => {
  seed = (seed * 16807) % 2147483647;
  return (seed - 1) / 2147483646;
};

describe('hypeScore', () => {
  it.each([
    ['', 0],
    [null, 0],
    ['hello there', 0],
    ['NO WAY', 2.5],
    ['clip that!!', 4],
    ['wasted', 2.5],
    ["let's go bro", 3.1],
    ['[Laughter]', 2]
  ])('scores %j as %d', (text, expected) => expect(hypeScore(text)).toBeCloseTo(expected, 5));

  it('caps exclamation bonus', () => expect(hypeScore('!!!!!!!!!!')).toBe(1.5));
});

describe('smooth', () => {
  it('averages within the radius', () => expect(smooth([0, 3, 0], 1)).toEqual([1.5, 1, 1.5]));
  it('returns a copy for radius 0', () => {
    const input = [1, 2];
    expect(smooth(input, 0)).toEqual([1, 2]);
    expect(smooth(input, 0)).not.toBe(input);
  });
  it('handles empty input', () => expect(smooth([], 2)).toEqual([]));
  it('handles non-arrays', () => expect(smooth(null, 2)).toEqual([]));
  it('keeps the length', () => expect(smooth(new Array(101).fill(1), 7)).toHaveLength(101));
});

describe('robustNormalize', () => {
  it('maps a flat series to zeros', () => expect(robustNormalize([5, 5, 5])).toEqual([0, 0, 0]));
  it('keeps values in [0, 1)', () => {
    const random = seeded(7);
    const series = Array.from({ length: 500 }, () => random() * 100);
    for (const value of robustNormalize(series)) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
  it('ranks spikes highest', () => {
    const series = [1, 1, 1, 1, 30, 1, 1, 2];
    const normalized = robustNormalize(series);
    expect(normalized.indexOf(Math.max(...normalized))).toBe(4);
  });
  it('handles empty input', () => expect(robustNormalize([])).toEqual([]));
});

describe('series builders', () => {
  it('binCount covers the whole duration', () => {
    expect(binCount(0)).toBe(1);
    expect(binCount(3)).toBe(2);
    expect(binCount(4)).toBe(2);
    expect(binCount(-10)).toBe(1);
    expect(binCount('x')).toBe(1);
  });

  it('replaySeries maps heatmap values onto bins', () => {
    const series = replaySeries(
      [
        { start: 0, end: 10, value: 0.2 },
        { start: 10, end: 20, value: 0.9 }
      ],
      20
    );
    expect(series).toHaveLength(10);
    expect(series[0]).toBe(0.2);
    expect(series[7]).toBe(0.9);
  });

  it('replaySeries returns null without data', () => expect(replaySeries([], 100)).toBeNull());
  it('chatSeries returns null without messages', () => expect(chatSeries([], 100)).toBeNull());
  it('captionSeries returns null without hype', () => expect(captionSeries([{ t: 1, text: 'hello' }], 100)).toBeNull());

  it('chatSeries peaks where chat explodes', () => {
    const messages = [
      ...Array.from({ length: 60 }, (_, i) => ({ t: i * 10, text: 'hi', isPaid: false })),
      ...Array.from({ length: 80 }, () => ({ t: 300, text: 'NO WAY', isPaid: false }))
    ];
    const series = chatSeries(messages, 600);
    expect(Math.abs(series.indexOf(Math.max(...series)) - Math.floor(300 / BIN_SECONDS))).toBeLessThanOrEqual(3);
  });

  it('chatSeries ignores messages outside the video', () => {
    const series = chatSeries([{ t: -5, text: 'x' }, { t: 9999, text: 'x' }, { t: 2, text: 'x' }], 10);
    expect(series).toHaveLength(5);
  });

  it('captionSeries is normalized to 1', () => {
    const series = captionSeries([{ t: 10, text: 'no way' }, { t: 50, text: 'clip that' }], 100);
    expect(Math.max(...series)).toBeCloseTo(1, 5);
  });
});

describe('combineSeries', () => {
  it('returns null with no sources', () => expect(combineSeries({ replay: null, chat: null, captions: null })).toBeNull());
  it('normalizes to a max of 1', () => {
    const combined = combineSeries({ replay: [0, 0.5, 1], chat: [1, 0, 0], captions: null });
    expect(Math.max(...combined)).toBe(1);
  });
  it('ignores a source past its coverage', () => {
    const combined = combineSeries({ replay: [0.5, 0.5, 0.5, 0.5], chat: [0, 0, 0, 0] }, { chat: 1 });
    expect(combined[3]).toBeGreaterThan(combined[0]);
  });
});

describe('pickPeaks', () => {
  it('respects the minimum gap', () => {
    const series = new Array(200).fill(0);
    series[50] = 1;
    series[52] = 0.95;
    series[150] = 0.9;
    const peaks = pickPeaks(series, { maxPeaks: 5 });
    expect(peaks.map((peak) => peak.index)).toEqual([50, 150]);
  });

  it('respects maxPeaks', () => {
    const series = Array.from({ length: 1000 }, (_, i) => (i % 40 === 0 ? 1 : 0));
    expect(pickPeaks(series, { maxPeaks: 3 })).toHaveLength(3);
  });

  it('ignores quiet moments', () => expect(pickPeaks(new Array(100).fill(0.1), { maxPeaks: 5 })).toEqual([]));
  it('returns [] without maxPeaks', () => expect(pickPeaks([1], { maxPeaks: 0 })).toEqual([]));
  it('returns [] for non-arrays', () => expect(pickPeaks(null, { maxPeaks: 3 })).toEqual([]));
});

describe('clipBounds', () => {
  const random = seeded(42);
  const cases = Array.from({ length: 60 }, (_, n) => {
    const duration = 60 + Math.floor(random() * 7200);
    const series = Array.from({ length: binCount(duration) }, () => random());
    return { n, duration, series, peak: Math.floor(random() * series.length) };
  });

  it.each(cases)('stays inside the video and within clip limits (case $n)', ({ duration, series, peak }) => {
    const { start, end } = clipBounds(series, peak, duration);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeLessThanOrEqual(Math.round(duration));
    expect(end - start).toBeGreaterThanOrEqual(MIN_CLIP_SECONDS - 1);
    expect(end - start).toBeLessThanOrEqual(MAX_CLIP_SECONDS + 1);
  });

  it('includes the peak moment', () => {
    const series = new Array(300).fill(0);
    series[150] = 1;
    const { start, end } = clipBounds(series, 150, 600);
    expect(start).toBeLessThanOrEqual(300);
    expect(end).toBeGreaterThanOrEqual(300);
  });

  it('clamps at the start of the video', () => {
    const series = [1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1];
    expect(clipBounds(series, 0, 24).start).toBe(0);
  });

  it('clamps at the end of the video', () => {
    const series = new Array(20).fill(0.1);
    series[19] = 1;
    expect(clipBounds(series, 19, 40).end).toBe(40);
  });
});

describe('snapToCue / titles / clock', () => {
  it('snaps to a caption that starts just before', () => expect(snapToCue(100, [{ t: 98.4 }, { t: 120 }])).toBe(98));
  it('does not snap far away', () => expect(snapToCue(100, [{ t: 90 }])).toBe(100));
  it('titles from the most hyped caption', () => {
    const title = titleFor({
      start: 0,
      end: 30,
      cues: [
        { t: 5, text: 'okay so' },
        { t: 10, text: 'no way he got wasted [Laughter]' }
      ],
      chapters: []
    });
    expect(title).toBe('No way he got wasted');
  });
  it.each([
    ['>> let’s go back to the crime', 'Let’s go back to the crime'],
    ['- no way bro >> what', 'No way bro what'],
    ['&gt;&gt; clip that', 'Clip that']
  ])('cleans caption markers from %j', (text, expected) => {
    expect(titleFor({ start: 0, end: 30, cues: [{ t: 5, text: `${text} no way`.replace(' no way no way', ' no way') }], chapters: [] }).startsWith(expected.split(' ')[0])).toBe(true);
    expect(titleFor({ start: 0, end: 30, cues: [{ t: 5, text }], chapters: [] })).not.toMatch(/>>|&gt;/);
  });

  it('falls back to the chapter title', () => {
    expect(titleFor({ start: 100, end: 130, cues: [], chapters: [{ start_time: 90, end_time: 200, title: 'bank heist' }] })).toBe('Bank heist');
  });
  it('falls back to a timestamp', () => expect(titleFor({ start: 3725, end: 3760, cues: [], chapters: [] })).toBe('Highlight at 1:02:05'));
  it('truncates long titles', () => {
    const title = titleFor({ start: 0, end: 20, cues: [{ t: 1, text: `no way ${'word '.repeat(40)}` }], chapters: [] });
    expect(title.length).toBeLessThanOrEqual(64);
    expect(title.endsWith('…')).toBe(true);
  });
  it.each([
    [0, '0:00'],
    [59, '0:59'],
    [61, '1:01'],
    [3600, '1:00:00'],
    [-4, '0:00']
  ])('formatClock(%d) = %s', (seconds, text) => expect(formatClock(seconds)).toBe(text));
});

describe('clipsWanted', () => {
  it.each([
    [60, 2],
    [600, 7],
    [3600, 17],
    [36000, 20]
  ])('wants a sensible number of clips for %ds', (duration, expected) => expect(clipsWanted(duration, 20)).toBe(expected));
  it('never exceeds the cap', () => expect(clipsWanted(99999, 5)).toBe(5));
});

describe('findClips', () => {
  it('returns nothing for very short videos', () => expect(findClips({ duration: 5 }).clips).toEqual([]));
  it('returns nothing without any signal', () => {
    const result = findClips({ duration: 600 });
    expect(result.clips).toEqual([]);
    expect(result.signals).toEqual([]);
  });

  it('finds the replay spike', () => {
    const heatmap = Array.from({ length: 100 }, (_, i) => ({ start: i * 36, end: (i + 1) * 36, value: i === 60 ? 1 : 0.1 }));
    const { clips, signals } = findClips({ duration: 3600, heatmap });
    expect(signals).toEqual(['replay']);
    expect(clips[0].start).toBeLessThanOrEqual(60 * 36 + 36);
    expect(clips[0].end).toBeGreaterThanOrEqual(60 * 36);
    expect(clips[0].reasons).toContain('Most replayed');
  });

  it('ranks clips by score and numbers them', () => {
    const random = seeded(3);
    const heatmap = Array.from({ length: 100 }, (_, i) => ({ start: i * 72, end: (i + 1) * 72, value: random() }));
    const { clips } = findClips({ duration: 7200, heatmap, maxClips: 20 });
    expect(clips.length).toBeGreaterThan(0);
    clips.forEach((clip, index) => {
      expect(clip.rank).toBe(index + 1);
      if (index) expect(clip.score).toBeLessThanOrEqual(clips[index - 1].score);
    });
  });

  const random = seeded(99);
  const scenarios = Array.from({ length: 40 }, (_, n) => {
    const duration = 120 + Math.floor(random() * 36000);
    const chat = Array.from({ length: 400 }, () => ({ t: random() * duration, text: random() > 0.8 ? 'NO WAY' : 'lol', isPaid: random() > 0.97 }));
    const cues = Array.from({ length: 60 }, () => ({ t: random() * duration, text: random() > 0.7 ? 'oh my god' : 'okay' }));
    return { n, duration, chat, cues };
  });

  it.each(scenarios)('produces valid, non-overlapping-peak clips (scenario $n)', ({ duration, chat, cues }) => {
    const { clips } = findClips({ duration, chat, cues, maxClips: 20 });
    expect(clips.length).toBeLessThanOrEqual(20);
    const peaks = clips.map((clip) => clip.peak).sort((a, b) => a - b);
    for (let i = 1; i < peaks.length; i += 1) expect(peaks[i] - peaks[i - 1]).toBeGreaterThanOrEqual(44);
    for (const clip of clips) {
      expect(clip.start).toBeGreaterThanOrEqual(0);
      expect(clip.end).toBeLessThanOrEqual(duration);
      expect(clip.end).toBeGreaterThan(clip.start);
      expect(clip.score).toBeGreaterThanOrEqual(0);
      expect(clip.score).toBeLessThanOrEqual(100);
      expect(typeof clip.title).toBe('string');
      expect(clip.title.length).toBeGreaterThan(0);
    }
  });

  it('analyzes a 12-hour stream with 200k chat messages fast', () => {
    const duration = 12 * 3600;
    const rng = seeded(5);
    const chat = Array.from({ length: 200000 }, () => ({ t: rng() * duration, text: 'pog', isPaid: false }));
    const started = performance.now();
    const { clips } = findClips({ duration, chat, maxClips: 20 });
    expect(clips.length).toBeGreaterThan(0);
    expect(performance.now() - started).toBeLessThan(1500);
  });
});

describe('timeline', () => {
  it('downsamples to at most 240 points keeping peaks', () => {
    const series = new Array(20000).fill(0.1);
    series[12345] = 1;
    const timeline = downsample(series);
    expect(timeline.length).toBeLessThanOrEqual(240);
    expect(Math.max(...timeline)).toBe(1);
  });
  it('keeps short series as they are', () => expect(downsample([0.123, 0.456])).toEqual([0.12, 0.46]));
  it('handles empty input', () => expect(downsample([])).toEqual([]));
  it('findClips returns a timeline', () => {
    const heatmap = Array.from({ length: 100 }, (_, i) => ({ start: i * 36, end: (i + 1) * 36, value: i === 60 ? 1 : 0.1 }));
    const { timeline } = findClips({ duration: 3600, heatmap });
    expect(timeline.length).toBeGreaterThan(100);
    expect(Math.max(...timeline)).toBe(1);
  });
});
