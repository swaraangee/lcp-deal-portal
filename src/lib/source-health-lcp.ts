/** LCP Source Health storage. Server-only: reads and writes AppMeta / RefreshLog / Source, never a Vp* table. */
import { prisma } from "./db";
import { healthFromHistory, nextHealth, parseHealth, sortHealthRows, toHealthRow, type HealthRow, type ScanOutcome, type SourceHealth } from "./source-health";
import type { SourceRunResult } from "./types";

const PREFIX = "sourceHealth:";
const HISTORY_RUNS = 14;

/** Health by source id; sources without telemetry yet are rebuilt from recent refresh logs. */
export async function loadSourceHealth(sources: { id: string; name: string }[]): Promise<Map<string, SourceHealth>> {
  const out = new Map<string, SourceHealth>();
  const rows = await prisma.appMeta.findMany({ where: { key: { in: sources.map((s) => PREFIX + s.id) } } });
  for (const r of rows) {
    const h = parseHealth(r.value);
    if (h) out.set(r.key.slice(PREFIX.length), h);
  }
  const missing = sources.filter((s) => !out.has(s.id));
  if (!missing.length) return out;
  const logs = await prisma.refreshLog.findMany({ where: { status: { not: "running" }, details: { not: null } }, orderBy: { startedAt: "desc" }, take: HISTORY_RUNS, select: { startedAt: true, finishedAt: true, details: true } });
  const past = healthFromHistory(
    logs.reverse().flatMap((l) => {
      let details: SourceRunResult[] = [];
      try {
        details = JSON.parse(l.details!) as SourceRunResult[];
      } catch {
        /* unreadable log: skip */
      }
      return details.map((d) => ({ source: d.source, outcome: { ok: d.ok, listings: d.listingsFound, newListings: d.newDeals, durationMs: d.durationMs ?? null, error: d.error, at: l.finishedAt ?? l.startedAt } }));
    }),
  );
  for (const s of missing) {
    const h = past.get(s.name);
    if (h) out.set(s.id, h);
  }
  return out;
}

/** Records one finished scan. A telemetry failure is logged and swallowed: it must never interrupt scraping. */
export async function recordSourceHealth(sourceId: string, prev: SourceHealth | undefined, run: ScanOutcome): Promise<SourceHealth> {
  const health = nextHealth(prev, run);
  const key = PREFIX + sourceId;
  const value = JSON.stringify(health);
  await prisma.appMeta.upsert({ where: { key }, create: { key, value }, update: { value } }).catch(() => console.error("LCP source health could not be saved"));
  return health;
}

/** Rows for the Source Health panel: every source the refresh scans. */
export async function sourceHealthRows(): Promise<HealthRow[]> {
  const sources = await prisma.source.findMany({ where: { active: true, OR: [{ scraperKey: { not: null } }, { url: { not: null } }] }, select: { id: true, name: true, url: true } });
  const health = await loadSourceHealth(sources);
  return sortHealthRows(sources.map((s) => toHealthRow(s, health.get(s.id) ?? null)));
}
