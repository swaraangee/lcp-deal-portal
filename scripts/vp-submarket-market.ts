/**
 * Builds the saved crime and sales figures behind the Submarket Analysis page. No API keys:
 *   src/lib/vp/submarket-crime.ts   FBI Crime in the U.S. (cities, metros, states), NY State county totals, NYPD complaints
 *   src/lib/vp/submarket-sales.ts   New Jersey SR-1A deeds, plus fallback copies of the live NYC and Connecticut sales
 * Re-run monthly for New Jersey sales (`sales`), and each autumn when the FBI posts a new year (raise YEAR first):
 *   npx tsx scripts/vp-submarket-market.ts [crime|sales]
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import readXlsx from "read-excel-file/node";
import { BASELINE_JSON } from "../src/lib/vp/submarket-baseline";
import { TRACTS_JSON } from "../src/lib/vp/submarket-tracts";
import { HISTORY_JSON } from "../src/lib/vp/submarket-history";
import { fetchCtSales, fetchNycSales, MIN_PRICE, titleCase } from "../src/lib/vp/submarket-sources";
import { townIds, type Baseline, type CrimeData, type Geo, type History, type Offenses, type Sale, type SalesData, type Tract } from "../src/lib/vp/submarket-types";
import { get, lines } from "./vp-submarket-acs";

const YEAR = 2025; // FBI and NYPD
const NY_YEAR = 2024; // newest NY State county totals
const NJ_FILES = ["Sales2026", "YTDSR1A2027"]; // state sampling years run July to June
const today = new Date().toISOString().slice(0, 10);

const base = JSON.parse(BASELINE_JSON) as Baseline;
const tracts = JSON.parse(TRACTS_JSON) as Tract[];
const regions = (JSON.parse(HISTORY_JSON) as History).regions;
const ids = townIds(base.geos);
const NYC = new Set(["36005", "36047", "36061", "36081", "36085"]);
const REL = "https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/";
const dir = mkdtempSync(join(tmpdir(), "vp-market-"));

/** Files in a zip archive, read through its central directory. */
function unzip(b: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  let p = b.readUInt32LE(end + 16);
  for (let i = b.readUInt16LE(end + 10); i > 0; i--) {
    const [method, size, n, x, c, at] = [b.readUInt16LE(p + 10), b.readUInt32LE(p + 20), b.readUInt16LE(p + 28), b.readUInt16LE(p + 30), b.readUInt16LE(p + 32), b.readUInt32LE(p + 42)];
    const from = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28);
    const raw = b.subarray(from, from + size);
    out.set(b.toString("utf8", p + 46, p + 46 + n), method ? inflateRawSync(raw) : raw);
    p += 46 + n + x + c;
  }
  return out;
}
const bytes = async (url: string) => Buffer.from(await (await get(url)).arrayBuffer());
const json = async <T,>(url: string, q: Record<string, string>) => (await (await get(`${url}?${new URLSearchParams(q)}`)).json()) as T;

type Cell = string | number | null;
async function fbi(file: string, tables: number[]): Promise<Cell[][][]> {
  const key = `cius/${YEAR}/${file}-${YEAR}.zip`;
  const link = Object.values((await (await get(`https://cde.ucr.cjis.gov/LATEST/s3/signedurl?key=${key}`)).json()) as Record<string, string>)[0];
  const zip = unzip(await bytes(link));
  return Promise.all(tables.map(async (t) => {
    const name = [...zip.keys()].find((k) => k.includes(`CIUS_Table_${t}_`) && k.endsWith(".xlsx"));
    if (!name) throw new Error(`FBI table ${t} missing`);
    const f = join(dir, `t${t}.xlsx`);
    writeFileSync(f, zip.get(name)!);
    const raw = (await readXlsx(f)) as unknown as { data?: Cell[][] }[] | Cell[][];
    return Array.isArray(raw[0]) ? (raw as Cell[][]) : (raw as { data: Cell[][] }[])[0].data;
  }));
}

const inRing = (x: number, y: number, ring: number[][]) => {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [[xi, yi], [xj, yj]] = [ring[i], ring[j]];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
};

async function crime() {
  const [[t8], [t4, t6], nyRows, nypd, shapes, zipTract, zipSub] = await Promise.all([
    fbi("offenses-known-to-le", [8]),
    fbi("cius-estimations", [4, 6]),
    json<{ county: string; violent: string; property: string; region: string }[]>("https://data.ny.gov/resource/ca8h-8gjq.json", { $where: `agency='County Total' and year=${NY_YEAR}`, $limit: "100" }),
    json<{ addr_pct_cd: string; ky_cd: string; n: string }[]>("https://data.cityofnewyork.us/resource/qgea-i56i.json", { $select: "addr_pct_cd,ky_cd,count(*) as n", $where: `rpt_dt between '${YEAR}-01-01' and '${YEAR}-12-31' and ky_cd in('101','104','105','106','107','109','110','341')`, $group: "addr_pct_cd,ky_cd", $limit: "2000" }),
    json<{ features: { properties: { precinct: string }; geometry: { coordinates: number[][][][] } }[] }>("https://data.cityofnewyork.us/resource/y76i-bdw7.geojson", { $limit: "200" }),
    lines(`${REL}tab20_zcta520_tract20_natl.txt`),
    lines(`${REL}tab20_zcta520_cousub20_natl.txt`),
  ]);

  const ST: Record<string, string> = { "New York": "NY", "New Jersey": "NJ", Connecticut: "CT" };
  const states: CrimeData["states"] = {};
  let st = "";
  for (const r of t4) {
    if (r[0]) st = ST[String(r[0]).replace(/[\d,\s]+$/, "")] ?? "";
    if (st && typeof r[1] === "number") (states[st] ??= {})[r[1]] = [Number(r[3]), Number(r[13]), Number(r[2])];
  }

  const metros: CrimeData["metros"] = {};
  let metro = "";
  let pop = 0;
  for (const r of t6) {
    if (r[0]) {
      const title = String(r[0]).replace(/ M\. S\. A\..*$/, "");
      metro = regions.find((g) => g.name === `${title} metro`)?.code ?? "";
      pop = Number(r[2]);
    }
    // the estimated total, when given, follows and replaces the reported one
    if (metro && /^(Total area actually reporting|Estimated total)/.test(String(r[1]))) metros[metro] = [Number(r[3]), Number(r[8]), pop];
  }

  // Cities: the FBI names "Greenwich Township, Warren County" or "Hempstead Village"; the Census "Greenwich township"
  const words = (s: string) => s.toLowerCase().replace(/[.']/g, "").replace(/\s+/g, " ").trim();
  const ALIAS: Record<string, string> = { "NJ|camden county police department": "camden", "NJ|orange city": "city of orange", "NJ|south orange village": "south orange village township" };
  const TYPE = / (city|town|village|borough|township|municipality)$/;
  const byName = new Map<string, Geo[]>();
  for (const g of base.geos) {
    if ((g.kind !== "town" && g.kind !== "place") || / CDP$/.test(g.name) || NYC.has(g.county)) continue;
    if (g.kind === "town" && ids.get(g.code) !== `town-${g.code}`) continue;
    const k = `${g.state}|${words(g.name).replace(TYPE, "")}`;
    byName.set(k, [...(byName.get(k) ?? []), g]);
  }
  const countyName = new Map(base.geos.filter((g) => g.kind === "county").map((g) => [g.code, words(g.name)]));
  const towns: CrimeData["towns"] = {};
  const missed: string[] = [];
  let nyc: Offenses | null = null;
  st = "";
  for (const r of t8) {
    if (r[0]) st = ST[String(r[0]).replace(/[\d,\s]+$/, "")] ?? "";
    if (!st || typeof r[2] !== "number" || r[3] == null || r[8] == null) continue;
    const row: Offenses = [Number(r[3]), Number(r[8]), r[2]];
    const name = words(String(r[1]).replace(/\d+(, ?\d+)*$/, ""));
    const raw = ALIAS[`${st}|${name}`] ?? name;
    if (st === "NY" && raw === "new york") {
      nyc = row;
      continue;
    }
    const [full, county] = raw.split(", ");
    const type = full.match(TYPE)?.[1];
    let hits = byName.get(`${st}|${full}`) ?? byName.get(`${st}|${full.replace(TYPE, "")}`) ?? [];
    if (type) hits = hits.filter((g) => words(g.name).endsWith(` ${type}`));
    if (county) hits = hits.filter((g) => countyName.get(g.county) === county);
    // same name twice: the police force's own population settles which one it is
    if (hits.length > 1) hits = hits.filter((g) => Math.abs((g.cur[0] ?? 0) / row[2] - 1) < 0.15);
    // a town force covering only the area outside its villages is not the whole town
    if (hits.length !== 1 || Math.abs((hits[0].cur[0] ?? 0) / row[2] - 1) > 0.25) missed.push(`${st} ${raw} ${row[2]}`);
    else towns[`${hits[0].kind}-${hits[0].code}`] = row;
  }
  if (!nyc) throw new Error("FBI table 8 has no New York City row");

  const nyCounties: CrimeData["nyCounties"] = {};
  for (const r of nyRows) {
    const c = base.geos.find((g) => g.kind === "county" && g.state === "NY" && words(g.name) === `${words(r.county)} county`);
    if (c && !NYC.has(c.code) && base.pep[c.code]) nyCounties[c.code] = [Number(r.violent), Number(r.property), base.pep[c.code].pop[base.pepYear - NY_YEAR === 1 ? 0 : 1]];
  }

  const tractPrecinct: CrimeData["tractPrecinct"] = {};
  const precincts: CrimeData["precincts"] = {};
  for (const [id, lat, lon, cur] of tracts) {
    if (!NYC.has(id.slice(0, 5))) continue;
    let pct = shapes.features.find((f) => f.geometry.coordinates.some((poly) => inRing(lon, lat, poly[0])))?.properties.precinct;
    if (!pct) {
      // a center point just offshore: nearest precinct boundary
      let best = Infinity;
      for (const f of shapes.features) for (const poly of f.geometry.coordinates) for (const [x, y] of poly[0]) {
        const d = ((x - lon) * 0.76) ** 2 + (y - lat) ** 2;
        if (d < best) [best, pct] = [d, f.properties.precinct];
      }
    }
    tractPrecinct[id] = pct!;
    (precincts[pct!] ??= [0, 0, 0])[2] += cur[0] ?? 0;
  }
  const lost: string[] = [];
  for (const r of nypd) {
    const p = precincts[String(Number(r.addr_pct_cd))];
    if (p) p[Number(r.ky_cd) <= 106 ? 0 : 1] += Number(r.n);
    else lost.push(`${r.addr_pct_cd}:${r.n}`);
  }

  const cols = (head: string, names: string[]) => names.map((n) => head.split("|").indexOf(n));
  const popOf = new Map(tracts.map((t) => [t[0], t[3][0] ?? 0]));
  const zipPrecincts: CrimeData["zipPrecincts"] = {};
  {
    const [z, t, land, part] = cols(zipTract[0], ["GEOID_ZCTA5_20", "GEOID_TRACT_20", "AREALAND_TRACT_20", "AREALAND_PART"]);
    const sums = new Map<string, Map<string, number>>();
    for (const l of zipTract.slice(1)) {
      const r = l.split("|");
      const pct = r[z] && tractPrecinct[r[t]];
      if (!pct) continue;
      const m = sums.get(r[z]) ?? new Map<string, number>();
      m.set(pct, (m.get(pct) ?? 0) + popOf.get(r[t])! * (Number(r[part]) / Number(r[land])));
      sums.set(r[z], m);
    }
    for (const [zip, m] of sums) {
      const total = [...m.values()].reduce((a, b) => a + b, 0);
      const keep = [...m].filter(([, n]) => n > total * 0.02).map(([p, n]) => [p, Math.round(n)] as [string, number]);
      if (total > 0) zipPrecincts[zip] = keep;
    }
  }
  const zipTown: CrimeData["zipTown"] = {};
  {
    const [z, t, part] = cols(zipSub[0], ["GEOID_ZCTA5_20", "GEOID_COUSUB_20", "AREALAND_PART"]);
    const ct = new Map([...ids].filter(([c]) => c.startsWith("09")).map(([c, id]) => [c.slice(5), id])); // file predates planning regions
    const most = new Map<string, number>();
    for (const l of zipSub.slice(1)) {
      const r = l.split("|");
      if (!r[z] || !/^(34|36|09)/.test(r[t]) || NYC.has(r[t].slice(0, 5))) continue;
      const id = r[t].startsWith("09") ? ct.get(r[t].slice(5)) : ids.get(r[t]);
      if (id && Number(r[part]) > (most.get(r[z]) ?? 0)) {
        most.set(r[z], Number(r[part]));
        zipTown[r[z]] = id;
      }
    }
  }
  const out: CrimeData = { builtOn: today, year: YEAR, nyCountyYear: NY_YEAR, states, metros, towns, nyCounties, nyc, precincts, tractPrecinct, zipPrecincts, zipTown };
  save("submarket-crime", "CRIME_JSON", out);
  const sumP = (i: number) => Object.values(precincts).reduce((t, p) => t + p[i], 0);
  console.log("states", JSON.stringify(states), "\nmetros", Object.keys(metros).length, metros["14860"], "| towns", Object.keys(towns).length, "missed", missed.length, missed.sort((a, b) => Number(b.split(" ").pop()) - Number(a.split(" ").pop())).slice(0, 25).join("; "));
  console.log("ny counties", Object.keys(nyCounties).length, nyCounties["36059"], nyCounties["36119"], "| nyc", nyc, "nypd", sumP(0), sumP(1), "residents", sumP(2), "no precinct", lost.join(" "));
  console.log("precincts", Object.keys(precincts).length, "without complaints", Object.entries(precincts).filter(([, p]) => !p[1]).map(([k]) => k), "| zips", Object.keys(zipPrecincts).length, zipPrecincts["11201"], "| zipTown", zipTown["07102"], zipTown["06854"], zipTown["10601"]);
}

async function njSales(): Promise<Sale[]> {
  const muni = await json<{ features: { attributes: { MUN_CODE: string; CENSUS2020: string; NAME: string } }[] }>("https://services2.arcgis.com/XVOqAjTOJ5P6ngMu/arcgis/rest/services/NJ_Municipal_Boundaries_3424/FeatureServer/0/query", { where: "1=1", outFields: "MUN_CODE,CENSUS2020,NAME", returnGeometry: "false", f: "json" });
  const town = new Map(muni.features.map((f) => [f.attributes.MUN_CODE, f.attributes]));
  const files = await Promise.all(NJ_FILES.map(async (f) => [...unzip(await bytes(`https://www.nj.gov/treasury/taxation/lpt/statdata/${f}.zip`)).values()][0].toString("latin1").split(/\r?\n/)));
  const found = new Map<string, Sale>();
  for (const l of files.flat()) {
    const at = (a: number, b: number) => l.slice(a - 1, b).trim();
    // class 4C = apartments; "U" = the state accepted it as a usable (arm's-length) sale
    if (at(627, 629) !== "4C" || at(34, 34) !== "U") continue;
    const [y, m, d] = [at(339, 340), at(341, 342), at(343, 344)];
    const price = Number(at(47, 55)) || Number(at(38, 46));
    const mun = town.get(at(1, 4));
    if (Number(y) > 50 || !Number(m) || !Number(d) || price < MIN_PRICE || !mun) continue;
    const date = `20${y}-${m}-${d}`;
    if (date > today) continue;
    const more = [370, 420, 470, 520, 570].filter((c) => at(c, c + 17)).length;
    const sf = Number(at(657, 663)) || 0;
    // living space covers the main lot only, so it can't price a sale of several lots
    found.set(`${at(1, 4)}|${at(351, 368)}|${date}|${price}`, { address: `${titleCase(at(298, 322))}, ${mun.NAME.replace(/ (City|Town|Township|Borough|Village)$/, "")}`, lots: 1 + more, date, price, units: null, sf: sf >= 1000 && !more ? sf : null, county: mun.CENSUS2020.slice(0, 5), town: ids.get(mun.CENSUS2020) });
  }
  const all = [...found.values()].sort((a, b) => b.date.localeCompare(a.date));
  const from = `${Number(all[0].date.slice(0, 4)) - 1}${all[0].date.slice(4)}`;
  return all.filter((s) => s.date > from);
}

async function sales() {
  const ctTowns = Object.fromEntries(base.geos.filter((g) => g.kind === "town" && g.state === "CT").map((g) => [g.name.replace(/ town$/, "").toLowerCase(), { id: `town-${g.code}`, county: g.county }]));
  const [nyc, nj, ct] = await Promise.all([fetchNycSales(), njSales(), fetchCtSales(ctTowns)]);
  save("submarket-sales", "SALES_JSON", { builtOn: today, nyc, nj, ct } satisfies SalesData);
  for (const [k, s] of Object.entries({ nyc, nj, ct })) {
    const d = s.map((x) => x.date).sort();
    const u = s.filter((x) => x.units);
    console.log(k, s.length, d[0], d.at(-1), "located", s.filter((x) => x.at).length, "town", s.filter((x) => x.town).length, "sf", s.filter((x) => x.sf).length, "packages", s.filter((x) => x.lots > 1).length, "$/unit", u.length ? Math.round(u.reduce((t, x) => t + x.price, 0) / u.reduce((t, x) => t + x.units!, 0)) : "-");
  }
  console.log([...nyc].sort((a, b) => b.lots - a.lots).slice(0, 3).map((s) => `${s.address} lots ${s.lots} units ${s.units} $${s.price}`), nj.filter((s) => !s.town).map((s) => s.address));
}

function save(file: string, name: string, data: unknown) {
  const body = JSON.stringify(data);
  writeFileSync(join(__dirname, `../src/lib/vp/${file}.ts`), `/* Generated by scripts/vp-submarket-market.ts — do not edit. */\nexport const ${name}: string = '${body.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}';\n`);
  console.log(file, "bytes", body.length);
}

const only = process.argv[2];
Promise.all([only === "sales" ? null : crime(), only === "crime" ? null : sales()])
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => rmSync(dir, { recursive: true, force: true }));
