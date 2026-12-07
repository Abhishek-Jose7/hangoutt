import 'server-only';
import { getDirectionsForLegs } from '../maps/directions';

import { ValidationError } from '../errors';
import { isHangoutApiConfigured, hangoutApi } from '../cloudflare/hangoutApi';
import {
  executePlanningEngineForEval,
  getDefaultMumbaiOutingDate,
  getDefaultMumbaiOutingTime,
  getVenueZone,
  isHangoutWorthyCandidate,
  isVenueOpenAtTime,
  validateCoordinates,
  type PlanningArea,
} from './planner.service';
import { MUMBAI_ZONES } from '../algorithms/zoneSelection';
import { geocodeAddress } from '../maps/geocoding';

export type QuickPlanMode = 'AREA' | 'PIN' | 'VENUE';

export interface QuickPlanInput {
  mode: QuickPlanMode;
  /** Zone name for AREA, address/pin text for PIN, place name for VENUE. */
  location: string;
  headcount: number;
  budget: number;
  /** true → budget is per person; false → total for the group. */
  perPerson: boolean;
  tags: string[];
  outingDate?: string; // "YYYY-MM-DD"
  outingTime?: string; // "18:00"
  seed?: number;
}

export interface QuickPlanResult {
  plans: any[];
  planningArea: PlanningArea;
  /** VENUE mode: whether the must-visit venue was matched in the catalog and enforced. */
  requiredVenueMatched?: boolean;
  requiredVenueName?: string;
}

// Radius is an implementation detail decided by mode — never exposed to callers.
const MODE_RADIUS_KM: Record<QuickPlanMode, number> = {
  AREA: 4,
  PIN: 2.5,
  VENUE: 2,
};

// Minimum open venues the area must have at the outing time before we spend a
// full engine run on it (single-stop routes remain viable down to 1 strong venue).
const MIN_VIABLE_VENUES = 1;

// Plain-language tags → planner categories. Same vocabulary the group planner
// scores against; no new planner concepts.
const TAG_CATEGORY_MAP: Record<string, string[]> = {
  food: ['CAFE', 'RESTAURANT', 'DESSERT'],
  cafe: ['CAFE'],
  dessert: ['DESSERT'],
  date: ['CAFE', 'RESTAURANT', 'PARK'],
  chill: ['CAFE', 'PARK'],
  adventure: ['ARCADE', 'BOWLING', 'ESCAPE_ROOM', 'SPORTS'],
  games: ['ARCADE', 'BOWLING', 'ESCAPE_ROOM'],
  creative: ['POTTERY', 'WORKSHOP', 'PAINTING', 'ART_GALLERY'],
  culture: ['MUSEUM', 'ART_GALLERY'],
  nightlife: ['RESTAURANT', 'BOWLING', 'ARCADE', 'COMEDY', 'LIVE_MUSIC'],
  comedy: ['COMEDY'],
  music: ['LIVE_MUSIC'],
  'live music': ['LIVE_MUSIC'],
  pets: ['CAFE'],
  'cat cafe': ['CAFE'],
  comics: ['CAFE'],
  shopping: ['MALL'],
  movie: ['MOVIE'],
  outdoors: ['PARK'],
};

const TAG_VIBE_MAP: Record<string, string> = {
  date: 'ROMANTIC',
  chill: 'CHILL',
  creative: 'CREATIVE',
  adventure: 'ADVENTUROUS',
  nightlife: 'ENERGETIC',
};

function mapTagsToCategories(tags: string[]): string[] {
  const out = new Set<string>();
  for (const tag of tags) {
    const cats = TAG_CATEGORY_MAP[tag.toLowerCase().trim()];
    if (cats) cats.forEach(c => out.add(c));
  }
  return Array.from(out);
}

function mapTagsToVibes(tags: string[]): string[] {
  const out = new Set<string>();
  for (const tag of tags) {
    const vibe = TAG_VIBE_MAP[tag.toLowerCase().trim()];
    if (vibe) out.add(vibe);
  }
  return Array.from(out);
}

function inferGroupType(tags: string[], headcount: number): string {
  const lower = tags.map(t => t.toLowerCase());
  if (lower.includes('date')) return 'DATE';
  if (lower.includes('family')) return 'FAMILY';
  if (lower.includes('work') || lower.includes('team')) return 'WORK';
  if (headcount === 2 && lower.includes('romantic')) return 'DATE';
  return 'FRIENDS';
}

/** Per-head budget regardless of input mode. */
function normalizeBudget(budget: number, perPerson: boolean, headcount: number): number {
  const perHead = perPerson ? budget : Math.floor(budget / Math.max(1, headcount));
  return Math.max(100, Math.round(perHead));
}

// ---------------------------------------------------------------------------
// Location resolution
// ---------------------------------------------------------------------------

function matchZone(name: string) {
  const q = name.toLowerCase().trim();
  return MUMBAI_ZONES.find(z => z.name.toLowerCase() === q)
    ?? MUMBAI_ZONES.find(z => q.includes(z.name.toLowerCase()) || z.name.toLowerCase().includes(q))
    ?? null;
}

async function fetchAreaVenues(lat: number, lng: number, radiusKm: number): Promise<any[]> {
  if (isHangoutApiConfigured()) {
    const res = await hangoutApi<any>('/internal/places/by-zone', {
      method: 'POST',
      body: { lat, lng, radiusKm },
    });
    return res?.success && Array.isArray(res.data) ? res.data : [];
  }
  const { db } = await import('../db/client');
  const { places, placeCategories, placeCosts } = await import('../db/schema');
  const { and, between, eq } = await import('drizzle-orm');
  const latDiff = radiusKm / 111.0;
  const lngDiff = radiusKm / (111.0 * Math.cos(lat * Math.PI / 180));
  return db
    .select({
      id: places.id,
      name: places.name,
      address: places.address,
      lat: places.lat,
      lng: places.lng,
      rating: places.rating,
      reviewCount: places.reviewCount,
      category: placeCategories.category,
      mandatoryCost: placeCosts.mandatoryCost,
      optionalCostMin: placeCosts.optionalCostMin,
      optionalCostMax: placeCosts.optionalCostMax,
      imageUrl: places.imageUrl,
      sourceUrl: places.sourceUrl,
      openingHoursJson: places.openingHoursJson,
      isHidden: places.isHidden,
    })
    .from(places)
    .innerJoin(placeCategories, eq(placeCategories.placeId, places.id))
    .innerJoin(placeCosts, eq(placeCosts.placeId, places.id))
    .where(and(
      eq(places.isHidden, 0),
      eq(places.businessStatus, 'OPERATIONAL'),
      between(places.lat, lat - latDiff, lat + latDiff),
      between(places.lng, lng - lngDiff, lng + lngDiff),
    ));
}

function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const dLat = (b.lat - a.lat) * Math.PI / 180;
  const dLng = (b.lng - a.lng) * Math.PI / 180;
  const s = Math.sin(dLat / 2) ** 2
    + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

async function resolveLocation(input: QuickPlanInput): Promise<{
  area: PlanningArea;
  prefetchedVenues?: any[];
  requiredVenueId?: string;
  requiredVenueName?: string;
  requiredVenueMatched?: boolean;
}> {
  const radiusKm = MODE_RADIUS_KM[input.mode];

  if (input.mode === 'AREA') {
    const zone = matchZone(input.location);
    if (zone) {
      return { area: { lat: zone.lat, lng: zone.lng, name: zone.name, radiusKm, allowedZoneNames: [zone.name] } };
    }
    // Unrecognized area name — geocode it and keep the user's wording.
    const geo = await geocodeAddress(input.location);
    if (!validateCoordinates(geo.lat, geo.lng)) {
      throw new ValidationError(`"${input.location}" is outside the supported Mumbai Metropolitan Region (MMR).`);
    }
    return { area: { lat: geo.lat, lng: geo.lng, name: input.location, radiusKm } };
  }

  if (input.mode === 'PIN') {
    const geo = await geocodeAddress(input.location);
    if (!validateCoordinates(geo.lat, geo.lng)) {
      throw new ValidationError(`"${input.location}" is outside the supported Mumbai Metropolitan Region (MMR).`);
    }
    return { area: { lat: geo.lat, lng: geo.lng, name: geo.formattedAddress || input.location, radiusKm } };
  }

  // VENUE: locate the must-visit place, prefer the catalog so the engine can
  // enforce it as a required venue.
  const geo = await geocodeAddress(input.location);
  if (!validateCoordinates(geo.lat, geo.lng)) {
    throw new ValidationError(`"${input.location}" is outside the supported Mumbai, Navi Mumbai, and Thane region.`);
  }
  const nearby = await fetchAreaVenues(geo.lat, geo.lng, radiusKm);
  const q = input.location.toLowerCase().trim();
  const catalogMatch = nearby
    .filter((v: any) => v.isHidden !== 1)
    .map((v: any) => ({ v, dist: haversineKm({ lat: v.lat, lng: v.lng }, geo) }))
    .filter(({ v }: any) => {
      const n = String(v.name ?? '').toLowerCase();
      return n.includes(q) || q.includes(n);
    })
    .sort((a: any, b: any) => a.dist - b.dist)[0]?.v ?? null;

  if (catalogMatch) {
    return {
      area: { lat: catalogMatch.lat, lng: catalogMatch.lng, name: catalogMatch.name, radiusKm },
      prefetchedVenues: nearby,
      requiredVenueId: catalogMatch.id,
      requiredVenueName: catalogMatch.name,
      requiredVenueMatched: true,
    };
  }
  // Not in catalog: still honor the locality (build around the point) and reuse prefetched venues.
  return {
    area: { lat: geo.lat, lng: geo.lng, name: input.location, radiusKm },
    prefetchedVenues: nearby,
    requiredVenueName: input.location,
    requiredVenueMatched: false,
  };
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

function venueCostPerHead(v: any): number {
  return Math.max(0, Math.round(Number(v?.mandatoryCost ?? 0) + Number(v?.optionalCostMin ?? 0)));
}

function formatCategoryList(cats: string[]): string {
  const pretty: Record<string, string> = {
    CAFE: 'cafes',
    RESTAURANT: 'restaurants',
    DESSERT: 'dessert spots',
    PARK: 'parks/outdoors',
    ARCADE: 'arcades',
    BOWLING: 'bowling',
    ESCAPE_ROOM: 'escape rooms',
    MUSEUM: 'museums',
    ART_GALLERY: 'art galleries',
    POTTERY: 'creative workshops',
    COMEDY: 'live comedy',
    LIVE_MUSIC: 'live music',
    MOVIE: 'cinemas',
    MALL: 'malls',
    SPORTS: 'sports',
  };
  return Array.from(new Set(cats.map(c => pretty[c.toUpperCase()] || c.toLowerCase()))).slice(0, 3).join(', ');
}

function buildQuickPlanFailureMessage(params: {
  area: PlanningArea;
  mode: QuickPlanMode;
  perHeadBudget: number;
  effectiveOutingTime: string;
  tags: string[];
  preferredCategories: string[];
  requiredPreferences: string[];
  within: any[];
  openAtTime: any[];
  requiredVenueId?: string;
  requiredVenueName?: string;
}): string {
  const {
    area, mode, perHeadBudget, effectiveOutingTime, tags,
    preferredCategories, requiredPreferences, within, openAtTime,
    requiredVenueId, requiredVenueName,
  } = params;

  if (mode === 'VENUE' && requiredVenueId) {
    const inArea = within.find((v: any) => v.id === requiredVenueId);
    const isOpen = openAtTime.find((v: any) => v.id === requiredVenueId);
    if (inArea && !isOpen) {
      return `${requiredVenueName || inArea.name} is closed around ${effectiveOutingTime}. Pick an earlier or later start time.`;
    }
    if (isOpen) {
      const reqCost = venueCostPerHead(isOpen);
      if (reqCost > perHeadBudget * 1.10) {
        return `${requiredVenueName || isOpen.name} costs around ₹${reqCost}/head, which exceeds your ₹${perHeadBudget}/head budget. Raise budget to ₹${reqCost}+ or switch to per-person mode.`;
      }
    }
  }

  if (requiredPreferences.length > 0) {
    const reqSet = new Set(requiredPreferences.map(c => c.toUpperCase()));
    const openMatching = openAtTime.filter((v: any) => reqSet.has(String(v.category || '').toUpperCase()));
    const closedMatching = within.filter((v: any) => reqSet.has(String(v.category || '').toUpperCase()));
    const label = formatCategoryList(requiredPreferences);
    if (openMatching.length === 0) {
      if (closedMatching.length > 0) {
        return `${closedMatching.length} ${label} spot${closedMatching.length === 1 ? '' : 's'} exist near ${area.name}, but all are closed at ${effectiveOutingTime}. Pick a different start time or drop that mood tag.`;
      }
      return `No ${label} venues exist within ${area.radiusKm}km of ${area.name}. Remove that mood filter or switch to a larger hub.`;
    }
    const sortedReq = [...openMatching].sort((a, b) => venueCostPerHead(a) - venueCostPerHead(b));
    const cheapestReq = sortedReq[0];
    const cheapestCost = venueCostPerHead(cheapestReq);
    if (cheapestCost > perHeadBudget * 1.10) {
      return `Open ${label} spots near ${area.name} at ${effectiveOutingTime} start at ₹${cheapestCost}/head (${cheapestReq.name}), above your ₹${perHeadBudget}/head limit. Raise budget to ₹${cheapestCost}+.`;
    }
  }

  const prefSet = new Set(preferredCategories.map(c => c.toUpperCase()));
  const prefOpen = prefSet.size > 0
    ? openAtTime.filter((v: any) => prefSet.has(String(v.category || '').toUpperCase()))
    : openAtTime;
  const activePool = prefOpen.length > 0 ? prefOpen : openAtTime;

  const sortedByCost = [...activePool].sort((a, b) => venueCostPerHead(a) - venueCostPerHead(b));
  const paidPool = sortedByCost.filter((v: any) => venueCostPerHead(v) > 0);
  const cheapest = paidPool[0] ?? sortedByCost[0];
  const cheapestCost = cheapest ? venueCostPerHead(cheapest) : 0;
  const medianSource = paidPool.length > 0 ? paidPool : sortedByCost;
  const medianCost = medianSource.length > 0
    ? venueCostPerHead(medianSource[Math.floor(medianSource.length / 2)])
    : 0;

  if (cheapest && cheapestCost > perHeadBudget * 1.10) {
    return `Cheapest matching open spot near ${area.name} at ${effectiveOutingTime} is ${cheapest.name} (~₹${cheapestCost}/head), above your ₹${perHeadBudget}/head budget. Raise budget to ₹${cheapestCost}+ or pick another area.`;
  }

  const openCats = formatCategoryList(openAtTime.map((v: any) => String(v.category || '')));
  const tagNote = tags.length > 0 ? ` matching tags [${tags.join(', ')}]` : '';
  return `Found ${openAtTime.length} open spot${openAtTime.length === 1 ? '' : 's'} in ${area.name} at ${effectiveOutingTime} (${openCats})${tagNote}, with paid venues starting around ₹${cheapestCost}/head (median ₹${medianCost}/head), but none formed a valid schedule within ₹${perHeadBudget}/head at that hour. Raise your budget slightly or pick a different time.`;
}

export const quickPlanService = {
  /**
   * Quick Plan: the user already knows where they want to go. Generates
   * complete itineraries centred on a single chosen area or venue using the
   * SAME planning engine as the group planner — every suggested stop stays
   * within the selected locality. Nothing is persisted; results live in
   * memory until the user saves one.
   */
  async generate(userId: string, input: QuickPlanInput): Promise<QuickPlanResult> {
    if (!input.location?.trim()) throw new ValidationError('Enter a location.');
    if (!input.headcount || input.headcount < 1 || input.headcount > 20) {
      throw new ValidationError('Headcount must be between 1 and 20.');
    }
    if (!input.budget || input.budget < 50) throw new ValidationError('Enter a valid budget.');

    const resolved = await resolveLocation(input);
    const { area } = resolved;
    const effectiveOutingTime = input.outingTime || getDefaultMumbaiOutingTime();
    const effectiveOutingDate = input.outingDate || getDefaultMumbaiOutingDate();

    // Preflight viability: enough OPEN, hangout-worthy venues at the outing time,
    // before we pay for a full engine run.
    const areaVenues = resolved.prefetchedVenues ?? await fetchAreaVenues(area.lat, area.lng, area.radiusKm);
    const seenVenueIds = new Set<string>();
    const within = areaVenues.filter((v: any) => {
      if (v.isHidden === 1 || seenVenueIds.has(v.id)) return false;
      if (!isHangoutWorthyCandidate({
        name: v.name,
        category: String(v.category ?? ''),
        rating: v.rating,
        reviewCount: v.reviewCount,
        address: v.address,
      })) {
        return false;
      }
      if (haversineKm({ lat: v.lat, lng: v.lng }, area) > area.radiusKm) return false;
      const zone = getVenueZone(v.lat, v.lng, v.name, v.address || '');
      if (area.name === 'Bandra' && zone === 'BKC') return false;
      if (area.allowedZoneNames && !area.allowedZoneNames.includes(zone)) return false;
      seenVenueIds.add(v.id);
      return true;
    });
    const openAtTime = within.filter((v: any) => isVenueOpenAtTime(
      String(v.category ?? ''),
      effectiveOutingTime,
      v.openingHoursJson,
      effectiveOutingDate,
    ));
    if (openAtTime.length < MIN_VIABLE_VENUES) {
      if (within.length === 0) {
        throw new ValidationError(
          `No hangout venues found within ${area.radiusKm}km of ${area.name}. ` +
          `Try a nearby hub or switch to Neighbourhood mode.`
        );
      }
      throw new ValidationError(
        `Found ${within.length} hangout spot${within.length === 1 ? '' : 's'} near ${area.name}, ` +
        `but none are open at ${effectiveOutingTime}. Try an earlier or later start time.`
      );
    }

    const perHeadBudget = normalizeBudget(input.budget, input.perPerson, input.headcount);
    const groupType = inferGroupType(input.tags, input.headcount);
    const preferredCategories = mapTagsToCategories(input.tags);
    const vibes = mapTagsToVibes(input.tags);

    // Strict intent mapping: require matching category for explicit tags
    const requiredPreferences: string[] = [];
    const lowerTags = input.tags.map(t => t.toLowerCase().trim());
    if (lowerTags.includes('culture')) requiredPreferences.push('MUSEUM', 'ART_GALLERY');
    if (lowerTags.includes('outdoors')) requiredPreferences.push('PARK');
    if (lowerTags.includes('games') || lowerTags.includes('adventure')) requiredPreferences.push('ARCADE', 'BOWLING', 'ESCAPE_ROOM');
    if (lowerTags.includes('comedy')) requiredPreferences.push('COMEDY');
    if (lowerTags.includes('music') || lowerTags.includes('live music')) requiredPreferences.push('LIVE_MUSIC');

    const quickId = `quick_${typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : require('crypto').randomUUID()}`;

    const groupData = {
      id: quickId,
      name: `Quick Plan — ${area.name}`,
      groupType,
      vibes: JSON.stringify(vibes),
      status: 'READY_TO_GENERATE',
      outingDate: effectiveOutingDate,
      outingTime: effectiveOutingTime,
      generationOptions: null,
      activity: null,
      outingType: null,
      outingIntent: undefined,
      requiredPreferences,
    };

    const presentMembers = Array.from({ length: input.headcount }, (_, i) => ({
      userId: i === 0 ? userId : `${quickId}_m${i}`,
      clerkId: null,
      name: i === 0 ? 'You' : `Guest ${i}`,
      role: i === 0 ? 'ADMIN' : 'MEMBER',
      isPresent: 1,
      vibes: null,
    }));

    // One location row PER member — the engine defaults members missing from
    // presentLocations to the Mumbai centroid, which would break the lock.
    const presentLocations = presentMembers.map(m => ({
      userId: m.userId,
      lat: area.lat,
      lng: area.lng,
      locationName: area.name,
    }));

    const budgetSummary = {
      min: perHeadBudget,
      avg: perHeadBudget,
      max: perHeadBudget,
      total: perHeadBudget * input.headcount,
      submittedCount: input.headcount,
      totalMembers: input.headcount,
    };

    const plans = await executePlanningEngineForEval(
      groupData,
      presentMembers,
      budgetSummary,
      presentLocations,
      preferredCategories,
      vibes,
      [], // history
      perHeadBudget,
      [], // options
      area,
      resolved.requiredVenueId,
      input.seed,
    );

    if (!plans || plans.length === 0) {
      throw new ValidationError(
        buildQuickPlanFailureMessage({
          area,
          mode: input.mode,
          perHeadBudget,
          effectiveOutingTime,
          tags: input.tags,
          preferredCategories,
          requiredPreferences,
          within,
          openAtTime,
          requiredVenueId: resolved.requiredVenueId,
          requiredVenueName: resolved.requiredVenueName,
        })
      );
    }

    // Enrich consecutive inter-stop legs via Ola Maps Directions (or Mumbai fallback) in one batch.
    const legSpecs: Array<{
      planIdx: number;
      slotIdx: number;
      from: { lat: number; lng: number };
      to: { lat: number; lng: number };
      outingTime?: string;
    }> = [];
    plans.forEach((plan: any, pIdx: number) => {
      const slots = (plan.slots || [])
        .slice()
        .sort((a: any, b: any) => (a.slotOrder ?? a.order ?? 0) - (b.slotOrder ?? b.order ?? 0));
      for (let sIdx = 0; sIdx < slots.length - 1; sIdx++) {
        const cur = slots[sIdx];
        const nxt = slots[sIdx + 1];
        if (Number.isFinite(cur?.lat) && Number.isFinite(cur?.lng) && Number.isFinite(nxt?.lat) && Number.isFinite(nxt?.lng)) {
          legSpecs.push({
            planIdx: pIdx,
            slotIdx: sIdx,
            from: { lat: cur.lat, lng: cur.lng },
            to: { lat: nxt.lat, lng: nxt.lng },
            outingTime: cur.arrivalTime || input.outingTime,
          });
        }
      }
    });

    if (legSpecs.length > 0) {
      const legResults = await getDirectionsForLegs(
        legSpecs.map((spec) => ({
          from: spec.from,
          to: spec.to,
          outingTime: spec.outingTime,
          headcount: input.headcount,
        }))
      );
      legSpecs.forEach((spec, idx) => {
        const dir = legResults[idx];
        const plan = plans[spec.planIdx];
        const slots = (plan.slots || [])
          .slice()
          .sort((a: any, b: any) => (a.slotOrder ?? a.order ?? 0) - (b.slotOrder ?? b.order ?? 0));
        const cur = slots[spec.slotIdx];
        if (cur && dir) {
          cur.travelToNextMinutes = dir.durationMinutes;
          cur.travelToNextDistanceKm = dir.distanceKm;
          cur.travelToNextMode = dir.mode;
          cur.travelToNextCost = dir.estimatedCostPerHead;
          cur.travelToNextRouteSummary = dir.routeSummary;
          cur.travelToNextPath = dir.path;
          cur.travelProvider = dir.provider;
        }
      });

      plans.forEach((plan: any) => {
        const slots = plan.slots || [];
        let totalTravelMin = 0;
        let totalTravelKm = 0;
        let usedOla = false;
        for (let i = 0; i < slots.length - 1; i++) {
          const leg = slots[i];
          totalTravelMin += Number(leg.travelToNextMinutes || 0);
          totalTravelKm += Number(leg.travelToNextDistanceKm || 0);
          if (leg.travelProvider === 'ola') usedOla = true;
        }
        plan.totalTravelMinutes = totalTravelMin;
        plan.totalTravelDistanceKm = Math.round(totalTravelKm * 100) / 100;
        plan.travelProvider = usedOla ? 'ola' : 'estimated';
        plan.totalDurationMinutes = slots.reduce(
          (sum: number, s: any, sIdx: number) => sum + Number(s.durationMinutes || 0) + (sIdx < slots.length - 1 ? Number(s.travelToNextMinutes || 0) : 0),
          0
        );
      });
    }

    return {
      plans,
      planningArea: area,
      requiredVenueMatched: resolved.requiredVenueMatched,
      requiredVenueName: resolved.requiredVenueName,
    };
  },
};

export type QuickPlanService = typeof quickPlanService;
