/**
 * Single source of truth for LCP's included B2B pillars and hard-excluded categories. Pure data.
 * Consumed by: the mandate seed + scoring engine (criteria.ts, mandate-seed.ts), the Mandate & Keywords page, and the
 * Include / Exclude sector filters on Deal Pipeline and Email Dealflow (components/SearchTools.tsx).
 */
export interface SectorGroup {
  name: string;
  keywords: string[];
}

export const INCLUDED_SECTOR_PILLARS: SectorGroup[] = [
  { name: "Trades & Specialty Contractors", keywords: ["general contractor", "commercial contractor", "construction", "HVAC", "refrigeration", "roofing", "elevator maintenance", "elevator service", "remediation", "restoration", "environmental services", "fire protection", "sprinkler", "electrical contractor", "plumbing contractor", "mechanical contractor", "paving", "septic", "solar (installations?|installers?|contractors?|energy|systems?|panels?)", "(asbestos|lead|mold|environmental|environmental hazards?|hazardous materials?) abatement", "insulation (contractors?|company|business|services?|installations?)"] },
  { name: "Transit, Fleet & Logistics", keywords: ["school bus", "student transportation", "bus company", "shuttle", "fleet", "medical transport", "NEMT", "logistics", "trucking", "freight", "warehousing", "3PL", "courier", "distribution"] },
  { name: "Commercial Property & Facility Services", keywords: ["janitorial", "commercial cleaning", "landscaping", "snow removal", "security", "waste management", "recycling", "pest control", "parking management"] },
  { name: "B2B Healthcare & Medical Services", keywords: ["home care", "home health", "urgent care", "B2B medical", "medical services", "medical supply", "medical billing", "dental lab", "medical lab", "physical therapy", "rehab", "behavioral health", "medical waste"] },
  { name: "Manufacturing & Industrial", keywords: ["machining", "CNC", "multi-axis", "precision (machining|manufacturing|machined|components|parts|metal)*", "machined (parts|components)", "welding", "welder*", "fabricat(ion|or|ors|ing)", "metal (fabrication|finishing|stamping|forming|works)", "sheet metal", "tool and die", "tool & die", "injection mold*", "plastics (manufactur*|molding)", "powder coating", "anodiz*", "heat treat*", "NAVSEA", "nav-sea", "naval (systems|shipyard|contractor)", "defense (contractor|supplier|manufactur*)", "aerospace (parts|components|supplier|machining|manufactur*)", "AS9100", "ISO 9001", "ITAR", "manufactur(er|ers|ing)", "industrial (services|supply|equipment|automation|machinery)", "OEM supplier", "foundry", "electroplating", "wire harness", "contract manufactur*"] },
  { name: "IT & Managed Services", keywords: ["managed IT", "enterprise IT", "enterprise managed (it|services)", "IT (services|support|solutions|consulting|staffing|outsourcing|infrastructure)", "managed services? provider", "managed (security|network|cloud) services?", "MSP", "MSSP", "cybersecurity", "cyber security", "network (services|infrastructure|integration|security)", "cloud (services|hosting|migration|solutions)", "help ?desk", "systems integrat*", "technology services", "VoIP", "unified communications", "data cent(er|re)", "software development", "SaaS"] },
  { name: "B2B Services, Staffing & Niche Industrial", keywords: ["payroll", "PEO", "HR services", "staffing", "managed services", "MSP", "IT services", "commercial printing", "packaging", "machine shop", "contract manufacturing", "equipment rental", "calibration", "testing and inspection"] },
];

export const EXCLUDED_SECTOR_CATEGORIES: SectorGroup[] = [
  { name: "Retail & Consumer Storefronts", keywords: ["retail", "boutique", "convenience store", "liquor store", "grocery", "supermarket", "auto dealership", "gas station"] },
  { name: "Food, Beverage & Hospitality", keywords: ["restaurant", "bar", "cafe", "bakery", "catering", "food truck", "hotel", "motel", "nightclub", "event venue"] },
  { name: "Cannabis, Vice & Restricted Goods", keywords: ["cannabis", "marijuana", "dispensary", "vape", "smoke shop", "gambling", "adult entertainment", "firearms"] },
  { name: "Oil, Gas & Upstream Energy", keywords: ["oil and gas", "drilling", "mining", "upstream energy", "commodities trading"] },
  { name: "Pure E-Commerce & Digital Consumer", keywords: ["dropshipping", "Amazon FBA", "D2C consumer", "affiliate blog", "mobile gaming"] },
  { name: "Personal & Consumer Lifestyle Services", keywords: ["hair salon", "nail salon", "barbershop", "spa", "gym", "fitness studio", "dry cleaner", "laundromat", "pet grooming"] },
  { name: "Real Estate & Property-Only", keywords: ["real estate", "land development", "passive self-storage", "property-only"] },
  { name: "Speculative & Pre-Revenue", keywords: ["pre-revenue", "startup", "clinical biotech", "crypto", "blockchain", "nonprofit"] },
];
