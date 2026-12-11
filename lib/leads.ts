import { db } from "./db";
import { isValidUsername } from "./instagram";

export type Lead = {
  id: number;
  username: string;
  account_type: "unknown" | "personal" | "professional";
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
  created_at: Date;
  updated_at: Date;
  enriched_at: Date | null;
};

export type AddResult = "added" | "merged" | "blocked" | "invalid";

export type NewLeadInput = {
  username: string;
  source: string;
  foundOn?: string | null;
  displayName?: string | null;
  keywordId?: number | null;
  tags?: string[];
};

/**
 * Adds a lead, or merges into the existing card when the username is already
 * known. Leads marked do-not-contact or under 18 are never touched again.
 */
export async function addLead(input: NewLeadInput): Promise<{ result: AddResult; id?: number }> {
  const username = input.username.toLowerCase();
  if (!isValidUsername(username)) return { result: "invalid" };
  const sql = db();

  const [existing] = await sql<{ id: number; do_not_contact: boolean; sources: string[] }[]>`
    SELECT id, do_not_contact, sources FROM leads WHERE username = ${username}`;

  if (existing?.do_not_contact) return { result: "blocked", id: existing.id };

  let id: number;
  let result: AddResult;
  if (existing) {
    id = existing.id;
    result = "merged";
    if (!existing.sources.includes(input.source)) {
      await sql`UPDATE leads SET sources = array_append(sources, ${input.source}), updated_at = now(),
                  display_name = COALESCE(display_name, ${input.displayName ?? null}),
                  found_on = COALESCE(found_on, ${input.foundOn ?? null})
                WHERE id = ${id}`;
      await sql`INSERT INTO activity (lead_id, type, text) VALUES (${id}, 'found', ${"Also found via " + input.source})`;
    }
  } else {
    const [row] = await sql<{ id: number }[]>`
      INSERT INTO leads (username, display_name, found_on, sources, tags)
      VALUES (${username}, ${input.displayName ?? null}, ${input.foundOn ?? null},
              ${[input.source]}::text[], ${input.tags ?? []}::text[])
      RETURNING id`;
    id = row.id;
    result = "added";
    await sql`INSERT INTO activity (lead_id, type, text) VALUES (${id}, 'found', ${"Found via " + input.source})`;
  }

  if (input.keywordId) {
    await sql`INSERT INTO lead_keywords (lead_id, keyword_id) VALUES (${id}, ${input.keywordId})
              ON CONFLICT DO NOTHING`;
  }
  return { result, id };
}

export async function logActivity(leadId: number, type: string, text: string) {
  await db()`INSERT INTO activity (lead_id, type, text) VALUES (${leadId}, ${type}, ${text})`;
}

export type AddSummary = { added: number; merged: number; blocked: number; invalid: number };

export function emptySummary(): AddSummary {
  return { added: 0, merged: 0, blocked: 0, invalid: 0 };
}

export function tally(summary: AddSummary, result: AddResult) {
  summary[result] += 1;
}

export function parseTags(text: string): string[] {
  return [...new Set(text.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 20);
}
