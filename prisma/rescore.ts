/** CLI twin of "Re-Score Existing Deals": re-applies the mandate stored in the database to every deal. */
import { rescoreAll } from "../src/lib/rescore";
import { prisma } from "../src/lib/db";

rescoreAll()
  .then((r) => console.log(`Rescored ${r.total} deals · ${r.changed} updated · ${r.reclassified} re-classified`, { before: r.before, after: r.after }))
  .finally(() => prisma.$disconnect());
