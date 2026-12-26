import { recordUsage } from "./db";
import { displayNameFromTitle, usernameFromResult } from "./instagram";

const ENDPOINT = "https://api.search.brave.com/res/v1/web/search";
const PER_PAGE = 20; // Brave's maximum
const REQUEST_GAP_MS = 1100; // Some plans allow only 1 request per second.

/** The key without what often gets pasted along with it: spaces, quotes, or "BRAVE_API_KEY=" in front. */
function apiKey() {
  return (process.env.BRAVE_API_KEY ?? "")
    .trim()
    .replace(/^BRAVE_API_KEY\s*=\s*/i, "")
    .replace(/^(["'])(.*)\1$/, "$2")
    .trim();
}

export function braveEnabled() {
  return Boolean(apiKey());
}

/** Describes the key this deployment runs with, enough to compare it with the Brave dashboard without showing it. */
export function braveKeyInfo(): { length: number; ending: string | null; problem: string | null } | null {
  const key = apiKey();
  if (!key) return null;
  return {
    length: key.length,
    // A short value is a placeholder or a fragment, so its ending would reveal too much of it.
    ending: key.length >= 20 ? key.slice(-4) : null,
    problem: /[^A-Za-z0-9_-]/.test(key)
      ? "It contains characters a Brave key doesn't normally have, such as spaces, dots or asterisks, so it may be a masked or partial copy."
      : key.length < 20
        ? "That is too short for a Brave key, so it may be a placeholder or the key's name."
        : null,
  };
}

export type BraveProfile = { username: string; url: string; displayName: string | null };

export type BraveResult = { url: string; title?: string; description?: string };

type BraveResponse = {
  query?: { more_results_available?: boolean };
  web?: { results?: BraveResult[] };
};

/** Builds the query sent to Brave for a keyword library entry. */
export function buildWebQuery(k: { term: string; web_query: string | null; city: string | null }) {
  if (k.web_query?.trim()) return k.web_query.trim();
  const city = k.city?.trim() || process.env.DEFAULT_CITY || "";
  return `site:instagram.com ${k.term.trim()}${city && !k.term.toLowerCase().includes(city.toLowerCase()) ? ` ${city}` : ""}`;
}

/** Extracts unique usernames from Brave web results, from profile links and from posts that name their author. */
export function profilesFromResults(results: BraveResult[]): BraveProfile[] {
  const seen = new Map<string, BraveProfile>();
  for (const r of results) {
    const username = usernameFromResult(r);
    if (!username || seen.has(username)) continue;
    seen.set(username, { username, url: r.url, displayName: displayNameFromTitle(r.title, username) });
  }
  return [...seen.values()];
}

/** Turns a failed Brave response into a message that says what to do. */
async function braveError(res: Response): Promise<Error> {
  const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
  const code = body?.error?.code ?? "";
  const reason = `HTTP ${res.status}${code ? `, ${code}` : ""}`;
  // Brave answers an invalid key with 422, not 401.
  if (res.status === 401 || code.startsWith("SUBSCRIPTION_TOKEN")) {
    return new Error(`Brave doesn't recognize the API key (${reason}). Settings shows which key this deployment is using.`);
  }
  if (res.status === 403) {
    return new Error(`Brave refused this key access to web search (${reason}). Check in the Brave dashboard that the key is set to use the Search plan.`);
  }
  if (res.status === 402 || code === "QUOTA_LIMITED" || code === "USAGE_LIMIT_EXCEEDED") {
    return new Error("Your Brave plan's usage limit is reached. Check the limit in the Brave dashboard.");
  }
  if (res.status === 429) return new Error("Brave rate limit reached. Wait a minute and try again.");
  return new Error(`Brave search failed (${reason}).`);
}

let lastRequestAt = 0;

async function fetchPage(query: string, page: number): Promise<BraveResponse> {
  const wait = lastRequestAt + REQUEST_GAP_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastRequestAt = Date.now();
  const params = new URLSearchParams({
    q: query,
    count: String(PER_PAGE),
    offset: String(page),
    safesearch: "strict",
    // Otherwise Brave may "correct" local tags such as omavs and search for something else.
    spellcheck: "false",
    text_decorations: "false",
  });
  let res: Response;
  try {
    res = await fetch(`${ENDPOINT}?${params}`, {
      headers: { Accept: "application/json", "X-Subscription-Token": apiKey() },
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error("Couldn't reach Brave. Try again in a minute.");
  }
  if (!res.ok) throw await braveError(res);
  await recordUsage("brave_queries", 1);
  return (await res.json()) as BraveResponse;
}

export type SearchOutcome = { profiles: BraveProfile[]; requests: number; results: number; error?: Error };

/**
 * Runs a web search and returns the Instagram accounts in the results.
 * Each page is one billable Brave request; pages are capped at 3. If a page
 * fails, the accounts from earlier pages are still returned, with the error.
 */
export async function searchProfiles(query: string, pages = 1): Promise<SearchOutcome> {
  if (!apiKey()) throw new Error("Web search is off: BRAVE_API_KEY is not set.");
  const all: BraveResult[] = [];
  let requests = 0;
  let error: Error | undefined;
  for (let page = 0; page < Math.min(Math.max(pages, 1), 3); page++) {
    try {
      const data = await fetchPage(query, page);
      requests++;
      all.push(...(data.web?.results ?? []));
      // A page can hold fewer than 20 results and still have more after it.
      if (!data.query?.more_results_available) break;
    } catch (err) {
      error = err instanceof Error ? err : new Error("Brave search failed.");
      break;
    }
  }
  return { profiles: profilesFromResults(all), requests, results: all.length, error };
}
