/** Maps a scrape note / status to the exact reason a source returned 0 deals. Pure. */
export const FAILURE_REASONS = ["Login Required", "Bot/Cloudflare Block", "JS-Rendered SPA", "404 Not Found", "Timeout", "HTML Selector Changed"] as const;
export type FailureReason = (typeof FAILURE_REASONS)[number];

export function failureReason(ok: boolean | null, note: string | null, gated = false): FailureReason | null {
  if (ok !== false) return null; // never scraped, or healthy
  const n = note ?? "";
  if (/\b40[13]\b.*(login|sign|auth)|log ?in|sign ?in|auth(entication|orization)? required|members? only|gated|\b401\b/i.test(n)) return "Login Required";
  if (/\b404\b|not found|\b410\b|dns|enotfound/i.test(n)) return "404 Not Found";
  if (/\b403\b|cloudflare|captcha|bot|blocked|robots\.txt|access denied|\b429\b|forbidden/i.test(n)) return "Bot/Cloudflare Block";
  if (/javascript|headless|spa\b|js-rendered|rendered with/i.test(n)) return "JS-Rendered SPA";
  if (/timeout|timed out|etimedout|abort|econnreset/i.test(n)) return "Timeout";
  if (gated && !/no listing cards|layout|selector/i.test(n)) return "Login Required";
  return "HTML Selector Changed";
}
