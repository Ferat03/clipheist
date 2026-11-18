import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { useAuth } from '../lib/auth.jsx';

import Icon from './Icon.jsx';
import Logo from './Logo.jsx';

const PlanChip = ({ access }) => {
  if (!access) return null;
  if (access.plan === 'lifetime')
    return (
      <Link to="/app" className="plan-chip is-lifetime">
        <Icon name="infinity" size={14} /> Lifetime
      </Link>
    );
  if (!access.isPaid)
    return (
      <Link to="/pricing" className="plan-chip">
        {access.canRun ? (
          <>
            <b>1</b> free run
          </>
        ) : (
          <b>Upgrade</b>
        )}
      </Link>
    );
  return (
    <Link to="/pricing" className="plan-chip">
      <b>{access.remaining}</b> {access.remaining === 1 ? 'video' : 'videos'} left
    </Link>
  );
};

const useScrolled = () => {
  const [isScrolled, setIsScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setIsScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  return isScrolled;
};

const Nav = ({ isApp = false }) => {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const isScrolled = useScrolled();

  const logout = async () => {
    await signOut();
    navigate('/');
  };

  return (
    <header className={`nav${isScrolled || isApp ? ' is-scrolled' : ''}`}>
      <div className="container nav-inner">
        <Logo to={user ? '/app' : '/'} />
        {!isApp ? (
          <nav className="nav-center" aria-label="Main">
            <a className="nav-link" href="/#how">
              How it works
            </a>
            <a className="nav-link" href="/#demo">
              Demo
            </a>
            <Link className="nav-link" to="/pricing">
              Pricing
            </Link>
            <a className="nav-link" href="/#faq">
              FAQ
            </a>
          </nav>
        ) : (
          <span className="nav-center" aria-hidden="true" />
        )}
        <div className="nav-right">
          {user ? (
            <>
              <PlanChip access={user.access} />
              {isApp ? (
                <button type="button" className="nav-link" onClick={logout}>
                  Log out
                </button>
              ) : (
                <Link className="btn btn-primary btn-sm" to="/app">
                  Open app
                </Link>
              )}
            </>
          ) : user === null ? (
            <>
              <Link className="nav-link hide-sm" to="/login">
                Log in
              </Link>
              <Link className="btn btn-primary btn-sm" to="/signup">
                Start free
              </Link>
            </>
          ) : null}
        </div>
      </div>
    </header>
  );
};

export default Nav;
