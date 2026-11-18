import { useEffect, useRef, useState } from 'react';

import Icon from './Icon.jsx';

const STEPS = [
  ['reading', 'Read video'],
  ['listening', 'Scan chat and replays'],
  ['scoring', 'Rank moments'],
  ['done', 'Clips ready']
];
const ORDER = { queued: -1, reading: 0, listening: 1, scoring: 2, done: 3 };

export const formatEta = (seconds) => {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  if (seconds < 10) return 'a few seconds left';
  if (seconds < 60) return `about ${Math.round(seconds / 5) * 5}s left`;
  const minutes = Math.round(seconds / 60);
  return `about ${minutes} min left`;
};

export const useEta = (percent, now = () => Date.now()) => {
  const first = useRef(null);
  const [eta, setEta] = useState(null);
  useEffect(() => {
    if (!Number.isFinite(percent) || percent <= 0 || percent >= 100) return;
    if (!first.current) {
      first.current = { at: now(), percent };
      return;
    }
    const gained = percent - first.current.percent;
    const elapsed = (now() - first.current.at) / 1000;
    if (gained >= 4 && elapsed >= 2) setEta(formatEta((elapsed / gained) * (100 - percent)));
  }, [percent]);
  return eta;
};

const JobProgress = ({ job }) => {
  const percent = Math.min(Math.max(job.progress?.percent ?? 0, 0), 100);
  const current = ORDER[job.stage] ?? -1;
  const eta = useEta(percent);
  const isQueued = job.status === 'queued';

  return (
    <section className="progress-card" aria-live="polite" data-testid="job-progress">
      <div className="progress-top">
        <div className="progress-percent mono" aria-label={`${percent} percent done`}>
          {percent}
          <small>%</small>
        </div>
        <div className="progress-eta">
          <b>{isQueued ? 'In queue' : eta ?? 'Estimating…'}</b>
          {job.video?.duration ? 'Long streams take a minute or two' : 'You can leave this page'}
        </div>
      </div>
      <div
        className="progress-bar"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-label="Clip finding progress">
        <div className="progress-fill" style={{ width: `${Math.max(percent, 2)}%` }} />
      </div>
      <p className="progress-detail">{job.progress?.detail ?? 'Starting'}</p>
      <div className="progress-steps">
        {STEPS.map(([id, label], index) => {
          const state = index < current ? 'is-done' : index === current ? 'is-active' : '';
          return (
            <span key={id} className={state}>
              {state === 'is-done' ? <Icon name="check" size={14} /> : <i className="step-dot" />}
              {label}
            </span>
          );
        })}
      </div>
    </section>
  );
};

export default JobProgress;
