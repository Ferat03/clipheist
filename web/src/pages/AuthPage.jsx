import { useState } from 'react';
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

const AuthPage = ({ mode }) => {
  const { user, signIn } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState(null);
  const copy = COPY[mode];
  const pendingUrl = params.get('url');
  const pendingPlan = params.get('plan');
  const query = params.toString();

  if (user && !isBusy) return <Navigate to="/app" replace />;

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
          <form className="form" onSubmit={submit} noValidate>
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
