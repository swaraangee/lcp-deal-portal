"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Copy, Search, X } from "lucide-react";
import { cx } from "@/lib/format";

export function FitBadge({ fit, size = "sm" }: { fit: string; size?: "sm" | "md" }) {
  const cls =
    fit === "Strong Fit"
      ? "bg-gold text-white border-gold"
      : fit === "Partial Fit"
        ? "bg-white text-ink-2 border-[#94A3B8]"
        : "bg-line-2 text-faint border-line";
  return (
    <span className={cx("inline-flex items-center whitespace-nowrap rounded-full border font-medium", size === "md" ? "px-2.5 py-0.5 text-[12px]" : "px-2 py-px text-[11px]", cls)}>
      {fit === "Strong Fit" && <span className="mr-1 text-[9px]">◆</span>}
      {fit}
    </span>
  );
}

export function Chip({ children, tone = "default", className, title }: { children: React.ReactNode; tone?: "default" | "gold" | "pos" | "neg" | "ink" | "faint"; className?: string; title?: string }) {
  const tones = {
    default: "border-line bg-white text-ink-2",
    gold: "border-gold-line bg-gold-soft text-gold-deep",
    pos: "border-[#bbf7d0] bg-pos-soft text-pos",
    neg: "border-[#fecdca] bg-neg-soft text-neg",
    ink: "border-ink bg-ink text-white",
    faint: "border-line bg-line-2 text-muted",
  } as const;
  return (
    <span title={title} className={cx("inline-flex items-center gap-1 whitespace-nowrap rounded border px-1.5 py-px text-[11px] font-medium leading-4", tones[tone], className)}>
      {children}
    </span>
  );
}

export function CopyButton({ value, label, className }: { value?: string | null; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  if (!value) return null;
  return (
    <button
      type="button"
      title={`Copy ${label ?? ""}`.trim()}
      onClick={async (e) => {
        e.stopPropagation();
        try {
          await navigator.clipboard.writeText(value);
          setDone(true);
          setTimeout(() => setDone(false), 1200);
        } catch {
          /* clipboard blocked */
        }
      }}
      className={cx("inline-flex h-5 w-5 items-center justify-center rounded text-faint hover:bg-line-2 hover:text-ink", className)}
    >
      {done ? <Check size={12} className="text-pos" /> : <Copy size={12} />}
    </button>
  );
}

export function useClickOutside<T extends HTMLElement>(open: boolean, onClose: () => void) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", h);
    document.addEventListener("keydown", k);
    return () => {
      document.removeEventListener("mousedown", h);
      document.removeEventListener("keydown", k);
    };
  }, [open, onClose]);
  return ref;
}

export interface Option {
  value: string;
  label: string;
  group?: string;
  indent?: boolean;
  count?: number;
}

export function MultiSelect({ label, options, value, onChange, searchable = true, width = 260 }: { label: string; options: Option[]; value: string[]; onChange: (v: string[]) => void; searchable?: boolean; width?: number }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useClickOutside<HTMLDivElement>(open, () => setOpen(false));
  const filtered = useMemo(() => options.filter((o) => !q || o.label.toLowerCase().includes(q.toLowerCase()) || o.group?.toLowerCase().includes(q.toLowerCase())), [options, q]);
  const toggle = (v: string) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  const summary = value.length === 0 ? "All" : value.length === 1 ? (options.find((o) => o.value === value[0])?.label ?? value[0]) : `${value.length} selected`;

  let lastGroup: string | undefined;
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={cx("flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12px] transition-colors", value.length ? "border-gold-line bg-gold-soft text-ink" : "border-line bg-white text-ink-2 hover:border-[#cbd5e1]")}
      >
        <span className="text-muted">{label}:</span>
        <span className="max-w-[140px] truncate font-medium">{summary}</span>
        {value.length > 0 ? (
          <X
            size={12}
            className="text-muted hover:text-ink"
            onClick={(e) => {
              e.stopPropagation();
              onChange([]);
            }}
          />
        ) : (
          <ChevronDown size={13} className="text-faint" />
        )}
      </button>
      {open && (
        <div className="fade-in absolute left-0 top-9 z-40 rounded-lg border border-line bg-white shadow-[0_8px_24px_-12px_rgba(15,23,42,0.18)]" style={{ width }}>
          {searchable && (
            <div className="flex items-center gap-2 border-b border-line px-2.5 py-2">
              <Search size={13} className="text-faint" />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${label.toLowerCase()}…`} className="w-full bg-transparent text-[12px] outline-none placeholder:text-faint" />
            </div>
          )}
          <div className="scroll-thin max-h-72 overflow-y-auto py-1">
            {filtered.length === 0 && <div className="px-3 py-2 text-[12px] text-faint">No matches</div>}
            {filtered.map((o) => {
              const header = o.group && o.group !== lastGroup ? o.group : null;
              lastGroup = o.group;
              const on = value.includes(o.value);
              return (
                <div key={o.value}>
                  {header && <div className="px-3 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-faint">{header}</div>}
                  <button type="button" onClick={() => toggle(o.value)} className={cx("flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] hover:bg-line-2", o.indent && "pl-7")}>
                    <span className={cx("flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border", on ? "border-gold bg-gold" : "border-[#cbd5e1] bg-white")}>{on && <Check size={10} className="text-white" strokeWidth={3} />}</span>
                    <span className="flex-1 truncate">{o.label}</span>
                    {o.count != null && <span className="num text-[11px] text-faint">{o.count}</span>}
                  </button>
                </div>
              );
            })}
          </div>
          {value.length > 0 && (
            <div className="flex justify-end border-t border-line px-2 py-1.5">
              <button className="text-[11px] text-muted hover:text-ink" onClick={() => onChange([])}>
                Clear
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function Toggle({ on, onChange, children }: { on: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={() => onChange(!on)}
      aria-pressed={on}
      className={cx("flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12px] transition-colors", on ? "border-gold bg-gold-soft font-medium text-ink" : "border-line bg-white text-ink-2 hover:border-[#cbd5e1]")}
    >
      <span className={cx("h-1.5 w-1.5 rounded-full", on ? "bg-gold" : "bg-[#cbd5e1]")} />
      {children}
    </button>
  );
}

export function PageHeader({ title, subtitle, right }: { title: string; subtitle?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <header className="flex items-end justify-between gap-4 border-b border-line bg-white px-7 pb-4 pt-5">
      <div>
        <h1 className="font-serif text-[26px] font-medium leading-tight tracking-tight text-ink">{title}</h1>
        {subtitle && <div className="mt-0.5 text-[12px] text-muted">{subtitle}</div>}
      </div>
      {right && <div className="flex items-center gap-2">{right}</div>}
    </header>
  );
}

export function Button({ children, variant = "secondary", className, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" }) {
  const v = {
    primary: "bg-gold text-white border-gold hover:bg-gold-deep hover:border-gold-deep",
    secondary: "bg-white text-ink border-line hover:border-[#cbd5e1] hover:bg-alabaster",
    ghost: "bg-transparent border-transparent text-ink-2 hover:bg-line-2",
  } as const;
  return (
    <button {...rest} className={cx("inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-[12px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60", v[variant], className)}>
      {children}
    </button>
  );
}
