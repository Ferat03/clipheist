import { ENGINE_VERSION, analyzeVideo } from '../engine/pipeline.js';
import { refundCharge } from './plans.js';

const SIX_HOURS = 6 * 3600 * 1000;

export const createQueue = ({ db, fetcher, concurrency = 2, cacheTtlMs = SIX_HOURS, analyze = analyzeVideo, maxClips = 20, onDone = null }) => {
  const pending = [];
  const listeners = new Map();
  const inFlight = new Map();
  let active = 0;

  const emit = (jobId) => {
    const set = listeners.get(jobId);
    if (!set) return;
    for (const fn of set) fn(jobId);
  };

  const setJob = async (jobId, fields) => {
    const keys = Object.keys(fields);
    await db.run(`UPDATE jobs SET ${keys.map((key) => `${key} = ?`).join(', ')} WHERE id = ?`, [
      ...keys.map((key) => fields[key]),
      jobId
    ]);
    emit(jobId);
  };

  const cached = async (videoId, now = Date.now()) => {
    const row = await db.get('SELECT result_json, analyzed_at FROM analyses WHERE video_id = ?', [videoId]);
    if (!row || now - row.analyzed_at >= cacheTtlMs) return null;
    const result = JSON.parse(row.result_json);
    return result?.engine === ENGINE_VERSION ? result : null;
  };

  const progress = new Map();
  const lastEmit = new Map();

  const reportProgress = (jobId, update) => {
    const previous = progress.get(jobId) ?? {};
    const next = {
      stage: update.stage ?? previous.stage,
      percent: Math.min(Math.max(previous.percent ?? 0, update.percent ?? 0), 99),
      detail: update.detail ?? previous.detail ?? null
    };
    progress.set(jobId, next);
    const now = Date.now();
    if (next.stage !== previous.stage) {
      lastEmit.set(jobId, now);
      setJob(jobId, { stage: next.stage }).catch(() => {});
      return;
    }
    if (now - (lastEmit.get(jobId) ?? 0) < 400) return;
    lastEmit.set(jobId, now);
    emit(jobId);
  };

  const analyzeOnce = (videoId, onProgress) => {
    if (inFlight.has(videoId)) {
      const shared = inFlight.get(videoId);
      shared.listeners.add(onProgress);
      if (shared.latest) onProgress(shared.latest);
      return shared.promise;
    }
    const shared = { listeners: new Set([onProgress]), latest: null };
    shared.promise = analyze(videoId, {
      fetcher,
      maxClips,
      onProgress: (update) => {
        shared.latest = update;
        shared.listeners.forEach((fn) => fn(update));
      }
    })
      .then(async (result) => {
        await db.run(
          'INSERT INTO analyses (video_id, result_json, analyzed_at) VALUES (?, ?, ?) ON CONFLICT(video_id) DO UPDATE SET result_json = excluded.result_json, analyzed_at = excluded.analyzed_at',
          [videoId, JSON.stringify(result), Date.now()]
        );
        return result;
      })
      .finally(() => inFlight.delete(videoId));
    inFlight.set(videoId, shared);
    return shared.promise;
  };

  const finish = (jobId) => {
    progress.delete(jobId);
    lastEmit.delete(jobId);
  };

  const runJob = async (job) => {
    progress.set(job.id, { percent: 1, detail: 'Starting', stage: 'reading' });
    try {
      await setJob(job.id, { status: 'running', stage: 'reading' });
      const result = (await cached(job.videoId)) ?? (await analyzeOnce(job.videoId, (update) => reportProgress(job.id, update)));
      if (!result?.clips?.length) await refundCharge(db, job.userId, job.charge);
      finish(job.id);
      await setJob(job.id, { status: 'done', stage: 'done', result_json: JSON.stringify(result), finished_at: Date.now() });
      try {
        onDone?.(job, result);
      } catch {
        // Warming previews is best effort and must never fail a finished job.
      }
    } catch (error) {
      finish(job.id);
      if (process.env.NODE_ENV === 'production') console.warn(`job ${job.id} (${job.videoId}) failed: ${error?.code ?? 'failed'}: ${String(error?.message ?? error).slice(0, 300)}`);
      await refundCharge(db, job.userId, job.charge).catch(() => {});
      await setJob(job.id, { status: 'failed', stage: 'failed', error_code: error?.code ?? 'failed', finished_at: Date.now() }).catch(() => {});
    }
  };

  const pump = () => {
    while (active < concurrency && pending.length) {
      const job = pending.shift();
      active += 1;
      runJob(job).finally(() => {
        active -= 1;
        pump();
      });
    }
  };

  const enqueue = (job) => {
    pending.push(job);
    pump();
  };

  const subscribe = (jobId, fn) => {
    if (!listeners.has(jobId)) listeners.set(jobId, new Set());
    listeners.get(jobId).add(fn);
    return () => {
      const set = listeners.get(jobId);
      set?.delete(fn);
      if (set && !set.size) listeners.delete(jobId);
    };
  };

  const recover = async () => {
    const stuck = await db.all("SELECT id, user_id, video_id, charge FROM jobs WHERE status IN ('queued', 'running')");
    for (const row of stuck) {
      await db.run("UPDATE jobs SET status = 'queued', stage = 'queued' WHERE id = ?", [row.id]);
      enqueue({ id: row.id, userId: row.user_id, videoId: row.video_id, charge: row.charge });
    }
    return stuck.length;
  };

  const idle = () =>
    new Promise((resolve) => {
      const check = () => (active === 0 && !pending.length ? resolve() : setTimeout(check, 5));
      check();
    });

  const progressOf = (jobId) => progress.get(jobId) ?? null;

  return { enqueue, subscribe, recover, idle, progressOf, stats: () => ({ active, pending: pending.length }) };
};
