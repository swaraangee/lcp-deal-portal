/**
 * One-off (idempotent): give existing Website Deals (origin "scrape") their canonical listingKey and broker
 * listing id, so the upsert-based dedupe recognizes rows scraped before those columns existed.
 * The oldest row keeps a key; later rows that collide are pre-existing duplicates and are only reported.
 *   npx tsx scripts/backfill-website-keys.ts
 */
import { prisma } from "../src/lib/db";
import { WEBSITE_ORIGIN, websiteIdentity } from "../src/lib/website-deals";

(async () => {
  const rows = await prisma.deal.findMany({
    where: { origin: WEBSITE_ORIGIN, OR: [{ listingKey: null }, { brokerListingId: null }] },
    select: { id: true, title: true, sourceId: true, listingUrl: true, rawText: true, listingKey: true, brokerListingId: true },
    orderBy: { createdAt: "asc" },
  });
  let keyed = 0;
  let ids = 0;
  const dupes: string[] = [];
  for (const d of rows) {
    if (!d.listingUrl) continue;
    const id = websiteIdentity({ listingUrl: d.listingUrl, rawText: d.rawText });
    const data: { listingKey?: string; brokerListingId?: string } = {};
    if (!d.listingKey && id.listingKey) {
      const taken = await prisma.deal.findUnique({ where: { origin_listingKey: { origin: WEBSITE_ORIGIN, listingKey: id.listingKey } }, select: { id: true } });
      if (taken) dupes.push(`${d.id}  "${d.title}"  same URL as ${taken.id}`);
      else data.listingKey = id.listingKey;
    }
    if (!d.brokerListingId && id.brokerListingId && d.sourceId) {
      const taken = await prisma.deal.findUnique({ where: { sourceId_brokerListingId: { sourceId: d.sourceId, brokerListingId: id.brokerListingId } }, select: { id: true } });
      if (taken) dupes.push(`${d.id}  "${d.title}"  same broker listing id ${id.brokerListingId} as ${taken.id}`);
      else data.brokerListingId = id.brokerListingId;
    }
    if (!Object.keys(data).length) continue;
    await prisma.deal.update({ where: { id: d.id }, data });
    if (data.listingKey) keyed++;
    if (data.brokerListingId) ids++;
  }
  console.log(`Website Deals checked: ${rows.length} · listingKey set: ${keyed} · broker listing id set: ${ids} · pre-existing duplicates: ${dupes.length}`);
  for (const line of dupes) console.log(`  dup ${line}`);
  await prisma.$disconnect();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
