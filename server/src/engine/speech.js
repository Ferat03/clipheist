export const PAUSE_SECONDS = 0.6;
const SENTENCE_END = /[.!?…]["')\]]*$/;
const TAIL = 0.4;
const LEAD = 0.3;
const MAX_LATER_END = 16;
const MAX_EARLIER_START = 7;
const MAX_LENGTH = 75;

const round = (value) => Math.round(value * 100) / 100;
const endOf = (word) => word.t + word.d;

const cutAfter = (words, index) => {
  const next = words[index + 1];
  const natural = endOf(words[index]) + TAIL;
  return next ? Math.max(Math.min(natural, next.t - 0.06), endOf(words[index])) : natural;
};

const cutBefore = (words, index) => {
  const previous = words[index - 1];
  const natural = words[index].t - LEAD;
  return previous ? Math.min(Math.max(natural, endOf(previous) + 0.04), words[index].t) : natural;
};

const firstAtOrAfter = (words, time) => {
  let low = 0;
  let high = words.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (words[mid].t < time) low = mid + 1;
    else high = mid;
  }
  return low;
};

const LONG_PAUSE_SECONDS = 1.5;
const punctuationCache = new WeakMap();

export const isPunctuated = (words) => {
  if (punctuationCache.has(words)) return punctuationCache.get(words);
  const sentences = words.reduce((sum, word) => sum + (SENTENCE_END.test(word.w) ? 1 : 0), 0);
  const result = words.length >= 20 && sentences / words.length >= 0.03;
  punctuationCache.set(words, result);
  return result;
};

export const isBreakAfter = (words, index) => {
  if (index < 0) return true;
  const next = words[index + 1];
  if (!next) return true;
  const silence = next.t - endOf(words[index]);
  if (SENTENCE_END.test(words[index].w)) return true;
  return silence >= (isPunctuated(words) ? LONG_PAUSE_SECONDS : PAUSE_SECONDS);
};

export const fitToSpeech = ({ start, end, peak = (start + end) / 2 }, words, duration, minLength = 12) => {
  const total = Number(duration) || Infinity;
  if (!Array.isArray(words) || !words.length) return { start, end };
  let nextStart = start;
  let nextEnd = end;

  const firstInside = firstAtOrAfter(words, start);
  const previous = words[firstInside - 1];
  const cutsIntoSpeech = previous && !isBreakAfter(words, firstInside - 1) && endOf(previous) > start - PAUSE_SECONDS;
  if (previous && !cutsIntoSpeech && endOf(previous) > start) nextStart = endOf(previous) + 0.02;
  if (cutsIntoSpeech) {
    let phrase = firstInside - 1;
    while (phrase > 0 && !isBreakAfter(words, phrase - 1)) phrase -= 1;
    const earlier = cutBefore(words, phrase);
    if (start - earlier <= MAX_EARLIER_START) nextStart = earlier;
    else {
      let later = firstInside;
      while (later < words.length && !isBreakAfter(words, later - 1)) later += 1;
      if (later < words.length && cutBefore(words, later) <= peak - 3) nextStart = cutBefore(words, later);
    }
  }

  const lastBefore = firstAtOrAfter(words, end) - 1;
  const speaking =
    lastBefore >= 0 &&
    (endOf(words[lastBefore]) > end || (!isBreakAfter(words, lastBefore) && endOf(words[lastBefore]) > end - PAUSE_SECONDS));
  if (speaking) {
    let finish = lastBefore;
    while (finish < words.length - 1 && !isBreakAfter(words, finish)) finish += 1;
    const later = cutAfter(words, finish);
    if (later - end <= MAX_LATER_END && later - nextStart <= MAX_LENGTH) nextEnd = later;
    else {
      let back = lastBefore - 1;
      while (back >= 0 && !isBreakAfter(words, back)) back -= 1;
      const earlier = back >= 0 ? cutAfter(words, back) : null;
      if (earlier !== null && earlier - nextStart >= minLength && earlier >= peak + 2) nextEnd = earlier;
    }
  }

  if (isPunctuated(words)) {
    const last = firstAtOrAfter(words, nextEnd) - 1;
    if (last >= 0 && !SENTENCE_END.test(words[last].w)) {
      for (let back = last - 1; back >= Math.max(0, last - 3); back -= 1) {
        const at = cutAfter(words, back);
        if (SENTENCE_END.test(words[back].w) && at >= end - 6 && at >= peak + 2) {
          nextEnd = at;
          break;
        }
      }
    }
  }

  nextStart = Math.max(0, nextStart);
  nextEnd = Math.min(total, nextEnd);
  if (nextEnd - nextStart < minLength) return { start, end };
  return { start: round(nextStart), end: round(nextEnd) };
};

export const wordsInRange = (words, start, end) => {
  if (!Array.isArray(words)) return [];
  const out = [];
  for (let i = firstAtOrAfter(words, start - 0.05); i < words.length && words[i].t < end; i += 1) {
    const word = words[i];
    out.push([Math.round((word.t - start) * 100) / 100, Math.round(Math.min(word.d, end - word.t) * 100) / 100, word.w]);
  }
  return out;
};
