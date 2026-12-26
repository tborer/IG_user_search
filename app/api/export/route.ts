import { db } from "@/lib/db";
import { csvCell, profileUrl } from "@/lib/instagram";
import type { Lead } from "@/lib/leads";

export const dynamic = "force-dynamic";

/** Downloads every lead as CSV. Protected by proxy.ts like every other route. */
export async function GET() {
  const leads = await db()<Lead[]>`SELECT * FROM leads ORDER BY created_at`;
  const cols = [
    "username", "profile_url", "display_name", "stage", "close_reason", "do_not_contact", "account_type",
    "followers", "media_count", "bio", "website", "sources", "tags", "notes", "found_on", "created_at", "updated_at", "enriched_at",
  ] as const;
  const lines = [cols.join(",")];
  for (const l of leads) {
    const row: Record<(typeof cols)[number], unknown> = {
      ...l,
      profile_url: profileUrl(l.username),
      created_at: new Date(l.created_at).toISOString(),
      updated_at: new Date(l.updated_at).toISOString(),
      enriched_at: l.enriched_at ? new Date(l.enriched_at).toISOString() : null,
    };
    lines.push(cols.map((c) => csvCell(row[c])).join(","));
  }
  const date = new Date().toISOString().slice(0, 10);
  return new Response(lines.join("\r\n") + "\r\n", {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="leads-${date}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
