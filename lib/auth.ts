import { cookies } from "next/headers";
import { SESSION_COOKIE, verifySessionToken } from "./session";

/**
 * Server actions can be invoked from any route, including /login, so each one
 * checks the session itself rather than relying only on proxy.ts.
 */
export async function requireAuth() {
  const jar = await cookies();
  if (!(await verifySessionToken(jar.get(SESSION_COOKIE)?.value))) {
    throw new Error("Not signed in");
  }
}
