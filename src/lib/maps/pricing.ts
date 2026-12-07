import type { VenueCategory } from '../types/planner.types';

export type GooglePriceLevel =
  | 'PRICE_LEVEL_FREE'
  | 'PRICE_LEVEL_INEXPENSIVE'
  | 'PRICE_LEVEL_MODERATE'
  | 'PRICE_LEVEL_EXPENSIVE'
  | 'PRICE_LEVEL_VERY_EXPENSIVE'
  | number
  | null
  | undefined;

export interface GooglePriceRange {
  startPrice?: { currencyCode?: string; units?: string | number };
  endPrice?: { currencyCode?: string; units?: string | number };
}

export interface EstimatedVenueCost {
  mandatoryCost: number;
  optionalCostMin: number;
  optionalCostMax: number;
  basis: 'GOOGLE_PRICE_RANGE' | 'GOOGLE_PRICE_LEVEL' | 'DISTRICT_PRICE_FOR_TWO' | 'TYPE_HEURISTIC' | 'CATEGORY_DEFAULT';
}

const NON_FOOD_DEFAULTS: Record<string, { mandatoryCost: number; optionalCostMin: number; optionalCostMax: number }> = {
  PARK: { mandatoryCost: 0, optionalCostMin: 0, optionalCostMax: 0 },
  ART_GALLERY: { mandatoryCost: 0, optionalCostMin: 0, optionalCostMax: 250 },
  MUSEUM: { mandatoryCost: 150, optionalCostMin: 0, optionalCostMax: 100 },
  MALL: { mandatoryCost: 0, optionalCostMin: 150, optionalCostMax: 600 },
  MOVIE: { mandatoryCost: 350, optionalCostMin: 0, optionalCostMax: 250 },
  ARCADE: { mandatoryCost: 250, optionalCostMin: 100, optionalCostMax: 350 },
  BOWLING: { mandatoryCost: 600, optionalCostMin: 100, optionalCostMax: 300 },
  SPORTS: { mandatoryCost: 350, optionalCostMin: 100, optionalCostMax: 450 },
  ESCAPE_ROOM: { mandatoryCost: 850, optionalCostMin: 0, optionalCostMax: 250 },
  COMEDY: { mandatoryCost: 399, optionalCostMin: 0, optionalCostMax: 300 },
  LIVE_MUSIC: { mandatoryCost: 499, optionalCostMin: 150, optionalCostMax: 500 },
  POTTERY: { mandatoryCost: 1000, optionalCostMin: 0, optionalCostMax: 500 },
  WORKSHOP: { mandatoryCost: 850, optionalCostMin: 0, optionalCostMax: 400 },
  PAINTING: { mandatoryCost: 850, optionalCostMin: 0, optionalCostMax: 400 },
};

const FINE_DINE_REGEX =
  /\b(fine\s*din|tasting\s*menu|taj\s+(lands|mahal\s+palace|mahal\s+tower|santacruz|president|wellington)|the\s+oberoi|cou\s*cou\s*by\s*oberoi|trident\b|the\s+westin|st\.?\s*regis|sofitel|four\s*seasons|jw\s*marriott|courtyard\s+by\s+marriott|grand\s*hyatt|the\s*leela|itc\s*maratha|itc\s*grand|sahara\s*star|masque|wasabi|yauatcha|hakkasan)\b/i;

const GASTROBAR_REGEX =
  /&\s*bar\b|\bkitchen\s*&\s*bar\b|\bcafe\s*&\s*bar\b|\bbar\s*&\s*kitchen\b|\brestro\s*-?\s*bar\b|\bresto\s*-?\s*bar\b|\bgastropub\b|\btaproom\b|\bmicrobrewery\b|\bbrewery\b|\bskydeck\b|\brooftop\b.*\b(bar|lounge)\b|\bspeakeasy\b|\blounge\b|\bbutterfly\s*high\b|\bsocial\b|\bhitchki\b|\birish\s*house\b|\btap\s+resto\b|\bmansionairre\b|\b1\s*bhk\b/i;

const QSR_CAFE_CHAIN_REGEX =
  /\b(chai\s*point|chaayos|abcoffee|mcdonald['’]?s?|burger\s*king|kfc|subway|domino['’]?s?|pizza\s*hut|cafe\s*creme|caf[eé]\s*cr[eè]me|monginis|natural\s*ice\s*cream|naturals\s*(?:ice\s*cream|now)|apsara\s*ice|gianis|havmor|merwans|udupi|shree\s*sagar|shiv\s*sagar|kailash\s*parbat)\b/i;

const MID_CAFE_CHAIN_REGEX =
  /\b(starbucks|blue\s*tokai|third\s*wave|subko|boojee|araku|di\s*bella|theobroma|le\s*15|poetry\s*by\s*love|candies|nutcracker|mockingbird|prithvi\s*cafe|aromas|smoke\s*house\s*deli|indigo\s*deli|pizzaexpress|pop\s*tates)\b/i;

export function isGastroBarVenue(name: string, googleTypes?: string[] | null): boolean {
  if (GASTROBAR_REGEX.test(name)) return true;
  if (Array.isArray(googleTypes)) {
    const barTypes = new Set(['bar', 'pub', 'night_club', 'wine_bar', 'cocktail_bar', 'bar_and_grill', 'sports_bar']);
    if (googleTypes.some((t) => barTypes.has(String(t).toLowerCase()))) return true;
  }
  return false;
}

function normalizePriceLevel(raw: GooglePriceLevel): 'FREE' | 'INEXPENSIVE' | 'MODERATE' | 'EXPENSIVE' | 'VERY_EXPENSIVE' | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    if (raw <= 0) return 'FREE';
    if (raw === 1) return 'INEXPENSIVE';
    if (raw === 2) return 'MODERATE';
    if (raw === 3) return 'EXPENSIVE';
    return 'VERY_EXPENSIVE';
  }
  const s = String(raw).toUpperCase().trim();
  if (s === 'PRICE_LEVEL_FREE' || s === '0') return 'FREE';
  if (s === 'PRICE_LEVEL_INEXPENSIVE' || s === '1') return 'INEXPENSIVE';
  if (s === 'PRICE_LEVEL_MODERATE' || s === '2') return 'MODERATE';
  if (s === 'PRICE_LEVEL_EXPENSIVE' || s === '3') return 'EXPENSIVE';
  if (s === 'PRICE_LEVEL_VERY_EXPENSIVE' || s === '4') return 'VERY_EXPENSIVE';
  return null;
}

/**
 * Derive honest per-person INR cost bounds for Mumbai / MMR venues using
 * Google Places `priceRange` / `priceLevel`, category, and venue format.
 */
export function estimateMmrVenueCost(params: {
  name: string;
  category: VenueCategory | string;
  priceLevel?: GooglePriceLevel;
  priceRange?: GooglePriceRange | null;
  googleTypes?: string[] | null;
}): EstimatedVenueCost {
  const cat = String(params.category || 'RESTAURANT').toUpperCase();
  const name = String(params.name || '');

  // 1. Live Google Places priceRange (INR reported per person on Google Maps)
  if (params.priceRange?.startPrice?.units !== undefined) {
    const start = Number(params.priceRange.startPrice.units);
    const endRaw = params.priceRange.endPrice?.units !== undefined ? Number(params.priceRange.endPrice.units) : NaN;
    if (Number.isFinite(start) && start > 0) {
      const end = Number.isFinite(endRaw) && endRaw >= start ? endRaw : Math.round(start * 1.45);
      return {
        mandatoryCost: 0,
        optionalCostMin: Math.round(start),
        optionalCostMax: Math.round(end),
        basis: 'GOOGLE_PRICE_RANGE',
      };
    }
  }

  // Non-food anchors keep category pricing unless Google explicitly marks FREE
  const normalizedPl = normalizePriceLevel(params.priceLevel);
  if (normalizedPl === 'FREE' && ['PARK', 'ART_GALLERY'].includes(cat)) {
    return { mandatoryCost: 0, optionalCostMin: 0, optionalCostMax: 0, basis: 'GOOGLE_PRICE_LEVEL' };
  }
  if (NON_FOOD_DEFAULTS[cat]) {
    return { ...NON_FOOD_DEFAULTS[cat], basis: 'CATEGORY_DEFAULT' };
  }

  const isDessert = cat === 'DESSERT';
  const isCafe = cat === 'CAFE';

  if (QSR_CAFE_CHAIN_REGEX.test(name)) {
    return { mandatoryCost: 0, optionalCostMin: isDessert ? 150 : 200, optionalCostMax: isDessert ? 300 : 400, basis: 'TYPE_HEURISTIC' };
  }
  if (MID_CAFE_CHAIN_REGEX.test(name)) {
    return { mandatoryCost: 0, optionalCostMin: 400, optionalCostMax: 750, basis: 'TYPE_HEURISTIC' };
  }

  const isFine = FINE_DINE_REGEX.test(name);
  const isBar = isGastroBarVenue(name, params.googleTypes);

  // 2. Explicit Google priceLevel calibrated against real Mumbai/MMR benchmarks
  if (normalizedPl) {
    if (normalizedPl === 'VERY_EXPENSIVE' || isFine) {
      if (isDessert && !isFine) return { mandatoryCost: 0, optionalCostMin: 450, optionalCostMax: 850, basis: 'GOOGLE_PRICE_LEVEL' };
      return { mandatoryCost: 0, optionalCostMin: 1500, optionalCostMax: 2800, basis: 'GOOGLE_PRICE_LEVEL' };
    }
    if (normalizedPl === 'EXPENSIVE') {
      if (isBar) return { mandatoryCost: 0, optionalCostMin: 950, optionalCostMax: 1550, basis: 'GOOGLE_PRICE_LEVEL' };
      if (isDessert) return { mandatoryCost: 0, optionalCostMin: 350, optionalCostMax: 650, basis: 'GOOGLE_PRICE_LEVEL' };
      if (isCafe) return { mandatoryCost: 0, optionalCostMin: 600, optionalCostMax: 950, basis: 'GOOGLE_PRICE_LEVEL' };
      return { mandatoryCost: 0, optionalCostMin: 650, optionalCostMax: 1050, basis: 'GOOGLE_PRICE_LEVEL' };
    }
    if (normalizedPl === 'MODERATE') {
      if (isBar) return { mandatoryCost: 0, optionalCostMin: 750, optionalCostMax: 1200, basis: 'GOOGLE_PRICE_LEVEL' };
      if (isDessert) return { mandatoryCost: 0, optionalCostMin: 250, optionalCostMax: 450, basis: 'GOOGLE_PRICE_LEVEL' };
      if (isCafe) return { mandatoryCost: 0, optionalCostMin: 350, optionalCostMax: 650, basis: 'GOOGLE_PRICE_LEVEL' };
      return { mandatoryCost: 0, optionalCostMin: 450, optionalCostMax: 850, basis: 'GOOGLE_PRICE_LEVEL' };
    }
    if (normalizedPl === 'INEXPENSIVE') {
      if (isBar) return { mandatoryCost: 0, optionalCostMin: 550, optionalCostMax: 900, basis: 'GOOGLE_PRICE_LEVEL' };
      if (isDessert) return { mandatoryCost: 0, optionalCostMin: 150, optionalCostMax: 300, basis: 'GOOGLE_PRICE_LEVEL' };
      if (isCafe) return { mandatoryCost: 0, optionalCostMin: 200, optionalCostMax: 400, basis: 'GOOGLE_PRICE_LEVEL' };
      return { mandatoryCost: 0, optionalCostMin: 250, optionalCostMax: 500, basis: 'GOOGLE_PRICE_LEVEL' };
    }
  }

  // 3. Venue format fallback when priceLevel is unavailable
  if (isFine) {
    return { mandatoryCost: 0, optionalCostMin: 1400, optionalCostMax: 2600, basis: 'TYPE_HEURISTIC' };
  }
  if (isBar) {
    return { mandatoryCost: 0, optionalCostMin: 800, optionalCostMax: 1350, basis: 'TYPE_HEURISTIC' };
  }

  if (isDessert) return { mandatoryCost: 0, optionalCostMin: 180, optionalCostMax: 400, basis: 'CATEGORY_DEFAULT' };
  if (isCafe) return { mandatoryCost: 0, optionalCostMin: 300, optionalCostMax: 600, basis: 'CATEGORY_DEFAULT' };
  return { mandatoryCost: 0, optionalCostMin: 400, optionalCostMax: 850, basis: 'CATEGORY_DEFAULT' };
}
