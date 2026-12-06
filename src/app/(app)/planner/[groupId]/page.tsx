'use client';

import React, { useState, useEffect } from 'react';
import PageContainer from '@/components/shared/PageContainer';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from '@/components/ui/card';
import { Button, buttonVariants } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { getGroupDetailsAction } from '@/actions/groups';
import { getPlansForGroupAction, generatePlan } from '@/actions/planner';
import { createVote, closeVoting, countVotes, getUserVoteForGroup, setVotingDeadline, autoLockIfExpired } from '@/actions/votes';
import { Clock, DollarSign, Sparkles, Check, Vote, Calendar, ArrowLeft, Loader2, RefreshCw, MapPin, Coins, ExternalLink, Share2 } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { PlannerSkeleton } from '@/components/shared/BasicSkeleton';
import { getCategoryImageUrl } from '@/lib/utils/categoryImages';
import FinalizedItineraryMapPanel, { buildPlaceGoogleUrl } from '@/components/FinalizedItineraryMapPanel';

function DeadlineCountdownBadge({
  votingStatus,
  votingDeadline,
  onExpired,
}: {
  votingStatus: 'OPEN' | 'CLOSED';
  votingDeadline: string | null;
  onExpired: () => void;
}) {
  const [nowTs, setNowTs] = useState(() => Date.now());
  const onExpiredRef = React.useRef(onExpired);
  useEffect(() => {
    onExpiredRef.current = onExpired;
  }, [onExpired]);

  useEffect(() => {
    if (votingStatus !== 'OPEN' || !votingDeadline) return;
    const deadlineTime = new Date(votingDeadline).getTime();
    let fired = deadlineTime <= Date.now();
    if (fired) {
      onExpiredRef.current();
      return;
    }
    const iv = setInterval(() => {
      const t = Date.now();
      setNowTs(t);
      if (deadlineTime <= t && !fired) {
        fired = true;
        clearInterval(iv);
        onExpiredRef.current();
      }
    }, 1000);
    return () => clearInterval(iv);
  }, [votingStatus, votingDeadline]);

  if (votingStatus !== 'OPEN' || !votingDeadline) return null;
  const remaining = new Date(votingDeadline).getTime() - nowTs;
  const formatCountdown = (ms: number) => {
    if (ms <= 0) return 'EXPIRED';
    const s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (d > 0) return `${d}D ${h}H ${m}M`;
    if (h > 0) return `${h}H ${m}M ${sec}S`;
    return `${m}M ${sec}S`;
  };

  return (
    <span className={`inline-flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-widest rounded-[8px] px-4 py-2.5 border ${remaining <= 0 ? 'border-red-900/50 bg-red-950/45 text-red-500' : 'border-stone-800 bg-stone-950/50 text-neutral-300'}`}>
      <Clock className="h-3.5 w-3.5 text-[#DC143C]" />
      {remaining <= 0 ? 'LOCKING…' : `CLOSES IN ${formatCountdown(remaining)}`}
    </span>
  );
}

export default function PlannerPage() {
  const params = useParams();
  const groupId = params.groupId as string;

  const [group, setGroup] = useState<any>(null);
  const [plans, setPlans] = useState<any[]>([]);
  const [activePlanId, setActivePlanId] = useState<string>('');
  const [votes, setVotes] = useState<Record<string, number>>({});
  const [userVotedPlanId, setUserVotedPlanId] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [votingStatus, setVotingStatus] = useState<'OPEN' | 'CLOSED'>('OPEN');
  const [loading, setLoading] = useState(true);
  const [isCasting, setIsCasting] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [members, setMembers] = useState<any[]>([]);
  const [isRegenOpen, setIsRegenOpen] = useState(false);
  const [selectedRegenOpts, setSelectedRegenOpts] = useState<string[]>([]);
  const [isRegenerating, setIsRegenerating] = useState(false);
  const [votingDeadline, setVotingDeadlineState] = useState<string | null>(null);
  const [isDeadlineOpen, setIsDeadlineOpen] = useState(false);
  const [deadlineInput, setDeadlineInput] = useState('');
  const [isSettingDeadline, setIsSettingDeadline] = useState(false);

  const [currentUserId, setCurrentUserId] = useState<string>('');
  const [scrollIndex, setScrollIndex] = useState(0);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const [expandedPlanTravel, setExpandedPlanTravel] = useState<Record<string, boolean>>({});
  const [expandedItineraries, setExpandedItineraries] = useState<Record<string, boolean>>({});
  const [activeDetailPlanId, setActiveDetailPlanId] = useState<string | null>(null);

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const target = e.currentTarget;
    const width = target.offsetWidth;
    const left = target.scrollLeft;
    const newIndex = Math.round(left / (width || 1));
    if (newIndex !== scrollIndex && newIndex >= 0 && newIndex < plans.length) {
      setScrollIndex(newIndex);
    }
  };

  const budgetTierLabels: Record<string, string> = {
    'TRAVEL_FRIENDLY': 'Shortest travel',
    'BUDGET_FRIENDLY': 'Budget friendly',
    'BALANCED': 'Balanced',
    'EXPERIENCE_FIRST': 'Experience first',
    'PREMIUM': 'Experience first',
  };

  const groupTypeLabels: Record<string, string> = {
    'DATE': 'Date',
    'FRIENDS': 'Friends',
    'FAMILY': 'Family',
    'WORK': 'Team',
    'CUSTOM': 'Outing',
  };

  const shortenArchetypeLabel = (label?: string | null) => {
    if (!label) return null;
    const cut = label.split(/[—:-]/)[0].trim();
    return cut.length > 24 ? cut.slice(0, 24) : cut;
  };

  const hasOutdoorSlot = (plan: any) =>
    plan.slots?.some((s: any) => ['PARK', 'PROMENADE', 'BEACH', 'OUTDOOR'].includes((s.category || '').toUpperCase()));

  const getFrontendFallbackImage = (category: string, name?: string) => {
    return getCategoryImageUrl(category, name);
  };

  function parseToMinutes(timeStr: string): number | null {
    const match12 = String(timeStr || '').trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (match12) {
      let hour = parseInt(match12[1], 10);
      const min = parseInt(match12[2], 10);
      const ampm = match12[3].toUpperCase();
      if (ampm === 'PM' && hour !== 12) hour += 12;
      if (ampm === 'AM' && hour === 12) hour = 0;
      return hour * 60 + min;
    }
    const match24 = String(timeStr || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    if (match24) {
      const hour = parseInt(match24[1], 10);
      const min = parseInt(match24[2], 10);
      if (hour >= 0 && hour <= 23 && min >= 0 && min <= 59) {
        return hour * 60 + min;
      }
    }
    return null;
  }

  function formatMinutes12h(totalMin: number): string {
    const wrapped = ((totalMin % 1440) + 1440) % 1440;
    let h = Math.floor(wrapped / 60);
    const m = wrapped % 60;
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12;
    if (h === 0) h = 12;
    return `${h}:${String(m).padStart(2, '0')} ${ampm}`;
  }

  function formatSlotClock(timeStr: string): string {
    const mins = parseToMinutes(timeStr);
    return mins === null ? timeStr : formatMinutes12h(mins);
  }

  function getEndTime(startTimeStr: string, durationMinutes: number): string {
    const mins = parseToMinutes(startTimeStr);
    if (mins === null) return startTimeStr;
    return formatMinutes12h(mins + (durationMinutes || 0));
  }

  function getOutingWindow(plan: any): string {
    const ordered = [...(plan.slots ?? [])].sort((a: any, b: any) => a.slotOrder - b.slotOrder);
    if (!ordered.length) return 'Flexible';
    const first = ordered[0];
    const last = ordered[ordered.length - 1];
    return `${formatSlotClock(first.arrivalTime)} – ${getEndTime(last.arrivalTime, last.durationMinutes || 60)}`;
  }

  useEffect(() => {
    async function loadData() {
      try {
        // Auto-lock voting if deadline passed before reading state.
        await autoLockIfExpired(groupId).catch(() => {});
        const [groupRes, plansRes, voteTalliesRes, userVoteRes] = await Promise.all([
          getGroupDetailsAction(groupId),
          getPlansForGroupAction(groupId),
          countVotes(groupId),
          getUserVoteForGroup(groupId),
        ]);

        if (groupRes.success) {
          setGroup(groupRes.data.group);
          setMembers(groupRes.data.members || []);
          setIsAdmin(groupRes.data.currentUser.role === 'ADMIN');
          setCurrentUserId(groupRes.data.currentUser.id ?? groupRes.data.currentUser.userId ?? null);
          setVotingStatus(groupRes.data.group.votingStatus);
          setVotingDeadlineState(groupRes.data.group.votingDeadline || null);
          if (groupRes.data.group.generationOptions) {
            try {
              const opts = JSON.parse(groupRes.data.group.generationOptions);
              if (Array.isArray(opts)) {
                setSelectedRegenOpts(opts);
              }
            } catch (_e) {}
          }
        }

        if (plansRes.success) {
          setPlans(plansRes.data);
          if (plansRes.data.length > 0) {
            setActivePlanId(plansRes.data[0].id);
          }
        }

        if (voteTalliesRes.success) {
          const tallies = voteTalliesRes.data.reduce((acc: any, t: any) => {
            acc[t.planId] = t.count;
            return acc;
          }, {});
          setVotes(tallies);
        }

        if (userVoteRes.success) {
          setUserVotedPlanId(userVoteRes.data);
        }
      } catch (err) {
        console.error('Failed to load data:', err);
        toast.error('Failed to load planner data.');
      } finally {
        setLoading(false);
      }
    }
    loadData();
  }, [groupId]);

  const handleDeadlineExpired = React.useCallback(() => {
    autoLockIfExpired(groupId).then(async (r) => {
      if (r.success && r.data.locked) {
        setVotingStatus('CLOSED');
        const g = await getGroupDetailsAction(groupId);
        if (g.success) setGroup(g.data.group);
        toast.info('Voting deadline reached. Winning plan locked.');
      }
    }).catch(() => {});
  }, [groupId]);

  const handleSetDeadline = async (overrideIso?: string | null) => {
    setIsSettingDeadline(true);
    try {
      const iso = overrideIso !== undefined
        ? overrideIso
        : (deadlineInput ? new Date(deadlineInput).toISOString() : null);
      const res = await setVotingDeadline(groupId, iso);
      if (!res.success) {
        toast.error(res.error?.message || 'Failed to set deadline');
        return;
      }
      setVotingDeadlineState(iso);
      setIsDeadlineOpen(false);
      toast.success(iso ? 'Voting deadline set.' : 'Deadline cleared.');
    } catch (_e) {
      toast.error('An error occurred setting the deadline.');
    } finally {
      setIsSettingDeadline(false);
    }
  };

  const handleRegenerate = async () => {
    setIsRegenerating(true);
    try {
      const res = await generatePlan(groupId, selectedRegenOpts, true);
      if (res.success) {
        toast.success('Itineraries regenerated successfully!');
        const [groupRes, plansRes] = await Promise.all([
          getGroupDetailsAction(groupId),
          getPlansForGroupAction(groupId)
        ]);
        if (groupRes.success) {
          setGroup(groupRes.data.group);
          setVotingStatus(groupRes.data.group.votingStatus);
        }
        if (plansRes.success) {
          setPlans(plansRes.data);
          if (plansRes.data.length > 0) {
            setActivePlanId(plansRes.data[0].id);
          }
        }
        setIsRegenOpen(false);
      } else {
        toast.error(res.error?.message || 'Failed to regenerate plans');
      }
    } catch (err) {
      console.error('Regeneration failed:', err);
      toast.error('An unexpected error occurred during regeneration.');
    } finally {
      setIsRegenerating(false);
    }
  };

  const handleVoteCast = async (planId: string) => {
    if (isCasting || userVotedPlanId === planId) return;
    const prevVotedPlanId = userVotedPlanId;
    const prevVotes = votes;

    // Optimistically reflect user's vote before awaiting server response
    setIsCasting(true);
    setUserVotedPlanId(planId);
    setVotes((current) => {
      const next = { ...current };
      if (prevVotedPlanId && next[prevVotedPlanId]) {
        next[prevVotedPlanId] = Math.max(0, next[prevVotedPlanId] - 1);
      }
      next[planId] = (next[planId] || 0) + 1;
      return next;
    });

    try {
      const res = await createVote({
        groupId: groupId,
        planId: planId,
      });

      if (!res.success) {
        setUserVotedPlanId(prevVotedPlanId);
        setVotes(prevVotes);
        toast.error(res.error.message || 'Failed to submit vote');
        return;
      }

      toast.success('Vote cast successfully!');
      const [voteTalliesRes, groupRes] = await Promise.all([
        countVotes(groupId),
        getGroupDetailsAction(groupId),
      ]);
      if (voteTalliesRes.success) {
        const tallies = voteTalliesRes.data.reduce((acc: any, t: any) => {
          acc[t.planId] = t.count;
          return acc;
        }, {});
        setVotes(tallies);
      }
      if (groupRes.success) {
        setGroup(groupRes.data.group);
        setVotingStatus(groupRes.data.group.votingStatus);
      }
    } catch (_err) {
      setUserVotedPlanId(prevVotedPlanId);
      setVotes(prevVotes);
      toast.error('An error occurred submitting your vote.');
    } finally {
      setIsCasting(false);
    }
  };

  const handleSharePlan = async (plan: any) => {
    const url = `${window.location.origin}/share/${plan.id}`;
    const text = [
      `${group?.name ? group.name + ' — ' : ''}${plan.name}`,
      group?.outingDate ? `📅 ${group.outingDate}` : '',
      plan.totalEstimatedCostPerHead != null ? `💸 ₹${plan.totalEstimatedCostPerHead}/head` : '',
      '',
      `View full itinerary: ${url}`,
    ].filter(Boolean).join('\n');
    if (navigator.share) {
      try {
        await navigator.share({ title: plan.name, text, url });
        return;
      } catch { /* fall through */ }
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
  };

  const handleCloseVoting = async () => {
    setIsClosing(true);
    try {
      const res = await closeVoting(groupId);

      if (!res.success) {
        toast.error(res.error.message || 'Failed to close voting');
        setIsClosing(false);
        return;
      }

      toast.success('Voting closed successfully! Winner declared.');
      setVotingStatus('CLOSED');
      
      const groupRes = await getGroupDetailsAction(groupId);
      if (groupRes.success) {
        setGroup(groupRes.data.group);
      }
    } catch (_err) {
      toast.error('An error occurred closing voting.');
    } finally {
      setIsClosing(false);
    }
  };

  if (loading) {
    return (
      <PageContainer
        title="LOBBY PLANNER"
        subtitle="ITINERARY CONFIGURATOR // PLANS FOR LOBBY"
      >
        <PlannerSkeleton />
      </PageContainer>
    );
  }

  if (!group || plans.length === 0) {
    return (
      <PageContainer title="Planner Not Ready">
        <Card className="border border-stone-900 bg-stone-950/45 text-center p-8 rounded-[12px] backdrop-blur-md">
          <Sparkles className="h-8 w-8 text-[#DC143C] mx-auto mb-4" />
          <p className="text-xs font-mono uppercase tracking-widest text-neutral-400 mb-4">No plans generated yet. Complete detail collection to allow the Admin to build itineraries.</p>
          <Link href={`/groups/${groupId}`} className={buttonVariants({ variant: 'outline', size: 'sm', className: 'border-stone-850 bg-stone-950/50 hover:bg-stone-900 text-neutral-300 text-[10px] font-mono font-bold uppercase tracking-widest rounded-[8px] px-4 py-2.5 transition-all' })}>
            Back to Workspace
          </Link>
        </Card>
      </PageContainer>
    );
  }

  const selectedPlan = plans.find(p => p.id === activePlanId) || plans[0];
  const isWinningPlan = group.winningPlanId === selectedPlan.id;

  return (
    <PageContainer
      title={group.name.toUpperCase()}
      subtitle={`ITINERARY CONFIGURATOR // PLANS FOR LOBBY ${group.id.substring(0, 8).toUpperCase()}`}
      actions={
        <div className="flex flex-wrap gap-2">
          <Link 
            href={`/groups/${group.id}`} 
            className={buttonVariants({ variant: 'outline', size: 'sm', className: 'border-stone-855 bg-stone-950/50 hover:bg-stone-900 text-neutral-300 text-[10px] font-mono font-bold uppercase tracking-widest rounded-[8px] px-4 py-2.5 gap-1.5 transition-all hover:scale-105 active:scale-95 cursor-pointer shadow-md' })}
          >
            <ArrowLeft className="h-3.5 w-3.5 text-[#DC143C]" /> BACK TO WORKSPACE
          </Link>
          <DeadlineCountdownBadge
            votingStatus={votingStatus}
            votingDeadline={votingDeadline}
            onExpired={handleDeadlineExpired}
          />
          {isAdmin && votingStatus === 'OPEN' && (
            <Button
              size="sm"
              onClick={() => { setDeadlineInput(''); setIsDeadlineOpen(true); }}
              className="bg-stone-900 border border-stone-800 hover:bg-stone-800 hover:text-white text-[10px] font-mono font-bold uppercase tracking-widest rounded-[8px] px-4 py-2.5 transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <Clock className="h-3.5 w-3.5 text-[#DC143C]" />
              {votingDeadline ? 'EDIT DEADLINE' : 'SET DEADLINE'}
            </Button>
          )}
          {isAdmin && votingStatus === 'OPEN' && (
            <Button
              size="sm"
              onClick={() => setIsRegenOpen(true)}
              className="bg-stone-900 border border-stone-800 hover:bg-stone-800 hover:text-white text-[10px] font-mono font-bold uppercase tracking-widest rounded-[8px] px-4 py-2.5 transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5 text-[#DC143C]" />
              REGENERATE PLANS
            </Button>
          )}
          {isAdmin && votingStatus === 'OPEN' && (
            <Button
              size="sm"
              variant="destructive"
              onClick={handleCloseVoting}
              disabled={isClosing}
              className="bg-red-950/45 text-red-500 border border-red-900/50 hover:bg-red-950/80 hover:text-red-400 text-[10px] font-mono font-bold uppercase tracking-widest rounded-[8px] px-4 py-2.5 transition-all flex items-center gap-1.5 cursor-pointer"
            >
              <Calendar className="h-3.5 w-3.5" />
              LOCK WINNING PLAN
            </Button>
          )}
        </div>
      }
    >
      {(votingStatus === 'CLOSED' || Boolean(group.winningPlanId)) && (() => {
        const winningPlan = plans.find((p) => p.id === group.winningPlanId) || selectedPlan;
        if (!winningPlan) return null;
        return (
          <div className="mb-6">
            <FinalizedItineraryMapPanel
              slots={winningPlan.slots || []}
              meetupZone={winningPlan.meetupZone || winningPlan.name}
            />
          </div>
        );
      })()}

      <div 
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex overflow-x-auto snap-x snap-mandatory scrollbar-none gap-4 px-2 pb-6 w-full xl:px-0 xl:grid xl:grid-cols-2 xl:gap-8 xl:overflow-x-visible xl:pb-0"
      >
        {plans.map((plan) => {
          const isWinningPlan = group.winningPlanId === plan.id;
          const voteCount = votes[plan.id] || 0;
          const orderedSlots = [...(plan.slots ?? [])].sort((a: any, b: any) => a.slotOrder - b.slotOrder);
          const myTravel = plan.memberTravelMetrics?.find((mt: any) => mt.userId === currentUserId);
          const activityCost = Math.max(0, Math.round((plan.totalEstimatedCostPerHead || 0) - (plan.avgTotalCost || 0)));

          return (
            <Card key={plan.id} className="border border-stone-800/80 bg-[#121214] shadow-lg rounded-[12px] flex flex-col justify-between min-h-[540px] xl:h-full snap-center snap-always w-[calc(100vw-2.5rem)] sm:w-[540px] md:w-[600px] xl:w-full flex-shrink-0 xl:flex-shrink mx-auto pb-4 sm:pb-5">
              <CardHeader className="pb-3 border-b border-stone-800/70 hidden xl:block">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <CardTitle className="text-sm font-bold text-white uppercase font-mono tracking-widest">{plan.name}</CardTitle>
                      {isWinningPlan ? (
                        <Badge className="bg-stone-800 text-neutral-100 border border-stone-600 text-[9px] font-mono font-bold py-0.5 px-2 rounded-[4px]">
                          FINALIZED PLAN
                        </Badge>
                      ) : (
                        <Badge variant="secondary" className="bg-stone-900 text-neutral-300 border border-stone-800 text-[9px] font-mono font-bold py-0.5 px-2 rounded-[4px]">
                          <Vote className="h-2.5 w-2.5 mr-1 inline text-[#DC143C]" />
                          {voteCount} votes
                        </Badge>
                      )}
                    </div>
                    <CardDescription className="text-[11px] text-neutral-400 font-sans tracking-wide leading-relaxed">{plan.tagline}</CardDescription>
                  </div>
                  {votingStatus === 'OPEN' && (
                    <Button 
                      size="sm"
                      disabled={isCasting || userVotedPlanId === plan.id}
                      onClick={() => handleVoteCast(plan.id)}
                      className={`font-mono font-bold rounded-[8px] uppercase tracking-widest text-[10px] px-5 py-2 shadow-md transition-all cursor-pointer whitespace-nowrap ${
                        userVotedPlanId === plan.id
                          ? 'bg-stone-800 border border-stone-600 text-white'
                          : 'bg-[#DC143C] hover:bg-[#B80F2E] text-white'
                      }`}
                    >
                      {userVotedPlanId === plan.id ? (
                        <>
                          <Check className="mr-1 h-3.5 w-3.5 inline" /> VOTED
                        </>
                      ) : (
                        <>
                          <Vote className="mr-1 h-3.5 w-3.5 inline" /> CAST VOTE
                        </>
                      )}
                    </Button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="pt-4 sm:pt-6 space-y-4 flex-grow flex flex-col justify-between">
                
                {/* Mobile/Tablet Vertical Rich Card */}
                <div className="flex xl:hidden flex-col justify-between flex-grow space-y-4 text-xs">
                  <div className="space-y-3.5">
                    <div className="flex gap-3.5 items-start">
                      <div className="w-[84px] h-[84px] rounded-[8px] overflow-hidden flex-shrink-0 relative bg-stone-900 border border-stone-800">
                        <img
                          src={orderedSlots[0]?.imageUrl || getFrontendFallbackImage(orderedSlots[0]?.category)}
                          alt={plan.name}
                          loading="lazy"
                          decoding="async"
                          width={84}
                          height={84}
                          className="w-full h-full object-cover"
                        />
                      </div>

                      <div className="flex-grow space-y-1 min-w-0">
                        <div className="flex justify-between items-start gap-2">
                          <h3 className="text-sm font-bold text-white uppercase tracking-wider font-mono">
                            {plan.name}
                          </h3>
                          <span className="border border-stone-800 bg-stone-900 text-neutral-300 text-[9px] font-mono py-0.5 px-2 rounded-[4px] flex-shrink-0 whitespace-nowrap">
                            {voteCount} votes
                          </span>
                        </div>
                        <p className="text-xs text-neutral-400 leading-snug">
                          {plan.tagline}
                        </p>
                        <p className="text-[11px] font-mono text-neutral-400 pt-0.5">
                          {budgetTierLabels[plan.budgetTier] || 'Balanced'}
                          {shortenArchetypeLabel(plan.archetypeLabel) ? ` · ${shortenArchetypeLabel(plan.archetypeLabel)}` : ''}
                          {!hasOutdoorSlot(plan) ? ' · Indoor' : ''}
                        </p>
                      </div>
                    </div>

                    {/* Plain 2x2 Summary Grid */}
                    <div className="grid grid-cols-2 gap-2 rounded-[8px] border border-stone-800/80 bg-black/35 p-3">
                      <div>
                        <p className="text-[10px] font-mono uppercase text-neutral-500">Cost / head</p>
                        <p className="text-sm font-semibold text-white mt-0.5">₹{Math.round(plan.totalEstimatedCostPerHead || 0)}</p>
                        <p className="text-[10px] text-neutral-500">Stops ₹{activityCost} + travel</p>
                      </div>
                      <div>
                        <p className="text-[10px] font-mono uppercase text-neutral-500">{myTravel ? 'Your commute' : 'Group commute'}</p>
                        <p className="text-sm font-semibold text-white mt-0.5">{myTravel ? myTravel.totalTime : plan.avgTotalTime} mins</p>
                        <p className="text-[10px] text-neutral-500">
                          {myTravel ? `~₹${myTravel.totalCost} fare` : `${plan.shortestTravelTime}–${plan.longestTravelTime}m spread`}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] font-mono uppercase text-neutral-500">Time window</p>
                        <p className="text-xs font-semibold text-white mt-0.5">{getOutingWindow(plan)}</p>
                      </div>
                      <div>
                        <p className="text-[10px] font-mono uppercase text-neutral-500">Total outing</p>
                        <p className="text-xs font-semibold text-white mt-0.5">
                          {orderedSlots.length} stops · {Math.floor((plan.totalDurationMinutes || 0) / 60)}h {(plan.totalDurationMinutes || 0) % 60}m
                        </p>
                      </div>
                    </div>

                    {/* Full Vertical Stops Preview (not truncated strip) */}
                    <div className="space-y-2.5 pt-1">
                      <p className="text-[10px] font-mono uppercase tracking-wider text-neutral-500">Stops &amp; travel</p>
                      {orderedSlots.map((slot: any, sIdx: number) => {
                        const nextSlot = orderedSlots[sIdx + 1];
                        const startClock = formatSlotClock(slot.arrivalTime);
                        const endClock = getEndTime(slot.arrivalTime, slot.durationMinutes || 60);
                        return (
                          <div key={slot.id || sIdx} className="space-y-1.5">
                            <div className="rounded-[8px] border border-stone-800/80 bg-black/40 p-3 space-y-1">
                              <div className="flex items-start justify-between gap-2">
                                <a
                                  href={buildPlaceGoogleUrl(slot, plan.meetupZone || plan.name)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-xs font-semibold text-white hover:text-[#ff6b7e] hover:underline inline-flex items-center gap-1"
                                >
                                  <span>{sIdx + 1}. {slot.name}</span>
                                  <ExternalLink className="h-3 w-3 shrink-0 opacity-75" />
                                </a>
                                <span className="text-[10px] font-mono text-neutral-400 shrink-0">
                                  {slot.estimatedCostPerHead > 0 ? `₹${slot.estimatedCostPerHead}` : 'Free'}
                                </span>
                              </div>
                              <p className="text-[11px] font-mono text-neutral-400">
                                {startClock} – {endClock} ({slot.durationMinutes}m) · {String(slot.category || '').replaceAll('_', ' ').toLowerCase()}
                              </p>
                              {slot.note && (
                                <p className="text-[11px] text-neutral-400 leading-snug">{slot.note}</p>
                              )}
                            </div>
                            {nextSlot && slot.travelToNextMinutes != null && (
                              <div className="pl-3 text-[11px] text-neutral-400 font-mono flex items-center gap-2">
                                <span className="text-neutral-600">↓</span>
                                <span>
                                  {slot.travelToNextMinutes > 15 ? 'Auto / cab' : 'Walk'} ~{slot.travelToNextMinutes}m
                                  {slot.travelToNextCost > 0 ? ` (₹${slot.travelToNextCost})` : ''} to {nextSlot.name}
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex gap-2.5 pt-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setActiveDetailPlanId(plan.id)}
                      className="border-stone-800 bg-stone-900/70 hover:bg-stone-800 text-neutral-200 text-[10px] font-mono font-bold uppercase tracking-wider rounded-[6px] px-3 py-2.5 cursor-pointer flex-1"
                    >
                      Full Details &amp; Map
                    </Button>
                    {votingStatus === 'OPEN' && (
                      <Button
                        size="sm"
                        disabled={isCasting || userVotedPlanId === plan.id}
                        onClick={() => handleVoteCast(plan.id)}
                        className={`font-mono font-bold rounded-[6px] uppercase tracking-wider text-[10px] px-4 py-2.5 cursor-pointer flex-1 ${
                          userVotedPlanId === plan.id
                            ? 'bg-stone-800 border border-stone-600 text-white'
                            : 'bg-[#DC143C] hover:bg-[#B80F2E] text-white'
                        }`}
                      >
                        {userVotedPlanId === plan.id ? 'Voted' : 'Vote Plan'}
                      </Button>
                    )}
                  </div>
                </div>

                {/* Desktop View */}
                <div className="hidden xl:flex xl:flex-col xl:justify-between xl:space-y-5 w-full flex-grow">
                  <div className="space-y-5 flex-grow flex flex-col justify-between w-full">
                    <div className="space-y-4">

                      {/* Plain-English Outing Summary */}
                      <div className="rounded-[8px] border border-stone-800 bg-black/35 p-4 space-y-2.5">
                        <div className="grid grid-cols-3 gap-3 text-center border-b border-stone-800/80 pb-3">
                          <div>
                            <p className="text-[10px] text-neutral-500 uppercase font-mono">Total / Head</p>
                            <p className="text-sm font-bold text-white mt-0.5">₹{Math.round(plan.totalEstimatedCostPerHead || 0)}</p>
                            <p className="text-[10px] text-neutral-500">Stops ₹{activityCost} + travel</p>
                          </div>
                          <div>
                            <p className="text-[10px] text-neutral-500 uppercase font-mono">Outing Window</p>
                            <p className="text-xs font-bold text-white mt-1">{getOutingWindow(plan)}</p>
                            <p className="text-[10px] text-neutral-500">{Math.floor(plan.totalDurationMinutes / 60)}h {plan.totalDurationMinutes % 60}m</p>
                          </div>
                          <div>
                            <p className="text-[10px] text-neutral-500 uppercase font-mono">Style</p>
                            <p className="text-xs font-bold text-white mt-1">{budgetTierLabels[plan.budgetTier] || 'Balanced'}</p>
                            <p className="text-[10px] text-neutral-500">{!hasOutdoorSlot(plan) ? 'Indoor stops' : 'Indoor + outdoor'}</p>
                          </div>
                        </div>

                        <p className="text-xs text-neutral-300 leading-relaxed">
                          Meet in <strong className="text-white">{plan.meetupZone || plan.name}</strong> for {orderedSlots.length} stops
                          {myTravel ? ` (${myTravel.totalTime} min · ₹${myTravel.totalCost} commute for you)` : ` (${plan.avgTotalTime} min avg commute)`}.
                          {' '}Group travel ranges from {plan.shortestTravelTime} to {plan.longestTravelTime} mins.
                        </p>

                        {myTravel && myTravel.totalTime > (plan.avgTotalTime || 0) + 25 && (
                          <p className="text-[11px] text-neutral-300 border border-stone-700 bg-stone-900/70 rounded-[6px] px-2.5 py-1.5">
                            Note: your commute ({myTravel.totalTime} mins) is longer than the group average ({plan.avgTotalTime} mins).
                          </p>
                        )}
                      </div>

                      {/* Timeline slots with Google hyperlinks */}
                      <div className="relative border-l border-stone-800 pl-6 ml-3 space-y-5 text-xs">
                        {orderedSlots.map((slot: any, index: number) => {
                          const startClock = formatSlotClock(slot.arrivalTime);
                          const endClock = getEndTime(slot.arrivalTime, slot.durationMinutes || 60);
                          const googleUrl = buildPlaceGoogleUrl(slot, plan.meetupZone || plan.name);
                          return (
                            <div key={index} className="relative">
                              <span className="absolute -left-[35px] top-1.5 flex h-6 w-6 items-center justify-center rounded-[4px] bg-stone-800 border border-stone-700 text-white text-[10px] font-mono font-bold">
                                {slot.slotOrder}
                              </span>
                              
                              <div className="bg-black/40 border border-stone-800 rounded-[10px] overflow-hidden flex flex-col sm:flex-row hover:border-stone-700 transition-all duration-200 sm:min-h-[128px]">
                                <div className="relative w-full sm:w-32 h-28 sm:h-auto flex-shrink-0 bg-stone-900">
                                  <img
                                    src={slot.imageUrl || getFrontendFallbackImage(slot.category)}
                                    alt={slot.name}
                                    loading="lazy"
                                    decoding="async"
                                    width={128}
                                    height={112}
                                    className="w-full h-full object-cover"
                                  />
                                </div>
                                <div className="p-3.5 flex-grow space-y-2 flex flex-col justify-between">
                                  <div className="flex justify-between items-start gap-2">
                                    <div>
                                      <a
                                        href={googleUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1.5 text-xs font-bold text-white hover:text-[#ff6b7e] hover:underline"
                                      >
                                        <span>{slot.name}</span>
                                        <ExternalLink className="h-3.5 w-3.5 shrink-0 opacity-75" />
                                      </a>
                                      <p className="text-[10px] font-mono text-neutral-500 mt-0.5 uppercase">
                                        {String(slot.category || '').replaceAll('_', ' ')}
                                      </p>
                                    </div>
                                    <span className="text-[10px] font-mono text-neutral-300 bg-stone-900 border border-stone-800 px-2 py-0.5 rounded-[4px] whitespace-nowrap">
                                      {startClock} – {endClock} ({slot.durationMinutes}m)
                                    </span>
                                  </div>
                                  {slot.note && (
                                    <p className="text-xs text-neutral-400 leading-relaxed">
                                      {slot.note}
                                    </p>
                                  )}
                                  <div className="pt-2 border-t border-stone-800/70 flex justify-between items-center text-[10px] text-neutral-400 font-mono">
                                    <span>
                                      Est. spend: ₹{slot.estimatedCostPerHead === 0 ? '0 (Free)' : `${Math.max(0, Math.round((slot.estimatedCostPerHead * 0.75)/50)*50)} – ₹${Math.round((slot.estimatedCostPerHead * 1.25)/50)*50}`}
                                    </span>
                                    <a
                                      href={googleUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-[#ff6b7e] hover:underline inline-flex items-center gap-1"
                                    >
                                      Google Maps <ExternalLink className="h-3 w-3" />
                                    </a>
                                  </div>
                                </div>
                              </div>

                              {/* Transit transition connector */}
                              {index < orderedSlots.length - 1 && slot.travelToNextMinutes !== null && (
                                <div className="my-4 relative pl-4 border-l border-dashed border-stone-700 text-[11px] text-neutral-400 font-mono flex flex-col justify-center gap-0.5 -ml-6">
                                  <span className="text-neutral-300">
                                    {slot.travelToNextMinutes > 15
                                      ? `Auto / cab ~${slot.travelToNextMinutes} mins (₹${slot.travelToNextCost || Math.ceil((26 + Math.max(0, (slot.travelToNextMinutes / 3.0) - 1.5) * 17) / Math.min(3, group?.memberCount || 2))})`
                                      : `Walk ~${slot.travelToNextMinutes} mins`}
                                  </span>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Member Travel Breakdown */}
                      {plan.memberTravelMetrics && plan.memberTravelMetrics.length > 0 && (
                        <div className="border-t border-stone-800 pt-4">
                          <div className="flex justify-between items-center mb-2.5">
                            <h4 className="text-[10px] font-bold text-neutral-300 uppercase tracking-widest font-mono">
                              Commute by Member
                            </h4>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setExpandedPlanTravel(prev => ({ ...prev, [plan.id]: !prev[plan.id] }))}
                              className="text-[10px] font-mono text-neutral-400 hover:bg-stone-900 hover:text-white rounded-[6px] h-7 px-2.5 cursor-pointer"
                            >
                              {expandedPlanTravel[plan.id] ? 'Hide breakdown' : 'Show breakdown'}
                            </Button>
                          </div>

                          {!expandedPlanTravel[plan.id] ? (
                            <div className="bg-black/35 border border-stone-800/80 rounded-[8px] p-3 text-xs text-neutral-400 flex justify-between items-center">
                              <span>Avg commute: <strong className="text-white">{plan.avgTotalTime} mins</strong> ({plan.shortestTravelTime}m–{plan.longestTravelTime}m)</span>
                              <span className="font-mono text-neutral-200">~₹{plan.avgTotalCost}</span>
                            </div>
                          ) : (
                            <div className="overflow-x-auto bg-black/40 border border-stone-800 rounded-[8px] p-2.5">
                              <table className="w-full text-left border-collapse font-mono text-[11px]">
                                <thead>
                                  <tr className="border-b border-stone-800 text-neutral-400">
                                    <th className="py-1.5 px-2">Member</th>
                                    <th className="py-1.5 px-2">Train</th>
                                    <th className="py-1.5 px-2">Auto / Cab</th>
                                    <th className="py-1.5 px-2">Walk</th>
                                    <th className="py-1.5 px-2 text-right">Total</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {plan.memberTravelMetrics.map((mt: any) => {
                                    const memberObj = members.find((m: any) => m.userId === mt.userId);
                                    const name = memberObj ? memberObj.name : 'Participant';
                                    return (
                                      <tr key={mt.id} className="border-b border-stone-900 text-neutral-300">
                                        <td className="py-1.5 px-2 font-semibold text-white">{name}</td>
                                        <td className="py-1.5 px-2">{mt.trainTime > 0 ? `${mt.trainTime}m (₹${mt.trainCost})` : '—'}</td>
                                        <td className="py-1.5 px-2">{mt.cabTime > 0 || mt.autoTime > 0 ? `${mt.cabTime || mt.autoTime}m (₹${mt.cabCost || mt.autoCost})` : '—'}</td>
                                        <td className="py-1.5 px-2">{mt.walkTime > 0 ? `${mt.walkTime}m` : '0m'}</td>
                                        <td className="py-1.5 px-2 text-right font-bold text-white">{mt.totalTime}m (₹{mt.totalCost})</td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </CardContent>
              <CardFooter className="hidden xl:flex p-4 border-t border-stone-800/80 bg-black/15 gap-2 justify-end rounded-b-[12px]">
                {votingStatus === 'OPEN' && (
                  <Button
                    size="sm"
                    disabled={isCasting || userVotedPlanId === plan.id}
                    onClick={() => handleVoteCast(plan.id)}
                    className={`font-mono font-bold rounded-[8px] uppercase tracking-widest text-[10px] flex-1 py-2.5 cursor-pointer ${
                      userVotedPlanId === plan.id
                        ? 'bg-stone-800 border border-stone-600 text-white'
                        : 'bg-[#DC143C] hover:bg-[#B80F2E] text-white'
                    }`}
                  >
                    {userVotedPlanId === plan.id ? 'VOTED FOR THIS' : 'VOTE FOR THIS ITINERARY'}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleSharePlan(plan)}
                  className={`font-mono font-bold rounded-[8px] uppercase tracking-widest text-[10px] py-2.5 border-stone-800 bg-stone-950/50 hover:bg-stone-900 text-neutral-300 cursor-pointer ${votingStatus === 'OPEN' ? 'px-3' : 'w-full'}`}
                >
                  <Share2 className="mr-1.5 h-3.5 w-3.5 inline" /> {votingStatus === 'OPEN' ? 'SHARE' : 'SHARE ITINERARY'}
                </Button>
              </CardFooter>
            </Card>
          );
        })}
      </div>

      {/* Swipe Dots Indicator for Mobile */}
      <div className="flex xl:hidden justify-center items-center gap-2 mt-2">
        {plans.map((_, idx) => (
          <button
            key={idx}
            onClick={() => {
              if (scrollRef.current) {
                const cardWidth = scrollRef.current.children[idx]?.getBoundingClientRect().width || 0;
                const gap = 16;
                scrollRef.current.scrollTo({
                  left: idx * (cardWidth + gap),
                  behavior: 'smooth'
                });
                setScrollIndex(idx);
              }
            }}
            className={`h-2 w-2 rounded-full transition-all duration-300 ${
              scrollIndex === idx ? 'bg-[#DC143C] w-4' : 'bg-neutral-700 hover:bg-neutral-500'
            }`}
            aria-label={`Go to slide ${idx + 1}`}
          />
        ))}
      </div>

      {/* Side-by-Side Comparison */}
      {plans.length > 0 && (
        <Card className="border border-stone-800 bg-[#121214] text-white rounded-[12px] p-5 text-xs w-full mt-8">
          <CardHeader className="p-0 pb-3.5 border-b border-stone-800">
            <CardTitle className="text-xs font-mono font-bold uppercase tracking-widest text-neutral-200">Side-by-Side Route Comparison</CardTitle>
            <CardDescription className="text-xs text-neutral-400">Clear comparison of cost, commute time, and stops across all options.</CardDescription>
          </CardHeader>
          <CardContent className="p-0 pt-4">
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3.5">
              {plans.map((p) => {
                const typeLabel = budgetTierLabels[p.budgetTier] || 'Balanced';
                const ordered = [...(p.slots ?? [])].sort((a: any, b: any) => a.slotOrder - b.slotOrder);
                return (
                  <div key={p.id} className="bg-black/35 border border-stone-800 p-4 rounded-[8px] space-y-2.5 flex flex-col justify-between">
                    <div>
                      <p className="text-[10px] font-mono uppercase text-neutral-400">{typeLabel}</p>
                      <h4 className="font-bold text-white uppercase text-xs tracking-wider mt-0.5">{p.name}</h4>
                      <p className="text-[11px] text-neutral-400 mt-1">{ordered.map((s: any) => s.name).join(' → ')}</p>
                    </div>
                    <div className="space-y-1 pt-2 border-t border-stone-800/80 text-[11px] text-neutral-300">
                      <div className="flex justify-between">
                        <span className="text-neutral-500">Total / head:</span>
                        <span className="font-semibold text-white">₹{Math.round(p.totalEstimatedCostPerHead || 0)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-neutral-500">Avg commute:</span>
                        <span className="font-semibold text-white">{p.avgTotalTime} mins</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-neutral-500">Hours:</span>
                        <span className="font-semibold text-white">{getOutingWindow(p)}</span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Voting Deadline Modal */}
      {isDeadlineOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4 font-mono">
          <Card className="w-full max-w-md border border-stone-900 bg-stone-950 text-white rounded-[12px] shadow-2xl overflow-hidden">
            <CardHeader className="border-b border-stone-900 pb-4">
              <CardTitle className="text-sm font-bold uppercase tracking-widest text-[#DC143C] flex items-center gap-2">
                <Clock className="h-4 w-4" />
                Voting Deadline
              </CardTitle>
              <CardDescription className="text-[10px] text-neutral-400 font-sans">
                At the deadline, voting auto-closes and the leading plan is locked as the winner.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-4 space-y-4">
              <input
                type="datetime-local"
                value={deadlineInput}
                onChange={(e) => setDeadlineInput(e.target.value)}
                className="w-full bg-stone-950 border border-stone-800 rounded-[8px] px-3 py-2.5 text-xs text-white focus:border-[#DC143C] focus:outline-none"
              />
              {votingDeadline && (
                <p className="text-[10px] text-neutral-500 font-sans">
                  Current: {new Date(votingDeadline).toLocaleString()}
                </p>
              )}
            </CardContent>
            <CardFooter className="border-t border-stone-900 pt-4 flex gap-2 justify-between">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setIsDeadlineOpen(false)}
                disabled={isSettingDeadline}
                className="border-stone-800 bg-stone-950/50 hover:bg-stone-900 text-neutral-300 text-[10px] font-mono font-bold uppercase tracking-widest rounded-[8px] px-4 py-2.5"
              >
                Cancel
              </Button>
              <div className="flex gap-2">
                {votingDeadline && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => { setDeadlineInput(''); void handleSetDeadline(null); }}
                    disabled={isSettingDeadline}
                    className="border-red-900/50 bg-red-950/45 text-red-500 hover:bg-red-950/80 text-[10px] font-mono font-bold uppercase tracking-widest rounded-[8px] px-4 py-2.5"
                  >
                    Clear
                  </Button>
                )}
                <Button
                  size="sm"
                  onClick={() => void handleSetDeadline()}
                  disabled={isSettingDeadline || !deadlineInput}
                  className="bg-[#DC143C] hover:bg-[#DC143C]/85 text-white text-[10px] font-mono font-bold uppercase tracking-widest rounded-[8px] px-4 py-2.5 flex items-center gap-1.5"
                >
                  {isSettingDeadline ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                  Save
                </Button>
              </div>
            </CardFooter>
          </Card>
        </div>
      )}

      {/* Regeneration Modal */}
      {isRegenOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-sm p-4 font-mono">
          <Card className="w-full max-w-md border border-stone-900 bg-stone-950 text-white rounded-[12px] shadow-2xl overflow-hidden">
            <CardHeader className="border-b border-stone-900 pb-4">
              <CardTitle className="text-sm font-bold uppercase tracking-widest text-[#DC143C] flex items-center gap-2">
                <RefreshCw className="h-4 w-4 animate-spin-slow" />
                Regenerate Itineraries
              </CardTitle>
              <CardDescription className="text-[10px] text-neutral-400 font-sans">
                Adjust preferences to regenerate a new set of 4 premium outings for the group.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-4 space-y-3.5">
              <div className="space-y-2.5">
                {[
                  { id: 'Cheaper', label: 'Cheaper Outings', desc: 'Prioritize lower cost cafes and free activities' },
                  { id: 'More Activities', label: 'More Activities', desc: 'Focus slots on bowling, arcades, and sports' },
                  { id: 'More Food', label: 'More Food / Culinary', desc: 'Focus slots on cafes, restaurants, and desserts' },
                  { id: 'More Indoor', label: 'More Indoor Options', desc: 'Exclude outdoor parks and scenic areas' },
                  { id: 'More Creative', label: 'More Creative Outings', desc: 'Focus slots on pottery, painting, and workshops' },
                  { id: 'More Romantic', label: 'More Romantic', desc: 'Boost cafes, scenic spots, and live music for date vibes' },
                  { id: 'Less Travel', label: 'Less Travel Commute', desc: 'Limit radius to 5km around the group midpoint' }
                ].map((opt) => {
                  const isChecked = selectedRegenOpts.includes(opt.id);
                  return (
                    <label
                      key={opt.id}
                      className={`flex items-start gap-3 p-3 rounded-[8px] border transition-all cursor-pointer ${
                        isChecked 
                          ? 'border-[#DC143C]/40 bg-[#DC143C]/5' 
                          : 'border-stone-900 bg-stone-950 hover:bg-stone-900/40 hover:border-stone-850'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => {
                          if (isChecked) {
                            setSelectedRegenOpts(prev => prev.filter(x => x !== opt.id));
                          } else {
                            setSelectedRegenOpts(prev => [...prev, opt.id]);
                          }
                        }}
                        className="mt-1 h-3.5 w-3.5 border-stone-800 text-[#DC143C] focus:ring-[#DC143C] rounded accent-[#DC143C]"
                      />
                      <div className="flex flex-col gap-0.5 select-none">
                        <span className="text-[10px] font-bold text-white uppercase tracking-wider">{opt.label}</span>
                        <span className="text-[9px] text-neutral-400 font-sans leading-tight">{opt.desc}</span>
                      </div>
                    </label>
                  );
                })}
              </div>
            </CardContent>
            <CardFooter className="border-t border-stone-900 pt-4 bg-black/25 flex justify-end gap-2.5">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setIsRegenOpen(false)}
                disabled={isRegenerating}
                className="border-stone-850 bg-stone-950 hover:bg-stone-900 text-neutral-300 text-[10px] font-mono font-bold uppercase tracking-widest rounded-[8px] px-4 py-2"
              >
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={handleRegenerate}
                disabled={isRegenerating}
                className="bg-[#DC143C] hover:bg-[#B80F2E] text-white text-[10px] font-mono font-bold uppercase tracking-widest rounded-[8px] px-4 py-2 flex items-center gap-1.5 shadow-md shadow-[#DC143C]/10"
              >
                {isRegenerating ? (
                  <>
                    <Loader2 className="h-3 w-3 animate-spin" />
                    REGENERATING...
                  </>
                ) : (
                  <>
                    <RefreshCw className="h-3 w-3" />
                    REGENERATE
                  </>
                )}
              </Button>
            </CardFooter>
          </Card>
        </div>
      )}

      {/* Detailed Plan Highlights Dialog Modal */}
      {activeDetailPlanId && (() => {
        const plan = plans.find(p => p.id === activeDetailPlanId);
        if (!plan) return null;

        const isWinningPlan = group.winningPlanId === plan.id;
        const voteCount = votes[plan.id] || 0;

        const isRainySeason = (() => {
          if (!group?.outingDate) return true;
          const parts = group.outingDate.split('-');
          if (parts.length < 2) return true;
          const month = parseInt(parts[1]);
          return [6, 7, 8].includes(month); // June, July, August
        })();

        const myTravel = plan.memberTravelMetrics?.find((mt: any) => mt.userId === currentUserId);

        const orderedSlots = [...(plan.slots ?? [])].sort((a: any, b: any) => a.slotOrder - b.slotOrder);
        const activityCost = Math.max(0, Math.round((plan.totalEstimatedCostPerHead || 0) - (plan.avgTotalCost || 0)));

        return (
          <Dialog open={activeDetailPlanId !== null} onOpenChange={(open) => !open && setActiveDetailPlanId(null)}>
            <DialogContent className="sm:max-w-xl md:max-w-2xl max-h-[88vh] overflow-y-auto scrollbar-none border border-stone-800 bg-[#121214] text-white rounded-[12px] p-5 sm:p-6 text-xs">
              <DialogHeader className="border-b border-stone-800 pb-3 mb-4">
                <div className="flex justify-between items-start gap-4">
                  <div className="space-y-1">
                    <DialogTitle className="text-sm font-bold text-white uppercase tracking-widest font-mono">{plan.name}</DialogTitle>
                    <p className="text-[11px] font-mono text-neutral-400">
                      {budgetTierLabels[plan.budgetTier] || 'Balanced'}
                      {shortenArchetypeLabel(plan.archetypeLabel) ? ` · ${shortenArchetypeLabel(plan.archetypeLabel)}` : ''}
                      {!hasOutdoorSlot(plan) ? ' · Indoor' : ''}
                    </p>
                    <p className="text-xs text-neutral-300 leading-relaxed mt-1">{plan.tagline}</p>
                  </div>
                  <Badge className="bg-stone-900 text-neutral-300 border border-stone-800 text-[10px] py-0.5 px-2 rounded-[4px] flex-shrink-0 font-mono">
                    {isWinningPlan ? 'FINALIZED' : `${voteCount} votes`}
                  </Badge>
                </div>
              </DialogHeader>

              <div className="space-y-5">
                {/* Concise Summary */}
                <div className="rounded-[8px] border border-stone-800 bg-black/35 p-4 space-y-2.5">
                  <div className="grid grid-cols-3 gap-3 text-center">
                    <div>
                      <p className="text-[10px] text-neutral-500 uppercase font-mono">Total / Head</p>
                      <p className="text-sm font-bold text-white mt-0.5">₹{Math.round(plan.totalEstimatedCostPerHead || 0)}</p>
                      <p className="text-[10px] text-neutral-500">Stops ₹{activityCost} + travel</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-neutral-500 uppercase font-mono">Outing Window</p>
                      <p className="text-xs font-bold text-white mt-1">{getOutingWindow(plan)}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-neutral-500 uppercase font-mono">Duration</p>
                      <p className="text-sm font-bold text-white mt-0.5">{Math.floor(plan.totalDurationMinutes / 60)}h {plan.totalDurationMinutes % 60}m</p>
                    </div>
                  </div>
                  <p className="text-xs text-neutral-300 border-t border-stone-800/80 pt-2.5">
                    {orderedSlots.length} stops in {plan.meetupZone || plan.name}.
                    {myTravel ? ` Your commute: ~${myTravel.totalTime}m (₹${myTravel.totalCost}).` : ` Group avg commute: ~${plan.avgTotalTime}m.`}
                  </p>
                </div>

                {/* Open Map + Station / Current Location distances */}
                <FinalizedItineraryMapPanel
                  slots={orderedSlots}
                  meetupZone={plan.meetupZone || plan.name}
                />

                {/* Timeline slots with clickable Google links */}
                <div className="relative border-l border-stone-800 pl-6 ml-3 space-y-5 text-xs">
                  {orderedSlots.map((slot: any, index: number) => {
                    const startClock = formatSlotClock(slot.arrivalTime);
                    const endClock = getEndTime(slot.arrivalTime, slot.durationMinutes || 60);
                    const googleUrl = buildPlaceGoogleUrl(slot, plan.meetupZone || plan.name);
                    return (
                      <div key={index} className="relative">
                        <span className="absolute -left-[35px] top-1.5 flex h-5 w-5 items-center justify-center rounded-[4px] bg-stone-800 border border-stone-700 text-white text-[9px] font-mono font-bold">
                          {slot.slotOrder}
                        </span>
                        
                        <div className="bg-black/40 border border-stone-800 rounded-[10px] p-3.5 space-y-2">
                          <div className="flex justify-between items-start gap-2">
                            <div>
                              <a
                                href={googleUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 text-xs font-bold text-white hover:text-[#ff6b7e] hover:underline"
                              >
                                <span>{slot.name}</span>
                                <ExternalLink className="h-3.5 w-3.5 shrink-0 opacity-75" />
                              </a>
                              <p className="text-[10px] font-mono text-neutral-500 uppercase mt-0.5">
                                {String(slot.category || '').replaceAll('_', ' ')}
                              </p>
                            </div>
                            <span className="text-[10px] font-mono text-neutral-300 bg-stone-900 border border-stone-800 px-2 py-0.5 rounded-[4px] whitespace-nowrap">
                              {startClock} – {endClock} ({slot.durationMinutes}m)
                            </span>
                          </div>
                          {slot.note && (
                            <p className="text-xs text-neutral-300 leading-relaxed">
                              {slot.note}
                            </p>
                          )}
                          <div className="pt-2 border-t border-stone-800/70 flex justify-between items-center text-[10px] text-neutral-400 font-mono">
                            <span>
                              Est. spend: ₹{slot.estimatedCostPerHead === 0 ? '0 (Free)' : `${Math.max(0, Math.round((slot.estimatedCostPerHead * 0.75)/50)*50)} – ₹${Math.round((slot.estimatedCostPerHead * 1.25)/50)*50}`}
                            </span>
                            <a
                              href={googleUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[#ff6b7e] hover:underline inline-flex items-center gap-1"
                            >
                              Open on Google <ExternalLink className="h-3 w-3" />
                            </a>
                          </div>
                        </div>

                        {index < orderedSlots.length - 1 && slot.travelToNextMinutes !== null && (
                          <div className="my-3 relative pl-4 border-l border-dashed border-stone-700 text-[11px] text-neutral-400 font-mono -ml-6">
                            <span>
                              {slot.travelToNextMinutes > 15
                                ? `Auto / cab ~${slot.travelToNextMinutes} mins (₹${slot.travelToNextCost || Math.ceil((26 + (slot.travelToNextMinutes / 3) * 17) / 2)})`
                                : `Walk ~${slot.travelToNextMinutes} mins`}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Member travel breakdown */}
                {plan.memberTravelMetrics && plan.memberTravelMetrics.length > 0 && (
                  <div className="border-t border-stone-800 pt-4">
                    <h4 className="text-[10px] font-bold text-neutral-300 uppercase tracking-widest mb-2 font-mono">
                      Commute by Member
                    </h4>
                    <div className="bg-black/40 border border-stone-800 rounded-[8px] overflow-hidden">
                      <table className="w-full text-left text-[11px] font-mono">
                        <thead>
                          <tr className="border-b border-stone-800 text-neutral-500 uppercase">
                            <th className="py-2 px-2.5">Member</th>
                            <th className="py-2 px-2">Breakdown</th>
                            <th className="py-2 px-2.5 text-right">Total</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-900">
                          {plan.memberTravelMetrics.map((mt: any, mtIdx: number) => {
                            const memberObj = members.find((m: any) => m.userId === mt.userId);
                            return (
                              <tr key={mtIdx} className="text-neutral-300">
                                <td className="py-2 px-2.5 font-semibold text-white">{memberObj?.name || 'Participant'}</td>
                                <td className="py-2 px-2 text-neutral-400">
                                  {mt.trainTime > 0 ? `Train ${mt.trainTime}m ` : ''}
                                  {mt.cabTime > 0 ? `Auto ${mt.cabTime}m ` : ''}
                                  {mt.walkTime > 0 ? `Walk ${mt.walkTime}m` : ''}
                                </td>
                                <td className="py-2 px-2.5 text-right font-bold text-white">
                                  {mt.totalTime}m (₹{mt.totalCost})
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </DialogContent>
          </Dialog>
        );
      })()}
    </PageContainer>
  );
}
