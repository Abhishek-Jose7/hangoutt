import Link from 'next/link';
import { ArrowLeft, FileText } from 'lucide-react';

export const metadata = {
  title: 'Terms of Service — Hangoutt',
  description: 'Terms of service for Hangoutt (Mumbai Metropolitan Region outing planner).',
};

export default function TermsPage() {
  return (
    <main className="min-h-screen bg-[#0A0A0C] text-stone-200 px-6 py-12">
      <div className="max-w-3xl mx-auto space-y-8">
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-xs font-mono font-bold uppercase tracking-widest text-stone-400 hover:text-white border border-stone-800 bg-stone-950/60 px-3.5 py-2 rounded-lg transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5 text-[#DC143C]" />
          Back to Home
        </Link>

        <header className="space-y-2 border-b border-stone-900 pb-6">
          <div className="flex items-center gap-2 text-[10px] font-mono uppercase tracking-[0.2em] text-[#DC143C]">
            <FileText className="h-3.5 w-3.5" />
            Platform Agreement
          </div>
          <h1 className="font-heading text-4xl sm:text-5xl text-white">Terms of Service</h1>
          <p className="text-xs font-mono text-stone-500">Full MMR (Mumbai, Navi Mumbai, Thane, Kalyan-Dombivli, Vasai-Virar &amp; Panvel) Release • Updated Dec 2026</p>
        </header>

        <section className="space-y-4 text-sm text-stone-300 leading-relaxed">
          <h2 className="text-base font-bold text-white uppercase tracking-wider font-mono">1. Service Scope</h2>
          <p>
            Hangoutt helps groups coordinate meetup locations, estimate transit time/cost across MMR suburban rail, Metro, and road modes, and vote on venue itineraries across Mumbai, Navi Mumbai, Thane, Kalyan-Dombivli, Ulhasnagar, Mira-Bhayandar, Vasai-Virar, and Panvel.
          </p>

          <h2 className="text-base font-bold text-white uppercase tracking-wider font-mono pt-2">2. Venue Pricing & Hours</h2>
          <p>
            Estimated per-head spend, travel times, and venue opening hours are provided for planning convenience and may vary due to venue updates, peak traffic, or seasonal schedules. Please confirm ticket availability and venue hours before traveling.
          </p>

          <h2 className="text-base font-bold text-white uppercase tracking-wider font-mono pt-2">3. Fair Usage</h2>
          <p>
            Automated scraping or abusive repeated itinerary generation requests are rate-limited to maintain fast, reliable service for all users.
          </p>
        </section>
      </div>
    </main>
  );
}
