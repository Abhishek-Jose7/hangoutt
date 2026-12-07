import 'server-only';
import type { VenueCategory } from '../types/planner.types';
import { getCategoryImageUrl } from '../utils/categoryImages';
import { estimateMmrVenueCost, type EstimatedVenueCost, type GooglePriceLevel, type GooglePriceRange } from './pricing';

const PLACES_NEW_BASE = 'https://places.googleapis.com/v1';
const PRICE_FIELD_MASK =
  'id,displayName,formattedAddress,location,rating,userRatingCount,priceLevel,priceRange,primaryType,types';
const SEARCH_FIELD_MASK =
  'places.id,places.displayName,places.formattedAddress,places.location,places.rating,places.userRatingCount,places.priceLevel,places.priceRange,places.primaryType,places.types';

export interface GoogleVenueDetailsResult {
  id: string;
  place_id: string;
  name: string;
  description?: string;
  address?: string;
  formatted_address?: string;
  vicinity?: string;
  lat?: number;
  lng?: number;
  geometry?: { location: { lat: number; lng: number } };
  rating?: number;
  reviewCount?: number;
  user_ratings_total?: number;
  priceLevel?: GooglePriceLevel;
  priceRange?: GooglePriceRange | null;
  primaryType?: string;
  types?: string[];
  estimatedCost?: EstimatedVenueCost;
}

export function getCategoryFallback(category?: string): string {
  return getCategoryImageUrl(category);
}

export async function getVenueImageUrl(
  venueName: string,
  _city: string,
  category?: string,
): Promise<string> {
  return getCategoryImageUrl(category, venueName);
}

export async function searchNearbyVenues(
  lat: number,
  lng: number,
  category: VenueCategory,
  radiusMeters = 3000,
): Promise<GoogleVenueDetailsResult[]> {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) return [];

  const typeMap: Record<string, string[]> = {
    CAFE: ['cafe', 'coffee_shop'],
    RESTAURANT: ['restaurant', 'bar'],
    DESSERT: ['bakery', 'ice_cream_shop', 'dessert_shop'],
    PARK: ['park'],
    MUSEUM: ['museum'],
    ART_GALLERY: ['art_gallery'],
    MALL: ['shopping_mall'],
    MOVIE: ['movie_theater'],
    BOWLING: ['bowling_alley'],
    ARCADE: ['amusement_center', 'video_arcade'],
  };

  try {
    const res = await fetch(`${PLACES_NEW_BASE}/places:searchNearby`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': SEARCH_FIELD_MASK,
      },
      body: JSON.stringify({
        includedTypes: typeMap[category] ?? ['restaurant'],
        maxResultCount: 10,
        locationRestriction: {
          circle: { center: { latitude: lat, longitude: lng }, radius: radiusMeters },
        },
      }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.warn(`[Maps Places] searchNearby HTTP ${res.status}: ${errText.slice(0, 220)}`);
      return [];
    }
    const data = await res.json();
    return (data.places ?? []).map((p: any) => mapRawPlace(p, category));
  } catch (err: any) {
    console.warn('[Maps Places] searchNearby error:', err?.message ?? err);
    return [];
  }
}

export async function getVenueDetails(
  placeId: string,
  category: VenueCategory = 'RESTAURANT',
): Promise<GoogleVenueDetailsResult | null> {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey || !placeId) return null;

  try {
    const res = await fetch(`${PLACES_NEW_BASE}/places/${encodeURIComponent(placeId)}`, {
      headers: {
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': PRICE_FIELD_MASK,
      },
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.warn(`[Maps Places] details(${placeId}) HTTP ${res.status}: ${errText.slice(0, 220)}`);
      return null;
    }
    const p = await res.json();
    return mapRawPlace(p, category);
  } catch (err: any) {
    console.warn('[Maps Places] details error:', err?.message ?? err);
    return null;
  }
}

export async function searchTextVenues(
  query: string,
  category: VenueCategory = 'RESTAURANT',
): Promise<GoogleVenueDetailsResult[]> {
  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey || !query.trim()) return [];

  try {
    const res = await fetch(`${PLACES_NEW_BASE}/places:searchText`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': SEARCH_FIELD_MASK,
      },
      body: JSON.stringify({
        textQuery: query,
        regionCode: 'IN',
        maxResultCount: 5,
      }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.warn(`[Maps Places] searchText(${query}) HTTP ${res.status}: ${errText.slice(0, 220)}`);
      return [];
    }
    const data = await res.json();
    return (data.places ?? []).map((p: any) => mapRawPlace(p, category));
  } catch (err: any) {
    console.warn('[Maps Places] searchText error:', err?.message ?? err);
    return [];
  }
}

function mapRawPlace(p: any, category: VenueCategory): GoogleVenueDetailsResult {
  const id = String(p?.id ?? '');
  const name = String(p?.displayName?.text ?? p?.name ?? '');
  const address = p?.formattedAddress;
  const lat = p?.location?.latitude;
  const lng = p?.location?.longitude;
  const reviewCount = typeof p?.userRatingCount === 'number' ? p.userRatingCount : undefined;
  const types = Array.isArray(p?.types) ? p.types : [];
  return {
    id,
    place_id: id,
    name,
    description: name,
    address,
    formatted_address: address,
    vicinity: address,
    lat,
    lng,
    geometry: typeof lat === 'number' && typeof lng === 'number' ? { location: { lat, lng } } : undefined,
    rating: typeof p?.rating === 'number' ? p.rating : undefined,
    reviewCount,
    user_ratings_total: reviewCount,
    priceLevel: p?.priceLevel,
    priceRange: p?.priceRange ?? null,
    primaryType: p?.primaryType,
    types,
    estimatedCost: estimateMmrVenueCost({
      name,
      category,
      priceLevel: p?.priceLevel,
      priceRange: p?.priceRange ?? null,
      googleTypes: types,
    }),
  };
}
