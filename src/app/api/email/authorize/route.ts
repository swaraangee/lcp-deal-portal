import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { SESSION_COOKIE, sessionEmail } from "@/lib/auth";
import { EMAIL_COOKIE, EMAIL_NOT_CONFIGURED, emailAccessToken, emailPassword } from "@/lib/email-access";

export const dynamic = "force-dynamic";

const slow = () => new Promise((r) => setTimeout(r, 800)); // slow down guessing
/** Constant-time compare: hash both sides first so the lengths always match. */
const sameSecret = (a: string, b: string) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());

/** POST { passcode } — unlocks Email Dealflow for this browser session (max 8 hours). */
export async function POST(req: Request) {
  const password = emailPassword();
  if (!password) return NextResponse.json({ error: EMAIL_NOT_CONFIGURED }, { status: 503 });
  const body = (await req.json().catch(() => ({}))) as { passcode?: unknown };
  const passcode = typeof body.passcode === "string" ? body.passcode.trim() : "";
  if (!passcode || !sameSecret(passcode, password)) {
    await slow();
    return NextResponse.json({ error: "Incorrect passcode." }, { status: 401 });
  }
  const team = await sessionEmail((await cookies()).get(SESSION_COOKIE)?.value);
  const { value, expires } = await emailAccessToken(team);
  const res = NextResponse.json({ ok: true, expiresAt: new Date(expires).toISOString() });
  // no maxAge: a session cookie (gone when the browser closes); the signed expiry caps it at 8 hours
  res.cookies.set(EMAIL_COOKIE, value, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/" });
  return res;
}

/** DELETE — "Lock Inbox": drops the unlock cookie right away. */
export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(EMAIL_COOKIE, "", { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 0 });
  return res;
}
