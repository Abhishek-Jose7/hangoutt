import { db } from '../db/client';
import { invites } from '../db/schema';
import { eq, and, sql } from 'drizzle-orm';

function normalizeInviteCode(code: string): string {
  return code
    .trim()
    .toUpperCase()
    .replace(/[IL1]/g, 'L')
    .replace(/[O0]/g, '0');
}

export type Invite = typeof invites.$inferSelect;
export type NewInvite = typeof invites.$inferInsert;

export const inviteRepository = {
  async create(data: NewInvite): Promise<Invite> {
    const result = await db.insert(invites).values(data).returning();
    if (!result[0]) {
      throw new Error('Failed to create invite');
    }
    return result[0];
  },

  async findByCode(inviteCode: string): Promise<Invite | undefined> {
    const trimmed = inviteCode.trim().toUpperCase();
    // 1. O(1) indexed lookup on uppercase normalized invite code
    const direct = await db
      .select()
      .from(invites)
      .where(and(eq(invites.inviteCode, trimmed), eq(invites.revoked, 0)))
      .limit(1);
    if (direct[0]) return direct[0];

    // 2. Fallback confusable-character tolerance for user-typed codes
    const normalizedTarget = normalizeInviteCode(inviteCode);
    const activeInvites = await db
      .select()
      .from(invites)
      .where(eq(invites.revoked, 0));

    return activeInvites.find(
      (inv: Invite) => normalizeInviteCode(inv.inviteCode) === normalizedTarget
    );
  },

  async findByGroupId(groupId: string): Promise<Invite | undefined> {
    const result = await db
      .select()
      .from(invites)
      .where(and(eq(invites.groupId, groupId), eq(invites.revoked, 0)))
      .orderBy(invites.createdAt)
      .limit(1);
    return result[0];
  },

  async revokeCode(inviteCode: string): Promise<void> {
    await db
      .update(invites)
      .set({ revoked: 1 })
      .where(eq(invites.inviteCode, inviteCode));
  },

  async revokeByGroupId(groupId: string): Promise<void> {
    await db
      .update(invites)
      .set({ revoked: 1 })
      .where(eq(invites.groupId, groupId));
  },
};

export type InviteRepository = typeof inviteRepository;
