/**
 * Team access gate. Edge-safe (Web Crypto only) so it runs in middleware.
 *
 * The session cookie holds HMAC-SHA256(TEAM_ACCESS_PASSWORD, "lcp-session-v1"). Nothing secret is stored
 * client-side, and rotating TEAM_ACCESS_PASSWORD signs every device out. The display-name cookie is for
 * attribution in the activity log only — it is not an authorization boundary.
 */
export const SESSION_COOKIE = "lcp_session";
export const USER_COOKIE = "lcp_user";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 days

export function teamPassword(): string {
  return (process.env.TEAM_ACCESS_PASSWORD ?? "").trim();
}

/** Without a password: production fails closed, local development stays open. */
export function authMode(): "enforced" | "open-dev" | "misconfigured" {
  if (teamPassword()) return "enforced";
  return process.env.NODE_ENV === "production" ? "misconfigured" : "open-dev";
}

const enc = new TextEncoder();

function toHex(buf: ArrayBuffer) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function sessionToken(password = teamPassword()): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(await crypto.subtle.sign("HMAC", key, enc.encode("lcp-session-v1")));
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export async function isValidSession(cookieValue: string | undefined): Promise<boolean> {
  if (!cookieValue || !teamPassword()) return false;
  return safeEqual(cookieValue, await sessionToken());
}

export function cleanDisplayName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.replace(/[\u0000-\u001f<>]/g, "").replace(/\s+/g, " ").trim().slice(0, 60);
  return name.length >= 2 ? name : null;
}
