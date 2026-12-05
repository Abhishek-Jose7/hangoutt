import test from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import path from 'node:path';
import worker from '../workers/api';

function createD1MockFromLocalSchema() {
  const src = new Database(path.resolve(process.cwd(), 'local.db'), { readonly: true });
  const ddlRows = src
    .prepare(
      `SELECT sql FROM sqlite_master
       WHERE type IN ('table', 'index')
         AND sql IS NOT NULL
         AND name NOT LIKE 'sqlite_%'`
    )
    .all() as Array<{ sql: string }>;
  src.close();

  const mem = new Database(':memory:');
  for (const row of ddlRows) {
    mem.exec(row.sql);
  }

  function makePrepared(query: string, bound: unknown[] = []) {
    return {
      bind(...values: unknown[]) {
        return makePrepared(query, values);
      },
      async run() {
        const info = mem.prepare(query).run(...bound);
        return { meta: { changes: info.changes } };
      },
      async first<T = unknown>(): Promise<T | null> {
        const row = mem.prepare(query).get(...bound);
        return (row as T) ?? null;
      },
      async all<T = unknown>(): Promise<{ results: T[] }> {
        const rows = mem.prepare(query).all(...bound);
        return { results: rows as T[] };
      },
    };
  }

  const db = {
    prepare(query: string) {
      return makePrepared(query);
    },
    async batch(statements: Array<ReturnType<typeof makePrepared>>) {
      const results: Array<{ results?: unknown[] }> = [];
      const tx = mem.transaction(() => {
        for (const stmt of statements) {
          // Run queries synchronously inside SQLite transaction
          results.push((stmt as any).__execSync());
        }
      });
      tx();
      return results;
    },
  };

  function makeSyncablePrepared(query: string, bound: unknown[] = []) {
    return {
      bind(...values: unknown[]) {
        return makeSyncablePrepared(query, values);
      },
      __execSync() {
        const stmt = mem.prepare(query);
        if (stmt.reader) {
          return { results: stmt.all(...bound) };
        }
        const info = stmt.run(...bound);
        return { meta: { changes: info.changes }, results: [] };
      },
      async run() {
        const info = mem.prepare(query).run(...bound);
        return { meta: { changes: info.changes } };
      },
      async first<T = unknown>(): Promise<T | null> {
        const row = mem.prepare(query).get(...bound);
        return (row as T) ?? null;
      },
      async all<T = unknown>(): Promise<{ results: T[] }> {
        const rows = mem.prepare(query).all(...bound);
        return { results: rows as T[] };
      },
    };
  }

  db.prepare = (query: string) => makeSyncablePrepared(query);
  return { mem, db };
}

const ENV_SECRET = 'test-worker-secret';

async function callWorker(
  env: any,
  pathname: string,
  options: { method?: string; body?: unknown; secret?: string | null } = {}
) {
  const headers: Record<string, string> = {};
  if (options.secret !== null) {
    headers['Authorization'] = `Bearer ${options.secret ?? ENV_SECRET}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const req = new Request(`https://worker.test${pathname}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const res = await worker.fetch(req, env);
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

test('worker enforces auth, membership, presence readiness, authoritative closeVoting, feedback dedupe, rate check, and cron', async () => {
  const { mem, db } = createD1MockFromLocalSchema();
  const env = { DB: db, HANGOUT_API_SECRET: ENV_SECRET };

  try {
    // 1. Public health check & unauthorized check
    const health = await callWorker(env, '/health/db', { secret: null });
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);

    const unauth = await callWorker(env, '/groups', { secret: null });
    assert.equal(unauth.status, 401);

    // 2. Create group
    const createRes = await callWorker(env, '/groups', {
      method: 'POST',
      body: {
        user: { clerkId: 'clerk_admin', email: 'admin@test.com', name: 'Admin User', imageUrl: null },
        group: { name: 'Bandra Hangout', groupType: 'FRIENDS', vibes: ['CHILL'], outingDate: '2026-12-10', outingTime: '18:00' },
      },
    });
    assert.equal(createRes.status, 200);
    const groupId = createRes.json.data.id;
    const inviteCode = createRes.json.data.inviteCode;

    // 3. Join second member
    const joinRes = await callWorker(env, '/groups/join', {
      method: 'POST',
      body: {
        user: { clerkId: 'clerk_m2', email: 'm2@test.com', name: 'Member Two', imageUrl: null },
        inviteCode,
      },
    });
    assert.equal(joinRes.status, 200);
    const member2Id = joinRes.json.data.userId;

    // Non-member cannot fetch plans (IDOR blocked)
    const outsiderUser = { clerkId: 'clerk_outsider', email: 'out@test.com', name: 'Outsider', imageUrl: null };
    await callWorker(env, '/internal/users/sync', { method: 'POST', body: { user: outsiderUser } });
    const outsiderPlans = await callWorker(env, `/groups/${groupId}/plans?clerkId=clerk_outsider`);
    assert.equal(outsiderPlans.status, 403);

    // 4. Out-of-region location rejected (Mumbai/Navi Mumbai/Thane only)
    const outOfRegion = await callWorker(env, `/groups/${groupId}/location`, {
      method: 'POST',
      body: { clerkId: 'clerk_admin', lat: 18.5204, lng: 73.8567, locationName: 'Pune' },
    });
    assert.equal(outOfRegion.status, 422);

    // Submit admin + member2 budgets and locations
    await callWorker(env, `/groups/${groupId}/start-details`, { method: 'PATCH', body: { clerkId: 'clerk_admin' } });
    await callWorker(env, `/groups/${groupId}/budget`, { method: 'POST', body: { clerkId: 'clerk_admin', maxBudget: 1500 } });
    await callWorker(env, `/groups/${groupId}/location`, { method: 'POST', body: { clerkId: 'clerk_admin', lat: 19.0596, lng: 72.8295, locationName: 'Bandra' } });

    // Before member2 submits, isReady MUST be false
    const midDetails = await callWorker(env, `/groups/${groupId}?clerkId=clerk_admin`);
    assert.equal(midDetails.json.data.group.isReady, false);

    // Mark member2 absent -> now ready because all present members submitted!
    await callWorker(env, `/groups/${groupId}/presence`, {
      method: 'PATCH',
      body: { clerkId: 'clerk_admin', presenceMap: { [member2Id]: false } },
    });
    const presentDetails = await callWorker(env, `/groups/${groupId}?clerkId=clerk_admin`);
    assert.equal(presentDetails.json.data.group.isReady, true);
    assert.equal(presentDetails.json.data.budgetSummary.totalMembers, 1);

    // Bring member2 back present and submit their details
    await callWorker(env, `/groups/${groupId}/presence`, {
      method: 'PATCH',
      body: { clerkId: 'clerk_admin', presenceMap: { [member2Id]: true } },
    });
    await callWorker(env, `/groups/${groupId}/budget`, { method: 'POST', body: { clerkId: 'clerk_m2', maxBudget: 1800 } });
    await callWorker(env, `/groups/${groupId}/location`, { method: 'POST', body: { clerkId: 'clerk_m2', lat: 19.1176, lng: 72.9060, locationName: 'Powai' } });

    // 5. Save two plans and test authoritative closeVoting ignoring forged winnerPlanId
    const planAId = crypto.randomUUID();
    const planBId = crypto.randomUUID();
    mem.prepare(
      `INSERT INTO places (id, name, address, lat, lng, rating, review_count, source_name, source_place_id, last_verified, verified_at, is_hidden, business_status)
       VALUES ('p1', 'Subko Coffee', 'Bandra', 19.0596, 72.8295, 4.6, 500, 'MANUAL', 'p1', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 0, 'OPERATIONAL')`
    ).run();
    mem.prepare(`INSERT INTO place_costs (place_id, mandatory_cost, optional_cost_min, optional_cost_max) VALUES ('p1', 0, 300, 500)`).run();
    mem.prepare(`INSERT INTO place_categories (id, place_id, category) VALUES ('pc1', 'p1', 'QUIET_CAFE'), ('pc2', 'p1', 'CAFE')`).run();
    mem.prepare(
      `INSERT INTO place_scores (
        place_id, popularity, budget_friendliness, conversation, group_suitability,
        date_suitability, friends_suitability, family_suitability, weather_suitability,
        uniqueness, experience_score, overall
      ) VALUES ('p1', 0.5, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.8, 0.9)`
    ).run();

    const saveRes = await callWorker(env, `/groups/${groupId}/plans`, {
      method: 'POST',
      body: {
        plans: [
          { id: planAId, groupId, planIndex: 1, name: 'Bandra', tagline: 'Coffee & stroll', meetupZone: 'Bandra', totalEstimatedCostPerHead: 600, totalDurationMinutes: 120, score: 0.7, experienceScore: 0.7, travelScore: 0.7, budgetScore: 0.8, fairnessScore: 0.8, popularityScore: 0.8, groupTypeMatchScore: 0.8, vibeMatchScore: 0.8, compositeScore: 0.8, avgTrainTime: 20, avgCabTime: 25, avgTrainCost: 20, avgCabCost: 150, longestTravelTime: 30, shortestTravelTime: 10, travelFairnessScore: 0.9, archetypeKey: 'COFFEE_WALK', archetypeLabel: 'Coffee Walk' },
          { id: planBId, groupId, planIndex: 2, name: 'Powai', tagline: 'Lakefront day', meetupZone: 'Powai', totalEstimatedCostPerHead: 800, totalDurationMinutes: 150, score: 0.9, experienceScore: 0.9, travelScore: 0.9, budgetScore: 0.9, fairnessScore: 0.9, popularityScore: 0.9, groupTypeMatchScore: 0.9, vibeMatchScore: 0.9, compositeScore: 0.9, avgTrainTime: 25, avgCabTime: 30, avgTrainCost: 25, avgCabCost: 200, longestTravelTime: 35, shortestTravelTime: 15, travelFairnessScore: 0.9, archetypeKey: 'LAKEFRONT', archetypeLabel: 'Lakefront' },
        ],
        slots: [
          { id: 's1', planId: planAId, slotOrder: 1, venueId: 'p1', name: 'Subko Coffee', category: 'CAFE', arrivalTime: '18:00', durationMinutes: 90, estimatedCostPerHead: 300, note: 'Great coffee' },
          { id: 's2', planId: planBId, slotOrder: 1, venueId: 'p1', name: 'Subko Coffee', category: 'CAFE', arrivalTime: '18:00', durationMinutes: 90, estimatedCostPerHead: 300, note: 'Great coffee' },
        ],
        memberTravels: [],
      },
    });
    assert.equal(saveRes.status, 200);
    assert.equal(saveRes.json.data.length, 2);

    // Vote twice for planB -> planB MUST win even if client passes winnerPlanId = planAId
    await callWorker(env, `/groups/${groupId}/vote`, { method: 'POST', body: { clerkId: 'clerk_admin', planId: planBId } });
    await callWorker(env, `/groups/${groupId}/vote`, { method: 'POST', body: { clerkId: 'clerk_m2', planId: planBId } });

    const closeRes = await callWorker(env, `/groups/${groupId}/close-voting`, {
      method: 'PATCH',
      body: { clerkId: 'clerk_admin', winnerPlanId: planAId },
    });
    assert.equal(closeRes.status, 200);
    assert.equal(closeRes.json.data.winnerPlanId, planBId);
    const historyId = closeRes.json.data.historyId;

    // 6. Outing feedback rejects outsider and prevents duplicate popularity boost
    const fbOutsider = await callWorker(env, '/internal/feedback/outing', {
      method: 'POST',
      body: { clerkId: 'clerk_outsider', historyId, overallRating: 5, travelRating: 5, venueRatings: [{ placeId: 'p1', rating: 5, wouldVisitAgain: true }] },
    });
    assert.equal(fbOutsider.status, 403);

    await callWorker(env, '/internal/feedback/outing', {
      method: 'POST',
      body: { clerkId: 'clerk_admin', historyId, overallRating: 5, travelRating: 5, venueRatings: [{ placeId: 'p1', rating: 5, wouldVisitAgain: true }] },
    });
    const pop1 = (mem.prepare(`SELECT popularity FROM place_scores WHERE place_id = 'p1'`).get() as any).popularity;
    await callWorker(env, '/internal/feedback/outing', {
      method: 'POST',
      body: { clerkId: 'clerk_admin', historyId, overallRating: 5, travelRating: 5, venueRatings: [{ placeId: 'p1', rating: 5, wouldVisitAgain: true }] },
    });
    const pop2 = (mem.prepare(`SELECT popularity FROM place_scores WHERE place_id = 'p1'`).get() as any).popularity;
    assert.equal(pop1, pop2, 'repeat feedback must not inflate popularity');

    // 7. by-zone excludes role-only category QUIET_CAFE when CAFE exists and avoids duplicate rows
    const zoneRes = await callWorker(env, '/internal/places/by-zone', {
      method: 'POST',
      body: { lat: 19.0596, lng: 72.8295, radiusKm: 5 },
    });
    assert.equal(zoneRes.status, 200);
    assert.equal(zoneRes.json.data.length, 1);
    assert.equal(zoneRes.json.data[0].category, 'CAFE');

    // 8. Batched rate check & fail-closed inflight acquire
    const rl1 = await callWorker(env, '/internal/cost-control/rate-check', {
      method: 'POST',
      body: { operation: 'PLAN_GENERATE', subjects: [{ kind: 'USER', id: 'u1', windows: [{ sizeSec: 60, max: 1 }] }] },
    });
    assert.equal(rl1.json.data.allowed, true);
    const rl2 = await callWorker(env, '/internal/cost-control/rate-check', {
      method: 'POST',
      body: { operation: 'PLAN_GENERATE', subjects: [{ kind: 'USER', id: 'u1', windows: [{ sizeSec: 60, max: 1 }] }] },
    });
    assert.equal(rl2.json.data.allowed, false);

    const lock1 = await callWorker(env, '/internal/cost-control/inflight-acquire', {
      method: 'POST',
      body: { key: 'k1', operation: 'PLAN_GENERATE', ttlSec: 60 },
    });
    assert.equal(lock1.json.data.acquired, true);
    const lock2 = await callWorker(env, '/internal/cost-control/inflight-acquire', {
      method: 'POST',
      body: { key: 'k1', operation: 'PLAN_GENERATE', ttlSec: 60 },
    });
    assert.equal(lock2.json.data.acquired, false);

    // 9. Scheduled cron cleans expired entries
    mem.prepare(`INSERT INTO inflight_requests (key, operation, expires_at_unix) VALUES ('expired', 'PLAN_GENERATE', 1)`).run();
    await worker.scheduled({ cron: '0 */6 * * *' }, env, {});
    const expiredLeft = mem.prepare(`SELECT * FROM inflight_requests WHERE key = 'expired'`).get();
    assert.equal(expiredLeft, undefined);

    // 10. Anti-scraping auth + bounds + SQL injection safety
    const unauthZones = await callWorker(env, '/internal/places/by-zone', {
      method: 'POST',
      body: { lat: 19.0596, lng: 72.8295, radiusKm: 5 },
      secret: null,
    });
    assert.equal(unauthZones.status, 401);

    const unauthAdmin = await callWorker(env, '/api/admin/places', {
      method: 'GET',
      secret: 'wrong-secret',
    });
    assert.equal(unauthAdmin.status, 401);

    const badCoords = await callWorker(env, '/internal/places/by-zone', {
      method: 'POST',
      body: { lat: Number.NaN, lng: 72.8295, radiusKm: 9999 },
    });
    assert.equal(badCoords.status, 400);

    const sqliGroup = await callWorker(env, '/groups', {
      method: 'POST',
      body: {
        user: { clerkId: 'clerk_admin', email: 'admin@test.com', name: 'Admin', imageUrl: null },
        group: { name: "Test'; DROP TABLE places; --", groupType: 'FRIENDS' },
      },
    });
    assert.equal(sqliGroup.status, 200);
    const placesStillIntact = mem.prepare(`SELECT COUNT(*) AS cnt FROM places`).get() as { cnt: number };
    assert.equal(placesStillIntact.cnt, 1, 'SQL injection payload must remain literal string without touching places');

    const sqliAdminSearch = await callWorker(env, "/api/admin/places?q=' OR 1=1 --", { method: 'GET' });
    assert.equal(sqliAdminSearch.status, 200);
    assert.equal(sqliAdminSearch.json.data.length, 0);
  } finally {
    mem.close();
  }
});
