import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';

import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';

import Nav from '../components/Nav.jsx';

const COPY = {
  signup: {
    title: 'Start clipping',
    sub: 'Your first run is free: see your top three clips before you pay.',
    cta: 'Create account',
    switchText: 'Already have an account?',
    switchLink: 'Log in'
  },
  login: {
    title: 'Welcome back',
    sub: 'Log in to see your clips.',
    cta: 'Log in',
    switchText: 'New to ClipHeist?',
    switchLink: 'Create an account'
  }
};

const LAST_LOGIN = /(?:^|;\s*)ch_last_login=(email|google)(?:;|$)/;
export const readLastLogin = () => (typeof document === 'undefined' ? null : document.cookie.match(LAST_LOGIN)?.[1] ?? null);

const GoogleMark = () => (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
    <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
  </svg>
);

const LastUsed = () => <span className="last-used">Last used</span>;

const AuthPage = ({ mode }) => {
  const { user, signIn } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState(params.get('error') === 'google' ? 'Google sign-in did not finish. Try again, or use your email.' : null);
  const [hasGoogle, setHasGoogle] = useState(false);
  const [lastLogin] = useState(readLastLogin);
  const hasContinued = useRef(false);
  const copy = COPY[mode];
  const pendingUrl = params.get('url');
  const pendingPlan = params.get('plan');
  const continueParams = new URLSearchParams(params);
  continueParams.delete('error');
  const query = continueParams.toString();
  const googleNext = pendingUrl || pendingPlan || params.get('next') ? `/${mode}?${query}` : '/app';
  const googleHref = `/api/auth/google?next=${encodeURIComponent(googleNext)}`;

  useEffect(() => {
    let isActive = true;
    api('/auth/providers')
      .then((data) => isActive && setHasGoogle(Boolean(data?.google)))
      .catch(() => null);
    return () => {
      isActive = false;
    };
  }, []);

  // Google sends people back here signed in; pick up the video or plan they came for.
  const hasPending = Boolean(pendingUrl || pendingPlan);
  useEffect(() => {
    if (user && hasPending && !isBusy && !hasContinued.current) {
      hasContinued.current = true;
      setIsBusy(true);
      continueAfterAuth();
    }
  });

  if (user && !isBusy && !hasPending) return <Navigate to="/app" replace />;

  const continueAfterAuth = async () => {
    if (pendingUrl) {
      try {
        const { job } = await api('/jobs', { method: 'POST', body: { url: pendingUrl } });
        navigate(`/app/clips/${job.id}`, { replace: true });
        return;
      } catch {
        navigate(`/app?url=${encodeURIComponent(pendingUrl)}`, { replace: true });
        return;
      }
    }
    if (pendingPlan) {
      try {
        const { url } = await api('/billing/checkout', { method: 'POST', body: { plan: pendingPlan } });
        if (url.startsWith('/')) navigate(url, { replace: true });
        else window.location.assign(url);
        return;
      } catch {
        navigate('/pricing', { replace: true });
        return;
      }
    }
    const next = params.get('next');
    navigate(next && /^\/(?!\/)/.test(next) ? next : '/app', { replace: true });
  };

  const submit = async (event) => {
    event.preventDefault();
    setError(null);
    setIsBusy(true);
    try {
      await signIn(mode, { email, password });
      await continueAfterAuth();
    } catch (err) {
      setError(err.message);
      setIsBusy(false);
    }
  };

  return (
    <>
      <Nav />
      <main className="auth">
        <div className="auth-card">
          <h1>{copy.title}</h1>
          <p className="lead">
            {pendingUrl && mode === 'signup' ? 'One step left. Your clips start right after this.' : copy.sub}
          </p>
          {hasGoogle && (
            <>
              <a className="btn btn-secondary btn-lg btn-block btn-google" href={googleHref}>
                <GoogleMark />
                Continue with Google
                {lastLogin === 'google' && <LastUsed />}
              </a>
              <div className="auth-divider" role="separator">
                <span>or {mode === 'signup' ? 'sign up' : 'log in'} with email</span>
                {lastLogin === 'email' && <LastUsed />}
              </div>
            </>
          )}
          <form className={`form${hasGoogle ? ' form-after-google' : ''}`} onSubmit={submit} noValidate>
            {error && (
              <p className="notice" role="alert">
                {error}
              </p>
            )}
            <div className="field">
              <label htmlFor="email">Email</label>
              <input
                id="email"
                className="input"
                type="email"
                autoComplete="email"
                inputMode="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="password">Password</label>
              <input
                id="password"
                className="input"
                type="password"
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                minLength={8}
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              {mode === 'signup' && <span className="field-hint">At least 8 characters.</span>}
            </div>
            <button type="submit" className="btn btn-primary btn-lg btn-block" disabled={isBusy}>
              {isBusy && <span className="spinner" aria-hidden="true" />}
              {copy.cta}
            </button>
          </form>
          <p className="auth-switch">
            {copy.switchText}{' '}
            <Link to={`/${mode === 'signup' ? 'login' : 'signup'}${query ? `?${query}` : ''}`}>
              {copy.switchLink}
            </Link>
          </p>
        </div>
      </main>
    </>
  );
};

export default AuthPage;
