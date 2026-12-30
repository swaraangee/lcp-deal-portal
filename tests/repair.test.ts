/** Repair preview and the scraper bugs it uncovered. No database or network: `npm test`. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseListingText } from "../src/lib/parse";
import { proposeRepair, repairContext, type SavedDeal } from "../src/lib/repair";
import { extractListings, parseDetailPage } from "../src/lib/scrapers";

const saved = (o: Partial<SavedDeal>): SavedDeal => ({
  id: "1", title: "Commercial Roofing Contractor", sourcePlatform: "Src", listingUrl: "https://src.example/listing/1", rawText: null,
  revenue: null, ebitda: null, cashFlow: null, askingPrice: null, address: null, city: null, state: null, zip: null, locationText: null, brokerFirm: null, ...o,
});
const repair = (o: Partial<SavedDeal>) => { const d = saved(o); return proposeRepair(d, repairContext([d], [])); };
const changed = (o: Partial<SavedDeal>) => Object.fromEntries(repair(o).changes.map((c) => [c.field, c.to]));

describe("repair preview", () => {
  it("leaves a correct deal alone", () => {
    const rawText = "Commercial Roofing Contractor\nAlbany, NY\nAsking Price: $900,000\nRevenue: $2,000,000\n---\nCommercial Roofing Contractor\nAsking Price: $900,000";
    const r = repair({ rawText, askingPrice: 900_000, revenue: 2_000_000, city: "Albany", state: "NY" });
    assert.deepEqual([r.changes, r.check], [[], []]);
  });
  it("restores a label title and an asking price that is really the revenue", () => {
    const rawText = "Asking Price: $325,000\nEstablished The UPS Store Franchise in Vermont\nNot Disclosed, VT\n---\nEstablished The UPS Store\nAnnual Revenue: $605,436";
    assert.deepEqual(changed({ title: "Annual Revenue", rawText, askingPrice: 605_436, revenue: 605_436, city: "Not Disclosed", state: "VT", brokerFirm: null }), { title: "Established The UPS Store Franchise in Vermont", askingPrice: 325_000, location: "VT" });
  });
  it("blanks an undisclosed price", () => {
    const rawText = "Asking Price: Not Disclosed\nVermont Residential Care Homes Portfolio\nRevenue: $3,161,579";
    assert.deepEqual(changed({ rawText, askingPrice: 3_161_579, revenue: 3_161_579 }), { askingPrice: null });
  });
  it("removes figures and text that belong to another listing", () => {
    const rawText = "ACTIVE\n$900,000\nCommercial Roofing Contractor\nSunnyvale, CA\n---\nCommercial Roofing Contractor\nListings You May Also Like\nConsulting Firm: Science & Data Backed\nDallas, TX\nCash Flow: $622,207";
    const r = repair({ rawText, askingPrice: 900_000, cashFlow: 622_207, city: "Dallas", state: "TX" });
    assert.deepEqual(Object.fromEntries(r.changes.map((c) => [c.field, c.to])), { cashFlow: null, location: "Sunnyvale, CA" });
    assert.ok(!/622,207/.test(r.next.rawText!));
  });
  it("asks a person when the card and the page simply disagree", () => {
    const r = repair({ rawText: "Commercial Roofing Contractor\nRevenue: $580,244\n---\nCommercial Roofing Contractor\nRevenue: $300,000", revenue: 300_000 });
    assert.equal(r.changes.length, 0);
    assert.equal(r.check[0]?.to, 580_244);
  });
});

describe("scraper bugs found by the preview", () => {
  it("an offer named \"Annual Revenue\" is not the asking price", () => {
    const html = `<html><head><script type="application/ld+json">{"@type":"LocalBusiness","makesOffer":[{"@type":"Offer","name":"Annual Revenue","price":605436}]}</script></head><body><main><h1>Established The UPS Store</h1><p>Asking Price: $325,000</p></main></body></html>`;
    assert.equal(parseDetailPage(html, "https://b.example/listing/12345", "https://b.example/", []).parsed.askingPrice, 325_000);
  });
  it("\"business for sale\" and footer links are not brokers", () => {
    const knownFirms = [{ name: "Business For Sale" }, { name: "Empire Flippers" }];
    assert.equal(parseListingText("Roofing business for sale\nCompare: Empire Flippers Alternative", { knownFirms }).brokerFirm, null);
  });
  it("keeps headlines that start with a \"New\" place, end in a state, or carry a figure", () => {
    const names = ["Newsletter for Online Creators and Writers", "New Hampshire Auto Repair Shop With Staff", "Insurance Agency In Coventry, Rhode Island", "Profitable Remodeler: $137k Cash Flow, Manager Included"];
    const html = `<body><main>${names.map((n, i) => `<div class="listing"><h3>${n}</h3><p>Asking Price: $${i + 4}00,000</p><p>Revenue: $2,000,000</p><a href="/listing/${i}2345">View</a></div>`).join("")}</main></body>`;
    assert.deepEqual(extractListings(html, "https://b.example/listings", { key: "t", firm: "T" }, []).map((l) => l.title), names);
  });
});
