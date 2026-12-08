"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { BriefcaseBusiness, ChevronsLeft, ChevronsRight, KeyRound, LogOut, ScrollText, UsersRound } from "lucide-react";
import { cx } from "@/lib/format";

const NAV = [
  { href: "/", label: "Deal Pipeline", icon: BriefcaseBusiness },
  { href: "/sources", label: "Source Directory & Vault", icon: KeyRound },
  { href: "/contacts", label: "Broker Contacts", icon: UsersRound },
  { href: "/logs", label: "Refresh Logs", icon: ScrollText },
];

export function Sidebar({ user }: { user: string }) {
  const path = usePathname();
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem("lcp.sidebar") === "1");
    } catch {
      /* storage unavailable */
    }
  }, []);
  const toggle = () => {
    setCollapsed((c) => {
      try {
        localStorage.setItem("lcp.sidebar", c ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !c;
    });
  };

  if (path === "/login") return null;

  return (
    <aside className={cx("sticky top-0 flex h-screen shrink-0 flex-col border-r border-line bg-white transition-[width] duration-200", collapsed ? "w-[60px]" : "w-[236px]")}>
      <div className={cx("flex h-16 items-center border-b border-line", collapsed ? "justify-center px-0" : "gap-2.5 px-5")}>
        <LogoMark />
        {!collapsed && (
          <div className="leading-tight">
            <div className="font-serif text-[17px] font-medium tracking-tight text-ink">Legacy</div>
            <div className="text-[10px] font-medium uppercase tracking-[0.16em] text-muted">Capital Partners</div>
          </div>
        )}
      </div>

      <nav className="flex-1 space-y-0.5 p-2.5">
        {NAV.map(({ href, label, icon: Icon }) => {
          const active = href === "/" ? path === "/" : path.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              title={collapsed ? label : undefined}
              className={cx(
                "group relative flex items-center gap-2.5 rounded-md py-2 text-[13px] transition-colors",
                collapsed ? "justify-center px-0" : "px-3",
                active ? "bg-gold-soft font-medium text-ink" : "text-ink-2 hover:bg-line-2 hover:text-ink",
              )}
            >
              {active && <span className="absolute inset-y-1.5 left-0 w-[2px] rounded-full bg-gold" />}
              <Icon size={16} strokeWidth={1.75} className={active ? "text-gold-deep" : "text-muted group-hover:text-ink-2"} />
              {!collapsed && <span className="truncate">{label}</span>}
            </Link>
          );
        })}
      </nav>

      {!collapsed && (
        <div className="mx-3 mb-3 rounded-md border border-line bg-alabaster p-3 text-[11px] leading-[1.45] text-muted">
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-gold-deep">2026 Mandate</div>
          <div className="num">$1M–$15M EBITDA · 10%+ margin</div>
          <div>NY · NJ · CT · PA · MA</div>
          <div className="num">≤120 min or 60 mi of Great Neck</div>
          <div>Healthcare · Prof. Services · Home Services · T&amp;L</div>
        </div>
      )}
      <form action="/api/auth/logout" method="post" className={cx("flex items-center border-t border-line", collapsed ? "justify-center py-2" : "justify-between px-4 py-2.5")}>
        {!collapsed && (
          <div className="min-w-0 leading-tight">
            <div className="text-[10px] uppercase tracking-[0.12em] text-faint">Signed in</div>
            <div className="truncate text-[12.5px] font-medium text-ink">{user}</div>
          </div>
        )}
        <button type="submit" title="Sign out" className="rounded p-1.5 text-muted hover:bg-line-2 hover:text-ink" aria-label="Sign out">
          <LogOut size={15} />
        </button>
      </form>
      <button onClick={toggle} className="flex h-10 items-center justify-center gap-2 border-t border-line text-[12px] text-muted hover:text-ink" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
        {collapsed ? <ChevronsRight size={15} /> : <><ChevronsLeft size={15} /> Collapse</>}
      </button>
    </aside>
  );
}

function LogoMark() {
  return (
    <svg width="26" height="28" viewBox="0 0 26 28" aria-hidden className="shrink-0">
      <rect x="1" y="0" width="7" height="22" fill="#0F172A" />
      <rect x="1" y="22" width="7" height="6" fill="#94A3B8" />
      <path d="M10 28 V22 H18 a7 6 0 0 1 7 6 Z" fill="#0F172A" />
    </svg>
  );
}
