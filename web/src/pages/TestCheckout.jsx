import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';

import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { money } from '../lib/format.js';
import { PLANS } from '../lib/plans.js';

import Nav from '../components/Nav.jsx';

const TestCheckout = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { refresh } = useAuth();
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState(null);
  const plan = PLANS.find((item) => item.id === params.get('plan'));

  const complete = async () => {
    setIsBusy(true);
    setError(null);
    try {
      const { plan: granted } = await api('/billing/test-complete', { method: 'POST', body: { id: params.get('id') } });
      await refresh();
      navigate(`/app?upgraded=${granted}`, { replace: true });
    } catch (err) {
      setError(err.message);
      setIsBusy(false);
    }
  };

  return (
    <>
      <Nav isApp />
      <main className="auth">
        <div className="auth-card">
          <p className="notice notice-info" style={{ marginBottom: 28 }}>
            <b>Test mode.</b> Stripe keys aren’t set, so no real payment is taken. Add <code>STRIPE_SECRET_KEY</code> to go live.
          </p>
          <h1>{plan ? `ClipHeist ${plan.name}` : 'Checkout'}</h1>
          {plan && (
            <p className="lead">
              {money(plan.price)} {plan.period} · {plan.tagline}
            </p>
          )}
          {error && (
            <p className="notice" role="alert" style={{ marginTop: 18 }}>
              {error}
            </p>
          )}
          <button type="button" className="btn btn-primary btn-lg btn-block" style={{ marginTop: 22 }} onClick={complete} disabled={isBusy || !plan}>
            {isBusy && <span className="spinner" aria-hidden="true" />}
            Complete test payment
          </button>
          <Link to="/pricing" className="btn btn-secondary btn-lg btn-block" style={{ marginTop: 10 }}>
            Cancel
          </Link>
        </div>
      </main>
    </>
  );
};

export default TestCheckout;
