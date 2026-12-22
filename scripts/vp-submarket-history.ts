/**
 * Builds src/lib/vp/submarket-history.ts: the history behind the Submarket Analysis charts (Zillow rents, permits,
 * housing units, vacancy) and metro / state totals for the comparison table. No API keys. Re-run yearly together with
 * scripts/vp-submarket-snapshot.ts:
 *   npx tsx scripts/vp-submarket-history.ts
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import readXlsx from "read-excel-file/node";
import { fetchZori, parsePermits, STATE_FIPS } from "../src/lib/vp/submarket-sources";
import { ACS_FIELDS, type AcsRow, type History, type Region } from "../src/lib/vp/submarket-types";
import { acs, get, lines } from "./vp-submarket-acs";

const YEAR = 2024; // ACS 5-year vintage, as in vp-submarket-snapshot.ts
const PEP = 2025;
const LAST = 2025; // newest full year of permits and ACS 1-year data
const C = "https://www2.census.gov/";
const states = Object.keys(STATE_FIPS);
const STATE_NAMES: Record<string, string> = { "36": "New York State", "34": "New Jersey", "09": "Connecticut" };

const dir = mkdtempSync(join(tmpdir(), "vp-hist-"));
async function sheet(url: string, name: string): Promise<unknown[][]> {
  const f = join(dir, name);
  writeFileSync(f, Buffer.from(await (await get(url)).arrayBuffer()));
  const raw = (await readXlsx(f)) as unknown as { data?: unknown[][] }[] | unknown[][];
  return Array.isArray(raw[0]) ? (raw as unknown[][]) : (raw as { data: unknown[][] }[])[0].data;
}

async function permits(): Promise<History["permits5"]> {
  const out: History["permits5"] = {};
  const years = Array.from({ length: LAST - 2014 }, (_, i) => 2015 + i);
  const files = await Promise.all(years.map(async (y) => parsePermits(await (await get(`${C}econ/bps/County/co${y}a.txt`)).text())));
  files.forEach((f, i) => Object.entries(f).forEach(([c, v]) => ((out[c] ??= {})[years[i]] = v[1])));
  return out;
}

async function vacancy(): Promise<History["vacancy"]> {
  const out: History["vacancy"] = {};
  const want = [["b25004", "B25004_E002"], ["b25003", "B25003_E003"], ["b25004", "B25004_E003"]] as const;
  // no standard 2020 1-year release (pandemic)
  await Promise.all([2018, 2019, 2021, 2022, 2023, 2024, LAST].map(async (y) => {
    const base = `${C}programs-surveys/acs/summary_file/${y}/${y < 2021 ? "prototype" : "table-based-SF/data"}/1YRData/acsdt1y${y}-`;
    const files = Object.fromEntries(await Promise.all(["b25003", "b25004"].map(async (t) => [t, await lines(`${base}${t}.dat`)] as const)));
    want.forEach(([t, col], i) => {
      const at = files[t][0].split("|").findIndex((h) => h === col || h === col.replace(/E(\d+)$/, "$1E")); // 2018 writes B25004_002E
      if (at < 0) throw new Error(`${t} ${y}: no ${col}`);
      for (const l of files[t].slice(1)) {
        const r = l.split("|");
        const c = r[0].match(/^0500000US(\d{5})$/)?.[1];
        if (!c || !STATE_FIPS[c.slice(0, 2)] || r[at] === "" || Number(r[at]) < 0) continue;
        const row = ((out[c] ??= {})[y] ??= [NaN, NaN, NaN]);
        row[i] = Number(r[at]);
      }
    });
  }));
  for (const c of Object.values(out)) for (const y of Object.keys(c)) if (c[y].some(Number.isNaN)) delete c[y];
  return out;
}

async function units(): Promise<History["units"]> {
  const codes = new Map<string, string>();
  for (const l of (await lines(`${C}programs-surveys/popest/datasets/2020-${PEP}/counties/totals/co-est${PEP}-alldata.csv`)).slice(1)) {
    const r = l.split(",");
    codes.set(`${r[3]}|${r[6]}`, r[3] + r[4]);
  }
  const out: History["units"] = {};
  await Promise.all(states.map(async (st) => {
    const rows = await sheet(`${C}programs-surveys/popest/tables/2020-${PEP}/housing/totals/CO-EST${PEP}-HU-${st}.xlsx`, `${st}.xlsx`);
    const head = rows.find((r) => r.includes(PEP) && r.includes(PEP - 1))!;
    for (const r of rows) {
      const c = typeof r[0] === "string" && r[0].startsWith(".") ? codes.get(`${st}|${r[0].slice(1).split(",")[0]}`) : null;
      if (c) out[c] = Object.fromEntries(head.flatMap((y, i) => (typeof y === "number" ? [[y, Number(r[i])]] : [])));
    }
  }));
  return out;
}

const addRows = (rows: AcsRow[]): AcsRow => ACS_FIELDS.map((_, i) => (rows.length && rows.every((r) => r[i] != null) ? rows.reduce((t, r) => t + r[i]!, 0) : null));

async function regions(zoriMetros: Set<string>): Promise<Region[]> {
  const key = (id: string) => {
    const [p, code] = id.split("US");
    if (p === "0400000" || p === "0500000" || (p === "0600000" && code.startsWith("09"))) return `${p.slice(0, 3)}:${code}`;
    return /^310(0000|M\d00)$/.test(p) ? `310:${code}` : null;
  };
  const [cur, old, list] = await Promise.all([acs(YEAR, key), acs(YEAR - 5, key), sheet(`${C}programs-surveys/metro-micro/geographies/reference-files/2023/delineation-files/list1_2023.xlsx`, "cbsa.xlsx")]);
  // Connecticut planning regions had no 2015-2019 figures: add up their towns (last five digits are stable)
  const townOld = new Map([...old].filter(([k]) => k.startsWith("060:")).map(([k, r]) => [k.slice(-5), r]));
  const baseOf = (county: string): AcsRow | null => old.get(`050:${county}`) ?? addRows([...cur.keys()].filter((k) => k.startsWith(`060:${county}`)).map((k) => townOld.get(k.slice(-5))).filter((r): r is AcsRow => !!r));
  const head = list.findIndex((r) => String(r[0]) === "CBSA Code");
  const col = (n: string) => list[head].findIndex((c) => String(c) === n);
  const [cCode, cTitle, cType, cSt, cCo] = ["CBSA Code", "CBSA Title", "Metropolitan/Micropolitan Statistical Area", "FIPS State Code", "FIPS County Code"].map(col);
  const metros = new Map<string, { title: string; counties: string[] }>();
  for (const r of list.slice(head + 1)) {
    if (!String(r[cType] ?? "").startsWith("Metropolitan")) continue;
    const m = metros.get(String(r[cCode])) ?? { title: String(r[cTitle]), counties: [] };
    m.counties.push(String(r[cSt]).padStart(2, "0") + String(r[cCo]).padStart(3, "0"));
    metros.set(String(r[cCode]), m);
  }
  const out: Region[] = [];
  for (const [code, m] of metros) {
    const row = cur.get(`310:${code}`);
    if (!row || !m.counties.some((c) => STATE_FIPS[c.slice(0, 2)])) continue;
    const base = addRows(m.counties.map(baseOf).filter((r): r is AcsRow => !!r));
    for (let i = 6; i <= 11; i++) base[i] = null; // medians don't add up
    const [cities, sts] = m.title.split(", ");
    const zori = cities.split("-").flatMap((c) => sts.split("-").map((s) => `${c}, ${s}`)).find((n) => zoriMetros.has(n));
    out.push({ code, name: `${m.title} metro`, counties: m.counties, zori, cur: row, base });
  }
  for (const st of states) out.push({ code: st, name: STATE_NAMES[st], counties: [], cur: cur.get(`040:${st}`)!, base: old.get(`040:${st}`)! });
  return out;
}

async function main() {
  const zoriP = fetchZori();
  const [zori, permits5, vac, hu, regs] = await Promise.all([zoriP, permits(), vacancy(), units(), zoriP.then((z) => regions(new Set(Object.keys(z.metro))))]);
  const out: History = { zori, permits5, units: hu, vacancy: vac, regions: regs };
  const json = JSON.stringify(out);
  writeFileSync(join(__dirname, "../src/lib/vp/submarket-history.ts"), `/* Generated by scripts/vp-submarket-history.ts — do not edit. */\nexport const HISTORY_JSON: string = '${json.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}';\n`);
  console.log("bytes", json.length, "zori bytes", JSON.stringify(zori).length, zori.start, zori.month);
  for (const r of regs) if (/New York|Bridgeport|Connecticut/.test(r.name)) console.log(r.code, r.name, r.zori, "pop", r.cur[0], r.base[0], "income", r.cur[6]);
  for (const c of ["36047", "09190", "09001"]) console.log(c, JSON.stringify(permits5[c]), JSON.stringify(hu[c]), JSON.stringify(vac[c]));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => rmSync(dir, { recursive: true, force: true }));
