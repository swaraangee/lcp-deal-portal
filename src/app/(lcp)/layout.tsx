import { Sidebar } from "@/components/Sidebar";
import { RevealCurtain } from "@/components/Reveal";
import { currentScope, currentUser } from "@/lib/session";
import { activeSourceCount } from "@/lib/mandate";
import { newRelevantCount } from "@/lib/email-deals";
import { freshDealCount } from "@/lib/deals";

/** Legacy Capital Partners portal shell (URLs unchanged: the (lcp) route group adds no path segment). */
export default async function LcpLayout({ children }: { children: React.ReactNode }) {
  const [user, scope, activeSources, newEmailDeals, freshDeals] = await Promise.all([currentUser(), currentScope(), activeSourceCount(), newRelevantCount(), freshDealCount()]);
  return (
    <>
      <div className="flex min-h-screen flex-col md:flex-row">
        <Sidebar user={user} activeSources={activeSources} newEmailDeals={newEmailDeals} freshDeals={freshDeals} canSwitch={scope === "BOTH"} />
        <main className="min-w-0 flex-1">{children}</main>
      </div>
      <RevealCurtain />
    </>
  );
}
