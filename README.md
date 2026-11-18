# ClipHeist

Paste a YouTube video or stream VOD and get its best moments as ready-to-post clips. It's tuned for GTA streams and works on any video.

## How it finds clips (and why it costs almost nothing to run)

ClipHeist never downloads or processes the full video. It reads the signals YouTube already publishes:

- **Most-replayed graph:** the parts viewers rewound to watch again.
- **Live-chat replay:** message rate per second, with extra weight for paid messages and hype words.
- **Captions:** hype phrases and reaction tags such as `[Laughter]`, plus a GTA vocabulary (wasted, heist, five stars and so on).

Each signal is normalized and combined second by second. Peaks are picked with a minimum gap, sized into 12–60 second clips, titled from what was said or from chapters, and given a real frame from YouTube's storyboard.

Clips play straight from YouTube at their timestamps. An MP4 (original or 9:16 vertical) is cut only when a paying user downloads it, only that segment is fetched, and the file is deleted right after it's sent.

Results are cached per video for 6 hours, and simultaneous requests for the same video share one analysis. Each worker handles one video at a time, so a small server serves many users.

Measured locally:

| Input | Time |
|---|---|
| 90-second trailer | ~10 s |
| 82-minute GTA RP video | ~10 s |
| 11-hour stream with chat replay | ~2 min |
| One 35-second clip download | ~25–30 s |

## Run it

```bash
brew install yt-dlp ffmpeg    # or: pipx install yt-dlp, plus ffmpeg from your OS
npm install
npm run build                 # builds the web app into web/dist
npm start                     # serves app + API on http://localhost:8787
```

For development with hot reload, run `npm run dev`. The web app is at http://localhost:5173 and the API at :8787.

Tests: `npm test` (about 500 tests, server and web).

## Configuration

Copy `.env.example` to `.env`. Everything is optional locally.

| Variable | What it does |
|---|---|
| `PORT`, `APP_ORIGIN` | Where the app is served (used for Stripe redirects and origin checks) |
| `DATABASE_FILE` | SQLite file (default `data/clipheist.db`) |
| `WORKERS` | Videos analyzed in parallel (default 3) |
| `STRIPE_SECRET_KEY` | Turns on real Stripe Checkout. Without it, local dev uses a clearly marked test checkout |
| `STRIPE_WEBHOOK_SECRET` | Verifies `POST /api/billing/webhook` (events: `checkout.session.completed`, `invoice.paid`) |
| `ALLOW_TEST_CHECKOUT` | `1` keeps the fake checkout on in a production build (don't use in real production) |

Prices live in `server/src/lib/plans.js` and `web/src/lib/plans.js`. A test fails if the two disagree.

## Plans

| Plan | Price | Includes |
|---|---|---|
| Free run | $0 | One video, top 3 clips visible, the rest shown locked |
| Starter | $9 one-time | 10 videos, credits never expire |
| Pro | $19/month | 60 videos a month |
| Lifetime | $149 once | Unlimited |

A run that fails or finds no clips is refunded automatically.

## Deploying on a budget

1. **Start:** one small VPS (or Fly.io / Railway) with Node 20+, yt-dlp and ffmpeg installed, running `npm run build && npm start`. SQLite in WAL mode is enough for a long time. Back up the `data/` folder.
2. **Before launch:** put Cloudflare (free) in front for TLS and caching of `/assets/*`.
3. **When paid usage grows:**
   - raise `WORKERS`;
   - move the download cutting (`downloadClip`) to a separate worker machine;
   - swap SQLite for Postgres only when a single box is no longer enough.
4. **Keep yt-dlp current:** run `yt-dlp -U` or `brew upgrade yt-dlp` on a schedule. YouTube changes often, and an old yt-dlp is the most likely cause of failed runs.

## Project layout

```
server/src/engine/   url parsing, yt-dlp fetcher, signal parsing, scoring, pipeline
server/src/lib/      db, auth (scrypt + hashed sessions), plans, queue, rate limits, Stripe
server/src/routes/   auth, jobs (+ live progress over SSE, downloads), billing
web/src/             React app: landing with live demo, auth, dashboard, clip results, pricing
```

## Notes

- Users should only clip videos they own or have permission to use (see `/terms`).
- Not affiliated with Rockstar Games, Take-Two Interactive or YouTube.
