import { describe, expect, it } from 'vitest';

import { pickCaptionLang } from '../src/engine/fetcher.js';
import { findClips } from '../src/engine/score.js';
import { parseWords } from '../src/engine/signals.js';
import { fitToSpeech, isBreakAfter, isPunctuated, wordsInRange } from '../src/engine/speech.js';

const sentence = (from, text, gap = 0.3) =>
  text.split(' ').map((w, index) => ({ t: Math.round((from + index * gap) * 100) / 100, d: 0.25, w }));

const asr = (events) => JSON.stringify({ events });

describe('parseWords', () => {
  it('reads word timings from auto captions', () => {
    const words = parseWords(
      asr([
        { tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: 'no' }, { utf8: ' way', tOffsetMs: 400 }, { utf8: ' bro', tOffsetMs: 900 }] }
      ])
    );
    expect(words.map((word) => word.w)).toEqual(['no', 'way', 'bro']);
    expect(words.map((word) => word.t)).toEqual([1, 1.4, 1.9]);
  });

  it('skips newline-only append events and non-speech tags', () => {
    const words = parseWords(
      asr([
        { tStartMs: 0, wWinId: 1, aAppend: 1, segs: [{ utf8: '\n' }] },
        { tStartMs: 100, segs: [{ utf8: '[Music]' }] },
        { tStartMs: 500, segs: [{ utf8: 'hello' }, { utf8: ' there', tOffsetMs: 300 }] }
      ])
    );
    expect(words.map((word) => word.w)).toEqual(['hello', 'there']);
  });

  it('spreads manual caption lines across their duration', () => {
    const words = parseWords(asr([{ tStartMs: 10000, dDurationMs: 3000, segs: [{ utf8: 'we got away clean' }] }]));
    expect(words).toHaveLength(4);
    expect(words[0].t).toBe(10);
    expect(words[3].t).toBeGreaterThan(11.5);
    expect(words[3].t).toBeLessThan(13);
  });

  it('keeps durations short of the next word', () => {
    const words = parseWords(asr([{ tStartMs: 0, segs: [{ utf8: 'unbelievable' }, { utf8: ' go', tOffsetMs: 200 }] }]));
    expect(words[0].d).toBeLessThanOrEqual(0.2);
  });

  it('decodes entities and drops speaker arrows', () => {
    const words = parseWords(asr([{ tStartMs: 0, segs: [{ utf8: '&gt;&gt;' }, { utf8: ' fish &amp; chips', tOffsetMs: 300 }] }]));
    expect(words.map((word) => word.w)).toEqual(['fish', '&', 'chips']);
  });

  it('sorts words by time', () => {
    const words = parseWords(
      asr([
        { tStartMs: 5000, segs: [{ utf8: 'second' }] },
        { tStartMs: 1000, segs: [{ utf8: 'first' }] }
      ])
    );
    expect(words.map((word) => word.w)).toEqual(['first', 'second']);
  });

  it.each([null, '', 'not json', '{"events":5}', 42])('returns nothing for %p', (input) => {
    expect(parseWords(input)).toEqual([]);
  });

  it('ignores events without a start time or segs', () => {
    expect(parseWords(asr([{ segs: [{ utf8: 'x' }] }, { tStartMs: 0 }, { tStartMs: -5, segs: [{ utf8: 'y' }] }]))).toEqual([]);
  });
});

describe('isBreakAfter', () => {
  it('treats a long silence as a break without punctuation', () => {
    const words = [...sentence(0, 'one two three'), ...sentence(5, 'four five')];
    expect(isPunctuated(words)).toBe(false);
    expect(isBreakAfter(words, 2)).toBe(true);
    expect(isBreakAfter(words, 1)).toBe(false);
  });

  it('needs a sentence end when captions are punctuated', () => {
    const text = Array.from({ length: 10 }, () => 'This is fine.').join(' ');
    const words = sentence(0, text);
    expect(isPunctuated(words)).toBe(true);
    expect(isBreakAfter(words, 2)).toBe(true);
    expect(isBreakAfter(words, 1)).toBe(false);
  });

  it('is always a break at the edges', () => {
    const words = sentence(0, 'a b');
    expect(isBreakAfter(words, -1)).toBe(true);
    expect(isBreakAfter(words, 1)).toBe(true);
  });
});

describe('fitToSpeech', () => {
  const talk = [
    ...sentence(0, 'Before the real competition begins Serena will look at his serve because a champion studies.'),
    ...sentence(40, 'Next part.')
  ];

  it('extends the end so the sentence finishes', () => {
    const fitted = fitToSpeech({ start: 0, end: 3, peak: 1 }, talk, 100, 2);
    const last = talk.find((word) => word.w === 'studies.');
    expect(fitted.end).toBeGreaterThanOrEqual(last.t + last.d);
    expect(fitted.end).toBeLessThan(40);
  });

  it('never runs into the next word', () => {
    const words = [...sentence(0, 'we go right now.'), { t: 1.25, d: 0.3, w: 'Then' }, ...sentence(1.6, 'more words here')];
    const fitted = fitToSpeech({ start: 0, end: 0.8, peak: 0.2 }, words, 100, 0.5);
    expect(fitted.end).toBeGreaterThanOrEqual(1.15);
    expect(fitted.end).toBeLessThan(1.25);
  });

  it('never cuts inside a word', () => {
    const words = sentence(0, Array.from({ length: 30 }, (_, i) => (i % 6 === 5 ? 'end.' : 'word')).join(' '));
    for (let end = 2; end < 8; end += 0.37) {
      const fitted = fitToSpeech({ start: 0, end, peak: 1 }, words, 100, 1);
      expect(words.some((word) => word.t < fitted.end - 0.001 && word.t + word.d > fitted.end + 0.001)).toBe(false);
    }
  });

  it('moves the start back to the beginning of the phrase', () => {
    const words = [...sentence(10, 'okay we pull up right now and go'), ...sentence(20, 'wow')];
    const fitted = fitToSpeech({ start: 11, end: 30, peak: 20 }, words, 100, 5);
    expect(fitted.start).toBeLessThanOrEqual(10);
    expect(fitted.start).toBeGreaterThan(9.5);
  });

  it('keeps bounds when the cut is already in silence', () => {
    const words = [...sentence(0, 'hello there'), ...sentence(20, 'later on')];
    expect(fitToSpeech({ start: 5, end: 15, peak: 10 }, words, 100, 5)).toEqual({ start: 5, end: 15 });
  });

  it('does not extend past the limit and backs off to an earlier break', () => {
    const endless = sentence(0, Array.from({ length: 200 }, (_, i) => `w${i}`).join(' '), 0.25);
    endless[30] = { ...endless[30] };
    const withPause = [...endless.slice(0, 31), ...endless.slice(31).map((word) => ({ ...word, t: word.t + 1 }))];
    const fitted = fitToSpeech({ start: 0, end: 12, peak: 2 }, withPause, 200, 5);
    expect(fitted.end).toBeLessThanOrEqual(28 + 0.5);
  });

  it('stays inside the video', () => {
    const fitted = fitToSpeech({ start: 0.2, end: 9.8, peak: 5 }, sentence(0, 'a b c d e f g h i j k l m n o p q r s t u v w x y z a b c d e f'), 10, 2);
    expect(fitted.start).toBeGreaterThanOrEqual(0);
    expect(fitted.end).toBeLessThanOrEqual(10);
  });

  it('returns the original bounds without words', () => {
    expect(fitToSpeech({ start: 3, end: 30 }, [], 100)).toEqual({ start: 3, end: 30 });
    expect(fitToSpeech({ start: 3, end: 30 }, null, 100)).toEqual({ start: 3, end: 30 });
  });

  it('refuses to shrink a clip below the minimum', () => {
    const fitted = fitToSpeech({ start: 0, end: 20, peak: 10 }, sentence(0, 'x y z'), 100, 12);
    expect(fitted.end - fitted.start).toBeGreaterThanOrEqual(12);
  });
});

describe('wordsInRange', () => {
  const words = sentence(10, 'one two three four');

  it('returns words relative to the clip start', () => {
    expect(wordsInRange(words, 10.2, 11)).toEqual([
      [0.1, 0.25, 'two'],
      [0.4, 0.25, 'three'],
      [0.7, 0.1, 'four']
    ]);
  });

  it('is empty outside the words', () => {
    expect(wordsInRange(words, 100, 120)).toEqual([]);
    expect(wordsInRange(null, 0, 10)).toEqual([]);
  });
});

describe('findClips with words', () => {
  it('attaches words and ends on a sentence', () => {
    const heatmap = Array.from({ length: 100 }, (_, i) => ({ start: i * 36, end: (i + 1) * 36, value: i === 50 ? 1 : 0.1 }));
    const words = [];
    for (let s = 0; s < 3600; s += 9) words.push(...sentence(s, 'We are driving fast and the cops are right behind us now.', 0.6));
    const { clips } = findClips({ duration: 3600, heatmap, words, maxClips: 3 });
    expect(clips.length).toBeGreaterThan(0);
    const clip = clips[0];
    expect(clip.words.length).toBeGreaterThan(5);
    expect(clip.words.at(-1)[2]).toBe('now.');
    expect(clip.words[0][2]).toBe('We');
  });
});

describe('pickCaptionLang', () => {
  it('prefers manual English captions', () => {
    expect(pickCaptionLang({ subtitles: { 'en-US': [], live_chat: [] }, automatic_captions: { 'en-orig': [] } })).toBe('en-US');
  });

  it('falls back to the original-language auto track', () => {
    expect(pickCaptionLang({ subtitles: { live_chat: [] }, automatic_captions: { en: [], 'en-orig': [] } })).toBe('en-orig');
    expect(pickCaptionLang({ automatic_captions: { en: [], 'es-orig': [] } })).toBe('es-orig');
  });

  it('uses auto English last and null when nothing exists', () => {
    expect(pickCaptionLang({ automatic_captions: { en: [] } })).toBe('en');
    expect(pickCaptionLang({})).toBeNull();
    expect(pickCaptionLang(null)).toBeNull();
  });
});
