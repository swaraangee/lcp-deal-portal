"use client";

import { useMemo, useState } from "react";
import { NEUTRAL_REASONS } from "@/lib/source-failure";
import { useRouter } from "next/navigation";
import { AlertTriangle, CheckCircle2, ExternalLink, Loader2, Pencil, Plus, Search, Trash2, Wand2, X } from "lucide-react";
import { SOURCE_STATUSES, type DirectoryRow } from "@/lib/source-directory";
import { SOURCE_TIERS, SOURCE_TYPES } from "@/lib/sources";
import { cx, fmtDateTime } from "@/lib/format";
import { Button, MultiSelect, PageHeader, Segmented, toast, type Option } from "@/components/ui";

type StatusView = "all" | "active" | "paused";

export function SourceDirectory({ initial, lastRefreshed, feeds, health }: { initial: DirectoryRow[]; lastRefreshed: string | null; feeds: { name: string; lastAlert: string | null }[]; health: React.ReactNode }) {
  const router = useRouter();
  const [rows, setRows] = useState(initial);
  const [q, setQ] = useState("");
  const [view, setView] = useState<StatusView>("all");
  const [types, setTypes] = useState<string[]>([]);
  const [tiers, setTiers] = useState<string[]>([]);
  const [statuses, setStatuses] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  const [auditing, setAuditing] = useState(false);
  const [progress, setProgress] = useState("");
  const [busy, setBusy] = useState<Set<string>>(new Set());

  const counts = useMemo(() => ({ active: rows.filter((r) => r.active).length, paused: rows.filter((r) => !r.active).length }), [rows]);
  const typeOptions: Option[] = SOURCE_TYPES.map((t) => ({ value: t, label: t, count: rows.filter((r) => r.type === t).length }));
  const statusOptions: Option[] = SOURCE_STATUSES.map((t) => ({ value: t, label: t, count: rows.filter((r) => r.status === t).length }));
  const tierOptions: Option[] = SOURCE_TIERS.map((t) => ({ value: t, label: t, count: rows.filter((r) => r.tier === t).length }));

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows
      .filter((r) => (view === "active" ? r.active : view === "paused" ? !r.active : true))
      .filter((r) => !types.length || types.includes(r.type))
      .filter((r) => !tiers.length || tiers.includes(r.tier))
      .filter((r) => !statuses.length || statuses.includes(r.status))
      .filter((r) => !needle || `${r.name} ${r.url ?? ""} ${r.type} ${r.tier} ${r.notes ?? ""}`.toLowerCase().includes(needle))
      .sort((a, b) => Number(b.active) - Number(a.active) || SOURCE_STATUSES.indexOf(a.status) - SOURCE_STATUSES.indexOf(b.status) || a.name.localeCompare(b.name));
  }, [rows, q, view, types, tiers, statuses]);

  const replace = (r: DirectoryRow) => setRows((rs) => rs.map((x) => (x.id === r.id ? r : x)));

  const toggle = async (r: DirectoryRow) => {
    const next = !r.active;
    replace({ ...r, active: next }); // optimistic
    setBusy((s) => new Set(s).add(r.id));
    const res = await fetch(`/api/sources/${r.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ active: next }) });
    setBusy((s) => {
      const n = new Set(s);
      n.delete(r.id);
      return n;
    });
    if (!res.ok) {
      replace(r);
      toast("Couldn't update this source", { tone: "error" });
      return;
    }
    replace(await res.json());
    toast(next ? `${r.name} will be scanned on the next Refresh` : `${r.name} paused — skipped on Refresh`, { tone: "success", ms: 2400 });
    router.refresh(); // sidebar "N Active" badge
  };

  const audit = async () => {
    setAuditing(true);
    const tot = { tested: 0, ok: 0, emailOnly: 0, noPublic: 0, needsKey: 0, failed: 0 };
    let offset = 0;
    try {
      for (;;) {
        const res = await fetch(`/api/sources/audit?offset=${offset}&limit=6`, { method: "POST" }).catch(() => null);
        const body = res ? await res.json().catch(() => null) : null;
        if (!res?.ok || !body) { toast(`Audit stopped at ${offset} — network/server error`, { tone: "error" }); break; }
        for (const k of Object.keys(tot) as (keyof typeof tot)[]) tot[k] += body.summary[k] ?? 0;
        setRows(body.rows);
        setProgress(`Auditing ${Math.min(body.nextOffset, body.total)} / ${body.total}…`);
        if (body.done) {
          toast(`Audited ${tot.tested}: ${tot.ok} OK · ${tot.emailOnly} email-only · ${tot.noPublic} no public listings · ${tot.needsKey} need unblocker key · ${tot.failed} failed`, { tone: "success", ms: 7000 });
          break;
        }
        offset = body.nextOffset;
      }
    } finally {
      setAuditing(false);
      setProgress("");
      router.refresh();
    }
  };

  /** Runs "Fix / Auto-Find Listings Path" on every active root-only source, one at a time. */
  const fixAllRoots = async () => {
    const targets = rows.filter((r) => r.active && r.rootOnly && r.url);
    if (!targets.length) return toast("Every active source already points at a listings page", { tone: "success" });
    setAuditing(true);
    let fixed = 0;
    try {
      for (const [i, r] of targets.entries()) {
        setProgress(`Auto-finding ${i + 1} / ${targets.length}: ${r.name}`);
        const res = await fetch(`/api/sources/${r.id}/find-path`, { method: "POST" }).catch(() => null);
        const body = res?.ok ? await res.json().catch(() => null) : null;
        if (body?.row) replace(body.row);
        if (body?.url) fixed++;
      }
      toast(`Auto-find: ${fixed} of ${targets.length} root-only sources now point at their listings page`, { tone: fixed ? "success" : "error", ms: 7000 });
    } finally {
      setAuditing(false);
      setProgress("");
      router.refresh();
    }
  };

  const remove = async (r: DirectoryRow) => {
    if (!confirm(`Remove "${r.name}" from the directory? Deals already found keep their data.`)) return;
    const res = await fetch(`/api/sources/${r.id}`, { method: "DELETE" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return toast(body.error ?? "Couldn't remove", { tone: "error" });
    setRows((rs) => rs.filter((x) => x.id !== r.id));
    toast(`${r.name} removed`);
    router.refresh();
  };

  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader
        title="Source Directory"
        subtitle={
          <span className="num">
            Every broker firm and listing site Refresh Deal Feed can scan · <span className="font-medium text-ink-2">{counts.active} active</span> · {counts.paused} paused
            {lastRefreshed && <> · last refresh {fmtDateTime(lastRefreshed)}</>}
          </span>
        }
        right={
          <div className="flex gap-2">
            <Button onClick={fixAllRoots} disabled={auditing} title="Find the live listings page for every active source whose URL is only a domain">
              Auto-Find All Root URLs <span className="num text-faint">({rows.filter((r) => r.active && r.rootOnly).length})</span>
            </Button>
            <Button onClick={audit} disabled={auditing}>{auditing ? progress || "Auditing…" : "Test & Re-audit All Sources"}</Button>
            <Button variant="primary" onClick={() => setAdding(true)}>
              <Plus size={14} /> Add Website / Broker Firm
            </Button>
          </div>
        }
      />

      <div className="rise z-20 flex flex-wrap items-center gap-2 border-b border-line bg-surface px-4 py-3 md:sticky md:top-0 md:px-8">
        <div className="relative w-full sm:w-auto">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search firms, websites, notes…" className="h-8 w-full rounded-md border border-line bg-surface pl-8 pr-7 text-[12px] outline-none transition-colors placeholder:text-faint focus:border-accent sm:w-[260px]" />
          {q && (
            <button className="absolute right-2 top-1/2 -translate-y-1/2 text-faint hover:text-ink" onClick={() => setQ("")} aria-label="Clear search">
              <X size={13} />
            </button>
          )}
        </div>
        <Segmented<StatusView>
          value={view}
          onChange={setView}
          options={[
            ["all", <>All <span className="num ml-0.5 text-[11px] text-faint">{rows.length}</span></>],
            ["active", <>Active <span className="num ml-0.5 text-[11px] text-faint">{counts.active}</span></>],
            ["paused", <>Paused <span className="num ml-0.5 text-[11px] text-faint">{counts.paused}</span></>],
          ]}
        />
        <MultiSelect label="Status" options={statusOptions} value={statuses} onChange={setStatuses} searchable={false} width={240} />
        <MultiSelect label="Type" options={typeOptions} value={types} onChange={setTypes} searchable={false} width={230} />
        <MultiSelect label="Fit tier" options={tierOptions} value={tiers} onChange={setTiers} searchable={false} width={200} />
      </div>

      <div className="flex-1 px-4 py-5 md:px-8 md:py-6">
        <div className="mb-5">{health}</div>
        <div className="mb-4 flex flex-wrap gap-2">
          {SOURCE_STATUSES.map((st) => {
            const n = rows.filter((r) => r.active && r.status === st).length;
            const on = statuses.length === 1 && statuses[0] === st;
            return (
              <button key={st} onClick={() => setStatuses(on ? [] : [st])} className={cx("rounded-full border px-3 py-1 text-[11.5px] transition-colors", on ? "border-accent bg-accent-soft text-accent-deep" : "border-line bg-surface text-ink-2 hover:bg-line-2")}>
                <StatusDot status={st} /> {st} <span className="num ml-1 text-faint">{n}</span>
              </button>
            );
          })}
          <span className="self-center text-[11px] text-faint">active sources by status</span>
        </div>
        <section className="mb-5 rounded-xl border border-line bg-surface p-4">
          <h2 className="text-[13px] font-semibold text-ink">Marketplaces &amp; Broker Alerts (Via Email)</h2>
          <p className="mt-0.5 text-[11.5px] text-muted">Deal alerts arrive in the acquisitions inbox — last alert received per feed.</p>
          <div className="mt-3 grid gap-x-6 gap-y-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {feeds.map((f) => (
              <div key={f.name} className="flex items-baseline justify-between gap-3 border-b border-line-2 py-1 text-[12px]">
                <span className="font-medium text-ink-2">{f.name}</span>
                <span className={cx("num whitespace-nowrap", f.lastAlert ? "text-muted" : "text-faint")}>{f.lastAlert ? fmtDateTime(f.lastAlert) : "No alerts yet"}</span>
              </div>
            ))}
          </div>
        </section>
        {/* Phones: cards with the switch in reach */}
        <div className="space-y-2.5 md:hidden">
          {shown.map((r, i) => (
            <article key={r.id} className={cx("deal-card rounded-xl border border-line bg-surface p-3.5", i < 15 && "rise", !r.active && "bg-alabaster")} style={i < 15 ? ({ "--i": Math.min(i, 10) + 3 } as React.CSSProperties) : undefined}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className={cx("text-[14px] font-medium", r.active ? "text-ink" : "text-ink-2")}>{r.name}</div>
                  <UrlCell r={r} onRow={replace} compact />
                </div>
                <Switch on={r.active} busy={busy.has(r.id)} onChange={() => toggle(r)} label={r.name} />
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11.5px] text-muted">
                <span className="inline-flex items-center gap-1 font-medium text-ink-2"><StatusDot status={r.status} />{r.status}</span>
                {r.lastListings != null && <span className="num">· {r.lastListings} listings</span>}
                <TierBadge tier={r.tier} />
                <span>{r.type}</span>
                <span className="num">· {r.lastCheckedAt ? `checked ${fmtDateTime(r.lastCheckedAt)}` : "not checked yet"}</span>
                {r.failureReason && <span className={cx("font-medium", NEUTRAL_REASONS.includes(r.failureReason) ? "text-muted" : "text-warn")}>· {r.failureReason}</span>}
                {r.userAdded && (
                  <button onClick={() => remove(r)} className="ml-auto text-faint hover:text-neg" aria-label={`Remove ${r.name}`}>
                    <Trash2 size={13} />
                  </button>
                )}
              </div>
            </article>
          ))}
          {shown.length === 0 && <div className="rounded-xl border border-line bg-surface px-6 py-10 text-center text-[13px] text-muted">No sources match these filters.</div>}
        </div>

        <div className="rise scroll-thin hidden overflow-x-auto md:block rounded-xl border border-line bg-surface shadow-[0_1px_2px_rgba(15,23,42,0.04)]" style={{ "--i": 2 } as React.CSSProperties}>
          <table className="w-full min-w-[1080px] border-collapse text-left">
            <thead>
              <tr className="border-b border-line bg-alabaster text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted">
                <th className="sticky left-0 z-10 min-w-[230px] bg-alabaster px-4 py-3 shadow-[1px_0_0_var(--color-line)]">Firm / Platform</th>
                <th className="px-4 py-3">Website</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Fit tier</th>
                <th className="px-4 py-3">Last checked</th>
                <th className="px-4 py-3 text-right">Refresh</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r, i) => (
                <tr key={r.id} className={cx("deal-row group border-b border-line-2 align-top last:border-b-0 hover:bg-alabaster", i < 15 && "rise", !r.active && "text-muted")} style={i < 15 ? ({ "--i": Math.min(i, 12) + 3 } as React.CSSProperties) : undefined}>
                  <td className="sticky left-0 z-[1] bg-surface px-4 py-3.5 shadow-[1px_0_0_var(--color-line-2)] transition-colors group-hover:bg-alabaster">
                    <div className={cx("text-[13px] font-medium", r.active ? "text-ink" : "text-ink-2")}>{r.name}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-faint">
                      {r.userAdded ? <span className="text-accent-deep">Added by team</span> : r.tuned ? <span>Tuned scraper</span> : <span>Generic scraper</span>}
                      {r.isGated && <span>· Login required</span>}
                      {r.dealCount > 0 && <span className="num">· {r.dealCount} deals</span>}
                    </div>
                  </td>
                  <td className="max-w-[230px] px-4 py-3.5 text-[12.5px]">
                    <UrlCell r={r} onRow={replace} />
                  </td>
                  <td className="whitespace-nowrap px-4 py-3.5 text-[12px]">
                    <div className="flex items-center gap-1.5 font-medium text-ink-2"><StatusDot status={r.status} />{r.status}</div>
                    <div className="num mt-0.5 text-[11px] text-faint">{r.lastListings != null ? `${r.lastListings} listings last scan` : r.dealCount ? `${r.dealCount} deals saved` : "—"}</div>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3.5 text-[12.5px] text-ink-2">{r.type}</td>
                  <td className="px-4 py-3.5">
                    <TierBadge tier={r.tier} />
                  </td>
                  <td className="px-4 py-3.5 text-[12px]">
                    {r.lastCheckedAt ? (
                      <div className="flex items-start gap-1.5" title={r.lastScrapeNote ?? undefined}>
                        {r.lastScrapeOk ? <CheckCircle2 size={13} className="mt-px shrink-0 text-pos" /> : <AlertTriangle size={13} className="mt-px shrink-0 text-warn" />}
                        <div>
                          <div className="num whitespace-nowrap text-ink-2">{fmtDateTime(r.lastCheckedAt)}</div>
                          {r.failureReason && <div className={cx("mt-0.5 text-[11.5px] font-medium", NEUTRAL_REASONS.includes(r.failureReason) ? "text-muted" : "text-warn")}>{r.failureReason}</div>}
                          {r.lastScrapeNote && <div className="mt-0.5 line-clamp-1 max-w-[190px] text-[11px] text-faint">{r.lastScrapeNote}</div>}
                        </div>
                      </div>
                    ) : (
                      <span className="text-faint">{r.active ? "Next refresh" : "Never"}</span>
                    )}
                  </td>
                  <td className="px-4 py-3.5">
                    <div className="flex items-center justify-end gap-2">
                      {r.userAdded && (
                        <button onClick={() => remove(r)} className="rounded p-1 text-faint opacity-0 transition-opacity hover:text-neg group-hover:opacity-100" aria-label={`Remove ${r.name}`} title="Remove">
                          <Trash2 size={13} />
                        </button>
                      )}
                      <Switch on={r.active} busy={busy.has(r.id)} onChange={() => toggle(r)} label={r.name} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 && <div className="fade-in px-6 py-14 text-center text-[13px] text-muted">No sources match these filters.</div>}
        </div>
        <p className="mt-3 text-[11px] text-faint">
          Active sources are scanned on every Refresh Deal Feed (and the daily auto-refresh). Sources with a tuned scraper use a site-specific parser; new websites use the generic listing-card reader. JavaScript-only sites are scanned from a laptop with <code>npm run refresh:local</code>.
        </p>
      </div>

      {adding && (
        <AddSourceModal
          onClose={() => setAdding(false)}
          onCreated={(r) => {
            setRows((rs) => [...rs, r]);
            setAdding(false);
            setView("all");
            toast(`${r.name} added — included in the next Refresh`, { tone: "success" });
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

function StatusDot({ status }: { status: string }) {
  const tone = status === "Working" ? "bg-pos" : status === "Needs Unblocker / Email" ? "bg-warn" : status === "Failing" ? "bg-neg" : "bg-line-strong";
  return <span className={cx("inline-block h-1.5 w-1.5 shrink-0 rounded-full", tone)} aria-hidden />;
}

function TierBadge({ tier }: { tier: string }) {
  const tone = tier === "High Fit" ? "border-accent bg-accent-soft text-accent-deep" : tier === "Medium Fit" ? "border-line-strong bg-line-2 text-ink-2" : "border-line bg-surface text-muted";
  return <span className={cx("inline-flex whitespace-nowrap rounded-full border px-2 py-px text-[11px] font-medium", tone)}>{tier}</span>;
}

/** Active / Paused switch with a springy knob. */
export function Switch({ on, onChange, busy, label }: { on: boolean; onChange: () => void; busy?: boolean; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={`${label}: ${on ? "Active" : "Paused"}`}
      onClick={onChange}
      disabled={busy}
      className="group/sw flex items-center gap-2 disabled:opacity-70"
    >
      <span className={cx("w-[46px] text-right text-[11.5px] font-medium transition-colors", on ? "text-accent-deep" : "text-faint")}>{on ? "Active" : "Paused"}</span>
      <span className={cx("relative inline-flex h-[20px] w-[36px] shrink-0 items-center rounded-full transition-colors duration-300", on ? "bg-accent" : "bg-line-strong")}>
        <span className={cx("ease-spring absolute left-[2px] flex h-4 w-4 items-center justify-center rounded-full bg-surface shadow-[0_1px_2px_rgba(15,23,42,0.25)] transition-transform duration-300", on ? "translate-x-4" : "translate-x-0")}>
          {busy && <Loader2 size={10} className="animate-spin text-muted" />}
        </span>
      </span>
    </button>
  );
}

function AddSourceModal({ onClose, onCreated }: { onClose: () => void; onCreated: (r: DirectoryRow) => void }) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [type, setType] = useState<string>("Broker Firm");
  const [tier, setTier] = useState<string>("Medium Fit");
  const [notes, setNotes] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErr(null);
    const res = await fetch("/api/sources", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, url, type, tier, notes }) });
    const body = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) return setErr(body.error ?? "Couldn't save");
    onCreated(body as DirectoryRow);
  };

  const field = "h-9 w-full rounded-md border border-line bg-surface px-3 text-[13px] outline-none transition-colors placeholder:text-faint focus:border-accent";
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center md:items-center" role="dialog" aria-modal="true" aria-label="Add website or broker firm">
      <div className="fade-in absolute inset-0 bg-scrim backdrop-blur-[2px]" onClick={onClose} />
      <form onSubmit={submit} className="drawer-in relative w-full max-w-[520px] rounded-t-2xl bg-surface p-5 shadow-[0_24px_64px_-24px_rgba(15,23,42,0.45)] md:rounded-2xl md:p-6">
        <div className="flex items-start justify-between">
          <div>
            <h2 className="font-serif text-[21px] font-medium text-ink">Add website / broker firm</h2>
            <p className="mt-0.5 text-[12px] text-muted">Saved to the directory as Active — the very next Refresh scans it.</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-md p-1.5 text-muted hover:bg-line-2 hover:text-ink" aria-label="Close">
            <X size={17} />
          </button>
        </div>
        <div className="mt-5 space-y-3.5">
          <label className="block">
            <span className="mb-1 block text-[11px] text-muted">Broker firm / platform name</span>
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Tri-State Business Advisors" className={field} required />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] text-muted">Listings page URL</span>
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.example.com/businesses-for-sale" className={field} inputMode="url" required />
            <span className="mt-1 block text-[11px] text-faint">Link straight to the page that lists businesses for sale.</span>
          </label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-[11px] text-muted">Type</span>
              <select value={type} onChange={(e) => setType(e.target.value)} className={field}>
                {SOURCE_TYPES.map((t) => <option key={t}>{t}</option>)}
              </select>
            </label>
            <div>
              <span className="mb-1 block text-[11px] text-muted">Fit tier</span>
              <Segmented value={tier} onChange={setTier} options={SOURCE_TIERS.map((t) => [t, t.replace(" Fit", "")] as [string, string])} className="h-9 w-full [&>button]:flex-1" />
            </div>
          </div>
          <label className="block">
            <span className="mb-1 block text-[11px] text-muted">Notes (optional)</span>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Relationship, focus, login details live in the Credentials Vault…" className="w-full rounded-md border border-line bg-surface px-3 py-2 text-[13px] outline-none transition-colors placeholder:text-faint focus:border-accent" />
          </label>
        </div>
        {err && <div role="alert" className="fade-in mt-3 rounded-md border border-neg-line bg-neg-soft px-3 py-2 text-[12px] text-neg">{err}</div>}
        <div className="mt-5 flex justify-end gap-2">
          <Button type="button" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={saving || name.trim().length < 2 || !url.trim()}>
            {saving ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />} Add to directory
          </Button>
        </div>
      </form>
    </div>
  );
}

/** Website cell: link + ✎ edit → inline input (Enter saves, Esc cancels) → "Test Now". */
function UrlCell({ r, onRow, compact }: { r: DirectoryRow; onRow: (r: DirectoryRow) => void; compact?: boolean }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(r.url ?? "");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saved, setSaved] = useState(false);
  const [finding, setFinding] = useState(false);
  const split = (u: string) => {
    try {
      const x = new URL(u);
      return { host: x.hostname.replace(/^www\./, ""), path: `${x.pathname.replace(/\/$/, "")}${x.search}${x.hash}` };
    } catch {
      return { host: u, path: "" };
    }
  };
  const find = async () => {
    setFinding(true);
    const res = await fetch(`/api/sources/${r.id}/find-path`, { method: "POST" });
    setFinding(false);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return toast(body.error ?? "Auto-find failed", { tone: "error" });
    onRow(body.row);
    toast(body.url ? `${r.name}: listings page set to ${split(body.url).path || "/"} (${body.found} listings)` : `${r.name}: ${body.note}`, { tone: body.url ? "success" : "error", ms: 6000 });
  };

  const save = async () => {
    if (val.trim() === (r.url ?? "")) return setEditing(false);
    setSaving(true);
    const res = await fetch(`/api/sources/${r.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: val }) });
    setSaving(false);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return toast(body.error ?? "Couldn't save URL", { tone: "error" });
    onRow(body);
    setEditing(false);
    setSaved(true);
    toast("URL saved — stale warnings cleared", { tone: "success", ms: 2000 });
  };
  const test = async () => {
    setTesting(true);
    const res = await fetch(`/api/sources/${r.id}/test`, { method: "POST" });
    setTesting(false);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return toast(body.error ?? "Test failed", { tone: "error" });
    onRow(body.row);
    setSaved(false);
    toast(body.found > 0 ? `${r.name}: ${body.found} listings found` : `${r.name}: ${body.note}`, { tone: body.found > 0 ? "success" : "error", ms: 5000 });
  };

  if (editing)
    return (
      <div className="flex items-center gap-1">
        <input
          autoFocus value={val} onChange={(e) => setVal(e.target.value)} disabled={saving}
          onKeyDown={(e) => { if (e.key === "Enter") void save(); if (e.key === "Escape") { setVal(r.url ?? ""); setEditing(false); } }}
          className="min-w-0 flex-1 rounded border border-line bg-surface px-1.5 py-1 text-[12px] text-ink" aria-label="Website URL"
        />
        <button onClick={save} disabled={saving} className="rounded bg-accent-deep px-1.5 py-1 text-[11px] text-white">{saving ? "…" : "Save"}</button>
        <button onClick={() => { setVal(r.url ?? ""); setEditing(false); }} className="rounded px-1.5 py-1 text-[11px] text-muted hover:text-ink">Cancel</button>
      </div>
    );
  return (
    <div className={cx("group/url flex max-w-full items-center gap-1.5", compact && "mt-0.5 text-[12px]")}>
      {r.url ? (
        <a href={r.url} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-1 text-accent-deep hover:underline">
          <span className="truncate">
            <span className="font-medium">{split(r.url).host}</span>
            <span className={cx(split(r.url).path ? "text-ink-2" : "text-warn")}>{split(r.url).path || " (root only)"}</span>
          </span>
          <ExternalLink size={11} className="shrink-0" />
        </a>
      ) : (
        <span className="text-faint">—</span>
      )}
      <button onClick={() => { setVal(r.url ?? ""); setEditing(true); }} title="Edit website URL" aria-label={`Edit URL for ${r.name}`} className="shrink-0 text-faint opacity-60 hover:text-ink hover:opacity-100 group-hover/url:opacity-100">
        <Pencil size={11} />
      </button>
      {r.url && r.rootOnly && (
        <button onClick={find} disabled={finding} title="Find this site's live listings page and save it" className="inline-flex shrink-0 items-center gap-1 rounded border border-accent px-1.5 py-0.5 text-[10.5px] font-medium text-accent-deep hover:bg-accent-soft">
          {finding ? <Loader2 size={10} className="animate-spin" /> : <Wand2 size={10} />} {finding ? "Finding…" : "Fix / Auto-Find Listings Path"}
        </button>
      )}
      {r.url && (saved || r.failureReason) && (
        <button onClick={test} disabled={testing} className="shrink-0 rounded border border-line px-1.5 py-0.5 text-[10.5px] text-ink-2 hover:bg-line-2">{testing ? "Testing…" : saved ? "Test Now" : "Re-test"}</button>
      )}
    </div>
  );
}
