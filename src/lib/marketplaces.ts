/** Deal-marketplace / broker alert feeds recognised in the acquisitions inbox. Pure — client and server safe. */
export interface MarketplaceFeed {
  name: string;
  /** sender domains (registrable or suffix) */
  domains: string[];
  /** fallback: sender name / subject text */
  text?: RegExp;
}

export const MARKETPLACE_FEEDS: MarketplaceFeed[] = [
  { name: "Axial", domains: ["axial.net"] },
  { name: "Kumo", domains: ["withkumo.com"] },
  { name: "Dealonomy", domains: ["dealonomy.com"] },
  { name: "Reggij", domains: ["reggij.com"] },
  { name: "BizBuySell", domains: ["bizbuysell.com"] },
  { name: "BizQuest", domains: ["bizquest.com"] },
  { name: "BusinessBroker.net", domains: ["businessbroker.net"] },
  { name: "DealStream", domains: ["dealstream.com"] },
  { name: "Searchfunder", domains: ["searchfunder.com"] },
  { name: "Baton", domains: ["baton.market", "batonmarket.com", "baton.co"], text: /\bbaton\b/i },
  { name: "Generational Equity", domains: ["genequityllc.com", "generationalequity.com", "genequity.com"], text: /generational (equity|group)/i },
  { name: "Benchmark International", domains: ["benchmarkcorp.com", "benchmarkcorporate.com"], text: /benchmark international/i },
  { name: "Synergy", domains: ["synergybb.com"], text: /synergy business brokers/i },
  { name: "NYBB", domains: ["nybb.com", "newyorkbusinessbrokers.com"], text: /\bnybb\b|new york business brokers/i },
  { name: "Murphy Business", domains: ["murphybusiness.com"] },
  { name: "Sunbelt", domains: ["sunbeltnetwork.com", "sunbeltmidwest.com"], text: /sunbelt business/i },
  { name: "Transworld", domains: ["tworld.com", "transworldbusiness.com"], text: /transworld business/i },
  { name: "Beacon", domains: ["beaconbba.com", "beaconmergers.com"], text: /beacon (business|mergers|bba)/i },
];

/** Financial-keyword catch-all: any sender mailing these terms together reads as a deal alert. */
export const FINANCIAL_KEYWORDS = /\bEBITDA\b|\bcash ?flow\b|\bSDE\b|\basking price\b|\bCIM\b|\bteaser\b/gi;
export const hasFinancialAlertTerms = (text: string) => new Set((text.match(FINANCIAL_KEYWORDS) ?? []).map((x) => x.toLowerCase())).size >= 2;

export function detectMarketplace(e: { senderEmail?: string | null; senderName?: string | null; subject?: string | null }): MarketplaceFeed | null {
  const dom = e.senderEmail?.split("@")[1]?.toLowerCase() ?? "";
  const hit = MARKETPLACE_FEEDS.find((m) => m.domains.some((d) => dom === d || dom.endsWith(`.${d}`)));
  if (hit) return hit;
  const label = `${e.senderName ?? ""} ${e.subject ?? ""}`;
  return MARKETPLACE_FEEDS.find((m) => m.text?.test(label)) ?? null;
}

/** Deal parameters used to cross-match against scraped listings. */
export const within5pct = (a?: number | null, b?: number | null) => a != null && b != null && a > 0 && Math.abs(a - b) / Math.max(a, b) <= 0.05;

/** Quick manual-search links for a deal (drawer). */
export function searchLinks(q: { title?: string | null; sector?: string | null; state?: string | null }) {
  const term = [q.sector && q.sector !== "Other" ? q.sector : q.title, q.state].filter(Boolean).join(" ");
  const enc = encodeURIComponent(term || q.title || "");
  return [
    { label: "BizBuySell", href: `https://www.bizbuysell.com/businesses-for-sale/?q=${enc}` },
    { label: "DealStream", href: `https://dealstream.com/search?q=${enc}` },
    { label: "Google", href: `https://www.google.com/search?q=${encodeURIComponent(`${term} business for sale`)}` },
  ];
}
