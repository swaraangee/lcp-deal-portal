/** Server-only: loads the investment mandate and source-directory config from the database. */
import { prisma } from "./db";
import { seedRules, setActiveMandate, type Taxonomy, activeTaxonomy } from "./criteria";
import { tierFromFitTier, typeFromCategory } from "./sources";
import { applySourceCatalogV3, applySourceCatalogV4 } from "./source-catalog";

const SOURCES_V2_FLAG = "sources.directory.v2";
const SOURCES_V3_FLAG = "sources.directory.v3";
const SOURCES_V4_FLAG = "sources.directory.v4";
const MANDATE_FLAG = "mandate.seeded.v1";
const MANDATE_V2_FLAG = "mandate.seeded.v3";
const MANDATE_V4_FLAG = "mandate.seeded.v4";
const MANDATE_V5_FLAG = "mandate.seeded.v5";
/** Keywords added in v5: inserted into existing tables once, where their sector / segment still exists. */
const V5_KEYWORDS = ["pain management", "solar (installations?|installers?|contractors?|energy|systems?|panels?)", "(asbestos|lead|mold|environmental|environmental hazards?|hazardous materials?) abatement", "insulation (contractors?|company|business|services?|installations?)"];
/** Sectors added in v4 — their seed rules are inserted into existing tables once. */
const V4_SECTORS = ["Manufacturing & Industrial", "IT & Managed Services"];
let ensured = false;

/**
 * One-time, idempotent setup (safe on every cold start):
 *  - seeds MandateRule from the built-in 2026 taxonomy when the table is empty;
 *  - backfills Source.type / tier / active / lastCheckedAt once. Only sources that Refresh already scraped
 *    (those with a scraper config) start Active, so Refresh behaves exactly as before until someone toggles.
 */
export async function ensureConfig(): Promise<void> {
  if (ensured) return;
  const a = await once(MANDATE_FLAG, async () => {
    if ((await prisma.mandateRule.count()) === 0) {
      await prisma.mandateRule.createMany({ data: seedRules().map((r) => ({ ...r, createdBy: "system (2026 criteria)" })) });
    }
  });
  // v2 (B2B pillars): add the new seed rules missing from an existing table; never touches edited / paused rules
  const a2 = await once(MANDATE_V2_FLAG, async () => {
    const have = await prisma.mandateRule.findMany({ select: { category: true, value: true, parent: true, position: true } });
    const k = (r: { category: string; value: string; parent: string | null }) => `${r.category}|${r.value.trim().toLowerCase()}|${(r.parent ?? "").trim().toLowerCase()}`;
    const seen = new Set(have.map(k));
    let pos = have.reduce((m, r) => Math.max(m, r.position), 0) + 1;
    const fresh = seedRules().filter((r) => !seen.has(k(r))).map((r) => ({ ...r, position: pos++, createdBy: "system (2026 B2B pillars)" }));
    if (fresh.length) await prisma.mandateRule.createMany({ data: fresh });
  });
  const a4 = await once(MANDATE_V4_FLAG, async () => {
    const have = await prisma.mandateRule.findMany({ select: { category: true, value: true, parent: true, position: true } });
    const k = (r: { category: string; value: string; parent: string | null }) => `${r.category}|${r.value.trim().toLowerCase()}|${(r.parent ?? "").trim().toLowerCase()}`;
    const seen = new Set(have.map(k));
    let pos = have.reduce((m, r) => Math.max(m, r.position), 0) + 1;
    const fresh = seedRules()
      .filter((r) => V4_SECTORS.includes(r.category === "Sector" ? r.value : r.parent ?? "") && !seen.has(k(r)))
      .map((r) => ({ ...r, position: pos++, createdBy: "system (2026 industrial + IT keywords)" }));
    if (fresh.length) await prisma.mandateRule.createMany({ data: fresh });
  });
  const a5 = a4 && await once(MANDATE_V5_FLAG, async () => {
    const have = await prisma.mandateRule.findMany({ select: { category: true, value: true, parent: true, position: true } });
    const same = (x: string | null, y: string | null) => (x ?? "").trim().toLowerCase() === (y ?? "").trim().toLowerCase();
    let pos = have.reduce((m, r) => Math.max(m, r.position), 0) + 1;
    const fresh = seedRules()
      .filter((r) => r.category === "Keyword" && V5_KEYWORDS.includes(r.value) && have.some((h) => h.category !== "Keyword" && same(h.value, r.parent)) && !have.some((h) => h.category === "Keyword" && same(h.value, r.value) && same(h.parent, r.parent)))
      .map((r) => ({ ...r, position: pos++, createdBy: "system (Dec 2026 audit)" }));
    if (fresh.length) await prisma.mandateRule.createMany({ data: fresh });
  });
  const b = await once(SOURCES_V2_FLAG, async () => {
    const sources = await prisma.source.findMany({ select: { id: true, category: true, fitTier: true, scraperKey: true, lastScrapedAt: true } });
    await prisma.$transaction(
      sources.map((s) =>
        prisma.source.update({
          where: { id: s.id },
          data: { type: typeFromCategory(s.category), tier: tierFromFitTier(s.fitTier), active: Boolean(s.scraperKey), lastCheckedAt: s.lastScrapedAt },
        }),
      ),
    );
  });
  // v3: NE marketplace search pages + NE / national brokers (after v2 so its active backfill doesn't undo this)
  const c = b ? await once(SOURCES_V3_FLAG, applySourceCatalogV3) : false;
  const c4 = c ? await once(SOURCES_V4_FLAG, applySourceCatalogV4) : false;
  ensured = a && a2 && a4 && a5 && b && c && c4; // retried on the next call if another instance was still mid-setup
}

/** Runs fn once per database: the AppMeta row doubles as a lock, so concurrent cold starts can't both run it. */
async function once(key: string, fn: () => Promise<void>): Promise<boolean> {
  const row = await prisma.appMeta.findUnique({ where: { key } });
  if (row?.value.startsWith("done")) return true;
  if (row) {
    // another instance is mid-setup (or crashed): wait briefly, then let the caller carry on
    await new Promise((r) => setTimeout(r, 1500));
    return false;
  }
  try {
    await prisma.appMeta.create({ data: { key, value: "running" } });
  } catch {
    return false; // lost the race — the winner does the work
  }
  try {
    await fn();
    await prisma.appMeta.update({ where: { key }, data: { value: `done ${new Date().toISOString()}` } });
    return true;
  } catch (e) {
    await prisma.appMeta.delete({ where: { key } }).catch(() => undefined);
    throw e;
  }
}

/** Reads the active rules from Neon and installs them for classifySector / scoreDeal. Call at each entry point. */
export async function loadMandate(): Promise<Taxonomy> {
  await ensureConfig();
  const rules = await prisma.mandateRule.findMany({ where: { active: true }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] });
  // An empty table means seeding hasn't landed yet (another instance is mid-setup) — keep the built-in taxonomy.
  // Every rule paused is a deliberate choice and is honoured.
  if (rules.length || (await prisma.mandateRule.count()) > 0) setActiveMandate(rules);
  else setActiveMandate(seedRules());
  return activeTaxonomy();
}

export async function activeSourceCount(): Promise<number | null> {
  try {
    await ensureConfig();
    return await prisma.source.count({ where: { active: true } });
  } catch {
    return null;
  }
}
