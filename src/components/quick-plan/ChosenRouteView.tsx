'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  CalendarDays,
  Check,
  CheckCircle2,
  Clock,
  Coins,
  Copy,
  ExternalLink,
  Footprints,
  MapPin,
  Navigation,
  Route,
  Sparkles,
  TrainFront,
  CarFront,
  Users,
} from 'lucide-react';
import { toast } from 'sonner';
import { getCategoryImageUrl } from '@/lib/utils/categoryImages';
import FinalizedItineraryMapPanel, { buildPlaceGoogleUrl } from '@/components/FinalizedItineraryMapPanel';

interface ChosenRouteViewProps {
  plan: any;
  areaName: string;
  headcount: number;
  isSaved: boolean;
  isSaving: boolean;
  onBack: () => void;
  onSave?: (plan: any) => void;
}

function getSlotImageUrl(slot: any): string {
  const url = slot?.imageUrl;
  if (!url || typeof url !== 'string' || url.includes('placehold.co') || url.includes('mumbai_map.webp') || url.includes('cafe_active.webp')) {
    return getCategoryImageUrl(slot?.category, slot?.name || slot?.venueName);
  }
  return url;
}

function formatDuration(minutes: number): string {
  const h = Math.floor((minutes || 0) / 60);
  const m = (minutes || 0) % 60;
  return h ? `${h}h ${m ? `${m}m` : ''}`.trim() : `${m}m`;
}

export function buildLegDirectionsUrl(from: any, to: any, areaName: string): string {
  const origin = Number.isFinite(from?.lat) && Number.isFinite(from?.lng)
    ? `${from.lat},${from.lng}`
    : `${from?.venueName || from?.name || ''}, ${areaName}, Mumbai`;
  const dest = Number.isFinite(to?.lat) && Number.isFinite(to?.lng)
    ? `${to.lat},${to.lng}`
    : `${to?.venueName || to?.name || ''}, ${areaName}, Mumbai`;
  const mode = from?.travelToNextMode === 'WALK'
    ? 'walking'
    : from?.travelToNextMode === 'TRAIN'
      ? 'transit'
      : 'driving';
  return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(dest)}&travelmode=${mode}`;
}

export function buildMultiStopDirectionsUrl(slots: any[], areaName: string): string {
  if (!slots.length) return 'https://www.google.com/maps';
  const formatPoint = (s: any) => (
    Number.isFinite(s?.lat) && Number.isFinite(s?.lng)
      ? `${s.lat},${s.lng}`
      : `${s?.venueName || s?.name || ''}, ${areaName}, Mumbai`
  );
  if (slots.length === 1) {
    return `https://www.google.com/search?q=${encodeURIComponent(`${slots[0]?.venueName || slots[0]?.name || ''}, ${areaName}, Mumbai`)}`;
  }
  const origin = formatPoint(slots[0]);
  const destination = formatPoint(slots[slots.length - 1]);
  const waypoints = slots.slice(1, -1).map(formatPoint).join('|');
  return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}${waypoints ? `&waypoints=${encodeURIComponent(waypoints)}` : ''}&travelmode=driving`;
}

export default function ChosenRouteView({
  plan,
  areaName,
  headcount,
  isSaved,
  isSaving,
  onBack,
  onSave,
}: ChosenRouteViewProps) {
  const [completedOrders, setCompletedOrders] = useState<Set<number>>(new Set());
  const [activeStopIdx, setActiveStopIdx] = useState<number>(0);

  const orderedSlots = useMemo(
    () => (plan?.slots || []).slice().sort((a: any, b: any) => (a.slotOrder ?? a.order ?? 0) - (b.slotOrder ?? b.order ?? 0)),
    [plan]
  );

  const fullPathUrl = useMemo(() => buildMultiStopDirectionsUrl(orderedSlots, areaName), [orderedSlots, areaName]);

  const totalTravelKm = useMemo(() => {
    if (typeof plan?.totalTravelDistanceKm === 'number' && plan.totalTravelDistanceKm > 0) {
      return plan.totalTravelDistanceKm;
    }
    const summed = orderedSlots.slice(0, -1).reduce((s: number, slot: any) => s + Number(slot.travelToNextDistanceKm || 0), 0);
    return Math.round(summed * 100) / 100;
  }, [plan, orderedSlots]);

  const totalTravelMin = useMemo(() => {
    if (typeof plan?.totalTravelMinutes === 'number' && plan.totalTravelMinutes > 0) {
      return plan.totalTravelMinutes;
    }
    return orderedSlots.slice(0, -1).reduce((s: number, slot: any) => s + Number(slot.travelToNextMinutes || 0), 0);
  }, [plan, orderedSlots]);

  const toggleCompleted = (orderKey: number) => {
    setCompletedOrders((prev) => {
      const next = new Set(prev);
      if (next.has(orderKey)) next.delete(orderKey);
      else next.add(orderKey);
      return next;
    });
  };

  const copyShareSummary = async () => {
    const lines = [
      `HANGout Plan — ${plan?.name || areaName}`,
      plan?.tagline || '',
      `Duration: ${formatDuration(plan?.totalDurationMinutes)} · ₹${plan?.totalEstimatedCostPerHead}/head (₹${Number(plan?.totalEstimatedCostPerHead || 0) * headcount} for ${headcount})`,
      '',
    ];
    orderedSlots.forEach((slot: any, idx: number) => {
      const name = slot.venueName || slot.name;
      lines.push(`${idx + 1}. ${name} (${slot.arrivalTime} · ~₹${slot.estimatedCostPerHead ?? 0}/head)`);
      if (idx < orderedSlots.length - 1 && slot.travelToNextMinutes) {
        const mode = slot.travelToNextMode === 'WALK' ? 'Walk' : slot.travelToNextMode === 'TRAIN' ? 'Train + Auto' : 'Auto/Cab';
        lines.push(`   -> ${mode}: ~${slot.travelToNextMinutes} min (${slot.travelToNextDistanceKm ?? ''} km)`);
      }
    });
    lines.push('', `Full Route Map: ${fullPathUrl}`);

    try {
      await navigator.clipboard.writeText(lines.filter((l, i, arr) => l !== '' || arr[i - 1] !== '').join('\n'));
      toast.success('Itinerary copied to clipboard.');
    } catch {
      toast.error('Could not copy itinerary.');
    }
  };

  return (
    <section className="space-y-4">
      {/* Top confirmation bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#DC143C]/35 bg-[#161215] px-4 py-3.5 sm:px-5 shadow-[0_10px_30px_rgba(220,20,60,0.12)]">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-neutral-200 hover:bg-white/10 transition"
          >
            <ArrowLeft size={14} />
            Compare routes
          </button>
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-md bg-stone-800 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-neutral-200 border border-stone-700">
                <CheckCircle2 size={11} className="text-[#DC143C]" /> Finalized Outing
              </span>
              {isSaved && (
                <Link href="/history" className="text-[11px] font-medium text-[#ff6b7e] hover:underline">
                  Saved to History →
                </Link>
              )}
              {isSaving && (
                <span className="text-[11px] text-neutral-400">Saving…</span>
              )}
            </div>
            <h2 className="mt-1 text-lg font-semibold tracking-[-0.03em] text-white">
              {plan?.name || areaName}
              {plan?.budgetTier ? (
                <span className="ml-2 text-xs font-normal uppercase tracking-wider text-neutral-400">
                  · {String(plan.budgetTier).replaceAll('_', ' ')}
                </span>
              ) : null}
            </h2>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={fullPathUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#DC143C] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#B80F2E] transition"
          >
            <Route size={14} />
            Open Full Travel Path
          </a>
          <button
            type="button"
            onClick={copyShareSummary}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-semibold text-neutral-200 hover:bg-white/10 transition"
          >
            <Copy size={13} />
            Share
          </button>
          {!isSaved && onSave && (
            <button
              type="button"
              onClick={() => onSave(plan)}
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-xs font-semibold text-neutral-200 hover:bg-white/10 transition"
            >
              Save copy
            </button>
          )}
        </div>
      </div>

      {/* Overview stats */}
      <div className="rounded-2xl border border-white/10 bg-[#131315] p-4 sm:p-5 flex flex-col justify-between gap-4">
        <div>
          {plan?.tagline && <p className="text-sm leading-6 text-neutral-200">{plan.tagline}</p>}
          {Array.isArray(plan?.whyRecommended) && plan.whyRecommended.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {plan.whyRecommended.slice(0, 4).map((reason: string, idx: number) => (
                <span
                  key={idx}
                  className="rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[11px] text-neutral-300"
                >
                  {reason}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 border-t border-white/10 pt-3.5 text-xs">
          <div className="rounded-xl bg-white/[0.03] p-2.5 border border-white/5">
            <p className="text-[10px] uppercase tracking-wider text-neutral-500">Outing time</p>
            <p className="mt-0.5 font-semibold text-white flex items-center gap-1">
              <CalendarDays size={13} className="text-[#DC143C]" />
              {formatDuration(plan?.totalDurationMinutes)}
            </p>
          </div>
          <div className="rounded-xl bg-white/[0.03] p-2.5 border border-white/5">
            <p className="text-[10px] uppercase tracking-wider text-neutral-500">Transit total</p>
            <p className="mt-0.5 font-semibold text-white flex items-center gap-1">
              <Navigation size={13} className="text-[#DC143C]" />
              {totalTravelMin > 0 ? `${totalTravelMin}m` : 'Walk'}{totalTravelKm > 0 ? ` · ${totalTravelKm.toFixed(1)} km` : ''}
            </p>
          </div>
          <div className="rounded-xl bg-white/[0.03] p-2.5 border border-white/5">
            <p className="text-[10px] uppercase tracking-wider text-neutral-500">Cost / head</p>
            <p className="mt-0.5 font-semibold text-white flex items-center gap-1">
              <Coins size={13} className="text-[#DC143C]" />
              ₹{plan?.totalEstimatedCostPerHead ?? 0}
            </p>
          </div>
          <div className="rounded-xl bg-white/[0.03] p-2.5 border border-white/5">
            <p className="text-[10px] uppercase tracking-wider text-neutral-500">Group ({headcount})</p>
            <p className="mt-0.5 font-semibold text-white flex items-center gap-1">
              <Users size={13} className="text-[#DC143C]" />
              ₹{Number(plan?.totalEstimatedCostPerHead ?? 0) * headcount}
            </p>
          </div>
        </div>
      </div>

      {/* Station vs Current Location Distance Explorer on OpenFreeMap */}
      <FinalizedItineraryMapPanel
        slots={orderedSlots}
        meetupZone={plan?.meetupZone || areaName}
      />

      {/* Step-by-step live route checklist with explicit inter-stop transit legs */}
      <div className="rounded-2xl border border-white/10 bg-[#131315] p-4 sm:p-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#DC143C]">Step-by-step itinerary & travel path</p>
            <p className="text-xs text-neutral-400">
              {completedOrders.size} of {orderedSlots.length} stops checked off
              {plan?.travelProvider === 'ola' ? ' · Live distances powered by Ola Maps' : ' · Mumbai travel estimate'}
            </p>
          </div>
        </div>

        <div className="space-y-3">
          {orderedSlots.map((slot: any, index: number) => {
            const orderKey = Number(slot.slotOrder ?? slot.order ?? index + 1);
            const done = completedOrders.has(orderKey);
            const nextSlot = orderedSlots[index + 1];
            const imageUrl = getSlotImageUrl(slot);
            const legMode = slot.travelToNextMode || 'AUTO';
            const legMinutes = Number(slot.travelToNextMinutes || 0);
            const legDistance = slot.travelToNextDistanceKm;
            const legCost = Number(slot.travelToNextCost || 0);

            return (
              <React.Fragment key={slot.id || index}>
                <div
                  onClick={() => setActiveStopIdx(index)}
                  className={`flex flex-col sm:flex-row gap-3.5 rounded-xl border p-3.5 transition cursor-pointer ${done
                    ? 'border-emerald-500/35 bg-emerald-950/10'
                    : index === activeStopIdx
                      ? 'border-[#DC143C]/45 bg-white/[0.04]'
                      : 'border-white/10 bg-white/[0.02] hover:border-white/20'
                    }`}
                >
                  <div className="relative h-32 w-full sm:h-24 sm:w-28 shrink-0 overflow-hidden rounded-lg bg-[#1d2026]">
                    <img
                      src={imageUrl}
                      alt={slot.venueName || slot.name}
                      className="h-full w-full object-cover"
                    />
                    <span className="absolute left-2 top-2 rounded-md bg-black/75 px-2 py-0.5 font-mono text-[10px] font-bold text-white border border-white/15">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-[#ff6b7e]">
                          {slot.arrivalTime} · {slot.durationMinutes || 60} min · {String(slot.category || '').replaceAll('_', ' ').toLowerCase()}
                        </p>
                        <h3 className={`mt-0.5 text-base font-semibold ${done ? 'line-through text-neutral-400' : 'text-white'}`}>
                          <a
                            href={buildPlaceGoogleUrl(slot, plan?.meetupZone || areaName)}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="hover:text-[#ff6b7e] hover:underline inline-flex items-center gap-1.5"
                          >
                            <span>{slot.venueName || slot.name}</span>
                            <ExternalLink size={13} className="opacity-75 shrink-0" />
                          </a>
                        </h3>
                        {slot.address && (
                          <p className="mt-0.5 text-[11px] text-neutral-500 truncate max-w-xl">{slot.address}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="rounded-lg bg-white/5 px-2.5 py-1 text-xs font-semibold text-neutral-200 border border-white/10">
                          {(() => {
                            const sMin = Math.round(slot.estimatedCostPerHead || 0);
                            const sMax = Math.round((slot.mandatoryCost || 0) + (slot.optionalCostMax || 0));
                            if (sMin <= 0) return 'Free';
                            return sMax > sMin + 120 ? `₹${sMin}–${sMax}/head` : `₹${sMin}/head`;
                          })()}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleCompleted(orderKey);
                          }}
                          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition border ${done
                            ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/35'
                            : 'bg-white/5 text-neutral-300 border-white/10 hover:bg-white/10'
                            }`}
                        >
                          <Check size={12} />
                          {done ? 'Done' : 'Check off'}
                        </button>
                      </div>
                    </div>

                    {slot.note && <p className="hidden sm:block mt-2 text-xs leading-5 text-neutral-300">{slot.note}</p>}

                    <div className="mt-2.5 flex flex-wrap items-center gap-4 border-t border-white/5 pt-2 text-[11px]">
                      <a
                        href={buildPlaceGoogleUrl(slot, plan?.meetupZone || areaName)}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex items-center gap-1 font-semibold text-[#ff6b7e] hover:underline"
                      >
                        <ExternalLink size={12} /> Google Search
                      </a>
                      {slot.link && !slot.link.includes('google.com/maps') && (
                        <a
                          href={slot.link}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 text-neutral-400 hover:text-white"
                        >
                          <ExternalLink size={11} /> Venue details
                        </a>
                      )}
                    </div>
                  </div>
                </div>

                {/* Inter-stop travel path connector */}
                {nextSlot && (
                  <div className="ml-4 sm:ml-6 flex flex-wrap items-center justify-between gap-2 border-l-2 border-dashed border-[#DC143C]/45 pl-4 py-1.5 text-xs">
                    <div className="flex flex-wrap items-center gap-2 text-neutral-300">
                      <span className="inline-flex items-center gap-1 rounded-md bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-white border border-white/10">
                        {legMode === 'WALK' ? (
                          <Footprints size={12} className="text-neutral-300" />
                        ) : legMode === 'TRAIN' ? (
                          <TrainFront size={12} className="text-neutral-300" />
                        ) : (
                          <CarFront size={12} className="text-neutral-300" />
                        )}
                        {legMode === 'WALK' ? 'Walk' : legMode === 'TRAIN' ? 'Train / Auto' : 'Auto / Cab'}
                      </span>
                      <span className="inline-flex items-center gap-1 text-neutral-200 font-medium">
                        <Clock size={12} className="text-[#DC143C]" />
                        {legMinutes > 0 ? `${legMinutes} min` : 'Short hop'}
                      </span>
                      {typeof legDistance === 'number' && legDistance > 0 && (
                        <span className="text-neutral-400">· {legDistance.toFixed(1)} km</span>
                      )}
                      {legCost > 0 ? (
                        <span className="text-neutral-400">· ~₹{legCost}/head</span>
                      ) : (
                        <span className="text-emerald-400/90">· Free</span>
                      )}
                      {slot.travelToNextRouteSummary && (
                        <span className="hidden md:inline text-[11px] text-neutral-500 truncate max-w-xs">
                          ({slot.travelToNextRouteSummary})
                        </span>
                      )}
                    </div>

                    <a
                      href={buildLegDirectionsUrl(slot, nextSlot, areaName)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#ff6b7e] hover:underline"
                    >
                      Leg directions <Navigation size={11} />
                    </a>
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>
    </section>
  );
}
