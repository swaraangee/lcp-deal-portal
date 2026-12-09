/**
 * Seeds: all sources from deal_sourcing_tracker.csv + "LCP_ Tools & Resources Sean.pdf",
 * existing LCP broker relationships, and 22 SAMPLE deals (20 on-mandate across NY/NJ/CT/PA/MA +
 * 2 out-of-box examples) so every filter, margin calc and drive-time badge works on first launch.
 * Sample deals are fictional (origin = "seed", 555 phone numbers, example.com emails).
 * Idempotent: sources and contacts are upserted; sample deals are upserted on a deterministic listingUrl (create-only, never overwritten or duplicated).
 */
import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { buildSourceSeeds, platformName, tierFromFitTier, typeFromCategory } from "../src/lib/sources";
import { loadMandate } from "../src/lib/mandate";
import { classifySector, scoreDeal } from "../src/lib/criteria";
import { batchDriveFromHQ } from "../src/lib/geo";
import { dedupeKey } from "../src/lib/deals";

const prisma = new PrismaClient();

const EXISTING_CONTACTS = [
  { name: "Angelo Ferrara", firm: "RAPT Business Brokers", title: "Business Broker (IBBA-listed, NY)", notes: "Existing LCP relationship — see Source Directory (RAPT Business Brokers)." },
  { name: "William McGrath", firm: "Number 1 Business Brokers", title: "Business Broker", notes: "Existing LCP relationship — NY/NJ/CT/PA offices." },
  { name: "Ahmad Behjati", firm: "Generational Equity / Generational Group", title: "M&A Advisor", notes: "Existing LCP relationship — mid-market sell-side." },
];

type SeedDeal = {
  title: string; summary: string; sub?: string; source: string; firm: string; contact: string; work?: string; direct?: string; email?: string;
  revenue: number | null; ebitda: number | null; cashFlow?: number | null; asking: number | null;
  city: string | null; state: string | null; zip: string | null; locationText?: string; lat?: number; lng?: number; address?: string;
  daysAgo: number; status?: string; passReason?: string; notes?: string;
};

const M = 1_000_000;
const DEALS: SeedDeal[] = [
  { title: "Long Island Licensed Home Care Agency (LHCSA)", source: "Condor Healthcare Consultants M&A Marketplace", firm: "Condor Healthcare Consultants", contact: "Rachel Kim", work: "(631) 555-0142", direct: "(516) 555-0187", email: "rkim@condor.example.com",
    summary: "Medicaid MLTC and private-pay home care agency serving 600+ weekly clients across Nassau and Suffolk with ~1,100 aides. Revenue is recurring through MLTC contracts; largest payer is 22% of revenue. Founder (67) is pursuing retirement and an administrator and DON already run day-to-day operations.",
    revenue: 18.4 * M, ebitda: 2.35 * M, cashFlow: 2.6 * M, asking: 11.5 * M, city: "Hauppauge", state: "NY", zip: "11788", lat: 40.8257, lng: -73.2026, daysAgo: 0, status: "Reviewing" },
  { title: "Nassau County Urgent Care Centers (3 Locations)", source: "The NYBB Group", firm: "The NYBB Group", contact: "Michael Russo", work: "(516) 555-0119", email: "mrusso@nybb.example.com",
    summary: "Three physician-led urgent care centers with 46,000 annual patient visits and in-network contracts with all major commercial payers. Repeat-visit and occupational-health contracts drive ~35% of volume. Owner-physician is seeking a succession partner while remaining medical director for 24 months.",
    revenue: 7.4 * M, ebitda: 1.25 * M, asking: 6.8 * M, city: "Garden City", state: "NY", zip: "11530", lat: 40.7268, lng: -73.6343, daysAgo: 0 },
  { title: "Healthcare Staffing Agency – Philadelphia Metro", source: "Synergy Business Brokers", firm: "Synergy Business Brokers", contact: "Kevin O'Neill", work: "(212) 555-0164", direct: "(646) 555-0123", email: "koneill@synergybb.example.com",
    summary: "Per-diem and travel nurse staffing firm placing 300+ clinicians weekly across 40 hospital and long-term-care clients. Multi-year MSA relationships provide recurring demand; no client exceeds 12% of revenue. Two co-founders want to exit; a COO and regional recruiting leads are in place.",
    revenue: 24.8 * M, ebitda: 2.7 * M, asking: 13 * M, city: "King of Prussia", state: "PA", zip: "19406", lat: 40.0893, lng: -75.3963, daysAgo: 1 },
  { title: "Westchester Assisted Living Residence (92 Beds)", source: "The NYBB Group", firm: "The NYBB Group", contact: "Michael Russo", work: "(516) 555-0119", email: "mrusso@nybb.example.com",
    summary: "92-bed licensed assisted living residence with an enhanced-ALR memory care wing at 94% occupancy. Private-pay resident base with long average length of stay provides predictable recurring revenue. Second-generation owners are seeking a legacy-preserving sale; the executive director has 11 years tenure.",
    revenue: 11.2 * M, ebitda: 1.9 * M, asking: 14 * M, city: "White Plains", state: "NY", zip: "10601", lat: 41.034, lng: -73.7629, daysAgo: 2 },
  { title: "North Jersey Commercial Janitorial Platform", source: "Stony Hill Advisors", firm: "Stony Hill Advisors", contact: "Daniel Okafor", work: "(201) 555-0143", direct: "(917) 555-0188", email: "dokafor@stonyhill.example.com",
    summary: "Commercial janitorial contractor serving 140+ office, medical and education facilities under multi-year contracts. 92% of revenue is recurring and no customer exceeds 8% of sales. Founder is ready to retire; a GM has run day-to-day operations for six years.",
    revenue: 14.2 * M, ebitda: 2.1 * M, asking: 11.5 * M, city: "Paramus", state: "NJ", zip: "07652", lat: 40.9445, lng: -74.0754, daysAgo: 3, status: "NDA Sent" },
  { title: "Bucks County Residential & Light Commercial HVAC", source: "RAPT Business Brokers", firm: "RAPT Business Brokers", contact: "Angelo Ferrara",
    summary: "Full-service HVAC contractor with 2,400 maintenance-agreement members and a 28-truck fleet. Service and replacement work is ~70% of revenue with strong repeat customers. Owner (64) plans to retire; two operations managers and a service manager are in place.",
    revenue: 9.6 * M, ebitda: 1.45 * M, cashFlow: 1.7 * M, asking: 7.2 * M, city: "Doylestown", state: "PA", zip: "18901", lat: 40.3101, lng: -75.1299, daysAgo: 5, status: "Reviewing" },
  { title: "Connecticut Physical Therapy Group (6 Clinics)", source: "Benchmark International", firm: "Benchmark International", contact: "Laura Chen", work: "(813) 555-0175", email: "lchen@benchmark.example.com",
    summary: "Six outpatient physical therapy clinics across Fairfield County with 1,900 weekly visits and workers' comp / commercial payer mix. Physician referral network delivers steady repeat volume. Founding PT seeks a partner to fund de novo growth and plan succession; clinic directors run each site.",
    revenue: 8.9 * M, ebitda: 1.6 * M, asking: 9.5 * M, city: "Stamford", state: "CT", zip: "06901", lat: 41.0534, lng: -73.5387, daysAgo: 6, status: "CIM Received" },
  { title: "Regional LTL Carrier – Central New Jersey", source: "Buy & Sell Logistics", firm: "Buy & Sell Logistics", contact: "Greg Malone", work: "(800) 555-0131", direct: "(732) 555-0156", email: "gmalone@bsl.example.com",
    summary: "Asset-based LTL and dedicated carrier operating 85 tractors from a 60-door cross-dock in Edison. Dedicated contracts with regional distributors account for ~55% of revenue; top customer is 14%. Founder wants to transition out over 12–18 months; a dispatcher-turned-COO manages operations.",
    revenue: 31.5 * M, ebitda: 3.4 * M, asking: 17 * M, city: "Edison", state: "NJ", zip: "08817", lat: 40.5187, lng: -74.4121, daysAgo: 8 },
  { title: "Executive Search Firm – Financial Services", source: "Axial Network", firm: "Meridian Advisory Partners", contact: "Priya Raman", work: "(212) 555-0109", direct: "(917) 555-0144", email: "praman@meridian.example.com",
    summary: "Retained executive search firm placing C-suite and senior finance talent for asset managers and banks. Roughly 60% of fees come from repeat clients; largest client is 11% of revenue. Founding partners seek a liquidity event while a bench of seven partners continues origination.",
    revenue: 12.5 * M, ebitda: 3.1 * M, asking: 15 * M, city: "New York", state: "NY", zip: "10017", lat: 40.752, lng: -73.9725, daysAgo: 10, status: "NDA Sent" },
  { title: "Massachusetts Commercial Roofing Contractor", source: "Generational Equity / Generational Group", firm: "Generational Equity", contact: "Ahmad Behjati",
    summary: "Commercial roofing contractor focused on re-roof and service work for industrial and institutional owners. Service and maintenance programs represent ~30% of revenue with repeat property-manager relationships. Owner is pursuing retirement; estimators and project managers are in place.",
    revenue: 16.3 * M, ebitda: 2.2 * M, asking: 12 * M, city: "Worcester", state: "MA", zip: "01608", lat: 42.2626, lng: -71.8023, daysAgo: 13, status: "Reviewing" },
  { title: "Adult Day Health Care Programs – Queens & Brooklyn", source: "Condor Healthcare Consultants M&A Marketplace", firm: "Condor Healthcare Consultants", contact: "Rachel Kim", work: "(631) 555-0142", direct: "(516) 555-0187", email: "rkim@condor.example.com",
    summary: "Two licensed social adult day care programs serving 420 enrolled members under MLTC contracts. Recurring per-diem reimbursement and waitlisted capacity support growth. Owner is exiting to focus on other ventures; program directors and a compliance officer remain.",
    revenue: 10.8 * M, ebitda: 1.85 * M, asking: 8.9 * M, city: "Flushing", state: "NY", zip: "11354", lat: 40.7675, lng: -73.8331, daysAgo: 16, status: "Reviewing" },
  { title: "Medical Billing & RCM Services Company", source: "Axial Network", firm: "Harbor Point Capital Advisors", contact: "Jonathan Weiss", work: "(973) 555-0128", email: "jweiss@harborpoint.example.com",
    summary: "Revenue cycle management and medical billing provider for 180 physician practices and ambulatory surgery centers. Percentage-of-collections contracts generate highly recurring revenue with 96% client retention. Founder seeks a succession partner; offshore coding team and US account managers are in place.",
    revenue: 9.1 * M, ebitda: 2.4 * M, asking: 13.5 * M, city: "Parsippany", state: "NJ", zip: "07054", lat: 40.8579, lng: -74.426, daysAgo: 20, status: "CIM Received" },
  { title: "Lehigh Valley Electrical Contractor", source: "Woodbridge International (current engagements)", firm: "Woodbridge International", contact: "Mark Daniels", work: "(203) 555-0137", email: "mdaniels@woodbridge.example.com",
    summary: "Commercial and industrial electrical contractor serving warehouses, healthcare facilities and schools. Service and maintenance contracts generate ~25% of revenue with repeat general contractor relationships. Owner seeks a full exit over two years; division managers lead estimating and field operations.",
    revenue: 22 * M, ebitda: 2.6 * M, asking: 12.5 * M, city: "Allentown", state: "PA", zip: "18101", lat: 40.6023, lng: -75.4714, daysAgo: 24 },
  { title: "Fairfield County Landscaping & Snow Management", source: "Number 1 Business Brokers", firm: "Number 1 Business Brokers", contact: "William McGrath",
    summary: "Commercial landscape maintenance and snow management company serving HOAs, corporate campuses and retail centers. Annual maintenance contracts drive ~80% recurring revenue. Owner is retiring; crew leads and an operations manager are in place.",
    revenue: 6.8 * M, ebitda: 1.15 * M, asking: 7.9 * M, city: "Norwalk", state: "CT", zip: "06850", lat: 41.1177, lng: -73.4082, daysAgo: 29, status: "Passed", passReason: "Valuation", notes: "6.9x asking vs. 4.5–5.0x comps; revisit if price is adjusted." },
  { title: "Boston-Area Clinical Laboratory", source: "Benchmark International", firm: "Benchmark International", contact: "Laura Chen", work: "(813) 555-0175", email: "lchen@benchmark.example.com",
    summary: "CLIA-certified clinical laboratory providing routine and toxicology testing to physician groups and long-term-care facilities. Standing orders from nursing homes provide recurring volume; top client is 9% of revenue. Founder seeks retirement; lab director and sales lead will stay.",
    revenue: 13.6 * M, ebitda: 3.3 * M, asking: 18 * M, city: "Woburn", state: "MA", zip: "01801", lat: 42.4793, lng: -71.1523, daysAgo: 35 },
  { title: "Foodservice Distribution Business – Hudson Valley", source: "Inbar Group", firm: "Inbar Group", contact: "Sarah Levin", work: "(212) 555-0151", email: "slevin@inbar.example.com",
    summary: "Broadline foodservice distributor with a 70,000 sq ft warehouse and 22-truck fleet serving 900 restaurants, schools and institutions. Route-based repeat ordering drives recurring revenue but margins are thin. Owner is seeking a succession partner; a GM and purchasing team are in place.",
    revenue: 42 * M, ebitda: 2.9 * M, asking: 14.5 * M, city: "Newburgh", state: "NY", zip: "12550", lat: 41.5034, lng: -74.0104, daysAgo: 42, status: "Reviewing", notes: "6.9% margin is below the 10% mandate — evaluate route density and pricing upside." },
  { title: "B2B Outsourced Facility Services Provider – NJ/NY", source: "Stony Hill Advisors", firm: "Stony Hill Advisors", contact: "Daniel Okafor", work: "(201) 555-0143", direct: "(917) 555-0188", email: "dokafor@stonyhill.example.com",
    summary: "Outsourced facility services provider delivering mailroom, reception and light maintenance staff to corporate offices. Multi-year contracts deliver recurring revenue; top customer is 31% of revenue. Founder wants a full exit within a year.",
    revenue: 19.5 * M, ebitda: 1.75 * M, asking: 9 * M, city: "Secaucus", state: "NJ", zip: "07094", lat: 40.7895, lng: -74.0565, daysAgo: 50, status: "Passed", passReason: "Customer Concentration", notes: "Top customer 31% of revenue; 9.0% margin." },
  { title: "Long Island Medical Spa (2 Locations)", source: "LINK Business - New York Listings", firm: "LINK Business", contact: "Alicia Moreno", work: "(914) 555-0166", email: "amoreno@link.example.com",
    summary: "Physician-supervised medical spa offering injectables, laser and body contouring across two locations. Membership program with 1,300 members produces recurring monthly revenue. Owner wants to step back after a 12-month transition; lead injectors and a practice manager are in place.",
    revenue: 5.9 * M, ebitda: 1.1 * M, asking: 5.5 * M, city: "Huntington", state: "NY", zip: "11743", lat: 40.8682, lng: -73.4257, daysAgo: 58 },
  // Partial Fit — undisclosed financials / location (needs broker verification)
  { title: "Skilled Nursing Facility – Western Pennsylvania (120 Beds)", source: "Axial Network", firm: "Harbor Point Capital Advisors", contact: "Jonathan Weiss", work: "(973) 555-0128", email: "jweiss@harborpoint.example.com",
    summary: "120-bed skilled nursing facility with a short-term rehab unit and stable Medicaid/Medicare census. Financials shared only after NDA. Family owners exploring a sale as the second generation retires.",
    revenue: null, ebitda: null, asking: null, city: null, state: "PA", zip: null, locationText: "Western Pennsylvania", lat: 40.4406, lng: -79.9959, daysAgo: 66 },
  { title: "FedEx Ground Linehaul Routes – Northeast Contractor", source: "The Route Store", firm: "The Route Store", contact: "Brian Walsh", work: "(800) 555-0110",
    summary: "Package of FedEx Ground linehaul contracts running 38 tractors on dedicated lanes. Contracted revenue renews on multi-year terms. Seller is consolidating to one region; terminal managers stay on. Exact terminal location disclosed after NDA.",
    revenue: 8.2 * M, ebitda: 1.4 * M, asking: 4.9 * M, city: null, state: null, zip: null, locationText: "Northeast US", daysAgo: 4 },
  // Out of Box examples (hidden by default view)
  { title: "Florida Multi-Unit Restaurant Group", source: "BizBuySell", firm: "Sunshine Business Advisors", contact: "Carlos Diaz", work: "(407) 555-0177",
    summary: "Seven-unit fast-casual restaurant group in Central Florida. Owner seeking full exit.",
    revenue: 12 * M, ebitda: 1.3 * M, asking: 6 * M, city: "Orlando", state: "FL", zip: "32801", daysAgo: 7 },
  { title: "Amazon FBA Home Goods Brand", source: "Empire Flippers", firm: "Empire Flippers", contact: "Jess Turner", email: "jturner@ef.example.com",
    summary: "E-commerce home goods brand selling primarily through Amazon FBA. Inventory-heavy, seasonal Q4 concentration.",
    revenue: 4.2 * M, ebitda: 0.85 * M, asking: 3.1 * M, city: null, state: null, zip: null, locationText: "Remote / online", daysAgo: 12 },
];

async function main() {
  const csvPath = path.join(process.cwd(), "deal_sourcing_tracker.csv");
  const seeds = buildSourceSeeds(fs.readFileSync(csvPath, "utf8"));
  // Sources: upsert by unique name — catalog fields refresh, scrape history (lastScraped*) is never touched.
  for (const s of seeds) {
    const { name, ...data } = s;
    // type / tier / active are managed in the Source Directory: set on create only, never overwritten.
    await prisma.source.upsert({
      where: { name },
      create: { name, ...data, type: typeFromCategory(data.category), tier: tierFromFitTier(data.fitTier), active: Boolean(data.scraperKey) },
      update: data,
    });
  }
  console.log(`✓ ${seeds.length} sources upserted (${seeds.filter((s) => s.inCsv).length} from CSV, ${seeds.filter((s) => !s.inCsv).length} not in CSV: PDF-only + added)`);

  // Contacts: upsert by (name, firm). Phones/emails the team has filled in are never overwritten.
  for (const c of EXISTING_CONTACTS) {
    await prisma.brokerContact.upsert({ where: { name_firm: { name: c.name, firm: c.firm } }, create: { ...c, existingRelationship: true }, update: { title: c.title, existingRelationship: true } });
  }
  console.log(`✓ ${EXISTING_CONTACTS.length} existing LCP broker relationships upserted`);

  await loadMandate(); // seeds MandateRule on first run and classifies with the active mandate
  const sources = new Map((await prisma.source.findMany()).map((s) => [s.name, s]));
  const urlFor = (i: number) => `${sources.get(DEALS[i].source)?.url ?? "https://example.com/"}#lcp-sample-${i + 1}`;
  const existing = new Set((await prisma.deal.findMany({ where: { listingUrl: { in: DEALS.map((_, i) => urlFor(i)) } }, select: { listingUrl: true } })).map((d) => d.listingUrl));
  const missing = DEALS.map((d, i) => ({ d, i })).filter(({ i }) => !existing.has(urlFor(i)));

  // Only route the sample deals that still need creating
  const routable = missing.filter(({ d }) => d.lat != null && d.lng != null).map(({ d, i }) => ({ i, lat: d.lat!, lng: d.lng! }));
  const drives = await batchDriveFromHQ(routable);
  const driveByIdx = new Map(routable.map((r, k) => [r.i, { lat: r.lat, lng: r.lng, ...drives[k] }]));

  const now = new Date();
  for (const { d, i } of missing) {
    const src = sources.get(d.source);
    const { sector, subVertical, weight: sectorWeight } = classifySector(d.summary, d.title);
    const drive = driveByIdx.get(i);
    const score = scoreDeal({ revenue: d.revenue, ebitda: d.ebitda, cashFlow: d.cashFlow ?? null, state: d.state, locationText: d.locationText, sector, subVertical, sectorWeight, driveMinutes: drive?.driveMinutes, driveMiles: drive?.driveMiles });
    const contact = await prisma.brokerContact.upsert({
      where: { name_firm: { name: d.contact, firm: d.firm } },
      create: { name: d.contact, firm: d.firm, workPhone: d.work ?? null, directPhone: d.direct ?? null, email: d.email ?? null },
      update: {},
    });
    const dateAdded = new Date(now.getTime() - d.daysAgo * 86_400_000 - (i % 5) * 3_600_000);
    // Upsert on the deterministic sample URL: a re-run never duplicates, and never overwrites team edits.
    await prisma.deal.upsert({
      where: { listingUrl: urlFor(i) },
      update: {},
      create: {
        title: d.title, summary: d.summary, sector, subVertical,
        sourceId: src?.id ?? null, sourcePlatform: platformName(d.source),
        listingUrl: urlFor(i),
        revenue: d.revenue, ebitda: d.ebitda, cashFlow: d.cashFlow ?? null, askingPrice: d.asking,
        address: d.address ?? null, city: d.city, state: d.state, zip: d.zip, locationText: d.locationText ?? null,
        lat: drive?.lat ?? null, lng: drive?.lng ?? null,
        driveMinutes: drive?.driveMinutes ?? null, driveMiles: drive?.driveMiles ?? null, driveMethod: drive?.driveMethod ?? null,
        driveError: drive ? drive.driveError : d.state && !["NY", "NJ", "CT", "PA", "MA"].includes(d.state) ? "Outside Northeast — drive time not computed" : "Location undisclosed — verify with broker",
        brokerFirm: d.firm, contactName: d.contact, contactId: contact.id,
        workPhone: d.work ?? contact.workPhone ?? null, directPhone: d.direct ?? contact.directPhone ?? null, email: d.email ?? contact.email ?? null,
        status: d.status ?? "New", passReason: d.passReason ?? null, notes: d.notes ?? null,
        fitBadge: score.fitBadge, sizeFit: score.sizeFit, geoFit: score.geoFit, sectorFit: score.sectorFit, fitReasons: JSON.stringify(score.reasons),
        dedupeKey: dedupeKey({ brokerFirm: d.firm, revenue: d.revenue, ebitda: d.ebitda, cashFlow: d.cashFlow, askingPrice: d.asking, city: d.city, locationText: d.locationText, title: d.title }),
        origin: "seed", dateAdded,
      },
    });
  }
  const total = await prisma.deal.count({ where: { origin: "seed" } });
  console.log(`✓ sample deals: ${missing.length} created, ${DEALS.length - missing.length} already present (left untouched) — ${total} total`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
