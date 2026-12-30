/**
 * Applies the repairs listed by `npm run db:repair-preview`, and undoes them. Website Deals only. Each batch of deals and the
 * backup of every value it replaces are saved in one transaction, so nothing changes without a way back. Fit is not re-scored.
 */
import type { Deal, Prisma } from "@prisma/client";
import { prisma } from "./db";
import { dedupeKey } from "./deals";
import { computeDrive, type DriveResult } from "./geo";
import { loadRepairs, type LoadedRepair } from "./repair-load";

const PREFIX = "repair.backup.";
const BATCH = 50;
const TX = { timeout: 60_000, maxWait: 15_000 };
const NORTHEAST = new Set(["NY", "NJ", "CT", "PA", "MA", "RI", "VT", "NH", "ME", "DE", "MD"]);

const PLACE = ["address", "city", "state", "zip", "locationText"] as const;
const DRIVE = ["lat", "lng", "driveMinutes", "driveMiles", "driveMethod", "driveError"] as const;
const FIELDS = ["title", "rawText", "revenue", "ebitda", "cashFlow", "askingPrice", ...PLACE, ...DRIVE, "brokerFirm", "dedupeKey"] as const;
type Field = (typeof FIELDS)[number];
type Values = Partial<Record<Field, string | number | null>>;
interface BackupRow {
  id: string;
  before: Values;
  after: Values;
}
interface Backup {
  runId: string;
  savedAt: string;
  undoneAt?: string;
  rows: BackupRow[];
}

/** The location now points somewhere else (dropping "Not Disclosed" as a city doesn't move it). */
const moved = (r: LoadedRepair) => r.next.state !== r.deal.state || (r.next.city !== r.deal.city && !/^(?:not disclosed|undisclosed)$/i.test(r.deal.city ?? ""));

async function rowFor(r: LoadedRepair, drive: typeof computeDrive): Promise<BackupRow> {
  let next: Deal = r.next;
  if (moved(r)) {
    const none = (driveError: string): DriveResult => ({ lat: null, lng: null, driveMinutes: null, driveMiles: null, driveMethod: null, driveError });
    next = { ...next, ...(!next.state || NORTHEAST.has(next.state) ? await drive(next) : none("Outside Northeast — drive time not computed")) };
  }
  next = { ...next, dedupeKey: dedupeKey(next) };
  const changed = FIELDS.filter((f) => next[f] !== r.deal[f]);
  const take = (d: Deal) => Object.fromEntries(changed.map((f) => [f, d[f]])) as Values;
  return { id: r.deal.id, before: take(r.deal), after: take(next) };
}

export interface ApplyResult {
  runId: string;
  applied: number;
  /** Changed or picked up by someone since the list was made */
  skipped: string[];
}

/** `expected` is the number of deals the person saw in the preview: anything else means the list has changed since. */
export async function applyRepairs(expected: number, opts: { drive?: typeof computeDrive; now?: Date } = {}): Promise<ApplyResult> {
  const { repairs } = await loadRepairs();
  if (repairs.length !== expected) throw new Error(`The preview now lists ${repairs.length} deals, not ${expected}. Nothing was changed: run the preview again and check the list.`);
  const savedAt = (opts.now ?? new Date()).toISOString();
  const runId = savedAt.replace(/\D/g, "").slice(0, 14);
  const out: ApplyResult = { runId, applied: 0, skipped: [] };
  for (let i = 0; i < repairs.length; i += BATCH) {
    const part = repairs.slice(i, i + BATCH);
    const rows: BackupRow[] = [];
    for (let j = 0; j < part.length; j += 5) rows.push(...(await Promise.all(part.slice(j, j + 5).map((r) => rowFor(r, opts.drive ?? computeDrive)))));
    try {
      const done = await prisma.$transaction(async (tx) => {
        const kept: BackupRow[] = [];
        const skipped: string[] = [];
        for (const [k, row] of rows.entries()) {
          const d = part[k].deal;
          const { count } = await tx.deal.updateMany({
            where: { id: d.id, origin: "scrape", updatedAt: d.updatedAt, status: "New", movedToCimTracker: false, activity: { none: {} } },
            data: row.after as Prisma.DealUpdateManyMutationInput,
          });
          if (count) kept.push(row);
          else skipped.push(d.title);
        }
        const backup: Backup = { runId, savedAt, rows: kept };
        if (kept.length) await tx.appMeta.create({ data: { key: `${PREFIX}${runId}.${String(i / BATCH).padStart(3, "0")}`, value: JSON.stringify(backup) } });
        return { kept: kept.length, skipped };
      }, TX);
      out.applied += done.kept;
      out.skipped.push(...done.skipped);
    } catch (e) {
      throw new Error(`Stopped after ${out.applied} of ${repairs.length} deals (run ${runId}, can be undone); the rest are unchanged. ${(e as Error).message}`);
    }
  }
  return out;
}

export interface UndoResult {
  restored: number;
  /** Fields somebody or something changed after the repair: left as they are now */
  kept: { title: string; fields: string[] }[];
  /** Deals deleted since the repair */
  missing: number;
}

/** Puts back every value a run replaced, unless that value has been changed again since. */
export async function undoRepairs(runId: string): Promise<UndoResult> {
  const saved = /^\d{14}$/.test(runId) ? await prisma.appMeta.findMany({ where: { key: { startsWith: `${PREFIX}${runId}.` } }, orderBy: { key: "asc" } }) : [];
  if (!saved.length) throw new Error(`No repair run "${runId}" on record.`);
  const out: UndoResult = { restored: 0, kept: [], missing: 0 };
  for (const s of saved) {
    const backup = JSON.parse(s.value) as Backup;
    if (backup.undoneAt) continue;
    const part = await prisma.$transaction(async (tx) => {
      const r: UndoResult = { restored: 0, kept: [], missing: 0 };
      const now = new Map((await tx.deal.findMany({ where: { id: { in: backup.rows.map((x) => x.id) } } })).map((d) => [d.id, d]));
      for (const { id, before, after } of backup.rows) {
        const d = now.get(id);
        if (!d) {
          r.missing++;
          continue;
        }
        const changed = Object.keys(after) as Field[];
        const same = (f: Field) => d[f] === after[f];
        // a location and its drive time go back together or not at all
        const group: Field[] = [...PLACE, ...DRIVE];
        const placeSame = changed.filter((f) => group.includes(f)).every(same);
        const back = changed.filter((f) => f !== "dedupeKey" && (group.includes(f) ? placeSame : same(f)));
        const kept = changed.filter((f) => f !== "dedupeKey" && !back.includes(f));
        if (kept.length) r.kept.push({ title: d.title, fields: kept });
        if (!back.length) continue;
        const data = Object.fromEntries(back.map((f) => [f, before[f] ?? null])) as Partial<Deal>;
        const key = kept.length || !changed.includes("dedupeKey") ? dedupeKey({ ...d, ...data }) : before.dedupeKey;
        await tx.deal.update({ where: { id }, data: { ...data, ...(changed.includes("dedupeKey") ? { dedupeKey: key as string | null } : {}) } as Prisma.DealUpdateInput });
        r.restored++;
      }
      await tx.appMeta.update({ where: { key: s.key }, data: { value: JSON.stringify({ ...backup, undoneAt: new Date().toISOString() }) } });
      return r;
    }, TX);
    out.restored += part.restored;
    out.missing += part.missing;
    out.kept.push(...part.kept);
  }
  return out;
}

export async function repairRuns(): Promise<{ runId: string; savedAt: string; deals: number; undone: boolean }[]> {
  const runs = new Map<string, { runId: string; savedAt: string; deals: number; undone: boolean }>();
  for (const s of await prisma.appMeta.findMany({ where: { key: { startsWith: PREFIX } }, orderBy: { key: "asc" } })) {
    const b = JSON.parse(s.value) as Backup;
    const r = runs.get(b.runId) ?? { runId: b.runId, savedAt: b.savedAt, deals: 0, undone: true };
    runs.set(b.runId, { ...r, deals: r.deals + b.rows.length, undone: r.undone && Boolean(b.undoneAt) });
  }
  return [...runs.values()];
}
