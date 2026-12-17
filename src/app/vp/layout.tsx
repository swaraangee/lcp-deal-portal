import type { Metadata } from "next";
import { prisma } from "@/lib/db";
import { currentScope, currentUser } from "@/lib/session";
import { VpSidebar } from "@/components/vp/VpSidebar";
import { VpRevealCurtain } from "@/components/vp/VpBrand";

export const metadata: Metadata = { title: "Value Partners · Deal Flow", description: "Value Partners — income-producing real estate acquisitions" };

/** Value Partners portal shell: its own sidebar, theme and data (Vp* tables only). */
export default async function VpLayout({ children }: { children: React.ReactNode }) {
  const [user, scope, fresh, hot, openItems, email] = await Promise.all([
    currentUser(),
    currentScope(),
    prisma.vpDeal.count({ where: { status: { in: ["New", "Screening"] } } }).catch(() => 0),
    prisma.vpDeal.count({ where: { status: "HOT" } }).catch(() => 0),
    prisma.vpOpenItem.count({ where: { done: false } }).catch(() => 0),
    prisma.vpEmailDeal.count({ where: { status: "New", isDeal: true, mandateFit: { not: "Out of Box" } } }).catch(() => 0),
  ]);
  return (
    <div className="vp-theme min-h-screen bg-alabaster text-ink">
      <div className="flex min-h-screen flex-col md:flex-row">
        <VpSidebar user={user} counts={{ fresh, hot, openItems, email }} canSwitch={scope === "BOTH"} />
        <main className="min-w-0 flex-1">{children}</main>
      </div>
      <VpRevealCurtain />
    </div>
  );
}
