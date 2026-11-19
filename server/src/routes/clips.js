import express, { Router } from 'express';

import { FORMATS, LAYOUTS, OverlayError, parseOverlay } from '../engine/render.js';
import { parseWords } from '../engine/signals.js';
import { fitToSpeech, wordsInRange } from '../engine/speech.js';
import { asyncRoute } from '../lib/asyncRoute.js';
import { toJobView } from '../lib/jobView.js';

const requireUser = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Log in to continue.' }));

export const slug = (text) =>
  String(text ?? 'clip')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50) || 'clip';

const WORDS_TTL = 30 * 60 * 1000;

const createWordsLookup = (fetcher) => {
  const cache = new Map();
  return (videoId) => {
    let entry = cache.get(videoId);
    if (!entry || Date.now() - entry.at > WORDS_TTL) {
      entry = { at: Date.now(), promise: Promise.resolve(fetcher.getCaptions(videoId)).then(parseWords).catch(() => []) };
      cache.set(videoId, entry);
      if (cache.size > 50) cache.delete(cache.keys().next().value);
    }
    return entry.promise;
  };
};

export const upgradeClip = (clip, allWords, duration) => {
  if (!allWords.length) return { ...clip, words: [] };
  const fitted = fitToSpeech(clip, allWords, duration, Math.min(12, clip.end - clip.start));
  return { ...clip, start: fitted.start, end: fitted.end, words: wordsInRange(allWords, fitted.start, fitted.end) };
};

const PREVIEW_ERROR = 'Couldn’t load this clip from YouTube right now. Try again in a minute.';

const sendPreview = (res, status) => {
  if (status.state !== 'ready') return res.status(409).json({ error: status.state === 'failed' ? PREVIEW_ERROR : 'Still preparing.' });
  res.set('Cache-Control', 'private, max-age=900');
  return res.sendFile(status.path, { cacheControl: false, headers: { 'Content-Type': 'video/mp4' } });
};

export const clipRoutes = ({ db, fetcher, media, limiter }) => {
  const router = Router({ mergeParams: true });
  router.use(requireUser);
  const wordsFor = createWordsLookup(fetcher);

  const findClip = async (req, res) => {
    const row = await db.get('SELECT * FROM jobs WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
    if (!row || row.status !== 'done') {
      res.status(404).json({ error: 'Clip not found.' });
      return null;
    }
    const view = toJobView(row);
    const visible = view.clips.find((clip) => clip.rank === Number(req.params.rank));
    if (!visible) {
      res.status(404).json({ error: 'Clip not found.' });
      return null;
    }
    if (visible.locked) {
      res.status(402).json({ error: 'Unlock every clip with any plan.', code: 'upgrade' });
      return null;
    }
    const result = JSON.parse(row.result_json);
    let clip = result.clips.find((item) => item.rank === visible.rank);
    if (!Array.isArray(clip.words)) {
      clip = upgradeClip(clip, await wordsFor(row.video_id), result.video?.duration);
      const fresh = await db.get('SELECT result_json FROM jobs WHERE id = ?', [row.id]);
      const latest = JSON.parse(fresh.result_json);
      latest.clips = latest.clips.map((item) => (item.rank === clip.rank ? clip : item));
      await db.run('UPDATE jobs SET result_json = ? WHERE id = ?', [JSON.stringify(latest), row.id]);
    }
    return { row, view, clip, source: { videoId: row.video_id, start: clip.start, end: clip.end } };
  };

  router.get('/:rank', asyncRoute(async (req, res) => {
    const found = await findClip(req, res);
    if (!found) return;
    const { row, view, clip } = found;
    const ranks = view.clips.filter((item) => !item.locked).map((item) => item.rank);
    res.json({
      jobId: row.id,
      videoId: row.video_id,
      isTrial: view.isTrial,
      video: view.video,
      ranks,
      clip
    });
  }));

  router.get('/:rank/preview', asyncRoute(async (req, res) => {
    const found = await findClip(req, res);
    if (!found) return;
    const { state, percent } = media.preview(found.source, { retry: req.query.retry === '1' });
    res.json({ state, percent, error: state === 'failed' ? PREVIEW_ERROR : null });
  }));

  router.get('/:rank/preview.mp4', asyncRoute(async (req, res) => {
    const found = await findClip(req, res);
    if (!found) return;
    sendPreview(res, media.preview(found.source));
  }));

  router.post('/:rank/exports', limiter.middleware((req) => `export:${req.user.id}`), express.json({ limit: '24mb' }), asyncRoute(async (req, res) => {
    const found = await findClip(req, res);
    if (!found) return;
    if (found.row.is_trial) return res.status(402).json({ error: 'Downloads come with any plan.', code: 'upgrade' });

    const format = req.body?.format ?? 'vertical';
    const layout = req.body?.layout ?? 'fill';
    if (!FORMATS[format]) return res.status(400).json({ error: 'Pick 9:16 or 16:9.' });
    if (!LAYOUTS.includes(layout)) return res.status(400).json({ error: 'Pick fill or fit.' });

    let overlay;
    try {
      overlay = parseOverlay(req.body?.captions, { format, duration: found.clip.end - found.clip.start });
    } catch (error) {
      if (error instanceof OverlayError) return res.status(400).json({ error: error.message });
      throw error;
    }

    const name = `${slug(found.clip.title)}-${format === 'wide' ? '16x9' : '9x16'}${overlay ? '-captions' : ''}.mp4`;
    const started = media.startExport({ userId: req.user.id, clip: found.source, format, layout, overlay, name });
    if (!started) return res.status(429).json({ error: 'You have a few downloads running. Let them finish first.' });
    return res.status(202).json({ export: started });
  }));

  return router;
};

export const exportRoutes = ({ media }) => {
  const router = Router();
  router.use(requireUser);

  router.get('/:exportId', (req, res) => {
    const entry = media.getExport(req.params.exportId, req.user.id);
    if (!entry) return res.status(404).json({ error: 'This download expired. Start it again.' });
    const status = media.exportStatus(entry);
    return res.json({ export: { ...status, error: status.state === 'failed' ? 'Couldn’t make this clip. Your download wasn’t counted; try again.' : null } });
  });

  router.get('/:exportId/file', (req, res) => {
    const entry = media.getExport(req.params.exportId, req.user.id);
    if (!entry || entry.state !== 'ready') return res.status(404).json({ error: 'This download expired. Start it again.' });
    return res.download(entry.path, entry.name, { cacheControl: false });
  });

  return router;
};

export const demoClipRoutes = ({ demo, media }) => {
  const router = Router();
  const DEMO_CLIPS = 4;

  const sourceFor = (req, res) => {
    const clip = (demo?.clips ?? []).slice(0, DEMO_CLIPS).find((item) => item.rank === Number(req.params.rank));
    if (!clip) {
      res.status(404).json({ error: 'Clip not found.' });
      return null;
    }
    return { videoId: demo.video.id, start: clip.start, end: clip.end };
  };

  router.get('/:rank/preview', (req, res) => {
    const source = sourceFor(req, res);
    if (!source) return;
    const { state, percent } = media.preview(source, { pinned: true, retry: req.query.retry === '1' });
    res.json({ state, percent, error: state === 'failed' ? PREVIEW_ERROR : null });
  });

  router.get('/:rank/preview.mp4', (req, res) => {
    const source = sourceFor(req, res);
    if (!source) return;
    sendPreview(res, media.preview(source, { pinned: true }));
  });

  return router;
};
