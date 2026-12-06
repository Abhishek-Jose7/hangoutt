'use client';

import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { preload } from 'react-dom';
import Link from 'next/link';
import Image from 'next/image';
import Map from '@/components/Map';
import { useAuth } from '@clerk/nextjs';
import {
  Plus,
  Minus,
  Target,
  CloudSun,
  Navigation,
  Phone,
  MapPin,
  ShieldCheck,
  Train,
  Layers,
  ArrowUpRight,
} from 'lucide-react';
import { Card } from '@/components/ui/card';

// ── 1. Fast GPU Scroll Reveal Component ──
function ScrollReveal({
  children,
  className = '',
  delayMs = 0,
}: {
  children: React.ReactNode;
  className?: string;
  delayMs?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsVisible(true);
          observer.unobserve(entry.target);
        }
      },
      { threshold: 0.08, rootMargin: '0px 0px -36px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      style={delayMs ? { transitionDelay: `${delayMs}ms` } : undefined}
      className={`transition-[opacity,transform] duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] will-change-[opacity,transform] ${isVisible ? 'translate-y-0 opacity-100' : 'translate-y-6 opacity-0'
        } ${className}`}
    >
      {children}
    </div>
  );
}

// ── 2. Interactive Mumbai Midpoint Simulation Card (Matches Hero Console) ──
const MIDPOINT_CORRIDORS = [
  {
    id: 'bandra',
    label: 'Bandra West',
    zone: 'WESTERN CORRIDOR',
    fairness: '94%',
    avgEta: '21 min',
    spread: '9 min delta',
    origins: [
      { num: '01', area: 'Andheri West', eta: '22m rail' },
      { num: '02', area: 'Dadar', eta: '15m rail' },
      { num: '03', area: 'Lower Parel', eta: '24m road' },
    ],
  },
  {
    id: 'lower-parel',
    label: 'Lower Parel',
    zone: 'CENTRAL INTERCHANGE',
    fairness: '92%',
    avgEta: '24 min',
    spread: '10 min delta',
    origins: [
      { num: '01', area: 'Colaba', eta: '20m road' },
      { num: '02', area: 'Bandra', eta: '22m rail' },
      { num: '03', area: 'Chembur', eta: '29m rail' },
    ],
  },
  {
    id: 'thane-vashi',
    label: 'Ghatkopar · Powai',
    zone: 'EAST-THANE AXIS',
    fairness: '91%',
    avgEta: '26 min',
    spread: '11 min delta',
    origins: [
      { num: '01', area: 'Thane West', eta: '23m rail' },
      { num: '02', area: 'Vashi', eta: '31m rail' },
      { num: '03', area: 'Andheri East', eta: '24m metro' },
    ],
  },
];

const CURATED_INDEX_PREVIEW = [
  {
    num: '01',
    name: '145 Bandra',
    meta: 'Pali Hill · Bandra West',
    tag: 'CAFE & NIGHTLIFE',
    image: '/images/venues/GOOGLE_ChIJ79f2HxXJ5zsRDG_Wh5odPUA.jpg',
  },
  {
    num: '02',
    name: 'Doolally Taproom',
    meta: 'Andheri West · Link Road',
    tag: 'CRAFT & GAMES',
    image: '/images/venues/curated_doolally_andheri.jpg',
  },
  {
    num: '03',
    name: 'Sea Lounge',
    meta: 'Apollo Bunder · Colaba',
    tag: 'HERITAGE LOUNGE',
    image: '/images/venues/GOOGLE_ChIJG0ZGxsDR5zsR24ossyI9Fh4.jpg',
  },
  {
    num: '04',
    name: 'Leopold Cafe',
    meta: 'Colaba Causeway · Fort',
    tag: 'CLASSIC MEETUP',
    image: '/images/venues/GOOGLE_ChIJqSNr-8DR5zsRosXwmBExzRw.jpg',
  },
];

function InteractiveMidpointConsole() {
  const [corridorId, setCorridorId] = useState<string>('bandra');
  const activeCorridor =
    MIDPOINT_CORRIDORS.find((item) => item.id === corridorId) ?? MIDPOINT_CORRIDORS[0];

  return (
    <div className="bg-stone-950/85 border border-stone-800/80 backdrop-blur-md rounded-[12px] p-6 sm:p-8 flex flex-col justify-between gap-6 shadow-[0_20px_50px_rgba(0,0,0,0.55)] h-full">
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-2 h-2 rounded-full bg-[#DC143C] animate-pulse shadow-[0_0_8px_#DC143C]" />
            <span className="font-mono text-[9px] text-[#DC143C] tracking-[0.25em] uppercase font-bold">
              MIDPOINT CONSOLE // LIVE GEOMETRY
            </span>
          </div>
          <span className="font-mono text-[9px] text-neutral-500 uppercase tracking-widest">
            MMR TRANSIT BALANCED
          </span>
        </div>

        <div className="space-y-2">
          <h3 className="font-campus text-xl sm:text-2xl font-bold text-white uppercase tracking-wide">
            Centroid Transit Sync
          </h3>
          <p className="font-sans font-light text-neutral-400 text-sm leading-relaxed max-w-xl">
            Stop defaulting to one friend&apos;s neighborhood. Select sample start pins across the
            Mumbai Metropolitan Region — Mumbai, Navi Mumbai, Thane, Kalyan-Dombivli, Vasai-Virar &amp; Panvel — to balance rail and road commute spread.
          </p>
        </div>

        {/* Corridor selector matching Hero pill rhythm */}
        <div className="flex flex-wrap gap-2">
          {MIDPOINT_CORRIDORS.map((corridor) => {
            const selected = corridor.id === corridorId;
            return (
              <button
                key={corridor.id}
                type="button"
                onClick={() => setCorridorId(corridor.id)}
                className={`px-3.5 py-2 rounded-[8px] font-mono text-[10px] tracking-[0.16em] uppercase transition-all duration-200 cursor-pointer border ${selected
                  ? 'bg-stone-900 text-white border-[#DC143C]/60 shadow-[0_0_16px_rgba(220,20,60,0.2)]'
                  : 'bg-[#0D0A08]/80 text-neutral-400 border-stone-850 hover:text-white hover:border-stone-700'
                  }`}
              >
                {corridor.label}
              </button>
            );
          })}
        </div>

        {/* Embedded HUD Console Window */}
        <div className="bg-[#0D0A08]/95 border border-stone-850 rounded-[12px] p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/70 pb-3">
            <div className="flex items-center gap-2.5">
              <Target className="w-4 h-4 text-[#DC143C]" />
              <span className="font-campus text-sm font-bold text-white uppercase tracking-wider">
                {activeCorridor.label}
              </span>
              <span className="font-mono text-[9px] text-neutral-500 uppercase tracking-widest hidden sm:inline">
                {`// ${activeCorridor.zone}`}
              </span>
            </div>
            <span className="font-mono text-[10px] font-bold text-[#00E5A0] bg-[#18392B]/80 border border-[#00E5A0]/50 px-2.5 py-0.5 rounded-full">
              {activeCorridor.fairness} FAIRNESS
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {activeCorridor.origins.map((origin) => (
              <div
                key={origin.num}
                className="flex items-center gap-3 px-3.5 py-2.5 rounded-[10px] bg-stone-950/90 border border-stone-850"
              >
                <span className="w-6 h-6 rounded-full flex items-center justify-center text-[9px] font-mono font-bold bg-[#18392B] text-[#00E5A0] border-2 border-[#00E5A0] flex-shrink-0">
                  {origin.num}
                </span>
                <div className="min-w-0">
                  <p className="font-campus text-[11px] font-bold text-white uppercase tracking-wider truncate">
                    {origin.area}
                  </p>
                  <p className="font-mono text-[9px] text-neutral-400 flex items-center gap-1 mt-0.5">
                    <Train className="w-3 h-3 text-[#DC143C]" />
                    <span>{origin.eta}</span>
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom HUD Capsule mirroring Hero Footer + Cream Button */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-4 border-t border-stone-800/60">
        <div className="flex items-center gap-5 font-mono text-[10px] tracking-widest uppercase">
          <div>
            <div className="text-neutral-500 text-[8.5px]">AVG TRAVEL</div>
            <div className="text-white font-bold mt-0.5">{activeCorridor.avgEta}</div>
          </div>
          <div className="w-[1px] h-7 bg-stone-800" />
          <div>
            <div className="text-neutral-500 text-[8.5px]">SPREAD VARIANCE</div>
            <div className="text-[#00E5A0] font-bold mt-0.5">{activeCorridor.spread}</div>
          </div>
        </div>

        <Link
          href="/map"
          className="px-5 py-2.5 bg-[#FBEBE2] hover:bg-[#F2D6C5] text-[#1E1511] font-mono text-[9px] font-bold uppercase tracking-[0.22em] transition-all duration-300 flex items-center justify-center gap-2 rounded-[6px] active:scale-[0.98]"
        >
          <span>Explore Live Map</span>
          <ArrowUpRight className="w-3.5 h-3.5" />
        </Link>
      </div>
    </div>
  );
}

// ── 3. Smooth Scroll-Synced Protocol Sequence (Matches Hero Left Rail) ──
const PROTOCOL_STEPS = [
  {
    num: '01',
    phase: 'SETUP',
    title: 'Create Group',
    summary: 'Open a group workspace in 30 seconds.',
    desc: 'Pick outing date, vibe tags, and activity focus tuned across Mumbai, Navi Mumbai, Thane, Kalyan-Dombivli, Vasai-Virar & Panvel.',
    metric: 'WORKSPACE // < 30 SEC',
  },
  {
    num: '02',
    phase: 'SYNC',
    title: 'Share Invite Pin',
    summary: 'Distribute one short 8-character code.',
    desc: 'Every member drops their start station or locality pin plus private per-head budget limit without exposing it to the chat.',
    metric: 'DISCLOSURE // SEALED',
  },
  {
    num: '03',
    phase: 'COMPUTE',
    title: 'Compute Routes',
    summary: 'Balance travel time against budget ceiling.',
    desc: 'Transit geometry scores rail and road travel fairness alongside verified opening hours, venue categories, and group spend limits.',
    metric: 'TIERS // 3 OPTIONS',
  },
  {
    num: '04',
    phase: 'LOCK',
    title: 'Vote & Lock',
    summary: 'Consensus confirms the final itinerary.',
    desc: 'Cast votes directly in the group workspace. When everyone votes or the deadline hits, the winning plan locks automatically.',
    metric: 'CONSENSUS // AUTHORITATIVE',
  },
];

function ProtocolSequence({
  timelineFillRef,
  activeStep,
  onRegisterStepNode,
}: {
  timelineFillRef: React.RefObject<HTMLDivElement | null>;
  activeStep: number;
  onRegisterStepNode: (idx: number, el: HTMLDivElement | null) => void;
}) {
  const scrollToStep = (idx: number) => {
    const el = document.getElementById(`protocol-step-${idx}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-16 items-start">
      {/* Left Sticky Editorial Rail matching Hero Left Sidebar */}
      <div className="lg:col-span-5 lg:sticky lg:top-28 space-y-8">
        <div className="space-y-3">
          <span className="font-mono text-[10px] font-bold uppercase tracking-[0.28em] text-[#00E5A0] block">
            PROTOCOL SEQUENCE // 02
          </span>
          <h2 className="font-campus text-3xl sm:text-5xl text-white font-bold leading-[1.08] tracking-[0.04em] uppercase">
            From Invite To{' '}
            <span className="font-serif-display italic lowercase font-normal text-[#DC143C]">
              consensus
            </span>
          </h2>
          <p className="font-sans font-light text-sm text-neutral-400 leading-relaxed max-w-md">
            Scroll continuously to step through the planning pipeline, or jump directly to any
            phase on the rail below.
          </p>
        </div>

        {/* Exact Hero Left Category-Rail Pattern */}
        <div className="flex flex-row items-stretch select-none pt-2">
          <div className="hidden sm:flex flex-col gap-16 items-center mr-8 border-r border-stone-800/50 pr-6 justify-center">
            <span className="transform -rotate-90 origin-center whitespace-nowrap text-[9px] tracking-[0.35em] font-mono text-neutral-500 uppercase">
              • .
            </span>
            <span className="transform -rotate-90 origin-center whitespace-nowrap text-[9px] tracking-[0.35em] font-mono text-neutral-500 uppercase">
              • .
            </span>
          </div>

          <div className="flex flex-col items-start justify-center gap-3">
            {PROTOCOL_STEPS.map((step, idx) => {
              const isCurrent = idx === activeStep;
              return (
                <button
                  key={step.num}
                  type="button"
                  onClick={() => scrollToStep(idx)}
                  className="text-left transition-all duration-300 cursor-pointer focus:outline-none py-0.5"
                >
                  {isCurrent ? (
                    <span className="font-serif-display text-3xl sm:text-4xl font-normal tracking-tight text-white leading-none flex items-baseline gap-2">
                      {step.title}
                      <span className="font-mono text-xs text-[#00E5A0] font-normal">
                        ({step.num})
                      </span>
                    </span>
                  ) : (
                    <span className="font-campus text-xs sm:text-sm text-neutral-500 hover:text-neutral-300 tracking-wider">
                      {`${step.num} // ${step.title}`}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Step Telemetry Readout Pill */}
        <div className="bg-stone-950/75 backdrop-blur-md border border-stone-850 rounded-[12px] px-5 py-4 flex items-center justify-between gap-4 max-w-md">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-2.5 h-2.5 rounded-full bg-[#DC143C] animate-pulse shadow-[0_0_8px_#DC143C] flex-shrink-0" />
            <div className="min-w-0">
              <div className="font-mono text-[8.5px] text-neutral-500 uppercase tracking-widest">
                ACTIVE STAGE
              </div>
              <div className="font-campus text-xs font-bold text-white uppercase tracking-wider truncate">
                {PROTOCOL_STEPS[activeStep]?.num} · {PROTOCOL_STEPS[activeStep]?.title}
              </div>
            </div>
          </div>
          <span className="font-mono text-[9px] text-[#00E5A0] tracking-widest uppercase flex-shrink-0">
            {PROTOCOL_STEPS[activeStep]?.phase}
          </span>
        </div>
      </div>

      {/* Right Scroll-Linked Vertical Spine + Cards */}
      <div className="lg:col-span-7 relative pl-10 sm:pl-14 space-y-8">
        <div className="absolute left-3.5 sm:left-5 top-3 bottom-3 w-[2px] bg-stone-900 rounded-full overflow-hidden">
          <div
            ref={timelineFillRef}
            style={{ transform: 'scaleY(0.15)', transformOrigin: 'top' }}
            className="w-full h-full bg-gradient-to-b from-[#DC143C] via-[#FB7185] to-[#00E5A0] will-change-transform"
          />
        </div>

        {PROTOCOL_STEPS.map((step, idx) => {
          const isCurrent = idx === activeStep;
          const isPassed = idx <= activeStep;
          return (
            <div
              key={step.num}
              id={`protocol-step-${idx}`}
              ref={(el) => onRegisterStepNode(idx, el)}
              className={`timeline-step relative transition-[opacity,transform] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] ${isCurrent ? 'opacity-100 translate-x-0' : isPassed ? 'opacity-80' : 'opacity-50'
                }`}
            >
              {/* Circular Node Badge on Spine (Matches Map.tsx beacons) */}
              <div
                className={`absolute -left-[34px] sm:-left-[44px] top-7 w-7 h-7 rounded-full flex items-center justify-center text-[9px] font-mono font-bold transition-all duration-300 border-2 ${isCurrent
                  ? 'bg-[#2a0b12] text-white border-[#DC143C] shadow-[0_0_12px_rgba(220,20,60,0.65)] scale-110'
                  : isPassed
                    ? 'bg-[#18392B] text-[#00E5A0] border-[#00E5A0]'
                    : 'bg-stone-950 text-neutral-500 border-stone-800'
                  }`}
              >
                {step.num}
              </div>

              <div
                className={`bg-stone-950/85 backdrop-blur-md rounded-[12px] p-6 sm:p-7 border transition-colors duration-300 ${isCurrent
                  ? 'border-[#DC143C]/45 shadow-[0_16px_45px_rgba(0,0,0,0.65)]'
                  : 'border-stone-850 hover:border-stone-800'
                  }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <span
                    className={`font-mono text-[9.5px] font-bold uppercase tracking-[0.24em] ${isCurrent ? 'text-[#DC143C]' : 'text-[#00E5A0]'
                      }`}
                  >
                    {step.num} / {step.phase}
                  </span>
                  <span className="font-mono text-[9px] text-neutral-500 uppercase tracking-widest">
                    {step.metric}
                  </span>
                </div>

                <h3 className="font-campus text-xl sm:text-2xl text-white font-bold uppercase tracking-wide">
                  {step.title}
                </h3>
                <p className="font-mono text-[11px] text-neutral-300 mt-1.5">{step.summary}</p>
                <p className="font-sans font-light text-neutral-400 text-sm leading-relaxed mt-3">
                  {step.desc}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── 5. Venue Telemetry Type ──
interface VenuePin {
  id: string;
  name: string;
  place: string;
  category: string;
  lat: number;
  lng: number;
  mapX: number;
  mapY: number;
  num: string;
  address: string;
  phone: string;
  connections: string;
  description: string;
  image: string;
}

type VenueSeed = {
  name: string;
  place: string;
  address: string;
  lat: number;
  lng: number;
  description: string;
};

const CATEGORY_VENUES: Record<string, VenueSeed[]> = {
  Bowling: [
    { name: 'Smaaash Lower Parel', place: 'Lower Parel, Mumbai', address: 'Kamala Mills Compound, Senapati Bapat Marg', lat: 19.0034, lng: 72.8276, description: 'Bowling lanes, arcade play, and group-friendly dining inside a central mill district.' },
    { name: 'Timezone Inorbit Malad', place: 'Malad West, Mumbai', address: 'Inorbit Mall, Link Road', lat: 19.1731, lng: 72.8355, description: 'Bright bowling and arcade floor suited for casual friend groups.' },
    { name: 'Amoeba Sports Bar', place: 'Bandra West, Mumbai', address: 'Linking Road, Bandra West', lat: 19.0621, lng: 72.8345, description: 'Compact bowling setup near Bandra dining lanes and late-night cafes.' },
    { name: 'Hakone Entertainment Centre', place: 'Powai, Mumbai', address: 'Hiranandani Gardens, Powai', lat: 19.1191, lng: 72.9094, description: 'Bowling, karting, and indoor games for mixed activity plans.' },
    { name: 'The Game Palacio', place: 'Bandra Kurla Complex, Mumbai', address: 'BKC, Bandra East', lat: 19.0678, lng: 72.8672, description: 'Premium gaming venue with boutique bowling and food options.' },
    { name: 'Timezone Phoenix Marketcity', place: 'Kurla, Mumbai', address: 'Phoenix Marketcity, LBS Marg', lat: 19.0865, lng: 72.8897, description: 'Large mall entertainment floor with bowling-style games and arcades.' },
    { name: 'Shott Mumbai', place: 'Andheri West, Mumbai', address: 'Fun Republic Lane, Andheri West', lat: 19.1352, lng: 72.8311, description: 'Social gaming venue with bowling, pool, and party-ready seating.' },
    { name: 'Smaaash R City', place: 'Ghatkopar West, Mumbai', address: 'R City Mall, LBS Marg', lat: 19.0997, lng: 72.9169, description: 'Accessible central-suburban bowling and arcade hub.' },
    { name: 'Game Ranch', place: 'Thane West, Mumbai', address: 'Korum Mall, Eastern Express Highway', lat: 19.2054, lng: 72.9712, description: 'Group gaming stop for northern Mumbai and Thane meetups.' },
    { name: 'Namco Funscape', place: 'Vashi, Navi Mumbai', address: 'Inorbit Mall, Vashi', lat: 19.0651, lng: 72.9986, description: 'Family-friendly bowling and arcade option near the harbour side.' },
  ],
  Arcades: [
    { name: 'The Game Palacio', place: 'Bandra Kurla Complex, Mumbai', address: 'BKC, Bandra East', lat: 19.0678, lng: 72.8672, description: 'Upscale arcade games, bowling, and food in a polished group setting.' },
    { name: 'Smaaash Lower Parel', place: 'Lower Parel, Mumbai', address: 'Kamala Mills Compound', lat: 19.0034, lng: 72.8276, description: 'VR rides, cricket simulators, arcades, and bowling under one roof.' },
    { name: 'Timezone Oberoi Mall', place: 'Goregaon East, Mumbai', address: 'Oberoi Mall, Western Express Highway', lat: 19.1738, lng: 72.8607, description: 'Reliable arcade floor for competitive games and quick mall food.' },
    { name: 'Timezone Phoenix Marketcity', place: 'Kurla, Mumbai', address: 'Phoenix Marketcity, LBS Marg', lat: 19.0865, lng: 72.8897, description: 'Large arcade selection near cinemas and restaurants.' },
    { name: 'Timezone R City Mall', place: 'Ghatkopar West, Mumbai', address: 'R City Mall, LBS Marg', lat: 19.0997, lng: 72.9169, description: 'Central arcade pick with easy access from eastern suburbs.' },
    { name: 'Shott Mumbai', place: 'Andheri West, Mumbai', address: 'Fun Republic Lane', lat: 19.1352, lng: 72.8311, description: 'Games, bowling, and social challenges for energetic groups.' },
    { name: 'Amoeba Sports Bar', place: 'Bandra West, Mumbai', address: 'Linking Road', lat: 19.0621, lng: 72.8345, description: 'Classic arcade and bowling stop close to Bandra food streets.' },
    { name: 'Busters', place: 'Andheri West, Mumbai', address: 'Infiniti Mall, New Link Road', lat: 19.1413, lng: 72.8314, description: 'Arcade machines and quick games inside a busy mall circuit.' },
    { name: 'Funky Monkeys Play Center', place: 'Lower Parel, Mumbai', address: 'Palladium, High Street Phoenix', lat: 18.9942, lng: 72.8248, description: 'Good option for family outings with younger players.' },
    { name: 'Namco Funscape', place: 'Vashi, Navi Mumbai', address: 'Inorbit Mall, Vashi', lat: 19.0651, lng: 72.9986, description: 'Arcade and redemption games for Navi Mumbai meetups.' },
  ],
  Cafes: [
    { name: 'Subko Coffee', place: 'Bandra West, Mumbai', address: 'Chapel Road, Bandra West', lat: 19.0555, lng: 72.8292, description: 'Specialty coffee, baked goods, and a strong creative-neighborhood feel.' },
    { name: 'Blue Tokai Coffee Roasters', place: 'Mahalaxmi, Mumbai', address: 'Mahalaxmi, Mumbai', lat: 18.9827, lng: 72.8228, description: 'Reliable specialty coffee and quiet seating for pre-plan meetups.' },
    { name: 'Kala Ghoda Cafe', place: 'Fort, Mumbai', address: 'Ropewalk Lane, Kala Ghoda', lat: 18.9282, lng: 72.8324, description: 'Compact heritage cafe with easy access to museums and galleries.' },
    { name: 'Leaping Windows', place: 'Andheri West, Mumbai', address: 'Yari Road, Versova', lat: 19.1329, lng: 72.8147, description: 'Comic-book cafe with a relaxed basement library vibe.' },
    { name: 'Prithvi Cafe', place: 'Juhu, Mumbai', address: 'Prithvi Theatre, Juhu Church Road', lat: 19.1066, lng: 72.8258, description: 'Open-air cultural cafe attached to one of Mumbais beloved theatres.' },
    { name: 'Candies', place: 'Bandra West, Mumbai', address: 'Pali Hill, Bandra West', lat: 19.0627, lng: 72.8267, description: 'Layered terrace cafe good for low-pressure group conversations.' },
    { name: 'The Nutcracker', place: 'Kala Ghoda, Mumbai', address: 'Modern House, Dr VB Gandhi Marg', lat: 18.9297, lng: 72.8325, description: 'All-day cafe known for brunch plates and dessert-led plans.' },
    { name: 'Birdsong Organic Cafe', place: 'Bandra West, Mumbai', address: 'Waroda Road, Bandra West', lat: 19.0535, lng: 72.8286, description: 'Organic cafe with warm interiors and easy walking access.' },
    { name: 'Bastian Cafe', place: 'Bandra West, Mumbai', address: 'Linking Road, Bandra West', lat: 19.0632, lng: 72.8347, description: 'Polished cafe-dining stop for elevated casual plans.' },
    { name: 'Suzette Creperie', place: 'Nariman Point, Mumbai', address: 'Atlanta Building, Nariman Point', lat: 18.9254, lng: 72.8238, description: 'French-style crepes and coffee near the sea-facing business district.' },
  ],
  Garden: [
    { name: 'Hanging Gardens', place: 'Malabar Hill, Mumbai', address: 'Ridge Road, Malabar Hill', lat: 18.9567, lng: 72.8054, description: 'Terraced garden with sunset views over Marine Drive.' },
    { name: 'Priyadarshini Park', place: 'Napean Sea Road, Mumbai', address: 'Napean Sea Road', lat: 18.9612, lng: 72.7995, description: 'Sea-facing green space for breezy walks and low-cost plans.' },
    { name: 'Five Gardens', place: 'Dadar Parsi Colony, Mumbai', address: 'Dadar East', lat: 19.0191, lng: 72.8537, description: 'Leafy heritage garden cluster suited for quieter daytime meetups.' },
    { name: 'Horniman Circle Garden', place: 'Fort, Mumbai', address: 'Horniman Circle, Fort', lat: 18.9322, lng: 72.8347, description: 'Historic garden ring near cafes, galleries, and offices.' },
    { name: 'Joggers Park', place: 'Bandra West, Mumbai', address: 'Carter Road, Bandra West', lat: 19.0701, lng: 72.8224, description: 'Promenade-side garden for casual evening walks.' },
    { name: 'Powai Garden', place: 'Powai, Mumbai', address: 'Hiranandani Gardens', lat: 19.1197, lng: 72.9116, description: 'Planned green spaces close to Powai cafes and restaurants.' },
    { name: 'Maharashtra Nature Park', place: 'Dharavi, Mumbai', address: 'Near Sion-Bandra Link Road', lat: 19.0445, lng: 72.8547, description: 'Urban nature park with trails near the citys geographic middle.' },
    { name: 'Sanjay Gandhi National Park', place: 'Borivali East, Mumbai', address: 'Western Express Highway', lat: 19.2147, lng: 72.9106, description: 'Large forested park for outdoorsy groups and day plans.' },
    { name: 'Veermata Jijabai Bhosale Udyan', place: 'Byculla, Mumbai', address: 'Dr Babasaheb Ambedkar Road', lat: 18.979, lng: 72.8351, description: 'Historic botanical grounds next to the Bhau Daji Lad Museum.' },
    { name: 'Sagar Upvan', place: 'Colaba, Mumbai', address: 'Sassoon Dock, Colaba', lat: 18.9143, lng: 72.8234, description: 'Quiet botanical garden near the southern waterfront.' },
  ],
  Museums: [
    { name: 'CSMVS Museum', place: 'Kala Ghoda, Mumbai', address: 'Mahatma Gandhi Road, Fort', lat: 18.9269, lng: 72.8327, description: 'Major Indo-Saracenic museum covering art, sculpture, and history.' },
    { name: 'Dr Bhau Daji Lad Museum', place: 'Byculla, Mumbai', address: 'Jijamata Udyan, Byculla', lat: 18.979, lng: 72.8351, description: 'Mumbais oldest museum, excellent for culture-first itineraries.' },
    { name: 'National Gallery of Modern Art', place: 'Fort, Mumbai', address: 'Sir Cowasji Jehangir Public Hall', lat: 18.9258, lng: 72.8325, description: 'Modern and contemporary art in a heritage gallery building.' },
    { name: 'Mani Bhavan Gandhi Museum', place: 'Gamdevi, Mumbai', address: 'Laburnum Road, Gamdevi', lat: 18.9596, lng: 72.8117, description: 'Historic Gandhi residence with archives and intimate exhibits.' },
    { name: 'RBI Monetary Museum', place: 'Fort, Mumbai', address: 'Amar Building, Sir PM Road', lat: 18.9326, lng: 72.8361, description: 'Compact museum for currency, banking, and finance history.' },
    { name: 'Nehru Science Centre', place: 'Worli, Mumbai', address: 'Dr E Moses Road, Worli', lat: 18.9908, lng: 72.8174, description: 'Interactive science exhibits for families and curious groups.' },
    { name: 'Bandra-Worli Sea Link View Gallery', place: 'Bandra Reclamation, Mumbai', address: 'Bandra Reclamation Promenade', lat: 19.0467, lng: 72.8193, description: 'Infrastructure-view stop that pairs well with seaside walks.' },
    { name: 'BEST Transport Museum', place: 'Wadala, Mumbai', address: 'Anik Depot, Wadala', lat: 19.0265, lng: 72.8768, description: 'Transit-history museum for transport and city-planning fans.' },
    { name: 'Bhau Daji Lad Special Exhibits', place: 'Byculla, Mumbai', address: 'Rani Baug, Byculla', lat: 18.9789, lng: 72.835, description: 'Rotating exhibits in a restored Victorian museum interior.' },
    { name: 'CST Heritage Gallery', place: 'Fort, Mumbai', address: 'Chhatrapati Shivaji Maharaj Terminus', lat: 18.9402, lng: 72.8356, description: 'Railway heritage and architecture inside a UNESCO precinct.' },
  ],
  Beaches: [
    { name: 'Juhu Beach', place: 'Juhu, Mumbai', address: 'Juhu Tara Road', lat: 19.0988, lng: 72.8267, description: 'Classic beach hangout with street food and sunset walks.' },
    { name: 'Girgaum Chowpatty', place: 'Marine Drive, Mumbai', address: 'Queens Necklace, Girgaum', lat: 18.9543, lng: 72.8121, description: 'Central seaside stop for snacks and skyline views.' },
    { name: 'Versova Beach', place: 'Andheri West, Mumbai', address: 'Versova, Andheri West', lat: 19.1351, lng: 72.8119, description: 'Longer shoreline near cafes and creative neighborhoods.' },
    { name: 'Aksa Beach', place: 'Malad West, Mumbai', address: 'Aksa Village, Malad West', lat: 19.175, lng: 72.7956, description: 'Wide beach option for relaxed day trips from the suburbs.' },
    { name: 'Madh Island Beach', place: 'Madh, Mumbai', address: 'Madh Island', lat: 19.1477, lng: 72.7958, description: 'Quieter coastal stretch suited for slower plans.' },
    { name: 'Gorai Beach', place: 'Borivali West, Mumbai', address: 'Gorai, Borivali West', lat: 19.2317, lng: 72.7822, description: 'Northern beach outing often paired with ferry rides.' },
    { name: 'Marve Beach', place: 'Malad West, Mumbai', address: 'Marve Road', lat: 19.1862, lng: 72.7829, description: 'Suburban beach with access toward Manori and Gorai.' },
    { name: 'Dadar Chowpatty', place: 'Dadar West, Mumbai', address: 'Shivaji Park seafront', lat: 19.019, lng: 72.8122, description: 'Convenient central beach walk near Shivaji Park.' },
    { name: 'Worli Sea Face', place: 'Worli, Mumbai', address: 'Worli Sea Face Promenade', lat: 19.0169, lng: 72.8174, description: 'Windy promenade and sea-link views for quick meetups.' },
    { name: 'Carter Road Promenade', place: 'Bandra West, Mumbai', address: 'Carter Road, Bandra West', lat: 19.0705, lng: 72.8223, description: 'Rocky seafront promenade with cafes nearby.' },
  ],
  Restaurants: [
    { name: 'The Bombay Canteen', place: 'Lower Parel, Mumbai', address: 'Kamala Mills, Lower Parel', lat: 19.0024, lng: 72.8285, description: 'Inventive Indian plates and a polished group-dining room.' },
    { name: 'Trishna', place: 'Kala Ghoda, Mumbai', address: 'Sai Baba Marg, Fort', lat: 18.9301, lng: 72.833, description: 'Famous seafood restaurant known for crab and coastal dishes.' },
    { name: 'Britannia and Co.', place: 'Ballard Estate, Mumbai', address: 'Wakefield House, Ballard Estate', lat: 18.9346, lng: 72.8407, description: 'Historic Parsi restaurant with old-Bombay character.' },
    { name: 'Khyber', place: 'Fort, Mumbai', address: 'Mahatma Gandhi Road, Kala Ghoda', lat: 18.9287, lng: 72.8321, description: 'North Indian dining in a heritage art district.' },
    { name: 'Bademiya', place: 'Colaba, Mumbai', address: 'Tulloch Road, Colaba', lat: 18.9236, lng: 72.8328, description: 'Late-night kebab institution for casual groups.' },
    { name: 'Masque', place: 'Mahalaxmi, Mumbai', address: 'Laxmi Woollen Mill, Mahalaxmi', lat: 18.9829, lng: 72.8242, description: 'Modern tasting-menu restaurant for premium plans.' },
    { name: 'O Pedro', place: 'BKC, Mumbai', address: 'Jet Airways Godrej BKC, Bandra East', lat: 19.0663, lng: 72.8671, description: 'Goan-inspired food and cocktails in a lively central hub.' },
    { name: 'Yauatcha', place: 'BKC, Mumbai', address: 'Raheja Tower, Bandra Kurla Complex', lat: 19.0609, lng: 72.8626, description: 'Dim sum and tea-house dining for refined group meals.' },
    { name: 'Leopold Cafe', place: 'Colaba, Mumbai', address: 'Colaba Causeway', lat: 18.9226, lng: 72.8317, description: 'Iconic casual restaurant on the Colaba walking circuit.' },
    { name: 'Cafe Madras', place: 'Matunga East, Mumbai', address: 'Bhaudaji Road, Matunga', lat: 19.0278, lng: 72.8554, description: 'Legendary South Indian breakfast and filter coffee spot.' },
  ],
  'Sport Centers': [
    { name: 'NSCI Dome', place: 'Worli, Mumbai', address: 'Lala Lajpatrai Marg, Worli', lat: 19.012, lng: 72.846, description: 'Indoor sports and events complex close to central Mumbai.' },
    { name: 'Bandra Gymkhana', place: 'Bandra West, Mumbai', address: 'St Andrews Road, Bandra West', lat: 19.0585, lng: 72.8315, description: 'Historic club with courts and social sports facilities.' },
    { name: 'Khar Gymkhana', place: 'Khar West, Mumbai', address: '13th Road, Khar West', lat: 19.0716, lng: 72.8343, description: 'Neighborhood club with racquet sports and swimming.' },
    { name: 'Wankhede Stadium', place: 'Churchgate, Mumbai', address: 'D Road, Churchgate', lat: 18.9288, lng: 72.8258, description: 'Iconic cricket venue near Marine Drive and Churchgate.' },
    { name: 'Brabourne Stadium', place: 'Churchgate, Mumbai', address: 'Veer Nariman Road', lat: 18.9322, lng: 72.824, description: 'Classic sports ground and club near the south Mumbai core.' },
    { name: 'Andheri Sports Complex', place: 'Andheri West, Mumbai', address: 'JP Road, Andheri West', lat: 19.1292, lng: 72.8374, description: 'Large public sports complex with track and indoor facilities.' },
    { name: 'Juhu Vile Parle Gymkhana', place: 'Juhu, Mumbai', address: 'Juhu Scheme, Vile Parle West', lat: 19.1074, lng: 72.8378, description: 'Suburban club with sports courts and social spaces.' },
    { name: 'MIG Cricket Club', place: 'Bandra East, Mumbai', address: 'Gandhi Nagar, Bandra East', lat: 19.0612, lng: 72.8497, description: 'Cricket-focused club near BKC and Bandra East.' },
    { name: 'Priyadarshini Park Track', place: 'Napean Sea Road, Mumbai', address: 'Priyadarshini Park', lat: 18.9612, lng: 72.7995, description: 'Outdoor track and sports-friendly green space by the sea.' },
    { name: 'Goregaon Sports Club', place: 'Malad West, Mumbai', address: 'Link Road, Malad West', lat: 19.1783, lng: 72.8386, description: 'Large club facility for northern suburban meetups.' },
  ],
};

const CATEGORY_IMAGES = ['/images/cafe_active.webp', '/images/cafe_2.webp', '/images/cafe_1.webp'];

const ALL_VENUE_PINS: VenuePin[] = Object.entries(CATEGORY_VENUES).flatMap(([category, venues]) =>
  venues.map((venue, index) => ({
    ...venue,
    id: category.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') + '-' + String(index + 1).padStart(2, '0'),
    category,
    mapX: 640 + index * 12,
    mapY: 300 + index * 18,
    num: String(index + 1).padStart(2, '0'),
    phone: 'Listing varies',
    connections: 'Mumbai transit // dynamic',
    image: CATEGORY_IMAGES[index % CATEGORY_IMAGES.length],
  }))
);

const CATEGORIES = [
  'Bowling',
  'Arcades',
  'Cafes',
  'Garden',
  'Museums',
  'Beaches',
  'Restaurants',
  'Sport Centers',
];

const INITIAL_VENUE_PIN = ALL_VENUE_PINS.find((v) => v.id === 'cafes-01') ?? ALL_VENUE_PINS[0];

// Preload the central Bandra West z=14 tiles around Subko Coffee so they hit <head> at t=0
// and match MapLibre's HTMLImageElement (crossOrigin="anonymous") cache immediately on mount.
const HERO_PRELOAD_TILES = (() => {
  const z = 14;
  const n = 2 ** z;
  const cx = Math.floor(((INITIAL_VENUE_PIN.lng + 180) / 360) * n);
  const latRad = (INITIAL_VENUE_PIN.lat * Math.PI) / 180;
  const cy = Math.floor(((1 - Math.asinh(Math.tan(latRad)) / Math.PI) / 2) * n);
  const base = 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas';
  const urls: string[] = [];
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      urls.push(`${base}/World_Dark_Gray_Base/MapServer/tile/${z}/${cy + dy}/${cx + dx}`);
    }
  }
  for (let dy = 0; dy <= 1; dy++) {
    for (let dx = 0; dx <= 1; dx++) {
      urls.push(`${base}/World_Dark_Gray_Reference/MapServer/tile/${z}/${cy + dy}/${cx + dx}`);
    }
  }
  return urls;
})();

export default function HomePage() {
  for (const tileUrl of HERO_PRELOAD_TILES) {
    preload(tileUrl, { as: 'image', crossOrigin: 'anonymous' });
  }
  const { isSignedIn } = useAuth();
  const [activeCategory, setActiveCategory] = useState<string>('Cafes');
  const [selectedPinId, setSelectedPinId] = useState<string>('cafes-01');
  const [currentDateTime, setCurrentDateTime] = useState<{ date: string; time: string } | null>(null);
  const [weather, setWeather] = useState<{ temp: number; windSpeed: number; windDirection: string } | null>(null);
  const [selectedCatalogIndex, setSelectedCatalogIndex] = useState<number>(0);

  // Smooth RAF-interpolated vertical protocol timeline & active step
  const timelineFillRef = useRef<HTMLDivElement>(null);
  const stepsSectionRef = useRef<HTMLElement>(null);
  const stepNodeRefs = useRef<Array<HTMLDivElement | null>>([]);
  const [activeStep, setActiveStep] = useState<number>(0);
  const activeStepRef = useRef<number>(0);

  const registerStepNode = useCallback((idx: number, el: HTMLDivElement | null) => {
    stepNodeRefs.current[idx] = el;
  }, []);

  useEffect(() => {
    let rafId = 0;
    let currentTimelinePct = 0.15;
    let targetTimelinePct = 0.15;

    const computeTargets = () => {
      if (stepsSectionRef.current) {
        const rect = stepsSectionRef.current.getBoundingClientRect();
        const viewportH = window.innerHeight;
        const progress = (viewportH * 0.55 - rect.top) / Math.max(1, rect.height * 0.72);
        targetTimelinePct = Math.min(1, Math.max(0.08, progress));
      }

      let bestIdx = 0;
      let bestDist = Infinity;
      const focusY = window.innerHeight * 0.45;
      stepNodeRefs.current.forEach((node, idx) => {
        if (!node) return;
        const r = node.getBoundingClientRect();
        const centerDist = Math.abs(r.top + r.height / 2 - focusY);
        if (centerDist < bestDist) {
          bestDist = centerDist;
          bestIdx = idx;
        }
      });

      if (bestIdx !== activeStepRef.current) {
        activeStepRef.current = bestIdx;
        setActiveStep(bestIdx);
      }
    };

    const tick = () => {
      currentTimelinePct += (targetTimelinePct - currentTimelinePct) * 0.16;

      if (timelineFillRef.current) {
        timelineFillRef.current.style.transform = `scaleY(${currentTimelinePct.toFixed(4)})`;
      }

      if (Math.abs(targetTimelinePct - currentTimelinePct) > 0.0005) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };

    const onScroll = () => {
      computeTargets();
      if (!rafId) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    computeTargets();
    currentTimelinePct = targetTimelinePct;
    if (timelineFillRef.current) {
      timelineFillRef.current.style.transform = `scaleY(${currentTimelinePct.toFixed(4)})`;
    }

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  // Initialize camera directly on the first active venue at zoom 13.2 (round(13.2+1)=z14)
  // to avoid z11 -> z13.5 startup fly-in and fetch ~4x fewer initial tiles than zoom 13.5 (z15).
  const [mapCenter, setMapCenter] = useState<[number, number]>([INITIAL_VENUE_PIN.lng, INITIAL_VENUE_PIN.lat]);
  const [mapZoom, setMapZoom] = useState<number>(13.2);

  // Filter spots belonging to the currently active category
  const filteredPins = useMemo(() => {
    return ALL_VENUE_PINS.filter((pin) => pin.category === activeCategory);
  }, [activeCategory]);

  // Handle auto-switching of selected pin when category shifts
  useEffect(() => {
    if (filteredPins.length > 0) {
      const isAlreadySelected = filteredPins.some((p) => p.id === selectedPinId);
      if (!isAlreadySelected) {
        const nextId = filteredPins[0].id;
        queueMicrotask(() => setSelectedPinId(nextId));
      }
    }
  }, [activeCategory, filteredPins, selectedPinId]);

  const activeVenue = useMemo(() => {
    return ALL_VENUE_PINS.find((v) => v.id === selectedPinId) || filteredPins[0] || ALL_VENUE_PINS[0];
  }, [selectedPinId, filteredPins]);

  // Synchronize map center and zoom when the active venue changes
  useEffect(() => {
    if (activeVenue) {
      const nextLng = activeVenue.lng;
      const nextLat = activeVenue.lat;
      queueMicrotask(() => {
        setMapCenter((prev) =>
          Math.abs(prev[0] - nextLng) < 1e-6 && Math.abs(prev[1] - nextLat) < 1e-6 ? prev : [nextLng, nextLat]
        );
        setMapZoom((prev) => (Math.abs(prev - 13.2) < 1e-4 ? prev : 13.2));
      });
    }
  }, [activeVenue]);

  // Carousel options: display only inactive spots in active category
  const carouselVenues = useMemo(() => {
    return filteredPins.filter((v) => v.id !== selectedPinId);
  }, [filteredPins, selectedPinId]);

  const mapMarkers = useMemo(() => {
    return filteredPins.map(pin => ({
      id: pin.id,
      lngLat: [pin.lng, pin.lat] as [number, number],
      popupText: pin.name,
      isActive: pin.id === selectedPinId
    }));
  }, [filteredPins, selectedPinId]);

  const handleZoomIn = () => {
    setMapZoom((z) => Math.min(18, z + 1));
  };

  const handleZoomOut = () => {
    setMapZoom((z) => Math.max(9, z - 1));
  };

  const handleRecenter = () => {
    setMapCenter([72.895, 19.076]);
    setMapZoom(11);
  };

  useEffect(() => {
    const updateDateTime = () => {
      const now = new Date();
      setCurrentDateTime({
        date: new Intl.DateTimeFormat(undefined, {
          weekday: 'short',
          day: '2-digit',
          month: 'short',
          year: 'numeric',
        }).format(now),
        time: new Intl.DateTimeFormat(undefined, {
          hour: '2-digit',
          minute: '2-digit',
        }).format(now),
      });
    };

    updateDateTime();
    const timer = window.setInterval(updateDateTime, 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 4_000);

    async function fetchWeather() {
      try {
        const response = await fetch(
          'https://api.open-meteo.com/v1/forecast?latitude=19.076&longitude=72.8777&current=temperature_2m,wind_speed_10m,wind_direction_10m&timezone=Asia%2FKolkata',
          { signal: controller.signal }
        );
        if (!response.ok) return;
        const data = await response.json();
        if (controller.signal.aborted || !data?.current) return;

        const directions = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
        const directionIndex = Math.round((Number(data.current.wind_direction_10m || 0) % 360) / 45) % directions.length;
        setWeather({
          temp: Math.round(Number(data.current.temperature_2m)),
          windSpeed: Math.round(Number(data.current.wind_speed_10m)),
          windDirection: directions[directionIndex],
        });
      } catch {
        // Keep the telemetry widget readable if live weather is blocked or times out.
      } finally {
        window.clearTimeout(timeoutId);
      }
    }

    fetchWeather();
    return () => {
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, []);

  return (
    <div className="flex flex-col min-h-screen bg-[#0A0A0C] text-foreground font-sans selection:bg-[#DC143C]/20 selection:text-[#DC143C]">
      {/* ── SECTION 1: FULL VIEWPORT INTERACTIVE MAP CONSOLE (HERO) ── */}
      <section className="h-screen w-full relative overflow-hidden bg-[#0D0A08] z-20">

        {/* Full-Bleed Map Canvas */}
        <Map
          center={mapCenter}
          zoom={mapZoom}
          height="100%"
          width="100%"
          markers={mapMarkers}
          onMarkerClick={setSelectedPinId}
          className="z-0"
        />

        {/* Viewport Overlay Vignette Layer */}
        <div className="absolute inset-0 pointer-events-none z-10 bg-radial-vignette opacity-50" />

        {/* HUD Info Helper Top Right */}
        <div className="absolute top-24 right-12 z-20 font-mono text-[9px] text-neutral-400 tracking-wider bg-stone-950/60 backdrop-blur-md px-3 py-1.5 border border-stone-900/60 pointer-events-none select-none hidden sm:block">
          DRAG TO PAN // MOUSE WHEEL TO ZOOM
        </div>

        <header className="absolute top-0 left-0 w-full z-20 px-4 py-4 sm:px-8 lg:px-12 lg:py-8 flex items-center justify-between pointer-events-auto">
          {/* Logo — bigger and shifted right */}
          <div className="flex items-center ml-1 sm:ml-3">
            <Link href="/">
              <h1 className="font-campus text-[26px] sm:text-[32px] font-extrabold tracking-[0.08em] text-white uppercase leading-none">HANG<span className="text-[#DC143C] font-serif-display lowercase italic font-normal">out</span></h1>
            </Link>
          </div>

          {/* Desktop nav — links + CTA button together, centered */}
          <nav className="hidden md:flex items-center gap-8 lg:gap-12 font-campus text-[11px] font-medium tracking-[0.22em] text-neutral-300 select-none uppercase absolute left-1/2 -translate-x-1/2">
            <Link href="#about" className="hover:text-white transition-colors duration-200">About</Link>
            <Link href="#features" className="hover:text-white transition-colors duration-200">Bento Features</Link>
            <Link href="#steps" className="hover:text-white transition-colors duration-200">Protocols</Link>
            {isSignedIn ? (
              <Link href="/groups" className="px-5 py-2 bg-gradient-to-r from-[#DC143C] to-[#FB7185] hover:from-[#E11D48] hover:to-[#F43F5E] text-black font-mono font-bold text-[10px] tracking-[0.1em] transition-all duration-300 rounded-[8px] hover:scale-105 active:scale-95 shadow-md">
                Go to Group
              </Link>
            ) : (
              <Link href="/sign-up" className="px-5 py-2 bg-gradient-to-r from-[#DC143C] to-[#FB7185] hover:from-[#E11D48] hover:to-[#F43F5E] text-black font-mono font-bold text-[10px] tracking-[0.1em] transition-all duration-300 rounded-[8px] hover:scale-105 active:scale-95 shadow-md">
                Start Hangout
              </Link>
            )}
          </nav>

          {/* Mobile hamburger */}
          <button type="button" className="md:hidden flex flex-col gap-[5px] p-2 pointer-events-auto" aria-label="Open menu" onClick={() => { const m = document.getElementById('mobile-menu'); if (m) m.classList.toggle('hidden'); }}>
            <span className="block w-5 h-[2px] bg-white rounded" />
            <span className="block w-5 h-[2px] bg-white rounded" />
            <span className="block w-3.5 h-[2px] bg-white rounded" />
          </button>

          {/* Spacer div to keep header justify-between balanced on desktop */}
          <div className="hidden md:block w-8" />
        </header>

        {/* Mobile slide-down menu */}
        <div id="mobile-menu" className="hidden md:hidden absolute top-[72px] left-0 w-full z-30 pointer-events-auto bg-black/95 backdrop-blur-xl border-b border-stone-800/60 px-6 py-6 flex flex-col gap-5 font-campus text-sm font-medium tracking-[0.18em] text-neutral-200 uppercase">
          <Link href="#about" className="hover:text-white transition-colors" onClick={() => { document.getElementById('mobile-menu')?.classList.add('hidden'); }}>About</Link>
          <Link href="#features" className="hover:text-white transition-colors" onClick={() => { document.getElementById('mobile-menu')?.classList.add('hidden'); }}>Bento Features</Link>
          <Link href="#steps" className="hover:text-white transition-colors" onClick={() => { document.getElementById('mobile-menu')?.classList.add('hidden'); }}>Protocols</Link>
          {isSignedIn ? (
            <Link href="/groups" className="px-5 py-3 bg-gradient-to-r from-[#DC143C] to-[#FB7185] text-black font-mono font-bold text-[11px] tracking-[0.1em] rounded-[8px] shadow-md text-center w-full">
              Go to Group
            </Link>
          ) : (
            <Link href="/sign-up" className="px-5 py-3 bg-gradient-to-r from-[#DC143C] to-[#FB7185] text-black font-mono font-bold text-[11px] tracking-[0.1em] rounded-[8px] shadow-md text-center w-full">
              Start Hangout
            </Link>
          )}
        </div>

        {/* Left Side Category Rail */}
        <aside className="absolute left-6 sm:left-8 lg:left-20 xl:left-24 top-[85px] lg:top-[28%] z-20 flex flex-row items-stretch pointer-events-auto select-none lg:h-[420px]">
          {/* Sidebar vertical rail */}
          <div className="hidden lg:flex flex-col gap-28 items-center mr-10 border-r border-stone-800/40 pr-8 justify-center">
            <span className="transform -rotate-90 origin-center whitespace-nowrap text-[9px] tracking-[0.35em] font-mono text-neutral-500 uppercase">• .</span>
            <span className="transform -rotate-90 origin-center whitespace-nowrap text-[9px] tracking-[0.35em] font-mono text-neutral-500 uppercase">• .</span>
          </div>
          {/* Categories Selector */}
          <div className="flex flex-row lg:flex-col items-center lg:items-start justify-start lg:justify-center gap-4 text-left overflow-x-auto w-full no-scrollbar pb-2 lg:pb-0">
            {CATEGORIES.map((cat) => {
              const isActive = cat === activeCategory;
              const categoryCount = CATEGORY_VENUES[cat]?.length || 0;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setActiveCategory(cat)}
                  className={`text-left transition-all duration-300 relative group cursor-pointer block focus:outline-none whitespace-nowrap ${isActive ? 'text-white py-1 font-bold' : 'text-neutral-500 hover:text-neutral-300 tracking-wider py-1 font-campus text-xs'}`}
                >
                  {isActive ? (
                    <span className="font-serif-display text-2xl lg:text-5xl font-normal tracking-tight relative block leading-none">
                      {cat} <span className="text-sm lg:text-xl font-light align-top text-neutral-400 -ml-1">({categoryCount})</span>
                    </span>
                  ) : (
                    <span className="font-campus text-xs lg:text-sm">{cat}</span>
                  )}
                </button>
              );
            })}
          </div>
        </aside>

        {/* Bottom-Left Telemetry / Weather Widget */}
        <footer className="hidden lg:flex absolute bottom-10 left-12 z-20 pointer-events-auto select-none items-center gap-10 bg-stone-950/60 backdrop-blur-md px-6 py-4 border border-stone-900/60 shadow-lg rounded-[12px]">
          <div className="flex items-center gap-4">
            <CloudSun className="w-9 h-9 text-[#DC143C]" />
            <div className="flex items-start gap-1">
              <span className="font-sans text-[38px] font-light text-white leading-none">{weather ? `${weather.temp}\u00b0` : '--\u00b0'}</span>
              <div className="text-[8px] font-mono text-neutral-500 uppercase tracking-widest leading-tight">
                <div>{weather?.windDirection || 'LIVE'}</div>
                <div>{weather ? `${weather.windSpeed} km/h` : 'loading'}</div>
              </div>
            </div>
          </div>
          <div className="text-left font-mono text-[9px] text-neutral-400 tracking-wider leading-relaxed">
            <div>{currentDateTime?.date || 'Loading date'}</div>
            <div className="text-neutral-600 mt-0.5">{currentDateTime?.time || 'Loading time'}</div>
          </div>
          <div className="w-[1px] h-8 bg-stone-800" />
          <div className="text-left font-mono text-[9px] tracking-widest uppercase leading-relaxed">
            <div className="text-neutral-500">Spots</div>
            <div className="text-[#00E5A0] font-bold">{filteredPins.length} / {CATEGORY_VENUES[activeCategory]?.length || filteredPins.length}</div>
          </div>
        </footer>

        {/* Right Selected Pins Carousel (hidden on mobile to prevent overlap) */}
        <div className="absolute top-[116px] right-4 lg:right-12 z-20 hidden sm:flex max-h-[calc(100vh-330px)] flex-col gap-3.5 overflow-y-auto pr-1 pointer-events-auto sm:w-[320px] py-1 items-stretch">
          {carouselVenues.map((venue) => (
            <button
              key={venue.id}
              type="button"
              onClick={() => setSelectedPinId(venue.id)}
              className="flex items-center gap-4 px-5 py-3.5 border border-stone-850 bg-stone-950/90 backdrop-blur-md text-left transition-all duration-300 cursor-pointer hover:border-[#00E5A0]/40 hover:bg-stone-900/90 opacity-85 hover:opacity-100 hover:scale-[1.02] rounded-[12px] w-full"
            >
              <div className="relative w-10 h-10 flex-shrink-0">
                <img src={venue.image} alt={venue.name} loading="eager" decoding="async" width={40} height={40} className="w-full h-full rounded-full object-cover grayscale border-2 border-[#00E5A0]" />
                <span className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full flex items-center justify-center text-[8.5px] font-mono font-bold bg-[#18392B] text-[#00E5A0] border-2 border-[#00E5A0]">{venue.num}</span>
              </div>
              <div className="space-y-1 flex-1 min-w-0">
                <p className="font-campus text-[10px] font-bold text-white uppercase tracking-wider leading-none truncate">{venue.name}</p>
                <p className="font-mono text-[8px] text-neutral-400 leading-none truncate">{venue.address}</p>
              </div>
            </button>
          ))}
        </div>

        {/* Bottom-Center Map Controls */}
        <div className="absolute bottom-4 lg:bottom-6 left-1/2 -translate-x-1/2 z-20 flex flex-row gap-3 pointer-events-auto items-center bg-stone-950/70 backdrop-blur-md px-4 py-2 border border-stone-850 rounded-full shadow-[0_4px_20px_rgba(0,0,0,0.5)]">
          <button type="button" onClick={handleRecenter} title="Recenter Map Viewport" className="w-10 h-10 rounded-full bg-white hover:bg-neutral-100 text-neutral-900 flex items-center justify-center shadow-md transition-all hover:scale-105 active:scale-95 cursor-pointer focus:outline-none border border-neutral-300">
            <MapPin className="w-4.5 h-4.5" />
          </button>
          <button type="button" onClick={handleRecenter} title="Recenter" className="w-10 h-10 bg-[#DC143C] hover:bg-[#B80F2E] text-white flex items-center justify-center shadow-md transition-all hover:scale-105 active:scale-95 cursor-pointer focus:outline-none rounded-[8px]">
            <Target className="w-4.5 h-4.5" />
          </button>
          <button type="button" onClick={handleZoomIn} title="Zoom In" className="w-10 h-10 bg-white hover:bg-neutral-100 text-neutral-900 flex items-center justify-center shadow-md transition-all hover:scale-105 active:scale-95 cursor-pointer font-bold text-lg focus:outline-none rounded-[8px]">
            <Plus className="w-4.5 h-4.5" />
          </button>
          <button type="button" onClick={handleZoomOut} title="Zoom Out" className="w-10 h-10 bg-white hover:bg-neutral-100 text-neutral-900 flex items-center justify-center shadow-md transition-all hover:scale-105 active:scale-95 cursor-pointer font-bold text-lg focus:outline-none rounded-[8px]">
            <Minus className="w-4.5 h-4.5" />
          </button>
        </div>

        {/* Bottom-Right Selected Venue Details Card */}
        <div className="absolute bottom-4 sm:bottom-6 lg:bottom-[24px] right-4 left-4 sm:left-auto sm:right-12 z-20 pointer-events-auto flex justify-center lg:justify-end">
          {activeVenue && (
            <Card className="p-3 bg-stone-950/95 border border-stone-800/80 shadow-[0_20px_50px_rgba(0,0,0,0.85)] flex flex-col justify-between w-full sm:w-[380px] h-[140px] sm:h-[145px] backdrop-blur-md rounded-[12px] text-left">
              <div className="flex gap-3 items-start">
                <div className="relative w-14 h-14 sm:w-16 sm:h-16 rounded-[8px] overflow-hidden flex-shrink-0 border border-stone-800">
                  <img src={activeVenue.image} alt={activeVenue.name} loading="eager" decoding="async" width={64} height={64} className="w-full h-full object-cover grayscale opacity-85" />
                  <div className="absolute inset-0 bg-[#DC143C]/10 mix-blend-color" />
                </div>
                <div className="space-y-0.5 flex-1 min-w-0">
                  <span className="font-mono text-[6.5px] sm:text-[7px] text-[#DC143C] tracking-[0.25em] uppercase font-bold">SELECTED MIDPOINT JUNCTION</span>
                  <h3 className="font-campus text-sm sm:text-base font-bold text-white tracking-wide leading-tight mt-0.5 truncate">{activeVenue.name}</h3>
                  <p className="text-[8px] sm:text-[8.5px] text-neutral-400 font-mono leading-none tracking-wider uppercase mt-1 truncate">{activeVenue.address}, {activeVenue.place}</p>
                  <div className="flex items-center gap-3 text-[8px] sm:text-[8.5px] font-mono text-neutral-400 mt-1.5">
                    <span className="flex items-center gap-1 sm:gap-1.5">
                      <Navigation className="w-3 sm:w-3.5 h-3 sm:h-3.5 text-[#DC143C] transform rotate-45" />
                      <span className="truncate max-w-[95px]">{activeVenue.connections}</span>
                    </span>
                    <span className="flex items-center gap-1 sm:gap-1.5">
                      <Phone className="w-3 sm:w-3.5 h-3 sm:h-3.5 text-[#DC143C]" />
                      <span>{activeVenue.phone}</span>
                    </span>
                  </div>
                </div>
              </div>
              <Link href={isSignedIn ? '/groups' : '/sign-up'} passHref className="w-full mt-2">
                <button type="button" className="w-full py-1.5 sm:py-2 bg-[#FBEBE2] hover:bg-[#F2D6C5] text-[#1E1511] font-mono text-[8px] sm:text-[8.5px] font-bold uppercase tracking-[0.25em] hover:tracking-[0.28em] transition-all duration-300 flex items-center justify-center gap-1.5 cursor-pointer active:scale-[0.98] rounded-[6px]">
                  Get More Information
                </button>
              </Link>
            </Card>
          )}
        </div>

        {/* Map scale indicator */}
        <div className="absolute right-12 bottom-10 z-20 font-mono text-[8.5px] text-neutral-500 hidden lg:flex flex-col items-end pointer-events-none select-none">
          <span>1,000 ft</span>
          <div className="w-16 h-[5px] border-x border-b border-neutral-600 my-0.5" />
          <span>100 m</span>
        </div>

      </section>


      {/* ── CONTINUOUS POST-HERO CARTOGRAPHY STREAM (MATCHED TO HERO HUD) ── */}
      <div className="relative bg-[#0A0A0C] overflow-x-clip">
        {/* Seamless Gradient Bridge fading directly out of Hero Map Console */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-0 right-0 h-36 bg-gradient-to-b from-[#0D0A08] via-[#0A0A0C]/80 to-transparent z-10"
        />

        {/* Subtle Unified Cartography Grid & Ambient Vignette */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 hud-grid opacity-[0.22] z-0" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 cartography-contours z-0" />

        {/* ── SECTION 2: SPATIAL CAPABILITIES BENTO (HERO CONSOLE STYLE) ── */}
        <section id="about" style={{ contentVisibility: 'auto', containIntrinsicSize: '760px' }} className="relative pt-24 pb-20 md:pt-32 md:pb-28 z-10">
          <div id="features" className="mx-auto max-w-7xl px-6 sm:px-10 lg:px-14 space-y-12">
            <ScrollReveal className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
              <div className="space-y-3 max-w-2xl">
                <span className="inline-flex items-center gap-2 font-mono text-[10px] font-bold uppercase tracking-[0.28em] text-[#DC143C]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#DC143C]" />
                  CARTOGRAPHY ENGINE // 01
                </span>
                <h2 className="font-campus text-3xl sm:text-5xl lg:text-[54px] text-white font-bold leading-[1.06] tracking-[0.04em] uppercase">
                  Where Mumbai{' '}
                  <span className="font-serif-display italic lowercase font-normal text-[#DC143C]">
                    converges
                  </span>
                </h2>
                <p className="font-sans font-light text-neutral-400 text-sm sm:text-base leading-relaxed">
                  Same spatial clarity inside your group plans: balanced midpoints, private budget
                  ceilings, and verified places across Mumbai, Navi Mumbai, Thane, Kalyan-Dombivli, Vasai-Virar &amp; Panvel.
                </p>
              </div>

              {/* Hero-matched Telemetry Pill */}
              <div className="self-start lg:self-end bg-stone-950/75 backdrop-blur-md border border-stone-850 rounded-[12px] px-5 py-3.5 flex items-center gap-5 font-mono text-[9.5px] uppercase tracking-widest">
                <div>
                  <div className="text-neutral-500 text-[8px]">COVERAGE</div>
                  <div className="text-white font-bold mt-0.5">FULL MMR RAIL BELT</div>
                </div>
                <div className="w-[1px] h-7 bg-stone-800" />
                <div>
                  <div className="text-neutral-500 text-[8px]">COORDINATE SYNC</div>
                  <div className="text-[#00E5A0] font-bold mt-0.5">OPERATIONAL</div>
                </div>
              </div>
            </ScrollReveal>

            {/* Primary Asymmetric HUD Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8">
              <ScrollReveal className="lg:col-span-7">
                <InteractiveMidpointConsole />
              </ScrollReveal>

              {/* Right Column: Curated Venue Carousel Card matching Hero Right Rail */}
              <ScrollReveal delayMs={80} className="lg:col-span-5">
                <div className="bg-stone-950/85 border border-stone-800/80 backdrop-blur-md rounded-[12px] p-6 sm:p-8 flex flex-col justify-between gap-5 h-full shadow-[0_20px_50px_rgba(0,0,0,0.55)]">
                  <div className="space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[9px] text-[#00E5A0] tracking-[0.25em] uppercase font-bold">
                        CURATED VENUE INDEX
                      </span>
                      <span className="font-mono text-[9px] text-neutral-500 uppercase tracking-widest">
                        SPOTS 01 – 04
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      {CURATED_INDEX_PREVIEW.map((spot, idx) => {
                        const isPicked = idx === selectedCatalogIndex;
                        return (
                          <button
                            key={spot.num}
                            type="button"
                            onClick={() => setSelectedCatalogIndex(idx)}
                            className={`flex items-center gap-4 px-4 py-3 border text-left transition-all duration-300 cursor-pointer rounded-[12px] w-full ${isPicked
                              ? 'border-[#00E5A0]/50 bg-stone-900/90 opacity-100'
                              : 'border-stone-850 bg-[#0D0A08]/85 opacity-80 hover:opacity-100 hover:border-stone-700'
                              }`}
                          >
                            <div className="relative w-10 h-10 flex-shrink-0">
                              <Image
                                src={spot.image}
                                alt={spot.name}
                                width={40}
                                height={40}
                                className="w-full h-full rounded-full object-cover grayscale border-2 border-[#00E5A0]"
                              />
                              <span className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full flex items-center justify-center text-[8.5px] font-mono font-bold bg-[#18392B] text-[#00E5A0] border-2 border-[#00E5A0]">
                                {spot.num}
                              </span>
                            </div>

                            <div className="space-y-1 flex-1 min-w-0">
                              <p className="font-campus text-[11px] font-bold text-white uppercase tracking-wider leading-none truncate">
                                {spot.name}
                              </p>
                              <p className="font-mono text-[9px] text-neutral-400 leading-none truncate">
                                {spot.meta}
                              </p>
                            </div>

                            <span className="hidden sm:inline font-mono text-[8px] text-neutral-500 uppercase tracking-widest flex-shrink-0">
                              {spot.tag}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="pt-3 border-t border-stone-800/60 flex items-center justify-between text-[9.5px] font-mono uppercase tracking-wider text-neutral-400">
                    <span>VERIFIED OPENING HOURS & PRICING</span>
                    <span className="text-[#00E5A0] font-bold">
                      {CURATED_INDEX_PREVIEW[selectedCatalogIndex]?.name}
                    </span>
                  </div>
                </div>
              </ScrollReveal>
            </div>

            {/* Secondary Telemetry Cards matching Hero Bottom Capsules */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 lg:gap-8">
              <ScrollReveal>
                <div className="bg-stone-950/85 border border-stone-800/80 backdrop-blur-md rounded-[12px] p-6 sm:p-8 flex flex-col justify-between gap-6 h-full hover:border-[#00E5A0]/35 transition-colors duration-300">
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[9px] text-[#00E5A0] tracking-[0.25em] uppercase font-bold">
                        PRIVACY PROTOCOL // ZERO-DISCLOSURE
                      </span>
                      <ShieldCheck className="w-4 h-4 text-[#00E5A0]" />
                    </div>
                    <h3 className="font-campus text-xl sm:text-2xl text-white font-bold uppercase tracking-wide">
                      Sealed Pins & Budget Caps
                    </h3>
                    <p className="font-sans font-light text-neutral-400 text-sm leading-relaxed">
                      Individual start coordinates and max budgets never appear in group votes. The
                      planner scores venues strictly within your group overlap ceiling.
                    </p>
                  </div>

                  <div className="bg-[#0D0A08]/90 border border-stone-850 rounded-[10px] px-4 py-3 flex items-center justify-between gap-4 font-mono text-[9px] uppercase tracking-widest">
                    <span className="text-neutral-400">MEMBER COORDINATES</span>
                    <span className="w-[1px] h-5 bg-stone-800" />
                    <span className="text-[#00E5A0] font-bold">PRIVATE PER MEMBER</span>
                  </div>
                </div>
              </ScrollReveal>

              <ScrollReveal delayMs={90}>
                <div className="bg-stone-950/85 border border-stone-800/80 backdrop-blur-md rounded-[12px] p-6 sm:p-8 flex flex-col justify-between gap-6 h-full hover:border-[#DC143C]/35 transition-colors duration-300">
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[9px] text-[#DC143C] tracking-[0.25em] uppercase font-bold">
                        SYNTHESIS ENGINE // 3-OPTION COMPILER
                      </span>
                      <Layers className="w-4 h-4 text-[#DC143C]" />
                    </div>
                    <h3 className="font-campus text-xl sm:text-2xl text-white font-bold uppercase tracking-wide">
                      Curated Archetype Plans
                    </h3>
                    <p className="font-sans font-light text-neutral-400 text-sm leading-relaxed">
                      Generates three distinct multi-stop itineraries scored for category diversity,
                      transit fairness, and spend—or launch an instant Quick Plan in one tap.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="flex items-center gap-2 font-mono text-[9px] uppercase tracking-wider">
                      <span className="px-2.5 py-1 rounded-[6px] bg-[#0D0A08] border border-stone-850 text-neutral-300">
                        Budget
                      </span>
                      <span className="px-2.5 py-1 rounded-[6px] bg-[#0D0A08] border border-[#DC143C]/50 text-white">
                        Balanced
                      </span>
                      <span className="px-2.5 py-1 rounded-[6px] bg-[#0D0A08] border border-stone-850 text-neutral-300">
                        Quick Plan
                      </span>
                    </div>

                    <Link
                      href={isSignedIn ? '/groups' : '/sign-up'}
                      className="px-4 py-2 bg-[#FBEBE2] hover:bg-[#F2D6C5] text-[#1E1511] font-mono text-[9px] font-bold uppercase tracking-[0.22em] rounded-[6px] transition-all duration-300"
                    >
                      {isSignedIn ? 'Open Groups' : 'Try Planner'}
                    </Link>
                  </div>
                </div>
              </ScrollReveal>
            </div>
          </div>
        </section>

        {/* ── SECTION 3: CONTINUOUS PROTOCOL SEQUENCE (MATCHES HERO RAIL) ── */}
        <section ref={stepsSectionRef} id="steps" style={{ contentVisibility: 'auto', containIntrinsicSize: '720px' }} className="relative py-20 md:py-28 z-10">
          <div className="mx-auto max-w-7xl px-6 sm:px-10 lg:px-14">
            <ProtocolSequence
              timelineFillRef={timelineFillRef}
              activeStep={activeStep}
              onRegisterStepNode={registerStepNode}
            />
          </div>
        </section>

        {/* ── SECTION 4: DISPATCH TERMINAL CTA (MATCHED TO HERO CONSOLE) ── */}
        <section id="cta" style={{ contentVisibility: 'auto', containIntrinsicSize: '460px' }} className="relative pt-14 pb-24 md:pt-20 md:pb-32 z-10">
          <div className="mx-auto max-w-7xl px-6 sm:px-10 lg:px-14">
            <ScrollReveal>
              <div className="relative overflow-hidden rounded-[16px] bg-stone-950/90 border border-stone-800/80 backdrop-blur-md p-8 sm:p-14 lg:p-16 shadow-[0_24px_80px_rgba(0,0,0,0.75)]">
                {/* Ambient crimson & emerald corner glow echoing Hero Map */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -top-24 -left-24 w-72 h-72 rounded-full bg-[#DC143C]/10 blur-3xl"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -bottom-24 -right-24 w-72 h-72 rounded-full bg-[#00E5A0]/10 blur-3xl"
                />

                <div className="relative z-10 flex flex-col lg:flex-row lg:items-end justify-between gap-10">
                  <div className="space-y-5 max-w-2xl">
                    <div className="flex items-center gap-2.5">
                      <span className="w-2 h-2 rounded-full bg-[#00E5A0] animate-pulse shadow-[0_0_8px_#00E5A0]" />
                      <span className="font-mono text-[10px] font-bold uppercase tracking-[0.28em] text-[#00E5A0]">
                        READY FOR DISPATCH // FULL MMR — MUMBAI · NAVI MUMBAI · THANE · KALYAN · VASAI-VIRAR
                      </span>
                    </div>

                    <h2 className="font-campus text-3xl sm:text-5xl lg:text-6xl text-white font-bold uppercase leading-[1.06] tracking-[0.04em]">
                      Ready for the{' '}
                      <span className="font-serif-display italic lowercase font-normal text-[#DC143C]">
                        night?
                      </span>
                    </h2>

                    <p className="font-sans font-light text-sm sm:text-base text-neutral-400 leading-relaxed max-w-xl">
                      Invite your group, keep commutes and budgets private, and lock a balanced
                      itinerary across MMR&apos;s best spots in minutes.
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row lg:flex-col gap-3.5 sm:items-center lg:items-stretch flex-shrink-0">
                    <Link
                      href={isSignedIn ? '/groups' : '/sign-up'}
                      className="px-8 py-4 bg-gradient-to-r from-[#DC143C] to-[#FB7185] hover:from-[#E11D48] hover:to-[#F43F5E] text-black font-mono font-bold text-[11px] uppercase tracking-[0.18em] transition-all duration-300 hover:scale-[1.02] active:scale-[0.98] shadow-[0_8px_24px_rgba(220,20,60,0.3)] rounded-[8px] text-center"
                    >
                      {isSignedIn ? 'Go to Group Workspace' : 'Start Hangout'}
                    </Link>

                    <Link
                      href="/map"
                      className="px-8 py-3.5 bg-[#FBEBE2] hover:bg-[#F2D6C5] text-[#1E1511] font-mono text-[10px] font-bold uppercase tracking-[0.22em] transition-all duration-300 rounded-[6px] text-center"
                    >
                      Browse Full Mumbai Map
                    </Link>
                  </div>
                </div>

                {/* Coordinate Footer Bar mirroring Hero Scale & Telemetry Strip */}
                <div className="relative z-10 mt-10 pt-6 border-t border-stone-800/70 flex flex-wrap items-center justify-between gap-4 font-mono text-[9px] text-neutral-500 uppercase tracking-widest">
                  <div className="flex flex-wrap items-center gap-4">
                    <span>19.0760° N // 72.8777° E</span>
                    <span className="hidden sm:inline text-stone-700">|</span>
                    <span className="text-neutral-400">FREE PUBLIC WORKSPACES</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span>SCALE: MMR</span>
                    <div className="w-16 h-[5px] border-x border-b border-neutral-600" />
                  </div>
                </div>
              </div>
            </ScrollReveal>
          </div>
        </section>

        {/* ── MATCHED FOOTER ── */}
        <footer className="relative z-10 py-14 border-t border-stone-900/60 text-xs text-neutral-500 font-mono">
          <div className="max-w-7xl mx-auto px-6 sm:px-10 lg:px-14">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-10 mb-12">
              <div className="md:col-span-2 space-y-3.5">
                <span className="font-campus text-2xl text-white block leading-none uppercase font-extrabold tracking-[0.08em]">
                  HANG
                  <span className="text-[#DC143C] font-serif-display lowercase italic font-normal">
                    out
                  </span>
                </span>
                <p className="text-neutral-500 text-[10px] tracking-wider max-w-sm leading-relaxed">
                  SPATIAL GROUP PLANNING ENGINE // BUILT FOR THE FULL MUMBAI METROPOLITAN REGION (MMR).
                </p>
              </div>

              <div>
                <h4 className="text-[10px] text-white uppercase mb-4 tracking-widest border-b border-stone-900 pb-2">
                  Navigation
                </h4>
                <ul className="space-y-2.5 text-[10px] uppercase tracking-wider">
                  <li>
                    <Link href="#about" className="hover:text-white transition-colors">
                      About &amp; Engine
                    </Link>
                  </li>
                  <li>
                    <Link href="#features" className="hover:text-white transition-colors">
                      Capabilities
                    </Link>
                  </li>
                  <li>
                    <Link href="#steps" className="hover:text-white transition-colors">
                      Protocol Sequence
                    </Link>
                  </li>
                  <li>
                    <Link
                      href="/map"
                      className="text-[#00E5A0] hover:text-white font-bold transition-colors"
                    >
                      Live Catalog Map
                    </Link>
                  </li>
                </ul>
              </div>

              <div>
                <h4 className="text-[10px] text-white uppercase mb-4 tracking-widest border-b border-stone-900 pb-2">
                  Region
                </h4>
                <ul className="space-y-2.5 text-[10px]">
                  <li className="text-neutral-400 uppercase tracking-wider">
                    Mumbai · Navi Mumbai · Thane · Kalyan-Dombivli · Vasai-Virar · Panvel
                  </li>
                  <li className="text-neutral-600 font-sans">
                    © {new Date().getFullYear()} Hangoutt. All rights reserved.
                  </li>
                </ul>
              </div>
            </div>

            <div className="pt-8 border-t border-stone-900/60 flex flex-col md:flex-row justify-between items-center gap-4 text-[9px] text-neutral-600">
              <div className="flex gap-6">
                <Link href="/privacy" className="hover:text-white transition-colors uppercase">
                  Privacy Policy
                </Link>
                <Link href="/terms" className="hover:text-white transition-colors uppercase">
                  Terms of Service
                </Link>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-[#00E5A0] animate-pulse shadow-[0_0_8px_#00E5A0]" />
                <span className="uppercase text-[9px] tracking-wider text-neutral-400">
                  PLANNING PROTOCOLS OPERATIONAL
                </span>
              </div>
            </div>
          </div>
        </footer>
      </div>

    </div>
  );
}
