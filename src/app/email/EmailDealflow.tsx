"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowUpRight, Check, Inbox, Mail, MailX, MapPin, Paperclip, RefreshCw, RotateCcw, Search, Undo2, X } from "lucide-react";
import type { EmailDealDTO, EmailDealflowData } from "@/lib/email-deals";
import type { ScanStatus } from "@/lib/email-scan";
import { cx, fmtDateTime, fmtMoney } from "@/lib/format";
import { Button, FitBadge, PageHeader, Segmented, toast } from "@/components/ui";

type View = "relevant" | "all" | "Promoted" | "Dismissed";
const isRelevant = (e: EmailDealDTO) => e.isDeal && e.fitScore !== "Low Fit";

export function EmailDealflow({ initial }: { initial: EmailDealflowData }) {
  const router = useRouter();
  const { mailbox } = initial;
  const [items, setItems] = useState(initial.deals);
  const [meta, setMeta] = useState({ totalScanned: initial.totalScanned, nonDealsShown: initial.nonDealsShown, nonDealsTotal: initial.nonDealsTotal });
  const [status, setStatus] = useState(initial.status);
  const [view, setView] = useState<View>("relevant");
  const [q, setQ] = useState("");
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(null);

  const counts = useMemo(
    () => ({
      relevant: items.filter((e) => e.status === "New" && isRelevant(e)).length,
      all: meta.totalScanned,
      Promoted: items.filter((e) => e.status === "Promoted").length,
      Dismissed: items.filter((e) => e.status === "Dismissed").length,
    }),
    [items],
  );

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items.filter((e) => {
      if (view === "relevant" && !(e.status === "New" && isRelevant(e))) return false;
      if ((view === "Promoted" || view === "Dismissed") && e.status !== view) return false;
      if (!needle) return true;
      return [e.subject, e.extractedTitle, e.senderName, e.senderEmail, e.brokerFirm, e.geography, e.sector, e.subVertical].some((v) => v?.toLowerCase().includes(needle));
    });
  }, [items, view, q]);

  const upsert = (row: EmailDealDTO) => setItems((xs) => xs.map((x) => (x.id === row.id ? row : x)));
  const mark = (set: typeof setBusy, id: string, on: boolean) => set((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });

  /** Fade the card out when the change takes it out of the current view, then commit. */
  const commit = (row: EmailDealDTO) => {
    const stays = view === "all" || (view === row.status) ;
    if (stays) return upsert(row);
    mark(setLeaving, row.id, true);
    setTimeout(() => { upsert(row); mark(setLeaving, row.id, false); }, 380);
  };

  const scan = async () => {
    setScanning(true);
    try {
      const res = await fetch("/api/email-scan", { method: "POST" });
      const s = (await res.json()) as ScanStatus & { error?: string };
      if (s.at && res.status !== 409) setStatus(s);
      if (!res.ok || !s.ok) { toast(s.error ?? "Scan failed", { tone: "error", ms: 6000 }); return; }
      const list = (await fetch("/api/email-deals").then((r) => r.json())) as EmailDealflowData;
      setItems(list.deals);
      setMeta({ totalScanned: list.totalScanned, nonDealsShown: list.nonDealsShown, nonDealsTotal: list.nonDealsTotal });
      router.refresh(); // sidebar badge
      const n = (v: number) => v.toLocaleString("en-US");
      const found = `${n(s.processed)} email${s.processed === 1 ? "" : "s"} processed · ${n(s.relevant)} relevant deal${s.relevant === 1 ? "" : "s"}`;
      toast(
        s.remaining > 0 ? `${found} · ${n(s.remaining)} left in backlog — click Scan again to continue` : s.processed ? `${found} · inbox fully synced` : "Inbox is up to date — no new emails",
        { tone: "success", ms: s.remaining > 0 ? 6500 : 4500 },
      );
    } catch {
      toast("Couldn't reach the server", { tone: "error" });
    } finally {
      setScanning(false);
    }
  };

  const promote = async (e: EmailDealDTO, force = false): Promise<void> => {
    mark(setBusy, e.id, true);
    try {
      const res = await fetch(`/api/email-deals/${e.id}/promote`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ force }) });
      const body = await res.json();
      if (res.status === 409 && body.duplicateId) {
        toast(`Looks like it's already in the pipeline: “${body.duplicateTitle}”`, { ms: 8000, action: { label: "Add anyway", run: () => void promote(e, true) } });
        return;
      }
      if (!res.ok) { toast(body.error ?? "Couldn't promote", { tone: "error" }); return; }
      commit(body.email as EmailDealDTO);
      router.refresh();
      toast("Added to the Deal Pipeline", { tone: "success", ms: 5000, action: { label: "Open", run: () => router.push(`/?deal=${body.dealId}`) } });
    } finally {
      mark(setBusy, e.id, false);
    }
  };

  const setEmailStatus = async (e: EmailDealDTO, next: "Dismissed" | "New") => {
    mark(setBusy, e.id, true);
    try {
      const res = await fetch(`/api/email-deals/${e.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: next }) });
      const body = await res.json();
      if (!res.ok) { toast(body.error ?? "Couldn't update", { tone: "error" }); return; }
      commit(body as EmailDealDTO);
      router.refresh();
      if (next === "Dismissed") toast("Dismissed", { action: { label: "Undo", run: () => void setEmailStatus(body as EmailDealDTO, "New") } });
    } finally {
      mark(setBusy, e.id, false);
    }
  };

  const open = items.find((e) => e.id === openId) ?? null;
  const connected = Boolean(mailbox);
  const backlog = status?.ok ? status.remaining : 0;
  const progress = status?.totalInMailbox ? Math.max(1, Math.round(((status.totalInMailbox - status.remaining) / status.totalInMailbox) * 100)) : 0;

  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader
        title="Email Dealflow"
        subtitle={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className={cx("inline-flex items-center gap-1.5", connected ? "text-ink-2" : "text-neg")}>
              <span className={cx("h-1.5 w-1.5 rounded-full", connected ? (status?.ok === false ? "bg-warn" : "bg-pos") : "bg-neg")} />
              {connected ? mailbox : "Mailbox not connected"}
            </span>
            <span className="text-faint">·</span>
            <span className="num">{status?.at ? `Last synced ${fmtDateTime(status.at)}${status.trigger === "cron" ? " (daily auto-scan)" : ""}` : "Never synced"}</span>
            {status?.ok && status.totalInMailbox > 0 && (
              <>
                <span className="text-faint">·</span>
                {status.remaining > 0 ? (
                  <span className="num text-accent-deep">{status.remaining.toLocaleString("en-US")} of {status.totalInMailbox.toLocaleString("en-US")} emails left to scan</span>
                ) : (
                  <span className="num">All {status.totalInMailbox.toLocaleString("en-US")} emails scanned</span>
                )}
              </>
            )}
            {status && !status.ok && status.error && <span className="w-full text-neg">{status.error}</span>}
          </span>
        }
        right={
          <div className="flex w-full flex-col items-stretch gap-1.5 md:w-auto md:items-end">
            <Button variant="primary" onClick={scan} disabled={scanning} className="h-9 justify-center px-4 text-[12.5px]">
              <RefreshCw size={14} className={cx(scanning && "animate-spin [animation-duration:1.2s]")} />
              {scanning ? "Scanning inbox…" : backlog > 0 ? `Continue Scan · ${backlog.toLocaleString("en-US")} left` : "Scan Inbox Now"}
            </Button>
            {status?.ok && status.totalInMailbox > 0 && backlog > 0 && (
              <div className="h-1 w-full overflow-hidden rounded-full bg-line md:w-[220px]" title={`${progress}% of the mailbox scanned`}>
                <div className="ease-spring h-full rounded-full bg-accent transition-[width] duration-700" style={{ width: `${progress}%` }} />
              </div>
            )}
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-4 py-3 md:px-8">
        <Segmented<View>
          value={view}
          onChange={setView}
          options={[
            ["relevant", <>Relevant<span className="hidden sm:inline"> Fits</span> <span className="num ml-1 text-faint">{counts.relevant}</span></>],
            ["all", <>All<span className="hidden sm:inline"> Scanned</span> <span className="num ml-1 text-faint">{counts.all}</span></>],
            ["Promoted", <>Promoted <span className="num ml-1 text-faint">{counts.Promoted}</span></>],
            ["Dismissed", <>Dismissed <span className="num ml-1 text-faint">{counts.Dismissed}</span></>],
          ]}
          className="max-w-full overflow-x-auto [&_button]:px-2 sm:[&_button]:px-2.5"
        />
        <label className="relative ml-auto w-full sm:w-[260px]">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search subject, broker, location…" className="h-8 w-full rounded-md border border-line bg-surface pl-8 pr-2.5 text-[12.5px] outline-none placeholder:text-faint focus:border-accent" />
        </label>
      </div>

      {/* keyed by view so switching tabs re-plays the quick card stagger */}
      <div key={view} className="flex-1 space-y-2.5 px-4 py-5 md:px-8 md:py-6">
        {shown.map((e, i) => (
          <EmailCard key={e.id} e={e} i={i} busy={busy.has(e.id)} leaving={leaving.has(e.id)} onOpen={() => setOpenId(e.id)} onPromote={() => promote(e)} onDismiss={() => setEmailStatus(e, "Dismissed")} onRestore={() => setEmailStatus(e, "New")} />
        ))}
        {shown.length === 0 && <Empty view={view} connected={connected} scanned={meta.totalScanned > 0} />}
        {view === "all" && !q && meta.nonDealsTotal > meta.nonDealsShown && (
          <p className="pt-1 text-center text-[11.5px] text-faint">
            Showing every deal email and the latest {meta.nonDealsShown.toLocaleString("en-US")} of {meta.nonDealsTotal.toLocaleString("en-US")} non-deal emails (newsletters, notifications).
          </p>
        )}
      </div>

      {open && (
        <Preview
          e={open}
          busy={busy.has(open.id)}
          onClose={() => setOpenId(null)}
          onPromote={() => promote(open)}
          onDismiss={async () => { await setEmailStatus(open, "Dismissed"); setOpenId(null); }}
          onRestore={() => setEmailStatus(open, "New")}
        />
      )}
    </div>
  );
}

function Money({ label, v }: { label: string; v: number | null }) {
  if (v == null) return null;
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-line bg-alabaster px-2 py-px text-[11.5px]">
      <span className="text-faint">{label}</span>
      <span className="num font-medium text-ink">{fmtMoney(v)}</span>
    </span>
  );
}

function StatusTag({ e }: { e: EmailDealDTO }) {
  if (e.status === "Promoted") return <span className="inline-flex items-center gap-1 rounded-full border border-pos-line bg-pos-soft px-2 py-px text-[11px] font-medium text-pos"><Check size={11} /> In pipeline</span>;
  if (e.status === "Dismissed") return <span className="rounded-full border border-line bg-line-2 px-2 py-px text-[11px] text-muted">Dismissed</span>;
  if (!e.isDeal) return <span className="rounded-full border border-line bg-line-2 px-2 py-px text-[11px] text-muted" title={e.flagReason ?? undefined}>Not a deal</span>;
  return null;
}

function Actions({ e, busy, onPromote, onDismiss, onRestore, large }: { e: EmailDealDTO; busy: boolean; onPromote: () => void; onDismiss: () => void; onRestore: () => void; large?: boolean }) {
  const stop = (fn: () => void) => (ev: React.MouseEvent) => { ev.stopPropagation(); fn(); };
  if (e.status === "Promoted")
    return e.promotedDealId ? (
      <Link href={`/?deal=${e.promotedDealId}`} onClick={(ev) => ev.stopPropagation()} className="press inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-3 text-[12px] font-medium text-ink hover:bg-alabaster">
        Open in pipeline <ArrowUpRight size={13} />
      </Link>
    ) : null;
  if (e.status === "Dismissed")
    return <Button onClick={stop(onRestore)} disabled={busy}><Undo2 size={13} /> Restore</Button>;
  return (
    <div className="flex items-center gap-2">
      <Button variant="ghost" onClick={stop(onDismiss)} disabled={busy} className={cx(large && "h-9")}><MailX size={13} /> Dismiss</Button>
      <Button variant={e.isDeal && e.fitScore !== "Low Fit" ? "primary" : "secondary"} onClick={stop(onPromote)} disabled={busy} className={cx(large && "h-9 px-4")}>
        {busy ? <RefreshCw size={13} className="animate-spin" /> : <ArrowUpRight size={13} />} Promote to Pipeline
      </Button>
    </div>
  );
}

function EmailCard({ e, i, busy, leaving, onOpen, onPromote, onDismiss, onRestore }: { e: EmailDealDTO; i: number; busy: boolean; leaving: boolean; onOpen: () => void; onPromote: () => void; onDismiss: () => void; onRestore: () => void }) {
  const muted = !e.isDeal || e.status === "Dismissed";
  return (
    <article
      onClick={onOpen}
      className={cx("deal-card rise cursor-pointer rounded-xl border border-line bg-surface p-4 md:px-5", leaving && "leaving", muted && "bg-alabaster")}
      style={{ "--i": Math.min(i, 10) + 2 } as React.CSSProperties}
    >
      <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between md:gap-6">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {e.isDeal && <FitBadge fit={e.fitScore} />}
            <StatusTag e={e} />
            {e.sector && e.sector !== "Other" && <span className="text-[11.5px] text-muted">{e.subVertical ?? e.sector}</span>}
          </div>
          <h3 className={cx("mt-1.5 text-[14.5px] font-medium leading-snug", muted ? "text-ink-2" : "text-ink")}>{e.extractedTitle ?? e.subject}</h3>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[12px] text-muted">
            <span className="font-medium text-ink-2">{e.brokerFirm ?? e.senderName ?? e.senderEmail}</span>
            {e.brokerFirm && e.senderName && <span>· {e.senderName}</span>}
            <span className="num">· {fmtDateTime(e.receivedAt)}</span>
            {e.attachments.length > 0 && <span className="inline-flex items-center gap-0.5"><Paperclip size={11} />{e.attachments.length}</span>}
          </div>
          {e.isDeal ? (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              <Money label="Revenue" v={e.revenue} />
              <Money label="EBITDA" v={e.ebitda} />
              {e.ebitda == null && <Money label="Cash flow" v={e.cashFlow} />}
              <Money label="Asking" v={e.askingPrice} />
              {e.geography && <span className="inline-flex items-center gap-1 text-[11.5px] text-muted"><MapPin size={11} />{e.geography}</span>}
            </div>
          ) : (
            e.snippet && <p className="mt-1.5 line-clamp-1 text-[12px] text-faint">{e.snippet}</p>
          )}
        </div>
        <div className="shrink-0 md:pt-0.5">
          <Actions e={e} busy={busy} onPromote={onPromote} onDismiss={onDismiss} onRestore={onRestore} />
        </div>
      </div>
    </article>
  );
}

function Empty({ view, connected, scanned }: { view: View; connected: boolean; scanned: boolean }) {
  const text = !connected
    ? "Connect the acquisitions mailbox (IMAP_HOST, IMAP_USER, IMAP_PASS in Vercel) to start scanning broker emails."
    : !scanned
      ? "Nothing scanned yet — click Scan Inbox Now to pull the last 7 days of email."
      : view === "relevant"
        ? "No new Strong or Partial Fit teasers. Check All Scanned for everything the scanner read."
        : view === "Promoted"
          ? "Nothing promoted yet."
          : view === "Dismissed"
            ? "Nothing dismissed."
            : "No emails match this search.";
  return (
    <div className="rise flex flex-col items-center rounded-xl border border-dashed border-line bg-surface px-6 py-14 text-center">
      <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-accent-soft text-accent-deep">{connected ? <Inbox size={18} /> : <Mail size={18} />}</span>
      <p className="max-w-[420px] text-[13px] text-muted">{text}</p>
    </div>
  );
}

function Preview({ e, busy, onClose, onPromote, onDismiss, onRestore }: { e: EmailDealDTO; busy: boolean; onClose: () => void; onPromote: () => void; onDismiss: () => void; onRestore: () => void }) {
  const [closing, setClosing] = useState(false);
  const close = useCallback(() => { setClosing(true); setTimeout(onClose, 260); }, [onClose]);
  useEffect(() => {
    const k = (ev: KeyboardEvent) => ev.key === "Escape" && close();
    document.addEventListener("keydown", k);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", k); document.body.style.overflow = prev; };
  }, [close]);

  const facts: [string, string | null][] = [
    ["Revenue", e.revenue != null ? fmtMoney(e.revenue) : null],
    ["EBITDA", e.ebitda != null ? fmtMoney(e.ebitda) : null],
    ["Cash flow", e.cashFlow != null ? fmtMoney(e.cashFlow) : null],
    ["Asking price", e.askingPrice != null ? fmtMoney(e.askingPrice) : null],
    ["Location", e.geography],
    ["Sector", e.sector && e.sector !== "Other" ? [e.sector, e.subVertical].filter(Boolean).join(" · ") : e.subVertical],
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-end md:items-stretch">
      <div className={cx("absolute inset-0 bg-scrim backdrop-blur-[2px]", closing ? "fade-out" : "fade-in")} onClick={close} />
      <aside role="dialog" aria-modal="true" aria-label={e.subject} className={cx("relative flex h-[94dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-surface shadow-[0_-24px_64px_-24px_rgba(15,23,42,0.45)] md:h-full md:w-[680px] md:max-w-[94vw] md:rounded-none md:border-l md:border-line", closing ? "drawer-out" : "drawer-in")}>
        <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-line md:hidden" aria-hidden />
        <div className="border-b border-line px-5 pb-4 pt-3 md:px-7 md:pt-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                {e.isDeal && <FitBadge fit={e.fitScore} size="md" />}
                <StatusTag e={e} />
              </div>
              <h2 className="mt-2 font-serif text-[21px] font-medium leading-tight text-ink">{e.extractedTitle ?? e.subject}</h2>
            </div>
            <button onClick={close} aria-label="Close" className="rounded-md p-1.5 text-muted hover:bg-line-2 hover:text-ink"><X size={18} /></button>
          </div>
          <div className="mt-4"><Actions e={e} busy={busy} onPromote={onPromote} onDismiss={onDismiss} onRestore={onRestore} large /></div>
        </div>

        <div className="scroll-thin flex-1 overflow-y-auto px-5 py-5 md:px-7">
          {e.isDeal && (
            <section className="mb-5 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-3">
              {facts.map(([k, v]) => (
                <div key={k} className="bg-surface px-3.5 py-2.5">
                  <div className="text-[10.5px] font-medium uppercase tracking-[0.1em] text-faint">{k}</div>
                  <div className={cx("num mt-0.5 text-[13.5px]", v ? "font-medium text-ink" : "text-faint")}>{v ?? "—"}</div>
                </div>
              ))}
            </section>
          )}

          {e.isDeal && e.fitRationale.length > 0 && (
            <section className="mb-5">
              <h3 className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-accent-deep">Why {e.fitScore}</h3>
              <ul className="space-y-1 text-[12.5px] text-ink-2">
                {e.fitRationale.map((r) => <li key={r} className="flex gap-2"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent" />{r}</li>)}
              </ul>
            </section>
          )}

          <section className="rounded-lg border border-line">
            <div className="space-y-0.5 border-b border-line bg-alabaster px-4 py-3 text-[12px]">
              <div className="font-medium text-ink">{e.subject}</div>
              <div className="text-muted">
                From <span className="text-ink-2">{e.senderName ?? e.senderEmail}</span>
                {e.senderName && e.senderEmail && <> &lt;<a href={`mailto:${e.senderEmail}`} className="text-accent-deep hover:underline">{e.senderEmail}</a>&gt;</>}
              </div>
              <div className="num text-muted">{fmtDateTime(e.receivedAt)}</div>
              {e.attachments.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {e.attachments.map((a) => <span key={a} className="inline-flex items-center gap-1 rounded border border-line bg-surface px-1.5 py-px text-[11px] text-ink-2"><Paperclip size={10} />{a}</span>)}
                </div>
              )}
            </div>
            <div className="whitespace-pre-wrap break-words px-4 py-4 text-[13px] leading-[1.65] text-ink-2">
              {e.bodyText ?? e.snippet ?? <span className="text-faint">No readable text in this email.</span>}
              {!e.bodyText && e.snippet && <div className="mt-3 text-[11.5px] text-faint">Only a snippet is kept for non-deal emails.</div>}
            </div>
          </section>

          {e.flagReason && <p className="mt-3 flex items-start gap-1.5 text-[11.5px] text-faint"><RotateCcw size={11} className="mt-[3px] shrink-0" />Scanner: {e.flagReason}</p>}
        </div>
      </aside>
    </div>
  );
}
