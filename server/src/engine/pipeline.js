import { FetchError } from './fetcher.js';
import { findClips, formatClock } from './score.js';
import { normalizeHeatmap, parseCaptions, parseChat, parseWords } from './signals.js';

export const ENGINE_VERSION = 2;

export const MAX_DURATION_SECONDS = 12 * 3600;

export const thumbAt = (storyboard, seconds) => {
  if (!storyboard?.fragments?.length) return null;
  const { rows, columns, fps, fragments } = storyboard;
  const perSheet = rows * columns;
  const frame = Math.max(0, Math.floor(Number(seconds) * fps));
  const sheet = Math.min(Math.floor(frame / perSheet), fragments.length - 1);
  const within = Math.min(frame - sheet * perSheet, perSheet - 1);
  return { url: fragments[sheet], col: within % columns, row: Math.floor(within / columns), columns, rows };
};

const LISTEN_START = 12;
const LISTEN_END = 90;

export const listeningPercent = (covered, duration) => {
  const ratio = duration > 0 ? Math.min(Math.max(covered / duration, 0), 1) : 0;
  return Math.round(LISTEN_START + ratio * (LISTEN_END - LISTEN_START));
};

const noop = () => {};

export const analyzeVideo = async (videoId, { fetcher, maxClips = 20, onProgress = noop }) => {
  onProgress({ stage: 'reading', percent: 3, detail: 'Opening the video' });
  const meta = await fetcher.getMetadata(videoId);
  if (meta.liveStatus === 'is_live' || meta.liveStatus === 'is_upcoming') {
    throw new FetchError('live', 'This stream is still live');
  }
  if (!meta.duration) throw new FetchError('unavailable', 'This video has no playable length');
  if (meta.duration > MAX_DURATION_SECONDS) throw new FetchError('too_long', 'Videos up to 12 hours are supported');

  const wantsChat = meta.hasChat || meta.liveStatus === 'was_live' || meta.liveStatus === 'post_live';
  onProgress({
    stage: 'listening',
    percent: LISTEN_START,
    detail: wantsChat ? 'Reading the chat replay' : 'Reading replays and captions'
  });

  const onChat = (covered) =>
    onProgress({
      stage: 'listening',
      percent: listeningPercent(covered, meta.duration),
      detail: `Scanned ${formatClock(Math.min(covered, meta.duration))} of ${formatClock(meta.duration)} of chat`
    });

  const [captionsRaw, chatRaw] = await Promise.all([
    fetcher.getCaptions(videoId, meta.captionLang).catch(() => null),
    wantsChat ? fetcher.getChat(videoId, { onProgress: onChat }).catch(() => null) : null
  ]);

  onProgress({ stage: 'scoring', percent: 94, detail: 'Ranking the best moments' });
  const cues = captionsRaw ? parseCaptions(captionsRaw) : [];
  const chat = chatRaw ? parseChat(chatRaw) : [];
  const { clips, signals, timeline } = findClips({
    duration: meta.duration,
    heatmap: normalizeHeatmap(meta.heatmap),
    chat,
    cues,
    words: captionsRaw ? parseWords(captionsRaw) : [],
    chapters: meta.chapters,
    maxClips
  });

  return {
    engine: ENGINE_VERSION,
    video: {
      id: videoId,
      title: meta.title,
      channel: meta.channel,
      duration: meta.duration,
      thumbnail: meta.thumbnail,
      wasLive: meta.liveStatus === 'was_live' || meta.liveStatus === 'post_live'
    },
    clips: clips.map((clip) => ({ ...clip, thumb: thumbAt(meta.storyboard, clip.peak) })),
    signals,
    timeline
  };
};
