/** VP-only key/value state (VpMeta). Server-only. */
import { prisma } from "@/lib/db";

export async function readVpMeta<T>(key: string): Promise<T | null> {
  const row = await prisma.vpMeta.findUnique({ where: { key } });
  try {
    return row ? (JSON.parse(row.value) as T) : null;
  } catch {
    return null;
  }
}
export const writeVpMeta = (key: string, v: unknown) => prisma.vpMeta.upsert({ where: { key }, create: { key, value: JSON.stringify(v) }, update: { value: JSON.stringify(v) } });

/** Lease lock: true when acquired. Expired leases are taken over atomically. */
export async function acquireVpLock(key: string, ms: number): Promise<boolean> {
  const until = new Date(Date.now() + ms).toISOString();
  try {
    await prisma.vpMeta.create({ data: { key, value: until } });
    return true;
  } catch {
    const row = await prisma.vpMeta.findUnique({ where: { key } });
    if (!row || row.value > new Date().toISOString()) return false;
    return (await prisma.vpMeta.updateMany({ where: { key, value: row.value }, data: { value: until } })).count === 1;
  }
}
export const releaseVpLock = (key: string) => prisma.vpMeta.delete({ where: { key } }).catch(() => undefined);
