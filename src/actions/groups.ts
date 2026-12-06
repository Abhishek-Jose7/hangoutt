'use server';

import { apiResponse } from '@/lib/utils/apiResponse';
import { createGroupSchema, updateGroupSchema } from '@/lib/validators/group.schema';
import { ValidationError } from '@/lib/errors';
import { revalidatePath } from 'next/cache';
import { ActionResponse } from '@/lib/types/api.types';
import { getCurrentApiUser, hangoutApi, isHangoutApiConfigured } from '@/lib/cloudflare/hangoutApi';

export async function createGroup(rawInput: unknown): ActionResponse<any> {
  try {
    const parsed = createGroupSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ValidationError('Invalid group inputs', parsed.error.flatten());
    }

    if (isHangoutApiConfigured()) {
      const user = await getCurrentApiUser();
      const response = await hangoutApi<any>('/groups', {
        method: 'POST',
        body: {
          user,
          group: parsed.data,
        },
      });

      return response;
    }

    const { getCurrentUser } = await import('@/lib/auth/getCurrentUser');
    const user = await getCurrentUser();
    const { groupService } = await import('@/lib/services/group.service');
    const newGroup = await groupService.createGroup(user.id, parsed.data as any);

    revalidatePath('/groups');
    return apiResponse.success(newGroup);
  } catch (err) {
    return apiResponse.error(err);
  }
}

export async function updateGroup(rawInput: unknown): ActionResponse<any> {
  try {
    const parsed = updateGroupSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ValidationError('Validation failed', parsed.error.flatten());
    }

    const { groupId, ...fields } = parsed.data;
    if (isHangoutApiConfigured()) {
      const user = await getCurrentApiUser();
      const response = await hangoutApi<any>(`/groups/${groupId}`, {
        method: 'PATCH',
        body: { clerkId: user.clerkId, ...fields },
      });
      if (!response.success) return response;
      revalidatePath(`/groups/${groupId}`);
      revalidatePath('/groups');
      return response;
    }

    const { getCurrentUser } = await import('@/lib/auth/getCurrentUser');
    const user = await getCurrentUser();
    const { groupService } = await import('@/lib/services/group.service');
    const updated = await groupService.updateGroup(user.id, groupId, fields);

    revalidatePath(`/groups/${groupId}`);
    revalidatePath('/groups');
    return apiResponse.success(updated);
  } catch (err) {
    return apiResponse.error(err);
  }
}

export async function deleteGroup(groupId: string): ActionResponse<{ success: boolean }> {
  try {
    if (isHangoutApiConfigured()) {
      const user = await getCurrentApiUser();
      const response = await hangoutApi<any>(`/groups/${groupId}?clerkId=${encodeURIComponent(user.clerkId)}`, {
        method: 'DELETE',
      });
      if (!response.success) return response;
      revalidatePath('/groups');
      return apiResponse.success({ success: true });
    }

    const { getCurrentUser } = await import('@/lib/auth/getCurrentUser');
    const user = await getCurrentUser();
    const { groupService } = await import('@/lib/services/group.service');
    await groupService.deleteGroup(user.id, groupId);

    revalidatePath('/groups');
    return apiResponse.success({ success: true });
  } catch (err) {
    return apiResponse.error(err);
  }
}

export async function archiveGroup(groupId: string): ActionResponse<{ success: boolean }> {
  try {
    if (isHangoutApiConfigured()) {
      const user = await getCurrentApiUser();
      const response = await hangoutApi<any>(`/groups/${groupId}/archive`, {
        method: 'PATCH',
        body: { clerkId: user.clerkId },
      });
      if (!response.success) return response;
      revalidatePath(`/groups/${groupId}`);
      revalidatePath('/groups');
      return apiResponse.success({ success: true });
    }

    const { getCurrentUser } = await import('@/lib/auth/getCurrentUser');
    const user = await getCurrentUser();
    const { groupService } = await import('@/lib/services/group.service');
    await groupService.archiveGroup(user.id, groupId);

    revalidatePath(`/groups/${groupId}`);
    revalidatePath('/groups');
    return apiResponse.success({ success: true });
  } catch (err) {
    return apiResponse.error(err);
  }
}

export async function getUserGroupsAction(limit = 50, offset = 0): ActionResponse<any[]> {
  try {
    const safeLimit = Math.max(1, Math.min(100, limit));
    const safeOffset = Math.max(0, offset);

    if (isHangoutApiConfigured()) {
      const user = await getCurrentApiUser();
      const qs = new URLSearchParams({
        clerkId: user.clerkId,
        limit: String(safeLimit),
        offset: String(safeOffset),
      });
      return hangoutApi<any>(`/groups?${qs.toString()}`);
    }

    const { getCurrentUser } = await import('@/lib/auth/getCurrentUser');
    const user = await getCurrentUser();
    const { groupRepository } = await import('@/lib/repositories/group.repository');
    const groupsWithDetails = await groupRepository.getUserGroupsWithMemberCount(user.id);

    return apiResponse.success(groupsWithDetails.slice(safeOffset, safeOffset + safeLimit));
  } catch (err) {
    return apiResponse.error(err);
  }
}

export async function getUserHistoryAction(limit = 50, offset = 0): ActionResponse<any[]> {
  try {
    const safeLimit = Math.max(1, Math.min(100, limit));
    const safeOffset = Math.max(0, offset);

    if (isHangoutApiConfigured()) {
      const user = await getCurrentApiUser();
      const qs = new URLSearchParams({
        clerkId: user.clerkId,
        limit: String(safeLimit),
        offset: String(safeOffset),
      });
      const response = await hangoutApi<any>(`/users/history?${qs.toString()}`);
      if (!response.success) {
        console.warn('[getUserHistoryAction] D1 history endpoint unavailable:', response.error?.message);
        return apiResponse.success([]);
      }
      return apiResponse.success(response.data ?? []);
    }

    const { getCurrentUser } = await import('@/lib/auth/getCurrentUser');
    const user = await getCurrentUser();
    const { historyRepository } = await import('@/lib/repositories/history.repository');
    const historyList = await historyRepository.getHistoryForUser(user.id);
    return apiResponse.success(historyList.slice(safeOffset, safeOffset + safeLimit));
  } catch (err) {
    return apiResponse.error(err);
  }
}

export async function getGroupDetailsAction(groupId: string): ActionResponse<any> {
  try {
    if (isHangoutApiConfigured()) {
      const user = await getCurrentApiUser();
      return hangoutApi<any>(`/groups/${groupId}?clerkId=${encodeURIComponent(user.clerkId)}`);
    }

    const { getCurrentUser } = await import('@/lib/auth/getCurrentUser');
    const user = await getCurrentUser();
    const [
      { groupService },
      { groupRepository },
      { memberRepository },
      { budgetRepository },
      { locationRepository },
    ] = await Promise.all([
      import('@/lib/services/group.service'),
      import('@/lib/repositories/group.repository'),
      import('@/lib/repositories/member.repository'),
      import('@/lib/repositories/budget.repository'),
      import('@/lib/repositories/location.repository'),
    ]);

    const [group, members, budgets, locations] = await Promise.all([
      groupService.getGroupDetails(user.id, groupId),
      memberRepository.getMembersWithUserDetails(groupId),
      budgetRepository.getGroupBudgets(groupId),
      locationRepository.getGroupLocations(groupId),
    ]);

    const presentMembers = members.filter((m) => m.isPresent === 1);
    const presentUserIdSet = new Set(presentMembers.map((m) => m.userId));
    const memberById = new Map(members.map((m) => [m.userId, m]));

    const presentBudgetsList = budgets.filter((b) => presentUserIdSet.has(b.userId));

    const cleanMembers = members.map((m) => {
      const budgetRec = presentBudgetsList.find((b) => b.userId === m.userId);
      return {
        ...m,
        budget: budgetRec ? budgetRec.maxBudget : null
      };
    });

    const presentBudgets = presentBudgetsList.map(b => b.maxBudget);
    const budgetSummary = {
      min: presentBudgets.length > 0 ? Math.min(...presentBudgets) : 0,
      avg: presentBudgets.length > 0 ? Math.round(presentBudgets.reduce((sum, b) => sum + b, 0) / presentBudgets.length) : 0,
      max: presentBudgets.length > 0 ? Math.max(...presentBudgets) : 0,
      total: presentBudgets.length > 0 ? presentBudgets.reduce((sum, b) => sum + b, 0) : 0,
      submittedCount: presentBudgetsList.length,
      totalMembers: presentMembers.length,
    };

    const userBudgetRecord = budgets.find((b) => b.userId === user.id);
    const currentUserBudget = userBudgetRecord?.maxBudget || null;
    const currentUserTravelIncluded = userBudgetRecord ? userBudgetRecord.travelIncluded === 1 : true;
    const presentLocations = locations.filter((l) => presentUserIdSet.has(l.userId));
    const currentUserLocation = locations.find((l) => l.userId === user.id) || null;
    const callerMember = memberById.get(user.id);
    const callerRole = callerMember ? callerMember.role : 'MEMBER';

    // Compute readiness from the already-fetched rows (no duplicate DB round-trips)
    let isReady: boolean;
    if (!['COLLECTING_DETAILS', 'READY_TO_GENERATE'].includes(group.status)) {
      isReady = ['READY_TO_GENERATE', 'GENERATING', 'VOTING', 'COMPLETED', 'ARCHIVED'].includes(group.status);
    } else if (presentMembers.length === 0) {
      isReady = false;
    } else {
      const locationUserSet = new Set(presentLocations.map((l) => l.userId));
      const budgetUserSet = new Set(presentBudgetsList.map((b) => b.userId));
      const submittedCount = presentMembers.filter((m) => budgetUserSet.has(m.userId) && locationUserSet.has(m.userId)).length;
      isReady = submittedCount >= presentMembers.length;
      if (isReady && group.status === 'COLLECTING_DETAILS') {
        await groupRepository.update(groupId, { status: 'READY_TO_GENERATE' });
      } else if (!isReady && group.status === 'READY_TO_GENERATE') {
        await groupRepository.update(groupId, { status: 'COLLECTING_DETAILS' });
      }
    }

    const isAdmin = callerRole === 'ADMIN';
    const cleanLocations = presentLocations.map((l) => {
      const member = memberById.get(l.userId);
      return {
        name: member ? member.name : 'Participant',
        locationName: l.locationName || `${l.lat.toFixed(2)}, ${l.lng.toFixed(2)}`,
        lat: isAdmin || l.userId === user.id ? l.lat : 0,
        lng: isAdmin || l.userId === user.id ? l.lng : 0,
        userId: l.userId,
      };
    });

    return apiResponse.success({
      group: {
        ...group,
        isReady,
      },
      members: cleanMembers,
      budgetSummary,
      submittedBudgetUserIds: presentBudgetsList.map((b) => b.userId),
      locations: cleanLocations,
      currentUser: {
        id: user.id,
        role: callerRole,
        budget: currentUserBudget,
        travelIncluded: currentUserTravelIncluded,
        location: currentUserLocation,
      },
    });
  } catch (err) {
    return apiResponse.error(err);
  }
}

export async function startDetailsCollectionAction(groupId: string): ActionResponse<any> {
  try {
    if (isHangoutApiConfigured()) {
      const user = await getCurrentApiUser();
      const updated = await hangoutApi<any>(`/groups/${groupId}/start-details`, {
        method: 'PATCH',
        body: { clerkId: user.clerkId },
      });

      revalidatePath(`/groups/${groupId}`);
      return updated;
    }

    const { getCurrentUser } = await import('@/lib/auth/getCurrentUser');
    const user = await getCurrentUser();
    const { groupService } = await import('@/lib/services/group.service');
    const updated = await groupService.startDetailsCollection(user.id, groupId);
    revalidatePath(`/groups/${groupId}`);
    return apiResponse.success(updated);
  } catch (err) {
    return apiResponse.error(err);
  }
}
