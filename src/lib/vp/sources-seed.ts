/** Value Partners Source Directory seed: Tier A / B NYC-metro investment-sales brokers + LoopNet (manual / email). */
export const VP_SOURCE_SEED: { name: string; tier: "A" | "B" | "Marketplace"; focus: string; listingsUrl: string | null; status: "Active" | "Paused" | "Manual / Email Only" }[] = [
  { name: "Ariel Property Advisors", tier: "A", focus: "NYC multifamily & mixed-use investment sales", listingsUrl: "https://arielpa.nyc/investment-sales/listings", status: "Active" },
  { name: "Marcus & Millichap", tier: "A", focus: "Multifamily, retail & net lease — national, strong NYC/NJ desks", listingsUrl: "https://www.marcusmillichap.com/properties", status: "Active" },
  { name: "IPRG", tier: "A", focus: "Investment Property Realty Group — NYC multifamily & mixed-use", listingsUrl: "https://www.iprg.com/properties/for-sale/", status: "Manual / Email Only" },
  { name: "B6 Real Estate Advisors", tier: "A", focus: "NYC investment sales — multifamily, mixed-use, development", listingsUrl: "https://www.b6realestate.com/", status: "Manual / Email Only" },
  { name: "GFI Realty", tier: "A", focus: "Brooklyn / Queens / Bronx multifamily & mixed-use", listingsUrl: "https://www.gfirealty.com/properties.aspx", status: "Manual / Email Only" },
  { name: "TerraCRG", tier: "A", focus: "Brooklyn & Queens investment sales", listingsUrl: "https://www.terracrg.com/listings", status: "Active" },
  { name: "Meridian Capital Group", tier: "A", focus: "Multifamily investment sales & finance — NYC metro", listingsUrl: "https://www.meridiancapital.com/investment-sales", status: "Active" },
  { name: "Alpha Realty", tier: "A", focus: "Bronx / Upper Manhattan multifamily", listingsUrl: "https://www.alpharealtyny.com/featured-listings/", status: "Manual / Email Only" },
  { name: "BKREA", tier: "A", focus: "Brooklyn Real Estate Advisors — multifamily & mixed-use", listingsUrl: "https://www.bkrea.com/listings", status: "Active" },
  { name: "RM Friedland", tier: "B", focus: "Westchester / Hudson Valley / Fairfield County investment sales", listingsUrl: "https://www.rmfriedland.com/listings", status: "Active" },
  { name: "Admiral Real Estate", tier: "B", focus: "Westchester & NYC retail / mixed-use", listingsUrl: "https://www.admiralrealestate.com/property-search", status: "Manual / Email Only" },
  { name: "NAI James E. Hanson", tier: "B", focus: "Northern New Jersey industrial & investment", listingsUrl: "https://www.naihanson.com/properties", status: "Active" },
  { name: "NAI DiLeo-Bram", tier: "B", focus: "Central / Northern New Jersey investment & industrial", listingsUrl: "https://www.naidileobram.com/", status: "Manual / Email Only" },
  { name: "RIPCO", tier: "B", focus: "NYC metro retail & investment sales", listingsUrl: "https://www.ripcony.com/listings", status: "Active" },
  { name: "CBRE", tier: "B", focus: "Institutional — NYC / NJ / CT capital markets", listingsUrl: "https://www.cbre.com/properties", status: "Active" },
  { name: "Newmark", tier: "B", focus: "Institutional capital markets — NYC metro", listingsUrl: "https://www.nmrk.com/properties", status: "Active" },
  { name: "Colliers", tier: "B", focus: "Capital markets — NYC / NJ / CT / Long Island", listingsUrl: "https://www.colliers.com/en/properties", status: "Active" },
  { name: "Cushman & Wakefield", tier: "B", focus: "Capital markets — NYC metro", listingsUrl: "https://www.cushmanwakefield.com/en/united-states/properties", status: "Active" },
  { name: "LoopNet", tier: "Marketplace", focus: "Marketplace — saved-search alerts arrive by email", listingsUrl: "https://www.loopnet.com/", status: "Manual / Email Only" },
];

/**
 * Catalog v2 (12/17/2026): these six were seeded Active with guessed listing paths that 404 or can't be fetched
 * (JS-rendered pages with no readable listing cards, or sites that refuse connections). They move to the verified
 * listings page (or homepage) as Manual / Email Only, so the 8:00 AM run stops logging the same errors. Applied once
 * to existing rows, and only where the row still carries the original seeded URL — a URL edited in the portal is
 * never overwritten.
 */
export const VP_SOURCE_CATALOG_VERSION = 2;
export const VP_SOURCE_FIXES: { name: string; oldUrl: string; listingsUrl: string; status: "Manual / Email Only"; note: string }[] = [
  { name: "GFI Realty", oldUrl: "https://www.gfirealty.com/listings", listingsUrl: "https://www.gfirealty.com/properties.aspx", status: "Manual / Email Only", note: "Listings page is JS-rendered (no readable cards) — check manually / broker emails" },
  { name: "Admiral Real Estate", oldUrl: "https://www.admiralrealestate.com/listings", listingsUrl: "https://www.admiralrealestate.com/property-search", status: "Manual / Email Only", note: "Property search is JS-rendered (no readable cards) — check manually / broker emails" },
  { name: "IPRG", oldUrl: "https://iprg.com/listings", listingsUrl: "https://www.iprg.com/properties/for-sale/", status: "Manual / Email Only", note: "For-sale page is JS-rendered (no readable cards) — check manually / broker emails" },
  { name: "Alpha Realty", oldUrl: "https://www.alpharealtyny.com/listings", listingsUrl: "https://www.alpharealtyny.com/featured-listings/", status: "Manual / Email Only", note: "Featured listings are JS-rendered (no readable cards) — check manually / broker emails" },
  { name: "B6 Real Estate Advisors", oldUrl: "https://www.b6realestate.com/listings", listingsUrl: "https://www.b6realestate.com/", status: "Manual / Email Only", note: "Site refuses automated connections — broker emails only" },
  { name: "NAI DiLeo-Bram", oldUrl: "https://www.naidileobram.com/listings", listingsUrl: "https://www.naidileobram.com/", status: "Manual / Email Only", note: "Site refuses automated connections — broker emails only" },
];
