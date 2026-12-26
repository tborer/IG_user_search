import { db } from "./db";
import { CLOSE_REASON_IDS, PERMANENT_REASONS, STAGE_IDS } from "./constants";
import { normalizeUsername } from "./instagram";
import { emptySummary, parseTags, type AddSummary } from "./leads";

export type CsvLead = {
  username: string;
  account_type: string;
  display_name: string | null;
  bio: string | null;
  website: string | null;
  followers: number | null;
  media_count: number | null;
  found_on: string | null;
  sources: string[];
  stage: string;
  close_reason: string | null;
  do_not_contact: boolean;
  tags: string[];
  notes: string;
  created_at: string | null;
  updated_at: string | null;
  enriched_at: string | null;
};

/** Splits CSV text into rows of cells. Quoted cells may contain commas, quotes and line breaks. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    if (row.some((c) => c.trim())) rows.push(row);
    row = [];
    cell = "";
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && !cell.trim()) { cell = ""; quoted = true; }
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      endRow();
    } else cell += c;
  }
  endRow();
  return rows;
}

function toInt(s: string) {
  const n = /^\d+$/.test(s) ? Number(s) : NaN;
  return n <= 2_147_483_647 ? n : null;
}

function toDate(s: string) {
  // Only the format the export writes; anything else is ignored.
  return /^\d{4}-\d{2}-\d{2}T/.test(s) && !Number.isNaN(Date.parse(s)) ? new Date(s).toISOString() : null;
}

/**
 * Reads leads from a CSV. With a "username" header, any other columns the
 * export writes are read too; without one, the first column holds usernames.
 */
export function parseLeadCsv(text: string): { leads: CsvLead[]; invalid: number } {
  // Postgres text can't hold NUL characters.
  const rows = parseCsv(text.replace(/^\uFEFF/, "").replace(/\0/g, ""));
  if (!rows.length) return { leads: [], invalid: 0 };
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const hasHeader = header.includes("username");
  const body = hasHeader || !normalizeUsername(header[0]) ? rows.slice(1) : rows;

  const byName = new Map<string, CsvLead>();
  let invalid = 0;
  for (const row of body) {
    const get = (col: string) => {
      const i = hasHeader ? header.indexOf(col) : col === "username" ? 0 : -1;
      // Drop the apostrophe the export puts before =, +, - and @.
      return (i === -1 ? "" : (row[i] ?? "")).trim().replace(/^'(?=[=+\-@])/, "");
    };
    const username = normalizeUsername(get("username"));
    if (!username) { invalid++; continue; }

    const reason = CLOSE_REASON_IDS.includes(get("close_reason")) ? get("close_reason") : null;
    const permanent = reason !== null && PERMANENT_REASONS.includes(reason);
    const dnc = permanent || get("do_not_contact").toLowerCase() === "true";
    const stage = dnc ? "closed" : STAGE_IDS.includes(get("stage")) ? get("stage") : "new";
    const accountType = get("account_type");
    const sources = get("sources").split(";").map((s) => s.trim()).filter(Boolean);

    // On duplicate rows the first wins, unless a later one is do-not-contact.
    const previous = byName.get(username);
    if (previous && (previous.do_not_contact || !dnc)) continue;
    byName.set(username, {
      username,
      account_type: accountType === "personal" || accountType === "professional" ? accountType : "unknown",
      display_name: get("display_name") || null,
      bio: get("bio") || null,
      website: get("website") || null,
      followers: toInt(get("followers")),
      media_count: toInt(get("media_count")),
      found_on: get("found_on") || null,
      sources: sources.length ? sources : ["csv import"],
      stage,
      close_reason: stage !== "closed" ? null : dnc && !permanent ? "do_not_contact" : (reason ?? "not_a_fit"),
      do_not_contact: dnc,
      tags: parseTags(get("tags").replace(/;/g, ",")),
      notes: get("notes").slice(0, 5000),
      created_at: toDate(get("created_at")),
      updated_at: toDate(get("updated_at")),
      enriched_at: toDate(get("enriched_at")),
    });
  }
  return { leads: [...byName.values()], invalid };
}

/**
 * Saves parsed leads, all or nothing. New ones are created with everything in
 * the file. Known ones keep their current details, except that a do-not-contact
 * mark in the file is always applied.
 */
export async function importLeads(leads: CsvLead[]): Promise<AddSummary> {
  const summary = emptySummary();
  await db().begin(async (sql) => {
    for (let i = 0; i < leads.length; i += 500) {
      const batch = leads.slice(i, i + 500);
      const added = await sql<{ id: number; username: string }[]>`
        INSERT INTO leads (username, account_type, display_name, bio, website, followers, media_count, found_on,
                           sources, stage, close_reason, do_not_contact, tags, notes, created_at, updated_at, enriched_at)
        SELECT username, account_type, display_name, bio, website, followers, media_count, found_on,
               sources, stage, close_reason, do_not_contact, tags, notes,
               COALESCE(created_at, now()), COALESCE(updated_at, now()), enriched_at
        FROM jsonb_to_recordset(${sql.json(batch)}) AS r(
          username text, account_type text, display_name text, bio text, website text, followers int, media_count int,
          found_on text, sources text[], stage text, close_reason text, do_not_contact boolean, tags text[], notes text,
          created_at timestamptz, updated_at timestamptz, enriched_at timestamptz)
        ON CONFLICT (username) DO NOTHING
        RETURNING id, username`;
      summary.added += added.length;
      if (added.length) {
        const ids = added.map((r) => r.id);
        await sql`INSERT INTO activity (lead_id, type, text)
                  SELECT id, 'found', 'Added from CSV import' FROM leads WHERE id IN ${sql(ids)}`;
        // Restores the results-per-term counts from sources like "web: omaha moms".
        await sql`INSERT INTO lead_keywords (lead_id, keyword_id)
                  SELECT l.id, k.id FROM leads l JOIN keywords k ON 'web: ' || k.term = ANY(l.sources)
                  WHERE l.id IN ${sql(ids)} ON CONFLICT DO NOTHING`;
      }

      const addedNames = new Set(added.map((r) => r.username));
      const known = batch.filter((l) => !addedNames.has(l.username));
      if (!known.length) continue;
      const names = known.map((l) => l.username);
      const [{ n: blocked }] = await sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM leads WHERE do_not_contact AND username IN ${sql(names)}`;
      summary.blocked += blocked;
      summary.merged += known.length - blocked;

      await sql`WITH merged AS (
                  UPDATE leads SET sources = array_append(sources, 'csv import'), updated_at = now()
                  WHERE username IN ${sql(names)} AND NOT do_not_contact AND NOT 'csv import' = ANY(sources)
                  RETURNING id)
                INSERT INTO activity (lead_id, type, text) SELECT id, 'found', 'Also found via csv import' FROM merged`;
      for (const l of known.filter((k) => k.do_not_contact)) {
        await sql`WITH marked AS (
                    UPDATE leads SET stage = 'closed', close_reason = ${l.close_reason}, do_not_contact = TRUE, updated_at = now()
                    WHERE username = ${l.username} AND NOT do_not_contact RETURNING id),
                  images AS (DELETE FROM lead_images WHERE lead_id IN (SELECT id FROM marked))
                  INSERT INTO activity (lead_id, type, text) SELECT id, 'stage', 'Marked do not contact by CSV import' FROM marked`;
      }
    }
  });
  return summary;
}
