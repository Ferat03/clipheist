import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { api } from '../lib/api.js';
import { count, duration, thumbUrl, watchUrl } from '../lib/format.js';

import ClipCard, { LockedClipCard } from '../components/ClipCard.jsx';
import DownloadButton from '../components/DownloadButton.jsx';
import HypeGraph from '../components/HypeGraph.jsx';
import Icon from '../components/Icon.jsx';
import JobProgress from '../components/JobProgress.jsx';
import Nav from '../components/Nav.jsx';
import { useToast } from '../components/Toast.jsx';

const POLL_MS = 3000;
const isActive = (job) => job && (job.status === 'queued' || job.status === 'running');

const useJob = (id) => {
  const [job, setJob] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let source = null;
    let poller = null;
    const controller = new AbortController();
    // Live updates come over SSE; polling backs it up in case a proxy buffers or drops the stream.
    const startPolling = () => {
      if (poller) return;
      poller = setInterval(() => {
        api(`/jobs/${id}`, { signal: controller.signal })
          .then(({ job: latest }) => {
            setJob(latest);
            if (!isActive(latest)) {
              clearInterval(poller);
              source?.close();
            }
          })
          .catch(() => null);
      }, POLL_MS);
    };
    api(`/jobs/${id}`, { signal: controller.signal })
      .then(({ job: loaded }) => {
        setJob(loaded);
        if (!isActive(loaded)) return;
        startPolling();
        if (typeof EventSource === 'undefined') return;
        source = new EventSource(`/api/jobs/${id}/events`);
        source.onmessage = (event) => {
          const next = JSON.parse(event.data);
          setJob(next);
          if (!isActive(next)) {
            source.close();
            clearInterval(poller);
          }
        };
        source.onerror = () => source.close();
      })
      .catch((err) => err?.name !== 'AbortError' && setError(err));
    return () => {
      controller.abort();
      source?.close();
      clearInterval(poller);
    };
  }, [id]);

  return { job, error };
};

const Shell = ({ children }) => (
  <>
    <Nav isApp />
    <main className="container app">{children}</main>
  </>
);

const JobPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { job, error } = useJob(id);
  const [order, setOrder] = useState('best');
  const [activeRank, setActiveRank] = useState(null);
  const cardRefs = useRef(new Map());
  const [toast, showToast] = useToast();

  const clips = useMemo(() => {
    const list = [...(job?.clips ?? [])];
    if (order === 'time') list.sort((a, b) => (a.locked ? 1 : 0) - (b.locked ? 1 : 0) || (a.start ?? 0) - (b.start ?? 0));
    return list;
  }, [job?.clips, order]);

  if (error) {
    return (
      <Shell>
        <div className="empty">
          <h3>{error.status === 404 ? 'We couldn’t find these clips' : 'Couldn’t load these clips'}</h3>
          <p>{error.message}</p>
          <Link to="/app" className="btn btn-primary" style={{ marginTop: 20 }}>
            Back to dashboard
          </Link>
        </div>
      </Shell>
    );
  }

  const selectClip = (rank) => {
    setActiveRank(rank);
    cardRefs.current.get(rank)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const copyLink = async (clip) => {
    try {
      await navigator.clipboard.writeText(watchUrl(job.videoId, clip.start));
      showToast('Link copied with the timestamp');
    } catch {
      showToast('Couldn’t copy the link. Use the open button instead.');
    }
  };

  const studioPath = (clip) => `/app/clips/${job.id}/${clip.rank}`;

  const clipActions = (clip) => (
    <>
      {job.isTrial ? (
        <Link to="/pricing" className="btn btn-gold btn-sm">
          <Icon name="lock" size={14} /> Unlock download
        </Link>
      ) : (
        <DownloadButton jobId={job.id} clip={clip} onMessage={showToast} />
      )}
      <Link to={studioPath(clip)} className="btn btn-secondary btn-sm btn-icon" aria-label="Add captions" title="Add captions and pick a style">
        <Icon name="captions" size={15} />
      </Link>
      <button type="button" className="btn btn-secondary btn-sm btn-icon" onClick={() => copyLink(clip)} aria-label="Copy timestamped link" title="Copy YouTube link at this moment">
        <Icon name="copy" size={14} />
      </button>
    </>
  );

  return (
    <Shell>
      <Link to="/app" className="back">
        <Icon name="back" size={15} /> All videos
      </Link>

      {!job ? (
        <div className="skeleton" style={{ height: 220 }} />
      ) : (
        <>
          <div className="job-head">
            <img src={job.video?.thumbnail ?? thumbUrl(job.videoId)} alt="" />
            <div style={{ minWidth: 0 }}>
              <h1>{job.video?.title ?? 'Finding your clips'}</h1>
              <p>
                {job.video
                  ? `${job.video.channel} · ${duration(job.video.duration)} ${job.video.wasLive ? 'stream' : 'video'}`
                  : 'Live progress below. You can leave this page; your clips will be waiting.'}
              </p>
            </div>
          </div>

          {isActive(job) && <JobProgress job={job} />}

          {job.status === 'failed' && (
            <div className="progress-card" role="alert">
              <h2 style={{ fontSize: 18, fontWeight: 600 }}>We couldn’t clip this one</h2>
              <p className="muted" style={{ marginTop: 6 }}>
                {job.error}
              </p>
              <button type="button" className="btn btn-primary" style={{ marginTop: 20 }} onClick={() => navigate('/app')}>
                Try another link
              </button>
            </div>
          )}

          {job.status === 'done' && (
            <>
              {job.isTrial && job.lockedCount > 0 && (
                <div className="upsell">
                  <div>
                    <b>We found {count(job.clips.length, 'clip')}. You’re seeing the top 3.</b>
                    <p>Unlock the other {job.lockedCount}, plus MP4 and vertical downloads, with any plan.</p>
                  </div>
                  <Link to="/pricing" className="btn btn-gold">
                    Unlock all clips
                  </Link>
                </div>
              )}

              {clips.length ? (
                <>
                  {job.timeline?.length > 0 && (
                    <section className="result-panel">
                      <div className="result-panel-head">
                        <h2>Hype across the {job.video?.wasLive ? 'stream' : 'video'}</h2>
                        <span className="faint" style={{ fontSize: 13 }}>
                          Top 10 marked · click one to jump to it
                        </span>
                      </div>
                      <HypeGraph timeline={job.timeline} duration={job.video?.duration ?? 0} clips={job.clips} activeRank={activeRank} onSelect={selectClip} />
                    </section>
                  )}
                  <div className="toolbar">
                    <h2>{count(job.clips.length, 'clip')}</h2>
                    <div className="segmented" role="group" aria-label="Sort clips">
                      <button type="button" aria-pressed={order === 'best'} onClick={() => setOrder('best')}>
                        Best first
                      </button>
                      <button type="button" aria-pressed={order === 'time'} onClick={() => setOrder('time')}>
                        Timeline
                      </button>
                    </div>
                  </div>
                  <div className="clip-grid">
                    {clips.map((clip) =>
                      clip.locked ? (
                        <LockedClipCard key={`locked-${clip.rank}`} clip={clip} onUnlock={() => navigate('/pricing')} />
                      ) : (
                        <ClipCard
                          key={clip.rank}
                          ref={(node) => (node ? cardRefs.current.set(clip.rank, node) : cardRefs.current.delete(clip.rank))}
                          clip={clip}
                          videoId={job.videoId}
                          isActive={activeRank === clip.rank}
                          to={studioPath(clip)}
                          actions={clipActions(clip)}
                        />
                      )
                    )}
                  </div>
                </>
              ) : (
                <div className="progress-card">
                  <h2 style={{ fontSize: 18, fontWeight: 600 }}>No standout moments found</h2>
                  <p className="muted" style={{ marginTop: 6 }}>
                    This video doesn’t have enough chat, replay or caption activity yet. Newer uploads gain replay data within a day or two.
                    {job.isTrial ? ' Your free run was not used up.' : ' This one didn’t count against your plan.'}
                  </p>
                </div>
              )}
            </>
          )}
        </>
      )}
      {toast}
    </Shell>
  );
};

export default JobPage;
