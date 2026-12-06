import 'server-only';
import { estimateMumbaiCorridorTravel, type LatLng } from '../algorithms/zoneSelection';
import { isHangoutApiConfigured, hangoutApi } from '../cloudflare/hangoutApi';

export type TravelLegMode = 'WALK' | 'AUTO' | 'TRAIN' | 'CAB';

export interface DirectionLegInput {
  from: LatLng;
  to: LatLng;
  outingTime?: string | null;
  headcount?: number;
}

export interface DirectionLegResult {
  durationMinutes: number;
  distanceKm: number;
  mode: TravelLegMode;
  estimatedCostPerHead: number;
  routeSummary: string;
  path: [number, number][]; // [lng, lat] pairs for MapLibre LineString
  provider: 'ola' | 'estimated';
  breakdown?: {
    walkMin: number;
    autoMin: number;
    trainMin: number;
  };
}

/** Decode standard Google/Ola encoded polyline-5 string into [lng, lat] pairs. */
export function decodePolyline5(encoded: string): [number, number][] {
  const coords: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    coords.push([Number((lng / 1e5).toFixed(5)), Number((lat / 1e5).toFixed(5))]);
  }

  return coords;
}

export function estimateMumbaiLegTravel(input: DirectionLegInput): DirectionLegResult {
  const breakdown = estimateMumbaiCorridorTravel(input.from, input.to, input.outingTime);
  const headcount = Math.max(1, input.headcount ?? 2);
  const roadDistanceKm = Math.max(0.15, breakdown.distanceKm);
  const durationMinutes = Math.max(2, breakdown.totalTime);
  const mode: TravelLegMode = breakdown.trainTime > 0 ? 'TRAIN' : breakdown.autoTime > 0 ? 'AUTO' : 'WALK';
  const estimatedCostPerHead = mode === 'WALK'
    ? 0
    : mode === 'TRAIN'
      ? Math.ceil(breakdown.trainCost + breakdown.autoCost / Math.min(3, headcount))
      : Math.ceil(breakdown.totalCost / Math.min(3, headcount));

  const routeSummary =
    mode === 'WALK'
      ? `Walk ${roadDistanceKm.toFixed(1)} km (~${durationMinutes} min)`
      : mode === 'AUTO'
        ? `Auto / Cab ${roadDistanceKm.toFixed(1)} km (~${durationMinutes} min)`
        : `Auto + Local Train ${roadDistanceKm.toFixed(1)} km (~${durationMinutes} min)`;

  return {
    durationMinutes,
    distanceKm: roadDistanceKm,
    mode,
    estimatedCostPerHead,
    routeSummary,
    path: [
      [Number(input.from.lng.toFixed(5)), Number(input.from.lat.toFixed(5))],
      [Number(input.to.lng.toFixed(5)), Number(input.to.lat.toFixed(5))],
    ],
    provider: 'estimated',
    breakdown: {
      walkMin: breakdown.walkingTime,
      autoMin: breakdown.autoTime,
      trainMin: breakdown.trainTime,
    },
  };
}

/**
 * Fetch road/walk directions for a batch of legs via Cloudflare Worker (/internal/maps/directions)
 * when Worker API is configured, or directly via local OLA_MAPS_API_KEY if set.
 * Always falls back cleanly to Mumbai travel estimation on error/quota/invalid key.
 */
export async function getDirectionsForLegs(
  legs: DirectionLegInput[]
): Promise<DirectionLegResult[]> {
  if (!legs.length) return [];
  const fallbacks = legs.map((leg) => estimateMumbaiLegTravel(leg));

  // Build request modes based on Mumbai distance: short <= 1.1km uses walking, longer uses driving.
  const requestLegs = legs.slice(0, 12).map((leg, i) => ({
    from: leg.from,
    to: leg.to,
    mode: (fallbacks[i].distanceKm <= 1.1 ? 'walking' : 'driving') as 'walking' | 'driving',
  }));

  try {
    let remoteResults: Array<{
      ok: boolean;
      durationMinutes?: number;
      distanceKm?: number;
      routeSummary?: string;
      polyline?: string;
    }> | null = null;

    if (isHangoutApiConfigured()) {
      const res = await hangoutApi<any>('/internal/maps/directions', {
        method: 'POST',
        body: { legs: requestLegs },
        timeoutMs: 3200,
      });
      if (res?.success && Array.isArray(res.data?.results)) {
        remoteResults = res.data.results;
      }
    } else if (process.env.OLA_MAPS_API_KEY) {
      const apiKey = process.env.OLA_MAPS_API_KEY;
      remoteResults = await Promise.all(
        requestLegs.map(async (leg) => {
          try {
            const url = `https://api.olamaps.io/routing/v1/directions?origin=${leg.from.lat},${leg.from.lng}&destination=${leg.to.lat},${leg.to.lng}&mode=${leg.mode}&api_key=${encodeURIComponent(apiKey)}`;
            const res = await fetch(url, {
              method: 'POST',
              headers: {
                'X-Request-Id': typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
                'Referer': 'http://localhost:3000/',
                'Origin': 'http://localhost:3000',
              },
              signal: AbortSignal.timeout(2500),
            });
            if (!res.ok) return { ok: false };
            const data = (await res.json()) as any;
            const route = data?.routes?.[0];
            const rLeg = route?.legs?.[0];
            const distMeters = Number(rLeg?.distance ?? 0);
            const durSeconds = Number(rLeg?.duration ?? 0);
            if (!Number.isFinite(distMeters) || distMeters <= 0 || !Number.isFinite(durSeconds) || durSeconds <= 0) {
              return { ok: false };
            }
            return {
              ok: true,
              distanceKm: Math.round((distMeters / 1000) * 100) / 100,
              durationMinutes: Math.max(1, Math.round(durSeconds / 60)),
              routeSummary: typeof route?.summary === 'string' ? route.summary : '',
              polyline: typeof route?.overview_polyline === 'string' ? route.overview_polyline : undefined,
            };
          } catch {
            return { ok: false };
          }
        })
      );
    }

    if (!remoteResults) return fallbacks;

    return legs.map((leg, i) => {
      const fb = fallbacks[i];
      const live = remoteResults?.[i];
      if (!live?.ok || !live.distanceKm || !live.durationMinutes) {
        return fb;
      }
      const distKm = live.distanceKm;
      const headcount = Math.max(1, leg.headcount ?? 2);
      const mode: TravelLegMode = requestLegs[i]?.mode === 'walking'
        ? 'WALK'
        : distKm >= 7.0
          ? 'TRAIN'
          : 'AUTO';
      const estimatedCostPerHead = mode === 'WALK'
        ? 0
        : mode === 'TRAIN'
          ? Math.ceil(15 + 26 / Math.min(3, headcount))
          : Math.ceil(Math.round(26 + Math.max(0, distKm - 1.5) * 17) / Math.min(3, headcount));
      const path = live.polyline ? decodePolyline5(live.polyline) : fb.path;

      return {
        durationMinutes: live.durationMinutes,
        distanceKm: distKm,
        mode,
        estimatedCostPerHead,
        routeSummary: live.routeSummary
          ? `Via ${live.routeSummary} · ${distKm.toFixed(1)} km (~${live.durationMinutes} min)`
          : `${mode === 'WALK' ? 'Walk' : 'Auto / Cab'} ${distKm.toFixed(1)} km (~${live.durationMinutes} min)`,
        path: path.length >= 2 ? path : fb.path,
        provider: 'ola',
        breakdown: fb.breakdown,
      };
    });
  } catch {
    return fallbacks;
  }
}
