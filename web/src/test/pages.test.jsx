import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import App from '../App.jsx';
import { AuthProvider } from '../lib/auth.jsx';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const DEMO = {
  url: 'https://www.youtube.com/watch?v=6LB7vibQ5q0',
  seconds: 123,
  clipCount: 20,
  timeline: [0.1, 0.4, 1, 0.3],
  video: { id: '6LB7vibQ5q0', title: 'Stream', channel: 'Chan', duration: 40220, thumbnail: null },
  clips: [{ rank: 1, start: 10, end: 40, peak: 25, score: 99, title: 'No way', reasons: ['Chat exploded'] }]
};

const TRIAL_USER = { email: 'a@b.co', access: { plan: 'trial', canRun: true, isPaid: false, remaining: 1 } };

const renderApp = (path, routes) => {
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init = {}) => {
    const handler = routes[`${init.method ?? 'GET'} ${url}`] ?? routes[url];
    if (!handler) return json({ error: 'not mocked' }, 404);
    return typeof handler === 'function' ? handler(init) : json(handler);
  });
  render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </MemoryRouter>
  );
  return fetchMock;
};

describe('landing', () => {
  it('sells the product and plays the real demo', async () => {
    renderApp('/', { '/api/me': { user: null }, '/api/demo': DEMO });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Ten-hour stream.Best clips in minutes.');
    expect(await screen.findByText('Stream')).toBeInTheDocument();
    expect(screen.getByTestId('hype-graph')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start free' })).toHaveAttribute('href', '/signup');
  });

  it('sends a pasted link to sign-up for visitors', async () => {
    renderApp('/', { '/api/me': { user: null }, '/api/demo': DEMO });
    await userEvent.type(screen.getAllByLabelText('YouTube link')[0], 'https://youtu.be/dQw4w9WgXcQ');
    await userEvent.click(screen.getAllByRole('button', { name: /find clips/i })[0]);
    expect(await screen.findByRole('heading', { name: 'Start clipping' })).toBeInTheDocument();
    expect(screen.getByText(/Your clips start right after this/)).toBeInTheDocument();
  });
});

describe('auth pages', () => {
  it('signs up and lands on the dashboard', async () => {
    renderApp('/signup', {
      '/api/me': { user: null },
      'POST /api/auth/signup': () => json({ user: TRIAL_USER }, 201),
      '/api/jobs': { jobs: [] }
    });
    await userEvent.type(await screen.findByLabelText('Email'), 'a@b.co');
    await userEvent.type(screen.getByLabelText('Password'), 'password123');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('heading', { name: 'What are we clipping?' })).toBeInTheDocument();
  });

  it('shows login errors from the server', async () => {
    renderApp('/login', {
      '/api/me': { user: null },
      'POST /api/auth/login': () => json({ error: 'Email or password is incorrect.' }, 401)
    });
    await userEvent.type(await screen.findByLabelText('Email'), 'a@b.co');
    await userEvent.type(screen.getByLabelText('Password'), 'wrongpass');
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('incorrect');
  });

  it('hides Google when the server has no Google client', async () => {
    renderApp('/login', { '/api/me': { user: null }, '/api/auth/providers': { google: false } });
    await screen.findByLabelText('Email');
    expect(screen.queryByRole('link', { name: /continue with google/i })).toBeNull();
  });

  it('offers Google and keeps the pending video through the redirect', async () => {
    renderApp('/signup?url=https%3A%2F%2Fyoutu.be%2FdQw4w9WgXcQ', { '/api/me': { user: null }, '/api/auth/providers': { google: true } });
    const google = await screen.findByRole('link', { name: /continue with google/i });
    const next = new URL(google.getAttribute('href'), 'http://x').searchParams.get('next');
    expect(next).toBe('/signup?url=https%3A%2F%2Fyoutu.be%2FdQw4w9WgXcQ');
  });

  it.each([
    ['google', /continue with google/i],
    ['email', /log in with email/i]
  ])('marks %s as the method used last time', async (method, label) => {
    document.cookie = `ch_last_login=${method}; path=/`;
    try {
      renderApp('/login', { '/api/me': { user: null }, '/api/auth/providers': { google: true } });
      await screen.findByRole('link', { name: /continue with google/i });
      expect(screen.getAllByText('Last used')).toHaveLength(1);
      const holder = screen.getByText('Last used').parentElement;
      expect(holder).toHaveTextContent(label);
    } finally {
      document.cookie = 'ch_last_login=; path=/; max-age=0';
    }
  });

  it('explains a failed Google sign-in', async () => {
    renderApp('/login?error=google', { '/api/me': { user: null }, '/api/auth/providers': { google: true } });
    expect(await screen.findByRole('alert')).toHaveTextContent('Google sign-in did not finish');
  });

  it('starts the pending video once Google brings the user back signed in', async () => {
    renderApp('/signup?url=https%3A%2F%2Fyoutu.be%2FdQw4w9WgXcQ', {
      '/api/me': { user: TRIAL_USER },
      '/api/auth/providers': { google: true },
      'POST /api/jobs': () => json({ job: { id: 'g1' } }, 202),
      '/api/jobs/g1': { job: { id: 'g1', videoId: 'dQw4w9WgXcQ', status: 'done', isTrial: true, lockedCount: 0, clips: [], video: { title: 'From Google', duration: 60, channel: 'c' } } }
    });
    expect(await screen.findByText('From Google')).toBeInTheDocument();
  });

  it('protects the dashboard', async () => {
    renderApp('/app', { '/api/me': { user: null } });
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
  });
});

describe('dashboard', () => {
  it('shows the free-run upsell and an empty list', async () => {
    renderApp('/app', { '/api/me': { user: TRIAL_USER }, '/api/jobs': { jobs: [] } });
    expect(await screen.findByText('Your first run is free.')).toBeInTheDocument();
    expect(await screen.findByText('No clips yet')).toBeInTheDocument();
  });

  it('offers billing management to paying Stripe customers only', async () => {
    renderApp('/app', { '/api/me': { user: { ...TRIAL_USER, canManageBilling: true, access: { plan: 'pro', isPaid: true, canRun: true, remaining: 60 } } }, '/api/jobs': { jobs: [] } });
    expect(await screen.findByRole('button', { name: 'Manage billing' })).toBeInTheDocument();
  });

  it('hides billing management without a Stripe customer', async () => {
    renderApp('/app', { '/api/me': { user: { ...TRIAL_USER, access: { plan: 'starter', isPaid: true, canRun: true, remaining: 10 } } }, '/api/jobs': { jobs: [] } });
    await screen.findByText(/videos left on/);
    expect(screen.queryByRole('button', { name: 'Manage billing' })).toBeNull();
  });

  it('lists past videos', async () => {
    renderApp('/app', {
      '/api/me': { user: { ...TRIAL_USER, access: { plan: 'lifetime', isPaid: true, canRun: true } } },
      '/api/jobs': {
        jobs: [{ id: 'j1', videoId: 'dQw4w9WgXcQ', status: 'done', clipCount: 12, createdAt: Date.now(), video: { title: 'Big heist', duration: 7200, thumbnail: null } }]
      }
    });
    expect(await screen.findByText('Big heist')).toBeInTheDocument();
    expect(screen.getByText(/12 clips/)).toBeInTheDocument();
    expect(screen.queryByText(/free run/i)).toBeNull();
  });

  it('starts a job and opens it', async () => {
    renderApp('/app', {
      '/api/me': { user: TRIAL_USER },
      '/api/jobs': { jobs: [] },
      'POST /api/jobs': () => json({ job: { id: 'new1' } }, 202),
      '/api/jobs/new1': { job: { id: 'new1', videoId: 'dQw4w9WgXcQ', status: 'done', isTrial: true, lockedCount: 0, clips: [], video: { title: 'Fresh', duration: 60, channel: 'c' } } }
    });
    await userEvent.type(await screen.findByLabelText('YouTube link'), 'https://youtu.be/dQw4w9WgXcQ');
    await userEvent.click(screen.getByRole('button', { name: /find clips/i }));
    expect(await screen.findByRole('heading', { name: 'Fresh' })).toBeInTheDocument();
    expect(screen.getByText('No standout moments found')).toBeInTheDocument();
  });

  it('sends out-of-credit users to pricing', async () => {
    renderApp('/app', {
      '/api/me': { user: { ...TRIAL_USER, access: { plan: 'free', canRun: false } } },
      '/api/jobs': { jobs: [] },
      'POST /api/jobs': () => json({ error: 'out', code: 'upgrade' }, 402)
    });
    await userEvent.type(await screen.findByLabelText('YouTube link'), 'https://youtu.be/dQw4w9WgXcQ');
    await userEvent.click(screen.getByRole('button', { name: /find clips/i }));
    expect(await screen.findByRole('heading', { name: 'Pick how much you clip.' })).toBeInTheDocument();
  });
});

describe('clips page', () => {
  const job = {
    id: 'j1',
    videoId: 'dQw4w9WgXcQ',
    status: 'done',
    isTrial: true,
    lockedCount: 2,
    video: { title: 'GTA stream', duration: 36000, channel: 'Chan', wasLive: true },
    clips: [
      { rank: 1, start: 300, end: 340, score: 99, title: 'Wasted', reasons: ['Chat exploded'] },
      { rank: 2, start: 100, end: 130, score: 90, title: 'Heist', reasons: ['Hype moment'] },
      { rank: 3, start: 900, end: 930, score: 80, title: 'Chase', reasons: [] },
      { rank: 4, score: 70, reasons: ['Most replayed'], locked: true },
      { rank: 5, score: 60, reasons: [], locked: true }
    ]
  };

  it('shows unlocked clips, locked cards and the unlock offer', async () => {
    renderApp('/app/clips/j1', { '/api/me': { user: TRIAL_USER }, '/api/jobs/j1': { job } });
    expect(await screen.findByRole('heading', { name: 'GTA stream' })).toBeInTheDocument();
    expect(screen.getAllByTestId('clip')).toHaveLength(3);
    expect(screen.getAllByTestId('locked-clip')).toHaveLength(2);
    expect(screen.getByText(/You’re seeing the top 3/)).toBeInTheDocument();
  });

  it('keeps a running job up to date by polling when live updates are unavailable', async () => {
    let calls = 0;
    renderApp('/app/clips/j1', {
      '/api/me': { user: TRIAL_USER },
      '/api/jobs/j1': () => {
        calls += 1;
        return json({ job: calls === 1 ? { ...job, status: 'running', stage: 'reading', clips: [], video: null } : job });
      }
    });
    expect(await screen.findByRole('heading', { name: 'GTA stream' }, { timeout: 5000 })).toBeInTheDocument();
    expect(calls).toBeGreaterThan(1);
  });

  it('sorts by timeline', async () => {
    renderApp('/app/clips/j1', { '/api/me': { user: TRIAL_USER }, '/api/jobs/j1': { job } });
    await screen.findByRole('heading', { name: 'GTA stream' });
    await userEvent.click(screen.getByRole('button', { name: 'Timeline' }));
    const titles = screen.getAllByTestId('clip').map((node) => node.querySelector('h3').textContent);
    expect(titles).toEqual(['Heist', 'Wasted', 'Chase']);
  });

  it('offers one clear vertical download per clip on paid runs', async () => {
    renderApp('/app/clips/j1', {
      '/api/me': { user: TRIAL_USER },
      '/api/jobs/j1': { job: { ...job, isTrial: false, lockedCount: 0, clips: job.clips.slice(0, 3) } }
    });
    await screen.findByRole('heading', { name: 'GTA stream' });
    expect(screen.getAllByRole('button', { name: 'Download 9:16' })).toHaveLength(3);
    expect(screen.queryByText('MP4')).toBeNull();
    expect(screen.getAllByRole('link', { name: 'Add captions' })[0]).toHaveAttribute('href', '/app/clips/j1/1');
    expect(screen.getAllByRole('link', { name: /open clip/i })[0]).toHaveAttribute('href', '/app/clips/j1/1');
  });

  it('downloads a clip from the card with live progress', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    let polls = 0;
    renderApp('/app/clips/j1', {
      '/api/me': { user: TRIAL_USER },
      '/api/jobs/j1': { job: { ...job, isTrial: false, lockedCount: 0, clips: job.clips.slice(0, 1) } },
      'POST /api/jobs/j1/clips/1/exports': () => json({ export: { id: 'e1', state: 'working', stage: 'footage', percent: 5 } }, 202),
      '/api/exports/e1': () => {
        polls += 1;
        return json({ export: polls < 2 ? { id: 'e1', state: 'working', stage: 'render', percent: 70 } : { id: 'e1', state: 'ready', stage: 'ready', percent: 100 } });
      }
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Download 9:16' }));
    expect(await screen.findByText(/Rendering 70%/, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(await screen.findByText('Downloaded', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(click).toHaveBeenCalled();
  });

  it('sends trial users to pricing instead of downloading', async () => {
    renderApp('/app/clips/j1', { '/api/me': { user: TRIAL_USER }, '/api/jobs/j1': { job } });
    await screen.findByRole('heading', { name: 'GTA stream' });
    expect(screen.getAllByRole('link', { name: /unlock download/i })[0]).toHaveAttribute('href', '/pricing');
  });

  it('explains failures', async () => {
    renderApp('/app/clips/j1', {
      '/api/me': { user: TRIAL_USER },
      '/api/jobs/j1': { job: { ...job, status: 'failed', error: 'This stream is still live.', clips: [] } }
    });
    expect(await screen.findByText('This stream is still live.')).toBeInTheDocument();
  });

  it('handles unknown jobs', async () => {
    renderApp('/app/clips/nope', { '/api/me': { user: TRIAL_USER }, '/api/jobs/nope': () => json({ error: 'Not found.' }, 404) });
    expect(await screen.findByText('We couldn’t find these clips')).toBeInTheDocument();
  });

  it('draws the hype graph and jumps to a clip from it', async () => {
    renderApp('/app/clips/j1', {
      '/api/me': { user: TRIAL_USER },
      '/api/jobs/j1': { job: { ...job, timeline: [0.1, 0.5, 1, 0.2], clips: job.clips.map((clip) => ({ ...clip, peak: clip.start })) } }
    });
    await screen.findByRole('heading', { name: 'GTA stream' });
    Element.prototype.scrollIntoView = vi.fn();
    await userEvent.click(screen.getByRole('button', { name: /Clip 2 at/ }));
    expect(screen.getAllByTestId('clip').find((node) => node.classList.contains('is-active')).querySelector('h3')).toHaveTextContent('Heist');
  });

  it('shows real progress while running', async () => {
    globalThis.EventSource = class {
      close() {}
    };
    renderApp('/app/clips/j1', {
      '/api/me': { user: TRIAL_USER },
      '/api/jobs/j1': { job: { ...job, status: 'running', stage: 'listening', clips: [], video: null, progress: { percent: 63, detail: 'Scanned 7:00:00 of 11:10:00 of chat' } } }
    });
    expect(await screen.findByLabelText('63 percent done')).toBeInTheDocument();
    expect(screen.getByText('Scanned 7:00:00 of 11:10:00 of chat')).toBeInTheDocument();
    delete globalThis.EventSource;
  });

  it('listens for live progress while running', async () => {
    const instances = [];
    globalThis.EventSource = class {
      constructor(url) {
        this.url = url;
        instances.push(this);
      }
      close() {
        this.closed = true;
      }
    };
    renderApp('/app/clips/j1', {
      '/api/me': { user: TRIAL_USER },
      '/api/jobs/j1': { job: { ...job, status: 'running', stage: 'listening', clips: [], video: null } }
    });
    await waitFor(() => expect(instances).toHaveLength(1));
    expect(instances[0].url).toBe('/api/jobs/j1/events');
    instances[0].onmessage({ data: JSON.stringify(job) });
    expect(await screen.findByRole('heading', { name: 'GTA stream' })).toBeInTheDocument();
    expect(instances[0].closed).toBe(true);
    delete globalThis.EventSource;
  });
});

describe('misc pages', () => {
  it('404s unknown routes', async () => {
    renderApp('/nope', { '/api/me': { user: null } });
    expect(await screen.findByText('This page got wasted.')).toBeInTheDocument();
  });

  it('renders terms and privacy', async () => {
    renderApp('/privacy', { '/api/me': { user: null } });
    expect(await screen.findByText(/We never store your videos/)).toBeInTheDocument();
  });
});

describe('clip studio', () => {
  const words = [
    [0.2, 0.3, 'no'],
    [0.6, 0.3, 'way'],
    [1.0, 0.4, 'bro.']
  ];
  const detail = (overrides = {}) => ({
    jobId: 'j1',
    videoId: 'dQw4w9WgXcQ',
    isTrial: false,
    ranks: [1, 2, 3],
    video: { title: 'GTA stream', duration: 36000 },
    clip: { rank: 2, start: 100, end: 130, score: 90, title: 'Heist', reasons: ['Hype moment'], words },
    ...overrides
  });

  it('shows a clean phone preview with live loading progress', async () => {
    renderApp('/app/clips/j1/2', {
      '/api/me': { user: TRIAL_USER },
      '/api/jobs/j1/clips/2': detail(),
      '/api/jobs/j1/clips/2/preview': { state: 'working', percent: 42 }
    });
    expect(await screen.findByRole('heading', { name: 'Heist' })).toBeInTheDocument();
    expect(await screen.findByLabelText('42 percent loaded')).toBeInTheDocument();
    expect(document.querySelector('iframe')).toBeNull();
    expect(screen.getByText('2 / 3')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Next clip' })).toHaveAttribute('href', '/app/clips/j1/3');
  });

  it('plays our own video when the footage is ready', async () => {
    renderApp('/app/clips/j1/2', {
      '/api/me': { user: TRIAL_USER },
      '/api/jobs/j1/clips/2': detail(),
      '/api/jobs/j1/clips/2/preview': { state: 'ready', percent: 100 }
    });
    await screen.findByRole('heading', { name: 'Heist' });
    await waitFor(() => expect(document.querySelector('video')).toHaveAttribute('src', '/api/jobs/j1/clips/2/preview.mp4'));
    expect(screen.getByRole('button', { name: /tap for sound/i })).toBeInTheDocument();
  });

  it('lets a failed preview be retried', async () => {
    const fetchMock = renderApp('/app/clips/j1/2', {
      '/api/me': { user: TRIAL_USER },
      '/api/jobs/j1/clips/2': detail(),
      '/api/jobs/j1/clips/2/preview': { state: 'failed', percent: 0, error: 'Couldn’t load this clip from YouTube right now.' },
      '/api/jobs/j1/clips/2/preview?retry=1': { state: 'working', percent: 3 }
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => url === '/api/jobs/j1/clips/2/preview?retry=1')).toBe(true));
  });

  it('turns captions on and picks a style', async () => {
    renderApp('/app/clips/j1/2', {
      '/api/me': { user: TRIAL_USER },
      '/api/jobs/j1/clips/2': detail(),
      '/api/jobs/j1/clips/2/preview': { state: 'working', percent: 1 }
    });
    const toggle = await screen.findByRole('switch', { name: 'Captions' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(screen.getByRole('radio', { name: /Karaoke/ }));
    expect(screen.getByRole('radio', { name: /Karaoke/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('button', { name: /Download 9:16 MP4 with captions/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '16:9 Original' }));
    expect(screen.getByRole('button', { name: /Download 16:9 MP4 with captions/ })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Framing' })).toBeNull();
  });

  it('disables captions when the clip has no speech', async () => {
    renderApp('/app/clips/j1/2', {
      '/api/me': { user: TRIAL_USER },
      '/api/jobs/j1/clips/2': detail({ clip: { ...detail().clip, words: [] } }),
      '/api/jobs/j1/clips/2/preview': { state: 'working', percent: 1 }
    });
    expect(await screen.findByRole('switch', { name: 'Captions' })).toBeDisabled();
    expect(screen.getByText(/no spoken words/)).toBeInTheDocument();
  });

  it('exports with captions burned in and shows each step', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    let sent = null;
    let polls = 0;
    renderApp('/app/clips/j1/2', {
      '/api/me': { user: TRIAL_USER },
      '/api/jobs/j1/clips/2': detail(),
      '/api/jobs/j1/clips/2/preview': { state: 'working', percent: 1 },
      'POST /api/jobs/j1/clips/2/exports': (init) => {
        sent = JSON.parse(init.body);
        return json({ export: { id: 'e9', state: 'working', stage: 'footage', percent: 12 } }, 202);
      },
      '/api/exports/e9': () => {
        polls += 1;
        return json({ export: polls < 2 ? { id: 'e9', state: 'working', stage: 'footage', percent: 30 } : { id: 'e9', state: 'ready', stage: 'ready', percent: 100 } });
      }
    });
    await userEvent.click(await screen.findByRole('switch', { name: 'Captions' }));
    await userEvent.click(screen.getByRole('button', { name: /Download 9:16 MP4 with captions/ }));
    expect(await screen.findByText('Grabbing the footage', {}, { timeout: 3000 })).toBeInTheDocument();
    expect(document.querySelector('.export-steps').textContent).toContain('Captions');
    expect(await screen.findByText(/Downloaded\. Check your downloads/, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(sent.format).toBe('vertical');
    expect(sent.captions.timeline[0]).toEqual([0, 0]);
    expect(sent.captions.images.length).toBeGreaterThan(1);
    expect(click).toHaveBeenCalled();
  });

  it('shows the server error when an export fails', async () => {
    renderApp('/app/clips/j1/2', {
      '/api/me': { user: TRIAL_USER },
      '/api/jobs/j1/clips/2': detail(),
      '/api/jobs/j1/clips/2/preview': { state: 'working', percent: 1 },
      'POST /api/jobs/j1/clips/2/exports': () => json({ error: 'You have a few downloads running.' }, 429)
    });
    await userEvent.click(await screen.findByRole('button', { name: /Download 9:16 MP4/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('few downloads running');
  });

  it('lets free-run users preview but not download', async () => {
    renderApp('/app/clips/j1/2', {
      '/api/me': { user: TRIAL_USER },
      '/api/jobs/j1/clips/2': detail({ isTrial: true }),
      '/api/jobs/j1/clips/2/preview': { state: 'working', percent: 1 }
    });
    expect(await screen.findByRole('link', { name: /Unlock 9:16 download/ })).toHaveAttribute('href', '/pricing');
    expect(screen.queryByRole('button', { name: /Download 9:16 MP4/ })).toBeNull();
  });

  it('explains locked clips', async () => {
    renderApp('/app/clips/j1/9', {
      '/api/me': { user: TRIAL_USER },
      '/api/jobs/j1/clips/9': () => json({ error: 'Unlock every clip with any plan.', code: 'upgrade' }, 402)
    });
    expect(await screen.findByText('This clip is locked')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Unlock every clip' })).toHaveAttribute('href', '/pricing');
  });
});
