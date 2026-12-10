"use client";

import { useEffect, useState } from "react";
import { Bookmark, Plus, X } from "lucide-react";
import { EXCLUSION_CATEGORIES, textInExclusion } from "@/lib/criteria";
import { cx } from "@/lib/format";
import { toast, type Option } from "./ui";

/** Filters a saved search can restore. Both Deal Pipeline and Email Dealflow understand this shape. */
export interface SavedView {
  fit: "all" | "priority" | "strong" | "partial" | "out";
  ebitdaMin: number | null;
  ebitdaMax: number | null;
  states: string[];
  exclude: string[];
  sectors: string[];
  from: string;
  to: string;
}
export const EMPTY_VIEW: SavedView = { fit: "priority", ebitdaMin: null, ebitdaMax: null, states: [], exclude: [], sectors: [], from: "", to: "" };

export const STARTER_VIEWS: { name: string; view: SavedView }[] = [
  { name: "Tri-State Core ($700K–$1.5M)", view: { ...EMPTY_VIEW, ebitdaMin: 700_000, ebitdaMax: 1_500_000, states: ["NY", "NJ", "CT"] } },
  { name: "Expanded Northeast ($1.5M+)", view: { ...EMPTY_VIEW, ebitdaMin: 1_500_000, states: ["NY", "NJ", "CT", "MA", "RI", "PA"] } },
  { name: "Niche B2B / Partial Fit", view: { ...EMPTY_VIEW, fit: "partial", ebitdaMin: 700_000 } },
];

/** Exclude-Sectors options: the 8 hard-exclusion categories + the sectors found in the data. */
export function excludeOptions(dbSectors: string[]): Option[] {
  return [
    ...EXCLUSION_CATEGORIES.map((c) => ({ value: `X:${c}`, label: c, group: "Hard exclusions" })),
    ...[...new Set(dbSectors)].filter((s) => s && s !== "Other").sort().map((s) => ({ value: `S:${s}`, label: s, group: "Sectors" })),
  ];
}

/** True when a row falls in any selected exclusion (category label / sector / sub-vertical, or exclusion keywords in its title). */
export function isExcluded(exclude: string[], row: { sector?: string | null; subVertical?: string | null; title?: string | null }): boolean {
  for (const x of exclude) {
    const v = x.slice(2);
    if (x.startsWith("S:")) {
      if (row.sector === v) return true;
    } else if (row.subVertical === v || (row.title && textInExclusion(v, row.title))) return true;
  }
  return false;
}

/** Two-letter state at the end of a "City, ST" location. */
export const stateOfLocation = (s?: string | null) => s?.match(/\b([A-Z]{2})\b\s*$/)?.[1] ?? null;

export function SavedSearches({ storageKey, current, onApply }: { storageKey: string; current: SavedView; onApply: (v: SavedView) => void }) {
  const [mine, setMine] = useState<{ name: string; view: SavedView }[]>([]);
  const [sel, setSel] = useState("");
  useEffect(() => {
    try {
      setMine(JSON.parse(localStorage.getItem(storageKey) ?? "[]"));
    } catch {
      setMine([]);
    }
  }, [storageKey]);
  const persist = (next: typeof mine) => {
    setMine(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* storage blocked */ }
  };
  const all = [...STARTER_VIEWS.map((s) => ({ ...s, starter: true })), ...mine.map((s) => ({ ...s, starter: false }))];
  const picked = all.find((s) => s.name === sel);
  return (
    <div className="flex items-center gap-1.5">
      <label className="relative flex h-8 items-center gap-1.5 rounded-md border border-line bg-surface px-2 text-[12px] text-ink-2">
        <Bookmark size={12} className="text-muted" />
        <select
          value={sel}
          aria-label="Saved searches"
          onChange={(e) => {
            setSel(e.target.value);
            const hit = all.find((s) => s.name === e.target.value);
            if (hit) onApply(hit.view);
          }}
          className="max-w-[210px] bg-transparent text-[12px] outline-none"
        >
          <option value="">Saved Searches…</option>
          {all.map((s) => <option key={s.name} value={s.name}>{s.starter ? "★ " : ""}{s.name}</option>)}
        </select>
      </label>
      {picked && !picked.starter && (
        <button className="text-faint hover:text-neg" title="Delete this saved search" aria-label="Delete saved search" onClick={() => { persist(mine.filter((m) => m.name !== picked.name)); setSel(""); }}>
          <X size={13} />
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          const name = window.prompt("Name this search:")?.trim();
          if (!name) return;
          persist([...mine.filter((m) => m.name !== name), { name, view: current }]);
          setSel(name);
          toast(`Saved “${name}”`, { tone: "success", ms: 2000 });
        }}
        className="press flex h-8 items-center gap-1 rounded-md border border-line bg-surface px-2 text-[12px] font-medium text-ink-2 hover:border-line-strong hover:text-ink"
      >
        <Plus size={12} /> Save Current Search
      </button>
    </div>
  );
}

/** Compact From / To pickers + reset, shown beside the date presets. */
export function DateRangeInputs({ from, to, setFrom, setTo, onReset, className }: { from: string; to: string; setFrom: (s: string) => void; setTo: (s: string) => void; onReset: () => void; className?: string }) {
  const cls = "num h-8 rounded-md border border-line bg-surface px-1.5 text-[12px] text-ink outline-none focus:border-accent";
  return (
    <div className={cx("flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted", className)}>
      <label className="flex items-center gap-1">From <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className={cls} /></label>
      <label className="flex items-center gap-1">To <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={cls} /></label>
      {(from || to) && <button type="button" onClick={onReset} className="px-1 text-[12px] font-medium text-muted underline-offset-2 hover:text-ink hover:underline">Reset dates</button>}
    </div>
  );
}
