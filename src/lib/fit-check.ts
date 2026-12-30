/**
 * LCP fit check. Headline and card keywords only suggest a sector; the full listing description has to confirm it before
 * a deal can be Strong or Partial Fit. Obvious mismatches (consumer software, franchises, owner-dependent businesses,
 * the excluded categories) are caught here too. Every result starts with a one-line `fitReason`. Pure.
 */
import { classifySector, exclusionEvidence, scoreDeal, sectorEvidence, type FitBadge, type FitWeight, type Pillar, type ScoreInput, type ScoreResult, type SectorEvidence } from "./criteria";
import { stripEmail } from "./email-clean";
import { flagLine, type FinFlag } from "./financials";

// ── Listing text ─────────────────────────────────────────────────────────────
// Deal.rawText for website deals: card, then the description, then the rest of the detail page.
const PART = "\n---\n";
const DESCRIPTION_MARK = "DESCRIPTION:\n";
const CARD_MAX = 2_500;
const DESCRIPTION_MAX = 5_000;
/** Rows saved before descriptions were extracted: only the top of the page (sidebars list unrelated businesses). */
const LEGACY_PAGE_TOP = 2_000;

export function joinRawText(card: string, description: string | null, page: string): string {
  return [card.slice(0, CARD_MAX), `${DESCRIPTION_MARK}${(description ?? "").slice(0, DESCRIPTION_MAX)}`, page].join(PART).slice(0, 8_000);
}
/** True once the listing's own page has been read, even if it had no description. */
export const hasReadDescription = (rawText?: string | null) => (rawText ?? "").includes(PART + DESCRIPTION_MARK);

/** The text to judge a stored deal on. Emails, imports and samples are the full write-up; website cards are not. */
export function listingText(d: { origin?: string | null; rawText?: string | null; summary?: string | null }): { card: string; description: string } {
  const raw = d.rawText ?? "";
  if (d.origin === "email" && raw) return { card: "", description: stripEmail(raw).text };
  if (d.origin !== "scrape") return { card: "", description: raw || d.summary || "" };
  const [card, second, ...rest] = raw.split(PART);
  if (second?.startsWith(DESCRIPTION_MARK)) return { card, description: second.slice(DESCRIPTION_MARK.length) };
  return { card, description: second == null ? "" : [second, ...rest].join("\n").slice(0, LEGACY_PAGE_TOP) };
}

const FIGURE_LINE = /^[^.]{0,60}\$\s?[\d.,]+\s*(?:mm|m|k|million)?[^.]{0,20}$/i;
/** Letters of actual prose, leaving out "Revenue: $5M" lines. */
const proseLength = (t: string) => t.split("\n").filter((l) => !FIGURE_LINE.test(l.trim())).join(" ").replace(/[^a-z]/gi, "").length;
const MIN_PROSE = 100;

const BUSINESS = "(?:company|contractor|business|firm|provider|practice|agency|operator|distributor|manufacturer|installer|platform)";
/** "A construction company which …" near the top says outright what the business is: one mention is enough. */
const saysSo = (text: string, terms: string[]) =>
  terms.some((t) => new RegExp(`\\b(?:an?|this|the|established|leading)\\s+(?:[\\w,&/-]+\\s+){0,5}?${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\s+[\\w&/-]+){0,2}\\s+${BUSINESS}\\b`, "i").test(text.slice(0, 500)));

/** Who a business sells to isn't what it does; neither is a note about the premises. */
const ASIDES = [
  /\b(?:customers?|clients?|clientele|customer base|client base|end[- ]markets?)\b[^.\n]{0,40}?\b(?:include|includes|including|such as|range|ranging|consists?|comprised?|are|from)\b[^.\n]*/gi,
  /\b(?:serving|serves|services? to|sold to|sells to|caters to)\b[^.\n]*/gi,
  /\breal estate\s*(?::[^\n]*|(?:is|are|may be|can be|also|not)?\s*(?:included|available|leased|owned|optional|for sale|for lease|separate(?:ly)?|negotiable))/gi,
];
const operatingText = (t: string) => ASIDES.reduce((s, rx) => s.replace(rx, " "), t);

// ── Mismatches ───────────────────────────────────────────────────────────────
const found = (rxs: RegExp[], t: string) => [...new Set(rxs.map((r) => r.exec(t)?.[0].toLowerCase().replace(/\s+/g, " ").trim()).filter((x): x is string => Boolean(x)))];
const quote = (xs: string[], n = 2) => xs.slice(0, n).map((x) => `"${x.slice(0, 60)}"`).join(", ");

const SOFTWARE = [/\bsaas\b/i, /\bsoftware\b/i, /\b(?:mobile |web |shopify )?apps?\b/i, /\bplug-?in\b/i, /\bai[- ](?:powered|driven|based)\b/i, /\bchrome extension\b/i];
const CONSUMER_SIGNATURE = [/\bvirtual (?:try[- ]?on|fitting room)s?\b/i, /\btry[- ]on\b/i, /\bshopify app\b/i, /\bdating (?:app|site|platform)\b/i, /\bmobile gam(?:e|es|ing)\b/i, /\binfluencers?\b/i, /\bcontent creators?\b/i, /\bai (?:avatar|photo|headshot|selfie)s?\b/i];
const CONSUMER = [/\bshoppers?\b/i, /\bfashion\b/i, /\bapparel\b/i, /\bbeauty\b/i, /\bcosmetics?\b/i, /\be-?commerce (?:stores?|brands?|merchants?|retailers?|sites?)\b/i, /\bonline (?:stores?|retailers?|shopping)\b/i, /\b(?:b2c|d2c|dtc)\b/i, /\bconsumers?\b/i, /\bsocial media\b/i];
const IT_SERVICES = [/\bmanaged (?:it|services?|security|network|cloud)\b/i, /\bmssps?\b|\bmsps?\b/i, /\bhelp ?desk\b/i, /\bit (?:support|services|infrastructure|outsourcing|consulting|staffing)\b/i, /\bcyber ?security\b/i, /\bnetwork (?:services|infrastructure|security|integration)\b/i, /\bsystems? integrat/i, /\bvoip\b|\bunified communications\b/i, /\bdata cent(?:er|re)\b/i];

const FRANCHISE = [
  /\bfranchise (?:opportunity|opportunities available|resale|fees?|agreement|territor(?:y|ies)|disclosure|for sale)\b/i,
  /\bfranchis(?:or|ee) (?:support|training|provides|approval|will|offers|requires)\b/i,
  /\b(?:national|established|leading|existing|popular|well[- ]known|recognized|turn-?key) (?:\w+ )?franchise\b(?! (?:locations|accounts|clients|customers|chains|operators|owners)\b)/i,
  /\bfranchised (?:location|business|unit|territory)\b/i,
  /\broyalt(?:y|ies)\b/i,
  /\bfranchise id\b/i,
  /\blicen[sc]e fee\s*:?\s*\$\s?\d/i,
  /\b(?:our|new|current|existing|for|join(?:ing)?(?: \w+)?) franchisees\b/i,
];
/** "/franchises/best-energy": the site itself files the listing under franchises. */
const FRANCHISE_URL = /\/franchises?(?:-opportunit(?:y|ies)|-for-sale)?\//i;
const NOT_FRANCHISE = /\b(?:not a|non-?|no|isn't a) ?franchise|\bindependent(?:ly owned)?, not\b|\bfranchise (?:potential|model could)|\b(?:could|can) be franchised\b/i;

const CANNABIS = [/\bcannabis\b/i, /\bmarijuana\b/i, /\bdispensar(?:y|ies)\b/i, /\bhemp\b/i, /\bcbd (?:products?|oils?|stores?|shops?|brands?|business)\b/i];
/** In a headline or card one mention is enough; in a long description a passing mention isn't. */
function cannabis(title: string, card: string, description: string): string[] {
  const top = found(CANNABIS, operatingText(`${title}\n${card}`));
  if (top.length) return top;
  const ops = operatingText(description);
  const hits = CANNABIS.reduce((n, rx) => n + (ops.match(new RegExp(rx.source, "gi")) ?? []).length, 0);
  return hits >= 2 ? found(CANNABIS, ops) : [];
}

/** At or below this asking price a business is too small for the mandate, whatever its sector. */
export const MIN_ASKING_PRICE = 300_000;

const OWNER_STRONG = [
  /\bsolo(?:preneur| operator| practitioner| owner)\b/i,
  /\bone[- ](?:wo)?man (?:show|shop|band|operation|business)\b/i,
  /\b(?:no|zero|0) (?:other )?(?:employees|staff)\b(?!\s+(?:are|is|have|has|will|under|turnover|issues))/i,
  /\bowner (?:currently |personally )*(?:performs|handles|does|completes|manages|runs) (?:all|every|most|the majority|nearly all|virtually all)\b/i,
  /\b(?:heavily|highly|entirely|completely|very|fully|solely) (?:dependent|reliant) (?:up)?on (?:the |its |their )?(?:current )?(?:owner|founder|seller)/i,
  /\b(?:relies|rely|depends?) (?:heavily|entirely|solely|completely) (?:up)?on (?:the |its )?(?:current )?(?:owner|founder|seller)/i,
  /\bowner is the (?:only|sole|primary|main|lead) (?:employee|technician|operator|sales ?person|producer|provider|worker)\b/i,
  /\bsole (?:employee|operator)\b/i,
];
const OWNER_WEAK = [
  /\bhome[- ]based (?!care|health|service|therap|program|nursing)/i,
  /\b(?:work|works|run|runs|operate[sd]?) (?:entirely |it )?from (?:a )?home\b/i,
  /\blifestyle business\b/i,
  /\bowner[- ]operated\b/i,
  /\bside (?:hustle|business|income)\b/i,
  /\b\d{1,2} ?(?:hours|hrs) (?:a|per) week\b/i,
  /\bbe your own boss\b/i,
];
const OWNER_COUNTER = /\bmanagement team\b|\bgeneral manager\b|\boperations manager\b|\bmanagers? in place\b|\b(?:not|isn't|minimally) (?:heavily |overly |at all )?(?:dependent|reliant) on\b|\babsentee\b|\bowner is not (?:involved|needed|required)\b/i;
/** Above this a business has outgrown its owner's own labor: the signal is a diligence flag, not an exclusion. */
const OWNER_DEPENDENT_MAX_EARNINGS = 1_500_000;

function ownerDependency(t: string): string[] {
  const countered = OWNER_COUNTER.test(t);
  // "not dependent on the owner" must not read as a dependency
  const clean = t.replace(/\b(?:not|isn't|minimally) (?:\w+ )?(?:dependent|reliant) (?:up)?on[^.\n]*/gi, " ");
  const strong = found(OWNER_STRONG, clean);
  const weak = countered ? [] : found(OWNER_WEAK, clean);
  return strong.length * 2 + weak.length - (countered ? 2 : 0) >= 2 ? [...strong, ...weak] : [];
}

/** "AI Beauty Technology & Salon SaaS Platform": the headline alone says the software is for consumers' looks. */
const PERSONAL_CARE = /\b(?:beauty|salons?|hair|skin ?care|make-?up|cosmetics?|barber(?:shop)?s?|nail|fashion)\b/i;

function consumerSoftware(title: string, card: string, description: string, sector: string | null): string[] {
  const all = `${title}\n${card}\n${description}`;
  const software = found(SOFTWARE, all);
  if (!software.length || !(sector == null || /\bIT\b/.test(sector) || found(SOFTWARE, title).length || software.length >= 2)) return [];
  // an MSP that happens to serve online stores: its description has to say so, a "Managed IT" headline is what we're checking
  if (found(IT_SERVICES, operatingText(description)).length >= 2) return [];
  const signature = [...found(CONSUMER_SIGNATURE, all), ...(found(SOFTWARE, title).length ? found([PERSONAL_CARE], title) : [])];
  const consumer = found(CONSUMER, all);
  return signature.length || consumer.length >= 2 ? [...signature, ...consumer] : [];
}

// ── Evaluation ───────────────────────────────────────────────────────────────
export interface FitInput extends ScoreInput {
  title?: string | null;
  card?: string | null;
  description?: string | null;
  /** Sector picked by a person (Quick Import): kept, and needs no confirmation. Mismatches still apply. */
  sectorChosen?: boolean;
  listingUrl?: string | null;
  askingPrice?: number | null;
  finFlags?: FinFlag[];
}
export interface FitCheck extends Omit<ScoreResult, "fitBadge"> {
  fitBadge: FitBadge;
  /** One line: why this deal matched or was excluded. Also reasons[0]. */
  fitReason: string;
  sector: string | null;
  subVertical: string | null;
  sectorWeight: FitWeight | null;
  /** The full description supports the sector */
  confirmed: boolean;
}

const FIT_REASON = /^(?:Strong Fit|Partial Fit|Needs Review|Out of Box) — /;
/** The saved one-line reason; null on deals last scored before it existed. */
export const fitReasonOf = (reasons: string[]): string | null => (FIT_REASON.test(reasons[0] ?? "") ? reasons[0] : null);

const label = (e: { sector: string | null; subVertical: string | null }) => [e.sector, e.subVertical].filter(Boolean).join(" · ");

export function evaluateFit(d: FitInput): FitCheck {
  const title = d.title?.trim() ?? "";
  const description = d.description?.trim() ?? "";
  const read = proseLength(description) >= MIN_PROSE;
  const ops = operatingText(description);

  // 1. What the headline and card suggest
  const hint = classifySector(`${d.card ?? ""}\n${d.card ? "" : ops}`, title);
  const hintSector = d.sectorChosen ? d.sector ?? null : hint.excluded ? null : hint.sector;

  // 2. What the description says the business does
  const evidence = read ? sectorEvidence(ops) : [];
  const inTitle = new Set(title ? sectorEvidence(title).map((e) => e.sector) : []);
  const solid = (e: SectorEvidence) => e.terms.length >= 2 || e.hits >= 2 || inTitle.has(e.sector) || saysSo(ops, e.terms);
  const top = evidence.find(solid) ?? null;
  const backing = evidence.find((e) => e.sector === hintSector && solid(e)) ?? null;
  // the headline's sector stands unless the description clearly points elsewhere
  // "an IT services and staffing business" is an IT firm, however often it mentions recruiting
  const it = evidence.find((e) => /\bIT\b/.test(e.sector) && saysSo(ops, e.terms.filter((t) => /^(?:managed )?it /.test(t))));
  const best = it && top && /professional services|staffing/i.test(top.sector) && !inTitle.has(top.sector) ? it : backing && (!top || top.terms.length < backing.terms.length + 2) ? backing : top;

  const excluded = exclusionEvidence(ops)[0] ?? null;
  const exTitle = title ? exclusionEvidence(title)[0] ?? null : null;
  let mismatch: { why: string; other?: string } | null = null;
  let caution: string | null = null;

  // 3. Obvious mismatches, whatever keywords matched
  const everything = `${title}\n${d.card ?? ""}\n${description}`;
  const consumer = consumerSoftware(title, d.card ?? "", description, best?.sector ?? hintSector);
  const franchise = NOT_FRANCHISE.test(everything) ? [] : found(FRANCHISE, operatingText(everything));
  if (/\bfranchise\b/i.test(title) && !NOT_FRANCHISE.test(everything) && !franchise.length) franchise.push("franchise");
  if (!franchise.length && FRANCHISE_URL.test(d.listingUrl ?? "") && !NOT_FRANCHISE.test(everything)) franchise.push("listed under franchises");
  const weed = cannabis(title, d.card ?? "", description);
  const owner = ownerDependency(everything);
  if (d.askingPrice != null && d.askingPrice > 0 && d.askingPrice <= MIN_ASKING_PRICE) mismatch = { why: `asking price $${Math.round(d.askingPrice).toLocaleString("en-US")} is at or below the $${MIN_ASKING_PRICE.toLocaleString("en-US")} minimum` };
  else if (weed.length) mismatch = { why: `excluded category: Cannabis, Vice & Restricted Goods (${quote(weed)})`, other: "Cannabis, Vice & Restricted Goods" };
  else if (consumer.length) mismatch = { why: `consumer / e-commerce software (${quote(consumer)}), not a B2B or IT services business`, other: "Pure E-Commerce & Digital Consumer" };
  else if (hint.excluded?.startsWith("Real Estate")) mismatch = { why: `excluded category: ${hint.excluded}`, other: hint.excluded };
  else if (exTitle && !d.sectorChosen && !inTitle.size && (best?.terms.length ?? 0) < 3) mismatch = { why: `excluded category: ${exTitle.label} (${quote(exTitle.terms)})`, other: exTitle.label };
  else if (excluded && excluded.hits >= 2 && !d.sectorChosen && !inTitle.size && excluded.hits > (best?.terms.length ?? 0)) mismatch = { why: `excluded category: ${excluded.label} (${quote(excluded.terms)})`, other: excluded.label };
  else if (franchise.length) mismatch = { why: `franchise listing (${quote(franchise)}), outside the mandate` };
  else if (owner.length) {
    const earnings = d.ebitda ?? d.cashFlow ?? null;
    if (earnings == null || earnings < OWNER_DEPENDENT_MAX_EARNINGS) mismatch = { why: `heavily owner-dependent (${quote(owner)})` };
    else caution = `possible owner dependency (${quote(owner)})`;
  }

  // 4. Sector to store and score
  const sector = d.sectorChosen ? d.sector ?? null : mismatch?.other ? "Other" : best?.sector ?? hintSector;
  const subVertical = d.sectorChosen ? d.subVertical ?? null : mismatch?.other ?? (best ? best.subVertical ?? (hint.sector === best.sector ? hint.subVertical : null) : hint.excluded ? null : hint.subVertical);
  let sectorWeight = d.sectorChosen ? d.sectorWeight ?? null : best?.weight ?? hint.weight;
  // no sector, no Strong or Partial: the deal waits in Needs Review
  const confirmed = Boolean(sector) && sector !== "Other" && (Boolean(d.sectorChosen) || Boolean(best));
  if (best && /\bIT\b/.test(best.sector) && best.terms.every((t) => /saas|software/.test(t))) {
    sectorWeight = "Partial Fit";
    caution ??= "software product rather than an IT services provider";
  }

  const base = scoreDeal({ ...d, sector, subVertical, sectorWeight });
  let fitBadge: FitBadge = base.fitBadge;
  let sectorFit: Pillar = base.sectorFit;
  if (mismatch) {
    fitBadge = "Out of Box";
    sectorFit = "fail";
  } else if (!confirmed) {
    sectorFit = "unknown";
    if (fitBadge !== "Out of Box") fitBadge = "Needs Review";
  } else if (fitBadge === "Strong Fit" && (caution || d.finFlags?.some((f) => f.field !== "askingPrice"))) fitBadge = "Partial Fit"; // unreliable figures can't back a Strong Fit

  // 5. The one-line reason
  const evidenceText = best ? `description confirms ${label({ sector, subVertical })} (${best.terms.slice(0, 3).join(", ")})` : `${label({ sector, subVertical })} (sector set by the team)`;
  const failed = [base.sizeFit === "fail" ? base.reasons[0] : null, base.geoFit === "fail" ? base.reasons.find((r) => /outside|beyond/i.test(r)) : null].filter(Boolean).join("; ");
  const open = [
    base.sizeFit === "unknown" ? "EBITDA not confirmed" : null,
    base.geoFit === "unknown" ? "location undisclosed" : base.geoFit === "partial" ? `${d.state} is outside the core area` : null,
    caution,
  ].filter(Boolean).join("; ");
  const why =
    mismatch ? mismatch.why
    : fitBadge === "Out of Box" ? failed || "outside the mandate"
    : fitBadge === "Needs Review" ? `${read ? "the description doesn't confirm a mandate sector" : "full description not available yet"}${hintSector ? `; headline suggests ${hintSector}` : ""}`
    : [evidenceText, open].filter(Boolean).join("; ");
  const fitReason = `${fitBadge} — ${why}${d.finFlags?.length ? "; check financials" : ""}`.replace(/\s+/g, " ").slice(0, 260);

  const details = base.reasons.filter((r) => confirmed && !mismatch ? true : !/^(Core sector|Partial-fit sector|Niche operating|Excluded category)|niche B2B/.test(r));
  return {
    ...base, fitBadge, sectorFit, fitReason, sector, subVertical, sectorWeight, confirmed,
    reasons: [fitReason, ...details, ...(d.finFlags ?? []).map(flagLine)],
  };
}
