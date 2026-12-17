"use client";

import { useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { Button, toast } from "@/components/ui";

export function VpRunButton() {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="primary"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        toast("VP refresh started — inbox + broker sites (can take a few minutes)…", { ms: 4000 });
        const res = await fetch("/api/vp/refresh", { method: "POST" }).catch(() => null);
        const out = await res?.json().catch(() => null);
        setBusy(false);
        if (out?.skipped) return toast(out.skipped, { tone: "error" });
        if (!res?.ok) return toast("VP refresh failed", { tone: "error" });
        window.location.reload();
      }}
    >
      {busy ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Run VP Refresh Now
    </Button>
  );
}
