import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { api } from '../lib/api.js';
import { clock } from '../lib/format.js';
import { saveFile, useExport } from '../lib/useExport.js';

import CaptionPicker from '../components/CaptionPicker.jsx';
import ExportProgress from '../components/ExportProgress.jsx';
import Icon from '../components/Icon.jsx';
import Nav from '../components/Nav.jsx';
import PhonePlayer from '../components/PhonePlayer.jsx';
import { useToast } from '../components/Toast.jsx';

const PREFS_KEY = 'clipheist.studio';
const DEFAULT_PREFS = { captions: false, style: 'hype', position: 'bottom', layout: 'fill' };

const readPrefs = () => {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') };
  } catch {
    return DEFAULT_PREFS;
  }
};

const usePrefs = () => {
  const [prefs, setPrefs] = useState(readPrefs);
  const update = useCallback((patch) => {
    setPrefs((current) => {
      const next = { ...current, ...patch };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        // Preferences are a convenience; private mode simply won't remember them.
      }
      return next;
    });
  }, []);
  return [prefs, update];
};

const useClip = (jobId, rank) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError(null);
    api(`/jobs/${jobId}/clips/${rank}`, { signal: controller.signal })
      .then(setData)
      .catch((err) => err?.name !== 'AbortError' && setError(err));
    return () => controller.abort();
  }, [jobId, rank]);
  return { data, error };
};

const Shell = ({ children }) => (
  <>
    <Nav isApp />
    <main className="container app studio-page">{children}</main>
  </>
);

const ClipStudio = () => {
  const { id, rank } = useParams();
  const { data, error } = useClip(id, rank);
  const [prefs, setPrefs] = usePrefs();
  const [format, setFormat] = useState('vertical');
  const [toast, showToast] = useToast();
  const exporter = useExport({ onReady: () => showToast('Your clip is downloading.') });
  const { reset } = exporter;

  const clip = data?.clip;
  const words = useMemo(() => clip?.words ?? [], [clip]);
  const hasWords = words.length > 0;
  const captionsOn = prefs.captions && hasWords;
  const layout = format === 'vertical' ? prefs.layout : 'fill';

  useEffect(() => {
    reset();
  }, [format, layout, captionsOn, prefs.style, prefs.position, rank, reset]);

  if (error) {
    const isLocked = error.status === 402;
    return (
      <Shell>
        <div className="empty">
          <h3>{isLocked ? 'This clip is locked' : 'We couldn’t open this clip'}</h3>
          <p>{error.message}</p>
          <Link to={isLocked ? '/pricing' : `/app/clips/${id}`} className={`btn ${isLocked ? 'btn-gold' : 'btn-primary'}`} style={{ marginTop: 20 }}>
            {isLocked ? 'Unlock every clip' : 'Back to clips'}
          </Link>
        </div>
      </Shell>
    );
  }

  const position = data?.ranks?.indexOf(clip?.rank) ?? -1;
  const previousRank = position > 0 ? data.ranks[position - 1] : null;
  const nextRank = position >= 0 && position < data.ranks.length - 1 ? data.ranks[position + 1] : null;
  const watch = clip ? `https://www.youtube.com/watch?v=${data.videoId}&t=${Math.floor(clip.start)}s` : '#';

  const download = () =>
    exporter.start({
      jobId: id,
      rank: clip.rank,
      format,
      layout,
      duration: clip.end - clip.start,
      captions: captionsOn ? { words, style: prefs.style, position: prefs.position } : null
    });

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(watch);
      showToast('YouTube link copied at this moment');
    } catch {
      showToast('Couldn’t copy the link.');
    }
  };

  const formatName = format === 'wide' ? '16:9' : '9:16';

  return (
    <Shell>
      <div className="studio-top">
        <Link to={`/app/clips/${id}`} className="back">
          <Icon name="back" size={15} /> All clips
        </Link>
        {data && (
          <div className="studio-nav">
            <Link to={previousRank ? `/app/clips/${id}/${previousRank}` : '#'} className="btn btn-secondary btn-sm btn-icon" aria-label="Previous clip" aria-disabled={!previousRank} tabIndex={previousRank ? 0 : -1}>
              <Icon name="chevron-left" size={16} />
            </Link>
            <span className="studio-count">
              {position + 1} / {data.ranks.length}
            </span>
            <Link to={nextRank ? `/app/clips/${id}/${nextRank}` : '#'} className="btn btn-secondary btn-sm btn-icon" aria-label="Next clip" aria-disabled={!nextRank} tabIndex={nextRank ? 0 : -1}>
              <Icon name="chevron" size={16} />
            </Link>
          </div>
        )}
      </div>

      {!clip ? (
        <div className="studio">
          <div className="phone skeleton" />
          <div className="skeleton" style={{ height: 420 }} />
        </div>
      ) : (
        <div className="studio">
          <div className="studio-stage">
            <PhonePlayer
              key={`${id}-${clip.rank}`}
              statusUrl={`/api/jobs/${id}/clips/${clip.rank}/preview`}
              videoUrl={`/api/jobs/${id}/clips/${clip.rank}/preview.mp4`}
              words={words}
              captionStyle={captionsOn ? prefs.style : null}
              position={prefs.position}
              format={format}
              layout={layout}
              label={`Preview of ${clip.title}`}
            />
            <p className="studio-stage-note">This is exactly how your download will look.</p>
          </div>

          <div className="studio-panel">
            <header className="studio-head">
              <div className="studio-badges">
                <span className="chip">#{clip.rank}</span>
                <span className="chip is-pink">Hype {clip.score}</span>
                {(clip.reasons ?? []).map((reason) => (
                  <span key={reason} className="chip">
                    {reason}
                  </span>
                ))}
              </div>
              <h1>{clip.title}</h1>
              <p>
                {clock(clip.start)} to {clock(clip.end)} · {Math.round(clip.end - clip.start)}s · {data.video?.title}
              </p>
            </header>

            <section className="studio-section">
              <div className="studio-row">
                <span className="studio-label">Format</span>
                <div className="segmented" role="group" aria-label="Format">
                  <button type="button" aria-pressed={format === 'vertical'} onClick={() => setFormat('vertical')}>
                    9:16 Shorts
                  </button>
                  <button type="button" aria-pressed={format === 'wide'} onClick={() => setFormat('wide')}>
                    16:9 Original
                  </button>
                </div>
              </div>
              {format === 'vertical' && (
                <div className="studio-row">
                  <span className="studio-label">Framing</span>
                  <div className="segmented" role="group" aria-label="Framing">
                    <button type="button" aria-pressed={layout === 'fill'} onClick={() => setPrefs({ layout: 'fill' })}>
                      Fill screen
                    </button>
                    <button type="button" aria-pressed={layout === 'fit'} onClick={() => setPrefs({ layout: 'fit' })}>
                      Full frame
                    </button>
                  </div>
                </div>
              )}
            </section>

            <CaptionPicker
              enabled={captionsOn}
              onToggle={(value) => setPrefs({ captions: value })}
              styleId={prefs.style}
              onStyle={(value) => setPrefs({ style: value })}
              position={prefs.position}
              onPosition={(value) => setPrefs({ position: value })}
              hasWords={hasWords}
            />

            <section className="studio-export">
              {data.isTrial ? (
                <>
                  <Link to="/pricing" className="btn btn-gold btn-lg btn-block">
                    <Icon name="lock" size={16} /> Unlock {formatName} download
                  </Link>
                  <p className="studio-fine">You can preview and style your free clips. Downloads come with any plan.</p>
                </>
              ) : (
                <>
                  <button type="button" className="btn btn-accent btn-lg btn-block" onClick={download} disabled={exporter.isBusy}>
                    <Icon name="download" size={17} />
                    {exporter.isBusy ? 'Working on it…' : `Download ${formatName} MP4${captionsOn ? ' with captions' : ''}`}
                  </button>
                  <ExportProgress exporter={exporter} hasCaptions={captionsOn} onAgain={() => exporter.fileUrl && saveFile(exporter.fileUrl)} />
                  {exporter.phase === 'idle' && (
                    <p className="studio-fine">
                      {format === 'wide' ? '1920×1080' : '1080×1920'} MP4, ready for {format === 'wide' ? 'YouTube and X' : 'TikTok, Shorts and Reels'}. It downloads on its own when it’s ready.
                    </p>
                  )}
                </>
              )}
              <div className="studio-links">
                <button type="button" className="btn btn-ghost btn-sm" onClick={copyLink}>
                  <Icon name="copy" size={14} /> Copy YouTube link
                </button>
                <a className="btn btn-ghost btn-sm" href={watch} target="_blank" rel="noreferrer">
                  <Icon name="external" size={14} /> Watch on YouTube
                </a>
              </div>
            </section>
          </div>
        </div>
      )}
      {toast}
    </Shell>
  );
};

export default ClipStudio;
