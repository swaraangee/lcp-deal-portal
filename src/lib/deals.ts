/** Deal persistence: scoring, dedupe, contact linking, drive time. Server-only. */
import { capFinancials } from "./parse";
import type { Deal, BrokerContact, Prisma } from "@prisma/client";
import { prisma } from "./db";
import { detectListingStatus, normalizeState, normalizeStatus, type FitWeight } from "./criteria";
import { checkFinancials, mergeFlags, savedFlags, type FinFlag } from "./financials";
import { evaluateFit, fitReasonOf, listingText, type FitCheck } from "./fit-check";
import { computeDrive, type DriveResult } from "./geo";
import type { DealDTO } from "./types";
import { clampText, LIMITS } from "./limits";

export type DealInput = Partial<
  Pick<
    Deal,
    | "title" | "summary" | "sector" | "subVertical" | "rawText" | "sourceId" | "sourcePlatform" | "listingUrl"
    | "revenue" | "ebitda" | "cashFlow" | "askingPrice" | "address" | "city" | "state" | "zip" | "locationText"
    | "brokerFirm" | "contactName" | "workPhone" | "directPhone" | "email" | "status" | "passReason" | "notes" | "origin" | "listingStatus" | "movedToCimTracker"
  >
> & { dateAdded?: Date; sectorWeight?: FitWeight | null; finFlags?: FinFlag[]; lat?: number | null; lng?: number | null; driveMinutes?: number | null; driveMiles?: number | null; drive?: DriveResult; skipDrive?: boolean };

const round = (v: number | null | undefined, step: number) => (v == null ? "" : String(Math.round(v / step)));
const norm = (s?: string | null) => (s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Broker Firm + Financials + City — catches the same listing syndicated across feeds. */
export function dedupeKey(d: { brokerFirm?: string | null; revenue?: number | null; ebitda?: number | null; cashFlow?: number | null; askingPrice?: number | null; city?: string | null; locationText?: string | null; title?: string | null }) {
  const fin = [round(d.revenue, 25_000), round(d.ebitda ?? d.cashFlow, 10_000), round(d.askingPrice, 25_000)];
  if (fin.every((x) => x === "")) return null; // can't fingerprint without financials
  const place = norm(d.city || d.locationText) || norm(d.title).slice(0, 24);
  return [norm(d.brokerFirm), ...fin, place].join("|");
}

export function normalizeUrl(u?: string | null): string | null {
  if (!u) return null;
  try {
    const url = new URL(u.trim());
    url.hash = url.hash.startsWith("#lcp-") ? url.hash : "";
    ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "fbclid", "gclid"].forEach((k) => url.searchParams.delete(k));
    return url.toString().replace(/\/$/, "");
  } catch {
    return u.trim() || null;
  }
}

/**
 * Likely duplicate in the pipeline. `origin` limits the match to one intake channel: Email Dealflow passes
 * "email" so it never matches (or merges into) Website Deals — those dedupe on their own in website-deals.ts.
 */
export async function findDuplicate(d: DealInput & { id?: string }, scope: { origin?: string } = {}): Promise<Deal | null> {
  const base: Prisma.DealWhereInput = { ...(scope.origin ? { origin: scope.origin } : {}), ...(d.id ? { NOT: { id: d.id } } : {}) };
  const url = normalizeUrl(d.listingUrl);
  if (url) {
    const hit = await prisma.deal.findFirst({ where: { ...base, listingUrl: url } });
    if (hit) return hit;
  }
  const key = dedupeKey(d);
  if (key) {
    const hit = await prisma.deal.findFirst({ where: { ...base, dedupeKey: key } });
    if (hit) return hit;
  }
  return null;
}

/** Links the deal to a Broker Contact (existing LCP relationship or newly captured). */
async function linkContact(d: DealInput): Promise<{ contactId: string | null; fill: Partial<DealInput> }> {
  const name = d.contactName?.trim();
  if (!name) return { contactId: null, fill: {} };
  const candidates = await prisma.brokerContact.findMany({ where: { name } });
  let contact: BrokerContact | undefined =
    candidates.find((c) => d.brokerFirm && norm(c.firm).includes(norm(d.brokerFirm).split(" ")[0] ?? "")) ?? candidates.find((c) => c.existingRelationship) ?? candidates[0];
  if (!contact) {
    contact = await prisma.brokerContact.create({
      data: { name, firm: d.brokerFirm?.trim() || "Unknown firm", workPhone: d.workPhone ?? null, directPhone: d.directPhone ?? null, email: d.email ?? null },
    });
  } else {
    // fill blanks on the contact card from the listing, never overwrite
    const patch: Prisma.BrokerContactUpdateInput = {};
    if (!contact.workPhone && d.workPhone) patch.workPhone = d.workPhone;
    if (!contact.directPhone && d.directPhone) patch.directPhone = d.directPhone;
    if (!contact.email && d.email) patch.email = d.email;
    if (Object.keys(patch).length) contact = await prisma.brokerContact.update({ where: { id: contact.id }, data: patch });
  }
  return {
    contactId: contact.id,
    fill: {
      brokerFirm: d.brokerFirm || (contact.firm !== "Unknown firm" ? contact.firm : null),
      workPhone: d.workPhone ?? contact.workPhone,
      directPhone: d.directPhone ?? contact.directPhone,
      email: d.email ?? contact.email,
    },
  };
}

/** Fit check on everything known about a deal. A sector a person picked (Quick Import / manual) is kept. */
export function assessDeal(d: DealInput): FitCheck {
  return evaluateFit({ ...d, ...listingText(d), sectorChosen: (d.origin === "import" || d.origin === "manual") && Boolean(d.sector) });
}
export function fitFields(s: FitCheck) {
  return { fitBadge: s.fitBadge, sizeFit: s.sizeFit, geoFit: s.geoFit, sectorFit: s.sectorFit, fitReasons: JSON.stringify(s.reasons) };
}

/** Only geocode where a drive from Great Neck is plausibly relevant. */
const NE_STATES = new Set(["NY", "NJ", "CT", "PA", "MA", "RI", "VT", "NH", "ME", "DE", "MD"]);
function shouldRoute(d: DealInput) {
  return !d.state || NE_STATES.has(d.state);
}

/** Scores, classifies, links the contact and routes the drive — everything but the insert. */
export async function prepareDeal(input: DealInput): Promise<Prisma.DealUncheckedCreateInput> {
  const checked = checkFinancials(capFinancials(input));
  const finFlags = mergeFlags(checked.fin, input.finFlags, checked.flags);
  const d: DealInput = {
    ...capFinancials(input),
    ...checked.fin,
    state: normalizeState(input.state) ?? input.state ?? null,
    listingUrl: normalizeUrl(input.listingUrl),
    // plain text only, capped — never a raw page or a whole email thread
    rawText: clampText(input.rawText, LIMITS.rawText),
    summary: clampText(input.summary, LIMITS.summary),
  };
  const { contactId, fill } = await linkContact(d);
  Object.assign(d, Object.fromEntries(Object.entries(fill).filter(([, v]) => v != null)));

  let drive: DriveResult | undefined = d.drive;
  if (!drive) {
    drive = d.skipDrive
      ? { lat: null, lng: null, driveMinutes: null, driveMiles: null, driveMethod: null, driveError: "Not computed — outside size/sector mandate" }
      : shouldRoute(d)
        ? await computeDrive(d, { lat: d.lat, lng: d.lng })
        : { lat: null, lng: null, driveMinutes: null, driveMiles: null, driveMethod: null, driveError: "Outside Northeast — drive time not computed" };
  }
  const { drive: _drop, lat: _lat, lng: _lng, driveMinutes: _dm, driveMiles: _dmi, skipDrive: _sd, sectorWeight: _sw, finFlags: _ff, ...rest } = d;
  void _drop; void _lat; void _lng; void _dm; void _dmi; void _sd; void _sw; void _ff;
  const fit = assessDeal({ ...d, finFlags, driveMinutes: drive.driveMinutes, driveMiles: drive.driveMiles });

  return {
    ...rest,
    title: d.title?.trim().slice(0, LIMITS.title) || "Untitled opportunity",
    contactId,
    ...drive,
    sector: fit.sector,
    subVertical: fit.subVertical,
    ...fitFields(fit),
    dedupeKey: dedupeKey(d),
    listingStatus: d.listingStatus ?? detectListingStatus(d.title, (d.rawText ?? "").split("\n---\n")[0]),
    dateAdded: d.dateAdded ?? new Date(),
  };
}

export async function createDeal(input: DealInput): Promise<Deal> {
  return prisma.deal.create({ data: await prepareDeal(input) });
}

const LOCATION_FIELDS = ["address", "city", "state", "zip", "locationText"] as const;
const SCORED_FIELDS = ["revenue", "ebitda", "cashFlow", "askingPrice", "sector", "subVertical", "brokerFirm", "title", ...LOCATION_FIELDS] as const;

/** Changes worth a timestamped activity-log line (who changed what, when). */
function activityFor(current: Deal, patch: DealInput, author: string): Prisma.DealActivityCreateManyInput[] {
  const out: Prisma.DealActivityCreateManyInput[] = [];
  const add = (kind: string, body: string) => out.push({ dealId: current.id, author, kind, body });
  if (patch.status !== undefined && patch.status !== current.status) add("status", `Status: ${current.status} → ${patch.status}${patch.passReason ? ` (${patch.passReason})` : ""}`);
  else if (patch.passReason !== undefined && patch.passReason !== current.passReason && patch.passReason) add("status", `Pass reason: ${patch.passReason}`);
  if (patch.movedToCimTracker !== undefined && patch.movedToCimTracker !== current.movedToCimTracker)
    add("cim", patch.movedToCimTracker ? "Marked as moved to CIM Tracker" : "Unmarked — back in the active pipeline");
  if (patch.listingStatus !== undefined && patch.listingStatus !== current.listingStatus) add("listing", `Broker listing status: ${current.listingStatus} → ${patch.listingStatus}`);
  return out;
}

export async function updateDeal(id: string, patch: DealInput, author = "Team member"): Promise<Deal> {
  const current = await prisma.deal.findUniqueOrThrow({ where: { id } });
  const next: DealInput = { ...current, ...patch };
  if (patch.state !== undefined) next.state = normalizeState(patch.state) ?? patch.state;
  if (patch.listingUrl !== undefined) next.listingUrl = normalizeUrl(patch.listingUrl);
  // a status change clears the pass reason unless one is sent with it (Fresh Dealflow "Pass / Archive")
  if (patch.status && patch.status !== "Passed" && !patch.passReason) next.passReason = null;

  const data: Prisma.DealUpdateInput = { ...patch, state: next.state, listingUrl: next.listingUrl, passReason: next.passReason };
  delete (data as Record<string, unknown>).drive;
  delete (data as Record<string, unknown>).sectorWeight;
  delete (data as Record<string, unknown>).finFlags;

  if (patch.contactName !== undefined || patch.brokerFirm !== undefined) {
    const { contactId } = await linkContact(next);
    data.contact = contactId ? { connect: { id: contactId } } : { disconnect: true };
  }
  if (LOCATION_FIELDS.some((f) => patch[f] !== undefined && patch[f] !== current[f])) {
    const drive = await computeDrive(next);
    Object.assign(data, drive);
    next.driveMinutes = drive.driveMinutes;
    next.driveMiles = drive.driveMiles;
  }
  // Workflow edits (status, notes, CIM tick) don't change the fit score; re-scoring happens via
  // "Re-Score Existing Deals" so a stale mandate on this instance can't silently rewrite badges.
  if (SCORED_FIELDS.some((f) => patch[f] !== undefined)) Object.assign(data, fitFields(assessDeal({ ...next, finFlags: savedFlags(current.fitReasons, next) })), { dedupeKey: dedupeKey(next) });
  const log = activityFor(current, patch, author);
  const [updated] = await prisma.$transaction([prisma.deal.update({ where: { id }, data }), ...(log.length ? [prisma.dealActivity.createMany({ data: log })] : [])]);
  return updated as Deal;
}

/**
 * Columns the pipeline list, drawer and DTO actually use. Deliberately leaves out rawText (the scraped listing /
 * email text — by far the largest column), dedupeKey, listingKey and the legacy assignment fields, so the list
 * query never ships those blobs to the client.
 */
export const dealSelect = {
  id: true, title: true, summary: true, sector: true, subVertical: true,
  sourceId: true, sourcePlatform: true, listingUrl: true,
  revenue: true, ebitda: true, cashFlow: true, askingPrice: true,
  address: true, city: true, state: true, zip: true, locationText: true, lat: true, lng: true,
  driveMinutes: true, driveMiles: true, driveMethod: true, driveError: true,
  brokerFirm: true, contactName: true, workPhone: true, directPhone: true, email: true, contactId: true,
  listingStatus: true, movedToCimTracker: true, status: true, passReason: true, notes: true,
  fitBadge: true, sizeFit: true, geoFit: true, sectorFit: true, fitReasons: true,
  origin: true, dateAdded: true, updatedAt: true,
  source: { select: { feedTier: true } },
  contact: { select: { existingRelationship: true } },
} satisfies Prisma.DealSelect;

type DealWithRels = Prisma.DealGetPayload<{ select: typeof dealSelect }>;

export function toDTO(d: DealWithRels): DealDTO {
  let reasons: string[] = [];
  try {
    reasons = d.fitReasons ? JSON.parse(d.fitReasons) : [];
  } catch {
    /* ignore */
  }
  return {
    id: d.id, title: d.title, summary: d.summary, sector: d.sector, subVertical: d.subVertical,
    sourceId: d.sourceId, sourcePlatform: d.sourcePlatform, sourceFeedTier: d.source?.feedTier ?? null, listingUrl: d.listingUrl,
    revenue: d.revenue, ebitda: d.ebitda, cashFlow: d.cashFlow, askingPrice: d.askingPrice,
    address: d.address, city: d.city, state: d.state, zip: d.zip, locationText: d.locationText, lat: d.lat, lng: d.lng,
    driveMinutes: d.driveMinutes, driveMiles: d.driveMiles, driveMethod: d.driveMethod, driveError: d.driveError,
    brokerFirm: d.brokerFirm, contactName: d.contactName, workPhone: d.workPhone, directPhone: d.directPhone, email: d.email,
    contactId: d.contactId, contactExisting: d.contact?.existingRelationship ?? false,
    listingStatus: d.listingStatus,
    movedToCimTracker: d.movedToCimTracker,
    status: normalizeStatus(d.status), passReason: d.passReason, notes: d.notes,
    fitBadge: d.fitBadge, sizeFit: d.sizeFit, geoFit: d.geoFit, sectorFit: d.sectorFit, fitReasons: reasons, fitReason: fitReasonOf(reasons),
    origin: d.origin, dateAdded: d.dateAdded.toISOString(), updatedAt: d.updatedAt.toISOString(),
  };
}

/** Active pipeline (legacy "Moved to CIM Tracker" ticks stay hidden), newest first — slim columns only. */
export function listActiveDeals() {
  return prisma.deal.findMany({ where: { movedToCimTracker: false }, select: dealSelect, orderBy: { dateAdded: "desc" } });
}

/** Fresh Dealflow: unreviewed ("New") deals added in the last `hours`. */
export const FRESH_HOURS = 48;
export const freshSince = (hours = FRESH_HOURS) => new Date(Date.now() - hours * 3_600_000);
export const freshDealCount = () =>
  prisma.deal.count({ where: { status: "New", movedToCimTracker: false, dateAdded: { gte: freshSince() } } }).catch(() => null);
/** Unreviewed deals; `days` limits to recent ones (omit for the whole unreviewed backlog). */
export function listFreshDeals(days?: number) {
  return prisma.deal.findMany({ where: { status: "New", movedToCimTracker: false, ...(days ? { dateAdded: { gte: freshSince(days * 24) } } : {}) }, select: dealSelect, orderBy: { dateAdded: "desc" } });
}

export async function getDealDTO(id: string) {
  const d = await prisma.deal.findUnique({ where: { id }, select: dealSelect });
  return d ? toDTO(d) : null;
}
