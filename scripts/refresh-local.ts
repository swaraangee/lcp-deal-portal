/**
 * Full refresh from a laptop (Playwright enabled) — includes JS-rendered sources that serverless skips.
 * Point DATABASE_URL at the production database to update the shared pipeline:
 *   DATABASE_URL="postgres://…" npm run refresh:local
 */
import { runStep, startRefresh } from "../src/lib/refresh";

(async () => {
  const { logId, resumed } = await startRefresh("local");
  console.log(`${resumed ? "Resuming" : "Started"} refresh ${logId}`);
  for (;;) {
    const snap = await runStep(logId, 10 * 60_000);
    if (!snap) throw new Error("Refresh log disappeared");
    console.log(`  ${snap.sourcesAttempted}/${snap.totalSources} sources · ${snap.newDeals} new · ${snap.duplicates} dupes · ${snap.status}${snap.busy ? " (waiting on another step)" : ""}`);
    if (snap.status !== "running") break;
    if (snap.busy) await new Promise((r) => setTimeout(r, 5000));
  }
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
