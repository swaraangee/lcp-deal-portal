/**
 * Source catalog: parses deal_sourcing_tracker.csv, merges "LCP_ Tools & Resources Sean.pdf"
 * credentials/URLs, and re-tiers every source against the 2026 criteria ($1M–$15M EBITDA,
 * NY/NJ/CT/PA/MA, 4 core sectors).
 */

export const FIT_TIERS = [
  "Core / Direct Fit",
  "Core / Regional",
  "Core / Relationship",
  "Sector Specialist",
  "Secondary",
  "Evaluate",
  "Directory Only",
  "Out of Mandate",
] as const;
export type FitTier = (typeof FIT_TIERS)[number];
export type FeedTier = "Daily Core Feed" | "Weekly Broad Sweep" | "Directory Only" | "Out of Mandate";

export interface SourceSeed {
  name: string;
  category: string;
  url: string | null;
  loginEmail: string | null;
  password: string | null;
  credentialNote: string | null;
  regionFocus: string | null;
  originalFit: string | null;
  notes: string | null;
  fitTier: FitTier;
  feedTier: FeedTier;
  fitRationale: string;
  isGated: boolean;
  existingContact: string | null;
  inPdf: boolean;
  inCsv: boolean;
  scraperKey: string | null;
}

/** RFC-4180-ish CSV parser (quoted fields, escaped quotes, newlines in quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

type Rule = { fit: FitTier; feed: FeedTier; why: string; scraper?: string; gated?: boolean; url?: string; contact?: string; note?: string };

const OUT = (why: string): Rule => ({ fit: "Out of Mandate", feed: "Out of Mandate", why });
const DIR = (why: string): Rule => ({ fit: "Directory Only", feed: "Directory Only", why });

/** Explicit 2026 re-classification for every row in the tracker (keyed by CSV "Platform / Source"). */
const RULES: Record<string, Rule> = {
  "Axial Network": { fit: "Core / Direct Fit", feed: "Daily Core Feed", gated: true, why: "Largest LMM sell-side intermediary network; deal flow concentrated in the $1M–$15M EBITDA band across the 5-state footprint." },
  DealStream: { fit: "Secondary", feed: "Weekly Broad Sweep", gated: true, why: "Institutional listings similar to Axial but lower signal-to-noise; weekly sweep.", note: "Blocks automated access (HTTP 403 to scripts and headless browsers) — not auto-scraped. Set up saved-search email alerts filtered to NY/NJ/CT/PA/MA and $1M+ cash flow, then paste alerts into Quick Import." },
  PrivSource: { fit: "Evaluate", feed: "Weekly Broad Sweep", gated: true, why: "Flat-fee LMM network — trial against the $1M–$15M filter before committing." },
  "interexo.com": { fit: "Evaluate", feed: "Weekly Broad Sweep", gated: true, why: "Focus unclear; confirm deal size and geography relevance before relying on it." },
  "WithKumo (saved search)": { fit: "Core / Direct Fit", feed: "Daily Core Feed", gated: true, why: "Upgraded: Kumo's larger-target skew now sits inside the 2026 $15M EBITDA ceiling — update the saved search from $500K–$3M to $1M–$15M." },
  Raincatcher: { fit: "Secondary", feed: "Weekly Broad Sweep", gated: true, why: "National listing marketplace; mixed deal sizes, mostly below $1M EBITDA." },
  "Paragon Ventures": { fit: "Secondary", feed: "Weekly Broad Sweep", gated: true, why: "Gated broker listings; screen for 5-state core-sector deals." },
  BizBuySell: { fit: "Secondary", feed: "Weekly Broad Sweep", why: "Downgraded from Core: main-street skew (most listings < $1M EBITDA) below the 2026 $1M floor; weekly filtered sweep only.", note: "Blocks automated access (HTTP 403 to scripts and headless browsers) — not auto-scraped. Set up saved-search email alerts filtered to NY/NJ/CT/PA/MA and $1M+ cash flow, then paste alerts into Quick Import." },
  BizQuest: { fit: "Secondary", feed: "Weekly Broad Sweep", why: "BizBuySell sibling; syndicates Stony Hill listings. Main-street skew.", note: "Blocks automated access (HTTP 403 to scripts and headless browsers) — not auto-scraped. Set up saved-search email alerts filtered to NY/NJ/CT/PA/MA and $1M+ cash flow, then paste alerts into Quick Import." },
  "Acquire.com": OUT("Online / SaaS marketplace — outside LCP's essential-service sectors."),
  "Empire Flippers": OUT("Online business marketplace — outside LCP's brick-and-mortar services mandate."),
  Flippa: OUT("Websites, apps and e-commerce — outside 2026 sectors."),
  LittleExits: OUT("Small online businesses — below size floor and outside sectors."),
  Microns: OUT("Micro-SaaS — below $1M EBITDA floor and outside sectors."),
  PEMarketPlace: { fit: "Evaluate", feed: "Weekly Broad Sweep", why: "PE-focused listings; evaluate deal size and Northeast coverage." },
  "Biznexus Marketplace": { fit: "Secondary", feed: "Weekly Broad Sweep", why: "National listings; filter to 5 states and core sectors." },
  "Website Closers": OUT("Online / e-commerce brokerage — outside sectors."),
  "Quiet Light Brokerage": OUT("Online business brokerage — outside sectors."),
  "The NYBB Group": { fit: "Core / Direct Fit", feed: "Daily Core Feed", scraper: "nybb", why: "Full-service M&A firm in NY/NJ/CT up to $100M revenue; frequent HVAC and healthcare listings." },
  AMAA: { fit: "Secondary", feed: "Weekly Broad Sweep", why: "AM&AA Deal Corner — LMM advisor-posted deals; weekly scan.", url: "https://amaaonline.com/deal-corner/" },
  "Synergy Business Brokers": { fit: "Core / Direct Fit", feed: "Daily Core Feed", scraper: "synergy-states", why: "Covers all five core states with $700K–$250M revenue businesses." },
  "Lisiten Associates": { fit: "Core / Regional", feed: "Daily Core Feed", scraper: "lisiten", url: "https://lisitenassociates.com/exclusive-listings/", why: "NY/NJ/CT/PA brokerage; mostly main-street sizes — relationship-led." },
  "Inbar Group": { fit: "Core / Direct Fit", feed: "Daily Core Feed", scraper: "inbar", why: "Northeast broker with large home-care (LHCSA) and distribution listings — direct sector overlap." },
  "Everingham & Kerr": { fit: "Core / Regional", feed: "Weekly Broad Sweep", why: "New Jersey regional broker; screen for $1M+ EBITDA." },
  "The Route Store": { fit: "Sector Specialist", feed: "Daily Core Feed", scraper: "route-store", why: "Route-based distribution / FedEx routes — Transportation & Logistics vertical. Most routes are sub-$1M; watch for multi-route packages." },
  "HomeCare BuySell": { fit: "Sector Specialist", feed: "Daily Core Feed", scraper: "homecare-buysell", why: "Home-care agency specialist — Healthcare › Home Care." },
  "RAPT Business Brokers": { fit: "Core / Relationship", feed: "Daily Core Feed", scraper: "rapt", contact: "Angelo Ferrara", why: "Existing LCP relationship (Angelo Ferrara); NY/NJ/PA listings." },
  "BusinessBroker.net": { fit: "Secondary", feed: "Weekly Broad Sweep", scraper: "bbn-states", url: "https://www.businessbroker.net/state/new-york-businesses-for-sale.aspx", why: "Broker directory that also publishes state listing pages — scraped for NY/NJ/CT/PA/MA." },
  "Number 1 Business Brokers": { fit: "Core / Relationship", feed: "Weekly Broad Sweep", contact: "William McGrath", why: "Existing LCP relationship (William McGrath); NY/NJ/CT/PA offices. Listings page unverified." },
  "Transworld Business Advisors": { fit: "Secondary", feed: "Weekly Broad Sweep", url: "https://www.tworld.com/", why: "National franchise ($250K–$15M deals); most below $1M EBITDA — filter NYC-metro offices." },
  "Sunbelt Network": { fit: "Secondary", feed: "Weekly Broad Sweep", scraper: "sunbelt-boston", url: "https://www.sunbeltnetwork.com/business-search/", why: "Manhattan + Long Island offices; $250K–$10M deals skew main-street." },
  "Murphy Business": { fit: "Secondary", feed: "Weekly Broad Sweep", scraper: "murphy", why: "Tri-state franchise office; main-street skew." },
  "Generational Equity / Generational Group": { fit: "Core / Relationship", feed: "Weekly Broad Sweep", contact: "Ahmad Behjati", why: "Existing LCP relationship (Ahmad Behjati); mid-market sell-side squarely in $1M–$15M EBITDA." },
  "Benchmark International": { fit: "Core / Direct Fit", feed: "Daily Core Feed", scraper: "benchmark-ebitda", why: "Pre-filtered EBITDA listing page. 2026 floor is $1M — the old $500K–$2M view only overlaps the low end; add the $2M+ views." },
  "Benchmark International (opportunities, Northeast filter)": { fit: "Core / Direct Fit", feed: "Daily Core Feed", scraper: "benchmark-ne", why: "Northeast-filtered view of Benchmark opportunities — geography pre-aligned." },
  "Woodbridge International": { fit: "Core / Direct Fit", feed: "Weekly Broad Sweep", why: "Upgraded: $10M–$150M revenue sellers map onto the 2026 $1M–$15M EBITDA range." },
  "Woodbridge International (current engagements)": { fit: "Core / Direct Fit", feed: "Daily Core Feed", scraper: "woodbridge", why: "Upgraded: active mid-market engagements now within the $15M EBITDA ceiling." },
  "Brentwood Growth": { fit: "Sector Specialist", feed: "Daily Core Feed", scraper: "brentwood", why: "Home-services M&A advisor (roofing, HVAC, cleaning) with Adj. EBITDA disclosed on teasers." },
  "FCBB (First Choice Business Brokers)": { fit: "Secondary", feed: "Weekly Broad Sweep", scraper: "fcbb", why: "National franchise; main-street skew." },
  "TRAVCO Incorporated": { fit: "Secondary", feed: "Weekly Broad Sweep", why: "National M&A advisor; screen for Northeast deals." },
  "Neumann & Associates": { fit: "Core / Direct Fit", feed: "Weekly Broad Sweep", why: "Upgraded: Mid-Atlantic/Northeast LMM advisor sized to the $1M–$15M EBITDA band." },
  "Calder Capital": { fit: "Secondary", feed: "Weekly Broad Sweep", scraper: "calder", why: "Midwest-centric LMM advisor; occasional Northeast deals." },
  "TouchStone Advisors (Current Deals email feed)": { fit: "Secondary", feed: "Weekly Broad Sweep", why: "Constant Contact deal feed; confirm link is still live." },
  "ExecBB (Executive Business Brokers)": { fit: "Secondary", feed: "Weekly Broad Sweep", gated: true, scraper: "execbb", why: "Requires buyer registration; main-street sizes." },
  "ProNova Partners": { fit: "Secondary", feed: "Weekly Broad Sweep", why: "National M&A advisor." },
  "Gordon's Company": { fit: "Secondary", feed: "Weekly Broad Sweep", why: "National advisor; screen for Northeast core-sector deals." },
  Searchfunder: { fit: "Core / Relationship", feed: "Weekly Broad Sweep", why: "Search-fund / independent-sponsor community — off-market deal flow and co-invest relationships." },
  "Business Exits": { fit: "Secondary", feed: "Weekly Broad Sweep", scraper: "business-exits", why: "National $1M–$20M EBITDA listings; few in the 5-state footprint." },
  "Business For Sale (BFS)": { fit: "Secondary", feed: "Weekly Broad Sweep", scraper: "bfs-states", url: "https://us.businessesforsale.com/us/search/businesses-for-sale-in-new-york", why: "International marketplace — scraped via its NY/NJ/CT/PA/MA state pages." },
  "National Association of Practice Brokers (Dental)": OUT("Dental practices are not among the 2026 Healthcare sub-verticals."),
  "Axial NY Business Brokers Directory": DIR("64 NY LMM brokers — prioritize relationship building, not a feed."),
  "Carl Marks Advisors": { fit: "Secondary", feed: "Directory Only", why: "Upgraded from Low fit: the 2026 $15M EBITDA ceiling now overlaps their NY family-business mandates. No public listings — relationship call." },
  "Capstone Partners NY": { fit: "Secondary", feed: "Directory Only", why: "Upgraded from Low fit: lower end of their sell-side processes now within the $15M ceiling. No public listings." },
  "VR Business Brokers (NYC Metro)": { fit: "Secondary", feed: "Weekly Broad Sweep", scraper: "vr", url: "https://www.vrbusinessbrokers.com/businesses-for-sale/", why: "NYC-metro franchise offices; deals typically below $1M EBITDA." },
  "Centergrowth (NY/NJ Broker Matching)": DIR("Broker-matching service for NY/NJ — surfaces regional brokers, not listings."),
  "CarWashKing.com": OUT("Car washes are not in the 2026 sector list."),
  GlobalBX: { fit: "Secondary", feed: "Weekly Broad Sweep", why: "Large general marketplace with staffing category; noisy.", note: "Blocks automated access (HTTP 403 to scripts and headless browsers) — not auto-scraped. Set up saved-search email alerts filtered to NY/NJ/CT/PA/MA and $1M+ cash flow, then paste alerts into Quick Import." },
  BizTrader: { fit: "Secondary", feed: "Weekly Broad Sweep", scraper: "biztrader", why: "General marketplace with staffing / services filters." },
  "StaffingBrokerage.com": { fit: "Sector Specialist", feed: "Daily Core Feed", scraper: "staffing-brokerage", why: "Staffing & recruitment M&A specialist — Professional Services › Staffing." },
  "Buy & Sell Logistics": { fit: "Sector Specialist", feed: "Daily Core Feed", scraper: "bsl", why: "Trucking / freight / logistics specialist — Transportation & Logistics › Trucking." },
  "Condor Healthcare Consultants M&A Marketplace": { fit: "Core / Direct Fit", feed: "Daily Core Feed", scraper: "condor", why: "NY / Long Island LHCSA, home health, nursing home and assisted living deals — sector and geography both on-mandate." },
  "Home Care Business Broker": { fit: "Sector Specialist", feed: "Daily Core Feed", scraper: "homecare-business-broker", why: "Home care / home health / senior care specialist — Healthcare › Home Care." },
  "East Coast Business Brokers (ECBB)": { fit: "Core / Regional", feed: "Daily Core Feed", scraper: "ecbb", url: "https://www.eastcoastbusinessbrokers.com/", why: "NY/NJ/CT/Long Island boutique; main-street skew — build relationships." },
  "IBBA - Find a Business Broker (Directory)": DIR("Certified-intermediary directory; get on their deal distribution."),
  "IBBA - New York Brokers": DIR("NY certified brokers (incl. Angelo Ferrara, Inbar, Transworld, LINK)."),
  "IBBA - New Jersey Brokers": DIR("NJ boutiques absent from big marketplaces (HartmannRhodes, Evergreen, Procision)."),
  "M&A Source - Find an Advisor": DIR("Filter by state and industry (e.g. logistics) to target sector advisors."),
  "LINK Business - New York Listings": { fit: "Core / Regional", feed: "Daily Core Feed", scraper: "link-ny", why: "Live NY / Long Island listings with price, profit and revenue; LINK Enterprise covers LMM." },
  "HartmannRhodes (M&A Advisors)": { fit: "Core / Direct Fit", feed: "Directory Only", why: "Morristown NJ; $1M–$25M EV across NJ/NY/CT/PA — direct broker-relationship call (no public listings)." },
  "Stony Hill Advisors": { fit: "Core / Direct Fit", feed: "Daily Core Feed", scraper: "stony-hill", why: "NJ/PA/CT/NY LMM advisor with trucking, staffing and ambulance deals — strong sector overlap." },
  "Alliance of Mergers and Acquisitions Advisors": DIR("AM&AA association home — advisor directory and events."),
  "Searcher Insights - CT Brokers & Bankers Database": DIR("Fills Connecticut coverage gap — CT and multi-state intermediaries."),
};

/** Fallback when a new CSV row isn't in RULES. */
function inferRule(row: { category: string; originalFit: string; region: string; name: string }): Rule {
  const fit = `${row.originalFit} ${row.category}`.toLowerCase();
  const region = row.region.toLowerCase();
  if (/low fit|online|saas|e-commerce/.test(fit + region)) return OUT("Online / out-of-sector or below-size platform.");
  if (/directory/.test(fit)) return DIR("Directory or association listing — relationship tool.");
  if (/strong sector|sector fit/.test(fit)) return { fit: "Sector Specialist", feed: "Daily Core Feed", why: "Niche broker in an LCP core sector." };
  if (/\b(ny|nj|ct|pa|ma|northeast)\b/.test(region) || /regional/.test(fit)) return { fit: "Core / Regional", feed: "Weekly Broad Sweep", why: "Covers the 5-state footprint." };
  if (/core/.test(fit)) return { fit: "Core / Direct Fit", feed: "Daily Core Feed", why: "Core platform per tracker." };
  if (/evaluate|unclear/.test(fit)) return { fit: "Evaluate", feed: "Weekly Broad Sweep", why: "Unverified — evaluate against 2026 criteria." };
  return { fit: "Secondary", feed: "Weekly Broad Sweep", why: "General / national source." };
}

/** Sources and credentials listed in "LCP_ Tools & Resources Sean.pdf". */
const PDF_NAMES = new Set([
  "BizBuySell", "interexo.com", "WithKumo (saved search)", "Lisiten Associates", "Axial Network", "DealStream", "Everingham & Kerr", "Synergy Business Brokers",
  "Generational Equity / Generational Group", "Benchmark International", "Benchmark International (opportunities, Northeast filter)", "Woodbridge International",
  "Woodbridge International (current engagements)", "The NYBB Group", "BizQuest", "Transworld Business Advisors", "Searchfunder", "Inbar Group", "Business Exits",
  "Business For Sale (BFS)", "Brentwood Growth", "Paragon Ventures", "FCBB (First Choice Business Brokers)", "RAPT Business Brokers", "Sunbelt Network", "Murphy Business",
  "TRAVCO Incorporated", "Neumann & Associates", "Calder Capital", "TouchStone Advisors (Current Deals email feed)", "BusinessBroker.net", "The Route Store",
  "HomeCare BuySell", "ExecBB (Executive Business Brokers)", "Raincatcher", "National Association of Practice Brokers (Dental)", "ProNova Partners", "Acquire.com",
  "Biznexus Marketplace", "Empire Flippers", "Flippa", "LittleExits", "Microns", "PEMarketPlace", "PrivSource", "Quiet Light Brokerage", "Website Closers", "Gordon's Company",
]);

/** PDF-only entries not present in the CSV. */
const PDF_ONLY: SourceSeed[] = [
  {
    name: "Vested Business Brokers (vestedbb.com)",
    category: "Broker / Listings",
    url: "https://vestedbb.com/",
    loginEmail: "msioni@sionipartners.com",
    password: "mammamia",
    credentialNote: "From PDF item 36 — not in the CSV tracker.",
    regionFocus: "Business listings (Long Island / NY metro)",
    originalFit: null,
    notes: "Login found only in LCP_ Tools & Resources Sean.pdf.",
    fitTier: "Evaluate",
    feedTier: "Weekly Broad Sweep",
    fitRationale: "PDF-only gated source; public listing tiles are scraped, full details need login.",
    isGated: true,
    existingContact: null,
    inPdf: true,
    inCsv: false,
    scraperKey: "vested",
  },
];

/** Added Dec 2026 to widen coverage — not in the original tracker. Each was verified to publish public listings. */
const ADDED: SourceSeed[] = [
  ["Hedgestone Business Advisors", "Regional Broker (NY)", "https://www.hedgestone.com/", "Long Island / NYC metro", "Core / Regional", "Daily Core Feed", "hedgestone", "Long Island & NYC broker with live public listings."],
  ["The Kensington Company", "Regional Broker (NY)", "https://kensingtoncompany.com/business-listings/", "Long Island (Nassau / Suffolk)", "Core / Regional", "Daily Core Feed", "kensington", "Long Island brokerage minutes from Great Neck; mostly main-street, watch for larger deals."],
  ["Morgan & Westfield", "National M&A Advisor", "https://morganandwestfield.com/buy/businesses-for-sale/", "National LMM", "Secondary", "Weekly Broad Sweep", "morgan-westfield", "National LMM advisor publishing financials; screen for 5-state deals."],
  ["LoopNet Business Listings", "Open Marketplace", "https://www.loopnet.com/biz/new-york-businesses-for-sale/", "National (CoStar / BizBuySell network)", "Secondary", "Weekly Broad Sweep", null, "Same network as BizBuySell. Blocks automated access (HTTP 403) — not auto-scraped; use saved-search alerts + Quick Import."],
].map(([name, category, url, regionFocus, fitTier, feedTier, scraperKey, why]) => ({
  name: name as string,
  category: category as string,
  url: url as string,
  loginEmail: null,
  password: null,
  credentialNote: null,
  regionFocus: regionFocus as string,
  originalFit: null,
  notes: "Added Dec 2026 — not in the original tracker.",
  fitTier: fitTier as FitTier,
  feedTier: feedTier as FeedTier,
  fitRationale: why as string,
  isGated: false,
  existingContact: null,
  inPdf: false,
  inCsv: false,
  scraperKey: scraperKey as string | null,
}));

const looksLikeUrl = (s: string) => /^(https?:\/\/|www\.)|\.(com|net|org|io|co)(\/|$)/i.test(s.trim());

export function buildSourceSeeds(csvText: string): SourceSeed[] {
  const rows = parseCsv(csvText);
  const [header, ...body] = rows;
  const idx = (h: string) => header.findIndex((c) => c.trim().toLowerCase() === h.toLowerCase());
  const col = {
    name: idx("Platform / Source"), category: idx("Category"), url: idx("URL"), email: idx("Login Email"), pw: idx("Password"),
    region: idx("Region / Sector Focus"), fit: idx("Fit for LCP Mandate"), notes: idx("Notes"),
  };
  const out: SourceSeed[] = [];
  const seen = new Set<string>();
  for (const r of body) {
    const get = (i: number) => (i >= 0 ? (r[i] ?? "").trim() : "");
    const name = get(col.name);
    const category = get(col.category);
    // skip blank rows and the legend rows at the bottom ("From original PDF list", "Newly researched addition")
    if (!name || (!category && !get(col.url))) continue;
    if (seen.has(name)) continue;
    seen.add(name);

    const rule = RULES[name] ?? inferRule({ category, originalFit: get(col.fit), region: get(col.region), name });
    let url = get(col.url);
    let notes = [get(col.notes), rule.note].filter(Boolean).join(" ") || null;
    if (rule.url) url = rule.url;
    else if (url && !looksLikeUrl(url)) {
      notes = [notes, `CSV URL cell contained link text "${url}" — verify URL.`].filter(Boolean).join(" ");
      url = "";
    }
    if (url && !/^https?:\/\//i.test(url)) url = `https://${url.replace(/^\/+/, "")}`;

    let password = get(col.pw) || null;
    let credentialNote: string | null = null;
    const pwNote = password?.match(/^(\S+)\s*\((?:note:\s*)?(.+)\)$/i);
    if (pwNote) {
      password = pwNote[1];
      credentialNote = pwNote[2];
    }
    out.push({
      name,
      category: category || "Uncategorized",
      url: url || null,
      loginEmail: get(col.email) || null,
      password,
      credentialNote,
      regionFocus: get(col.region) || null,
      originalFit: get(col.fit) || null,
      notes,
      fitTier: rule.fit,
      feedTier: rule.feed,
      fitRationale: rule.why,
      isGated: rule.gated ?? Boolean(get(col.email)),
      existingContact: rule.contact ?? null,
      inPdf: PDF_NAMES.has(name),
      inCsv: true,
      scraperKey: rule.scraper ?? null,
    });
  }
  for (const p of [...PDF_ONLY, ...ADDED]) if (!seen.has(p.name)) out.push(p);
  return out;
}

/** Root domain of a URL, for matching broker emails to a firm. */
export function domainOf(url?: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

/** Display name for a source ("Benchmark International (opportunities, …)" → "Benchmark International"). */
export function platformName(name: string): string {
  return name.replace(/\s*\((?:opportunities|current engagements|saved search|Current Deals email feed)[^)]*\)\s*$/i, "").replace(/ - New York Listings$/, "").trim();
}

// ── Source Directory classification ──────────────────────────────────────────
export const SOURCE_TYPES = ["Broker Firm", "Marketplace", "Aggregator", "PE / M&A Portal"] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];
export const SOURCE_TIERS = ["High Fit", "Medium Fit", "General"] as const;
export type SourceTier = (typeof SOURCE_TIERS)[number];

/** CSV category → Source Directory type. */
export function typeFromCategory(category: string): SourceType {
  if (/marketplace/i.test(category)) return "Marketplace";
  if (/directory|matching/i.test(category)) return "Aggregator";
  if (/gated|search fund|^m&a$/i.test(category)) return "PE / M&A Portal";
  return "Broker Firm";
}

/** 2026 re-classification → Source Directory tier. */
export function tierFromFitTier(fitTier: string): SourceTier {
  if (fitTier.startsWith("Core")) return "High Fit";
  if (["Sector Specialist", "Secondary", "Evaluate"].includes(fitTier)) return "Medium Fit";
  return "General";
}

/** Legacy catalog fields for a source added from the Source Directory. */
export function catalogFieldsFor(type: SourceType, tier: SourceTier) {
  return {
    category: type,
    fitTier: tier === "High Fit" ? "Core / Direct Fit" : tier === "Medium Fit" ? "Secondary" : "Evaluate",
    feedTier: tier === "High Fit" ? "Daily Core Feed" : "Weekly Broad Sweep",
  };
}
