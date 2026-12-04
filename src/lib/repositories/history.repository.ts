import { db } from '../db/client';
import { history, groupMembers } from '../db/schema';
import { eq, and, or, sql } from 'drizzle-orm';

export type HistoryEntry = typeof history.$inferSelect;
export type NewHistoryEntry = typeof history.$inferInsert;

export const historyRepository = {
  async saveHistory(data: NewHistoryEntry): Promise<HistoryEntry> {
    const result = await db.insert(history).values(data).returning();
    if (!result[0]) {
      throw new Error('Failed to save outing to history');
    }
    return result[0];
  },

  async getHistoryForUser(userId: string): Promise<HistoryEntry[]> {
    const result = await db
      .selectDistinct({
        entry: history,
      })
      .from(history)
      .leftJoin(groupMembers, eq(history.groupId, groupMembers.groupId))
      .where(
        or(
          eq(groupMembers.userId, userId),
          and(eq(history.source, 'QUICK'), eq(history.groupId, `quickuser_${userId}`))
        )
      )
      .orderBy(sql`${history.createdAt} DESC`);

    return result.map((r: any) => r.entry);
  },
};
export type HistoryRepository = typeof historyRepository;
