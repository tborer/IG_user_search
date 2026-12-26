import { recordUsage } from "./db";
import { displayNameFromTitle, isProfileLink, usernameFromResult, type SearchResult } from "./instagram";

// SerpApi runs Google searches and returns the results as JSON.
const SEARCH_URL = "https://serpapi.com/search.json";
const ACCOUNT_URL = "https://serpapi.com/account.json";
const PER_PAGE = 10; // Google's page size. It no longer allows more per request.
export const MAX_PAGES = 5;

/** The key without what often gets pasted along with it: spaces, quotes, or "SERP_API_KEY=" in front. */
function apiKey() {
  return (process.env.SERP_API_KEY ?? "")
    .trim()
    .replace(/^SERP_API_KEY\s*=\s*/i, "")
    .replace(/^(["'])(.*)\1$/, "$2")
    .trim();
}

export function webSearchEnabled() {
  return Boolean(apiKey());
}

/** Describes the key this deployment runs with, enough to compare it with the SerpApi dashboard without showing it. */
export function searchKeyInfo(): { length: number; ending: string | null } | null {
  const key = apiKey();
  if (!key) return null;
  // A short value is a placeholder or a fragment, so its ending would reveal too much of it.
  return { length: key.length, ending: key.length >= 20 ? key.slice(-4) : null };
}

/** Turns a failed SerpApi response into a message that says what to do. */
function searchError(status: number, detail: string): Error {
  if (status === 401) return new Error("SerpApi doesn't recognize the API key. Settings shows which key this deployment is using.");
  if (status === 403) return new Error("SerpApi refused this account (HTTP 403). Check its status in the SerpApi dashboard.");
  if (status === 429) {
    return new Error(
      /run out of searches/i.test(detail)
        ? "Your SerpApi plan has no searches left this month."
        : "SerpApi's hourly search limit is reached. Try again in an hour.",
    );
  }
  return new Error(`Web search failed (HTTP ${status}). Try again in a minute.`);
}

/** Calls SerpApi. Errors never include the URL, because it carries the key. */
async function callSerpApi(url: string, params: Record<string, string>, timeoutMs: number): Promise<{ status: number; body: unknown }> {
  let res: Response;
  try {
    res = await fetch(`${url}?${new URLSearchParams({ ...params, api_key: apiKey() })}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new Error("Couldn't reach SerpApi. Try again in a minute.");
  }
  return { status: res.status, body: await res.json().catch(() => null) };
}

export type SearchAccount = { left: number; perMonth: number } | { error: string };

/** Checks the key and reads how many searches are left. SerpApi doesn't charge a search for this. */
export async function searchAccount(): Promise<SearchAccount> {
  try {
    const { status, body } = await callSerpApi(ACCOUNT_URL, {}, 8_000);
    const data = body as { error?: string; total_searches_left?: number; searches_per_month?: number } | null;
    if (status !== 200) return { error: searchError(status, data?.error ?? "").message };
    if (typeof data?.total_searches_left !== "number") return { error: "SerpApi sent an answer this app doesn't understand." };
    return { left: data.total_searches_left, perMonth: data.searches_per_month ?? 0 };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Couldn't reach SerpApi." };
  }
}

/** Builds the query sent to Google for a keyword library entry. */
export function buildWebQuery(k: { term: string; web_query: string | null; city: string | null }) {
  if (k.web_query?.trim()) return k.web_query.trim();
  const city = k.city?.trim() || process.env.DEFAULT_CITY || "";
  return `site:instagram.com ${k.term.trim()}${city && !k.term.toLowerCase().includes(city.toLowerCase()) ? ` ${city}` : ""}`;
}

export type FoundProfile = { username: string; url: string; displayName: string | null; imageUrl: string | null };

/** Extracts unique usernames from search results, from profile links and from posts that name their author. */
export function profilesFromResults(results: SearchResult[]): FoundProfile[] {
  const seen = new Map<string, FoundProfile>();
  for (const r of results) {
    const username = usernameFromResult(r);
    if (!username) continue;
    // A post's image shows the post, so only a profile's own result counts.
    const imageUrl = isProfileLink(r.link) && typeof r.thumbnail === "string" ? r.thumbnail : null;
    const known = seen.get(username);
    if (known) known.imageUrl ??= imageUrl;
    else seen.set(username, { username, url: r.link, displayName: displayNameFromTitle(r.title, username), imageUrl });
  }
  return [...seen.values()];
}

type GoogleResponse = {
  error?: string;
  search_metadata?: { status?: string };
  organic_results?: Partial<SearchResult>[];
  serpapi_pagination?: { next?: string };
};

async function fetchPage(query: string, page: number): Promise<{ results: SearchResult[]; more: boolean }> {
  const { status, body } = await callSerpApi(
    SEARCH_URL,
    {
      engine: "google",
      q: query,
      start: String(page * PER_PAGE),
      gl: "us",
      hl: "en",
      safe: "active",
      nfpr: "1", // Keep local tags such as omavs as typed instead of "corrected".
      filter: "0", // Don't hide results Google considers similar, since they all come from one site.
    },
    45_000,
  );
  const data = body as GoogleResponse | null;
  if (status !== 200) throw searchError(status, data?.error ?? "");
  if (!data || data.search_metadata?.status === "Error") throw new Error("Google didn't return valid results. Try again in a minute.");
  await recordUsage("web_searches", 1);
  // A search that finds nothing also carries an "error" text, with status Success.
  const results = (data.organic_results ?? []).filter((r): r is SearchResult => typeof r.link === "string");
  return { results, more: Boolean(data.serpapi_pagination?.next) };
}

export type SearchOutcome = { profiles: FoundProfile[]; requests: number; results: number; error?: Error };

/**
 * Runs a Google search and returns the Instagram accounts in the results.
 * Each page of 10 uses one search from the SerpApi plan. If a page fails, the
 * accounts from earlier pages are still returned, with the error.
 */
export async function searchProfiles(query: string, pages = 1): Promise<SearchOutcome> {
  if (!apiKey()) throw new Error("Web search is off: SERP_API_KEY is not set.");
  const all: SearchResult[] = [];
  let requests = 0;
  let error: Error | undefined;
  for (let page = 0; page < Math.min(Math.max(pages, 1), MAX_PAGES); page++) {
    try {
      const { results, more } = await fetchPage(query, page);
      requests++;
      all.push(...results);
      if (!results.length || !more) break;
    } catch (err) {
      error = err instanceof Error ? err : new Error("Web search failed.");
      break;
    }
  }
  return { profiles: profilesFromResults(all), requests, results: all.length, error };
}
