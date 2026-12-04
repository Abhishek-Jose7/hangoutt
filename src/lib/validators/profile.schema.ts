import { z } from 'zod';

export const venueCategoryEnum = z.enum([
  'CAFE',
  'RESTAURANT',
  'PARK',
  'ARCADE',
  'BOWLING',
  'ESCAPE_ROOM',
  'MOVIE',
  'MALL',
  'DESSERT',
  'SPORTS',
  'MUSEUM',
  'ART_GALLERY',
  'WORKSHOP',
  'POTTERY',
  'PAINTING',
  'COMEDY',
  'LIVE_MUSIC'
]);

export const updateProfileSchema = z.object({
  name: z.string()
    .min(2, 'Name must be at least 2 characters')
    .max(80, 'Name must not exceed 80 characters')
    .optional()
    .transform(val => val?.trim()),
  preferredBudgetMin: z.number().int().min(0).max(500000).optional(),
  preferredBudgetMax: z.number().int().min(0).max(500000).optional(),
  preferredTravelRadiusKm: z.number().int().min(1).max(50).optional(),
  favoriteActivities: z.array(venueCategoryEnum)
    .optional(),
});

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
