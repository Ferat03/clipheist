const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com'
]);
const SHORT_HOSTS = new Set(['youtu.be', 'www.youtu.be']);
const PATH_PREFIXES = ['live', 'shorts', 'embed', 'v', 'e'];

const toUrl = (input) => {
  const text = String(input ?? '').trim();
  if (!text || text.length > 2048) return null;
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
};

const parseSeconds = (raw) => {
  if (!raw) return 0;
  const text = String(raw).trim();
  if (/^\d+s?$/.test(text)) return Number.parseInt(text, 10);
  const match = text.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  if (!match || !match[0]) return 0;
  const [, h = 0, m = 0, s = 0] = match;
  return Number(h) * 3600 + Number(m) * 60 + Number(s);
};

const idFromPath = (pathname) => {
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length >= 2 && PATH_PREFIXES.includes(parts[0])) return parts[1];
  return null;
};

export const parseVideoUrl = (input) => {
  const url = toUrl(input);
  if (!url || !['http:', 'https:'].includes(url.protocol)) return null;
  const host = url.hostname.toLowerCase();

  let videoId = null;
  if (SHORT_HOSTS.has(host)) {
    videoId = url.pathname.split('/').filter(Boolean)[0] ?? null;
  } else if (YOUTUBE_HOSTS.has(host)) {
    videoId = url.pathname === '/watch' ? url.searchParams.get('v') : idFromPath(url.pathname);
  } else {
    return null;
  }

  if (!videoId || !VIDEO_ID.test(videoId)) return null;
  return {
    videoId,
    canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
    startAt: parseSeconds(url.searchParams.get('t') ?? url.searchParams.get('start'))
  };
};

export const isValidVideoId = (value) => VIDEO_ID.test(String(value ?? ''));
