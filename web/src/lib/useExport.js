import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { api } from './api.js';
import { buildCaptionOverlay } from './captions.js';

const POLL_MS = 700;

export const STAGE_LABELS = {
  captions: 'Styling captions',
  footage: 'Grabbing the footage',
  render: 'Rendering your video',
  ready: 'Downloaded'
};

export const saveFile = (url) => {
  const link = document.createElement('a');
  link.href = url;
  link.rel = 'noopener';
  link.download = '';
  document.body.appendChild(link);
  link.click();
  link.remove();
};

const IDLE = { phase: 'idle', percent: 0, error: null, fileUrl: null };

export const useExport = ({ onReady } = {}) => {
  const navigate = useNavigate();
  const [state, setState] = useState(IDLE);
  const alive = useRef(true);
  const timer = useRef(null);
  const readyRef = useRef(onReady);
  readyRef.current = onReady;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      clearTimeout(timer.current);
    };
  }, []);

  const set = (next) => alive.current && setState(next);

  const poll = useCallback(
    async (id) => {
      try {
        const { export: current } = await api(`/exports/${id}`);
        if (current.state === 'working') {
          set({ phase: current.stage, percent: current.percent, error: null, fileUrl: null });
          timer.current = setTimeout(() => poll(id), POLL_MS);
          return;
        }
        if (current.state === 'failed') {
          set({ ...IDLE, phase: 'failed', error: current.error });
          return;
        }
        const fileUrl = `/api/exports/${id}/file`;
        set({ phase: 'ready', percent: 100, error: null, fileUrl });
        saveFile(fileUrl);
        readyRef.current?.();
      } catch (error) {
        set({ ...IDLE, phase: 'failed', error: error.message });
      }
    },
    []
  );

  const start = useCallback(
    async ({ jobId, rank, format = 'vertical', layout = 'fill', captions = null, duration }) => {
      clearTimeout(timer.current);
      try {
        let overlay = null;
        if (captions?.words?.length) {
          set({ phase: 'captions', percent: 0, error: null, fileUrl: null });
          overlay = await buildCaptionOverlay({
            words: captions.words,
            styleId: captions.style,
            positionId: captions.position,
            format,
            duration,
            onProgress: (percent) => set({ phase: 'captions', percent: Math.round(percent * 0.1), error: null, fileUrl: null })
          });
        }
        set({ phase: 'footage', percent: overlay ? 10 : 2, error: null, fileUrl: null });
        const { export: started } = await api(`/jobs/${jobId}/clips/${rank}/exports`, {
          method: 'POST',
          body: { format, layout, captions: overlay }
        });
        poll(started.id);
      } catch (error) {
        if (error?.code === 'upgrade') {
          navigate('/pricing');
          return;
        }
        set({ ...IDLE, phase: 'failed', error: error?.message ?? 'Couldn’t start this download.' });
      }
    },
    [navigate, poll]
  );

  const reset = useCallback(() => {
    clearTimeout(timer.current);
    set(IDLE);
  }, []);

  const isBusy = !['idle', 'ready', 'failed'].includes(state.phase);
  return { ...state, isBusy, label: STAGE_LABELS[state.phase] ?? null, start, reset };
};
