"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { BriefcaseBusiness, FileUp, Flame, Globe, LayoutDashboard, ListChecks, Mail, MapPinned, Menu, ScrollText, Sparkles, X } from "lucide-react";
import { cx } from "@/lib/format";
import { ThemeToggle } from "@/components/Theme";
import { PortalSwitch, SignOut } from "@/components/Sidebar";
import { VpMark, VpWordmark } from "./VpBrand";
import { VpPlaybookButton } from "./VpPlaybook";

export type VpCounts = { fresh: number; hot: number; openItems: number; email: number };
type BadgeKey = keyof VpCounts;

const NAV: { href: string; label: string; icon: typeof Flame; badge?: BadgeKey }[] = [
  { href: "/vp", label: "Summary", icon: LayoutDashboard },
  { href: "/vp/fresh", label: "Fresh Dealflow", icon: Sparkles, badge: "fresh" },
  { href: "/vp/deals", label: "Deal Pipeline", icon: BriefcaseBusiness },
  { href: "/vp/hot", label: "Hot Deals", icon: Flame, badge: "hot" },
  { href: "/vp/email", label: "Email Dealflow", icon: Mail, badge: "email" },
  { href: "/vp/submarkets", label: "Submarket Analysis", icon: MapPinned },
  { href: "/vp/open-items", label: "Open Items", icon: ListChecks, badge: "openItems" },
  { href: "/vp/sources", label: "Source Directory", icon: Globe },
  { href: "/vp/logs", label: "Refresh Logs", icon: ScrollText },
  { href: "/vp/import", label: "Import Master", icon: FileUp },
];

/** Value Partners sidebar. Desktop: fixed 224px column. Mobile: top bar + slide-over. */
export function VpSidebar({ user, counts, canSwitch }: { user: string; counts: VpCounts; canSwitch: boolean }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);

  const nav = (large: boolean) => (
    <nav className="scroll-thin flex-1 space-y-0.5 overflow-y-auto p-2.5">
      {NAV.map(({ href, label, icon: Icon, badge }) => {
        const active = href === "/vp" ? path === "/vp" : path.startsWith(href);
        const n = badge ? counts[badge] : 0;
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cx(
              "group relative flex items-center gap-2.5 overflow-hidden whitespace-nowrap rounded-md transition-colors duration-200",
              large ? "px-3 py-3 text-[14px]" : "px-[13px] py-2 text-[13px]",
              active ? "bg-accent-soft font-medium text-ink" : "text-ink-2 hover:bg-line-2 hover:text-ink",
            )}
          >
            <span className={cx("absolute inset-y-1.5 left-0 w-[2px] rounded-full bg-accent transition-transform duration-300", active ? "scale-y-100" : "scale-y-0")} />
            <Icon size={16} strokeWidth={1.75} className={active ? "text-accent-deep" : "text-muted group-hover:text-ink-2"} />
            <span className="flex-1 truncate">{label}</span>
            {n > 0 && (
              <span
                className={cx("num shrink-0 rounded-full px-1.5 py-px text-[10.5px] font-semibold leading-4", badge === "hot" ? "bg-neg text-white" : "bg-accent text-on-accent")}
                title={badge === "fresh" ? "Unreviewed (New / Screening) deals" : badge === "hot" ? "HOT deals" : badge === "email" ? "New deal emails (not Out of Box)" : "Open items not done"}
              >
                {n > 99 ? "99+" : n}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );

  const footer = (
    <>
      <div className="shrink-0 border-t border-line px-3 py-2">
        <VpPlaybookButton />
      </div>
      {canSwitch && <PortalSwitch current="VP" collapsed={false} />}
      <SignOut user={user} collapsed={false} action="/api/auth/logout?portal=vp" />
    </>
  );

  return (
    <>
      <header className="reveal-side sticky top-0 z-40 flex h-14 items-center justify-between border-b border-line bg-surface px-4 md:hidden">
        <Link href="/vp" className="flex items-center gap-2.5">
          <VpMark />
          <VpWordmark />
        </Link>
        <div className="flex items-center gap-1.5">
          <ThemeToggle />
          <button onClick={() => setOpen(true)} className="press rounded-md p-2 text-ink-2 hover:bg-line-2" aria-label="Open menu" aria-expanded={open}>
            <Menu size={20} />
          </button>
        </div>
      </header>
      {open && (
        <div className="fixed inset-0 z-[60] md:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="fade-in absolute inset-0 bg-scrim" onClick={() => setOpen(false)} />
          <aside className="nav-in absolute inset-y-0 left-0 flex w-[min(84vw,300px)] flex-col bg-surface">
            <div className="flex h-14 items-center justify-between border-b border-line px-4">
              <div className="flex items-center gap-2.5">
                <VpMark />
                <VpWordmark />
              </div>
              <button onClick={() => setOpen(false)} className="rounded-md p-2 text-muted hover:bg-line-2 hover:text-ink" aria-label="Close menu">
                <X size={18} />
              </button>
            </div>
            {nav(true)}
            {footer}
          </aside>
        </div>
      )}
      <aside className="reveal-side sticky top-0 hidden h-screen w-[224px] shrink-0 flex-col border-r border-line bg-surface md:flex">
        <div className="flex h-16 shrink-0 items-center gap-2.5 border-b border-line pl-4 pr-3">
          <Link href="/vp" className="flex min-w-0 items-center gap-2.5" aria-label="VP Summary — home">
            <VpMark />
            <VpWordmark />
          </Link>
        </div>
        {nav(false)}
        <div className="px-4 pb-2 text-[10.5px] leading-snug text-faint">Value Partners · Great Neck, NY</div>
        {footer}
      </aside>
    </>
  );
}
