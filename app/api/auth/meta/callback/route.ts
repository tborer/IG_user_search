import { NextResponse, type NextRequest } from "next/server";
import { exchangeCodeForLongLivedToken, findInstagramAccount, MetaError, saveConnection } from "@/lib/meta";

export const dynamic = "force-dynamic";

function back(request: NextRequest, params: Record<string, string>) {
  const url = new URL("/settings", request.url);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = NextResponse.redirect(url);
  res.cookies.delete({ name: "meta_oauth_state", path: "/api/auth/meta" });
  return res;
}

export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  if (q.get("error")) {
    return back(request, { err: q.get("error_description") || "Instagram connection was cancelled." });
  }

  const state = q.get("state");
  const expected = request.cookies.get("meta_oauth_state")?.value;
  if (!state || !expected || state !== expected) {
    return back(request, { err: "The login session expired or didn't match. Try connecting again." });
  }

  const code = q.get("code");
  if (!code) return back(request, { err: "Meta didn't return an authorization code." });

  try {
    const { token, expiresAt } = await exchangeCodeForLongLivedToken(code);
    const account = await findInstagramAccount(token);
    await saveConnection({ token, expiresAt, ...account });
    return back(request, { ok: `Connected @${account.igUsername ?? account.igUserId} via the ${account.pageName} Page.` });
  } catch (err) {
    const message = err instanceof MetaError ? err.message : "Connecting Instagram failed. Try again.";
    console.error("Meta OAuth callback failed", err);
    return back(request, { err: message });
  }
}
