"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Loader2, Lock } from "lucide-react";
import { PageHeader } from "@/components/ui";

/** Lock screen for the acquisitions inbox — shown instead of Email Dealflow until the passcode is entered. */
export function EmailLock({ configured }: { configured: boolean }) {
  const router = useRouter();
  const [passcode, setPasscode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const res = await fetch("/api/email/authorize", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ passcode }) }).catch(() => null);
    const body = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
    if (!res?.ok) {
      setBusy(false);
      setPasscode("");
      setErr(body?.error ?? "Couldn't reach the server");
      return;
    }
    router.refresh(); // the page re-renders server-side, now unlocked
  };

  return (
    <div className="flex min-h-screen flex-col">
      <PageHeader title="Email Dealflow" subtitle="Acquisitions mailbox · restricted" />
      <div className="flex flex-1 items-start justify-center bg-alabaster px-4 py-12 md:py-20">
        <div className="rise w-full max-w-[400px] rounded-xl border border-line bg-surface p-6 shadow-[0_24px_48px_-32px_rgb(var(--shadow-tint)/0.35)]">
          <span className="flex h-11 w-11 items-center justify-center rounded-full border border-accent-line bg-accent-soft text-accent-deep">
            <Lock size={18} />
          </span>
          <h2 className="mt-4 font-serif text-[21px] font-medium leading-tight text-ink">Acquisitions Inbox Restricted</h2>
          <p className="mt-1.5 text-[12.5px] leading-[1.55] text-muted">
            Broker emails and teasers are limited to the acquisitions team. Enter the inbox passcode to continue — access lasts up to 8 hours on this browser.
          </p>
          {configured ? (
            <form onSubmit={submit} className="mt-5 space-y-3">
              <label className="block">
                <span className="mb-1 block text-[11px] text-muted">Inbox passcode</span>
                <input
                  type="password"
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  autoComplete="off"
                  autoFocus
                  required
                  className="h-10 w-full rounded-md border border-line bg-surface px-3 text-[13px] outline-none transition-colors placeholder:text-faint focus:border-accent"
                />
              </label>
              {err && (
                <div role="alert" className="fade-in rounded-md border border-neg-line bg-neg-soft px-3 py-2 text-[12px] text-neg">
                  {err}
                </div>
              )}
              <button
                type="submit"
                disabled={busy || !passcode}
                className="press flex h-10 w-full items-center justify-center gap-2 rounded-md border border-accent bg-accent text-[13px] font-medium text-on-accent transition-colors hover:bg-accent-deep disabled:opacity-60"
              >
                {busy ? <Loader2 size={14} className="animate-spin" /> : <Lock size={14} />} Unlock Email Dealflow
              </button>
            </form>
          ) : (
            <div role="alert" className="mt-5 flex items-start gap-2 rounded-md border border-line bg-alabaster px-3 py-2.5 text-[12px] text-ink-2">
              <AlertTriangle size={14} className="mt-px shrink-0 text-warn" />
              <span>
                Email Dealflow is locked: <code>EMAIL_ACCESS_PASSWORD</code> is not set on the server. Add it in Vercel → Settings → Environment Variables (or <code>.env.local</code>) and redeploy.
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
