/** When the daily job should have run, and whether it did. Pure. The schedule itself is in vercel.json ("0 13 * * *"). */
const SLOT_HOUR_UTC = 13; // 8:00 AM EST
/** Vercel can start the job at any point in its hour, and it needs a few minutes to report in. */
const GRACE_MS = 75 * 60_000;
const DAY_MS = 86_400_000;

/** The latest scheduled start that should have reported in by now. */
export function lastDueSlot(now: Date): Date {
  const t = now.getTime() - GRACE_MS;
  const slot = new Date(t);
  slot.setUTCHours(SLOT_HOUR_UTC, 0, 0, 0);
  return slot.getTime() > t ? new Date(slot.getTime() - DAY_MS) : slot;
}

export interface MissedRun {
  /** The scheduled start that never happened */
  due: string;
  /** The last scheduled run that did start; null = none on record */
  lastRun: string | null;
}
export function missedRun(lastScheduledStart: string | null, now = new Date()): MissedRun | null {
  const due = lastDueSlot(now);
  if (lastScheduledStart && new Date(lastScheduledStart).getTime() >= due.getTime()) return null;
  return { due: due.toISOString(), lastRun: lastScheduledStart };
}
