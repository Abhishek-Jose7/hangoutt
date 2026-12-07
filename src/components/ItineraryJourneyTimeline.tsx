'use client';

import React, { useMemo, useState } from 'react';
import {
  TrainFront,
  CarFront,
  Footprints,
  ExternalLink,
  ArrowDown,
  MapPin,
  RotateCcw,
} from 'lucide-react';
import {
  RAILWAY_STATIONS,
  getNearestStation,
  formatOriginLegEstimate,
} from '@/lib/maps/stations';
import { buildPlaceGoogleUrl } from '@/components/FinalizedItineraryMapPanel';

export interface JourneyTimelineProps {
  plan: any;
  slots: any[];
  members?: any[];
  locations?: any[];
  currentUserId?: string;
}

function formatClock(timeStr: string | undefined): string {
  if (!timeStr) return '--:--';
  const match24 = timeStr.match(/^(\d{1,2}):(\d{2})$/);
  if (match24) {
    let h = parseInt(match24[1], 10);
    const m = match24[2];
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${h}:${m} ${ampm}`;
  }
  return timeStr.toUpperCase();
}

function getSlotEndTime(startTime: string | undefined, durationMins: number): string {
  if (!startTime) return '--:--';
  let h = 0;
  let m = 0;
  const match12 = startTime.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  const match24 = startTime.match(/^(\d{1,2}):(\d{2})$/);
  if (match12) {
    h = parseInt(match12[1], 10);
    m = parseInt(match12[2], 10);
    const ampm = match12[3].toUpperCase();
    if (ampm === 'PM' && h < 12) h += 12;
    if (ampm === 'AM' && h === 12) h = 0;
  } else if (match24) {
    h = parseInt(match24[1], 10);
    m = parseInt(match24[2], 10);
  } else {
    return '--:--';
  }
  const total = (h * 60 + m + (durationMins || 60)) % 1440;
  const eh = Math.floor(total / 60);
  const em = total % 60;
  const ampm = eh >= 12 ? 'PM' : 'AM';
  const dh = eh % 12 || 12;
  return `${dh}:${String(em).padStart(2, '0')} ${ampm}`;
}

function shortStation(name: string): string {
  return name.replace(/\s+Railway\s+Station$/i, ' Stn').replace(/\s+Junction$/i, ' Stn').trim();
}

export default function ItineraryJourneyTimeline({
  plan,
  slots,
  members = [],
  locations = [],
  currentUserId,
}: JourneyTimelineProps) {
  const orderedSlots = useMemo(
    () => [...(slots || [])].sort((a, b) => (a.slotOrder ?? 0) - (b.slotOrder ?? 0)),
    [slots]
  );

  const rawMemberTravelMetrics = plan?.memberTravelMetrics;
  const memberMetricList: any[] = useMemo(
    () => (Array.isArray(rawMemberTravelMetrics) ? rawMemberTravelMetrics : []),
    [rawMemberTravelMetrics]
  );

  const selectableMembers = useMemo(() => {
    const items: Array<{ userId: string; name: string; locationName?: string; lat?: number; lng?: number; metric?: any }> = [];
    const seen = new Set<string>();
    for (const mt of memberMetricList) {
      const m = members.find((mem) => mem.userId === mt.userId);
      const l = locations.find((loc) => loc.userId === mt.userId);
      seen.add(mt.userId);
      items.push({
        userId: mt.userId,
        name: m?.name || l?.locationName || 'Member',
        locationName: l?.locationName,
        lat: typeof l?.lat === 'number' ? l.lat : undefined,
        lng: typeof l?.lng === 'number' ? l.lng : undefined,
        metric: mt,
      });
    }
    for (const m of members) {
      if (seen.has(m.userId)) continue;
      const l = locations.find((loc) => loc.userId === m.userId);
      if (l) {
        items.push({
          userId: m.userId,
          name: m.name || 'Member',
          locationName: l.locationName,
          lat: l.lat,
          lng: l.lng,
        });
      }
    }
    return items;
  }, [memberMetricList, members, locations]);

  const [selectedUserId, setSelectedUserId] = useState<string>(() => {
    if (currentUserId && memberMetricList.some((m) => m.userId === currentUserId)) return currentUserId;
    return memberMetricList[0]?.userId || members[0]?.userId || '';
  });

  const activeParticipant =
    selectableMembers.find((p) => p.userId === selectedUserId) || selectableMembers[0] || null;

  const meetupCoords = useMemo(() => {
    const valid = orderedSlots.filter((s) => Number.isFinite(s?.lat) && Number.isFinite(s?.lng));
    if (valid.length > 0) {
      return {
        lat: valid.reduce((s, v) => s + Number(v.lat), 0) / valid.length,
        lng: valid.reduce((s, v) => s + Number(v.lng), 0) / valid.length,
      };
    }
    const zoneMatch = RAILWAY_STATIONS.find((st) =>
      String(plan?.meetupZone || plan?.name || '').toLowerCase().includes(st.name.replace(/\s+Railway.*$/i, '').toLowerCase())
    );
    return zoneMatch ? { lat: zoneMatch.lat, lng: zoneMatch.lng } : { lat: 19.0596, lng: 72.8295 };
  }, [orderedSlots, plan?.meetupZone, plan?.name]);

  const meetupStation = useMemo(
    () => getNearestStation(meetupCoords.lat, meetupCoords.lng),
    [meetupCoords.lat, meetupCoords.lng]
  );

  const sourceStationName = useMemo(() => {
    if (activeParticipant?.lat != null && activeParticipant?.lng != null) {
      return shortStation(getNearestStation(activeParticipant.lat, activeParticipant.lng).name);
    }
    if (activeParticipant?.locationName) {
      return activeParticipant.locationName;
    }
    return 'Your Location';
  }, [activeParticipant]);

  const mt = activeParticipant?.metric;
  const totalOutMins = mt?.totalTime ?? Math.round(plan?.avgTotalTime || 0);
  const totalOutCost = mt?.totalCost ?? Math.round(plan?.avgTotalCost || 0);
  const trainMins = mt?.trainTime ?? 0;
  const trainCost = mt?.trainCost ?? 0;
  const lastMileMins = mt ? Math.max(0, (mt.cabTime ?? 0) + (mt.walkTime ?? 0)) : 0;
  const lastMileCost = mt?.cabCost ?? 0;

  const firstStop = orderedSlots[0];
  const fallbackHop = firstStop?.lat && firstStop?.lng
    ? formatOriginLegEstimate(meetupStation, { lat: Number(firstStop.lat), lng: Number(firstStop.lng) })
    : { distanceKm: 1.5, durationMinutes: 10, modeLabel: 'Auto / Walk' };

  const meetupHubLabel = shortStation(meetupStation.name);
  const hubToFirstStopMins = mt ? (lastMileMins > 0 ? lastMileMins : fallbackHop.durationMinutes) : fallbackHop.durationMinutes;
  const hubToFirstStopCost = mt ? lastMileCost : 0;

  return (
    <div className="space-y-4">
      {/* Switch viewpoint between participants */}
      {selectableMembers.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-stone-800 bg-black/35 px-3 py-2">
          <span className="text-[10px] font-mono uppercase tracking-wider text-neutral-400">
            Route from:
          </span>
          <div className="flex flex-wrap gap-1.5">
            {selectableMembers.map((p) => {
              const active = p.userId === activeParticipant?.userId;
              const stnLabel = p.lat != null && p.lng != null ? shortStation(getNearestStation(p.lat, p.lng).name) : p.name;
              return (
                <button
                  key={p.userId}
                  type="button"
                  onClick={() => setSelectedUserId(p.userId)}
                  className={`rounded-md border px-2 py-1 text-[10px] font-mono transition ${
                    active
                      ? 'border-[#DC143C] bg-[#DC143C]/15 text-white font-semibold'
                      : 'border-stone-800 bg-stone-900/70 text-neutral-400 hover:text-white'
                  }`}
                >
                  {p.name.split(' ')[0]} · {stnLabel.replace(/\s+Stn$/i, '')}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Visual Step-by-Step Journey Flow */}
      <div className="rounded-[10px] border border-stone-800 bg-black/40 p-3.5 space-y-2">
        {/* Step 0: Source Station */}
        <div className="flex items-center justify-between gap-2 rounded-[8px] border border-stone-800/90 bg-stone-950 px-3 py-2.5">
          <div className="min-w-0">
            <p className="text-[9px] font-mono uppercase tracking-widest text-neutral-500">Origin</p>
            <p className="text-xs font-bold text-white truncate">
              {sourceStationName}
              {activeParticipant?.locationName && !sourceStationName.toLowerCase().includes(activeParticipant.locationName.toLowerCase().split(',')[0])
                ? ` (${activeParticipant.locationName.split(',')[0]})`
                : ''}
            </p>
          </div>
          <span className="text-[10px] font-mono text-neutral-300 shrink-0">
            Total out: ~{totalOutMins}m · ₹{totalOutCost}
          </span>
        </div>

        {/* Connector: Source Station -> Meetup Station (or Direct -> Place 1) */}
        {trainMins > 0 ? (
          <>
            <div className="flex items-center gap-2 pl-4 py-1 text-[11px] font-mono text-neutral-300">
              <ArrowDown className="h-3.5 w-3.5 text-[#DC143C] shrink-0" />
              <TrainFront className="h-3.5 w-3.5 text-[#DC143C] shrink-0" />
              <span>
                Train ~{trainMins}m{trainCost > 0 ? ` · ₹${trainCost}` : ''} to station
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-[8px] border border-stone-800/90 bg-stone-950/80 px-3 py-2">
              <div className="flex items-center gap-2 min-w-0">
                <MapPin className="h-3.5 w-3.5 text-[#DC143C] shrink-0" />
                <div className="min-w-0">
                  <p className="text-[9px] font-mono uppercase tracking-widest text-neutral-500">Meetup Station</p>
                  <p className="text-xs font-semibold text-white truncate">
                    {meetupHubLabel} ({plan?.meetupZone || plan?.name})
                  </p>
                </div>
              </div>
              <span className="text-[10px] font-mono text-neutral-400 shrink-0">Zone Hub</span>
            </div>

            <div className="flex items-center gap-2 pl-4 py-1 text-[11px] font-mono text-neutral-300">
              <ArrowDown className="h-3.5 w-3.5 text-[#DC143C] shrink-0" />
              {mt?.cabTime > 0 ? (
                <CarFront className="h-3.5 w-3.5 text-neutral-300 shrink-0" />
              ) : (
                <Footprints className="h-3.5 w-3.5 text-neutral-300 shrink-0" />
              )}
              <span>
                {mt?.cabTime > 0 ? 'Auto / Walk' : 'Walk'} ~{hubToFirstStopMins}m
                {hubToFirstStopCost > 0 ? ` · ₹${hubToFirstStopCost}` : ''} to Stop 1
              </span>
            </div>
          </>
        ) : (
          <div className="flex items-center gap-2 pl-4 py-1 text-[11px] font-mono text-neutral-300">
            <ArrowDown className="h-3.5 w-3.5 text-[#DC143C] shrink-0" />
            {totalOutMins > 12 ? (
              <CarFront className="h-3.5 w-3.5 text-neutral-300 shrink-0" />
            ) : (
              <Footprints className="h-3.5 w-3.5 text-neutral-300 shrink-0" />
            )}
            <span>
              Direct {totalOutMins > 12 ? 'Auto / Cab' : 'Walk'} ~{totalOutMins}m
              {totalOutCost > 0 ? ` · ₹${totalOutCost}` : ''} to Stop 1
            </span>
          </div>
        )}

        {/* Places 1..N + Inter-stop travel */}
        {orderedSlots.map((slot, index) => {
          const nextSlot = orderedSlots[index + 1];
          const startClock = formatClock(slot.arrivalTime);
          const endClock = getSlotEndTime(slot.arrivalTime, slot.durationMinutes || 60);
          const googleSearchUrl = buildPlaceGoogleUrl(slot, plan?.meetupZone || plan?.name);
          const legMins = slot.travelToNextMinutes ?? 0;
          const legCost = slot.travelToNextCost ?? 0;

          return (
            <React.Fragment key={slot.id || index}>
              <div className="rounded-[8px] border border-stone-800 bg-stone-950 p-3 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex h-4 px-1.5 items-center justify-center rounded bg-[#DC143C]/20 border border-[#DC143C]/40 text-[9px] font-mono font-bold text-[#ff6b7e]">
                        0{index + 1}
                      </span>
                      <span className="text-[10px] font-mono text-neutral-400">
                        {startClock} – {endClock} ({slot.durationMinutes || 60}m)
                      </span>
                    </div>
                    <a
                      href={googleSearchUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 inline-flex items-center gap-1.5 text-xs font-bold text-white hover:text-[#ff6b7e] hover:underline"
                    >
                      <span>{slot.venueName || slot.name}</span>
                      <ExternalLink className="h-3 w-3 shrink-0 opacity-80" />
                    </a>
                    {slot.address && (
                      <p className="text-[10px] text-neutral-500 truncate">{slot.address}</p>
                    )}
                  </div>
                  <span className="text-[11px] font-mono font-semibold text-neutral-200 shrink-0">
                    {slot.estimatedCostPerHead > 0 ? `₹${slot.estimatedCostPerHead}/head` : 'Free'}
                  </span>
                </div>
                {slot.note && (
                  <p className="text-[11px] text-neutral-400 leading-relaxed line-clamp-2">{slot.note}</p>
                )}
              </div>

              {nextSlot && (() => {
                const isAutoOrTrain =
                  slot.travelToNextMode === 'AUTO' ||
                  slot.travelToNextMode === 'TRAIN' ||
                  legMins > 12;
                return (
                  <div className="flex items-center gap-2 pl-4 py-1 text-[11px] font-mono text-neutral-300">
                    <ArrowDown className="h-3.5 w-3.5 text-[#DC143C] shrink-0" />
                    {isAutoOrTrain ? (
                      <CarFront className="h-3.5 w-3.5 text-neutral-300 shrink-0" />
                    ) : (
                      <Footprints className="h-3.5 w-3.5 text-neutral-300 shrink-0" />
                    )}
                    <span>
                      {isAutoOrTrain
                        ? `Auto / Cab ~${Math.max(4, legMins)}m${legCost > 0 ? ` · ₹${legCost}` : ''}`
                        : `Walk ~${Math.max(2, legMins)}m`} to Stop {index + 2}
                    </span>
                  </div>
                );
              })()}
            </React.Fragment>
          );
        })}

        {/* Return Journey back to Source Station */}
        <div className="flex items-center gap-2 pl-4 py-1 text-[11px] font-mono text-neutral-300">
          <RotateCcw className="h-3.5 w-3.5 text-[#DC143C] shrink-0" />
          <span>
            Return ~{totalOutMins}m{totalOutCost > 0 ? ` · ₹${totalOutCost}` : ''} back to {sourceStationName}
          </span>
        </div>
      </div>

      {/* Concise All-Member Comparison Strip */}
      {selectableMembers.length > 1 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[10px] font-mono">
          {selectableMembers.map((p) => {
            const pStn = p.lat != null && p.lng != null ? shortStation(getNearestStation(p.lat, p.lng).name) : '';
            const pm = p.metric;
            return (
              <div
                key={p.userId}
                className="flex items-center justify-between gap-2 rounded-[6px] border border-stone-800/80 bg-black/30 px-2.5 py-1.5 text-neutral-300"
              >
                <span className="truncate">
                  <strong className="text-white">{p.name.split(' ')[0]}</strong>
                  {pStn ? ` (${pStn.replace(/\s+Stn$/i, '')})` : ''}
                </span>
                <span className="shrink-0 text-neutral-200">
                  {pm ? `${pm.totalTime}m · ₹${pm.totalCost}` : '—'}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
