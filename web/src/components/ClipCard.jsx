import { forwardRef, memo } from 'react';
import { Link } from 'react-router-dom';

import { clock, thumbUrl } from '../lib/format.js';

import Icon from './Icon.jsx';

const HOT_REASONS = new Set(['Chat exploded', 'Most replayed']);

const Reasons = ({ reasons }) => (
  <div className="clip-reasons">
    {(reasons ?? []).map((reason) => (
      <span key={reason} className={`reason${HOT_REASONS.has(reason) ? ' is-hot' : ''}`}>
        {reason}
      </span>
    ))}
  </div>
);

export const LockedClipCard = memo(({ clip, onUnlock }) => (
  <article className="clip is-locked" data-testid="locked-clip">
    <div className="clip-media">
      <span className="clip-rank">
        #{clip.rank} <span className="clip-score">{clip.score}</span>
      </span>
      <div className="lock-label">
        <Icon name="lock" size={22} />
        Locked clip
      </div>
    </div>
    <div className="clip-body">
      <Reasons reasons={clip.reasons} />
      <div className="clip-actions">
        <button type="button" className="btn btn-gold btn-sm" onClick={onUnlock}>
          Unlock clip
        </button>
      </div>
    </div>
  </article>
));
LockedClipCard.displayName = 'LockedClipCard';

const ClipFrame = ({ thumb }) => {
  const x = thumb.columns > 1 ? (thumb.col / (thumb.columns - 1)) * 100 : 0;
  const y = thumb.rows > 1 ? (thumb.row / (thumb.rows - 1)) * 100 : 0;
  return (
    <span
      className="clip-frame"
      data-testid="clip-frame"
      style={{
        backgroundImage: `url("${thumb.url}")`,
        backgroundSize: `${thumb.columns * 100}% ${thumb.rows * 100}%`,
        backgroundPosition: `${x}% ${y}%`
      }}
    />
  );
};

const ClipCard = forwardRef(({ clip, videoId, actions = null, isActive = false, to = null, onOpen = null }, ref) => {
  const length = Math.max(0, Math.round(clip.end - clip.start));
  const cover = (
    <>
      <img src={thumbUrl(videoId)} alt="" loading="lazy" decoding="async" />
      {clip.thumb && <ClipFrame thumb={clip.thumb} />}
      <span className="clip-play" aria-hidden="true">
        <span>
          <Icon name="play" size={18} />
        </span>
        <em>Preview{clip.hasWords !== false ? ' & captions' : ''}</em>
      </span>
      <span className="clip-rank">
        #{clip.rank} <span className="clip-score">{clip.score}</span>
      </span>
      <span className="clip-time">
        {clock(clip.start)} · {length}s
      </span>
    </>
  );

  return (
    <article ref={ref} className={`clip${isActive ? ' is-active' : ''}`} data-testid="clip">
      {to ? (
        <Link to={to} className="clip-media" aria-label={`Open clip: ${clip.title}`}>
          {cover}
        </Link>
      ) : (
        <button type="button" className="clip-media" onClick={onOpen} aria-label={`Play clip: ${clip.title}`}>
          {cover}
        </button>
      )}
      <div className="clip-body">
        <h3 className="clip-title">{to ? <Link to={to}>{clip.title}</Link> : clip.title}</h3>
        <Reasons reasons={clip.reasons} />
        {actions && <div className="clip-actions">{actions}</div>}
      </div>
    </article>
  );
});
ClipCard.displayName = 'ClipCard';

export default memo(ClipCard);
