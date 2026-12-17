"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowLeftRight, BriefcaseBusiness, Globe, Sparkles, KeyRound, LogOut, Mail, Menu, PanelLeftClose, PanelLeftOpen, ScrollText, Target, UsersRound, X } from "lucide-react";
import { cx } from "@/lib/format";
import { ThemeToggle } from "./Theme";

const NAV = [
  { href: "/", label: "Deal Pipeline", icon: BriefcaseBusiness },
  { href: "/fresh", label: "Fresh Dealflow", icon: Sparkles, badge: "fresh" as const },
  { href: "/email", label: "Email Dealflow", icon: Mail, badge: "email" as const },
  { href: "/directory", label: "Source Directory", icon: Globe, badge: "sources" as const },
  { href: "/mandate", label: "Mandate & Keywords", icon: Target },
  { href: "/sources", label: "Credentials Vault", icon: KeyRound },
  { href: "/contacts", label: "Broker Contacts", icon: UsersRound },
  { href: "/logs", label: "Refresh Logs", icon: ScrollText },
];

/**
 * Sidebar "N new" Email Dealflow badge: the email page dispatches this (detail = count) after promotes, dismisses and
 * scans, so the badge updates in place instead of a full router.refresh() re-running the server layout + page queries.
 */
export const EMAIL_BADGE_EVENT = "lcp:email-badge";
/** Same for the Fresh Dealflow badge (detail = unreviewed deals from the last 48 h). */
export const FRESH_BADGE_EVENT = "lcp:fresh-badge";

/**
 * Desktop: collapsible sidebar — the collapse / expand button sits at the top beside the logo; collapsed, it becomes a
 * 68px icon rail with hover tooltips. State persisted in localStorage. Mobile (< 768px): top bar + slide-over menu.
 */
export function Sidebar({ user, activeSources, newEmailDeals: serverEmailDeals, freshDeals: serverFresh, canSwitch = false }: { user: string; activeSources: number | null; newEmailDeals: number | null; freshDeals: number | null; canSwitch?: boolean }) {
  const [liveFresh, setLiveFresh] = useState<number | null>(null);
  useEffect(() => setLiveFresh(null), [serverFresh]);
  useEffect(() => {
    const on = (e: Event) => setLiveFresh((e as CustomEvent<number>).detail);
    window.addEventListener(FRESH_BADGE_EVENT, on);
    return () => window.removeEventListener(FRESH_BADGE_EVENT, on);
  }, []);
  const freshDeals = liveFresh ?? serverFresh;
  const path = usePathname();
  const [liveEmailDeals, setLiveEmailDeals] = useState<number | null>(null);
  useEffect(() => setLiveEmailDeals(null), [serverEmailDeals]); // a fresh server value wins
  useEffect(() => {
    const on = (e: Event) => setLiveEmailDeals((e as CustomEvent<number>).detail);
    window.addEventListener(EMAIL_BADGE_EVENT, on);
    return () => window.removeEventListener(EMAIL_BADGE_EVENT, on);
  }, []);
  const newEmailDeals = liveEmailDeals ?? serverEmailDeals;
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

  if (path.startsWith("/login")) return null;

  return (
    <>
      {/* ── Mobile top bar ── */}
      <header className="reveal-side sticky top-0 z-40 flex h-14 items-center justify-between border-b border-line bg-surface px-4 md:hidden">
        <Link href="/" className="flex items-center gap-2.5">
          <LogoMark />
          <Wordmark />
        </Link>
        <div className="flex items-center gap-1.5">
          <ThemeToggle />
          <button onClick={() => setMobileOpen(true)} className="press rounded-md p-2 text-ink-2 hover:bg-line-2" aria-label="Open menu" aria-expanded={mobileOpen}>
            <Menu size={20} />
          </button>
        </div>
      </header>

      {mobileOpen && (
        <div className="fixed inset-0 z-[60] md:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className={cx("absolute inset-0 bg-scrim backdrop-blur-[2px]", closing ? "fade-out" : "fade-in")} onClick={closeMobile} />
          <aside className={cx("absolute inset-y-0 left-0 flex w-[min(84vw,300px)] flex-col bg-surface shadow-[0_24px_64px_-16px_rgba(15,23,42,0.45)] transition-transform duration-[240ms] ease-spring", closing ? "-translate-x-full" : "nav-in")}>
            <div className="flex h-14 items-center justify-between border-b border-line px-4">
              <div className="flex items-center gap-2.5">
                <LogoMark />
                <Wordmark />
              </div>
              <button onClick={closeMobile} className="rounded-md p-2 text-muted hover:bg-line-2 hover:text-ink" aria-label="Close menu">
                <X size={18} />
              </button>
            </div>
            <NavLinks path={path} collapsed={false} large activeSources={activeSources} newEmailDeals={newEmailDeals} freshDeals={freshDeals} />
            {canSwitch && <PortalSwitch current="LCP" collapsed={false} />}
            <SignOut user={user} collapsed={false} />
          </aside>
        </div>
      )}

      {/* ── Desktop sidebar / icon rail ── */}
      <aside
        className={cx(
          "reveal-side sticky top-0 hidden h-screen shrink-0 flex-col border-r border-line bg-surface transition-[width] duration-300 ease-spring md:flex",
          collapsed ? "w-[68px] overflow-visible" : "w-[224px] overflow-hidden",
        )}
      >
        <div className={cx("flex shrink-0 border-b border-line", collapsed ? "flex-col items-center gap-2 py-3" : "h-16 items-center gap-1.5 pl-4 pr-3")}>
          <Link href="/" className={cx("flex min-w-0 items-center gap-2.5", !collapsed && "mr-auto")} aria-label="Deal Pipeline — home">
            <LogoMark />
            {!collapsed && (
              <span className="fade-in whitespace-nowrap">
                <Wordmark />
              </span>
            )}
          </Link>
          {/* no theme toggle here when expanded: every page header already carries one, and the narrower rail needs the room */}
          <RailTip label={collapsed ? "Expand sidebar" : null}>
            <button
              type="button"
              onClick={toggle}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!collapsed}
              title={collapsed ? undefined : "Collapse sidebar"}
              className="press inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-line bg-surface text-muted transition-colors hover:border-line-strong hover:text-ink"
            >
              {collapsed ? <PanelLeftOpen size={15} strokeWidth={1.75} /> : <PanelLeftClose size={15} strokeWidth={1.75} />}
            </button>
          </RailTip>
        </div>

        <NavLinks path={path} collapsed={collapsed} activeSources={activeSources} newEmailDeals={newEmailDeals} freshDeals={freshDeals} />

        {collapsed && (
          <div className="flex justify-center pb-2">
            <RailTip label="Toggle light / dark mode">
              <ThemeToggle />
            </RailTip>
          </div>
        )}
        {canSwitch && <PortalSwitch current="LCP" collapsed={collapsed} />}
        <SignOut user={user} collapsed={collapsed} />
      </aside>
    </>
  );
}

function NavLinks({ path, collapsed, large, activeSources, newEmailDeals, freshDeals }: { path: string; collapsed: boolean; large?: boolean; activeSources: number | null; newEmailDeals: number | null; freshDeals: number | null }) {
  return (
    <nav className={cx("flex-1 space-y-0.5", collapsed ? "px-2.5 py-3" : "p-2.5")}>
      {NAV.map(({ href, label, icon: Icon, ...rest }) => {
        const kind = "badge" in rest ? rest.badge : null;
        const badge = kind === "sources" ? activeSources : kind === "email" && newEmailDeals ? newEmailDeals : kind === "fresh" && freshDeals ? freshDeals : null;
        const active = href === "/" ? path === "/" : path.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-label={collapsed ? label : undefined}
            aria-current={active ? "page" : undefined}
            className={cx(
              "group relative flex items-center gap-2.5 whitespace-nowrap rounded-md transition-colors duration-200",
              collapsed ? "justify-center px-0 py-2.5" : "overflow-hidden",
              !collapsed && (large ? "px-3 py-3 text-[14px]" : "px-[13px] py-2 text-[13px]"),
              active ? "bg-accent-soft font-medium text-ink" : "text-ink-2 hover:bg-line-2 hover:text-ink",
            )}
          >
            <span className={cx("absolute inset-y-1.5 left-0 w-[2px] rounded-full bg-accent transition-transform duration-300 ease-spring", active ? "scale-y-100" : "scale-y-0")} />
            <span className="relative shrink-0">
              <Icon size={16} strokeWidth={1.75} className={active ? "text-accent-deep" : "text-muted group-hover:text-ink-2"} />
              {badge != null && collapsed && <span className="absolute -right-1.5 -top-1.5 h-2 w-2 rounded-full border border-surface bg-accent" />}
            </span>
            {collapsed ? (
              <Tip>
                {label}
                {badge != null && <span className="num ml-1.5 text-faint">· {badge} {kind === "sources" ? "active" : "new"}</span>}
              </Tip>
            ) : (
              <span className="fade-in flex-1 truncate">{label}</span>
            )}
            {badge != null && !collapsed && (
              kind !== "sources" ? (
                <span className="num shrink-0 rounded-full bg-accent px-1.5 py-px text-[10.5px] font-semibold leading-4 text-on-accent" title={kind === "fresh" ? "Unreviewed deals added in the last 48 hours" : "New Strong / Partial Fit deal emails"}>
                  {badge > 99 ? "99+" : badge} new
                </span>
              ) : (
                <span className="num shrink-0 rounded-full border border-accent-line bg-accent-soft px-1.5 py-px text-[10.5px] font-medium leading-4 text-accent-deep" title={`${badge} active websites included in Refresh Deal Feed`}>
                  {badge}
                </span>
              )
            )}
          </Link>
        );
      })}
    </nav>
  );
}

/** Portal switcher (LCP | Value Partners) in the sidebar footer — shown to users whose portal scope is BOTH. */
export function PortalSwitch({ current, collapsed }: { current: "LCP" | "VP"; collapsed: boolean }) {
  const other = current === "LCP" ? { href: "/vp", label: "Value Partners" } : { href: "/", label: "LCP" };
  if (collapsed) {
    return (
      <div className="flex shrink-0 justify-center border-t border-line py-2">
        <RailTip label={`Switch to ${other.label}`}>
          <Link href={other.href} aria-label={`Switch to ${other.label}`} className="rounded-md p-1.5 text-muted hover:bg-line-2 hover:text-ink">
            <ArrowLeftRight size={14} strokeWidth={1.75} />
          </Link>
        </RailTip>
      </div>
    );
  }
  const opts = [
    { key: "LCP", href: "/", label: "LCP" },
    { key: "VP", href: "/vp", label: "Value Partners" },
  ] as const;
  return (
    <div className="shrink-0 border-t border-line px-3 py-2">
      <div role="tablist" aria-label="Portal" className="flex h-7 items-center rounded-md border border-line bg-alabaster p-0.5 text-[11.5px]">
        {opts.map((o) => (
          <Link
            key={o.key}
            href={o.href}
            role="tab"
            aria-selected={current === o.key}
            className={cx("flex h-full flex-1 items-center justify-center rounded px-2 transition-colors", current === o.key ? "bg-surface font-medium text-ink shadow-[0_0_0_1px_var(--color-line)]" : "text-muted hover:text-ink")}
          >
            {o.label}
          </Link>
        ))}
      </div>
    </div>
  );
}

export function SignOut({ user, collapsed, action = "/api/auth/logout" }: { user: string; collapsed: boolean; action?: string }) {
  return (
    <form action={action} method="post" className={cx("flex shrink-0 items-center border-t border-line", collapsed ? "justify-center py-2" : "justify-between gap-2 px-4 py-2.5")}>
      {!collapsed && (
        <div className="min-w-0 leading-tight">
          <div className="text-[10px] uppercase tracking-[0.12em] text-faint">Signed in</div>
          <div className="truncate text-[12.5px] font-medium text-ink" title={user}>{user}</div>
        </div>
      )}
      <RailTip label={collapsed ? `Sign out · ${user}` : null}>
        <button type="submit" title={collapsed ? undefined : "Sign out"} className="rounded p-1.5 text-muted hover:bg-line-2 hover:text-ink" aria-label="Sign out">
          <LogOut size={15} />
        </button>
      </RailTip>
    </form>
  );
}

/** Tooltip bubble to the right of a rail item; shown on hover / keyboard focus of the enclosing `.group`. */
export function Tip({ children }: { children: React.ReactNode }) {
  return (
    <span
      role="tooltip"
      className="pointer-events-none absolute left-full top-1/2 z-50 ml-3 -translate-x-1 -translate-y-1/2 whitespace-nowrap rounded-md border border-line bg-ink px-2.5 py-1 text-[12px] font-medium text-on-accent opacity-0 shadow-[0_8px_24px_-12px_rgb(0_0_0/0.45)] transition-[opacity,transform] duration-150 group-hover:translate-x-0 group-hover:opacity-100 group-focus-within:translate-x-0 group-focus-within:opacity-100"
    >
      {children}
    </span>
  );
}

export function RailTip({ label, children }: { label: string | null; children: React.ReactNode }) {
  if (!label) return <>{children}</>;
  return (
    <span className="group relative inline-flex">
      {children}
      <Tip>{label}</Tip>
    </span>
  );
}

function Wordmark() {
  return (
    <div className="leading-tight">
      <div className="font-serif text-[17px] font-medium tracking-tight text-ink">Legacy</div>
      <div className="text-[9.5px] font-medium uppercase tracking-[0.14em] text-muted">Capital Partners</div>
    </div>
  );
}

function LogoMark() {
  return (
    <svg width="26" height="28" viewBox="0 0 26 28" aria-hidden className="shrink-0 text-logo">
      <rect x="1" y="0" width="7" height="22" fill="currentColor" />
      <rect x="1" y="22" width="7" height="6" className="fill-faint" />
      <path d="M10 28 V22 H18 a7 6 0 0 1 7 6 Z" fill="currentColor" />
    </svg>
  );
}
