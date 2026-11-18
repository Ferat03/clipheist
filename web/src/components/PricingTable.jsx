import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { api } from '../lib/api.js';
import { useAuth } from '../lib/auth.jsx';
import { money } from '../lib/format.js';
import { PLANS } from '../lib/plans.js';

import Icon from './Icon.jsx';

const BUTTON = { featured: 'btn-primary', gold: 'btn-gold' };

const PricingTable = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [pending, setPending] = useState(null);
  const [error, setError] = useState(null);
  const hasLifetime = user?.access?.plan === 'lifetime';

  const choose = async (planId) => {
    if (!user) {
      navigate(`/signup?plan=${planId}`);
      return;
    }
    setError(null);
    setPending(planId);
    try {
      const { url } = await api('/billing/checkout', { method: 'POST', body: { plan: planId } });
      if (url.startsWith('/')) navigate(url);
      else window.location.assign(url);
    } catch (err) {
      setError(err.message);
      setPending(null);
    }
  };

  return (
    <>
      {error && (
        <p className="notice center" role="alert" style={{ maxWidth: 520, marginBottom: 20 }}>
          {error}
        </p>
      )}
      <div className="price-grid">
        {PLANS.map((plan) => (
          <article key={plan.id} className={`price${plan.tone ? ` is-${plan.tone}` : ''}`} data-testid={`plan-${plan.id}`}>
            <div className="price-head">
              <h3 className="price-name">{plan.name}</h3>
              {plan.ribbon && <span className="badge">{plan.ribbon}</span>}
            </div>
            <p className="price-tagline">{plan.tagline}</p>
            <div className="price-amount">
              <b>{money(plan.price)}</b>
              <span>{plan.period}</span>
              {plan.anchor && <s aria-label={`Pro for a year costs ${money(plan.anchor)}`}>{money(plan.anchor)}/yr</s>}
            </div>
            <p className="price-per">{plan.per}</p>
            <ul>
              {plan.perks.map((perk) => (
                <li key={perk}>
                  <Icon name="check" size={15} />
                  {perk}
                </li>
              ))}
            </ul>
            <button
              type="button"
              className={`btn btn-lg btn-block ${BUTTON[plan.tone] ?? 'btn-secondary'}`}
              onClick={() => choose(plan.id)}
              disabled={!!pending || hasLifetime}>
              {pending === plan.id && <span className="spinner" aria-hidden="true" />}
              {hasLifetime ? 'You have Lifetime' : plan.cta}
            </button>
          </article>
        ))}
      </div>
      <div className="price-trust">
        <span>
          <Icon name="shield" size={16} /> Secure checkout by Stripe
        </span>
        <span>
          <Icon name="replay" size={16} /> 7-day money-back guarantee
        </span>
        <span>
          <Icon name="check" size={16} /> Cancel Pro anytime
        </span>
      </div>
    </>
  );
};

export default PricingTable;
