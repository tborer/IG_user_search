"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { buildNameQuery, buildWebQuery, MAX_PAGES, nextPage, searchProfiles, webSearchEnabled, type FoundProfile, type SearchOutcome } from "@/lib/search";
import { CLOSE_REASON_IDS, CSV_MAX_BYTES, PERMANENT_REASONS, STAGE_IDS, stageLabel, reasonLabel } from "@/lib/constants";
import { importLeads, parseLeadCsv } from "@/lib/csv";
import { saveLeadImage, saveMissingImages } from "@/lib/images";
import { parseUsernameList } from "@/lib/instagram";
import { addLead, emptySummary, logActivity, parseTags, tally, type AddSummary } from "@/lib/leads";
import { businessDiscovery, disconnect, getConnection, MetaError, taggedMedia, type Connection } from "@/lib/meta";

// ---------- helpers ----------

function str(fd: FormData, key: string) {
  const v = fd.get(key);
  return typeof v === "string" ? v.trim() : "";
}

function int(fd: FormData, key: string): number | null {
  const n = Number.parseInt(str(fd, key), 10);
  return Number.isFinite(n) ? n : null;
}

function back(path: string, params: Record<string, string | number | undefined>): never {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") qs.set(k, String(v));
  const q = qs.toString();
  redirect(q ? `${path}${path.includes("?") ? "&" : "?"}${q}` : path);
}

function describe(s: AddSummary) {
  const parts = [`${s.added} new`];
  if (s.merged) parts.push(`${s.merged} already in your list`);
  if (s.blocked) parts.push(`${s.blocked} skipped (do not contact)`);
  if (s.invalid) parts.push(`${s.invalid} invalid`);
  return parts.join(", ");
}

function errorText(err: unknown) {
  if (err instanceof Error) return err.message;
  return "Something went wrong.";
}

// ---------- enrichment ----------

async function enrichOne(conn: Connection, leadId: number, username: string) {
  const data = await businessDiscovery(conn, username);
  const sql = db();
  if (data) {
    await sql`UPDATE leads SET account_type = 'professional', display_name = COALESCE(${data.name ?? null}, display_name),
                bio = ${data.biography ?? null}, website = ${data.website ?? null},
                followers = ${data.followers_count ?? null}, media_count = ${data.media_count ?? null},
                enriched_at = now(), updated_at = now()
              WHERE id = ${leadId}`;
    await logActivity(leadId, "enriched", `Professional account: ${data.followers_count ?? "?"} followers`);
    await saveLeadImage(leadId, data.profile_picture_url, "meta");
    return true;
  }
  await sql`UPDATE leads SET account_type = 'personal', enriched_at = now(), updated_at = now() WHERE id = ${leadId}`;
  return false;
}

type EnrichSummary = { professional: number; personal: number; failed: number; error: string };

/**
 * Enriches leads that have never been looked up, a few at a time. A failed
 * lookup leaves its lead unchecked so it can be retried. Stops after a batch
 * in which every lookup failed, since the cause is then unlikely to be the leads.
 */
async function enrichPending(ids: number[], conn: Connection): Promise<EnrichSummary> {
  const summary: EnrichSummary = { professional: 0, personal: 0, failed: 0, error: "" };
  if (!ids.length) return summary;
  const rows = await db()<{ id: number; username: string }[]>`
    SELECT id, username FROM leads WHERE id IN ${db()(ids)} AND enriched_at IS NULL LIMIT 25`;
  for (let i = 0; i < rows.length; i += 5) {
    const results = await Promise.allSettled(rows.slice(i, i + 5).map((r) => enrichOne(conn, r.id, r.username)));
    for (const r of results) {
      if (r.status === "rejected") {
        summary.failed++;
        summary.error ||= errorText(r.reason);
      } else if (r.value) summary.professional++;
      else summary.personal++;
    }
    if (results.every((r) => r.status === "rejected")) break;
  }
  return summary;
}

function enrichProblem(s: EnrichSummary) {
  return s.failed ? ` Profile lookup failed for ${s.failed}, left unchecked: ${s.error}` : "";
}

async function tryConnection(): Promise<Connection | null> {
  try {
    return await getConnection();
  } catch {
    return null;
  }
}

// ---------- keywords ----------

/**
 * Adds terms to the keyword library. One per line or comma-separated.
 * "#tag" becomes a hashtag that also runs as a web search; plain words are
 * web keywords only.
 */
export async function addKeywords(fd: FormData) {
  await requireAuth();
  const city = str(fd, "city") || process.env.DEFAULT_CITY || null;
  const kindOverride = str(fd, "kind");
  const terms = str(fd, "terms").split(/[\n,]+/).map((t) => t.trim()).filter(Boolean).slice(0, 100);
  let added = 0;
  for (const raw of terms) {
    const isTag = raw.startsWith("#");
    const term = isTag ? raw.slice(1).toLowerCase().replace(/[^a-z0-9_]/g, "") : raw.replace(/\s+/g, " ").slice(0, 120);
    if (!term) continue;
    const kind = ["hashtag", "web", "both"].includes(kindOverride) ? kindOverride : isTag ? "both" : "web";
    const res = await db()`INSERT INTO keywords (term, kind, city) VALUES (${term}, ${kind}, ${city})
                           ON CONFLICT (term) DO NOTHING`;
    added += res.count;
  }
  revalidatePath("/keywords");
  back("/keywords", { ok: `Added ${added} term${added === 1 ? "" : "s"}${terms.length - added ? ` (${terms.length - added} already in the library)` : ""}.` });
}

export async function updateKeyword(fd: FormData) {
  await requireAuth();
  const id = int(fd, "id");
  if (!id) return;
  const kind = str(fd, "kind");
  const postCount = int(fd, "post_count");
  const prev = await db()<{ post_count: number | null }[]>`SELECT post_count FROM keywords WHERE id = ${id}`;
  const countChanged = prev[0] && prev[0].post_count !== postCount;
  await db()`UPDATE keywords SET
      kind = ${["hashtag", "web", "both"].includes(kind) ? kind : "both"},
      city = ${str(fd, "city") || null},
      web_query = ${str(fd, "web_query") || null},
      post_count = ${postCount},
      post_count_checked = CASE WHEN ${Boolean(countChanged)} THEN CURRENT_DATE ELSE post_count_checked END,
      notes = ${str(fd, "notes")}
    WHERE id = ${id}`;
  revalidatePath("/keywords");
  back("/keywords", { ok: "Saved." });
}

export async function toggleKeyword(fd: FormData) {
  await requireAuth();
  const id = int(fd, "id");
  if (id) await db()`UPDATE keywords SET enabled = NOT enabled WHERE id = ${id}`;
  revalidatePath("/keywords");
}

export async function deleteKeyword(fd: FormData) {
  await requireAuth();
  const id = int(fd, "id");
  if (id) await db()`DELETE FROM keywords WHERE id = ${id}`;
  revalidatePath("/keywords");
  back("/keywords", { ok: "Term removed. Leads it found stay in your list." });
}

type KeywordRow = {
  id: number;
  term: string;
  kind: string;
  city: string | null;
  web_query: string | null;
  next_page: number;
  next_page_query: string | null;
};

type SearchTotals = { requests: number; results: number; ended: number };

type Found = { summary: AddSummary; newIds: number[]; images: Map<number, string> };

async function addFound(profiles: FoundProfile[], source: string, found: Found, keywordId?: number) {
  for (const p of profiles) {
    const { result, id } = await addLead({ username: p.username, source, foundOn: p.url, displayName: p.displayName, keywordId });
    tally(found.summary, result);
    if (result === "added" && id) found.newIds.push(id);
    if (result !== "blocked" && id && p.imageUrl) found.images.set(id, p.imageUrl);
  }
}

/** Looks up new accounts with Meta, then saves images. Returns what to tell the user about it. */
async function completeFound({ newIds, images }: Found) {
  let note = "";
  const conn = await tryConnection();
  if (conn && newIds.length) {
    const e = await enrichPending(newIds, conn);
    note = ` ${e.professional} professional account${e.professional === 1 ? "" : "s"} enriched.${enrichProblem(e)}`;
  }
  // After Meta's lookups, which bring the better image for the accounts they cover.
  const saved = await saveMissingImages(images);
  return saved ? `${note} ${saved} image${saved === 1 ? "" : "s"} from Google saved.` : note;
}

function searchesUsed({ requests, results }: { requests: number; results: number }) {
  return `${requests} search${requests === 1 ? "" : "es"} used, ${results} result${results === 1 ? "" : "s"}`;
}

/** Explains why there are fewer accounts than results. */
function leftoverNote({ results, unnamed, profiles }: SearchOutcome) {
  const repeats = results - unnamed - profiles.length;
  const parts = [];
  if (repeats) parts.push(`${repeats} showed an account already counted`);
  if (unnamed) parts.push(`${unnamed} didn't say which account posted`);
  return parts.length ? ` Of the ${results} results, ${parts.join(" and ")}.` : "";
}

async function runOne(k: KeywordRow, pages: number, fromTop: boolean, found: Found, totals: SearchTotals) {
  const query = buildWebQuery(k);
  const outcome = await searchProfiles(query, pages, fromTop ? 0 : nextPage(k));
  totals.requests += outcome.requests;
  totals.results += outcome.results;
  if (outcome.ended) totals.ended++;
  await addFound(outcome.profiles, `web: ${k.term}`, found, k.id);
  // Saved after the accounts, so a failure in between repeats a page instead of skipping it.
  if (outcome.requests || outcome.ended) {
    await db()`UPDATE keywords SET last_run_at = now(), next_page = ${outcome.nextPage}, next_page_query = ${query} WHERE id = ${k.id}`;
  }
  if (outcome.error) throw outcome.error;
}

/**
 * Runs one keyword (or every enabled web keyword) through Google. Each run
 * continues where the term's last one stopped, unless "from_top" is set.
 */
export async function runWebSearch(fd: FormData) {
  await requireAuth();
  if (!webSearchEnabled()) back("/keywords", { err: "Web search is off. Add SERP_API_KEY in Vercel to turn it on." });
  const id = int(fd, "id");
  const pages = Math.min(Math.max(int(fd, "pages") ?? 1, 1), MAX_PAGES);
  const fromTop = str(fd, "from_top") === "1";
  const keywords = id
    ? await db()<KeywordRow[]>`SELECT id, term, kind, city, web_query, next_page, next_page_query FROM keywords WHERE id = ${id}`
    : await db()<KeywordRow[]>`SELECT id, term, kind, city, web_query, next_page, next_page_query FROM keywords
                               WHERE enabled AND kind IN ('web','both') ORDER BY id`;

  const found: Found = { summary: emptySummary(), newIds: [], images: new Map() };
  const totals: SearchTotals = { requests: 0, results: 0, ended: 0 };
  let error = "";
  try {
    for (const k of keywords) {
      if (k.kind === "hashtag") continue;
      await runOne(k, pages, fromTop, found, totals);
    }
  } catch (err) {
    error = errorText(err);
  }
  const note = await completeFound(found);

  revalidatePath("/", "layout");
  const label = id && keywords[0] ? `"${keywords[0].term}"` : `${keywords.length} terms`;
  const endNote = !totals.ended
    ? ""
    : id
      ? " Google has no more results for this term, so its next search starts from the top."
      : ` Google has no more results for ${totals.ended} of them, so their next search starts from the top.`;
  const msg = `Searched ${label} (${searchesUsed(totals)}). Accounts found: ${describe(found.summary)}.${endNote}${note}`;
  back("/keywords", error ? { err: totals.requests ? `${error} Accounts found before that: ${describe(found.summary)}.` : error } : { ok: msg });
}

/** Searches for a person or business by name and adds every account in the results. */
export async function runNameSearch(fd: FormData) {
  await requireAuth();
  if (!webSearchEnabled()) back("/keywords", { err: "Web search is off. Add SERP_API_KEY in Vercel to turn it on." });
  const name = str(fd, "name").replace(/\s+/g, " ").slice(0, 100);
  if (!/[\p{L}\p{N}]/u.test(name)) back("/keywords", { err: "Enter a name to search for." });
  const pages = Math.min(Math.max(int(fd, "pages") ?? 1, 1), MAX_PAGES);

  const found: Found = { summary: emptySummary(), newIds: [], images: new Map() };
  let params: Record<string, string>;
  try {
    const outcome = await searchProfiles(buildNameQuery(name, str(fd, "city").slice(0, 100)), pages);
    // CSV exports separate sources with semicolons.
    await addFound(outcome.profiles, `name: ${name.replace(/;/g, ",")}`, found);
    const note = await completeFound(found);
    const accounts = `Accounts found: ${describe(found.summary)}.`;
    params = outcome.error
      ? { err: outcome.requests ? `${outcome.error.message} Before that: ${accounts}` : outcome.error.message }
      : { ok: `Searched for "${name}" (${searchesUsed(outcome)}). ${accounts}${leftoverNote(outcome)}${note}` };
  } catch (err) {
    params = { err: errorText(err) };
  }
  revalidatePath("/", "layout");
  back("/keywords", params);
}

// ---------- discovery from your own account ----------

export async function checkTags() {
  await requireAuth();
  let msg = "";
  let err = "";
  try {
    const conn = await getConnection();
    if (!conn) throw new Error("Connect Instagram in Settings first.");
    const media = await taggedMedia(conn, 100);
    const summary = emptySummary();
    const newIds: number[] = [];
    for (const m of media) {
      if (!m.username || m.username.toLowerCase() === conn.igUsername?.toLowerCase()) continue;
      const { result, id } = await addLead({ username: m.username, source: "tagged you", foundOn: m.permalink ?? null });
      tally(summary, result);
      if (result === "added" && id) newIds.push(id);
    }
    const enriched = await enrichPending(newIds, conn);
    msg = `Checked ${media.length} posts that tag you: ${describe(summary)}.${enrichProblem(enriched)}`;
  } catch (e) {
    err = errorText(e);
  }
  revalidatePath("/", "layout");
  back("/", err ? { err } : { ok: msg });
}

// ---------- adding leads by hand ----------

export async function addManual(fd: FormData) {
  await requireAuth();
  const usernames = parseUsernameList(str(fd, "usernames")).slice(0, 500);
  const tags = parseTags(str(fd, "tags"));
  const summary = emptySummary();
  const newIds: number[] = [];
  for (const u of usernames) {
    const { result, id } = await addLead({ username: u, source: "manual", tags });
    tally(summary, result);
    if (result === "added" && id) newIds.push(id);
  }
  const conn = await tryConnection();
  const enrichNote = conn ? enrichProblem(await enrichPending(newIds, conn)) : "";
  revalidatePath("/", "layout");
  back("/leads", usernames.length ? { ok: `Added by hand: ${describe(summary)}.${enrichNote}` } : { err: "No valid usernames found." });
}

export async function importCsv(fd: FormData) {
  await requireAuth();
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) back("/leads", { err: "Choose a CSV file first." });
  if ((file as File).size > CSV_MAX_BYTES) back("/leads", { err: "That file is too large (4 MB max)." });
  const { leads, invalid } = parseLeadCsv(await (file as File).text());
  if (!leads.length) back("/leads", { err: "No valid usernames found in that file." });
  const summary = await importLeads(leads);
  summary.invalid = invalid;
  revalidatePath("/", "layout");
  back("/leads", { ok: `CSV import: ${describe(summary)}.` });
}

// ---------- pipeline ----------

/** Moves a lead between stages. Used by the board, review mode and the detail page. */
export async function moveStage(leadId: number, stage: string, reason?: string | null) {
  await requireAuth();
  if (!STAGE_IDS.includes(stage)) throw new Error("Unknown stage");
  const sql = db();
  const [lead] = await sql<{ stage: string; do_not_contact: boolean }[]>`SELECT stage, do_not_contact FROM leads WHERE id = ${leadId}`;
  if (!lead) throw new Error("Lead not found");
  if (lead.do_not_contact) throw new Error("This lead is marked do not contact and can't be moved.");

  const closeReason = stage === "closed" ? (reason && CLOSE_REASON_IDS.includes(reason) ? reason : "not_a_fit") : null;
  const dnc = closeReason !== null && PERMANENT_REASONS.includes(closeReason);
  if (lead.stage === stage && !closeReason) return;

  await sql`UPDATE leads SET stage = ${stage}, close_reason = ${closeReason}, do_not_contact = ${dnc}, updated_at = now()
            WHERE id = ${leadId}`;
  if (dnc) await sql`DELETE FROM lead_images WHERE lead_id = ${leadId}`;
  await logActivity(
    leadId,
    "stage",
    `${stageLabel(lead.stage)} → ${stageLabel(stage)}${closeReason ? ` (${reasonLabel(closeReason)})` : ""}`,
  );
  revalidatePath("/", "layout");
}

export async function updateLead(fd: FormData) {
  await requireAuth();
  const id = int(fd, "id");
  if (!id) return;
  const sql = db();
  const [lead] = await sql<{ notes: string; tags: string[]; stage: string; close_reason: string | null }[]>`
    SELECT notes, tags, stage, close_reason FROM leads WHERE id = ${id}`;
  if (!lead) back("/leads", { err: "Lead not found." });

  const notes = str(fd, "notes").slice(0, 5000);
  const tags = parseTags(str(fd, "tags"));
  await sql`UPDATE leads SET notes = ${notes}, tags = ${tags}::text[], updated_at = now() WHERE id = ${id}`;
  if (notes !== lead.notes) await logActivity(id, "note", notes ? "Notes updated" : "Notes cleared");
  if (tags.join(",") !== lead.tags.join(",")) await logActivity(id, "edit", `Tags: ${tags.join(", ") || "none"}`);

  const stage = str(fd, "stage");
  const reason = str(fd, "close_reason") || null;
  if (stage && (stage !== lead.stage || (stage === "closed" && reason !== lead.close_reason))) {
    try {
      await moveStage(id, stage, reason);
    } catch (err) {
      back(`/leads/${id}`, { err: errorText(err) });
    }
  }
  revalidatePath("/", "layout");
  back(`/leads/${id}`, { ok: "Saved." });
}

export async function deleteLead(fd: FormData) {
  await requireAuth();
  const id = int(fd, "id");
  if (id) await db()`DELETE FROM leads WHERE id = ${id}`;
  revalidatePath("/", "layout");
  back("/leads", { ok: "Lead deleted." });
}

export async function enrichLead(fd: FormData) {
  await requireAuth();
  const id = int(fd, "id");
  if (!id) return;
  let params: Record<string, string>;
  try {
    const conn = await getConnection();
    if (!conn) throw new Error("Connect Instagram in Settings first.");
    const [lead] = await db()<{ username: string }[]>`SELECT username FROM leads WHERE id = ${id}`;
    const pro = await enrichOne(conn, id, lead.username);
    params = { ok: pro ? "Profile data updated." : "No public data: this looks like a personal or private account." };
  } catch (err) {
    params = { err: errorText(err) };
  }
  revalidatePath(`/leads/${id}`);
  back(`/leads/${id}`, params);
}

export async function enrichAllPending() {
  await requireAuth();
  let params: Record<string, string>;
  try {
    const conn = await getConnection();
    if (!conn) throw new Error("Connect Instagram in Settings first.");
    const rows = await db()<{ id: number }[]>`
      SELECT id FROM leads WHERE enriched_at IS NULL AND NOT do_not_contact ORDER BY created_at DESC LIMIT 25`;
    const e = await enrichPending(rows.map((r) => r.id), conn);
    const checked = e.professional + e.personal;
    const msg = `Checked ${checked} leads: ${e.professional} professional, ${e.personal} personal.${enrichProblem(e)}`;
    params = e.failed ? { err: msg } : { ok: msg };
  } catch (err) {
    params = { err: errorText(err) };
  }
  revalidatePath("/", "layout");
  back("/leads", params);
}

// ---------- settings ----------

export async function disconnectInstagram() {
  await requireAuth();
  await disconnect();
  revalidatePath("/", "layout");
  back("/settings", { ok: "Instagram disconnected and the stored token deleted." });
}

export async function testConnection() {
  await requireAuth();
  let params: Record<string, string>;
  try {
    const conn = await getConnection();
    if (!conn) throw new Error("Not connected.");
    // A real call, so an expired or revoked token shows up here.
    await taggedMedia(conn, 1);
    params = { ok: `Connection works for @${conn.igUsername}. Token valid until ${conn.expiresAt?.toDateString() ?? "unknown"}.` };
  } catch (err) {
    params = { err: err instanceof MetaError ? err.message : errorText(err) };
  }
  back("/settings", params);
}
