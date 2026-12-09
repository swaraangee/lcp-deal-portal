/** Source Directory row shape (server → client). */
import type { Source } from "@prisma/client";

export interface DirectoryRow {
  id: string;
  name: string;
  url: string | null;
  type: string;
  tier: string;
  active: boolean;
  notes: string | null;
  lastCheckedAt: string | null;
  lastScrapeOk: boolean | null;
  lastScrapeNote: string | null;
  tuned: boolean; // has a site-specific scraper config
  isGated: boolean;
  userAdded: boolean;
  dealCount: number;
}

export function toDirectoryRow(s: Source & { _count: { deals: number } }): DirectoryRow {
  return {
    id: s.id, name: s.name, url: s.url, type: s.type, tier: s.tier, active: s.active, notes: s.notes,
    lastCheckedAt: (s.lastCheckedAt ?? s.lastScrapedAt)?.toISOString() ?? null,
    lastScrapeOk: s.lastScrapeOk, lastScrapeNote: s.lastScrapeNote,
    tuned: Boolean(s.scraperKey), isGated: s.isGated,
    userAdded: !s.scraperKey && !s.inCsv && !s.inPdf,
    dealCount: s._count.deals,
  };
}
