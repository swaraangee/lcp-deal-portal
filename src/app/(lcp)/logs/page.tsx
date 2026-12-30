import { prisma } from "@/lib/db";
import { PageHeader, Chip, MissedRunNote } from "@/components/ui";
import { cx, fmtDateTime } from "@/lib/format";
import type { SourceRunResult } from "@/lib/types";
import { DAILY_SCHEDULE_LABEL, dailyRunsFor, getLastAutoRun, getMissedRun } from "@/lib/daily-refresh";
import { RunDailyButton } from "./RunDailyButton";

export const dynamic = "force-dynamic";

function duration(a: Date, b: Date | null) {
  if (!b) return "running…";
  const s = Math.round((b.getTime() - a.getTime()) / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

export default async function LogsPage() {
  const [logs, meta, lastAuto, missed] = await Promise.all([prisma.refreshLog.findMany({ orderBy: { startedAt: "desc" }, take: 50 }), prisma.appMeta.findUnique({ where: { key: "lastRefreshed" } }), getLastAutoRun(), getMissedRun()]);
  const daily = await dailyRunsFor(logs.map((l) => l.id));
  return (
    <div>
      <PageHeader
        title="Refresh Logs"
        subtitle={
          <span className="num">
            Every refresh run, per-source results, and dedupe counts · Last refreshed {meta ? fmtDateTime(meta.value) : "never"}
            <br />
            Next Scheduled Refresh: <b className="font-medium text-ink-2">{DAILY_SCHEDULE_LABEL}</b> (email + all active sources) · Last Auto-Run:{" "}
            {lastAuto ? (
              <b className={cx("font-medium", lastAuto.status === "success" ? "text-pos" : lastAuto.status === "running" ? "text-ink-2" : lastAuto.status === "partial" ? "text-ink-2" : "text-neg")}>
                {fmtDateTime(lastAuto.startedAt)} · {lastAuto.trigger === "cron" ? "scheduled" : "manual"} · {lastAuto.status}
              </b>
            ) : (
              <b className="font-medium text-ink-2">not yet run</b>
            )}
            <MissedRunNote missed={missed} />
          </span>
        }
        right={<RunDailyButton />}
      />
      <div className="space-y-3 px-4 py-5 md:px-8">
        {logs.length === 0 && (
          <div className="rounded-lg border border-line bg-surface px-6 py-14 text-center">
            <div className="font-serif text-[18px] text-ink">No refresh runs yet</div>
            <div className="mt-1 text-[12px] text-muted">Click “Refresh Deal Feed” on the Deal Pipeline to scrape the public listing pages.</div>
          </div>
        )}
        {logs.map((l) => {
          const details: SourceRunResult[] = l.details ? JSON.parse(l.details) : [];
          const d = daily.get(l.id);
          return (
            <details key={l.id} className="group rounded-lg border border-line bg-surface" open={l === logs[0]}>
              <summary className="flex cursor-pointer list-none items-center gap-4 px-4 py-3">
                <Chip tone={l.status === "success" ? "pos" : l.status === "running" ? "gold" : l.status === "partial" ? "default" : "neg"}>{l.status}</Chip>
                <span className="num text-[13px] font-medium text-ink">{fmtDateTime(l.startedAt)}</span>
                <span className="num text-[12px] text-muted">
                  {l.sourcesSucceeded}/{l.sourcesAttempted} sources · {l.listingsFound} listings · <b className="font-medium text-ink">{l.newDeals} new</b> · {l.duplicates} duplicates · {duration(l.startedAt, l.finishedAt)}
                </span>
                {d && (
                  <span className={cx("num text-[12px]", d.emailError ? "text-neg" : "text-muted")} title={d.emailError ?? undefined}>
                    <Chip tone="gold">{d.trigger === "cron" ? "8 AM auto-run" : "daily · manual"}</Chip> {d.emailError ? `Email sync failed: ${d.emailError.slice(0, 80)}` : `${d.emailsImported} emails imported · ${d.emailDeals} email deals`} · {details.filter((x) => !x.ok).length} source errors
                  </span>
                )}
                <span className="ml-auto text-[11px] text-faint group-open:hidden">Show sources ▾</span>
              </summary>
              <div className="scroll-thin overflow-x-auto border-t border-line">
                <table className="w-full min-w-[760px] border-collapse text-left">
                  <thead>
                    <tr className="bg-alabaster text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted">
                      <th className="px-4 py-2">Source</th>
                      <th className="px-3 py-2">Method</th>
                      <th className="px-3 py-2 text-right">Listings</th>
                      <th className="px-3 py-2 text-right">New</th>
                      <th className="px-3 py-2 text-right">Dupes</th>
                      <th className="px-3 py-2">Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {details.map((d) => (
                      <tr key={d.source} className="border-t border-line-2 align-top">
                        <td className="px-4 py-2 text-[12px]">
                          <div className="font-medium text-ink-2">{d.source}</div>
                          {d.url && <a href={d.url} target="_blank" rel="noreferrer" className="block max-w-[340px] truncate text-[11px] text-faint hover:text-accent-deep">{d.url}</a>}
                        </td>
                        <td className="px-3 py-2 text-[12px] text-muted">{d.method}</td>
                        <td className="num px-3 py-2 text-right text-[12px]">{d.listingsFound}</td>
                        <td className={cx("num px-3 py-2 text-right text-[12px]", d.newDeals ? "font-medium text-accent-deep" : "text-muted")}>{d.newDeals}</td>
                        <td className="num px-3 py-2 text-right text-[12px] text-muted">{d.duplicates}</td>
                        <td className="px-3 py-2 text-[12px]">
                          {d.ok && !d.error ? <span className="text-pos">OK</span> : <span className={d.ok ? "text-muted" : "text-neg"}>{d.error ?? "Failed"}</span>}
                          {d.newTitles && d.newTitles.length > 0 && <div className="mt-0.5 line-clamp-2 text-[11px] text-faint">{d.newTitles.join(" · ")}</div>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {details.length === 0 && <div className="px-4 py-3 text-[12px] text-muted">No source results recorded yet.</div>}
              </div>
            </details>
          );
        })}
      </div>
    </div>
  );
}
