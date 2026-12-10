/**
 * Email → deal signals. Pure (no I/O): decides whether a message is a deal teaser, extracts the listing
 * fields with the same parser as Quick Import, and scores it against the active mandate.
 */
import { LOCATION_TAG, tagLocation } from "./extractors/location";
import { detectMarketplace, hasFinancialAlertTerms } from "./marketplaces";
import { classifySector, scoreDeal, type ScoreResult } from "./criteria";
import { extractFinancials, extractLocation, parseListingText, type KnownFirm, type ParsedListing } from "./parse";

export type EmailFit = "Strong Fit" | "Partial Fit" | "Low Fit";

export interface EmailInput {
  subject: string;
  senderName: string | null;
  senderEmail: string | null;
  text: string;
  attachments: string[];
}

export interface EmailAnalysis {
  isDeal: boolean;
  flagReason: string;
  parsed: ParsedListing;
  title: string;
  brokerFirm: string | null;
  geography: string | null;
  fitScore: EmailFit;
  reasons: string[];
  /** Why it was treated as internal / system mail (never a deal), else null */
  internal: string | null;
  emailType: EmailType | null;
  listingCount: number | null;
  items: DigestItem[];
  highlights: string[];
  typeSummary: string | null;
  fingerprint: string | null;
}

const DEAL_TERMS: [RegExp, string][] = [
  [/\bbusiness(es)? for sale\b|\bfor sale\b.{0,40}\b(business|company|agency|practice|contractor)/i, "for-sale language"],
  [/\bteaser\b|\bblind profile\b|\bexecutive summary\b/i, "teaser"],
  [/\bconfidential information memorandum\b|\bCIM\b/, "CIM"],
  [/\bNDA\b|\bnon-?disclosure\b|\bconfidentiality agreement\b/i, "NDA"],
  [/\bebitda\b|\bseller'?s discretionary\b|\bSDE\b|\bcash flow\b/i, "earnings metric"],
  [/\basking price\b|\bpurchase price\b|\bvaluation\b|\bmultiple of\b/i, "price"],
  [/\b(acquisition|investment|buyout) opportunity\b|\bsell-side\b|\bsale process\b|\bexclusive(ly)? (listing|engagement|represent)/i, "sell-side process"],
  [/\b(annual|gross|ttm|trailing) (revenue|sales)\b|\brevenues? of\b/i, "revenue"],
  [/\bowner (is )?(retiring|seeking|looking to (sell|exit|retire))\b|\bsuccession\b|\bseller financing\b/i, "seller / succession"],
  [/\bnew listing\b|\bjust listed\b|\bprice reduc(ed|tion)\b|\bdeal alert\b|\bnew opportunit(y|ies)\b/i, "listing alert"],
];

const NOISE: [RegExp, string][] = [
  [/\bnewsletter\b|\bwebinar\b|\bpodcast\b|\bconference\b|\bsummit\b|\bregister (now|today|here)\b|\brsvp\b|\bsave the date\b|\bpress release\b/i, "newsletter / event"],
  [/\bmarket (update|report|commentary)\b|\bweekly (digest|roundup|recap)\b|\bmonthly (digest|update)\b|\bindustry news\b/i, "market newsletter"],
  [/\breceipt\b|\binvoice\b|\border confirmation\b|\bpassword\b|\bverify your\b|\bsecurity alert\b|\bsign-?in attempt\b|\bverification code\b/i, "account / transactional"],
  [/\bpromo code\b|\b\d{1,2}% off\b|\$\d[\d,]* off\b|\blimited[- ]time offer\b|\bfree trial\b|\b(sale|offer|discount) ends\b|\bends tonight\b/i, "promotion"],
];

/** Bounces and auto-replies are never deals, whatever they quote. */
const HARD_SKIP = /^(automatic reply|auto(matic)?[- ]?reply|out of (the )?office|undeliverable|delivery status notification|mail delivery (failed|subsystem)|returned mail|accepted:|declined:|tentative:)/i;

const TEASER_FILE = /teaser|cim|memorandum|blind[- ]?profile|executive[- ]?summary|offering|listing|one[- ]?pager|deal[- ]?sheet/i;

/** Plain text from HTML when a message has no text/plain part. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|table|section)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

/** Readable body: no tracking-pixel noise, long link soup or runs of blank lines. */
export function cleanBody(text: string, max = 20_000): string {
  return text
    .replace(/\r/g, "")
    .replace(/ /g, " ")
    .replace(/\[(image|cid):[^\]]*\]/gi, "")
    .replace(/<https?:\/\/[^>\s]{60,}>/g, "")
    .replace(/https?:\/\/\S{120,}/g, "[link]")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

const domainOfEmail = (e: string | null) => (e?.split("@")[1] ?? "").toLowerCase().replace(/^www\./, "") || null;

// ── Internal / system mail ──────────────────────────────────────────────────
/** The firm's own domains: scanner digests, internal threads and forwards never become deals. */
export const INTERNAL_DOMAINS = ["legacycp1.com"];
const INTERNAL_SUBJECT =
  /\blcp scanner\b|\bscan complete\b|\bdaily deal digest\b|\bdeal scanner\b|password reset|reset your password|\bverification code\b|undeliverable|delivery status notification|mail delivery (failed|subsystem)|returned mail|\bbounced?\b|\bpostmaster\b|mailer-daemon/i;

export function isInternalEmail(e: Pick<EmailInput, "subject" | "senderEmail">): string | null {
  const dom = domainOfEmail(e.senderEmail);
  if (dom && INTERNAL_DOMAINS.some((d) => dom === d || dom.endsWith(`.${d}`))) return `internal sender (@${dom})`;
  if (/^(mailer-daemon|postmaster)@/i.test(e.senderEmail ?? "")) return "bounce notification";
  if (INTERNAL_SUBJECT.test(e.subject)) return "system notification";
  return null;
}

// ── Email type ──────────────────────────────────────────────────────────────
export type EmailType = "INDIVIDUAL" | "BULK_DEALBOOK" | "NEWSLETTER";

export interface DigestItem {
  title: string;
  revenue: number | null;
  ebitda: number | null;
  cashFlow: number | null;
  askingPrice: number | null;
  location: string | null;
  sector: string | null;
}

const NUM_WORDS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const numOf = (s: string) => NUM_WORDS[s.toLowerCase()] ?? Number(s);
const BULK_SUBJECT = /\bnew (business )?listings\b|\btoday'?s (new )?listings\b|\bbusiness listings\b|\bspotlight\b.{0,30}\blistings\b|\bdeal ?book\b|\blineup\b|\baction summary\b|\bmatch(es)? your search|\bsearch agent\b|\blistings? (digest|roundup|alert)s?\b/i;
const BULK_FILE = /deal ?book|listings|\.csv$|\.xlsx?$/i;
const NEWSLETTER_SUBJECT = /\bnewsletter\b|\bmarket (update|report|commentary|insights?)\b|\binsights?\b|\b(weekly|monthly|quarterly) (digest|roundup|recap|update)\b|\bq[1-4] (19|20)\d{2}\b|\bwebinar\b|\bpodcast\b|\bindustry (news|report)\b|\bm&a (update|roundup|report)\b/i;

/** Listing count stated in the subject: "+ 7 More" → 8, "4 new businesses match", "found 20 new listings". */
export function subjectListingCount(subject: string): number | null {
  const more = subject.match(/\+\s*(\d{1,3})\s+more\b/i);
  if (more) return Number(more[1]) + 1;
  const n = subject.match(/\b(\d{1,3}|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:new\s+|small\s+|hand-?picked\s+|featured\s+)?(?:businesses|listings|deals|opportunities|companies)\b/i);
  if (n && numOf(n[1]) >= 2) return numOf(n[1]);
  return null;
}

const ITEM_NOISE = /unsubscribe|view (the |full )?listing|browse|register|log ?in\b|\bcall\b|\bcell\b|\btext\b|https?:|www\.|@|privacy|preferences|reply|click|©|copyright|all rights|^(hi|hello|dear)\b|knowledgebase|help center|sent to|you'?re receiving|suite \d|personalized for|similar to other listings/i;
const LABEL_ONLY = /^(asking( price)?|price|cash ?flow|gross sales|revenue|sales|ebitda|adj\.? ebitda|sde|offices?.*|listing #?\d*|new|active|sold|under contract|view|details)$/i;

/** Financial-statement rows, field labels and section headings inside a single teaser — never a listing headline. */
const STATEMENT_ROW = /^(?:\d{4}\s+)?(gross (profit|margin)|interest|expenses?|add-?backs?|owner'?s? comp|asking price|cash ?flow|ebitda|revenues?|net income|margin|depreciation|amortization|operating|cogs|payroll|licen[cs]es?|financial (overview|summary|highlights)|investment highlights|key (facts|metrics)|transaction|about (us|the company|[A-Z])|disclaimer)\b|^\S+(?:\s\S+)?\s?:\s/i; // "LICENSES : …", "Location: …" — a field, not a headline

/** A line that reads like a listing headline (not prose, a label, a category banner or footer text). */
function isTitleLine(l: string): boolean {
  if (l.length < 12 || l.length > 140) return false;
  if (ITEM_NOISE.test(l) || LABEL_ONLY.test(l) || STATEMENT_ROW.test(l)) return false;
  if (/[.!?]$/.test(l) && l.split(" ").length > 9) return false; // a sentence
  const letters = l.replace(/[^A-Za-z]/g, "");
  if (letters.length < 8) return false;
  if (letters.replace(/[^A-Z]/g, "").length / letters.length > 0.7) return false; // ALL-CAPS banner ("ROOFING · MULTI-STATE")
  if (l.split(/\s+/).filter((w) => /[A-Za-z&]/.test(w)).length < 3) return false; // "Frankie Gregoire" is a broker, not a listing
  return true;
}

/**
 * Best-effort itemization of a multi-listing blast: each headline line plus the figures in the lines under it
 * (up to the next headline). Duplicate headlines (an "at a glance" index repeated as full cards) are merged.
 */
export function extractDigestItems(body: string, max = 25): DigestItem[] {
  const raw = body.split(/\n/).map((l) => l.trim()).filter((l) => l && !/^[•●▪◦\-–*]+$/.test(l));
  // bulleted lines are facts inside a listing ("● 8 offices across 7 states"), never its headline
  const bulleted = raw.map((l) => /^[•●▪◦✔✓*]/.test(l));
  const lines = raw.map((l) => l.replace(/^[\s•●▪◦\-–*]+/, "").trim());
  const titles = lines.map((l, i) => (!bulleted[i] && isTitleLine(l) ? i : -1)).filter((i) => i >= 0);
  const items: DigestItem[] = [];
  const key = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 28);
  titles.forEach((ti, k) => {
    const end = Math.min(titles[k + 1] ?? lines.length, ti + 16);
    // drop all-caps taglines ("$35K WEEKLY $390K CASH FLOW") that restate figures out of layout; keep bare labels ("CASH FLOW")
    const block = lines
      .slice(ti + 1, end)
      .filter((l) => !(/\$\s?\d/.test(l) && /[A-Z]{3,}/.test(l) && l === l.toUpperCase() && /\$[\d.,]+[KMB]?\s+[A-Z]{3,}.*\$/i.test(l)))
      .join("\n");
    const fin = extractFinancials(block);
    if (fin.revenue == null && fin.ebitda == null && fin.cashFlow == null && fin.askingPrice == null) return;
    const title = lines[ti].replace(/\s*[→›»]+\s*$/, "").trim();
    const loc = extractLocation(`${title}\n${block}`);
    const location = [loc.city, loc.state].filter(Boolean).join(", ") || loc.locationText || null;
    const sector = classifySector(`${title} ${block}`, title).sector;
    const item: DigestItem = { title: title.slice(0, 140), ...fin, location, sector: sector && sector !== "Other" ? sector : null };
    const dup = items.find((x) => key(x.title) === key(item.title) || key(x.title).startsWith(key(item.title).slice(0, 20)) || key(item.title).startsWith(key(x.title).slice(0, 20)));
    if (dup) {
      const filled = (x: DigestItem) => [x.revenue, x.ebitda, x.cashFlow, x.askingPrice].filter((v) => v != null).length;
      if (filled(item) > filled(dup)) Object.assign(dup, { ...item, title: dup.title.length >= item.title.length ? dup.title : item.title });
      return;
    }
    if (items.length < max) items.push(item);
  });
  return items;
}

/** Headline-ish lines of a newsletter for its "highlights". */
export function newsletterHighlights(subject: string, body: string, max = 3): string[] {
  const out: string[] = [];
  for (const raw of body.split(/\n/)) {
    const l = raw.replace(/^[\s•●▪◦\-–*]+/, "").trim();
    if (l.length < 25 || l.length > 160 || ITEM_NOISE.test(l) || l.toLowerCase() === subject.toLowerCase()) continue;
    if (!/[a-z]/.test(l)) continue;
    out.push(l);
    if (out.length >= max) break;
  }
  return out;
}

// ── Deal content fingerprint ────────────────────────────────────────────────
const HEADLINE_PREFIX =
  /^\s*(?:\[[^\]]{1,24}\]\s*|(?:re|fwd?|fw|reminder|updated?|update|price (?:reduced|reduction|drop)|new listing|just listed|back on (?:the )?market|new deal|deal alert|(?:new )?acquisition (?:opportunity|oppy)|available for acquisition|business for sale|for sale|now available|e\s*&\s*k|everingham\s*&\s*kerr|for [^:]{1,48}buyers?)\s*[:\-–—|]\s*)/i;

/** Core headline: no Re:/Fwd:/Reminder:/broker prefixes, emoji, "+ N More Businesses…" tail or punctuation. */
export function normalizeHeadline(s: string): string {
  let t = s.normalize("NFKC").replace(/[\p{Extended_Pictographic}️‍]/gu, " ");
  for (let i = 0; i < 6; i++) {
    const next = t.replace(HEADLINE_PREFIX, "");
    if (next === t) break;
    t = next;
  }
  return t
    .replace(/\s*\+\s*\d+\s+more\b.*$/i, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9$.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

/** genius.dealstream.com → dealstream.com; mail.firm.co.uk → firm.co.uk */
export function registrableDomain(email: string | null): string | null {
  const dom = domainOfEmail(email);
  if (!dom) return null;
  const parts = dom.split(".");
  const n = parts.length >= 3 && /^(co|com|org|net|ac|gov)$/.test(parts[parts.length - 2]) && parts[parts.length - 1].length === 2 ? 3 : 2;
  return parts.slice(-n).join(".");
}

const sig2 = (v: number) => {
  const p = 10 ** Math.max(0, Math.floor(Math.log10(Math.abs(v))) - 1);
  return String(Math.round(v / p) * p);
};

/** Same deal re-sent (reminder, re-blast, price update, forward) → same fingerprint, whatever its Message-ID. */
export function dealFingerprint(a: { headline: string; senderEmail: string | null; type: EmailType | null; revenue: number | null; ebitda: number | null; cashFlow: number | null; askingPrice: number | null; listingCount?: number | null; firstItem?: string | null }): string | null {
  const head = normalizeHeadline(a.headline);
  const dom = registrableDomain(a.senderEmail);
  if (!head || !dom) return null;
  const anchorV = a.revenue ?? a.ebitda ?? a.cashFlow ?? a.askingPrice;
  const anchor = a.type === "BULK_DEALBOOK" ? `n${a.listingCount ?? 0}|${normalizeHeadline(a.firstItem ?? "").slice(0, 40)}` : anchorV != null ? sig2(anchorV) : "";
  return `${dom}|${head}|${anchor}`.slice(0, 300);
}

const RANK: Record<EmailFit, number> = { "Strong Fit": 0, "Partial Fit": 1, "Low Fit": 2 };
const toFit = (s: ScoreResult): EmailFit => (s.fitBadge === "Out of Box" ? "Low Fit" : s.fitBadge);

export function analyzeEmail(e: EmailInput, opts: { knownFirms?: KnownFirm[]; drive?: { driveMinutes: number | null; driveMiles: number | null } } = {}): EmailAnalysis {
  const subject = e.subject.trim();
  const body = e.text;
  const parsed = parseListingText(`Subject: ${subject}\n\n${body}`, { knownFirms: opts.knownFirms });
  const internal = isInternalEmail(e);

  // ── deal-signal detector ──
  const fin = (["revenue", "ebitda", "cashFlow", "askingPrice"] as const).filter((k) => parsed[k] != null);
  const terms = DEAL_TERMS.filter(([rx]) => rx.test(subject) || rx.test(body)).map(([, l]) => l);
  const noise = NOISE.filter(([rx]) => rx.test(subject) || rx.test(body.slice(0, 1500))).map(([, l]) => l);
  const teaserFiles = e.attachments.filter((a) => /\.(pdf|docx?|pptx?)$/i.test(a) && TEASER_FILE.test(a));
  const unsubscribe = /\bunsubscribe\b|\bmanage (your )?(email )?preferences\b/i.test(body);

  // ── type: dealbook / newsletter / single deal ──
  const subjectCount = subjectListingCount(subject);
  const items = internal ? [] : extractDigestItems(body);
  const listingRefs = new Set((body.match(/\blisting\s*(?:#|id:?\s*)\s*[\w-]{3,}/gi) ?? []).map((x) => x.toLowerCase().replace(/\s+/g, ""))).size;
  const bulkFiles = e.attachments.filter((a) => BULK_FILE.test(a));
  const bulk = !internal && (subjectCount != null || BULK_SUBJECT.test(subject) || listingRefs >= 2 || items.filter((it) => it.askingPrice != null || it.cashFlow != null).length >= 3 || bulkFiles.length > 0);
  const newsletter = !internal && !bulk && !teaserFiles.length && (NEWSLETTER_SUBJECT.test(subject) || (noise.some((n) => /newsletter/.test(n)) && fin.length < 2));
  // the sender's own count ("+ 7 More", "4 new businesses") wins over what could be itemized
  const listingCount = bulk ? subjectCount ?? (Math.max(items.length, listingRefs) || null) : null;

  // recognised marketplace / broker alert feed, or the financial-keyword catch-all, each add deal signal
  const feed = internal ? null : detectMarketplace(e);
  const financialAlert = hasFinancialAlertTerms(`${subject}\n${body}`);
  let score = (feed ? 2 : 0) + (financialAlert ? 1 : 0) + (fin.length >= 2 ? 3 : fin.length) + Math.min(terms.length, 3) + (teaserFiles.length ? 2 : 0) + (parsed.sector && parsed.sector !== "Other" ? 1 : 0) - noise.length * 2 - (unsubscribe && !fin.length ? 1 : 0);
  if (bulk && (items.length >= 2 || (listingCount ?? 0) >= 2)) score = Math.max(score, 3); // a listings blast is dealflow, even when it reads like a newsletter
  const hardSkip = HARD_SKIP.test(subject);
  const promo = noise.some((n) => n === "promotion" || n === "account / transactional");
  if (hardSkip || internal || newsletter || (promo && !teaserFiles.length)) score = -10;
  const isDeal = score >= 3;
  const emailType: EmailType | null = newsletter ? "NEWSLETTER" : !isDeal ? null : bulk ? "BULK_DEALBOOK" : "INDIVIDUAL";

  const why: string[] = [];
  if (internal) why.push(`internal — ${internal}`);
  else if (hardSkip) why.push("auto-reply / bounce");
  else if (newsletter) why.push("newsletter / market update — no direct listing");
  else {
    if (emailType === "BULK_DEALBOOK") why.push(`dealbook — ${listingCount ?? "several"} listings`);
    if (fin.length && emailType !== "BULK_DEALBOOK") why.push(`financials: ${fin.map((k) => ({ revenue: "revenue", ebitda: "EBITDA", cashFlow: "cash flow", askingPrice: "asking price" })[k]).join(", ")}`);
    if (feed) why.push(`${feed.name} alert`);
    if (terms.length) why.push(terms.slice(0, 3).join(", "));
    if (teaserFiles.length) why.push(`attachment: ${teaserFiles[0]}`);
    if (noise.length) why.push(noise.join(", "));
    if (!fin.length && !terms.length && !bulk) why.push("no deal financials or teaser language");
  }

  // ── broker / sender ──
  const senderDomain = domainOfEmail(e.senderEmail);
  const firmByDomain = senderDomain ? opts.knownFirms?.find((f) => f.domain && (senderDomain === f.domain || senderDomain.endsWith(`.${f.domain}`)))?.name : undefined;
  const brokerFirm = parsed.brokerFirm ?? firmByDomain ?? feed?.name ?? null;

  // ── fit: a dealbook scores as its best listing; anything else on the email's own figures ──
  const s: ScoreResult = scoreDeal({ ...parsed, driveMinutes: opts.drive?.driveMinutes ?? null, driveMiles: opts.drive?.driveMiles ?? null });
  let fitScore: EmailFit = !isDeal ? "Low Fit" : toFit(s);
  let reasons = s.reasons;
  if (isDeal && emailType === "BULK_DEALBOOK" && items.length) {
    const scored = items
      .map((it) => {
        const loc = extractLocation(it.location ?? "");
        const sec = classifySector(it.title, it.title);
        return { it, r: scoreDeal({ ...it, ...loc, sector: sec.sector, subVertical: sec.subVertical, sectorWeight: sec.weight, driveMinutes: null, driveMiles: null }) };
      })
      .sort((a, b) => RANK[toFit(a.r)] - RANK[toFit(b.r)]);
    fitScore = toFit(scored[0].r);
    reasons = [`Best of ${items.length} listings: ${scored[0].it.title}`, ...scored[0].r.reasons];
  }

  // regional / area-code finds read "Long Island, NY (inferred)"; stated locations stay plain "City, ST"
  const geography = emailType === "BULK_DEALBOOK" ? null : parsed.locationNote ? tagLocation(parsed.locationText?.replace(LOCATION_TAG, "") || parsed.state || "", parsed.locationNote) : [parsed.city, parsed.state].filter(Boolean).join(", ") || parsed.locationText || null;
  const title = (emailType === "BULK_DEALBOOK" ? subject : parsed.title ?? subject).replace(/^(?:(?:fw|fwd|re)\s*:\s*)+/i, "").trim().slice(0, 200) || "(no subject)";

  const sectorCounts = new Map<string, number>();
  for (const it of items) if (it.sector) sectorCounts.set(it.sector, (sectorCounts.get(it.sector) ?? 0) + 1);
  const highlights = emailType === "NEWSLETTER" ? newsletterHighlights(subject, body) : [];
  const typeSummary =
    emailType === "BULK_DEALBOOK"
      ? [...sectorCounts].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k).join(" · ") || null
      : emailType === "NEWSLETTER"
        ? highlights[0] ?? null
        : null;
  const fingerprint = isDeal
    ? dealFingerprint({ headline: subject, senderEmail: e.senderEmail, type: emailType, revenue: parsed.revenue, ebitda: parsed.ebitda, cashFlow: parsed.cashFlow, askingPrice: parsed.askingPrice, listingCount, firstItem: items[0]?.title })
    : null;

  return {
    isDeal, flagReason: `${isDeal ? "Deal" : "Not a deal"} — ${why.join(" · ")}`, parsed, title, brokerFirm, geography, fitScore, reasons,
    internal, emailType, listingCount, items, highlights, typeSummary, fingerprint,
  };
}

/**
 * Best plain-text body. mailparser's own HTML→text glues table cells together ("Revenue$14,200,000EBITDA…"),
 * which breaks financial extraction on table-based teasers — so when HTML exists, the cell-aware conversion is
 * used if it yields at least as many financial figures.
 */
export function bestBodyText(text: string | null | undefined, html: string | null | undefined): string {
  const plain = cleanBody(text ?? "");
  if (!html) return plain;
  const fromHtml = cleanBody(htmlToText(html));
  const figures = (t: string) => {
    const p = parseListingText(t);
    return [p.revenue, p.ebitda, p.cashFlow, p.askingPrice].filter((v) => v != null).length;
  };
  if (!plain) return fromHtml;
  return figures(fromHtml) >= figures(plain) && figures(fromHtml) > 0 ? fromHtml : plain;
}
