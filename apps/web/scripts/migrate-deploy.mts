import { existsSync } from "node:fs";
import path from "node:path";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

// runs before every production build on vercel, so new tables exist before the new code goes live.
// a failed migration fails the build, and the last working version keeps serving

// only production deploys touch the live database, local builds and previews skip it
if (process.env.VERCEL_ENV !== "production") {
  console.log("migrations: not a production deploy, skipping");
  process.exit(0);
}

// same address the app itself uses, the one the supabase integration fills in
const raw = process.env.DATABASE_URL || process.env.POSTGRES_URL;
if (!raw) {
  console.error("migrations: no DATABASE_URL or POSTGRES_URL set, can't migrate");
  process.exit(1);
}

// strips the extra settings the integration adds that postgres itself would refuse
function cleanUrl(value: string): string {
  try {
    const url = new URL(value);
    for (const name of [...url.searchParams.keys()]) if (!["sslmode", "ssl"].includes(name)) url.searchParams.delete(name);
    return url.toString();
  } catch {
    return value;
  }
}

// the migrations folder, whether the build runs from apps/web or the repo root
const here = path.join(process.cwd(), "db", "migrations");
const migrationsFolder = existsSync(here) ? here : path.join(process.cwd(), "apps", "web", "db", "migrations");

// one connection, no prepared statements since the supabase pooler can't do them. always encrypted unless the address turns it off
const client = postgres(cleanUrl(raw), { max: 1, prepare: false, ssl: /[?&]sslmode=disable\b/.test(raw) ? false : "require", connect_timeout: 20, onnotice: () => {} });

// applies whatever migrations the database doesn't have yet, already applied ones are skipped
try {
  await migrate(drizzle(client), { migrationsFolder });
  console.log("migrations: database is up to date");
} catch (error) {
  console.error("migrations: failed, stopping the deploy", error);
  process.exitCode = 1;
} finally {
  await client.end({ timeout: 5 });
}
