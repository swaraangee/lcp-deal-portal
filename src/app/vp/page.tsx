import Link from "next/link";
import { prisma } from "@/lib/db";
import { PageHeader } from "@/components/ui";
import { fmtDateTime } from "@/lib/format";
import { VP_REGIONS, VP_STATUSES } from "@/lib/vp/constants";
import { BriefEditor } from "./BriefEditor";

export const dynamic = "force-dynamic";

/** One-minute view before the Moses meeting. */
export default async function VpSummaryPage() {
  const [byStatus, byRegion, needsInfo, openItems, brief, lastRun, live] = await Promise.all([
    prisma.vpDeal.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.vpDeal.groupBy({ by: ["region"], where: { liveOrArchive: "Live" }, _count: { _all: true } }),
    prisma.vpDeal.count({ where: { mandateFit: "Needs Info", liveOrArchive: "Live" } }),
    prisma.vpOpenItem.count({ where: { done: false } }),
    prisma.vpBrief.findMany({ orderBy: [{ position: "asc" }, { createdAt: "asc" }] }),
    prisma.vpRefreshLog.findFirst({ where: { kind: "web", status: { not: "running" } }, orderBy: { timestamp: "desc" } }),
    prisma.vpDeal.count({ where: { liveOrArchive: "Live" } }),
  ]);
  const status = Object.fromEntries(byStatus.map((r) => [r.status, r._count._all]));
  const region = Object.fromEntries(byRegion.map((r) => [r.region, r._count._all]));
  const total = byStatus.reduce((s, r) => s + r._count._all, 0);
  const kpis: { label: string; value: number; href: string; tone?: string }[] = [
    { label: "HOT", value: status.HOT ?? 0, href: "/vp/hot", tone: "text-neg" },
    { label: "New / Screening", value: (status.New ?? 0) + (status.Screening ?? 0), href: "/vp/fresh", tone: "text-accent-deep" },
    { label: "Needs Info", value: needsInfo, href: "/vp/deals?fit=Needs%20Info" },
    { label: "Open Items", value: openItems, href: "/vp/open-items" },
    { label: "Live Deals", value: live, href: "/vp/deals" },
  ];
  const maxRegion = Math.max(1, ...Object.values(region));

  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader
        title="Summary"
        subtitle={
          <span className="num">
            One-minute view before the Moses meeting · {total} deals on the book
            {lastRun && <> · last refresh {fmtDateTime(lastRun.timestamp)} ({lastRun.newDealsAdded} new)</>}
          </span>
        }
      />
      <div className="flex-1 space-y-6 px-4 py-5 md:px-8 md:py-6">
        <section className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5" aria-label="Key counts">
          {kpis.map((k) => (
            <Link key={k.label} href={k.href} className="rounded-xl border border-line bg-surface px-4 py-3.5 transition-colors hover:border-accent-line hover:bg-accent-soft">
              <div className="text-[11px] font-medium uppercase tracking-[0.1em] text-muted">{k.label}</div>
              <div className={`num mt-1 font-serif text-[30px] leading-none ${k.tone ?? "text-ink"}`}>{k.value}</div>
            </Link>
          ))}
        </section>

        <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
          <section className="rounded-xl border border-line bg-surface p-5">
            <h2 className="flex items-center justify-between text-[13px] font-semibold text-ink">
              What Moses should know
              <span className="text-[11px] font-normal text-faint">Click a bullet to edit</span>
            </h2>
            <BriefEditor initial={brief.map((b) => ({ id: b.id, text: b.text }))} />
          </section>

          <div className="space-y-6">
            <section className="rounded-xl border border-line bg-surface p-5">
              <h2 className="mb-3 text-[13px] font-semibold text-ink">By status</h2>
              <div className="grid grid-cols-3 gap-2">
                {VP_STATUSES.map((s) => (
                  <Link key={s} href={`/vp/deals?status=${encodeURIComponent(s)}`} className="rounded-md border border-line-2 px-2.5 py-2 hover:border-line-strong">
                    <div className="truncate text-[11px] text-muted">{s}</div>
                    <div className="num text-[16px] font-semibold text-ink">{status[s] ?? 0}</div>
                  </Link>
                ))}
              </div>
            </section>
            <section className="rounded-xl border border-line bg-surface p-5">
              <h2 className="mb-3 text-[13px] font-semibold text-ink">Live deals by region</h2>
              <ul className="space-y-1.5">
                {VP_REGIONS.map((r) => (
                  <li key={r}>
                    <Link href={`/vp/deals?region=${encodeURIComponent(r)}`} className="group grid grid-cols-[170px_1fr_32px] items-center gap-3 text-[12px]">
                      <span className="truncate text-ink-2 group-hover:text-ink">{r}</span>
                      <span className="h-2 overflow-hidden rounded-full bg-line-2">
                        <span className="block h-full rounded-full bg-accent" style={{ width: `${((region[r] ?? 0) / maxRegion) * 100}%` }} />
                      </span>
                      <span className="num text-right font-medium text-ink">{region[r] ?? 0}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
