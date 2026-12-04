'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import { MapPin } from 'lucide-react';

const Map = dynamic(() => import('@/components/Map'), {
  ssr: false,
  loading: () => (
    <div className="w-full h-[540px] flex flex-col items-center justify-center bg-stone-950 border border-stone-850 rounded-xl">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#DC143C] mb-2" />
      <span className="text-stone-500 font-mono text-[10px] uppercase tracking-widest">Loading Interactive Map...</span>
    </div>
  ),
});

export interface CatalogMapVenue {
  id: string;
  name: string;
  category: string;
  address: string;
  lat: number;
  lng: number;
  rating: number | null;
}

export default function MapExplorerClient({ venues }: { venues: CatalogMapVenue[] }) {
  const [selectedId, setSelectedId] = useState<string>(venues[0]?.id ?? '');
  const activeVenue = venues.find((v) => v.id === selectedId) ?? venues[0] ?? null;

  const markers = [
    { id: 'mmr-center', lngLat: [72.8777, 19.0760] as [number, number], popupText: 'Mumbai Metropolitan Center', isActive: false },
    ...venues.map((v) => ({
      id: v.id,
      lngLat: [v.lng, v.lat] as [number, number],
      popupText: `${v.name} (${v.category})${v.rating ? ` ★ ${v.rating}` : ''}`,
      isActive: v.id === activeVenue?.id,
    })),
  ];

  const center: [number, number] = activeVenue ? [activeVenue.lng, activeVenue.lat] : [72.8777, 19.076];

  return (
    <div className="flex flex-col gap-6">
      <div className="w-full h-[52vh] min-h-[380px] sm:min-h-[480px] rounded-xl overflow-hidden border border-stone-850">
        <Map
          center={center}
          zoom={activeVenue ? 13 : 11}
          height="100%"
          width="100%"
          markers={markers}
          onMarkerClick={(id) => {
            if (id !== 'mmr-center') setSelectedId(id);
          }}
        />
      </div>

      {activeVenue && (
        <div className="bg-stone-950/70 border border-stone-850 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-widest text-[#00E5A0]">
              <MapPin className="h-3.5 w-3.5" />
              Selected Catalog Spot • {activeVenue.category}
            </div>
            <h3 className="text-base font-bold text-white">{activeVenue.name}</h3>
            {activeVenue.address && <p className="text-xs text-stone-400">{activeVenue.address}</p>}
          </div>
          {activeVenue.rating && (
            <span className="self-start sm:self-center text-xs font-mono font-bold text-amber-400 bg-amber-500/10 border border-amber-500/20 px-3 py-1.5 rounded-lg">
              ★ {activeVenue.rating.toFixed(1)}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
