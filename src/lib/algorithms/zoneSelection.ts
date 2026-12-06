import 'server-only';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface CandidateZone {
  name: string;
  lat: number;
  lng: number;
}

// Predefined candidate meetup zones — full Mumbai metropolitan area
// Western Line, Central Line, Harbour Line, Navi Mumbai, Thane
export const MUMBAI_ZONES: CandidateZone[] = [
  // South Mumbai
  { name: 'Colaba', lat: 18.9219, lng: 72.8319 },
  { name: 'Fort', lat: 18.9389, lng: 72.8354 },
  { name: 'Churchgate', lat: 18.9347, lng: 72.8263 },
  { name: 'Marine Lines', lat: 18.9455, lng: 72.8215 },
  { name: 'Mahalakshmi', lat: 18.9798, lng: 72.8167 },
  { name: 'Worli', lat: 19.0082, lng: 72.8178 },
  { name: 'Lower Parel', lat: 18.9996, lng: 72.8283 },
  { name: 'Prabhadevi', lat: 19.0073, lng: 72.8273 },
  // Central Mumbai
  { name: 'Dadar', lat: 19.0178, lng: 72.8478 },
  { name: 'Matunga', lat: 19.0292, lng: 72.8457 },
  { name: 'Sewri', lat: 19.0089, lng: 72.8600 },
  { name: 'Wadala', lat: 19.0263, lng: 72.8631 },
  { name: 'Sion', lat: 19.0453, lng: 72.8695 },
  // Western Suburbs
  { name: 'Mahim', lat: 19.0411, lng: 72.8380 },
  { name: 'Bandra', lat: 19.0596, lng: 72.8295 },
  { name: 'BKC', lat: 19.0660, lng: 72.8668 },
  { name: 'Khar', lat: 19.0717, lng: 72.8355 },
  { name: 'Santacruz', lat: 19.0824, lng: 72.8425 },
  { name: 'Juhu', lat: 19.1075, lng: 72.8263 },
  { name: 'Vile Parle', lat: 19.0990, lng: 72.8486 },
  { name: 'Andheri', lat: 19.1197, lng: 72.8464 },
  { name: 'Versova', lat: 19.1385, lng: 72.8116 },
  { name: 'Jogeshwari', lat: 19.1346, lng: 72.8456 },
  { name: 'Goregaon', lat: 19.1544, lng: 72.8482 },
  { name: 'Malad', lat: 19.1872, lng: 72.8483 },
  { name: 'Kandivali', lat: 19.2054, lng: 72.8544 },
  { name: 'Borivali', lat: 19.2290, lng: 72.8570 },
  { name: 'Dahisar', lat: 19.2618, lng: 72.8595 },
  // Eastern Suburbs (Central Line)
  { name: 'Kurla', lat: 19.0607, lng: 72.8826 },
  { name: 'Chunabhatti', lat: 19.0417, lng: 72.8888 },
  { name: 'Chembur', lat: 19.0622, lng: 72.8999 },
  { name: 'Ghatkopar', lat: 19.0860, lng: 72.9082 },
  { name: 'Vikhroli', lat: 19.1048, lng: 72.9297 },
  { name: 'Powai', lat: 19.1176, lng: 72.9060 },
  { name: 'Bhandup', lat: 19.1519, lng: 72.9396 },
  { name: 'Mulund', lat: 19.1724, lng: 72.9596 },
  { name: 'Thane', lat: 19.1980, lng: 72.9710 },
  { name: 'Bhiwandi', lat: 19.2967, lng: 73.0631 },
  { name: 'Dombivli', lat: 19.2149, lng: 73.0893 },
  { name: 'Kalyan', lat: 19.2403, lng: 73.1305 },
  { name: 'Ulhasnagar', lat: 19.2215, lng: 73.1644 },
  { name: 'Ambernath', lat: 19.2060, lng: 73.1850 },
  { name: 'Badlapur', lat: 19.1590, lng: 73.2240 },
  // Outer Western Suburbs (Mira-Bhayandar / Vasai-Virar)
  { name: 'Mira Road', lat: 19.2815, lng: 72.8559 },
  { name: 'Bhayandar', lat: 19.3120, lng: 72.8510 },
  { name: 'Vasai', lat: 19.3820, lng: 72.8320 },
  { name: 'Virar', lat: 19.4570, lng: 72.8110 },
  // Harbour Line / Navi Mumbai
  { name: 'Mankhurd', lat: 19.0683, lng: 72.9272 },
  { name: 'Vashi', lat: 19.0745, lng: 72.9978 },
  { name: 'Sanpada', lat: 19.0630, lng: 72.9998 },
  { name: 'Nerul', lat: 19.0341, lng: 73.0198 },
  { name: 'Seawoods', lat: 19.0212, lng: 73.0186 },
  { name: 'Belapur', lat: 19.0180, lng: 73.0392 },
  { name: 'Kharghar', lat: 19.0460, lng: 73.0680 },
  { name: 'Airoli', lat: 19.1505, lng: 73.0095 },
  { name: 'Panvel', lat: 18.9894, lng: 73.1175 },
];

// Haversine formula to calculate distance in km between two coordinates
export function getHaversineDistance(p1: LatLng, p2: LatLng): number {
  const R = 6371; // Earth radius in km
  const dLat = ((p2.lat - p1.lat) * Math.PI) / 180;
  const dLng = ((p2.lng - p1.lng) * Math.PI) / 180;

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((p1.lat * Math.PI) / 180) *
    Math.cos((p2.lat * Math.PI) / 180) *
    Math.sin(dLng / 2) *
    Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

type MumbaiCorridor =
  | 'SOUTH'
  | 'WESTERN_CORE'
  | 'WESTERN_NORTH'
  | 'CENTRAL_CORE'
  | 'CENTRAL_NORTH'
  | 'HARBOUR_NAVI';

export function getMumbaiCorridor(p: LatLng): MumbaiCorridor {
  if (p.lng >= 72.97 && p.lng <= 73.15 && p.lat < 19.17) return 'HARBOUR_NAVI';
  if (p.lat < 19.015 && p.lng < 72.88) return 'SOUTH';
  // Harbour/Central junctions (Kurla, Sion, Chunabhatti, Wadala) sit east of 72.862 below lat 19.09
  if (p.lng >= 72.862 && p.lat < 19.12 && !(p.lat >= 19.065 && p.lng < 72.875)) {
    return 'CENTRAL_CORE';
  }
  if (p.lng < 72.885) return p.lat >= 19.16 ? 'WESTERN_NORTH' : 'WESTERN_CORE';
  if (p.lat >= 19.12) return 'CENTRAL_NORTH';
  return 'CENTRAL_CORE';
}

export function isMumbaiCrossCorridor(a: LatLng, b: LatLng): boolean {
  const ca = getMumbaiCorridor(a);
  const cb = getMumbaiCorridor(b);
  if (ca === cb) return false;
  const pair = new Set<MumbaiCorridor>([ca, cb]);
  if (pair.has('WESTERN_NORTH') && (pair.has('HARBOUR_NAVI') || pair.has('CENTRAL_NORTH') || pair.has('CENTRAL_CORE'))) {
    return true;
  }
  if (pair.has('HARBOUR_NAVI') && pair.has('WESTERN_CORE')) {
    return true;
  }
  return false;
}

function getCorridorRouteParams(a: LatLng, b: LatLng): {
  corridorFactor: number;
  minsPerKm: number;
  interchangePenalty: number;
  extraFare: number;
  transfers: number;
} {
  const ca = getMumbaiCorridor(a);
  const cb = getMumbaiCorridor(b);
  const pair = new Set<MumbaiCorridor>([ca, cb]);

  // Direct Harbour nodes connecting to Navi Mumbai (Kurla, Chunabhatti, Chembur, Mankhurd)
  const isHarbourTrunkPoint = (p: LatLng) => p.lat <= 19.076 && p.lng >= 72.875 && p.lng < 72.97;
  // Central-Western Dual Trunk Hub (Dadar / Parel / Prabhadevi / Matunga Central trunk)
  const isCentralDualHub = (p: LatLng) => p.lat >= 18.995 && p.lat <= 19.035 && p.lng >= 72.835 && p.lng <= 72.862;
  // Harbour <-> Western junctions (Bandra, BKC, Khar, Santacruz, Dadar, Matunga, Wadala)
  const isWesternHarbourLinkPoint = (p: LatLng) => p.lat >= 19.005 && p.lat <= 19.105 && p.lng >= 72.82 && p.lng <= 72.885;
  // Thane hub for Trans-Harbour direct origin
  const isThaneHub = (p: LatLng) => Math.abs(p.lat - 19.198) < 0.03 && Math.abs(p.lng - 72.971) < 0.03;
  // Sanjay Gandhi National Park barrier (Western suburbs north of ~19.14 vs Eastern Central North / Airoli)
  const isWestNorthSGNP = (p: LatLng) => p.lat >= 19.14 && p.lng < 72.885;
  const isEastAcrossSGNP = (p: LatLng) => p.lat >= 19.115 && p.lng >= 72.92;

  // Direct trunk lines (Western, Central, Harbour direct CSMT/Kurla/Mankhurd <-> Vashi/Panvel)
  if (
    ca === cb ||
    (pair.has('WESTERN_NORTH') && (pair.has('WESTERN_CORE') || pair.has('SOUTH'))) ||
    (pair.has('WESTERN_CORE') && pair.has('SOUTH')) ||
    (pair.has('CENTRAL_NORTH') && (pair.has('CENTRAL_CORE') || pair.has('SOUTH'))) ||
    (pair.has('CENTRAL_CORE') && pair.has('SOUTH')) ||
    ((isCentralDualHub(a) && (cb === 'CENTRAL_CORE' || cb === 'CENTRAL_NORTH')) ||
      (isCentralDualHub(b) && (ca === 'CENTRAL_CORE' || ca === 'CENTRAL_NORTH'))) ||
    (pair.has('CENTRAL_CORE') && pair.has('HARBOUR_NAVI') && (isHarbourTrunkPoint(a) || isHarbourTrunkPoint(b)))
  ) {
    const isEastSuburbanOuter = ca !== cb && pair.has('CENTRAL_NORTH') && Math.max(a.lng, b.lng) > 73.04;
    return isEastSuburbanOuter
      ? { corridorFactor: 1.24, minsPerKm: 1.5, interchangePenalty: 4, extraFare: 5, transfers: 0 }
      : { corridorFactor: 1.16, minsPerKm: 1.32, interchangePenalty: 0, extraFare: 0, transfers: 0 };
  }

  // SGNP Forest Barrier: no rail through Sanjay Gandhi National Park (e.g. Borivali <-> Bhandup/Mulund/Thane/Airoli)
  if (
    (isWestNorthSGNP(a) && isEastAcrossSGNP(b)) ||
    (isWestNorthSGNP(b) && isEastAcrossSGNP(a))
  ) {
    return { corridorFactor: 1.88, minsPerKm: 1.75, interchangePenalty: 16, extraFare: 10, transfers: 2 };
  }

  // Western Suburbs <-> Central Core via Andheri-Ghatkopar Metro Line 1 or Dadar-Kurla/Sion
  if (
    (pair.has('WESTERN_NORTH') || pair.has('WESTERN_CORE')) &&
    pair.has('CENTRAL_CORE')
  ) {
    const viaMetro1 = pair.has('WESTERN_CORE') ? 5 : 8;
    return { corridorFactor: 1.24, minsPerKm: 1.48, interchangePenalty: viaMetro1, extraFare: 10, transfers: 1 };
  }

  // Harbour / Navi Mumbai <-> Central Core (Ghatkopar/Powai/Vikhroli via Kurla or Trans-Harbour)
  if (pair.has('CENTRAL_CORE') && pair.has('HARBOUR_NAVI')) {
    return { corridorFactor: 1.20, minsPerKm: 1.42, interchangePenalty: 6, extraFare: 5, transfers: 1 };
  }

  // Harbour / Navi Mumbai <-> Bandra / Dadar / BKC / Santacruz via Wadala-Bandra branch or Kurla
  if (
    pair.has('HARBOUR_NAVI') &&
    pair.has('WESTERN_CORE') &&
    (isWesternHarbourLinkPoint(a) || isWesternHarbourLinkPoint(b))
  ) {
    return { corridorFactor: 1.24, minsPerKm: 1.46, interchangePenalty: 7, extraFare: 5, transfers: 1 };
  }

  // Harbour / South across creek to Navi Mumbai (via CSMT/Wadala + Vashi Bridge)
  if (pair.has('SOUTH') && pair.has('HARBOUR_NAVI')) {
    return { corridorFactor: 1.36, minsPerKm: 1.52, interchangePenalty: 7, extraFare: 5, transfers: 1 };
  }

  // Trans-Harbour Line connects Thane directly with Navi Mumbai (Airoli -> Panvel)
  if (pair.has('CENTRAL_NORTH') && pair.has('HARBOUR_NAVI')) {
    const directTransHarbour = isThaneHub(a) || isThaneHub(b);
    const eastDombivli = Math.max(a.lng, b.lng) > 73.04 && Math.max(a.lat, b.lat) > 19.19;
    if (eastDombivli) {
      return { corridorFactor: 1.32, minsPerKm: 1.72, interchangePenalty: 14, extraFare: 10, transfers: 1 };
    }
    return {
      corridorFactor: 1.22,
      minsPerKm: 1.48,
      interchangePenalty: directTransHarbour ? 2 : 8,
      extraFare: directTransHarbour ? 0 : 5,
      transfers: directTransHarbour ? 0 : 1,
    };
  }

  // Single junction transfer (Western Core <-> Central North e.g. Bandra <-> Thane/Mulund)
  if (pair.has('WESTERN_CORE') && pair.has('CENTRAL_NORTH')) {
    return { corridorFactor: 1.26, minsPerKm: 1.55, interchangePenalty: 9, extraFare: 5, transfers: 1 };
  }

  // Multi-line cross-corridor transfer across creek + trunk (e.g. Virar <-> Seawoods)
  if (pair.has('WESTERN_NORTH') && pair.has('HARBOUR_NAVI')) {
    return { corridorFactor: 1.34, minsPerKm: 1.92, interchangePenalty: 22, extraFare: 10, transfers: 2 };
  }
  return { corridorFactor: 1.3, minsPerKm: 1.8, interchangePenalty: 16, extraFare: 10, transfers: 2 };
}

export function estimateMumbaiCorridorTravel(from: LatLng, to: LatLng, outingTime?: string | null) {
  let isPeakTraffic = false;
  if (outingTime) {
    let hour = 12;
    const match24 = outingTime.match(/^(\d{1,2}):(\d{2})$/);
    if (match24) {
      hour = parseInt(match24[1], 10);
    } else {
      const match12 = outingTime.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
      if (match12) {
        hour = parseInt(match12[1], 10);
        const ampm = match12[3].toUpperCase();
        if (ampm === 'PM' && hour !== 12) hour += 12;
        if (ampm === 'AM' && hour === 12) hour = 0;
      }
    }
    if ((hour >= 8 && hour < 11) || (hour >= 17 && hour < 21)) {
      isPeakTraffic = true;
    }
  }

  const dist = getHaversineDistance(from, to);
  const { corridorFactor, minsPerKm, interchangePenalty, extraFare, transfers } = getCorridorRouteParams(from, to);
  const corridorDist = dist * corridorFactor;

  let walkingTime = 0;
  let autoTime = 0;
  let autoCost = 0;
  let trainTime = 0;
  let trainCost = 0;

  if (dist < 0.85) {
    // Truly walkable inner-pocket hop (<= ~1.1 km road, <= 13 mins)
    walkingTime = Math.max(2, Math.round(corridorDist * 11.5));
  } else if (dist >= 0.85 && dist < 5.5) {
    // Auto / cab leg with short kerb walk — avoids suggesting 20-30 min walks
    walkingTime = 4;
    const autoDist = Math.max(0.5, corridorDist - 0.35);
    autoTime = Math.max(4, Math.round(autoDist * (isPeakTraffic ? 4.8 : 3.4)));
    autoCost = Math.round(26 + Math.max(0, autoDist - 1.5) * 17);
  } else {
    walkingTime = 8;
    autoTime = Math.round(1.1 * (isPeakTraffic ? 4.8 : 3.4));
    autoCost = 26;
    const trainDist = Math.max(0, corridorDist - 2.2);
    trainTime = Math.round(trainDist * minsPerKm) + 8 + interchangePenalty;
    trainCost = (trainDist < 10 ? 10 : trainDist < 25 ? 15 : trainDist < 45 ? 25 : 35) + extraFare;
  }

  const totalTime = walkingTime + autoTime + trainTime;
  const totalCost = autoCost + trainCost;

  return {
    walkingTime,
    autoTime,
    autoCost,
    trainTime,
    trainCost,
    totalTime,
    totalCost,
    transfers: dist < 5.5 ? 0 : transfers,
    distanceKm: Math.round(corridorDist * 100) / 100,
  };
}

const NO_RAIL_FEEDER_ZONES = new Set(['Powai', 'Juhu', 'Versova', 'BKC', 'Bhiwandi']);

export function selectCandidateZones(memberLocations: LatLng[], outingTime?: string | null): CandidateZone[] {
  if (memberLocations.length === 0) {
    return MUMBAI_ZONES.slice(0, 4); // Default fallback
  }

  const candidatePool = MUMBAI_ZONES;

  // Detect shared rail trunk so aligned groups don't get detoured into opposite-direction corridors
  // (e.g. Kalyan + Dadar share Central trunk -> never route out to Kharghar / Vashi / Airoli).
  const memberCorridors = memberLocations.map((m) => getMumbaiCorridor(m));
  const allOnWestern = memberCorridors.every((c) => c === 'WESTERN_CORE' || c === 'WESTERN_NORTH' || c === 'SOUTH');
  const allOnCentral = memberLocations.every((m) => {
    const c = getMumbaiCorridor(m);
    const isDualCentral = m.lat >= 18.995 && m.lat <= 19.035 && m.lng >= 72.835 && m.lng <= 72.862;
    return c === 'CENTRAL_CORE' || c === 'CENTRAL_NORTH' || c === 'SOUTH' || isDualCentral;
  });
  const allOnHarbour = memberCorridors.every((c) => c === 'HARBOUR_NAVI');

  const rawMetrics = candidatePool.map((zone) => {
    const breakdowns = memberLocations.map((member) => estimateMumbaiCorridorTravel(member, zone, outingTime));
    const times = breakdowns.map((b) => b.totalTime);
    const transfersSum = breakdowns.reduce((sum, b) => sum + b.transfers, 0);
    const avgTime = times.reduce((sum, t) => sum + t, 0) / times.length;
    const maxTime = Math.max(...times);
    const minTime = Math.min(...times);
    const variance = times.reduce((sum, t) => sum + Math.pow(t - avgTime, 2), 0) / times.length;
    const stdDevTime = Math.sqrt(variance);
    const spread = maxTime - minTime;
    return { zone, avgTime, maxTime, stdDevTime, spread, transfersSum };
  });

  const bestAvgTime = Math.min(...rawMetrics.map((r) => r.avgTime));

  // Score each zone balancing commute time, spread fairness, detour from shortest path, and direct-train priority.
  const scoredZones = rawMetrics.map(({ zone, avgTime, maxTime, stdDevTime, spread, transfersSum }) => {
    const zCorridor = getMumbaiCorridor(zone);

    // Penalize unbalanced endpoints when spread > 22m (prevents Churchgate+Panvel landing in Seawoods/Belapur)
    const imbalancePenalty = memberLocations.length > 1 && spread > 22 ? (spread - 22) * 0.65 : 0;

    // Penalize zones requiring transfers or off-rail feeders (direct-train priority / min hassle)
    const feederHassle = NO_RAIL_FEEDER_ZONES.has(zone.name) ? 7 : 0;
    const transferHassle = transfersSum * 8 + feederHassle;

    // Penalize opposite-direction detours far slower than the corridor's natural median commute
    const detourPenalty = memberLocations.length > 1 ? Math.max(0, avgTime - bestAvgTime - 6) * 0.9 : 0;

    // Strong off-trunk guard when every member already sits on a shared line
    let offTrunkPenalty = 0;
    if (memberLocations.length > 1) {
      if (allOnCentral && zCorridor === 'HARBOUR_NAVI') offTrunkPenalty = 35;
      else if (allOnWestern && (zCorridor === 'CENTRAL_NORTH' || zCorridor === 'HARBOUR_NAVI')) offTrunkPenalty = 35;
      else if (allOnHarbour && zCorridor !== 'HARBOUR_NAVI') offTrunkPenalty = 25;
    }

    const penaltyScore =
      avgTime * 0.45 +
      maxTime * 0.35 +
      stdDevTime * 0.85 +
      imbalancePenalty +
      transferHassle +
      detourPenalty +
      offTrunkPenalty;

    return {
      zone,
      avgTime,
      maxTime,
      stdDevTime,
      penaltyScore,
    };
  });

  scoredZones.sort((a, b) => a.penaltyScore - b.penaltyScore);

  const count = Math.min(candidatePool.length, 20);
  return scoredZones.slice(0, count).map((item) => item.zone);
}
