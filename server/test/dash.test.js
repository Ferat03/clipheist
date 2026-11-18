import { describe, expect, it, vi } from 'vitest';

import { DashError, fetchDashSection, fetchRange, parseSidx, planSection, readBoxes } from '../src/engine/dash.js';

const box = (type, payload = Buffer.alloc(0)) => {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + payload.length);
  header.write(type, 4, 'latin1');
  return Buffer.concat([header, payload]);
};

const sidxBox = ({ timescale = 1000, earliest = 0, firstOffset = 0, refs, version = 0 }) => {
  const head = Buffer.alloc(version === 0 ? 20 : 28);
  head.writeUInt8(version, 0);
  head.writeUInt32BE(1, 4);
  head.writeUInt32BE(timescale, 8);
  if (version === 0) {
    head.writeUInt32BE(earliest, 12);
    head.writeUInt32BE(firstOffset, 16);
  } else {
    head.writeBigUInt64BE(BigInt(earliest), 12);
    head.writeBigUInt64BE(BigInt(firstOffset), 20);
  }
  const count = Buffer.alloc(4);
  count.writeUInt16BE(refs.length, 2);
  const body = Buffer.concat(
    refs.map(([size, duration]) => {
      const ref = Buffer.alloc(12);
      ref.writeUInt32BE(size, 0);
      ref.writeUInt32BE(duration, 4);
      return ref;
    })
  );
  return box('sidx', Buffer.concat([head, count, body]));
};

const stream = (refs, options = {}) => {
  const init = Buffer.concat([box('ftyp', Buffer.from('dash')), box('moov', Buffer.alloc(40))]);
  const index = sidxBox({ refs, ...options });
  const fragments = refs.map(([size], i) => Buffer.alloc(size, i + 1));
  return { init, index, file: Buffer.concat([init, index, ...fragments]) };
};

const servingFetch = (file, calls = []) =>
  vi.fn(async (_url, { headers }) => {
    const [, from, to] = /bytes=(\d+)-(\d+)/.exec(headers.Range).map(Number);
    calls.push([from, to]);
    if (from >= file.length) return new Response(null, { status: 416 });
    return new Response(file.subarray(from, Math.min(to, file.length - 1) + 1), { status: 206 });
  });

describe('readBoxes', () => {
  it('walks top-level boxes', () => {
    const { file, init } = stream([[10, 1000]]);
    const types = readBoxes(file).map((item) => item.type);
    expect(types.slice(0, 3)).toEqual(['ftyp', 'moov', 'sidx']);
    expect(readBoxes(file)[2].start).toBe(init.length);
  });

  it('handles 64-bit sizes', () => {
    const big = Buffer.alloc(24);
    big.writeUInt32BE(1, 0);
    big.write('mdat', 4, 'latin1');
    big.writeBigUInt64BE(24n, 8);
    expect(readBoxes(big)[0]).toMatchObject({ type: 'mdat', size: 24, header: 16 });
  });

  it('rejects broken sizes', () => {
    const bad = Buffer.alloc(8);
    bad.writeUInt32BE(4, 0);
    bad.write('moov', 4, 'latin1');
    expect(() => readBoxes(bad)).toThrow(DashError);
  });
});

describe('parseSidx', () => {
  it('reads version 0 and 1 indexes', () => {
    for (const version of [0, 1]) {
      const { file } = stream([[100, 5000], [200, 5000]], { version, earliest: 1000 });
      const sidx = parseSidx(file, readBoxes(file).find((item) => item.type === 'sidx'));
      expect(sidx).toMatchObject({ timescale: 1000, earliest: 1000, references: [{ size: 100, duration: 5000 }, { size: 200, duration: 5000 }] });
    }
  });

  it('refuses nested indexes', () => {
    const { file } = stream([[0x80000010, 5000]]);
    expect(() => parseSidx(file, readBoxes(file).find((item) => item.type === 'sidx'))).toThrow(/Nested/);
  });
});

describe('planSection', () => {
  const sidx = { timescale: 1000, earliest: 0, firstOffset: 0, anchor: 500, references: [[100, 5000], [200, 5000], [300, 5000], [400, 5000]].map(([size, duration]) => ({ size, duration })) };

  it('covers the requested time with whole fragments', () => {
    expect(planSection(sidx, 6, 12)).toEqual({ from: 600, to: 1099, time: 5 });
  });

  it('starts at the first fragment', () => {
    expect(planSection(sidx, 0, 3)).toEqual({ from: 500, to: 599, time: 0 });
  });

  it('honours the earliest presentation time', () => {
    expect(planSection({ ...sidx, earliest: 2000 }, 6, 7).time).toBe(2);
  });

  it('throws outside the stream', () => {
    expect(() => planSection(sidx, 100, 110)).toThrow(DashError);
  });
});

describe('fetchRange', () => {
  it('splits big ranges and stitches them', async () => {
    const file = Buffer.alloc(9 * 1024 * 1024, 7);
    const calls = [];
    const data = await fetchRange('u', 10, file.length - 1, { fetchImpl: servingFetch(file, calls) });
    expect(data.length).toBe(file.length - 10);
    expect(calls.length).toBe(3);
  });

  it('fails on HTTP errors and short reads', async () => {
    await expect(fetchRange('u', 0, 9, { fetchImpl: async () => new Response('x', { status: 403 }) })).rejects.toThrow(/403/);
    await expect(fetchRange('u', 0, 99, { fetchImpl: servingFetch(Buffer.alloc(10)) })).rejects.toThrow(/Short read/);
  });
});

describe('fetchDashSection', () => {
  it('returns the init segment plus only the needed fragments', async () => {
    const refs = Array.from({ length: 40 }, () => [8000, 5000]);
    const { file, init } = stream(refs);
    const padded = Buffer.concat([file, Buffer.alloc(300 * 1024)]);
    const result = await fetchDashSection('u', 61, 70, { fetchImpl: servingFetch(padded) });
    expect(result.time).toBe(60);
    expect(result.data.subarray(0, init.length).equals(init)).toBe(true);
    expect(result.data.length).toBe(init.length + 8000 * 3);
    expect(result.data[init.length]).toBe(13);
  });

  it('rejects files that are not DASH', async () => {
    const plain = Buffer.concat([box('ftyp'), box('moov', Buffer.alloc(10)), box('mdat', Buffer.alloc(300 * 1024))]);
    await expect(fetchDashSection('u', 0, 5, { fetchImpl: servingFetch(plain) })).rejects.toThrow(/Not a DASH/);
  });

  it('rejects tiny files', async () => {
    await expect(fetchDashSection('u', 0, 5, { fetchImpl: servingFetch(Buffer.alloc(100)) })).rejects.toThrow(DashError);
  });
});
