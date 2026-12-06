import { NextRequest, NextResponse } from 'next/server';
import { apiResponse } from '@/lib/utils/apiResponse';
import { getCurrentUser } from '@/lib/auth/getCurrentUser';
import { getCurrentApiUser, isHangoutApiConfigured } from '@/lib/cloudflare/hangoutApi';
import { plannerService } from '@/lib/services/planner.service';

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const reqStart = performance.now();
  const withTiming = (res: NextResponse) => {
    const dur = Math.round(performance.now() - reqStart);
    res.headers.set('Server-Timing', `generate;dur=${dur}`);
    if (dur > 4000) {
      console.warn(`[API /itinerary/generate] slow request completed in ${dur}ms`);
    }
    return res;
  };

  try {
    // 1. Parse request payload
    const body = await req.json();
    const { groupId } = body;

    if (!groupId) {
      return withTiming(NextResponse.json(
        {
          success: false,
          error: { code: 'VALIDATION_ERROR', message: 'groupId is required in request body.' },
        },
        { status: 400 }
      ));
    }

    // Extract client IP for rate-limit accounting. Prefer forwarded headers
    // (behind Cloudflare / Vercel edge), fall back to the direct remote.
    const ip = req.headers.get('cf-connecting-ip')
      || req.headers.get('x-real-ip')
      || (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim()
      || undefined;

    // 2. Authenticate user and invoke planner service
    if (isHangoutApiConfigured()) {
      const apiUser = await getCurrentApiUser();
      const result = await plannerService.generatePlan(apiUser.id || apiUser.clerkId, groupId, [], {
        clerkId: apiUser.clerkId,
        ip,
        email: apiUser.email,
      });
      return withTiming(apiResponse.toNextSuccess(result.plans));
    }

    const user = await getCurrentUser();
    const { memberRepository } = await import('@/lib/repositories/member.repository');
    const membership = await memberRepository.getMember(groupId, user.id);
    if (!membership) {
      return withTiming(NextResponse.json(
        { success: false, error: { code: 'FORBIDDEN', message: 'You must be a group member to generate itineraries.' } },
        { status: 403 }
      ));
    }
    const result = await plannerService.generatePlan(user.id, groupId, [], {
      clerkId: user.clerkId,
      ip,
      email: (user as any).email,
    });
    return withTiming(apiResponse.toNextSuccess(result.plans));
  } catch (err) {
    return withTiming(apiResponse.toNextError(err));
  }
}
