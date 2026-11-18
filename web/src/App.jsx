import { Suspense, lazy, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';

import { useAuth } from './lib/auth.jsx';

import ErrorBoundary from './components/ErrorBoundary.jsx';

import Landing from './pages/Landing.jsx';

const AuthPage = lazy(() => import('./pages/AuthPage.jsx'));
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const JobPage = lazy(() => import('./pages/JobPage.jsx'));
const ClipStudio = lazy(() => import('./pages/ClipStudio.jsx'));
const Pricing = lazy(() => import('./pages/Pricing.jsx'));
const TestCheckout = lazy(() => import('./pages/TestCheckout.jsx'));
const Legal = lazy(() => import('./pages/Legal.jsx'));
const NotFound = lazy(() => import('./pages/NotFound.jsx'));

const Fallback = () => <div style={{ minHeight: '100vh' }} aria-busy="true" />;

const RequireUser = ({ children }) => {
  const { user, isLoading } = useAuth();
  const location = useLocation();
  if (isLoading) return <Fallback />;
  if (!user) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  return children;
};

const ScrollToTop = () => {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (!hash) {
      window.scrollTo(0, 0);
      return undefined;
    }
    const frame = requestAnimationFrame(() => document.getElementById(hash.slice(1))?.scrollIntoView());
    return () => cancelAnimationFrame(frame);
  }, [pathname, hash]);
  return null;
};

const App = () => (
  <>
    <ScrollToTop />
    <ErrorBoundary>
    <Suspense fallback={<Fallback />}>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={<AuthPage mode="login" />} />
        <Route path="/signup" element={<AuthPage mode="signup" />} />
        <Route path="/pricing" element={<Pricing />} />
        <Route path="/terms" element={<Legal kind="terms" />} />
        <Route path="/privacy" element={<Legal kind="privacy" />} />
        <Route
          path="/app"
          element={
            <RequireUser>
              <Dashboard />
            </RequireUser>
          }
        />
        <Route
          path="/app/clips/:id"
          element={
            <RequireUser>
              <JobPage />
            </RequireUser>
          }
        />
        <Route
          path="/app/clips/:id/:rank"
          element={
            <RequireUser>
              <ClipStudio />
            </RequireUser>
          }
        />
        <Route
          path="/checkout/test"
          element={
            <RequireUser>
              <TestCheckout />
            </RequireUser>
          }
        />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
    </ErrorBoundary>
  </>
);

export default App;
