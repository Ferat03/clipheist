import { memo, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { CAPTION_STYLES } from '../lib/captions.js';

import Icon from './Icon.jsx';
import PhonePlayer from './PhonePlayer.jsx';

const DemoModal = ({ clip, onClose }) => {
  const [styleId, setStyleId] = useState('hype');

  useEffect(() => {
    const onKey = (event) => event.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose]);

  const hasWords = (clip.words ?? []).length > 0;

  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div className="demo-modal" role="dialog" aria-modal="true" aria-label={clip.title} onClick={(event) => event.stopPropagation()}>
        <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
          <Icon name="close" size={18} />
        </button>
        <PhonePlayer
          statusUrl={`/api/demo/clips/${clip.rank}/preview`}
          videoUrl={`/api/demo/clips/${clip.rank}/preview.mp4`}
          words={clip.words ?? []}
          captionStyle={hasWords ? styleId : null}
          label={`Preview of ${clip.title}`}
        />
        <div className="demo-modal-side">
          <span className="chip is-pink">Clip #{clip.rank} · Hype {clip.score}</span>
          <h3>{clip.title}</h3>
          {hasWords && (
            <>
              <p className="studio-label">Try a caption style</p>
              <div className="demo-styles" role="radiogroup" aria-label="Caption style">
                {CAPTION_STYLES.map((style) => (
                  <button key={style.id} type="button" role="radio" aria-checked={styleId === style.id} onClick={() => setStyleId(style.id)}>
                    {style.name}
                  </button>
                ))}
              </div>
            </>
          )}
          <p className="muted">Every clip downloads as a 9:16 MP4 with your captions burned in, ready to post.</p>
          <Link to="/signup" className="btn btn-accent btn-block">
            Clip your own stream free <Icon name="arrow" size={16} />
          </Link>
        </div>
      </div>
    </div>
  );
};

export default memo(DemoModal);
