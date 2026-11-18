import { Link } from 'react-router-dom';

import Nav from '../components/Nav.jsx';

const NotFound = () => (
  <>
    <Nav />
    <main className="auth">
      <div className="empty">
        <p className="headline accent" style={{ fontSize: 120 }}>
          404
        </p>
        <h3 style={{ marginTop: 12 }}>This page got wasted.</h3>
        <p>The link might be old or mistyped.</p>
        <Link to="/" className="btn btn-primary" style={{ marginTop: 20 }}>
          Back home
        </Link>
      </div>
    </main>
  </>
);

export default NotFound;
