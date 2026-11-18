import { describe, expect, it } from 'vitest';

import { isValidVideoId, parseVideoUrl } from '../src/engine/url.js';

const ID = 'dQw4w9WgXcQ';

const VALID = [
  `https://www.youtube.com/watch?v=${ID}`,
  `http://www.youtube.com/watch?v=${ID}`,
  `https://youtube.com/watch?v=${ID}`,
  `youtube.com/watch?v=${ID}`,
  `www.youtube.com/watch?v=${ID}`,
  `https://m.youtube.com/watch?v=${ID}`,
  `https://music.youtube.com/watch?v=${ID}`,
  `https://www.youtube.com/watch?v=${ID}&list=PL123&index=2`,
  `https://www.youtube.com/watch?feature=share&v=${ID}`,
  `https://www.youtube.com/watch?v=${ID}#comments`,
  `https://youtu.be/${ID}`,
  `https://youtu.be/${ID}?si=abcdef`,
  `youtu.be/${ID}`,
  `https://www.youtube.com/live/${ID}`,
  `https://www.youtube.com/live/${ID}?feature=shared`,
  `https://www.youtube.com/shorts/${ID}`,
  `https://youtube.com/shorts/${ID}?feature=share`,
  `https://www.youtube.com/embed/${ID}`,
  `https://www.youtube-nocookie.com/embed/${ID}`,
  `https://www.youtube.com/v/${ID}`,
  `https://www.youtube.com/e/${ID}`,
  `  https://www.youtube.com/watch?v=${ID}  `,
  `HTTPS://WWW.YOUTUBE.COM/watch?v=${ID}`,
  `https://www.youtube.com/watch/?v=${ID}`.replace('/watch/', '/watch')
];

const INVALID = [
  '',
  '   ',
  null,
  undefined,
  42,
  'not a url',
  'https://vimeo.com/123456',
  'https://www.twitch.tv/videos/123456789',
  'https://www.youtube.com/',
  'https://www.youtube.com/watch',
  'https://www.youtube.com/watch?v=',
  'https://www.youtube.com/watch?v=short',
  'https://www.youtube.com/watch?v=waytoolongvideoid123',
  'https://www.youtube.com/watch?v=dQw4w9WgXc$',
  'https://www.youtube.com/channel/UC1234567890',
  'https://www.youtube.com/@somecreator',
  'https://www.youtube.com/playlist?list=PL1234567890',
  'https://youtu.be/',
  'https://youtu.be/abc',
  'https://evil.com/watch?v=dQw4w9WgXcQ',
  'https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ',
  'https://notyoutube.com/watch?v=dQw4w9WgXcQ',
  'javascript:alert(1)',
  'ftp://youtube.com/watch?v=dQw4w9WgXcQ',
  'file:///etc/passwd',
  `https://www.youtube.com/live/`,
  `https://www.youtube.com/shorts/abc`,
  `https://www.youtube.com/unknown/${ID}`,
  `https://${'a'.repeat(3000)}.com`
];

describe('parseVideoUrl', () => {
  it.each(VALID)('accepts %s', (input) => {
    const parsed = parseVideoUrl(input);
    expect(parsed?.videoId).toBe(ID);
    expect(parsed?.canonicalUrl).toBe(`https://www.youtube.com/watch?v=${ID}`);
  });

  it.each(INVALID.map((value) => [String(value), value]))('rejects %s', (_label, input) => {
    expect(parseVideoUrl(input)).toBeNull();
  });

  it.each([
    ['t=90', 90],
    ['t=90s', 90],
    ['t=1m30s', 90],
    ['t=1h2m3s', 3723],
    ['t=2h', 7200],
    ['start=45', 45],
    ['t=abc', 0],
    ['t=', 0]
  ])('reads the start time from %s', (query, seconds) => {
    expect(parseVideoUrl(`https://www.youtube.com/watch?v=${ID}&${query}`)?.startAt).toBe(seconds);
  });

  it('keeps ids with dashes and underscores', () => {
    expect(parseVideoUrl('https://youtu.be/a-b_c-d_e-f')?.videoId).toBe('a-b_c-d_e-f');
  });
});

describe('isValidVideoId', () => {
  it.each([ID, 'a-b_c-d_e-f', '___________', '-----------'])('accepts %s', (id) => expect(isValidVideoId(id)).toBe(true));
  it.each(['', 'short', 'toolongtoolong', 'with space1', 'semi;colon1', null, undefined, '../../etc/x'])('rejects %s', (id) =>
    expect(isValidVideoId(id)).toBe(false)
  );
});
