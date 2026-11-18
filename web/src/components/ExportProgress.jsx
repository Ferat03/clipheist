import { memo } from 'react';

import Icon from './Icon.jsx';

const ORDER = ['captions', 'footage', 'render', 'ready'];

const STEPS = [
  { id: 'captions', label: 'Captions' },
  { id: 'footage', label: 'Footage' },
  { id: 'render', label: 'Render' },
  { id: 'ready', label: 'Download' }
];

const ExportProgress = ({ exporter, hasCaptions, onAgain }) => {
  if (exporter.phase === 'idle') return null;

  if (exporter.phase === 'failed') {
    return (
      <p className="export-error" role="alert">
        {exporter.error ?? 'Something went wrong. Try again.'}
      </p>
    );
  }

  if (exporter.phase === 'ready') {
    return (
      <div className="export-done" role="status">
        <Icon name="check" size={16} />
        <span>Downloaded. Check your downloads folder.</span>
        <button type="button" className="link-btn" onClick={onAgain}>
          Download again
        </button>
      </div>
    );
  }

  const current = ORDER.indexOf(exporter.phase);
  const steps = STEPS.filter((step) => hasCaptions || step.id !== 'captions');

  return (
    <div className="export-progress" role="status" aria-live="polite">
      <div className="export-progress-top">
        <span>{exporter.label}</span>
        <b>{exporter.percent}%</b>
      </div>
      <div className="progress-bar" aria-hidden="true">
        <div className="progress-fill" style={{ width: `${Math.max(exporter.percent, 3)}%` }} />
      </div>
      <ol className="export-steps">
        {steps.map((step) => {
          const index = ORDER.indexOf(step.id);
          const state = index < current ? 'is-done' : index === current ? 'is-active' : '';
          return (
            <li key={step.id} className={state}>
              {index < current ? <Icon name="check" size={12} /> : <span className="dot" />}
              {step.label}
            </li>
          );
        })}
      </ol>
    </div>
  );
};

export default memo(ExportProgress);
