import { login } from "./actions";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next, error } = await searchParams;
  return (
    <div className="login-wrap">
      <form action={login} className="panel login">
        <h1>Lead Finder</h1>
        <p className="sub" style={{ marginBottom: 16 }}>Sign in to continue.</p>
        {error && <div className="flash err">{error === "config" ? "The app isn't configured yet: set APP_PASSWORD and SESSION_SECRET." : "Wrong password."}</div>}
        <input type="hidden" name="next" value={next ?? "/"} />
        <div className="field">
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password" autoComplete="current-password" required autoFocus />
        </div>
        <button className="primary" type="submit">Sign in</button>
      </form>
    </div>
  );
}
