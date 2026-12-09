/**
 * "Added to CIM Tracker": once a deal is copied into the team's CIM Tracker sheet it leaves the portal for good.
 * Its identity is written to the PurgedListing tombstone table (180-day retention, see TOMBSTONE_DAYS) so neither a
 * website re-scan nor a re-sent broker email brings it back, then the Deal row (and its activity) is deleted.
 * Server-only.
 */
import { prisma } from "./db";
import { canonicalListingUrl, tombstoneKeys, WEBSITE_ORIGIN } from "./website-deals";

/** Tombstone key for an email's RFC 5322 Message-ID. */
export const messageTombstone = (messageId: string) => `msg|${messageId}`;
/** Tombstone key for a deal fingerprint (dedupeKey: broker + rounded financials + place). */
export const fingerprintTombstone = (fp: string | null | undefined) => (fp ? `fp|${fp}` : null);

/** Tombstone key for an email's deal content fingerprint (EmailDeal.dealFingerprint) — catches re-blasts with a new Message-ID. */
export const emailFingerprintTombstone = (fp: string | null | undefined) => (fp ? `efp|${fp}` : null);

/** True when any of the keys was tombstoned (and the tombstone hasn't expired yet). */
export async function isTombstoned(keys: (string | null | undefined)[]): Promise<boolean> {
  const list = keys.filter((k): k is string => Boolean(k));
  if (!list.length) return false;
  return Boolean(await prisma.purgedListing.findFirst({ where: { key: { in: list } }, select: { key: true } }));
}

/** Tombstones the deal's listing identity and deletes it. Returns null when the deal no longer exists. */
export async function discardToCimTracker(id: string): Promise<{ title: string; keys: number } | null> {
  const d = await prisma.deal.findUnique({
    where: { id },
    select: { id: true, title: true, origin: true, sourceId: true, listingKey: true, listingUrl: true, brokerListingId: true, dedupeKey: true },
  });
  if (!d) return null;
  const emails = await prisma.emailDeal.findMany({ where: { promotedDealId: id }, select: { id: true, messageId: true, dealFingerprint: true } });

  const keys = new Set<string>(tombstoneKeys(d.sourceId, { listingKey: d.listingKey ?? canonicalListingUrl(d.listingUrl), brokerListingId: d.brokerListingId }));
  // Website Deals dedupe on listing URL / broker id; every other channel (email, import, manual) also on the fingerprint
  const fp = d.origin === WEBSITE_ORIGIN ? null : fingerprintTombstone(d.dedupeKey);
  if (fp) keys.add(fp);
  for (const e of emails) {
    keys.add(messageTombstone(e.messageId));
    const efp = emailFingerprintTombstone(e.dealFingerprint);
    if (efp) keys.add(efp);
  }

  const now = new Date();
  await prisma.$transaction([
    // refresh the 180-day clock on keys tombstoned before
    prisma.purgedListing.deleteMany({ where: { key: { in: [...keys] } } }),
    prisma.purgedListing.createMany({ data: [...keys].map((key) => ({ key, purgedAt: now })), skipDuplicates: true }),
    // the source emails stay as "Promoted", now pointing nowhere — Email Dealflow shows them as Added to CIM Tracker
    prisma.emailDeal.updateMany({ where: { promotedDealId: id }, data: { promotedDealId: null } }),
    prisma.deal.deleteMany({ where: { id } }),
  ]);
  return { title: d.title, keys: keys.size };
}
