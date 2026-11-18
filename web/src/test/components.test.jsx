import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import ClipCard, { LockedClipCard } from '../components/ClipCard.jsx';
import PricingTable from '../components/PricingTable.jsx';
import HypeGraph, { stackPins } from '../components/HypeGraph.jsx';
import JobProgress, { formatEta } from '../components/JobProgress.jsx';
import UrlForm from '../components/UrlForm.jsx';
import { AuthProvider } from '../lib/auth.jsx';

const mockFetch = (routes) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init = {}) => {
    const key = `${init.method ?? 'GET'} ${url}`;
    const handler = routes[key] ?? routes[url];
    if (!handler) return new Response(JSON.stringify({ error: 'not mocked' }), { status: 404 });
    const { status = 200, body } = typeof handler === 'function' ? handler(init) : handler;
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  });

const withProviders = (ui, { path = '/' } = {}) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <Routes>
          <Route path="*" element={ui} />
          <Route path="/signup" element={<p>signup page</p>} />
          <Route path="/checkout/test" element={<p>test checkout</p>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>
  );

describe('UrlForm', () => {
  it('submits a valid link with its video id', async () => {
    const onSubmit = vi.fn();
    render(<UrlForm onSubmit={onSubmit} />);
    await userEvent.type(screen.getByLabelText('YouTube link'), 'https://youtu.be/dQw4w9WgXcQ');
    await userEvent.click(screen.getByRole('button', { name: /find clips/i }));
    expect(onSubmit).toHaveBeenCalledWith('https://youtu.be/dQw4w9WgXcQ', 'dQw4w9WgXcQ');
  });

  it('asks for a link when empty', async () => {
    const onSubmit = vi.fn();
    render(<UrlForm onSubmit={onSubmit} />);
    await userEvent.click(screen.getByRole('button', { name: /find clips/i }));
    expect(screen.getByRole('alert')).toHaveTextContent('Paste a YouTube link first.');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it.each(['hello', 'https://vimeo.com/1', 'https://www.youtube.com/@x'])('rejects %s without calling the server', async (text) => {
    const onSubmit = vi.fn();
    render(<UrlForm onSubmit={onSubmit} />);
    await userEvent.type(screen.getByLabelText('YouTube link'), text);
    await userEvent.click(screen.getByRole('button', { name: /find clips/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/doesn’t look like/);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('clears the error while typing', async () => {
    render(<UrlForm onSubmit={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: /find clips/i }));
    await userEvent.type(screen.getByLabelText('YouTube link'), 'a');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows a server error passed in', () => {
    render(<UrlForm onSubmit={vi.fn()} error="Server says no" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Server says no');
  });

  it('locks the button while busy', () => {
    render(<UrlForm onSubmit={vi.fn()} isBusy />);
    expect(screen.getByRole('button', { name: /starting/i })).toBeDisabled();
  });

  it('does not submit twice while busy', async () => {
    const onSubmit = vi.fn();
    render(<UrlForm onSubmit={onSubmit} isBusy initialValue="https://youtu.be/dQw4w9WgXcQ" />);
    screen.getByLabelText('YouTube link').closest('form').requestSubmit();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('ClipCard', () => {
  const clip = { rank: 1, start: 125, end: 160, score: 97, title: 'No way he got wasted', reasons: ['Chat exploded', 'Hype moment'] };

  it('shows the title, rank, score and time', () => {
    render(<ClipCard clip={clip} videoId="dQw4w9WgXcQ" />);
    expect(screen.getByRole('heading', { name: clip.title })).toBeInTheDocument();
    expect(screen.getByText('97')).toHaveClass('clip-score');
    expect(screen.getByText('2:05 · 35s')).toBeInTheDocument();
    expect(screen.getByText('Chat exploded')).toHaveClass('is-hot');
  });

  it('never embeds the YouTube player', async () => {
    const onOpen = vi.fn();
    const { container } = render(<ClipCard clip={clip} videoId="dQw4w9WgXcQ" onOpen={onOpen} />);
    await userEvent.click(screen.getByRole('button', { name: /play clip/i }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(container.querySelector('iframe')).toBeNull();
  });

  it('opens the clip page from the cover and the title', () => {
    render(
      <MemoryRouter>
        <ClipCard clip={clip} videoId="dQw4w9WgXcQ" to="/app/clips/j1/1" />
      </MemoryRouter>
    );
    expect(screen.getByRole('link', { name: /open clip/i })).toHaveAttribute('href', '/app/clips/j1/1');
    expect(screen.getByRole('link', { name: clip.title })).toHaveAttribute('href', '/app/clips/j1/1');
    expect(screen.getByText('Preview & captions')).toBeInTheDocument();
  });

  it('says preview only when a clip has no words', () => {
    render(<ClipCard clip={{ ...clip, hasWords: false }} videoId="dQw4w9WgXcQ" onOpen={() => {}} />);
    expect(screen.getByText('Preview')).toBeInTheDocument();
  });

  it('shows the real frame from the clip when available', () => {
    render(<ClipCard clip={{ ...clip, thumb: { url: 'https://i.ytimg.com/sb/x/M3.jpg', col: 2, row: 1, columns: 3, rows: 3 } }} videoId="dQw4w9WgXcQ" />);
    const frame = screen.getByTestId('clip-frame');
    expect(frame.style.backgroundImage).toContain('M3.jpg');
    expect(frame.style.backgroundPosition).toBe('100% 50%');
    expect(frame.style.backgroundSize).toBe('300% 300%');
  });

  it('falls back to the video thumbnail without a frame', () => {
    render(<ClipCard clip={clip} videoId="dQw4w9WgXcQ" />);
    expect(screen.queryByTestId('clip-frame')).toBeNull();
  });

  it('locked clips hide details and offer an unlock', async () => {
    const onUnlock = vi.fn();
    render(<LockedClipCard clip={{ rank: 5, score: 80, reasons: ['Most replayed'], locked: true }} onUnlock={onUnlock} />);
    expect(screen.getByText('Locked clip')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /unlock/i }));
    expect(onUnlock).toHaveBeenCalled();
  });
});

describe('JobProgress', () => {
  const job = (fields) => ({ status: 'running', stage: 'listening', progress: { percent: 47, detail: 'Scanned 3:12:00 of 11:10:00 of chat' }, video: null, ...fields });

  it('shows the percent, bar and detail', () => {
    render(<JobProgress job={job()} />);
    expect(screen.getByLabelText('47 percent done')).toHaveTextContent('47%');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '47');
    expect(screen.getByText('Scanned 3:12:00 of 11:10:00 of chat')).toBeInTheDocument();
  });

  it.each([
    ['reading', 0],
    ['listening', 1],
    ['scoring', 2]
  ])('at %s marks %d steps done', (stage, done) => {
    const { container } = render(<JobProgress job={job({ stage })} />);
    expect(container.querySelectorAll('.progress-steps .is-done')).toHaveLength(done);
    expect(container.querySelectorAll('.progress-steps .is-active')).toHaveLength(1);
  });

  it('says when it is waiting in the queue', () => {
    render(<JobProgress job={job({ status: 'queued', stage: 'queued', progress: { percent: 0, detail: 'Waiting for a free worker' } })} />);
    expect(screen.getByText('In queue')).toBeInTheDocument();
  });

  it('clamps bad percentages', () => {
    render(<JobProgress job={job({ progress: { percent: 140 } })} />);
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
  });
});

describe('formatEta', () => {
  it.each([
    [0, null],
    [-3, null],
    [NaN, null],
    [5, 'a few seconds left'],
    [42, 'about 40s left'],
    [90, 'about 2 min left'],
    [600, 'about 10 min left']
  ])('formatEta(%s) = %s', (seconds, expected) => expect(formatEta(seconds)).toBe(expected));
});

describe('HypeGraph', () => {
  const clips = [
    { rank: 1, start: 1800, end: 1830, peak: 1810, title: 'Wasted' },
    { rank: 2, start: 600, end: 630, peak: 610, title: 'Heist' },
    { rank: 3, locked: true, score: 50 }
  ];
  const timeline = Array.from({ length: 120 }, (_, i) => (i === 60 ? 1 : 0.2));

  it('draws the curve, axis and a pin per unlocked clip', () => {
    render(<HypeGraph timeline={timeline} duration={3600} clips={clips} />);
    expect(screen.getByTestId('hype-graph')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clip 1 at 30:00' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clip 2 at 10:00' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Clip 3/ })).toBeNull();
    expect(screen.getByText('1:00:00')).toBeInTheDocument();
  });

  it('places pins along the timeline', () => {
    render(<HypeGraph timeline={timeline} duration={3600} clips={clips} />);
    expect(screen.getByRole('button', { name: 'Clip 1 at 30:00' }).style.left).toMatch(/^50\.2/);
  });

  it('reports the selected clip', async () => {
    const onSelect = vi.fn();
    render(<HypeGraph timeline={timeline} duration={3600} clips={clips} onSelect={onSelect} activeRank={2} />);
    expect(screen.getByRole('button', { name: 'Clip 2 at 10:00' })).toHaveClass('is-active');
    await userEvent.click(screen.getByRole('button', { name: 'Clip 1 at 30:00' }));
    expect(onSelect).toHaveBeenCalledWith(1);
  });

  it('stacks pins that would overlap so every clip stays clickable', () => {
    const close = [
      { rank: 1, start: 1000, end: 1030, peak: 1000 },
      { rank: 2, start: 1010, end: 1040, peak: 1010 },
      { rank: 3, start: 1020, end: 1050, peak: 1020 },
      { rank: 4, start: 3000, end: 3030, peak: 3000 }
    ];
    const pins = stackPins(close, 3600, timeline, 150);
    expect(pins.map((pin) => [pin.clip.rank, pin.level])).toEqual([
      [1, 0],
      [2, 1],
      [3, 2],
      [4, 0]
    ]);
  });

  it('marks only the top 10 clips', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ rank: i + 1, start: i * 170, end: i * 170 + 30, peak: i * 170 }));
    expect(stackPins(many, 3600, timeline, 150).map((pin) => pin.clip.rank).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('never stacks higher than three rows', () => {
    const pile = Array.from({ length: 8 }, (_, i) => ({ rank: i + 1, start: 1000 + i, end: 1030 + i, peak: 1000 + i }));
    expect(Math.max(...stackPins(pile, 3600, timeline, 150).map((pin) => pin.level))).toBe(3);
  });

  it('renders nothing without a timeline', () => {
    const { container } = render(<HypeGraph timeline={[]} duration={3600} clips={clips} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('PricingTable', () => {
  it('shows three plans with the featured and best-value ribbons', async () => {
    mockFetch({ '/api/me': { body: { user: null } } });
    withProviders(<PricingTable />);
    expect(screen.getByTestId('plan-starter')).toHaveTextContent('$9');
    expect(screen.getByTestId('plan-pro')).toHaveTextContent('Most popular');
    expect(screen.getByTestId('plan-lifetime')).toHaveTextContent('Best value');
    expect(screen.getByTestId('plan-lifetime')).toHaveTextContent('$228/yr');
  });

  it('sends logged-out visitors to sign up with the plan', async () => {
    mockFetch({ '/api/me': { body: { user: null } } });
    withProviders(<PricingTable />);
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
    await userEvent.click(screen.getByRole('button', { name: 'Get Lifetime' }));
    expect(await screen.findByText('signup page')).toBeInTheDocument();
  });

  it('starts checkout for logged-in users', async () => {
    mockFetch({
      '/api/me': { body: { user: { email: 'a@b.co', access: { plan: 'trial', canRun: true } } } },
      'POST /api/billing/checkout': { body: { url: '/checkout/test?id=1&plan=pro' } }
    });
    withProviders(<PricingTable />);
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole('button', { name: 'Go Pro' }));
    expect(await screen.findByText('test checkout')).toBeInTheDocument();
  });

  it('shows checkout errors', async () => {
    mockFetch({
      '/api/me': { body: { user: { email: 'a@b.co', access: { plan: 'trial' } } } },
      'POST /api/billing/checkout': { status: 502, body: { error: 'Checkout is unavailable right now.' } }
    });
    withProviders(<PricingTable />);
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole('button', { name: 'Get 10 videos' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Checkout is unavailable');
  });

  it('lifetime owners cannot buy again', async () => {
    mockFetch({ '/api/me': { body: { user: { email: 'a@b.co', access: { plan: 'lifetime' } } } } });
    withProviders(<PricingTable />);
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'You have Lifetime' })).toHaveLength(3));
    screen.getAllByRole('button', { name: 'You have Lifetime' }).forEach((button) => expect(button).toBeDisabled());
  });
});
