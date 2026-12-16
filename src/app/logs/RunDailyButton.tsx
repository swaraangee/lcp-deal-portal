"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, toast } from "@/components/ui";

/** Runs the same job as the 8:00 AM cron: inbox sync, then every active source (driven step by step from here). */
export function RunDailyButton() {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async () => {
    setBusy("Syncing inbox…");
    try {
      const res = await fetch("/api/cron/daily-refresh", { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Daily refresh failed");
      router.refresh();
      let snap: { status?: string; remaining?: number } = { status: "running" };
      for (let i = 0; i < 80 && body.logId && snap.status === "running"; i++) {
        setBusy(`Scanning sources… ${snap.remaining != null ? `${snap.remaining} left` : ""}`);
        const r = await fetch(`/api/refresh/step?id=${body.logId}`, { method: "POST" });
        snap = await r.json().catch(() => ({ status: "failed" }));
        if ((snap as { busy?: boolean }).busy) await new Promise((ok) => setTimeout(ok, 4000));
        router.refresh();
      }
      toast(`Daily refresh ${snap.status ?? "done"} · ${body.emailsImported ?? 0} emails imported`, { tone: snap.status === "failed" ? "error" : "success" });
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setBusy(null);
      router.refresh();
    }
  };
  return (
    <Button variant="primary" onClick={run} disabled={Boolean(busy)}>
      {busy ?? "Run Daily Refresh Now"}
    </Button>
  );
}
