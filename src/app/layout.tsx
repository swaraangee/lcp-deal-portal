import type { Metadata } from "next";
import { Inter, Newsreader } from "next/font/google";
import { Sidebar } from "@/components/Sidebar";
import { Toaster } from "@/components/ui";
import { themeScript } from "@/components/Theme";
import { RevealCurtain, revealScript } from "@/components/Reveal";
import { currentUser } from "@/lib/session";
import { activeSourceCount } from "@/lib/mandate";
import { newRelevantCount } from "@/lib/email-deals";
import { freshDealCount } from "@/lib/deals";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const newsreader = Newsreader({ subsets: ["latin"], variable: "--font-newsreader", display: "swap", style: ["normal", "italic"] });

export const metadata: Metadata = {
  title: "LCP Deal Portal",
  description: "Legacy Capital Partners — internal deal sourcing & pipeline intelligence",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [user, activeSources, newEmailDeals, freshDeals] = await Promise.all([currentUser(), activeSourceCount(), newRelevantCount(), freshDealCount()]);
  return (
    <html lang="en" className={`${inter.variable} ${newsreader.variable}`} suppressHydrationWarning>
      <head>
        {/* sets the light / dark class before first paint — no theme flicker */}
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        {/* decides, before paint, whether this load plays the login intro or the post-login workspace reveal */}
        <script dangerouslySetInnerHTML={{ __html: revealScript }} />
      </head>
      <body className="bg-alabaster font-sans text-[13px] leading-5 text-ink">
        <div className="flex min-h-screen flex-col md:flex-row">
          <Sidebar user={user} activeSources={activeSources} newEmailDeals={newEmailDeals} freshDeals={freshDeals} />
          <main className="min-w-0 flex-1">{children}</main>
        </div>
        <Toaster />
        <RevealCurtain />
      </body>
    </html>
  );
}
