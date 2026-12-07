'use server';

import { saveLocationSchema } from '@/lib/validators/location.schema';
import { apiResponse } from '@/lib/utils/apiResponse';
import { ValidationError } from '@/lib/errors';
import { revalidatePath } from 'next/cache';
import { ActionResponse } from '@/lib/types/api.types';
import { geocodeAddress, isWithinMumbaiRegion, reverseGeocode } from '@/lib/maps/geocoding';
import { getCurrentApiUser, hangoutApi, isHangoutApiConfigured } from '@/lib/cloudflare/hangoutApi';

export async function saveLocation(rawInput: unknown): ActionResponse<any> {
  try {
    const parsed = saveLocationSchema.safeParse(rawInput);
    if (!parsed.success) {
      throw new ValidationError('Validation failed', parsed.error.flatten());
    }

    const { groupId, locationName } = parsed.data;
    let { lat, lng } = parsed.data;
    let resolvedLocationName = locationName;

    const trimmedName = typeof resolvedLocationName === 'string' ? resolvedLocationName.trim() : '';
    const hasCoords = lat !== undefined && lat !== null && lng !== undefined && lng !== null;

    // Prevent legacy Dadar / generic Mumbai defaults or stale out-of-MMR coords (e.g. 12.9348, 77.6189)
    // from overriding a valid typed MMR locality name such as "Borivali, Mumbai" or "Virar".
    const isDadarDefault =
      hasCoords &&
      Math.abs(lat! - 19.0178) < 0.0005 &&
      Math.abs(lng! - 72.8478) < 0.0005 &&
      trimmedName.length > 0 &&
      !/dadar/i.test(trimmedName);

    const isMumbaiGenericDefault =
      hasCoords &&
      Math.abs(lat! - 19.0760) < 0.0005 &&
      Math.abs(lng! - 72.8777) < 0.0005 &&
      trimmedName.length > 0 &&
      !/^mumbai(\s*,\s*(maharashtra|india))*$/i.test(trimmedName);

    const isStaleOutOfMmrWithName =
      hasCoords &&
      !isWithinMumbaiRegion(lat!, lng!) &&
      trimmedName.length > 0 &&
      !/^-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?$/.test(trimmedName);

    if (trimmedName.length > 0 && (!hasCoords || isDadarDefault || isMumbaiGenericDefault || isStaleOutOfMmrWithName)) {
      const geocoded = await geocodeAddress(trimmedName);
      lat = geocoded.lat;
      lng = geocoded.lng;
      resolvedLocationName = geocoded.formattedAddress;
    } else if (hasCoords && trimmedName.length === 0) {
      resolvedLocationName = await reverseGeocode(lat!, lng!);
    }

    if (lat === undefined || lat === null || lng === undefined || lng === null || !isWithinMumbaiRegion(lat, lng)) {
      throw new ValidationError(
        'Hangoutt supports localities across Mumbai, Navi Mumbai, Thane, Kalyan-Dombivli, Vasai-Virar & Panvel. Please enter a valid MMR station or neighbourhood.'
      );
    }

    if (isHangoutApiConfigured()) {
      const user = await getCurrentApiUser();
      const location = await hangoutApi<any>(`/groups/${groupId}/location`, {
        method: 'POST',
        body: {
          clerkId: user.clerkId,
          lat,
          lng,
          locationName: resolvedLocationName,
        },
      });

      revalidatePath(`/groups/${groupId}`);
      return location;
    }

    const { getCurrentUser } = await import('@/lib/auth/getCurrentUser');
    const user = await getCurrentUser();
    const { locationService } = await import('@/lib/services/location.service');
    const location = await locationService.saveLocation(user.id, groupId, lat, lng, resolvedLocationName);

    revalidatePath(`/groups/${groupId}`);
    return apiResponse.success(location);
  } catch (err) {
    return apiResponse.error(err);
  }
}

export async function updateLocation(rawInput: unknown): ActionResponse<any> {
  return saveLocation(rawInput);
}

export async function reverseGeocodeAction(lat: number, lng: number): ActionResponse<{ name: string; lat: number; lng: number }> {
  try {
    if (isHangoutApiConfigured()) {
      await getCurrentApiUser();
    } else {
      const { getCurrentUser } = await import('@/lib/auth/getCurrentUser');
      await getCurrentUser();
    }
    const { isWithinMumbaiRegion, getNearestStation } = await import('@/lib/maps/geocoding');
    if (!isWithinMumbaiRegion(lat, lng)) {
      throw new ValidationError('Selected coordinates are outside the Mumbai Metropolitan Region (MMR).');
    }
    const nearest = getNearestStation(lat, lng);
    return apiResponse.success({
      name: nearest.name,
      lat: nearest.lat,
      lng: nearest.lng,
    });
  } catch (err) {
    return apiResponse.error(err);
  }
}
