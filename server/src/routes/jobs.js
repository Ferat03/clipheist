import { randomBytes } from 'node:crypto';
import { Router } from 'express';

import { parseVideoUrl } from '../engine/url.js';
import { applyCharge, chargeFor } from '../lib/plans.js';
import { toJobSummary, toJobView } from '../lib/jobView.js';

const requireUser = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Log in to continue.' }));

export const jobRoutes = ({ db, queue, limiter }) => {
  const router = Router();
  router.use(requireUser);

  const ownJob = (req) => db.prepare('SELECT * FROM jobs WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);

  router.post('/', limiter.middleware((req) => `jobs:${req.user.id}`), (req, res) => {
    const parsed = parseVideoUrl(req.body?.url);
    if (!parsed) return res.status(400).json({ error: 'Paste a YouTube video or stream link.' });

    const active = db
      .prepare("SELECT * FROM jobs WHERE user_id = ? AND video_id = ? AND status IN ('queued', 'running')")
      .get(req.user.id, parsed.videoId);
    if (active) return res.status(200).json({ job: toJobView(active) });

    const charge = chargeFor(req.user);
    if (!charge) {
      return res.status(402).json({ error: 'You’re out of videos. Pick a plan to keep clipping.', code: 'upgrade' });
    }

    const id = randomBytes(9).toString('base64url');
    const created = db.transaction(() => {
      const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
      if (!applyCharge(db, user, charge)) return false;
      db.prepare(
        "INSERT INTO jobs (id, user_id, video_id, status, stage, charge, is_trial, created_at) VALUES (?, ?, ?, 'queued', 'queued', ?, ?, ?)"
      ).run(id, req.user.id, parsed.videoId, charge, charge === 'trial' ? 1 : 0, Date.now());
      return true;
    })();
    if (!created) return res.status(402).json({ error: 'You’re out of videos. Pick a plan to keep clipping.', code: 'upgrade' });

    queue.enqueue({ id, userId: req.user.id, videoId: parsed.videoId, charge });
    return res.status(202).json({ job: toJobView(db.prepare('SELECT * FROM jobs WHERE id = ?').get(id)) });
  });

  router.get('/', (req, res) => {
    const rows = db.prepare('SELECT * FROM jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT 50').all(req.user.id);
    res.json({ jobs: rows.map(toJobSummary) });
  });

  router.get('/:id', (req, res) => {
    const row = ownJob(req);
    return row ? res.json({ job: toJobView(row, queue.progressOf(row.id)) }) : res.status(404).json({ error: 'Not found.' });
  });

  router.get('/:id/events', (req, res) => {
    const row = ownJob(req);
    if (!row) return res.status(404).json({ error: 'Not found.' });
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();

    let closed = false;
    const send = () => {
      if (closed) return;
      const current = db.prepare('SELECT * FROM jobs WHERE id = ?').get(row.id);
      if (!current) return close();
      res.write(`data: ${JSON.stringify(toJobView(current, queue.progressOf(current.id)))}\n\n`);
      res.flush?.();
      if (current.status === 'done' || current.status === 'failed') close();
    };
    const unsubscribe = queue.subscribe(row.id, send);
    const heartbeat = setInterval(() => res.write(': ping\n\n'), 25000);
    function close() {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      unsubscribe();
      res.end();
    }
    req.on('close', close);
    send();
  });

  router.delete('/:id', (req, res) => {
    const row = ownJob(req);
    if (!row) return res.status(404).json({ error: 'Not found.' });
    if (row.status === 'queued' || row.status === 'running') return res.status(409).json({ error: 'Wait for this video to finish first.' });
    db.prepare('DELETE FROM jobs WHERE id = ?').run(row.id);
    return res.status(204).end();
  });

  return router;
};
