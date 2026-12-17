"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Plus, Trash2 } from "lucide-react";
import { cx, fmtDate } from "@/lib/format";
import { PageHeader, Segmented, Toggle, toast } from "@/components/ui";
import { VP_OWNERS, VP_SECTIONS } from "@/lib/vp/constants";

export type ItemDTO = { id: string; section: string; title: string; owner: string | null; dealCode: string | null; dueDate: string | null; done: boolean };

/** Daily morning to-do list, grouped by section. */
export function VpOpenItems({ initial }: { initial: ItemDTO[] }) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [owner, setOwner] = useState<string>("all");
  const [showDone, setShowDone] = useState(false);
  const [form, setForm] = useState({ section: VP_SECTIONS[0] as string, title: "", owner: "", dealCode: "", dueDate: "" });

  const send = async (url: string, method: string, body?: unknown) => {
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
    const out = await res?.json().catch(() => ({}));
    if (!res?.ok) {
      toast(out?.error ?? "Couldn't save", { tone: "error" });
      return null;
    }
    router.refresh(); // sidebar badge
    return out;
  };

  const toggle = async (i: ItemDTO) => {
    setItems((xs) => xs.map((x) => (x.id === i.id ? { ...x, done: !i.done } : x)));
    if (!(await send(`/api/vp/open-items/${i.id}`, "PATCH", { done: !i.done }))) setItems((xs) => xs.map((x) => (x.id === i.id ? i : x)));
  };
  const remove = async (i: ItemDTO) => {
    if (await send(`/api/vp/open-items/${i.id}`, "DELETE")) setItems((xs) => xs.filter((x) => x.id !== i.id));
  };
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const row = await send("/api/vp/open-items", "POST", { ...form, owner: form.owner || null, dealCode: form.dealCode || null, dueDate: form.dueDate || null });
    if (row) {
      setItems((xs) => [...xs, { ...row, dueDate: row.dueDate ?? null }]);
      setForm((f) => ({ ...f, title: "", dealCode: "", dueDate: "" }));
    }
  };

  const shown = items.filter((i) => (owner === "all" || i.owner === owner) && (showDone || !i.done));
  const open = items.filter((i) => !i.done && (owner === "all" || i.owner === owner)).length;
  const today = new Date().toISOString().slice(0, 10);
  const input = "h-8 rounded-md border border-line bg-surface px-2.5 text-[12px] outline-none focus:border-accent";

  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader
        title="Open Items"
        subtitle={<span className="num">Daily morning to-do · {open} open{owner !== "all" ? ` for ${owner}` : ""}</span>}
        right={
          <>
            <Segmented<string> value={owner} onChange={setOwner} options={[["all", "Everyone"], ...VP_OWNERS.map((o): [string, string] => [o, o])]} />
            <Toggle on={showDone} onChange={setShowDone}>Show done</Toggle>
          </>
        }
      />
      <div className="flex-1 space-y-5 px-4 py-5 md:px-8 md:py-6">
        <form onSubmit={add} className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-surface p-3">
          <select value={form.section} onChange={(e) => setForm({ ...form, section: e.target.value })} className={input} aria-label="Section">
            {VP_SECTIONS.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="What needs doing…" className={cx(input, "min-w-[240px] flex-1")} required />
          <select value={form.owner} onChange={(e) => setForm({ ...form, owner: e.target.value })} className={input} aria-label="Owner">
            <option value="">Owner…</option>
            {VP_OWNERS.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
          <input value={form.dealCode} onChange={(e) => setForm({ ...form, dealCode: e.target.value })} placeholder="VP-###" className={cx(input, "w-[90px]")} />
          <input type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} className={input} aria-label="Due date" />
          <button type="submit" disabled={!form.title.trim()} className="inline-flex h-8 items-center gap-1 rounded-md bg-accent px-3 text-[12px] font-medium text-on-accent hover:bg-accent-deep disabled:opacity-50">
            <Plus size={13} /> Add
          </button>
        </form>

        {VP_SECTIONS.map((section) => {
          const rows = shown.filter((i) => i.section === section);
          return (
            <section key={section}>
              <h2 className="mb-2 flex items-baseline gap-2 text-[13px] font-semibold text-ink">
                {section}
                <span className="num text-[11.5px] font-normal text-faint">{rows.filter((r) => !r.done).length} open</span>
              </h2>
              <div className="divide-y divide-line-2 overflow-hidden rounded-xl border border-line bg-surface">
                {rows.length === 0 && <div className="px-4 py-3 text-[12px] text-faint">Nothing here.</div>}
                {rows.map((i) => {
                  const overdue = !i.done && i.dueDate && i.dueDate.slice(0, 10) < today;
                  return (
                    <div key={i.id} className="group flex items-center gap-3 px-4 py-2.5">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={i.done}
                        onClick={() => toggle(i)}
                        className={cx("flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors", i.done ? "border-accent bg-accent" : "border-line-strong bg-surface hover:border-accent")}
                      >
                        {i.done && <Check size={11} strokeWidth={3} className="text-on-accent" />}
                      </button>
                      <span className={cx("flex-1 text-[13px]", i.done ? "text-faint line-through" : "text-ink")}>{i.title}</span>
                      {i.dealCode && (
                        <Link href={`/vp/deals?q=${encodeURIComponent(i.dealCode)}`} className="num text-[11px] font-medium text-accent-deep hover:underline">{i.dealCode}</Link>
                      )}
                      {i.owner && <span className="rounded-full border border-line px-2 py-px text-[11px] text-ink-2">{i.owner}</span>}
                      {i.dueDate && <span className={cx("num text-[11px]", overdue ? "font-semibold text-neg" : "text-muted")}>{overdue ? "Overdue · " : "Due "}{fmtDate(i.dueDate)}</span>}
                      <button onClick={() => remove(i)} className="rounded p-1 text-faint opacity-0 hover:text-neg group-hover:opacity-100" aria-label="Delete item">
                        <Trash2 size={13} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
