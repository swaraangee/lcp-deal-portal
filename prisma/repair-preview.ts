/**
 * Lists every saved Website Deal that earlier scans misread and what it would be corrected to. Saves nothing: it has no
 * write code, and its queries run in a transaction the database itself refuses to let write.
 *   npm run db:repair-preview                     summary, then every change
 *   npm run db:repair-preview -- --csv out.csv    also writes the full list to a file
 */
import { writeFileSync } from "node:fs";
import { prisma } from "../src/lib/db";
import { setActiveMandate } from "../src/lib/criteria";
import { assessDeal } from "../src/lib/deals";
import { checkFinancials } from "../src/lib/financials";
import { proposeRepair, repairContext, type Change, type RepairField } from "../src/lib/repair";
import { domainOf, platformName } from "../src/lib/sources";

const show = (v: Change["from"]) => (v == null ? "blank" : typeof v === "number" ? `$${v.toLocaleString("en-US")}` : v);
const cell = (v: unknown) => {
  const s = String(v ?? "");
  // a leading = + - @ would run as a formula in Excel
  return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

async function main() {
  const { deals, sources, rules } = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      return {
        deals: await tx.deal.findMany({ where: { origin: "scrape", movedToCimTracker: false }, include: { _count: { select: { activity: true } } } }),
        sources: await tx.source.findMany({ select: { name: true, url: true } }),
        rules: await tx.mandateRule.findMany({ where: { active: true }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] }),
      };
    },
    { timeout: 50_000, maxWait: 15_000 },
  );
  setActiveMandate(rules);
  const ctx = repairContext(deals, sources.map((s) => ({ name: platformName(s.name), domain: domainOf(s.url) })));
  const all = deals.map((d) => ({ ...proposeRepair(d, ctx), worked: d.status !== "New" || Boolean(d.notes) || Boolean(d.assignedTo) || d._count.activity > 0 }));
  // deals a teammate has worked are listed for them to correct, never proposed
  const repairs = all.filter((r) => !r.worked && r.changes.length);
  const byHand = all.filter((r) => r.check.length || (r.worked && r.changes.length));

  const badge = (d: (typeof deals)[number]) => assessDeal({ ...d, ...checkFinancials(d).fin, sector: null }).fitBadge;
  const count = (list: string[]) => list.reduce<Record<string, number>>((n, k) => ({ ...n, [k]: (n[k] ?? 0) + 1 }), {});
  const fields = count(repairs.flatMap((r) => r.changes.map((c) => c.field as RepairField)));
  console.log(`${deals.length} website deals checked · ${repairs.length} would be corrected · ${byHand.length} to check by hand · nothing saved\n`);
  console.log("Corrections by field:", fields);
  console.log("Corrected deals by source:", count(repairs.map((r) => r.deal.sourcePlatform ?? "?")));
  console.log("Fit now:", count(deals.map((d) => d.fitBadge)));
  console.log("Fit after a re-score alone:", count(deals.map(badge)));
  const fixed = new Map(repairs.map((r) => [r.deal.id, r.next]));
  const after = deals.map((d) => ({ was: d.fitBadge, d: fixed.get(d.id) ?? d, fit: badge(fixed.get(d.id) ?? d) }));
  console.log("Fit after repair and re-score:", count(after.map((x) => x.fit)));
  console.log("\n== Strong and Partial Fit after repair and re-score");
  for (const x of after.filter((x) => /Strong|Partial/.test(x.fit)).sort((a, b) => b.fit.localeCompare(a.fit)))
    console.log(`${x.fit} (now ${x.was}) | ${x.d.title.slice(0, 80)} | ${x.d.state ?? "?"} | asking ${show(x.d.askingPrice)} | EBITDA ${show(x.d.ebitda)} | cash flow ${show(x.d.cashFlow)} | ${x.d.sourcePlatform}`);

  const order = [...repairs].sort((a, b) => (a.deal.sourcePlatform ?? "").localeCompare(b.deal.sourcePlatform ?? ""));
  let source = "";
  for (const r of order) {
    if (r.deal.sourcePlatform !== source) console.log(`\n== ${(source = r.deal.sourcePlatform ?? "?")}`);
    console.log(`${r.next.title.slice(0, 90)}  [${r.deal.id}]`);
    for (const c of r.changes) console.log(`   ${c.field}: ${show(c.from)} → ${show(c.to)}  (${c.why})`);
  }
  console.log(`\n== Check by hand (${byHand.length})`);
  for (const r of byHand) for (const c of [...r.check, ...(r.worked ? r.changes : [])]) console.log(`${r.deal.title.slice(0, 70)} [${r.deal.sourcePlatform}]: ${c.field} saved ${show(c.from)}, card ${show(c.to)}  (${r.worked ? "already worked by the team; " : ""}${c.why})`);

  const at = process.argv.indexOf("--csv");
  if (at > 0 && process.argv[at + 1]) {
    const rows = [
      ...order.flatMap((r) => r.changes.map((c) => ["correct", r, c] as const)),
      ...byHand.flatMap((r) => [...r.check, ...(r.worked ? r.changes : [])].map((c) => ["check by hand", r, c] as const)),
    ];
    writeFileSync(process.argv[at + 1], ["Action,Source,Deal,Field,Saved,Corrected,Reason,Link,Deal ID", ...rows.map(([a, r, c]) => [a, r.deal.sourcePlatform, r.next.title, c.field, c.from ?? "", c.to ?? "", c.why, r.deal.listingUrl, r.deal.id].map(cell).join(","))].join("\n"));
    console.log(`\nFull list written to ${process.argv[at + 1]}`);
  }
}
main()
  .catch((e: unknown) => {
    console.error(String((e as Error).message).replace(/postgres(?:ql)?:\/\/\S+/g, "[database]"));
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
