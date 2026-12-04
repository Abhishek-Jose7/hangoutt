import { db, safeTransaction } from '../db/client';
import { users, groups, groupMembers } from '../db/schema';
import { eq, and, ne, asc } from 'drizzle-orm';

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

export const userRepository = {
  async findById(id: string): Promise<User | undefined> {
    const result = await db.select().from(users).where(eq(users.id, id)).limit(1);
    return result[0];
  },

  async findByClerkId(clerkId: string): Promise<User | undefined> {
    const result = await db.select().from(users).where(eq(users.clerkId, clerkId)).limit(1);
    return result[0];
  },

  async create(data: NewUser): Promise<User> {
    const result = await db.insert(users).values(data).returning();
    if (!result[0]) {
      throw new Error('Failed to create user');
    }
    return result[0];
  },

  async update(id: string, data: Partial<Omit<NewUser, 'id' | 'clerkId' | 'createdAt'>>): Promise<User> {
    const result = await db.update(users)
      .set({ ...data, updatedAt: new Date().toISOString() })
      .where(eq(users.id, id))
      .returning();
    if (!result[0]) {
      throw new Error('Failed to update user');
    }
    return result[0];
  },

  async deleteByClerkId(clerkId: string): Promise<void> {
    await safeTransaction(async (tx: any) => {
      const existing = await tx.select().from(users).where(eq(users.clerkId, clerkId)).limit(1);
      const targetUser = existing[0];
      if (!targetUser) return;

      // Reassign or delete owned groups before deleting the user so FK constraints succeed cleanly.
      const ownedGroups = await tx
        .select({ id: groups.id })
        .from(groups)
        .where(eq(groups.creatorId, targetUser.id));

      for (const grp of ownedGroups) {
        const successors = await tx
          .select({ userId: groupMembers.userId })
          .from(groupMembers)
          .where(and(eq(groupMembers.groupId, grp.id), ne(groupMembers.userId, targetUser.id)))
          .orderBy(asc(groupMembers.createdAt))
          .limit(1);

        if (successors[0]) {
          await tx
            .update(groups)
            .set({ creatorId: successors[0].userId, updatedAt: new Date().toISOString() })
            .where(eq(groups.id, grp.id));
          await tx
            .update(groupMembers)
            .set({ role: 'ADMIN' })
            .where(and(eq(groupMembers.groupId, grp.id), eq(groupMembers.userId, successors[0].userId)));
        } else {
          await tx.delete(groups).where(eq(groups.id, grp.id));
        }
      }

      await tx.delete(users).where(eq(users.id, targetUser.id));
    });
  },
};
export type UserRepository = typeof userRepository;
