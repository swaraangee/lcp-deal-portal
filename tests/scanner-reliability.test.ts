/** Regressions from the December 30 scanner audit. No database or network: `npm test`. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { withDbRetry } from "../src/lib/db-retry";
import { evaluateFit } from "../src/lib/fit-check";
import { choosePlace, stateInTitle, type Place } from "../src/lib/listing-place";
import { parseListingText } from "../src/lib/parse";
import { sameListing } from "../src/lib/same-listing";
import { missedRun } from "../src/lib/schedule";
import { extractListings, looksLikePersonName, parseDetailPage } from "../src/lib/scrapers";

const M = 1_000_000;
const HVAC = "The company is a commercial HVAC contractor serving office and industrial buildings. Crews install and maintain refrigeration and air conditioning systems under multi-year maintenance agreements. A general manager and four project managers run daily operations.";
const good = { title: "Commercial HVAC Contractor", description: HVAC, state: "NY", revenue: 8 * M, ebitda: 1.4 * M, askingPrice: 6 * M };
const read = (html: string, host = "broker.example") => parseDetailPage(html, `https://www.${host}/listing/acme-123`, `https://www.${host}/`, []);

describe("hard limits", () => {
  it("leaves a real fit alone", () => assert.equal(evaluateFit(good).fitBadge, "Strong Fit"));
  it("asking price at or below $300K is Out of Box", () => {
    for (const askingPrice of [60_000, 300_000]) {
      const f = evaluateFit({ ...good, askingPrice });
      assert.equal(f.fitBadge, "Out of Box");
      assert.match(f.fitReason, /at or below the \$300,000 minimum/);
    }
    assert.equal(evaluateFit({ ...good, askingPrice: 300_001 }).fitBadge, "Strong Fit");
    assert.equal(evaluateFit({ ...good, askingPrice: null }).fitBadge, "Strong Fit");
  });
  it("cannabis is excluded however it is worded", () => {
    for (const title of ["Medical Marijuana Card Office", "Licensed Hemp Processor", "Cannabis Dispensary License"]) assert.equal(evaluateFit({ ...good, title }).fitBadge, "Out of Box", title);
  });
  it("one passing mention of cannabis clients does not exclude a contractor", () => {
    assert.equal(evaluateFit({ ...good, description: `${HVAC} Customers include hospitals, schools and one cannabis grower.` }).fitBadge, "Strong Fit");
  });
  it("franchise cards and franchise links are excluded", () => {
    assert.equal(evaluateFit({ ...good, card: "Best.Energy\nFranchise ID 1234\nLicense Fee: $49,000" }).fitBadge, "Out of Box");
    assert.equal(evaluateFit({ ...good, listingUrl: "https://site.example/franchises/best-energy" }).fitBadge, "Out of Box");
  });
  it("beauty and salon software is consumer software from the headline alone", () => {
    for (const title of ["AI Beauty Technology & Salon SaaS Platform", "AI-Powered Virtual Hair Try-On SaaS Platform For Sale"]) assert.match(evaluateFit({ title, state: "PA", askingPrice: 2 * M }).fitReason, /^Out of Box — consumer/, title);
  });
  it("a deal without a sector can't rise above Needs Review", () => {
    for (const d of [{ sector: null }, { sector: "Other", sectorChosen: true }]) {
      const f = evaluateFit({ ...good, ...d, title: "Established Company", description: "A long-running local company with loyal repeat customers, steady demand year after year, trained people and an owner who is ready to retire and help with the transition." });
      assert.ok(["Needs Review", "Out of Box"].includes(f.fitBadge), f.fitBadge);
    }
  });
});

describe("titles", () => {
  const h1 = (t: string, head = "", rest = "") => `<html><head>${head}</head><body><main><h1>${t}</h1><p>Asking Price: $900,000</p>${rest}</main></body></html>`;
  it("drops the site's name and decodes entities", () => {
    assert.equal(read(h1("Chiropractic Practice for Sale in Fairbanks, Alaska| BizTrader"), "biztrader.com").title, "Chiropractic Practice for Sale in Fairbanks, Alaska");
    assert.equal(read(h1("Kitchen &amp;amp; Bath Showroom")).title, "Kitchen & Bath Showroom");
    assert.equal(read(h1("HVAC Contractor | Long Island")).title, "HVAC Contractor | Long Island");
  });
  it("never uses a field label or a sign-up prompt", () => {
    const ld = `<script type="application/ld+json">{"@type":"Product","name":"Annual Revenue"}</script>`;
    assert.equal(read(h1("Established Indoor Children's Playground", ld)).title, "Established Indoor Children's Playground");
    const og = `<meta property="og:title" content="Precision Machine Shop">`;
    assert.equal(read(h1("Unlock this listing — and every listing on BizTrader", og)).title, "Precision Machine Shop");
  });
  it("never uses the advisor's name", () => {
    assert.equal(read(h1("Ethan Alexander", "", "<div>Meet Your Advisor</div><div>Ethan Alexander</div>")).title, null);
    assert.ok(looksLikePersonName("Brad Wayland"));
    assert.ok(!looksLikePersonName("Auto Repair"));
    assert.ok(!looksLikePersonName("Precision Machine Shop"));
  });
  it("a card's unlock button is not its headline", () => {
    const card = (n: number, name: string) => `<div class="listing"><h3>Unlock Listing View Listing</h3><p>${name}</p><p>Asking Price: $${n}00,000</p><p>Revenue: $2,000,000</p><a href="/listing/${n}2345">View</a></div>`;
    const out = extractListings(`<body><main>${card(7, "Commercial Roofing Contractor With Crews")}${card(8, "Regional Fuel Testing Laboratory Group")}${card(9, "Industrial Valve Distributor And Repair")}</main></body>`, "https://broker.example/listings", { key: "t", firm: "T" }, []);
    assert.deepEqual(out.map((l) => l.title), ["Commercial Roofing Contractor With Crews", "Regional Fuel Testing Laboratory Group", "Industrial Valve Distributor And Repair"]);
  });
});

describe("other listings on the page", () => {
  it("ignores everything after \"Listings You May Also Like\"", () => {
    const d = read(`<body><main><div><p>Asking Price: $900,000</p><p>${HVAC}</p></div><div><div><h1>Listings You May Also Like</h1></div><div class="description"><p>Behavioral Change Consulting Firm: Science & Data Backed</p><p>Cash Flow: $622,207</p><p>Dallas, TX</p><p>${"A consulting firm for wellness brands. ".repeat(20)}</p></div></div></main></body>`);
    assert.equal(d.parsed.cashFlow, null);
    assert.equal(d.parsed.askingPrice, 900_000);
    assert.equal(d.parsed.brokerFirm, null);
    assert.ok(!/wellness/.test(`${d.text} ${d.description}`));
    assert.match(d.description ?? "", /commercial HVAC/);
  });
  it("ignores other listings' cards that have no heading above them", () => {
    const card = `<div itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem"><p>ACTIVE</p><p>$1,860,000</p><a href="/listing/other">Consulting Firm</a><p>Dallas, TX, USA</p><p>Cash Flow: $622,207</p></div>`;
    const plain = card.replace(/itemprop.*?ListItem"/, "");
    for (const c of [card, plain]) {
      const d = read(`<body><main><div><p>Status:</p><p>ACTIVE</p><p>Asking Price: $900,000</p><p>Business Location:</p><p>Leased</p><p>${HVAC}</p></div>${c}</main></body>`);
      assert.deepEqual([d.parsed.askingPrice, d.parsed.cashFlow, d.parsed.state, d.parsed.locationText], [900_000, null, null, null]);
    }
  });
  it("a headline that contains \"Firm:\" does not name the broker", () => {
    assert.equal(parseListingText("Behavioral Change Consulting Firm: Science & Data Backed\nAsking Price: $1,200,000").brokerFirm, null);
    assert.equal(parseListingText("HVAC company\nBrokerage: Acme Advisors\nAsking Price: $1,200,000").brokerFirm, "Acme Advisors");
  });
});

describe("location", () => {
  const at = (city: string | null, state: string | null, locationText: string | null = city): Place => ({ address: null, zip: null, city, state, locationText });
  it("reads the state a title names", () => {
    assert.equal(stateInTitle("Chiropractic Practice for Sale in Fairbanks, Alaska"), "AK");
    assert.equal(stateInTitle("Liquor Store For Sale In Bexar County Texas"), "TX");
    assert.equal(stateInTitle("New York Style Pizzeria"), null);
    assert.equal(stateInTitle("Routes in New Jersey, Pennsylvania"), null);
  });
  it("rejects a page location that contradicts the title or the card", () => {
    const title = "Chiropractic Practice for Sale in Fairbanks, Alaska";
    assert.equal(choosePlace(at("Fairbanks", "AK"), at("Dallas", "TX"), title).city, "Fairbanks");
    assert.equal(choosePlace(at(null, null), at("Dallas", "TX"), title).state, "AK");
    assert.equal(choosePlace(at(null, null), at("Anchorage", "AK"), title).city, "Fairbanks");
    assert.equal(choosePlace(at("Albany", "NY"), at("Dallas", "TX"), "Machine Shop").state, "NY");
  });
  it("keeps the page's fuller location when nothing contradicts it", () => {
    assert.equal(choosePlace(at(null, "NY", "New York"), at("Albany", "NY"), "Machine Shop").city, "Albany");
    assert.equal(choosePlace(at(null, "NJ", null), at("Albany", "NY"), "Machine Shop").state, "NY"); // NJ was only the source's default
    assert.equal(choosePlace(at(null, null), at("Albany", "NY"), "Machine Shop").state, "NY");
  });
});

describe("the same business on two sources", () => {
  const a = { title: "Industrial Automation Controls Company", askingPrice: 995_000, state: "MA", revenue: 1_138_743, cashFlow: 432_271 };
  it("matches on title and price, or on identical figures", () => {
    assert.ok(sameListing(a, { ...a, title: "Industrial Automation Controls Company - Listing #4471", revenue: null }));
    assert.ok(sameListing(a, { ...a, title: "Controls Integrator" }));
  });
  it("price and state alone, or contradicting facts, do not match", () => {
    assert.ok(!sameListing(a, { ...a, title: "Bakery Cafe", revenue: null, cashFlow: null }));
    assert.ok(!sameListing(a, { ...a, state: "TX" }));
    assert.ok(!sameListing(a, { ...a, cashFlow: 90_000 }));
    assert.ok(!sameListing(a, { ...a, askingPrice: 990_000 }));
  });
  it("matches a reworded copy by its write-up", () => {
    const body = "virtual hairstyle preview engine, stylist booking assistant, color simulation, subscription tiers, proprietary facial mapping, white label licensing, launched beta, investors";
    assert.ok(sameListing({ title: "AI Beauty Technology", askingPrice: 69_995, state: "PA", rawText: body }, { title: "Hair Try-On Platform", askingPrice: 69_995, state: "PA", rawText: `Offering: ${body}` }));
  });
});

describe("daily schedule", () => {
  const now = new Date("2026-12-30T15:30:00Z");
  it("flags a run that never started", () => {
    assert.deepEqual(missedRun(null, now), { due: "2026-12-30T13:00:00.000Z", lastRun: null });
    assert.equal(missedRun("2026-12-29T13:20:00Z", now)?.due, "2026-12-30T13:00:00.000Z");
    assert.equal(missedRun("2026-12-30T13:42:00Z", now), null);
  });
  it("waits out the start window before calling it missed", () => {
    assert.equal(missedRun("2026-12-29T13:20:00Z", new Date("2026-12-30T14:00:00Z")), null);
  });
  it("retries only while the database is waking up", async () => {
    let n = 0;
    assert.equal(await withDbRetry(async () => { if (++n < 3) throw Object.assign(new Error("Can't reach database server"), { code: "P1001" }); return "ok"; }, [1, 1, 1]), "ok");
    assert.equal(n, 3);
    n = 0;
    await assert.rejects(withDbRetry(async () => { n++; throw new Error("bad query"); }, [1, 1]));
    assert.equal(n, 1);
  });
});
