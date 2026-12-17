import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Select Your Acquisitions Portal", description: "Legacy Capital Partners · Value Partners" };

type Card = { name: string; pill: string; description: string; points: string[]; cta: string; href: string };

/** /login — portal chooser (before the password form), in the LCP login styling. Sign-in lives at /login/lcp and /login/vp. */
export default async function PortalChooser({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  // a signed-out deep link (middleware sends LCP paths here with ?next=) carries through to the matching sign-in
  const next = sp.next && sp.next.startsWith("/") && !sp.next.startsWith("//") ? sp.next : null;
  const nextIsVp = Boolean(next && /^\/vp(\/|$|\?)/.test(next));
  const withNext = (href: string, ok: boolean) => (next && ok ? `${href}?next=${encodeURIComponent(next)}` : href);

  const cards: Card[] = [
    {
      name: "Legacy Capital Partners",
      pill: "Operating Businesses",
      description:
        "CIM intake triage, Track 1 vs. Track 2 broker workflows, NAICS & SBA 7(a) eligibility gates, ATC bolt-on checks, and secure business deal folders.",
      points: ["CIM Screening Tracker & Track 2 LOI Management", "SBA 7(a), Conventional & Independent Sponsor Paths", "4-Bullet Moses Briefs & Tax Return Deal Folders"],
      cta: "Enter LCP Portal",
      href: withNext("/login/lcp", !nextIsVp),
    },
    {
      name: "Value Partners",
      pill: "Tri-State Real Estate",
      description:
        "Income-producing real estate pipeline ($500K–$25M) across NY, NJ & CT. Multifamily (70%+ free-market), industrial, mixed-use, and necessity retail.",
      points: ["VP Pipeline Master (All Deals, Hot Deals & Archive)", "DHCR, ACRIS, J-51 & 2-Hour Drive Time Gates", "Deal Folders (OM, Rent Roll, T-12, Models & LOIs)"],
      cta: "Enter VP Portal",
      href: withNext("/login/vp", nextIsVp),
    },
  ];

  return (
    <div className="flex min-h-screen items-center justify-center bg-alabaster px-4 py-12">
      <div className="w-full max-w-[860px]">
        <div className="intro mb-8 flex items-center justify-center gap-3" style={{ "--i": 0 } as React.CSSProperties}>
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

        <header className="mx-auto max-w-[600px] text-center">
          <h1 className="intro font-serif text-[26px] font-medium leading-[1.2] tracking-tight text-ink sm:text-[28px]" style={{ "--i": 1 } as React.CSSProperties}>
            Select Your Acquisitions Portal
          </h1>
          <p className="intro mt-2 text-[12.5px] leading-relaxed text-muted" style={{ "--i": 2 } as React.CSSProperties}>
            Two completely isolated workspaces operating under one institutional platform. Deal documents, NDA materials, and internal pricing remain
            segregated.
          </p>
        </header>

        <div className="mt-8 grid gap-4 md:grid-cols-2">
          {cards.map((c, i) => (
            <section
              key={c.name}
              className="intro intro-card flex flex-col rounded-xl border border-line bg-surface p-6 shadow-[0_24px_48px_-32px_rgb(var(--shadow-tint)/0.35)]"
              style={{ "--i": 3 + i } as React.CSSProperties}
            >
              <span className="self-start rounded-full border border-line bg-alabaster px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-[0.14em] text-muted">
                {c.pill}
              </span>
              <h2 className="mt-3.5 font-serif text-[22px] font-medium tracking-tight text-ink">{c.name}</h2>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">{c.description}</p>
              <ul className="mt-4 space-y-2">
                {c.points.map((pt) => (
                  <li key={pt} className="flex items-start gap-2.5 text-[12.5px] text-ink">
                    <span aria-hidden className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-faint" />
                    {pt}
                  </li>
                ))}
              </ul>
              <div className="mt-auto pt-6">
                <Link
                  href={c.href}
                  className="press flex h-10 w-full items-center justify-center gap-2 rounded-md border border-accent bg-accent text-[13px] font-medium text-on-accent transition-colors hover:bg-accent-deep"
                >
                  {c.cta} <ArrowRight size={14} aria-hidden />
                </Link>
              </div>
            </section>
          ))}
        </div>

        <p className="intro mx-auto mt-6 max-w-[600px] text-center text-[11px] leading-relaxed text-faint" style={{ "--i": 6 } as React.CSSProperties}>
          Confidential Internal Platform · No internal walk-away prices or return floors are shared externally without Moses Sioni&apos;s approval.
        </p>
      </div>
    </div>
  );
}
