import { describe, expect, it } from 'vitest';

import {
  CAPTION_STYLES,
  OUTPUT,
  bandFor,
  buildCaptionOverlay,
  captionAt,
  captionFrames,
  drawCaption,
  layoutLines,
  paginate,
  positionById,
  styleById,
  toWords,
  unitFor
} from '../lib/captions.js';
import { createFakeContext } from './setup.js';

const words = (text, from = 0, gap = 0.3) => text.split(' ').map((w, i) => ({ t: from + i * gap, d: 0.25, w }));

describe('toWords', () => {
  it('reads compact server words', () => {
    expect(toWords([[1, 0.2, 'yo']])).toEqual([{ t: 1, d: 0.2, w: 'yo' }]);
  });

  it('drops junk', () => {
    expect(toWords([null, [1], ['a', 1, 'x'], [1, 1, '  '], 'str'])).toEqual([]);
    expect(toWords(null)).toEqual([]);
  });
});

describe('paginate', () => {
  it('groups words up to the style limit', () => {
    const pages = paginate(words('a b c d e f g'), { maxWords: 3 });
    expect(pages.map((page) => page.words.map((word) => word.w).join(' '))).toEqual(['a b c', 'd e f', 'g']);
  });

  it('breaks after a sentence and on pauses', () => {
    const list = [...words('we did it.'), ...words('next one', 0.9), ...words('later', 5)];
    const pages = paginate(list, { maxWords: 5 });
    expect(pages.map((page) => page.words.map((word) => word.w).join(' '))).toEqual(['we did it.', 'next one', 'later']);
  });

  it('respects a character limit', () => {
    const pages = paginate(words('aaaaaaaaaa bbbbbbbbbb cccccccccc'), { maxWords: 9, maxChars: 22 });
    expect(pages).toHaveLength(2);
  });

  it('holds a page briefly but never overlaps the next one', () => {
    const pages = paginate([...words('one two'), ...words('three', 0.7)], { maxWords: 2 });
    expect(pages[0].end).toBeLessThanOrEqual(pages[1].start);
    const lone = paginate(words('solo'), { maxWords: 2 });
    expect(lone[0].end).toBeGreaterThan(0.25);
  });

  it('is empty without words', () => {
    expect(paginate([], { maxWords: 3 })).toEqual([]);
  });
});

describe('captionAt', () => {
  const pages = paginate(words('a b c d e f'), { maxWords: 3 });

  it('finds the page and the spoken word', () => {
    expect(captionAt(pages, 0.35)).toMatchObject({ index: 0, active: 1 });
    expect(captionAt(pages, 1)).toMatchObject({ index: 1, active: 0 });
  });

  it('is null before and after speech', () => {
    expect(captionAt(pages, -1)).toBeNull();
    expect(captionAt(pages, 99)).toBeNull();
    expect(captionAt([], 1)).toBeNull();
  });
});

describe('layout', () => {
  it('uses a 9:16 unit for both formats', () => {
    expect(unitFor(OUTPUT.vertical)).toBe(1080);
    expect(unitFor(OUTPUT.wide)).toBe(608);
  });

  it.each(['top', 'middle', 'bottom'])('keeps the %s band inside the frame', (position) => {
    for (const format of ['vertical', 'wide']) {
      const band = bandFor(format, position);
      expect(band.y).toBeGreaterThanOrEqual(0);
      expect(band.y + band.height).toBeLessThanOrEqual(OUTPUT[format].height);
      expect(band.width).toBe(OUTPUT[format].width);
    }
  });

  it('orders positions top to bottom', () => {
    expect(bandFor('vertical', 'top').y).toBeLessThan(bandFor('vertical', 'middle').y);
    expect(bandFor('vertical', 'middle').y).toBeLessThan(bandFor('vertical', 'bottom').y);
  });

  it('falls back for unknown ids', () => {
    expect(styleById('nope').id).toBe('hype');
    expect(positionById('nope').id).toBe('bottom');
  });

  it('wraps lines by measured width', () => {
    const ctx = createFakeContext();
    ctx.font = '900 10px x';
    const lines = layoutLines(ctx, ['aaaa', 'bbbb', 'cccc'], 60, 6);
    expect(lines.map((line) => line.items.map((item) => item.text))).toEqual([['aaaa', 'bbbb'], ['cccc']]);
  });
});

describe('drawCaption', () => {
  const caption = { index: 0, active: 1, page: paginate(words('no way bro'), { maxWords: 3 })[0] };
  const band = bandFor('vertical', 'bottom');

  it.each(CAPTION_STYLES.map((style) => [style.id, style]))('draws the %s style', (_id, style) => {
    const ctx = createFakeContext();
    drawCaption(ctx, band, caption, style, 1080);
    const texts = ctx.calls.filter(([name]) => name === 'fillText').map(([, text]) => text);
    expect(texts).toEqual(style.upper ? ['NO', 'WAY', 'BRO'] : ['no', 'way', 'bro']);
  });

  it('shrinks text to fit long words', () => {
    const ctx = createFakeContext();
    const long = { index: 0, active: 0, page: { words: [{ t: 0, d: 1, w: 'supercalifragilisticexpialidocious' }] } };
    drawCaption(ctx, band, long, styleById('punch'), 1080);
    const size = Number(/(\d+)px/.exec(ctx.font)[1]);
    expect(size * 0.6 * 34).toBeLessThanOrEqual(band.width * 0.86 + 1);
  });

  it('does nothing without a caption or context', () => {
    const ctx = createFakeContext();
    drawCaption(ctx, band, null, styleById('hype'), 1080);
    expect(ctx.calls).toEqual([]);
    expect(() => drawCaption(null, band, caption, styleById('hype'), 1080)).not.toThrow();
  });
});

describe('captionFrames', () => {
  const pages = paginate(words('a b c d'), { maxWords: 2 });

  it('makes one frame per word for highlight styles', () => {
    expect(captionFrames(pages, styleById('hype'))).toHaveLength(4);
  });

  it('makes one frame per page for static styles', () => {
    expect(captionFrames(pages, { ...styleById('clean'), upcoming: undefined })).toHaveLength(2);
  });
});

describe('buildCaptionOverlay', () => {
  const raw = [...words('no way we got away.'), ...words('then the cops', 4)].map((word) => [word.t, word.d, word.w]);

  it('builds frames with a contiguous timeline for the server', async () => {
    const overlay = await buildCaptionOverlay({ words: raw, styleId: 'hype', positionId: 'bottom', format: 'vertical', duration: 10 });
    expect(overlay.y).toBe(bandFor('vertical', 'bottom').y);
    expect(overlay.timeline[0]).toEqual([0, 0]);
    expect(overlay.timeline.at(-1)[0]).toBe(0);
    overlay.timeline.forEach(([index, start], position) => {
      expect(index).toBeLessThan(overlay.images.length);
      if (position) expect(start).toBeGreaterThanOrEqual(overlay.timeline[position - 1][1]);
    });
    expect(overlay.images.length).toBe(1 + 8);
    expect(overlay.images.every((image) => !image.startsWith('data:'))).toBe(true);
  });

  it('inserts a blank frame in the silence between pages', async () => {
    const overlay = await buildCaptionOverlay({ words: raw, styleId: 'clean', positionId: 'top', format: 'wide', duration: 10 });
    const blanks = overlay.timeline.filter(([index]) => index === 0);
    expect(blanks.length).toBeGreaterThanOrEqual(3);
  });

  it('never runs past the clip', async () => {
    const overlay = await buildCaptionOverlay({ words: raw, styleId: 'punch', positionId: 'middle', format: 'vertical', duration: 4.5 });
    expect(Math.max(...overlay.timeline.map(([, start]) => start))).toBeLessThanOrEqual(4.5);
  });

  it('reports progress and returns null without words', async () => {
    const seen = [];
    await buildCaptionOverlay({ words: raw, styleId: 'hype', positionId: 'bottom', format: 'vertical', duration: 10, onProgress: (p) => seen.push(p) });
    expect(seen.at(-1)).toBe(100);
    expect(await buildCaptionOverlay({ words: [], styleId: 'hype', positionId: 'bottom', format: 'vertical' })).toBeNull();
  });
});
