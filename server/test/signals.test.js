import { describe, expect, it } from 'vitest';

import { normalizeHeatmap, parseCaptions, parseChat, parseChatLine } from '../src/engine/signals.js';

const chatLine = (ms, text, { paid = false } = {}) =>
  JSON.stringify({
    replayChatItemAction: {
      videoOffsetTimeMsec: String(ms),
      actions: [
        {
          addChatItemAction: {
            item: paid
              ? { liveChatPaidMessageRenderer: { message: { runs: [{ text }] } } }
              : { liveChatTextMessageRenderer: { message: { runs: [{ text }, { emoji: { id: 'x' } }] } } }
          }
        }
      ]
    }
  });

describe('normalizeHeatmap', () => {
  it('returns [] for anything that is not an array', () => {
    for (const value of [null, undefined, {}, 'x', 3]) expect(normalizeHeatmap(value)).toEqual([]);
  });

  it('drops invalid points, clamps values and sorts by start', () => {
    const result = normalizeHeatmap([
      { start_time: 20, end_time: 30, value: 0.5 },
      { start_time: 0, end_time: 10, value: 1.4 },
      { start_time: 10, end_time: 10, value: 0.2 },
      { start_time: -5, end_time: 5, value: 0.2 },
      { start_time: 'x', end_time: 5, value: 0.2 },
      { start_time: 10, end_time: 20, value: -1 },
      null
    ]);
    expect(result).toEqual([
      { start: 0, end: 10, value: 1 },
      { start: 10, end: 20, value: 0 },
      { start: 20, end: 30, value: 0.5 }
    ]);
  });
});

describe('parseCaptions', () => {
  it('reads json3 events into timed cues', () => {
    const cues = parseCaptions({
      events: [
        { tStartMs: 1500, dDurationMs: 2000, segs: [{ utf8: 'no ' }, { utf8: 'way' }] },
        { tStartMs: 4000, segs: [{ utf8: '\n' }] },
        { tStartMs: 6000, dDurationMs: 1000 },
        { segs: [{ utf8: 'missing time' }] }
      ]
    });
    expect(cues).toEqual([{ t: 1.5, duration: 2, text: 'no way' }]);
  });

  it('accepts a JSON string', () => {
    expect(parseCaptions('{"events":[{"tStartMs":0,"segs":[{"utf8":"hi"}]}]}')).toEqual([{ t: 0, duration: 0, text: 'hi' }]);
  });

  it.each([null, undefined, '', 'not json', '{}', '{"events":"x"}', 5])('returns [] for %s', (value) => {
    expect(parseCaptions(value)).toEqual([]);
  });
});

describe('parseChat', () => {
  it('reads text and paid messages with their offsets', () => {
    const messages = parseChat([chatLine(1000, 'W'), chatLine(2500, 'big donation', { paid: true })].join('\n'));
    expect(messages).toEqual([
      { t: 1, text: 'W:emoji:', isPaid: false },
      { t: 2.5, text: 'big donation', isPaid: true }
    ]);
  });

  it('skips broken lines and non-message actions', () => {
    const lines = [
      'garbage',
      '',
      JSON.stringify({ replayChatItemAction: { videoOffsetTimeMsec: '100', actions: [{ markChatItemAsDeletedAction: {} }] } }),
      JSON.stringify({ replayChatItemAction: { actions: [] } }),
      JSON.stringify({ replayChatItemAction: { videoOffsetTimeMsec: '-5', actions: [] } }),
      chatLine(3000, 'clip it')
    ];
    expect(parseChat(lines.join('\n'))).toEqual([{ t: 3, text: 'clip it:emoji:', isPaid: false }]);
  });

  it.each([null, undefined, '', 0])('returns [] for %s', (value) => expect(parseChat(value)).toEqual([]));

  it('parseChatLine ignores non-strings', () => {
    expect(parseChatLine(null)).toEqual([]);
    expect(parseChatLine({})).toEqual([]);
  });

  it('handles a large chat export quickly', () => {
    const lines = Array.from({ length: 50000 }, (_, i) => chatLine(i * 200, i % 7 ? 'lol' : 'NO WAY'));
    const started = performance.now();
    const messages = parseChat(lines.join('\n'));
    expect(messages).toHaveLength(50000);
    expect(performance.now() - started).toBeLessThan(2000);
  });
});
