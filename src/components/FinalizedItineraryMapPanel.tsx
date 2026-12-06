'use client';

import React, { useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { ExternalLink, LocateFixed, Navigation, TrainFront } from 'lucide-react';
import { toast } from 'sonner';
import { formatOriginLegEstimate, getNearestStation, RAILWAY_STATIONS } from '@/lib/maps/stations';

const OpenMap = dynamic(() => import('@/components/Map'), {
  ssr: false,
  loading: () => (
    <div className="flex h-[260px] sm:h-[300px] w-full items-center justify-center rounded-xl border border-white/10 bg-[#0d0a08] text-xs text-neutral-400">
      Loading open map...
    </div>
  ),
});

interface FinalizedItineraryMapPanelProps {
  slots: any[];
  meetupZone?: string;
}

export function buildPlaceGoogleUrl(slot: any, zone?: string): string {
  const name = slot?.venueName || slot?.name || '';
  const placeArea = slot?.address || zone || 'Mumbai';
  if (slot?.link && /^https?:\/\//i.test(slot.link)) {
    return slot.link;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name}, ${placeArea}, Mumbai`)}`;
}

export default function FinalizedItineraryMapPanel({
  slots,
  meetupZone,
}: FinalizedItineraryMapPanelProps) {
  const [originMode, setOriginMode] = useState<'STATION' | 'CURRENT'>('STATION');
  const [selectedStationName, setSelectedStationName] = useState<string>('');
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [selectedStopIdx, setSelectedStopIdx] = useState(0);

  const orderedSlots = useMemo(
    () =>
      (slots || [])
        .filter((s: any) => Number.isFinite(Number(s?.lat)) && Number.isFinite(Number(s?.lng)))
        .slice()
        .sort((a: any, b: any) => (a.slotOrder ?? a.order ?? 0) - (b.slotOrder ?? b.order ?? 0)),
    [slots]
  );

  const center = useMemo<[number, number]>(() => {
    if (orderedSlots.length === 0) return [72.8777, 19.076];
    const sum = orderedSlots.reduce(
      (acc: [number, number], s: any) => [acc[0] + Number(s.lng), acc[1] + Number(s.lat)],
      [0, 0]
    );
    return [sum[0] / orderedSlots.length, sum[1] / orderedSlots.length];
  }, [orderedSlots]);

  const nearestStation = useMemo(
    () => getNearestStation(center[1], center[0]),
    [center]
  );

  const chosenStation = useMemo(
    () => RAILWAY_STATIONS.find((s) => s.name === selectedStationName) || nearestStation,
    [selectedStationName, nearestStation]
  );

  const activeOrigin = originMode === 'CURRENT' && userCoords
    ? { lat: userCoords.lat, lng: userCoords.lng, label: 'Your location', shortLabel: 'YOU' }
    : { lat: chosenStation.lat, lng: chosenStation.lng, label: chosenStation.name.replace(/\s+Railway Station$/i, ''), shortLabel: 'STN' };

  const handleSelectCurrentLocation = () => {
    if (!navigator.geolocation) {
      toast.error('Geolocation is not supported in this browser.');
      return;
    }
    setOriginMode('CURRENT');
    if (userCoords) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocating(false);
      },
      (err) => {
        setLocating(false);
        toast.error(`Could not detect location (${err.message}). Showing station distances.`);
        setOriginMode('STATION');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  };

  const markers = useMemo(() => {
    const list = orderedSlots.map((s: any, idx: number) => ({
      id: String(s.id || s.venueId || idx),
      lngLat: [Number(s.lng), Number(s.lat)] as [number, number],
      label: String(idx + 1).padStart(2, '0'),
      isActive: idx === selectedStopIdx,
      popupText: `${idx + 1}. ${s.venueName || s.name}`,
    }));
    list.push({
      id: 'origin-marker',
      lngLat: [activeOrigin.lng, activeOrigin.lat] as [number, number],
      label: activeOrigin.shortLabel,
      isActive: false,
      popupText: activeOrigin.label,
    });
    return list;
  }, [orderedSlots, selectedStopIdx, activeOrigin]);

  const routeCoordinates = useMemo<[number, number][]>(() => {
    if (orderedSlots.length === 0) return [];
    const pts: [number, number][] = [];
    for (let i = 0; i < orderedSlots.length - 1; i++) {
      const cur = orderedSlots[i];
      const nxt = orderedSlots[i + 1];
      if (Array.isArray(cur?.travelToNextPath) && cur.travelToNextPath.length >= 2) {
        cur.travelToNextPath.forEach((p: [number, number]) => pts.push(p));
      } else {
        pts.push([Number(cur.lng), Number(cur.lat)], [Number(nxt.lng), Number(nxt.lat)]);
      }
    }
    return pts;
  }, [orderedSlots]);

  if (orderedSlots.length === 0) return null;

  return (
    <div className="rounded-xl border border-stone-800 bg-[#121214] p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#DC143C]">
            Finalized Route Map (Open Free Map)
          </p>
          <p className="text-xs text-neutral-400 mt-0.5">
            Origin: <span className="text-white font-medium">{activeOrigin.label}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start">
          <div className="inline-flex rounded-lg border border-stone-800 bg-black/50 p-1">
            <button
              type="button"
              onClick={() => setOriginMode('STATION')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                originMode === 'STATION'
                  ? 'bg-stone-800 text-white'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              <TrainFront size={13} />
              Station
            </button>
            <button
              type="button"
              onClick={handleSelectCurrentLocation}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                originMode === 'CURRENT'
                  ? 'bg-stone-800 text-white'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              <LocateFixed size={13} />
              {locating ? 'Locating...' : 'My location'}
            </button>
          </div>

          {originMode === 'STATION' && (
            <select
              aria-label="Select railway station"
              value={chosenStation.name}
              onChange={(e) => setSelectedStationName(e.target.value)}
              className="rounded-lg border border-stone-800 bg-black/60 px-2.5 py-1.5 text-xs text-neutral-200 focus:border-[#DC143C] focus:outline-none max-w-[200px]"
            >
              <option value={nearestStation.name}>
                {nearestStation.name.replace(/\s+Railway Station$/i, '')} (Nearest)
              </option>
              {RAILWAY_STATIONS.filter((s) => s.name !== nearestStation.name).map((s) => (
                <option key={s.name} value={s.name}>
                  {s.name.replace(/\s+Railway Station$/i, '')}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr] items-start">
        <div className="overflow-hidden rounded-xl border border-stone-800 bg-[#0d0a08]">
          <OpenMap
            tileProvider="openfreemap"
            center={center}
            zoom={13}
            height="280px"
            markers={markers}
            routeCoordinates={routeCoordinates}
            fitMarkers
            onMarkerClick={(id) => {
              const idx = orderedSlots.findIndex((s: any, i: number) => String(s.id || s.venueId || i) === id);
              if (idx >= 0) setSelectedStopIdx(idx);
            }}
          />
        </div>

        <div className="space-y-2.5">
          {orderedSlots.map((slot: any, idx: number) => {
            const leg = formatOriginLegEstimate(activeOrigin, {
              lat: Number(slot.lat),
              lng: Number(slot.lng),
            });
            const googleUrl = buildPlaceGoogleUrl(slot, meetupZone);
            const googleDirectionsFromOrigin = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(`${activeOrigin.lat},${activeOrigin.lng}`)}&destination=${encodeURIComponent(`${slot.lat},${slot.lng}`)}`;
            return (
              <div
                key={slot.id || idx}
                onClick={() => setSelectedStopIdx(idx)}
                className={`rounded-lg border p-3 transition cursor-pointer ${
                  idx === selectedStopIdx
                    ? 'border-[#DC143C]/60 bg-white/[0.04]'
                    : 'border-stone-800 bg-black/30 hover:border-stone-700'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-mono font-bold text-[#ff6b7e]">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <a
                        href={googleUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="text-xs font-semibold text-white hover:text-[#ff6b7e] hover:underline inline-flex items-center gap-1 truncate"
                      >
                        <span className="truncate">{slot.venueName || slot.name}</span>
                        <ExternalLink size={11} className="shrink-0 opacity-75" />
                      </a>
                    </div>
                    <p className="mt-1 text-[11px] text-neutral-400">
                      {leg.distanceKm.toFixed(1)} km · ~{leg.durationMinutes} min ({leg.modeLabel}) from {activeOrigin.label}
                    </p>
                  </div>

                  <a
                    href={googleDirectionsFromOrigin}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="shrink-0 inline-flex items-center gap-1 rounded-md border border-stone-800 bg-stone-900 px-2 py-1 text-[10px] font-medium text-neutral-300 hover:text-white"
                    title="Open directions from selected origin"
                  >
                    <Navigation size={11} />
                    Route
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
