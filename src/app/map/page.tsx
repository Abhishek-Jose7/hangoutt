import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import MapExplorerClient, { type CatalogMapVenue } from '@/components/MapExplorerClient';
import { isHangoutApiConfigured, hangoutApi } from '@/lib/cloudflare/hangoutApi';

export const dynamic = 'force-dynamic';

async function loadExplorerVenues(): Promise<CatalogMapVenue[]> {
  if (isHangoutApiConfigured()) {
    try {
      const res = await hangoutApi<{ success: boolean; data?: any[] }>('/internal/places/by-zone', {
        method: 'POST',
        body: { lat: 19.076, lng: 72.8777, radiusKm: 30 },
      });
      if (res?.success && Array.isArray(res.data)) {
        return res.data
          .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
          .slice(0, 60)
          .map((p) => ({
            id: p.id,
            name: p.name,
            category: String(p.category || 'VENUE'),
            address: p.address || '',
            lat: Number(p.lat),
            lng: Number(p.lng),
            rating: p.rating ?? null,
          }));
      }
    } catch (err) {
      console.error('[MapPage] Failed to load venues from D1 Worker:', err);
    }
  }

  try {
    const { db } = await import('@/lib/db/client');
    const { places, placeCategories, placeScores } = await import('@/lib/db/schema');
    const { and, desc, eq } = await import('drizzle-orm');

    const rows = await db
      .select({
        id: places.id,
        name: places.name,
        address: places.address,
        lat: places.lat,
        lng: places.lng,
        rating: places.rating,
        category: placeCategories.category,
      })
      .from(places)
      .leftJoin(placeCategories, eq(placeCategories.placeId, places.id))
      .leftJoin(placeScores, eq(placeScores.placeId, places.id))
      .where(and(eq(places.isHidden, 0), eq(places.businessStatus, 'OPERATIONAL')))
      .orderBy(desc(places.isFeatured), desc(placeScores.overall), desc(places.reviewCount))
      .limit(120);

    const seen = new Set<string>();
    const out: CatalogMapVenue[] = [];
    for (const r of rows) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      out.push({
        id: r.id,
        name: r.name,
        category: r.category || 'CAFE',
        address: r.address || '',
        lat: Number(r.lat),
        lng: Number(r.lng),
        rating: r.rating ?? null,
      });
      if (out.length >= 60) break;
    }
    return out;
  } catch (err) {
    console.error('[MapPage] Failed to load venues from SQLite:', err);
    return [];
  }
}

export default async function MapPage() {
  const venues = await loadExplorerVenues();

  return (
    <main className="min-h-screen bg-[#0A0A0C] text-white flex flex-col">
      <header className="border-b border-stone-900/60 bg-stone-950/60 backdrop-blur-md sticky top-0 z-50 px-4 sm:px-8 py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 sm:gap-4">
          <Link
            href="/"
            className="flex items-center gap-2 text-stone-400 hover:text-white transition-all text-xs font-mono font-bold uppercase tracking-widest border border-stone-850 bg-stone-950/50 hover:bg-stone-900 rounded-lg px-3.5 py-2"
          >
            <ArrowLeft className="h-4 w-4 text-[#DC143C]" /> Back
          </Link>
          <div>
            <h1 className="font-heading text-lg font-bold tracking-widest text-white uppercase leading-none">
              Interactive Map
            </h1>
            <p className="font-mono text-[9px] tracking-wider text-neutral-500 uppercase mt-1">
              Full MMR Venue Catalog ({venues.length} featured spots across Mumbai, Navi Mumbai, Thane, Kalyan-Dombivli &amp; Vasai-Virar)
            </p>
          </div>
        </div>
        <div className="font-mono text-[9px] text-[#00E5A0] bg-[#00E5A0]/10 border border-[#00E5A0]/20 px-3 py-1 rounded-md uppercase tracking-wider font-bold">
          Live Catalog
        </div>
      </header>

      <section className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 md:p-8 flex flex-col gap-6">
        <div className="flex flex-col gap-2">
          <span className="text-[10px] font-bold uppercase tracking-widest text-[#DC143C] font-mono">
            [ Geographic Telemetry ]
          </span>
          <h2 className="text-3xl font-heading font-normal italic tracking-wide text-white">
            Full MMR Catalog Explorer
          </h2>
          <p className="text-stone-400 font-sans font-light text-sm max-w-2xl leading-relaxed">
            Explore curated hangout venues across the entire Mumbai Metropolitan Region — South Mumbai, Western &amp; Central suburbs, Mira-Bhayandar, Vasai-Virar, Thane, Kalyan-Dombivli, Ulhasnagar, Navi Mumbai &amp; Panvel. Click any marker to inspect details.
          </p>
        </div>

        <MapExplorerClient venues={venues} />

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 font-mono text-xs mt-2">
          <div className="bg-stone-950/45 border border-stone-900/60 p-4 rounded-xl backdrop-blur-md">
            <h3 className="font-bold uppercase tracking-wider mb-2 text-[#DC143C]">Regional Coverage</h3>
            <p className="text-neutral-400 font-light text-[11px] leading-relaxed">
              Mumbai • Navi Mumbai • Thane • Kalyan-Dombivli • Vasai-Virar • Panvel<br />
              Bounds: 18.70°N – 19.65°N, 72.60°E – 73.40°E
            </p>
          </div>
          <div className="bg-stone-950/45 border border-stone-900/60 p-4 rounded-xl backdrop-blur-md">
            <h3 className="font-bold uppercase tracking-wider mb-2 text-[#00E5A0]">Catalog Driven</h3>
            <p className="text-neutral-400 font-light text-[11px] leading-relaxed">
              Pins load directly from verified catalog rows ranked by overall quality score and featured curation.
            </p>
          </div>
          <div className="bg-stone-950/45 border border-stone-900/60 p-4 rounded-xl backdrop-blur-md">
            <h3 className="font-bold uppercase tracking-wider mb-2 text-[#DC143C]">Interactive Controls</h3>
            <p className="text-neutral-400 font-light text-[11px] leading-relaxed">
              Drag to pan, scroll to zoom, and click markers to inspect category and rating metadata.
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
