/**
 * Free-text listing / teaser-email extractor. Used by the Quick Import modal and by
 * the scrapers (card text + detail pages). Pure — safe on client and server.
 */
import { fillLocation, tagLocation, type LocationNote } from "./extractors/location";
import { classifySector, NON_CORE_REGION, normalizeState, STATE_CODES, STATE_NAME_LIST, stateFromName } from "./criteria";
import { checkFinancials, type FinFlag } from "./financials";
import { parseMoney } from "./format";

export interface ParsedListing {
  title: string | null;
  summary: string | null;
  sector: string | null;
  subVertical: string | null;
  /** Fit weight of the keyword that classified it (Mandate & Keywords). */
  sectorWeight?: "Strong Fit" | "Partial Fit" | null;
  revenue: number | null;
  ebitda: number | null;
  cashFlow: number | null;
  askingPrice: number | null;
  /** Figures left blank because they looked misread (see financials.ts) */
  finFlags?: FinFlag[];
  /** The asking price is a bare figure with no "Asking" / "Price" label: a labelled price elsewhere outranks it */
  priceUnlabeled?: boolean;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  locationText: string | null;
  /** How the location was found when not stated outright: "inferred" (region / area code) or "from doc" */
  locationNote?: LocationNote | null;
  brokerFirm: string | null;
  contactName: string | null;
  workPhone: string | null;
  directPhone: string | null;
  email: string | null;
  listingUrl: string | null;
}

export interface KnownFirm {
  name: string;
  domain?: string | null;
}

const MONEY = String.raw`((?:US)?\$\s?\d[\d,]*(?:\.\d+)?\s*(?:mm|m|million|mil|k|thousand|b|billion)?\b|\d[\d,]*(?:\.\d+)?\s*(?:mm|million|mil|k|thousand)\b|\d{1,3}(?:,\d{3}){2,})`;

const LABELS: Record<"revenue" | "ebitda" | "cashFlow" | "askingPrice", string[]> = {
  ebitda: [String.raw`(?:adj(?:usted)?\.?\s*|ttm\s*|normalized\s*|recast\s*)?ebitda`],
  revenue: [String.raw`(?:gross\s+|annual\s+|ttm\s+|total\s+)*(?:revenues?|sales|gross\s+receipts|top[- ]line)`],
  cashFlow: [
    String.raw`cash\s*flow`,
    String.raw`seller'?s?\s+discretionary\s+(?:earnings|income|cash\s*flow)`,
    String.raw`\bsde\b`,
    String.raw`discretionary\s+earnings`,
    String.raw`owner'?s?\s+(?:benefit|earnings|cash\s*flow)`,
    String.raw`\bprofits?\b\*?`,
    String.raw`net\s+income`,
    String.raw`\bincome`,
    String.raw`\bnet\b`,
  ],
  askingPrice: [
    String.raw`asking\s*(?:price)?`,
    String.raw`list(?:ed)?\s+price`,
    String.raw`purchase\s+price`,
    String.raw`offered\s+at`,
    String.raw`\bprice`,
  ],
};

/** Splits glued scraped text like "Revenue: $7.024mAdj EBITDA" → "Revenue: $7.024m Adj EBITDA". */
export function deglue(text: string): string {
  return text.replace(/\u00a0/g, " ").replace(/([a-z%)*])([A-Z])/g, "$1 $2");
}

type FinField = "revenue" | "ebitda" | "cashFlow" | "askingPrice";
const FIN_FIELDS: FinField[] = ["ebitda", "revenue", "cashFlow", "askingPrice"];
/** Text right before a label that disqualifies it ("EBITDA … revenue", "sales price", "net sales" …). */
const LABEL_EXCLUDE: Partial<Record<FinField, RegExp>> = {
  revenue: /ebitda|per sale|sales price/,
  cashFlow: /ebitda|net revenue|net sales|gross profit/,
  askingPrice: /price range|down payment/,
};
/**
 * Labels written AFTER the figure ("$4.3M EBITDA", "$2.1M in Sales", "$10M-Gross", stacked "$24.7M / ASKING").
 * Deliberately narrower than LABELS: only words that unambiguously name the figure in front of them.
 */
const TRAILING: Record<FinField, string> = {
  ebitda: String.raw`ebitda|ebita`,
  revenue: String.raw`revenues?|(?:gross\s+|annual\s+|total\s+)?sales|gross(?:\s+revenue)?|top[- ]line|collections`,
  cashFlow: String.raw`cash\s*flow|sde\b|seller'?s?\s+discretionary|discretionary\s+earnings|owner'?s?\s+(?:benefit|earnings)|net\s+income|profits?\b`,
  askingPrice: String.raw`asking(?:\s+price)?|list(?:ed)?\s+price|purchase\s+price|price\b`,
};
const TRAIL_PREFIX = String.raw`^\+?\s*(?:[-–]\s*)?(?:in\s+|of\s+)?(?:annual(?:ized)?\s+|adj(?:usted)?\.?\s*|ttm\s+|trailing\s+|total\s+|normalized\s+|recast\s+)*`;
// "Cash Flow:" / "Sales Revenue:" — a label ending in a colon introduces the NEXT figure, never a trailing one
const TRAILING_RX = Object.fromEntries(FIN_FIELDS.map((f) => [f, new RegExp(`${TRAIL_PREFIX}(?:${TRAILING[f]})(?![^\\n$\\d]{0,24}[:=])`, "i")])) as Record<FinField, RegExp>;
/** "$33M Roofing Company" — a size headline is revenue by convention. */
const SIZE_HEADLINE = /^\+?\s+(?:[A-Za-z&'\/-]+\s+){0,4}?(?:company|business|firm|contractor|provider|agency|practice|platform|distributor|manufacturer|dealership|operator|brand|group)\b/i;
const MONEY_LONE = String.raw`\$\s?\d[\d,.]*\s*(?:mm|m|million|k)?`;
const MONEY_RX = new RegExp(MONEY, "gi");
const MONEY_HEAD = new RegExp(`^${MONEY}`, "i");
const LEAD_RX = Object.fromEntries(FIN_FIELDS.map((f) => [f, LABELS[f].map((l) => new RegExp(`(${l})([^$\\d]{0,28}?)[~≈]?$`, "i"))])) as Record<FinField, RegExp[]>;

/** weak: the label sits a few lines up with other words between ("Price Reduction\nINQUIRE\n$2.7M") */
type Lead = { field: FinField; rank: number; colon: boolean; sep: boolean; weak: boolean };
interface Figure {
  value: number;
  index: number;
  lead: Lead | null;
  trail: FinField | null;
  /** The trailing label is itself followed by a "$" figure — a row header ("$3.5M / EBITDA / $0.7M …"), not this figure's label. */
  trailHeads: boolean;
}

/** Closest label written before the figure (the "Label: $value" reading), with its rank in LABELS. */
function leadingLabel(before: string): Lead | null {
  let best: (Lead & { gap: number }) | null = null;
  for (const field of FIN_FIELDS) {
    for (let rank = 0; rank < LEAD_RX[field].length; rank++) {
      const mt = LEAD_RX[field][rank].exec(before);
      if (!mt) continue;
      const window = before.slice(Math.max(0, mt.index - 14)).toLowerCase();
      if (LABEL_EXCLUDE[field]?.test(window)) continue;
      if (/range|down\s*payment|\bmin\b|\bmax\b/.test(mt[0].toLowerCase())) continue;
      // buyer criteria in prose ("EBITDA up to $25 million", "revenue over $5M") — but "Revenue: Under $100K" is a listing bucket
      if (!/[:=]/.test(mt[2]) && /up\s+to|\bover\b|\bunder\b|at\s+least|more\s+than|less\s+than|\bexceed/.test(mt[2].toLowerCase())) continue;
      const gap = mt[2].length;
      const weak = mt[2].includes("\n") && !/^[\s:=\-–]*(?:(?:under|over|approx\.?|approximately|about|est\.?|estimated|ttm|annual)\s*)?$/i.test(mt[2]);
      if (!best || gap < best.gap || (gap === best.gap && rank < best.rank)) best = { field, rank, colon: /[:=]/.test(mt[2]), sep: /[,;|•·]|\band\b/i.test(mt[2]), weak, gap };
    }
  }
  return best && { field: best.field, rank: best.rank, colon: best.colon, sep: best.sep, weak: best.weak };
}

/** "Adjusted EBITDA for fiscal year 2025": a line that opens with a label names the figure under it, however long it is. */
const namesFigure = (line: string) =>
  !/\$\s?\d/.test(line) && (["ebitda", "revenue", "cashFlow"] as const).some((f) => LABELS[f].some((l) => new RegExp(`^(?:(?:adj(?:usted)?|annual|total|gross|net|ttm|trailing|twelve|months?|normalized|recast|\\d+)\\.?\\s+)*(?:${l})`, "i").test(line)));

/**
 * A price alone on the line under the headline ("Commercial HVAC with 250K Net\n$695,000") is the listing's price: the
 * "Net" or "Cash Flow" that happens to be in the headline doesn't name it.
 */
function isHeadlinePrice(flat: string, start: number, end: number): boolean {
  if (start > 500 || !/^[ \t]*(?:\n|$)/.test(flat.slice(end)) || !/\n[ \t]*$/.test(flat.slice(0, start))) return false;
  const line = flat.slice(0, start).trimEnd().split("\n").pop()!.trim();
  if (line.split(/\s+/).length < 5 || /[:=]$/.test(line)) return false;
  return !namesFigure(line);
}

function trailingLabel(after: string): { field: FinField; heads: boolean } | null {
  for (const field of FIN_FIELDS) {
    const mt = TRAILING_RX[field].exec(after);
    if (mt) return { field, heads: /^[^\n$]{0,4}\n?\s{0,4}[~≈]?\$/.test(after.slice(mt[0].length)) };
  }
  return null;
}

/**
 * Revenue / EBITDA / cash flow / asking price from free text. Reads both "Revenue: $5M" and the value-first
 * layouts broker emails use ("$4.3M EBITDA", "$2.1M in Sales", stacked "$24.7M / ASKING / $4.3M / ADJ. EBITDA").
 * A figure with a label on BOTH sides ("Revenue $5M EBITDA $1M") is read the way its unambiguous neighbours are,
 * and a "Label:" colon always wins. A label that already names the figure before it is never re-used for the
 * figure after it — the bug that turned "$4.3M EBITDA … $33M REVENUE" into EBITDA $33M / Asking $4.3M.
 */
export function extractFinancials(text: string) {
  // "Owner Benefit (2024): $530,000": the year isn't the figure
  const flat = deglue(text).replace(/[ \t]*\((?:FY\s?)?(?:19|20)\d\d\)(?=\s*[:=])/gi, "");
  let headlinePrice: number | null = null;
  const figures: Figure[] = [];
  MONEY_RX.lastIndex = 0;
  let mt: RegExpExecArray | null;
  while ((mt = MONEY_RX.exec(flat))) {
    const value = parseMoney(mt[1]);
    if (value == null || value < 1000) continue;
    const end = mt.index + mt[0].length;
    const trail = trailingLabel(flat.slice(end, end + 48));
    const lead = leadingLabel(flat.slice(Math.max(0, mt.index - 60), mt.index));
    const lineStart = flat.lastIndexOf("\n", flat.slice(0, mt.index).trimEnd().length - 1);
    // figures inside the headline itself ("… with 250K Net") don't count as earlier ones
    if (headlinePrice == null && !trail && figures.every((f) => f.index > lineStart) && isHeadlinePrice(flat, mt.index, mt.index + mt[0].trimEnd().length)) {
      headlinePrice = value;
      for (const f of figures) f.trailHeads = false; // "… $3.75MM Sales" above it is a labelled figure, not a row header
      continue;
    }
    figures.push({ value, index: mt.index, lead, trail: trail?.field ?? null, trailHeads: trail?.heads ?? false });
  }

  // A label sitting between two figures ("$11M / Revenue / $7.2M") belongs to exactly one of them. Figures linked
  // by such shared labels form a run that is read in ONE direction, decided at its ends: a run that opens with a
  // label ("Asking / $11M / Revenue / $7.2M") is label-first; one that closes with a label and has none in front
  // ("$24.7M / ASKING / $4.3M / EBITDA / $33M / REVENUE") is value-first. A "Label:" colon is always label-first.
  const pick: Partial<Record<FinField, { value: number; rank: number; index: number }>> = {};
  const offer = (field: FinField, value: number, rank: number, index: number) => {
    const cur = pick[field];
    if (!cur || rank < cur.rank || (rank === cur.rank && index < cur.index)) pick[field] = { value, rank, index };
  };
  const shared = (a: Figure | undefined, b: Figure | undefined) => Boolean(a?.trail && b?.lead && !b.lead.colon && a.trail === b.lead.field && b.index - a.index < 90);
  type Reading = "lead" | "trail" | "none";
  const reading = new Map<Figure, Reading>();
  const ambiguous: Figure[] = [];
  let valueFirstRuns = 0;
  let labelFirstRuns = 0;
  for (let i = 0; i < figures.length; ) {
    let j = i;
    while (shared(figures[j], figures[j + 1])) j++;
    const run = figures.slice(i, j + 1);
    const first = run[0];
    const last = run[run.length - 1];
    if (run.length === 1) {
      const f = first;
      const trailOk = Boolean(f.trail) && !f.trailHeads;
      // "…$11–12M revenue, $3M EBITDA": a lead label cut off by a comma / bullet belongs to the phrase before
      if (f.lead && trailOk && !f.lead.colon && !f.lead.sep && !f.lead.weak) ambiguous.push(f); // "CASH FLOW\n$1M\nGROSS SALES"
      reading.set(f, f.lead && (f.lead.colon || !(trailOk && (f.lead.sep || f.lead.weak))) ? "lead" : trailOk ? "trail" : "none");
    } else {
      // value-first ("$895K ASKING $391K CASH FLOW …") unless the first figure has its own label in front (a weak
      // label a few lines up doesn't count) or just ends a row of figures ("Revenue $0.3M $1.3M $3.4M EBITDA $0.1M")
      const prev = figures[i - 1];
      const rowTail = Boolean(prev && /^\$\s?[\d.,]+\s*(?:mm|m|million|k|b|bn)?[\s|/·•]*$/i.test(flat.slice(prev.index, first.index)));
      const valueFirst = (!first.lead || first.lead.weak) && !rowTail && (Boolean(last.trail) || run.length >= 3);
      if (valueFirst) valueFirstRuns++;
      else labelFirstRuns++;
      run.forEach((f, k) => {
        if (f.lead?.colon) reading.set(f, "lead");
        else if (valueFirst) reading.set(f, "trail");
        else reading.set(f, f.lead && (k > 0 || first.lead) ? "lead" : "none");
      });
    }
    i = j + 1;
  }
  // a figure labelled on both sides follows the layout the rest of the text uses
  if (valueFirstRuns > labelFirstRuns) for (const f of ambiguous) reading.set(f, "trail");
  for (const f of figures) {
    const r = reading.get(f);
    // "…FY2026 revenue and $1.91M of adj. EBITDA": a label cut off by "and" / a comma is a guess — any clean label wins
    if (r === "lead" && f.lead) offer(f.lead.field, f.value, f.lead.rank + (f.lead.sep && !f.lead.colon ? 1 : 0), f.index);
    else if (r === "trail" && f.trail) offer(f.trail, f.value, 0.5, f.index); // "Label: $x" outranks "$x Label"
  }

  // "$33M Roofing Company" and no revenue stated anywhere: the headline size is revenue
  if (!pick.revenue) {
    const head = figures.find((f) => reading.get(f) === "none" && f.value >= 1_000_000 && SIZE_HEADLINE.test(flat.slice(f.index).replace(MONEY_HEAD, "")));
    if (head) pick.revenue = { value: head.value, rank: 9, index: head.index };
  }

  const revenue = pick.revenue?.value ?? null;
  const ebitda = pick.ebitda?.value ?? null;
  const cashFlow = pick.cashFlow?.value ?? null;
  let askingPrice = pick.askingPrice?.value ?? null;
  let priceUnlabeled = false;
  if (askingPrice == null && headlinePrice != null) [askingPrice, priceUnlabeled] = [headlinePrice, true];
  // A bare "price" that only repeats the EBITDA / cash flow is a mis-read, not an asking price
  if (askingPrice != null && (pick.askingPrice?.rank ?? 0) > 0 && (askingPrice === ebitda || askingPrice === cashFlow)) askingPrice = null;
  // Listing cards often show a lone, unlabeled price ("$450,000") — treat it as the asking price
  if (askingPrice == null && revenue == null && ebitda == null && cashFlow == null) {
    const all = flat.match(/\$\s?\d[\d,]*(?:\.\d+)?\s*(?:mm|m|million|k)?\b/gi) ?? [];
    const lone = all.length === 1 ? parseMoney(all[0]) : null;
    const above = flat.slice(0, flat.indexOf(all[0] ?? "")).trimEnd().split("\n").pop()!.trim();
    if (lone != null && lone >= 1_000 && !namesFigure(above) && !new RegExp(`${MONEY_LONE}\\+?\\s+net\\b`, "i").test(flat)) [askingPrice, priceUnlabeled] = [lone, true];
  }
  return { revenue, ebitda, cashFlow, askingPrice, ...(priceUnlabeled && askingPrice != null ? { priceUnlabeled } : {}) };
}

const CORE_PLACE_HINTS: [RegExp, string][] = [
  [/\b(long island|nassau county|suffolk county|brooklyn|queens|manhattan|bronx|staten island|westchester|hudson valley|rockland|nyc|new york city|great neck|hauppauge|garden city)\b/i, "NY"],
  [/\b(north jersey|south jersey|central jersey|bergen county|morris county|monmouth county|essex county, nj|hudson county|middlesex county)\b/i, "NJ"],
  [/\b(fairfield county|hartford county|new haven county)\b/i, "CT"],
  [/\b(philadelphia|pittsburgh|lehigh valley|bucks county|montgomery county, pa)\b/i, "PA"],
  [/\b(boston|worcester|springfield, ma|hampden county|bristol county|middlesex county, ma)\b/i, "MA"],
];

export function extractLocation(text: string): Pick<ParsedListing, "address" | "city" | "state" | "zip" | "locationText" | "locationNote"> {
  const out = { locationNote: null as LocationNote | null, address: null as string | null, city: null as string | null, state: null as string | null, zip: null as string | null, locationText: null as string | null };
  const stateAlt = `(${[...STATE_CODES].join("|")})`;

  // Street address: "123 Main St, Hicksville, NY 11801"
  const addr = text.match(new RegExp(String.raw`(\d{1,6}\s+[A-Z0-9][\w.'\s]{2,40}?\b(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Ln|Lane|Way|Pl|Place|Pkwy|Parkway|Hwy|Highway|Turnpike|Tpke|Ct|Court)\.?)\s*,?\s*([A-Z][A-Za-z.' ]{1,30}),\s*${stateAlt}\s*(\d{5})?`));
  if (addr) {
    out.address = addr[1].trim();
    out.city = addr[2].trim();
    out.state = addr[3];
    out.zip = addr[4] ?? null;
  }

  // Labeled location: "Location: Hampden County, MA"
  const labeled = text.match(/(?:^|[\s|•·(])(?:location\s*[:\-–]|(?<!\b(?:back[- ]office|offshore|development cent(?:er|re))\b[^.\n]{0,30})located in|based in|headquartered in|region\s*[:\-–]|area\s*:)\s*([^\n|•·]{3,60})/i);
  if (labeled) {
    out.locationText = labeled[1].replace(/([a-z]{4}|\b[A-Z]{2})[.;]\s+[A-Z].*$/, "$1").replace(/\s+(listing id|industry|price|cash flow|revenue|asking|business for sale|state:|city:|serving|with|and).*$/i, "").trim().replace(/[.,;]+$/, "") || null;
    // "Business Location: Leased" is about the premises
    if (/^(?:leased|owned|rented|lease|own|undisclosed|not disclosed|confidential|(?:business )?can be moved|relocatable|n\/?a)$/i.test(out.locationText ?? "")) out.locationText = null;
  }

  // "City, ST 12345" / "City, ST"
  if (!out.state) {
    // Prefer "City, ST 12345" (most specific) over a bare "Region, ST" elsewhere in the text
    const cs =
      text.match(new RegExp(String.raw`\b([A-Z][a-zA-Z.']+(?:[ -][A-Z][a-zA-Z.']+){0,3}),\s*${stateAlt}\s+(\d{5})\b`)) ??
      text.match(new RegExp(String.raw`\b([A-Z][a-zA-Z.']+(?:[ -][A-Z][a-zA-Z.']+){0,3}),\s*${stateAlt}\b(?:\s+(\d{5}))?`));
    if (cs) {
      out.city = cs[1].replace(/^(?:.*\s)?(in|of|near|serving)\s+/i, "").trim();
      out.state = cs[2];
      out.zip = cs[3] ?? null;
    }
  }
  // "City, New York"
  if (!out.state) {
    for (const name of STATE_NAME_LIST) {
      const rx = new RegExp(String.raw`\b([A-Z][a-zA-Z.']+(?: [A-Z][a-zA-Z.']+){0,3}),\s*${name}\b`);
      const mt = text.match(rx);
      if (mt) {
        const county = mt[1].match(/((?:(?:New|St\.?|Saint|Palm|Prince|Los|San|Santa|El|La) )?[A-Z][a-z]+ County)$/)?.[1];
        out.city = county ? null : mt[1].replace(/^.*\s[Ii]n\s+/, "");
        if (county) out.locationText = out.locationText ?? `${county}, ${name}`;
        out.state = stateFromName(name) ?? null;
        break;
      }
    }
  }
  if (/^(?:not disclosed|undisclosed|confidential)$/i.test(out.city ?? "")) out.city = null;
  if (!out.zip) {
    const z = text.match(new RegExp(String.raw`\b${stateAlt}\s+(\d{5})(?:-\d{4})?\b`));
    if (z) {
      out.zip = z[2];
      out.state = out.state ?? z[1];
    }
  }
  // Place hints (Long Island, Brooklyn…) or bare state names in the location text
  if (!out.state) {
    const hay = out.locationText ?? text;
    for (const [rx, st] of CORE_PLACE_HINTS) {
      if (rx.test(hay)) {
        out.state = st;
        out.locationText = out.locationText ?? hay.match(rx)![0];
        break;
      }
    }
  }
  if (!out.state && out.locationText) {
    for (const name of STATE_NAME_LIST) {
      if (new RegExp(`\\b${name}\\b`).test(out.locationText)) {
        out.state = stateFromName(name) ?? null;
        break;
      }
    }
    const code = out.locationText.match(new RegExp(`\\b${stateAlt}\\b`));
    if (!out.state && code) out.state = code[1];
  }
  // Last resort: a bare, capitalized state name anywhere ("Roofing Companies Tennessee")
  if (!out.state) {
    let best: { idx: number; st: string; name: string } | null = null;
    for (const name of STATE_NAME_LIST) {
      const mt = new RegExp(`\\b${name}\\b`).exec(text);
      if (mt && (!best || mt.index < best.idx) && !(name === "Virginia" && /West Virginia/.test(text.slice(mt.index - 5, mt.index + 8)))) {
        best = { idx: mt.index, st: stateFromName(name)!, name };
      }
    }
    if (best) {
      out.state = best.st;
      out.locationText = out.locationText ?? best.name;
    }
  }
  // Out-of-footprint region with no state ("Midwest", "Western U.S.", "Southeastern US")
  if (!out.state) {
    const region = text.replace(/[^.\n]*\b(?:back[- ]office|offshore|development cent(?:er|re))\b[^.\n]*/gi, " ").match(NON_CORE_REGION); // where a US firm outsources to isn't where it is
    if (region) out.locationText = out.locationText && !NON_CORE_REGION.test(out.locationText) ? `${out.locationText} (${region[0]})` : region[0];
    else if (!out.locationText) out.locationText = text.match(/\b(northeast(ern)?( u\.?s\.?)?|tri-?state( area)?|mid-?atlantic|new england)\b/i)?.[0] ?? null;
  }
  // Layers 2–3: ZIP prefix, broker region phrasing, then business area code — Undisclosed stays the last resort
  if (!out.state && !(out.locationText && NON_CORE_REGION.test(out.locationText))) {
    const fill = fillLocation(text, out.zip);
    if (fill) {
      out.state = fill.state;
      out.locationNote = fill.note;
      if (fill.label) out.locationText = `${fill.label}, ${fill.state}`;
    }
  }
  out.state = normalizeState(out.state);
  if (out.city && /^(the|a|an|our|this|county|state)$/i.test(out.city)) out.city = null;
  return out;
}

const PHONE_RX = /(?:\+?1[\s.\-]?)?\(?\b(\d{3})\)?[\s.\-]?(\d{3})[\s.\-](\d{4})\b(?:\s*(?:x|ext\.?)\s*(\d{1,5}))?/g;

export function extractContacts(text: string, knownFirms: KnownFirm[] = []) {
  const emails = [...new Set(text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? [])].filter((e) => !/\.(png|jpe?g|gif|svg|webp)$/i.test(e));
  const email = emails.find((e) => !/^(info|noreply|no-reply|support|admin|office|contact|hello|webmaster|privacy)@/i.test(e)) ?? emails[0] ?? null;

  let workPhone: string | null = null;
  let directPhone: string | null = null;
  const unlabeled: string[] = [];
  let mt: RegExpExecArray | null;
  PHONE_RX.lastIndex = 0;
  while ((mt = PHONE_RX.exec(text))) {
    if (/^(800|888|877|866|855|844|833)$/.test(mt[1]) && unlabeled.length + (workPhone ? 1 : 0) > 0) continue;
    const phone = `(${mt[1]}) ${mt[2]}-${mt[3]}${mt[4] ? ` x${mt[4]}` : ""}`;
    const pre = text.slice(Math.max(0, mt.index - 24), mt.index).toLowerCase();
    if (/(cell|mobile|direct|\bm\b|\bc\b|\bd\b)\s*[:.]?\s*$/.test(pre)) directPhone = directPhone ?? phone;
    else if (/(office|work|main|tel|phone|\bo\b|\bp\b|\bt\b|\bw\b)\s*[:.]?\s*$/.test(pre)) workPhone = workPhone ?? phone;
    else if (!unlabeled.includes(phone)) unlabeled.push(phone);
  }
  for (const p of unlabeled) {
    if (!workPhone) workPhone = p;
    else if (!directPhone && p !== workPhone) directPhone = p;
  }

  // Contact name
  let contactName: string | null = null;
  const NAME = String.raw`([A-Z][a-z]+(?:\s+[A-Z]\.)?\s+(?:[A-Z][a-z]*['\-]?)?[A-Z][a-zA-Z'\-]+)`;
  const labeled = text.match(new RegExp(String.raw`\b(?:contact(?: person)?|broker|advisor|listing agent|agent|presented by|represented by|intermediary|deal lead|managing director)\s*[:\-–]\s*${NAME}`, "i"));
  if (labeled) contactName = labeled[1];
  if (!contactName) {
    const lines = text.split(/\n/).map((l) => l.trim());
    const idx = lines.findIndex((l) => /^(best|regards|best regards|kind regards|thanks|thank you|sincerely|cheers|warm regards)[,!.]?$/i.test(l));
    if (idx >= 0) {
      const next = lines.slice(idx + 1).find((l) => l.length > 0);
      if (next && new RegExp(`^${NAME}(?:,.*)?$`).test(next)) contactName = next.split(",")[0].trim();
    }
  }
  if (!contactName && email) {
    // A capitalized 2–3 word line right above an email/phone line
    const lines = text.split(/\n/).map((l) => l.trim());
    const at = lines.findIndex((l) => l.includes(email));
    for (let i = at - 1; i >= Math.max(0, at - 4) && at > 0; i--) {
      if (new RegExp(`^${NAME}$`).test(lines[i])) {
        contactName = lines[i];
        break;
      }
    }
  }

  // Broker firm
  let brokerFirm: string | null = null;
  const firmLabel = text.match(/(?:^|[\n|,;•])[ \t]*(?:(?:listing|selling|business|m&a) )?(?:firm|brokerage(?: firm)?|broker firm|intermediary firm|investment bank|advisory firm)\s*[:\-–]\s*([^\n,|]{3,60})/i);
  if (firmLabel) brokerFirm = firmLabel[1].trim();
  if (!brokerFirm) {
    for (const line of text.split(/\n/)) {
      const sig = line.trim().match(/^(?:managing director|director|managing partner|partner|principal|president|senior advisor|advisor|business broker|broker|vice president|associate|ceo|founder)\s*[,|@–\-]\s*(.{3,60})$/i);
      if (sig && /^[A-Z]/.test(sig[1])) {
        brokerFirm = sig[1].trim();
        break;
      }
    }
  }
  if (!brokerFirm && email) {
    const dom = email.split("@")[1].toLowerCase();
    const hit = knownFirms.find((f) => f.domain && (dom === f.domain || dom.endsWith(`.${f.domain}`)));
    if (hit) brokerFirm = hit.name;
  }
  if (!brokerFirm) {
    const lower = text.toLowerCase();
    const hit = knownFirms
      .filter((f) => f.name.length > 4 && !/^business(?:es)? for sale\b/i.test(f.name)) // a source's name, but also what every listing says
      .sort((a, b) => b.name.length - a.name.length)
      .find((f) => lower.replaceAll(`${f.name.toLowerCase()} alternative`, "").includes(f.name.toLowerCase().replace(/\s*\(.*\)$/, ""))); // "Empire Flippers Alternative" is a footer link
    if (hit) brokerFirm = hit.name.replace(/\s*\(.*\)$/, "");
  }
  return { email, workPhone, directPhone, contactName, brokerFirm };
}

const BOILERPLATE = /(read more|»|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2}, \d{4}|turn customer complaints|blog|newsletter|confidential|non-disclosure|\bnda\b|click here|unsubscribe|copyright|all rights reserved|privacy policy|view (one page|listing|details)|more info|learn more|request cim|sign up|register|cookie|@|\(\d{3}\))/i;

export function summarize(text: string, title?: string | null): string | null {
  // Drop email headers / greetings and everything after the sign-off
  const lines = text.split(/\n/);
  const signoff = lines.findIndex((l) => /^\s*(best|regards|best regards|kind regards|thanks|thank you|sincerely|cheers|warm regards)[,!.]?\s*$/i.test(l));
  const kept = (signoff >= 0 ? lines.slice(0, signoff) : lines).filter(
    (l) => !/^\s*(subject|from|to|cc|bcc|date|sent|re|fwd?)\s*:/i.test(l) && !/^\s*(hi|hello|dear|good (morning|afternoon))\b[^.]{0,40}[,!]?\s*$/i.test(l),
  );
  const body = deglue(kept.join("\n")).replace(/\s+/g, " ").trim();
  if (!body) return null;
  const sentences = body
    .split(/(?<=[.!?])\s+(?=[A-Z])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 50 && s.length <= 320 && !BOILERPLATE.test(s) && !/\b(revenue|sales|cash flow|price|ebitda|sde|profit|income)\*?\s*:?\s*\$/i.test(s) && !/^(sharing|please find|attached|see below)/i.test(s));
  const lead = sentences.filter((s) => !title || s.toLowerCase() !== title.toLowerCase()).slice(0, 2);

  const lower = body.toLowerCase();
  const angles: string[] = [];
  if (/recurring|contracted|contracts?\b|repeat (customers|clients)|subscription|maintenance agreements?|service agreements?|mltc|medicaid|medicare|managed care|route/.test(lower)) angles.push("recurring / contracted revenue base");
  const conc = lower.match(/(\d{2})%\s+of\s+(?:total\s+)?(?:revenue|sales)\s+(?:from|comes from|derived from)/);
  if (conc && parseInt(conc[1]) >= 20) angles.push(`customer concentration flag (${conc[1]}% from one source)`);
  else if (/no (single )?customer (accounts|represents)|diversified (customer|client)|low customer concentration/.test(lower)) angles.push("low customer concentration");
  if (/retir|succession|ready to (exit|step back)|transition|next chapter|exit plan/.test(lower)) angles.push("owner succession / retirement transition");
  if (/management team|general manager|gm in place|operations manager|key employees|semi-absentee|absentee|owner-independent|not dependent on the owner/.test(lower)) angles.push("management in place beyond owner");

  const parts = [...lead];
  if (angles.length) parts.push(`LCP angle: ${angles.join("; ")}.`);
  const out = parts.join(" ").trim();
  return out || null;
}

export function extractTitle(text: string): string | null {
  const subj = text.match(/^\s*(?:subject|re|fwd?|title|headline)\s*:\s*(.+)$/im);
  const raw = subj?.[1] ?? text.split(/\n/).map((l) => l.trim()).find((l) => l.length >= 6 && l.length <= 140 && !/^(from|to|cc|date|sent)\s*:/i.test(l));
  if (!raw) return null;
  return raw.replace(/^(?:(?:fw|fwd|re)\s*:\s*)+/i, "").replace(/^(new listing|new opportunity|teaser|deal alert)\s*[:\-–]\s*/i, "").trim().slice(0, 140) || null;
}

/** Above this a Main Street / lower-middle-market figure is a misread phone number or ZIP+4, not dollars. */
export const MAX_PLAUSIBLE_FINANCIAL = 2_000_000_000;
type Fin = { revenue?: number | null; ebitda?: number | null; cashFlow?: number | null; askingPrice?: number | null };
const capOne = (v: number | null | undefined) => (v != null && Math.abs(v) > MAX_PLAUSIBLE_FINANCIAL ? null : v);
/** Nulls any corrupted (> $2B) revenue / EBITDA / cash flow / asking price. */
export function capFinancials<T extends Fin>(f: T): T {
  return { ...f, revenue: capOne(f.revenue), ebitda: capOne(f.ebitda), cashFlow: capOne(f.cashFlow), askingPrice: capOne(f.askingPrice) };
}

/**
 * Page figures first, the card's where the page has none. Two page readings give way to a figure on the card: a price
 * with no label, and a number that only repeats the headline ("$2M+ Revenue", when the card says $2,069,430).
 */
export function mergeFigures(card: Fin, page: Fin & { priceUnlabeled?: boolean }, title: string | null) {
  const head = extractFinancials(title ?? "");
  const pick = (k: FinField) => {
    const weak = (k === "askingPrice" && page.priceUnlabeled) || (page[k] != null && page[k] === head[k]);
    return (weak ? card[k] ?? page[k] : page[k] ?? card[k]) ?? null;
  };
  return { revenue: pick("revenue"), ebitda: pick("ebitda"), cashFlow: pick("cashFlow"), askingPrice: pick("askingPrice") };
}

export function parseListingText(text: string, opts: { knownFirms?: KnownFirm[]; title?: string | null } = {}): ParsedListing {
  const clean = text.replace(/\r/g, "").replace(/\u00a0/g, " ");
  const { priceUnlabeled, ...read } = extractFinancials(clean);
  const { fin, flags } = checkFinancials(capFinancials(read), deglue(clean));
  const loc = extractLocation(deglue(clean));
  const contacts = extractContacts(clean, opts.knownFirms);
  const title = opts.title ?? extractTitle(clean);
  const { sector, subVertical, weight: sectorWeight } = classifySector(clean, title);
  const url = clean.match(/https?:\/\/[^\s<>")\]]+/)?.[0]?.replace(/[.,;]+$/, "") ?? null;
  return {
    title,
    summary: summarize(clean, title),
    sector,
    subVertical,
    sectorWeight,
    ...fin,
    ...(flags.length ? { finFlags: flags } : {}),
    ...(priceUnlabeled && fin.askingPrice != null ? { priceUnlabeled } : {}),
    ...loc,
    // the hint travels with the stored location text, e.g. "Long Island, NY (inferred)"
    locationText: loc.locationNote ? tagLocation(loc.locationText ?? loc.state ?? "", loc.locationNote) : loc.locationText,
    ...contacts,
    listingUrl: url,
  };
}
