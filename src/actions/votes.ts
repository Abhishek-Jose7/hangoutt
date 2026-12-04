'use server';

import { createVoteSchema } from '@/lib/validators/vote.schema';
import { apiResponse } from '@/lib/utils/apiResponse';
import { ValidationError, ForbiddenError } from '@/lib/errors';
import { revalidatePath } from 'next/cache';
import { ActionResponse } from '@/lib/types/api.types';
import { isHangoutApiConfigured, getCurrentApiUser, hangoutApi } from '@/lib/cloudflare/hangoutApi';

export async function createVote(rawInput: unknown): ActionResponse<any> {
  try {
    // Validate inputs
    const parsed = createVoteSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ValidationError('Validation failed', parsed.error.flatten());
    }

    const { groupId, planId } = parsed.data;

    if (isHangoutApiConfigured()) {
      const user = await getCurrentApiUser();
      const vote = await hangoutApi<any>(`/groups/${groupId}/vote`, {
        method: 'POST',
        body: {
          clerkId: user.clerkId,
          planId,
        },
      });
      
      // Check if all present members have voted to automatically finalize voting
      const { getGroupDetailsAction } = await import('@/actions/groups');
      const detailsRes = await getGroupDetailsAction(groupId);
      if (detailsRes.success) {
        const presentMembers = (detailsRes.data.members || []).filter((m: any) => (m.isPresent ?? 1) === 1);
        const votesRes = await countVotes(groupId);
        if (votesRes.success) {
          const totalVotes = votesRes.data.reduce((sum: number, t: any) => sum + t.count, 0);
          if (presentMembers.length > 0 && totalVotes >= presentMembers.length) {
            await closeVoting(groupId);
          }
        }
      }

      revalidatePath(`/groups/${groupId}`);
      return vote;
    }

    const { getCurrentUser } = await import('@/lib/auth/getCurrentUser');
    const { votingService } = await import('@/lib/services/voting.service');
    const user = await getCurrentUser();

    // Delegate to service
    const vote = await votingService.castVote(user.id, groupId, planId);

    revalidatePath(`/groups/${groupId}`);
    return apiResponse.success(vote);
  } catch (err) {
    return apiResponse.error(err);
  }
}

export async function updateVote(rawInput: unknown): ActionResponse<any> {
  // Submission upserts, so createVote handles both initial casting and updates
  return createVote(rawInput);
}

export async function countVotes(groupId: string): ActionResponse<any> {
  try {
    if (isHangoutApiConfigured()) {
      const user = await getCurrentApiUser();
      const response = await hangoutApi<any>(`/groups/${groupId}/votes?clerkId=${encodeURIComponent(user.clerkId)}`);
      if (!response.success) {
        throw new Error(response.error?.message || 'Failed to count votes from D1');
      }
      return apiResponse.success(response.data);
    }

    const { getCurrentUser } = await import('@/lib/auth/getCurrentUser');
    const { votingService } = await import('@/lib/services/voting.service');
    const user = await getCurrentUser();

    // Delegate to service
    const tallies = await votingService.tallyVotes(user.id, groupId);
    return apiResponse.success(tallies);
  } catch (err) {
    return apiResponse.error(err);
  }
}

export async function closeVoting(groupId: string): ActionResponse<{ success: boolean }> {
  try {
    if (isHangoutApiConfigured()) {
      const user = await getCurrentApiUser();
      // Worker computes authoritative winner & tie-breaker directly in D1
      const response = await hangoutApi<any>(`/groups/${groupId}/close-voting`, {
        method: 'PATCH',
        body: { clerkId: user.clerkId },
      });

      if (!response.success) {
        throw new Error(response.error?.message || 'Failed to close voting in D1');
      }

      revalidatePath(`/groups/${groupId}`);
      revalidatePath(`/planner/${groupId}`);
      revalidatePath('/history');
      return apiResponse.success({ success: true });
    }

    const { getCurrentUser } = await import('@/lib/auth/getCurrentUser');
    const { votingService } = await import('@/lib/services/voting.service');
    const user = await getCurrentUser();

    // Delegate to service
    await votingService.closeVoting(user.id, groupId);

    revalidatePath(`/groups/${groupId}`);
    revalidatePath(`/planner/${groupId}`);
    return apiResponse.success({ success: true });
  } catch (err) {
    return apiResponse.error(err);
  }
}

export async function finalizeVotingAction(groupId: string): ActionResponse<{ success: boolean }> {
  return closeVoting(groupId);
}

// Admin sets an ISO deadline; null clears it.
export async function setVotingDeadline(groupId: string, votingDeadline: string | null): ActionResponse<{ votingDeadline: string | null }> {
  try {
    if (isHangoutApiConfigured()) {
      const user = await getCurrentApiUser();
      const response = await hangoutApi<any>(`/groups/${groupId}/voting-deadline`, {
        method: 'PATCH',
        body: { clerkId: user.clerkId, votingDeadline },
      });
      if (!response.success) {
        throw new Error(response.error?.message || 'Failed to set voting deadline in D1');
      }
      revalidatePath(`/groups/${groupId}`);
      revalidatePath(`/planner/${groupId}`);
      return apiResponse.success({ votingDeadline });
    }

    const { getCurrentUser } = await import('@/lib/auth/getCurrentUser');
    const { memberRepository } = await import('@/lib/repositories/member.repository');
    const { db } = await import('@/lib/db/client');
    const { groups } = await import('@/lib/db/schema');
    const { eq } = await import('drizzle-orm');
    const user = await getCurrentUser();
    const member = await memberRepository.getMember(groupId, user.id);
    if (!member || member.role !== 'ADMIN') {
      throw new ForbiddenError('Only admin can set the voting deadline.');
    }
    await db.update(groups).set({ votingDeadline }).where(eq(groups.id, groupId));
    revalidatePath(`/groups/${groupId}`);
    revalidatePath(`/planner/${groupId}`);
    return apiResponse.success({ votingDeadline });
  } catch (err) {
    return apiResponse.error(err);
  }
}

// Auto-lock: if voting OPEN and deadline passed, close it. Safe to call on any page load.
export async function autoLockIfExpired(groupId: string): ActionResponse<{ locked: boolean }> {
  try {
    const { getGroupDetailsAction } = await import('@/actions/groups');
    const detailsRes = await getGroupDetailsAction(groupId);
    if (!detailsRes.success) {
      return apiResponse.success({ locked: false });
    }
    const group = detailsRes.data.group;
    const deadline = group?.votingDeadline;
    const isOpen = group?.votingStatus === 'OPEN' && group?.status === 'VOTING';
    if (!isOpen || !deadline) {
      return apiResponse.success({ locked: false });
    }
    if (new Date(deadline).getTime() > Date.now()) {
      return apiResponse.success({ locked: false });
    }
    const res = await closeVoting(groupId);
    return apiResponse.success({ locked: res.success });
  } catch (err) {
    return apiResponse.error(err);
  }
}

export async function getUserVoteForGroup(groupId: string): ActionResponse<string | null> {
  try {
    if (isHangoutApiConfigured()) {
      const user = await getCurrentApiUser();
      const response = await hangoutApi<any>(`/groups/${groupId}/votes-user?clerkId=${encodeURIComponent(user.clerkId)}`);
      if (!response.success) {
        throw new Error(response.error?.message || 'Failed to get user vote from D1');
      }
      return apiResponse.success(response.data);
    }

    const { getCurrentUser } = await import('@/lib/auth/getCurrentUser');
    const { voteRepository } = await import('@/lib/repositories/vote.repository');
    const user = await getCurrentUser();
    const allVotes = await voteRepository.getVotesForGroup(groupId);
    const userVote = allVotes.find(v => v.userId === user.id);
    return apiResponse.success(userVote ? userVote.planId : null);
  } catch (err) {
    return apiResponse.error(err);
  }
}
