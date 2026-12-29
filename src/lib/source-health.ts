/**
 * Source Health: per-source scan telemetry, shared logic only. Pure — no database access, so LCP and VP can both use it
 * without their data ever meeting. Storage: lib/source-health-lcp.ts (AppMeta) and lib/vp/source-health.ts (VpMeta).
 */
export const HEALTH_STATUSES = ["Error", "Blocked", "Empty", "Warning", "OK"] as const; // display order: worst first
export type HealthStatus = (typeof HEALTH_STATUSES)[number];

export interface SourceHealth {
  status: HealthStatus;
  listings: number;
  newListings: number;
  /** null when rebuilt from refresh logs written before telemetry existed */
  durationMs: number | null;
  reason: string | null;
  checkedAt: string;
  /** Last scan that returned listings (OK or Warning) */
  lastSuccessAt: string | null;
  /** Listings on the last OK scan: what the next scan is compared with */
  baseline: number | null;
  /** First scan of the current run of Warnings */
  warningSince: string | null;
}

/** What one scan of one source produced. */
export interface ScanOutcome {
  ok: boolean;
  listings: number;
  newListings: number;
  durationMs: number | null;
  error?: string | null;
  /** The page itself was a CAPTCHA / bot wall, even though it loaded */
  botWall?: boolean;
  at: Date;
}

export const DROP_RATIO = 0.5;
/** A Warning keeps the old baseline, so a drop isn't forgotten on the next scan; after this long the new level is accepted. */
const WARNING_HOLD_MS = 7 * 86_400_000;
/** Scans run daily: no result for this long means the scan itself isn't reaching the source. */
export const STALE_MS = 36 * 3_600_000;

const UNBLOCKER_HTTP = /\b(ScrapingBee|ZenRows|Firecrawl|Browserless) HTTP \d+/gi; // the proxy's own failure, not the site's
const BLOCKED = /\b(403|429)\b|captcha|cloudflare|bot[\s-]?wall|challenge|access denied|forbidden|too many requests|robots\.txt/i;
const signal = (msg: string) => msg.replace(/https?:\/\/\S+/gi, " ").replace(UNBLOCKER_HTTP, " ");

/** Removes anything that could be a credential: URL logins, key / token parameters, bearer tokens. */
export function redactSecrets(s: string): string {
  return s
    .replace(/(\w+:\/\/)[^\s/@]+@/g, "$1")
    .replace(/\b(bearer|basic)\s+[\w.~+/=-]+/gi, "$1 [redacted]")
    .replace(/\b([\w-]*(?:api[_-]?key|token|secret|passw(?:or)?d|signature))(["']?\s*[=:]\s*["']?)[^\s&"',;]+/gi, "$1$2[redacted]");
}

function shortReason(status: HealthStatus, error: string | null | undefined, botWall?: boolean): string | null {
  const raw = error ?? "";
  const m = signal(raw);
  if (status === "Blocked") {
    if (/\b429\b|too many requests/i.test(m)) return "HTTP 429 — rate limited";
    if (/\b403\b|forbidden/i.test(m)) return "HTTP 403 — access refused";
    if (botWall || /captcha|cloudflare|challenge|bot[\s-]?wall/i.test(m)) return "CAPTCHA / bot wall";
    if (/robots\.txt/i.test(m)) return "robots.txt disallows the listings page";
    return "Access denied";
  }
  if (status === "Error") {
    // the first failure is the cause; "headless fallback failed: …" after it only says the retry didn't help
    const cause = m.split(/; (?:headless fallback|unblock) failed/i)[0];
    const http = cause.match(/\bHTTP (\d{3})\b/)?.[1];
    if (http) return `HTTP ${http}`;
    if (/time(d)?[\s-]?out|abort/i.test(cause)) return "Timed out";
    if (/fetch failed|enotfound|econn|socket|certificate/i.test(cause)) return "Couldn't connect to the site";
    if (/spa shell|headless browser|javascript/i.test(cause)) return "JavaScript-rendered page — needs a headless browser or unblocker";
    if (!raw) return "Scan failed";
  }
  if (status === "Empty" && /javascript|headless/i.test(m)) return "0 listings — page may need a headless browser";
  if (status === "Empty") return "Page loaded but no listings were found";
  // query strings are dropped entirely: they are noise here and the usual place for keys
  return raw ? redactSecrets(raw).replace(/(https?:\/\/[^\s?]+)\?\S*/gi, "$1").replace(/\s+/g, " ").trim().slice(0, 140) : null;
}

/** Folds one scan into a source's health. */
export function nextHealth(prev: SourceHealth | null | undefined, run: ScanOutcome): SourceHealth {
  const at = run.at.toISOString();
  const baseline = prev?.baseline ?? null;
  const blocked = Boolean(run.botWall) || BLOCKED.test(signal(run.error ?? ""));
  const dropped = run.listings > 0 && baseline != null && run.listings <= baseline * (1 - DROP_RATIO);
  const heldFor = prev?.warningSince ? run.at.getTime() - Date.parse(prev.warningSince) : 0;

  let status: HealthStatus;
  if (!run.ok) status = blocked ? "Blocked" : "Error";
  else if (run.listings === 0) status = blocked ? "Blocked" : "Empty";
  else status = dropped && heldFor < WARNING_HOLD_MS ? "Warning" : "OK";

  let reason = shortReason(status, run.error, run.botWall);
  if (status === "Warning") reason = [`Down ${Math.round((1 - run.listings / baseline!) * 100)}% from ${baseline} listings`, reason].filter(Boolean).join(" · ");
  const returned = status === "OK" || status === "Warning";
  return {
    status, listings: run.listings, newListings: run.newListings, durationMs: run.durationMs, reason,
    checkedAt: at,
    lastSuccessAt: returned ? at : prev?.lastSuccessAt ?? null,
    baseline: status === "OK" ? run.listings : baseline,
    // an outage in the middle of a drop doesn't restart the clock
    warningSince: status === "OK" ? null : status === "Warning" ? prev?.warningSince ?? at : prev?.warningSince ?? null,
  };
}

/** Health by source name, replayed from past refresh logs (oldest first): the baseline before telemetry existed. */
export function healthFromHistory(runs: { source: string; outcome: ScanOutcome }[]): Map<string, SourceHealth> {
  const out = new Map<string, SourceHealth>();
  for (const r of runs) out.set(r.source, nextHealth(out.get(r.source), r.outcome));
  return out;
}

export function parseHealth(value: string): SourceHealth | null {
  try {
    const h = JSON.parse(value) as SourceHealth;
    return HEALTH_STATUSES.includes(h?.status) && h.checkedAt ? h : null;
  } catch {
    return null;
  }
}

export interface HealthRow {
  id: string;
  name: string;
  url: string | null;
  health: SourceHealth | null; // null = never scanned
  stale: boolean;
  attention: boolean;
}

export function toHealthRow(s: { id: string; name: string; url: string | null }, health: SourceHealth | null, now = Date.now()): HealthRow {
  const stale = health != null && now - Date.parse(health.checkedAt) > STALE_MS;
  return { id: s.id, name: s.name, url: s.url, health, stale, attention: health != null && (health.status !== "OK" || stale) };
}

/** Problems first (worst status, then the ones that worked most recently), then healthy, then never scanned. */
export function sortHealthRows(rows: HealthRow[]): HealthRow[] {
  const rank = (r: HealthRow) => (r.attention ? HEALTH_STATUSES.indexOf(r.health!.status) : r.health ? 10 : 11);
  return [...rows].sort((a, b) => rank(a) - rank(b) || (b.health?.lastSuccessAt ?? "").localeCompare(a.health?.lastSuccessAt ?? "") || a.name.localeCompare(b.name));
}
