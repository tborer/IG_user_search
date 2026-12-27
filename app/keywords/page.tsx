import Shell, { Flash } from "@/components/Shell";
import { addKeywords, deleteKeyword, runNameSearch, runWebSearch, toggleKeyword, updateKeyword } from "../actions";
import { buildWebQuery, nextPage, PER_PAGE, webSearchEnabled } from "@/lib/search";
import { keywordStats, navCounts } from "@/lib/queries";

export const dynamic = "force-dynamic";

function fmtDate(d: Date | null) {
  return d ? new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "never";
}

export default async function KeywordsPage({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const { ok, err } = await searchParams;
  const [keywords, counts] = await Promise.all([keywordStats(), navCounts()]);
  const web = webSearchEnabled();
  const enabledWebTerms = keywords.filter((k) => k.enabled && k.kind !== "hashtag");
  const enabledWeb = enabledWebTerms.length;
  const anyStarted = enabledWebTerms.some((k) => nextPage(k) > 0);
  const city = process.env.DEFAULT_CITY || "";

  return (
    <Shell active="keywords" counts={counts}>
      <div className="page-head">
        <div>
          <h1>Keyword library</h1>
          <p className="sub">{keywords.length} terms. Add to it any time; results per term show which ones are worth running.</p>
        </div>
        <form action={runWebSearch} className="inline">
          <input type="hidden" name="pages" value="1" />
          {anyStarted && <label className="check"><input type="checkbox" name="from_top" value="1" /> Start from the top</label>}
          <button className="primary" type="submit" disabled={!web || !enabledWeb}>
            Run all {enabledWeb} enabled web terms
          </button>
        </form>
      </div>
      <Flash ok={ok} err={err} info={web ? undefined : "Web search is off. Add SERP_API_KEY in your Vercel environment variables to turn it on."} />

      <section className="panel">
        <h2>Search by name</h2>
        <form action={runNameSearch}>
          <div className="row">
            <div className="field" style={{ flex: "2 1 220px" }}>
              <label htmlFor="name">Person or business</label>
              <input id="name" name="name" type="text" maxLength={100} required />
            </div>
            <div className="field">
              <label htmlFor="name-city">City (leave blank for anywhere)</label>
              <input id="name-city" name="city" type="text" defaultValue={city} />
            </div>
            <div className="field" style={{ flex: "0 0 auto" }}>
              <label htmlFor="name-pages">Results to read</label>
              <select id="name-pages" name="pages" defaultValue="1">
                <option value="1">10 results</option>
                <option value="2">20 results</option>
                <option value="3">30 results</option>
                <option value="5">50 results</option>
              </select>
            </div>
            <div className="field" style={{ flex: "0 0 auto" }}>
              <button className="primary" type="submit" disabled={!web}>Search</button>
            </div>
          </div>
        </form>
        <p className="small muted" style={{ margin: 0 }}>
          Every new account Google finds for the name goes to Review, including some with a different name, such as people who mention it in a post. Google doesn&apos;t list every account, so some won&apos;t turn up. Every 10 results use one search from your SerpApi plan.
        </p>
      </section>

      <section className="panel">
        <h2>Add terms</h2>
        <form action={addKeywords}>
          <div className="field">
            <label htmlFor="terms">One per line or comma-separated. Start hashtags with # (they also run as web searches); plain words are web keywords.</label>
            <textarea id="terms" name="terms" placeholder={"#omahabrunch\nomaha yoga, papillion moms"} required />
          </div>
          <div className="row">
            <div className="field">
              <label htmlFor="city">City added to web searches</label>
              <input id="city" name="city" type="text" defaultValue={city} />
            </div>
            <div className="field">
              <label htmlFor="kind">Type</label>
              <select id="kind" name="kind" defaultValue="">
                <option value="">Decide from # (recommended)</option>
                <option value="both">Hashtag and web</option>
                <option value="hashtag">Hashtag only</option>
                <option value="web">Web only</option>
              </select>
            </div>
            <div className="field" style={{ flex: "0 0 auto" }}>
              <button className="primary" type="submit">Add to library</button>
            </div>
          </div>
        </form>
      </section>

      <section className="panel">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Term</th><th>Type</th><th>Posts (you checked)</th><th>Found</th><th>Qualified</th><th>Replied</th><th>Last run</th><th></th>
              </tr>
            </thead>
            <tbody>
              {keywords.map((k) => (
                <tr key={k.id} style={k.enabled ? undefined : { opacity: 0.55 }}>
                  <td>
                    <strong>{k.kind === "web" ? k.term : `#${k.term}`}</strong>
                    {k.origin === "suggested" && <span className="pill accent" style={{ marginLeft: 6 }}>suggested</span>}
                    {k.notes && <div className="small muted">{k.notes}</div>}
                    {k.kind !== "hashtag" && <div className="small muted"><code>{buildWebQuery(k)}</code></div>}
                    <details style={{ marginTop: 6 }}>
                      <summary className="small" style={{ cursor: "pointer", color: "var(--accent)" }}>Edit</summary>
                      <form action={updateKeyword} style={{ marginTop: 8, maxWidth: 520 }}>
                        <input type="hidden" name="id" value={k.id} />
                        <div className="row">
                          <div className="field">
                            <label>Type</label>
                            <select name="kind" defaultValue={k.kind}>
                              <option value="both">Hashtag and web</option>
                              <option value="hashtag">Hashtag only</option>
                              <option value="web">Web only</option>
                            </select>
                          </div>
                          <div className="field">
                            <label>Post count from Instagram</label>
                            <input name="post_count" type="number" min={0} defaultValue={k.post_count ?? ""} />
                          </div>
                          <div className="field">
                            <label>City</label>
                            <input name="city" type="text" defaultValue={k.city ?? ""} />
                          </div>
                        </div>
                        <div className="field">
                          <label>Web query (leave blank to build from term and city)</label>
                          <input name="web_query" type="text" defaultValue={k.web_query ?? ""} />
                        </div>
                        <div className="field">
                          <label>Notes</label>
                          <input name="notes" type="text" defaultValue={k.notes} />
                        </div>
                        <button type="submit" className="small primary">Save</button>
                      </form>
                    </details>
                  </td>
                  <td><span className="pill">{k.kind === "both" ? "hashtag + web" : k.kind}</span></td>
                  <td>
                    {k.post_count !== null ? k.post_count.toLocaleString() : <span className="muted">–</span>}
                    {k.post_count_checked && <div className="small muted">{fmtDate(k.post_count_checked)}</div>}
                  </td>
                  <td>{k.found}</td>
                  <td>{k.qualified}</td>
                  <td>{k.replied}</td>
                  <td className="small">{fmtDate(k.last_run_at)}</td>
                  <td>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-start" }}>
                      {k.kind !== "hashtag" && (
                        <form action={runWebSearch} className="inline" style={{ flexWrap: "wrap" }}>
                          <input type="hidden" name="id" value={k.id} />
                          <select name="pages" defaultValue="1" aria-label="Result pages" style={{ width: "auto", padding: "3px 6px" }}>
                            <option value="1">10 results</option>
                            <option value="2">20 results</option>
                            <option value="3">30 results</option>
                            <option value="5">50 results</option>
                          </select>
                          <button type="submit" className="small" disabled={!web}>Search</button>
                          {nextPage(k) > 0 && (
                            <span className="small muted" style={{ flexBasis: "100%" }}>
                              Continues at result {nextPage(k) * PER_PAGE + 1}
                              <label className="check"><input type="checkbox" name="from_top" value="1" /> Start from the top</label>
                            </span>
                          )}
                        </form>
                      )}
                      {k.kind !== "web" && <span className="small muted">Hashtag search: Phase 2</span>}
                      <span className="inline">
                        <form action={toggleKeyword}>
                          <input type="hidden" name="id" value={k.id} />
                          <button type="submit" className="small">{k.enabled ? "Turn off" : "Turn on"}</button>
                        </form>
                        <form action={deleteKeyword}>
                          <input type="hidden" name="id" value={k.id} />
                          <button type="submit" className="small danger">Remove</button>
                        </form>
                      </span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="small muted" style={{ marginTop: 12 }}>
          Searching a term again continues where its last search stopped, so it brings in accounts you haven&apos;t seen. Accounts you&apos;ve already reviewed, including &quot;Not a fit&quot;, don&apos;t come back to Review.
          After Google&apos;s last result, or when you change a term&apos;s web query or city, it starts from the top.
        </p>
        <p className="small muted">
          Every 10 results use one search from your SerpApi plan, and &quot;Run all&quot; uses one per term. Search finds matching Instagram profiles, and posts when the result names who posted. Results vary by term.
          Instagram&apos;s API doesn&apos;t report hashtag post counts; record what you see in the Instagram app.
        </p>
      </section>
    </Shell>
  );
}
