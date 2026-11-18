import { memo } from 'react';

import { CAPTION_STYLES, POSITIONS } from '../lib/captions.js';

const SAMPLE = ['NO', 'WAY', 'BRO'];

const sampleStyle = (style) => ({
  fontFamily: `"${style.font}", "Arial Black", sans-serif`,
  fontWeight: style.weight,
  textTransform: style.upper ? 'uppercase' : 'none',
  color: style.fill,
  WebkitTextStroke: style.stroke && style.strokeWidth ? `${Math.max(1, style.strokeWidth * 6)}px ${style.stroke}` : undefined,
  paintOrder: 'stroke fill',
  textShadow: style.glow ? `0 0 10px ${style.glow}, 0 0 2px ${style.glow}` : undefined
});

const Sample = ({ style }) => {
  const words = style.maxWords === 1 ? ['WAY'] : style.upper ? SAMPLE : ['No', 'way', 'bro'];
  const activeIndex = style.maxWords === 1 ? 0 : 1;
  return (
    <span className={`caption-sample${style.box ? ' has-box' : ''}`} style={sampleStyle(style)} aria-hidden="true">
      {words.map((word, index) => {
        const isActive = index === activeIndex;
        let color = style.fill;
        if (style.cycle) color = style.cycle[1];
        else if (isActive && style.active) color = style.active;
        else if (index > activeIndex && style.upcoming) color = style.upcoming;
        return (
          <span key={word} className={isActive && style.activeBox ? 'is-boxed' : undefined} style={{ color, background: isActive && style.activeBox ? style.activeBox : undefined }}>
            {word}
          </span>
        );
      })}
    </span>
  );
};

const CaptionPicker = ({ enabled, onToggle, styleId, onStyle, position, onPosition, hasWords }) => (
  <section className="studio-section">
    <div className="studio-section-head">
      <div>
        <h2>Captions</h2>
        <p>{hasWords ? 'Word-by-word, timed to the voice.' : 'This clip has no spoken words to caption.'}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label="Captions"
        className="switch"
        disabled={!hasWords}
        onClick={() => onToggle(!enabled)}>
        <span />
      </button>
    </div>
    {enabled && hasWords && (
      <>
        <div className="caption-styles" role="radiogroup" aria-label="Caption style">
          {CAPTION_STYLES.map((style) => (
            <button
              key={style.id}
              type="button"
              role="radio"
              aria-checked={styleId === style.id}
              className="caption-style"
              onClick={() => onStyle(style.id)}>
              <span className="caption-style-preview">
                <Sample style={style} />
              </span>
              <b>{style.name}</b>
              <small>{style.hint}</small>
            </button>
          ))}
        </div>
        <div className="studio-row">
          <span className="studio-label">Position</span>
          <div className="segmented" role="group" aria-label="Caption position">
            {POSITIONS.map((item) => (
              <button key={item.id} type="button" aria-pressed={position === item.id} onClick={() => onPosition(item.id)}>
                {item.name}
              </button>
            ))}
          </div>
        </div>
      </>
    )}
  </section>
);

export default memo(CaptionPicker);
