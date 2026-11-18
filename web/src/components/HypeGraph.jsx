import { memo, useEffect, useMemo, useRef, useState } from 'react';

import { clock } from '../lib/format.js';

const WIDTH = 1000;

const buildPaths = (timeline, height) => {
  const points = timeline.length > 1 ? timeline : [0, 0];
  const last = points.length - 1;
  const coords = points.map((value, index) => [
    (index / last) * WIDTH,
    height - Math.min(Math.max(Number(value) || 0, 0), 1) * (height - 6)
  ]);
  const line = coords.map(([x, y], index) => `${index ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
  return { line, area: `${line}L${WIDTH},${height}L0,${height}Z` };
};

const valueAt = (timeline, ratio) => {
  if (!timeline.length) return 0;
  const index = Math.min(timeline.length - 1, Math.max(0, Math.round(ratio * (timeline.length - 1))));
  return Number(timeline[index]) || 0;
};

const MIN_GAP = 0.03;

export const MAX_PINS = 10;
const MAX_LEVEL = 3;

export const stackPins = (clips, duration, timeline, height, maxPins = MAX_PINS) => {
  const lastAtLevel = [];
  return clips
    .filter((clip) => !clip.locked && Number.isFinite(clip.peak ?? clip.start) && clip.rank <= maxPins)
    .map((clip) => {
      const moment = clip.peak ?? (clip.start + clip.end) / 2;
      const ratio = duration > 0 ? Math.min(Math.max(moment / duration, 0), 1) : 0;
      return { clip, ratio, top: 1 - valueAt(timeline, ratio) * ((height - 6) / height) };
    })
    .sort((a, b) => a.ratio - b.ratio || a.clip.rank - b.clip.rank)
    .map((pin) => {
      let level = 0;
      while (level < MAX_LEVEL && lastAtLevel[level] !== undefined && pin.ratio - lastAtLevel[level].ratio < MIN_GAP) level += 1;
      const anchor = level ? Math.min(pin.top, lastAtLevel[0].anchor) : pin.top;
      lastAtLevel[level] = { ratio: pin.ratio, anchor };
      if (level) lastAtLevel[0] = { ...lastAtLevel[0], anchor: Math.min(lastAtLevel[0].anchor, anchor) };
      return { ...pin, level, anchor };
    });
};

const useInView = (enabled) => {
  const ref = useRef(null);
  const [inView, setInView] = useState(!enabled);
  useEffect(() => {
    if (!enabled || !ref.current || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return undefined;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setInView(true);
        observer.disconnect();
      }
    }, { threshold: 0.35 });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [enabled]);
  return [ref, inView];
};

const HypeGraph = ({ timeline = [], duration = 0, clips = [], activeRank = null, onSelect, height = 150, animateOnView = false }) => {
  const [ref, inView] = useInView(animateOnView);
  const { line, area } = useMemo(() => buildPaths(timeline, height), [timeline, height]);
  const pins = useMemo(() => stackPins(clips, duration, timeline, height), [clips, duration, timeline, height]);

  if (!timeline.length) return null;
  const marks = [0, 0.25, 0.5, 0.75, 1];
  const headroom = pins.length ? Math.max(...pins.map((pin) => pin.level)) * 26 + 30 : 0;

  return (
    <div
      ref={ref}
      className={`hype${animateOnView && inView ? ' is-drawing' : ''}`}
      style={{ paddingTop: headroom, opacity: animateOnView && !inView ? 0 : undefined }}
      data-testid="hype-graph">
      <svg viewBox={`0 0 ${WIDTH} ${height}`} preserveAspectRatio="none" role="img" aria-label="Hype over the length of the video">
        <defs>
          <linearGradient id="hype-stroke" x1="0" x2="1">
            <stop offset="0" stopColor="#ff2d8a" />
            <stop offset="1" stopColor="#ffb347" />
          </linearGradient>
          <linearGradient id="hype-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#ff2d8a" stopOpacity="0.32" />
            <stop offset="1" stopColor="#ff2d8a" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((y) => (
          <line key={y} x1="0" x2={WIDTH} y1={height * y} y2={height * y} stroke="#222228" strokeDasharray="3 6" vectorEffect="non-scaling-stroke" />
        ))}
        <path className="hype-area" d={area} fill="url(#hype-fill)" />
        <path className="hype-line" d={line} pathLength="1" />
      </svg>
      <div className="hype-pins" style={{ top: headroom }}>
        {pins.map(({ clip, ratio, anchor, level }, index) => (
          <button
            key={clip.rank}
            type="button"
            className={`hype-pin${activeRank === clip.rank ? ' is-active' : ''}`}
            style={{
              left: `${Math.min(Math.max(ratio, 0.012), 0.988) * 100}%`,
              top: `calc(${Math.max(anchor * 100, 14)}% - ${level * 26}px)`,
              '--stem': `${10 + level * 26}px`,
              animationDelay: `${1.1 + index * 0.08}s`
            }}
            onClick={() => onSelect?.(clip.rank)}
            aria-label={`Clip ${clip.rank} at ${clock(clip.start)}`}
            title={`${clip.title} · ${clock(clip.start)}`}>
            {clip.rank}
          </button>
        ))}
      </div>
      <div className="hype-axis" aria-hidden="true">
        {marks.map((mark) => (
          <span key={mark}>{clock(mark * duration)}</span>
        ))}
      </div>
    </div>
  );
};

export default memo(HypeGraph);
