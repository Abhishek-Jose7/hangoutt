'use server';

import { apiResponse, ApiResponse } from '@/lib/utils/apiResponse';
import { ActionResponse } from '@/lib/types/api.types';
import { getCurrentApiUser, hangoutApi, isHangoutApiConfigured } from '@/lib/cloudflare/hangoutApi';
import { isAdminEmail } from '@/lib/auth/adminEmails';

async function getAuthenticatedEmail(): Promise<string | null> {
  if (isHangoutApiConfigured()) {
    const user = await getCurrentApiUser();
    return user.email ?? null;
  }
  const { getCurrentUser } = await import('@/lib/auth/getCurrentUser');
  const user = await getCurrentUser();
  return user.email ?? null;
}

async function checkAdminAuth() {
  const email = await getAuthenticatedEmail();
  if (!isAdminEmail(email)) {
    throw new Error('Forbidden: Administrative privileges required.');
  }
}

export async function checkIsAdminAction(): ActionResponse<{ isAdmin: boolean }> {
  try {
    const email = await getAuthenticatedEmail();
    return apiResponse.success({ isAdmin: isAdminEmail(email) });
  } catch {
    return apiResponse.success({ isAdmin: false });
  }
}

// Full admin catalogue changes rarely. Cache short-lived reads so refreshes
// do not repeatedly scan every D1 place row.
let adminPlacesCache: { value: ApiResponse<any[]>; expiresAt: number } | null = null;
const ADMIN_PLACES_CACHE_MS = 30_000;
function clearAdminPlacesCache() {
  adminPlacesCache = null;
}

export async function getAdminPlaces(): ActionResponse<any[]> {
  try {
    await checkAdminAuth();
    if (adminPlacesCache && adminPlacesCache.expiresAt > Date.now()) {
      return adminPlacesCache.value;
    }
    if (isHangoutApiConfigured()) {
      // Fetch from Cloudflare worker
      const res = await hangoutApi<ApiResponse<any[]>>('/api/admin/places');
      if (res.success) adminPlacesCache = { value: res, expiresAt: Date.now() + ADMIN_PLACES_CACHE_MS };
      return res;
    }

    // Otherwise, fetch from local SQLite
    const { db } = await import('@/lib/db/client');
    const { places, placeCosts, placeScores, placeCategories, zones } = await import('@/lib/db/schema');
    const { asc, eq } = await import('drizzle-orm');

    // One joined read replaces the old 3-query-per-place loop. At 4k+ rows this
    // removes thousands of SQLite round trips while preserving category labels.
    const joinedPlaces = await db.select({
      id: places.id,
      name: places.name,
      address: places.address,
      lat: places.lat,
      lng: places.lng,
      rating: places.rating,
      reviewCount: places.reviewCount,
      isFeatured: places.isFeatured,
      isHidden: places.isHidden,
      boostFactor: places.boostFactor,
      imageUrl: places.imageUrl,
      mandatoryCost: placeCosts.mandatoryCost,
      optionalCostMin: placeCosts.optionalCostMin,
      optionalCostMax: placeCosts.optionalCostMax,
      popularity: placeScores.popularity,
      budgetFriendliness: placeScores.budgetFriendliness,
      overall: placeScores.overall,
      category: placeCategories.category,
    })
      .from(places)
      .leftJoin(placeCosts, eq(placeCosts.placeId, places.id))
      .leftJoin(placeScores, eq(placeScores.placeId, places.id))
      .leftJoin(placeCategories, eq(placeCategories.placeId, places.id))
      .orderBy(asc(places.name));
    const dbZones = await db.select().from(zones).catch(() => []);

    function getDistance(lat1: number, lon1: number, lat2: number, lon2: number) {
      const R = 6371; // km
      const dLat = (lat2 - lat1) * Math.PI / 180;
      const dLon = (lon2 - lon1) * Math.PI / 180;
      const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
        Math.sin(dLon / 2) * Math.sin(dLon / 2);
      const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      return R * c;
    }

    const byId = new Map<string, any>();
    for (const row of joinedPlaces as any[]) {
      const existing = byId.get(row.id);
      if (existing) {
        if (row.category) existing.categories.add(row.category);
        continue;
      }
      let zoneName = 'Mumbai';
      let minD = Infinity;
      for (const z of dbZones) {
        const d = getDistance(row.lat, row.lng, z.centerLat, z.centerLng);
        if (d < minD) {
          minD = d;
          zoneName = z.name;
        }
      }

      byId.set(row.id, {
        id: row.id,
        name: row.name,
        address: row.address,
        lat: row.lat,
        lng: row.lng,
        rating: row.rating,
        reviewCount: row.reviewCount,
        isFeatured: row.isFeatured === 1 || row.isFeatured === true ? 1 : 0,
        isHidden: row.isHidden === 1 || row.isHidden === true ? 1 : 0,
        boostFactor: typeof row.boostFactor === 'number' ? row.boostFactor : 1.0,
        imageUrl: row.imageUrl,
        mandatoryCost: row.mandatoryCost ?? 0,
        optionalCostMin: row.optionalCostMin ?? 0,
        optionalCostMax: row.optionalCostMax ?? 0,
        popularity: row.popularity ?? 0,
        budgetFriendliness: row.budgetFriendliness ?? 0,
        overall: row.overall ?? 0,
        categories: new Set(row.category ? [rCategoryToVibe(row.category)] : []),
        zoneName,
      });
    }

    const results = Array.from(byId.values()).map((row) => ({
      ...row,
      categories: Array.from(row.categories).join(', '),
    }));

    const response = apiResponse.success(results);
    adminPlacesCache = { value: response, expiresAt: Date.now() + ADMIN_PLACES_CACHE_MS };
    return response;
  } catch (err) {
    return apiResponse.error(err);
  }
}

function rCategoryToVibe(cat: string): string {
  return cat;
}

export interface AdminPlacesPageParams {
  page?: number;
  pageSize?: number;
  q?: string;
  category?: string;
  visibility?: 'ALL' | 'VISIBLE' | 'HIDDEN' | 'FEATURED' | 'REVIEWED' | 'UNRATED';
  sort?: 'name' | 'rating' | 'reviews' | 'overall' | 'mandatoryCost';
  sortOrder?: 'asc' | 'desc';
}

export async function getAdminPlacesPaginated(
  params: AdminPlacesPageParams = {}
): ActionResponse<{ items: any[]; total: number; page: number; pageSize: number; totalPages: number }> {
  try {
    await checkAdminAuth();
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.max(1, Math.min(200, params.pageSize ?? 50));
    const q = (params.q ?? '').trim();
    const category = (params.category ?? 'ALL').trim().toUpperCase();
    const visibility = (params.visibility ?? 'ALL').toUpperCase() as 'ALL' | 'VISIBLE' | 'HIDDEN' | 'FEATURED' | 'REVIEWED' | 'UNRATED';
    const sort = params.sort ?? 'name';
    const sortOrder = params.sortOrder === 'desc' ? 'desc' : 'asc';

    if (isHangoutApiConfigured()) {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
        q,
        category,
        visibility,
        sort,
        sortOrder,
      });
      const res = await hangoutApi<{
        success: boolean;
        data?: any[];
        meta?: { total: number; page: number; pageSize: number; totalPages: number };
        error?: { code: string; message: string };
      }>(`/api/admin/places?${qs.toString()}`);
      if (!res.success) {
        return { success: false, error: res.error || { code: 'API_ERROR', message: 'Failed to load places' } };
      }
      const items = res.data ?? [];
      const meta = res.meta ?? { total: items.length, page, pageSize, totalPages: 1 };
      return apiResponse.success({ items, ...meta });
    }

    // SQL-level filtering, sorting & LIMIT/OFFSET pagination (avoids scanning full catalog into JS)
    const { db } = await import('@/lib/db/client');
    const { places, placeCosts, placeScores, placeCategories, zones } = await import('@/lib/db/schema');
    const { and, eq, inArray, sql } = await import('drizzle-orm');

    const dbZones: Array<{ name: string; centerLat: number; centerLng: number }> = await db
      .select({ name: zones.name, centerLat: zones.centerLat, centerLng: zones.centerLng })
      .from(zones)
      .catch(() => [] as Array<{ name: string; centerLat: number; centerLng: number }>);

    const conditions: any[] = [];
    const lowerQ = q.toLowerCase();
    if (lowerQ) {
      const likePattern = `%${lowerQ}%`;
      const matchedZones = dbZones.filter((z) => z.name.toLowerCase().includes(lowerQ));
      if (matchedZones.length > 0 && matchedZones.length <= 5) {
        const zoneBoxes = matchedZones.map((z) =>
          sql`(p.lat BETWEEN ${z.centerLat - 0.045} AND ${z.centerLat + 0.045} AND p.lng BETWEEN ${z.centerLng - 0.045} AND ${z.centerLng + 0.045})`
        );
        conditions.push(sql`(LOWER(p.name) LIKE ${likePattern} OR LOWER(COALESCE(p.address, '')) LIKE ${likePattern} OR ${sql.join(zoneBoxes, sql` OR `)})`);
      } else {
        conditions.push(sql`(LOWER(p.name) LIKE ${likePattern} OR LOWER(COALESCE(p.address, '')) LIKE ${likePattern})`);
      }
    }
    if (category && category !== 'ALL') {
      conditions.push(sql`EXISTS (SELECT 1 FROM place_categories pc_f WHERE pc_f.place_id = p.id AND UPPER(pc_f.category) = ${category})`);
    }
    if (visibility === 'HIDDEN') {
      conditions.push(sql`p.is_hidden = 1`);
    } else if (visibility === 'VISIBLE') {
      conditions.push(sql`p.is_hidden = 0`);
    } else if (visibility === 'FEATURED') {
      conditions.push(sql`p.is_featured = 1`);
    } else if (visibility === 'REVIEWED') {
      conditions.push(sql`p.is_hidden = 0 AND COALESCE(p.rating, 0) > 0 AND COALESCE(p.review_count, 0) > 0`);
    } else if (visibility === 'UNRATED') {
      conditions.push(sql`p.is_hidden = 0 AND (p.rating IS NULL OR p.rating <= 0 OR p.review_count IS NULL OR p.review_count = 0)`);
    }

    const whereClause = conditions.length > 0 ? sql`WHERE ${sql.join(conditions, sql` AND `)}` : sql``;
    const orderSql =
      sort === 'rating'
        ? (sortOrder === 'asc'
          ? sql`CASE WHEN p.rating IS NULL OR p.rating <= 0 THEN 1 ELSE 0 END ASC, p.rating ASC, COALESCE(p.review_count, 0) DESC, p.name COLLATE NOCASE ASC`
          : sql`CASE WHEN p.rating IS NULL OR p.rating <= 0 THEN 1 ELSE 0 END ASC, p.rating DESC, COALESCE(p.review_count, 0) DESC, p.name COLLATE NOCASE ASC`)
        : sort === 'reviews'
          ? (sortOrder === 'asc'
            ? sql`CASE WHEN p.review_count IS NULL OR p.review_count <= 0 THEN 1 ELSE 0 END ASC, p.review_count ASC, p.name COLLATE NOCASE ASC`
            : sql`CASE WHEN p.review_count IS NULL OR p.review_count <= 0 THEN 1 ELSE 0 END ASC, p.review_count DESC, p.name COLLATE NOCASE ASC`)
          : sort === 'overall'
            ? (sortOrder === 'asc' ? sql`COALESCE(s.overall, 0) ASC, p.name COLLATE NOCASE ASC` : sql`COALESCE(s.overall, 0) DESC, p.name COLLATE NOCASE ASC`)
            : sort === 'mandatoryCost'
              ? (sortOrder === 'asc' ? sql`COALESCE(c.mandatory_cost, 0) ASC, p.name COLLATE NOCASE ASC` : sql`COALESCE(c.mandatory_cost, 0) DESC, p.name COLLATE NOCASE ASC`)
              : (sortOrder === 'desc' ? sql`p.name COLLATE NOCASE DESC` : sql`p.name COLLATE NOCASE ASC`);

    const countRows = await db.all(sql`SELECT COUNT(*) AS total FROM places p ${whereClause}`);
    const total = Number((countRows as any[])[0]?.total ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * pageSize;

    const pageRows = await db.all(sql`
      SELECT
        p.id, p.name, p.address, p.lat, p.lng, p.rating, p.review_count AS reviewCount,
        p.is_featured AS isFeatured, p.is_hidden AS isHidden, p.boost_factor AS boostFactor,
        p.image_url AS imageUrl,
        COALESCE(c.mandatory_cost, 0) AS mandatoryCost,
        COALESCE(c.optional_cost_min, 0) AS optionalCostMin,
        COALESCE(c.optional_cost_max, 0) AS optionalCostMax,
        COALESCE(s.popularity, 0) AS popularity,
        COALESCE(s.budget_friendliness, 0) AS budgetFriendliness,
        COALESCE(s.overall, 0) AS overall
      FROM places p
      LEFT JOIN place_costs c ON c.place_id = p.id
      LEFT JOIN place_scores s ON s.place_id = p.id
      ${whereClause}
      ORDER BY ${orderSql}
      LIMIT ${pageSize} OFFSET ${offset}
    `) as any[];

    const pageIds = pageRows.map((r) => r.id);
    const catMap = new Map<string, string[]>();
    if (pageIds.length > 0) {
      const catRows = await db
        .select({ placeId: placeCategories.placeId, category: placeCategories.category })
        .from(placeCategories)
        .where(inArray(placeCategories.placeId, pageIds));
      for (const cr of catRows) {
        const list = catMap.get(cr.placeId) ?? [];
        list.push(rCategoryToVibe(cr.category));
        catMap.set(cr.placeId, list);
      }
    }

    const COS_LAT_SQ = 0.894;
    const items = pageRows.map((row) => {
      let zoneName = 'Mumbai';
      let minDistSq = Infinity;
      for (const z of dbZones) {
        const dLat = row.lat - z.centerLat;
        const dLng = row.lng - z.centerLng;
        const dSq = dLat * dLat + dLng * dLng * COS_LAT_SQ;
        if (dSq < minDistSq) {
          minDistSq = dSq;
          zoneName = z.name;
        }
      }
      return {
        ...row,
        isFeatured: row.isFeatured === 1 || row.isFeatured === true ? 1 : 0,
        isHidden: row.isHidden === 1 || row.isHidden === true ? 1 : 0,
        boostFactor: typeof row.boostFactor === 'number' ? row.boostFactor : 1.0,
        categories: (catMap.get(row.id) ?? []).join(', '),
        zoneName,
      };
    });

    return apiResponse.success({
      items,
      total,
      page: safePage,
      pageSize,
      totalPages,
    });
  } catch (err) {
    return apiResponse.error(err);
  }
}

export async function curatePlaceAction(
  placeId: string,
  isFeatured: boolean | number,
  isHidden: boolean | number,
  boostFactor: number
): ActionResponse<void> {
  try {
    await checkAdminAuth();
    const isFeaturedVal = isFeatured === true || isFeatured === 1 ? 1 : 0;
    const isHiddenVal = isHidden === true || isHidden === 1 ? 1 : 0;
    const boostFactorVal = typeof boostFactor === 'number' ? boostFactor : 1.0;

    if (isHangoutApiConfigured()) {
      // PATCH to Cloudflare worker
      const res = await hangoutApi<ApiResponse<void>>(`/api/admin/places/${encodeURIComponent(placeId)}/curate`, {
        method: 'PATCH',
        body: {
          isFeatured: isFeaturedVal,
          isHidden: isHiddenVal,
          boostFactor: boostFactorVal
        }
      });
      if (!res.success) {
        return res;
      }
    }

    // Also mirror to local SQLite when writable (best-effort in D1 mode)
    try {
      const { db } = await import('@/lib/db/client');
      const { places } = await import('@/lib/db/schema');
      const { eq } = await import('drizzle-orm');

      await db
        .update(places)
        .set({
          isFeatured: isFeaturedVal,
          isHidden: isHiddenVal,
          boostFactor: boostFactorVal,
          updatedAt: new Date().toISOString()
        })
        .where(eq(places.id, placeId));
    } catch (localErr) {
      if (!isHangoutApiConfigured()) throw localErr;
    }

    clearAdminPlacesCache();
    return apiResponse.success(undefined);
  } catch (err) {
    return apiResponse.error(err);
  }
}

export async function addPlaceAction(data: any): ActionResponse<string> {
  try {
    await checkAdminAuth();
    const { randomUUID } = await import('crypto');
    const placeId = data.id || `MANUAL_${randomUUID()}`;
    const name = data.name || 'Unknown Place';
    const address = data.address || '';
    const lat = Number(data.lat || 0);
    const lng = Number(data.lng || 0);
    const { isWithinMumbaiRegion } = await import('@/lib/maps/geocoding');
    if (!isWithinMumbaiRegion(lat, lng)) {
      throw new Error('Coordinates must fall within the Mumbai Metropolitan Region (MMR).');
    }
    const rating = Number(data.rating || 0);
    const reviewCount = Number(data.reviewCount || 0);
    const isFeaturedVal = data.isFeatured === true || data.isFeatured === 1 ? 1 : 0;
    const isHiddenVal = data.isHidden === true || data.isHidden === 1 ? 1 : 0;
    const boostFactorVal = typeof data.boostFactor === 'number' ? data.boostFactor : 1.0;
    const now = new Date().toISOString();

    const mandatoryCost = Number(data.mandatoryCost || 0);
    const optionalCostMin = Number(data.optionalCostMin || 0);
    const optionalCostMax = Number(data.optionalCostMax || 0);

    const popularity = Number(data.popularity || 0);
    const budgetFriendliness = Number(data.budgetFriendliness || 0);
    const conversation = Number(data.conversation || 0);
    const groupSuitability = Number(data.groupSuitability || 0);
    const dateSuitability = Number(data.dateSuitability || 0);
    const friendsSuitability = Number(data.friendsSuitability || 0);
    const familySuitability = Number(data.familySuitability || 0);
    const weatherSuitability = Number(data.weatherSuitability || 0);
    const uniqueness = Number(data.uniqueness || 0);
    const experienceScore = Number(data.experienceScore || 0);
    const overall = Number(data.overall || 0);

    // 1. Update remote D1
    if (isHangoutApiConfigured()) {
      const res = await hangoutApi<ApiResponse<{ id: string }>>('/api/admin/places', {
        method: 'POST',
        body: {
          id: placeId,
          name,
          address,
          lat,
          lng,
          rating,
          reviewCount,
          isFeatured: isFeaturedVal,
          isHidden: isHiddenVal,
          boostFactor: boostFactorVal,
          mandatoryCost,
          optionalCostMin,
          optionalCostMax,
          popularity,
          budgetFriendliness,
          conversation,
          groupSuitability,
          dateSuitability,
          friendsSuitability,
          familySuitability,
          weatherSuitability,
          uniqueness,
          experienceScore,
          overall,
          categories: data.categories
        }
      });
      if (!res.success) {
        return res;
      }
    }

    // 2. Local SQLite write (best-effort mirror in D1 mode)
    try {
      const { db } = await import('@/lib/db/client');
      const { places, placeCategories, placeCosts, placeScores } = await import('@/lib/db/schema');

      await db.insert(places).values({
        id: placeId,
        name,
        address,
        lat,
        lng,
        rating,
        reviewCount,
        sourceName: 'MANUAL',
        sourcePlaceId: placeId,
        lastVerified: now,
        verifiedAt: now,
        isFeatured: isFeaturedVal,
        isHidden: isHiddenVal,
        boostFactor: boostFactorVal,
        createdAt: now,
        updatedAt: now
      });

      await db.insert(placeCosts).values({
        placeId,
        mandatoryCost,
        optionalCostMin,
        optionalCostMax
      });

      await db.insert(placeScores).values({
        placeId,
        popularity,
        budgetFriendliness,
        conversation,
        groupSuitability,
        dateSuitability,
        friendsSuitability,
        familySuitability,
        weatherSuitability,
        uniqueness,
        experienceScore,
        overall
      });

      const categories = Array.isArray(data.categories)
        ? data.categories
        : (typeof data.categories === 'string' ? data.categories.split(',').map((c: string) => c.trim()) : []);

      for (const cat of categories) {
        if (cat) {
          await db.insert(placeCategories).values({
            id: randomUUID(),
            placeId,
            category: cat.toUpperCase()
          });
        }
      }
    } catch (localErr) {
      if (!isHangoutApiConfigured()) throw localErr;
    }

    clearAdminPlacesCache();
    return apiResponse.success(placeId);
  } catch (err) {
    return apiResponse.error(err);
  }
}

export async function updatePlaceAction(placeId: string, data: any): ActionResponse<void> {
  try {
    await checkAdminAuth();
    const name = data.name;
    const address = data.address;
    const lat = data.lat !== undefined ? Number(data.lat) : undefined;
    const lng = data.lng !== undefined ? Number(data.lng) : undefined;
    if (lat !== undefined && lng !== undefined) {
      const { isWithinMumbaiRegion } = await import('@/lib/maps/geocoding');
      if (!isWithinMumbaiRegion(lat, lng)) {
        throw new Error('Coordinates must fall within the Mumbai Metropolitan Region (MMR).');
      }
    }
    const rating = data.rating !== undefined ? Number(data.rating) : undefined;
    const reviewCount = data.reviewCount !== undefined ? Number(data.reviewCount) : undefined;
    const isFeaturedVal = data.isFeatured !== undefined ? (data.isFeatured === true || data.isFeatured === 1 ? 1 : 0) : undefined;
    const isHiddenVal = data.isHidden !== undefined ? (data.isHidden === true || data.isHidden === 1 ? 1 : 0) : undefined;
    const boostFactorVal = data.boostFactor !== undefined ? Number(data.boostFactor) : undefined;
    const now = new Date().toISOString();

    const mandatoryCost = data.mandatoryCost !== undefined ? Number(data.mandatoryCost) : undefined;
    const optionalCostMin = data.optionalCostMin !== undefined ? Number(data.optionalCostMin) : undefined;
    const optionalCostMax = data.optionalCostMax !== undefined ? Number(data.optionalCostMax) : undefined;

    const popularity = data.popularity !== undefined ? Number(data.popularity) : undefined;
    const budgetFriendliness = data.budgetFriendliness !== undefined ? Number(data.budgetFriendliness) : undefined;
    const conversation = data.conversation !== undefined ? Number(data.conversation) : undefined;
    const groupSuitability = data.groupSuitability !== undefined ? Number(data.groupSuitability) : undefined;
    const dateSuitability = data.dateSuitability !== undefined ? Number(data.dateSuitability) : undefined;
    const friendsSuitability = data.friendsSuitability !== undefined ? Number(data.friendsSuitability) : undefined;
    const familySuitability = data.familySuitability !== undefined ? Number(data.familySuitability) : undefined;
    const weatherSuitability = data.weatherSuitability !== undefined ? Number(data.weatherSuitability) : undefined;
    const uniqueness = data.uniqueness !== undefined ? Number(data.uniqueness) : undefined;
    const experienceScore = data.experienceScore !== undefined ? Number(data.experienceScore) : undefined;
    const overall = data.overall !== undefined ? Number(data.overall) : undefined;

    // 1. Update remote D1
    if (isHangoutApiConfigured()) {
      const res = await hangoutApi<ApiResponse<void>>(`/api/admin/places/${encodeURIComponent(placeId)}`, {
        method: 'PATCH',
        body: {
          name,
          address,
          lat,
          lng,
          rating,
          reviewCount,
          isFeatured: isFeaturedVal,
          isHidden: isHiddenVal,
          boostFactor: boostFactorVal,
          mandatoryCost,
          optionalCostMin,
          optionalCostMax,
          popularity,
          budgetFriendliness,
          conversation,
          groupSuitability,
          dateSuitability,
          friendsSuitability,
          familySuitability,
          weatherSuitability,
          uniqueness,
          experienceScore,
          overall,
          categories: data.categories
        }
      });
      if (!res.success) {
        return res;
      }
    }

    // 2. Local SQLite write (best-effort mirror in D1 mode)
    try {
      const { db } = await import('@/lib/db/client');
      const { places, placeCategories, placeCosts, placeScores } = await import('@/lib/db/schema');
      const { eq } = await import('drizzle-orm');

      const placesSet: any = { updatedAt: now };
      if (name !== undefined) placesSet.name = name;
      if (address !== undefined) placesSet.address = address;
      if (lat !== undefined) placesSet.lat = lat;
      if (lng !== undefined) placesSet.lng = lng;
      if (rating !== undefined) placesSet.rating = rating;
      if (reviewCount !== undefined) placesSet.reviewCount = reviewCount;
      if (isFeaturedVal !== undefined) placesSet.isFeatured = isFeaturedVal;
      if (isHiddenVal !== undefined) placesSet.isHidden = isHiddenVal;
      if (boostFactorVal !== undefined) placesSet.boostFactor = boostFactorVal;

      await db.update(places).set(placesSet).where(eq(places.id, placeId));

      const costsSet: any = {};
      if (mandatoryCost !== undefined) costsSet.mandatoryCost = mandatoryCost;
      if (optionalCostMin !== undefined) costsSet.optionalCostMin = optionalCostMin;
      if (optionalCostMax !== undefined) costsSet.optionalCostMax = optionalCostMax;
      if (Object.keys(costsSet).length > 0) {
        await db.update(placeCosts).set(costsSet).where(eq(placeCosts.placeId, placeId));
      }

      const scoresSet: any = {};
      if (popularity !== undefined) scoresSet.popularity = popularity;
      if (budgetFriendliness !== undefined) scoresSet.budgetFriendliness = budgetFriendliness;
      if (conversation !== undefined) scoresSet.conversation = conversation;
      if (groupSuitability !== undefined) scoresSet.groupSuitability = groupSuitability;
      if (dateSuitability !== undefined) scoresSet.dateSuitability = dateSuitability;
      if (friendsSuitability !== undefined) scoresSet.friendsSuitability = friendsSuitability;
      if (familySuitability !== undefined) scoresSet.familySuitability = familySuitability;
      if (weatherSuitability !== undefined) scoresSet.weatherSuitability = weatherSuitability;
      if (uniqueness !== undefined) scoresSet.uniqueness = uniqueness;
      if (experienceScore !== undefined) scoresSet.experienceScore = experienceScore;
      if (overall !== undefined) scoresSet.overall = overall;
      if (Object.keys(scoresSet).length > 0) {
        await db.update(placeScores).set(scoresSet).where(eq(placeScores.placeId, placeId));
      }

      if (data.categories !== undefined) {
        await db.delete(placeCategories).where(eq(placeCategories.placeId, placeId));
        const categories = Array.isArray(data.categories)
          ? data.categories
          : (typeof data.categories === 'string' ? data.categories.split(',').map((c: string) => c.trim()) : []);

        const { randomUUID } = await import('crypto');
        for (const cat of categories) {
          if (cat) {
            await db.insert(placeCategories).values({
              id: randomUUID(),
              placeId,
              category: cat.toUpperCase()
            });
          }
        }
      }
    } catch (localErr) {
      if (!isHangoutApiConfigured()) throw localErr;
    }

    clearAdminPlacesCache();
    return apiResponse.success(undefined);
  } catch (err) {
    return apiResponse.error(err);
  }
}

export async function deletePlaceAction(placeId: string): ActionResponse<void> {
  try {
    await checkAdminAuth();

    // 1. Delete from remote D1
    if (isHangoutApiConfigured()) {
      const res = await hangoutApi<ApiResponse<void>>(`/api/admin/places/${encodeURIComponent(placeId)}`, {
        method: 'DELETE'
      });
      if (!res.success) {
        return res;
      }
    }

    // 2. Local SQLite write (best-effort mirror in D1 mode)
    try {
      const { db } = await import('@/lib/db/client');
      const { places, placeCategories, placeCosts, placeScores, rankingMetrics } = await import('@/lib/db/schema');
      const { eq } = await import('drizzle-orm');

      await db.delete(placeCategories).where(eq(placeCategories.placeId, placeId));
      await db.delete(placeCosts).where(eq(placeCosts.placeId, placeId));
      await db.delete(placeScores).where(eq(placeScores.placeId, placeId));
      await db.delete(rankingMetrics).where(eq(rankingMetrics.placeId, placeId));
      await db.delete(places).where(eq(places.id, placeId));
    } catch (localErr) {
      if (!isHangoutApiConfigured()) throw localErr;
    }

    clearAdminPlacesCache();
    return apiResponse.success(undefined);
  } catch (err) {
    return apiResponse.error(err);
  }
}

export interface BatchPlaceOperation {
  placeId: string;
  action: 'curate' | 'delete';
  isFeatured?: number;
  isHidden?: number;
  boostFactor?: number;
}

export async function batchAdminPlacesAction(
  operations: BatchPlaceOperation[]
): ActionResponse<{ applied: number; failed: number }> {
  try {
    await checkAdminAuth();
    if (!Array.isArray(operations) || operations.length === 0) {
      return apiResponse.success({ applied: 0, failed: 0 });
    }

    let applied = 0;
    let failed = 0;
    const CHUNK_SIZE = 6;
    for (let i = 0; i < operations.length; i += CHUNK_SIZE) {
      const chunk = operations.slice(i, i + CHUNK_SIZE);
      const results = await Promise.all(
        chunk.map(async (op) => {
          if (op.action === 'delete') {
            return deletePlaceAction(op.placeId);
          }
          return curatePlaceAction(
            op.placeId,
            op.isFeatured ?? 0,
            op.isHidden ?? 0,
            op.boostFactor ?? 1.0
          );
        })
      );
      for (const r of results) {
        if (r.success) applied++;
        else failed++;
      }
    }

    clearAdminPlacesCache();
    return apiResponse.success({ applied, failed });
  } catch (err) {
    return apiResponse.error(err);
  }
}
