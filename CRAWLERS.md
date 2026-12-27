# Stockholm Music Events Crawlers

## Run crawlers

Build the TypeScript adapters first (`npm run build`). Configure `.env.local`
for actual crawls and install Chromium with `npx playwright install chromium`
for sources that require a browser.

```bash
npm run crawl -- --list             # List 34 registered sources (no credentials needed)
npm run crawl -- all --dry-run      # Show order and postprocessing without side effects
npm run crawl -- nalen              # Run one named source
npm run crawl -- ticketmaster       # Same command for TS/API adapters
npm run crawl-all                   # Full production pipeline, same as node crawl-all.js
npm run refresh-data                # Bounded staged refresh (requires one-time setup below)
```

Direct CLI crawls write to the configured database. Use an isolated development database only; do not run them against production alongside a refresh. One-source runs do not clear data or perform global pruning, deduplication or
AI genre inference. Full runs preserve the original order: seven TS sources,
27 JS venue sources, non-concert pruning, duplicate consolidation, genre inference.
No crawler has been dropped, merged or rewritten in this organization change.
In particular, the overlapping B-K/Banankompaniet adapters are retained pending a
separate coverage/data-quality decision.

## Layout

- `crawlers/registry.js`: single production source list, module paths and exports.
- `crawlers/cli.js`: named-source CLI, listing and safe dry runs.
- `crawlers/runner.js`: sequential execution, subprocess lifecycle and timeouts.
- `crawlers/worker.js`: isolated adapter/postprocessor execution.
- `crawlers/venues/*.js`: JS venue adapters, each exporting `crawl()`.
- `src/crawlers/`: existing TS adapters, compiled into `dist/crawlers/`.
- `crawl-all.js`: thin compatibility entry point used by the existing admin route.
- `clear-db.js`: unchanged explicit destructive maintenance command; no longer used by refresh.

All crawler workers run from the project directory regardless of the caller's
working directory. Each gets the existing three-minute deadline. On Linux/macOS
the entire worker process group is killed on timeout, including browser children;
the next crawler waits until the previous process closes. TS crawlers now use the
same isolated lifecycle as JS adapters, rather than a Promise timeout that leaves
the timed-out operation running. Postprocessing remains best-effort and has no
new time limit. Full runs retain best-effort completion; single-source CLI runs
return a non-zero exit status on failure.

The legacy `crawlAllVenues()` TS library function remains available with its
previous, broader venue selection. It resolves JS adapters through the registry;
it is not the production daily entry point.

## Migration from root scripts

Replace `node crawl-NAME.js` with `npm run crawl -- NAME`. Drop `-fixed` from the
old Debaser, Fylkingen and Under Bron names. For example:

```bash
# Before: node crawl-debaser-fixed.js
npm run crawl -- debaser
# Before: node crawl-broder-tuck.js
npm run crawl -- broder-tuck
```

Venue modules are importable adapters, not standalone commands. There is only
one runner to maintain. Existing `npm run crawl-all` and `node crawl-all.js` remain compatible. The `npm run refresh-data` and `POST /admin/refresh` entry points now invoke the bounded refresh.

## Add a source

1. Add a JS adapter under `crawlers/venues/` exporting `async function crawl()`,
   or a TS adapter under `src/crawlers/`.
2. Add its stable ID, display name, module path and export name to the registry.
   Registry module paths are relative to `crawlers/registry.js`; TS paths target
   compiled `dist/` output.
3. Keep configuration out of imports where possible; close browser/DB resources
   in `finally`. Use an existing adapter for parsing conventions.
4. Update the production coverage assertion in `tests/crawlers/runner.test.js`.
5. Run `npm run build && npm run test:crawlers`, then test the source against an
   isolated development database. Never use a production refresh as a smoke test.

## Offline checks

```bash
npm run build
npm run test:crawlers
node --test dist/crawlers/venues/techno-data.test.js dist/normalization/event-time.test.js
npm run crawl -- --list
npm run crawl-all -- --dry-run
```

These checks make no venue, production database or LLM requests. A real crawl
still needs separate staging validation with credentials and representative data.

## Bounded refresh

Nightly HTTP cron still POSTs `/admin/refresh` with the existing bearer token.
The handler responds asynchronously as before, and refuses overlapping local runs.
`npm run refresh-data` uses the same worker. The database-level session advisory
lock also prevents two refresh processes across API replicas. It requires a direct
PostgreSQL connection; set `REFRESH_DATABASE_URL` to the direct connection to the
same database if `DATABASE_URL` uses a Neon pooler. Keep credentials in Railway
secret variables, never in the repo.

**Before enabling:** back up database, test against an isolated Neon branch or
local database with representative fixture/source data, then run `npm run build`
and `npm run db:prepare-refresh` once using the correct direct URL. Preparation
creates only `sthlm_refresh` metadata tables/functions and is idempotent. It needs
schema/table creation privileges. This is intentionally a separate migration
because the old Drizzle migration journal does not contain all existing manual
migrations. The nightly worker fails safely if setup is absent. The worker verifies the
actual scratch schema and table identities on each connection. Neon requires
PostgreSQL `options=-c search_path=...` rather than a standalone startup parameter;
all staged Drizzle event/review tables are also explicitly schema-qualified.
Set `REFRESH_EXPECTED_BRANCH_ID` for a test deployment to reject a wrong Neon
branch before preparing or running a refresh; the parent branch ID is checked
again in each staged worker. Roll back by
redeploying the previous code only after deciding whether to resume the old
**delete-first** refresh; do not run both versions together.

The refresh still fetches every source daily (no guarantee of reduced network or
crawl CPU). Each crawler gets an isolated scratch table set with the same events
constraints and source-specific writes. A successful, nonempty crawl with zero
real failures replaces its observations. Expected policy exclusions (including
past dates and known non-concert rules) are reported separately from malformed,
fetch and save failures. A graceful partial crawl upserts positive observed rows
but retains all missing prior observations and their grace clocks. Empty, crashed,
timed-out or invalid-result crawlers leave previous observations intact. A healthy absence
starts a grace clock. Only a later healthy crawl after grace removes that source's
missing observations. Cross-source availability keeps the listing alive;
canonicalization uses source identity or corroborated same-day similarity. A shared
URL is provenance, not identity: venue calendar/home pages often list many distinct
concerts, so URL matching also requires a reliable matching venue and compatible
title on the same Stockholm date. Only an exact source key establishes a reschedule
across days. Merged source aliases reserve matching previous UUIDs before fuzzy
matching. This preserves stable UUIDs and known classifications for unchanged content,
then runs existing
pruning, dedup and genre inference on scratch only. Transactional publication
changes/deletes only differing live rows and updates refresh metadata together.
Event slot swaps park changed venue/date keys on unique temporary venues inside the
transaction before final updates; the real unique index remains enforced, UUIDs
and review foreign keys remain unchanged. Other sessions never see parked rows.
If the final cap, a unique constraint, or a required stage fails, previous live
publication is left intact. The status endpoint reports the last successful
publication rather than `created_at` (which now represents original insertion).

| Variable | Default | Meaning |
| --- | --- | --- |
| `REFRESH_FUTURE_MONTHS` | 12 | Current Stockholm calendar day through next 12 months; excludes earlier and later dates |
| `REFRESH_STALE_GRACE_DAYS` | 7 | Grace after first confirmed missing observation; expired only on another healthy crawl |
| `REFRESH_MAX_EVENTS` | 10000 | Hard canonical live event cap; fail/alert rather than dropping valid listings |
| `REFRESH_MAX_OBSERVATIONS` | 30000 | Hard source observation cap and per-scratch cumulative insert budget |
| `REFRESH_BROWSER_CONCURRENCY` | 2 | Crawlee/browser concurrency per worker (1–5); formerly global default 5 |

A large catalog above the cap prevents publication; check logs and explicitly
adjust the cap/retention instead of silently truncating. Limits are logical row
counts, not a physical disk byte quota: PostgreSQL WAL/MVCC, indexes, backups and
replicated observations temporarily use additional storage. Monitor Neon storage
and normal autovacuum. An abandoned `sthlm_stage_*` schema from a killed refresh
blocks the next refresh (bounded scratch growth); after verifying no refresh or
worker is active, inspect and remove the abandoned schema only. Never drop public
or `sthlm_refresh` as a cleanup shortcut.

**Conservative limitations:** an empty crawl is ambiguous, not proof of complete
venue closure. Old rows predating source observation tracking are retained until
a fully healthy refresh establishes absence and the grace expires; they always
expire outside the date window after successful publication. Existing source IDs
and venue/date uniqueness can conflate simultaneous shows; a canonical identity
change or a collision may require staging review. The previous manual review queue
is preserved for retained live IDs; newly generated review suggestions remain in
scratch, not migrated. Pruning and genre inference still run, although unchanged
known classifications are reused. Unknown/rejected decisions are not cached yet.
Direct legacy/manual crawls are not covered by the refresh lock/caps; use only on
a development DB. No refresh runs when all sources fail; old rows are left intact
rather than publishing an empty calendar. This is a staged publication, not a
changefeed; it can increase scratch writes, and savings are primarily stability
and reduced live churn, not a promise of reduced Neon compute.

## First publication safety and full preview

The first successful bounded publication (no row in `sthlm_refresh.status`)
**refuses every in-window removal** unless its exact UUID appears in
`REFRESH_APPROVED_IN_WINDOW_REMOVALS` (comma-separated UUIDs). The audit also
blocks unverified movement of a retained UUID to another Stockholm date when
its exact source key changes. Removals before today or beyond the configured
horizon are separately counted, not blocked. The audit logs every in-window
row, its proposed replacement and match reason (if any), whether its source is
still observed, which postprocessor removed it (if applicable), and review
record IDs which would be cascaded. `REFRESH_BLOCK_IN_WINDOW_REMOVALS=1` keeps
this guard active on subsequent runs; omit it after a reviewed rollout if
normal grace-expiry removals should proceed automatically. Never set a blanket
approval: review the specific UUIDs, set only approved IDs for that run, then
remove the allowlist. An unexpected removal or UUID move aborts before the
publication transaction. The first run remains guarded until a publication has
actually succeeded. All event and observation caps remain in force.

For a **full preview**, including normal crawlers and optionally real classifier
calls (which consume service credits), use a verified temporary Neon clone as
scratch, while taking the baseline from the current production DB in a separate
explicit read-only, repeatable-read transaction. Check the two branches in Neon
before running; the scratch branch must be non-primary, temporary, schema-
compatible and have a direct connection. Do not reuse the production endpoint
as scratch or configure these preview-only variables in the deployed service.

1. Pause the old scheduled/manual refresh writers; verify current production
   branch, backup/PITR, and current schema. Create or choose a separate temporary
   staging clone with auto-expiry and a direct connection; run `npm run db:prepare-refresh`
   **on that scratch branch only** if not already prepared.
2. In an isolated shell, provide `DATABASE_URL` and `REFRESH_DATABASE_URL` with
   the scratch direct URL, `REFRESH_EXPECTED_BRANCH_ID` with the exact scratch
   branch ID, `REFRESH_PREVIEW_BASELINE_URL` with the current production direct
   URL, and `REFRESH_PREVIEW_BASELINE_BRANCH_ID` with its exact branch ID. Use
   environment/secret injection, never paste credentials into source or logs.
   Supply the usual source API keys and classifier key only if the live preview
   and its inference cost are approved. Run `npm run build`, then
   `npm run refresh-data -- --preview`. Branch identities, different endpoints,
   exact public tables/indexes/constraints and read-only state are checked before
   scratch creation. A completely unprepared baseline metadata schema is allowed;
   a partially prepared one fails closed. Production metadata is never created.
3. Inspect `refresh_removal_audit` and `refresh_preview_complete` JSON, including
   `wouldBlock`, `pastRemoved`, `beyondHorizonRemoved`, `inWindowRemovals`,
   `unverifiedDateMoves`, `reviewRowsLost`, counts, and per-source results.
   Exit zero means preview finished, **not** that publication would be allowed.
   Preview writes only disposable scratch schemas on the clone and never updates
   either branch's live `events`, observations, managed markers or status. Scratch
   is dropped on completion. Preview does not cache or replay a plan: the actual
   production run will recrawl/reclassify and must pass its own current audit.
4. Only after approving rollout, apply `npm run db:prepare-refresh` to the verified
   production direct URL, configure the production API/cron and validate service
   health. Remove both preview-only environment variables; never deploy staging
   URLs. Set the application's actual direct refresh URL and branch ID, run one
   guarded production refresh, inspect its audit, counts and publication status,
   check review records and representative listings, then enable the normal cron.
   If blocked, leave the prior calendar intact and investigate before retrying.

## RAM observations

Each crawler/postprocessor now runs in its own process group and exits before
another starts. Browser concurrency defaults to 2 for the staged refresh (can
set 1 to reduce peak further, possibly at the cost of longer crawl; test that the
three-minute source deadline remains adequate). Per-worker logs `crawler_metrics`
include runtime and sampled peak sum of process-group RSS on Linux/macOS, including
Chrome children that stay in the group. RSS includes shared pages and may miss
short peaks or detached processes; it is **not** Railway container peak usage.
Compare Railway API service peak/idle memory over several full nights before
lowering the container cap, and separately move the static frontend off its
always-on container if metrics justify it. No browser resources are blocked by
default to avoid changing parser behavior.

Optional disposable PostgreSQL integration test (synthetic sources, never uses
production credentials): install `embedded-postgres` in a temporary directory,
set `REFRESH_TEST_PG_MODULE` to its absolute JS module path, then run
`node tests/integration/refresh-db.mjs` after `npm run build`. It creates a new
loopback-only test server on port 55439 and a disposable copy of the crawler
registry. Verifies migration idempotence, unchanged rerun, overlap/stable IDs,
partial failures, lock contention, processor failure and cap rollback. Do not
run if port 55439 is already occupied. This does not substitute for a real
staging crawl of the 34 sources.

The refresh supports the deployed TEXT `ticket_sources` column (JSON array as
text) and JSONB columns in fresh schemas. It validates every source array and
rejects malformed entries rather than losing ticket links. The disposable DB
fixture defaults to the deployed TEXT shape; also run with
`REFRESH_TEST_TICKET_COLUMN=jsonb` to verify native JSONB.

## Classifier model and request budget

Both genre inference and non-concert pruning default to `claude-haiku-5-5`,
explicitly disable thinking, and use low effort (official [thinking
docs](https://platform.claude.com/docs/en/build-with-claude/thinking/turn-off)).
`EVENT_CLASSIFIER_MODEL` can be set to `claude-haiku-4-5` for rollback.
`EVENT_CLASSIFIER_MAX_BATCHES` defaults to 20 per stage (1–40 permitted),
50 listings per request, max 24 KB prompt and 2,048 output tokens; timeout
30 seconds, no automatic retries. Remaining or unparseable listings are kept
/prior classification unchanged. A provider error aborts the staged publication.
Only the two classification workers receive the Anthropic key; crawler and
deduplication workers cannot use it. Logs contain model, stage, token counts, stop reason and counts only, not raw
classifier responses or prompts. No request is sent without an API key.

Expected rule exclusions are not proof that the content rules are perfect: broad
terms such as `movie`/`cinema` still produce observed band-name false positives.
These parser/content rules are unchanged by this refactor. The fixtures cover
observed Tickster counters (372 accepted, 119 deterministic exclusions, zero
real failures), positive partial upserts, empty protection, and a real unique
index collision from a valid event-slot swap with retained review foreign keys.
