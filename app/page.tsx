import Link from "next/link";
import Shell, { Flash } from "@/components/Shell";
import { checkTags } from "./actions";
import { db } from "@/lib/db";
import { webSearchEnabled } from "@/lib/search";
import { WEB_SEARCHES_PER_MONTH, STAGES } from "@/lib/constants";
import { connectionStatus } from "@/lib/meta";
import { keywordStats, navCounts, usageThisMonth } from "@/lib/queries";

export const dynamic = "force-dynamic";

function pct(a: number, b: number) {
  return b ? `${Math.round((a / b) * 100)}%` : "–";
}

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const { ok, err } = await searchParams;
  const sql = db();
  const [stageRows, [funnel], sourceRows, keywords, usage, conn, counts] = await Promise.all([
    sql<{ stage: string; n: number }[]>`
      SELECT stage, count(*)::int AS n FROM leads WHERE NOT do_not_contact GROUP BY stage`,
    sql<{ reached: number; replied: number; won: number; dnc: number }[]>`
      SELECT
        count(*) FILTER (WHERE stage IN ('contacted','follow_up','replied','won') OR close_reason = 'no_reply')::int AS reached,
        count(*) FILTER (WHERE stage IN ('replied','won'))::int AS replied,
        count(*) FILTER (WHERE stage = 'won')::int AS won,
        count(*) FILTER (WHERE do_not_contact)::int AS dnc
      FROM leads`,
    sql<{ source: string; found: number; replied: number }[]>`
      SELECT CASE WHEN s LIKE 'web:%' THEN 'Web search' WHEN s LIKE 'name:%' THEN 'Name search' WHEN s = 'tagged you' THEN 'Tagged your account'
                  WHEN s = 'manual' THEN 'Added by hand' WHEN s = 'csv import' THEN 'CSV import' ELSE s END AS source,
             count(DISTINCT l.id)::int AS found,
             count(DISTINCT l.id) FILTER (WHERE l.stage IN ('replied','won'))::int AS replied
      FROM leads l, unnest(l.sources) AS s
      WHERE NOT l.do_not_contact
      GROUP BY 1 ORDER BY found DESC`,
    keywordStats(),
    usageThisMonth(),
    connectionStatus(),
    navCounts(),
  ]);

  const byStage = Object.fromEntries(stageRows.map((r) => [r.stage, r.n]));
  const topTerms = keywords.filter((k) => k.found > 0).slice(0, 6);
  const searchShare = Math.min(100, (usage.web / WEB_SEARCHES_PER_MONTH) * 100);

  return (
    <Shell active="dashboard" counts={counts}>
      <div className="page-head">
        <div>
          <h1>Dashboard</h1>
          <p className="sub">What needs attention, and where your best leads come from.</p>
        </div>
        <form action={checkTags}>
          <button className="primary" type="submit" disabled={!conn.connected}>Check posts that tag you</button>
        </form>
      </div>
      <Flash ok={ok} err={err} />
      {!conn.connected && (
        <div className="flash info">
          Instagram isn&apos;t connected yet. <Link href="/settings">Connect it in Settings</Link> to pull posts that tag you and profile data for business accounts.
        </div>
      )}

      <div className="grid cols-4" style={{ marginBottom: 18 }}>
        <div className="stat"><Link href="/review"><div className="n">{byStage.new ?? 0}</div><div className="l">New leads to review →</div></Link></div>
        <div className="stat"><Link href="/leads?stage=qualified&view=table"><div className="n">{byStage.qualified ?? 0}</div><div className="l">Qualified, not yet contacted →</div></Link></div>
        <div className="stat"><Link href="/leads?stage=follow_up&view=table"><div className="n">{byStage.follow_up ?? 0}</div><div className="l">Marked for follow-up →</div></Link></div>
        <div className="stat"><div className="n">{byStage.replied ?? 0}</div><div className="l">Replied, in conversation</div></div>
      </div>

      <div className="grid cols-2">
        <section className="panel">
          <h2>Pipeline</h2>
          <table>
            <tbody>
              {STAGES.map((s) => (
                <tr key={s.id}>
                  <td><Link href={`/leads?stage=${s.id}&view=table`}>{s.label}</Link></td>
                  <td style={{ textAlign: "right" }}>{byStage[s.id] ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small muted" style={{ marginTop: 10 }}>
            Contacted {funnel.reached} · Replied {funnel.replied} ({pct(funnel.replied, funnel.reached)}) · Won {funnel.won} ({pct(funnel.won, funnel.reached)})
            {funnel.dnc ? ` · ${funnel.dnc} hidden as do not contact` : ""}
          </p>
        </section>

        <section className="panel">
          <h2>Best terms</h2>
          {topTerms.length ? (
            <table>
              <thead><tr><th>Term</th><th>Found</th><th>Qualified</th><th>Replied</th></tr></thead>
              <tbody>
                {topTerms.map((k) => (
                  <tr key={k.id}>
                    <td>{k.kind === "web" ? k.term : `#${k.term}`}</td>
                    <td>{k.found}</td><td>{k.qualified}</td><td>{k.replied}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">No results yet. <Link href="/keywords">Run a search from the keyword library</Link>.</p>
          )}
        </section>

        <section className="panel">
          <h2>Results by source</h2>
          {sourceRows.length ? (
            <table>
              <thead><tr><th>Source</th><th>Found</th><th>Replied</th></tr></thead>
              <tbody>
                {sourceRows.map((r) => (
                  <tr key={r.source}><td>{r.source}</td><td>{r.found}</td><td>{r.replied} ({pct(r.replied, r.found)})</td></tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">No leads yet.</p>
          )}
        </section>

        <section className="panel">
          <h2>API usage this month</h2>
          <p className="small" style={{ marginBottom: 6 }}>
            Web searches: <strong>{usage.web}</strong> of {WEB_SEARCHES_PER_MONTH} on the free SerpApi plan
            {!webSearchEnabled() && <span className="pill warn" style={{ marginLeft: 6 }}>off</span>}
          </p>
          <div className="bar" style={{ marginBottom: 14 }}><span style={{ width: `${searchShare}%` }} /></div>
          <p className="small" style={{ marginBottom: 6 }}>Meta Graph API calls: <strong>{usage.graph}</strong></p>
          <p className="small muted">Hashtag search (30 new hashtags a week) arrives in Phase 2, after Meta approves access.</p>
        </section>
      </div>
    </Shell>
  );
}
