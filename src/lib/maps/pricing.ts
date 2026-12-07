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
  MALL: { mandatoryCost: 0, optionalCostMin: 100, optionalCostMax: 600 },
  MOVIE: { mandatoryCost: 280, optionalCostMin: 0, optionalCostMax: 350 },
  ARCADE: { mandatoryCost: 200, optionalCostMin: 0, optionalCostMax: 450 },
  BOWLING: { mandatoryCost: 450, optionalCostMin: 0, optionalCostMax: 400 },
  SPORTS: { mandatoryCost: 250, optionalCostMin: 50, optionalCostMax: 450 },
  ESCAPE_ROOM: { mandatoryCost: 850, optionalCostMin: 0, optionalCostMax: 250 },
  COMEDY: { mandatoryCost: 399, optionalCostMin: 0, optionalCostMax: 300 },
  LIVE_MUSIC: { mandatoryCost: 499, optionalCostMin: 0, optionalCostMax: 600 },
  POTTERY: { mandatoryCost: 1000, optionalCostMin: 0, optionalCostMax: 500 },
  WORKSHOP: { mandatoryCost: 850, optionalCostMin: 0, optionalCostMax: 400 },
  PAINTING: { mandatoryCost: 850, optionalCostMin: 0, optionalCostMax: 400 },
};

const FINE_DINE_REGEX =
  /\b(fine\s*din|tasting\s*menu|taj\s+(lands|mahal\s+palace|mahal\s+tower|santacruz|president|wellington)|the\s+oberoi|cou\s*cou\s*by\s*oberoi|trident\b|the\s+westin|st\.?\s*regis|sofitel|four\s*seasons|jw\s*marriott|courtyard\s+by\s+marriott|grand\s*hyatt|the\s*leela|itc\s*maratha|itc\s*grand|sahara\s*star|masque|wasabi|yauatcha|hakkasan)\b/i;

const GASTROBAR_REGEX =
  /&\s*bar\b|\bkitchen\s*&\s*bar\b|\bcafe\s*&\s*bar\b|\bbar\s*&\s*kitchen\b|\brestro\s*-?\s*bar\b|\bgastropub\b|\btaproom\b|\bmicrobrewery\b|\bbrewery\b|\bskydeck\b|\brooftop\b.*\b(bar|lounge)\b|\bspeakeasy\b|\blounge\b|\bbutterfly\s*high\b|\bsocial\b|\bhitchki\b|\birish\s*house\b|\btap\s+resto\b|\bmansionairre\b|\b1\s*bhk\b/i;

const FIXED_BUFFET_REGEX =
  /\b(barbeque\s*nation|bbq\s*nation|absolute\s*barbec?u?es|ab'?s\s*-?\s*absolute|sigree|global\s*fusion|pirates\s*of\s*grill|flechazo)\b/i;

const QSR_CAFE_CHAIN_REGEX =
  /\b(chai\s*point|chaayos|abcoffee|mcdonald['’]?s?|burger\s*king|kfc|subway|domino['’]?s?|pizza\s*hut|cafe\s*creme|caf[eé]\s*cr[eè]me|monginis|natural\s*ice\s*cream|naturals\s*(?:ice\s*cream|now)|apsara\s*ice|gianis|havmor|merwans|udupi|shree\s*sagar|shiv\s*sagar|kailash\s*parbat)\b/i;

const MID_CAFE_CHAIN_REGEX =
  /\b(starbucks|blue\s*tokai|third\s*wave|subko|boojee|araku|di\s*bella|theobroma|le\s*15|poetry\s*by\s*love|candies|nutcracker|mockingbird|prithvi\s*cafe|aromas|smoke\s*house\s*deli|indigo\s*deli|pizzaexpress|pop\s*tates|pop\s*tate'?s)\b/i;

function roundTo25(amount: number): number {
  return Math.max(0, Math.round(amount / 25) * 25);
}

/**
 * Derive realistic LEAST spend per person (single drink/coffee/starter or shared plate)
 * vs COMFORTABLE spend per person (~full meal/drinks), keeping fixed per-person buffets
 * and ticketed activities accurate.
 */
export function computeLeastAndComfortableSpend(params: {
  name: string;
  category: VenueCategory | string;
  comfortMin: number;
  comfortMax: number;
  googleTypes?: string[] | null;
}): { optionalCostMin: number; optionalCostMax: number } {
  const cat = String(params.category || 'RESTAURANT').toUpperCase();
  const isFood = ['CAFE', 'RESTAURANT', 'DESSERT', 'FOOD_STOP'].includes(cat);
  if (!isFood || FIXED_BUFFET_REGEX.test(params.name)) {
    return {
      optionalCostMin: Math.max(0, Math.round(params.comfortMin)),
      optionalCostMax: Math.max(Math.round(params.comfortMin), Math.round(params.comfortMax)),
    };
  }

  const comfortMin = Math.max(125, Math.round(params.comfortMin));
  const comfortMax = Math.max(Math.round(params.comfortMax), Math.round(comfortMin * 1.20));
  const isFine = FINE_DINE_REGEX.test(params.name) || comfortMin >= 1400;
  const isBar = isGastroBarVenue(params.name, params.googleTypes);

  let targetMin: number;
  if (isFine) {
    targetMin = roundTo25(Math.max(950, comfortMin * 0.80));
  } else if (isBar && comfortMin >= 500) {
    targetMin = roundTo25(Math.max(450, comfortMin * 0.82));
  } else if (cat === 'DESSERT') {
    targetMin = roundTo25(Math.max(125, comfortMin * 0.82));
  } else if (cat === 'CAFE') {
    targetMin = roundTo25(Math.max(150, comfortMin * 0.82));
  } else {
    targetMin = roundTo25(Math.max(200, comfortMin * 0.82));
  }

  return {
    optionalCostMin: Math.min(targetMin, comfortMax),
    optionalCostMax: Math.max(targetMin, comfortMax),
  };
}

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
 * `optionalCostMin` = realistic least doable spend per person (1 drink/bite/shared dish);
 * `optionalCostMax` = typical comfortable full visit spend per person.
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
      const adj = computeLeastAndComfortableSpend({
        name,
        category: cat,
        comfortMin: Math.round(start),
        comfortMax: Math.round(end),
        googleTypes: params.googleTypes,
      });
      return {
        mandatoryCost: 0,
        optionalCostMin: adj.optionalCostMin,
        optionalCostMax: adj.optionalCostMax,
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
  const isFine = FINE_DINE_REGEX.test(name);
  const isBar = isGastroBarVenue(name, params.googleTypes);

  const buildFoodCost = (
    comfortMin: number,
    comfortMax: number,
    basis: EstimatedVenueCost['basis']
  ): EstimatedVenueCost => {
    const adj = computeLeastAndComfortableSpend({
      name,
      category: cat,
      comfortMin,
      comfortMax,
      googleTypes: params.googleTypes,
    });
    return { mandatoryCost: 0, ...adj, basis };
  };

  if (FIXED_BUFFET_REGEX.test(name)) {
    return { mandatoryCost: 0, optionalCostMin: 1050, optionalCostMax: 1350, basis: 'TYPE_HEURISTIC' };
  }
  if (QSR_CAFE_CHAIN_REGEX.test(name)) {
    return buildFoodCost(isDessert ? 150 : 200, isDessert ? 300 : 400, 'TYPE_HEURISTIC');
  }
  if (MID_CAFE_CHAIN_REGEX.test(name)) {
    return buildFoodCost(isBar ? 550 : 400, isBar ? 1050 : 750, 'TYPE_HEURISTIC');
  }

  // 2. Explicit Google priceLevel calibrated against real Mumbai/MMR benchmarks
  if (normalizedPl) {
    if (normalizedPl === 'VERY_EXPENSIVE' || isFine) {
      if (isDessert && !isFine) return buildFoodCost(450, 850, 'GOOGLE_PRICE_LEVEL');
      return buildFoodCost(1500, 2800, 'GOOGLE_PRICE_LEVEL');
    }
    if (normalizedPl === 'EXPENSIVE') {
      if (isBar) return buildFoodCost(950, 1550, 'GOOGLE_PRICE_LEVEL');
      if (isDessert) return buildFoodCost(350, 650, 'GOOGLE_PRICE_LEVEL');
      if (isCafe) return buildFoodCost(600, 950, 'GOOGLE_PRICE_LEVEL');
      return buildFoodCost(650, 1050, 'GOOGLE_PRICE_LEVEL');
    }
    if (normalizedPl === 'MODERATE') {
      if (isBar) return buildFoodCost(750, 1200, 'GOOGLE_PRICE_LEVEL');
      if (isDessert) return buildFoodCost(250, 450, 'GOOGLE_PRICE_LEVEL');
      if (isCafe) return buildFoodCost(350, 650, 'GOOGLE_PRICE_LEVEL');
      return buildFoodCost(450, 850, 'GOOGLE_PRICE_LEVEL');
    }
    if (normalizedPl === 'INEXPENSIVE') {
      if (isBar) return buildFoodCost(550, 900, 'GOOGLE_PRICE_LEVEL');
      if (isDessert) return buildFoodCost(150, 300, 'GOOGLE_PRICE_LEVEL');
      if (isCafe) return buildFoodCost(200, 400, 'GOOGLE_PRICE_LEVEL');
      return buildFoodCost(250, 500, 'GOOGLE_PRICE_LEVEL');
    }
  }

  // 3. Venue format fallback when priceLevel is unavailable
  if (isFine) {
    return buildFoodCost(1400, 2600, 'TYPE_HEURISTIC');
  }
  if (isBar) {
    return buildFoodCost(800, 1350, 'TYPE_HEURISTIC');
  }

  if (isDessert) return buildFoodCost(180, 400, 'CATEGORY_DEFAULT');
  if (isCafe) return buildFoodCost(300, 600, 'CATEGORY_DEFAULT');
  return buildFoodCost(400, 850, 'CATEGORY_DEFAULT');
}
