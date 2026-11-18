import { TRIAL_VISIBLE_CLIPS } from './plans.js';

export const ERROR_MESSAGES = {
  live: 'This stream is still live. Paste it again once it ends and the VOD is up.',
  private: 'This video is private or members-only, so we can’t read it.',
  unavailable: 'This video isn’t available. Check the link and try again.',
  too_long: 'Videos and streams up to 12 hours are supported.',
  rate_limited: 'YouTube is busy right now. Your credit was refunded; try again in a minute.',
  timeout: 'YouTube took too long to answer. Your credit was refunded; try again.',
  failed: 'Something went wrong reading this video. Your credit was refunded.'
};

const lockClip = (clip) => ({ rank: clip.rank, score: clip.score, reasons: clip.reasons, locked: true });

const listClip = ({ words, ...clip }) => ({ ...clip, hasWords: Array.isArray(words) ? words.length > 0 : null });

const progressFor = (row, live) => {
  if (row.status === 'done') return { percent: 100, detail: 'Done' };
  if (row.status === 'queued') return { percent: 0, detail: 'Waiting for a free worker' };
  if (row.status === 'running') return { percent: live?.percent ?? 1, detail: live?.detail ?? 'Starting' };
  return null;
};

export const toJobView = (row, live = null) => {
  const result = row.result_json ? JSON.parse(row.result_json) : null;
  const clips = Array.isArray(result?.clips) ? result.clips.map(listClip) : [];
  const visible = row.is_trial ? clips.map((clip, index) => (index < TRIAL_VISIBLE_CLIPS ? clip : lockClip(clip))) : clips;
  return {
    id: row.id,
    videoId: row.video_id,
    status: row.status,
    stage: row.stage,
    error: row.error_code ? (ERROR_MESSAGES[row.error_code] ?? ERROR_MESSAGES.failed) : null,
    isTrial: !!row.is_trial,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
    video: result?.video ?? null,
    signals: result?.signals ?? [],
    timeline: Array.isArray(result?.timeline) ? result.timeline : [],
    progress: progressFor(row, live),
    clips: visible,
    lockedCount: visible.filter((clip) => clip.locked).length
  };
};

export const toJobSummary = (row) => {
  const view = toJobView(row);
  return { ...view, clips: undefined, timeline: undefined, clipCount: view.clips.length };
};
