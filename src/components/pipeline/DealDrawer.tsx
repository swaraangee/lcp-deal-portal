"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Check, CircleDashed, CircleX, ExternalLink, Loader2, Mail, Phone, Trash2, X } from "lucide-react";
import type { DealDTO } from "@/lib/types";
import { ebitdaMargin, LISTING_STATUSES, MARGIN_TARGET, PASS_REASONS, withinRadius } from "@/lib/criteria";
import { cx, fmtDate, fmtDrive, fmtMoney, fmtMultiple, fmtPct, fmtPhone, multiple, relativeDay, telHref } from "@/lib/format";
import { CimCheck, CopyButton, FitBadge, toast } from "../ui";
import { CIM_TRACKER_URL, DriveBadge, ListingBadge, StatusSelect } from "./Pipeline";
import { ActivityLog } from "./Collaboration";
import type { DriveView } from "./Origin";

type Save = (patch: Record<string, unknown>) => Promise<DealDTO | string>;
type SaveState = "idle" | "saving" | "saved" | "error";

/**
 * Deal detail. Everything that comes from the listing (financials, sector, location, broker, source) is
 * read-only; the team can only change pipeline status, notes, and the "Moved to CIM Tracker" tick.
 */
export function DealDrawer({
  deal: d, customDrive, onClose, onPatch, onMoved, onDeleted,
}: {
  deal: DealDTO; customDrive: (DriveView & { label: string }) | null; onClose: () => void; onPatch: Save; onMoved: (v: boolean) => void; onDeleted: () => void;
}) {
  const [saving, setSaving] = useState<SaveState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);

  const close = useCallback(() => {
    setClosing(true);
    setTimeout(onClose, 260);
  }, [onClose]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) && close();
    document.addEventListener("keydown", k);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", k);
      document.body.style.overflow = prev;
    };
  }, [close]);

  const save: Save = async (patch) => {
    setSaving("saving");
    setError(null);
    const r = await onPatch(patch);
    if (typeof r === "string") {
      setSaving("error");
      setError(r);
    } else {
      setSaving("saved");
      setTimeout(() => setSaving((s) => (s === "saved" ? "idle" : s)), 1400);
    }
    return r;
  };

  const margin = ebitdaMargin(d.revenue, d.ebitda);
  const mult = multiple(d.askingPrice, d.ebitda);
  const location = [d.address, [d.city, d.state].filter(Boolean).join(", "), d.zip].filter(Boolean).join(" · ");
  const outside = withinRadius(d.driveMinutes, d.driveMiles) === false;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-end md:items-stretch">
      <div className={cx("absolute inset-0 bg-scrim backdrop-blur-[2px]", closing ? "fade-out" : "fade-in")} onClick={close} />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={d.title}
        className={cx(
          "relative flex h-[94dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-surface shadow-[0_-24px_64px_-24px_rgba(15,23,42,0.45)] md:h-full md:w-[660px] md:max-w-[94vw] md:rounded-none md:border-l md:border-line",
          closing ? "drawer-out" : "drawer-in",
        )}
      >
        <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-line md:hidden" aria-hidden />

        {/* Header */}
        <div className="border-b border-line px-5 pb-4 pt-3 md:px-7 md:pt-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <FitBadge fit={d.fitBadge} size="md" />
              {d.listingStatus !== "Available" && <ListingBadge status={d.listingStatus} />}
              {d.origin === "seed" && <span className="text-[11px] text-faint">Sample data</span>}
            </div>
            <div className="flex items-center gap-2">
              <SaveIndicator state={saving} />
              <button onClick={close} className="press rounded-md p-1.5 text-muted transition-colors hover:bg-line-2 hover:text-ink" aria-label="Close">
                <X size={18} />
              </button>
            </div>
          </div>
          <h2 className="mt-3 font-serif text-[22px] font-medium leading-tight text-ink md:text-[24px]">{d.title}</h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted">
            <span>{[d.sector, d.subVertical].filter(Boolean).join(" · ") || "Unclassified"}</span>
            <span className="text-line">|</span>
            <span className="num">
              Added {fmtDate(d.dateAdded)} · {relativeDay(d.dateAdded)}
            </span>
          </div>
          {error && (
            <div className="fade-in mt-3 flex items-center gap-1.5 rounded-md border border-neg-line bg-neg-soft px-2.5 py-1.5 text-[12px] text-neg">
              <AlertCircle size={13} /> {error}
            </div>
          )}
        </div>

        <div className="scroll-thin flex-1 space-y-4 overflow-y-auto bg-alabaster px-4 py-5 md:px-7">
          {/* Actions — the only editable part of a deal */}
          <Card title="Pipeline" i={0} tone="gold">
            <div className={cx("flex items-center gap-3 rounded-lg border px-3.5 py-3 transition-colors duration-300", d.movedToCimTracker ? "border-accent-line bg-accent-soft" : "border-line bg-surface")}>
              <CimCheck checked={d.movedToCimTracker} onChange={onMoved} size={22} />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-ink">Moved to CIM Tracker</div>
                <div className="text-[11.5px] text-muted">{d.movedToCimTracker ? "Hidden from the active pipeline — untick to bring it back." : "Tick once this deal has been added to the team sheet."}</div>
              </div>
              <a href={CIM_TRACKER_URL} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-accent-deep hover:underline">
                Open sheet <ExternalLink size={11} />
              </a>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Labeled label="LCP status">
                <StatusSelect value={d.status} onChange={async (s) => { if (typeof (await save({ status: s })) !== "string") toast(`Status → ${s}`, { tone: "success", ms: 2200 }); }} className="h-9" />
              </Labeled>
              <Labeled label="Broker listing status">
                <select value={d.listingStatus} onChange={(e) => save({ listingStatus: e.target.value })} className="h-9 w-full rounded-md border border-line bg-surface px-2 text-[12px] outline-none transition-colors focus:border-accent">
                  {LISTING_STATUSES.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </Labeled>
              {d.status === "Passed" && (
                <div className="fade-in sm:col-span-2">
                  <Labeled label="Pass reason">
                    <select value={d.passReason ?? ""} onChange={(e) => save({ passReason: e.target.value || null })} className="h-9 w-full rounded-md border border-line bg-surface px-2 text-[12px] outline-none focus:border-accent">
                      <option value="">— Select reason —</option>
                      {PASS_REASONS.map((r) => (
                        <option key={r}>{r}</option>
                      ))}
                    </select>
                  </Labeled>
                </div>
              )}
            </div>
          </Card>

          {/* Financials (read-only) */}
          <Card title="Financials" i={1}>
            <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-line bg-line sm:grid-cols-4">
              <Metric label="Revenue" value={fmtMoney(d.revenue)} />
              <Metric
                label="EBITDA"
                value={fmtMoney(d.ebitda)}
                sub={margin != null ? <span className={margin >= MARGIN_TARGET ? "text-pos" : "text-neg"}>{fmtPct(margin)} margin</span> : undefined}
              />
              <Metric label="Cash flow / SDE" value={fmtMoney(d.cashFlow)} />
              <Metric label="Asking price" value={fmtMoney(d.askingPrice)} sub={mult != null ? `${fmtMultiple(mult)} EBITDA` : undefined} />
            </div>
          </Card>

          {/* Overview */}
          {d.summary && (
            <Card title="Overview" i={2}>
              <Expandable text={d.summary} />
            </Card>
          )}

          {/* Fit */}
          <Card title="LCP 2026 fit" i={3}>
            <div className="grid grid-cols-3 gap-2">
              <Pillar label="Size" v={d.sizeFit} />
              <Pillar label="Geography" v={d.geoFit} />
              <Pillar label="Sector" v={d.sectorFit} />
            </div>
            {d.fitReasons.length > 0 && (
              <ul className="mt-3 space-y-1.5 text-[12.5px] leading-[1.5] text-ink-2">
                {d.fitReasons.map((r) => (
                  <li key={r} className="flex gap-2">
                    <span className="mt-[8px] h-1 w-1 shrink-0 rounded-full bg-accent" />
                    {r}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* Deal details (read-only) */}
          <Card title="Deal details" i={4}>
            <dl className="divide-y divide-line-2">
              <Row label="Sector">{[d.sector, d.subVertical].filter(Boolean).join(" · ") || "Unclassified"}</Row>
              <Row label="Geography">
                {location || d.locationText || "—"}
                {location && d.locationText && <div className="text-[11.5px] text-faint">{d.locationText}</div>}
              </Row>
              <Row label="Drive time">
                <div className="flex flex-wrap items-center gap-2">
                  <DriveBadge minutes={d.driveMinutes} miles={d.driveMiles} method={d.driveMethod} inline />
                  <span className="text-[11.5px] text-faint">from Great Neck HQ{outside ? " · ⚑ outside 120 min / 60 mi" : ""}</span>
                </div>
                {customDrive && (
                  <div className="num mt-1 text-[11.5px] text-muted">
                    {customDrive.minutes != null ? `${fmtDrive(customDrive.minutes)} · ${Math.round(customDrive.miles ?? 0)} mi` : "—"} from {customDrive.label}
                  </div>
                )}
                {d.driveMinutes == null && d.driveError && <div className="text-[11.5px] text-faint">{d.driveError}</div>}
              </Row>
              <Row label="Source">{d.sourcePlatform ?? "—"}</Row>
              <Row label="Listing URL">
                {d.listingUrl ? (
                  <a href={d.listingUrl} target="_blank" rel="noreferrer" className="inline-flex max-w-full items-center gap-1 text-accent-deep hover:underline">
                    <span className="truncate">{d.listingUrl.replace(/^https?:\/\/(www\.)?/, "")}</span>
                    <ExternalLink size={11} className="shrink-0" />
                  </a>
                ) : (
                  "—"
                )}
              </Row>
            </dl>
          </Card>

          {/* Broker (read-only, with quick actions) */}
          <Card title="Broker" i={5}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[13.5px] font-medium text-ink">{d.contactName ?? "Contact not listed"}</div>
                <div className="text-[12px] text-muted">
                  {d.brokerFirm ?? "—"}
                  {d.contactExisting && <span className="ml-1.5 font-medium text-accent-deep">· Existing LCP relationship</span>}
                </div>
              </div>
            </div>
            {(d.workPhone || d.directPhone || d.email) && (
              <div className="mt-3 flex flex-wrap gap-2">
                {d.workPhone && <Action href={telHref(d.workPhone)!} icon={<Phone size={13} />}>{fmtPhone(d.workPhone)} <span className="text-faint">work</span></Action>}
                {d.directPhone && <Action href={telHref(d.directPhone)!} icon={<Phone size={13} className="text-accent-deep" />}>{fmtPhone(d.directPhone)} <span className="text-faint">direct</span></Action>}
                {d.email && (
                  <span className="inline-flex items-center">
                    <Action href={`mailto:${d.email}?subject=${encodeURIComponent(`Legacy Capital Partners — ${d.title}`)}`} icon={<Mail size={13} />}>{d.email}</Action>
                    <CopyButton value={d.email} label="email" className="ml-1" />
                  </span>
                )}
              </div>
            )}
          </Card>

          {/* Notes */}
          <Card title="Notes & team activity" i={6} tone="gold">
            <NotesField value={d.notes} onSave={(v) => save({ notes: v })} />
            <ActivityLog dealId={d.id} version={d.updatedAt} />
          </Card>

          <div className="flex items-center justify-between px-1 pb-2 pt-1 text-[11px] text-faint">
            <span className="num">Last updated {fmtDate(d.updatedAt)}</span>
            <button
              onClick={async () => {
                if (!confirm(`Delete "${d.title}" from the pipeline? This cannot be undone.`)) return;
                const res = await fetch(`/api/deals/${d.id}`, { method: "DELETE" });
                if (res.ok) onDeleted();
                else toast("Couldn't delete this deal", { tone: "error" });
              }}
              className="inline-flex items-center gap-1 text-faint transition-colors hover:text-neg"
            >
              <Trash2 size={12} /> Delete deal
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}

function SaveIndicator({ state }: { state: SaveState }) {
  if (state === "saving") return <span className="fade-in flex items-center gap-1 text-[11px] text-muted"><Loader2 size={12} className="animate-spin" /> Saving</span>;
  if (state === "saved") return <span className="fade-in flex items-center gap-1 text-[11px] text-pos"><Check size={12} className="check-pop" /> Saved</span>;
  return null;
}

function Card({ title, children, i, tone }: { title: string; children: React.ReactNode; i: number; tone?: "gold" }) {
  return (
    <section className={cx("rise rounded-xl border bg-surface p-4 md:p-5", tone === "gold" ? "border-accent-line" : "border-line")} style={{ "--i": i + 2 } as React.CSSProperties}>
      <h3 className="mb-3 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-accent-deep">{title}</h3>
      {children}
    </section>
  );
}

function Metric({ label, value, sub }: { label: string; value: string; sub?: React.ReactNode }) {
  return (
    <div className="bg-surface px-3.5 py-3">
      <div className="text-[10px] font-medium uppercase tracking-[0.1em] text-faint">{label}</div>
      <div className="num mt-1 font-serif text-[20px] leading-none text-ink">{value}</div>
      {sub && <div className="num mt-1.5 text-[11px] text-muted">{sub}</div>}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[110px_1fr] gap-3 py-2.5 text-[12.5px] first:pt-0 last:pb-0 sm:grid-cols-[130px_1fr]">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 text-ink-2">{children}</dd>
    </div>
  );
}

function Action({ href, icon, children }: { href: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <a href={href} className="lift num inline-flex items-center gap-1.5 rounded-md border border-line bg-surface px-2.5 py-1.5 text-[12px] text-ink-2 hover:border-accent">
      {icon}
      {children}
    </a>
  );
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] text-muted">{label}</span>
      {children}
    </label>
  );
}

function Pillar({ label, v }: { label: string; v: string | null }) {
  const icon = v === "pass" ? <Check size={13} className="text-accent-deep" /> : v === "fail" ? <CircleX size={13} className="text-faint" /> : <CircleDashed size={13} className="text-muted" />;
  return (
    <div className={cx("rounded-lg border px-3 py-2", v === "pass" ? "border-accent-line bg-accent-soft" : "border-line bg-surface")}>
      <div className="flex items-center gap-1.5 text-[12px] font-medium text-ink">
        {icon}
        {v === "pass" ? "Meets" : v === "fail" ? "Misses" : "Verify"}
      </div>
      <div className="mt-0.5 text-[11px] text-muted">{label}</div>
    </div>
  );
}

/** Long listing descriptions start clamped to four lines with a Show more toggle. */
function Expandable({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (el) setOverflows(el.scrollHeight > el.clientHeight + 2);
  }, [text]);
  return (
    <div>
      <p ref={ref} className={cx("whitespace-pre-line text-[13px] leading-[1.6] text-ink-2", !open && "line-clamp-4")}>{text}</p>
      {(overflows || open) && (
        <button onClick={() => setOpen((o) => !o)} className="mt-1.5 text-[12px] font-medium text-accent-deep hover:underline">
          {open ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}

function NotesField({ value, onSave }: { value: string | null; onSave: (v: string | null) => Promise<unknown> }) {
  const [v, setV] = useState(value ?? "");
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setV(value ?? "");
  }, [value, focused]);
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] text-muted">Deal notes (shared with the team)</span>
      <textarea
        value={v}
        rows={4}
        placeholder="Diligence questions, thesis, next steps…"
        onFocus={() => setFocused(true)}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => {
          setFocused(false);
          const next = v.trim() || null;
          if (next !== (value?.trim() || null)) void onSave(next);
        }}
        className="w-full rounded-md border border-line bg-surface px-3 py-2 text-[13px] leading-[1.55] text-ink outline-none transition-colors placeholder:text-faint hover:border-line-strong focus:border-accent"
      />
    </label>
  );
}
