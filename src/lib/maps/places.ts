import 'server-only';
import type { VenueCategory } from '../types/planner.types';
import { getCategoryImageUrl } from '../utils/categoryImages';

/**
 * Maps photo/search calls are intentionally disabled.
 * Venue discovery and imagery come from sourced web imports and catalog rows.
 * Keep these compatibility functions so old callers fail closed without API
 * spend or opaque photo-reference tokens.
 */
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
  _lat: number,
  _lng: number,
  _category: VenueCategory,
  _radiusMeters = 3000,
): Promise<any[]> {
  void _lat;
  void _lng;
  void _category;
  void _radiusMeters;
  return [];
}

export async function getVenueDetails(_placeId: string): Promise<Record<string, never>> {
  void _placeId;
  return {};
}

export async function searchTextVenues(_query: string): Promise<any[]> {
  void _query;
  return [];
}
