/**
 * CLI twin of "Re-Score Existing Deals": re-applies the mandate stored in the database to every deal.
 *   npm run db:rescore -- --dry-run   prints what would change and why, without updating any deal
 */
import { rescoreAll } from "../src/lib/rescore";
import { prisma } from "../src/lib/db";

const dryRun = process.argv.includes("--dry-run");
rescoreAll({ dryRun })
  .then((r) => {
    if (dryRun) for (const s of r.samples) console.log(`  ${s}`);
    console.log(`${dryRun ? "Dry run, nothing saved:" : "Rescored"} ${r.total} deals · ${r.changed} updated · ${r.reclassified} re-classified`, { before: r.before, after: r.after });
  })
  .finally(() => prisma.$disconnect());
