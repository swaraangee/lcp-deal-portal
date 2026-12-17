/** Value Partners data access. Server-only: touches only the Vp* models, never LCP tables. */
import type { VpDeal } from "@prisma/client";
import { prisma } from "@/lib/db";
import { VP_ARCHIVE_STATUSES, VP_ASSETS, VP_FITS, VP_LIVE, VP_PRICE_BASIS, VP_REGIONS, VP_STATUSES, oneOf, type VpDealDTO } from "./constants";
import { VP_SOURCE_SEED } from "./sources-seed";

export function toVpDTO(d: VpDeal): VpDealDTO {
  const iso = (x: Date | null) => (x ? x.toISOString() : null);
  return { ...d, dateIn: d.dateIn.toISOString(), lastContact: iso(d.lastContact), soldDate: iso(d.soldDate), updatedAt: d.updatedAt.toISOString() };
}

/** Seeds the Source Directory on first use (only when the VP source table is empty). */
export async function ensureVpSources(): Promise<void> {
  if ((await prisma.vpSource.count()) > 0) return;
  await prisma.vpSource.createMany({ data: VP_SOURCE_SEED, skipDuplicates: true });
}

/** Next VP-### code: one past the highest existing number (VP-701 for an empty book). */
export async function nextDealCode(): Promise<string> {
  const codes = await prisma.vpDeal.findMany({ select: { dealCode: true } });
  const max = codes.reduce((m, c) => Math.max(m, Number(/^VP-(\d+)$/i.exec(c.dealCode)?.[1] ?? 0)), 700);
  return `VP-${max + 1}`;
}

const STR = ["property", "submarket", "brokerFirm", "brokerContact", "brokerEmail", "j51Or421a", "whyKilledOrIssue", "latestNote", "nextStep", "buyer", "saleSource", "sellerBasis", "bbl", "listingUrl", "sourceName", "gateReason"] as const;
const NUM = ["unitsOrSf", "askPrice", "targetPrice", "walkAwayPrice", "noi", "capAtAsk", "freeMarketPct", "occupancyPct", "soldPrice"] as const;
const DATES = ["dateIn", "lastContact", "soldDate"] as const;

/**
 * Validates a create / update body into Prisma data. Unknown keys are dropped; enum fields must match the manual.
 * Status drives the rest: HOT ⇄ isHot, archive statuses ⇒ liveOrArchive = Archive, back to a live status ⇒ Live.
 */
export function vpDealData(body: Record<string, unknown>): { data: Record<string, unknown>; error?: string } {
  const data: Record<string, unknown> = {};
  for (const k of STR) if (k in body) data[k] = typeof body[k] === "string" && (body[k] as string).trim() ? (body[k] as string).trim().slice(0, 4000) : null;
  for (const k of NUM) {
    if (!(k in body)) continue;
    const v = body[k] === "" || body[k] == null ? null : Number(String(body[k]).replace(/[$,%\s]/g, ""));
    if (v != null && !Number.isFinite(v)) return { data, error: `${k} must be a number` };
    data[k] = v;
  }
  if ("driveTimeMin" in body) data.driveTimeMin = body.driveTimeMin === "" || body.driveTimeMin == null ? null : Math.round(Number(body.driveTimeMin)) || null;
  for (const k of DATES) {
    if (!(k in body)) continue;
    const t = body[k] ? new Date(String(body[k])) : null;
    if (t && Number.isNaN(t.getTime())) return { data, error: `${k} is not a valid date` };
    if (k === "dateIn" && !t) continue;
    data[k] = t;
  }
  const enums: [string, readonly string[], boolean][] = [["asset", VP_ASSETS, false], ["region", VP_REGIONS, false], ["status", VP_STATUSES, false], ["liveOrArchive", VP_LIVE, false], ["mandateFit", VP_FITS, false], ["priceBasis", VP_PRICE_BASIS, true]];
  for (const [k, list, nullable] of enums) {
    if (!(k in body)) continue;
    if (nullable && (body[k] === "" || body[k] == null)) data[k] = null;
    else if (oneOf(list, body[k])) data[k] = body[k];
    else return { data, error: `${k} must be one of: ${list.join(", ")}` };
  }
  if ("isHot" in body) data.isHot = Boolean(body.isHot);
  if (typeof data.status === "string") {
    if (!("isHot" in body)) data.isHot = data.status === "HOT";
    if (!("liveOrArchive" in body)) data.liveOrArchive = VP_ARCHIVE_STATUSES.includes(data.status) ? "Archive" : "Live";
  }
  if ("property" in data && !data.property) return { data, error: "Property is required" };
  return { data };
}
