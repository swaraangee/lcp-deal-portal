/**
 * One-time backfill for Email Dealflow (idempotent — safe to re-run):
 *   1. re-analyzes every stored email with the current classifier: internal / system mail → non-deal, email type
 *      (Individual / Dealbook / Newsletter), corrected Revenue / EBITDA / Asking, dealbook listings, fingerprint;
 *   2. folds re-sent copies (same dealFingerprint) into one original row — repeatCount / lastRepeatAt on the
 *      original, duplicateOfId on the copies (kept, hidden) — preferring a row the team already promoted;
 *   3. tombstones the fingerprint of emails already added to the CIM Tracker so re-blasts are auto-dismissed.
 * Never changes a status the team set (New / Promoted / Dismissed).
 *
 *   npx tsx scripts/backfill-email-classification.ts           # dry run: prints what would change
 *   npx tsx scripts/backfill-email-classification.ts --apply   # writes
 */
import { prisma } from "../src/lib/db";
import { loadMandate } from "../src/lib/mandate";
import { analyzeEmail, type EmailAnalysis } from "../src/lib/email-analyze";
import { domainOf, platformName } from "../src/lib/sources";
import { computeDrive } from "../src/lib/geo";
import { CORE_STATES } from "../src/lib/criteria";
import { cappedJson, LIMITS } from "../src/lib/limits";
import { emailFingerprintTombstone } from "../src/lib/cim-tracker";

const APPLY = process.argv.includes("--apply");
const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T | null> => Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);
const m = (v: number | null | undefined) => (v == null ? "-" : `${(v / 1e6).toFixed(2)}M`);

async function main() {
  await loadMandate();
  const sources = await prisma.source.findMany({ select: { name: true, url: true } });
  const knownFirms = sources.map((s) => ({ name: platformName(s.name), domain: domainOf(s.url) }));
  const rows = await prisma.emailDeal.findMany({ orderBy: { receivedAt: "asc" } });
  console.log(`${rows.length} emails · ${APPLY ? "APPLYING" : "dry run (pass --apply to write)"}\n`);

  const tally = { toNonDeal: 0, internal: 0, INDIVIDUAL: 0, BULK_DEALBOOK: 0, NEWSLETTER: 0, finChanged: 0 };
  const updates: { id: string; data: Parameters<typeof prisma.emailDeal.update>[0]["data"] }[] = [];
  const fpOf = new Map<string, string | null>();

  for (const r of rows) {
    const attachments: string[] = r.attachments ? JSON.parse(r.attachments) : [];
    const input = { subject: r.subject, senderName: r.senderName, senderEmail: r.senderEmail, text: r.bodyText ?? r.snippet ?? "", attachments };
    let a: EmailAnalysis = analyzeEmail(input, { knownFirms });

    if (!r.bodyText) {
      // headers + snippet only (non-deal mail): never promote to a deal from a snippet — just type newsletters
      updates.push({ id: r.id, data: { emailType: a.emailType === "NEWSLETTER" ? "NEWSLETTER" : null, typeSummary: a.emailType === "NEWSLETTER" ? a.typeSummary : null } });
      if (a.emailType === "NEWSLETTER") tally.NEWSLETTER++;
      fpOf.set(r.id, null);
      continue;
    }

    if (a.isDeal && a.emailType === "INDIVIDUAL" && (CORE_STATES as readonly string[]).includes(a.parsed.state ?? "")) {
      const drive = await withTimeout(computeDrive(a.parsed), 5_000).catch(() => null);
      if (drive?.driveMinutes != null) a = analyzeEmail(input, { knownFirms, drive });
    }
    const p = a.parsed;
    const bulk = a.emailType === "BULK_DEALBOOK";
    if (r.isDeal && !a.isDeal) {
      tally.toNonDeal++;
      console.log(`  → non-deal  ${r.subject.slice(0, 80)}  (${a.flagReason.slice(0, 70)})`);
    }
    if (a.internal) tally.internal++;
    if (a.emailType) tally[a.emailType]++;
    const fin = a.isDeal && !bulk ? { revenue: p.revenue, ebitda: p.ebitda, cashFlow: p.cashFlow, askingPrice: p.askingPrice } : { revenue: null, ebitda: null, cashFlow: null, askingPrice: null };
    const before = [r.revenue, r.ebitda, r.cashFlow, r.askingPrice].map(m).join(" ");
    const after = [fin.revenue, fin.ebitda, fin.cashFlow, fin.askingPrice].map(m).join(" ");
    if (a.isDeal && !bulk && before !== after) {
      tally.finChanged++;
      console.log(`  $ ${r.subject.slice(0, 60).padEnd(60)} ${before}  →  ${after}`);
    }
    fpOf.set(r.id, a.fingerprint);
    updates.push({
      id: r.id,
      data: {
        isDeal: a.isDeal,
        flagReason: a.flagReason.slice(0, 500),
        extractedTitle: a.title?.slice(0, LIMITS.title) ?? null,
        brokerFirm: a.brokerFirm,
        sector: a.isDeal && !bulk ? p.sector : null,
        subVertical: a.isDeal && !bulk ? p.subVertical : null,
        geography: a.isDeal ? a.geography : null,
        ...fin,
        fitScore: a.fitScore,
        fitRationale: a.isDeal ? JSON.stringify(a.reasons) : null,
        parsedJson: a.isDeal ? cappedJson({ ...p }) : null,
        emailType: a.emailType,
        listingCount: a.listingCount,
        typeSummary: a.typeSummary?.slice(0, 200) ?? null,
        digestJson: bulk ? cappedJson({ items: a.items }, LIMITS.digestJson) : a.emailType === "NEWSLETTER" ? JSON.stringify({ highlights: a.highlights }) : null,
        dealFingerprint: a.fingerprint,
      },
    });
  }

  // ── fold re-sent copies ──
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const fp = fpOf.get(r.id);
    if (fp) groups.set(fp, [...(groups.get(fp) ?? []), r]);
  }
  const fold = new Map<string, { duplicateOfId: string | null; repeatCount: number; lastRepeatAt: Date | null }>();
  for (const r of rows) fold.set(r.id, { duplicateOfId: null, repeatCount: 0, lastRepeatAt: null });
  let folded = 0;
  for (const [fp, list] of groups) {
    if (list.length < 2) continue;
    // keep the row the team acted on (promoted), else the first one received; promoted rows are never folded away
    const primary = list.find((x) => x.status === "Promoted") ?? list[0];
    const copies = list.filter((x) => x.id !== primary.id && x.status !== "Promoted");
    if (!copies.length) continue;
    folded += copies.length;
    for (const c of copies) fold.set(c.id, { duplicateOfId: primary.id, repeatCount: 0, lastRepeatAt: null });
    const latest = copies.reduce((d, c) => (c.receivedAt > d ? c.receivedAt : d), copies[0].receivedAt);
    fold.set(primary.id, { duplicateOfId: null, repeatCount: copies.length, lastRepeatAt: latest });
    console.log(`  ⧉ ${list.length}× ${primary.subject.slice(0, 70)}  [${fp.slice(0, 60)}]`);
  }

  // ── tombstone what's already in the CIM Tracker (promoted, deal since discarded) ──
  const cim = rows.filter((r) => r.status === "Promoted" && !r.promotedDealId && fpOf.get(r.id)).map((r) => emailFingerprintTombstone(fpOf.get(r.id))!);

  console.log(`\nSummary:`, { ...tally, copiesFolded: folded, cimTombstones: cim.length });
  if (!APPLY) return;

  let n = 0;
  for (const u of updates) {
    await prisma.emailDeal.update({ where: { id: u.id }, data: { ...u.data, ...fold.get(u.id) } });
    if (++n % 50 === 0) console.log(`  …${n}/${updates.length}`);
  }
  if (cim.length) await prisma.purgedListing.createMany({ data: cim.map((key) => ({ key })), skipDuplicates: true });
  console.log(`Done — ${n} rows updated.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
