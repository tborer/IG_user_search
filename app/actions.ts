"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { braveEnabled, buildWebQuery, searchProfiles } from "@/lib/brave";
import { CLOSE_REASON_IDS, PERMANENT_REASONS, STAGE_IDS, stageLabel, reasonLabel } from "@/lib/constants";
import { parseCsvUsernames, parseUsernameList } from "@/lib/instagram";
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
    return true;
  }
  await sql`UPDATE leads SET account_type = 'personal', enriched_at = now(), updated_at = now() WHERE id = ${leadId}`;
  return false;
}

/** Enriches leads that have never been looked up, a few at a time. */
async function enrichPending(ids: number[], conn: Connection) {
  if (!ids.length) return 0;
  const rows = await db()<{ id: number; username: string }[]>`
    SELECT id, username FROM leads WHERE id IN ${db()(ids)} AND enriched_at IS NULL LIMIT 25`;
  let pro = 0;
  for (let i = 0; i < rows.length; i += 5) {
    const results = await Promise.all(rows.slice(i, i + 5).map((r) => enrichOne(conn, r.id, r.username)));
    pro += results.filter(Boolean).length;
  }
  return pro;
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

type KeywordRow = { id: number; term: string; kind: string; city: string | null; web_query: string | null };

async function runOne(k: KeywordRow, pages: number, summary: AddSummary, newIds: number[]) {
  const query = buildWebQuery(k);
  const { profiles, requests } = await searchProfiles(query, pages);
  for (const p of profiles) {
    const { result, id } = await addLead({
      username: p.username,
      source: `web: ${k.term}`,
      foundOn: p.url,
      displayName: p.displayName,
      keywordId: k.id,
    });
    tally(summary, result);
    if (result === "added" && id) newIds.push(id);
  }
  await db()`UPDATE keywords SET last_run_at = now() WHERE id = ${k.id}`;
  return requests;
}

/** Runs one keyword (or every enabled web keyword) through Brave. */
export async function runWebSearch(fd: FormData) {
  await requireAuth();
  if (!braveEnabled()) back("/keywords", { err: "Web search is off. Add BRAVE_API_KEY in Vercel to turn it on." });
  const id = int(fd, "id");
  const pages = Math.min(Math.max(int(fd, "pages") ?? 1, 1), 3);
  const keywords = id
    ? await db()<KeywordRow[]>`SELECT id, term, kind, city, web_query FROM keywords WHERE id = ${id}`
    : await db()<KeywordRow[]>`SELECT id, term, kind, city, web_query FROM keywords WHERE enabled AND kind IN ('web','both') ORDER BY id`;

  const summary = emptySummary();
  const newIds: number[] = [];
  let requests = 0;
  let error = "";
  try {
    for (const k of keywords) {
      if (k.kind === "hashtag") continue;
      requests += await runOne(k, pages, summary, newIds);
    }
  } catch (err) {
    error = errorText(err);
  }

  let enrichNote = "";
  const conn = await tryConnection();
  if (conn && newIds.length) {
    try {
      const pro = await enrichPending(newIds, conn);
      enrichNote = ` ${pro} professional account${pro === 1 ? "" : "s"} enriched.`;
    } catch (err) {
      enrichNote = ` Enrichment paused: ${errorText(err)}`;
    }
  }

  revalidatePath("/", "layout");
  const label = id && keywords[0] ? `"${keywords[0].term}"` : `${keywords.length} terms`;
  const msg = `Searched ${label} (${requests} Brave request${requests === 1 ? "" : "s"}): ${describe(summary)}.${enrichNote}`;
  back("/keywords", error ? { err: `${error} Partial results: ${describe(summary)}.` } : { ok: msg });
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
    await enrichPending(newIds, conn);
    msg = `Checked ${media.length} posts that tag you: ${describe(summary)}.`;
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
  if (conn) await enrichPending(newIds, conn).catch(() => 0);
  revalidatePath("/", "layout");
  back("/leads", usernames.length ? { ok: `Added by hand: ${describe(summary)}.` } : { err: "No valid usernames found." });
}

export async function importCsv(fd: FormData) {
  await requireAuth();
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) back("/leads", { err: "Choose a CSV file first." });
  if ((file as File).size > 2_000_000) back("/leads", { err: "That file is too large (2 MB max)." });
  const usernames = parseCsvUsernames(await (file as File).text()).slice(0, 5000);
  const summary = emptySummary();
  for (const u of usernames) tally(summary, (await addLead({ username: u, source: "csv import" })).result);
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
    const pro = await enrichPending(rows.map((r) => r.id), conn);
    params = { ok: `Checked ${rows.length} leads: ${pro} professional, ${rows.length - pro} personal.` };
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
