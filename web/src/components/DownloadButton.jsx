import { memo } from 'react';

import { saveFile, useExport } from '../lib/useExport.js';

import Icon from './Icon.jsx';

const DownloadButton = ({ jobId, clip, onMessage, className = '' }) => {
  const exporter = useExport({ onReady: () => onMessage?.('Your 9:16 clip is downloading.') });
  const isDone = exporter.phase === 'ready';

  const start = () => {
    if (exporter.isBusy) return;
    onMessage?.('Making your 9:16 clip. It downloads on its own in a few seconds.');
    exporter.start({ jobId, rank: clip.rank, format: 'vertical', layout: 'fill', duration: clip.end - clip.start });
  };

  let label = 'Download 9:16';
  if (exporter.isBusy) label = `${exporter.phase === 'render' ? 'Rendering' : 'Getting clip'} ${exporter.percent}%`;
  else if (isDone) label = 'Downloaded';
  else if (exporter.phase === 'failed') label = 'Try again';

  return (
    <button
      type="button"
      className={`btn btn-primary btn-sm download-btn${exporter.isBusy ? ' is-busy' : ''}${isDone ? ' is-done' : ''} ${className}`}
      onClick={isDone ? () => exporter.fileUrl && saveFile(exporter.fileUrl) : start}
      aria-busy={exporter.isBusy}
      title={exporter.phase === 'failed' ? exporter.error : 'Vertical MP4 for TikTok, Shorts and Reels'}
      style={{ '--progress': `${exporter.percent}%` }}>
      <Icon name={isDone ? 'check' : exporter.isBusy ? 'scissors' : 'download'} size={14} />
      <span aria-live="polite">{label}</span>
    </button>
  );
};

export default memo(DownloadButton);
