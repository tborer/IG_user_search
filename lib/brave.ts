import { recordUsage } from "./db";
import { displayNameFromTitle, normalizeUsername } from "./instagram";

const ENDPOINT = "https://api.search.brave.com/res/v1/web/search";
const PER_PAGE = 20; // Brave's maximum

export function braveEnabled() {
  return Boolean(process.env.BRAVE_API_KEY);
}

export type BraveProfile = { username: string; url: string; displayName: string | null };

type BraveResponse = { web?: { results?: { url: string; title?: string }[] } };

/** Builds the query sent to Brave for a keyword library entry. */
export function buildWebQuery(k: { term: string; web_query: string | null; city: string | null }) {
  if (k.web_query?.trim()) return k.web_query.trim();
  const city = k.city?.trim() || process.env.DEFAULT_CITY || "";
  return `site:instagram.com ${k.term.trim()}${city && !k.term.toLowerCase().includes(city.toLowerCase()) ? ` ${city}` : ""}`;
}

/** Extracts unique profile usernames from Brave web results. */
export function profilesFromResults(results: { url: string; title?: string }[]): BraveProfile[] {
  const seen = new Map<string, BraveProfile>();
  for (const r of results) {
    const username = normalizeUsername(r.url);
    if (!username || seen.has(username)) continue;
    seen.set(username, { username, url: r.url, displayName: displayNameFromTitle(r.title, username) });
  }
  return [...seen.values()];
}

/**
 * Runs a web search and returns Instagram profiles in the results.
 * Each page is one billable Brave request; pages are capped at 3.
 */
export async function searchProfiles(query: string, pages = 1): Promise<{ profiles: BraveProfile[]; requests: number }> {
  const key = process.env.BRAVE_API_KEY;
  if (!key) throw new Error("Web search is off: BRAVE_API_KEY is not set.");
  const all: { url: string; title?: string }[] = [];
  let requests = 0;
  for (let page = 0; page < Math.min(Math.max(pages, 1), 3); page++) {
    const url = `${ENDPOINT}?${new URLSearchParams({ q: query, count: String(PER_PAGE), offset: String(page), safesearch: "strict" })}`;
    const res = await fetch(url, {
      headers: { Accept: "application/json", "X-Subscription-Token": key },
      cache: "no-store",
    });
    requests++;
    if (res.status === 429) throw new Error("Brave rate limit reached. Wait a minute and try again.");
    if (res.status === 401 || res.status === 403) throw new Error("Brave rejected the API key. Check BRAVE_API_KEY.");
    if (!res.ok) throw new Error(`Brave search failed (HTTP ${res.status}).`);
    const data = (await res.json()) as BraveResponse;
    const results = data.web?.results ?? [];
    all.push(...results);
    if (results.length < PER_PAGE) break;
    // Free tier allows 1 request per second.
    await new Promise((r) => setTimeout(r, 1100));
  }
  await recordUsage("brave_queries", requests);
  return { profiles: profilesFromResults(all), requests };
}
