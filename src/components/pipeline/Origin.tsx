"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, MapPin, RotateCcw } from "lucide-react";
import type { DealDTO } from "@/lib/types";
import { HQ } from "@/lib/criteria";
import { cx } from "@/lib/format";
import { useClickOutside } from "../ui";

/**
 * Per-analyst drive-time origin. Default = LCP HQ (Great Neck), whose drive times are stored on each deal
 * and drive the 120-min / 60-mi mandate flag. A custom origin (city / airport) only changes what this
 * analyst sees in the Drive column and the "Within 60m" toggle — scoring and the 5-state filter stay LCP-wide.
 */
const KEY = "lcp.origin.v1";

interface CustomOrigin {
  query: string;
  lat: number;
  lng: number;
  method: string;
  computedAt: string;
  drives: Record<string, { minutes: number; miles: number }>;
}

export interface DriveView {
  minutes: number | null;
  miles: number | null;
  method: string | null;
}

export function useOrigin(deals: DealDTO[]) {
  const [origin, setOrigin] = useState<CustomOrigin | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) setOrigin(JSON.parse(raw) as CustomOrigin);
    } catch {
      /* storage unavailable or corrupt → HQ */
    }
  }, []);

  const persist = (o: CustomOrigin | null) => {
    setOrigin(o);
    try {
      if (o) localStorage.setItem(KEY, JSON.stringify(o));
      else localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
  };

  const compute = useCallback(async (query: string) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/drive-matrix", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ origin: query }) });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Couldn't compute drive times");
      persist({ query: body.origin.query, lat: body.origin.lat, lng: body.origin.lng, method: body.method, computedAt: body.computedAt, drives: body.drives });
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  // New located deals since the matrix was computed (e.g. after a refresh) → recompute once.
  const missing = useMemo(() => (origin ? deals.filter((d) => d.lat != null && !origin.drives[d.id]).length : 0), [deals, origin]);
  useEffect(() => {
    if (origin && missing > 0 && !busy) void compute(origin.query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missing]);

  const driveFor = useCallback(
    (d: DealDTO): DriveView => {
      if (!origin) return { minutes: d.driveMinutes, miles: d.driveMiles, method: d.driveMethod };
      const r = origin.drives[d.id];
      return r ? { minutes: r.minutes, miles: r.miles, method: origin.method } : { minutes: null, miles: null, method: null };
    },
    [origin],
  );

  const shortLabel = origin ? origin.query.split(",")[0].slice(0, 28) : "Great Neck HQ";
  return { origin, isCustom: Boolean(origin), label: shortLabel, fullLabel: origin?.query ?? HQ.address, driveFor, compute, reset: () => persist(null), busy, error };
}

export function OriginControl({ o }: { o: ReturnType<typeof useOrigin> }) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const ref = useClickOutside<HTMLDivElement>(open, () => setOpen(false));
  useEffect(() => {
    if (open) setValue(o.origin?.query ?? "");
  }, [open, o.origin]);

  return (
    <div ref={ref} className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        title={`Drive times from: ${o.fullLabel}`}
        className={cx("flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12px]", o.isCustom ? "border-accent-line bg-accent-soft" : "border-line bg-surface text-ink-2 hover:border-line-strong")}
      >
        {o.busy ? <Loader2 size={13} className="animate-spin text-accent-deep" /> : <MapPin size={13} className={o.isCustom ? "text-accent-deep" : "text-faint"} />}
        <span className="text-muted">Origin:</span>
        <span className="max-w-[160px] truncate font-medium">{o.label}</span>
      </button>
      {open && (
        <div className="fade-in absolute left-0 top-9 z-40 w-[340px] rounded-lg border border-line bg-surface p-3 shadow-[0_8px_24px_-12px_rgba(15,23,42,0.18)]">
          <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-accent-deep">Drive-time origin</div>
          <p className="mt-1 text-[11.5px] leading-snug text-muted">
            See drive times from your own city or airport. Saved in this browser only. LCP&apos;s fit scoring and the 120-min / 60-mi radius flag always use Great Neck HQ.
          </p>
          <form
            className="mt-2.5 flex gap-1.5"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await o.compute(value)) setOpen(false);
            }}
          >
            <input
              autoFocus
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="e.g. Hoboken, NJ · JFK Airport · 10 Main St, Stamford CT"
              className="h-8 flex-1 rounded-md border border-line px-2.5 text-[12px] outline-none placeholder:text-faint focus:border-accent"
            />
            <button type="submit" disabled={o.busy || value.trim().length < 3} className="h-8 rounded-md border border-accent bg-accent px-3 text-[12px] font-medium text-on-accent hover:bg-accent-deep disabled:opacity-60">
              {o.busy ? <Loader2 size={13} className="animate-spin" /> : "Apply"}
            </button>
          </form>
          {o.error && <div className="mt-1.5 text-[11.5px] text-neg">{o.error}</div>}
          <div className="mt-2.5 flex items-center justify-between border-t border-line pt-2 text-[11.5px]">
            <span className="truncate text-faint">Default: {HQ.address}</span>
            {o.isCustom && (
              <button
                onClick={() => {
                  o.reset();
                  setOpen(false);
                }}
                className="ml-2 inline-flex shrink-0 items-center gap-1 text-accent-deep hover:underline"
              >
                <RotateCcw size={11} /> Use HQ
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
