import { z } from "zod";
import { createRouter, lotteryAuthedQuery, managerLotteryQuery, adminLotteryQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { config } from "@db/schema";
import { eq } from "drizzle-orm";

const modeFlagsSchema = z.object({
  terna: z.boolean().default(true),
  cuatrena: z.boolean().default(true),
  tripleta: z.boolean().default(true),
});
const permissionsSchema = z.object({
  global: modeFlagsSchema.default({ terna: true, cuatrena: true, tripleta: true }),
  groups: z.record(z.string(), modeFlagsSchema).default({}),
  users: z.record(z.string(), modeFlagsSchema).default({}),
});
const defaultPermissions = { global: { terna: true, cuatrena: true, tripleta: true }, groups: {}, users: {} };

export const configRouter = createRouter({
  get: lotteryAuthedQuery.input(z.object({ key: z.string().min(1).max(100) })).query(async ({ input }) => {
    const row = (await getDb().select().from(config).where(eq(config.key, input.key)))[0];
    return row?.value ?? null;
  }),
  playModePermissions: lotteryAuthedQuery.query(async () => {
    const row = (await getDb().select().from(config).where(eq(config.key, "play_mode_permissions")))[0];
    if (!row?.value) return defaultPermissions;
    try {
      return permissionsSchema.parse(JSON.parse(row.value));
    } catch {
      return defaultPermissions;
    }
  }),
  savePlayModePermissions: adminLotteryQuery
    .input(permissionsSchema)
    .mutation(async ({ input }) => {
      const db = getDb();
      const value = JSON.stringify(input);
      const existing = (await db.select().from(config).where(eq(config.key, "play_mode_permissions")))[0];
      if (existing) await db.update(config).set({ value }).where(eq(config.id, existing.id));
      else await db.insert(config).values({ key: "play_mode_permissions", value });
      return { ok: true };
    }),
  set: managerLotteryQuery.input(z.object({ key: z.string().min(1).max(100), value: z.string() })).mutation(async ({ input }) => {
    const db = getDb();
    const existing = (await db.select().from(config).where(eq(config.key, input.key)))[0];
    if (existing) await db.update(config).set({ value: input.value }).where(eq(config.id, existing.id));
    else await db.insert(config).values({ key: input.key, value: input.value });
    return { ok: true };
  }),
});
