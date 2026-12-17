"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "@/components/ui";

type Bullet = { id: string; text: string };

/** Editable "What Moses should know" bullets — click to edit, Enter to save, empty + save deletes. */
export function BriefEditor({ initial }: { initial: Bullet[] }) {
  const [items, setItems] = useState(initial);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState("");

  const call = async (url: string, method: string, body?: unknown) => {
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
    if (!res?.ok) {
      toast("Couldn't save", { tone: "error" });
      return null;
    }
    return res.json();
  };

  const commit = async (b: Bullet) => {
    setEditing(null);
    const text = draft.trim();
    if (text === b.text) return;
    if (!text) return remove(b);
    if (await call(`/api/vp/brief/${b.id}`, "PATCH", { text })) setItems((xs) => xs.map((x) => (x.id === b.id ? { ...x, text } : x)));
  };
  const remove = async (b: Bullet) => {
    if (await call(`/api/vp/brief/${b.id}`, "DELETE")) setItems((xs) => xs.filter((x) => x.id !== b.id));
  };
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = adding.trim();
    if (!text) return;
    const row = await call("/api/vp/brief", "POST", { text });
    if (row) {
      setItems((xs) => [...xs, { id: row.id, text: row.text }]);
      setAdding("");
    }
  };

  return (
    <div className="mt-3">
      {items.length === 0 && <p className="text-[12px] text-faint">No bullets yet — add the 3–5 things Moses needs to hear this week.</p>}
      <ul className="space-y-1">
        {items.map((b) => (
          <li key={b.id} className="group flex items-start gap-2 rounded-md px-1 py-1 hover:bg-line-2">
            <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
            {editing === b.id ? (
              <textarea
                autoFocus
                value={draft}
                rows={Math.max(1, Math.ceil(draft.length / 70))}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => commit(b)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) (e.preventDefault(), commit(b));
                  if (e.key === "Escape") setEditing(null);
                }}
                className="flex-1 resize-none rounded border border-accent bg-surface px-2 py-1 text-[13px] outline-none"
              />
            ) : (
              <button type="button" onClick={() => (setEditing(b.id), setDraft(b.text))} className="flex-1 whitespace-pre-wrap text-left text-[13px] leading-relaxed text-ink">
                {b.text}
              </button>
            )}
            <button type="button" onClick={() => remove(b)} className="rounded p-1 text-faint opacity-0 hover:text-neg group-hover:opacity-100" aria-label="Delete bullet">
              <Trash2 size={13} />
            </button>
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="mt-3 flex gap-2">
        <input value={adding} onChange={(e) => setAdding(e.target.value)} placeholder="Add a bullet…" className="h-8 flex-1 rounded-md border border-line bg-surface px-2.5 text-[12.5px] outline-none focus:border-accent" />
        <button type="submit" disabled={!adding.trim()} className="inline-flex h-8 items-center gap-1 rounded-md bg-accent px-3 text-[12px] font-medium text-on-accent hover:bg-accent-deep disabled:opacity-50">
          <Plus size={13} /> Add
        </button>
      </form>
    </div>
  );
}
