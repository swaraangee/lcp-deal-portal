import { prisma } from "@/lib/db";
import { PageHeader } from "@/components/ui";
import { fmtDateTime } from "@/lib/format";
import { VP_SCHEDULE_LABEL } from "@/lib/vp/refresh";
import { vpImapAccounts } from "@/lib/vp/email";
import { VpRunButton } from "./VpRunButton";

export const dynamic = "force-dynamic";

/** Next 13:00 UTC (8:00 AM EST — the Vercel cron in vercel.json). */
function nextRun(now = new Date()): Date {
  const n = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 13, 0, 0));
  if (n <= now) n.setUTCDate(n.getUTCDate() + 1);
  return n;
}

const TONE: Record<string, string> = { success: "text-pos", partial: "text-warn", failed: "text-neg", running: "text-accent-deep", skipped: "text-muted" };

export default async function VpLogsPage() {
  const logs = await prisma.vpRefreshLog.findMany({ orderBy: { timestamp: "desc" }, take: 120 });
  const next = nextRun();
  const inbox = vpImapAccounts().map((a) => a.user);
  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader
        title="Refresh Logs"
        subtitle={
          <span className="num">
            VP web + email refresh history · {VP_SCHEDULE_LABEL} · next auto-run {next.toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} ET
            <br />
            Inbox: {inbox.length ? inbox.join(", ") : "not connected (set VP_IMAP_HOST / VP_EMAIL_USER / VP_EMAIL_PASS)"}
          </span>
        }
        right={<VpRunButton />}
      />
      <div className="flex-1 px-4 py-5 md:px-8 md:py-6">
        <div className="scroll-thin overflow-x-auto rounded-xl border border-line bg-surface">
          <table className="w-full min-w-[980px] text-[12px]">
            <thead className="border-b border-line bg-alabaster text-left text-[10.5px] uppercase tracking-[0.08em] text-muted">
              <tr>
                <th className="px-3 py-2 font-semibold">Started</th>
                <th className="px-3 py-2 font-semibold">Kind</th>
                <th className="px-3 py-2 font-semibold">Trigger</th>
                <th className="px-3 py-2 font-semibold">Status</th>
                <th className="px-3 py-2 text-right font-semibold">Sources</th>
                <th className="px-3 py-2 text-right font-semibold">Found</th>
                <th className="px-3 py-2 text-right font-semibold">New Deals</th>
                <th className="px-3 py-2 text-right font-semibold">Auto-killed</th>
                <th className="px-3 py-2 text-right font-semibold">Emails</th>
                <th className="px-3 py-2 font-semibold">Notes / errors</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-2">
              {logs.length === 0 && (
                <tr><td colSpan={10} className="px-4 py-12 text-center text-muted">No VP refresh has run yet. The first one runs at 8:00 AM EST, or click Run VP Refresh Now.</td></tr>
              )}
              {logs.map((l) => (
                <tr key={l.id} className="align-top hover:bg-alabaster">
                  <td className="num whitespace-nowrap px-3 py-2 text-ink">{fmtDateTime(l.timestamp)}{l.finishedAt && <div className="text-[10.5px] text-faint">{Math.max(1, Math.round((l.finishedAt.getTime() - l.timestamp.getTime()) / 1000))}s</div>}</td>
                  <td className="px-3 py-2 capitalize">{l.kind}</td>
                  <td className="px-3 py-2 text-muted">{l.trigger}</td>
                  <td className={`px-3 py-2 font-medium capitalize ${TONE[l.status] ?? "text-ink"}`}>{l.status}</td>
                  <td className="num px-3 py-2 text-right">{l.kind === "web" ? `${l.sourcesSucceeded}/${l.sourcesScanned}` : "—"}</td>
                  <td className="num px-3 py-2 text-right">{l.listingsFound}</td>
                  <td className="num px-3 py-2 text-right font-medium text-ink">{l.newDealsAdded}</td>
                  <td className="num px-3 py-2 text-right">{l.autoKilled}</td>
                  <td className="num px-3 py-2 text-right">{l.kind === "email" ? l.emailsImported : "—"}</td>
                  <td className="max-w-[420px] px-3 py-2 text-muted">
                    {l.notes}
                    {l.errors && <details className="mt-1"><summary className="cursor-pointer text-neg">Errors</summary><pre className="mt-1 whitespace-pre-wrap text-[11px] text-neg">{l.errors}</pre></details>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
