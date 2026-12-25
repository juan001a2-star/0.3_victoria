import { z } from "zod";
import { createRouter, managerLotteryQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { tickets, plays, lotteryUsers, groups, lotteries } from "@db/schema";
import { eq, desc, and, gte, lte, inArray, sql } from "drizzle-orm";

export const reportRouter = createRouter({
  // Dashboard summary
  dashboard: managerLotteryQuery.query(async () => {
    const db = getDb();
    const allTickets = await db.select().from(tickets);
    const activeTickets = allTickets.filter((t) => t.status !== "cancelled");
    const cancelledTickets = allTickets.filter((t) => t.status === "cancelled");
    const allUsers = await db.select().from(lotteryUsers);
    const allGroups = await db.select().from(groups);
    const allLotteries = await db.select().from(lotteries);

    const totalSales = activeTickets.reduce((sum, t) => sum + Number(t.total), 0);

    return {
      totalUsers: allUsers.length,
      activeUsers: allUsers.filter((u) => u.active).length,
      totalGroups: allGroups.length,
      totalLotteries: allLotteries.length,
      totalTickets: allTickets.length,
      totalSales: totalSales.toFixed(2),
      cancelledTickets: cancelledTickets.length,
    };
  }),

  // Sales by group
  salesByGroup: managerLotteryQuery
    .input(z.object({ groupId: z.number() }))
    .query(async ({ input }) => {
      const db = getDb();
      const members = await db.select().from(lotteryUsers).where(eq(lotteryUsers.groupId, input.groupId));
      const memberIds = members.map((m) => m.id);

      const groupTickets = await db.select().from(tickets);
      const filteredTickets = groupTickets.filter((t) => memberIds.includes(t.userId) && t.status !== "cancelled");

      const total = filteredTickets.reduce((sum, t) => sum + Number(t.total), 0);

      return {
        memberCount: members.length,
        ticketCount: filteredTickets.length,
        totalSales: total.toFixed(2),
        members: members.map((m) => ({ id: m.id, name: m.name, role: m.role, credit: m.credit })),
      };
    }),

  // Tickets by group
  ticketsByGroup: managerLotteryQuery
    .input(z.object({ groupId: z.number() }))
    .query(async ({ input }) => {
      const db = getDb();
      const members = await db.select().from(lotteryUsers).where(eq(lotteryUsers.groupId, input.groupId));
      const memberIds = members.map((m) => m.id);

      const allTickets = await db.select().from(tickets).orderBy(desc(tickets.createdAt));
      return allTickets.filter((t) => memberIds.includes(t.userId));
    }),

  // Sales by user
  salesByUser: managerLotteryQuery
    .input(z.object({ userId: z.number() }))
    .query(async ({ input }) => {
      const db = getDb();
      const userTickets = await db.select().from(tickets)
        .where(eq(tickets.userId, input.userId));
      const active = userTickets.filter((t) => t.status !== "cancelled");
      const total = active.reduce((sum, t) => sum + Number(t.total), 0);
      return {
        totalTickets: userTickets.length,
        activeTickets: active.length,
        totalSales: total.toFixed(2),
      };
    }),

  /**
   * Monitoreo de jugadas: agrega por número + tipo (directo, pale, terna, cuatrena, tripleta).
   * Filtros: userId, groupId, rango de fechas (from/to YYYY-MM-DD).
   * Admin ve todo; supervisor queda limitado a su grupo vía middleware + filtro.
   */
  playMonitoring: managerLotteryQuery
    .input(
      z.object({
        userId: z.number().optional(),
        groupId: z.number().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        playType: z.string().optional(),
        lotteryId: z.number().optional(),
      }).optional()
    )
    .query(async ({ input, ctx }) => {
      const db = getDb();
      const actor = ctx.lotteryUser!;
      const from = input?.from;
      const to = input?.to;
      const filterUserId = input?.userId;
      const filterGroupId = input?.groupId;
      const filterPlayType = input?.playType;
      const filterLotteryId = input?.lotteryId;

      // Resolver usuarios en alcance
      let allowedUserIds: number[] | null = null; // null = todos (solo admin)

      if (actor.role === "supervisor" || actor.role === "collector") {
        if (!actor.groupId) return { rows: [], totalPlays: 0, totalAmount: "0.00" };
        const members = await db
          .select({ id: lotteryUsers.id })
          .from(lotteryUsers)
          .where(eq(lotteryUsers.groupId, actor.groupId));
        allowedUserIds = members.map((m) => m.id);
      }

      if (filterGroupId) {
        const members = await db
          .select({ id: lotteryUsers.id })
          .from(lotteryUsers)
          .where(eq(lotteryUsers.groupId, filterGroupId));
        const groupIds = members.map((m) => m.id);
        if (allowedUserIds) {
          allowedUserIds = allowedUserIds.filter((id) => groupIds.includes(id));
        } else {
          allowedUserIds = groupIds;
        }
      }

      if (filterUserId) {
        if (allowedUserIds && !allowedUserIds.includes(filterUserId)) {
          return { rows: [], totalPlays: 0, totalAmount: "0.00" };
        }
        allowedUserIds = [filterUserId];
      }

      // Tickets no cancelados en rango de fechas
      const ticketConditions = [sql`${tickets.status} != 'cancelled'`];
      if (allowedUserIds) {
        if (allowedUserIds.length === 0) return { rows: [], totalPlays: 0, totalAmount: "0.00" };
        ticketConditions.push(inArray(tickets.userId, allowedUserIds));
      }
      if (from) {
        ticketConditions.push(gte(tickets.createdAt, new Date(from + "T00:00:00")));
      }
      if (to) {
        ticketConditions.push(lte(tickets.createdAt, new Date(to + "T23:59:59.999")));
      }

      const scopedTickets = await db
        .select({ id: tickets.id })
        .from(tickets)
        .where(and(...ticketConditions));

      if (scopedTickets.length === 0) {
        return { rows: [], totalPlays: 0, totalAmount: "0.00" };
      }

      const ticketIds = scopedTickets.map((t) => t.id);

      // Plays de esos tickets
      const playConditions = [inArray(plays.ticketId, ticketIds)];
      if (filterPlayType) {
        playConditions.push(eq(plays.type, filterPlayType));
      }
      if (filterLotteryId) {
        playConditions.push(eq(plays.lotteryId, filterLotteryId));
      }

      const playRows = await db
        .select({
          number: plays.number,
          type: plays.type,
          amount: plays.amount,
        })
        .from(plays)
        .where(and(...playConditions));

      // Agregar en memoria: key = number|type
      const map = new Map<string, { number: string; type: string; times: number; total: number }>();
      for (const p of playRows) {
        const num = String(p.number || "").trim();
        const typ = String(p.type || "directo").toLowerCase();
        const key = `${num}|${typ}`;
        const amount = Number(p.amount) || 0;
        const existing = map.get(key);
        if (existing) {
          existing.times += 1;
          existing.total += amount;
        } else {
          map.set(key, { number: num, type: typ, times: 1, total: amount });
        }
      }

      const rows = Array.from(map.values())
        .sort((a, b) => b.total - a.total || b.times - a.times)
        .map((r) => ({
          jugada: r.number,
          tipo: r.type,
          veces: r.times,
          total: r.total.toFixed(2),
        }));

      const totalPlays = playRows.length;
      const totalAmount = playRows.reduce((s, p) => s + (Number(p.amount) || 0), 0).toFixed(2);

      return { rows, totalPlays, totalAmount };
    }),
});
