"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { BriefcaseBusiness, ChevronsLeft, ChevronsRight, Globe, KeyRound, LogOut, Mail, Menu, ScrollText, Target, UsersRound, X } from "lucide-react";
import { cx } from "@/lib/format";

const NAV = [
  { href: "/", label: "Deal Pipeline", icon: BriefcaseBusiness },
  { href: "/email", label: "Email Dealflow", icon: Mail, badge: "email" as const },
  { href: "/directory", label: "Source Directory", icon: Globe, badge: "sources" as const },
  { href: "/mandate", label: "Mandate & Keywords", icon: Target },
  { href: "/sources", label: "Credentials Vault", icon: KeyRound },
  { href: "/contacts", label: "Broker Contacts", icon: UsersRound },
  { href: "/logs", label: "Refresh Logs", icon: ScrollText },
];

/** Desktop: collapsible rail (state persisted in localStorage). Mobile (< 768px): top bar + slide-over menu. */
export function Sidebar({ user, activeSources, newEmailDeals }: { user: string; activeSources: number | null; newEmailDeals: number | null }) {
  const path = usePathname();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [closing, setClosing] = useState(false);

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

  const closeMobile = () => {
    setClosing(true);
    setTimeout(() => {
      setMobileOpen(false);
      setClosing(false);
    }, 240);
  };

  // close the slide-over after navigating
  useEffect(() => {
    setMobileOpen(false);
    setClosing(false);
  }, [path]);

  useEffect(() => {
    if (!mobileOpen) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && closeMobile();
    document.addEventListener("keydown", k);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", k);
      document.body.style.overflow = prev;
    };
  }, [mobileOpen]);

  if (path === "/login") return null;

  return (
    <>
      {/* ── Mobile top bar ── */}
      <header className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-line bg-white/90 px-4 backdrop-blur md:hidden">
        <Link href="/" className="flex items-center gap-2.5">
          <LogoMark />
          <Wordmark />
        </Link>
        <button onClick={() => setMobileOpen(true)} className="press rounded-md p-2 text-ink-2 hover:bg-line-2" aria-label="Open menu" aria-expanded={mobileOpen}>
          <Menu size={20} />
        </button>
      </header>

      {mobileOpen && (
        <div className="fixed inset-0 z-[60] md:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className={cx("absolute inset-0 bg-ink/25 backdrop-blur-[2px]", closing ? "fade-out" : "fade-in")} onClick={closeMobile} />
          <aside className={cx("absolute inset-y-0 left-0 flex w-[min(84vw,300px)] flex-col bg-white shadow-[0_24px_64px_-16px_rgba(15,23,42,0.45)] transition-transform duration-[240ms] ease-spring", closing ? "-translate-x-full" : "nav-in")}>
            <div className="flex h-14 items-center justify-between border-b border-line px-4">
              <div className="flex items-center gap-2.5">
                <LogoMark />
                <Wordmark />
              </div>
              <button onClick={closeMobile} className="rounded-md p-2 text-muted hover:bg-line-2 hover:text-ink" aria-label="Close menu">
                <X size={18} />
              </button>
            </div>
            <NavLinks path={path} collapsed={false} large activeSources={activeSources} newEmailDeals={newEmailDeals} />
            <Mandate />
            <SignOut user={user} collapsed={false} />
          </aside>
        </div>
      )}

      {/* ── Desktop rail ── */}
      <aside className={cx("sticky top-0 hidden h-screen shrink-0 flex-col overflow-hidden border-r border-line bg-white/95 backdrop-blur transition-[width] duration-300 ease-spring md:flex", collapsed ? "w-[64px]" : "w-[256px]")}>
        <div className={cx("flex h-16 shrink-0 items-center border-b border-line transition-[padding] duration-300 ease-spring", collapsed ? "px-[19px]" : "gap-2.5 px-5")}>
          <LogoMark />
          <div className={cx("whitespace-nowrap transition-opacity duration-200", collapsed ? "pointer-events-none opacity-0" : "opacity-100")}>
            <Wordmark />
          </div>
        </div>

        <NavLinks path={path} collapsed={collapsed} activeSources={activeSources} newEmailDeals={newEmailDeals} />

        {!collapsed && <Mandate />}
        <SignOut user={user} collapsed={collapsed} />
        <button
          onClick={toggle}
          className="flex h-10 shrink-0 items-center justify-center gap-2 border-t border-line text-[12px] text-muted transition-colors hover:bg-alabaster hover:text-ink"
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? <ChevronsRight size={15} /> : <><ChevronsLeft size={15} /> Collapse</>}
        </button>
      </aside>
    </>
  );
}

function NavLinks({ path, collapsed, large, activeSources, newEmailDeals }: { path: string; collapsed: boolean; large?: boolean; activeSources: number | null; newEmailDeals: number | null }) {
  return (
    <nav className="flex-1 space-y-0.5 p-2.5">
      {NAV.map(({ href, label, icon: Icon, ...rest }) => {
        const kind = "badge" in rest ? rest.badge : null;
        const badge = kind === "sources" ? activeSources : kind === "email" && newEmailDeals ? newEmailDeals : null;
        const active = href === "/" ? path === "/" : path.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            title={collapsed ? `${label}${badge != null ? ` · ${badge} ${kind === "email" ? "new" : "active"}` : ""}` : undefined}
            className={cx(
              "group relative flex items-center gap-2.5 overflow-hidden whitespace-nowrap rounded-md transition-colors duration-200",
              large ? "px-3 py-3 text-[14px]" : "px-[13px] py-2 text-[13px]",
              active ? "bg-gold-soft font-medium text-ink" : "text-ink-2 hover:bg-line-2 hover:text-ink",
            )}
          >
            <span className={cx("absolute inset-y-1.5 left-0 w-[2px] rounded-full bg-gold transition-transform duration-300 ease-spring", active ? "scale-y-100" : "scale-y-0")} />
            <span className="relative shrink-0">
              <Icon size={16} strokeWidth={1.75} className={active ? "text-gold-deep" : "text-muted group-hover:text-ink-2"} />
              {badge != null && collapsed && <span className="absolute -right-1.5 -top-1.5 h-2 w-2 rounded-full border border-white bg-gold" />}
            </span>
            <span className={cx("flex-1 truncate transition-opacity duration-200", collapsed ? "opacity-0" : "opacity-100")}>{label}</span>
            {badge != null && !collapsed && (
              kind === "email" ? (
                <span className="num shrink-0 rounded-full bg-gold px-1.5 py-px text-[10.5px] font-semibold leading-4 text-white" title="New Strong / Partial Fit deal emails">
                  {badge > 99 ? "99+" : badge} new
                </span>
              ) : (
                <span className="num shrink-0 rounded-full border border-gold-line bg-gold-soft px-1.5 py-px text-[10.5px] font-medium leading-4 text-gold-deep" title="Websites included in Refresh Deal Feed">
                  {badge} Active
                </span>
              )
            )}
          </Link>
        );
      })}
    </nav>
  );
}

function Mandate() {
  return (
    <div className="fade-in mx-3 mb-3 rounded-md border border-line bg-alabaster p-3 text-[11px] leading-[1.45] text-muted">
      <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-gold-deep">2026 Mandate</div>
      <div className="num">$1M–$15M EBITDA · 10%+ margin</div>
      <div>NY · NJ · CT · PA · MA</div>
      <div className="num">≤120 min or 60 mi of Great Neck</div>
      <div>Healthcare · Prof. Services · Home Services · T&amp;L</div>
    </div>
  );
}

function SignOut({ user, collapsed }: { user: string; collapsed: boolean }) {
  return (
    <form action="/api/auth/logout" method="post" className={cx("flex shrink-0 items-center border-t border-line", collapsed ? "justify-center py-2" : "justify-between gap-2 px-4 py-2.5")}>
      {!collapsed && (
        <div className="min-w-0 leading-tight">
          <div className="text-[10px] uppercase tracking-[0.12em] text-faint">Signed in</div>
          <div className="truncate text-[12.5px] font-medium text-ink" title={user}>{user}</div>
        </div>
      )}
      <button type="submit" title="Sign out" className="rounded p-1.5 text-muted hover:bg-line-2 hover:text-ink" aria-label="Sign out">
        <LogOut size={15} />
      </button>
    </form>
  );
}

function Wordmark() {
  return (
    <div className="leading-tight">
      <div className="font-serif text-[17px] font-medium tracking-tight text-ink">Legacy</div>
      <div className="text-[10px] font-medium uppercase tracking-[0.16em] text-muted">Capital Partners</div>
    </div>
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
