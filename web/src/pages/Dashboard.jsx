import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { count, duration, thumbUrl, timeAgo } from '../lib/format.js';
import { PLANS } from '../lib/plans.js';

import Nav from '../components/Nav.jsx';
import UrlForm from '../components/UrlForm.jsx';
import { useToast } from '../components/Toast.jsx';

const STATUS_TEXT = { queued: 'Queued', running: 'Finding clips', done: 'Ready', failed: 'Failed' };

const Run = ({ job }) => (
  <Link className="run" to={`/app/clips/${job.id}`}>
    <img src={job.video?.thumbnail ?? thumbUrl(job.videoId)} alt="" loading="lazy" decoding="async" />
    <div style={{ minWidth: 0 }}>
      <h3>{job.video?.title ?? 'Reading video…'}</h3>
      <p>
        {job.status === 'done' && `${count(job.clipCount, 'clip')} · `}
        {job.video?.duration ? `${duration(job.video.duration)} · ` : ''}
        {timeAgo(job.createdAt)}
      </p>
    </div>
    <span className={`status is-${job.status}`}>
      <span className="status-dot" />
      {STATUS_TEXT[job.status] ?? job.status}
    </span>
  </Link>
);

const ManageBilling = () => {
  const [isBusy, setIsBusy] = useState(false);
  const [toast, showToast] = useToast();
  const open = async () => {
    setIsBusy(true);
    try {
      const { url } = await api('/billing/portal', { method: 'POST' });
      window.location.assign(url);
    } catch (err) {
      showToast(err.message);
      setIsBusy(false);
    }
  };
  return (
    <>
      <button type="button" className="btn btn-ghost btn-sm" onClick={open} disabled={isBusy}>
        Manage billing
      </button>
      {toast}
    </>
  );
};

const PlanLine = ({ access, canManageBilling }) => {
  if (!access) return null;
  if (access.plan === 'lifetime')
    return (
      <div className="plan-line">
        <span>
          <b>Lifetime</b> · unlimited videos
        </span>
        {canManageBilling && <ManageBilling />}
      </div>
    );
  if (access.isPaid)
    return (
      <div className="plan-line">
        <span>
          <b>{access.remaining}</b> {access.remaining === 1 ? 'video' : 'videos'} left on {PLANS.find((plan) => plan.id === access.plan)?.name ?? 'your plan'}
        </span>
        {canManageBilling && <ManageBilling />}
        <Link to="/pricing" className="btn btn-secondary btn-sm">
          Get more
        </Link>
      </div>
    );
  return (
    <div className="plan-line is-upsell">
      <span>
        {access.canRun ? (
          <>
            <b>Your first run is free.</b> See the top 3 clips from any video.
          </>
        ) : (
          <>
            <b>You’ve used your free run.</b> Unlock every clip and downloads from $4.
          </>
        )}
      </span>
      <Link to="/pricing" className="btn btn-gold btn-sm">
        See plans
      </Link>
    </div>
  );
};

const Dashboard = () => {
  const { user, refresh } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [jobs, setJobs] = useState(null);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState(null);
  const [toast, showToast] = useToast();

  useEffect(() => {
    const controller = new AbortController();
    api('/jobs', { signal: controller.signal })
      .then((data) => setJobs(data.jobs))
      .catch((err) => err?.name !== 'AbortError' && setJobs([]));
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const upgraded = params.get('upgraded');
    if (!upgraded) return;
    refresh();
    showToast(`You’re on ${PLANS.find((plan) => plan.id === upgraded)?.name ?? 'your new plan'}. Happy clipping.`);
    params.delete('upgraded');
    setParams(params, { replace: true });
  }, []);

  const start = async (url) => {
    setIsBusy(true);
    setError(null);
    try {
      const { job } = await api('/jobs', { method: 'POST', body: { url } });
      refresh();
      navigate(`/app/clips/${job.id}`);
    } catch (err) {
      if (err.code === 'upgrade') navigate('/pricing');
      else setError(err.message);
      setIsBusy(false);
    }
  };

  return (
    <>
      <Nav isApp />
      <main className="container narrow app">
        <h1 className="app-title">What are we clipping?</h1>
        <div style={{ marginTop: 24 }}>
          <UrlForm onSubmit={start} isBusy={isBusy} error={error} initialValue={params.get('url') ?? ''} autoFocus />
        </div>
        <PlanLine access={user?.access} canManageBilling={user?.canManageBilling} />

        <div className="list-head">
          <h2>Your videos</h2>
          {jobs?.length > 0 && <span className="faint" style={{ fontSize: 13 }}>{count(jobs.length, 'run')}</span>}
        </div>
        {jobs === null ? (
          <div style={{ display: 'grid', gap: 10 }}>
            {[0, 1, 2].map((key) => (
              <div key={key} className="skeleton" style={{ height: 66 }} />
            ))}
          </div>
        ) : jobs.length ? (
          <div className="runs">
            {jobs.map((job) => (
              <Run key={job.id} job={job} />
            ))}
          </div>
        ) : (
          <div className="empty runs">
            <h3>No clips yet</h3>
            <p>Paste a YouTube link above. Long GTA streams are where it shines.</p>
          </div>
        )}
      </main>
      {toast}
    </>
  );
};

export default Dashboard;
