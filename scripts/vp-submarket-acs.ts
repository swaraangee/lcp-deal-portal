/** Census ACS bulk-file reader shared by the Submarket Analysis dataset scripts. */
import { ACS_FIELDS, type AcsRow } from "../src/lib/vp/submarket-types";

const C = "https://www2.census.gov/";
export const get = async (url: string) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r;
};
export const lines = async (url: string) => (await (await get(url)).text()).replace(/^\uFEFF/, "").split(/\r?\n/);
const acsUrl = (y: number, t: string) => (y >= 2022 ? `${C}programs-surveys/acs/summary_file/${y}/table-based-SF/data/5YRData/acsdt5y${y}-${t}.dat` : `${C}programs-surveys/acs/summary_file/${y}/prototype/5YRData/acsdt5y${y}-${t}.dat`);

/** ACS 5-year bulk files → rows by `keyOf(GEO_ID)`; GEO_IDs mapped to null are skipped. */
export async function acs(year: number, keyOf: (geoId: string) => string | null): Promise<Map<string, AcsRow>> {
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
