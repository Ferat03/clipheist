import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { buildConcatList } from '../engine/render.js';

const MINUTE = 60 * 1000;
const SOURCE_SHARE = 0.55;

export const estimatePercent = (elapsedMs, expectedMs) => Math.min(95, Math.round(95 * (1 - Math.exp(-elapsedMs / Math.max(expectedMs, 1000)))));

export const createMedia = ({
  fetcher,
  dir,
  concurrency = 2,
  sourceTtlMs = 45 * MINUTE,
  exportTtlMs = 20 * MINUTE,
  maxSources = 60,
  maxActivePerUser = 3,
  retryAfterMs = 15000,
  now = Date.now
}) => {
  const sourceDir = join(dir, 'sources');
  const exportDir = join(dir, 'exports');
  mkdirSync(sourceDir, { recursive: true });
  mkdirSync(exportDir, { recursive: true });

  const sources = new Map();
  const exportsById = new Map();
  const createPool = (limit) => {
    const waiting = [];
    let running = 0;
    const run = (work) =>
      new Promise((resolve, reject) => {
        const start = () => {
          running += 1;
          Promise.resolve()
            .then(work)
            .then(resolve, reject)
            .finally(() => {
              running -= 1;
              waiting.shift()?.();
            });
        };
        if (running < limit) start();
        else waiting.push(start);
      });
    return { run, running: () => running };
  };

  const foreground = createPool(concurrency);
  const backgroundPool = createPool(1);
  const withSlot = (work, { background = false } = {}) => (background ? backgroundPool : foreground).run(work);

  const keyFor = ({ videoId, start, end }) => `${videoId}_${Math.round(start * 100)}_${Math.round(end * 100)}`;

  const evictSources = () => {
    const idle = [...sources.values()].filter((entry) => entry.state !== 'working' && !entry.pinned && !entry.users);
    const expired = idle.filter((entry) => now() - entry.lastUsed > sourceTtlMs);
    const overflow = Math.max(0, sources.size - expired.length - maxSources);
    const oldest = idle.filter((entry) => !expired.includes(entry)).sort((a, b) => a.lastUsed - b.lastUsed).slice(0, overflow);
    for (const entry of [...expired, ...oldest]) {
      sources.delete(entry.key);
      if (entry.path) rm(entry.path, { force: true }).catch(() => {});
    }
  };

  const ensureSource = (clip, { pinned = false, retry = false, background = false } = {}) => {
    const key = keyFor(clip);
    const existing = sources.get(key);
    const coolingDown = existing?.state === 'failed' && !retry && now() - existing.failedAt < retryAfterMs;
    if (existing && (existing.state !== 'failed' || coolingDown)) {
      existing.lastUsed = now();
      existing.pinned ||= pinned;
      return existing;
    }
    const length = Math.max(clip.end - clip.start, 1);
    const entry = { key, state: 'working', startedAt: now(), lastUsed: now(), expectedMs: 3000 + length * 80, path: null, pinned, users: 0 };
    const output = join(sourceDir, `${key}.mp4`);
    entry.promise = withSlot(() => fetcher.fetchSource({ videoId: clip.videoId, start: clip.start, end: clip.end, output }), { background }).then(
      (path) => {
        entry.state = 'ready';
        entry.path = path;
        entry.lastUsed = now();
        return path;
      },
      (error) => {
        entry.state = 'failed';
        entry.failedAt = now();
        entry.error = error?.code ?? 'failed';
        throw error;
      }
    );
    entry.promise.catch(() => {});
    sources.set(key, entry);
    evictSources();
    return entry;
  };

  const sourceStatus = (entry) => ({
    state: entry.state,
    percent: entry.state === 'ready' ? 100 : entry.state === 'failed' ? 0 : estimatePercent(now() - entry.startedAt, entry.expectedMs)
  });

  const preview = (clip, options) => {
    const entry = ensureSource(clip, options);
    return { ...sourceStatus(entry), path: entry.state === 'ready' ? entry.path : null };
  };

  const evictExports = () => {
    for (const entry of exportsById.values()) {
      if (entry.state !== 'working' && now() - entry.finishedAt > exportTtlMs) {
        exportsById.delete(entry.id);
        rm(entry.dir, { recursive: true, force: true }).catch(() => {});
      }
    }
  };

  const activeFor = (userId) => [...exportsById.values()].filter((entry) => entry.userId === userId && entry.state === 'working').length;

  const exportStatus = (entry) => {
    if (entry.state !== 'working') return { id: entry.id, state: entry.state, stage: entry.stage, percent: entry.state === 'ready' ? 100 : 0, name: entry.name };
    const percent =
      entry.stage === 'footage'
        ? Math.round(sourceStatus(entry.source).percent * SOURCE_SHARE)
        : Math.round(SOURCE_SHARE * 100 + entry.renderRatio * (99 - SOURCE_SHARE * 100));
    return { id: entry.id, state: 'working', stage: entry.stage, percent, name: entry.name };
  };

  const startExport = ({ userId, clip, format, layout, overlay, name }) => {
    evictExports();
    if (activeFor(userId) >= maxActivePerUser) return null;
    const id = randomBytes(12).toString('base64url');
    const source = ensureSource(clip);
    source.users += 1;
    const entry = { id, userId, name, state: 'working', stage: source.state === 'ready' ? 'render' : 'footage', renderRatio: 0, source, dir: join(exportDir, id), finishedAt: 0, path: null };
    exportsById.set(id, entry);

    const work = async () => {
      await mkdir(entry.dir, { recursive: true });
      const input = await source.promise;
      entry.stage = 'render';
      let overlayInput = null;
      if (overlay) {
        await Promise.all(overlay.images.map((buffer, index) => writeFile(join(entry.dir, `${index}.png`), buffer)));
        const list = join(entry.dir, 'captions.ffconcat');
        await writeFile(list, buildConcatList(overlay.timeline, clip.end - clip.start));
        overlayInput = { list, y: overlay.y };
      }
      const output = join(entry.dir, 'clip.mp4');
      await withSlot(() =>
        fetcher.renderClip({
          input,
          output,
          format,
          layout,
          overlay: overlayInput,
          duration: clip.end - clip.start,
          onProgress: (ratio) => {
            entry.renderRatio = Math.max(entry.renderRatio, ratio);
          }
        })
      );
      return output;
    };

    work()
      .then((path) => {
        entry.state = 'ready';
        entry.stage = 'ready';
        entry.path = path;
      })
      .catch((error) => {
        entry.state = 'failed';
        entry.stage = 'failed';
        entry.error = error?.code ?? 'failed';
      })
      .finally(() => {
        entry.finishedAt = now();
        source.users -= 1;
        source.lastUsed = now();
      });
    return exportStatus(entry);
  };

  const getExport = (id, userId) => {
    const entry = exportsById.get(id);
    return entry && entry.userId === userId ? entry : null;
  };

  const warm = (clips, options = {}) => {
    for (const clip of clips) ensureSource(clip, { ...options, background: true });
  };

  const sweep = setInterval(() => {
    evictSources();
    evictExports();
  }, 5 * MINUTE);
  sweep.unref?.();

  return {
    preview,
    warm,
    startExport,
    exportStatus,
    getExport,
    sweep: () => {
      evictSources();
      evictExports();
    },
    close: () => clearInterval(sweep),
    stats: () => ({ sources: sources.size, exports: exportsById.size, active: foreground.running() + backgroundPool.running() })
  };
};
