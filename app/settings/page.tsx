import Shell, { Flash } from "@/components/Shell";
import { disconnectInstagram, testConnection } from "../actions";
import { braveEnabled, braveKeyInfo } from "@/lib/brave";
import { BRAVE_MONTHLY_CREDIT_QUERIES } from "@/lib/constants";
import { connectionStatus, META_SCOPES, metaConfigured, redirectUri } from "@/lib/meta";
import { navCounts, usageThisMonth } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ ok?: string; err?: string }> }) {
  const { ok, err } = await searchParams;
  const [conn, usage, counts] = await Promise.all([connectionStatus(), usageThisMonth(), navCounts()]);
  const configured = metaConfigured();
  const braveKey = braveKeyInfo();
  const days = conn.expiresAt ? Math.round((new Date(conn.expiresAt).getTime() - Date.now()) / 86_400_000) : null;

  return (
    <Shell active="settings" counts={counts}>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <p className="sub">Connections and usage.</p>
        </div>
      </div>
      <Flash ok={ok} err={err} />

      <div className="grid cols-2">
        <section className="panel">
          <h2>Instagram (Meta official API)</h2>
          {conn.connected ? (
            <>
              <p>
                Connected as <strong>@{conn.igUsername}</strong> through the <strong>{conn.pageName}</strong> Facebook Page.
              </p>
              <p className="small muted">
                Access token {days !== null ? `valid for about ${days} more days` : "expiry unknown"}. It refreshes automatically when it&apos;s used within 10 days of expiring.
              </p>
              <div className="inline">
                <form action={testConnection}><button type="submit">Test connection</button></form>
                <a className="btn" href="/api/auth/meta/start">Reconnect</a>
                <form action={disconnectInstagram}><button type="submit" className="danger">Disconnect</button></form>
              </div>
            </>
          ) : (
            <>
              <p>Connect through Meta&apos;s official login. You sign in on Facebook&apos;s own page; this app never sees your password and stores only an encrypted access token.</p>
              {configured ? (
                <a className="btn primary" href="/api/auth/meta/start">Connect Instagram</a>
              ) : (
                <div className="flash info">Set META_APP_ID, META_APP_SECRET and APP_URL in your environment variables first.</div>
              )}
            </>
          )}
          <h3 style={{ marginTop: 20 }}>Meta app setup</h3>
          <p className="small">Add this as a Valid OAuth Redirect URI in your Meta app&apos;s Facebook Login settings:</p>
          <p><code>{configured ? redirectUri() : "set APP_URL first"}</code></p>
          <p className="small muted">Permissions requested: {META_SCOPES.join(", ")}.</p>
        </section>

        <section className="panel">
          <h2>Web search (Brave)</h2>
          <p>
            Status: {braveEnabled() ? <span className="pill good">on</span> : <span className="pill warn">off</span>}
          </p>
          {braveKey && (
            <p className="small">
              Key in use: {braveKey.length} characters{braveKey.ending && <>, ending in <code>{braveKey.ending}</code></>}.{" "}
              {braveKey.problem ?? "If Brave rejects it, compare this with the key in your Brave dashboard."}
            </p>
          )}
          <p className="small">
            {usage.brave} Brave requests this month. The $5 monthly credit covers about {BRAVE_MONTHLY_CREDIT_QUERIES}; after that Brave bills $5 per 1,000.
            Set a spending limit in the Brave dashboard if you want a hard cap.
          </p>
          <p className="small muted">To turn web search on or off, add or remove BRAVE_API_KEY in Vercel and redeploy.</p>

          <h2 style={{ marginTop: 20 }}>Meta Graph API</h2>
          <p className="small">{usage.graph} calls this month.</p>
        </section>

        <section className="panel">
          <h2>What this app never does</h2>
          <ul className="small" style={{ paddingLeft: 18, margin: 0 }}>
            <li>Ask for or store your Instagram password.</li>
            <li>Load pages from instagram.com or scrape them.</li>
            <li>Send messages, follows, likes or comments.</li>
            <li>Guess anyone&apos;s age or gender.</li>
          </ul>
        </section>
      </div>
    </Shell>
  );
}
