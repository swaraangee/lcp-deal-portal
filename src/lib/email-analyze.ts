/**
 * Email → deal signals. Pure (no I/O): decides whether a message is a deal teaser, extracts the listing
 * fields with the same parser as Quick Import, and scores it against the active mandate.
 */
import { scoreDeal, type ScoreResult } from "./criteria";
import { parseListingText, type KnownFirm, type ParsedListing } from "./parse";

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
  [/\bpromo code\b|\b\d{1,2}% off\b|\blimited[- ]time offer\b|\bfree trial\b/i, "promotion"],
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

export function analyzeEmail(e: EmailInput, opts: { knownFirms?: KnownFirm[]; drive?: { driveMinutes: number | null; driveMiles: number | null } } = {}): EmailAnalysis {
  const subject = e.subject.trim();
  const body = e.text;
  const parsed = parseListingText(`Subject: ${subject}\n\n${body}`, { knownFirms: opts.knownFirms });

  // ── deal-signal detector ──
  const fin = (["revenue", "ebitda", "cashFlow", "askingPrice"] as const).filter((k) => parsed[k] != null);
  const terms = DEAL_TERMS.filter(([rx]) => rx.test(subject) || rx.test(body)).map(([, l]) => l);
  const noise = NOISE.filter(([rx]) => rx.test(subject) || rx.test(body.slice(0, 1500))).map(([, l]) => l);
  const teaserFiles = e.attachments.filter((a) => /\.(pdf|docx?|pptx?)$/i.test(a) && TEASER_FILE.test(a));
  const unsubscribe = /\bunsubscribe\b|\bmanage (your )?(email )?preferences\b/i.test(body);

  let score = (fin.length >= 2 ? 3 : fin.length) + Math.min(terms.length, 3) + (teaserFiles.length ? 2 : 0) + (parsed.sector && parsed.sector !== "Other" ? 1 : 0) - noise.length * 2 - (unsubscribe && !fin.length ? 1 : 0);
  const hardSkip = HARD_SKIP.test(subject);
  if (hardSkip) score = -10;
  const isDeal = score >= 3;

  const why: string[] = [];
  if (hardSkip) why.push("auto-reply / bounce");
  else {
    if (fin.length) why.push(`financials: ${fin.map((k) => ({ revenue: "revenue", ebitda: "EBITDA", cashFlow: "cash flow", askingPrice: "asking price" })[k]).join(", ")}`);
    if (terms.length) why.push(terms.slice(0, 3).join(", "));
    if (teaserFiles.length) why.push(`attachment: ${teaserFiles[0]}`);
    if (noise.length) why.push(noise.join(", "));
    if (!fin.length && !terms.length) why.push("no deal financials or teaser language");
  }

  // ── broker / sender ──
  const senderDomain = domainOfEmail(e.senderEmail);
  const firmByDomain = senderDomain ? opts.knownFirms?.find((f) => f.domain && (senderDomain === f.domain || senderDomain.endsWith(`.${f.domain}`)))?.name : undefined;
  const brokerFirm = parsed.brokerFirm ?? firmByDomain ?? null;

  // ── fit ──
  const s: ScoreResult = scoreDeal({ ...parsed, driveMinutes: opts.drive?.driveMinutes ?? null, driveMiles: opts.drive?.driveMiles ?? null });
  const fitScore: EmailFit = !isDeal ? "Low Fit" : s.fitBadge === "Out of Box" ? "Low Fit" : s.fitBadge;
  const geography = [parsed.city, parsed.state].filter(Boolean).join(", ") || parsed.locationText || null;
  const title = (parsed.title ?? subject).replace(/^(?:(?:fw|fwd|re)\s*:\s*)+/i, "").trim().slice(0, 200) || "(no subject)";

  return { isDeal, flagReason: `${isDeal ? "Deal" : "Not a deal"} — ${why.join(" · ")}`, parsed, title, brokerFirm, geography, fitScore, reasons: s.reasons };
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
