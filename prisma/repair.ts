/**
 * Applies or undoes the corrections listed by `npm run db:repair-preview`.
 *   npm run db:repair                       shows how many deals would change and past runs; saves nothing
 *   npm run db:repair -- --confirm 385      applies them, if the preview still lists exactly 385 deals
 *   npm run db:repair -- --undo <run id>    puts the replaced values back
 * Fit badges don't change until `npm run db:rescore`.
 */
import { prisma } from "../src/lib/db";
import { applyRepairs, repairRuns, undoRepairs } from "../src/lib/repair-apply";
import { loadRepairs } from "../src/lib/repair-load";

async function main() {
  const args = process.argv.slice(2);
  const value = (flag: string) => (args[0] === flag && args.length === 2 ? args[1] : null);
  const confirm = value("--confirm");
  const undo = value("--undo");
  if (confirm && /^\d+$/.test(confirm)) {
    const r = await applyRepairs(Number(confirm));
    console.log(`${r.applied} deals corrected. Run id: ${r.runId}\nTo undo: npm run db:repair -- --undo ${r.runId}`);
    if (r.skipped.length) console.log(`Skipped, changed since the list was made (${r.skipped.length}):\n  ${r.skipped.join("\n  ")}`);
    console.log("Fit badges are unchanged. Next: npm run db:rescore -- --dry-run");
  } else if (undo) {
    const r = await undoRepairs(undo);
    console.log(`${r.restored} deals restored${r.missing ? ` · ${r.missing} no longer exist` : ""}. Fit badges are unchanged; re-score if you had re-scored after the repair.`);
    for (const k of r.kept) console.log(`  left as is, changed since the repair: ${k.title.slice(0, 70)} (${k.fields.join(", ")})`);
  } else if (args.length) {
    throw new Error("Not understood, nothing changed. Use --confirm <number of deals> or --undo <run id>.");
  } else {
    const { repairs, byHand } = await loadRepairs();
    console.log(`${repairs.length} deals would be corrected, ${byHand.length} need a person to check. Nothing saved.`);
    console.log(`See the list: npm run db:repair-preview\nApply it:     npm run db:repair -- --confirm ${repairs.length}`);
    for (const r of await repairRuns()) console.log(`Past run ${r.runId}: ${r.deals} deals, ${r.undone ? "undone" : "in effect"}`);
  }
}
main()
  .catch((e: unknown) => {
    console.error(String((e as Error).message).replace(/postgres(?:ql)?:\/\/\S+/g, "[database]"));
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
