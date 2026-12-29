"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, RefreshCcw, Search, X } from "lucide-react";
import { cx } from "@/lib/format";
import { EXCLUDED_SECTOR_CATEGORIES, INCLUDED_SECTOR_PILLARS } from "@/lib/constants/sectors";
import { Button, PageHeader, toast } from "@/components/ui";

export interface RuleDTO {
  id: string;
  category: string; // Sector | Industry Segment | Keyword
  value: string;
  parent: string | null;
  fitWeight: string; // Strong Fit | Partial Fit
  active: boolean;
}
type Weight = "Strong Fit" | "Partial Fit";
interface RescoreResult {
  total: number;
  changed: number;
  reclassified: number;
  before: Record<string, number>;
  after: Record<string, number>;
}

const eq = (a?: string | null, b?: string | null) => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();

export function MandateManager({ initial, badges }: { initial: RuleDTO[]; badges: Record<string, number> }) {
  const router = useRouter();
  const [rules, setRules] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const [rescoring, setRescoring] = useState(false);
  const [result, setResult] = useState<RescoreResult | null>(null);
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<"include" | "exclude">("include");

  const sectors = rules.filter((r) => r.category === "Sector");
  const segments = rules.filter((r) => r.category === "Industry Segment");
  const keywords = rules.filter((r) => r.category === "Keyword");

  // ── mutations (optimistic) ──
  const patch = async (r: RuleDTO, data: Partial<Pick<RuleDTO, "active" | "fitWeight">>) => {
    setRules((rs) => rs.map((x) => (x.id === r.id ? { ...x, ...data } : x)));
    const res = await fetch(`/api/mandate/${r.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
    if (!res.ok) {
      setRules((rs) => rs.map((x) => (x.id === r.id ? r : x)));
      toast("Couldn't save that change", { tone: "error" });
      return;
    }
    setDirty(true);
  };
  const add = async (category: string, value: string, fitWeight: Weight, parent: string | null): Promise<boolean> => {
    const res = await fetch("/api/mandate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ category, value, fitWeight, parent }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast(body.error ?? "Couldn't add", { tone: "error" });
      return false;
    }
    setRules((rs) => [...rs, body.rule as RuleDTO]);
    setDirty(true);
    toast(body.matches != null ? `“${value}” added · mentioned in ${body.matches} existing deal${body.matches === 1 ? "" : "s"}` : `“${value}” added`, { tone: "success" });
    return true;
  };
  const remove = async (r: RuleDTO) => {
    const children =
      r.category === "Sector"
        ? rules.filter((x) => (x.category === "Industry Segment" && eq(x.parent, r.value)) || (x.category === "Keyword" && (eq(x.parent, r.value) || segments.some((s) => eq(s.parent, r.value) && eq(x.parent, s.value))))).length
        : r.category === "Industry Segment"
          ? keywords.filter((k) => eq(k.parent, r.value)).length
          : 0;
    if (!confirm(`Remove “${r.value}”${children ? ` and its ${children} segment${children === 1 ? "" : "s"}/keyword${children === 1 ? "" : "s"}` : ""}? Pausing keeps it for later instead.`)) return;
    const res = await fetch(`/api/mandate/${r.id}`, { method: "DELETE" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return toast(body.error ?? "Couldn't remove", { tone: "error" });
    const gone = new Set<string>(body.deleted ?? [r.id]);
    setRules((rs) => rs.filter((x) => !gone.has(x.id)));
    setDirty(true);
    toast(`“${r.value}” removed`);
  };
  const rescore = async () => {
    setRescoring(true);
    const res = await fetch("/api/deals/cleanup", { method: "POST" });
    const body = await res.json().catch(() => ({}));
    setRescoring(false);
    if (!res.ok) return toast(body.error ?? "Re-score failed", { tone: "error" });
    setResult(body as RescoreResult);
    setDirty(false);
    toast(`${body.deleted ?? 0} junk deals removed · ${body.outliersNulled ?? 0} impossible figures cleared · ${body.flagged ?? 0} flagged · ${body.total} re-scored · ${body.changed} updated`, { tone: "success" });
    router.refresh();
  };

  // ── groupings ──
  const segmentGroups = sectors.map((s) => ({ sector: s, items: segments.filter((g) => eq(g.parent, s.value)) }));
  const needle = q.trim().toLowerCase();
  const keywordGroups = useMemo(() => {
    const homes: { key: string; label: string; context: string; home: RuleDTO; live: boolean }[] = [];
    for (const s of sectors) {
      for (const g of segments.filter((x) => eq(x.parent, s.value))) homes.push({ key: g.id, label: g.value, context: s.value, home: g, live: s.active && g.active });
      homes.push({ key: s.id, label: `${s.value} (sector-wide)`, context: "Any segment", home: s, live: s.active });
    }
    return homes
      .map((h) => ({ ...h, items: keywords.filter((k) => eq(k.parent, h.home.value)) }))
      .filter((h) => h.items.length || h.home.category === "Industry Segment")
      .filter((h) => !needle || h.label.toLowerCase().includes(needle) || h.context.toLowerCase().includes(needle) || h.items.some((k) => k.value.toLowerCase().includes(needle)))
      .map((h) => ({ ...h, items: needle && !h.label.toLowerCase().includes(needle) && !h.context.toLowerCase().includes(needle) ? h.items.filter((k) => k.value.toLowerCase().includes(needle)) : h.items }));
  }, [sectors, segments, keywords, needle]);

  const activeCount = (xs: RuleDTO[]) => xs.filter((x) => x.active).length;

  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader
        title="Mandate & Keywords"
        subtitle={
          <span className="num">
            What counts as an LCP sector · {activeCount(sectors)} sectors · {activeCount(segments)} segments · {activeCount(keywords)} keywords active ·
            pipeline today: <span className="font-medium text-accent-deep">{badges["Strong Fit"] ?? 0} Strong</span> · {badges["Partial Fit"] ?? 0} Partial · {badges["Needs Review"] ?? 0} Needs Review · {badges["Out of Box"] ?? 0} Out of Box
          </span>
        }
        right={
          <Button variant="primary" onClick={rescore} disabled={rescoring}>
            {rescoring ? <Loader2 size={14} className="animate-spin" /> : <RefreshCcw size={14} />} {rescoring ? "Cleaning & re-scoring…" : "Re-score & Clean DB"}
          </Button>
        }
      />

      <div className="flex-1 space-y-4 px-4 py-5 md:px-8 md:py-6">
        {dirty && !rescoring && (
          <div className="toast-in flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent-line bg-accent-soft px-4 py-3 text-[12.5px] text-ink-2">
            <span>Saved. New listings use these rules on the next Refresh — re-score to update the fit badges of deals already in the pipeline.</span>
            <Button variant="primary" onClick={rescore}>
              <RefreshCcw size={13} /> Re-score now
            </Button>
          </div>
        )}
        {result && !dirty && (
          <div className="toast-in flex flex-wrap items-center gap-x-5 gap-y-1 rounded-xl border border-line bg-surface px-4 py-3 text-[12.5px] text-ink-2">
            <span className="font-medium text-ink">Re-scored {result.total} deals</span>
            <span className="num">{result.changed} updated · {result.reclassified} re-classified</span>
            {(["Strong Fit", "Partial Fit", "Needs Review", "Out of Box"] as const).map((b) => (
              <span key={b} className="num">
                {b}: {result.before[b] ?? 0} → <span className="font-medium text-ink">{result.after[b] ?? 0}</span>
              </span>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          {/* Target Sectors */}
          <section className="rounded-xl border border-line bg-surface p-4 md:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-serif text-[19px] font-medium text-ink">Industry registry</h2>
              <p className="mt-0.5 text-[12px] text-muted">One shared list drives deal scoring and the Include / Exclude sector filters on Deal Pipeline and Email Dealflow.</p>
            </div>
            <span className="inline-flex overflow-hidden rounded-md border border-line text-[12px]">
              {(["include", "exclude"] as const).map((m) => (
                <button key={m} onClick={() => setMode(m)} className={cx("px-3 py-1.5 font-medium", mode === m ? "bg-accent text-on-accent" : "bg-surface text-ink-2 hover:bg-line-2")}>Mode: {m === "include" ? "Include" : "Exclude"}</button>
              ))}
            </span>
          </div>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {(mode === "include" ? INCLUDED_SECTOR_PILLARS : EXCLUDED_SECTOR_CATEGORIES).map((g) => (
              <div key={g.name} className="rounded-lg border border-line-2 p-3">
                <div className="text-[12.5px] font-medium text-ink">{g.name}</div>
                <div className="mt-1 text-[11.5px] leading-[1.6] text-muted">{g.keywords.join(" · ")}</div>
              </div>
            ))}
            {mode === "include" && sectors.filter((r) => !INCLUDED_SECTOR_PILLARS.some((p) => eq(p.name, r.value))).map((r) => (
              <div key={r.id} className="rounded-lg border border-dashed border-line p-3">
                <div className="text-[12.5px] font-medium text-ink">{r.value} <span className="font-normal text-faint">· custom / legacy sector</span></div>
              </div>
            ))}
          </div>
        </section>

        <Card i={0} title="Target Sectors" hint="A deal must land in an active sector to pass the sector pillar. Partial Fit caps it at a Partial Fit badge.">
            <div className="flex flex-wrap gap-2">
              {sectors.map((s) => (
                <Pill key={s.id} r={s} large onToggle={() => patch(s, { active: !s.active })} onWeight={(w) => patch(s, { fitWeight: w })} onRemove={() => remove(s)} />
              ))}
              <AddPill label="Sector" placeholder="e.g. Education Services" onAdd={(v, w) => add("Sector", v, w, null)} />
            </div>
          </Card>

          {/* Industry Segments */}
          <Card i={1} title="Industry Segments" hint="Sub-verticals within each sector — deals are labelled with the best-matching segment.">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {segmentGroups.map(({ sector, items }) => (
                <div key={sector.id} className={cx("transition-opacity", !sector.active && "opacity-50")}>
                  <GroupLabel label={sector.value} note={!sector.active ? "Sector paused" : `${activeCount(items)} active`} />
                  <div className="flex flex-wrap gap-1.5">
                    {items.map((g) => (
                      <Pill key={g.id} r={g} onToggle={() => patch(g, { active: !g.active })} onWeight={(w) => patch(g, { fitWeight: w })} onRemove={() => remove(g)} />
                    ))}
                    <AddPill label="Segment" placeholder="New segment" onAdd={(v, w) => add("Industry Segment", v, w, sector.value)} />
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>

        {/* Deal Keywords */}
        <Card
          i={2}
          title="Deal Keywords"
          hint="Phrases matched in a listing's title and description (title hits count triple). Plain words match whole words; “landscap*” matches any ending; “(a|b)” matches either."
          right={
            <div className="relative">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find keyword or segment…" className="h-8 w-full rounded-md border border-line bg-surface pl-8 pr-2 text-[12px] outline-none transition-colors placeholder:text-faint focus:border-accent sm:w-[220px]" />
            </div>
          }
        >
          <div className="grid grid-cols-1 gap-x-6 gap-y-5 md:grid-cols-2 2xl:grid-cols-3">
            {keywordGroups.map((g) => (
              <div key={g.key} className={cx("transition-opacity", !g.live && "opacity-50")}>
                <GroupLabel label={g.label} note={!g.live ? "Paused upstream" : g.context} />
                <div className="flex flex-wrap gap-1.5">
                  {g.items.map((k) => (
                    <Pill key={k.id} r={k} mono onToggle={() => patch(k, { active: !k.active })} onWeight={(w) => patch(k, { fitWeight: w })} onRemove={() => remove(k)} />
                  ))}
                  {!needle && <AddPill label="Keyword" placeholder="keyword" onAdd={(v, w) => add("Keyword", v, w, g.home.value)} />}
                </div>
              </div>
            ))}
            {keywordGroups.length === 0 && <div className="text-[12.5px] text-muted">No keywords match “{q}”.</div>}
          </div>
        </Card>

        <p className="px-1 text-[11px] leading-[1.6] text-faint">
          <span className="mr-3 inline-flex items-center gap-1"><Dot weight="Strong Fit" /> Strong Fit</span>
          <span className="mr-3 inline-flex items-center gap-1"><Dot weight="Partial Fit" /> Partial Fit — click a dot to switch</span>
          Click a pill to pause / resume it. Size ($700K–$20M EBITDA, no revenue cap), EBITDA-tiered geography (Tier 1: NY/NJ/CT or ≤70 mi; Tier 2 above $1.5M adds MA/RI/PA, ≤200 mi) and the 8 hard sector exclusions are fixed in code.
        </p>
      </div>
    </div>
  );
}

function Card({ title, hint, i, right, children }: { title: string; hint: string; i: number; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rise rounded-xl border border-line bg-surface p-4 md:p-5" style={{ "--i": i } as React.CSSProperties}>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="font-serif text-[19px] font-medium text-ink">{title}</h2>
          <p className="mt-0.5 max-w-[640px] text-[12px] leading-[1.5] text-muted">{hint}</p>
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

function GroupLabel({ label, note }: { label: string; note: string }) {
  return (
    <div className="mb-2 flex items-baseline justify-between gap-2 border-b border-line-2 pb-1.5">
      <span className="text-[10.5px] font-semibold uppercase tracking-[0.12em] text-accent-deep">{label}</span>
      <span className="truncate text-[11px] text-faint">{note}</span>
    </div>
  );
}

function Dot({ weight, onClick }: { weight: string; onClick?: () => void }) {
  const strong = weight === "Strong Fit";
  const cls = cx("inline-block h-2 w-2 shrink-0 rounded-full border transition-colors duration-200", strong ? "border-pos bg-pos" : "border-faint bg-surface");
  if (!onClick) return <span className={cls} />;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      title={`${weight} — click for ${strong ? "Partial Fit" : "Strong Fit"}`}
      aria-label={`Weight: ${weight}. Switch to ${strong ? "Partial Fit" : "Strong Fit"}`}
      className="-m-1 flex items-center justify-center rounded-full p-1 hover:bg-line-2"
    >
      <span className={cls} />
    </button>
  );
}

function Pill({ r, onToggle, onWeight, onRemove, large, mono }: { r: RuleDTO; onToggle: () => void; onWeight: (w: Weight) => void; onRemove: () => void; large?: boolean; mono?: boolean }) {
  return (
    <span
      className={cx(
        "group/pill inline-flex max-w-full items-center gap-1.5 rounded-full border pl-2 pr-1 transition-[background-color,border-color,opacity] duration-200",
        large ? "py-1 text-[13px]" : "py-0.5 text-[12px]",
        r.active ? "border-line bg-surface text-ink hover:border-accent-line" : "border-dashed border-line bg-alabaster text-faint",
      )}
    >
      <Dot weight={r.fitWeight} onClick={() => onWeight(r.fitWeight === "Strong Fit" ? "Partial Fit" : "Strong Fit")} />
      <button type="button" onClick={onToggle} title={r.active ? "Active — click to pause" : "Paused — click to resume"} className={cx("truncate text-left", mono && "font-mono text-[11.5px]", !r.active && "line-through decoration-faint")}>
        {r.value}
      </button>
      <button type="button" onClick={onRemove} aria-label={`Remove ${r.value}`} className="rounded-full p-0.5 text-faint opacity-60 transition-opacity hover:bg-line-2 hover:text-neg group-hover/pill:opacity-100">
        <X size={11} />
      </button>
    </span>
  );
}

function AddPill({ label, placeholder, onAdd }: { label: string; placeholder: string; onAdd: (v: string, w: Weight) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState("");
  const [w, setW] = useState<Weight>("Strong Fit");
  const [busy, setBusy] = useState(false);
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1 rounded-full border border-dashed border-line-strong px-2 py-0.5 text-[12px] text-muted transition-colors hover:border-accent hover:text-accent-deep">
        <Plus size={11} /> {label}
      </button>
    );
  const submit = async () => {
    if (v.trim().length < 2 || busy) return;
    setBusy(true);
    const ok = await onAdd(v.trim(), w);
    setBusy(false);
    if (ok) setV("");
  };
  return (
    <span className="fade-in inline-flex items-center gap-1 rounded-full border border-accent bg-surface py-0.5 pl-1.5 pr-1 shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-accent)_14%,transparent)]">
      <button
        type="button"
        onClick={() => setW(w === "Strong Fit" ? "Partial Fit" : "Strong Fit")}
        title={`Adding as ${w} — click to switch`}
        className={cx("rounded-full px-1.5 py-px text-[10.5px] font-medium transition-colors", w === "Strong Fit" ? "border border-pos-line bg-pos-soft text-pos" : "border border-accent-line bg-accent-soft text-accent-deep")}
      >
        {w === "Strong Fit" ? "Strong" : "Partial"}
      </button>
      <input
        autoFocus
        value={v}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void submit();
          }
          if (e.key === "Escape") setOpen(false);
        }}
        onBlur={() => !v.trim() && setOpen(false)}
        placeholder={placeholder}
        className="w-[150px] bg-transparent px-1 text-[12px] outline-none placeholder:text-faint"
      />
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={submit} disabled={busy || v.trim().length < 2} className="rounded-full bg-ink px-2 py-px text-[11px] font-medium text-on-accent disabled:opacity-40">
        {busy ? <Loader2 size={11} className="animate-spin" /> : "Add"}
      </button>
    </span>
  );
}
