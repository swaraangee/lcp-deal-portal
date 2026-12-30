/** Is this the same business advertised on another site? Pure. */
export interface ListingFacts {
  title?: string | null;
  rawText?: string | null;
  state?: string | null;
  revenue?: number | null;
  cashFlow?: number | null;
  askingPrice?: number | null;
}

const normTitle = (t?: string | null) =>
  (t ?? "")
    .replace(/&amp;/gi, "&")
    .replace(/\s*[|–-]\s*(?:listing\s*#?\s*\w+|biztrader)\s*$/i, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
const GENERIC = /^(?:untitled|business for sale|established business|annual revenue|unlock)/;

const COMMON = new Set("business sale asking price revenue cash flow location details company services opportunity listing established contact seller more with this that from your their have will into over than description".split(" "));
const words = (d: ListingFacts) =>
  new Set((`${d.title ?? ""} ${(d.rawText ?? "").split("\n---\n").slice(0, 2).join(" ").slice(0, 2_500)}`.toLowerCase().replace(/&amp;/g, "").match(/[a-z]{4,}/g) ?? []).filter((w) => !COMMON.has(w)));

/** Shared vocabulary needed before two write-ups count as one, measured on the saved deals (real copies ≥ 0.5, others < 0.46). */
const MIN_SHARED_WORDS = 12;
const MIN_OVERLAP = 0.5;

const differ = (a?: number | null, b?: number | null) => a != null && b != null && Math.abs(a - b) > Math.max(Math.abs(a), Math.abs(b)) * 0.05;

/** Same asking price, nothing that contradicts it, and the same title, the same figures or the same write-up. */
export function sameListing(a: ListingFacts, b: ListingFacts): boolean {
  if (!a.askingPrice || a.askingPrice !== b.askingPrice) return false;
  // price and state alone match unrelated deals; different states or figures mean different businesses
  if ((a.state && b.state && a.state !== b.state) || differ(a.revenue, b.revenue) || differ(a.cashFlow, b.cashFlow)) return false;
  const title = normTitle(a.title);
  if (title.length > 14 && title.split(" ").length >= 3 && !GENERIC.test(title) && title === normTitle(b.title)) return true;
  if (a.revenue && a.cashFlow && a.revenue === b.revenue && a.cashFlow === b.cashFlow) return true;
  const x = words(a);
  const y = words(b);
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared >= MIN_SHARED_WORDS && shared / Math.min(x.size, y.size) >= MIN_OVERLAP;
}
