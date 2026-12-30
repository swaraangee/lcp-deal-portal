"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, CircleAlert, CircleCheck, Copy, Search, X } from "lucide-react";
import { cx } from "@/lib/format";
import { ThemeToggle } from "./Theme";

/** Strong Fit = emerald, Partial Fit = navy outline, Needs Review = plain outline, Low Fit / Out of Box = muted slate. Same scale in both themes. */
export function FitBadge({ fit, size = "sm" }: { fit: string; size?: "sm" | "md" }) {
  const cls =
    fit === "Strong Fit"
      ? "bg-pos-soft text-pos border-pos-line"
      : fit === "Partial Fit"
        ? "bg-accent-soft text-accent-deep border-accent-line"
        : fit === "Needs Review"
          ? "bg-surface text-ink-2 border-line-strong"
          : "bg-line-2 text-muted border-line";
  const dot = fit === "Strong Fit" ? "bg-pos" : fit === "Partial Fit" ? "bg-accent" : "bg-faint";
  return (
    <span className={cx("inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border font-medium tracking-[0.01em]", size === "md" ? "px-2.5 py-0.5 text-[12px]" : "px-2 py-px text-[11px]", cls)}>
      <span aria-hidden className={cx("h-1.5 w-1.5 shrink-0 rounded-full", dot)} />
      {fit}
    </span>
  );
}

export function Chip({ children, tone = "default", className, title }: { children: React.ReactNode; tone?: "default" | "gold" | "pos" | "neg" | "ink" | "faint"; className?: string; title?: string }) {
  const tones = {
    default: "border-line bg-surface text-ink-2",
    gold: "border-accent-line bg-accent-soft text-accent-deep",
    pos: "border-pos-line bg-pos-soft text-pos",
    neg: "border-neg-line bg-neg-soft text-neg",
    ink: "border-ink bg-ink text-on-accent",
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

export function MultiSelect({ label, options, value, onChange, searchable = true, width = 260, countBadge = false }: { countBadge?: boolean; label: string; options: Option[]; value: string[]; onChange: (v: string[]) => void; searchable?: boolean; width?: number }) {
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
        className={cx("flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12px] transition-colors", value.length ? "border-accent-line bg-accent-soft text-ink" : "border-line bg-surface text-ink-2 hover:border-line-strong")}
      >
        {countBadge ? (
          <span className="font-medium">{label}{value.length ? ` (${value.length})` : ""}</span>
        ) : (
          <>
            <span className="text-muted">{label}:</span>
            <span className="max-w-[140px] truncate font-medium">{summary}</span>
          </>
        )}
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
        <div className="fade-in absolute left-0 top-9 z-40 rounded-lg border border-line bg-surface shadow-[0_8px_24px_-12px_rgba(15,23,42,0.18)]" style={{ width }}>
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
                    <span className={cx("flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border", on ? "border-accent bg-accent" : "border-line-strong bg-surface")}>{on && <Check size={10} className="text-on-accent" strokeWidth={3} />}</span>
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
      className={cx("flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12px] transition-colors", on ? "border-accent bg-accent-soft font-medium text-ink" : "border-line bg-surface text-ink-2 hover:border-line-strong")}
    >
      <span className={cx("h-1.5 w-1.5 rounded-full", on ? "bg-accent" : "bg-line-strong")} />
      {children}
    </button>
  );
}

export function PageHeader({ title, subtitle, right }: { title: string; subtitle?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <header className="reveal-head flex flex-col gap-3 border-b border-line bg-surface px-4 pb-4 pt-5 md:flex-row md:items-end md:justify-between md:gap-4 md:px-8 md:pt-6">
      <div className="min-w-0">
        <h1 className="font-serif text-[23px] font-medium leading-tight tracking-tight text-ink md:text-[27px]">{title}</h1>
        {subtitle && <div className="mt-1 text-[12px] leading-[1.5] text-muted">{subtitle}</div>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {right}
        {/* mobile already has the toggle in its top bar */}
        <ThemeToggle className="hidden md:inline-flex" />
      </div>
    </header>
  );
}

/** New York time wherever it is rendered: Vercel's servers run on UTC. */
const fmtEastern = (iso: string) => `${new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} ET`;

/** Header line shown when the daily 8 AM run didn't start. */
export function MissedRunNote({ missed }: { missed?: { due: string; lastRun: string | null } | null }) {
  if (!missed) return null;
  return (
    <span className="mt-0.5 block font-medium text-neg" role="status">
      Scheduled run missed: the {fmtEastern(missed.due)} refresh didn’t start. {missed.lastRun ? `Last scheduled run: ${fmtEastern(missed.lastRun)}.` : "No scheduled run is on record yet."}
    </span>
  );
}

/** Segmented control whose active pill glides between options. */
export function Segmented<T extends string>({ value, onChange, options, className }: { value: T; onChange: (v: T) => void; options: [T, React.ReactNode][]; className?: string }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => {
      const el = wrap.current?.querySelector<HTMLButtonElement>(`[data-v="${CSS.escape(value)}"]`);
      if (el) setPill({ left: el.offsetLeft, width: el.offsetWidth });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (wrap.current) ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [value, options.length]);
  return (
    <div ref={wrap} role="tablist" className={cx("relative flex h-8 shrink-0 items-center rounded-md border border-line bg-alabaster p-0.5 text-[12px]", className)}>
      {pill && <span aria-hidden className="ease-spring absolute bottom-0.5 top-0.5 rounded bg-surface shadow-[0_0_0_1px_var(--color-line),0_1px_2px_rgba(15,23,42,0.06)] transition-[left,width] duration-300" style={{ left: pill.left, width: pill.width }} />}
      {options.map(([v, l]) => (
        <button key={v} data-v={v} role="tab" aria-selected={value === v} onClick={() => onChange(v)} className={cx("relative z-10 h-full whitespace-nowrap rounded px-2.5 transition-colors duration-200", value === v ? "font-medium text-ink" : "text-muted hover:text-ink")}>
          {l}
        </button>
      ))}
    </div>
  );
}

// ── Toasts ──────────────────────────────────────────────────────────────────
type ToastTone = "default" | "success" | "error";
interface ToastMsg {
  id: number;
  text: string;
  tone: ToastTone;
  action?: { label: string; run: () => void };
}
let toastSeq = 0;

/** Fire-and-forget notification; rendered by <Toaster /> in the root layout. */
export function toast(text: string, opts: { tone?: ToastTone; action?: ToastMsg["action"]; ms?: number } = {}) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("lcp-toast", { detail: { id: ++toastSeq, text, tone: opts.tone ?? "default", action: opts.action, ms: opts.ms ?? 3200 } }));
}

export function Toaster() {
  const [items, setItems] = useState<(ToastMsg & { leaving?: boolean })[]>([]);
  useEffect(() => {
    const dismiss = (id: number) => {
      setItems((xs) => xs.map((x) => (x.id === id ? { ...x, leaving: true } : x)));
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 220);
    };
    const on = (e: Event) => {
      const t = (e as CustomEvent<ToastMsg & { ms: number }>).detail;
      setItems((xs) => [...xs.slice(-2), t]);
      setTimeout(() => dismiss(t.id), t.ms);
    };
    window.addEventListener("lcp-toast", on);
    return () => window.removeEventListener("lcp-toast", on);
  }, []);
  return (
    <div aria-live="polite" className="pointer-events-none fixed bottom-4 left-1/2 z-[70] flex w-[min(92vw,380px)] -translate-x-1/2 flex-col gap-2 md:left-auto md:right-5 md:translate-x-0">
      {items.map((t) => (
        <div key={t.id} className={cx("pointer-events-auto flex items-center gap-2.5 rounded-lg border border-line bg-ink px-3.5 py-2.5 text-[12.5px] text-on-accent shadow-[0_16px_40px_-16px_rgba(15,23,42,0.6)]", t.leaving ? "fade-out" : "toast-in")}>
          {t.tone === "success" ? <CircleCheck size={15} className="shrink-0 text-toast-accent" /> : t.tone === "error" ? <CircleAlert size={15} className="shrink-0 text-toast-neg" /> : null}
          <span className="flex-1">{t.text}</span>
          {t.action && (
            <button
              onClick={() => {
                t.action!.run();
                setItems((xs) => xs.filter((x) => x.id !== t.id));
              }}
              className="shrink-0 rounded px-1.5 py-0.5 text-[12px] font-medium text-toast-accent hover:bg-on-accent/10"
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

export function Button({ children, variant = "secondary", className, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" }) {
  const v = {
    primary: "bg-accent text-on-accent border-accent shadow-[0_1px_2px_rgb(var(--shadow-tint)/0.12)] hover:bg-accent-deep hover:border-accent-deep",
    secondary: "bg-surface text-ink border-line shadow-[0_1px_2px_rgb(var(--shadow-tint)/0.04)] hover:border-line-strong hover:bg-alabaster",
    ghost: "bg-transparent border-transparent text-ink-2 hover:bg-line-2",
  } as const;
  return (
    <button {...rest} className={cx("press inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-[12px] font-medium transition-[colors,transform] disabled:cursor-not-allowed disabled:opacity-60", v[variant], className)}>
      {children}
    </button>
  );
}

/** Location text with its "(inferred)" / "(from doc)" hint set in a quiet tone. */
export function LocationText({ text }: { text: string }) {
  const m = text.match(/^(.*?)\s*(\((?:inferred|from doc)[^)]*\))\s*$/i);
  return m ? <>{m[1]} <span className="text-[0.88em] text-faint">{m[2]}</span></> : <>{text}</>;
}
