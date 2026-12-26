import postgres from "postgres";

declare global {
  // eslint-disable-next-line no-var
  var __sql: ReturnType<typeof postgres> | undefined;
}

function create() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. See .env.example.");
  // Small pool: serverless functions each hold their own connections.
  // No named prepared statements: Neon's pooler drops the connection when the
  // driver reuses a name after a failed query.
  return postgres(url, { max: 3, idle_timeout: 20, connect_timeout: 15, prepare: false, onnotice: () => {} });
}

/** Shared Postgres client, reused across hot reloads and warm invocations. */
export function db() {
  if (!globalThis.__sql) globalThis.__sql = create();
  return globalThis.__sql;
}

export function currentMonth() {
  return new Date().toISOString().slice(0, 7);
}

export async function recordUsage(kind: "brave_queries" | "graph_calls", n = 1) {
  const sql = db();
  const month = currentMonth();
  if (kind === "brave_queries") {
    await sql`INSERT INTO usage (month, brave_queries) VALUES (${month}, ${n})
              ON CONFLICT (month) DO UPDATE SET brave_queries = usage.brave_queries + ${n}`;
  } else {
    await sql`INSERT INTO usage (month, graph_calls) VALUES (${month}, ${n})
              ON CONFLICT (month) DO UPDATE SET graph_calls = usage.graph_calls + ${n}`;
  }
}
