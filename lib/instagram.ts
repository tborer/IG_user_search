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
      if (!/(^|\.)instagram\.com$/i.test(url.hostname)) return null;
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

/** Pulls a display name out of a search result title like "Jane Doe (@jane) • Instagram photos and videos". */
export function displayNameFromTitle(title: string | undefined, username: string): string | null {
  if (!title) return null;
  const clean = title.replace(/<[^>]+>/g, "");
  const m = clean.match(/^(.*?)\s*\(@([a-z0-9._]+)\)/i);
  if (m && m[2].toLowerCase() === username && m[1].trim()) return m[1].trim().slice(0, 120);
  return null;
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

/** Parses a CSV export (or any CSV with a "username" column). Falls back to the first column. */
export function parseCsvUsernames(csv: string): string[] {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const header = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  let col = header.indexOf("username");
  let start = 1;
  if (col === -1) {
    col = 0;
    start = normalizeUsername(header[0] ?? "") ? 0 : 1;
  }
  const out = new Set<string>();
  for (const line of lines.slice(start)) {
    const u = normalizeUsername(splitCsvLine(line)[col] ?? "");
    if (u) out.add(u);
  }
  return [...out];
}

export function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { cells.push(cur); cur = ""; }
    else cur += c;
  }
  cells.push(cur);
  return cells;
}

export function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : Array.isArray(v) ? v.join("; ") : String(v);
  // Guard against spreadsheet formula injection.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
