"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Check, Mail, Pencil, Phone, Search, X } from "lucide-react";
import type { ContactDTO } from "@/lib/types";
import { cx, fmtPhone, telHref } from "@/lib/format";
import { Chip, CopyButton, PageHeader, Toggle } from "@/components/ui";

const EDITABLE = ["name", "firm", "title", "workPhone", "directPhone", "email", "notes"] as const;
type Draft = Record<(typeof EDITABLE)[number], string>;

export function ContactsTable({ initial }: { initial: ContactDTO[] }) {
  const [rows, setRows] = useState(initial);
  const [q, setQ] = useState("");
  const [lcpOnly, setLcpOnly] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const filtered = useMemo(
    () =>
      rows.filter((c) => {
        if (lcpOnly && !c.existingRelationship) return false;
        if (!q) return true;
        return [c.name, c.firm, c.title, c.email, c.workPhone, c.directPhone, c.notes].join(" ").toLowerCase().includes(q.toLowerCase());
      }),
    [rows, q, lcpOnly],
  );

  const startEdit = (c: ContactDTO) => {
    setEditing(c.id);
    setErr(null);
    setDraft(Object.fromEntries(EDITABLE.map((k) => [k, c[k] ?? ""])) as Draft);
  };
  const save = async () => {
    if (!editing || !draft) return;
    const res = await fetch(`/api/contacts/${editing}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(draft) });
    const body = await res.json();
    if (!res.ok) return setErr(body.error ?? "Save failed");
    setRows((rs) => rs.map((r) => (r.id === editing ? { ...r, ...body } : r)));
    setEditing(null);
  };

  return (
    <div>
      <PageHeader title="Broker Contacts" subtitle={<span className="num">{rows.length} intermediaries · {rows.filter((r) => r.existingRelationship).length} existing LCP relationships · contacts are captured automatically from scraped and imported deals</span>} />
      <div className="sticky top-14 z-20 md:top-0 flex items-center gap-2 border-b border-line bg-surface/95 px-4 py-2.5 md:px-8 backdrop-blur">
        <div className="relative">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, firm, email, phone…" className="h-8 w-full sm:w-[280px] rounded-md border border-line bg-surface pl-8 pr-2 text-[12px] outline-none placeholder:text-faint focus:border-accent" />
        </div>
        <Toggle on={lcpOnly} onChange={setLcpOnly}>Existing LCP relationships</Toggle>
      </div>
      <div className="px-7 py-5">
        {err && <div className="mb-2 text-[12px] text-neg">{err}</div>}
        <div className="rise scroll-thin overflow-x-auto rounded-xl border border-line bg-surface">
          <table className="w-full min-w-[760px] border-collapse text-left">
            <thead>
              <tr className="border-b border-line bg-alabaster text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted">
                <th className="px-3 py-2">Contact</th>
                <th className="px-3 py-2">Firm</th>
                <th className="px-3 py-2">Work phone</th>
                <th className="px-3 py-2">Direct / cell</th>
                <th className="px-3 py-2">Email</th>
                <th className="px-3 py-2 text-right">Deals</th>
                <th className="w-[70px] px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((c) =>
                editing === c.id && draft ? (
                  <tr key={c.id} className="border-b border-line-2 bg-accent-soft/40 align-top">
                    <td className="px-3 py-2"><In v={draft.name} on={(v) => setDraft({ ...draft, name: v })} ph="Name" /><In v={draft.title} on={(v) => setDraft({ ...draft, title: v })} ph="Title" className="mt-1" /></td>
                    <td className="px-3 py-2"><In v={draft.firm} on={(v) => setDraft({ ...draft, firm: v })} ph="Firm" /><In v={draft.notes} on={(v) => setDraft({ ...draft, notes: v })} ph="Notes" className="mt-1" /></td>
                    <td className="px-3 py-2"><In v={draft.workPhone} on={(v) => setDraft({ ...draft, workPhone: v })} ph="Work phone" /></td>
                    <td className="px-3 py-2"><In v={draft.directPhone} on={(v) => setDraft({ ...draft, directPhone: v })} ph="Direct / cell" /></td>
                    <td className="px-3 py-2"><In v={draft.email} on={(v) => setDraft({ ...draft, email: v })} ph="Email" /></td>
                    <td className="num px-3 py-2 text-right text-[12px]">{c.dealCount}</td>
                    <td className="px-3 py-2">
                      <div className="flex justify-end gap-1">
                        <button onClick={save} className="rounded p-1 text-pos hover:bg-surface" title="Save"><Check size={14} /></button>
                        <button onClick={() => setEditing(null)} className="rounded p-1 text-muted hover:bg-surface" title="Cancel"><X size={14} /></button>
                      </div>
                    </td>
                  </tr>
                ) : (
                  <tr key={c.id} className="border-b border-line-2 align-top last:border-b-0 hover:bg-alabaster/60">
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
                        {c.name}
                        {c.existingRelationship && <Chip tone="gold">LCP relationship</Chip>}
                      </div>
                      {c.title && <div className="text-[11.5px] text-muted">{c.title}</div>}
                      {c.notes && <div className="mt-0.5 max-w-[320px] text-[11px] text-faint">{c.notes}</div>}
                    </td>
                    <td className="px-3 py-3 text-[12px] text-ink-2">{c.firm}</td>
                    <td className="num px-3 py-3 text-[12px]">{c.workPhone ? <a href={telHref(c.workPhone)} className="inline-flex items-center gap-1 text-ink-2 hover:text-accent-deep"><Phone size={11} /> {fmtPhone(c.workPhone)}</a> : <span className="text-faint">—</span>}</td>
                    <td className="num px-3 py-3 text-[12px]">{c.directPhone ? <a href={telHref(c.directPhone)} className="inline-flex items-center gap-1 text-ink-2 hover:text-accent-deep"><Phone size={11} /> {fmtPhone(c.directPhone)}</a> : <span className="text-faint">—</span>}</td>
                    <td className="px-3 py-3 text-[12px]">
                      {c.email ? (
                        <span className="inline-flex items-center gap-1">
                          <a href={`mailto:${c.email}`} className="inline-flex items-center gap-1 text-ink-2 hover:text-accent-deep"><Mail size={11} /> {c.email}</a>
                          <CopyButton value={c.email} label="email" />
                        </span>
                      ) : (
                        <span className="text-faint">—</span>
                      )}
                    </td>
                    <td className="num px-3 py-3 text-right text-[12px]">
                      {c.dealCount > 0 ? (
                        <Link href={`/?q=${encodeURIComponent(c.name)}`} className={cx("hover:text-accent-deep hover:underline", c.activeDeals ? "font-medium text-ink" : "text-muted")}>
                          {c.dealCount}{c.activeDeals !== c.dealCount ? ` (${c.activeDeals} active)` : ""}
                        </Link>
                      ) : (
                        <span className="text-faint">0</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right">
                      <button onClick={() => startEdit(c)} className="rounded p-1 text-faint hover:bg-line-2 hover:text-ink" title="Edit"><Pencil size={13} /></button>
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
          {filtered.length === 0 && <div className="py-12 text-center text-[13px] text-muted">No contacts match.</div>}
        </div>
      </div>
    </div>
  );
}

function In({ v, on, ph, className }: { v: string; on: (v: string) => void; ph: string; className?: string }) {
  return <input value={v} onChange={(e) => on(e.target.value)} placeholder={ph} className={cx("num h-7 w-full rounded border border-line bg-surface px-2 text-[12px] outline-none focus:border-accent", className)} />;
}
