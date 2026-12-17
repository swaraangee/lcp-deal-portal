import type { Metadata } from "next";
import { Inter, Newsreader } from "next/font/google";
import { Toaster } from "@/components/ui";
import { themeScript } from "@/components/Theme";
import { revealScript } from "@/components/Reveal";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const newsreader = Newsreader({ subsets: ["latin"], variable: "--font-newsreader", display: "swap", style: ["normal", "italic"] });

export const metadata: Metadata = {
  title: "LCP Deal Portal",
  description: "Legacy Capital Partners — internal deal sourcing & pipeline intelligence",
};

/**
 * Shell shared by both portals and the login pages. Each portal brings its own sidebar + data in its layout:
 * (lcp)/layout.tsx for Legacy Capital Partners, vp/layout.tsx for Value Partners.
 */
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${newsreader.variable}`} suppressHydrationWarning>
      <head>
        {/* sets the light / dark class before first paint — no theme flicker */}
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        {/* decides, before paint, whether this load plays the login intro or the post-login workspace reveal */}
        <script dangerouslySetInnerHTML={{ __html: revealScript }} />
      </head>
      <body className="bg-alabaster font-sans text-[13px] leading-5 text-ink">
        {children}
        <Toaster />
      </body>
    </html>
  );
}
