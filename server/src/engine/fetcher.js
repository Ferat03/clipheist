import { spawn } from 'node:child_process';
import { mkdtemp, open, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fetchDashSection } from './dash.js';
import { buildRenderArgs, renderProgress } from './render.js';
import { isValidVideoId } from './url.js';

const YTDLP = process.env.YTDLP_PATH || 'yt-dlp';
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const BASE_ARGS = ['--no-warnings', '--no-playlist', '--ignore-config', '--no-progress'];

export class FetchError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export const run = (command, args, { timeoutMs = 60000, maxBytes = 50 * 1024 * 1024, onStdout = null } = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    let size = 0;
    let stderr = '';
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish(reject, new FetchError('timeout', `${command} timed out`));
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        child.kill('SIGKILL');
        finish(reject, new FetchError('too_large', 'Response too large'));
        return;
      }
      chunks.push(chunk);
      onStdout?.(chunk.toString());
    });
    child.stderr.on('data', (chunk) => {
      if (stderr.length < 4000) stderr += chunk.toString();
    });
    child.on('error', (error) =>
      finish(reject, new FetchError('unavailable', error.code === 'ENOENT' ? `${command} is not installed` : error.message))
    );
    child.on('close', (code) => {
      if (code === 0) finish(resolve, Buffer.concat(chunks).toString('utf8'));
      else finish(reject, new FetchError(classify(stderr), stderr.trim().split('\n').pop() || `${command} failed`));
    });
  });

const classify = (stderr) => {
  const text = stderr.toLowerCase();
  if (text.includes('private video') || text.includes('members-only') || text.includes('sign in')) return 'private';
  if (text.includes('video unavailable') || text.includes('not available') || text.includes('removed')) return 'unavailable';
  if (text.includes('is live') || text.includes('premieres in') || text.includes('live event will begin')) return 'live';
  if (text.includes('http error 429') || text.includes('too many requests')) return 'rate_limited';
  return 'failed';
};

const watchUrl = (videoId) => `https://www.youtube.com/watch?v=${videoId}`;

const assertId = (videoId) => {
  if (!isValidVideoId(videoId)) throw new FetchError('invalid', 'Invalid video id');
};

const pickStoryboard = (formats) => {
  const boards = (Array.isArray(formats) ? formats : []).filter(
    (format) =>
      format?.format_note === 'storyboard' &&
      Array.isArray(format.fragments) &&
      format.fragments.length &&
      Number(format.rows) > 0 &&
      Number(format.columns) > 0 &&
      Number(format.fps) > 0 &&
      Number(format.width) <= 320
  );
  if (!boards.length) return null;
  const best = boards.reduce((top, format) => (Number(format.width) > Number(top.width) ? format : top));
  return {
    rows: Number(best.rows),
    columns: Number(best.columns),
    fps: Number(best.fps),
    fragments: best.fragments.map((fragment) => fragment?.url).filter((url) => typeof url === 'string' && url.startsWith('https://i.ytimg.com/'))
  };
};

export const toMetadata = (raw) => ({
  id: raw?.id,
  title: String(raw?.title ?? 'Untitled video').slice(0, 300),
  channel: String(raw?.channel ?? raw?.uploader ?? '').slice(0, 200),
  duration: Number(raw?.duration) || 0,
  thumbnail: typeof raw?.thumbnail === 'string' ? raw.thumbnail : null,
  liveStatus: raw?.live_status ?? (raw?.is_live ? 'is_live' : raw?.was_live ? 'was_live' : 'not_live'),
  heatmap: Array.isArray(raw?.heatmap) ? raw.heatmap : [],
  chapters: Array.isArray(raw?.chapters) ? raw.chapters : [],
  hasChat: !!raw?.subtitles?.live_chat,
  storyboard: pickStoryboard(raw?.formats),
  captionLang: pickCaptionLang(raw)
});

export const pickCaptionLang = (raw) => {
  const manual = Object.keys(raw?.subtitles ?? {}).find((key) => /^en(-|$)/.test(key));
  if (manual) return manual;
  const auto = Object.keys(raw?.automatic_captions ?? {});
  return auto.find((key) => key === 'en-orig') ?? auto.find((key) => key.endsWith('-orig')) ?? (auto.includes('en') ? 'en' : null);
};

export const getMetadata = async (videoId) => {
  assertId(videoId);
  const output = await run(YTDLP, [...BASE_ARGS, '--skip-download', '-J', watchUrl(videoId)], {
    timeoutMs: 45000
  });
  try {
    return toMetadata(JSON.parse(output));
  } catch {
    throw new FetchError('failed', 'Could not read video details');
  }
};

const withTempDir = async (work) => {
  const dir = await mkdtemp(join(tmpdir(), 'clipheist-'));
  try {
    return await work(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

const readFirst = async (dir, suffix) => {
  const files = (await readdir(dir)).filter((name) => name.endsWith(suffix));
  return files.length ? readFile(join(dir, files[0]), 'utf8') : null;
};

const fetchCaptionTrack = (videoId, lang) =>
  withTempDir(async (dir) => {
    try {
      await run(
        YTDLP,
        [
          ...BASE_ARGS,
          '--skip-download',
          '--write-subs',
          '--write-auto-subs',
          '--sub-langs',
          lang,
          '--sub-format',
          'json3',
          '-o',
          join(dir, 'captions'),
          watchUrl(videoId)
        ],
        { timeoutMs: 40000 }
      );
    } catch {
      return null;
    }
    return readFirst(dir, '.json3');
  });

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const getCaptions = async (videoId, lang = null) => {
  assertId(videoId);
  const order = lang ? [lang] : ['en-orig', 'en'];
  for (const track of order) {
    const first = await fetchCaptionTrack(videoId, track);
    if (first) return first;
    await pause(1500);
    const retry = await fetchCaptionTrack(videoId, track);
    if (retry) return retry;
  }
  return null;
};

const LAST_OFFSET = /"videoOffsetTimeMsec":"(\d+)"/g;

export const lastChatOffset = (text) => {
  let last = null;
  for (const match of String(text ?? '').matchAll(LAST_OFFSET)) last = Number(match[1]);
  return last === null ? null : last / 1000;
};

const readTail = async (path, bytes = 65536) => {
  const handle = await open(path, 'r');
  try {
    const { size } = await handle.stat();
    const length = Math.min(bytes, size);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, size - length);
    return buffer.toString('utf8');
  } finally {
    await handle.close();
  }
};

const watchChatProgress = (dir, onProgress) => {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const file = (await readdir(dir)).find((name) => name.includes('live_chat'));
      const seconds = file ? lastChatOffset(await readTail(join(dir, file))) : null;
      if (seconds !== null) onProgress(seconds);
    } catch {
      // The file may be mid-rename between .part and final; the next tick catches up.
    } finally {
      busy = false;
    }
  }, 1200);
  return () => clearInterval(timer);
};

export const getChat = async (videoId, { timeoutMs = 120000, onProgress = null } = {}) => {
  assertId(videoId);
  return withTempDir(async (dir) => {
    const stopWatching = onProgress ? watchChatProgress(dir, onProgress) : () => {};
    try {
      await run(
        YTDLP,
        [...BASE_ARGS, '--skip-download', '--write-subs', '--sub-langs', 'live_chat', '-o', join(dir, 'chat'), watchUrl(videoId)],
        { timeoutMs }
      );
    } catch {
      // A timed-out chat download still leaves a usable partial file behind.
    } finally {
      stopWatching();
    }
    return (await readFirst(dir, '.live_chat.json')) ?? (await readFirst(dir, '.live_chat.json.part'));
  });
};

const SOURCE_FORMAT = 'bv*[vcodec^=avc1][height<=1080]+ba[ext=m4a]/b[vcodec^=avc1][height<=1080]/bv*[height<=1080]+ba/b';

const fetchSourceWithYtdlp = async ({ videoId, start, end, output }) => {
  await run(
    YTDLP,
    [...BASE_ARGS, '-f', SOURCE_FORMAT, '--download-sections', `*${start}-${end}`, '--merge-output-format', 'mp4', '-o', output, watchUrl(videoId)],
    { timeoutMs: 180000 }
  );
  return output;
};

const URL_TTL = 45 * 60 * 1000;
const streamUrls = new Map();

const resolveStreams = (videoId) => {
  const cached = streamUrls.get(videoId);
  if (cached && Date.now() - cached.at < URL_TTL) return cached.promise;
  const promise = run(YTDLP, [...BASE_ARGS, '-f', SOURCE_FORMAT, '-g', watchUrl(videoId)], { timeoutMs: 45000 }).then((text) =>
    text
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => /^https:\/\/[^/]+\.googlevideo\.com\//.test(line))
  );
  streamUrls.set(videoId, { at: Date.now(), promise });
  if (streamUrls.size > 200) streamUrls.delete(streamUrls.keys().next().value);
  promise.catch(() => streamUrls.delete(videoId));
  return promise;
};

const fetchSourceFast = async ({ videoId, start, end, output }) => {
  const urls = await resolveStreams(videoId);
  if (urls.length !== 2) throw new FetchError('unsupported', 'Not a split DASH stream');
  const [video, audio] = await Promise.all(urls.map((url) => fetchDashSection(url, start, end)));
  const videoPath = `${output}.v.mp4`;
  const audioPath = `${output}.a.mp4`;
  try {
    await Promise.all([writeFile(videoPath, video.data), writeFile(audioPath, audio.data)]);
    await run(
      FFMPEG,
      [
        '-y',
        '-loglevel',
        'error',
        '-ss',
        Math.max(start - video.time, 0).toFixed(3),
        '-i',
        videoPath,
        '-ss',
        Math.max(start - audio.time, 0).toFixed(3),
        '-i',
        audioPath,
        '-t',
        (end - start).toFixed(3),
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-c',
        'copy',
        '-movflags',
        '+faststart',
        output
      ],
      { timeoutMs: 60000 }
    );
    return output;
  } finally {
    await Promise.all([rm(videoPath, { force: true }), rm(audioPath, { force: true })]);
  }
};

export const fetchSource = async (clip) => {
  assertId(clip.videoId);
  if (!(clip.end > clip.start) || clip.start < 0) throw new FetchError('invalid', 'Invalid clip range');
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await fetchSourceFast(clip);
    } catch {
      streamUrls.delete(clip.videoId);
    }
  }
  return fetchSourceWithYtdlp(clip);
};

export const renderClip = async ({ input, output, format, layout, overlay, duration, onProgress = null }) => {
  let buffered = '';
  await run(FFMPEG, buildRenderArgs({ input, output, format, layout, overlay, duration }), {
    timeoutMs: 300000,
    onStdout: (text) => {
      buffered = (buffered + text).slice(-2000);
      const ratio = renderProgress(buffered, duration);
      if (ratio !== null) onProgress?.(ratio);
    }
  });
  return output;
};

export const youtubeFetcher = { getMetadata, getCaptions, getChat, fetchSource, renderClip };
