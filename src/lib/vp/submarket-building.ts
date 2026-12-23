/**
 * Value Partners · Submarket Analysis — the building at an exact New York City address (server only).
 * Free city records, read live and cached for a day: tax lot (PLUTO), housing violations and registration (HPD),
 * buildings violations (DOB), deeds and mortgages (ACRIS). Rent-stabilized counts are a saved file. A source that
 * can't be read comes back as null and the page says so; nothing is filled in.
 */
import { unstable_cache } from "next/cache";
import type { BuildingReport, Src } from "./submarket-types";

const NYC = "https://data.cityofnewyork.us/resource";
const COUNTY_BORO: Record<string, string> = { "36061": "1", "36005": "2", "36047": "3", "36081": "4", "36085": "5" };
type Row = Record<string, string | undefined>;

async function json<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(9_000) });
  if (!res.ok) throw new Error(`${new URL(url).pathname} ${res.status}`);
  return (await res.json()) as T;
}
const rows = (id: string, q: Record<string, string>) => json<Row[]>(`${NYC}/${id}.json?${new URLSearchParams(q)}`);

/** Cached for a day; a failure is not cached and comes back as null. */
async function read<T>(key: string, live: () => Promise<T>): Promise<T | null> {
  try {
    return await unstable_cache(live, ["vp-submarket-building-v2", key], { revalidate: 86_400 })();
  } catch (e) {
    console.warn(`[vp/submarket] building ${key.split(":")[0]}:`, e instanceof Error ? e.message : e);
    return null;
  }
}

const num = (v: string | undefined) => (v && Number(v) > 0 ? Number(v) : null);
const date = (v: string | undefined) => (v ? new Date(`${v.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : null);
const CLASS: Record<string, string> = { A: "One-family home", B: "Two-family home", C: "Walk-up apartments", D: "Elevator apartments", E: "Warehouse", F: "Factory", G: "Garage", H: "Hotel", I: "Health facility", J: "Theater", K: "Retail", L: "Loft", M: "House of worship", N: "Group home", O: "Office", P: "Assembly or culture", Q: "Recreation", R: "Condominium", S: "Homes with stores", T: "Transport", U: "Utility", V: "Vacant land", W: "School", Y: "Government", Z: "Other" };

let stab: Promise<{ builtOn: string; years: number[]; rows: string }> | null = null;
const loadStab = () => (stab ??= import("./submarket-rentstab").then((m) => JSON.parse(m.RENTSTAB_JSON) as { builtOn: string; years: number[]; rows: string }));

interface Found {
  bbl: string;
  bin: string;
}
/** City address search → tax lot. Only a match on house number, ZIP and position counts; otherwise no building is shown. */
async function findLot(at: { address: string; lat: number; lon: number }): Promise<Found | null> {
  const bare = (s: string) => s.toUpperCase().replace(/[^0-9A-Z]/g, "");
  const house = bare(at.address.split(" ")[0]);
  const zip = at.address.match(/(\d{5})$/)?.[1];
  const r = await json<{ features: { geometry: { coordinates: [number, number] }; properties: { housenumber?: string; postalcode?: string; addendum?: { pad?: Found } } }[] }>(`https://geosearch.planninglabs.nyc/v2/search?${new URLSearchParams({ text: at.address, size: "5" })}`);
  const hit = r.features.find(({ geometry: { coordinates: [lon, lat] }, properties: p }) => p.addendum?.pad && bare(p.housenumber ?? "") === house && (!zip || p.postalcode === zip) && Math.hypot((lon - at.lon) * Math.cos((lat * Math.PI) / 180), lat - at.lat) * 69.09 < 0.2);
  return hit ? { bbl: hit.properties.addendum!.pad!.bbl, bin: hit.properties.addendum!.pad!.bin } : null;
}

/** Newest deed and newest mortgage on the lot. Staten Island's records are kept by its county clerk, not in ACRIS. */
async function deeds(bbl: string) {
  const [boro, block, lot] = [bbl[0], String(Number(bbl.slice(1, 6))), String(Number(bbl.slice(6)))];
  const legals = await rows("8h5j-fqxa", { $select: "document_id", $where: `borough='${boro}' and block='${block}' and lot='${lot}'`, $group: "document_id", $limit: "5000" });
  // ids from 2003 on start with the year; older scans start with letters
  const ids = legals.map((r) => r.document_id!).filter((x) => /^[\w-]+$/.test(x)).sort((a, b) => Number(/^\d/.test(b)) - Number(/^\d/.test(a)) || b.localeCompare(a)).slice(0, 200);
  if (!ids.length) return { sale: null, mortgage: null };
  const inIds = (list: string[]) => `document_id in(${list.map((x) => `'${x}'`).join(",")})`;
  const docs = await rows("bnx9-e6tj", { $select: "document_id,doc_type,document_date,document_amt,recorded_datetime", $where: `${inIds(ids)} and doc_type in('DEED','DEEDO','DEED, LE','DEED, RC','DEED, TS','DEEDP','MTGE')`, $order: "recorded_datetime desc", $limit: "400" });
  const amount = (r: Row) => Number(r.document_amt ?? 0);
  const deed = docs.find((r) => r.doc_type !== "MTGE" && amount(r) >= 10_000);
  const loan = docs.find((r) => r.doc_type === "MTGE" && amount(r) > 0);
  const pick = [deed, loan].filter((r): r is Row => !!r).map((r) => r.document_id!);
  if (!pick.length) return { sale: null, mortgage: null };
  const [parties, lots] = await Promise.all([
    rows("636b-3b5g", { $select: "document_id,party_type,name", $where: inIds(pick), $limit: "200" }),
    rows("8h5j-fqxa", { $select: "document_id,borough,block,lot", $where: inIds(pick), $group: "document_id,borough,block,lot", $limit: "1000" }),
  ]);
  const who = (id: string, type: string) => {
    const n = [...new Set(parties.filter((p) => p.document_id === id && p.party_type === type).map((p) => p.name?.trim().replace(/[\s,]+$/, "").replace(/\s+/g, " ")).filter(Boolean))] as string[];
    return n.length > 2 ? `${n[0]} + ${n.length - 1} more` : n.join(" and ") || null;
  };
  const view = (r: Row | undefined, from: string, to: string) => r && { amount: amount(r), date: date(r.document_date ?? r.recorded_datetime), from: who(r.document_id!, from), to: who(r.document_id!, to), lots: Math.max(1, lots.filter((l) => l.document_id === r.document_id).length) };
  const when = (r: Row) => r.document_date ?? r.recorded_datetime ?? "";
  const paidOff = deed && loan && when(loan).slice(0, 10) < when(deed).slice(0, 10);
  return { sale: view(deed, "1", "2") ?? null, mortgage: loan ? { ...view(loan, "1", "2")!, caution: paidOff ? "Predates the latest deed, so it may be paid off" : undefined } : null };
}

export async function buildingReport(at: { address: string; lat: number; lon: number; homeTract: string }): Promise<BuildingReport | null> {
  if (!COUNTY_BORO[at.homeTract.slice(0, 5)]) return null;
  const found = await read(`lot:${at.address.toLowerCase()}`, async () => ({ lot: await findLot(at) }));
  if (!found) return { error: "The city's address search isn't responding, so the building can't be looked up right now." };
  if (!found.lot || !/^[1-5]\d{9}$/.test(found.lot.bbl) || !/^\d{7}$/.test(found.lot.bin)) return { error: "City records have no exact match for this house number, so no building is shown." };
  const { bbl, bin } = found.lot;
  const condo = Number(bbl.slice(6)) >= 7500;
  const inAcris = bbl[0] !== "5" && !condo;
  const [lot, hpd, reg, cases, dob, ecb, acris, saved] = await Promise.all([
    read(`pluto:${bbl}`, () => rows("64uk-42ks", { $where: `bbl=${bbl}`, $limit: "1" })),
    read(`hpd:${bbl}`, () => rows("wvxf-dwi5", { $select: "class,count(*) as n", $where: `bbl='${bbl}' and violationstatus='Open'`, $group: "class" })),
    read(`registration:${bbl}`, async () => {
      const [r] = await rows("tesw-yqqr", { $where: `boroid='${bbl[0]}' and block='${Number(bbl.slice(1, 6))}' and lot='${Number(bbl.slice(6))}'`, $order: "registrationenddate desc", $limit: "1" });
      if (!r || !/^\d+$/.test(r.registrationid ?? "")) return { owner: null, agent: null, until: null };
      const people = await rows("feu5-w2e2", { $select: "type,corporationname", $where: `registrationid='${r.registrationid}'` });
      const corp = (t: string) => people.find((p) => p.type === t && p.corporationname)?.corporationname?.trim() ?? null;
      return { owner: corp("CorporateOwner"), agent: corp("Agent"), until: r.registrationenddate?.slice(0, 10) ?? null };
    }),
    read(`cases:${bbl}`, () => rows("59kj-x8nc", { $select: "count(*) as n", $where: `bbl='${bbl}' and casestatus!='CLOSED'` })),
    read(`dob:${bin}`, () => rows("3h2n-5cm9", { $select: "count(*) as n", $where: `bin='${bin}' and violation_category like '%ACTIVE%'` })),
    read(`ecb:${bin}`, () => rows("6bgk-3dad", { $select: "sum(balance_due) as due", $where: `bin='${bin}'` })),
    inAcris ? read(`acris:${bbl}`, () => deeds(bbl)) : null,
    loadStab(),
  ]);
  const p = lot?.[0];
  if (lot && !p) return { error: "City tax-lot records have no entry for this address yet, so no building is shown." };
  const today = new Date().toISOString().slice(0, 10);
  const src = (name: string, url: string, period: string, mode: Src["mode"] = "live"): Src => ({ name, url, period, updated: mode === "live" ? `Checked ${date(today)}` : `Snapshot ${date(saved.builtOn)}`, geo: `Lot ${bbl}`, mode });
  const cut = saved.rows.indexOf(`${bbl},`);
  const line = cut < 0 ? null : saved.rows.slice(cut, saved.rows.indexOf(";", cut) < 0 ? undefined : saved.rows.indexOf(";", cut)).split(",").slice(1);
  const units = num(p?.unitsres);
  const size = num(p?.bldgarea);
  const cls = p?.bldgclass ?? "";
  const land = num(p?.lotarea);
  const count = (r: Row[] | null) => (r ? Number(r[0]?.n ?? 0) : null);
  const by = (c: string) => Number(hpd?.find((r) => r.class === c)?.n ?? 0);
  return {
    address: p?.address ?? at.address,
    lot: `Block ${Number(bbl.slice(1, 6))}, Lot ${Number(bbl.slice(6))}`,
    unavailable: [!lot && "tax lot", !hpd && "housing violations", !reg && "owner registration", !cases && "HPD court cases", !dob && "DOB violations", !ecb && "DOB penalties", inAcris && !acris && "deeds and mortgages"].filter((x): x is string => !!x),
    units,
    unitsTotal: num(p?.unitstotal),
    yearBuilt: num(p?.yearbuilt),
    altered: num(p?.yearalter2) ?? num(p?.yearalter1),
    size,
    // stores and offices would inflate the space per apartment
    sfPerUnit: units && num(p?.resarea) ? Math.round(num(p?.resarea)! / units) : null,
    floors: num(p?.numfloors),
    buildings: num(p?.numbldgs),
    lotArea: land,
    use: cls ? `${CLASS[cls[0]] ?? "Other"} (class ${cls})` : null,
    zoning: [p?.zonedist1, p?.zonedist2].filter(Boolean).join(" / ") || null,
    far: num(p?.builtfar),
    maxFar: num(p?.residfar),
    assessed: num(p?.assesstot),
    taxOwner: p?.ownername?.trim() || null,
    registration: reg && { owner: reg.owner, agent: reg.agent, until: date(reg.until ?? undefined), lapsed: !!reg.until && reg.until < today },
    // the sales comps leave out anything under $25,000 a unit for the same reason
    sale: acris?.sale ? { ...acris.sale, caution: units && acris.sale.lots === 1 && acris.sale.amount < units * 25_000 ? "Low for this building, so probably a partial interest" : undefined } : null,
    mortgage: acris?.mortgage ?? null,
    deedNote: condo ? "Condo deeds and loans are recorded unit by unit, so none is shown for the building." : bbl[0] === "5" ? "Staten Island deeds are kept by the Richmond County Clerk, outside the city's free records." : null,
    stabilized: line ? { years: saved.years.map((year, i) => ({ year, units: line[i] === "" ? null : Number(line[i]) })) } : null,
    violations: hpd && { a: by("A"), b: by("B"), c: by("C"), orders: by("I") },
    cases: count(cases),
    dob: count(dob),
    penalties: ecb ? Math.max(0, Number(ecb[0]?.due ?? 0)) : null,
    sources: [
      { what: "Building: size, zoning, assessment", src: src("NYC PLUTO tax lots", "https://data.cityofnewyork.us/City-Government/Primary-Land-Use-Tax-Lot-Output-PLUTO-/64uk-42ks", p?.version ? `Release ${p.version}` : "Latest release") },
      { what: "Building: violations, registration", src: src("NYC HPD and DOB open data", "https://data.cityofnewyork.us/Housing-Development/Housing-Maintenance-Code-Violations/wvxf-dwi5", "Open today") },
      ...(inAcris ? [{ what: "Building: deed and mortgage", src: src("NYC ACRIS", "https://data.cityofnewyork.us/City-Government/ACRIS-Real-Property-Master/bnx9-e6tj", "Latest recorded") }] : []),
      { what: "Building: rent-stabilized units", src: src("JustFix, from NYC tax bills", "https://github.com/JustFixNYC/nyc-doffer", `${saved.years[0]}–${saved.years.at(-1)}`, "baseline") },
    ],
  };
}
