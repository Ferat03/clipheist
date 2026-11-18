import { useEffect, useRef, useState } from 'react';

import { api } from '../lib/api.js';
import { clock, duration } from '../lib/format.js';

import ClipCard from './ClipCard.jsx';
import DemoModal from './DemoModal.jsx';
import HypeGraph from './HypeGraph.jsx';

const useNearViewport = () => {
  const ref = useRef(null);
  const [isNear, setIsNear] = useState(false);
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === 'undefined') {
      setIsNear(true);
      return undefined;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setIsNear(true);
        observer.disconnect();
      }
    }, { rootMargin: '600px 0px' });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, isNear];
};

const Showcase = () => {
  const [ref, isNear] = useNearViewport();
  const [demo, setDemo] = useState(null);
  const [activeRank, setActiveRank] = useState(null);
  const [openClip, setOpenClip] = useState(null);
  const cardRefs = useRef(new Map());

  useEffect(() => {
    if (!isNear || demo) return undefined;
    const controller = new AbortController();
    api('/demo', { signal: controller.signal })
      .then(setDemo)
      .catch(() => null);
    return () => controller.abort();
  }, [isNear, demo]);

  const select = (rank) => {
    setActiveRank(rank);
    cardRefs.current.get(rank)?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  };

  const topClips = (demo?.clips ?? []).slice(0, 4);

  return (
    <div ref={ref} className="showcase" data-testid="showcase">
      {!demo ? (
        <div className="skeleton" style={{ height: 520, borderRadius: 0 }} />
      ) : (
        <>
          <div className="showcase-head">
            <div className="video-meta">
              {demo.video.thumbnail && <img src={demo.video.thumbnail} alt="" loading="lazy" />}
              <div style={{ minWidth: 0 }}>
                <b>{demo.video.title}</b>
                <span>
                  {demo.video.channel} · {duration(demo.video.duration)} stream
                </span>
              </div>
            </div>
            <div className="stat-row">
              <div>
                <b>{demo.clipCount ?? demo.clips.length}</b>
                <span>clips found</span>
              </div>
              <div>
                <b>{clock(demo.seconds)}</b>
                <span>to analyze</span>
              </div>
            </div>
          </div>
          <div className="showcase-graph">
            <HypeGraph
              timeline={demo.timeline ?? []}
              duration={demo.video.duration}
              clips={demo.clips}
              activeRank={activeRank}
              onSelect={select}
              animateOnView
            />
          </div>
          <div className="showcase-clips">
            {topClips.map((clip) => (
              <ClipCard
                key={clip.rank}
                ref={(node) => (node ? cardRefs.current.set(clip.rank, node) : cardRefs.current.delete(clip.rank))}
                clip={clip}
                videoId={demo.video.id}
                isActive={activeRank === clip.rank}
                onOpen={() => setOpenClip(clip)}
              />
            ))}
          </div>
          {openClip && <DemoModal clip={openClip} onClose={() => setOpenClip(null)} />}
        </>
      )}
    </div>
  );
};

export default Showcase;
