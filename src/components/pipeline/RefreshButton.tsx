"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { RefreshCw, X } from "lucide-react";
import { Button, toast as notify } from "../ui";

interface Progress {
  id: string;
  status: string;
  sourcesAttempted: number;
  sourcesSucceeded: number;
  totalSources: number;
  remaining: number;
  listingsFound: number;
  newDeals: number;
  duplicates: number;
  finishedAt: string | null;
  busy?: boolean;
}

/**
 * Drives a serverless refresh: POST /api/refresh runs the first time-boxed step, then this loop calls
 * /api/refresh/step until the queue is empty. If a teammate's step holds the lease, it waits and re-polls.
 */
export function RefreshButton({ onDone }: { onDone: (finishedAt: string) => void | Promise<void> }) {
  const [p, setP] = useState<Progress | null>(null);
  const [toast, setToast] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const alive = useRef(true);
  const running = p?.status === "running";

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const call = async (url: string, method: "POST" | "GET") => {
    const res = await fetch(url, { method, cache: "no-store" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error ?? `Refresh failed (${res.status})`);
    return body as Progress;
  };

  const start = async () => {
    setToast(false);
    setErr(null);
    setP({ id: "", status: "running", sourcesAttempted: 0, sourcesSucceeded: 0, totalSources: 0, remaining: 0, listingsFound: 0, newDeals: 0, duplicates: 0, finishedAt: null });
    try {
      let snap = await call("/api/refresh", "POST");
      while (alive.current && snap.status === "running") {
        setP(snap);
        if (snap.busy) await new Promise((r) => setTimeout(r, 3000)); // another step is working
        snap = await call(`/api/refresh/step?id=${snap.id}`, "POST");
      }
      if (!alive.current) return;
      setP(snap);
      setToast(true);
      await onDone(snap.finishedAt ?? new Date().toISOString());
      notify(snap.status === "failed" ? "Refresh failed — see Refresh Logs" : `Deal feed refreshed · ${snap.newDeals} new deal${snap.newDeals === 1 ? "" : "s"}`, { tone: snap.status === "failed" ? "error" : "success" });
    } catch (e) {
      setErr((e as Error).message);
      setP((x) => (x ? { ...x, status: "failed" } : x));
      setToast(true);
      notify("Refresh interrupted — click Refresh again to resume", { tone: "error" });
    }
  };

  return (
    <div className="relative">
      <Button variant="primary" onClick={start} disabled={running}>
        <RefreshCw size={14} className={running ? "animate-spin [animation-duration:1.4s]" : ""} />
        {running ? (
          <span className="num">
            Scraping {p!.sourcesAttempted}/{p!.totalSources || "…"} · {p!.newDeals} new
          </span>
        ) : (
          "Refresh Deal Feed"
        )}
      </Button>
      {toast && p && p.status !== "running" && (
        <div className="toast-in absolute right-0 top-10 z-40 w-[min(310px,88vw)] rounded-lg border border-line bg-surface p-3 text-[12px] shadow-[0_8px_24px_-12px_rgba(15,23,42,0.25)]">
          <div className="flex items-start justify-between">
            <div className="font-medium text-ink">{err ? "Refresh interrupted" : `Refresh ${p.status === "success" ? "complete" : p.status === "partial" ? "complete (some sources skipped/failed)" : "failed"}`}</div>
            <button onClick={() => setToast(false)} className="text-faint hover:text-ink" aria-label="Dismiss">
              <X size={13} />
            </button>
          </div>
          {err ? (
            <div className="mt-1 text-neg">{err} — click Refresh again to resume where it stopped.</div>
          ) : (
            <div className="num mt-1 text-muted">
              {p.sourcesSucceeded}/{p.sourcesAttempted} sources · {p.listingsFound} listings · <span className="font-medium text-ink">{p.newDeals} new</span> · {p.duplicates} duplicates
            </div>
          )}
          <Link href="/logs" className="mt-1.5 inline-block text-accent-deep hover:underline">
            View refresh log →
          </Link>
        </div>
      )}
    </div>
  );
}
