"use server";

import { createHash, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, createSessionToken, sessionCookieOptions } from "@/lib/session";

function safeNext(value: FormDataEntryValue | null) {
  const s = typeof value === "string" ? value : "/";
  return s.startsWith("/") && !s.startsWith("//") && !s.startsWith("/\\") ? s : "/";
}

export async function login(formData: FormData) {
  const expected = process.env.APP_PASSWORD;
  if (!expected || !process.env.SESSION_SECRET) redirect("/login?error=config");

  const given = String(formData.get("password") ?? "");
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  const next = safeNext(formData.get("next"));

  if (!timingSafeEqual(a, b)) {
    // Slow down guessing.
    await new Promise((r) => setTimeout(r, 800));
    redirect(`/login?error=1&next=${encodeURIComponent(next)}`);
  }

  const jar = await cookies();
  jar.set(SESSION_COOKIE, await createSessionToken(), sessionCookieOptions);
  redirect(next);
}

export async function logout() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
  redirect("/login");
}
