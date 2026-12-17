import Link from "next/link";
import { LoginForm } from "../LoginForm";
import { SwitchPortal } from "../SwitchPortal";

export const dynamic = "force-dynamic";

/** /login/lcp — Legacy Capital Partners sign-in, landing on the LCP Deal Pipeline. */
export default async function LcpLoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const next = sp.next && sp.next.startsWith("/") && !sp.next.startsWith("//") ? sp.next : "/";
  return (
    <div className="flex min-h-screen items-center justify-center bg-alabaster px-4">
      <div className="w-full max-w-[380px]">
        <SwitchPortal className="text-muted hover:text-ink" />
        <div className="intro mb-6 flex items-center gap-3" style={{ "--i": 0 } as React.CSSProperties}>
          <svg width="30" height="32" viewBox="0 0 26 28" aria-hidden className="text-logo">
            <rect x="1" y="0" width="7" height="22" fill="currentColor" />
            <rect x="1" y="22" width="7" height="6" className="fill-faint" />
            <path d="M10 28 V22 H18 a7 6 0 0 1 7 6 Z" fill="currentColor" />
          </svg>
          <div className="leading-tight">
            <div className="font-serif text-[20px] font-medium tracking-tight text-ink">Legacy</div>
            <div className="text-[10px] font-medium uppercase tracking-[0.16em] text-muted">Capital Partners</div>
          </div>
        </div>
        <div className="intro intro-card rounded-xl border border-line bg-surface p-6 shadow-[0_24px_48px_-32px_rgb(var(--shadow-tint)/0.35)]" style={{ "--i": 1 } as React.CSSProperties}>
          <h1 className="intro font-serif text-[22px] font-medium text-ink" style={{ "--i": 2 } as React.CSSProperties}>Deal Portal</h1>
          <p className="intro mt-1 text-[12.5px] text-muted" style={{ "--i": 3 } as React.CSSProperties}>Internal pipeline &amp; credentials vault — sign in with your Legacy Capital Partners email.</p>
          {sp.error === "config" ? (
            <div className="mt-4 rounded-md border border-neg-line bg-neg-soft px-3 py-2 text-[12px] text-neg">
              Sign-in is disabled: <code>TEAM_ACCESS_PASSWORD</code> is not set on the server. Add it in Vercel → Settings → Environment Variables and redeploy.
            </div>
          ) : (
            <LoginForm next={next} />
          )}
        </div>
        <p className="intro mt-4 text-center text-[11px] text-faint" style={{ "--i": 8 } as React.CSSProperties}>Great Neck, NY · acquisitions@legacycp1.com</p>
        <p className="intro mt-2 text-center text-[11.5px]" style={{ "--i": 9 } as React.CSSProperties}>
          <Link href="/login/vp" className="text-muted underline-offset-2 transition-colors hover:text-ink hover:underline">Value Partners Real Estate? Sign in here →</Link>
        </p>
      </div>
    </div>
  );
}
