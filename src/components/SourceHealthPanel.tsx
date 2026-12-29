import { CircleCheck, TriangleAlert } from "lucide-react";
import { cx } from "@/lib/format";
import { Chip } from "@/components/ui";
import { HEALTH_STATUSES, type HealthRow, type HealthStatus } from "@/lib/source-health";

const TONE: Record<HealthStatus, "neg" | "default" | "gold" | "pos"> = { Error: "neg", Blocked: "neg", Empty: "default", Warning: "gold", OK: "pos" };
const when = (iso: string) => `${new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} ET`;
const took = (ms: number | null) => (ms == null ? "—" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

/** Source Health report. Presentational only: each portal's page passes in its own rows. */
export function SourceHealthPanel({ rows }: { rows: HealthRow[] }) {
  const attention = rows.filter((r) => r.attention);
  const healthy = rows.filter((r) => r.health && !r.attention);
  const pending = rows.filter((r) => !r.health);
  const byStatus = HEALTH_STATUSES.filter((s) => s !== "OK").map((s) => [s, attention.filter((r) => r.health!.status === s).length] as const).filter(([, n]) => n);
  const stale = attention.filter((r) => r.health!.status === "OK").length;
  return (
    <section aria-labelledby="source-health" className="overflow-hidden rounded-xl border border-line bg-surface">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 px-4 py-3">
        <h2 id="source-health" className="text-[13px] font-semibold text-ink">Source Health</h2>
        <span className="num inline-flex items-center gap-1.5 text-[12px] text-ink-2"><CircleCheck size={13} className="text-pos" /> <b className="font-semibold">{healthy.length}</b> healthy</span>
        <span className="num inline-flex items-center gap-1.5 text-[12px] text-ink-2"><TriangleAlert size={13} className={attention.length ? "text-warn" : "text-faint"} /> <b className="font-semibold">{attention.length}</b> need manual attention</span>
        <span className="num text-[11.5px] text-faint">
          {[...byStatus.map(([s, n]) => `${n} ${s}`), stale ? `${stale} not scanned recently` : null, pending.length ? `${pending.length} awaiting first scan` : null].filter(Boolean).join(" · ")}
        </span>
      </div>
      {attention.length > 0 && <div className="scroll-thin max-h-[440px] overflow-auto border-t border-line"><Table rows={attention} /></div>}
      {healthy.length + pending.length > 0 && (
        <details className="border-t border-line">
          <summary className="num cursor-pointer px-4 py-2.5 text-[12px] text-muted hover:text-ink">Show {healthy.length} healthy{pending.length ? ` and ${pending.length} not yet scanned` : ""}</summary>
          <div className="scroll-thin max-h-[440px] overflow-auto border-t border-line"><Table rows={[...healthy, ...pending]} /></div>
        </details>
      )}
      {rows.length === 0 && <div className="border-t border-line px-4 py-5 text-[12px] text-muted">No active sources to scan.</div>}
    </section>
  );
}

function Table({ rows }: { rows: HealthRow[] }) {
  return (
    <table className="w-full min-w-[940px] text-left text-[12px]">
      <thead className="sticky top-0 z-[1] bg-alabaster text-[10.5px] uppercase tracking-[0.08em] text-muted">
        <tr>
          <th className="px-4 py-2 font-semibold">Source</th>
          <th className="px-3 py-2 font-semibold">Status</th>
          <th className="px-3 py-2 text-right font-semibold">Listings</th>
          <th className="px-3 py-2 text-right font-semibold">New</th>
          <th className="px-3 py-2 text-right font-semibold">Duration</th>
          <th className="px-3 py-2 font-semibold">Reason</th>
          <th className="px-3 py-2 font-semibold">Last returned listings</th>
          <th className="px-3 py-2 font-semibold">Last scan</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-line-2">
        {rows.map(({ id, name, url, health: h, stale, attention }) => (
          <tr key={id} className="align-top hover:bg-alabaster">
            <td className="px-4 py-2 font-medium text-ink">
              {url ? <a href={url} target="_blank" rel="noreferrer" className="hover:text-accent-deep hover:underline">{name}</a> : name}
              {attention && <span className="ml-2 inline-block whitespace-nowrap rounded-full border border-line-strong px-1.5 text-[10.5px] font-medium leading-4 text-warn">Needs manual check</span>}
            </td>
            <td className="px-3 py-2">{h ? <Chip tone={TONE[h.status]}>{h.status}</Chip> : <span className="text-faint">Not scanned yet</span>}</td>
            <td className="num px-3 py-2 text-right">{h?.listings ?? "—"}</td>
            <td className="num px-3 py-2 text-right">{h?.newListings ?? "—"}</td>
            <td className="num whitespace-nowrap px-3 py-2 text-right text-muted">{took(h?.durationMs ?? null)}</td>
            <td className="max-w-[300px] px-3 py-2 text-muted">{[stale ? "No scan in over 36 hours" : null, h?.reason].filter(Boolean).join(" · ") || "—"}</td>
            <td className="num whitespace-nowrap px-3 py-2 text-ink-2">{h?.lastSuccessAt ? when(h.lastSuccessAt) : h ? "None on record" : "—"}</td>
            <td className={cx("num whitespace-nowrap px-3 py-2", stale ? "text-warn" : "text-muted")}>{h ? when(h.checkedAt) : "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
