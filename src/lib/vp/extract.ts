/** Real-estate facts from free text (listing cards, broker emails). Client-safe, pure. */
import { capToPct, inferRegion } from "./scoring";

export interface CreFacts {
  property: string | null;
  asset: string;
  region: string;
  unitsOrSf: number | null;
  askPrice: number | null;
  noi: number | null;
  capAtAsk: number | null;
  yearBuilt: number | null;
  freeMarketPct: number | null;
}

const SUFFIX = "(?:St|Street|Ave|Avenue|Blvd|Boulevard|Rd|Road|Pl|Place|Pkwy|Parkway|Dr|Drive|Ln|Lane|Ct|Court|Ter|Terrace|Way|Hwy|Highway|Tpke|Turnpike|Sq|Square|Concourse|Plaza|Broadway)";
/** "557-561 W 174th St", "24 Sheridan Ave", "2300 Sedgwick Avenue", "1209 Broadway" */
export const ADDRESS_RX = new RegExp(`\\b\\d{1,6}(?:[-–]\\d{1,6})?[A-Za-z]?\\s+(?:(?:[NSEW]\\.?|North|South|East|West)\\s+)?(?:(?:\\d{1,3}(?:st|nd|rd|th)|[A-Z][A-Za-z.'-]*)\\s+){0,3}${SUFFIX}\\b\\.?(?:,\\s*[A-Z][A-Za-z .'-]{2,30})?(?:,?\\s*(?:NY|NJ|CT))?(?:\\s+\\d{5})?`);

export function moneyIn(s: string): number | null {
  const m = s.match(/\$\s?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*(million|mm|m|k|thousand)?\b/i);
  if (!m) return null;
  let n = Number(m[1].replace(/,/g, ""));
  const u = (m[2] ?? "").toLowerCase();
  if (u.startsWith("m")) n *= 1e6;
  else if (u.startsWith("k") || u === "thousand") n *= 1e3;
  // a bare "$24.50" is a rent or $/SF figure, not a property price
  return Number.isFinite(n) && n >= 10_000 ? n : null;
}

function labelled(text: string, label: RegExp): number | null {
  const m = text.match(new RegExp(`${label.source}[^$\\n]{0,25}(\\$\\s?[\\d,.]+\\s*(?:million|mm|m|k)?)`, "i"));
  return m ? moneyIn(m[1]) : null;
}

export function assetFrom(text: string): string {
  if (/\bmixed[- ]use\b|\bretail\s*(?:\+|&|and|w\/)\s*(?:resi|apartments|units)/i.test(text)) return "Mixed-Use";
  if (/\b(multi[- ]?family|apartment|walk[- ]?up|elevator building|\d+\s*(?:residential\s+)?units?\b|rent[- ]stabilized|free[- ]market)/i.test(text)) return "Multifamily";
  if (/\b(industrial|warehouse|distribution|flex space|manufacturing|cold storage|logistics)\b/i.test(text)) return "Industrial";
  if (/\b(retail|storefront|shopping center|strip center|net lease|nnn|pharmacy|grocery|gas station)\b/i.test(text)) return "Retail";
  return "Other";
}

export function extractCreFacts(text: string, title?: string | null): CreFacts {
  const t = `${title ?? ""}\n${text}`.replace(/ /g, " ");
  const property = (title?.match(ADDRESS_RX)?.[0] ?? t.match(ADDRESS_RX)?.[0] ?? null)?.trim().replace(/[,.]$/, "") ?? null;
  const asset = assetFrom(t);
  const units = t.match(/\b(\d{1,4})\s*[- ]?(?:residential\s+|apartment\s+|res\.?\s+)?(?:units?|apts?|apartments|families|family)\b/i);
  const sf = t.match(/\b(\d{1,3}(?:,\d{3})+|\d{3,7})\s*(?:\+\/-\s*)?(?:gross\s+)?(?:sf|sq\.?\s?ft\.?|square feet|gsf|rsf)\b/i);
  const unitsOrSf = asset === "Industrial" || asset === "Retail" ? (sf ? Number(sf[1].replace(/,/g, "")) : null) : units ? Number(units[1]) : sf ? Number(sf[1].replace(/,/g, "")) : null;
  const askPrice = labelled(t, /\b(?:asking(?: price)?|ask|offered at|list(?:ing)? price|price)\b/) ?? moneyIn(t.match(/\$\s?\d[\d,.]*\s*(?:million|mm|m)\b/i)?.[0] ?? t.match(/\$\s?\d{1,3}(?:,\d{3}){2,}/)?.[0] ?? "");
  const noi = labelled(t, /\b(?:noi|net operating income)\b/);
  const capM = t.match(/(\d{1,2}(?:\.\d{1,2})?)\s*%\s*(?:cap(?: rate)?|going[- ]in cap)/i) ?? t.match(/cap(?:\s*rate)?[:\s]+(\d{1,2}(?:\.\d{1,2})?)\s*%/i);
  const yb = t.match(/\b(?:built|year built|constructed|circa)\s*(?:in|:)?\s*((?:18|19|20)\d{2})\b/i);
  const fm = t.match(/(\d{1,3})\s*%\s*free[- ]market/i);
  return {
    property,
    asset,
    region: inferRegion(t),
    unitsOrSf: unitsOrSf && unitsOrSf > 0 ? unitsOrSf : null,
    askPrice,
    noi,
    capAtAsk: capM ? capToPct(Number(capM[1])) : null,
    yearBuilt: yb ? Number(yb[1]) : null,
    freeMarketPct: fm ? Number(fm[1]) : null,
  };
}

/** Normalized address key for de-duplication ("557-561 West 174th Street" ≈ "557–561 W 174th St"). */
export function addressKey(s: string | null | undefined): string | null {
  if (!s) return null;
  const k = s
    .toLowerCase()
    .split(",")[0]
    .replace(/[–—]/g, "-")
    .replace(/\b(street)\b/g, "st").replace(/\b(avenue)\b/g, "ave").replace(/\b(road)\b/g, "rd").replace(/\b(place)\b/g, "pl").replace(/\b(boulevard)\b/g, "blvd")
    .replace(/\b(west)\b/g, "w").replace(/\b(east)\b/g, "e").replace(/\b(north)\b/g, "n").replace(/\b(south)\b/g, "s")
    .replace(/[^a-z0-9-]+/g, " ")
    .trim();
  return /^\d/.test(k) && k.length > 4 ? k : null;
}
