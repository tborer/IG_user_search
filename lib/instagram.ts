/** Helpers for Instagram usernames and URLs. Pure functions, no network. */

// Paths on instagram.com that are not profiles.
const RESERVED = new Set([
  "p", "reel", "reels", "tv", "explore", "stories", "accounts", "about", "developer", "legal",
  "direct", "web", "tags", "locations", "challenge", "emails", "privacy", "terms", "press",
  "api", "oauth", "static", "help", "session", "login", "signup", "ar", "topics", "popular",
  "s", "share", "invites", "graphql", "lite", "download", "music", "directory", "fragment",
]);

const USERNAME_RE = /^[a-z0-9._]{1,30}$/;

export function isValidUsername(u: string) {
  return USERNAME_RE.test(u) && !RESERVED.has(u) && !u.startsWith(".") && !u.endsWith(".") && !u.includes("..");
}

/**
 * Turns "@Name", "name", or an instagram.com URL into a lowercase username.
 * Returns null for anything that isn't a profile (posts without a username,
 * hashtag pages, explore pages...).
 */
export function normalizeUsername(input: string): string | null {
  let s = input.trim();
  if (!s) return null;
  if (/instagram\.com/i.test(s)) {
    try {
      const url = new URL(s.startsWith("http") ? s : `https://${s}`);
      // Other subdomains (help, about, business...) don't host profiles.
      if (!/^(www\.|m\.)?instagram\.com$/i.test(url.hostname)) return null;
      const first = url.pathname.split("/").filter(Boolean)[0];
      if (!first) return null;
      s = first;
    } catch {
      return null;
    }
  }
  s = s.replace(/^@/, "").toLowerCase();
  return isValidUsername(s) ? s : null;
}

/** Returns the URL only if it's http(s), so stored links can't run script. */
export function safeHref(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url.startsWith("http") ? url : `https://${url}`);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function profileUrl(username: string) {
  return `https://www.instagram.com/${encodeURIComponent(username)}/`;
}

/** Search result text without tags or HTML entities. */
export function plainText(html: string | undefined): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return (html ?? "")
    .replace(/<[^>]+>/g, "")
    .replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (m, hex, dec, name) => {
      if (name) return named[name.toLowerCase()] ?? m;
      const code = hex ? parseInt(hex, 16) : Number(dec);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    })
    .trim();
}

const MONTH = "(?:January|February|March|April|May|June|July|August|September|October|November|December)";

// Where Instagram names a post's author. Anchored to the start and stopping at
// quotes, so people mentioned in a caption are never taken for the author.
const AUTHOR_PATTERNS = [
  // Jane Doe (@jane) • Instagram photo / Jane Doe (@jane) on Instagram: "caption"
  /^[^"“”]*?\(@([a-z0-9._]+)\)\s*(?:[•·|]|on Instagram\b|$)/i,
  // @jane on Instagram: "caption"
  /^@([a-z0-9._]+)\s+on Instagram\b/i,
  // 55 likes, 2 comments - jane on January 3, 2026: "caption"
  new RegExp(`^[\\d.,]+[KM]? likes?, [\\d.,]+[KM]? comments? - @?([a-z0-9._]+) on ${MONTH} \\d`, "i"),
  // 55 Likes, 2 Comments - Jane Doe (@jane) on Instagram: "caption"
  /^[\d.,]+[KM]? likes?, [\d.,]+[KM]? comments? - [^"“”]*?\(@([a-z0-9._]+)\) on Instagram\b/i,
];

export type SearchResult = { link: string; title?: string; snippet?: string; source?: string; thumbnail?: string };

/** True for a link to a profile itself, not to a post or reel under it. */
export function isProfileLink(link: string): boolean {
  if (!normalizeUsername(link)) return false;
  return new URL(link).pathname.split("/").filter(Boolean).length === 1;
}

/**
 * Finds the account behind a search result: from a profile link, or for a post
 * or reel link, from the source, title or snippet when they name the author.
 */
export function usernameFromResult(r: SearchResult): string | null {
  const direct = normalizeUsername(r.link);
  if (direct) return direct;
  if (!/^https?:\/\/(www\.|m\.)?instagram\.com\/(p|reels?|tv)\/[^/]+/i.test(r.link)) return null;
  for (const text of [plainText(r.title), plainText(r.snippet)]) {
    for (const re of AUTHOR_PATTERNS) {
      const username = text.match(re)?.[1]?.toLowerCase();
      if (username && isValidUsername(username)) return username;
    }
  }
  // Google labels these results "Instagram · username".
  const source = plainText(r.source).match(/^Instagram\s*·\s*@?([a-z0-9._]+)$/i)?.[1]?.toLowerCase();
  return source && isValidUsername(source) ? source : null;
}

/** Pulls a display name out of a search result title like "Jane Doe (@jane) • Instagram photos and videos". */
export function displayNameFromTitle(title: string | undefined, username: string): string | null {
  const m = plainText(title).match(/^(.*?)\s*\(@([a-z0-9._]+)\)/i);
  if (m && m[2].toLowerCase() === username && m[1].trim()) return m[1].trim().slice(0, 120);
  return null;
}

/** Lowercase letters and digits only, without accents, so "Joe's Café" and "joes_cafe" compare equal. */
function nameParts(text: string): string[] {
  return text
    .normalize("NFKD")
    .replace(/[\p{M}'’.]/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * True when every word of a name appears in an account's name or username, in
 * any order. Words must start a word of the account's name, or be anywhere in
 * the username, since usernames run words together.
 */
export function matchesName(name: string, username: string, accountName: string): boolean {
  const wanted = nameParts(name).filter((w) => w !== "and");
  const words = nameParts(accountName);
  const handle = nameParts(username).join("");
  return wanted.length > 0 && wanted.every((w) => handle.includes(w) || words.some((x) => x.startsWith(w)));
}

/** Splits free text (lines, commas, spaces) into unique valid usernames. */
export function parseUsernameList(text: string): string[] {
  const out = new Set<string>();
  for (const part of text.split(/[\s,;]+/)) {
    const u = normalizeUsername(part);
    if (u) out.add(u);
  }
  return [...out];
}

export function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : Array.isArray(v) ? v.join("; ") : String(v);
  // Guard against spreadsheet formula injection.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
