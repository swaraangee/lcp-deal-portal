"use client";

import { useEffect, useState } from "react";
import { AlertCircle, Check, CircleDashed, CircleX, ExternalLink, Loader2, Mail, Phone, Trash2, X } from "lucide-react";
import type { DealDTO } from "@/lib/types";
import { ebitdaMargin, LISTING_STATUSES, MARGIN_TARGET, PASS_REASONS, SECTORS, withinRadius } from "@/lib/criteria";
import { cx, fmtDate, fmtMoney, fmtMultiple, fmtPct, fmtPhone, multiple, parseMoney, relativeDay, telHref } from "@/lib/format";
import { Chip, CopyButton, FitBadge } from "../ui";
import { DriveBadge, ListingBadge, StatusSelect, type ContactLite, type SourceLite, type TeamMemberLite } from "./Pipeline";
import { ActivityLog, Assignment } from "./Collaboration";
import type { DriveView } from "./Origin";
import { fmtDrive } from "@/lib/format";

type Save = (patch: Record<string, unknown>) => Promise<DealDTO | string>;

export function DealDrawer({
  deal: d, sources, contacts, currentUser, team, onTeamChange, customDrive, onClose, onPatch, onDeleted,
}: {
  deal: DealDTO; sources: SourceLite[]; contacts: ContactLite[]; currentUser: string; team: TeamMemberLite[]; onTeamChange: (t: TeamMemberLite[]) => void;
  customDrive: (DriveView & { label: string }) | null; onClose: () => void; onPatch: Save; onDeleted: () => void;
}) {
  const [saving, setSaving] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) && onClose();
    document.addEventListener("keydown", k);
    return () => document.removeEventListener("keydown", k);
  }, [onClose]);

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

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fade-in absolute inset-0 bg-ink/20" onClick={onClose} />
      <aside className="drawer-in relative flex h-full w-[620px] max-w-[94vw] flex-col border-l border-line bg-white">
        {/* Header */}
        <div className="border-b border-line px-6 pb-4 pt-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <FitBadge fit={d.fitBadge} size="md" />
              <Chip tone={relativeDay(d.dateAdded) === "New Today" ? "gold" : "faint"}>{relativeDay(d.dateAdded)}</Chip>
              <span className="num text-[11px] text-faint">Added {fmtDate(d.dateAdded)}</span>
              {d.listingStatus !== "Available" && <ListingBadge status={d.listingStatus} />}
              {withinRadius(d.driveMinutes, d.driveMiles) === false && <Chip tone="neg">⚑ Outside 120 min / 60 mi radius</Chip>}
              {d.origin === "seed" && <Chip tone="faint">Sample data</Chip>}
            </div>
            <div className="flex items-center gap-2">
              <SaveState state={saving} />
              <button onClick={onClose} className="rounded p-1 text-muted hover:bg-line-2 hover:text-ink" aria-label="Close">
                <X size={17} />
              </button>
            </div>
          </div>
          <InlineText value={d.title} onSave={(v) => save({ title: v })} className="mt-2.5 font-serif text-[22px] font-medium leading-tight text-ink" />
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-muted">
            <span className="font-medium text-ink-2">{d.sourcePlatform ?? "Unknown source"}</span>
            {d.listingUrl && (
              <a href={d.listingUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-gold-deep hover:underline">
                Open listing <ExternalLink size={11} />
              </a>
            )}
          </div>
          {error && (
            <div className="mt-2 flex items-center gap-1.5 rounded border border-[#fecdca] bg-neg-soft px-2 py-1 text-[12px] text-neg">
              <AlertCircle size={13} /> {error}
            </div>
          )}
        </div>

        <div className="scroll-thin flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {/* Pipeline */}
          <Section title="Pipeline Status">
            <div className="mb-3">
              <Assignment deal={d} currentUser={currentUser} team={team} onTeamChange={onTeamChange} save={save} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Labeled label="LCP status">
                <StatusSelect value={d.status} onChange={(s) => save({ status: s })} className="h-8" />
              </Labeled>
              <Labeled label="Broker listing status">
                <select value={d.listingStatus} onChange={(e) => save({ listingStatus: e.target.value })} className="h-8 w-full rounded-md border border-line bg-white px-2 text-[12px] outline-none focus:border-gold">
                  {LISTING_STATUSES.map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </Labeled>
              {d.status === "Passed" && (
                <Labeled label="Pass reason">
                  <select value={d.passReason ?? ""} onChange={(e) => save({ passReason: e.target.value || null })} className="h-8 w-full rounded-md border border-line bg-white px-2 text-[12px] outline-none focus:border-gold">
                    <option value="">— Select reason —</option>
                    {PASS_REASONS.map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </select>
                </Labeled>
              )}
            </div>
          </Section>

          {/* LCP Fit */}
          <Section title="LCP 2026 Fit Assessment">
            <div className="mb-2.5 grid grid-cols-3 gap-2">
              <Pillar label="Size ($1M–$15M EBITDA)" v={d.sizeFit} />
              <Pillar label="Geography (5 states)" v={d.geoFit} />
              <Pillar label="Core sector" v={d.sectorFit} />
            </div>
            <ul className="space-y-1 text-[12px] text-ink-2">
              {d.fitReasons.map((r) => (
                <li key={r} className="flex gap-2">
                  <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-gold" />
                  {r}
                </li>
              ))}
            </ul>
          </Section>

          {/* Summary */}
          <Section title="Executive Summary">
            <div className="mb-2 grid grid-cols-2 gap-3">
              <Labeled label="Sector">
                <select
                  value={d.sector ?? ""}
                  onChange={(e) => {
                    const sector = e.target.value || null;
                    const subs = SECTORS.find((s) => s.name === sector)?.subs.map((x) => x.name) ?? [];
                    save({ sector, subVertical: subs.includes(d.subVertical ?? "") ? d.subVertical : (subs[0] ?? null) });
                  }}
                  className="h-8 w-full rounded-md border border-line bg-white px-2 text-[12px] outline-none focus:border-gold"
                >
                  <option value="">Unclassified</option>
                  {SECTORS.map((s) => (
                    <option key={s.name}>{s.name}</option>
                  ))}
                  <option value="Other">Other (out of mandate)</option>
                </select>
              </Labeled>
              <Labeled label="Sub-vertical">
                <select value={d.subVertical ?? ""} onChange={(e) => save({ subVertical: e.target.value || null })} className="h-8 w-full rounded-md border border-line bg-white px-2 text-[12px] outline-none focus:border-gold">
                  <option value="">—</option>
                  {(SECTORS.find((s) => s.name === d.sector)?.subs ?? []).map((s) => (
                    <option key={s.name}>{s.name}</option>
                  ))}
                  {d.sector === "Other" && d.subVertical && <option>{d.subVertical}</option>}
                </select>
              </Labeled>
            </div>
            <Field label="" value={d.summary} onSave={(v) => save({ summary: v })} multiline rows={4} placeholder="2–3 sentence summary: recurring revenue, customer concentration, succession angle, operational fit…" />
          </Section>

          {/* Financials */}
          <Section title="Financials & Multiples">
            <div className="grid grid-cols-2 gap-3">
              <MoneyField label="Revenue" value={d.revenue} onSave={(v) => save({ revenue: v })} />
              <MoneyField
                label="EBITDA"
                value={d.ebitda}
                onSave={(v) => save({ ebitda: v })}
                hint={margin != null ? <span className={margin >= MARGIN_TARGET ? "font-medium text-pos" : "text-neg"}>{fmtPct(margin)} margin {margin >= MARGIN_TARGET ? "· meets 10%+" : "· below 10%"}</span> : <span className="text-faint">Margin needs revenue + EBITDA</span>}
              />
              <MoneyField label="Cash Flow (CF / SDE)" value={d.cashFlow} onSave={(v) => save({ cashFlow: v })} />
              <MoneyField label="Asking Price" value={d.askingPrice} onSave={(v) => save({ askingPrice: v })} hint={mult != null ? <span className="font-medium text-ink-2">{fmtMultiple(mult)} Asking / EBITDA</span> : <span className="text-faint">Multiple needs asking + EBITDA</span>} />
            </div>
          </Section>

          {/* Location */}
          <Section title="Location & Drive Time">
            <div className="mb-3 flex items-center justify-between rounded-md border border-line bg-alabaster px-3 py-2.5">
              <div className="text-[12px] text-muted">
                From <span className="text-ink-2">16 Old Mill Road, Great Neck, NY 11023</span>
                <div className="mt-0.5 text-[11px] text-faint">
                  {d.driveMethod === "google" ? "Google Maps Distance Matrix (traffic-aware)" : d.driveMethod === "osrm" ? "OSRM routing (free-flow, no traffic)" : d.driveMethod === "estimate" ? "Straight-line estimate" : (d.driveError ?? "Add a city/state or ZIP to compute")}
                  {d.driveError && d.driveMethod ? ` · ${d.driveError}` : ""}
                </div>
              </div>
              <DriveBadge minutes={d.driveMinutes} miles={d.driveMiles} method={d.driveMethod} large />
            </div>
            {customDrive && (
              <div className="-mt-1.5 mb-3 flex items-center justify-between rounded-md border border-gold-line bg-gold-soft/50 px-3 py-2 text-[12px]">
                <span className="truncate text-muted">
                  From your origin: <span className="text-ink-2">{customDrive.label}</span>
                </span>
                <span className="num shrink-0 font-medium text-ink">{customDrive.minutes != null ? `${fmtDrive(customDrive.minutes)} · ${Math.round(customDrive.miles ?? 0)} mi` : "—"}</span>
              </div>
            )}
            <div className="grid grid-cols-6 gap-3">
              <div className="col-span-6">
                <Field label="Street address" value={d.address} onSave={(v) => save({ address: v })} placeholder="Optional — City/State/Zip is used when blank" />
              </div>
              <div className="col-span-3">
                <Field label="City" value={d.city} onSave={(v) => save({ city: v })} />
              </div>
              <div className="col-span-1">
                <Field label="State" value={d.state} onSave={(v) => save({ state: v })} />
              </div>
              <div className="col-span-2">
                <Field label="Zip" value={d.zip} onSave={(v) => save({ zip: v })} numeric />
              </div>
              <div className="col-span-6">
                <Field label="Region / location note" value={d.locationText} onSave={(v) => save({ locationText: v })} placeholder="e.g. Long Island, Western PA" />
              </div>
            </div>
          </Section>

          {/* Broker */}
          <Section title="Broker & Contact">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Broker firm" value={d.brokerFirm} onSave={(v) => save({ brokerFirm: v })} />
              <div>
                <Field label="Contact name" value={d.contactName} onSave={(v) => save({ contactName: v })} list="lcp-contacts" />
                {d.contactExisting && <Chip tone="gold" className="mt-1">Existing LCP relationship</Chip>}
                <datalist id="lcp-contacts">
                  {contacts.map((c) => (
                    <option key={c.id} value={c.name}>{c.firm}{c.existingRelationship ? " · LCP relationship" : ""}</option>
                  ))}
                </datalist>
              </div>
              <Field
                label="Work phone"
                value={d.workPhone}
                onSave={(v) => save({ workPhone: v })}
                numeric
                display={fmtPhone}
                action={d.workPhone ? <a href={telHref(d.workPhone)} className="text-muted hover:text-gold-deep" title="Call"><Phone size={13} /></a> : null}
              />
              <Field
                label="Direct / cell phone"
                value={d.directPhone}
                onSave={(v) => save({ directPhone: v })}
                numeric
                display={fmtPhone}
                action={d.directPhone ? <a href={telHref(d.directPhone)} className="text-muted hover:text-gold-deep" title="Call"><Phone size={13} /></a> : null}
              />
              <div className="col-span-2">
                <Field
                  label="Email"
                  value={d.email}
                  onSave={(v) => save({ email: v })}
                  action={
                    d.email ? (
                      <span className="flex items-center gap-0.5">
                        <CopyButton value={d.email} label="email" />
                        <a href={`mailto:${d.email}?subject=${encodeURIComponent(`Legacy Capital Partners — ${d.title}`)}`} className="inline-flex h-5 w-5 items-center justify-center text-muted hover:text-gold-deep" title="Email">
                          <Mail size={13} />
                        </a>
                      </span>
                    ) : null
                  }
                />
              </div>
            </div>
          </Section>

          {/* Source */}
          <Section title="Source">
            <div className="grid grid-cols-2 gap-3">
              <Labeled label="Source platform">
                <select
                  value={d.sourceId ?? ""}
                  onChange={(e) => {
                    const s = sources.find((x) => x.id === e.target.value);
                    save({ sourceId: s?.id ?? null, sourcePlatform: s?.name ?? null });
                  }}
                  className="h-8 w-full rounded-md border border-line bg-white px-2 text-[12px] outline-none focus:border-gold"
                >
                  <option value="">{d.sourcePlatform ?? "— None —"}</option>
                  {sources.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </Labeled>
              <Field label="Listing URL" value={d.listingUrl} onSave={(v) => save({ listingUrl: v })} />
            </div>
          </Section>

          {/* Notes */}
          <Section title="Notes & Team Activity">
            <Field label="Deal notes (shared, editable)" value={d.notes} onSave={(v) => save({ notes: v })} multiline rows={4} placeholder="Diligence questions, thesis, next steps…" />
            <ActivityLog dealId={d.id} version={d.updatedAt} />
          </Section>

          <div className="flex items-center justify-between border-t border-line pt-4 text-[11px] text-faint">
            <span className="num">Last updated {fmtDate(d.updatedAt)}</span>
            <button
              onClick={async () => {
                if (!confirm(`Delete "${d.title}" from the pipeline? This cannot be undone.`)) return;
                const res = await fetch(`/api/deals/${d.id}`, { method: "DELETE" });
                if (res.ok) onDeleted();
              }}
              className="inline-flex items-center gap-1 text-faint hover:text-neg"
            >
              <Trash2 size={12} /> Delete deal
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}

function SaveState({ state }: { state: "idle" | "saving" | "saved" | "error" }) {
  if (state === "saving") return <span className="flex items-center gap-1 text-[11px] text-muted"><Loader2 size={12} className="animate-spin" /> Saving</span>;
  if (state === "saved") return <span className="flex items-center gap-1 text-[11px] text-pos"><Check size={12} /> Saved</span>;
  return null;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h3 className="mb-2.5 flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-gold-deep">
        {title}
        <span className="h-px flex-1 bg-line" />
      </h3>
      {children}
    </section>
  );
}

function Labeled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      {label && <span className="mb-1 block text-[11px] text-muted">{label}</span>}
      {children}
    </label>
  );
}

function Pillar({ label, v }: { label: string; v: string | null }) {
  const icon = v === "pass" ? <Check size={13} className="text-gold-deep" /> : v === "fail" ? <CircleX size={13} className="text-faint" /> : <CircleDashed size={13} className="text-muted" />;
  return (
    <div className={cx("rounded-md border px-2.5 py-2", v === "pass" ? "border-gold-line bg-gold-soft" : "border-line bg-white")}>
      <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-ink">
        {icon}
        {v === "pass" ? "Meets" : v === "fail" ? "Misses" : "Verify"}
      </div>
      <div className="mt-0.5 text-[10.5px] text-muted">{label}</div>
    </div>
  );
}

function InlineText({ value, onSave, className }: { value: string; onSave: (v: string) => void; className?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <textarea
      value={v}
      rows={1}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v.trim() && v !== value && onSave(v.trim())}
      onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), (e.target as HTMLTextAreaElement).blur())}
      className={cx("field-sizing-content w-full resize-none rounded border border-transparent bg-transparent px-1 -mx-1 outline-none hover:border-line focus:border-gold", className)}
      style={{ fieldSizing: "content" } as React.CSSProperties}
    />
  );
}

function Field({
  label, value, onSave, multiline, rows = 3, placeholder, numeric, action, display, list,
}: {
  label: string; value: string | null; onSave: (v: string | null) => void; multiline?: boolean; rows?: number; placeholder?: string; numeric?: boolean;
  action?: React.ReactNode; display?: (v: string | null) => string; list?: string;
}) {
  const shown = (x: string | null) => (display && x ? display(x) : (x ?? ""));
  const [v, setV] = useState(shown(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setV(shown(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const commit = () => {
    setFocused(false);
    const next = v.trim() || null;
    const prevShown = shown(value).trim() || null;
    if (next !== prevShown) onSave(next);
  };
  const cls = cx("w-full rounded-md border border-line bg-white px-2.5 text-[12.5px] text-ink outline-none placeholder:text-faint hover:border-[#cbd5e1] focus:border-gold", numeric && "num", multiline ? "py-2 leading-[1.5]" : "h-8");
  return (
    <label className="block">
      {label && (
        <span className="mb-1 flex items-center justify-between text-[11px] text-muted">
          {label}
          {action}
        </span>
      )}
      {multiline ? (
        <textarea value={v} rows={rows} placeholder={placeholder} onFocus={() => setFocused(true)} onChange={(e) => setV(e.target.value)} onBlur={commit} className={cls} />
      ) : (
        <input value={v} list={list} placeholder={placeholder ?? "—"} onFocus={() => setFocused(true)} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} className={cls} />
      )}
    </label>
  );
}

function MoneyField({ label, value, onSave, hint }: { label: string; value: number | null; onSave: (v: number | null) => void; hint?: React.ReactNode }) {
  const fmt = (n: number | null) => (n == null ? "" : n.toLocaleString("en-US", { maximumFractionDigits: 0 }));
  const [v, setV] = useState(fmt(value));
  useEffect(() => setV(fmt(value)), [value]);
  return (
    <label className="block">
      <span className="mb-1 flex items-center justify-between text-[11px] text-muted">
        {label}
        <span className="num text-[11px] text-ink-2">{fmtMoney(value)}</span>
      </span>
      <div className="relative">
        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[12px] text-faint">$</span>
        <input
          value={v}
          placeholder="Undisclosed — e.g. 2.4M"
          onChange={(e) => setV(e.target.value)}
          onBlur={() => {
            const n = parseMoney(v);
            if (n !== value) onSave(n);
            else setV(fmt(value));
          }}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          className="num h-8 w-full rounded-md border border-line bg-white pl-6 pr-2.5 text-right text-[12.5px] text-ink outline-none placeholder:text-left placeholder:text-faint hover:border-[#cbd5e1] focus:border-gold"
        />
      </div>
      {hint && <div className="num mt-1 text-[11px]">{hint}</div>}
    </label>
  );
}
