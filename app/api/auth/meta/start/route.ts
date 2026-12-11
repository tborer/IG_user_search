import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { loginDialogUrl, metaConfigured } from "@/lib/meta";

export const dynamic = "force-dynamic";

/** Sends you to Meta's official login. The app never sees your password. */
export async function GET(request: Request) {
  if (!metaConfigured()) {
    return NextResponse.redirect(new URL("/settings?err=Set+META_APP_ID,+META_APP_SECRET+and+APP_URL+first.", request.url));
  }
  const state = randomBytes(24).toString("base64url");
  const res = NextResponse.redirect(loginDialogUrl(state));
  res.cookies.set("meta_oauth_state", state, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/auth/meta",
    maxAge: 600,
  });
  return res;
}
