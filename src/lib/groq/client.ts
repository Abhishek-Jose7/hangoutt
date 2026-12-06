import 'server-only';
import Groq from 'groq-sdk';

const DEFAULT_FALLBACK_MODELS = [
  'openai/gpt-oss-20b',
  'openai/gpt-oss-120b',
  'qwen/qwen3.8-27b',
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant',
];

/** Minimum remaining tokens before proactively cooling down a (key, model) slot. */
const MIN_SAFE_REMAINING_TOKENS = 4500;
/** Minimum remaining requests before proactively cooling down a (key, model) slot. */
const MIN_SAFE_REMAINING_REQUESTS = 1;

const PLACEHOLDER_KEY_RE = /^(?:placeholder|gsk_placeholder|your_|gsk_\.\.\.)/i;

export interface GroqSlot {
  keyIndex: number;
  apiKey: string;
  model: string;
  slotId: string;
}

export function isUsableGroqKey(value?: string | null): value is string {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length < 16) return false;
  return !PLACEHOLDER_KEY_RE.test(trimmed);
}

/**
 * Collect distinct Groq API keys from:
 *   - GROQ_API_KEY
 *   - GROQ_API_KEYS (comma/whitespace/newline separated)
 *   - GROQ_API_KEY_1 .. GROQ_API_KEY_10
 */
export function getConfiguredGroqKeys(env: Record<string, string | undefined> = process.env): string[] {
  const seen = new Set<string>();
  const add = (raw?: string | null) => {
    if (!isUsableGroqKey(raw)) return;
    const clean = raw.trim();
    if (!seen.has(clean)) seen.add(clean);
  };

  add(env.GROQ_API_KEY);
  if (env.GROQ_API_KEYS) {
    for (const part of env.GROQ_API_KEYS.split(/[\s,;]+/)) {
      add(part);
    }
  }
  for (let i = 1; i <= 10; i++) {
    add(env[`GROQ_API_KEY_${i}`]);
  }
  return Array.from(seen);
}

/**
 * Resolve ordered candidate models for a specific key index.
 * Checks GROQ_MODELS_<N> (1-based) -> GROQ_MODELS -> GROQ_MODEL + verified defaults.
 */
export function getModelsForGroqKey(
  keyIndex: number,
  env: Record<string, string | undefined> = process.env
): string[] {
  const perKeyRaw = env[`GROQ_MODELS_${keyIndex + 1}`];
  const sharedRaw = env.GROQ_MODELS;
  const primarySingle = env.GROQ_MODEL;

  const seen = new Set<string>();
  const addList = (raw?: string) => {
    if (!raw) return;
    for (const part of raw.split(',')) {
      const m = part.trim();
      if (m && !seen.has(m)) seen.add(m);
    }
  };

  addList(perKeyRaw);
  addList(sharedRaw);
  addList(primarySingle);
  for (const m of DEFAULT_FALLBACK_MODELS) {
    if (!seen.has(m)) seen.add(m);
  }
  return Array.from(seen);
}

/**
 * Parse Groq duration headers like "2m30s", "12.5s", "500ms", "1h5m2s", or "45".
 */
export function parseResetDurationMs(raw?: string | null): number {
  if (!raw) return 0;
  const s = raw.trim().toLowerCase();
  if (!s) return 0;

  if (/^\d+(?:\.\d+)?$/.test(s)) {
    return Math.ceil(Number(s) * 1000);
  }

  let totalMs = 0;
  let matched = false;
  const tokenRe = /(\d+(?:\.\d+)?)(ms|h|m|s)/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(s)) !== null) {
    matched = true;
    const val = Number(m[1]);
    const unit = m[2];
    if (unit === 'ms') totalMs += val;
    else if (unit === 's') totalMs += val * 1000;
    else if (unit === 'm') totalMs += val * 60_000;
    else if (unit === 'h') totalMs += val * 3_600_000;
  }
  return matched ? Math.ceil(totalMs) : 0;
}

export class GroqRouter {
  private clients = new Map<string, Groq>();
  private cooldownUntil = new Map<string, number>();
  private keyBlockedUntil = new Map<number, number>();
  private roundRobinCursor = 0;

  private getClient(apiKey: string): Groq {
    let client = this.clients.get(apiKey);
    if (!client) {
      // Disable SDK internal retries so failover immediately switches key/model instead of stalling.
      client = new Groq({ apiKey, maxRetries: 0 });
      this.clients.set(apiKey, client);
    }
    return client;
  }

  isSlotAvailable(slot: Pick<GroqSlot, 'keyIndex' | 'slotId'>, now = Date.now()): boolean {
    if ((this.keyBlockedUntil.get(slot.keyIndex) ?? 0) > now) return false;
    if ((this.cooldownUntil.get(slot.slotId) ?? 0) > now) return false;
    return true;
  }

  /** Build interleaved candidate order so traffic spreads evenly across all keys first, then fallback models. */
  getCandidateSlots(env: Record<string, string | undefined> = process.env, now = Date.now()): GroqSlot[] {
    const keys = getConfiguredGroqKeys(env);
    if (keys.length === 0) return [];

    const perKeyModels = keys.map((_, idx) => getModelsForGroqKey(idx, env));
    const maxModels = Math.max(...perKeyModels.map((m) => m.length));

    const interleaved: GroqSlot[] = [];
    for (let mIdx = 0; mIdx < maxModels; mIdx++) {
      for (let kOffset = 0; kOffset < keys.length; kOffset++) {
        const keyIndex = (this.roundRobinCursor + kOffset) % keys.length;
        const model = perKeyModels[keyIndex][mIdx];
        if (!model) continue;

        const slot: GroqSlot = {
          keyIndex,
          apiKey: keys[keyIndex],
          model,
          slotId: `${keyIndex}:${model}`,
        };
        if (!this.isSlotAvailable(slot, now)) continue;
        interleaved.push(slot);
      }
    }

    // Advance cursor so consecutive requests naturally spread across active keys.
    this.roundRobinCursor = (this.roundRobinCursor + 1) % keys.length;
    return interleaved;
  }

  /**
   * Inspect Groq response rate-limit headers and preemptively cool down any
   * (key, model) slot about to hit RPM/TPM caps.
   */
  recordSuccess(slot: GroqSlot, headers?: Headers | null, now = Date.now()): void {
    if (!headers) return;

    const remReqRaw = headers.get('x-ratelimit-remaining-requests');
    const remTokRaw = headers.get('x-ratelimit-remaining-tokens');
    const resetReqMs = parseResetDurationMs(headers.get('x-ratelimit-reset-requests'));
    const resetTokMs = parseResetDurationMs(headers.get('x-ratelimit-reset-tokens'));

    const remReq = remReqRaw !== null ? Number(remReqRaw) : Infinity;
    const remTok = remTokRaw !== null ? Number(remTokRaw) : Infinity;

    let cooldownMs = 0;
    if (Number.isFinite(remReq) && remReq <= MIN_SAFE_REMAINING_REQUESTS) {
      cooldownMs = Math.max(cooldownMs, resetReqMs || 60_000);
    }
    if (Number.isFinite(remTok) && remTok < MIN_SAFE_REMAINING_TOKENS) {
      cooldownMs = Math.max(cooldownMs, resetTokMs || 60_000);
    }

    if (cooldownMs > 0) {
      this.cooldownUntil.set(slot.slotId, now + cooldownMs);
    }
  }

  /** Put a failed (key, model) or entire key on cooldown according to the HTTP/Groq error type. */
  recordFailure(
    slot: GroqSlot,
    opts: { status?: number; code?: string; message?: string; headers?: Headers | null },
    now = Date.now()
  ): void {
    const { status, code, message, headers } = opts;

    if (status === 401 || code === 'invalid_api_key') {
      this.keyBlockedUntil.set(slot.keyIndex, now + 24 * 3600_000);
      return;
    }

    if (status === 403 || status === 404 || code === 'model_not_found' || code === 'model_decommissioned') {
      this.cooldownUntil.set(slot.slotId, now + 24 * 3600_000);
      return;
    }

    if (status === 429) {
      const retryAfterMs = parseResetDurationMs(headers?.get('retry-after'));
      const resetReqMs = parseResetDurationMs(headers?.get('x-ratelimit-reset-requests'));
      const resetTokMs = parseResetDurationMs(headers?.get('x-ratelimit-reset-tokens'));
      const isDailyCap = /\b(per day|rpd|tpd|daily)\b/i.test(message || '');
      const fallbackMs = isDailyCap ? 3_600_000 : 65_000;
      const waitMs = Math.max(retryAfterMs, resetReqMs, resetTokMs, fallbackMs);
      this.cooldownUntil.set(slot.slotId, now + waitMs);
      return;
    }

    // Bad JSON / schema / transient 5xx / timeout: brief cooldown so next model or key handles traffic.
    this.cooldownUntil.set(slot.slotId, now + 30_000);
  }

  async createChatCompletion(
    slot: GroqSlot,
    body: {
      messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
      maxTokens: number;
      temperature: number;
    },
    timeoutMs = 5500
  ) {
    const client = this.getClient(slot.apiKey);
    const params: any = {
      model: slot.model,
      max_tokens: body.maxTokens,
      temperature: body.temperature,
      response_format: { type: 'json_object' },
      messages: body.messages,
    };
    if (slot.model.includes('gpt-oss')) {
      params.reasoning_effort = 'low';
    }
    return client.chat.completions.create(params, { timeout: timeoutMs }).withResponse();
  }

  resetForTests(): void {
    this.cooldownUntil.clear();
    this.keyBlockedUntil.clear();
    this.roundRobinCursor = 0;
  }
}

export const groqRouter = new GroqRouter();

export const groqClient = new Groq({
  apiKey: getConfiguredGroqKeys()[0] || 'placeholder_key',
  maxRetries: 0,
});
export type GroqClient = typeof groqClient;
