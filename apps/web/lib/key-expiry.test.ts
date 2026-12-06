import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { getDb, schema } from "@/db";
import { createDashboardToken, dashboardTokenStatus, KEY_DAYS, userForDashboardToken } from "@/lib/data/dashboard-token";
import { createEmailToken, emailTokenStatus, userForEmailToken } from "@/lib/data/email-token";

// a person to hang the keys on
async function person() {
  const db = await getDb();
  const id = randomUUID();
  await db.insert(schema.users).values({ id, email: `keys-${id}@example.com` });
  return id;
}

// the two personal keys, each with its own table and lookups, run through the same checks
const KEYS = [
  { name: "dashboard key", table: schema.dashboardTokens, create: createDashboardToken, find: userForDashboardToken, status: dashboardTokenStatus },
  { name: "email key", table: schema.emailTokens, create: createEmailToken, find: userForEmailToken, status: emailTokenStatus },
];

describe.each(KEYS)("the $name's end date", ({ table, create, find, status }) => {
  it("is 180 days out for a new key, and settings shows it", async () => {
    const id = await person();
    await create(id);
    const { active, expiresAt } = await status(id);
    expect(active).toBe(true);
    expect(Math.abs((expiresAt?.getTime() ?? 0) - (Date.now() + KEY_DAYS * 86_400_000))).toBeLessThan(60_000);
  });

  it("refuses a key once its date has passed", async () => {
    const id = await person();
    const token = await create(id);
    const db = await getDb();
    await db.update(table).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(table.userId, id));
    expect(await find(token)).toBeNull();
    expect((await status(id)).active).toBe(false);
  });

  it("keeps an older key with no end date working, so nothing breaks on deploy", async () => {
    const id = await person();
    const token = await create(id);
    const db = await getDb();
    await db.update(table).set({ expiresAt: null }).where(eq(table.userId, id));
    expect((await find(token))?.id).toBe(id);
    expect(await status(id)).toMatchObject({ active: true, expiresAt: null });
  });
});
