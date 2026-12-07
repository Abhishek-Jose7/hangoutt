/**
 * Live Google Maps Places API (New) price verifier & sync tool.
 * Requires GOOGLE_MAPS_API_KEY in .env with GCP Billing enabled.
 *
 * Usage:
 *   npx tsx --env-file=.env scripts/sync_maps_prices.ts [--limit 50] [--query "Thane"]
 */
import Database from 'better-sqlite3';
import path from 'node:path';
import { estimateMmrVenueCost } from '../src/lib/maps/pricing';

const API_KEY = process.env.GOOGLE_MAPS_API_KEY;
if (!API_KEY) {
  console.error('Missing GOOGLE_MAPS_API_KEY in environment.');
  process.exit(1);
}

const args = process.argv.slice(2);
const limitIdx = args.indexOf('--limit');
const queryIdx = args.indexOf('--query');
const limit = limitIdx >= 0 ? Math.max(1, Number(args[limitIdx + 1]) || 50) : 50;
const queryFilter = queryIdx >= 0 ? String(args[queryIdx + 1] || '').trim() : '';

async function fetchPlacePrice(placeId: string | null, name: string, address: string) {
  const fieldMask = 'id,displayName,priceLevel,priceRange,rating,userRatingCount,types';
  if (placeId && placeId.startsWith('ChIJ')) {
    const res = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`, {
      headers: { 'X-Goog-Api-Key': API_KEY!, 'X-Goog-FieldMask': fieldMask },
    });
    if (res.status === 403 || res.status === 401) {
      throw new Error(`GOOGLE_BILLING_OR_AUTH: ${await res.text()}`);
    }
    if (res.ok) return await res.json();
  }

  const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': API_KEY!,
      'X-Goog-FieldMask': `places.${fieldMask.split(',').join(',places.')}`,
    },
    body: JSON.stringify({
      textQuery: `${name} ${address}`.trim(),
      regionCode: 'IN',
      maxResultCount: 1,
    }),
  });
  if (res.status === 403 || res.status === 401) {
    throw new Error(`GOOGLE_BILLING_OR_AUTH: ${await res.text()}`);
  }
  if (!res.ok) return null;
  const data = await res.json();
  return data?.places?.[0] ?? null;
}

async function main() {
  const dbPath = path.resolve(process.cwd(), 'local.db');
  const db = new Database(dbPath);
  const whereClause = queryFilter ? `AND (lower(p.name) LIKE ? OR lower(p.address) LIKE ?)` : '';
  const params = queryFilter ? [`%${queryFilter.toLowerCase()}%`, `%${queryFilter.toLowerCase()}%`, limit] : [limit];

  const rows = db.prepare(`
    SELECT p.id, p.name, p.address, p.source_name, p.source_place_id,
           pc.mandatory_cost, pc.optional_cost_min, pc.optional_cost_max,
           (SELECT category FROM place_categories c WHERE c.place_id = p.id LIMIT 1) AS category
    FROM places p
    JOIN place_costs pc ON pc.place_id = p.id
    WHERE p.is_hidden = 0 ${whereClause}
    ORDER BY COALESCE(p.review_count, 0) DESC
    LIMIT ?
  `).all(...params) as any[];

  console.log(`Checking ${rows.length} venues via Google Places API (New)...`);
  let updated = 0;

  for (const row of rows) {
    try {
      const place = await fetchPlacePrice(row.source_name === 'GOOGLE' ? row.source_place_id : null, row.name, row.address || '');
      if (!place) continue;
      const cost = estimateMmrVenueCost({
        name: row.name,
        category: row.category || 'RESTAURANT',
        priceLevel: place.priceLevel,
        priceRange: place.priceRange ?? null,
        googleTypes: place.types ?? [],
      });
      if (cost.optionalCostMin !== row.optional_cost_min || cost.optionalCostMax !== row.optional_cost_max) {
        db.prepare(`INSERT OR REPLACE INTO place_costs (place_id, mandatory_cost, optional_cost_min, optional_cost_max) VALUES (?, ?, ?, ?)`)
          .run(row.id, cost.mandatoryCost, cost.optionalCostMin, cost.optionalCostMax);
        updated++;
        console.log(`[UPDATED] ${row.name}: ₹${row.optional_cost_min}..${row.optional_cost_max} -> ₹${cost.optionalCostMin}..${cost.optionalCostMax} (${cost.basis})`);
      }
    } catch (err: any) {
      if (String(err?.message).includes('GOOGLE_BILLING_OR_AUTH')) {
        console.error('Google Places API returned 403/401 — ensure Billing is enabled on the GCP project for GOOGLE_MAPS_API_KEY.');
        console.error(err.message);
        process.exit(2);
      }
    }
  }

  db.close();
  console.log(`Done. Updated ${updated} venue cost rows in local.db.`);
}

main();
