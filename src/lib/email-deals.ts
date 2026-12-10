/** Email Dealflow persistence: DTOs, list queries and Promote to Pipeline. Server-only. */
import type { EmailDeal, Prisma } from "@prisma/client";
import { prisma } from "./db";
import { createDeal, dedupeKey, findDuplicate, type DealInput } from "./deals";
import { fingerprintTombstone, isTombstoned, messageTombstone } from "./cim-tracker";
import { LIMITS } from "./limits";
import { loadMandate } from "./mandate";
import type { ParsedListing } from "./parse";
import { getScanStatus, imapConfig, type ScanStatus } from "./email-scan";
import { detectMarketplace, within5pct } from "./marketplaces";
import type { DigestItem, EmailType } from "./email-analyze";

export interface EmailDealDTO {
  id: string;
  subject: string;
  senderName: string | null;
  senderEmail: string | null;
  receivedAt: string;
  snippet: string | null;
  /** Full body — only on single-email responses (GET /api/email-deals/[id], PATCH, promote); undefined in list payloads. */
  bodyText?: string | null;
  attachments: string[];
  isDeal: boolean;
  flagReason: string | null;
  extractedTitle: string | null;
  brokerFirm: string | null;
  sector: string | null;
  subVertical: string | null;
  geography: string | null;
  revenue: number | null;
  ebitda: number | null;
  cashFlow: number | null;
  askingPrice: number | null;
  fitScore: "Strong Fit" | "Partial Fit" | "Low Fit";
  fitRationale: string[];
  status: "New" | "Promoted" | "Dismissed";
  promotedDealId: string | null;
  actedBy: string | null;
  actedAt: string | null;
  emailType: EmailType | null;
  listingCount: number | null;
  typeSummary: string | null;
  /** Later copies of this deal (re-blasts, reminders, forwards) folded into this row */
  repeatCount: number;
  lastRepeatAt: string | null;
  /** Dealbook listings / newsletter highlights — only on single-email responses, like bodyText */
  /** Team triage status (New | Under Review | NDA Requested | Pass) and shared notes — stored in AppMeta */
  review?: { status: string; notes: string; by: string | null; at: string | null };
  /** Marketplace / broker feed this alert came from (Axial, Kumo, BizBuySell…) */
  marketplace?: string | null;
  /** Scraped public listings that match this deal (±5% revenue/EBITDA, same state & sector) */
  alsoListedOn?: string[];
  digest?: { items?: DigestItem[]; highlights?: string[] } | null;
}

const arr = (s: string | null): string[] => {
  try {
    const v = s ? JSON.parse(s) : [];
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
};

/** List columns: everything the cards and filters render — not the body or the parse blob (loaded when a card opens). */
export const emailListSelect = {
  id: true, subject: true, senderName: true, senderEmail: true, receivedAt: true, snippet: true, attachments: true,
  isDeal: true, flagReason: true, extractedTitle: true, brokerFirm: true, sector: true, subVertical: true, geography: true,
  revenue: true, ebitda: true, cashFlow: true, askingPrice: true, fitScore: true, fitRationale: true,
  status: true, promotedDealId: true, actedBy: true, actedAt: true,
  emailType: true, listingCount: true, typeSummary: true, repeatCount: true, lastRepeatAt: true,
} satisfies Prisma.EmailDealSelect;
type EmailListRow = Prisma.EmailDealGetPayload<{ select: typeof emailListSelect }>;

const digestOf = (s: string | null): EmailDealDTO["digest"] => {
  try {
    return s ? (JSON.parse(s) as EmailDealDTO["digest"]) : null;
  } catch {
    return null;
  }
};

export function toEmailDTO(e: EmailListRow & { bodyText?: string | null; digestJson?: string | null }): EmailDealDTO {
  return {
    id: e.id, subject: e.subject, senderName: e.senderName, senderEmail: e.senderEmail, receivedAt: e.receivedAt.toISOString(),
    snippet: e.snippet, ...(e.bodyText !== undefined ? { bodyText: e.bodyText } : {}), attachments: arr(e.attachments), isDeal: e.isDeal, flagReason: e.flagReason,
    extractedTitle: e.extractedTitle, brokerFirm: e.brokerFirm, sector: e.sector, subVertical: e.subVertical, geography: e.geography,
    revenue: e.revenue, ebitda: e.ebitda, cashFlow: e.cashFlow, askingPrice: e.askingPrice,
    fitScore: (e.fitScore as EmailDealDTO["fitScore"]) ?? "Low Fit", fitRationale: arr(e.fitRationale),
    status: (e.status as EmailDealDTO["status"]) ?? "New", promotedDealId: e.promotedDealId, actedBy: e.actedBy, actedAt: e.actedAt?.toISOString() ?? null,
    emailType: (e.emailType as EmailType | null) ?? null, listingCount: e.listingCount, typeSummary: e.typeSummary,
    repeatCount: e.repeatCount, lastRepeatAt: e.lastRepeatAt?.toISOString() ?? null,
    ...(e.digestJson !== undefined ? { digest: digestOf(e.digestJson) } : {}),
  };
}

/** Sidebar badge: new relevant (Strong / Partial Fit) deal emails not yet promoted or dismissed. */
export const newRelevantCount = () => prisma.emailDeal.count({ where: { status: "New", isDeal: true, duplicateOfId: null, fitScore: { in: ["Strong Fit", "Partial Fit"] } } }).catch(() => 0);

/** The label shown in the pipeline's Source column. */
export const emailSourceLabel = (e: Pick<EmailDeal, "brokerFirm" | "senderName" | "senderEmail">) =>
  `Email Dealflow — ${e.brokerFirm || e.senderName || e.senderEmail || "Unknown sender"}`;

export type PromoteResult = { ok: true; dealId: string } | { ok: false; status: number; error: string; duplicateId?: string; duplicateTitle?: string; cimTracker?: boolean };

export async function promoteEmailDeal(id: string, author: string, force = false): Promise<PromoteResult> {
  const e = await prisma.emailDeal.findUnique({ where: { id } });
  if (!e) return { ok: false, status: 404, error: "Email not found" };
  if (e.status === "Promoted" && e.promotedDealId && (await prisma.deal.findUnique({ where: { id: e.promotedDealId }, select: { id: true } })))
    return { ok: true, dealId: e.promotedDealId };

  let p: Partial<ParsedListing> = {};
  try {
    p = e.parsedJson ? (JSON.parse(e.parsedJson) as ParsedListing) : {};
  } catch {
    p = {};
  }
  const sourcePlatform = emailSourceLabel(e);
  const received = e.receivedAt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
  const input: DealInput = {
    title: e.extractedTitle || e.subject,
    summary: p.summary ?? e.snippet ?? null,
    sector: e.sector && e.sector !== "Other" ? e.sector : null,
    subVertical: e.subVertical,
    revenue: e.revenue, ebitda: e.ebitda, cashFlow: e.cashFlow, askingPrice: e.askingPrice,
    address: p.address ?? null, city: p.city ?? null, state: p.state ?? null, zip: p.zip ?? null, locationText: p.locationText ?? e.geography,
    brokerFirm: e.brokerFirm,
    contactName: p.contactName ?? e.senderName,
    email: p.email ?? e.senderEmail,
    workPhone: p.workPhone ?? null, directPhone: p.directPhone ?? null,
    listingUrl: p.listingUrl ?? null,
    sourcePlatform,
    rawText: `Subject: ${e.subject}\nFrom: ${e.senderName ?? ""} <${e.senderEmail ?? ""}>\nReceived: ${received}\n\n${e.bodyText ?? e.snippet ?? ""}`.slice(0, LIMITS.rawText),
    origin: "email",
  };
  if (!force) {
    if (await isTombstoned([messageTombstone(e.messageId), fingerprintTombstone(dedupeKey(input))]))
      return { ok: false, status: 409, error: "Already added to the CIM Tracker", cimTracker: true };
    // Email Dealflow is kept separate from Website Deals: only another email-promoted deal counts as a duplicate
    const dup = await findDuplicate(input, { origin: "email" });
    if (dup) return { ok: false, status: 409, error: "duplicate", duplicateId: dup.id, duplicateTitle: dup.title };
  }
  await loadMandate();
  const deal = await createDeal(input);
  await prisma.$transaction([
    prisma.dealActivity.create({ data: { dealId: deal.id, author, kind: "system", body: `Promoted from Email Dealflow — "${e.subject.slice(0, 140)}" (received ${received})` } }),
    prisma.emailDeal.update({ where: { id }, data: { status: "Promoted", promotedDealId: deal.id, actedBy: author, actedAt: new Date() } }),
  ]);
  return { ok: true, dealId: deal.id };
}

/** Non-deal emails (newsletters, notifications) are paged: the latest page on load, older pages via "Load more". */
export const NON_DEAL_PAGE = 100;

export interface EmailDealflowData {
  deals: EmailDealDTO[];
  totalScanned: number;
  nonDealsShown: number;
  nonDealsTotal: number;
  status: ScanStatus | null;
  mailbox: string | null;
}

/**
 * A fully scanned inbox can hold thousands of newsletters — send every deal email (slim columns only), but just the
 * latest page of non-deal mail.
 */
export async function loadEmailDealflow(): Promise<EmailDealflowData> {
  const [important, other, totalScanned, nonDealsTotal, status] = await Promise.all([
    // re-sent copies (duplicateOfId) are folded into their original's "Re-sent" badge, never listed on their own
    prisma.emailDeal.findMany({ where: { duplicateOfId: null, OR: [{ isDeal: true }, { status: { not: "New" } }] }, select: emailListSelect, orderBy: { receivedAt: "desc" }, take: 5000 }),
    prisma.emailDeal.findMany({ where: { duplicateOfId: null, isDeal: false, status: "New" }, select: emailListSelect, orderBy: { receivedAt: "desc" }, take: NON_DEAL_PAGE }),
    prisma.emailDeal.count({ where: { duplicateOfId: null } }),
    prisma.emailDeal.count({ where: { duplicateOfId: null, isDeal: false, status: "New" } }),
    getScanStatus(),
  ]);
  const deals = await enrichEmails([...important, ...other].sort((a, b) => +b.receivedAt - +a.receivedAt).map(toEmailDTO));
  return { deals, totalScanned, nonDealsShown: other.length, nonDealsTotal, status, mailbox: imapConfig()?.user ?? null };
}

/** The next page of non-deal emails received before `before` (keyset pagination on the receivedAt index). */
export async function loadMoreNonDeals(before: Date): Promise<EmailDealDTO[]> {
  const rows = await prisma.emailDeal.findMany({
    where: { duplicateOfId: null, isDeal: false, status: "New", receivedAt: { lt: before } },
    select: emailListSelect,
    orderBy: { receivedAt: "desc" },
    take: NON_DEAL_PAGE,
  });
  return rows.map(toEmailDTO);
}

/** One email with its full body — for the preview drawer. */
export async function getEmailDTO(id: string): Promise<EmailDealDTO | null> {
  const e = await prisma.emailDeal.findUnique({ where: { id }, select: { ...emailListSelect, bodyText: true, digestJson: true } });
  return e ? (await enrichEmails([toEmailDTO(e)]))[0] : null;
}

export const REVIEW_STATUSES = ["New", "Under Review", "NDA Requested", "Pass"] as const;
const REVIEW_PREFIX = "emailreview:";
type Review = NonNullable<EmailDealDTO["review"]>;

export async function saveEmailReview(id: string, patch: { status?: string; notes?: string }, by: string): Promise<Review> {
  const key = `${REVIEW_PREFIX}${id}`;
  const cur = await prisma.appMeta.findUnique({ where: { key } });
  let prev: Review = { status: "New", notes: "", by: null, at: null };
  try { if (cur) prev = { ...prev, ...(JSON.parse(cur.value) as Review) }; } catch { /* reset */ }
  const next: Review = {
    status: patch.status && (REVIEW_STATUSES as readonly string[]).includes(patch.status) ? patch.status : prev.status,
    notes: typeof patch.notes === "string" ? patch.notes.slice(0, 5000) : prev.notes,
    by, at: new Date().toISOString(),
  };
  await prisma.appMeta.upsert({ where: { key }, create: { key, value: JSON.stringify(next) }, update: { value: JSON.stringify(next) } });
  return next;
}

/** Adds team review state, the marketplace feed and the cross-marketplace "Also Listed On" matches to email DTOs. */
export async function enrichEmails(list: EmailDealDTO[]): Promise<EmailDealDTO[]> {
  if (!list.length) return list;
  const wanted = list.some((e) => e.isDeal && (e.revenue != null || e.ebitda != null));
  const [metas, scraped] = await Promise.all([
    prisma.appMeta.findMany({ where: { key: { startsWith: REVIEW_PREFIX } } }),
    wanted
      ? prisma.deal.findMany({ where: { origin: "scrape", OR: [{ revenue: { not: null } }, { ebitda: { not: null } }] }, select: { revenue: true, ebitda: true, state: true, sector: true, sourcePlatform: true } })
      : Promise.resolve([]),
  ]);
  const reviews = new Map<string, Review>();
  for (const m of metas) {
    try { reviews.set(m.key.slice(REVIEW_PREFIX.length), JSON.parse(m.value) as Review); } catch { /* skip */ }
  }
  return list.map((e) => {
    const out: EmailDealDTO = { ...e, review: reviews.get(e.id), marketplace: detectMarketplace(e)?.name ?? null };
    if (e.isDeal && e.emailType !== "BULK_DEALBOOK" && (e.revenue != null || e.ebitda != null)) {
      const st = e.geography?.replace(/\s*\((inferred|from doc)[^)]*\)\s*$/i, "").match(/\b([A-Z]{2})\b\s*$/)?.[1] ?? null;
      const hits = new Set<string>();
      for (const d of scraped) {
        const rev = within5pct(e.revenue, d.revenue);
        const eb = within5pct(e.ebitda, d.ebitda);
        if (!rev && !eb) continue;
        if (e.revenue != null && d.revenue != null && !rev) continue;
        if (e.ebitda != null && d.ebitda != null && !eb) continue;
        if (st && d.state && st !== d.state) continue;
        if (e.sector && e.sector !== "Other" && d.sector && d.sector !== "Other" && e.sector !== d.sector) continue;
        if (d.sourcePlatform) hits.add(d.sourcePlatform);
      }
      if (hits.size) out.alsoListedOn = [...hits].slice(0, 4);
    }
    return out;
  });
}
