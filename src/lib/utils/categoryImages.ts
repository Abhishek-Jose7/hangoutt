const FALLBACK_CAFE_IMAGES = [
  'https://images.unsplash.com/photo-1498804103079-a6351b050096?w=600&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1501339847302-ac426a4a7cbb?w=600&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1442512595331-e89e73853f31?w=600&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1495474472287-4d71bcdd2085?w=600&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1554118811-1e0d58224f24?w=600&auto=format&fit=crop&q=80',
];

const FALLBACK_RESTAURANT_IMAGES = [
  'https://images.unsplash.com/photo-1552566626-52f8b828add9?w=600&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=600&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1544025162-d76694265947?w=600&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1537047902294-62a40c20a6ae?w=600&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1559339352-11d035aa65de?w=600&auto=format&fit=crop&q=80',
];

const FALLBACK_DESSERT_IMAGES = [
  'https://images.unsplash.com/photo-1551024709-8f23befc6f87?w=600&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1563805042-7684c019e1cb?w=600&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1587314168485-3236d6710814?w=600&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1509440159596-0249088772ff?w=600&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1488477181946-6428a0291777?w=600&auto=format&fit=crop&q=80',
];

const FALLBACK_PARK_IMAGES = [
  'https://images.unsplash.com/photo-1441974231531-c6227db76b6e?w=600&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=600&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1519331379826-f10be5486c6f?w=600&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1500530855697-b586d89ba3ee?w=600&auto=format&fit=crop&q=80',
];

const FALLBACK_ARCADE_IMAGES = [
  'https://images.unsplash.com/photo-1511512578047-dfb367046420?w=600&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1538481199705-c710c4e965fc?w=600&auto=format&fit=crop&q=80',
  'https://images.unsplash.com/photo-1511882150382-421056c89033?w=600&auto=format&fit=crop&q=80',
];

const CATEGORY_SINGLE_IMAGE: Record<string, string> = {
  BOWLING: 'https://images.unsplash.com/photo-1538510166367-5477e2a521e7?w=600&auto=format&fit=crop&q=80',
  ESCAPE_ROOM: 'https://images.unsplash.com/photo-1519074069444-1ba4e6664104?w=600&auto=format&fit=crop&q=80',
  POTTERY: 'https://images.unsplash.com/photo-1565192647048-f997ded87ab5?w=600&auto=format&fit=crop&q=80',
  WORKSHOP: 'https://images.unsplash.com/photo-1565192647048-f997ded87ab5?w=600&auto=format&fit=crop&q=80',
  PAINTING: 'https://images.unsplash.com/photo-1565192647048-f997ded87ab5?w=600&auto=format&fit=crop&q=80',
  ART_GALLERY: 'https://images.unsplash.com/photo-1565192647048-f997ded87ab5?w=600&auto=format&fit=crop&q=80',
  MUSEUM: 'https://images.unsplash.com/photo-1565192647048-f997ded87ab5?w=600&auto=format&fit=crop&q=80',
  LIVE_MUSIC: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=600&auto=format&fit=crop&q=80',
  COMEDY: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=600&auto=format&fit=crop&q=80',
  MOVIE: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=600&auto=format&fit=crop&q=80',
  MALL: 'https://images.unsplash.com/photo-1528605248644-14dd04022da1?w=600&auto=format&fit=crop&q=80',
  SPORTS: 'https://images.unsplash.com/photo-1538510166367-5477e2a521e7?w=600&auto=format&fit=crop&q=80',
};

function stringHash(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

/**
 * Resolve a deterministic curated category photograph for any venue missing an explicit photo.
 * Accepts single or comma-separated categories (e.g. "CAFE,FOOD_STOP").
 */
export function getCategoryImageUrl(category?: string | null, name?: string | null): string {
  const cat = (category ?? '').toUpperCase();
  const seed = stringHash(name || 'mumbai_place');

  if (cat.includes('CAFE')) return FALLBACK_CAFE_IMAGES[seed % FALLBACK_CAFE_IMAGES.length];
  if (cat.includes('DESSERT') || cat.includes('BAKERY')) return FALLBACK_DESSERT_IMAGES[seed % FALLBACK_DESSERT_IMAGES.length];
  if (cat.includes('RESTAURANT') || cat.includes('DINING')) return FALLBACK_RESTAURANT_IMAGES[seed % FALLBACK_RESTAURANT_IMAGES.length];
  if (cat.includes('PARK') || cat.includes('BEACH') || cat.includes('PROMENADE')) return FALLBACK_PARK_IMAGES[seed % FALLBACK_PARK_IMAGES.length];
  if (cat.includes('ARCADE')) return FALLBACK_ARCADE_IMAGES[seed % FALLBACK_ARCADE_IMAGES.length];

  for (const [key, url] of Object.entries(CATEGORY_SINGLE_IMAGE)) {
    if (cat.includes(key)) return url;
  }

  return FALLBACK_CAFE_IMAGES[seed % FALLBACK_CAFE_IMAGES.length];
}
