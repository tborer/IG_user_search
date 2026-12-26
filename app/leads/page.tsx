import Link from "next/link";
import Avatar from "@/components/Avatar";
import Board from "@/components/Board";
import CsvFileInput from "@/components/CsvFileInput";
import Shell, { Flash } from "@/components/Shell";
import { addManual, enrichAllPending, importCsv } from "../actions";
import { db } from "@/lib/db";
import { STAGES, reasonLabel, stageLabel } from "@/lib/constants";
import { profileUrl } from "@/lib/instagram";
import { leadImageUrl, type LeadImage } from "@/lib/images";
import type { Lead } from "@/lib/leads";
import { navCounts } from "@/lib/queries";

export const dynamic = "force-dynamic";

type Params = {
  view?: string;
  stage?: string;
  tag?: string;
  source?: string;
  q?: string;
  hidden?: string;
  sort?: string;
  ok?: string;
  err?: string;
};

const SORTS: Record<string, string> = {
  newest: "created_at DESC",
  oldest: "created_at ASC",
  updated: "updated_at DESC",
  username: "username ASC",
  followers: "followers DESC NULLS LAST",
};

function sourceLabel(sources: string[]) {
  const s = sources[0] ?? "";
  return sources.length > 1 ? `${s} +${sources.length - 1}` : s;
}

export default async function LeadsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const p = await searchParams;
  const view = p.view === "table" ? "table" : "board";
  const showHidden = p.hidden === "1";
  const sql = db();

  const conds = [showHidden ? sql`do_not_contact` : sql`NOT do_not_contact`];
  if (p.stage && STAGES.some((s) => s.id === p.stage)) conds.push(sql`stage = ${p.stage}`);
  if (p.tag) conds.push(sql`${p.tag.toLowerCase()} = ANY(tags)`);
  if (p.source) conds.push(sql`EXISTS (SELECT 1 FROM unnest(sources) s WHERE s ILIKE ${"%" + p.source + "%"})`);
  if (p.q) conds.push(sql`(username ILIKE ${"%" + p.q + "%"} OR display_name ILIKE ${"%" + p.q + "%"} OR notes ILIKE ${"%" + p.q + "%"})`);
  const where = conds.reduce((acc, c, i) => (i === 0 ? sql`WHERE ${c}` : sql`${acc} AND ${c}`), sql``);
  const order = SORTS[p.sort ?? "newest"] ?? SORTS.newest;

  const [leads, tagRows, counts, [pending]] = await Promise.all([
    sql<(Lead & LeadImage)[]>`SELECT leads.*, image_at FROM leads LEFT JOIN lead_images ON lead_id = leads.id ${where} ORDER BY ${sql.unsafe(order)} LIMIT 2000`,
    sql<{ tag: string }[]>`SELECT DISTINCT unnest(tags) AS tag FROM leads ORDER BY 1`,
    navCounts(),
    sql<{ n: number }[]>`SELECT count(*)::int AS n FROM leads WHERE enriched_at IS NULL AND NOT do_not_contact`,
  ]);

  const qs = (extra: Record<string, string | undefined>) => {
    const merged = { view, stage: p.stage, tag: p.tag, source: p.source, q: p.q, hidden: p.hidden, sort: p.sort, ...extra };
    const s = new URLSearchParams(Object.entries(merged).filter(([, v]) => v) as [string, string][]);
    return `/leads?${s}`;
  };

  return (
    <Shell active="leads" counts={counts}>
      <div className="page-head">
        <div>
          <h1>Leads</h1>
          <p className="sub">{leads.length} shown{showHidden ? " (hidden: do not contact or under 18)" : ""}.</p>
        </div>
        <div className="inline">
          <Link className={`btn${view === "board" ? " primary" : ""}`} href={qs({ view: "board" })}>Board</Link>
          <Link className={`btn${view === "table" ? " primary" : ""}`} href={qs({ view: "table" })}>Table</Link>
          <a className="btn" href="/api/export">Export CSV</a>
        </div>
      </div>
      <Flash ok={p.ok} err={p.err} />

      <form className="panel row" action="/leads" method="get" style={{ padding: 14 }}>
        <input type="hidden" name="view" value={view} />
        <div className="field" style={{ marginBottom: 0 }}>
          <label htmlFor="q">Search</label>
          <input id="q" name="q" type="search" defaultValue={p.q} placeholder="username, name or notes" />
        </div>
        {view === "table" && (
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="stage">Stage</label>
            <select id="stage" name="stage" defaultValue={p.stage ?? ""}>
              <option value="">All stages</option>
              {STAGES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </div>
        )}
        <div className="field" style={{ marginBottom: 0 }}>
          <label htmlFor="tag">Tag</label>
          <select id="tag" name="tag" defaultValue={p.tag ?? ""}>
            <option value="">All tags</option>
            {tagRows.map((t) => <option key={t.tag} value={t.tag}>{t.tag}</option>)}
          </select>
        </div>
        <div className="field" style={{ marginBottom: 0 }}>
          <label htmlFor="source">Source contains</label>
          <input id="source" name="source" type="text" defaultValue={p.source} placeholder="e.g. omaha moms" />
        </div>
        {view === "table" && (
          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="sort">Sort</label>
            <select id="sort" name="sort" defaultValue={p.sort ?? "newest"}>
              <option value="newest">Newest found</option>
              <option value="oldest">Oldest found</option>
              <option value="updated">Recently updated</option>
              <option value="username">Username</option>
              <option value="followers">Followers</option>
            </select>
          </div>
        )}
        <div className="field" style={{ marginBottom: 0, flex: "0 0 auto" }}>
          <label className="inline"><input type="checkbox" name="hidden" value="1" defaultChecked={showHidden} /> Hidden only</label>
        </div>
        <div className="field" style={{ marginBottom: 0, flex: "0 0 auto" }}>
          <button type="submit">Filter</button> <Link href={`/leads?view=${view}`} className="small">Clear</Link>
        </div>
      </form>

      {view === "board" && !showHidden ? (
        <Board
          columns={STAGES.map((s) => ({ id: s.id, label: s.label, hint: s.hint }))}
          cards={leads.map((l) => ({
            id: l.id,
            username: l.username,
            display_name: l.display_name,
            account_type: l.account_type,
            followers: l.followers,
            tags: l.tags,
            source: sourceLabel(l.sources),
            stage: l.stage,
            image: leadImageUrl(l),
          }))}
        />
      ) : (
        <section className="panel table-wrap">
          <table>
            <thead>
              <tr><th>Username</th><th>Stage</th><th>Account</th><th>Source</th><th>Tags</th><th>Found</th></tr>
            </thead>
            <tbody>
              {leads.map((l) => (
                <tr key={l.id}>
                  <td>
                    <div className="with-avatar">
                      <Avatar username={l.username} src={leadImageUrl(l)} size={36} />
                      <div>
                        <Link href={`/leads/${l.id}`}><strong>@{l.username}</strong></Link>
                        {l.display_name && <div className="small muted">{l.display_name}</div>}
                      </div>
                    </div>
                  </td>
                  <td>
                    <span className="pill">{stageLabel(l.stage)}</span>
                    {l.close_reason && <div className="small muted">{reasonLabel(l.close_reason)}</div>}
                  </td>
                  <td className="small">
                    {l.account_type === "professional" ? `${l.followers?.toLocaleString() ?? "?"} followers` : l.account_type === "personal" ? "Personal" : "Not checked"}
                  </td>
                  <td className="small">{l.sources.join(", ")}</td>
                  <td>{l.tags.map((t) => <span key={t} className="pill" style={{ marginRight: 4 }}>{t}</span>)}</td>
                  <td className="small">
                    {new Date(l.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                    <div><a href={profileUrl(l.username)} target="_blank" rel="noopener noreferrer">Open ↗</a></div>
                  </td>
                </tr>
              ))}
              {!leads.length && <tr><td colSpan={6} className="muted">No leads match.</td></tr>}
            </tbody>
          </table>
        </section>
      )}

      <div className="grid cols-2" style={{ marginTop: 18 }}>
        <section className="panel">
          <h2>Add usernames by hand</h2>
          <form action={addManual}>
            <div className="field">
              <label htmlFor="usernames">Usernames or profile links, one per line</label>
              <textarea id="usernames" name="usernames" placeholder={"@jane.doe\nhttps://www.instagram.com/someone/"} required />
            </div>
            <div className="field">
              <label htmlFor="tags">Tags (optional, comma-separated)</label>
              <input id="tags" name="tags" type="text" placeholder="dundee, brunch" />
            </div>
            <button className="primary" type="submit">Add leads</button>
          </form>
        </section>
        <section className="panel">
          <h2>Import CSV</h2>
          <form action={importCsv}>
            <div className="field">
              <label htmlFor="file">A CSV with a &quot;username&quot; column (or usernames in the first column)</label>
              <CsvFileInput id="file" name="file" />
              <p className="small muted">4 MB max. A file from Export CSV restores stages, notes, tags and do-not-contact marks. Leads already in your list keep their current details.</p>
            </div>
            <button type="submit">Import</button>
          </form>
          <h3 style={{ marginTop: 20 }}>Profile data</h3>
          <p className="small muted">
            {pending.n} lead{pending.n === 1 ? "" : "s"} not checked yet. Business Discovery returns data for Business and Creator accounts only; personal accounts are marked as personal.
          </p>
          <form action={enrichAllPending}>
            <button type="submit" disabled={!pending.n}>Check up to 25</button>
          </form>
        </section>
      </div>
    </Shell>
  );
}
