import Link from "next/link";
import { notFound } from "next/navigation";
import Avatar from "@/components/Avatar";
import Shell, { Flash } from "@/components/Shell";
import { deleteLead, enrichLead, updateLead } from "../../actions";
import { db } from "@/lib/db";
import { CLOSE_REASONS, STAGES, reasonLabel, stageLabel } from "@/lib/constants";
import { profileUrl, safeHref } from "@/lib/instagram";
import { leadImageUrl, type LeadImage } from "@/lib/images";
import type { Lead } from "@/lib/leads";
import { connectionStatus } from "@/lib/meta";
import { navCounts } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function LeadPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; err?: string }>;
}) {
  const { id: rawId } = await params;
  const { ok, err } = await searchParams;
  const id = Number.parseInt(rawId, 10);
  if (!Number.isFinite(id)) notFound();

  const sql = db();
  const [[lead], history, keywords, counts, conn] = await Promise.all([
    sql<(Lead & LeadImage)[]>`SELECT leads.*, image_at, image_source FROM leads LEFT JOIN lead_images ON lead_id = leads.id WHERE leads.id = ${id}`,
    sql<{ id: number; type: string; text: string; created_at: Date }[]>`
      SELECT id, type, text, created_at FROM activity WHERE lead_id = ${id} ORDER BY created_at DESC, id DESC LIMIT 200`,
    sql<{ term: string; kind: string }[]>`
      SELECT k.term, k.kind FROM lead_keywords lk JOIN keywords k ON k.id = lk.keyword_id WHERE lk.lead_id = ${id}`,
    navCounts(),
    connectionStatus(),
  ]);
  if (!lead) notFound();
  const website = safeHref(lead.website);
  const foundOn = safeHref(lead.found_on);

  return (
    <Shell active="leads" counts={counts}>
      <div className="page-head">
        <div>
          <p className="small"><Link href="/leads">← Leads</Link></p>
          <div className="with-avatar">
            <Avatar username={lead.username} src={leadImageUrl(lead)} size={88} />
            <div>
              <h1>@{lead.username}</h1>
              <p className="sub">
                {lead.display_name ? `${lead.display_name} · ` : ""}
                {stageLabel(lead.stage)}
                {lead.close_reason ? ` (${reasonLabel(lead.close_reason)})` : ""}
                {lead.do_not_contact && <span className="pill bad" style={{ marginLeft: 8 }}>Do not contact</span>}
              </p>
              {lead.image_source === "google" && <p className="small muted" style={{ margin: 0 }}>Image from Google, so it may not be the current profile photo</p>}
            </div>
          </div>
        </div>
        <div className="inline">
          <a className="btn primary" href={profileUrl(lead.username)} target="_blank" rel="noopener noreferrer">Open in Instagram ↗</a>
          {foundOn && (
            <a className="btn" href={foundOn} target="_blank" rel="noopener noreferrer">Where found ↗</a>
          )}
        </div>
      </div>
      <Flash ok={ok} err={err} />

      <div className="grid cols-2">
        <section className="panel">
          <h2>Pipeline and notes</h2>
          <form action={updateLead}>
            <input type="hidden" name="id" value={lead.id} />
            <div className="row">
              <div className="field">
                <label htmlFor="stage">Stage</label>
                <select id="stage" name="stage" defaultValue={lead.stage} disabled={lead.do_not_contact}>
                  {STAGES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              </div>
              <div className="field">
                <label htmlFor="close_reason">Reason (when closed)</label>
                <select id="close_reason" name="close_reason" defaultValue={lead.close_reason ?? "not_a_fit"} disabled={lead.do_not_contact}>
                  {CLOSE_REASONS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                </select>
              </div>
            </div>
            <p className="small muted" style={{ marginTop: -4 }}>
              Closing as &quot;Appears under 18&quot; or &quot;Asked not to be contacted&quot; hides the lead permanently and blocks it from being added again.
            </p>
            <div className="field">
              <label htmlFor="tags">Tags (comma-separated)</label>
              <input id="tags" name="tags" type="text" defaultValue={lead.tags.join(", ")} />
            </div>
            <div className="field">
              <label htmlFor="notes">Notes</label>
              <textarea id="notes" name="notes" defaultValue={lead.notes} />
            </div>
            <button className="primary" type="submit">Save</button>
          </form>
        </section>

        <section className="panel">
          <h2>Profile</h2>
          {lead.account_type === "professional" ? (
            <>
              <p>
                <strong>{lead.followers?.toLocaleString() ?? "?"}</strong> followers · <strong>{lead.media_count?.toLocaleString() ?? "?"}</strong> posts
              </p>
              {lead.bio && <p style={{ whiteSpace: "pre-wrap" }}>{lead.bio}</p>}
              {website && (
                <p><a href={website} target="_blank" rel="noopener noreferrer nofollow">{lead.website}</a></p>
              )}
              <p className="small muted">Business or Creator account. Consider whether it suits partnerships rather than customer outreach.</p>
            </>
          ) : lead.account_type === "personal" ? (
            <p className="muted">Personal or private account: Instagram&apos;s API shares no profile data. Review the profile in Instagram.</p>
          ) : (
            <p className="muted">Not checked yet.</p>
          )}
          <form action={enrichLead} style={{ marginBottom: 16 }}>
            <input type="hidden" name="id" value={lead.id} />
            <button type="submit" className="small" disabled={!conn.connected}>
              {lead.enriched_at ? "Refresh profile data" : "Check profile data"}
            </button>
          </form>
          <h3>Found via</h3>
          <p className="small">{lead.sources.join(", ") || "–"}</p>
          {keywords.length > 0 && (
            <p className="small muted">Keywords: {keywords.map((k) => (k.kind === "web" ? k.term : `#${k.term}`)).join(", ")}</p>
          )}
        </section>
      </div>

      <section className="panel">
        <h2>History</h2>
        <ul className="history">
          {history.map((h) => (
            <li key={h.id}>
              <span className="muted small">
                {new Date(h.created_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
              </span>{" "}
              · {h.text}
            </li>
          ))}
        </ul>
      </section>

      <form action={deleteLead}>
        <input type="hidden" name="id" value={lead.id} />
        <button type="submit" className="danger small">Delete this lead</button>
        <span className="small muted" style={{ marginLeft: 8 }}>
          Deleting removes all record of them, so they could be found again. To keep them out for good, close as &quot;Asked not to be contacted&quot; instead.
        </span>
      </form>
    </Shell>
  );
}
