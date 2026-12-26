import { db, recordUsage } from "./db";
import { decrypt, encrypt } from "./crypto";

/**
 * Meta Graph API client. Only official endpoints on graph.facebook.com are
 * used; nothing here touches instagram.com.
 */

const version = () => process.env.META_GRAPH_VERSION || "v27.0";
const GRAPH = () => `https://graph.facebook.com/${version()}`;

// Permissions for Facebook Login: read the Page's linked IG professional
// account, look up other professional accounts, and read posts that tag you.
export const META_SCOPES = [
  "instagram_basic",
  "instagram_manage_comments",
  "pages_show_list",
  "pages_read_engagement",
  "business_management",
];

export class MetaError extends Error {
  constructor(message: string, public code?: number, public subcode?: number, public authProblem = false) {
    super(message);
  }
}

export function metaConfigured() {
  return Boolean(process.env.META_APP_ID && process.env.META_APP_SECRET && process.env.APP_URL);
}

export function redirectUri() {
  return `${process.env.APP_URL!.replace(/\/$/, "")}/api/auth/meta/callback`;
}

export function loginDialogUrl(state: string) {
  const params = new URLSearchParams({
    client_id: process.env.META_APP_ID!,
    redirect_uri: redirectUri(),
    state,
    response_type: "code",
  });
  if (process.env.META_CONFIG_ID) params.set("config_id", process.env.META_CONFIG_ID);
  else params.set("scope", META_SCOPES.join(","));
  return `https://www.facebook.com/${version()}/dialog/oauth?${params}`;
}

type GraphErrorBody = { error?: { message: string; code?: number; error_subcode?: number; type?: string } };

async function graphGet<T>(path: string, params: Record<string, string>): Promise<T> {
  const url = `${GRAPH()}/${path.replace(/^\//, "")}?${new URLSearchParams(params)}`;
  const res = await fetch(url, { cache: "no-store" });
  await recordUsage("graph_calls");
  const body = (await res.json().catch(() => ({}))) as T & GraphErrorBody;
  if (!res.ok || body.error) {
    const e = body.error;
    const code = e?.code;
    // 4, 17, 32, 613: rate limits. 190: token expired or revoked.
    if (code && [4, 17, 32, 613].includes(code)) {
      throw new MetaError("Meta rate limit reached. Wait about an hour before trying again.", code, e?.error_subcode);
    }
    if (code === 190) {
      throw new MetaError("Your Instagram connection expired. Reconnect it in Settings.", code, e?.error_subcode, true);
    }
    throw new MetaError(e?.message || `Graph API error (HTTP ${res.status})`, code, e?.error_subcode);
  }
  return body;
}

// ---------- OAuth ----------

export async function exchangeCodeForLongLivedToken(code: string) {
  const short = await graphGet<{ access_token: string }>("oauth/access_token", {
    client_id: process.env.META_APP_ID!,
    client_secret: process.env.META_APP_SECRET!,
    redirect_uri: redirectUri(),
    code,
  });
  return exchangeForLongLived(short.access_token);
}

async function exchangeForLongLived(token: string) {
  const long = await graphGet<{ access_token: string; expires_in?: number }>("oauth/access_token", {
    grant_type: "fb_exchange_token",
    client_id: process.env.META_APP_ID!,
    client_secret: process.env.META_APP_SECRET!,
    fb_exchange_token: token,
  });
  const expiresAt = new Date(Date.now() + (long.expires_in ?? 60 * 24 * 3600) * 1000);
  return { token: long.access_token, expiresAt };
}

type PageWithIg = {
  id: string;
  name: string;
  instagram_business_account?: { id: string; username?: string };
};

/** Finds the Facebook Page that has an Instagram professional account linked. */
export async function findInstagramAccount(token: string) {
  const pages = await graphGet<{ data: PageWithIg[] }>("me/accounts", {
    fields: "id,name,instagram_business_account{id,username}",
    access_token: token,
  });
  const page = pages.data.find((p) => p.instagram_business_account?.id);
  if (!page) {
    throw new MetaError(
      "No Instagram professional account was found on your Facebook Pages. Check that the account is Business or Creator and linked to a Page, and that you allowed the Page during login.",
    );
  }
  return {
    pageId: page.id,
    pageName: page.name,
    igUserId: page.instagram_business_account!.id,
    igUsername: page.instagram_business_account!.username ?? null,
  };
}

export async function saveConnection(c: {
  token: string;
  expiresAt: Date;
  pageId: string;
  pageName: string;
  igUserId: string;
  igUsername: string | null;
}) {
  await db()`UPDATE settings SET token_enc = ${encrypt(c.token)}, token_expires_at = ${c.expiresAt},
              page_id = ${c.pageId}, page_name = ${c.pageName}, ig_user_id = ${c.igUserId},
              ig_username = ${c.igUsername}, updated_at = now() WHERE id = 1`;
}

export async function disconnect() {
  await db()`UPDATE settings SET token_enc = NULL, token_expires_at = NULL, page_id = NULL, page_name = NULL,
              ig_user_id = NULL, ig_username = NULL, updated_at = now() WHERE id = 1`;
}

export type Connection = {
  igUserId: string;
  igUsername: string | null;
  pageName: string | null;
  token: string;
  expiresAt: Date | null;
};

type SettingsRow = {
  ig_user_id: string | null;
  ig_username: string | null;
  page_name: string | null;
  token_enc: string | null;
  token_expires_at: Date | null;
};

export async function connectionStatus() {
  const [s] = await db()<SettingsRow[]>`SELECT ig_user_id, ig_username, page_name, token_enc, token_expires_at FROM settings WHERE id = 1`;
  return {
    connected: Boolean(s?.token_enc && s.ig_user_id),
    igUsername: s?.ig_username ?? null,
    pageName: s?.page_name ?? null,
    expiresAt: s?.token_expires_at ?? null,
  };
}

/**
 * Returns the stored connection, refreshing the long-lived token when it is
 * within 10 days of expiring. Returns null when Instagram isn't connected.
 */
export async function getConnection(): Promise<Connection | null> {
  const [s] = await db()<SettingsRow[]>`SELECT ig_user_id, ig_username, page_name, token_enc, token_expires_at FROM settings WHERE id = 1`;
  if (!s?.token_enc || !s.ig_user_id) return null;
  let token = decrypt(s.token_enc);
  let expiresAt = s.token_expires_at;
  if (expiresAt && expiresAt.getTime() < Date.now()) {
    throw new MetaError("Your Instagram connection expired. Reconnect it in Settings.", 190, undefined, true);
  }
  if (expiresAt && expiresAt.getTime() - Date.now() < 10 * 24 * 3600 * 1000) {
    try {
      const fresh = await exchangeForLongLived(token);
      token = fresh.token;
      expiresAt = fresh.expiresAt;
      await db()`UPDATE settings SET token_enc = ${encrypt(token)}, token_expires_at = ${expiresAt}, updated_at = now() WHERE id = 1`;
    } catch {
      // Keep using the current token until it actually expires.
    }
  }
  return { igUserId: s.ig_user_id, igUsername: s.ig_username, pageName: s.page_name, token, expiresAt };
}

// ---------- Business Discovery ----------

export type ProfileData = {
  username: string;
  name?: string;
  biography?: string;
  website?: string;
  followers_count?: number;
  media_count?: number;
  profile_picture_url?: string;
};

/**
 * Looks up a professional account's public profile. Returns null only when Meta
 * says the username can't be found (error 110), which is its answer for
 * accounts that aren't professional. Every other failure (missing permission,
 * rate limit, outage) throws, so it's never mistaken for a personal account.
 */
export async function businessDiscovery(conn: Connection, username: string): Promise<ProfileData | null> {
  const lookUp = async (fields: string) => {
    const res = await graphGet<{ business_discovery?: ProfileData }>(conn.igUserId, {
      fields: `business_discovery.username(${username}){${fields}}`,
      access_token: conn.token,
    });
    return res.business_discovery ?? null;
  };
  const basic = "username,name,biography,website,followers_count,media_count";
  try {
    try {
      return await lookUp(`${basic},profile_picture_url`);
    } catch (err) {
      // Meta's docs don't promise the picture for other accounts. If it refuses
      // the field (error 100), still get everything else.
      if (err instanceof MetaError && err.code === 100) return await lookUp(basic);
      throw err;
    }
  } catch (err) {
    if (err instanceof MetaError && err.code === 110) return null;
    throw err;
  }
}

// ---------- Posts that tag your account ----------

export type TaggedMedia = { id: string; username?: string; permalink?: string; caption?: string; timestamp?: string };

export async function taggedMedia(conn: Connection, limit = 50): Promise<TaggedMedia[]> {
  const res = await graphGet<{ data: TaggedMedia[] }>(`${conn.igUserId}/tags`, {
    fields: "id,username,permalink,caption,timestamp",
    limit: String(Math.min(limit, 100)),
    access_token: conn.token,
  });
  return res.data ?? [];
}
