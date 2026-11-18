import { Link } from 'react-router-dom';

import Logo from './Logo.jsx';

const Footer = () => (
  <footer className="footer">
    <div className="container footer-inner">
      <Logo />
      <span>© {new Date().getFullYear()} ClipHeist · Not affiliated with Rockstar Games, Take-Two or YouTube.</span>
      <nav className="footer-links" aria-label="Footer">
        <Link to="/pricing">Pricing</Link>
        <Link to="/terms">Terms</Link>
        <Link to="/privacy">Privacy</Link>
      </nav>
    </div>
  </footer>
);

export default Footer;
