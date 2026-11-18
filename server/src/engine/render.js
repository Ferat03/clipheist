export const FORMATS = {
  vertical: { width: 1080, height: 1920 },
  wide: { width: 1920, height: 1080 }
};

export const LAYOUTS = ['fill', 'fit'];

const BASE_FILTERS = {
  'vertical:fill': "[0:v]crop='min(iw,ih*9/16)':'min(ih,iw*16/9)',scale=1080:1920,setsar=1[base]",
  'vertical:fit':
    '[0:v]split=2[bgsrc][fgsrc];' +
    '[bgsrc]scale=270:480:force_original_aspect_ratio=increase,crop=270:480,boxblur=10:2,scale=1080:1920,eq=brightness=-0.1[bg];' +
    '[fgsrc]scale=1080:1920:force_original_aspect_ratio=decrease[fg];' +
    '[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1[base]',
  wide: '[0:v]scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1[base]'
};

export const baseFilter = (format, layout) => (format === 'wide' ? BASE_FILTERS.wide : BASE_FILTERS[`vertical:${layout === 'fit' ? 'fit' : 'fill'}`]);

export const buildConcatList = (timeline, duration) => {
  const lines = ['ffconcat version 1.0'];
  timeline.forEach(([index, start], position) => {
    const next = timeline[position + 1];
    const until = next ? next[1] : Math.max(duration, start + 0.05);
    lines.push(`file '${index}.png'`, `duration ${Math.max(until - start, 0.01).toFixed(3)}`);
  });
  if (timeline.length) lines.push(`file '${timeline[timeline.length - 1][0]}.png'`);
  return `${lines.join('\n')}\n`;
};

export const buildRenderArgs = ({ input, output, format = 'vertical', layout = 'fill', overlay = null, duration }) => {
  const filters = [baseFilter(format, layout)];
  const args = ['-y', '-loglevel', 'error', '-progress', 'pipe:1', '-nostats', '-i', input];
  if (overlay) {
    args.push('-f', 'concat', '-safe', '0', '-i', overlay.list);
    filters.push(`[1:v]format=rgba[cap];[base][cap]overlay=0:${Math.round(overlay.y)}:eof_action=pass:format=auto,format=yuv420p[v]`);
  } else {
    filters.push('[base]format=yuv420p[v]');
  }
  args.push(
    '-filter_complex',
    filters.join(';'),
    '-map',
    '[v]',
    '-map',
    '0:a?',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '21',
    '-maxrate',
    '10M',
    '-bufsize',
    '20M',
    '-c:a',
    'aac',
    '-b:a',
    '160k',
    '-movflags',
    '+faststart'
  );
  if (Number(duration) > 0) args.push('-t', Number(duration).toFixed(2));
  args.push(output);
  return args;
};

const OUT_TIME = /out_time_(?:us|ms)=(\d+)/g;

export const renderProgress = (text, duration) => {
  let micro = null;
  for (const match of String(text ?? '').matchAll(OUT_TIME)) micro = Number(match[1]);
  if (micro === null || !(duration > 0)) return null;
  return Math.min(Math.max(micro / 1e6 / duration, 0), 1);
};

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_IMAGES = 600;
const MAX_IMAGE_BYTES = 400 * 1024;
const MAX_SEGMENTS = 3000;

export const pngSize = (buffer) => {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
};

export class OverlayError extends Error {}

export const parseOverlay = (raw, { format, duration }) => {
  if (raw === null || raw === undefined) return null;
  const target = FORMATS[format];
  if (!target || typeof raw !== 'object') throw new OverlayError('Captions are malformed.');
  const { images, timeline, y } = raw;
  if (!Array.isArray(images) || !images.length || images.length > MAX_IMAGES) throw new OverlayError('Captions are malformed.');
  if (!Array.isArray(timeline) || !timeline.length || timeline.length > MAX_SEGMENTS) throw new OverlayError('Captions are malformed.');

  let height = null;
  const buffers = images.map((image) => {
    if (typeof image !== 'string' || image.length > MAX_IMAGE_BYTES * 1.4) throw new OverlayError('A caption frame is too large.');
    const buffer = Buffer.from(image, 'base64');
    const size = pngSize(buffer);
    if (!size || size.width !== target.width || size.height < 1 || size.height > target.height) throw new OverlayError('A caption frame is not a valid image.');
    if (height !== null && size.height !== height) throw new OverlayError('Caption frames must match in size.');
    height = size.height;
    return buffer;
  });

  const top = Number(y);
  if (!Number.isInteger(top) || top < 0 || top + height > target.height) throw new OverlayError('Caption position is out of frame.');

  const limit = Number(duration) + 1;
  let previous = 0;
  const segments = timeline.map((entry, position) => {
    if (!Array.isArray(entry) || entry.length !== 2) throw new OverlayError('Caption timing is malformed.');
    const [index, start] = entry;
    if (!Number.isInteger(index) || index < 0 || index >= buffers.length) throw new OverlayError('Caption timing is malformed.');
    if (typeof start !== 'number' || !Number.isFinite(start) || start < 0 || start > limit) throw new OverlayError('Caption timing is malformed.');
    if (position === 0 ? start > 0.001 : start < previous) throw new OverlayError('Caption timing is malformed.');
    previous = start;
    return [index, Math.round(start * 1000) / 1000];
  });
  return { y: top, height, images: buffers, timeline: segments };
};
