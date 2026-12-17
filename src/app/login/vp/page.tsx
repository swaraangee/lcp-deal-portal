import type { Metadata } from "next";
import Link from "next/link";
import { vpPasswordIsSeparate } from "@/lib/auth";
import { LoginForm } from "../LoginForm";
import { SwitchPortal } from "../SwitchPortal";
import { VpMark } from "@/components/vp/VpBrand";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Value Partners · Deal Flow", description: "Value Partners — income-producing real estate acquisitions" };

/** /login/vp — Value Partners Real Estate sign-in (navy / slate / gold), landing on /vp. */
export default async function VpLoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const next = sp.next && sp.next.startsWith("/vp") && !sp.next.startsWith("//") ? sp.next : "/vp";
  return (
    <div className="vp-theme flex min-h-screen items-center justify-center bg-[#0c1a30] px-4 [background-image:radial-gradient(1200px_600px_at_50%_-10%,#1b2f4f_0%,transparent_60%)]">
      <div className="w-full max-w-[400px]">
        <SwitchPortal className="text-[#9fb0c8] hover:text-white" />
        <div className="intro mb-6 flex items-center gap-3" style={{ "--i": 0 } as React.CSSProperties}>
          <VpMark size={36} />
          <div className="leading-tight">
            <div className="font-serif text-[21px] font-medium tracking-tight text-white">Value Partners</div>
            <div className="text-[10px] font-medium uppercase tracking-[0.18em] text-[#c9a96a]">Real Estate</div>
          </div>
        </div>
        <div className="intro intro-card rounded-xl border border-[#c9a96a]/30 bg-surface p-6 shadow-[0_32px_64px_-32px_rgb(0_0_0/0.7)]" style={{ "--i": 1 } as React.CSSProperties}>
          <h1 className="intro font-serif text-[22px] font-medium text-ink" style={{ "--i": 2 } as React.CSSProperties}>VP Deal Flow</h1>
          <p className="intro mt-1 text-[12.5px] text-muted" style={{ "--i": 3 } as React.CSSProperties}>Income-producing real estate acquisitions — pipeline, broker conversations and open items.</p>
          {sp.error === "config" ? (
            <div className="mt-4 rounded-md border border-neg-line bg-neg-soft px-3 py-2 text-[12px] text-neg">
              Sign-in is disabled: <code>TEAM_ACCESS_PASSWORD</code> is not set on the server.
            </div>
          ) : (
            <LoginForm next={next} portal="VP" passwordLabel={vpPasswordIsSeparate() ? "Value Partners password" : "Team password"} />
          )}
        </div>
        <p className="intro mt-4 text-center text-[11px] tracking-[0.04em] text-[#9fb0c8]" style={{ "--i": 8 } as React.CSSProperties}>Value Partners Real Estate · Great Neck, NY · acquisitions@valuep.com</p>
        <p className="intro mt-2 text-center text-[11.5px]" style={{ "--i": 9 } as React.CSSProperties}>
          <Link href="/login/lcp" className="text-[#c9a96a]/80 underline-offset-2 transition-colors hover:text-[#e6c891] hover:underline">Legacy Capital Partners? Sign in here →</Link>
        </p>
      </div>
    </div>
  );
}
