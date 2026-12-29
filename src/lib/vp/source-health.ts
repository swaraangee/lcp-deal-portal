/** VP Source Health storage. Server-only: reads and writes VpMeta / VpRefreshLog / VpSource, never an LCP table. */
import { prisma } from "@/lib/db";
import { healthFromHistory, nextHealth, parseHealth, sortHealthRows, toHealthRow, type HealthRow, type HealthStatus, type ScanOutcome, type SourceHealth } from "@/lib/source-health";
import { writeVpMeta } from "./meta";

const PREFIX = "sourceHealth:";
const HISTORY_RUNS = 14;

/** One source's entry in VpRefreshLog.details. */
export interface VpSourceRunResult {
  source: string;
  ok: boolean;
  found: number;
  added: number;
  killed: number;
  note?: string;
  // telemetry; absent in logs written before Source Health
  status?: HealthStatus;
  durationMs?: number;
  reason?: string | null;
  lastSuccessAt?: string | null;
}

/** Health by source id; sources without telemetry yet are rebuilt from recent VP refresh logs. */
export async function loadVpSourceHealth(sources: { id: string; name: string }[]): Promise<Map<string, SourceHealth>> {
  const out = new Map<string, SourceHealth>();
  const rows = await prisma.vpMeta.findMany({ where: { key: { in: sources.map((s) => PREFIX + s.id) } } });
  for (const r of rows) {
    const h = parseHealth(r.value);
    if (h) out.set(r.key.slice(PREFIX.length), h);
  }
  const missing = sources.filter((s) => !out.has(s.id));
  if (!missing.length) return out;
  const logs = await prisma.vpRefreshLog.findMany({ where: { kind: "web", status: { not: "running" }, details: { not: null } }, orderBy: { timestamp: "desc" }, take: HISTORY_RUNS, select: { timestamp: true, finishedAt: true, details: true } });
  const past = healthFromHistory(
    logs.reverse().flatMap((l) => {
      let details: VpSourceRunResult[] = [];
      try {
        details = JSON.parse(l.details!) as VpSourceRunResult[];
      } catch {
        /* unreadable log: skip */
      }
      return details.map((d) => ({ source: d.source, outcome: { ok: d.ok, listings: d.found, newListings: d.added, durationMs: d.durationMs ?? null, error: d.note, at: l.finishedAt ?? l.timestamp } }));
    }),
  );
  for (const s of missing) {
    const h = past.get(s.name);
    if (h) out.set(s.id, h);
  }
  return out;
}

/** Records one finished scan. A telemetry failure is logged and swallowed: it must never interrupt scraping. */
export async function recordVpSourceHealth(sourceId: string, prev: SourceHealth | undefined, run: ScanOutcome): Promise<SourceHealth> {
  const health = nextHealth(prev, run);
  await writeVpMeta(PREFIX + sourceId, health).catch(() => console.error("VP source health could not be saved"));
  return health;
}

/** Rows for the Source Health panel: every source the VP refresh scans. */
export async function vpSourceHealthRows(): Promise<HealthRow[]> {
  const sources = (await prisma.vpSource.findMany({ where: { status: "Active", listingsUrl: { not: null } }, select: { id: true, name: true, listingsUrl: true } })).map((s) => ({ id: s.id, name: s.name, url: s.listingsUrl }));
  const health = await loadVpSourceHealth(sources);
  return sortHealthRows(sources.map((s) => toHealthRow(s, health.get(s.id) ?? null)));
}
