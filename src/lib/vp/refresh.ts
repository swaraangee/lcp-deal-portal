/**
 * VP daily refresh (8:00 AM EST with the LCP run, or "Run VP Refresh Now"). Server-only. Writes only Vp* tables.
 *
 *  email → scan the VP inbox (acquisitions@valuep.com) into VpEmailDeal          → one VpRefreshLog (kind "email")
 *  web   → visit every Active VpSource listings URL, extract property cards,     → one VpRefreshLog (kind "web")
 *          score each new listing with the playbook and save it:
 *            hard kill → "Killed / Passed" (Archive, reason logged), otherwise "New" (Fresh Dealflow)
 */
import * as cheerio from "cheerio";
import { prisma } from "@/lib/db";
import { robotsAllows } from "@/lib/robots";
import { ScrapeContext, isBotWall, loadPage } from "@/lib/scrapers";
import { redactSecrets } from "@/lib/source-health";
import { ignoredNote } from "@/lib/email-clean";
import { addressKey, extractCreFacts, type CreFacts } from "./extract";
import { haversineMiles, scoreVpDeal, VP_HQ } from "./scoring";
import { ensureVpSources, nextDealCode } from "./data";
import { scanVpInbox, vpImapAccounts, VP_INBOX_HINT } from "./email";
import { acquireVpLock, releaseVpLock } from "./meta";
import { loadVpSourceHealth, recordVpSourceHealth, type VpSourceRunResult } from "./source-health";

const LOCK = "refreshLock";
const MAX_PER_SOURCE = 60;
const MAX_GEOCODES = 15;
const SALE_RX = /\b(for sale|asking|offered at|offering|investment sale|price:|list price|cap rate|\bnoi\b|units?\b.*\$|\$\s?\d[\d,.]*\s*(m|mm|million)\b)/i;
const LEASE_RX = /\b(for (sub)?lease|for rent|lease rate|asking rent|sublease|available space|\/\s*sf\s*\/\s*(yr|year|mo)|psf|per sf)\b/i;
const NON_LISTING_PATH = /\/(contact|about|team|our-team|people|careers|news|press|blog|research|insights|services|privacy|terms|login|register)(\/|$)/i;
export const VP_SCHEDULE_LABEL = "Daily at 8:00 AM EST (with the LCP run)";

export interface ListingCard extends CreFacts {
  url: string;
  text: string;
}

/** Property cards on a broker listings page: links whose surrounding block carries a street address. */
export function extractCreListings(html: string, pageUrl: string): ListingCard[] {
  const $ = cheerio.load(html);
  $("script, style, noscript, header, footer, nav, form").remove();
  const out: ListingCard[] = [];
  const seen = new Set<string>();
  $("a[href]").each((_, a) => {
    if (out.length >= MAX_PER_SOURCE) return false;
    let href: string;
    try {
      href = new URL($(a).attr("href")!, pageUrl).toString();
    } catch {
      return;
    }
    if (!/^https?:/.test(href) || /\.(pdf|jpe?g|png)$/i.test(href) || /mailto:|tel:/i.test(href)) return;
    let box = $(a);
    for (let i = 0; i < 4; i++) {
      const p = box.parent();
      if (!p.length || p.text().replace(/\s+/g, " ").length > 900) break;
      box = p;
    }
    const text = box.text().replace(/\s+/g, " ").trim();
    if (text.length < 12 || /\b(sold|closed|in contract|under contract|leased)\b/i.test(text)) return;
    if (NON_LISTING_PATH.test(new URL(href).pathname)) return;
    const facts = extractCreFacts(text, $(a).text().replace(/\s+/g, " ").trim());
    const priced = facts.askPrice != null && facts.askPrice >= 100_000;
    if (LEASE_RX.test(text) && !priced) return; // lease / sublease / rent cards
    // a card needs a real asking price or explicit sale language — never an office address in a contact block
    if (!priced && !SALE_RX.test(text)) return;
    if (/\b(floor|suite|ste\.)\b/i.test(facts.property ?? "") && facts.askPrice == null) return;
    const key = addressKey(facts.property);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ ...facts, url: href, text: text.slice(0, 800) });
  });
  return out;
}

/** Geocode (Google when GOOGLE_MAPS_API_KEY is set, else OpenStreetMap) → straight-line miles + drive estimate. */
async function distanceFromHQ(q: string): Promise<{ miles: number; driveMin: number } | null> {
  try {
    const key = process.env.GOOGLE_MAPS_API_KEY?.trim();
    let pt: { lat: number; lng: number } | null = null;
    if (key) {
      const r = (await (await fetch(`https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(q)}&key=${key}`, { signal: AbortSignal.timeout(8_000) })).json()) as { results?: { geometry: { location: { lat: number; lng: number } } }[] };
      pt = r.results?.[0]?.geometry.location ?? null;
    } else {
      await new Promise((r) => setTimeout(r, 1_100)); // Nominatim: 1 request / second
      const r = (await (await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=us&q=${encodeURIComponent(q)}`, { headers: { "User-Agent": "VP-Deal-Flow/1.0 (internal)" }, signal: AbortSignal.timeout(8_000) })).json()) as { lat: string; lon: string }[];
      pt = r[0] ? { lat: Number(r[0].lat), lng: Number(r[0].lon) } : null;
    }
    if (!pt) return null;
    const miles = haversineMiles(VP_HQ, pt);
    return { miles, driveMin: Math.round(((miles * 1.3) / 35) * 60 + 5) };
  } catch {
    return null;
  }
}

export interface VpRunResult {
  ok: boolean;
  skipped?: string;
  email: { logId: string; status: string; imported: number; deals: number; error?: string } | null;
  web: { logId: string; status: string; sources: number; newDeals: number; autoKilled: number; errors: number } | null;
}

export async function runVpRefresh(trigger: "cron" | "manual", opts: { budgetMs?: number; parts?: ("email" | "web")[] } = {}): Promise<VpRunResult> {
  const started = Date.now();
  const deadline = started + (opts.budgetMs ?? 250_000);
  const parts = opts.parts ?? ["email", "web"];
  if (!(await acquireVpLock(LOCK, (opts.budgetMs ?? 250_000) + 30_000))) return { ok: false, skipped: "A VP refresh is already running — try again in a few minutes.", email: null, web: null };
  const out: VpRunResult = { ok: true, email: null, web: null };
  try {
    if (parts.includes("email")) {
      const log = await prisma.vpRefreshLog.create({ data: { kind: "email", trigger } });
      if (!vpImapAccounts().length) {
        await prisma.vpRefreshLog.update({ where: { id: log.id }, data: { status: "skipped", finishedAt: new Date(), notes: VP_INBOX_HINT } });
        out.email = { logId: log.id, status: "skipped", imported: 0, deals: 0, error: VP_INBOX_HINT };
      } else {
        const budget = parts.includes("web") ? Math.min(deadline, Date.now() + 90_000) : deadline; // leave room for the web scan
        const r = await scanVpInbox(budget);
        const status = r.ok ? "success" : r.imported ? "partial" : "failed";
        await prisma.vpRefreshLog.update({ where: { id: log.id }, data: { status, finishedAt: new Date(), emailsImported: r.imported, listingsFound: r.deals, errors: r.error ?? null, notes: `${r.processed} messages checked in ${r.accounts.join(", ")} · ${r.deals} deal emails${ignoredNote(r.ignored)}` } });
        out.email = { logId: log.id, status, imported: r.imported, deals: r.deals, error: r.error };
      }
    }
    if (parts.includes("web")) out.web = await runWeb(trigger, deadline);
  } catch (e) {
    out.ok = false;
    out.skipped = (e as Error).message.slice(0, 300);
  } finally {
    await releaseVpLock(LOCK);
  }
  return out;
}

async function runWeb(trigger: string, deadline: number): Promise<NonNullable<VpRunResult["web"]>> {
  await ensureVpSources(); // seed + one-time catalog fixes, so the cron never scans known-broken URLs
  const log = await prisma.vpRefreshLog.create({ data: { kind: "web", trigger } });
  const sources = await prisma.vpSource.findMany({ where: { status: "Active", listingsUrl: { not: null } }, orderBy: { lastRunAt: { sort: "asc", nulls: "first" } } });
  const existing = await prisma.vpDeal.findMany({ select: { property: true, listingUrl: true } });
  const keys = new Set(existing.map((d) => addressKey(d.property)).filter(Boolean) as string[]);
  const urls = new Set(existing.map((d) => d.listingUrl).filter(Boolean) as string[]);
  let code = Number((await nextDealCode()).slice(3));
  const ctx = new ScrapeContext();
  const details: VpSourceRunResult[] = [];
  const health = await loadVpSourceHealth(sources).catch(() => new Map<string, never>()); // telemetry never blocks a scan
  const record = async (s: { id: string }, d: VpSourceRunResult, startedAt: number, botWall = false) => {
    d.durationMs = Date.now() - startedAt;
    const h = await recordVpSourceHealth(s.id, health.get(s.id), { ok: d.ok, listings: d.found, newListings: d.added, durationMs: d.durationMs, error: d.note, botWall, at: new Date() });
    details.push({ ...d, status: h.status, reason: h.reason, lastSuccessAt: h.lastSuccessAt });
  };
  let found = 0, added = 0, killed = 0, dupes = 0, geocodes = 0;
  try {
    for (const s of sources) {
      if (Date.now() > deadline - 20_000) {
        await record(s, { source: s.name, ok: false, found: 0, added: 0, killed: 0, note: "Skipped — out of time this run (next run starts with it)" }, Date.now());
        continue;
      }
      const d = { source: s.name, ok: false, found: 0, added: 0, killed: 0, note: undefined as string | undefined };
      const startedAt = Date.now();
      let botWall = false;
      try {
        if (!(await robotsAllows(s.listingsUrl!))) throw new Error("robots.txt disallows the listings page");
        const page = await loadPage(ctx, s.listingsUrl!);
        const cards = extractCreListings(page.html, page.url ?? s.listingsUrl!);
        d.found = cards.length;
        botWall = !cards.length && isBotWall(page.html);
        found += cards.length;
        for (const c of cards) {
          const k = addressKey(c.property);
          if ((k && keys.has(k)) || urls.has(c.url)) {
            dupes++;
            continue;
          }
          let dist: { miles: number; driveMin: number } | null = null;
          if (geocodes < MAX_GEOCODES && c.property && Date.now() < deadline - 25_000) {
            geocodes++;
            dist = await distanceFromHQ(`${c.property}${/,/.test(c.property) ? "" : c.region !== "Unknown" ? `, ${c.region}` : ""}`);
          }
          const sc = scoreVpDeal({ ...c, distanceMiles: dist?.miles, driveTimeMin: dist?.driveMin });
          const kill = sc.suggestedStatus === "Killed / Passed";
          await prisma.vpDeal.create({
            data: {
              dealCode: `VP-${code++}`,
              property: c.property!,
              asset: c.asset,
              region: c.region,
              unitsOrSf: c.unitsOrSf,
              askPrice: c.askPrice,
              noi: c.noi,
              capAtAsk: c.capAtAsk,
              yearBuilt: c.yearBuilt,
              freeMarketPct: c.freeMarketPct,
              driveTimeMin: dist?.driveMin ?? null,
              status: kill ? "Killed / Passed" : "New",
              liveOrArchive: kill ? "Archive" : "Live",
              whyKilledOrIssue: kill ? `Auto-kill (playbook): ${sc.kills.join("; ")}` : null,
              listingUrl: c.url,
              sourceName: s.name,
              brokerFirm: s.name,
              mandateFit: sc.fit,
              gateReason: sc.gateReason,
              latestNote: c.text.slice(0, 500),
              refreshLogId: log.id,
            },
          });
          if (k) keys.add(k);
          urls.add(c.url);
          d.added++;
          added++;
          if (kill) (d.killed++, killed++);
        }
        d.ok = true;
        if (!cards.length) d.note = "No property cards found (JS-rendered page or no address-style listings) — check the URL";
        await prisma.vpSource.update({ where: { id: s.id }, data: { lastRunAt: new Date(), lastError: cards.length ? null : d.note, dealsFound: { increment: d.added } } });
      } catch (e) {
        d.note = redactSecrets((e as Error).message).slice(0, 240);
        await prisma.vpSource.update({ where: { id: s.id }, data: { lastRunAt: new Date(), lastError: d.note } });
      }
      await record(s, d, startedAt, botWall);
    }
  } finally {
    await ctx.close();
  }
  const errors = details.filter((x) => !x.ok).length;
  const status = !sources.length ? "skipped" : errors === 0 ? "success" : errors < details.length ? "partial" : "failed";
  await prisma.vpRefreshLog.update({
    where: { id: log.id },
    data: {
      status, finishedAt: new Date(), sourcesScanned: details.length, sourcesSucceeded: details.length - errors, listingsFound: found, newDealsAdded: added, autoKilled: killed, duplicates: dupes,
      errors: errors ? details.filter((x) => !x.ok).map((x) => `${x.source}: ${x.note}`).join("\n").slice(0, 4000) : null,
      notes: sources.length ? `${added} new (${killed} auto-killed by the playbook) · ${dupes} already in the pipeline` : "No Active VP sources with a listings URL",
      details: JSON.stringify(details),
    },
  });
  return { logId: log.id, status, sources: details.length, newDeals: added, autoKilled: killed, errors };
}
