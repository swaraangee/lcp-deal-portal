"use client";

import { useEffect, useState } from "react";
import { Bookmark, Plus, X } from "lucide-react";
import { textInExclusion } from "@/lib/criteria";
import { EXCLUDED_SECTOR_CATEGORIES, INCLUDED_SECTOR_PILLARS } from "@/lib/constants/sectors";
import { cx } from "@/lib/format";
import { MultiSelect, toast, type Option } from "./ui";

/** Filters a saved search can restore. Both Deal Pipeline and Email Dealflow understand this shape. */
export interface SavedView {
  fit: "all" | "priority" | "strong" | "partial" | "review" | "out";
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

/**
 * Sector filter options — the same complete list in Include and Exclude mode: the 5 included B2B pillars, the 8 hard
 * exclusions (both from lib/constants/sectors.ts) and every Mandate / data sector (incl. custom industries added on the Mandate page).
 */
export function sectorFilterOptions(mandateSectors: string[], dataSectors: string[]): Option[] {
  const known = new Set([...INCLUDED_SECTOR_PILLARS, ...EXCLUDED_SECTOR_CATEGORIES].map((g) => g.name));
  const others = [...new Set([...mandateSectors, ...dataSectors])].filter((s) => s && s !== "Other" && !known.has(s)).sort();
  return [
    ...INCLUDED_SECTOR_PILLARS.map((g) => ({ value: `P:${g.name}`, label: g.name, group: "Included B2B pillars" })),
    ...EXCLUDED_SECTOR_CATEGORIES.map((g) => ({ value: `X:${g.name}`, label: g.name, group: "Hard exclusions" })),
    ...others.map((s) => ({ value: `S:${s}`, label: s, group: "Mandate & data sectors" })),
  ];
}
export const excludeOptions = (dbSectors: string[]) => sectorFilterOptions([], dbSectors);

const groupByName = new Map([...INCLUDED_SECTOR_PILLARS, ...EXCLUDED_SECTOR_CATEGORIES].map((g) => [g.name, g]));
/** True when a row falls in any selected pillar / exclusion category / sector (by classification, or keywords in its title). */
export function isExcluded(values: string[], row: { sector?: string | null; subVertical?: string | null; title?: string | null }): boolean {
  for (const x of values) {
    const v = x.slice(2);
    if (x.startsWith("S:")) {
      if (row.sector === v || row.subVertical === v) return true;
    } else if (x.startsWith("P:")) {
      const g = groupByName.get(v);
      if (row.sector === v || (g && row.title && g.keywords.some((k) => keywordRegex(k).test(row.title!)))) return true;
    } else if (row.subVertical === v || (row.title && textInExclusion(v, row.title))) return true;
  }
  return false;
}
export const matchesSectorSelection = isExcluded;
const rxCache = new Map<string, RegExp>();
function keywordRegex(k: string) {
  let r = rxCache.get(k);
  if (!r) rxCache.set(k, (r = new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "[ -]?")}\\b`, "i")));
  return r;
}

/** Mode: Include | Exclude selector over one shared option list. */
export function SectorModeFilter({ options, include, exclude, setInclude, setExclude }: { options: Option[]; include: string[]; exclude: string[]; setInclude: (v: string[]) => void; setExclude: (v: string[]) => void }) {
  const [mode, setMode] = useState<"exclude" | "include">("exclude");
  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => setMode((m) => (m === "exclude" ? "include" : "exclude"))}
        title="Switch between hiding and requiring the selected industries"
        className="press h-8 whitespace-nowrap rounded-md border border-line bg-surface px-2 text-[12px] font-medium text-ink-2 hover:border-line-strong hover:text-ink"
      >
        Mode: {mode === "exclude" ? "Exclude" : "Include"}
        {(mode === "exclude" ? include.length : exclude.length) > 0 && <span className="ml-1 text-faint">· {mode === "exclude" ? include.length : exclude.length} {mode === "exclude" ? "included" : "excluded"}</span>}
      </button>
      {mode === "exclude" ? (
        <MultiSelect key="x" label="Exclude Sectors" countBadge options={options} value={exclude} onChange={setExclude} width={340} />
      ) : (
        <MultiSelect key="i" label="Include Sectors" countBadge options={options} value={include} onChange={setInclude} width={340} />
      )}
    </div>
  );
}

/** Two-letter state at the end of a "City, ST" location. */
export const stateOfLocation = (s?: string | null) => s?.replace(/\s*\((inferred|from doc)[^)]*\)\s*$/i, "").match(/\b([A-Z]{2})\b\s*$/)?.[1] ?? null;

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
