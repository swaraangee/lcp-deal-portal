/** Fit check, description extraction and financial sanity checks. No database or network: `npm test`. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkFinancials } from "../src/lib/financials";
import { evaluateFit, hasReadDescription, joinRawText, listingText } from "../src/lib/fit-check";
import { parseListingText } from "../src/lib/parse";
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
