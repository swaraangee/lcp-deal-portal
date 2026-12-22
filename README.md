# LCP Deal Portal

Internal deal sourcing & pipeline intelligence for Legacy Capital Partners (Great Neck, NY).
Next.js 15 (App Router) · Prisma 6 + PostgreSQL · Cheerio (+ Playwright locally) · Tailwind 4 · TypeScript only.

## Deploy to Vercel (multi-user)

1. **Database** — create a Postgres database (Vercel Postgres / Neon / Supabase). Copy the **pooled** connection
   string and append `?sslmode=require&pgbouncer=true&connection_limit=1`
   (`pgbouncer=true` disables prepared statements, which transaction-mode poolers reject).
2. **Schema + seed (from your laptop, once)** — the CSV/PDFs with credentials stay on your machine
   (`.vercelignore` keeps them out of the deployment):
   ```bash
   export DATABASE_URL="postgres://…pooled…?sslmode=require&pgbouncer=true&connection_limit=1"
   npx prisma db push
   npx prisma db seed        # idempotent — safe to re-run; never duplicates or overwrites team edits
   ```
3. **Vercel → Project → Settings → Environment Variables** (Production + Preview):
   | Variable | Purpose |
   | --- | --- |
   | `DATABASE_URL` | pooled Postgres URL from step 1 |
   | `TEAM_ACCESS_PASSWORD` | team password paired with an allowed email at sign-in (**required** — sign-in is disabled without it) |
   | `EMAIL_ACCESS_PASSWORD` | separate passcode for Email Dealflow (`/email`, `/api/email-deals/*`, manual scans) on top of the team sign-in. **Required** — the inbox stays locked without it; unlocking lasts the browser session (max 8 h) and rotating it re-locks everyone |
   | `CRON_SECRET` | random string; Vercel Cron sends it to `/api/cron/refresh` (daily auto-refresh, 11:00 UTC) and `/api/email-scan` (daily inbox scan, 12:00 UTC / 7:00 AM EST) |
   | `IMAP_HOST`, `IMAP_PORT`, `IMAP_USER`, `IMAP_PASS` | acquisitions mailbox for Email Dealflow (Intermedia Exchange / Outlook / any IMAP server; port defaults to 993). Optional: `IMAP_MAILBOX` (default `INBOX`), `IMAP_SECURE` |
   | `GOOGLE_MAPS_API_KEY` | *recommended* — traffic-aware drive times and reliable geocoding from cloud IPs |
4. **Deploy** — `vercel deploy --prod` (or push to the connected Git repo). `npm run build` runs `prisma generate`.

Access is limited to three emails — `ms@`, `nf@` and `sp@legacycp1.com` (case-insensitive; edit
`ALLOWED_EMAILS` in `src/lib/auth.ts` to change) — each signing in with `TEAM_ACCESS_PASSWORD`. Any other
email is refused. The signed session cookie carries the email, which is shown as the author of activity-log
entries. Rotating `TEAM_ACCESS_PASSWORD` signs everyone out.

### How refresh works on serverless
`/api/refresh` never runs past the response: each call scrapes sources for ~25 s, saves progress (pending
queue + per-source results) to `RefreshLog`, and returns; the browser keeps calling `/api/refresh/step` until
done. A DB lease prevents two teammates from scraping at once — the second click just follows progress.
The daily cron continues itself across invocations the same way. Only `fetch` + Cheerio run on Vercel;
the five JavaScript-rendered sources (Route Store, FCBB, Sunbelt, ExecBB, HomeCare BuySell, plus Buy & Sell
Logistics' grid) need a headless browser and are skipped there with a note in Refresh Logs. Include them by
running a full refresh from a laptop against the production database:
```bash
npx playwright install chromium
DATABASE_URL="postgres://…" npm run refresh:local
```

## Run locally

```bash
npm install
npx prisma dev --name lcp --detach   # local Postgres (or point DATABASE_URL at any Postgres)
npx prisma db push && npx prisma db seed
npm run dev                          # http://localhost:3000
```
Locally, if `TEAM_ACCESS_PASSWORD` is unset the gate is open (dev only); in production it fails closed.

> Keep this project **outside** iCloud-synced folders (Desktop/Documents when "Desktop & Documents" sync is on).
> iCloud gates reads on `node_modules` and the build fails with `ETIMEDOUT`.

All variables are documented in `.env.example`.

## Team features
- **Read-only deal data**: financials, sector, location, drive time, broker, source and listing URL come from
  the listing / Quick Import and can't be edited in the app (the API rejects them too). The team changes only
  LCP status (and pass reason), broker listing status, notes, and the CIM Tracker tick.
- **Email Dealflow** (sidebar, with a "N new" badge): scans the acquisitions inbox over IMAP — daily via Vercel
  Cron and on demand with *Scan Inbox Now*. The whole mailbox is scanned, tracked by IMAP UID: each request
  (~35 s) takes new mail first, then works the historical backlog newest-first, and reports how many emails were
  processed and how many remain — click *Continue Scan* until it reaches 0 (the daily cron also chains itself
  through the backlog). Once synced, runs only see mail above the last synced UID. It never re-imports a
  Message-ID, separates broker teasers from newsletters / notifications / auto-replies,
  extracts title, broker, location, revenue, EBITDA and asking price, and scores each teaser against the active
  Mandate & Keywords. *Promote to Pipeline* creates a Deal (source "Email Dealflow — <broker>"); *Dismiss* hides it.
  Non-deal mail keeps only headers and a snippet.
- **Source Directory** (sidebar, with an "N Active" badge): every broker firm / listing site in Neon with type,
  fit tier, last-checked time and an Active / Paused switch. Refresh Deal Feed (and the daily cron) scans exactly
  the Active sources — tuned scrapers where one exists, the generic listing-card reader otherwise. *+ Add Website /
  Broker Firm* saves a new source as Active so the next Refresh includes it. On first run, only sources that were
  already auto-scraped start Active; the rest start Paused.
- **Mandate & Keywords** (sidebar): the sectors, industry segments and keywords that classify deals, stored in the
  `MandateRule` table (seeded from the built-in 2026 taxonomy when empty — identical results to the old hard-coded
  rules). Each item can be paused, removed or weighted *Strong Fit* / *Partial Fit* (Partial caps a deal at a Partial
  Fit badge). New listings use the active rules on the next Refresh; **Re-Score Existing Deals** re-classifies and
  re-scores the whole pipeline (CLI: `npm run db:rescore`). Size and geography rules stay in `src/lib/criteria.ts`.
- **Moved to CIM Tracker**: once a deal has been copied into the team's CIM Tracker Google Sheet, tick it
  (table, mobile card or drawer). Ticked deals drop out of the default *Active* view; switch to
  *Moved to CIM* or *All* (or untick *Hide Moved to CIM*) to see them again.
- **Activity log** (drawer → Notes & Team Activity): timestamped notes / calls / emails / meetings, plus automatic
  entries for status, CIM Tracker and listing-status changes. Times render in each viewer's own time zone.
- **Origin** (filter bar): analysts can view drive times from their own city or airport (saved in their browser).
  Fit scoring, the 120-min / 60-mi ⚑ flag and the 5-state filter always use Great Neck HQ.
- The pipeline re-syncs every 45 s (and when the tab regains focus) so teammates' changes appear without reloading.

## Listing coverage

**Refresh Deal Feed** pulls public listing pages from 32 sources: regional brokers (NYBB, Synergy ×5 state pages,
Inbar, LINK, Lisiten, ECBB, Kensington, Hedgestone, RAPT, VR, Murphy, Sunbelt, FCBB, ExecBB, Calder…), sector
specialists (Condor, Route Store, Buy & Sell Logistics, Brentwood, Home Care Business Broker) and marketplaces
(BusinessesForSale.com and BusinessBroker.net state pages for NY/NJ/CT/PA/MA, BizTrader, Business Exits).

- Only pages permitted by each site's `robots.txt` are fetched (`src/lib/robots.ts`).
- **BizBuySell, BizQuest, LoopNet, DealStream and GlobalBX block automated access** and are not scraped. Set up
  saved-search email alerts there (NY/NJ/CT/PA/MA, $1M+ cash flow) and paste them into **Quick Import**.
- Gated networks (Axial, WithKumo, Raincatcher, Interexo, Paragon) are logged-in only → Quick Import.
- To evaluate a new broker site: `npx tsx scripts/discover.ts https://broker-site.com` — it checks robots.txt,
  finds the listings page and reports how many listings the generic extractor reads. Add a config to
  `SCRAPERS` in `src/lib/scrapers.ts` and set `scraper:` on the source in `src/lib/sources.ts`, then `npm run db:seed`.
- `npm run db:rescore` re-applies the current criteria (incl. the 120-min / 60-mi radius flag) to every deal.

## Where things live

| Concern | File |
| --- | --- |
| 2026 criteria, sector taxonomy, Strong/Partial/Out-of-Box scoring | `src/lib/criteria.ts` |
| Listing / teaser-email text parser (Quick Import + scrapers) | `src/lib/parse.ts` |
| Source CSV/PDF ingest + 2026 re-tiering of every source | `src/lib/sources.ts` |
| Scraper configs + generic card extractor + Playwright fallback | `src/lib/scrapers.ts` |
| Refresh orchestration, dedupe, detail-page enrichment | `src/lib/refresh.ts` |
| Deal create/update, dedupe key, contact linking | `src/lib/deals.ts` |
| Geocoding + drive time from 16 Old Mill Road, custom-origin drive matrix | `src/lib/geo.ts` |
| Login gate (middleware) + session | `src/middleware.ts`, `src/lib/auth.ts` |
| Assignment, activity log UI | `src/components/pipeline/Collaboration.tsx` |
| Custom drive-time origin | `src/components/pipeline/Origin.tsx`, `src/app/api/drive-matrix` |

Deals seeded with `origin = "seed"` are fictional samples (555 numbers, example.com emails) and are labelled
"Sample" in the UI. `npm run db:seed` only creates missing samples; existing rows (and all team edits) are untouched.

## Value Partners: Submarket Analysis (`/vp/submarkets`)
Public-data report for any NY / NJ / CT neighborhood, city, ZIP or county. Zillow ZORI, BLS and Census permits are read
live and cached; Census ACS, population / housing estimates and HUD FMR come from a checked-in baseline built from the
agencies' bulk files, which is also the fallback when a live source is down. Rebuild the baseline about once a year, after
the ACS 5-year and HUD FMR releases (update the years at the top of the script first):
```bash
npx tsx scripts/vp-submarket-snapshot.ts
npx tsx scripts/vp-submarket-tracts.ts     # Census tracts for exact-address reports
npx tsx scripts/vp-submarket-history.ts    # rent, permit and vacancy history for the charts; metro and state totals
npx tsx scripts/vp-submarket-market.ts     # crime figures (yearly) and New Jersey sales (`… sales`, monthly)
```
Crime: FBI city, metro and state tables, NY State county totals and NYPD complaints by precinct, all saved. Sales: NYC Finance and
Connecticut are read live; New Jersey deeds are saved, so re-run the script monthly to keep them current. Sold and tracked
VP deals are matched in from the database (read-only; target and walk-away prices are never loaded).
Picking an exact address sends that address to the Census Bureau's geocoder (free, no key); nothing is sent while typing.

Optional keys: `CENSUS_API_KEY`, `BLS_API_KEY` (see `.env.example`).
