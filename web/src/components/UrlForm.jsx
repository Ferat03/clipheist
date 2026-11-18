import { useState } from 'react';

import { extractVideoId } from '../lib/youtube.js';

import Icon from './Icon.jsx';

const UrlForm = ({ onSubmit, initialValue = '', cta = 'Find clips', isBusy = false, error: externalError = null, autoFocus = false }) => {
  const [value, setValue] = useState(initialValue);
  const [error, setError] = useState(null);
  const shownError = error ?? externalError;
  const canPaste = typeof navigator !== 'undefined' && !!navigator.clipboard?.readText;

  const submit = (event) => {
    event.preventDefault();
    if (isBusy) return;
    const videoId = extractVideoId(value);
    if (!videoId) {
      setError(value.trim() ? 'That doesn’t look like a YouTube video or stream link.' : 'Paste a YouTube link first.');
      return;
    }
    setError(null);
    onSubmit(value.trim(), videoId);
  };

  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setValue(text.trim());
        setError(null);
      }
    } catch {
      setError('Your browser blocked pasting. Press Ctrl/⌘ + V instead.');
    }
  };

  return (
    <form onSubmit={submit} noValidate>
      <div className={`url-form${shownError ? ' has-error' : ''}`}>
        <label className="url-field">
          <Icon name="link" size={17} />
          <span className="sr-only">YouTube link</span>
          <input
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck="false"
            placeholder="Paste a YouTube video or stream link"
            value={value}
            autoFocus={autoFocus}
            aria-invalid={!!shownError}
            aria-describedby={shownError ? 'url-error' : undefined}
            onChange={(event) => {
              setValue(event.target.value);
              if (error) setError(null);
            }}
          />
          {canPaste && !value && (
            <button type="button" className="paste-btn" onClick={paste}>
              Paste
            </button>
          )}
        </label>
        <button type="submit" className="btn btn-primary btn-lg" disabled={isBusy}>
          {isBusy && <span className="spinner" aria-hidden="true" />}
          {isBusy ? 'Starting…' : cta}
          {!isBusy && <Icon name="arrow" size={17} />}
        </button>
      </div>
      {shownError && (
        <p className="field-error" id="url-error" role="alert">
          {shownError}
        </p>
      )}
    </form>
  );
};

export default UrlForm;
