const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const LONG_HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com'];
const SHORT_HOSTS = ['youtu.be', 'www.youtu.be'];
const PREFIXES = ['live', 'shorts', 'embed', 'v', 'e'];

export const extractVideoId = (input) => {
  const text = String(input ?? '').trim();
  if (!text || text.length > 2048) return null;
  let url;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  const host = url.hostname.toLowerCase();
  let id = null;
  if (SHORT_HOSTS.includes(host)) id = url.pathname.split('/').filter(Boolean)[0];
  else if (LONG_HOSTS.includes(host)) {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    else {
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && PREFIXES.includes(parts[0])) id = parts[1];
    }
  }
  return id && VIDEO_ID.test(id) ? id : null;
};
