import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, or } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { CurrentUser } from "@/lib/auth";

// every dashboard key starts with this, and the extension's never does, so neither can be used in place of the other
export const DASHBOARD_PREFIX = "rfd_";

// how long a new key works before a fresh one has to be made
export const KEY_DAYS = 180;

// only the hash is stored, so a leaked database cannot be used to read anyone's job hunt
function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// makes a new personal key for a dashboard. it is only ever shown once, and making a new one ends the old one
export async function createDashboardToken(userId: string): Promise<string> {
  const token = `${DASHBOARD_PREFIX}${randomBytes(32).toString("base64url")}`;
  const db = await getDb();
  await db.delete(schema.dashboardTokens).where(eq(schema.dashboardTokens.userId, userId));
  await db.insert(schema.dashboardTokens).values({ userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + KEY_DAYS * 86_400_000) });
  return token;
}

// who a dashboard key belongs to, null when it is unknown or not a dashboard key at all
export async function userForDashboardToken(token: string): Promise<CurrentUser | null> {
  if (!token.startsWith(DASHBOARD_PREFIX) || token.length > 100) return null;
  const db = await getDb();
  const [row] = await db
    .select({ tokenId: schema.dashboardTokens.id, id: schema.users.id, email: schema.users.email, name: schema.users.name, isAdmin: schema.users.isAdmin })
    .from(schema.dashboardTokens)
    .innerJoin(schema.users, eq(schema.dashboardTokens.userId, schema.users.id))
    // a key past its end date is refused. one with no end date was made before keys had one, and keeps working
    .where(and(eq(schema.dashboardTokens.tokenHash, hashToken(token)), or(isNull(schema.dashboardTokens.expiresAt), gt(schema.dashboardTokens.expiresAt, new Date()))))
    .limit(1);
  if (!row) return null;
  await db.update(schema.dashboardTokens).set({ lastUsedAt: new Date() }).where(eq(schema.dashboardTokens.id, row.tokenId));
  return { id: row.id, email: row.email, name: row.name, isAdmin: row.isAdmin };
}

// whether a key works, when it stops working and when a dashboard last used it, for the settings page
export async function dashboardTokenStatus(userId: string): Promise<{ active: boolean; createdAt: Date | null; lastUsedAt: Date | null; expiresAt: Date | null }> {
  const db = await getDb();
  const [row] = await db.select({ createdAt: schema.dashboardTokens.createdAt, lastUsedAt: schema.dashboardTokens.lastUsedAt, expiresAt: schema.dashboardTokens.expiresAt }).from(schema.dashboardTokens).where(eq(schema.dashboardTokens.userId, userId)).limit(1);
  const expiresAt = row?.expiresAt ?? null;
  // a key past its end date still has a row, but it no longer counts as on
  return { active: row !== undefined && (!expiresAt || expiresAt.getTime() > Date.now()), createdAt: row?.createdAt ?? null, lastUsedAt: row?.lastUsedAt ?? null, expiresAt };
}

// turns the key off, the dashboard stops getting answers straight away
export async function revokeDashboardToken(userId: string): Promise<void> {
  const db = await getDb();
  await db.delete(schema.dashboardTokens).where(eq(schema.dashboardTokens.userId, userId));
}
