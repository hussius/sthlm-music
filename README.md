# Stockholm Music Events

Currently (2026-06-28) live at: https://ideal-warmth-production.up.railway.app/

A web app that aggregates upcoming live music events across Stockholm venues into a single, searchable feed.

## What it does

Crawls ~19 Stockholm venues and ticketing platforms daily, deduplicates events, and serves them through a filterable UI. Filter by venue, date range, or search by artist/event name.

## Stack

- **Frontend** — React + TypeScript + Vite + Tailwind CSS
- **Backend** — Fastify + Drizzle ORM + PostgreSQL (Neon)
- **Crawlers** — Node.js scripts using Cheerio (static HTML) and Playwright (JS-rendered pages)
- **Deployment** — Railway (backend + frontend), cron job runs daily at 03:00

## Running locally

```bash
npm install
npx playwright install chromium

# Copy and fill in your database URL
cp .env.example .env.local

# Push schema to DB
npm run db:push

# Run all crawlers
npm run crawl-all

# Start the dev server
npm run dev
```

Frontend runs on `http://localhost:5173`, API on `http://localhost:3000`.

## Crawlers

All 34 production crawlers are listed in `crawlers/registry.js`. Venue adapters
live under `crawlers/venues/`, with the existing TypeScript adapters under
`src/crawlers/`. One runner handles both kinds sequentially.

```bash
npm run build                       # Required before crawling
npm run crawl -- --list              # Names only; no secrets or network required
npm run crawl -- nalen               # One source, without postprocessing or clearing
npm run crawl -- all --dry-run       # Inspect the complete plan without writes
npm run crawl-all                   # Legacy direct-write diagnostic (not a production refresh)
npm run test:crawlers               # Offline registry and runner tests (after build)
```

`node crawl-all.js` remains available for direct-write diagnostics on an isolated development database.
`npm run refresh-data` now stages the full source crawl and publishes only changed events,
retaining healthy records if a crawler fails. See [Bounded refresh](CRAWLERS.md#bounded-refresh)
for one-time setup, retention/caps, and deployment cautions. `clear-db` remains an explicit destructive maintenance command.

## Database

Uses [Drizzle ORM](https://orm.drizzle.team/) with a Neon PostgreSQL database.

```bash
npm run db:studio   # Browse data in Drizzle Studio
npm run db:push     # Push schema changes
```

## Deployment

Hosted on Railway. Two services: API/backend and the static frontend. Both deploy automatically from the `main` branch. The external nightly cron calls `POST /admin/refresh` to run bounded refresh. See the [one-time setup](CRAWLERS.md#bounded-refresh) before deploying.
