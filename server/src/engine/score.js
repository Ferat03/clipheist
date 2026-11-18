import { fitToSpeech, wordsInRange } from './speech.js';

export const BIN_SECONDS = 2;
export const MIN_CLIP_SECONDS = 12;
export const MAX_CLIP_SECONDS = 60;
const PRE_ROLL = 8;
const POST_ROLL = 6;
const MAX_PRE = 26;
const MAX_POST = 22;
const MIN_GAP_SECONDS = 45;
const MIN_PEAK_SCORE = 0.32;

const WEIGHTS = { replay: 0.45, chat: 0.4, captions: 0.15 };

const HYPE_TERMS = [
  ['clip that', 3],
  ['clip it', 3],
  ['no way', 2.5],
  ['oh my god', 2.5],
  ["let's go", 2.5],
  ['lets go', 2.5],
  ['wasted', 2.5],
  ['five star', 2],
  ['5 star', 2],
  ['heist', 2],
  ['police chase', 2],
  ['explosion', 2],
  ['insane', 2],
  ['holy', 1.5],
  ['what the', 1.5],
  ['omg', 1.5],
  ['nooo', 1.5],
  ['crash', 1.2],
  ['escape', 1.2],
  ['bro', 0.6],
  ['[laughter]', 2],
  ['[applause]', 2],
  ['[cheering]', 2],
  ['[screaming]', 2]
];
const CHAT_HYPE = /(\bw\b|kekw|omegalul|lul|pog|clip|no way|lmao|lmfao|holy|insane|!{2,}|\?{2,})/i;

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

export const hypeScore = (text) => {
  const lower = String(text ?? '').toLowerCase();
  if (!lower) return 0;
  let score = 0;
  for (const [term, weight] of HYPE_TERMS) if (lower.includes(term)) score += weight;
  const exclamations = (lower.match(/!/g) ?? []).length;
  return score + Math.min(exclamations, 3) * 0.5;
};

export const smooth = (series, radius) => {
  if (!Array.isArray(series) || !series.length || radius <= 0) return Array.isArray(series) ? [...series] : [];
  const prefix = new Float64Array(series.length + 1);
  for (let i = 0; i < series.length; i += 1) prefix[i + 1] = prefix[i] + series[i];
  return series.map((_, i) => {
    const from = Math.max(0, i - radius);
    const to = Math.min(series.length - 1, i + radius);
    return (prefix[to + 1] - prefix[from]) / (to - from + 1);
  });
};

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

export const robustNormalize = (series) => {
  if (!Array.isArray(series) || !series.length) return [];
  const med = median(series);
  const mad = median(series.map((value) => Math.abs(value - med))) || 0;
  const max = Math.max(...series);
  if (max <= med) return series.map(() => 0);
  const scale = mad > 0 ? mad * 1.4826 : (max - med) / 3;
  return series.map((value) => {
    const z = (value - med) / scale;
    return z <= 0 ? 0 : 1 - Math.exp(-z / 3);
  });
};

const maxNormalize = (series) => {
  const max = series.length ? Math.max(...series) : 0;
  return max > 0 ? series.map((value) => value / max) : series.map(() => 0);
};

export const binCount = (duration) => Math.max(1, Math.ceil(Math.max(Number(duration) || 0, 0) / BIN_SECONDS));

export const replaySeries = (heatmap, duration) => {
  const bins = new Array(binCount(duration)).fill(0);
  if (!heatmap.length) return null;
  let cursor = 0;
  for (let i = 0; i < bins.length; i += 1) {
    const t = i * BIN_SECONDS + BIN_SECONDS / 2;
    while (cursor < heatmap.length - 1 && heatmap[cursor].end <= t) cursor += 1;
    const point = heatmap[cursor];
    bins[i] = t >= point.start && t < point.end + BIN_SECONDS ? point.value : 0;
  }
  return bins;
};

export const chatSeries = (messages, duration) => {
  if (!messages.length) return null;
  const bins = new Array(binCount(duration)).fill(0);
  for (const message of messages) {
    const index = Math.floor(message.t / BIN_SECONDS);
    if (index < 0 || index >= bins.length) continue;
    bins[index] += 1 + (message.isPaid ? 2 : 0) + (CHAT_HYPE.test(message.text) ? 0.75 : 0);
  }
  return robustNormalize(smooth(bins, 3));
};

export const captionSeries = (cues, duration) => {
  if (!cues.length) return null;
  const bins = new Array(binCount(duration)).fill(0);
  for (const cue of cues) {
    const score = hypeScore(cue.text);
    if (!score) continue;
    const index = Math.floor(cue.t / BIN_SECONDS);
    if (index >= 0 && index < bins.length) bins[index] += score;
  }
  const smoothed = smooth(bins, 2);
  return smoothed.some((value) => value > 0) ? maxNormalize(smoothed) : null;
};

export const combineSeries = (sources, coverage = {}) => {
  const present = Object.entries(sources).filter(([, series]) => Array.isArray(series));
  if (!present.length) return null;
  const length = present[0][1].length;
  const combined = new Array(length).fill(0);
  for (let i = 0; i < length; i += 1) {
    let weightSum = 0;
    let total = 0;
    for (const [name, series] of present) {
      if (coverage[name] !== undefined && i > coverage[name]) continue;
      weightSum += WEIGHTS[name];
      total += (series[i] ?? 0) * WEIGHTS[name];
    }
    combined[i] = weightSum ? total / weightSum : 0;
  }
  return maxNormalize(combined);
};

export const pickPeaks = (series, { maxPeaks, minGapBins = MIN_GAP_SECONDS / BIN_SECONDS, minScore = MIN_PEAK_SCORE } = {}) => {
  if (!Array.isArray(series) || !maxPeaks) return [];
  const order = series
    .map((value, index) => ({ value, index }))
    .filter((point) => point.value >= minScore)
    .sort((a, b) => b.value - a.value || a.index - b.index);
  const peaks = [];
  for (const point of order) {
    if (peaks.length >= maxPeaks) break;
    if (peaks.every((peak) => Math.abs(peak.index - point.index) >= minGapBins)) peaks.push(point);
  }
  return peaks;
};

export const clipBounds = (series, peakIndex, duration) => {
  const peakValue = series[peakIndex];
  const floor = peakValue * 0.55;
  let left = peakIndex;
  while (left > 0 && series[left - 1] >= floor && (peakIndex - left + 1) * BIN_SECONDS < MAX_PRE) left -= 1;
  let right = peakIndex;
  while (right < series.length - 1 && series[right + 1] >= floor && (right + 1 - peakIndex) * BIN_SECONDS < MAX_POST) right += 1;

  const peakTime = peakIndex * BIN_SECONDS;
  let start = Math.min(left * BIN_SECONDS, peakTime - PRE_ROLL);
  let end = Math.max((right + 1) * BIN_SECONDS, peakTime + POST_ROLL);
  if (end - start < MIN_CLIP_SECONDS) {
    const missing = MIN_CLIP_SECONDS - (end - start);
    start -= missing * 0.6;
    end += missing * 0.4;
  }
  if (end - start > MAX_CLIP_SECONDS) {
    start = Math.max(start, peakTime - MAX_CLIP_SECONDS * 0.6);
    end = start + MAX_CLIP_SECONDS;
  }
  const total = Math.max(Number(duration) || 0, 0);
  if (start < 0) {
    end -= start;
    start = 0;
  }
  if (end > total) {
    start = Math.max(0, start - (end - total));
    end = total;
  }
  return { start: Math.round(start), end: Math.round(end) };
};

export const snapToCue = (start, cues) => {
  const candidates = cues.filter((cue) => cue.t <= start && start - cue.t <= 3);
  return candidates.length ? Math.floor(candidates[candidates.length - 1].t) : start;
};

const formatClock = (seconds) => {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (value) => String(value).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
};
export { formatClock };

const cleanTitle = (text) => {
  const trimmed = String(text ?? '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/>>+|&gt;&gt;/g, ' ')
    .replace(/^[\s\-–—:,.]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!trimmed) return '';
  const short = trimmed.length > 64 ? `${trimmed.slice(0, 61).replace(/\s+\S*$/, '')}…` : trimmed;
  return short.charAt(0).toUpperCase() + short.slice(1);
};

export const titleFor = ({ start, end, cues, chapters }) => {
  const inside = cues.filter((cue) => cue.t >= start && cue.t <= end);
  const best = inside.reduce(
    (top, cue) => (hypeScore(cue.text) > top.score ? { cue, score: hypeScore(cue.text) } : top),
    { cue: null, score: 0 }
  );
  const fromCaption = cleanTitle(best.cue?.text);
  if (fromCaption && fromCaption.length >= 4) return fromCaption;
  const chapter = (chapters ?? []).find((item) => start >= item.start_time && start < item.end_time);
  if (chapter?.title) return cleanTitle(chapter.title);
  return `Highlight at ${formatClock(start)}`;
};

const reasonsFor = (sources, from, to) => {
  const reasons = [];
  const peakOf = (series) => (series ? Math.max(...series.slice(from, to + 1)) : 0);
  if (peakOf(sources.replay) >= 0.6) reasons.push('Most replayed');
  if (peakOf(sources.chat) >= 0.55) reasons.push('Chat exploded');
  if (peakOf(sources.captions) >= 0.5) reasons.push('Hype moment');
  return reasons.length ? reasons : ['Engagement spike'];
};

export const clipsWanted = (duration, cap) => {
  const minutes = Math.max(Number(duration) || 0, 0) / 60;
  const wanted = Math.round(Math.sqrt(Math.max(minutes, 1)) * 2.2);
  return clamp(wanted, minutes < 3 ? 1 : 3, cap);
};

const TIMELINE_POINTS = 240;

export const downsample = (series, points = TIMELINE_POINTS) => {
  if (!Array.isArray(series) || !series.length) return [];
  const size = Math.max(1, Math.ceil(series.length / points));
  const out = [];
  for (let i = 0; i < series.length; i += size) {
    let peak = 0;
    for (let j = i; j < Math.min(i + size, series.length); j += 1) peak = Math.max(peak, series[j]);
    out.push(Math.round(peak * 100) / 100);
  }
  return out;
};

export const findClips = ({ duration, heatmap = [], chat = [], cues = [], words = [], chapters = [], maxClips = 12 }) => {
  const total = Math.max(Number(duration) || 0, 0);
  if (total < MIN_CLIP_SECONDS) return { clips: [], signals: [], timeline: [] };
  const sources = {
    replay: replaySeries(heatmap, total),
    chat: chatSeries(chat, total),
    captions: captionSeries(cues, total)
  };
  const lastChat = chat.reduce((latest, message) => Math.max(latest, message.t), 0);
  const chatCoverage = lastChat && lastChat < total - 60 ? Math.ceil(lastChat / BIN_SECONDS) : undefined;
  const combined = combineSeries(sources, { chat: chatCoverage });
  const signals = Object.keys(sources).filter((name) => Array.isArray(sources[name]));
  if (!combined) return { clips: [], signals, timeline: [] };

  const peaks = pickPeaks(combined, { maxPeaks: clipsWanted(total, maxClips) });
  const clips = peaks
    .map((peak) => {
      const bounds = clipBounds(combined, peak.index, total);
      const peakTime = peak.index * BIN_SECONDS;
      const fitted = words.length
        ? fitToSpeech({ ...bounds, peak: peakTime }, words, total, MIN_CLIP_SECONDS)
        : { start: snapToCue(bounds.start, cues), end: bounds.end };
      const start = fitted.start;
      const end = Math.min(Math.max(fitted.end, start + MIN_CLIP_SECONDS), total);
      const from = Math.floor(start / BIN_SECONDS);
      const to = Math.min(combined.length - 1, Math.ceil(end / BIN_SECONDS));
      return {
        start,
        end,
        peak: peakTime,
        score: Math.round(peak.value * 100),
        title: titleFor({ start, end, cues, chapters }),
        reasons: reasonsFor(sources, from, to),
        words: wordsInRange(words, start, end)
      };
    })
    .filter((clip) => clip.end - clip.start >= Math.min(MIN_CLIP_SECONDS, total))
    .sort((a, b) => b.score - a.score || a.start - b.start)
    .map((clip, index) => ({ ...clip, rank: index + 1 }));

  return { clips, signals, timeline: downsample(combined) };
};
