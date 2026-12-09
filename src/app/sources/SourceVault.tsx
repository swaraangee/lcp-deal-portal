"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ClipboardPaste, Eye, EyeOff, ExternalLink, Lock, Rocket, Search } from "lucide-react";
import type { SourceDTO } from "@/lib/types";
import { FIT_TIERS } from "@/lib/sources";
import { cx, fmtDateTime } from "@/lib/format";
import { Chip, CopyButton, PageHeader, Toggle } from "@/components/ui";

const TIER_TONE: Record<string, "gold" | "ink" | "default" | "faint"> = {
  "Core / Direct Fit": "gold",
  "Core / Regional": "gold",
  "Core / Relationship": "gold",
  "Sector Specialist": "ink",
  Secondary: "default",
  Evaluate: "default",
  "Directory Only": "faint",
  "Out of Mandate": "faint",
};
const FEEDS = ["Daily Core Feed", "Weekly Broad Sweep", "Directory Only", "Out of Mandate"];

export function SourceVault({ sources }: { sources: SourceDTO[] }) {
  const [q, setQ] = useState("");
  const [tier, setTier] = useState<string | null>(null);
  const [feed, setFeed] = useState<string | null>(null);
  const [gatedOnly, setGatedOnly] = useState(false);
  const [credsOnly, setCredsOnly] = useState(false);
  const [autoOnly, setAutoOnly] = useState(false);

  const filtered = useMemo(
    () =>
      sources.filter((s) => {
        if (tier && s.fitTier !== tier) return false;
        if (feed && s.feedTier !== feed) return false;
        if (gatedOnly && !s.isGated) return false;
        if (credsOnly && !s.password && !s.loginEmail) return false;
        if (autoOnly && !s.scraperKey) return false;
        if (q) {
          const hay = [s.name, s.category, s.regionFocus, s.notes, s.fitRationale, s.existingContact, s.url].join(" ").toLowerCase();
          if (!q.toLowerCase().split(/\s+/).every((w) => hay.includes(w))) return false;
        }
        return true;
      }),
    [sources, q, tier, feed, gatedOnly, credsOnly, autoOnly],
  );

  const grouped = FIT_TIERS.map((t) => ({ tier: t, items: filtered.filter((s) => s.fitTier === t) })).filter((g) => g.items.length);
  const withCreds = sources.filter((s) => s.password).length;
  const auto = sources.filter((s) => s.scraperKey).length;
  const blocked = sources.filter((s) => /Blocks automated access/.test(s.notes ?? "")).length;

  return (
    <div>
      <PageHeader
        title="Credentials Vault"
        subtitle={
          <span className="num">
            {sources.length} sources · <b className="font-medium text-ink-2">{auto} auto-scraped</b> on every refresh · {blocked} block automated access (use saved-search alerts + Quick Import) · {withCreds} stored logins · re-tiered against the 2026 criteria
          </span>
        }
      />

      <div className="sticky top-14 z-20 md:top-0 border-b border-line bg-surface/95 px-4 py-2.5 md:px-8 backdrop-blur">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search sources, regions, notes…" className="h-8 w-full sm:w-[260px] rounded-md border border-line bg-surface pl-8 pr-2 text-[12px] outline-none placeholder:text-faint focus:border-accent" />
          </div>
          <select value={feed ?? ""} onChange={(e) => setFeed(e.target.value || null)} className={cx("h-8 rounded-md border px-2 text-[12px] outline-none", feed ? "border-accent-line bg-accent-soft" : "border-line bg-surface")}>
            <option value="">Feed tier: All</option>
            {FEEDS.map((f) => (
              <option key={f} value={f}>{f} ({sources.filter((s) => s.feedTier === f).length})</option>
            ))}
          </select>
          <Toggle on={gatedOnly} onChange={setGatedOnly}>Gated networks</Toggle>
          <Toggle on={credsOnly} onChange={setCredsOnly}>Has credentials</Toggle>
          <Toggle on={autoOnly} onChange={setAutoOnly}>Auto-scraped</Toggle>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          <TierPill active={!tier} onClick={() => setTier(null)} label="All tiers" count={sources.length} />
          {FIT_TIERS.map((t) => (
            <TierPill key={t} active={tier === t} onClick={() => setTier(tier === t ? null : t)} label={t} count={sources.filter((s) => s.fitTier === t).length} />
          ))}
        </div>
      </div>

      <div className="space-y-6 px-4 py-5 md:px-8">
        {grouped.map((g) => (
          <section key={g.tier}>
            <h2 className="mb-2 flex items-baseline gap-2">
              <span className="font-serif text-[18px] font-medium text-ink">{g.tier}</span>
              <span className="num text-[12px] text-faint">{g.items.length}</span>
            </h2>
            <div className="rise scroll-thin overflow-x-auto rounded-xl border border-line bg-surface">
              <table className="w-full min-w-[760px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-line bg-alabaster text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted">
                    <th className="w-[26%] px-3 py-2">Source</th>
                    <th className="w-[26%] px-3 py-2">Focus &amp; 2026 rationale</th>
                    <th className="w-[12%] px-3 py-2">Feed tier</th>
                    <th className="w-[22%] px-3 py-2">Credentials</th>
                    <th className="w-[14%] px-3 py-2 text-right">Launch</th>
                  </tr>
                </thead>
                <tbody>
                  {g.items.map((s) => (
                    <SourceRow key={s.id} s={s} />
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
        {grouped.length === 0 && <div className="py-16 text-center text-[13px] text-muted">No sources match.</div>}
      </div>
    </div>
  );
}

function TierPill({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button onClick={onClick} className={cx("num rounded-full border px-2.5 py-0.5 text-[11.5px]", active ? "border-accent bg-accent-soft font-medium text-ink" : "border-line bg-surface text-muted hover:text-ink")}>
      {label} <span className="text-faint">{count}</span>
    </button>
  );
}

function SourceRow({ s }: { s: SourceDTO }) {
  const [reveal, setReveal] = useState(false);
  const [launched, setLaunched] = useState(false);
  const downgraded = s.originalFit && /core|primary/i.test(s.originalFit) && !s.fitTier.startsWith("Core");
  const upgraded = s.originalFit && /low|secondary|evaluate/i.test(s.originalFit) && s.fitTier.startsWith("Core");

  const launch = async () => {
    if (!s.url) return;
    if (s.password) {
      try {
        await navigator.clipboard.writeText(s.password);
        setLaunched(true);
        setTimeout(() => setLaunched(false), 2500);
      } catch {
        /* clipboard blocked */
      }
    }
    window.open(s.url, "_blank", "noopener,noreferrer");
  };

  return (
    <tr className="border-b border-line-2 align-top last:border-b-0 hover:bg-alabaster/60">
      <td className="px-3 py-3">
        <div className="flex items-center gap-1.5">
          {s.isGated && <Lock size={12} className="shrink-0 text-accent-deep" aria-label="Gated network" />}
          <span className="text-[13px] font-medium text-ink">{s.name}</span>
        </div>
        <div className="mt-0.5 text-[11.5px] text-muted">{s.category}</div>
        <div className="mt-1 flex flex-wrap gap-1">
          <Chip tone={TIER_TONE[s.fitTier] ?? "default"}>{s.fitTier}</Chip>
          {upgraded && <Chip tone="pos">↑ Upgraded</Chip>}
          {downgraded && <Chip tone="neg">↓ Downgraded</Chip>}
          {s.inPdf && <Chip tone="faint" title="Listed in LCP_ Tools & Resources Sean.pdf">PDF</Chip>}
          {!s.inCsv && s.inPdf && <Chip tone="faint">PDF only</Chip>}
          {!s.inCsv && !s.inPdf && <Chip tone="gold" title="Added Dec 2026 to widen coverage">New source</Chip>}
          {s.scraperKey && <Chip tone="pos" title="Listings pulled automatically on every Refresh Deal Feed">Auto-scraped</Chip>}
          {/Blocks automated access/.test(s.notes ?? "") && <Chip tone="neg" title="Site refuses automated access — use saved-search email alerts + Quick Import">Manual only</Chip>}
          {s.existingContact && <Chip tone="gold" title="Existing LCP broker relationship">{s.existingContact}</Chip>}
          {s.dealCount > 0 && (
            <Link href={`/?q=${encodeURIComponent(s.name.replace(/\s*\(.*\)$/, ""))}`} className="inline-flex">
              <Chip className="hover:border-accent">{s.dealCount} deals</Chip>
            </Link>
          )}
        </div>
      </td>
      <td className="px-3 py-3 text-[12px] leading-[1.45]">
        {s.regionFocus && <div className="text-ink-2">{s.regionFocus}</div>}
        {s.fitRationale && <div className="mt-1 text-muted">{s.fitRationale}</div>}
        {s.originalFit && <div className="mt-1 text-[11px] text-faint">Tracker fit: {s.originalFit}</div>}
        {s.notes && <div className="mt-1 text-[11px] text-faint">{s.notes}</div>}
      </td>
      <td className="px-3 py-3 text-[12px]">
        <div className={cx("font-medium", s.feedTier === "Daily Core Feed" ? "text-accent-deep" : s.feedTier === "Out of Mandate" ? "text-faint" : "text-ink-2")}>{s.feedTier}</div>
        {s.scraperKey && (
          <div className="mt-1 text-[11px] leading-tight text-faint" title={s.lastScrapeNote ?? undefined}>
            <span className={cx("mr-1 inline-block h-1.5 w-1.5 rounded-full", s.lastScrapeOk == null ? "bg-line-strong" : s.lastScrapeOk ? "bg-pos" : "bg-neg")} />
            {s.lastScrapedAt ? <span className="num">Scraped {fmtDateTime(s.lastScrapedAt)}</span> : "Auto-scraped on refresh"}
            {s.lastScrapeNote && <div className="mt-0.5 line-clamp-2">{s.lastScrapeNote}</div>}
          </div>
        )}
      </td>
      <td className="px-3 py-3 text-[12px]">
        {s.loginEmail || s.password ? (
          <div className="space-y-1">
            {s.loginEmail && (
              <div className="flex items-center gap-1">
                <span className="w-9 text-[10.5px] uppercase tracking-wide text-faint">User</span>
                <span className="truncate text-ink-2">{s.loginEmail}</span>
                <CopyButton value={s.loginEmail} label="login email" />
              </div>
            )}
            {s.password && (
              <div className="flex items-center gap-1">
                <span className="w-9 text-[10.5px] uppercase tracking-wide text-faint">Pass</span>
                <span className="num font-mono text-[12px] text-ink-2">{reveal ? s.password : "••••••••"}</span>
                <button onClick={() => setReveal((r) => !r)} className="inline-flex h-5 w-5 items-center justify-center rounded text-faint hover:bg-line-2 hover:text-ink" title={reveal ? "Hide" : "Reveal"}>
                  {reveal ? <EyeOff size={12} /> : <Eye size={12} />}
                </button>
                <CopyButton value={s.password} label="password" />
              </div>
            )}
            {s.credentialNote && <div className="text-[11px] leading-tight text-accent-deep">⚠ {s.credentialNote}</div>}
          </div>
        ) : (
          <span className="text-faint">—</span>
        )}
      </td>
      <td className="px-3 py-3 text-right">
        <div className="flex flex-col items-end gap-1">
          {s.url ? (
            <button onClick={launch} className="inline-flex h-7 items-center gap-1 rounded-md border border-line bg-surface px-2 text-[11.5px] font-medium text-ink hover:border-accent" title={s.password ? "Open site and copy password to clipboard" : "Open site"}>
              {s.password ? <Rocket size={12} className="text-accent-deep" /> : <ExternalLink size={12} />}
              {launched ? "Password copied" : s.password ? "Launch + copy pw" : "Open"}
            </button>
          ) : (
            <span className="text-[11px] text-faint">No URL</span>
          )}
          {s.isGated && (
            <Link href={`/?import=${s.id}`} className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] text-muted hover:bg-line-2 hover:text-ink">
              <ClipboardPaste size={12} /> Quick Import
            </Link>
          )}
        </div>
      </td>
    </tr>
  );
}
