import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, or } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { CurrentUser } from "@/lib/auth";

// every email key starts with this, and no other key does, so it only ever works on the email intake
export const EMAIL_PREFIX = "rfe_";

// how long a new key works before a fresh one has to be made
export const KEY_DAYS = 180;

// only the hash is stored, so a leaked database cannot be used to send anyone's emails in
function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// makes a new key for the person's mail script. it is only ever shown once, and making a new one ends the old one
export async function createEmailToken(userId: string): Promise<string> {
  const token = `${EMAIL_PREFIX}${randomBytes(32).toString("base64url")}`;
  const db = await getDb();
  await db.delete(schema.emailTokens).where(eq(schema.emailTokens.userId, userId));
  await db.insert(schema.emailTokens).values({ userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + KEY_DAYS * 86_400_000) });
  return token;
}

// who an email key belongs to, null when it is unknown or not an email key at all
export async function userForEmailToken(token: string): Promise<CurrentUser | null> {
  if (!token.startsWith(EMAIL_PREFIX) || token.length > 100) return null;
  const db = await getDb();
  const [row] = await db
    .select({ tokenId: schema.emailTokens.id, id: schema.users.id, email: schema.users.email, name: schema.users.name, isAdmin: schema.users.isAdmin })
    .from(schema.emailTokens)
    .innerJoin(schema.users, eq(schema.emailTokens.userId, schema.users.id))
    // a key past its end date is refused. one with no end date was made before keys had one, and keeps working
    .where(and(eq(schema.emailTokens.tokenHash, hashToken(token)), or(isNull(schema.emailTokens.expiresAt), gt(schema.emailTokens.expiresAt, new Date()))))
    .limit(1);
  if (!row) return null;
  await db.update(schema.emailTokens).set({ lastUsedAt: new Date() }).where(eq(schema.emailTokens.id, row.tokenId));
  return { id: row.id, email: row.email, name: row.name, isAdmin: row.isAdmin };
}

// whether a key works, when it stops working and when the mail script last used it, for the settings page
export async function emailTokenStatus(userId: string): Promise<{ active: boolean; createdAt: Date | null; lastUsedAt: Date | null; expiresAt: Date | null }> {
  const db = await getDb();
  const [row] = await db.select({ createdAt: schema.emailTokens.createdAt, lastUsedAt: schema.emailTokens.lastUsedAt, expiresAt: schema.emailTokens.expiresAt }).from(schema.emailTokens).where(eq(schema.emailTokens.userId, userId)).limit(1);
  const expiresAt = row?.expiresAt ?? null;
  // a key past its end date still has a row, but it no longer counts as on
  return { active: row !== undefined && (!expiresAt || expiresAt.getTime() > Date.now()), createdAt: row?.createdAt ?? null, lastUsedAt: row?.lastUsedAt ?? null, expiresAt };
}

// turns the key off, the mail script is refused straight away
export async function revokeEmailToken(userId: string): Promise<void> {
  const db = await getDb();
  await db.delete(schema.emailTokens).where(eq(schema.emailTokens.userId, userId));
}
