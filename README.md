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
| `DATABASE_FILE` | SQLite file (default `data/clipheist.db`), used when no Postgres connection is set |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` | Supabase Postgres connection (Dashboard > Connect > Session pooler). When `DB_HOST` and `DB_PASSWORD` are set, all data lives in Supabase. `DATABASE_URL` also works |
| `DATABASE_POOL_MAX` | Postgres connections per server (default 10) |
| `WORKERS` | Videos analyzed in parallel (default 3) |
| `STRIPE_SECRET_KEY` | Turns on real Stripe Checkout. Without it, local dev uses a clearly marked test checkout |
| `STRIPE_WEBHOOK_SECRET` | Verifies `POST /api/billing/webhook` (events: `checkout.session.completed`, `invoice.paid`) |
| `ALLOW_TEST_CHECKOUT` | `1` keeps the fake checkout on in a production build (don't use in real production) |

Prices live in `server/src/lib/plans.js` and `web/src/lib/plans.js`. A test fails if the two disagree.

## Supabase

All data can live in the Supabase project `gmlcxeawmdqpcmkzyvqc`. The schema is in `supabase/migrations/`.

```bash
supabase login
supabase link --project-ref gmlcxeawmdqpcmkzyvqc
supabase db push                      # creates the tables
# fill DB_HOST, DB_USER and DB_PASSWORD in .env (Dashboard > Connect > Session pooler)
npm run db:copy -w server             # one-time copy of data/clipheist.db into Supabase
npm start                             # logs "(postgres)" when it's using Supabase
```

Every table has row level security on with no policies, so the public API keys can't read or change anything. The server connects directly as the database owner.

Tests run on SQLite by default. To run the same suite on Postgres, point `TEST_DATABASE_URL` at a scratch database (each test gets its own schema, built from the migrations):

```bash
TEST_DATABASE_URL=postgresql://postgres@localhost:5432/postgres npm run test:postgres -w server
```

## Plans

| Plan | Price | Includes |
|---|---|---|
| Free run | $0 | One video, top 3 clips visible, the rest shown locked |
| Starter | $9 one-time | 10 videos, credits never expire |
| Pro | $19/month | 60 videos a month |
| Lifetime | $149 once | Unlimited |

A run that fails or finds no clips is refunded automatically.

## Deployment (free)

```
https://getclipheist.pages.dev        Cloudflare Pages: the web app (web/dist) + functions/api proxy
        └── /api/*  →  Render free web service (Dockerfile): Node API + yt-dlp + ffmpeg + Deno
                         └── Supabase Postgres
```

- **Web:** `npm run build && npx wrangler pages deploy web/dist --project-name getclipheist` from the repo root (the `functions/` folder is picked up automatically). Security headers live in `web/public/_headers`.
- **Pages settings (secrets):** `BACKEND_ORIGIN` (the Render URL) and `PROXY_SECRET`.
- **Engine (Render):** builds the `Dockerfile` on every push to `main`. Env: `APP_ORIGIN=https://getclipheist.pages.dev`, `PROXY_SECRET`, `DB_*`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, plus Stripe keys when ready. Health check path: `/healthz`.
- **Google sign-in:** OAuth client redirect URI `https://getclipheist.pages.dev/api/auth/google/callback` (and `http://localhost:5173/api/auth/google/callback` for dev).
- The free Render instance sleeps after 15 idle minutes; the first request after that takes ~30–60 s. yt-dlp is downloaded fresh on every build, so redeploy to update it.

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
