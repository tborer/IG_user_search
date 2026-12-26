// Creates or updates the database tables. Run with: npm run db:migrate
// Vercel builds run it with --deploy, which skips everything but production so
// preview branches never change the live database.
// Reads DATABASE_URL from the environment (or .env.local / .env if present).
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import postgres from "postgres";

if (process.argv.includes("--deploy") && process.env.VERCEL_ENV !== "production") {
  console.log("Not a production deployment: skipping database setup.");
  process.exit(0);
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

for (const file of [".env.local", ".env"]) {
  const path = join(root, file);
  if (!existsSync(path)) continue;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}

const sql = postgres(url, { max: 1, connect_timeout: 30, prepare: false, onnotice: () => {} });
try {
  await sql.begin(async (tx) => {
    // Fail with a clear error instead of hanging behind another session's lock.
    await tx`SET LOCAL lock_timeout = '20s'`;
    await tx`SET LOCAL statement_timeout = '60s'`;
    await tx.unsafe(readFileSync(join(root, "db", "schema.sql"), "utf8"));
  });
  const [{ count }] = await sql`SELECT count(*)::int AS count FROM keywords`;
  console.log(`Database ready. Keyword library has ${count} terms.`);
} catch (err) {
  console.error("Migration failed:", err.message);
  process.exitCode = 1;
} finally {
  await sql.end();
}
