/**
 * Team access gate. Edge-safe (Web Crypto only) so it runs in middleware.
 *
 * Only the emails in ALLOWED_EMAILS can sign in, each with the shared TEAM_ACCESS_PASSWORD.
 * The session cookie is "<base64url(email)>.<HMAC-SHA256(TEAM_ACCESS_PASSWORD, 'lcp-session-v2|' + email)>":
 * the email is readable (for attribution in the activity log) but cannot be forged or swapped without the
 * password. Rotating TEAM_ACCESS_PASSWORD, or removing an email from the list, signs that session out.
 */
export const SESSION_COOKIE = "lcp_session";
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 days

/** The only people allowed into the portal (compared case-insensitively). */
export const ALLOWED_EMAILS = ["ms@legacycp1.com", "nf@legacycp1.com", "sp@legacycp1.com"] as const;

export const ACCESS_RESTRICTED_MESSAGE = "Access restricted to authorized Legacy Capital Partners team members.";

export function normalizeEmail(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

export function isAllowedEmail(raw: unknown): boolean {
  return (ALLOWED_EMAILS as readonly string[]).includes(normalizeEmail(raw));
}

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

function b64urlEncode(s: string): string {
  return btoa(String.fromCharCode(...enc.encode(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(s: string): string | null {
  try {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

async function sign(email: string, password: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(await crypto.subtle.sign("HMAC", key, enc.encode(`lcp-session-v2|${email}`)));
}

/** Cookie value for a signed-in (already verified) email. */
export async function sessionToken(email: string, password = teamPassword()): Promise<string> {
  const e = normalizeEmail(email);
  return `${b64urlEncode(e)}.${await sign(e, password)}`;
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** The signed-in email if the cookie is genuine and the email is still allowed, else null. */
export async function sessionEmail(cookieValue: string | undefined): Promise<string | null> {
  if (!cookieValue || !teamPassword()) return null;
  const dot = cookieValue.indexOf(".");
  if (dot <= 0) return null;
  const email = b64urlDecode(cookieValue.slice(0, dot));
  if (!email || !isAllowedEmail(email)) return null;
  return safeEqual(cookieValue.slice(dot + 1), await sign(email, teamPassword())) ? email : null;
}
