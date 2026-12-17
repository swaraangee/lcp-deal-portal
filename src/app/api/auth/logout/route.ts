import { NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/lib/auth";

export async function POST(req: Request) {
  const vp = new URL(req.url).searchParams.get("portal") === "vp";
  const res = NextResponse.redirect(new URL(vp ? "/login/vp" : "/login", req.url), { status: 303 });
  res.cookies.delete(SESSION_COOKIE);
  res.cookies.delete("lcp_user"); // legacy display-name cookie
  return res;
}
