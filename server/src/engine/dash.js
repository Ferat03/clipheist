export class DashError extends Error {}

export const readBoxes = (buffer, from = 0, to = buffer.length) => {
  const boxes = [];
  let offset = from;
  while (offset + 8 <= to) {
    let size = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > to) break;
      size = Number(buffer.readBigUInt64BE(offset + 8));
      header = 16;
    } else if (size === 0) {
      size = to - offset;
    }
    if (size < header) throw new DashError(`Broken ${type} box`);
    boxes.push({ type, start: offset, size, header, end: offset + size });
    offset += size;
  }
  return boxes;
};

export const parseSidx = (buffer, box) => {
  let at = box.start + box.header;
  if (box.end > buffer.length) throw new DashError('Incomplete sidx');
  const version = buffer.readUInt8(at);
  at += 4 + 4;
  const timescale = buffer.readUInt32BE(at);
  at += 4;
  let earliest;
  let firstOffset;
  if (version === 0) {
    earliest = buffer.readUInt32BE(at);
    firstOffset = buffer.readUInt32BE(at + 4);
    at += 8;
  } else {
    earliest = Number(buffer.readBigUInt64BE(at));
    firstOffset = Number(buffer.readBigUInt64BE(at + 8));
    at += 16;
  }
  at += 2;
  const count = buffer.readUInt16BE(at);
  at += 2;
  if (!timescale) throw new DashError('Bad timescale');
  const references = [];
  for (let i = 0; i < count; i += 1) {
    const typeAndSize = buffer.readUInt32BE(at);
    if (typeAndSize >>> 31) throw new DashError('Nested sidx is not supported');
    references.push({ size: typeAndSize & 0x7fffffff, duration: buffer.readUInt32BE(at + 4) });
    at += 12;
  }
  return { timescale, earliest, firstOffset, references, anchor: box.end };
};

export const planSection = (sidx, start, end) => {
  let offset = sidx.anchor + sidx.firstOffset;
  let time = sidx.earliest / sidx.timescale;
  let from = null;
  let to = null;
  let firstTime = null;
  for (const reference of sidx.references) {
    const length = reference.duration / sidx.timescale;
    const segmentEnd = time + length;
    if (segmentEnd > start && time < end + 0.5) {
      if (from === null) {
        from = offset;
        firstTime = time;
      }
      to = offset + reference.size - 1;
    }
    if (time >= end + 0.5) break;
    offset += reference.size;
    time = segmentEnd;
  }
  if (from === null) throw new DashError('Range is outside the stream');
  return { from, to, time: firstTime };
};

const CHUNK = 4 * 1024 * 1024;

export const fetchRange = async (url, from, to, { fetchImpl = fetch, timeoutMs = 30000 } = {}) => {
  const parts = [];
  for (let start = from; start <= to; start += CHUNK) parts.push([start, Math.min(start + CHUNK - 1, to)]);
  const buffers = await Promise.all(
    parts.map(async ([start, stop]) => {
      const response = await fetchImpl(url, { headers: { Range: `bytes=${start}-${stop}` }, signal: AbortSignal.timeout(timeoutMs) });
      if (response.status !== 206 && !(response.status === 200 && start === 0)) throw new DashError(`HTTP ${response.status}`);
      const buffer = Buffer.from(await response.arrayBuffer());
      return response.status === 200 ? buffer.subarray(0, stop - start + 1) : buffer;
    })
  );
  const joined = Buffer.concat(buffers);
  if (joined.length !== to - from + 1) throw new DashError('Short read');
  return joined;
};

const HEAD_BYTES = 256 * 1024;

export const fetchDashSection = async (url, start, end, options = {}) => {
  let head = await fetchRange(url, 0, HEAD_BYTES - 1, options).catch((error) => {
    if (error instanceof DashError && error.message === 'Short read') return null;
    throw error;
  });
  if (!head) throw new DashError('Stream too small');
  const boxes = readBoxes(head);
  const sidxBox = boxes.find((box) => box.type === 'sidx');
  const moov = boxes.find((box) => box.type === 'moov');
  if (!sidxBox || !moov || moov.end > sidxBox.start) throw new DashError('Not a DASH stream');
  if (sidxBox.end > head.length) head = Buffer.concat([head, await fetchRange(url, head.length, sidxBox.end - 1, options)]);
  const sidx = parseSidx(head, sidxBox);
  const plan = planSection(sidx, start, end);
  const body = await fetchRange(url, plan.from, plan.to, options);
  return { data: Buffer.concat([head.subarray(0, sidxBox.start), body]), time: plan.time };
};
