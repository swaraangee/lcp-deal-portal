"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowRightLeft, CircleDot, Loader2, Mail, MessageSquare, Phone, Plus, Tag, Users, X } from "lucide-react";
import type { DealDTO } from "@/lib/types";
import { cx } from "@/lib/format";
import type { TeamMemberLite } from "./Pipeline";

type Save = (patch: Record<string, unknown>) => Promise<DealDTO | string>;

/** Owner of broker outreach. Sends `ifAssignedTo` so a teammate's concurrent claim is never silently overwritten. */
export function Assignment({ deal: d, currentUser, team, onTeamChange, save }: { deal: DealDTO; currentUser: string; team: TeamMemberLite[]; onTeamChange: (t: TeamMemberLite[]) => void; save: Save }) {
  const [manage, setManage] = useState(false);
  const names = [...new Set([...team.map((m) => m.name), ...(d.assignedTo ? [d.assignedTo] : [])])].sort();
  const assign = (name: string | null) => save({ assignedTo: name, ifAssignedTo: d.assignedTo });

  return (
    <div>
      <span className="mb-1 flex items-center justify-between text-[11px] text-muted">
        Assigned to (broker outreach owner)
        <button type="button" onClick={() => setManage((m) => !m)} className="inline-flex items-center gap-1 text-gold-deep hover:underline">
          <Users size={11} /> {manage ? "Done" : "Manage team"}
        </button>
      </span>
      <div className="flex gap-1.5">
        <select
          value={d.assignedTo ?? ""}
          onChange={(e) => assign(e.target.value || null)}
          className={cx("h-8 min-w-0 flex-1 rounded-md border bg-white px-2 text-[12px] outline-none focus:border-gold", d.assignedTo ? "border-gold-line font-medium text-ink" : "border-line text-muted")}
        >
          <option value="">Unassigned</option>
          {names.map((n) => (
            <option key={n} value={n}>
              {n}
              {n === currentUser ? " (you)" : ""}
            </option>
          ))}
        </select>
        {d.assignedTo !== currentUser && (
          <button type="button" onClick={() => assign(currentUser)} className="h-8 shrink-0 rounded-md border border-line px-2.5 text-[12px] font-medium text-ink hover:border-gold">
            Assign to me
          </button>
        )}
      </div>
      {d.assignedTo && d.assignedAt && (
        <div className="mt-1 text-[11px] text-faint">
          {d.assignedTo === currentUser ? "You own" : `${d.assignedTo} owns`} outreach since {new Date(d.assignedAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" })}
          {d.assignedTo !== currentUser && " — coordinate before contacting the broker."}
        </div>
      )}
      {manage && <TeamEditor team={team} onChange={onTeamChange} />}
    </div>
  );
}

function TeamEditor({ team, onChange }: { team: TeamMemberLite[]; onChange: (t: TeamMemberLite[]) => void }) {
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const add = async () => {
    setErr(null);
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const res = await fetch("/api/team", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, timezone: tz }) });
    const body = await res.json();
    if (!res.ok) return setErr(body.error ?? "Couldn't add");
    onChange([...team.filter((m) => m.id !== body.id), body].sort((a, b) => a.name.localeCompare(b.name)));
    setName("");
  };
  const remove = async (m: TeamMemberLite) => {
    if (!confirm(`Remove ${m.name} from the assignment list? Deals they own keep their name.`)) return;
    await fetch(`/api/team?id=${m.id}`, { method: "DELETE" });
    onChange(team.filter((x) => x.id !== m.id));
  };
  return (
    <div className="mt-2 rounded-md border border-line bg-alabaster p-2.5">
      <div className="flex flex-wrap gap-1.5">
        {team.map((m) => (
          <span key={m.id} className="inline-flex items-center gap-1 rounded-full border border-line bg-white py-0.5 pl-2 pr-1 text-[11.5px] text-ink-2" title={m.timezone ?? undefined}>
            {m.name}
            <button onClick={() => remove(m)} className="rounded-full p-0.5 text-faint hover:bg-line-2 hover:text-neg" aria-label={`Remove ${m.name}`}>
              <X size={10} />
            </button>
          </span>
        ))}
        {team.length === 0 && <span className="text-[11.5px] text-faint">No team members yet — people are added when they sign in, or add them here.</span>}
      </div>
      <form
        className="mt-2 flex gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Add team member name" className="h-7 flex-1 rounded border border-line bg-white px-2 text-[12px] outline-none focus:border-gold" />
        <button type="submit" disabled={name.trim().length < 2} className="inline-flex h-7 items-center gap-1 rounded border border-line bg-white px-2 text-[12px] hover:border-gold disabled:opacity-50">
          <Plus size={12} /> Add
        </button>
      </form>
      {err && <div className="mt-1 text-[11px] text-neg">{err}</div>}
    </div>
  );
}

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
  assignment: { label: "Assignment", icon: ArrowRightLeft, system: true },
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

/** Append-only, timestamped team activity for a deal. Refetches when the deal changes (status/assignment edits log entries server-side). */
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
      <div className="rounded-md border border-line bg-white">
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
                <button key={k} type="button" onClick={() => setKind(k)} className={cx("inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px]", kind === k ? "bg-gold-soft font-medium text-gold-deep" : "text-muted hover:bg-line-2")}>
                  <Icon size={11} /> {KIND_META[k].label}
                </button>
              );
            })}
          </div>
          <button type="button" onClick={post} disabled={busy || !text.trim()} className="inline-flex h-6 items-center gap-1 rounded border border-gold bg-gold px-2 text-[11.5px] font-medium text-white hover:bg-gold-deep disabled:opacity-50">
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
            <li key={e.id} className="flex gap-2.5">
              <span className={cx("mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border", meta.system ? "border-line bg-alabaster text-faint" : "border-gold-line bg-gold-soft text-gold-deep")}>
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
