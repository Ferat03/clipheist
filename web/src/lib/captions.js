export const OUTPUT = {
  vertical: { width: 1080, height: 1920 },
  wide: { width: 1920, height: 1080 }
};

export const CAPTION_STYLES = [
  {
    id: 'hype',
    name: 'Hype',
    hint: 'Bold, yellow on the word',
    font: 'Montserrat',
    weight: 900,
    upper: true,
    size: 0.084,
    maxWords: 3,
    fill: '#ffffff',
    stroke: '#000000',
    strokeWidth: 0.2,
    active: '#ffe500',
    pop: 1.08,
    shadow: 'rgba(0,0,0,0.55)'
  },
  {
    id: 'karaoke',
    name: 'Karaoke',
    hint: 'Word lights up in a box',
    font: 'Montserrat',
    weight: 800,
    upper: true,
    size: 0.074,
    maxWords: 3,
    fill: '#ffffff',
    stroke: '#000000',
    strokeWidth: 0.14,
    activeBox: '#ff2d8a',
    shadow: 'rgba(0,0,0,0.45)'
  },
  {
    id: 'punch',
    name: 'Punch',
    hint: 'One huge word at a time',
    font: 'Anton',
    weight: 400,
    upper: true,
    size: 0.15,
    maxWords: 1,
    fill: '#ffffff',
    stroke: '#000000',
    strokeWidth: 0.16,
    cycle: ['#ffffff', '#ffe500', '#4dff88'],
    pop: 1.1,
    shadow: 'rgba(0,0,0,0.6)'
  },
  {
    id: 'clean',
    name: 'Clean',
    hint: 'Calm subtitles',
    font: 'Montserrat',
    weight: 700,
    upper: false,
    size: 0.056,
    maxWords: 7,
    maxChars: 34,
    fill: '#ffffff',
    upcoming: 'rgba(255,255,255,0.55)',
    box: 'rgba(0,0,0,0.6)'
  },
  {
    id: 'neon',
    name: 'Neon',
    hint: 'Pink glow',
    font: 'Montserrat',
    weight: 900,
    upper: true,
    size: 0.08,
    maxWords: 2,
    fill: '#ffffff',
    glow: '#ff2d8a',
    active: '#ff8cc6',
    stroke: '#2a0016',
    strokeWidth: 0.08
  }
];

export const POSITIONS = [
  { id: 'top', name: 'Top', vertical: 0.2, wide: 0.16 },
  { id: 'middle', name: 'Middle', vertical: 0.5, wide: 0.5 },
  { id: 'bottom', name: 'Bottom', vertical: 0.7, wide: 0.84 }
];

export const styleById = (id) => CAPTION_STYLES.find((style) => style.id === id) ?? CAPTION_STYLES[0];
export const positionById = (id) => POSITIONS.find((position) => position.id === id) ?? POSITIONS[2];

const SENTENCE_END = /[.!?…]["')\]]*$/;
const HOLD = 0.6;

export const toWords = (raw) =>
  (Array.isArray(raw) ? raw : [])
    .map((entry) => (Array.isArray(entry) ? { t: Number(entry[0]), d: Number(entry[1]), w: String(entry[2] ?? '') } : null))
    .filter((word) => word && Number.isFinite(word.t) && Number.isFinite(word.d) && word.w.trim());

export const paginate = (words, { maxWords = 3, maxChars = Infinity } = {}) => {
  const pages = [];
  let current = [];
  const flush = () => {
    if (current.length) pages.push({ words: current });
    current = [];
  };
  for (const word of words) {
    const previous = current[current.length - 1];
    const chars = current.reduce((sum, item) => sum + item.w.length + 1, 0) + word.w.length;
    const gap = previous ? word.t - (previous.t + previous.d) : 0;
    if (previous && (current.length >= maxWords || chars > maxChars || gap > 0.7 || SENTENCE_END.test(previous.w))) flush();
    current.push(word);
  }
  flush();
  return pages.map((page, index) => {
    const first = page.words[0];
    const last = page.words[page.words.length - 1];
    const next = pages[index + 1];
    const end = last.t + Math.max(last.d, 0.2) + HOLD;
    return { ...page, start: first.t, end: next ? Math.min(end, next.words[0].t) : end };
  });
};

export const captionAt = (pages, time) => {
  let low = 0;
  let high = pages.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const page = pages[mid];
    if (time < page.start) high = mid - 1;
    else if (time >= page.end) low = mid + 1;
    else {
      let active = 0;
      for (let i = 0; i < page.words.length; i += 1) if (page.words[i].t <= time) active = i;
      return { index: mid, page, active };
    }
  }
  return null;
};

export const unitFor = ({ width, height }) => Math.min(width, Math.round((height * 9) / 16));

export const bandFor = (format, positionId) => {
  const size = OUTPUT[format] ?? OUTPUT.vertical;
  const height = Math.round(unitFor(size) * 0.46);
  const center = positionById(positionId)[format === 'wide' ? 'wide' : 'vertical'];
  const y = Math.round(Math.min(Math.max(size.height * center - height / 2, 0), size.height - height));
  return { width: size.width, height, y };
};

const fontFor = (style, size) => `${style.weight} ${Math.round(size)}px "${style.font}", "Arial Black", Impact, sans-serif`;

export const layoutLines = (ctx, texts, maxWidth, spaceWidth) => {
  const lines = [];
  let line = [];
  let width = 0;
  texts.forEach((text, index) => {
    const wordWidth = ctx.measureText(text).width;
    const next = line.length ? width + spaceWidth + wordWidth : wordWidth;
    if (line.length && next > maxWidth) {
      lines.push({ items: line, width });
      line = [];
      width = 0;
    }
    width = line.length ? width + spaceWidth + wordWidth : wordWidth;
    line.push({ index, text, width: wordWidth });
  });
  if (line.length) lines.push({ items: line, width });
  return lines;
};

const roundRect = (ctx, x, y, w, h, r) => {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
};

export const drawCaption = (ctx, band, caption, style, unit) => {
  if (!ctx || !caption) return;
  const { page, active, index: pageIndex } = caption;
  let fontSize = style.size * unit;
  const maxWidth = band.width * (band.width > band.height * 3 ? 0.7 : 0.86);
  const texts = page.words.map((word) => (style.upper ? word.w.toUpperCase() : word.w));

  const spaceOf = () => ctx.measureText(' ').width * (style.pop ? 1.5 : 1);
  ctx.font = fontFor(style, fontSize);
  let lines = layoutLines(ctx, texts, maxWidth, spaceOf());
  const maxLines = style.maxWords === 1 ? 1 : 2;
  while ((lines.length > maxLines || lines.some((line) => line.width > maxWidth)) && fontSize > unit * 0.03) {
    fontSize *= 0.9;
    ctx.font = fontFor(style, fontSize);
    lines = layoutLines(ctx, texts, maxWidth, spaceOf());
  }

  const space = spaceOf();
  const lineHeight = fontSize * 1.18;
  const blockTop = band.height / 2 - (lines.length * lineHeight) / 2;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  if (style.box) {
    const widest = Math.max(...lines.map((line) => line.width));
    const padX = fontSize * 0.45;
    const padY = fontSize * 0.28;
    ctx.fillStyle = style.box;
    roundRect(ctx, (band.width - widest) / 2 - padX, blockTop - padY, widest + padX * 2, lines.length * lineHeight + padY * 2, fontSize * 0.3);
    ctx.fill();
  }

  lines.forEach((line, lineIndex) => {
    const cy = blockTop + lineHeight * lineIndex + lineHeight / 2;
    let x = (band.width - line.width) / 2;
    line.items.forEach((item) => {
      const isActive = item.index === active;
      const isUpcoming = item.index > active;
      ctx.save();
      const scale = isActive && style.pop ? style.pop : 1;
      const cx = x + item.width / 2;
      ctx.translate(cx, cy);
      ctx.scale(scale, scale);
      ctx.translate(-cx, -cy);

      if (isActive && style.activeBox) {
        const padX = fontSize * 0.18;
        const padY = fontSize * 0.1;
        ctx.fillStyle = style.activeBox;
        roundRect(ctx, x - padX, cy - lineHeight / 2 + padY, item.width + padX * 2, lineHeight - padY * 2, fontSize * 0.18);
        ctx.fill();
      }

      let fill = style.fill;
      if (style.cycle) fill = style.cycle[pageIndex % style.cycle.length];
      else if (isActive && style.active) fill = style.active;
      else if (isUpcoming && style.upcoming) fill = style.upcoming;

      if (style.shadow) {
        ctx.shadowColor = style.shadow;
        ctx.shadowBlur = fontSize * 0.18;
        ctx.shadowOffsetY = fontSize * 0.06;
      }
      if (style.glow) {
        ctx.shadowColor = style.glow;
        ctx.shadowBlur = fontSize * 0.45;
        ctx.shadowOffsetY = 0;
      }
      if (style.stroke && style.strokeWidth && !(isActive && style.activeBox)) {
        ctx.lineWidth = fontSize * style.strokeWidth;
        ctx.strokeStyle = style.stroke;
        ctx.strokeText(item.text, x, cy);
        ctx.shadowColor = 'transparent';
      }
      ctx.fillStyle = fill;
      ctx.fillText(item.text, x, cy);
      ctx.restore();
      x += item.width + space;
    });
  });
};

export const loadCaptionFonts = async (style) => {
  if (typeof document === 'undefined' || !document.fonts?.load) return;
  try {
    await document.fonts.load(`${style.weight} 64px "${style.font}"`);
  } catch {
    // The system fallback font is still readable if the web font can't load.
  }
};

export const captionFrames = (pages, style) => {
  const frames = [];
  pages.forEach((page, index) => {
    const highlights = !!(style.active || style.activeBox || style.upcoming || style.pop);
    if (!highlights) {
      frames.push({ key: `${index}`, start: page.start, caption: { index, page, active: page.words.length - 1 } });
      return;
    }
    page.words.forEach((word, active) => {
      frames.push({ key: `${index}:${active}`, start: active === 0 ? page.start : word.t, caption: { index, page, active } });
    });
  });
  return frames;
};

const nextFrame = () => new Promise((resolve) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => resolve()) : setTimeout(resolve, 0)));

export const buildCaptionOverlay = async ({ words, styleId, positionId, format, duration = Infinity, onProgress }) => {
  const at = (time) => Math.min(Math.round(time * 1000) / 1000, duration);
  const style = styleById(styleId);
  const band = bandFor(format, positionId);
  const unit = unitFor(OUTPUT[format] ?? OUTPUT.vertical);
  const pages = paginate(toWords(words), style);
  if (!pages.length) return null;
  await loadCaptionFonts(style);

  const canvas = document.createElement('canvas');
  canvas.width = band.width;
  canvas.height = band.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const encode = () => canvas.toDataURL('image/png').slice('data:image/png;base64,'.length);

  ctx.clearRect(0, 0, band.width, band.height);
  const images = [encode()];
  const timeline = [[0, 0]];
  const frames = captionFrames(pages, style);

  for (let i = 0; i < frames.length; i += 1) {
    const frame = frames[i];
    const previous = frames[i - 1];
    const page = frame.caption.page;
    if (previous && previous.caption.page !== page && previous.caption.page.end < frame.start - 0.01) {
      timeline.push([0, Math.max(at(previous.caption.page.end), timeline[timeline.length - 1][1])]);
    }
    ctx.clearRect(0, 0, band.width, band.height);
    drawCaption(ctx, band, frame.caption, style, unit);
    images.push(encode());
    const start = Math.max(at(frame.start), timeline[timeline.length - 1][1]);
    timeline.push([images.length - 1, start]);
    if (i % 6 === 5) {
      onProgress?.(Math.round(((i + 1) / frames.length) * 100));
      await nextFrame();
    }
  }
  const last = frames[frames.length - 1].caption.page;
  timeline.push([0, Math.max(at(last.end), timeline[timeline.length - 1][1])]);
  onProgress?.(100);
  return { y: band.y, images, timeline };
};
