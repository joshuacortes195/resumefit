import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { CurrentUser } from "@/lib/auth";

// every cloud runner key starts with this, and no other key does, so it only ever works on the runner routes and the extension's read routes
export const RUNNER_PREFIX = "rfr_";

// how long a new key works before a fresh one has to be made
export const KEY_DAYS = 180;

// only the hash is stored, so a leaked database cannot be used to run applications as someone
function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// makes a new key for the cloud runner. it is only ever shown once, and making a new one ends the old one
export async function createRunnerToken(userId: string): Promise<string> {
  const token = `${RUNNER_PREFIX}${randomBytes(32).toString("base64url")}`;
  const db = await getDb();
  // one key per person. one statement replaces the old row, so two quick clicks cannot collide on the unique user id
  const expiresAt = new Date(Date.now() + KEY_DAYS * 86_400_000);
  await db
    .insert(schema.runnerTokens)
    .values({ userId, tokenHash: hashToken(token), expiresAt })
    .onConflictDoUpdate({ target: schema.runnerTokens.userId, set: { tokenHash: hashToken(token), expiresAt, lastUsedAt: null, createdAt: new Date() } });
  return token;
}

// who a runner key belongs to, null when it is unknown, expired or not a runner key at all
export async function userForRunnerToken(token: string): Promise<CurrentUser | null> {
  if (!token.startsWith(RUNNER_PREFIX) || token.length > 100) return null;
  const db = await getDb();
  const [row] = await db
    .select({ tokenId: schema.runnerTokens.id, id: schema.users.id, email: schema.users.email, name: schema.users.name, isAdmin: schema.users.isAdmin })
    .from(schema.runnerTokens)
    .innerJoin(schema.users, eq(schema.runnerTokens.userId, schema.users.id))
    .where(and(eq(schema.runnerTokens.tokenHash, hashToken(token)), gt(schema.runnerTokens.expiresAt, new Date())))
    .limit(1);
  if (!row) return null;
  await db.update(schema.runnerTokens).set({ lastUsedAt: new Date() }).where(eq(schema.runnerTokens.id, row.tokenId));
  return { id: row.id, email: row.email, name: row.name, isAdmin: row.isAdmin };
}

// whether the key works, when it was last used and when it stops, for the settings page
export async function runnerTokenStatus(userId: string): Promise<{ active: boolean; lastUsedAt: Date | null; expiresAt: Date | null }> {
  const db = await getDb();
  const [row] = await db
    .select({ lastUsedAt: schema.runnerTokens.lastUsedAt, expiresAt: schema.runnerTokens.expiresAt })
    .from(schema.runnerTokens)
    .where(eq(schema.runnerTokens.userId, userId))
    .limit(1);
  // a key past its end date still has a row, but it no longer counts as on
  return { active: row !== undefined && row.expiresAt.getTime() > Date.now(), lastUsedAt: row?.lastUsedAt ?? null, expiresAt: row?.expiresAt ?? null };
}

// turns the runner key off, the runner gets refused straight away
export async function revokeRunnerToken(userId: string): Promise<void> {
  const db = await getDb();
  await db.delete(schema.runnerTokens).where(eq(schema.runnerTokens.userId, userId));
}
