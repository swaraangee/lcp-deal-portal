"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowUpRight, Inbox, Loader2, Mail, Paperclip, PlugZap, RefreshCw, RotateCcw, X } from "lucide-react";
import { cx, fmtDateTime, fmtMoney } from "@/lib/format";
import { Button, PageHeader, Segmented, Toggle, toast } from "@/components/ui";
import { FitChip } from "@/components/vp/VpUi";

export type VpEmailDTO = {
  id: string; subject: string; senderName: string | null; senderEmail: string | null; receivedAt: string; snippet: string | null; attachments: string[];
  isDeal: boolean; flagReason: string | null; property: string | null; brokerFirm: string | null; asset: string | null; region: string | null;
  unitsOrSf: number | null; askPrice: number | null; capAtAsk: number | null; mandateFit: string; gateReason: string | null; status: string; promotedDealId: string | null; actedBy: string | null;
};
type View = "New" | "Promoted" | "Dismissed" | "all";
type FitView = "all" | "priority" | "strong";

/** VP acquisitions inbox, triaged like LCP Email Dealflow: promote a deal email into the VP pipeline or dismiss it. */
export function VpEmailDealflow({ initial, accounts, lastScan }: { initial: VpEmailDTO[]; accounts: string[]; lastScan: { at: string; status: string; notes: string | null; errors: string | null } | null }) {
  const router = useRouter();
  const [rows, setRows] = useState(initial);
  const [view, setView] = useState<View>("New");
  const [fit, setFit] = useState<FitView>("all");
  const [dealsOnly, setDealsOnly] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const connected = accounts.length > 0;

  const visible = useMemo(
    () =>
      rows.filter(
        (r) =>
          (view === "all" || r.status === view) &&
          (!dealsOnly || r.isDeal) &&
          (fit === "all" || (fit === "strong" ? r.mandateFit === "Strong Fit" : r.mandateFit === "Strong Fit" || r.mandateFit === "Partial Fit")),
      ),
    [rows, view, dealsOnly, fit],
  );
  const count = (v: View) => rows.filter((r) => (v === "all" || r.status === v) && (!dealsOnly || r.isDeal)).length;

  const act = async (r: VpEmailDTO, action: "promote" | "dismiss" | "restore") => {
    setBusy(r.id);
    const res = await fetch(`/api/vp/email-deals/${r.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) }).catch(() => null);
    const out = await res?.json().catch(() => null);
    setBusy(null);
    if (!res?.ok || !out) return toast(out?.error ?? "Couldn't update this email", { tone: "error" });
    setRows((xs) => xs.map((x) => (x.id === r.id ? { ...x, status: out.email.status, promotedDealId: out.email.promotedDealId } : x)));
    toast(action === "promote" ? `Promoted to the VP pipeline as ${out.deal.dealCode} — in Fresh Dealflow` : action === "dismiss" ? "Dismissed" : "Restored to New", { tone: "success" });
    router.refresh();
  };
  const scan = async () => {
    setScanning(true);
    const res = await fetch("/api/vp/refresh?parts=email", { method: "POST" }).catch(() => null);
    const out = await res?.json().catch(() => null);
    setScanning(false);
    if (out?.skipped) return toast(out.skipped, { tone: "error" });
    if (!res?.ok || !out?.email) return toast("Inbox scan failed", { tone: "error" });
    if (out.email.error) toast(out.email.error, { tone: "error", ms: 6000 });
    else toast(`Inbox scanned · ${out.email.imported} new emails · ${out.email.deals} deals`, { tone: "success" });
    window.location.reload();
  };

  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader
        title="Email Dealflow"
        subtitle={
          <span className="num">
            VP acquisitions inbox{connected ? ` · ${accounts.join(", ")}` : ""} · scored with the VP playbook · promote a deal into the <Link href="/vp/deals" className="text-accent-deep hover:underline">Deal Pipeline</Link>
            {lastScan && <> · last scan {fmtDateTime(lastScan.at)} ({lastScan.status})</>}
            {lastScan?.notes && / signature address(es)? ignored: /.test(lastScan.notes) && <span className="block text-faint">{lastScan.notes.slice(lastScan.notes.search(/\d+ signature address/))}</span>}
          </span>
        }
        right={
          <>
            <Toggle on={dealsOnly} onChange={setDealsOnly}>Deal emails only</Toggle>
            <Button variant="primary" onClick={scan} disabled={scanning || !connected}>{scanning ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Scan Inbox Now</Button>
          </>
        }
      />
      <div className="flex-1 space-y-4 px-4 py-5 md:px-8 md:py-6">
        {!connected && (
          <div className="flex items-start gap-3 rounded-xl border border-accent-line bg-accent-soft px-4 py-3.5">
            <PlugZap size={18} className="mt-0.5 shrink-0 text-accent-deep" />
            <div className="text-[12.5px] leading-relaxed text-ink-2">
              <div className="font-semibold text-ink">Connect <code>acquisitions@valuep.com</code> in Vercel env vars</div>
              Set <code>VP_IMAP_HOST</code>, <code>VP_EMAIL_USER</code> and <code>VP_EMAIL_PASS</code> (optional: <code>VP_IMAP_PORT</code>, default 993; <code>VP_IMAP_MAILBOX</code>, default INBOX; a second mailbox such as gl@valuep.com via <code>VP_EMAIL_USER_2</code> / <code>VP_EMAIL_PASS_2</code>) in Vercel → Settings → Environment Variables, then redeploy. The 8:00 AM EST run then scans it daily; the first scan pulls the last 7 days.
            </div>
          </div>
        )}
        {connected && lastScan?.errors && <div className="rounded-lg border border-neg-line bg-neg-soft px-3 py-2 text-[12px] text-neg">Last scan: {lastScan.errors}</div>}
        <div className="flex flex-wrap items-center gap-2">
          <Segmented<View> value={view} onChange={setView} options={[["New", <>New <span className="num text-faint">({count("New")})</span></>], ["Promoted", <>Promoted <span className="num text-faint">({count("Promoted")})</span></>], ["Dismissed", <>Dismissed <span className="num text-faint">({count("Dismissed")})</span></>], ["all", "All"]]} />
          <Segmented<FitView> value={fit} onChange={setFit} options={[["all", "All Fits"], ["priority", "Strong + Partial"], ["strong", "Strong Only"]]} />
        </div>
        {visible.length === 0 ? (
          <div className="rounded-xl border border-line bg-surface px-6 py-14 text-center">
            <Inbox size={20} className="mx-auto text-accent-deep" />
            <div className="mt-2 font-serif text-[18px] text-ink">{connected ? "Inbox zero" : "No inbox connected yet"}</div>
            <div className="mt-1 text-[12px] text-muted">{connected ? "No emails match this view." : "Deal emails will appear here once the VP mailbox is connected."}</div>
          </div>
        ) : (
          <div className="divide-y divide-line-2 overflow-hidden rounded-xl border border-line bg-surface">
            {visible.map((r) => (
              <article key={r.id} className={cx("flex flex-col gap-2 px-4 py-3 lg:flex-row lg:items-center lg:gap-4", !r.isDeal && "opacity-75")}>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {r.isDeal ? <FitChip fit={r.mandateFit} /> : <span className="rounded-full border border-line px-2 py-px text-[11px] text-muted">Not a deal</span>}
                    <span className="truncate text-[13.5px] font-medium text-ink" title={r.subject}>{r.subject}</span>
                    {r.attachments.length > 0 && <span className="inline-flex items-center gap-0.5 text-[11px] text-faint" title={r.attachments.join(", ")}><Paperclip size={11} />{r.attachments.length}</span>}
                  </div>
                  <div className="num mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] text-muted">
                    <span className="inline-flex items-center gap-1"><Mail size={11} />{r.senderName ?? r.senderEmail ?? "—"}</span>
                    {r.property && <span className="font-medium text-ink-2">{r.property}</span>}
                    {r.asset && r.asset !== "Other" && <span>{r.asset}</span>}
                    {r.region && r.region !== "Unknown" && <span>{r.region}</span>}
                    {r.askPrice != null && <span>Ask {fmtMoney(r.askPrice)}</span>}
                    {r.unitsOrSf != null && <span>{r.unitsOrSf.toLocaleString()} {r.asset === "Industrial" || r.asset === "Retail" ? "SF" : "units"}</span>}
                    {r.capAtAsk != null && <span>{r.capAtAsk.toFixed(2)}% cap</span>}
                    <span className="text-faint">{fmtDateTime(r.receivedAt)}</span>
                  </div>
                  <div className="mt-0.5 line-clamp-1 text-[11px] text-faint" title={r.gateReason ?? r.flagReason ?? undefined}>{r.isDeal ? r.gateReason : r.flagReason}</div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {r.status === "New" && (
                    <>
                      <button onClick={() => act(r, "dismiss")} disabled={busy === r.id} className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11.5px] text-muted hover:border-neg-line hover:text-neg disabled:opacity-60"><X size={11} /> Dismiss</button>
                      <button onClick={() => act(r, "promote")} disabled={busy === r.id} className="inline-flex items-center gap-1 rounded-md bg-accent px-2.5 py-1 text-[11.5px] font-medium text-on-accent hover:bg-accent-deep disabled:opacity-60">
                        {busy === r.id ? <Loader2 size={11} className="animate-spin" /> : <ArrowUpRight size={11} />} Promote to Pipeline
                      </button>
                    </>
                  )}
                  {r.status === "Promoted" && <Link href="/vp/fresh" className="text-[11.5px] font-medium text-pos hover:underline">Promoted{r.actedBy ? ` by ${r.actedBy}` : ""} →</Link>}
                  {r.status === "Dismissed" && <button onClick={() => act(r, "restore")} disabled={busy === r.id} className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-1 text-[11.5px] text-ink-2 hover:bg-line-2"><RotateCcw size={11} /> Restore</button>}
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
