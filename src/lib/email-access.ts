/**
 * Second gate for the acquisitions inbox (Email Dealflow), on top of the team sign-in. Edge-safe (Web Crypto only)
 * so middleware can verify it.
 *
 * Unlocking with EMAIL_ACCESS_PASSWORD sets the HttpOnly cookie lcp_email_auth = "<expiresAtMs>.<HMAC>", where the
 * HMAC (keyed by the passcode) covers the expiry and the signed-in team email. So the cookie can't be extended,
 * moved to another teammate's session, or kept valid after the passcode is rotated. Without EMAIL_ACCESS_PASSWORD
 * the inbox fails closed: nothing is served, even in local development.
 */
import { safeEqual } from "./auth";

export const EMAIL_COOKIE = "lcp_email_auth";
export const EMAIL_ACCESS_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours (the cookie itself also ends with the browser session)
export const EMAIL_NOT_CONFIGURED = "EMAIL_ACCESS_PASSWORD is not configured on the server — Email Dealflow is locked.";

export function emailPassword(): string {
  return (process.env.EMAIL_ACCESS_PASSWORD ?? "").trim();
}

const enc = new TextEncoder();

async function mac(expires: number, teamEmail: string, password: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`lcp-email-v1|${expires}|${teamEmail.toLowerCase()}`));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Cookie value for a teammate who just entered the right passcode. */
export async function emailAccessToken(teamEmail: string | null, now = Date.now()): Promise<{ value: string; expires: number }> {
  const expires = now + EMAIL_ACCESS_TTL_MS;
  return { value: `${expires}.${await mac(expires, teamEmail ?? "", emailPassword())}`, expires };
}

/** Is the inbox unlocked for this team session? False whenever the passcode isn't configured. */
export async function hasEmailAccess(cookieValue: string | undefined, teamEmail: string | null, now = Date.now()): Promise<boolean> {
  const password = emailPassword();
  if (!password || !cookieValue) return false;
  const dot = cookieValue.indexOf(".");
  const expires = Number(cookieValue.slice(0, dot));
  if (dot <= 0 || !Number.isFinite(expires) || expires <= now || expires > now + EMAIL_ACCESS_TTL_MS) return false;
  return safeEqual(cookieValue.slice(dot + 1), await mac(expires, teamEmail ?? "", password));
}

/**
 * API paths that serve or change acquisitions email. /api/email/authorize (unlock / lock) only needs the team
 * session. /api/email-scan checks itself, because the daily cron reaches it with CRON_SECRET and no cookies.
 */
export const isProtectedEmailApi = (pathname: string) =>
  /^\/api\/email-deals(\/|$)/.test(pathname) || (/^\/api\/email(\/|$)/.test(pathname) && !/^\/api\/email\/authorize\/?$/.test(pathname));
