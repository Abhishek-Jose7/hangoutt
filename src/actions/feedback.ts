'use server';

import { revalidatePath } from 'next/cache';
import { apiResponse } from '@/lib/utils/apiResponse';
import { ActionResponse } from '@/lib/types/api.types';
import { isHangoutApiConfigured, getCurrentApiUser, hangoutApi } from '@/lib/cloudflare/hangoutApi';
import { getCurrentUser } from '@/lib/auth/getCurrentUser';
import { ForbiddenError, NotFoundError } from '@/lib/errors';
import { db } from '@/lib/db/client';
import { history, groupMembers, itineraryFeedback, venueFeedback, rankingMetrics, placeScores } from '@/lib/db/schema';
import { and, eq, sql } from 'drizzle-orm';

export interface VenueRating {
  placeId: string;
  venueName: string;
  rating: number;
  wouldVisitAgain: boolean;
}

export interface OutingFeedbackInput {
  overallRating: number;
  travelRating: number;
  favoriteSlotId?: string;
  venueRatings: VenueRating[];
}

export async function submitOutingFeedback(
  historyId: string,
  groupId: string,
  planId: string | undefined,
  data: OutingFeedbackInput
): ActionResponse<void> {
  try {
    if (!historyId || !groupId) throw new Error('historyId and groupId are required');
    if (data.overallRating < 1 || data.overallRating > 5) throw new Error('overallRating must be 1–5');

    if (isHangoutApiConfigured()) {
      const user = await getCurrentApiUser();
      const response = await hangoutApi<any>('/internal/feedback/outing', {
        method: 'POST',
        body: {
          clerkId: user.clerkId,
          historyId,
          planId: planId ?? null,
          overallRating: data.overallRating,
          travelRating: data.travelRating,
          favoriteSlotId: data.favoriteSlotId ?? null,
          venueRatings: data.venueRatings.map((vr) => ({
            placeId: vr.placeId,
            rating: vr.rating,
            wouldVisitAgain: vr.wouldVisitAgain,
          })),
        },
      });
      if (!response.success) {
        throw new Error(response.error?.message || 'Failed to submit feedback');
      }
      revalidatePath(`/groups/${groupId}`);
      revalidatePath('/history');
      return apiResponse.success(undefined);
    }

    const user = await getCurrentUser();
    const userId = user.id;

    // Verify user participated in this outing before recording ratings or boosting venue scores
    const historyRow = await db
      .select({ id: history.id, groupId: history.groupId, source: history.source })
      .from(history)
      .where(eq(history.id, historyId))
      .limit(1);
    if (!historyRow[0]) {
      throw new NotFoundError('Outing history entry not found.');
    }

    const [membershipRows, existingVenueRows] = await Promise.all([
      historyRow[0].source === 'QUICK'
        ? Promise.resolve([{ id: 'quick' }])
        : db
            .select({ id: groupMembers.id })
            .from(groupMembers)
            .where(and(eq(groupMembers.groupId, historyRow[0].groupId), eq(groupMembers.userId, userId)))
            .limit(1),
      db
        .select({ placeId: venueFeedback.placeId })
        .from(venueFeedback)
        .where(and(eq(venueFeedback.historyId, historyId), eq(venueFeedback.userId, userId))),
    ]);

    if (historyRow[0].source === 'QUICK') {
      if (historyRow[0].groupId !== `quickuser_${userId}`) {
        throw new ForbiddenError('You can only rate quick outings you created.');
      }
    } else if (!membershipRows[0]) {
      throw new ForbiddenError('Only participants of this group outing can submit feedback.');
    }

    const alreadyRatedSet = new Set(existingVenueRows.map((r: { placeId: string | null }) => r.placeId));

    const now = new Date().toISOString();
    const randomUUID = () =>
      typeof crypto !== 'undefined' ? crypto.randomUUID() : require('crypto').randomUUID();

    // Upsert itinerary-level feedback (one row per user per outing)
    await db.insert(itineraryFeedback).values({
      id: randomUUID(),
      historyId,
      userId,
      planId: planId ?? null,
      overallRating: Math.min(5, Math.max(1, Math.round(data.overallRating))),
      travelRating: Math.min(5, Math.max(1, Math.round(data.travelRating))),
      favoriteSlotId: data.favoriteSlotId ?? null,
      createdAt: now,
    }).onConflictDoUpdate({
      target: [itineraryFeedback.userId, itineraryFeedback.historyId],
      set: {
        overallRating: Math.min(5, Math.max(1, Math.round(data.overallRating))),
        travelRating: Math.min(5, Math.max(1, Math.round(data.travelRating))),
        favoriteSlotId: data.favoriteSlotId ?? null,
      },
    });

    // Deduplicate & insert per-venue feedback and update learning signals in parallel
    const seenInBatch = new Set<string>();
    const validVenueRatings = data.venueRatings.filter((vr) => {
      if (!vr.placeId || vr.rating < 1 || vr.rating > 5 || seenInBatch.has(vr.placeId)) return false;
      seenInBatch.add(vr.placeId);
      return true;
    });

    if (validVenueRatings.length > 0) {
      await db
        .insert(venueFeedback)
        .values(
          validVenueRatings.map((vr) => ({
            id: randomUUID(),
            historyId,
            userId,
            placeId: vr.placeId,
            rating: vr.rating,
            wouldVisitAgain: vr.wouldVisitAgain ? 1 : 0,
            createdAt: now,
          }))
        )
        .onConflictDoNothing();

      const boostedIds = validVenueRatings
        .filter((vr) => !alreadyRatedSet.has(vr.placeId) && vr.rating >= 4 && !vr.placeId.startsWith('fb_') && !vr.placeId.startsWith('fallback_'))
        .map((vr) => vr.placeId);

      if (boostedIds.length > 0) {
        await Promise.all([
          ...boostedIds.map((pid) =>
            db
              .update(placeScores)
              .set({ popularity: sql`MIN(1.0, popularity + 0.02)` })
              .where(eq(placeScores.placeId, pid))
              .catch(() => {})
          ),
          ...boostedIds.map((pid) =>
            db
              .update(rankingMetrics)
              .set({ timesViewed: sql`times_viewed + 1` })
              .where(eq(rankingMetrics.placeId, pid))
              .catch(() => {})
          ),
        ]);
      }
    }

    revalidatePath(`/groups/${groupId}`);
    revalidatePath('/history');
    return apiResponse.success(undefined);
  } catch (err) {
    return apiResponse.error(err);
  }
}
