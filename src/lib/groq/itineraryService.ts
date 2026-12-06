import 'server-only';
import { groqRouter } from './client';
import { ITINERARY_SYSTEM_PROMPT, buildItineraryPrompt } from './prompts';
import { itineraryResponseSchema, ItineraryResponse } from '../validators/itinerary.schema';
import { ItineraryPromptContext } from '../types/planner.types';
import { recordCost } from '../services/costLedger';
import {
  GroqParseError,
  GroqInvalidSchemaError,
} from '../errors';

function hydrateFromDrafts(parsed: any, drafts: any[]): any {
  const rawList: any[] | null = Array.isArray(parsed?.itineraries)
    ? parsed.itineraries
    : Array.isArray(parsed?.draftItineraries)
      ? parsed.draftItineraries
      : null;

  if (!rawList) return parsed;

  const itineraries = rawList.map((item: any, idx: number) => {
    const draft = drafts.find((d) => d.id === item?.id || d.planIndex === item?.id) || drafts[idx];
    if (!draft) return item;

    const rawSlots = Array.isArray(item?.slots) ? item.slots : [];
    const hydratedSlots = rawSlots.map((s: any, sIdx: number) => {
      const ds = (draft.slots ?? []).find((dSlot: any) => dSlot.order === s?.order) || draft.slots?.[sIdx];
      if (!ds) return s;
      return {
        ...ds,
        ...s,
        order: s?.order ?? ds.order,
        venueId: s?.venueId ?? ds.venueId ?? null,
        experienceId: s?.experienceId ?? ds.experienceId ?? null,
        name: s?.name || ds.name,
        category: ds.category ?? s?.category,
        arrivalTime: ds.arrivalTime ?? s?.arrivalTime,
        mealType: ds.mealType ?? s?.mealType ?? null,
        durationMinutes: ds.durationMinutes ?? s?.durationMinutes,
        travelToNextMinutes: ds.travelToNextMinutes ?? s?.travelToNextMinutes ?? null,
        estimatedCostPerHead: ds.estimatedCostPerHead ?? s?.estimatedCostPerHead ?? 0,
        note: typeof s?.note === 'string' && s.note.trim().length >= 10 ? s.note : ds.note,
      };
    });

    const draftTagline = typeof draft.tagline === 'string' ? draft.tagline : '';
    const candidateTagline = typeof item?.tagline === 'string' && item.tagline.trim().length >= 5 ? item.tagline.trim() : draftTagline;
    const slotCats = new Set(hydratedSlots.map((s: any) => String(s?.category ?? '').toUpperCase()));
    const lowerTagline = candidateTagline.toLowerCase();
    const firstArrival = String(hydratedSlots[0]?.arrivalTime ?? '');
    const hourMatch = firstArrival.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
    let firstHour = 12;
    if (hourMatch) {
      firstHour = parseInt(hourMatch[1], 10);
      const ampm = (hourMatch[3] || '').toUpperCase();
      if (ampm === 'PM' && firstHour !== 12) firstHour += 12;
      if (ampm === 'AM' && firstHour === 12) firstHour = 0;
    }
    const falseClaim =
      ((lowerTagline.includes('bowling') && !slotCats.has('BOWLING')) ||
        (lowerTagline.includes('arcade') && !slotCats.has('ARCADE')) ||
        (lowerTagline.includes('pottery') && !slotCats.has('POTTERY')) ||
        ((lowerTagline.includes('gallery') || lowerTagline.includes('galleries') || lowerTagline.includes('museum')) &&
          !slotCats.has('ART_GALLERY') && !slotCats.has('ART_EXHIBITION') && !slotCats.has('MUSEUM')) ||
        ((lowerTagline.includes('dinner') || lowerTagline.includes('great meal')) && !slotCats.has('RESTAURANT')) ||
        (firstHour >= 17 && (lowerTagline.includes('day out') || lowerTagline.includes('morning'))));

    return {
      ...item,
      id: item?.id || draft.id,
      name: item?.name || draft.name,
      tagline: falseClaim || !candidateTagline ? draftTagline : candidateTagline,
      budgetTier: draft.budgetTier ?? item?.budgetTier,
      totalEstimatedCostPerHead: draft.totalEstimatedCostPerHead ?? item?.totalEstimatedCostPerHead ?? 0,
      totalDurationMinutes: draft.totalDurationMinutes ?? item?.totalDurationMinutes ?? 120,
      whyRecommended: Array.isArray(item?.whyRecommended) && item.whyRecommended.length > 0
        ? item.whyRecommended
        : draft.whyRecommended,
      slots: hydratedSlots,
    };
  });

  return { itineraries };
}

export async function generateItineraries(
  draftItineraries: any[],
  context: ItineraryPromptContext
): Promise<ItineraryResponse> {
  const candidates = groqRouter.getCandidateSlots();
  if (candidates.length === 0) {
    console.log('GROQ_API_KEY is not configured, returning draft itineraries directly.');
    return { itineraries: draftItineraries };
  }

  const groupContext = {
    groupName: context.groupName,
    groupType: context.groupType,
    vibes: context.vibes,
    memberCount: context.memberCount,
    groupMinBudget: context.groupMinBudget,
    groupAvgBudget: context.groupAvgBudget,
    groupMaxBudget: context.groupMaxBudget,
    preferredCategories: context.preferredCategories,
    midpointAddress: context.midpointAddress,
    outingDate: context.outingDate,
    outingTime: context.outingTime,
  };

  const userPrompt = buildItineraryPrompt(draftItineraries, groupContext);
  const envMaxTokens = parseInt(process.env.GROQ_MAX_TOKENS || '4096', 10);
  const temperature = parseFloat(process.env.GROQ_TEMPERATURE || '0.2');
  const startedAt = Date.now();
  let attempts = 0;

  for (const slot of candidates) {
    if (!groqRouter.isSlotAvailable(slot)) continue;
    // Keep total LLM failover bounded so interactive requests never hit serverless timeouts.
    if (attempts >= 6 || (attempts > 0 && Date.now() - startedAt > 11_000)) {
      break;
    }
    attempts++;

    const maxTokens = slot.model.includes('gpt-oss') ? Math.max(4096, envMaxTokens) : envMaxTokens;

    try {
      const { data: completion, response } = await groqRouter.createChatCompletion(
        slot,
        {
          messages: [
            { role: 'system', content: ITINERARY_SYSTEM_PROMPT },
            { role: 'user', content: userPrompt },
          ],
          maxTokens,
          temperature,
        },
        5500
      );

      groqRouter.recordSuccess(slot, response.headers);

      const usage: any = (completion as any).usage;
      const totalTokens = Number(
        usage?.total_tokens ?? ((Number(usage?.prompt_tokens ?? 0) + Number(usage?.completion_tokens ?? 0)) || 0)
      );
      recordCost({
        operation: 'AI_GROQ',
        provider: 'GROQ',
        units: totalTokens || 1,
        metadata: {
          model: slot.model,
          keyIndex: slot.keyIndex,
          promptTokens: usage?.prompt_tokens,
          completionTokens: usage?.completion_tokens,
        },
      });

      const raw = completion.choices[0]?.message?.content;
      if (!raw) {
        throw new GroqParseError('Groq returned an empty response.');
      }

      let parsed: any;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new GroqParseError('Failed to parse Groq response as valid JSON.');
      }

      const hydrated = hydrateFromDrafts(parsed, draftItineraries);
      const validated = itineraryResponseSchema.safeParse(hydrated);
      if (!validated.success) {
        console.warn(`[GROQ:${slot.slotId}] JSON schema failure:`, JSON.stringify(validated.error.issues.slice(0, 3)));
        throw new GroqInvalidSchemaError('Generated output failed layout validation.');
      }

      return validated.data;
    } catch (err: any) {
      const status = err?.status;
      const errCode = err?.error?.error?.code || err?.error?.code || err?.code;
      groqRouter.recordFailure(slot, {
        status,
        code: typeof errCode === 'string' ? errCode : undefined,
        message: err?.message,
        headers: err?.headers ?? null,
      });
      console.warn(`[GROQ:${slot.slotId}] failed (${status ?? errCode ?? 'error'}), trying next key/model:`, err?.message ?? err);
    }
  }

  console.warn('All Groq key/model candidates failed or hit cooldown, returning draft itineraries directly.');
  return { itineraries: draftItineraries };
}
