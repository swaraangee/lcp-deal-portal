"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowRightLeft, CircleCheck, CircleDot, Loader2, Mail, MessageSquare, Phone, Tag, Users } from "lucide-react";
import { cx } from "@/lib/format";

interface Entry {
  id: string;
  author: string;
  kind: string;
  body: string;
  createdAt: string;
}

const KIND_META: Record<string, { label: string; icon: typeof MessageSquare; system?: boolean }> = {
  note: { label: "Note", icon: MessageSquare },
  call: { label: "Call", icon: Phone },
  email: { label: "Email", icon: Mail },
  meeting: { label: "Meeting", icon: Users },
  status: { label: "Status", icon: CircleDot, system: true },
  assignment: { label: "Assignment", icon: ArrowRightLeft, system: true }, // legacy entries
  cim: { label: "CIM Tracker", icon: CircleCheck, system: true },
  listing: { label: "Listing", icon: Tag, system: true },
  system: { label: "System", icon: CircleDot, system: true },
};

function when(iso: string) {
  const d = new Date(iso);
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  const rel = mins < 1 ? "just now" : mins < 60 ? `${mins}m ago` : mins < 1440 ? `${Math.round(mins / 60)}h ago` : `${Math.round(mins / 1440)}d ago`;
  // Shown in each viewer's own time zone, labelled, so NY and remote analysts read the same moment correctly
  return { rel, abs: d.toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }) };
}

/** Append-only, timestamped team activity for a deal. Refetches when the deal changes (status / CIM Tracker edits log entries server-side). */
export function ActivityLog({ dealId, version }: { dealId: string; version: string }) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [text, setText] = useState("");
  const [kind, setKind] = useState("note");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/deals/${dealId}/activity`, { cache: "no-store" });
    if (res.ok) setEntries(await res.json());
  }, [dealId]);
  useEffect(() => {
    void load();
  }, [load, version]);

  const post = async () => {
    if (!text.trim()) return;
    setBusy(true);
    setErr(null);
    const res = await fetch(`/api/deals/${dealId}/activity`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ body: text, kind }) });
    const body = await res.json();
    setBusy(false);
    if (!res.ok) return setErr(body.error ?? "Couldn't save entry");
    setEntries((e) => [body as Entry, ...(e ?? [])]);
    setText("");
  };

  return (
    <div className="mt-4">
      <div className="mb-1.5 flex items-center justify-between text-[11px] text-muted">
        <span>Activity log</span>
        <span className="text-faint">times shown in your time zone</span>
      </div>
      <div className="rounded-md border border-line bg-surface">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void post();
          }}
          rows={2}
          placeholder="Log a call, email or note — e.g. “Left VM for broker, CIM promised Friday”"
          className="block w-full resize-y rounded-t-md px-2.5 py-2 text-[12.5px] leading-[1.5] outline-none placeholder:text-faint"
        />
        <div className="flex items-center justify-between border-t border-line px-2 py-1.5">
          <div className="flex gap-1">
            {(["note", "call", "email", "meeting"] as const).map((k) => {
              const Icon = KIND_META[k].icon;
              return (
                <button key={k} type="button" onClick={() => setKind(k)} className={cx("inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px]", kind === k ? "bg-accent-soft font-medium text-accent-deep" : "text-muted hover:bg-line-2")}>
                  <Icon size={11} /> {KIND_META[k].label}
                </button>
              );
            })}
          </div>
          <button type="button" onClick={post} disabled={busy || !text.trim()} className="press inline-flex h-6 items-center gap-1 rounded border border-accent bg-accent px-2 text-[11.5px] font-medium text-on-accent hover:bg-accent-deep disabled:opacity-50">
            {busy && <Loader2 size={11} className="animate-spin" />} Post <span className="opacity-70">⌘↵</span>
          </button>
        </div>
      </div>
      {err && <div className="mt-1 text-[11.5px] text-neg">{err}</div>}
      <ol className="mt-3 space-y-2.5">
        {entries === null && <li className="text-[12px] text-faint">Loading…</li>}
        {entries?.length === 0 && <li className="text-[12px] text-faint">No activity yet.</li>}
        {entries?.map((e) => {
          const meta = KIND_META[e.kind] ?? KIND_META.note;
          const Icon = meta.icon;
          const t = when(e.createdAt);
          return (
            <li key={e.id} className="fade-in flex gap-2.5">
              <span className={cx("mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border", meta.system ? "border-line bg-alabaster text-faint" : "border-accent-line bg-accent-soft text-accent-deep")}>
                <Icon size={11} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-1.5 text-[11.5px]">
                  <span className="font-medium text-ink">{e.author}</span>
                  <span className="text-faint">· {meta.label}</span>
                  <span className="num text-faint" title={e.createdAt}>
                    · {t.rel} · {t.abs}
                  </span>
                </div>
                <p className={cx("mt-0.5 whitespace-pre-wrap text-[12.5px] leading-[1.5]", meta.system ? "text-muted" : "text-ink-2")}>{e.body}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
