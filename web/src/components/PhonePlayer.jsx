import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { OUTPUT, bandFor, captionAt, drawCaption, loadCaptionFonts, paginate, styleById, toWords, unitFor } from '../lib/captions.js';
import { clock } from '../lib/format.js';

import Icon from './Icon.jsx';

const POLL_MS = 800;

export const usePreview = (statusUrl) => {
  const [status, setStatus] = useState({ state: 'working', percent: 0, error: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!statusUrl) return undefined;
    let timer = null;
    let cancelled = false;
    setStatus({ state: 'working', percent: 0, error: null });
    const poll = async (retry) => {
      try {
        const response = await fetch(`${statusUrl}${retry ? '?retry=1' : ''}`, { credentials: 'same-origin' });
        const data = await response.json().catch(() => ({}));
        if (cancelled) return;
        if (!response.ok) {
          setStatus({ state: 'failed', percent: 0, error: data.error ?? 'Couldn’t load this clip.' });
          return;
        }
        setStatus({ state: data.state, percent: data.percent ?? 0, error: data.error ?? null });
        if (data.state === 'working') timer = setTimeout(() => poll(false), POLL_MS);
      } catch {
        if (!cancelled) timer = setTimeout(() => poll(false), POLL_MS * 2);
      }
    };
    poll(attempt > 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [statusUrl, attempt]);

  return [status, () => setAttempt((value) => value + 1)];
};

const PREVIEW_WIDTH = 540;

const PhonePlayer = ({ statusUrl, videoUrl, words = [], captionStyle = null, position = 'bottom', format = 'vertical', layout = 'fill', poster = null, label = 'Clip preview' }) => {
  const [status, retry] = usePreview(statusUrl);
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const backdropRef = useRef(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(true);
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(0);
  const [fontsReady, setFontsReady] = useState(0);

  const style = captionStyle ? styleById(captionStyle) : null;
  const pages = useMemo(() => (style ? paginate(toWords(words), style) : []), [words, style]);
  const output = OUTPUT[format] ?? OUTPUT.vertical;
  const scale = (format === 'wide' ? 960 : PREVIEW_WIDTH) / output.width;
  const band = useMemo(() => bandFor(format, position), [format, position]);
  const isReady = status.state === 'ready';
  const showBackdrop = format === 'vertical' && layout === 'fit';

  useEffect(() => {
    if (!style) return;
    let alive = true;
    loadCaptionFonts(style).then(() => alive && setFontsReady((value) => value + 1));
    return () => {
      alive = false;
    };
  }, [style]);

  const paint = useCallback(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext?.('2d');
    if (ctx) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (style && video) {
        ctx.setTransform(scale, 0, 0, scale, 0, band.y * scale);
        drawCaption(ctx, band, captionAt(pages, video.currentTime), style, unitFor(output));
      }
    }
    const backdrop = backdropRef.current?.getContext?.('2d');
    if (showBackdrop && backdrop && video?.readyState >= 2) backdrop.drawImage(video, 0, 0, backdropRef.current.width, backdropRef.current.height);
  }, [style, pages, band, scale, output, showBackdrop]);

  useEffect(() => {
    if (!isReady) return undefined;
    let frame = 0;
    const loop = () => {
      paint();
      const video = videoRef.current;
      if (video) setTime(video.currentTime);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [isReady, paint, fontsReady]);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) video.play().catch(() => null);
    else video.pause();
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    setIsMuted(video.muted);
    if (!video.muted && video.paused) video.play().catch(() => null);
  };

  const seek = (event) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = Number(event.target.value);
    setTime(video.currentTime);
  };

  const fitClass = format === 'wide' || layout === 'fit' ? ' is-contain' : '';

  return (
    <div className={`phone${format === 'wide' ? ' is-wide' : ''}`} aria-label={label}>
      {showBackdrop && <canvas ref={backdropRef} className="phone-backdrop" width={36} height={64} aria-hidden="true" />}
      {poster && !isReady && <span className="phone-poster" style={poster} aria-hidden="true" />}

      {isReady ? (
        <>
          <video
            ref={videoRef}
            className={`phone-video${fitClass}`}
            src={videoUrl}
            autoPlay
            muted
            loop
            playsInline
            preload="auto"
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onLoadedMetadata={(event) => setLength(event.currentTarget.duration || 0)}
            onClick={togglePlay}
          />
          <canvas ref={canvasRef} className="phone-captions" width={Math.round(output.width * scale)} height={Math.round(output.height * scale)} aria-hidden="true" />
          {isMuted && (
            <button type="button" className="phone-sound" onClick={toggleMute}>
              <Icon name="volume-off" size={14} /> Tap for sound
            </button>
          )}
          <div className="phone-controls">
            <button type="button" className="phone-btn" onClick={togglePlay} aria-label={isPlaying ? 'Pause' : 'Play'}>
              <Icon name={isPlaying ? 'pause' : 'play'} size={16} />
            </button>
            <input
              type="range"
              className="phone-scrub"
              min="0"
              max={length || 0}
              step="0.05"
              value={Math.min(time, length || 0)}
              onChange={seek}
              aria-label="Seek"
              style={{ '--progress': `${length ? (time / length) * 100 : 0}%` }}
            />
            <span className="phone-time">
              {clock(time)} / {clock(length)}
            </span>
            <button type="button" className="phone-btn" onClick={toggleMute} aria-label={isMuted ? 'Unmute' : 'Mute'}>
              <Icon name={isMuted ? 'volume-off' : 'volume'} size={16} />
            </button>
          </div>
        </>
      ) : (
        <div className="phone-loading" role="status">
          {status.state === 'failed' ? (
            <>
              <p>{status.error}</p>
              <button type="button" className="btn btn-primary btn-sm" onClick={retry}>
                Try again
              </button>
            </>
          ) : (
            <>
              <span className="phone-loading-label">Loading clip</span>
              <span className="phone-loading-bar" aria-hidden="true">
                <span style={{ width: `${Math.max(status.percent, 4)}%` }} />
              </span>
              <span className="phone-loading-percent" aria-label={`${status.percent} percent loaded`}>
                {status.percent}%
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default memo(PhonePlayer);
