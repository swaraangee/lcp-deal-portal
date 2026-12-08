"use client";

import { useEffect, useState } from "react";
import { Loader2, Lock } from "lucide-react";

export function LoginForm({ next }: { next: string }) {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    try {
      setName(localStorage.getItem("lcp.name") ?? "");
    } catch {
      /* storage unavailable */
    }
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const res = await fetch("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, password }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setBusy(false);
      setErr(body.error ?? "Sign-in failed");
      return;
    }
    try {
      localStorage.setItem("lcp.name", body.name);
    } catch {
      /* ignore */
    }
    window.location.assign(next);
  };

  return (
    <form onSubmit={submit} className="mt-5 space-y-3">
      <label className="block">
        <span className="mb-1 block text-[11px] text-muted">Your name</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="name"
          placeholder="e.g. Sean Malloy"
          className="h-9 w-full rounded-md border border-line bg-white px-3 text-[13px] outline-none placeholder:text-faint focus:border-gold"
        />
        <span className="mt-1 block text-[11px] text-faint">Shown on assignments and activity log entries.</span>
      </label>
      <label className="block">
        <span className="mb-1 block text-[11px] text-muted">Team password</span>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          autoFocus
          className="h-9 w-full rounded-md border border-line bg-white px-3 text-[13px] outline-none focus:border-gold"
        />
      </label>
      {err && <div className="text-[12px] text-neg">{err}</div>}
      <button
        type="submit"
        disabled={busy || name.trim().length < 2 || !password}
        className="flex h-9 w-full items-center justify-center gap-2 rounded-md border border-gold bg-gold text-[13px] font-medium text-white transition-colors hover:bg-gold-deep disabled:opacity-60"
      >
        {busy ? <Loader2 size={14} className="animate-spin" /> : <Lock size={14} />} Sign in
      </button>
    </form>
  );
}
