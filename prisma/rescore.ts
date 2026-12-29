/**
 * CLI twin of "Re-Score Existing Deals": re-applies the mandate stored in the database to every deal.
 *   npm run db:rescore -- --dry-run   prints every badge change and every figure that would be blanked, without updating any deal
 */
import { rescoreAll } from "../src/lib/rescore";
import { prisma } from "../src/lib/db";

const dryRun = process.argv.includes("--dry-run");
rescoreAll({ dryRun })
  .then((r) => {
    if (dryRun) {
      console.log(`Badge changes (${r.samples.length}):`);
      for (const s of r.samples) console.log(`  ${s}`);
      console.log(`\nFigures that would be blanked (${r.blanked.length}):`);
      for (const b of r.blanked) console.log(`  ${b.title.slice(0, 70)} [${b.id}]: ${b.field} $${b.value.toLocaleString("en-US")} → blank — ${b.note}`);
      console.log("");
    }
    console.log(`${dryRun ? "Dry run, nothing saved:" : "Rescored"} ${r.total} deals · ${r.changed} updated · ${r.reclassified} re-classified`, { before: r.before, after: r.after });
  })
  .finally(() => prisma.$disconnect());
