import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GroqRouter,
  getConfiguredGroqKeys,
  getModelsForGroqKey,
  parseResetDurationMs,
} from '../src/lib/groq/client';

test('getConfiguredGroqKeys aggregates single, comma-separated, and numbered keys while deduplicating placeholders', () => {
  const keys = getConfiguredGroqKeys({
    GROQ_API_KEY: 'gsk_key_one_1234567890',
    GROQ_API_KEYS: 'gsk_key_one_1234567890, gsk_key_two_1234567890',
    GROQ_API_KEY_2: 'gsk_key_two_1234567890',
    GROQ_API_KEY_3: 'gsk_key_three_1234567890',
    GROQ_API_KEY_4: 'placeholder_key',
  });

  assert.deepEqual(keys, [
    'gsk_key_one_1234567890',
    'gsk_key_two_1234567890',
    'gsk_key_three_1234567890',
  ]);
});

test('getModelsForGroqKey honors per-key model overrides and deduplicates fallback models', () => {
  const modelsKey1 = getModelsForGroqKey(0, {
    GROQ_MODEL: 'llama-3.3-70b-versatile',
    GROQ_MODELS_2: 'openai/gpt-oss-120b, openai/gpt-oss-20b',
  });
  const modelsKey2 = getModelsForGroqKey(1, {
    GROQ_MODEL: 'llama-3.3-70b-versatile',
    GROQ_MODELS_2: 'openai/gpt-oss-120b, openai/gpt-oss-20b',
  });

  assert.equal(modelsKey1[0], 'llama-3.3-70b-versatile');
  assert.equal(modelsKey2[0], 'openai/gpt-oss-120b');
  assert.equal(modelsKey2[1], 'openai/gpt-oss-20b');
  assert.equal(new Set(modelsKey2).size, modelsKey2.length);
});

test('parseResetDurationMs parses Groq human-readable duration headers accurately', () => {
  assert.equal(parseResetDurationMs('2m30s'), 150_000);
  assert.equal(parseResetDurationMs('12.5s'), 12_500);
  assert.equal(parseResetDurationMs('500ms'), 500);
  assert.equal(parseResetDurationMs('1h2m3s'), 3_723_000);
  assert.equal(parseResetDurationMs('45'), 45_000);
  assert.equal(parseResetDurationMs(null), 0);
});

test('GroqRouter distributes round-robin across keys, proactively switches on low remaining limits, and isolates 401/404/429 failures', () => {
  const router = new GroqRouter();
  const env = {
    GROQ_API_KEY: 'gsk_key_alpha_1234567890',
    GROQ_API_KEY_2: 'gsk_key_beta_1234567890',
    GROQ_API_KEY_3: 'gsk_key_gamma_1234567890',
    GROQ_MODELS: 'openai/gpt-oss-20b,openai/gpt-oss-120b',
  };

  // Round-robin rotates starting key on every call
  const t0 = 1_700_000_000_000;
  const run1 = router.getCandidateSlots(env, t0);
  const run2 = router.getCandidateSlots(env, t0);
  const run3 = router.getCandidateSlots(env, t0);
  assert.equal(run1[0].keyIndex, 0);
  assert.equal(run2[0].keyIndex, 1);
  assert.equal(run3[0].keyIndex, 2);

  // Proactive header exhaustion puts ONLY (key 0, openai/gpt-oss-20b) on cooldown for 30s
  const slot0 = run1[0];
  const lowTokenHeaders = new Headers({
    'x-ratelimit-remaining-tokens': '2000',
    'x-ratelimit-reset-tokens': '30s',
  });
  router.recordSuccess(slot0, lowTokenHeaders, t0);

  const afterLowTok = router.getCandidateSlots(env, t0 + 1000);
  assert.equal(afterLowTok.some((s) => s.slotId === '0:openai/gpt-oss-20b'), false);
  // Key 0's second model still remains available!
  assert.equal(afterLowTok.some((s) => s.slotId === '0:openai/gpt-oss-120b'), true);

  // After reset window passes, slot returns automatically
  const afterReset = router.getCandidateSlots(env, t0 + 31_000);
  assert.equal(afterReset.some((s) => s.slotId === '0:openai/gpt-oss-20b'), true);

  // 404 model_not_found blocks ONLY that model on key 1, keeping key 1's other models active
  router.recordFailure({ keyIndex: 1, apiKey: env.GROQ_API_KEY_2, model: 'openai/gpt-oss-20b', slotId: '1:openai/gpt-oss-20b' }, { status: 404, code: 'model_not_found' }, t0);
  const after404 = router.getCandidateSlots(env, t0 + 1000);
  assert.equal(after404.some((s) => s.slotId === '1:openai/gpt-oss-20b'), false);
  assert.equal(after404.some((s) => s.slotId === '1:openai/gpt-oss-120b'), true);

  // 401 invalid_api_key disables ALL models on key 2 immediately (including pre-fetched candidates via isSlotAvailable)
  router.recordFailure({ keyIndex: 2, apiKey: env.GROQ_API_KEY_3, model: 'openai/gpt-oss-20b', slotId: '2:openai/gpt-oss-20b' }, { status: 401, code: 'invalid_api_key' }, t0);
  assert.equal(router.isSlotAvailable({ keyIndex: 2, slotId: '2:openai/gpt-oss-120b' }, t0 + 10), false);
  const after401 = router.getCandidateSlots(env, t0 + 1000);
  assert.equal(after401.some((s) => s.keyIndex === 2), false);

  // 429 switches slot immediately using Retry-After
  router.recordFailure(
    { keyIndex: 0, apiKey: env.GROQ_API_KEY, model: 'openai/gpt-oss-120b', slotId: '0:openai/gpt-oss-120b' },
    { status: 429, headers: new Headers({ 'retry-after': '15' }) },
    t0
  );
  const during429 = router.getCandidateSlots(env, t0 + 5_000);
  assert.equal(during429.some((s) => s.slotId === '0:openai/gpt-oss-120b'), false);
});
