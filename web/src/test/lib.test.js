import { describe, expect, it } from 'vitest';

import { parseVideoUrl } from '../../../server/src/engine/url.js';
import { PLANS as SERVER_PLANS } from '../../../server/src/lib/plans.js';
import { clock, count, duration, money, timeAgo, watchUrl } from '../lib/format.js';
import { PLANS } from '../lib/plans.js';
import { extractVideoId } from '../lib/youtube.js';

const INPUTS = [
  'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  'youtu.be/dQw4w9WgXcQ?si=x',
  'https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=30',
  'https://www.youtube.com/live/dQw4w9WgXcQ',
  'https://www.youtube.com/shorts/dQw4w9WgXcQ',
  'https://www.youtube.com/embed/dQw4w9WgXcQ',
  'https://music.youtube.com/watch?v=dQw4w9WgXcQ',
  'https://vimeo.com/123',
  'https://www.youtube.com/@creator',
  'https://evil.com/watch?v=dQw4w9WgXcQ',
  'javascript:alert(1)',
  '',
  'dQw4w9WgXcQ',
  'https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ',
  'https://www.youtube.com/watch?v=too_short'
];

describe('extractVideoId', () => {
  it.each(INPUTS)('agrees with the server parser for %j', (input) => {
    expect(extractVideoId(input)).toBe(parseVideoUrl(input)?.videoId ?? null);
  });
});

describe('format', () => {
  it.each([
    [0, '0:00'],
    [9, '0:09'],
    [75, '1:15'],
    [3661, '1:01:01'],
    ['x', '0:00'],
    [-5, '0:00']
  ])('clock(%j) = %s', (input, expected) => expect(clock(input)).toBe(expected));

  it.each([
    [40220, '11h 10m'],
    [7200, '2h'],
    [90, '1m'],
    [30, '30s'],
    [0, '0s']
  ])('duration(%d) = %s', (input, expected) => expect(duration(input)).toBe(expected));

  it.each([
    [900, '$9'],
    [1900, '$19'],
    [14900, '$149'],
    [1999, '$19.99'],
    [0, '$0']
  ])('money(%d) = %s', (input, expected) => expect(money(input)).toBe(expected));

  it('pluralizes counts', () => {
    expect(count(1, 'clip')).toBe('1 clip');
    expect(count(20, 'clip')).toBe('20 clips');
    expect(count(2105, 'video')).toBe('2,105 videos');
  });

  it.each([
    [10, 'just now'],
    [120, '2m ago'],
    [7200, '2h ago'],
    [172800, '2d ago']
  ])('timeAgo %ds', (seconds, expected) => expect(timeAgo(1_000_000_000 - seconds * 1000, 1_000_000_000)).toBe(expected));

  it('builds watch urls', () => {
    expect(watchUrl('abc', 61.9)).toBe('https://www.youtube.com/watch?v=abc&t=61s');
    expect(watchUrl('abc')).toBe('https://www.youtube.com/watch?v=abc');
  });
});

describe('plans match the server', () => {
  it.each(PLANS.map((plan) => [plan.id, plan]))('%s has the same price as the server', (id, plan) => {
    expect(plan.price).toBe(SERVER_PLANS[id].price);
  });
  it('lists every server plan', () => expect(PLANS.map((plan) => plan.id).sort()).toEqual(Object.keys(SERVER_PLANS).sort()));
  it('per-video copy is truthful', () => {
    expect(PLANS[0].per).toBe(`$${(SERVER_PLANS.starter.price / SERVER_PLANS.starter.credits / 100).toFixed(2)} per video`);
    expect(PLANS[1].per).toBe(`$${(SERVER_PLANS.pro.price / SERVER_PLANS.pro.monthly / 100).toFixed(2)} per video`);
    expect(Math.ceil(SERVER_PLANS.lifetime.price / SERVER_PLANS.pro.price)).toBe(11);
    expect(PLANS[2].anchor).toBe(SERVER_PLANS.pro.price * 12);
  });
});
