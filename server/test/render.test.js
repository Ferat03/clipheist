import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { baseFilter, buildConcatList, buildRenderArgs, OverlayError, parseOverlay, pngSize, renderProgress } from '../src/engine/render.js';
import { createMedia, estimatePercent } from '../src/lib/media.js';
import { createFakeFetcher } from './helpers.js';

const png = (width, height) => {
  const buffer = Buffer.alloc(32);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer);
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
};

describe('render args', () => {
  it('crops to 9:16 for a filled vertical clip', () => {
    expect(baseFilter('vertical', 'fill')).toContain('crop=');
    expect(baseFilter('vertical', 'fill')).toContain('scale=1080:1920');
  });

  it('blurs a backdrop for a fitted vertical clip', () => {
    expect(baseFilter('vertical', 'fit')).toContain('boxblur');
    expect(baseFilter('vertical', 'fit')).toContain('force_original_aspect_ratio=decrease');
  });

  it('letterboxes wide clips and ignores layout', () => {
    expect(baseFilter('wide', 'fit')).toBe(baseFilter('wide', 'fill'));
    expect(baseFilter('wide')).toContain('pad=1920:1080');
  });

  it('falls back to fill for unknown layouts', () => {
    expect(baseFilter('vertical', 'weird')).toBe(baseFilter('vertical', 'fill'));
  });

  it('adds the caption overlay as a second input', () => {
    const args = buildRenderArgs({ input: 'in.mp4', output: 'out.mp4', overlay: { list: 'c.ffconcat', y: 1300.4 }, duration: 20 });
    expect(args).toEqual(expect.arrayContaining(['-f', 'concat', 'c.ffconcat']));
    const graph = args[args.indexOf('-filter_complex') + 1];
    expect(graph).toContain('overlay=0:1300');
    expect(args.at(-1)).toBe('out.mp4');
    expect(args).toContain('-t');
  });

  it('streams progress and keeps audio optional', () => {
    const args = buildRenderArgs({ input: 'in.mp4', output: 'out.mp4', duration: 0 });
    expect(args).toEqual(expect.arrayContaining(['-progress', 'pipe:1', '0:a?']));
    expect(args).not.toContain('-t');
    expect(args).not.toContain('concat');
  });
});

describe('buildConcatList', () => {
  it('turns segments into durations and repeats the last frame', () => {
    const list = buildConcatList(
      [
        [0, 0],
        [1, 1.25],
        [0, 3]
      ],
      5
    );
    expect(list.split('\n')).toEqual([
      'ffconcat version 1.0',
      "file '0.png'",
      'duration 1.250',
      "file '1.png'",
      'duration 1.750',
      "file '0.png'",
      'duration 2.000',
      "file '0.png'",
      ''
    ]);
  });

  it('never writes a zero duration', () => {
    expect(buildConcatList([[0, 0], [1, 0]], 0)).not.toContain('duration 0.000');
  });
});

describe('renderProgress', () => {
  it('reads the latest out_time', () => {
    expect(renderProgress('out_time_us=1000000\nout_time_us=5000000\n', 10)).toBeCloseTo(0.5);
  });

  it('clamps and handles junk', () => {
    expect(renderProgress('out_time_us=99000000', 10)).toBe(1);
    expect(renderProgress('frame=1', 10)).toBeNull();
    expect(renderProgress('out_time_us=1', 0)).toBeNull();
    expect(renderProgress(null, 10)).toBeNull();
  });
});

describe('pngSize', () => {
  it('reads width and height', () => {
    expect(pngSize(png(1080, 420))).toEqual({ width: 1080, height: 420 });
  });

  it('rejects non-png data', () => {
    expect(pngSize(Buffer.from('not a png at all, really not'))).toBeNull();
    expect(pngSize(Buffer.alloc(4))).toBeNull();
    expect(pngSize('string')).toBeNull();
  });
});

describe('parseOverlay', () => {
  const valid = { y: 100, images: [png(1080, 300).toString('base64')], timeline: [[0, 0]] };

  it('accepts a valid overlay', () => {
    const parsed = parseOverlay(valid, { format: 'vertical', duration: 10 });
    expect(parsed).toMatchObject({ y: 100, height: 300, timeline: [[0, 0]] });
    expect(parsed.images[0]).toBeInstanceOf(Buffer);
  });

  it('is null when captions are off', () => {
    expect(parseOverlay(null, { format: 'vertical', duration: 10 })).toBeNull();
    expect(parseOverlay(undefined, { format: 'vertical', duration: 10 })).toBeNull();
  });

  it('checks the width against the format', () => {
    expect(() => parseOverlay(valid, { format: 'wide', duration: 10 })).toThrow(OverlayError);
    const wide = { ...valid, images: [png(1920, 200).toString('base64')] };
    expect(parseOverlay(wide, { format: 'wide', duration: 10 }).height).toBe(200);
  });

  it('rejects oversized frames and too many frames', () => {
    expect(() => parseOverlay({ ...valid, images: ['A'.repeat(700 * 1024)] }, { format: 'vertical', duration: 10 })).toThrow(/too large/);
    expect(() => parseOverlay({ ...valid, images: Array(601).fill(valid.images[0]) }, { format: 'vertical', duration: 10 })).toThrow(OverlayError);
    expect(() => parseOverlay({ ...valid, timeline: Array(3001).fill([0, 0]) }, { format: 'vertical', duration: 10 })).toThrow(OverlayError);
  });

  it('rejects non-integer positions and unknown formats', () => {
    expect(() => parseOverlay({ ...valid, y: 1.5 }, { format: 'vertical', duration: 10 })).toThrow(/out of frame/);
    expect(() => parseOverlay(valid, { format: 'square', duration: 10 })).toThrow(OverlayError);
    expect(() => parseOverlay('x', { format: 'vertical', duration: 10 })).toThrow(OverlayError);
  });

  it('rejects NaN and infinite times', () => {
    expect(() => parseOverlay({ ...valid, timeline: [[0, 0], [0, Infinity]] }, { format: 'vertical', duration: 10 })).toThrow(/timing/);
    expect(() => parseOverlay({ ...valid, timeline: [[0, 0], [0, '2']] }, { format: 'vertical', duration: 10 })).toThrow(/timing/);
    expect(() => parseOverlay({ ...valid, timeline: [[0.5, 0]] }, { format: 'vertical', duration: 10 })).toThrow(/timing/);
  });
});

describe('media service', () => {
  const clip = { videoId: 'dQw4w9WgXcQ', start: 10, end: 40 };
  const make = (options = {}) => {
    let clock = 1_000_000;
    const fetcher = options.fetcher ?? createFakeFetcher();
    const media = createMedia({ fetcher, dir: mkdtempSync(join(tmpdir(), 'ch-m-')), now: () => clock, ...options });
    return { media, fetcher, tick: (ms) => (clock += ms) };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  it('estimates progress smoothly and never claims done', () => {
    expect(estimatePercent(0, 10000)).toBe(0);
    expect(estimatePercent(10000, 10000)).toBeGreaterThan(50);
    expect(estimatePercent(1e9, 10000)).toBe(95);
  });

  it('dedupes the same clip', async () => {
    const { media, fetcher } = make();
    media.preview(clip);
    media.preview(clip);
    await settle();
    expect(media.preview(clip).state).toBe('ready');
    expect(fetcher.calls.download).toBe(1);
  });

  it('expires idle footage after the ttl', async () => {
    const { media, fetcher, tick } = make({ sourceTtlMs: 1000 });
    media.preview(clip);
    await settle();
    tick(5000);
    media.sweep();
    expect(media.stats().sources).toBe(0);
    media.preview(clip);
    await settle();
    expect(fetcher.calls.download).toBe(2);
    media.close();
  });

  it('keeps pinned demo footage', async () => {
    const { media, tick } = make({ sourceTtlMs: 1000 });
    media.preview(clip, { pinned: true });
    await settle();
    tick(1e7);
    media.sweep();
    expect(media.stats().sources).toBe(1);
  });

  it('caps the number of cached clips', async () => {
    const { media } = make({ maxSources: 2 });
    for (let i = 0; i < 4; i += 1) {
      media.preview({ ...clip, start: i * 100, end: i * 100 + 30 });
      await settle();
    }
    expect(media.stats().sources).toBeLessThanOrEqual(3);
  });

  it('runs at most the configured number of jobs at once', async () => {
    let running = 0;
    let peak = 0;
    const fetcher = createFakeFetcher();
    fetcher.fetchSource = async ({ output }) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 15));
      running -= 1;
      return output;
    };
    const { media } = make({ fetcher, concurrency: 2 });
    for (let i = 0; i < 6; i += 1) media.preview({ ...clip, start: i * 100, end: i * 100 + 30 });
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(peak).toBe(2);
  });

  it('lets a viewer jump ahead of background warm-up work', async () => {
    const order = [];
    const fetcher = createFakeFetcher();
    fetcher.fetchSource = async ({ output, start }) => {
      order.push(start);
      await new Promise((resolve) => setTimeout(resolve, 10));
      return output;
    };
    const { media } = make({ fetcher, concurrency: 1 });
    media.warm([0, 100, 200].map((start) => ({ ...clip, start, end: start + 30 })));
    media.preview({ ...clip, start: 900, end: 930 });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(order).toEqual([0, 900]);
  });

  it('moves exports from footage to render to ready', async () => {
    const { media } = make({ fetcher: createFakeFetcher({ sourceDelay: 30 }) });
    const started = media.startExport({ userId: 1, clip, format: 'vertical', layout: 'fill', overlay: null, name: 'a.mp4' });
    expect(started.stage).toBe('footage');
    expect(started.percent).toBeLessThan(56);
    await new Promise((resolve) => setTimeout(resolve, 80));
    const entry = media.getExport(started.id, 1);
    expect(media.exportStatus(entry)).toMatchObject({ state: 'ready', percent: 100, name: 'a.mp4' });
    expect(media.getExport(started.id, 2)).toBeNull();
  });

  it('deletes finished exports after their ttl', async () => {
    const { media, tick } = make({ exportTtlMs: 1000 });
    const started = media.startExport({ userId: 1, clip, format: 'vertical', layout: 'fill', overlay: null, name: 'a.mp4' });
    await settle();
    tick(5000);
    media.sweep();
    expect(media.getExport(started.id, 1)).toBeNull();
  });
});
