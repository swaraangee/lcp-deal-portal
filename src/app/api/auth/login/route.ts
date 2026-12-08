import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { cleanDisplayName, safeEqual, SESSION_COOKIE, SESSION_MAX_AGE, sessionToken, teamPassword, USER_COOKIE } from "@/lib/auth";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { password?: string; name?: string };
  const name = cleanDisplayName(body.name);
  if (!name) return NextResponse.json({ error: "Enter your name so teammates can see who did what." }, { status: 400 });
  if (!teamPassword()) return NextResponse.json({ error: "TEAM_ACCESS_PASSWORD is not configured on the server." }, { status: 503 });

  if (!safeEqual(String(body.password ?? ""), teamPassword())) {
    await new Promise((r) => setTimeout(r, 800)); // slow down guessing
    return NextResponse.json({ error: "Incorrect team password." }, { status: 401 });
  }

  // Signing in adds you to the "Assigned to" roster (reactivates if previously removed).
  await prisma.teamMember.upsert({ where: { name }, create: { name }, update: { active: true } }).catch(() => null);

  const res = NextResponse.json({ ok: true, name });
  const secure = process.env.NODE_ENV === "production";
  res.cookies.set(SESSION_COOKIE, await sessionToken(), { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: SESSION_MAX_AGE });
  res.cookies.set(USER_COOKIE, name, { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: SESSION_MAX_AGE });
  return res;
}
