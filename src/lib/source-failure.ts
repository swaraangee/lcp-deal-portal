/** Maps a scrape note / status to the exact reason a source returned 0 deals. Pure. */
export const FAILURE_REASONS = ["Login Required", "Bot/Cloudflare Block", "JS-Rendered SPA", "Needs Unblocker Key or Email Alerts", "Email Alerts Only", "No Public Listings (IB)", "404 Not Found", "Timeout", "HTML Selector Changed"] as const;
export type FailureReason = (typeof FAILURE_REASONS)[number];

/** Neutral (non-error) statuses — shown as grey badges, not warnings. */
export const NEUTRAL_REASONS: readonly string[] = ["Email Alerts Only", "No Public Listings (IB)"];
const LOGIN_URL = /\/(log-?in|sign-?in|register|signup|buyer\/register)(\.\w+)?(\/|\?|$)/i;
export const isLoginUrl = (u: string | null | undefined) => Boolean(u && LOGIN_URL.test(u));

export function failureReason(ok: boolean | null, note: string | null, gated = false, url: string | null = null): FailureReason | null {
  if (ok === true) return null;
  const n = note ?? "";
  if (isLoginUrl(url) || /email alerts only/i.test(n)) return "Email Alerts Only";
  if (/no public listings/i.test(n)) return "No Public Listings (IB)";
  if (ok !== false) return null; // never scraped
  if (/needs (unblocker|api) key/i.test(n)) return "Needs Unblocker Key or Email Alerts";
  if (/\b40[13]\b.*(login|sign|auth)|log ?in|sign ?in|auth(entication|orization)? required|members? only|gated|\b401\b/i.test(n)) return "Login Required";
  if (/\b404\b|not found|\b410\b|dns|enotfound/i.test(n)) return "404 Not Found";
  if (/\b403\b|cloudflare|captcha|bot|blocked|robots\.txt|access denied|\b429\b|forbidden/i.test(n)) return "Bot/Cloudflare Block";
  if (/javascript|headless|spa\b|js-rendered|rendered with/i.test(n)) return "JS-Rendered SPA";
  if (/timeout|timed out|etimedout|abort|econnreset/i.test(n)) return "Timeout";
  if (gated && !/no listing cards|layout|selector/i.test(n)) return "Login Required";
  return "HTML Selector Changed";
}
