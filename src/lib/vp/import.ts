/**
 * Master pipeline importer: VP_Pipeline_MASTER_*.xlsx ("ALL DEALS" + "BROKER DIRECTORY" tabs) or CSV exports of
 * either tab. Server-only.
 *
 * Guarantees: every row keeps its VP-### id (upsert by dealCode); status / Live-Archive / notes come straight from
 * the sheet; a blank cell never overwrites a value already in the portal; any column without a dedicated field
 * (Days Quiet, Sold vs Ask, partial sold dates like "7/2026", …) is kept verbatim in importMeta.raw.
 */
import readXlsx from "read-excel-file/node";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { VP_ASSETS, VP_LIVE, VP_REGIONS, VP_STATUSES } from "./constants";
import { capToPct, scoreVpDeal } from "./scoring";

type Cell = string | number | boolean | Date | null;
type Field =
  | "dealCode" | "property" | "asset" | "region" | "submarket" | "unitsOrSf" | "status" | "liveOrArchive" | "dateIn" | "lastContact"
  | "brokerFirm" | "brokerContact" | "brokerEmail" | "askPrice" | "targetPrice" | "walkAwayPrice" | "noi" | "capAtAsk" | "whyKilledOrIssue"
  | "latestNote" | "nextStep" | "soldPrice" | "soldDate" | "buyer" | "saleSource" | "sellerBasis" | "bbl" | "priceBasis" | "freeMarketPct"
  | "j51Or421a" | "driveTimeMin" | "occupancyPct" | "yearBuilt" | "listingUrl" | "sourceName" | "mandateFit" | "gateReason";

/** Normalized header (parentheticals dropped, alphanumerics only) → field. */
const HEADERS: Record<string, Field> = {
  dealid: "dealCode", dealcode: "dealCode", id: "dealCode",
  property: "property", address: "property",
  asset: "asset", assetclass: "asset",
  region: "region", submarket: "submarket", neighborhood: "submarket",
  unitssf: "unitsOrSf", unitsorsf: "unitsOrSf", units: "unitsOrSf", sf: "unitsOrSf",
  status: "status", livearchive: "liveOrArchive", liveorarchive: "liveOrArchive",
  datein: "dateIn", lastcontact: "lastContact",
  brokerfirm: "brokerFirm", broker: "brokerFirm", contact: "brokerContact", brokercontact: "brokerContact", email: "brokerEmail", brokeremail: "brokerEmail",
  ask: "askPrice", askprice: "askPrice", asking: "askPrice", ourtarget: "targetPrice", target: "targetPrice", targetprice: "targetPrice",
  ourwalkaway: "walkAwayPrice", walkaway: "walkAwayPrice", walkawayprice: "walkAwayPrice",
  noi: "noi", capask: "capAtAsk", capatask: "capAtAsk", cap: "capAtAsk",
  whykilledkeyissue: "whyKilledOrIssue", whykilledorissue: "whyKilledOrIssue", latestnote: "latestNote",
  nextstepreopentrigger: "nextStep", nextstep: "nextStep",
  soldprice: "soldPrice", solddate: "soldDate", buyer: "buyer", salesource: "saleSource", sellerbasis: "sellerBasis", bbl: "bbl",
  pricebasis: "priceBasis", freemarket: "freeMarketPct", freemarketpct: "freeMarketPct", j51421a: "j51Or421a", j51or421a: "j51Or421a",
  drivetime: "driveTimeMin", drivetimemin: "driveTimeMin", occupancy: "occupancyPct", occupancypct: "occupancyPct", yearbuilt: "yearBuilt",
  listingurl: "listingUrl", url: "listingUrl", source: "sourceName", sourcename: "sourceName", mandatefit: "mandateFit", fit: "mandateFit", gatereason: "gateReason",
};
const NUM: Field[] = ["unitsOrSf", "askPrice", "targetPrice", "walkAwayPrice", "noi", "capAtAsk", "soldPrice", "freeMarketPct", "driveTimeMin", "occupancyPct", "yearBuilt"];
const DATE: Field[] = ["dateIn", "lastContact", "soldDate"];
const INT: Field[] = ["driveTimeMin", "yearBuilt"];

export const normHeader = (h: unknown) => String(h ?? "").replace(/\([^)]*\)/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

function toNumber(v: Cell): number | null {
  if (v == null || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = String(v).trim();
  const m = s.replace(/[$,\s]/g, "").match(/^(-?\d+(?:\.\d+)?)(%|[kKmM])?$/);
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] === "%" ? n / 100 : /k/i.test(m[2] ?? "") ? n * 1e3 : /m/i.test(m[2] ?? "") ? n * 1e6 : n;
}

/** Full dates only (Date cell, ISO, m/d/yy, m/d/yyyy). Partial dates ("7/2026", "2026") return null. */
function toDate(v: Cell): Date | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === "number" && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86_400_000)); // Excel serial
  if (typeof v !== "string") return null;
  const s = v.trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    return new Date(Date.UTC(y, +m[1] - 1, +m[2]));
  }
  return null;
}

const text = (v: Cell) => (v == null ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v).trim() || null);
const matchEnum = (list: readonly string[], v: string | null) => (v ? list.find((x) => x.toLowerCase() === v.toLowerCase().trim()) ?? null : null);

export interface ParsedDeal {
  row: number;
  dealCode: string;
  data: Partial<Record<Field, string | number | Date | null>>;
  raw: Record<string, string | number | boolean | null>;
}
export interface ParsedBroker {
  firm: string;
  contacts: string | null;
  emails: string | null;
  lastDealIn: Date | null;
}
export interface ParseResult {
  dealsSheet: string | null;
  brokersSheet: string | null;
  deals: ParsedDeal[];
  brokers: ParsedBroker[];
  warnings: string[];
  sheets: string[];
}

/** Row index (within the first 15) whose cells look like a header containing all `need` keys. */
function headerRow(rows: Cell[][], need: string[]): number {
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const keys = rows[i].map(normHeader);
    if (need.every((n) => keys.includes(n))) return i;
  }
  return -1;
}

function parseDeals(rows: Cell[][], h: number, sheet: string, warnings: string[]): ParsedDeal[] {
  const header = rows[h].map((c) => String(c ?? "").trim());
  const fields = header.map((c) => HEADERS[normHeader(c)] ?? null);
  const out: ParsedDeal[] = [];
  const seen = new Set<string>();
  for (let r = h + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.every((c) => c == null || c === "")) continue;
    const idCell = text(row[fields.indexOf("dealCode")]);
    const dealCode = idCell?.toUpperCase().replace(/\s+/g, "") ?? null;
    if (!dealCode || !/^VP-\d+$/.test(dealCode)) {
      if (row.some((c) => c != null && c !== "")) warnings.push(`${sheet} row ${r + 1}: no VP-### Deal ID ("${idCell ?? ""}") — skipped`);
      continue;
    }
    if (seen.has(dealCode)) {
      warnings.push(`${sheet} row ${r + 1}: duplicate ${dealCode} — later row wins`);
      const i = out.findIndex((d) => d.dealCode === dealCode);
      out.splice(i, 1);
    }
    seen.add(dealCode);
    const data: ParsedDeal["data"] = {};
    const raw: ParsedDeal["raw"] = {};
    header.forEach((name, i) => {
      const f = fields[i];
      const v = row[i] ?? null;
      if (v == null || v === "") return;
      if (!f || f === "dealCode") {
        if (!f) raw[name] = v instanceof Date ? v.toISOString().slice(0, 10) : (v as string | number | boolean);
        return;
      }
      if (NUM.includes(f)) {
        let n = toNumber(v);
        if (n == null) {
          raw[name] = String(v);
          return;
        }
        if (f === "capAtAsk") n = capToPct(n);
        if ((f === "freeMarketPct" || f === "occupancyPct") && n <= 1) n = n * 100;
        data[f] = INT.includes(f) ? Math.round(n) : n;
      } else if (DATE.includes(f)) {
        const d = toDate(v);
        if (d) data[f] = d;
        else raw[name] = String(v); // e.g. "7/2026" — kept verbatim
      } else if (f === "status" || f === "asset" || f === "region" || f === "liveOrArchive") {
        const list = f === "status" ? VP_STATUSES : f === "asset" ? VP_ASSETS : f === "region" ? VP_REGIONS : VP_LIVE;
        const m = matchEnum(list, text(v));
        if (m) data[f] = m;
        else {
          raw[name] = String(v);
          warnings.push(`${sheet} row ${r + 1} (${dealCode}): ${name} "${v}" is not a Pipeline Manual value — kept in import notes`);
        }
      } else data[f] = text(v);
    });
    out.push({ row: r + 1, dealCode, data, raw });
  }
  return out;
}

function parseBrokers(rows: Cell[][], h: number): ParsedBroker[] {
  const keys = rows[h].map(normHeader);
  const col = (...names: string[]) => keys.findIndex((k) => names.includes(k));
  const firm = col("brokerfirmsource", "brokerfirm", "firm", "source");
  const contacts = col("contacts", "contact");
  const emails = col("emails", "email");
  const last = col("lastdealin");
  const out = new Map<string, ParsedBroker>();
  for (const row of rows.slice(h + 1)) {
    const name = text(row?.[firm] ?? null);
    if (!name) continue;
    out.set(name.toLowerCase(), { firm: name.slice(0, 200), contacts: text(row[contacts] ?? null), emails: text(row[emails] ?? null), lastDealIn: last >= 0 ? toDate(row[last] ?? null) : null });
  }
  return [...out.values()];
}

/** RFC 4180 CSV → rows (quoted fields, escaped quotes, CRLF). */
export function parseCsv(src: string): Cell[][] {
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let field = "";
  let q = false;
  const s = src.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') (field += '"', i++);
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") (row.push(field), (field = ""));
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) (row.push(field), rows.push(row));
  return rows.map((r) => r.map((v) => (v === "" ? null : v)));
}

export async function parseUpload(name: string, buf: Buffer): Promise<ParseResult> {
  const res: ParseResult = { dealsSheet: null, brokersSheet: null, deals: [], brokers: [], warnings: [], sheets: [] };
  let sheets: { sheet: string; data: Cell[][] }[];
  if (/\.csv$/i.test(name) || !buf.subarray(0, 2).equals(Buffer.from("PK"))) {
    sheets = [{ sheet: name, data: parseCsv(buf.toString("utf8")) }];
  } else {
    sheets = (await readXlsx(buf)) as { sheet: string; data: Cell[][] }[];
  }
  res.sheets = sheets.map((s) => s.sheet);
  // ALL DEALS first; other tabs with a Deal ID column (HOT DEALS, SOLD) are views of it and are not imported.
  const dealSheets = sheets.map((s) => ({ ...s, h: headerRow(s.data, ["dealid", "property"]) })).filter((s) => s.h >= 0);
  const deals = dealSheets.find((s) => /all deals/i.test(s.sheet)) ?? (sheets.length === 1 ? dealSheets[0] : dealSheets.sort((a, b) => b.data.length - a.data.length)[0]);
  if (deals) {
    res.dealsSheet = deals.sheet;
    res.deals = parseDeals(deals.data, deals.h, deals.sheet, res.warnings);
  }
  for (const s of sheets) {
    if (s === deals) continue;
    const h = headerRow(s.data, ["brokerfirmsource"]) >= 0 ? headerRow(s.data, ["brokerfirmsource"]) : /broker/i.test(s.sheet) || sheets.length === 1 ? headerRow(s.data, ["brokerfirm", "contacts"]) : -1;
    if (h >= 0) {
      res.brokersSheet = s.sheet;
      res.brokers = parseBrokers(s.data, h);
      break;
    }
  }
  return res;
}

export interface ImportSummary {
  fileName: string;
  dealsSheet: string | null;
  brokersSheet: string | null;
  sheets: string[];
  dealRows: number;
  newDeals: number;
  updatedDeals: number;
  brokerRows: number;
  newBrokers: number;
  byStatus: Record<string, number>;
  warnings: string[];
  committed: boolean;
}

/** Dry run (commit = false) or write. Status / notes come from the sheet; fit + gate reason are scored when absent. */
export async function importParsed(fileName: string, p: ParseResult, commit: boolean): Promise<ImportSummary> {
  const existing = await prisma.vpDeal.findMany({ where: { dealCode: { in: p.deals.map((d) => d.dealCode) } }, select: { dealCode: true } });
  const have = new Set(existing.map((e) => e.dealCode));
  const brokersHave = new Set((await prisma.vpBroker.findMany({ select: { firm: true } })).map((b) => b.firm.toLowerCase()));
  const byStatus: Record<string, number> = {};
  for (const d of p.deals) byStatus[String(d.data.status ?? "(blank)")] = (byStatus[String(d.data.status ?? "(blank)")] ?? 0) + 1;
  const summary: ImportSummary = {
    fileName, dealsSheet: p.dealsSheet, brokersSheet: p.brokersSheet, sheets: p.sheets,
    dealRows: p.deals.length, newDeals: p.deals.filter((d) => !have.has(d.dealCode)).length, updatedDeals: p.deals.filter((d) => have.has(d.dealCode)).length,
    brokerRows: p.brokers.length, newBrokers: p.brokers.filter((b) => !brokersHave.has(b.firm.toLowerCase())).length,
    byStatus, warnings: p.warnings.slice(0, 50), committed: false,
  };
  if (!commit) return summary;

  const importedAt = new Date().toISOString();
  const ops: Prisma.PrismaPromise<unknown>[] = p.deals.map((d) => {
    const data = { ...d.data } as Record<string, unknown>;
    delete data.dealCode;
    if (!data.mandateFit || !data.gateReason) {
      const s = scoreVpDeal(data as Parameters<typeof scoreVpDeal>[0]);
      data.mandateFit ??= s.fit;
      data.gateReason ??= s.gateReason;
    }
    if (typeof data.status === "string") data.isHot = data.status === "HOT";
    const importMeta = { file: fileName, sheet: p.dealsSheet, row: d.row, importedAt, raw: d.raw };
    if (have.has(d.dealCode)) return prisma.vpDeal.update({ where: { dealCode: d.dealCode }, data: { ...data, importMeta } });
    return prisma.vpDeal.create({
      data: {
        property: String(data.property ?? d.dealCode),
        ...data,
        dealCode: d.dealCode,
        status: (data.status as string) ?? "Watch",
        liveOrArchive: (data.liveOrArchive as string) ?? "Live",
        dateIn: (data.dateIn as Date | undefined) ?? null, // blank Date In stays blank
        importMeta,
      },
    });
  });
  for (const b of p.brokers) {
    const upd = { contacts: b.contacts ?? undefined, emails: b.emails ?? undefined, lastDealIn: b.lastDealIn ?? undefined };
    ops.push(prisma.vpBroker.upsert({ where: { firm: b.firm }, create: { firm: b.firm, contacts: b.contacts, emails: b.emails, lastDealIn: b.lastDealIn }, update: upd }));
  }
  for (let i = 0; i < ops.length; i += 100) await prisma.$transaction(ops.slice(i, i + 100));
  summary.committed = true;
  return summary;
}
