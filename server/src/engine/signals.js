const toFinite = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

export const normalizeHeatmap = (heatmap) => {
  if (!Array.isArray(heatmap)) return [];
  return heatmap
    .map((point) => ({
      start: toFinite(point?.start_time),
      end: toFinite(point?.end_time),
      value: toFinite(point?.value)
    }))
    .filter((point) => point.start !== null && point.end !== null && point.value !== null)
    .filter((point) => point.end > point.start && point.start >= 0)
    .map((point) => ({ ...point, value: Math.min(Math.max(point.value, 0), 1) }))
    .sort((a, b) => a.start - b.start);
};

const segsText = (segs) =>
  (Array.isArray(segs) ? segs : [])
    .map((seg) => (typeof seg?.utf8 === 'string' ? seg.utf8 : ''))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();

export const parseCaptions = (json3) => {
  let data = json3;
  if (typeof json3 === 'string') {
    try {
      data = JSON.parse(json3);
    } catch {
      return [];
    }
  }
  const events = Array.isArray(data?.events) ? data.events : [];
  return events
    .map((event) => ({
      t: toFinite(event?.tStartMs) === null ? null : toFinite(event.tStartMs) / 1000,
      duration: (toFinite(event?.dDurationMs) ?? 0) / 1000,
      text: segsText(event?.segs)
    }))
    .filter((cue) => cue.t !== null && cue.t >= 0 && cue.text);
};

const chatRunsText = (renderer) =>
  (Array.isArray(renderer?.message?.runs) ? renderer.message.runs : [])
    .map((run) => run?.text ?? (run?.emoji ? ':emoji:' : ''))
    .join('')
    .trim();

const chatItemFromAction = (action) => {
  const item = action?.addChatItemAction?.item;
  if (!item) return null;
  const renderer =
    item.liveChatTextMessageRenderer ??
    item.liveChatPaidMessageRenderer ??
    item.liveChatMembershipItemRenderer ??
    null;
  if (!renderer) return null;
  return {
    text: chatRunsText(renderer),
    isPaid: !!item.liveChatPaidMessageRenderer || !!item.liveChatMembershipItemRenderer
  };
};

export const parseChatLine = (line) => {
  if (!line || typeof line !== 'string') return [];
  let data;
  try {
    data = JSON.parse(line);
  } catch {
    return [];
  }
  const replay = data?.replayChatItemAction;
  const offset = toFinite(replay?.videoOffsetTimeMsec);
  if (offset === null || offset < 0) return [];
  return (Array.isArray(replay?.actions) ? replay.actions : [])
    .map(chatItemFromAction)
    .filter(Boolean)
    .map((message) => ({ t: offset / 1000, ...message }));
};

export const parseChat = (jsonl) =>
  String(jsonl ?? '')
    .split('\n')
    .flatMap(parseChatLine);

const NON_SPEECH = /^\[.*\]$/;
const MAX_WORD_SECONDS = 0.9;

const estimateLength = (word) => Math.min(0.12 + word.length * 0.065, MAX_WORD_SECONDS);

const eventWords = (event) => {
  const start = toFinite(event?.tStartMs);
  if (start === null || start < 0 || !Array.isArray(event?.segs)) return [];
  const segs = event.segs.filter((seg) => typeof seg?.utf8 === 'string' && seg.utf8.trim());
  if (!segs.length) return [];
  const timed = segs.length > 1 || toFinite(segs[0]?.tOffsetMs) !== null;
  if (timed) {
    return segs.flatMap((seg) => {
      const at = (start + (toFinite(seg.tOffsetMs) ?? 0)) / 1000;
      return seg.utf8.trim().split(/\s+/).map((text) => ({ t: at, w: text }));
    });
  }
  const pieces = segs[0].utf8.replace(/\s+/g, ' ').trim().split(' ');
  const span = Math.max((toFinite(event.dDurationMs) ?? pieces.length * 300) / 1000, 0.2);
  const total = pieces.reduce((sum, piece) => sum + piece.length + 1, 0);
  let cursor = 0;
  return pieces.map((text) => {
    const at = start / 1000 + (cursor / total) * span;
    cursor += text.length + 1;
    return { t: at, w: text };
  });
};

export const parseWords = (json3) => {
  let data = json3;
  if (typeof json3 === 'string') {
    try {
      data = JSON.parse(json3);
    } catch {
      return [];
    }
  }
  const events = Array.isArray(data?.events) ? data.events : [];
  const words = events
    .flatMap(eventWords)
    .map((word) => ({ t: word.t, w: word.w.replace(/&gt;|&lt;|&amp;/g, (m) => ({ '&gt;': '>', '&lt;': '<', '&amp;': '&' })[m]) }))
    .filter((word) => word.w && !NON_SPEECH.test(word.w) && !/^>+$/.test(word.w))
    .sort((a, b) => a.t - b.t);
  return words.map((word, index) => {
    const next = words[index + 1];
    const room = next ? Math.max(next.t - word.t, 0.05) : MAX_WORD_SECONDS;
    return { t: Math.round(word.t * 100) / 100, d: Math.round(Math.min(room, estimateLength(word.w)) * 100) / 100, w: word.w };
  });
};
