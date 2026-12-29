/** Sanity checks on extracted figures: a wrong number is worse than a missing one. Pure. */
import { parseMoney } from "./format";

export type FinField = "revenue" | "ebitda" | "cashFlow" | "askingPrice";
export type Fin = Partial<Record<FinField, number | null>>;
/** A figure that was dropped (stored as null) because it could not be trusted. */
export interface FinFlag {
  field: FinField;
  note: string;
}

const NAME: Record<FinField, string> = { revenue: "revenue", ebitda: "EBITDA", cashFlow: "cash flow", askingPrice: "asking price" };
const PREFIX = "Low-confidence financials: ";
export const flagLine = (f: FinFlag) => `${PREFIX}${NAME[f.field]} — ${f.note}`;
export const isFlagLine = (s: string) => s.startsWith(PREFIX);

/** Flags saved on a deal (in its fit reasons), for the fields that are still blank. */
export function savedFlags(fitReasons: string | null | undefined, fin: Fin): FinFlag[] {
  let lines: unknown = [];
  try {
    lines = JSON.parse(fitReasons ?? "[]");
  } catch {
    /* unreadable: no flags */
  }
  if (!Array.isArray(lines)) return [];
  return (Object.keys(NAME) as FinField[]).flatMap((field) => {
    const start = `${PREFIX}${NAME[field]} — `;
    const line = lines.find((l) => typeof l === "string" && l.startsWith(start)) as string | undefined;
    return line && fin[field] == null ? [{ field, note: line.slice(start.length) }] : [];
  });
}

/** One flag per field, and only for fields that ended up blank (another source may have had a clean figure). */
export function mergeFlags(fin: Fin, ...lists: (FinFlag[] | undefined)[]): FinFlag[] {
  const out = new Map<FinField, FinFlag>();
  for (const f of lists.flatMap((l) => l ?? [])) if (fin[f.field] == null && !out.has(f.field)) out.set(f.field, f);
  return [...out.values()];
}

const FIG = String.raw`\$\s?\d[\d,]*(?:\.\d+)?\s*(?:mm|million|m|thousand|k|billion|b)?(?![\d.,a-z])`;
/** "Revenue $4.1M $4.6M $5.2M": several columns behind one label, and no telling which one is current. */
const ROW: Partial<Record<FinField, RegExp>> = Object.fromEntries(
  ([["revenue", String.raw`revenues?|sales`], ["ebitda", "ebitda"], ["cashFlow", String.raw`cash\s*flow|sde`]] as const).map(([f, label]) => [
    f,
    // a trailing label ("Revenue $5M $1M EBITDA") means the second figure is something else
    new RegExp(String.raw`(?:${label})[ \t]*[:|\-–]?[ \t]*(${FIG})[ \t|]*(${FIG})(?![ \t]*(?:in\s+|adj|ttm|ebitda|sde|cash|asking|price|revenue|sales|gross|net|profit))`, "gi"),
  ]),
);
const THOUSANDS = /\(?\s*(?:\$|usd|figures|amounts|dollars|all)?\s*in\s+(?:thousands|000'?s)\b|\(\s*\$?\s*000'?s?\s*(?:omitted)?\s*\)/i;
const usd = (v: number) => `$${Math.round(v).toLocaleString("en-US")}`;

/**
 * Drops figures that can't be right and says why. `text` (when available) also catches table layouts where the
 * label and the figure can't be matched up.
 */
export function checkFinancials(input: Fin, text?: string | null): { fin: Record<FinField, number | null>; flags: FinFlag[] } {
  const fin: Record<FinField, number | null> = { revenue: input.revenue ?? null, ebitda: input.ebitda ?? null, cashFlow: input.cashFlow ?? null, askingPrice: input.askingPrice ?? null };
  const flags: FinFlag[] = [];
  const drop = (note: string, ...fields: FinField[]) => {
    for (const field of fields) {
      if (fin[field] == null) continue;
      fin[field] = null;
      flags.push({ field, note });
    }
  };

  if (text) {
    // "($ in thousands)" tables print $4,500 for $4.5M
    if (THOUSANDS.test(text)) for (const f of Object.keys(NAME) as FinField[]) if (fin[f] != null && fin[f]! < 100_000) drop(`read as ${usd(fin[f]!)} in a table shown in thousands`, f);
    for (const f of Object.keys(ROW) as FinField[]) {
      for (const m of text.matchAll(ROW[f]!)) {
        const [a, b] = [parseMoney(m[1]), parseMoney(m[2])];
        if (a !== b && (a === fin[f] || b === fin[f])) {
          drop("several columns of figures under one label", f);
          break;
        }
      }
    }
  }

  if (fin.revenue != null && fin.ebitda != null && fin.revenue > 0) {
    const [r, e] = [fin.revenue, fin.ebitda];
    if (e > r) drop(`EBITDA ${usd(e)} is above revenue ${usd(r)}: likely swapped or mislabeled`, "revenue", "ebitda", ...(fin.cashFlow != null && fin.cashFlow > r ? (["cashFlow"] as const) : []));
    else if (e === r) drop(`the same figure (${usd(e)}) was read as revenue and EBITDA`, "revenue", "ebitda");
    else if (e > 0 && e / r < 0.002) drop(`${usd(e)} against revenue ${usd(r)}: units don't match`, "ebitda");
  }
  if (fin.revenue != null && fin.cashFlow != null && fin.revenue > 0) {
    const [r, c] = [fin.revenue, fin.cashFlow];
    // a sensible EBITDA backs the revenue up, so only the cash flow is in doubt
    if (c >= r) drop(`cash flow ${usd(c)} is not below revenue ${usd(r)}: likely swapped or mislabeled`, ...(fin.ebitda != null ? (["cashFlow"] as const) : (["revenue", "cashFlow"] as const)));
    else if (c > 0 && c / r < 0.002) drop(`${usd(c)} against revenue ${usd(r)}: units don't match`, "cashFlow");
  }
  const earnings = fin.ebitda ?? fin.cashFlow;
  if (fin.askingPrice != null && fin.askingPrice > 0) {
    const a = fin.askingPrice;
    if (earnings != null && earnings >= 100_000 && a < earnings * 0.5) drop(`${usd(a)} is under half of one year's earnings (${usd(earnings)})`, "askingPrice");
    else if (earnings != null && earnings > 0 && a > earnings * 60 && (fin.revenue == null || a > fin.revenue * 15)) drop(`${usd(a)} is over 60x earnings (${usd(earnings)})`, "askingPrice");
  }
  return { fin, flags };
}
