"use client";

import { useEffect, useState } from "react";
import { Loader2, Lock, ShieldAlert } from "lucide-react";
import { LOGIN_REVEAL_KEY } from "@/components/Reveal";

export function LoginForm({ next, portal = "LCP", passwordLabel = "Team password" }: { next: string; portal?: "LCP" | "VP"; passwordLabel?: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<{ text: string; restricted: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    try {
      setEmail(localStorage.getItem("lcp.email") ?? "");
    } catch {
      /* storage unavailable */
    }
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const res = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, portal }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setBusy(false);
      setErr({ text: body.error ?? "Sign-in failed", restricted: res.status === 403 });
      return;
    }
    try {
      localStorage.setItem("lcp.email", body.email);
      sessionStorage.setItem(LOGIN_REVEAL_KEY, "1"); // play the workspace reveal on the next (portal) load
    } catch {
      /* ignore */
    }
    window.location.assign(next);
  };

  const input = "h-10 w-full rounded-md border border-line bg-surface px-3 text-[13px] outline-none transition-colors placeholder:text-faint focus:border-accent";
  return (
    <form onSubmit={submit} className="mt-5 space-y-3.5">
      <label className="intro block" style={{ "--i": 4 } as React.CSSProperties}>
        <span className="mb-1 block text-[11px] text-muted">Work email</span>
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder={portal === "VP" ? "you@company.com" : "you@legacycp1.com"} required className={input} />
      </label>
      <label className="intro block" style={{ "--i": 5 } as React.CSSProperties}>
        <span className="mb-1 block text-[11px] text-muted">{passwordLabel}</span>
        <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required className={input} />
      </label>
      {err && (
        <div role="alert" className="fade-in flex items-start gap-2 rounded-md border border-neg-line bg-neg-soft px-3 py-2 text-[12px] text-neg">
          {err.restricted && <ShieldAlert size={14} className="mt-px shrink-0" />}
          {err.text}
        </div>
      )}
      <button
        type="submit"
        disabled={busy || !email.trim() || !password}
        style={{ "--i": 6 } as React.CSSProperties}
        className="intro press flex h-10 w-full items-center justify-center gap-2 rounded-md border border-accent bg-accent text-[13px] font-medium text-on-accent transition-colors hover:bg-accent-deep disabled:opacity-60"
      >
        {busy ? <Loader2 size={14} className="animate-spin" /> : <Lock size={14} />} Sign in
      </button>
    </form>
  );
}
