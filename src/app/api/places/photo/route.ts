import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db/client';
import { places, placeCategories } from '@/lib/db/schema';
import { eq, and, isNotNull } from 'drizzle-orm';
import { isHangoutApiConfigured } from '@/lib/cloudflare/hangoutApi';
import { getCategoryImageUrl } from '@/lib/utils/categoryImages';

export const dynamic = 'force-dynamic';

/**
 * Secure photo proxy with DB caching. Supports ?id=<placeId> (for stored
 * Google/curated blobs whose image_url points here) and legacy ?ref=<photoRef>.
 */
export async function GET(req: NextRequest) {
  try {
    const id = req.nextUrl.searchParams.get('id')?.trim() || '';
    const ref = req.nextUrl.searchParams.get('ref')?.trim() || '';
    const rawMaxWidth = parseInt(req.nextUrl.searchParams.get('maxwidth') || '300', 10);
    const maxWidth = String(Math.min(1600, Math.max(100, Number.isFinite(rawMaxWidth) ? rawMaxWidth : 300)));

    if ((!id && !ref) || id.length > 128 || ref.length > 512) {
      return Response.json({ error: 'Invalid or missing photo identifier ("id" or "ref")' }, { status: 400 });
    }

    const queryParam = id ? `id=${encodeURIComponent(id)}` : `ref=${encodeURIComponent(ref)}`;

    // 0. Proxy through Cloudflare Worker if configured (handles remote D1 image_data blobs)
    if (isHangoutApiConfigured()) {
      const baseUrl = process.env.HANGOUT_API_URL?.trim();
      const normalizedBase = /^https?:\/\//i.test(baseUrl || '') ? baseUrl : `https://${baseUrl}`;
      const cleanBase = normalizedBase?.replace(/\/$/, '');
      const workerUrl = `${cleanBase}/api/places/photo?${queryParam}&maxwidth=${maxWidth}`;

      const workerRes = await fetch(workerUrl, { signal: AbortSignal.timeout(6_000) });
      if (workerRes.ok) {
        const imageBuffer = Buffer.from(await workerRes.arrayBuffer());
        return new Response(imageBuffer, {
          status: 200,
          headers: {
            'Content-Type': workerRes.headers.get('content-type') || 'image/jpeg',
            'Cache-Control': 'public, max-age=604800, s-maxage=604800, stale-while-revalidate=86400',
            'Content-Length': String(imageBuffer.length),
          },
        });
      }
    }

    // 1. Check local DB cache by id or exact expected image_url
    const expectedImageUrl = `/api/places/photo?ref=${encodeURIComponent(ref)}`;
    const cached = await db
      .select({ imageData: places.imageData, imageUrl: places.imageUrl })
      .from(places)
      .where(
        and(
          isNotNull(places.imageData),
          id ? eq(places.id, id) : eq(places.imageUrl, expectedImageUrl)
        )
      )
      .limit(1);

    if (cached.length > 0 && cached[0].imageData) {
      const imageBuffer = Buffer.from(cached[0].imageData, 'base64');
      return new Response(imageBuffer, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=604800, s-maxage=604800, stale-while-revalidate=86400',
          'Content-Length': String(imageBuffer.length),
        },
      });
    }

    // 2. Fallback redirect to category photo when blob is unavailable
    let fallbackCategory: string | undefined;
    if (id) {
      const catRow = await db
        .select({ category: placeCategories.category })
        .from(placeCategories)
        .where(eq(placeCategories.placeId, id))
        .limit(1);
      fallbackCategory = catRow[0]?.category;
    }
    return NextResponse.redirect(getCategoryImageUrl(fallbackCategory), {
      status: 307,
      headers: {
        'Cache-Control': 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400',
      },
    });
  } catch (err: any) {
    console.error('[PHOTO PROXY ERROR]', err);
    return NextResponse.redirect(getCategoryImageUrl(), {
      status: 307,
      headers: {
        'Cache-Control': 'public, max-age=300, s-maxage=3600',
      },
    });
  }
}
