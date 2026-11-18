const PATHS = {
  link: 'M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5',
  play: 'M7 4.5v15l13-7.5z',
  check: 'M4 12.5l5 5L20 6.5',
  lock: 'M6 10V7a6 6 0 0 1 12 0v3M5 10h14v11H5z',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  bolt: 'M13 2L4 14h7l-1 8 9-12h-7z',
  chat: 'M4 5h16v11H8l-4 4z',
  replay: 'M3 12a9 9 0 1 0 3-6.7M3 4v5h5',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  phone: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM11 18h2',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  trash: 'M4 7h16M10 7V4h4v3M6 7l1 13h10l1-13',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z',
  crown: 'M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z',
  plus: 'M12 5v14M5 12h14',
  back: 'M19 12H5M11 6l-6 6 6 6',
  scissors: 'M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12',
  pause: 'M8 5h3v14H8zM13 5h3v14h-3z',
  volume: 'M4 9h4l5-4v14l-5-4H4zM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12',
  'volume-off': 'M4 9h4l5-4v14l-5-4H4zM17 9l5 6M22 9l-5 6',
  captions: 'M3 5h18v14H3zM7 11h3M7 15h6M14 11h3M16 15h1',
  chevron: 'M9 6l6 6-6 6',
  'chevron-left': 'M15 6l-6 6 6 6',
  close: 'M6 6l12 12M18 6L6 18',
  infinity: 'M6.5 8.5c-2 0-3.5 1.6-3.5 3.5s1.5 3.5 3.5 3.5c3.5 0 7.5-7 11-7 2 0 3.5 1.6 3.5 3.5s-1.5 3.5-3.5 3.5c-3.5 0-7.5-7-11-7z'
};

const FILLED = new Set(['play', 'pause', 'bolt', 'sparkle', 'crown']);

const Icon = ({ name, size = 18, className, title }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill={FILLED.has(name) ? 'currentColor' : 'none'}
    stroke={FILLED.has(name) ? 'none' : 'currentColor'}
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden={title ? undefined : 'true'}
    role={title ? 'img' : undefined}>
    {title && <title>{title}</title>}
    <path d={PATHS[name]} />
  </svg>
);

export default Icon;
