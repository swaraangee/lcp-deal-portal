/** Fit check, description extraction and financial sanity checks. No database or network: `npm test`. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkFinancials } from "../src/lib/financials";
import { evaluateFit, hasReadDescription, joinRawText, listingText } from "../src/lib/fit-check";
import { mergeFigures, parseListingText } from "../src/lib/parse";
import { extractDescription, extractListings, parseDetailPage } from "../src/lib/scrapers";

const M = 1_000_000;
const ny = { state: "NY", revenue: 8 * M, ebitda: 1.4 * M };
const page = (title: string, body: string) =>
  `<html><head><title>${title}</title></head><body><nav><a href="/">Home</a></nav><main><h1>${title}</h1>${body}</main><aside>Restaurant for sale. Bar for sale. Hotel for sale.</aside></body></html>`;
const readPage = (title: string, body: string) => parseDetailPage(page(title, body), "https://broker.example/listing/acme-123", "https://broker.example/listings", []);

const MSP = "The company is a managed IT services provider supporting 140 small and mid-size businesses across the region. Recurring contracts cover help desk, cybersecurity monitoring and cloud migration, delivered by a team of 32 engineers under a general manager.";
const TRY_ON = "AI-powered virtual try-on SaaS that lets shoppers see how clothing looks on them before they buy. The software plugs into online stores for fashion and beauty brands, with managed services, cloud hosting and technology services included in every plan.";
const HVAC = "The company is a commercial HVAC contractor serving office and industrial buildings. Crews install and maintain refrigeration and air conditioning systems under multi-year maintenance agreements. A general manager and four project managers run daily operations.";

describe("fit check: the five sample cases", () => {
  it("1. true IT / MSP fit is a Strong Fit, confirmed by the description", () => {
    const f = evaluateFit({ ...ny, title: "Managed IT Services Provider", description: MSP });
    assert.equal(f.fitBadge, "Strong Fit");
    assert.match(f.sector ?? "", /IT|B2B|Professional/);
    assert.match(f.fitReason, /^Strong Fit — description confirms .*managed/i);
    assert.equal(f.reasons[0], f.fitReason);
  });

  it("2. AI virtual try-on SaaS is excluded even though IT keywords match", () => {
    const f = evaluateFit({ ...ny, title: "AI SaaS Platform with Managed Services", description: TRY_ON });
    assert.equal(f.fitBadge, "Out of Box");
    assert.equal(f.sectorFit, "fail");
    assert.match(f.fitReason, /^Out of Box — consumer .*virtual try-on/i);
  });

  it("3. a generic headline is judged on its description", () => {
    const d = readPage("Business for Sale in New York", `<p>Asking Price: $6,000,000</p><p>Revenue: $8,000,000</p><p>EBITDA: $1,400,000</p><h2>Business Description</h2><p>${HVAC}</p>`);
    assert.ok(d.description?.includes("commercial HVAC contractor"));
    const f = evaluateFit({ ...d.parsed, state: "NY", title: d.title, description: d.description });
    assert.equal(f.fitBadge, "Strong Fit");
    assert.match(f.fitReason, /hvac/i);
  });

  it("4. heavy owner dependency is excluded", () => {
    const f = evaluateFit({ state: "NY", cashFlow: 750_000, title: "HVAC Company", description: "Established HVAC and air conditioning company. The owner performs all installations and customer calls, and the business has no other employees. Home-based with low overhead, ideal for a hands-on buyer looking for a lifestyle business." });
    assert.equal(f.fitBadge, "Out of Box");
    assert.match(f.fitReason, /owner-dependent/);
  });

  it("5. swapped revenue / EBITDA are blanked and flagged, not scored", () => {
    const p = parseListingText(`Managed IT Services Provider\nRevenue: $1,400,000\nEBITDA: $8,000,000\nAsking Price: $6,000,000\nAlbany, NY 12207\n${MSP}`);
    assert.equal(p.revenue, null);
    assert.equal(p.ebitda, null);
    assert.deepEqual(p.finFlags?.map((f) => f.field).sort(), ["ebitda", "revenue"]);
    const f = evaluateFit({ ...p, description: MSP });
    assert.equal(f.fitBadge, "Partial Fit"); // sector confirmed, size can't be
    assert.match(f.fitReason, /check financials$/);
    assert.ok(f.reasons.some((r) => /^Low-confidence financials: revenue — .*swapped/.test(r)));
  });
});

describe("fit check: confirmation", () => {
  it("a headline alone never earns Strong or Partial Fit", () => {
    const f = evaluateFit({ ...ny, title: "Managed IT Services Provider", card: "Managed IT Services Provider\nRevenue $8M\nEBITDA $1.4M", description: "" });
    assert.equal(f.fitBadge, "Needs Review");
    assert.match(f.fitReason, /not available yet; headline suggests/);
  });
  it("a description that never mentions the headline's sector doesn't confirm it", () => {
    const f = evaluateFit({ ...ny, title: "Staffing Opportunity", description: "A long-established company with loyal accounts and an excellent reputation in its community. The seller is retiring after thirty years and will help the buyer through a smooth handover period." });
    assert.equal(f.fitBadge, "Needs Review");
  });
  it("the customers' industry isn't the business's own", () => {
    const f = evaluateFit({ ...ny, title: "Specialty Consulting Company", description: "An established advisory company with thirty experienced consultants and long-term agreements. Clients include trucking, freight, staffing and home health companies throughout the state. The seller is retiring." });
    assert.equal(f.fitBadge, "Needs Review");
  });
  it("size and geography still exclude a confirmed sector", () => {
    assert.match(evaluateFit({ title: "HVAC Contractor", state: "TX", ebitda: 2 * M, description: HVAC }).fitReason, /^Out of Box — .*TX/);
    assert.match(evaluateFit({ title: "HVAC Contractor", state: "NY", ebitda: 300_000, description: HVAC }).fitReason, /^Out of Box — .*below \$700K/);
  });
  it("a sector picked by a person is kept", () => {
    const f = evaluateFit({ ...ny, title: "Project Falcon", sector: "Home Services", subVertical: "HVAC", sectorChosen: true, description: "" });
    assert.equal(f.fitBadge, "Strong Fit");
    assert.equal(f.subVertical, "HVAC");
  });
});

describe("fit check: mismatches and near misses", () => {
  const badge = (title: string, description: string, extra = {}) => evaluateFit({ ...ny, title, description, ...extra }).fitBadge;
  it("excludes franchises, but not a business that says it isn't one", () => {
    assert.equal(badge("Commercial Cleaning Company", "Part of a national franchise offering commercial cleaning and janitorial services. The franchise agreement renews in 2030 and franchisor support is included for the new owner, along with a protected area."), "Out of Box");
    assert.equal(badge("Commercial Cleaning Company", "Independent commercial cleaning and janitorial services company. This is not a franchise and there are no royalties. Supervisors manage 85 cleaners across long-term building contracts."), "Strong Fit");
  });
  it("keeps an MSP that serves online stores", () => {
    assert.equal(badge("Managed IT Services Provider", `${MSP} Customers include fashion and beauty brands with e-commerce stores and mobile apps.`), "Strong Fit");
  });
  it("excludes consumer software whose headline claims managed IT services", () => {
    assert.equal(badge("AI Tool with Managed IT Services", TRY_ON), "Out of Box");
  });
  it("doesn't give Strong Fit on figures that failed the checks", () => {
    const flags = [{ field: "ebitda" as const, note: "units don't match" }];
    assert.equal(badge("Managed IT Services Provider", MSP, { ebitda: null, finFlags: flags }), "Partial Fit");
  });
  it("keeps carriers that use owner-operators and firms not dependent on the owner", () => {
    assert.equal(badge("Regional Trucking Company", "Asset-light trucking and freight company with 40 trucks and 25 owner-operators under contract. A management team runs dispatch and safety, and the company is not dependent on the owner."), "Strong Fit");
  });
  it("flags owner dependency on a larger company instead of excluding it", () => {
    const f = evaluateFit({ ...ny, ebitda: 2.5 * M, title: "Roofing Contractor", description: "Commercial roofing contractor with sixty roofers and a large backlog. Sales are heavily dependent on the owner, who holds the key relationships with general contractors and property managers." });
    assert.equal(f.fitBadge, "Partial Fit");
    assert.match(f.fitReason, /possible owner dependency/);
  });
  it("isn't thrown by notes about the premises", () => {
    assert.equal(badge("HVAC Contractor", `${HVAC} Real estate is available. Real estate: leased.`), "Strong Fit");
  });
  it("excludes an out-of-mandate business behind a generic headline", () => {
    assert.equal(badge("Business for Sale in New York", "Busy neighborhood restaurant and bar with outdoor seating for eighty guests. The restaurant has a full liquor license and a catering kitchen, and has been open for twenty years."), "Out of Box");
  });
});

describe("description extraction", () => {
  it("reads a description block in full, without sidebars or disclaimers", () => {
    const d = extractDescription(page("Acme", `<div class="listing-description"><p>${MSP}</p><p>${HVAC}</p><p>Disclaimer</p><p>Subject to change.</p></div>`));
    assert.ok(d?.includes("help desk") && d.includes("four project managers"));
    assert.ok(!/Hotel|Subject to change/.test(d!));
  });
  it("falls back to structured data, then paragraphs, then nothing", () => {
    assert.ok(extractDescription(`<html><body><script type="application/ld+json">${JSON.stringify({ "@type": "Product", name: "x", description: MSP })}</script><h1>x</h1></body></html>`)?.includes("help desk"));
    assert.ok(extractDescription(page("Acme", `<p>${HVAC}</p>`))?.includes("HVAC"));
    assert.equal(extractDescription(page("Acme", "<p>Price: $1,000,000</p>")), null);
  });
  it("survives being saved and read back", () => {
    const raw = joinRawText("Card\nRevenue: $8M", MSP, "page text ".repeat(900));
    assert.ok(raw.length <= 8_000 && hasReadDescription(raw));
    assert.deepEqual(listingText({ origin: "scrape", rawText: raw }), { card: "Card\nRevenue: $8M", description: MSP });
    assert.equal(listingText({ origin: "scrape", rawText: "Card only" }).description, "");
    assert.equal(listingText({ origin: "import", rawText: "Pasted teaser" }).description, "Pasted teaser");
  });
  it("keeps a generic-headline card from the listings page", () => {
    const card = (i: number) => `<div class="card"><h3><a href="/listing/business-${i}-new-york">Business for Sale in New York ${i}</a></h3><p>Westchester County, New York</p><p>Asking Price: $${i + 2},000,000</p><p>Revenue: $${i + 5},000,000</p></div>`;
    const found = extractListings(`<html><body><div class="grid">${[1, 2, 3].map(card).join("")}</div></body></html>`, "https://broker.example/listings", { key: "t", firm: "t" }, []);
    assert.equal(found.length, 3);
    assert.match(found[0].title, /Business for Sale in New York/);
  });
});

describe("financial sanity checks", () => {
  const dropped = (...a: Parameters<typeof checkFinancials>) => checkFinancials(...a).flags.map((f) => f.field).sort();
  it("leaves ordinary figures alone, in several layouts", () => {
    assert.deepEqual(dropped({ revenue: 8 * M, ebitda: 1.4 * M, cashFlow: 1.6 * M, askingPrice: 6 * M }), []);
    for (const t of ["Revenue: $8,000,000\nEBITDA: $1,400,000\nAsking Price: $6,000,000", "$6M ASKING\n$1.4M EBITDA\n$8M REVENUE", "Revenue $8M EBITDA $1.4M Asking Price $6M"]) {
      const p = parseListingText(t);
      assert.deepEqual([p.revenue, p.ebitda, p.askingPrice, p.finFlags], [8 * M, 1.4 * M, 6 * M, undefined], t);
    }
  });
  it("blanks a figure from a row with several year columns", () => {
    const p = parseListingText("2022 2023 2024\nRevenue $4.1M $4.6M $5.2M\nEBITDA $0.7M $0.8M $1.1M");
    assert.deepEqual([p.revenue, p.ebitda], [null, null]);
    assert.equal(p.finFlags?.length, 2);
  });
  it("blanks figures whose units don't match", () => {
    assert.deepEqual(dropped({ revenue: 12 * M, ebitda: 1_400 }), ["ebitda"]);
    assert.deepEqual(dropped({ revenue: 8_200, ebitda: 1_400 }, "($ in thousands) Revenue $8,200 EBITDA $1,400"), ["ebitda", "revenue"]);
  });
  it("blanks an impossible asking price or cash flow", () => {
    assert.deepEqual(dropped({ ebitda: 1.4 * M, askingPrice: 250_000 }), ["askingPrice"]);
    assert.deepEqual(dropped({ revenue: 5 * M, ebitda: 1 * M, cashFlow: 6 * M }), ["cashFlow"]);
  });
});

describe("December audit: live broker pages that were misread", () => {
  const at = (title: string, description: string, x = {}) => evaluateFit({ ...ny, title, description, ...x });
  it("never takes a figure from the related-listings box", () => {
    const d = readPage("Kitchen, Bath and Flooring Showroom with Property", `<p>$4,400,000</p><p>Revenue: $3,400,000</p><p>Cash Flow: $700,000</p><p>${HVAC}</p><section class="featuring-listing"><h3> Related Listings</h3><p>Boutique Brand for Sale</p><p>Listing #16064 | Connecticut | Price $3,695,000</p></section>`);
    assert.deepEqual([d.parsed.askingPrice, d.parsed.revenue, d.parsed.cashFlow], [4_400_000, 3_400_000, 700_000]);
  });
  it("reads the price under a headline as the price, whatever the headline mentions", () => {
    for (const t of ["Bankable Commercial HVAC Company New Haven Area with 250K Net", "Established Membership Car Wash | Strong Cash Flow | Limited Competition"]) {
      const p = parseListingText(`Suffolk, New York\n${t}\n$695,000\n0\n0`);
      assert.deepEqual([p.askingPrice, p.cashFlow, p.priceUnlabeled], [695_000, null, true], t); // a card's "Asking $…" outranks it
    }
    const land = parseListingText("Nassau, New York\nCash Flow $800k - $1M / Premier Landscape Design / Build Firm — $3.75MM Sales\n$3,500,000\n0");
    assert.deepEqual([land.revenue, land.askingPrice], [3_750_000, 3_500_000]);
    // stacked labels still work, long ones too
    assert.equal(parseListingText("Commercial Roofing\nAdjusted EBITDA for the fiscal year\n$1,200,000").ebitda, 1_200_000);
    assert.equal(parseListingText("Commercial Roofing\nAdjusted EBITDA for fiscal year 2025\n$1,200,000").askingPrice, null);
    assert.equal(parseListingText("Cash Flow\n$460,000").cashFlow, 460_000);
    assert.equal(parseListingText("Total Owner Benefit (2024): $530,000").cashFlow, 530_000);
  });
  it("never reads '$140K Net' in a headline as the price", () => {
    const p = parseListingText("Suffolk, New York\nProminent Bread Route | $140K Net | Protected Territory\nContact");
    assert.equal(p.askingPrice, null);
  });
  it("knows abatement and insulation contractors, but not a tax abatement", () => {
    const more = " The company serves commercial and institutional clients, with an experienced team and long-standing relationships.";
    assert.equal(at("Abatement Company, NYS Certified, includes Real Estate", `Established over 30 years ago, this environmental hazards abatement company is an industry leader.${more}`).fitBadge, "Strong Fit");
    assert.equal(at("Insulation Contractor, Available Real Estate", `This established insulation contractor delivers comprehensive work.${more}`).fitBadge, "Strong Fit");
    assert.equal(at("Specialty Holding Company", `The owners benefit from a ten-year tax abatement on the premises.${more}`).fitBadge, "Needs Review");
  });
  it("files an IT services and staffing firm under IT and ignores where its back office is", () => {
    const d = "This mid-sized, absentee-owned IT services and staffing business provides staff augmentation and outsourcing services. This company's back office is located in India. All recruiting, finance and HR functions are handled there, including recruiting for new projects.";
    assert.match(at("Scalable Platform with Roll-Up Potential", d).fitReason, /IT & Managed Services/);
    assert.equal(parseListingText(d).locationText, null);
    assert.equal(parseListingText("The company is located in Boston. All staff will remain.").locationText, "Boston");
  });
  it("still catches a franchise listing", () => assert.match(at("Commercial Cleaning Business", `Established franchise brand with a protected territory.\n${HVAC}`).fitReason, /franchise/));
  it("prefers the card's exact figures to an unlabelled price or a rounded headline", () => {
    const title = "Suffolk Landscaping Business - $2M+ Revenue - $725K Cash Flow";
    const card = { revenue: 2_069_430, ebitda: null, cashFlow: 725_000, askingPrice: 899_000 };
    assert.deepEqual(mergeFigures(card, { revenue: 2_000_000, ebitda: null, cashFlow: 725_000, askingPrice: 1_200_000, priceUnlabeled: true }, title), card);
    // a labelled figure on the page still wins, and a blank card is still filled
    assert.equal(mergeFigures(card, { revenue: 2_100_000 }, title).revenue, 2_100_000);
    assert.equal(mergeFigures({}, { askingPrice: 1_200_000, priceUnlabeled: true }, title).askingPrice, 1_200_000);
  });
  it("ignores a $2 placeholder price", () => assert.equal(readPage("Diner Landmark Established 30 Years", "<p>$2</p>").parsed.askingPrice, null));
  it("doesn't call an operating business a property because it comes with one", () => {
    const care = "A New York pediatric practice is available after more than 40 years. The pediatric group combines an existing patient base with several providers. The real estate is also available, and the seller prefers a buyer who acquires both the practice and the real estate.";
    assert.equal(at("Pediatric Practice with Three Physicians and Real Estate Available", care).fitBadge, "Strong Fit");
    for (const t of ["HVAC Service Company | Real Estate Available Separately", "HVAC Contractor, Top Rated, Available Real Estate", "HVAC Company – Certified includes Real Estate"]) assert.equal(at(t, HVAC).fitBadge, "Strong Fit", t);
  });
  it("still excludes real property listings", () => {
    for (const [t, d] of [["Own Prime Long Island Real Estate with a Fully Equipped Shop", "Mixed-use commercial property with three tenants and a projected 7.9% cap rate. The building is fully leased and sits on half an acre near the station."], ["Multi Tenant Shopping Center", "Retail shopping center with fourteen tenants on long leases, a strong cap rate and ample parking in a busy corridor near the highway."]]) assert.match(at(t, d).fitReason, /Real Estate/, t);
  });
  it("accepts one clear statement of what the business is", () => {
    const d = "A construction company which almost exclusively works on government contracts with two city agencies is for sale. The company has a large backlog of work yet to be started, which provides predictable revenue.";
    assert.equal(at("NYC Public Works Contractor", d).fitBadge, "Strong Fit");
    assert.equal(at("Specialty Consulting Company", "An advisory company whose team has thirty years of experience. A recent project looked at construction costs for a public agency, and the seller will stay on for a full year after closing.").fitBadge, "Needs Review");
  });
  it("knows solar contractors and pain management practices", () => {
    assert.equal(at("Solar Installation Contractor", "This solar installation contractor has become a recognized leader in the commercial renewable sector, with over 2,000 completed solar system installations and an experienced management team.").fitBadge, "Strong Fit");
    assert.equal(at("Pain Management Practice", "Consistently profitable interventional pain management practice with several physicians, modern equipment and a strong reputation for patient care across the borough.").fitBadge, "Strong Fit");
  });
  it("reads 'boutique law firm' and 'franchise locations' in context", () => {
    assert.doesNotMatch(at("Premier Boutique Law Firm", "A highly respected boutique business law firm with an excellent reputation. The boutique law firm serves business owners across the city and has several experienced attorneys on staff.").fitReason, /Retail/);
    assert.match(at("Clothing Boutique", "Popular clothing boutique on a busy avenue. The boutique carries women's fashion and has a loyal following of local shoppers who visit every week.").fitReason, /Retail/);
    assert.doesNotMatch(at("Security Systems Integrator", "Security integration company that installs and monitors security systems. Diversified client base: homeowners, national franchise locations, professional firms and law enforcement agencies.").fitReason, /franchise/);
  });
});
