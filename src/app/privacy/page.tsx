import Link from 'next/link';
import { ArrowLeft, Shield } from 'lucide-react';

export const metadata = {
  title: 'Privacy Policy — Hangoutt',
  description: 'Privacy policy for Hangoutt (Mumbai Metropolitan Region outing planner).',
};

export default function PrivacyPage() {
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
            <Shield className="h-3.5 w-3.5" />
            Data & Location Privacy
          </div>
          <h1 className="font-heading text-4xl sm:text-5xl text-white">Privacy Policy</h1>
          <p className="text-xs font-mono text-stone-500">Region: Full MMR (Mumbai, Navi Mumbai, Thane, Kalyan-Dombivli, Vasai-Virar &amp; Panvel) • Updated Dec 2026</p>
        </header>

        <section className="space-y-4 text-sm text-stone-300 leading-relaxed">
          <h2 className="text-base font-bold text-white uppercase tracking-wider font-mono">1. Information We Collect</h2>
          <p>
            When you sign in via Clerk, Hangoutt stores your Clerk user ID, name, email address, and profile avatar to identify you inside planning groups. Inside a group, we store your submitted starting locality or coordinates (across the supported Mumbai Metropolitan Region), per-head budget, activity preferences, and itinerary votes.
          </p>

          <h2 className="text-base font-bold text-white uppercase tracking-wider font-mono pt-2">2. How Location Coordinates Are Protected</h2>
          <p>
            Exact latitude/longitude coordinates submitted for a group outing are visible only to you and the group administrator for travel fairness computation. Other group members only see your approximate neighborhood name.
          </p>

          <h2 className="text-base font-bold text-white uppercase tracking-wider font-mono pt-2">3. Account Deletion & Control</h2>
          <p>
            You may leave any non-admin group at any time or delete your Clerk account from Account Settings, which cascades removal of your personal locations, budgets, votes, and profile records from our operational databases.
          </p>
        </section>
      </div>
    </main>
  );
}
