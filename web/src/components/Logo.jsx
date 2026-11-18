import { Link } from 'react-router-dom';

export const LogoMark = ({ size = 26 }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
    <rect width="32" height="32" rx="8" fill="#ff2d8a" />
    <path d="M11 9.5v13l11-6.5z" fill="#09090b" />
    <path d="M8 24L24 8" stroke="#ff2d8a" strokeWidth="3" />
  </svg>
);

const Logo = ({ to = '/' }) => (
  <Link to={to} className="logo" aria-label="ClipHeist home">
    <LogoMark />
    <span className="logo-word">ClipHeist</span>
  </Link>
);

export default Logo;
