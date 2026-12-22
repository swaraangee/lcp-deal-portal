/**
 * Builds src/lib/vp/submarket-baseline.ts for Value Partners → Submarket Analysis from official public files
 * (no API keys). Re-run about once a year, after the Census ACS 5-year (Dec/Jan) and HUD FMR releases:
 *   npx tsx scripts/vp-submarket-snapshot.ts
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import readXlsx from "read-excel-file/node";
import { fetchLaus, fetchPermits, fetchZori, STATE_FIPS } from "../src/lib/vp/submarket-sources";
import { ACS_FIELDS, type AcsRow, type Baseline, type Geo } from "../src/lib/vp/submarket-types";

const YEAR = 2024; // ACS 5-year vintage (2020-2024)
const BASE = YEAR - 5; // the previous non-overlapping period (2015-2019)
const PEP = 2025; // Population Estimates vintage
const HUD_FY = "FY2026"; // coverage year stated on HUD's open-data item
const C = "https://www2.census.gov/";
const HUD = "https://services.arcgis.com/VTyQ9soqVukalItT/arcgis/rest/services/HUD_PDR_Small_Area_Fair_Market_Rents/FeatureServer/1/query";

const get = async (url: string) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r;
};
const lines = async (url: string) => (await (await get(url)).text()).replace(/^\uFEFF/, "").split(/\r?\n/);
const acsUrl = (y: number, t: string) => (y >= 2022 ? `${C}programs-surveys/acs/summary_file/${y}/table-based-SF/data/5YRData/acsdt5y${y}-${t}.dat` : `${C}programs-surveys/acs/summary_file/${y}/prototype/5YRData/acsdt5y${y}-${t}.dat`);

/** GEO_ID → "050:36047" style key */
function keyOf(id: string): string | null {
  const [p, code] = id.split("US");
  if (/^(0500000|0600000|1600000)$/.test(p) && STATE_FIPS[code.slice(0, 2)]) return `${p.slice(0, 3)}:${code}`;
  if (/^860(0000|Z\d00)$/.test(p) && /^(0[678]|1[0-4])/.test(code)) return `860:${code}`;
  return null;
}

async function acs(year: number): Promise<Map<string, AcsRow>> {
  const out = new Map<string, AcsRow>();
  const tables = [...new Set(ACS_FIELDS.map((f) => f.split("_")[0]))];
  await Promise.all(tables.map(async (table) => {
    const cols = ACS_FIELDS.map((f, i) => [i, f] as const).filter(([, f]) => f.startsWith(`${table}_`));
    const ls = await lines(acsUrl(year, table.toLowerCase()));
    const head = ls[0].split("|");
    const at = cols.map(([i, f]) => [i, head.indexOf(f.replace("_", "_E"))] as const);
    if (at.some(([, j]) => j < 0)) throw new Error(`${table} ${year}: unexpected columns ${ls[0].slice(0, 200)}`);
    for (const l of ls.slice(1)) {
      const r = l.split("|");
      const k = keyOf(r[0]);
      if (!k) continue;
      const row = out.get(k) ?? ACS_FIELDS.map(() => null);
      for (const [i, j] of at) row[i] = r[j] === "" || r[j] == null || Number(r[j]) < 0 || Number.isNaN(Number(r[j])) ? null : Number(r[j]);
      out.set(k, row);
    }
    console.log(year, table, out.size);
  }));
  return out;
}

/** For each `from` code, the `to` code sharing the most land area. */
async function dominant(file: string, from: string, to: string): Promise<Map<string, string>> {
  const ls = await lines(`${C}geo/docs/maps-data/data/rel2020/zcta520/${file}`);
  const h = ls[0].split("|");
  const [f, t, a] = [h.indexOf(from), h.indexOf(to), h.indexOf("AREALAND_PART")];
  if (f < 0 || t < 0 || a < 0) throw new Error(`${file}: ${ls[0]}`);
  const best = new Map<string, [string, number]>();
  for (const l of ls.slice(1)) {
    const r = l.split("|");
    if (!r[f] || !r[t]) continue;
    const area = Number(r[a]);
    if (area > (best.get(r[f])?.[1] ?? -1)) best.set(r[f], [r[t], area]);
  }
  return new Map([...best].map(([k, v]) => [k, v[0]]));
}

async function hudByZip() {
  const seen: Record<string, number[][]> = {};
  for (let offset = 0; ; offset += 1000) {
    const q = new URLSearchParams({ where: "ID LIKE '0%' OR ID LIKE '10%' OR ID LIKE '11%' OR ID LIKE '12%' OR ID LIKE '13%' OR ID LIKE '14%'", outFields: "ID,SAFMR_0BR,SAFMR_1BR,SAFMR_2BR,SAFMR_3BR", orderByFields: "OBJECTID", resultOffset: String(offset), resultRecordCount: "1000", f: "json" });
    const j = (await (await get(`${HUD}?${q}`)).json()) as { error?: unknown; features: { attributes: Record<string, string | number> }[] };
    if (j.error) throw new Error(JSON.stringify(j.error));
    for (const { attributes: a } of j.features) {
      const v = [0, 1, 2, 3].map((b) => Number(String(a[`SAFMR_${b}BR`]).replace(/[$,]/g, "")));
      if (v.every((x) => x > 0)) (seen[String(a.ID)] ??= []).push(v);
    }
    // a ZIP split between two FMR areas is listed once per area: use the average
    if (j.features.length < 1000) return Object.fromEntries(Object.entries(seen).map(([z, vs]) => [z, [0, 1, 2, 3].map((b) => Math.round(vs.reduce((t, v) => t + v[b], 0) / vs.length))])) as Record<string, number[]>;
  }
}

async function housingUnits() {
  const out: Record<string, [number, number]> = {};
  const dir = mkdtempSync(join(tmpdir(), "vp-hu-"));
  for (const st of Object.keys(STATE_FIPS)) {
    const f = join(dir, `${st}.xlsx`);
    writeFileSync(f, Buffer.from(await (await get(`${C}programs-surveys/popest/tables/2020-${PEP}/housing/totals/CO-EST${PEP}-HU-${st}.xlsx`)).arrayBuffer()));
    const raw = (await readXlsx(f)) as unknown as { data?: unknown[][] }[] | unknown[][];
    const rows = (Array.isArray(raw[0]) ? raw : (raw as { data: unknown[][] }[])[0].data) as unknown[][];
    const yr = rows.find((r) => r.includes(PEP) && r.includes(PEP - 1))!;
    const [a, b] = [yr.indexOf(PEP - 1), yr.indexOf(PEP)];
    for (const r of rows) if (typeof r[0] === "string" && r[0].startsWith(".")) out[`${st}|${r[0].slice(1).split(",")[0]}`] = [Number(r[a]), Number(r[b])];
  }
  rmSync(dir, { recursive: true });
  return out;
}

async function main() {
  const [cur, base] = await Promise.all([acs(YEAR), acs(BASE)]);
  const names = new Map<string, string>();
  for (const l of await lines(`${C}programs-surveys/acs/summary_file/${YEAR}/table-based-SF/documentation/Geos${YEAR}5YR.txt`)) {
    const r = l.split("|");
    const k = r.length > 41 ? keyOf(r[40]) : null;
    if (k) names.set(k, r[41]);
  }
  const zipCounty = await dominant("tab20_zcta520_county20_natl.txt", "GEOID_ZCTA5_20", "GEOID_COUNTY_20");
  const zipTown = await dominant("tab20_zcta520_cousub20_natl.txt", "GEOID_ZCTA5_20", "GEOID_COUSUB_20");
  const townZip = await dominant("tab20_zcta520_cousub20_natl.txt", "GEOID_COUSUB_20", "GEOID_ZCTA5_20");
  const placeZip = await dominant("tab20_zcta520_place20_natl.txt", "GEOID_PLACE_20", "GEOID_ZCTA5_20");
  const placeCounty = new Map<string, string>();
  for (const l of await lines(`${C}geo/docs/reference/codes2020/national_place_by_county2020.txt`)) {
    const r = l.split("|");
    if (r[1] && STATE_FIPS[r[1]]) placeCounty.set(r[1] + r[4], placeCounty.get(r[1] + r[4]) ?? r[1] + r[2]);
  }
  const hud = await hudByZip();
  console.log("HUD ZIPs", Object.keys(hud).length);

  // Connecticut: the 2024 ACS uses planning regions, 2019 used counties. Town codes (last 5 digits) are stable.
  const ctNew = new Map([...cur.keys()].filter((k) => k.startsWith("060:09")).map((k) => [k.slice(-5), k.slice(4)]));
  const ctOld = new Map([...base.keys()].filter((k) => k.startsWith("060:09")).map((k) => [k.slice(-5), k.slice(4)]));

  const geos: Geo[] = [];
  const add = (kind: Geo["kind"], code: string, name: string, state: string, county: string, k: string, kb: string, fmr: number[] | null) => geos.push({ kind, code, name, state, county, cur: cur.get(k)!, base: base.get(kb) ?? null, fmr });
  for (const k of cur.keys()) {
    const [sum, code] = k.split(":");
    const row = cur.get(k)!;
    const label = names.get(k)?.split(",")[0] ?? code;
    const st = STATE_FIPS[code.slice(0, 2)];
    if (sum === "050") add("county", code, label, st, code, k, k, null);
    else if (sum === "060") {
      const old = st === "CT" ? ctOld.get(code.slice(-5)) : code;
      // NYC boroughs are counties already; towns under 500 people are noise
      if (/^36(005|047|061|081|085)/.test(code) || (row[0] ?? 0) < 500) continue;
      add("town", code, label, st, code.slice(0, 5), k, `060:${old}`, hud[townZip.get(old ?? "") ?? ""] ?? null);
      if (st === "CT" && old) geos[geos.length - 1].oldCounty = old.slice(0, 5);
    } else if (sum === "160") {
      const county = placeCounty.get(code);
      if (st === "CT" || !county || (row[0] ?? 0) < 500 || code === "3651000") continue; // CT towns cover the whole state
      add("place", code, label, st, county, k, k, hud[placeZip.get(code) ?? ""] ?? null);
    } else {
      const town = zipTown.get(code) ?? "";
      const old = zipCounty.get(code) ?? "";
      const county = STATE_FIPS[old.slice(0, 2)] === "CT" ? (ctNew.get(town.slice(-5))?.slice(0, 5) ?? "") : old;
      const zst = STATE_FIPS[old.slice(0, 2)];
      if (!zst || !county || !row[0]) continue;
      add("zip", code, code, zst, county, k, k, hud[code] ?? null);
      if (zst === "CT") geos[geos.length - 1].oldCounty = old;
    }
  }

  const counties = geos.filter((g) => g.kind === "county").map((g) => g.code);
  const hu = await housingUnits();
  const pep: Baseline["pep"] = {};
  const ph = await lines(`${C}programs-surveys/popest/datasets/2020-${PEP}/counties/totals/co-est${PEP}-alldata.csv`);
  const h = ph[0].split(",");
  for (const l of ph.slice(1)) {
    const r = l.split(",");
    const c = r[3] + r[4];
    const units = hu[`${r[3]}|${r[6]}`];
    if (STATE_FIPS[r[3]] && r[4] !== "000") pep[c] = { pop: [Number(r[h.indexOf(`POPESTIMATE${PEP - 1}`)]), Number(r[h.indexOf(`POPESTIMATE${PEP}`)])], units: units ?? null };
  }
  const missing = counties.filter((c) => !pep[c]?.units);
  if (missing.length) console.warn("no PEP housing units for", missing);

  const [zori, permits, laus] = await Promise.all([fetchZori(), fetchPermits(), fetchLaus(counties)]);
  const out: Baseline = { builtOn: new Date().toISOString().slice(0, 10), acsYear: YEAR, acsBase: BASE, acsReleased: "2026-01-29", pepYear: PEP, hudYear: HUD_FY, geos, pep, zori, permits, laus };
  const json = JSON.stringify(out);
  // A string module (not .json) keeps the type-checker from inferring a 1.6 MB literal type.
  const lit = json.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  writeFileSync(join(__dirname, "../src/lib/vp/submarket-baseline.ts"), `/* Generated by scripts/vp-submarket-snapshot.ts — do not edit. */\nexport const BASELINE_JSON: string = '${lit}';\n`);
  console.log("counties", counties.length, "geos", geos.length, "laus", Object.keys(laus).length, "no base", geos.filter((g) => !g.base).length, "no HUD", geos.filter((g) => g.kind !== "county" && !g.fmr).length, "bytes", json.length);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
