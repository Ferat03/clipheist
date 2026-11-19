import { afterEach, describe, expect, it } from 'vitest';

import { analyzeVideo, listeningPercent, thumbAt } from '../src/engine/pipeline.js';
import { lastChatOffset, toMetadata } from '../src/engine/fetcher.js';
import { toJobView } from '../src/lib/jobView.js';
import { createQueue } from '../src/lib/queue.js';
import { openTestDb } from './db.js';
import { VIDEO_ID, createFakeFetcher } from './helpers.js';

const insertJob = (db, id, { userId = 1, charge = 'trial', status = 'queued' } = {}) =>
  db.run('INSERT INTO jobs (id, user_id, video_id, status, stage, charge, is_trial, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
    id,
    userId,
    VIDEO_ID,
    status,
    status,
    charge,
    charge === 'trial' ? 1 : 0,
    Date.now()
  ]);

const openDbs = [];
afterEach(async () => {
  for (const db of openDbs.splice(0)) await db.close();
});

const openQueueDb = async () => {
  const db = await openTestDb();
  openDbs.push(db);
  await db.run("INSERT INTO users (id, email, pass_hash, trial_used, created_at) VALUES (1, 'q@test.dev', 'h', 1, 0)");
  return db;
};

const setup = async (fetcher = createFakeFetcher()) => {
  const db = await openQueueDb();
  return { db, fetcher, queue: createQueue({ db, fetcher, concurrency: 1 }) };
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 30));

describe('queue', () => {
  it('hands finished results to onDone and survives a throwing hook', async () => {
    const db = await openQueueDb();
    const seen = [];
    const queue = createQueue({
      db,
      fetcher: createFakeFetcher(),
      concurrency: 1,
      onDone: (job, result) => {
        seen.push([job.id, result.clips.length]);
        throw new Error('boom');
      }
    });
    await insertJob(db, 'hook');
    queue.enqueue({ id: 'hook', userId: 1, videoId: VIDEO_ID, charge: 'trial' });
    await queue.idle();
    expect(seen[0][0]).toBe('hook');
    expect(seen[0][1]).toBeGreaterThan(0);
    expect((await db.get('SELECT status FROM jobs WHERE id = ?', ['hook'])).status).toBe('done');
  });

  it('runs jobs and reports stages to subscribers', async () => {
    const { db, queue } = await setup();
    await insertJob(db, 'j1');
    const seen = [];
    queue.subscribe('j1', async () => seen.push((await db.get('SELECT stage FROM jobs WHERE id = ?', ['j1'])).stage));
    queue.enqueue({ id: 'j1', userId: 1, videoId: VIDEO_ID, charge: 'trial' });
    await queue.idle();
    await flush();
    expect(seen).toEqual(expect.arrayContaining(['reading', 'listening', 'scoring', 'done']));
  });

  it('unsubscribes cleanly', async () => {
    const { db, queue } = await setup();
    await insertJob(db, 'j2');
    let calls = 0;
    const unsubscribe = queue.subscribe('j2', () => (calls += 1));
    unsubscribe();
    queue.enqueue({ id: 'j2', userId: 1, videoId: VIDEO_ID, charge: 'trial' });
    await queue.idle();
    expect(calls).toBe(0);
  });

  it('refunds the charge when a job fails', async () => {
    const { db, queue } = await setup(createFakeFetcher({ metadataError: 'unavailable' }));
    await insertJob(db, 'j3');
    queue.enqueue({ id: 'j3', userId: 1, videoId: VIDEO_ID, charge: 'trial' });
    await queue.idle();
    expect((await db.get('SELECT trial_used FROM users WHERE id = 1')).trial_used).toBe(0);
    expect(await db.get('SELECT status, error_code FROM jobs WHERE id = ?', ['j3'])).toEqual({ status: 'failed', error_code: 'unavailable' });
  });

  it('refunds when no clips are found', async () => {
    const fetcher = createFakeFetcher({ heatmap: [] });
    fetcher.getCaptions = async () => null;
    const { db, queue } = await setup(fetcher);
    await insertJob(db, 'j4');
    queue.enqueue({ id: 'j4', userId: 1, videoId: VIDEO_ID, charge: 'trial' });
    await queue.idle();
    expect((await db.get('SELECT status FROM jobs WHERE id = ?', ['j4'])).status).toBe('done');
    expect((await db.get('SELECT trial_used FROM users WHERE id = 1')).trial_used).toBe(0);
  });

  it('respects the concurrency limit', async () => {
    const { db, queue } = await setup(createFakeFetcher({ delay: 20 }));
    for (const id of ['a', 'b', 'c']) await insertJob(db, id);
    ['a', 'b', 'c'].forEach((id) => queue.enqueue({ id, userId: 1, videoId: VIDEO_ID, charge: 'lifetime' }));
    expect(queue.stats().active).toBeLessThanOrEqual(1);
    await queue.idle();
    expect((await db.get("SELECT COUNT(*) AS n FROM jobs WHERE status = 'done'")).n).toBe(3);
  });

  it('resumes jobs interrupted by a restart', async () => {
    const { db, queue } = await setup();
    await insertJob(db, 'r1', { status: 'running', charge: 'lifetime' });
    await insertJob(db, 'r2', { status: 'queued', charge: 'lifetime' });
    expect(await queue.recover()).toBe(2);
    await queue.idle();
    expect((await db.get("SELECT COUNT(*) AS n FROM jobs WHERE status = 'done'")).n).toBe(2);
  });
});

describe('pipeline', () => {
  it('skips chat download for videos that were never live', async () => {
    const fetcher = createFakeFetcher({ liveStatus: 'not_live' });
    fetcher.getMetadata = async () => ({ ...toMetadata({ id: VIDEO_ID, duration: 600, title: 't' }), liveStatus: 'not_live', hasChat: false });
    await analyzeVideo(VIDEO_ID, { fetcher });
    expect(fetcher.calls.chat).toBe(0);
  });

  it('survives caption and chat failures', async () => {
    const fetcher = createFakeFetcher();
    fetcher.getCaptions = async () => {
      throw new Error('boom');
    };
    fetcher.getChat = async () => {
      throw new Error('boom');
    };
    const result = await analyzeVideo(VIDEO_ID, { fetcher });
    expect(result.clips.length).toBeGreaterThan(0);
  });

  it.each(['is_live', 'is_upcoming'])('refuses %s streams', async (liveStatus) => {
    await expect(analyzeVideo(VIDEO_ID, { fetcher: createFakeFetcher({ liveStatus }) })).rejects.toMatchObject({ code: 'live' });
  });

  it('refuses zero-length videos', async () => {
    await expect(analyzeVideo(VIDEO_ID, { fetcher: createFakeFetcher({ duration: 0 }) })).rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('toMetadata', () => {
  it('fills safe defaults', () => {
    expect(toMetadata({})).toMatchObject({ title: 'Untitled video', channel: '', duration: 0, thumbnail: null, liveStatus: 'not_live', heatmap: [], chapters: [], hasChat: false });
  });
  it('reads live flags', () => {
    expect(toMetadata({ was_live: true }).liveStatus).toBe('was_live');
    expect(toMetadata({ is_live: true }).liveStatus).toBe('is_live');
    expect(toMetadata({ live_status: 'post_live' }).liveStatus).toBe('post_live');
  });
  it('detects chat replay', () => expect(toMetadata({ subtitles: { live_chat: [{}] } }).hasChat).toBe(true));
  it('caps long titles', () => expect(toMetadata({ title: 'x'.repeat(1000) }).title).toHaveLength(300));
});

describe('toJobView', () => {
  it('maps error codes to friendly messages', () => {
    expect(toJobView({ id: 'x', video_id: VIDEO_ID, status: 'failed', error_code: 'rate_limited', is_trial: 0 }).error).toMatch(/refunded/);
    expect(toJobView({ id: 'x', video_id: VIDEO_ID, status: 'failed', error_code: 'weird', is_trial: 0 }).error).toMatch(/refunded/);
  });
  it('has no clips before the job finishes', () => {
    expect(toJobView({ id: 'x', video_id: VIDEO_ID, status: 'queued', is_trial: 1 })).toMatchObject({ clips: [], lockedCount: 0, video: null });
  });
});

describe('storyboard frames', () => {
  const board = { rows: 3, columns: 3, fps: 0.1, fragments: ['https://i.ytimg.com/sb/a/M0.jpg', 'https://i.ytimg.com/sb/a/M1.jpg'] };

  it.each([
    [0, 0, 0, 0],
    [15, 0, 1, 0],
    [35, 0, 0, 1],
    [85, 0, 2, 2],
    [95, 1, 0, 0],
    [125, 1, 0, 1],
    [99999, 1, 2, 2]
  ])('at %ds uses sheet %d, col %d, row %d', (seconds, sheet, col, row) => {
    expect(thumbAt(board, seconds)).toEqual({ url: board.fragments[sheet], col, row, columns: 3, rows: 3 });
  });

  it('returns null without a storyboard', () => {
    expect(thumbAt(null, 10)).toBeNull();
    expect(thumbAt({ ...board, fragments: [] }, 10)).toBeNull();
  });

  it('picks the largest storyboard up to 320px from yt-dlp formats', () => {
    const meta = toMetadata({
      formats: [
        { format_note: 'storyboard', width: 160, rows: 5, columns: 5, fps: 0.1, fragments: [{ url: 'https://i.ytimg.com/sb/x/L2.jpg' }] },
        { format_note: 'storyboard', width: 320, rows: 3, columns: 3, fps: 0.1, fragments: [{ url: 'https://i.ytimg.com/sb/x/L3.jpg' }] },
        { format_note: 'storyboard', width: 640, rows: 2, columns: 2, fps: 0.1, fragments: [{ url: 'https://i.ytimg.com/sb/x/L4.jpg' }] },
        { format_note: 'mp4', width: 1920 }
      ]
    });
    expect(meta.storyboard).toEqual({ rows: 3, columns: 3, fps: 0.1, fragments: ['https://i.ytimg.com/sb/x/L3.jpg'] });
  });

  it('ignores storyboards hosted anywhere but YouTube', () => {
    const meta = toMetadata({ formats: [{ format_note: 'storyboard', width: 320, rows: 3, columns: 3, fps: 0.1, fragments: [{ url: 'https://evil.example/x.jpg' }] }] });
    expect(meta.storyboard.fragments).toEqual([]);
  });

  it('has no storyboard when yt-dlp gives none', () => expect(toMetadata({}).storyboard).toBeNull());
});

describe('progress', () => {
  it.each([
    [0, 3600, 12],
    [1800, 3600, 51],
    [3600, 3600, 90],
    [9999, 3600, 90],
    [-5, 3600, 12],
    [10, 0, 12]
  ])('listeningPercent(%d of %d) = %d', (covered, duration, expected) => expect(listeningPercent(covered, duration)).toBe(expected));

  it('reads the last chat offset from a partial file', () => {
    expect(lastChatOffset('{"videoOffsetTimeMsec":"1000"}\n{"videoOffsetTimeMsec":"125500"}\n{"videoOff')).toBe(125.5);
    expect(lastChatOffset('nothing here')).toBeNull();
    expect(lastChatOffset(null)).toBeNull();
  });

  it('reports chat progress while scanning', async () => {
    const fetcher = createFakeFetcher();
    fetcher.getChat = async (_id, { onProgress }) => {
      onProgress(900);
      onProgress(2700);
      return null;
    };
    const updates = [];
    await analyzeVideo(VIDEO_ID, { fetcher, onProgress: (update) => updates.push(update) });
    expect(updates.map((update) => update.stage)).toEqual(['reading', 'listening', 'listening', 'listening', 'scoring']);
    expect(updates[3]).toEqual({ stage: 'listening', percent: 71, detail: 'Scanned 45:00 of 1:00:00 of chat' });
    const percents = updates.map((update) => update.percent);
    expect([...percents].sort((a, b) => a - b)).toEqual(percents);
  });

  it('job views carry progress for every status', () => {
    const base = { id: 'x', video_id: VIDEO_ID, is_trial: 0 };
    expect(toJobView({ ...base, status: 'queued' }).progress).toEqual({ percent: 0, detail: 'Waiting for a free worker' });
    expect(toJobView({ ...base, status: 'running' }, { percent: 40, detail: 'Scanned' }).progress).toEqual({ percent: 40, detail: 'Scanned' });
    expect(toJobView({ ...base, status: 'running' }).progress.percent).toBe(1);
    expect(toJobView({ ...base, status: 'done' }).progress.percent).toBe(100);
    expect(toJobView({ ...base, status: 'failed' }).progress).toBeNull();
  });

  it('keeps progress in memory while running and clears it after', async () => {
    const fetcher = createFakeFetcher({ delay: 40 });
    const { db, queue } = await setup(fetcher);
    await insertJob(db, 'p1');
    queue.enqueue({ id: 'p1', userId: 1, videoId: VIDEO_ID, charge: 'lifetime' });
    expect(queue.progressOf('p1')).toMatchObject({ stage: 'reading' });
    await queue.idle();
    expect(queue.progressOf('p1')).toBeNull();
  });

  it('progress never goes backwards', async () => {
    const fetcher = createFakeFetcher();
    fetcher.getChat = async (_id, { onProgress }) => {
      onProgress(3000);
      onProgress(100);
      return null;
    };
    const { db, queue } = await setup(fetcher);
    await insertJob(db, 'p2');
    const seen = [];
    queue.subscribe('p2', () => seen.push(queue.progressOf('p2')?.percent));
    queue.enqueue({ id: 'p2', userId: 1, videoId: VIDEO_ID, charge: 'lifetime' });
    await queue.idle();
    const numbers = seen.filter((value) => typeof value === 'number');
    expect([...numbers].sort((a, b) => a - b)).toEqual(numbers);
  });
});
