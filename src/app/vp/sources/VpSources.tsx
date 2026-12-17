"use client";

import { useState } from "react";
import { ExternalLink, Pencil, Plus } from "lucide-react";
import { cx, fmtDateTime } from "@/lib/format";
import { PageHeader, toast } from "@/components/ui";
import { VP_SOURCE_STATUSES, VP_SOURCE_TIERS } from "@/lib/vp/constants";

export type SourceDTO = { id: string; name: string; tier: string; focus: string | null; listingsUrl: string | null; status: string; lastRunAt: string | null; lastError: string | null; dealsFound: number };

const TIER_LABEL: Record<string, string> = { A: "Tier A — core NYC investment-sales brokers", B: "Tier B — regional & institutional", Marketplace: "Marketplaces" };

/** VP broker / marketplace directory with inline listings-URL editing. */
export function VpSources({ initial }: { initial: SourceDTO[] }) {
  const [rows, setRows] = useState(initial);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState({ name: "", tier: "B", listingsUrl: "" });

  const patch = async (s: SourceDTO, body: Partial<SourceDTO>) => {
    const res = await fetch(`/api/vp/sources/${s.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const out = await res?.json().catch(() => ({}));
    if (!res?.ok) return toast(out?.error ?? "Couldn't save", { tone: "error" });
    setRows((xs) => xs.map((x) => (x.id === s.id ? { ...x, ...body, listingsUrl: out.listingsUrl } : x)));
  };
  const saveUrl = async (s: SourceDTO) => {
    setEditing(null);
    if (draft.trim() === (s.listingsUrl ?? "")) return;
    await patch(s, { listingsUrl: draft.trim() || null });
  };
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/vp/sources", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(adding) }).catch(() => null);
    const out = await res?.json().catch(() => ({}));
    if (!res?.ok) return toast(out?.error ?? "Couldn't add source", { tone: "error" });
    setRows((xs) => [...xs, { ...out, lastRunAt: null }]);
    setAdding({ name: "", tier: "B", listingsUrl: "" });
  };

  const input = "h-8 rounded-md border border-line bg-surface px-2.5 text-[12px] outline-none focus:border-accent";
  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader title="Source Directory" subtitle={<span className="num">{rows.length} VP sources · {rows.filter((r) => r.status === "Active").length} active · click a URL to edit it</span>} />
      <div className="flex-1 space-y-6 px-4 py-5 md:px-8 md:py-6">
        {VP_SOURCE_TIERS.map((tier) => {
          const list = rows.filter((r) => r.tier === tier);
          if (!list.length) return null;
          return (
            <section key={tier}>
              <h2 className="mb-2 text-[13px] font-semibold text-ink">{TIER_LABEL[tier]} <span className="num text-[11.5px] font-normal text-faint">{list.length}</span></h2>
              <div className="scroll-thin overflow-x-auto rounded-xl border border-line bg-surface">
                <table className="w-full min-w-[900px] text-[12px]">
                  <thead className="border-b border-line bg-alabaster text-left text-[10.5px] uppercase tracking-[0.08em] text-muted">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Source</th>
                      <th className="px-3 py-2 font-semibold">Focus</th>
                      <th className="px-3 py-2 font-semibold">Listings URL</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                      <th className="px-3 py-2 text-right font-semibold">Deals found</th>
                      <th className="px-3 py-2 font-semibold">Last run</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line-2">
                    {list.map((s) => (
                      <tr key={s.id} className="hover:bg-alabaster">
                        <td className="whitespace-nowrap px-3 py-2 font-medium text-ink">{s.name}</td>
                        <td className="max-w-[280px] px-3 py-2 text-muted">{s.focus ?? "—"}</td>
                        <td className="w-[340px] px-3 py-2">
                          {editing === s.id ? (
                            <input
                              autoFocus
                              value={draft}
                              onChange={(e) => setDraft(e.target.value)}
                              onBlur={() => saveUrl(s)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") saveUrl(s);
                                if (e.key === "Escape") setEditing(null);
                              }}
                              placeholder="https://…"
                              className={cx(input, "w-full")}
                            />
                          ) : (
                            <div className="group flex items-center gap-1.5">
                              <button type="button" onClick={() => (setEditing(s.id), setDraft(s.listingsUrl ?? ""))} className="min-w-0 flex-1 truncate rounded px-1 py-0.5 text-left text-ink-2 hover:bg-line-2" title="Click to edit">
                                {s.listingsUrl ?? <span className="text-faint">Add listings URL…</span>}
                              </button>
                              <Pencil size={11} className="shrink-0 text-faint opacity-0 group-hover:opacity-100" />
                              {s.listingsUrl && (
                                <a href={s.listingsUrl} target="_blank" rel="noreferrer" className="shrink-0 text-faint hover:text-accent-deep" aria-label={`Open ${s.name} listings`}>
                                  <ExternalLink size={12} />
                                </a>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <select
                            value={s.status}
                            onChange={(e) => patch(s, { status: e.target.value })}
                            aria-label={`Status of ${s.name}`}
                            className={cx("h-7 rounded border bg-surface px-1.5 text-[11.5px] outline-none", s.status === "Active" ? "border-pos-line text-pos" : s.status === "Paused" ? "border-line text-muted" : "border-accent-line text-accent-deep")}
                          >
                            {VP_SOURCE_STATUSES.map((x) => (
                              <option key={x}>{x}</option>
                            ))}
                          </select>
                        </td>
                        <td className="num px-3 py-2 text-right">{s.dealsFound}</td>
                        <td className="num whitespace-nowrap px-3 py-2 text-muted" title={s.lastError ?? undefined}>
                          {s.lastRunAt ? fmtDateTime(s.lastRunAt) : "—"}
                          {s.lastError && <span className="ml-1 text-neg">· error</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          );
        })}
        <form onSubmit={add} className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-line-strong bg-surface p-3">
          <span className="text-[12px] font-medium text-ink-2">Add source</span>
          <input value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} placeholder="Firm name" className={input} required />
          <select value={adding.tier} onChange={(e) => setAdding({ ...adding, tier: e.target.value })} className={input} aria-label="Tier">
            {VP_SOURCE_TIERS.map((t) => (
              <option key={t} value={t}>{t === "Marketplace" ? t : `Tier ${t}`}</option>
            ))}
          </select>
          <input value={adding.listingsUrl} onChange={(e) => setAdding({ ...adding, listingsUrl: e.target.value })} placeholder="Listings URL (optional)" className={cx(input, "min-w-[240px] flex-1")} />
          <button type="submit" disabled={!adding.name.trim()} className="inline-flex h-8 items-center gap-1 rounded-md bg-accent px-3 text-[12px] font-medium text-on-accent hover:bg-accent-deep disabled:opacity-50">
            <Plus size={13} /> Add
          </button>
        </form>
      </div>
    </div>
  );
}
