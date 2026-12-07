import { getCategoryImageUrl } from '../src/lib/utils/categoryImages';

type Env = {
  DB: D1Database;
  HANGOUT_API_SECRET: string;
  CORS_ORIGIN?: string;
  OLA_MAPS_API_KEY?: string;
  GOOGLE_MAPS_API_KEY?: string;
};

type D1Database = {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<Array<{ results?: any[] }>>;
};

type WorkerExecutionContext = {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?: () => void;
};

type D1PreparedStatement = {
  bind(...values: unknown[]): D1PreparedStatement;
  run(): Promise<unknown>;
  first<T = unknown>(): Promise<T | null>;
  all<T = unknown>(): Promise<{ results?: T[] }>;
};

type ApiUser = {
  clerkId: string;
  email: string;
  name: string;
  imageUrl: string | null;
};

const JSON_HEADERS = {
  'Content-Type': 'application/json',
};

// Warm Worker isolates can serve short-lived caches for admin & zone reads.
// Mutations invalidate these caches immediately.
const adminPlacesMemoryCache = new Map<string, { expiresAt: number; body: string }>();
const ADMIN_PLACES_MEMORY_CACHE_MS = 30_000;
const zonePlacesMemoryCache = new Map<string, { expiresAt: number; body: string }>();
const ZONE_PLACES_MEMORY_CACHE_MS = 20_000;

function clearAdminPlacesMemoryCache() {
  adminPlacesMemoryCache.clear();
  zonePlacesMemoryCache.clear();
}

function mumbaiDateString(date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((part) => part.type === 'year')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const day = parts.find((part) => part.type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

function json(data: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: {
      ...JSON_HEADERS,
      ...init.headers,
    },
  });
}

function corsHeaders(env: Env) {
  return {
    'Access-Control-Allow-Origin': env.CORS_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
  };
}

async function timingSafeEqual(a: string, b: string) {
  const encoder = new TextEncoder();
  const left = encoder.encode(a);
  const right = encoder.encode(b);

  if (left.byteLength !== right.byteLength) {
    return false;
  }

  let diff = 0;
  for (let index = 0; index < left.byteLength; index += 1) {
    diff |= left[index] ^ right[index];
  }

  return diff === 0;
}

async function assertAuthorized(request: Request, env: Env) {
  const header = request.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';

  if (!env.HANGOUT_API_SECRET || !(await timingSafeEqual(token, env.HANGOUT_API_SECRET))) {
    return json(
      { success: false, error: { code: 'UNAUTHORIZED', message: 'Invalid API credentials.' } },
      { status: 401, headers: corsHeaders(env) }
    );
  }

  return null;
}

async function readJson<T>(request: Request): Promise<T> {
  return request.json() as Promise<T>;
}

function uuid() {
  return crypto.randomUUID();
}

function inviteCode() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => chars[byte % chars.length]).join('');
}

async function upsertUser(db: D1Database, user: ApiUser) {
  const existing = await db
    .prepare(
      `SELECT id, clerk_id AS clerkId, email, name, image_url AS imageUrl
       FROM users
       WHERE clerk_id = ?`
    )
    .bind(user.clerkId)
    .first<{ id: string; clerkId: string; email: string; name: string; imageUrl: string | null }>();

  if (existing) {
    await db
      .prepare(
        `UPDATE users
         SET email = ?, name = ?, image_url = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?`
      )
      .bind(user.email, user.name, user.imageUrl, existing.id)
      .run();
    return { ...existing, email: user.email, name: user.name, imageUrl: user.imageUrl };
  }

  const id = uuid();
  await db
    .prepare(
      `INSERT INTO users (id, clerk_id, email, name, image_url)
       VALUES (?, ?, ?, ?, ?)`
    )
    .bind(id, user.clerkId, user.email, user.name, user.imageUrl)
    .run();

  return { id, clerkId: user.clerkId, email: user.email, name: user.name, imageUrl: user.imageUrl };
}

async function findUserByClerkId(db: D1Database, clerkId: string) {
  return db
    .prepare(
      `SELECT id, clerk_id AS clerkId, email, name, image_url AS imageUrl
       FROM users
       WHERE clerk_id = ?`
    )
    .bind(clerkId)
    .first<{ id: string; clerkId: string; email: string; name: string; imageUrl: string | null }>();
}

function normalizeInviteCode(code: string) {
  return code.trim().toUpperCase().replace(/[IL1]/g, 'L').replace(/[O0]/g, '0');
}

type WorkerUser = { id: string; clerkId: string; email: string; name: string; imageUrl: string | null };

async function requireGroupMemberWorker(
  db: D1Database,
  env: Env,
  groupId: string,
  clerkId: string,
  requireAdmin = false
): Promise<{ user: WorkerUser; role: string } | Response> {
  if (!clerkId) {
    return json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Missing clerkId.' } },
      { status: 422, headers: corsHeaders(env) }
    );
  }
  const user = await findUserByClerkId(db, clerkId);
  if (!user) {
    return json(
      { success: false, error: { code: 'NOT_FOUND', message: 'User has not been synced to D1 yet.' } },
      { status: 404, headers: corsHeaders(env) }
    );
  }
  const member = await db
    .prepare(`SELECT role FROM group_members WHERE group_id = ? AND user_id = ?`)
    .bind(groupId, user.id)
    .first<{ role: string }>();
  if (!member) {
    return json(
      { success: false, error: { code: 'FORBIDDEN', message: 'You are not a member of this group.' } },
      { status: 403, headers: corsHeaders(env) }
    );
  }
  if (requireAdmin && member.role !== 'ADMIN') {
    return json(
      { success: false, error: { code: 'FORBIDDEN', message: 'Only a group admin can perform this action.' } },
      { status: 403, headers: corsHeaders(env) }
    );
  }
  return { user, role: member.role };
}

function isWithinMumbaiRegion(lat: number, lng: number) {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= 18.80 && lat <= 19.50 && lng >= 72.60 && lng <= 73.30;
}

async function createGroup(request: Request, env: Env) {
  const body = await readJson<{
    user: ApiUser;
    group: {
      name: string;
      groupType: string;
      description?: string | null;
      vibes?: string[];
      outingDate?: string | null;
      outingTime?: string | null;
      isFastTrack?: boolean;
    };
  }>(request);
  const user = await upsertUser(env.DB, body.user);
  const groupId = uuid();
  const code = inviteCode();
  const inviteId = uuid();
  const memberId = uuid();
  const expiresAt = Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60;
  const description = body.group.description || null;
  const vibes = body.group.vibes ? JSON.stringify(body.group.vibes) : null;
  const outingDate = body.group.outingDate || null;
  const outingTime = body.group.outingTime || null;
  const isFastTrack = body.group.isFastTrack ? 1 : 0;
  const now = new Date().toISOString();
  let timerExpiresAt: string | null = null;
  if (isFastTrack === 1) {
    timerExpiresAt = new Date(Date.now() + 30 * 1000).toISOString();
  }

  await env.DB.batch([
    env.DB
      .prepare(
        `INSERT INTO groups
         (id, name, description, group_type, vibes, creator_id, invite_code, status, voting_status, max_members, outing_date, outing_time, is_fast_track, timer_expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'COLLECTING_MEMBERS', 'CLOSED', 20, ?, ?, ?, ?)`
      )
      .bind(groupId, body.group.name, description, body.group.groupType, vibes, user.id, code, outingDate, outingTime, isFastTrack, timerExpiresAt),
    env.DB
      .prepare(
        `INSERT INTO group_members (id, group_id, user_id, role)
         VALUES (?, ?, ?, 'ADMIN')`
      )
      .bind(memberId, groupId, user.id),
    env.DB
      .prepare(
        `INSERT INTO invites (id, group_id, invite_code, expires_at, revoked)
         VALUES (?, ?, ?, ?, 0)`
      )
      .bind(inviteId, groupId, code, expiresAt),
  ]);

  const group = {
    id: groupId,
    name: body.group.name,
    description,
    groupType: body.group.groupType,
    vibes,
    creatorId: user.id,
    inviteCode: code,
    status: 'COLLECTING_MEMBERS',
    votingStatus: 'CLOSED',
    maxMembers: 20,
    winningPlanId: null,
    outingDate,
    outingTime,
    isFastTrack,
    timerExpiresAt,
    createdAt: now,
    updatedAt: now,
    memberCount: 1,
  };

  return json({ success: true, data: group }, { headers: corsHeaders(env) });
}

async function listGroups(request: Request, env: Env) {
  const url = new URL(request.url);
  const clerkId = url.searchParams.get('clerkId');
  if (!clerkId) {
    return json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Missing clerkId.' } },
      { status: 422, headers: corsHeaders(env) }
    );
  }
  const limit = Math.max(1, Math.min(200, parseInt(url.searchParams.get('limit') || '100', 10) || 100));
  const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10) || 0);

  const results = await env.DB
    .prepare(
      `SELECT
        g.id,
        g.name,
        g.description,
        g.group_type AS groupType,
        g.vibes,
        g.creator_id AS creatorId,
        g.invite_code AS inviteCode,
        g.status,
        g.voting_status AS votingStatus,
        g.max_members AS maxMembers,
        g.winning_plan_id AS winningPlanId,
        g.outing_date AS outingDate,
        g.outing_time AS outingTime,
        g.is_fast_track AS isFastTrack,
        g.timer_expires_at AS timerExpiresAt,
        g.voting_deadline AS votingDeadline,
        g.generation_options AS generationOptions,
        g.created_at AS createdAt,
        g.updated_at AS updatedAt,
        COUNT(gm_count.user_id) AS memberCount
       FROM groups g
       INNER JOIN group_members gm_self ON gm_self.group_id = g.id
       LEFT JOIN group_members gm_count ON gm_count.group_id = g.id
       INNER JOIN users u_self ON u_self.id = gm_self.user_id
       WHERE u_self.clerk_id = ? AND g.status != 'DELETED'
       GROUP BY g.id
       ORDER BY g.updated_at DESC
       LIMIT ? OFFSET ?`
    )
    .bind(clerkId, limit, offset)
    .all();

  return json({ success: true, data: results.results || [] }, { headers: corsHeaders(env) });
}

async function getGroupById(db: D1Database, groupId: string) {
  return db
    .prepare(
      `SELECT
        g.id,
        g.name,
        g.description,
        g.group_type AS groupType,
        g.vibes,
        g.creator_id AS creatorId,
        g.invite_code AS inviteCode,
        g.status,
        g.voting_status AS votingStatus,
        g.max_members AS maxMembers,
        g.winning_plan_id AS winningPlanId,
        g.outing_date AS outingDate,
        g.outing_time AS outingTime,
        g.is_fast_track AS isFastTrack,
        g.timer_expires_at AS timerExpiresAt,
        g.voting_deadline AS votingDeadline,
        g.generation_options AS generationOptions,
        g.created_at AS createdAt,
        g.updated_at AS updatedAt,
        COUNT(gm.user_id) AS memberCount
       FROM groups g
       LEFT JOIN group_members gm ON gm.group_id = g.id
       WHERE g.id = ?
       GROUP BY g.id`
    )
    .bind(groupId)
    .first();
}

async function getGroupDetails(request: Request, env: Env, groupId: string) {
  const url = new URL(request.url);
  const clerkId = url.searchParams.get('clerkId');
  if (!clerkId) {
    return json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Missing clerkId.' } },
      { status: 422, headers: corsHeaders(env) }
    );
  }

  const user = await findUserByClerkId(env.DB, clerkId);
  if (!user) {
    return json(
      { success: false, error: { code: 'NOT_FOUND', message: 'User has not been synced to D1 yet.' } },
      { status: 404, headers: corsHeaders(env) }
    );
  }

  const caller = await env.DB
    .prepare(`SELECT role FROM group_members WHERE group_id = ? AND user_id = ?`)
    .bind(groupId, user.id)
    .first<{ role: string }>();

  if (!caller) {
    return json(
      { success: false, error: { code: 'FORBIDDEN', message: 'You are not authorized to view this group.' } },
      { status: 403, headers: corsHeaders(env) }
    );
  }

  const group = await getGroupById(env.DB, groupId);
  if (!group || (group as { status?: string }).status === 'DELETED') {
    return json(
      { success: false, error: { code: 'NOT_FOUND', message: 'Group not found.' } },
      { status: 404, headers: corsHeaders(env) }
    );
  }

  const [membersRes, budgetsRes, locationsRes] = await Promise.all([
    env.DB
      .prepare(
        `SELECT
          u.id AS userId,
          u.clerk_id AS clerkId,
          u.name,
          u.email,
          u.image_url AS imageUrl,
          u.favorite_activities AS favoriteActivities,
          gm.role,
          gm.vibes,
          gm.is_present AS isPresent,
          gm.created_at AS joinedAt
         FROM group_members gm
         INNER JOIN users u ON u.id = gm.user_id
         WHERE gm.group_id = ?`
      )
      .bind(groupId)
      .all(),
    env.DB.prepare(`SELECT user_id, max_budget, travel_included FROM budgets WHERE group_id = ?`).bind(groupId).all(),
    env.DB.prepare(`SELECT id, user_id, lat, lng, location_name FROM locations WHERE group_id = ?`).bind(groupId).all(),
  ]);

  const members = (membersRes.results || []) as Array<{
    userId: string;
    name: string;
    role: string;
    isPresent: number;
    favoriteActivities?: string | null;
  }>;
  const presentMembers = members.filter((m) => (m.isPresent ?? 1) === 1);
  const presentUserIdSet = new Set(presentMembers.map((m) => m.userId));

  const preferredCategoriesSet = new Set<string>();
  for (const m of presentMembers) {
    if (!m.favoriteActivities) continue;
    try {
      const parsed = JSON.parse(m.favoriteActivities);
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === 'string' && item.trim()) preferredCategoriesSet.add(item.trim());
        }
      }
    } catch {
      // Ignore malformed stored activity lists
    }
  }
  const preferredCategories = Array.from(preferredCategoriesSet);

  const budgets = ((budgetsRes.results || []) as Array<{ user_id: string; max_budget: number; travel_included: number | null }>)
    .filter((b) => presentUserIdSet.has(b.user_id));
  const locations = ((locationsRes.results || []) as Array<{
    id: string;
    user_id: string;
    lat: number;
    lng: number;
    location_name: string | null;
  }>).filter((l) => presentUserIdSet.has(l.user_id));

  const cleanMembers = members.map(({ favoriteActivities: _fav, ...m }) => {
    const budgetRec = budgets.find((b) => b.user_id === m.userId);
    return {
      ...m,
      isPresent: (m.isPresent ?? 1) === 1 ? 1 : 0,
      budget: budgetRec ? budgetRec.max_budget : null,
      travelIncluded: budgetRec ? (budgetRec.travel_included ?? 1) : 1,
    };
  });

  const isAdmin = caller.role === 'ADMIN';
  const cleanLocations = locations.map((location) => {
    const member = members.find((item) => item.userId === location.user_id);
    return {
      name: member ? member.name : 'Participant',
      locationName: location.location_name || `${Number(location.lat).toFixed(2)}, ${Number(location.lng).toFixed(2)}`,
      lat: isAdmin || location.user_id === user.id ? location.lat : 0,
      lng: isAdmin || location.user_id === user.id ? location.lng : 0,
      userId: location.user_id,
    };
  });
  const currentUserLocation = locations.find((location) => location.user_id === user.id);
  const currentUserBudgetRecord = budgets.find((budget) => budget.user_id === user.id);
  const currentUserBudget = currentUserBudgetRecord?.max_budget || null;
  const currentUserTravelIncluded = currentUserBudgetRecord ? currentUserBudgetRecord.travel_included === 1 : true;

  const presentBudgets = budgets.map((b) => b.max_budget);
  const budgetSummary = {
    min: presentBudgets.length > 0 ? Math.min(...presentBudgets) : 0,
    avg: presentBudgets.length > 0 ? Math.round(presentBudgets.reduce((sum, b) => sum + b, 0) / presentBudgets.length) : 0,
    max: presentBudgets.length > 0 ? Math.max(...presentBudgets) : 0,
    total: presentBudgets.length > 0 ? presentBudgets.reduce((sum, b) => sum + b, 0) : 0,
    submittedCount: budgets.length,
    totalMembers: presentMembers.length,
  };

  const isReady = isGroupReady((group as { status: string }).status, members, budgets, locations);
  if (isReady && (group as { status: string }).status === 'COLLECTING_DETAILS') {
    await env.DB
      .prepare(`UPDATE groups SET status = 'READY_TO_GENERATE', updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
      .bind(groupId)
      .run();
    (group as any).status = 'READY_TO_GENERATE';
  }

  return json(
    {
      success: true,
      data: {
        group: { ...group, isReady },
        members: cleanMembers,
        preferredCategories,
        budgetSummary,
        submittedBudgetUserIds: budgets.map((budget) => budget.user_id),
        locations: cleanLocations,
        currentUser: {
          id: user.id,
          role: caller.role,
          budget: currentUserBudget,
          travelIncluded: currentUserTravelIncluded,
          location: currentUserLocation
            ? {
              id: currentUserLocation.id,
              groupId,
              userId: user.id,
              lat: currentUserLocation.lat,
              lng: currentUserLocation.lng,
              locationName: currentUserLocation.location_name,
            }
            : null,
        },
      },
    },
    { headers: corsHeaders(env) }
  );
}

function isGroupReady(
  status: string,
  members: Array<{ userId: string; isPresent?: number }>,
  budgets: Array<{ user_id?: string; userId?: string }>,
  locations: Array<{ user_id?: string; userId?: string }>
) {
  if (status !== 'COLLECTING_DETAILS' && status !== 'READY_TO_GENERATE') {
    return ['READY_TO_GENERATE', 'GENERATING', 'VOTING', 'COMPLETED', 'ARCHIVED'].includes(status);
  }

  const presentMembers = members.filter((m) => (m.isPresent ?? 1) === 1);
  if (presentMembers.length === 0) return false;

  const budgetUsers = new Set(budgets.map((b) => b.user_id ?? b.userId).filter(Boolean));
  const locationUsers = new Set(locations.map((l) => l.user_id ?? l.userId).filter(Boolean));
  return presentMembers.every((m) => budgetUsers.has(m.userId) && locationUsers.has(m.userId));
}

async function joinGroup(request: Request, env: Env) {
  const body = await readJson<{ user: ApiUser; inviteCode: string }>(request);
  if (!body.inviteCode || !body.user?.clerkId) {
    return json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Missing inviteCode or user.' } },
      { status: 422, headers: corsHeaders(env) }
    );
  }

  const user = await upsertUser(env.DB, body.user);
  const directCode = body.inviteCode.trim().toUpperCase();
  let invite = await env.DB
    .prepare(
      `SELECT i.id, i.group_id AS groupId, i.invite_code AS inviteCode, i.expires_at AS expiresAt, i.revoked
       FROM invites i
       WHERE i.invite_code = ? AND i.revoked = 0`
    )
    .bind(directCode)
    .first<{ id: string; groupId: string; inviteCode: string; expiresAt: number; revoked: number }>();

  if (!invite) {
    const normalized = normalizeInviteCode(body.inviteCode);
    const invites = await env.DB
      .prepare(
        `SELECT i.id, i.group_id AS groupId, i.invite_code AS inviteCode, i.expires_at AS expiresAt, i.revoked
         FROM invites i
         WHERE i.revoked = 0`
      )
      .all<{ id: string; groupId: string; inviteCode: string; expiresAt: number; revoked: number }>();
    invite = (invites.results || []).find((item) => normalizeInviteCode(item.inviteCode) === normalized) ?? null;
  }

  if (!invite) {
    return json(
      { success: false, error: { code: 'NOT_FOUND', message: 'Active invite code not found.' } },
      { status: 404, headers: corsHeaders(env) }
    );
  }

  if (Math.floor(Date.now() / 1000) > invite.expiresAt) {
    return json(
      { success: false, error: { code: 'INVITE_EXPIRED', message: 'Invite link has expired.' } },
      { status: 410, headers: corsHeaders(env) }
    );
  }

  const existing = await env.DB
    .prepare(`SELECT id, group_id AS groupId, user_id AS userId, role FROM group_members WHERE group_id = ? AND user_id = ?`)
    .bind(invite.groupId, user.id)
    .first<{ id: string; groupId: string; userId: string; role: string }>();

  if (existing) {
    return json({ success: true, data: existing }, { headers: corsHeaders(env) });
  }

  const group = await getGroupById(env.DB, invite.groupId) as {
    status: string;
    maxMembers: number;
    memberCount: number;
  } | null;
  if (!group || group.status === 'DELETED' || group.status === 'ARCHIVED') {
    return json(
      { success: false, error: { code: 'GROUP_UNAVAILABLE', message: 'This group is no longer accepting members.' } },
      { status: 404, headers: corsHeaders(env) }
    );
  }
  if (!['COLLECTING_MEMBERS', 'COLLECTING_DETAILS', 'READY_TO_GENERATE'].includes(group.status)) {
    return json(
      { success: false, error: { code: 'GROUP_LOCKED', message: 'This group has already started voting or completed.' } },
      { status: 409, headers: corsHeaders(env) }
    );
  }
  if (Number(group.memberCount ?? 0) >= Number(group.maxMembers ?? 20)) {
    return json(
      { success: false, error: { code: 'GROUP_FULL', message: 'This group has reached its maximum member limit.' } },
      { status: 409, headers: corsHeaders(env) }
    );
  }

  const member = {
    id: uuid(),
    groupId: invite.groupId,
    userId: user.id,
    role: 'MEMBER',
  };

  const statements = [
    env.DB
      .prepare(`INSERT INTO group_members (id, group_id, user_id, role) VALUES (?, ?, ?, 'MEMBER')`)
      .bind(member.id, member.groupId, member.userId),
  ];
  if (group.status === 'READY_TO_GENERATE') {
    statements.push(
      env.DB
        .prepare(`UPDATE groups SET status = 'COLLECTING_DETAILS', updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
        .bind(invite.groupId)
    );
  }
  await env.DB.batch(statements);

  return json({ success: true, data: member }, { headers: corsHeaders(env) });
}

async function submitBudget(request: Request, env: Env, groupId: string) {
  const body = await readJson<{ clerkId: string; maxBudget: number; travelIncluded?: boolean }>(request);
  const auth = await requireGroupMemberWorker(env.DB, env, groupId, body.clerkId);
  if (auth instanceof Response) return auth;
  if (!Number.isFinite(body.maxBudget) || body.maxBudget <= 0 || body.maxBudget > 500000) {
    return json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Budget must be a positive number.' } },
      { status: 422, headers: corsHeaders(env) }
    );
  }
  const { user } = auth;

  const id = uuid();
  const travelIncludedVal = body.travelIncluded === false ? 0 : 1;
  await env.DB
    .prepare(
      `INSERT INTO budgets (id, group_id, user_id, max_budget, travel_included)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(group_id, user_id)
       DO UPDATE SET max_budget = excluded.max_budget, travel_included = excluded.travel_included, updated_at = CURRENT_TIMESTAMP`
    )
    .bind(id, groupId, user.id, body.maxBudget, travelIncludedVal)
    .run();

  await updateReadiness(env.DB, groupId);
  const budget = await env.DB
    .prepare(
      `SELECT id, group_id AS groupId, user_id AS userId, max_budget AS maxBudget, travel_included AS travelIncluded, created_at AS createdAt, updated_at AS updatedAt
       FROM budgets
       WHERE group_id = ? AND user_id = ?`
    )
    .bind(groupId, user.id)
    .first();

  return json({ success: true, data: budget }, { headers: corsHeaders(env) });
}

async function submitLocation(request: Request, env: Env, groupId: string) {
  const body = await readJson<{ clerkId: string; lat: number; lng: number; locationName?: string | null }>(request);
  const auth = await requireGroupMemberWorker(env.DB, env, groupId, body.clerkId);
  if (auth instanceof Response) return auth;
  if (!isWithinMumbaiRegion(body.lat, body.lng)) {
    return json(
      {
        success: false,
        error: {
          code: 'OUT_OF_REGION',
          message: 'Hangoutt currently supports Mumbai, Navi Mumbai, and Thane locations only.',
        },
      },
      { status: 422, headers: corsHeaders(env) }
    );
  }
  const { user } = auth;

  const id = uuid();
  await env.DB
    .prepare(
      `INSERT INTO locations (id, group_id, user_id, lat, lng, location_name)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(group_id, user_id)
       DO UPDATE SET lat = excluded.lat, lng = excluded.lng, location_name = excluded.location_name, updated_at = CURRENT_TIMESTAMP`
    )
    .bind(id, groupId, user.id, body.lat, body.lng, body.locationName || null)
    .run();

  await updateReadiness(env.DB, groupId);
  const location = await env.DB
    .prepare(
      `SELECT id, group_id AS groupId, user_id AS userId, lat, lng, location_name AS locationName, created_at AS createdAt, updated_at AS updatedAt
       FROM locations
       WHERE group_id = ? AND user_id = ?`
    )
    .bind(groupId, user.id)
    .first();

  return json({ success: true, data: location }, { headers: corsHeaders(env) });
}

async function submitVibes(request: Request, env: Env, groupId: string) {
  const body = await readJson<{ clerkId: string; vibes: string[] }>(request);
  const auth = await requireGroupMemberWorker(env.DB, env, groupId, body.clerkId);
  if (auth instanceof Response) return auth;
  const { user } = auth;

  await env.DB
    .prepare(`UPDATE group_members SET vibes = ? WHERE group_id = ? AND user_id = ?`)
    .bind(JSON.stringify(Array.isArray(body.vibes) ? body.vibes : []), groupId, user.id)
    .run();

  const member = await env.DB
    .prepare(
      `SELECT id, group_id AS groupId, user_id AS userId, role, vibes, created_at AS createdAt
       FROM group_members
       WHERE group_id = ? AND user_id = ?`
    )
    .bind(groupId, user.id)
    .first();

  return json({ success: true, data: member }, { headers: corsHeaders(env) });
}

async function startDetailsCollection(request: Request, env: Env, groupId: string) {
  const body = await readJson<{ clerkId: string }>(request);
  const user = await findUserByClerkId(env.DB, body.clerkId);
  if (!user) {
    return json(
      { success: false, error: { code: 'NOT_FOUND', message: 'User has not been synced to D1 yet.' } },
      { status: 404, headers: corsHeaders(env) }
    );
  }

  const member = await env.DB
    .prepare(`SELECT role FROM group_members WHERE group_id = ? AND user_id = ?`)
    .bind(groupId, user.id)
    .first<{ role: string }>();

  if (!member || member.role !== 'ADMIN') {
    return json(
      { success: false, error: { code: 'FORBIDDEN', message: 'Only the group admin can lock the member list.' } },
      { status: 403, headers: corsHeaders(env) }
    );
  }

  const groupData = await env.DB
    .prepare(`SELECT is_fast_track AS isFastTrack FROM groups WHERE id = ?`)
    .bind(groupId)
    .first<{ isFastTrack: number }>();

  const timerExpiresAt = groupData?.isFastTrack === 1 ? new Date(Date.now() + 30 * 1000).toISOString() : null;

  await env.DB
    .prepare(`UPDATE groups SET status = 'COLLECTING_DETAILS', timer_expires_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
    .bind(timerExpiresAt, groupId)
    .run();

  const group = await getGroupById(env.DB, groupId);
  return json({ success: true, data: group }, { headers: corsHeaders(env) });
}

async function updateReadiness(db: D1Database, groupId: string) {
  const group = await db.prepare(`SELECT status FROM groups WHERE id = ?`).bind(groupId).first<{ status: string }>();
  if (!group || (group.status !== 'COLLECTING_DETAILS' && group.status !== 'READY_TO_GENERATE')) return;

  const [membersRes, budgetsRes, locationsRes] = await Promise.all([
    db.prepare(`SELECT user_id AS userId, is_present AS isPresent FROM group_members WHERE group_id = ?`).bind(groupId).all<{ userId: string; isPresent: number }>(),
    db.prepare(`SELECT user_id AS userId FROM budgets WHERE group_id = ?`).bind(groupId).all<{ userId: string }>(),
    db.prepare(`SELECT user_id AS userId FROM locations WHERE group_id = ?`).bind(groupId).all<{ userId: string }>(),
  ]);

  const ready = isGroupReady(
    group.status,
    membersRes.results || [],
    budgetsRes.results || [],
    locationsRes.results || []
  );

  if (ready && group.status === 'COLLECTING_DETAILS') {
    await db
      .prepare(`UPDATE groups SET status = 'READY_TO_GENERATE', updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
      .bind(groupId)
      .run();
  } else if (!ready && group.status === 'READY_TO_GENERATE') {
    await db
      .prepare(`UPDATE groups SET status = 'COLLECTING_DETAILS', updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
      .bind(groupId)
      .run();
  }
}

async function updateMemberPresence(request: Request, env: Env, groupId: string) {
  const body = await readJson<{ clerkId: string; presenceMap: Record<string, boolean> }>(request);
  const user = await findUserByClerkId(env.DB, body.clerkId);
  if (!user) {
    return json(
      { success: false, error: { code: 'NOT_FOUND', message: 'User has not been synced to D1 yet.' } },
      { status: 404, headers: corsHeaders(env) }
    );
  }

  const caller = await env.DB
    .prepare(`SELECT role FROM group_members WHERE group_id = ? AND user_id = ?`)
    .bind(groupId, user.id)
    .first<{ role: string }>();

  if (!caller || caller.role !== 'ADMIN') {
    return json(
      { success: false, error: { code: 'FORBIDDEN', message: 'Only the group admin can update member presence.' } },
      { status: 403, headers: corsHeaders(env) }
    );
  }

  const statements = [];
  for (const [userId, isPresent] of Object.entries(body.presenceMap)) {
    statements.push(
      env.DB.prepare(`UPDATE group_members SET is_present = ? WHERE group_id = ? AND user_id = ?`)
        .bind(isPresent ? 1 : 0, groupId, userId)
    );
  }
  await env.DB.batch(statements);

  await updateReadiness(env.DB, groupId);

  return json({ success: true }, { headers: corsHeaders(env) });
}

async function getUser(request: Request, env: Env) {
  const url = new URL(request.url);
  const clerkId = url.searchParams.get('clerkId');
  if (!clerkId) {
    return json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Missing clerkId.' } }, { status: 422, headers: corsHeaders(env) });
  }
  const user = await env.DB.prepare(
    `SELECT id, clerk_id AS clerkId, email, name, image_url AS imageUrl,
            preferred_budget_min AS preferredBudgetMin, preferred_budget_max AS preferredBudgetMax,
            preferred_travel_radius_km AS preferredTravelRadiusKm,
            favorite_activities AS favoriteActivities
     FROM users WHERE clerk_id = ?`
  ).bind(clerkId).first();
  if (!user) {
    return json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found.' } }, { status: 404, headers: corsHeaders(env) });
  }
  return json({ success: true, data: user }, { headers: corsHeaders(env) });
}

async function updateUserProfile(request: Request, env: Env) {
  const body = await readJson<{
    clerkId: string;
    name: string;
    preferredBudgetMin?: number;
    preferredBudgetMax?: number;
    preferredTravelRadiusKm?: number;
    favoriteActivities?: string[];
  }>(request);

  const user = await findUserByClerkId(env.DB, body.clerkId);
  if (!user) {
    return json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found.' } }, { status: 404, headers: corsHeaders(env) });
  }

  const minB = body.preferredBudgetMin !== undefined ? body.preferredBudgetMin : null;
  const maxB = body.preferredBudgetMax !== undefined ? body.preferredBudgetMax : null;
  const radiusKm =
    body.preferredTravelRadiusKm !== undefined && Number.isFinite(body.preferredTravelRadiusKm)
      ? Math.max(1, Math.min(50, Math.round(body.preferredTravelRadiusKm)))
      : null;
  const favAct = body.favoriteActivities ? JSON.stringify(body.favoriteActivities) : null;

  await env.DB.prepare(
    `UPDATE users
     SET name = ?, preferred_budget_min = ?, preferred_budget_max = ?, preferred_travel_radius_km = ?, favorite_activities = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).bind(body.name, minB, maxB, radiusKm, favAct, user.id).run();

  const updated = {
    id: user.id,
    clerkId: body.clerkId,
    email: user.email,
    name: body.name,
    imageUrl: user.imageUrl,
    preferredBudgetMin: minB,
    preferredBudgetMax: maxB,
    preferredTravelRadiusKm: radiusKm,
    favoriteActivities: body.favoriteActivities || []
  };

  return json({ success: true, data: updated }, { headers: corsHeaders(env) });
}

async function syncUserWebhookWorker(request: Request, env: Env) {
  const body = await readJson<{ user: ApiUser }>(request);
  if (!body.user?.clerkId || !body.user?.email) {
    return json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Missing user fields.' } }, { status: 422, headers: corsHeaders(env) });
  }
  const user = await upsertUser(env.DB, body.user);
  return json({ success: true, data: user }, { headers: corsHeaders(env) });
}

async function deleteUserWebhookWorker(request: Request, env: Env, clerkId: string) {
  void request;
  const user = await findUserByClerkId(env.DB, clerkId);
  if (!user) {
    return json({ success: true, data: { deleted: false } }, { headers: corsHeaders(env) });
  }

  const ownedGroups = await env.DB
    .prepare(`SELECT id FROM groups WHERE creator_id = ? AND status != 'DELETED'`)
    .bind(user.id)
    .all<{ id: string }>();

  const statements: D1PreparedStatement[] = [];
  for (const grp of ownedGroups.results || []) {
    const successor = await env.DB
      .prepare(
        `SELECT user_id AS userId FROM group_members
         WHERE group_id = ? AND user_id != ?
         ORDER BY CASE WHEN role = 'ADMIN' THEN 0 ELSE 1 END, created_at ASC
         LIMIT 1`
      )
      .bind(grp.id, user.id)
      .first<{ userId: string }>();

    if (successor) {
      statements.push(
        env.DB.prepare(`UPDATE groups SET creator_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(successor.userId, grp.id),
        env.DB.prepare(`UPDATE group_members SET role = 'ADMIN' WHERE group_id = ? AND user_id = ?`).bind(grp.id, successor.userId)
      );
    } else {
      statements.push(
        env.DB.prepare(`UPDATE groups SET status = 'DELETED', voting_status = 'CLOSED', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(grp.id)
      );
    }
  }

  statements.push(
    env.DB.prepare(`DELETE FROM votes WHERE user_id = ?`).bind(user.id),
    env.DB.prepare(`DELETE FROM budgets WHERE user_id = ?`).bind(user.id),
    env.DB.prepare(`DELETE FROM locations WHERE user_id = ?`).bind(user.id),
    env.DB.prepare(`DELETE FROM member_travel_metrics WHERE user_id = ?`).bind(user.id),
    env.DB.prepare(`DELETE FROM itinerary_feedback WHERE user_id = ?`).bind(user.id),
    env.DB.prepare(`DELETE FROM venue_feedback WHERE user_id = ?`).bind(user.id),
    env.DB.prepare(`DELETE FROM group_members WHERE user_id = ?`).bind(user.id),
    env.DB.prepare(`DELETE FROM users WHERE id = ?`).bind(user.id)
  );

  for (let i = 0; i < statements.length; i += 50) {
    await env.DB.batch(statements.slice(i, i + 50));
  }
  return json({ success: true, data: { deleted: true } }, { headers: corsHeaders(env) });
}

async function updateGroupWorker(request: Request, env: Env, groupId: string) {
  const body = await readJson<{
    clerkId: string;
    name?: string;
    description?: string | null;
    groupType?: string;
    vibes?: string[];
    outingDate?: string | null;
    outingTime?: string | null;
  }>(request);
  const auth = await requireGroupMemberWorker(env.DB, env, groupId, body.clerkId, true);
  if (auth instanceof Response) return auth;

  const updates: string[] = ['updated_at = CURRENT_TIMESTAMP'];
  const params: unknown[] = [];
  if (body.name !== undefined) {
    const trimmed = body.name.trim();
    if (!trimmed) {
      return json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Group name cannot be empty.' } }, { status: 422, headers: corsHeaders(env) });
    }
    updates.push('name = ?');
    params.push(trimmed);
  }
  if (body.description !== undefined) { updates.push('description = ?'); params.push(body.description); }
  if (body.groupType !== undefined) { updates.push('group_type = ?'); params.push(body.groupType); }
  if (body.vibes !== undefined) { updates.push('vibes = ?'); params.push(JSON.stringify(body.vibes)); }
  if (body.outingDate !== undefined) { updates.push('outing_date = ?'); params.push(body.outingDate); }
  if (body.outingTime !== undefined) { updates.push('outing_time = ?'); params.push(body.outingTime); }

  params.push(groupId);
  await env.DB.prepare(`UPDATE groups SET ${updates.join(', ')} WHERE id = ?`).bind(...params).run();
  const group = await getGroupById(env.DB, groupId);
  return json({ success: true, data: group }, { headers: corsHeaders(env) });
}

async function deleteGroupWorker(request: Request, env: Env, groupId: string) {
  const url = new URL(request.url);
  const clerkId = url.searchParams.get('clerkId') || (await readJson<{ clerkId?: string }>(request).catch(() => ({} as { clerkId?: string }))).clerkId || '';
  const auth = await requireGroupMemberWorker(env.DB, env, groupId, clerkId, true);
  if (auth instanceof Response) return auth;

  await env.DB
    .prepare(`UPDATE groups SET status = 'DELETED', voting_status = 'CLOSED', updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
    .bind(groupId)
    .run();
  return json({ success: true }, { headers: corsHeaders(env) });
}

async function archiveGroupWorker(request: Request, env: Env, groupId: string) {
  const body = await readJson<{ clerkId: string }>(request);
  const auth = await requireGroupMemberWorker(env.DB, env, groupId, body.clerkId, true);
  if (auth instanceof Response) return auth;

  await env.DB
    .prepare(`UPDATE groups SET status = 'ARCHIVED', voting_status = 'CLOSED', updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
    .bind(groupId)
    .run();
  const group = await getGroupById(env.DB, groupId);
  return json({ success: true, data: group }, { headers: corsHeaders(env) });
}

async function leaveGroupWorker(request: Request, env: Env, groupId: string) {
  const body = await readJson<{ clerkId: string }>(request);
  const auth = await requireGroupMemberWorker(env.DB, env, groupId, body.clerkId);
  if (auth instanceof Response) return auth;

  const group = await getGroupById(env.DB, groupId) as { creatorId?: string } | null;
  if (auth.role === 'ADMIN' || group?.creatorId === auth.user.id) {
    return json(
      { success: false, error: { code: 'TRANSFER_REQUIRED', message: 'Transfer ownership or delete the group before leaving as admin.' } },
      { status: 400, headers: corsHeaders(env) }
    );
  }

  await env.DB.batch([
    env.DB.prepare(`DELETE FROM votes WHERE group_id = ? AND user_id = ?`).bind(groupId, auth.user.id),
    env.DB.prepare(`DELETE FROM budgets WHERE group_id = ? AND user_id = ?`).bind(groupId, auth.user.id),
    env.DB.prepare(`DELETE FROM locations WHERE group_id = ? AND user_id = ?`).bind(groupId, auth.user.id),
    env.DB.prepare(`DELETE FROM group_members WHERE group_id = ? AND user_id = ?`).bind(groupId, auth.user.id),
  ]);
  await updateReadiness(env.DB, groupId);
  return json({ success: true }, { headers: corsHeaders(env) });
}

async function removeMemberWorker(request: Request, env: Env, groupId: string, targetUserId: string) {
  const url = new URL(request.url);
  const clerkId = url.searchParams.get('clerkId') || (await readJson<{ clerkId?: string }>(request).catch(() => ({} as { clerkId?: string }))).clerkId || '';
  const auth = await requireGroupMemberWorker(env.DB, env, groupId, clerkId, true);
  if (auth instanceof Response) return auth;
  if (targetUserId === auth.user.id) {
    return json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Admin cannot kick themselves.' } }, { status: 400, headers: corsHeaders(env) });
  }

  await env.DB.batch([
    env.DB.prepare(`DELETE FROM votes WHERE group_id = ? AND user_id = ?`).bind(groupId, targetUserId),
    env.DB.prepare(`DELETE FROM budgets WHERE group_id = ? AND user_id = ?`).bind(groupId, targetUserId),
    env.DB.prepare(`DELETE FROM locations WHERE group_id = ? AND user_id = ?`).bind(groupId, targetUserId),
    env.DB.prepare(`DELETE FROM group_members WHERE group_id = ? AND user_id = ?`).bind(groupId, targetUserId),
  ]);
  await updateReadiness(env.DB, groupId);
  return json({ success: true }, { headers: corsHeaders(env) });
}

async function transferOwnershipWorker(request: Request, env: Env, groupId: string) {
  const body = await readJson<{ clerkId: string; newAdminUserId: string }>(request);
  const auth = await requireGroupMemberWorker(env.DB, env, groupId, body.clerkId, true);
  if (auth instanceof Response) return auth;

  const target = await env.DB
    .prepare(`SELECT id FROM group_members WHERE group_id = ? AND user_id = ?`)
    .bind(groupId, body.newAdminUserId)
    .first();
  if (!target) {
    return json({ success: false, error: { code: 'NOT_FOUND', message: 'Target member not found in group.' } }, { status: 404, headers: corsHeaders(env) });
  }

  await env.DB.batch([
    env.DB.prepare(`UPDATE groups SET creator_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).bind(body.newAdminUserId, groupId),
    env.DB.prepare(`UPDATE group_members SET role = 'MEMBER' WHERE group_id = ? AND user_id = ?`).bind(groupId, auth.user.id),
    env.DB.prepare(`UPDATE group_members SET role = 'ADMIN' WHERE group_id = ? AND user_id = ?`).bind(groupId, body.newAdminUserId),
  ]);
  return json({ success: true }, { headers: corsHeaders(env) });
}

async function savePlans(request: Request, env: Env, groupId: string) {
  const body = await readJson<{
    plans: any[];
    slots: any[];
    memberTravels: any[];
    venues?: any[];
    generationOptions?: string[];
  }>(request);

  const group = await getGroupById(env.DB, groupId);
  if (!group) {
    return json({ success: false, error: { code: 'NOT_FOUND', message: 'Group not found.' } }, { status: 404, headers: corsHeaders(env) });
  }

  // Determine old plan IDs to delete associated slot/metrics/votes safely
  const oldPlans = await env.DB.prepare(`SELECT id FROM plans WHERE group_id = ?`).bind(groupId).all<{ id: string }>();
  const oldPlanIds = (oldPlans.results || []).map(p => p.id);

  const statements = [];

  if (oldPlanIds.length > 0) {
    const placeholders = oldPlanIds.map(() => '?').join(', ');
    statements.push(env.DB.prepare(`DELETE FROM member_travel_metrics WHERE plan_id IN (${placeholders})`).bind(...oldPlanIds));
    statements.push(env.DB.prepare(`DELETE FROM plan_slots WHERE plan_id IN (${placeholders})`).bind(...oldPlanIds));
    statements.push(env.DB.prepare(`DELETE FROM votes WHERE plan_id IN (${placeholders})`).bind(...oldPlanIds));
  }
  statements.push(env.DB.prepare(`DELETE FROM plans WHERE group_id = ?`).bind(groupId));

  // Sync any new venues passed in the body first to prevent foreign key errors on D1
  if (body.venues && Array.isArray(body.venues)) {
    const now = new Date().toISOString();
    for (const v of body.venues) {
      if (!v.id || v.id.startsWith('fb_') || v.id.startsWith('fallback_')) continue;

      let sourceName = 'GOOGLE';
      let sourcePlaceId = v.id;
      if (v.id.startsWith('GOOGLE_')) {
        sourcePlaceId = v.id.substring(7);
      } else if (v.id.startsWith('OLA_')) {
        sourceName = 'OLA';
        sourcePlaceId = v.id.substring(4);
      }

      // 1. Insert into places table
      statements.push(env.DB.prepare(
        `INSERT OR IGNORE INTO places (
          id, name, address, lat, lng, rating, review_count, 
          source_name, source_place_id, last_verified, verified_at, 
          is_featured, is_hidden, boost_factor, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 1.0, ?, ?)`
      ).bind(
        v.id, v.name, v.address || '', v.lat, v.lng, v.rating || null, v.reviewCount || 0,
        sourceName, sourcePlaceId, now, now, now, now
      ));

      // 2. Insert into place_categories table
      if (v.category) {
        statements.push(env.DB.prepare(
          `INSERT OR IGNORE INTO place_categories (id, place_id, category) VALUES (?, ?, ?)`
        ).bind(crypto.randomUUID(), v.id, v.category));
      }

      // 3. Insert into place_costs table
      statements.push(env.DB.prepare(
        `INSERT OR IGNORE INTO place_costs (place_id, mandatory_cost, optional_cost_min, optional_cost_max) VALUES (?, ?, ?, ?)`
      ).bind(
        v.id, v.mandatoryCost || 0, v.optionalCostMin || 0, v.optionalCostMax || 0
      ));
    }
  }

  // Insert new plans
  for (const plan of body.plans) {
    statements.push(env.DB.prepare(
      `INSERT INTO plans (
        id, group_id, plan_index, name, tagline, meetup_zone, budget_tier, 
        total_estimated_cost_per_head, total_duration_minutes, score,
        experience_score, travel_score, budget_score, fairness_score, popularity_score,
        group_type_match_score, vibe_match_score, composite_score,
        avg_train_time, avg_cab_time, avg_train_cost, avg_cab_cost,
        longest_travel_time, shortest_travel_time, travel_fairness_score,
        mandatory_cost, optional_cost_min, optional_cost_max, why_recommended,
        avg_auto_time, avg_auto_cost, avg_total_time, avg_total_cost, avg_walk_time,
        archetype_key, archetype_label, generated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      plan.id, plan.groupId, plan.planIndex, plan.name, plan.tagline, plan.meetupZone, plan.budgetTier || 'BALANCED',
      plan.totalEstimatedCostPerHead, plan.totalDurationMinutes, plan.score,
      plan.experienceScore, plan.travelScore, plan.budgetScore, plan.fairnessScore, plan.popularityScore,
      plan.groupTypeMatchScore, plan.vibeMatchScore, plan.compositeScore,
      plan.avgTrainTime, plan.avgCabTime, plan.avgTrainCost, plan.avgCabCost,
      plan.longestTravelTime, plan.shortestTravelTime, plan.travelFairnessScore,
      plan.mandatoryCost || 0, plan.optionalCostMin || 0, plan.optionalCostMax || 0, plan.whyRecommended || null,
      plan.avgAutoTime || 0, plan.avgAutoCost || 0, plan.avgTotalTime || 0, plan.avgTotalCost || 0, plan.avgWalkTime || 0,
      plan.archetypeKey || null, plan.archetypeLabel || null, plan.generatedAt || new Date().toISOString()
    ));
  }

  // Insert new slots
  for (const slot of body.slots) {
    const finalVenueId = (slot.venueId && !slot.venueId.startsWith('fb_') && !slot.venueId.startsWith('fallback_')) ? slot.venueId : null;
    statements.push(env.DB.prepare(
      `INSERT INTO plan_slots (
        id, plan_id, slot_order, venue_id, experience_id, venue_name, name, category, 
        arrival_time, duration_minutes, travel_to_next_minutes, estimated_cost_per_head, note,
        travel_to_next_cost, image_url, link
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      slot.id, slot.planId, slot.slotOrder, finalVenueId, slot.experienceId || null, slot.venueName || null, slot.name, slot.category,
      slot.arrivalTime, slot.durationMinutes, slot.travelToNextMinutes || null, slot.estimatedCostPerHead, slot.note,
      slot.travelToNextCost || null, slot.imageUrl || null, slot.link || null
    ));
  }

  // Insert new travel metrics
  for (const t of body.memberTravels) {
    statements.push(env.DB.prepare(
      `INSERT INTO member_travel_metrics (
        id, plan_id, user_id, train_time, train_cost, cab_time, cab_cost, walk_time,
        auto_time, auto_cost, total_time, total_cost
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      t.id, t.planId, t.userId, t.trainTime, t.trainCost, t.cabTime, t.cabCost, t.walkTime,
      t.autoTime || 0, t.autoCost || 0, t.totalTime || 0, t.totalCost || 0
    ));
  }

  // Increment times_generated once per unique place across generated plan slots
  const uniqueGeneratedVenueIds = Array.from(new Set(
    body.slots
      .map((s) => s.venueId)
      .filter((id): id is string => Boolean(id && !id.startsWith('fb_') && !id.startsWith('fallback_')))
  ));
  for (const finalVenueId of uniqueGeneratedVenueIds) {
    statements.push(env.DB.prepare(
      `INSERT INTO ranking_metrics (place_id, times_generated, times_viewed, times_voted, times_won)
       VALUES (?, 1, 0, 0, 0)
       ON CONFLICT(place_id)
       DO UPDATE SET times_generated = times_generated + 1`
    ).bind(finalVenueId));
  }

  // Update group status to VOTING and open votingStatus
  const isFastTrackVal = (group as any)?.isFastTrack === 1 ? 1 : 0;
  const timerExpiresAt = isFastTrackVal === 1 ? new Date(Date.now() + 30 * 1000).toISOString() : null;
  const genOptionsStr = body.generationOptions ? JSON.stringify(body.generationOptions) : null;
  statements.push(env.DB.prepare(
    `UPDATE groups SET status = 'VOTING', voting_status = 'OPEN', timer_expires_at = ?, generation_options = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
  ).bind(timerExpiresAt, genOptionsStr, groupId));

  const BATCH_SIZE = 50;
  for (let i = 0; i < statements.length; i += BATCH_SIZE) {
    await env.DB.batch(statements.slice(i, i + BATCH_SIZE));
  }

  const savedPlans = body.plans.map((p) => {
    let parsedWhy: string[] = [];
    if (p.whyRecommended) {
      try {
        parsedWhy = typeof p.whyRecommended === 'string' ? JSON.parse(p.whyRecommended) : p.whyRecommended;
      } catch {
        parsedWhy = [];
      }
    }
    return {
      ...p,
      whyRecommended: parsedWhy,
      slots: body.slots.filter((s) => s.planId === p.id).sort((a, b) => a.slotOrder - b.slotOrder),
      memberTravelMetrics: body.memberTravels.filter((m) => m.planId === p.id),
    };
  });

  return json({ success: true, data: savedPlans }, { headers: corsHeaders(env) });
}

async function getPlans(request: Request, env: Env, groupId: string) {
  const url = new URL(request.url);
  const clerkId = url.searchParams.get('clerkId') || '';
  const auth = await requireGroupMemberWorker(env.DB, env, groupId, clerkId);
  if (auth instanceof Response) return auth;

  // Query plans (strictly read-only so polling never inflates popularity metrics)
  const plansRes = await env.DB.prepare(
    `SELECT 
      id, group_id AS groupId, plan_index AS planIndex, name, tagline, meetup_zone AS meetupZone,
      budget_tier AS budgetTier, total_estimated_cost_per_head AS totalEstimatedCostPerHead,
      total_duration_minutes AS totalDurationMinutes, score,
      experience_score AS experienceScore, travel_score AS travelScore, budget_score AS budgetScore,
      fairness_score AS fairnessScore, popularity_score AS popularityScore,
      group_type_match_score AS groupTypeMatchScore, vibe_match_score AS vibeMatchScore,
      composite_score AS compositeScore, avg_train_time AS avgTrainTime, avg_cab_time AS avgCabTime,
      avg_train_cost AS avgTrainCost, avg_cab_cost AS avgCabCost, longest_travel_time AS longestTravelTime,
      shortest_travel_time AS shortestTravelTime, travel_fairness_score AS travelFairnessScore,
      mandatory_cost AS mandatoryCost, optional_cost_min AS optionalCostMin, optional_cost_max AS optionalCostMax,
      why_recommended AS whyRecommended, avg_auto_time AS avgAutoTime, avg_auto_cost AS avgAutoCost,
      avg_total_time AS avgTotalTime, avg_total_cost AS avgTotalCost, avg_walk_time AS avgWalkTime,
      archetype_key AS archetypeKey, archetype_label AS archetypeLabel,
      generated_at AS generatedAt
     FROM plans
     WHERE group_id = ?
     ORDER BY plan_index`
  ).bind(groupId).all<any>();

  const groupPlans = plansRes.results || [];
  if (groupPlans.length === 0) {
    return json({ success: true, data: [] }, { headers: corsHeaders(env) });
  }

  const planIds = groupPlans.map(p => p.id).slice(0, 90);
  const placeholders = planIds.map(() => '?').join(', ');

  // Batch slots & travel metrics in a single D1 round-trip
  const [slotsRes, travelsRes] = await env.DB.batch([
    env.DB.prepare(
      `SELECT 
        id, plan_id AS planId, slot_order AS slotOrder, venue_id AS venueId,
        experience_id AS experienceId, venue_name AS venueName, name, category,
        arrival_time AS arrivalTime, duration_minutes AS durationMinutes,
        travel_to_next_minutes AS travelToNextMinutes, estimated_cost_per_head AS estimatedCostPerHead, note,
        travel_to_next_cost AS travelToNextCost, image_url AS imageUrl, link
       FROM plan_slots
       WHERE plan_id IN (${placeholders})
       ORDER BY slot_order`
    ).bind(...planIds),
    env.DB.prepare(
      `SELECT 
        id, plan_id AS planId, user_id AS userId, train_time AS trainTime,
        train_cost AS trainCost, cab_time AS cabTime, cab_cost AS cabCost, walk_time AS walkTime,
        auto_time AS autoTime, auto_cost AS autoCost, total_time AS totalTime, total_cost AS totalCost,
        created_at AS createdAt
       FROM member_travel_metrics
       WHERE plan_id IN (${placeholders})`
    ).bind(...planIds),
  ]);

  const slots = (slotsRes.results || []) as any[];
  const slotsMap = slots.reduce((acc, slot) => {
    if (!acc[slot.planId]) acc[slot.planId] = [];
    acc[slot.planId].push(slot);
    return acc;
  }, {} as Record<string, any[]>);

  const travels = (travelsRes.results || []) as any[];
  const travelsMap = travels.reduce((acc, t) => {
    if (!acc[t.planId]) acc[t.planId] = [];
    acc[t.planId].push(t);
    return acc;
  }, {} as Record<string, any[]>);

  const data = groupPlans.map(p => {
    let parsedWhyRecommended: string[] = [];
    if (p.whyRecommended) {
      try {
        parsedWhyRecommended = typeof p.whyRecommended === 'string'
          ? JSON.parse(p.whyRecommended)
          : p.whyRecommended;
      } catch (e) {
        parsedWhyRecommended = [];
      }
    }
    return {
      ...p,
      whyRecommended: parsedWhyRecommended,
      slots: slotsMap[p.id] || [],
      memberTravelMetrics: travelsMap[p.id] || [],
    };
  });

  return json({ success: true, data }, { headers: corsHeaders(env) });
}

// Public, unauthenticated: single plan for share links. Edge-cached via caches.default.
async function getSharedPlan(request: Request, env: Env, planId: string, ctx?: WorkerExecutionContext) {
  const edgeCache = typeof caches !== 'undefined' ? (caches as any).default : null;
  const cacheKeyReq = new Request(request.url, { method: 'GET' });
  if (edgeCache) {
    const hit = await edgeCache.match(cacheKeyReq);
    if (hit) return hit;
  }

  const [planRes, slotsRes] = await env.DB.batch([
    env.DB.prepare(
      `SELECT
        p.id, p.group_id AS groupId, p.name, p.tagline, p.meetup_zone AS meetupZone,
        p.budget_tier AS budgetTier, p.total_estimated_cost_per_head AS totalEstimatedCostPerHead,
        p.total_duration_minutes AS totalDurationMinutes, p.why_recommended AS whyRecommended,
        g.name AS groupName, g.outing_date AS outingDate, g.outing_time AS outingTime
       FROM plans p
       INNER JOIN groups g ON g.id = p.group_id
       WHERE p.id = ?`
    ).bind(planId),
    env.DB.prepare(
      `SELECT
        slot_order AS slotOrder, venue_id AS venueId, venue_name AS venueName, name, category,
        arrival_time AS arrivalTime, duration_minutes AS durationMinutes,
        estimated_cost_per_head AS estimatedCostPerHead, note, image_url AS imageUrl, link
       FROM plan_slots
       WHERE plan_id = ?
       ORDER BY slot_order`
    ).bind(planId),
  ]);

  const plan = (planRes.results || [])[0] as any;
  if (!plan) {
    return json({ success: false, error: { code: 'NOT_FOUND', message: 'Plan not found.' } }, { status: 404, headers: corsHeaders(env) });
  }

  let parsedWhy: string[] = [];
  if (plan.whyRecommended) {
    try { parsedWhy = typeof plan.whyRecommended === 'string' ? JSON.parse(plan.whyRecommended) : plan.whyRecommended; } catch { parsedWhy = []; }
  }

  const response = json({
    success: true,
    data: { ...plan, whyRecommended: parsedWhy, slots: slotsRes.results || [] },
  }, {
    headers: {
      ...corsHeaders(env),
      'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
    },
  });
  if (edgeCache && ctx?.waitUntil) {
    ctx.waitUntil(edgeCache.put(cacheKeyReq, response.clone()));
  }
  return response;
}

async function castVote(request: Request, env: Env, groupId: string, ctx?: WorkerExecutionContext) {
  const body = await readJson<{
    clerkId: string;
    planId: string;
  }>(request);

  const user = await findUserByClerkId(env.DB, body.clerkId);
  if (!user) {
    return json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found.' } }, { status: 404, headers: corsHeaders(env) });
  }

  const member = await env.DB.prepare(`SELECT role FROM group_members WHERE group_id = ? AND user_id = ?`).bind(groupId, user.id).first();
  if (!member) {
    return json({ success: false, error: { code: 'FORBIDDEN', message: 'Not group member.' } }, { status: 403, headers: corsHeaders(env) });
  }

  const group = await getGroupById(env.DB, groupId);
  if (!group || (group as any).status !== 'VOTING' || (group as any).votingStatus !== 'OPEN') {
    return json({ success: false, error: { code: 'VOTE_CLOSED', message: 'Voting is closed.' } }, { status: 400, headers: corsHeaders(env) });
  }

  const targetPlan = await env.DB
    .prepare(`SELECT id FROM plans WHERE id = ? AND group_id = ?`)
    .bind(body.planId, groupId)
    .first();
  if (!targetPlan) {
    return json({ success: false, error: { code: 'NOT_FOUND', message: 'Selected plan does not belong to this group.' } }, { status: 404, headers: corsHeaders(env) });
  }

  const prevVote = await env.DB
    .prepare(`SELECT plan_id AS planId FROM votes WHERE group_id = ? AND user_id = ?`)
    .bind(groupId, user.id)
    .first<{ planId: string }>();

  const voteId = uuid();
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO votes (id, group_id, user_id, plan_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(group_id, user_id)
     DO UPDATE SET plan_id = excluded.plan_id, updated_at = excluded.updated_at`
  ).bind(voteId, groupId, user.id, body.planId, now, now).run();

  const vote = {
    id: voteId,
    groupId,
    userId: user.id,
    planId: body.planId,
    createdAt: now,
    updatedAt: now
  };

  // Offload non-critical ranking_metrics write after response via waitUntil when available
  if (prevVote?.planId !== body.planId) {
    const updateVoteMetrics = async () => {
      try {
        const slotsRes = await env.DB.prepare(`SELECT venue_id FROM plan_slots WHERE plan_id = ?`).bind(body.planId).all<{ venue_id: string | null }>();
        const voteVenueIds = Array.from(new Set(
          (slotsRes.results || []).map(s => s.venue_id).filter((id): id is string => Boolean(id && !id.startsWith('fb_') && !id.startsWith('fallback_')))
        ));
        const voteStatements = voteVenueIds.map((venueId) => env.DB.prepare(
          `INSERT INTO ranking_metrics (place_id, times_generated, times_viewed, times_voted, times_won)
           VALUES (?, 0, 0, 1, 0)
           ON CONFLICT(place_id)
           DO UPDATE SET times_voted = times_voted + 1`
        ).bind(venueId));
        if (voteStatements.length > 0) {
          await env.DB.batch(voteStatements);
        }
      } catch (err) {
        console.error('Failed to update times_voted metrics:', err);
      }
    };
    if (ctx?.waitUntil) {
      ctx.waitUntil(updateVoteMetrics());
    } else {
      await updateVoteMetrics();
    }
  }

  return json({ success: true, data: vote }, { headers: corsHeaders(env) });
}

async function tallyVotes(request: Request, env: Env, groupId: string) {
  const url = new URL(request.url);
  const clerkId = url.searchParams.get('clerkId') || '';
  const auth = await requireGroupMemberWorker(env.DB, env, groupId, clerkId);
  if (auth instanceof Response) return auth;

  const tallies = await env.DB.prepare(
    `SELECT plan_id AS planId, COUNT(id) AS count
     FROM votes
     WHERE group_id = ?
     GROUP BY plan_id`
  ).bind(groupId).all<{ planId: string; count: number }>();

  return json({ success: true, data: tallies.results || [] }, { headers: corsHeaders(env) });
}

async function getUserVote(request: Request, env: Env, groupId: string) {
  const url = new URL(request.url);
  const clerkId = url.searchParams.get('clerkId');
  if (!clerkId) {
    return json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Missing clerkId.' } }, { status: 422, headers: corsHeaders(env) });
  }

  const user = await findUserByClerkId(env.DB, clerkId);
  if (!user) {
    return json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found.' } }, { status: 404, headers: corsHeaders(env) });
  }

  const vote = await env.DB.prepare(
    `SELECT plan_id AS planId FROM votes WHERE group_id = ? AND user_id = ?`
  ).bind(groupId, user.id).first<{ planId: string }>();

  return json({ success: true, data: vote ? vote.planId : null }, { headers: corsHeaders(env) });
}

async function closeVoting(request: Request, env: Env, groupId: string) {
  const body = await readJson<{
    clerkId: string;
    winnerPlanId?: string;
    outingDate?: string;
    groupName?: string;
    planName?: string;
    planTagline?: string;
    venuesJson?: string;
    participantsJson?: string;
    totalCostPerHead?: number;
    winningCategories?: string;
    winningBudgetTier?: string;
    winningActivities?: string;
  }>(request);

  const auth = await requireGroupMemberWorker(env.DB, env, groupId, body.clerkId);
  if (auth instanceof Response) return auth;

  const groupRow = await env.DB
    .prepare(`SELECT name, status, voting_status AS votingStatus, voting_deadline AS votingDeadline, outing_date AS outingDate, winning_plan_id AS winningPlanId FROM groups WHERE id = ?`)
    .bind(groupId)
    .first<{ name: string; status: string; votingStatus: string; votingDeadline: string | null; outingDate: string | null; winningPlanId: string | null }>();
  if (!groupRow || groupRow.status === 'DELETED') {
    return json({ success: false, error: { code: 'NOT_FOUND', message: 'Group not found.' } }, { status: 404, headers: corsHeaders(env) });
  }
  if (groupRow.status === 'COMPLETED' && groupRow.winningPlanId) {
    return json({ success: true, data: { winnerPlanId: groupRow.winningPlanId, alreadyCompleted: true } }, { headers: corsHeaders(env) });
  }
  if (groupRow.status !== 'VOTING') {
    return json({ success: false, error: { code: 'INVALID_STATE', message: 'Voting is not currently active for this group.' } }, { status: 409, headers: corsHeaders(env) });
  }

  // Admin can close anytime. Non-admin can trigger auto-lock only if deadline has passed.
  if (auth.role !== 'ADMIN') {
    const deadlinePassed = !!groupRow.votingDeadline && new Date(groupRow.votingDeadline).getTime() <= Date.now();
    if (!deadlinePassed) {
      return json({ success: false, error: { code: 'FORBIDDEN', message: 'Only admin can close voting before the deadline.' } }, { status: 403, headers: corsHeaders(env) });
    }
  }

  // Authoritatively compute winning plan from D1 votes + score tie-breaker
  const [plansRes, votesRes, presentRes] = await Promise.all([
    env.DB.prepare(
      `SELECT id, plan_index AS planIndex, name, tagline, budget_tier AS budgetTier,
              total_estimated_cost_per_head AS totalCostPerHead, score
       FROM plans WHERE group_id = ? ORDER BY score DESC, plan_index ASC`
    ).bind(groupId).all<{
      id: string; planIndex: number; name: string; tagline: string;
      budgetTier: string; totalCostPerHead: number; score: number;
    }>(),
    env.DB.prepare(
      `SELECT plan_id AS planId, COUNT(id) AS cnt FROM votes WHERE group_id = ? GROUP BY plan_id`
    ).bind(groupId).all<{ planId: string; cnt: number }>(),
    env.DB.prepare(
      `SELECT u.id AS userId, u.name FROM group_members gm INNER JOIN users u ON u.id = gm.user_id
       WHERE gm.group_id = ? AND gm.is_present = 1`
    ).bind(groupId).all<{ userId: string; name: string }>(),
  ]);

  const plansList = plansRes.results || [];
  if (plansList.length === 0) {
    return json({ success: false, error: { code: 'NO_PLANS', message: 'No generated plans exist to close voting.' } }, { status: 400, headers: corsHeaders(env) });
  }

  const voteCounts = new Map<string, number>((votesRes.results || []).map((v) => [v.planId, Number(v.cnt)]));
  const sortedPlans = [...plansList].sort((a, b) => {
    const diff = (voteCounts.get(b.id) ?? 0) - (voteCounts.get(a.id) ?? 0);
    if (diff !== 0) return diff;
    if (b.score !== a.score) return b.score - a.score;
    return a.planIndex - b.planIndex;
  });
  const winnerPlan = sortedPlans[0];

  const winnerSlotsRes = await env.DB
    .prepare(`SELECT venue_id, venue_name, name, category, arrival_time, duration_minutes, estimated_cost_per_head, note FROM plan_slots WHERE plan_id = ? ORDER BY slot_order ASC`)
    .bind(winnerPlan.id)
    .all<{
      venue_id: string | null; venue_name: string | null; name: string;
      category: string; arrival_time: string; duration_minutes: number;
      estimated_cost_per_head: number; note: string | null;
    }>();

  const winnerSlots = winnerSlotsRes.results || [];
  const winnerVenueIds = Array.from(new Set(
    winnerSlots
      .map((s) => s.venue_id)
      .filter((id): id is string => Boolean(id && !id.startsWith('fb_') && !id.startsWith('fallback_')))
  ));

  const historyId = uuid();
  const now = new Date().toISOString();
  const outingDate = groupRow.outingDate || body.outingDate || now.slice(0, 10);
  const venuesJson = winnerSlots.length > 0
    ? JSON.stringify(winnerSlots.map((s) => ({
      name: s.venue_name || s.name,
      category: s.category,
      arrivalTime: s.arrival_time,
      durationMinutes: s.duration_minutes,
      estimatedCostPerHead: s.estimated_cost_per_head,
      note: s.note,
    })))
    : (body.venuesJson || '[]');
  const presentParticipants = presentRes.results || [];
  const participantsJson = presentParticipants.length > 0
    ? JSON.stringify(presentParticipants)
    : (body.participantsJson || '[]');
  const winningCategories = winnerSlots.length > 0
    ? JSON.stringify(Array.from(new Set(winnerSlots.map((s) => s.category))))
    : (body.winningCategories || null);
  const winningActivities = winnerSlots.length > 0
    ? JSON.stringify(winnerSlots.map((s) => s.venue_name || s.name))
    : (body.winningActivities || null);

  const closeStatements = [
    env.DB.prepare(
      `UPDATE groups 
       SET status = 'COMPLETED', voting_status = 'CLOSED', winning_plan_id = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'VOTING'`
    ).bind(winnerPlan.id, groupId),
    env.DB.prepare(
      `INSERT INTO history (
        id, group_id, plan_id, outing_date, group_name, plan_name, plan_tagline, 
        venues_json, participants_json, total_cost_per_head, winning_categories, winning_budget_tier, winning_activities, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      historyId,
      groupId,
      winnerPlan.id,
      outingDate,
      groupRow.name || body.groupName || 'Group Outing',
      winnerPlan.name || body.planName || 'Winning Plan',
      winnerPlan.tagline || body.planTagline || '',
      venuesJson,
      participantsJson,
      winnerPlan.totalCostPerHead ?? body.totalCostPerHead ?? 0,
      winningCategories,
      winnerPlan.budgetTier || body.winningBudgetTier || null,
      winningActivities,
      now
    ),
  ];

  for (const venueId of winnerVenueIds) {
    closeStatements.push(env.DB.prepare(
      `INSERT INTO ranking_metrics (place_id, times_generated, times_viewed, times_voted, times_won)
       VALUES (?, 0, 0, 0, 1)
       ON CONFLICT(place_id)
       DO UPDATE SET times_won = times_won + 1`
    ).bind(venueId));
  }

  await env.DB.batch(closeStatements);

  return json({ success: true, data: { winnerPlanId: winnerPlan.id, historyId } }, { headers: corsHeaders(env) });
}

async function setVotingDeadline(request: Request, env: Env, groupId: string) {
  const body = await readJson<{ clerkId: string; votingDeadline: string | null }>(request);

  const user = await findUserByClerkId(env.DB, body.clerkId);
  if (!user) {
    return json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found.' } }, { status: 404, headers: corsHeaders(env) });
  }

  const member = await env.DB.prepare(`SELECT role FROM group_members WHERE group_id = ? AND user_id = ?`).bind(groupId, user.id).first<{ role: string }>();
  if (!member || member.role !== 'ADMIN') {
    return json({ success: false, error: { code: 'FORBIDDEN', message: 'Only admin can set voting deadline.' } }, { status: 403, headers: corsHeaders(env) });
  }

  await env.DB
    .prepare(`UPDATE groups SET voting_deadline = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
    .bind(body.votingDeadline ?? null, groupId)
    .run();

  return json({ success: true, data: { votingDeadline: body.votingDeadline ?? null } }, { headers: corsHeaders(env) });
}

async function getUserHistory(request: Request, env: Env) {
  const url = new URL(request.url);
  const clerkId = url.searchParams.get('clerkId');
  if (!clerkId) {
    return json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Missing clerkId.' } }, { status: 422, headers: corsHeaders(env) });
  }

  const user = await findUserByClerkId(env.DB, clerkId);
  if (!user) {
    return json({ success: true, data: [] }, { headers: corsHeaders(env) });
  }

  const limit = Math.max(1, Math.min(200, parseInt(url.searchParams.get('limit') || '100', 10) || 100));
  const offset = Math.max(0, parseInt(url.searchParams.get('offset') || '0', 10) || 0);

  const [res, quickOwn] = await env.DB.batch([
    env.DB.prepare(
      `SELECT
        h.id, h.group_id AS groupId, h.plan_id AS planId, h.outing_date AS outingDate,
        h.group_name AS groupName, h.plan_name AS planName, h.plan_tagline AS planTagline,
        h.venues_json AS venuesJson, h.participants_json AS participantsJson,
        h.total_cost_per_head AS totalCostPerHead, h.winning_categories AS winningCategories,
        h.winning_budget_tier AS winningBudgetTier, h.winning_activities AS winningActivities,
        h.source AS source, h.metadata AS metadata,
        h.created_at AS createdAt
       FROM history h
       INNER JOIN group_members gm ON gm.group_id = h.group_id
       WHERE gm.user_id = ?
       ORDER BY h.created_at DESC
       LIMIT ?`
    ).bind(user.id, offset + limit),
    env.DB.prepare(
      `SELECT
        h.id, h.group_id AS groupId, h.plan_id AS planId, h.outing_date AS outingDate,
        h.group_name AS groupName, h.plan_name AS planName, h.plan_tagline AS planTagline,
        h.venues_json AS venuesJson, h.participants_json AS participantsJson,
        h.total_cost_per_head AS totalCostPerHead, h.winning_categories AS winningCategories,
        h.winning_budget_tier AS winningBudgetTier, h.winning_activities AS winningActivities,
        h.source AS source, h.metadata AS metadata,
        h.created_at AS createdAt
       FROM history h
       WHERE h.source = 'QUICK' AND h.group_id = ?
       ORDER BY h.created_at DESC
       LIMIT ?`
    ).bind(`quickuser_${user.id}`, offset + limit),
  ]);

  const merged = [...(res.results || []), ...(quickOwn.results || [])]
    .sort((a: any, b: any) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .slice(offset, offset + limit);

  return json({ success: true, data: merged }, { headers: corsHeaders(env) });
}

async function submitOutingFeedbackWorker(request: Request, env: Env) {
  const body = await readJson<{
    clerkId: string;
    historyId: string;
    planId?: string | null;
    overallRating: number;
    travelRating: number;
    favoriteSlotId?: string | null;
    venueRatings: Array<{ placeId: string; rating: number; wouldVisitAgain: boolean }>;
  }>(request);

  const user = await findUserByClerkId(env.DB, body.clerkId);
  if (!user) {
    return json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found.' } }, { status: 404, headers: corsHeaders(env) });
  }

  const historyRow = await env.DB
    .prepare(`SELECT id, group_id AS groupId, source FROM history WHERE id = ?`)
    .bind(body.historyId)
    .first<{ id: string; groupId: string; source: string | null }>();
  if (!historyRow) {
    return json({ success: false, error: { code: 'NOT_FOUND', message: 'Outing history not found.' } }, { status: 404, headers: corsHeaders(env) });
  }

  if (historyRow.source === 'QUICK') {
    if (historyRow.groupId !== `quickuser_${user.id}`) {
      return json({ success: false, error: { code: 'FORBIDDEN', message: 'You cannot rate someone else’s quick outing.' } }, { status: 403, headers: corsHeaders(env) });
    }
  } else {
    const member = await env.DB
      .prepare(`SELECT id FROM group_members WHERE group_id = ? AND user_id = ?`)
      .bind(historyRow.groupId, user.id)
      .first();
    if (!member) {
      return json({ success: false, error: { code: 'FORBIDDEN', message: 'Only outing participants can submit feedback.' } }, { status: 403, headers: corsHeaders(env) });
    }
  }

  const existingFeedbackRes = await env.DB
    .prepare(`SELECT place_id AS placeId FROM venue_feedback WHERE history_id = ? AND user_id = ?`)
    .bind(body.historyId, user.id)
    .all<{ placeId: string }>();
  const alreadyRatedPlaceIds = new Set((existingFeedbackRes.results || []).map((r) => r.placeId));

  const overallRating = Math.min(5, Math.max(1, Math.round(Number(body.overallRating) || 3)));
  const travelRating = Math.min(5, Math.max(1, Math.round(Number(body.travelRating) || 3)));
  const now = new Date().toISOString();
  const statements = [
    env.DB.prepare(
      `INSERT INTO itinerary_feedback (id, history_id, user_id, plan_id, overall_rating, travel_rating, favorite_slot_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, history_id)
       DO UPDATE SET overall_rating = excluded.overall_rating, travel_rating = excluded.travel_rating, favorite_slot_id = excluded.favorite_slot_id`
    ).bind(uuid(), body.historyId, user.id, body.planId ?? null, overallRating, travelRating, body.favoriteSlotId ?? null, now),
  ];

  const seenInBatch = new Set<string>();
  for (const vr of body.venueRatings || []) {
    if (!vr.placeId || vr.rating < 1 || vr.rating > 5 || seenInBatch.has(vr.placeId)) continue;
    seenInBatch.add(vr.placeId);

    const ratingVal = Math.min(5, Math.max(1, Math.round(Number(vr.rating))));
    statements.push(env.DB.prepare(
      `INSERT INTO venue_feedback (id, history_id, user_id, place_id, rating, would_visit_again, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT DO NOTHING`
    ).bind(uuid(), body.historyId, user.id, vr.placeId, ratingVal, vr.wouldVisitAgain ? 1 : 0, now));

    if (!alreadyRatedPlaceIds.has(vr.placeId) && ratingVal >= 4 && !vr.placeId.startsWith('fb_') && !vr.placeId.startsWith('fallback_')) {
      statements.push(env.DB.prepare(
        `UPDATE place_scores SET popularity = MIN(1.0, popularity + 0.02) WHERE place_id = ?`
      ).bind(vr.placeId));
      statements.push(env.DB.prepare(
        `INSERT INTO ranking_metrics (place_id, times_generated, times_viewed, times_voted, times_won)
         VALUES (?, 0, 1, 0, 0)
         ON CONFLICT(place_id)
         DO UPDATE SET times_viewed = times_viewed + 1`
      ).bind(vr.placeId));
    }
  }

  try {
    await env.DB.batch(statements);
  } catch (err) {
    console.error('Failed to persist outing feedback:', err);
    return json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to save feedback.' } }, { status: 500, headers: corsHeaders(env) });
  }

  return json({ success: true }, { headers: corsHeaders(env) });
}

async function saveQuickPlanWorker(request: Request, env: Env, ctx?: WorkerExecutionContext) {
  const body = await readJson<{
    clerkId: string;
    plan: {
      name: string;
      tagline?: string;
      meetupZone?: string;
      budgetTier?: string;
      totalEstimatedCostPerHead: number;
      slots: Array<{
        name: string; category: string; arrivalTime?: string; durationMinutes?: number;
        estimatedCostPerHead?: number; note?: string; venueId?: string;
        rating?: number | null; address?: string; link?: string; imageUrl?: string;
        lat?: number; lng?: number;
        travelToNextMinutes?: number | null; travelToNextDistanceKm?: number | null;
        travelToNextMode?: string | null; travelToNextCost?: number | null;
        travelToNextRouteSummary?: string | null;
      }>;
    };
    outingDate?: string;
    headcount: number;
    metadata: any; // original quick-plan request
  }>(request);

  const user = await findUserByClerkId(env.DB, body.clerkId);
  if (!user) {
    return json({ success: false, error: { code: 'NOT_FOUND', message: 'User not found.' } }, { status: 404, headers: corsHeaders(env) });
  }

  const historyId = uuid();
  const now = new Date().toISOString();
  const plan = body.plan;
  // Per-user sentinel group id — quick plans have no group; getUserHistory
  // fetches them by this key. plan_id kept unique for the row.
  const groupId = `quickuser_${user.id}`;
  const planId = `quickplan_${uuid()}`;

  const venuesJson = JSON.stringify((plan.slots || []).map(s => ({
    name: s.name,
    category: s.category,
    arrivalTime: s.arrivalTime,
    durationMinutes: s.durationMinutes,
    estimatedCostPerHead: s.estimatedCostPerHead,
    note: s.note,
    rating: s.rating ?? null,
    address: s.address ?? undefined,
    link: s.link ?? undefined,
    imageUrl: s.imageUrl ?? undefined,
    lat: s.lat ?? undefined,
    lng: s.lng ?? undefined,
    travelToNextMinutes: s.travelToNextMinutes ?? null,
    travelToNextDistanceKm: s.travelToNextDistanceKm ?? null,
    travelToNextMode: s.travelToNextMode ?? null,
    travelToNextCost: s.travelToNextCost ?? null,
    travelToNextRouteSummary: s.travelToNextRouteSummary ?? null,
  })));
  const participantsJson = JSON.stringify(
    Array.from({ length: Math.max(1, body.headcount || 1) }, (_, i) => ({
      userId: i === 0 ? user.id : `${groupId}_m${i}`,
      name: i === 0 ? (user.name || 'You') : `Guest ${i}`,
    }))
  );
  const categories = JSON.stringify((plan.slots || []).map(s => s.category));
  const activities = JSON.stringify((plan.slots || []).map(s => s.name));

  try {
    await env.DB.prepare(
      `INSERT INTO history (
        id, group_id, plan_id, outing_date, group_name, plan_name, plan_tagline,
        venues_json, participants_json, total_cost_per_head,
        winning_categories, winning_budget_tier, winning_activities,
        source, metadata, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'QUICK', ?, ?)`
    ).bind(
      historyId, groupId, planId,
      body.outingDate || now.split('T')[0],
      plan.meetupZone ? `Quick Plan — ${plan.meetupZone}` : 'Quick Plan',
      plan.name, plan.tagline || '',
      venuesJson, participantsJson, plan.totalEstimatedCostPerHead,
      categories, plan.budgetTier || null, activities,
      JSON.stringify(body.metadata ?? {}), now
    ).run();
  } catch (err) {
    console.error('Failed to save quick plan:', err);
    return json({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Failed to save quick plan.' } }, { status: 500, headers: corsHeaders(env) });
  }

  // Learning signal: bump usage for real venues in background when waitUntil is available.
  const realVenueIds = (plan.slots || [])
    .map(s => s.venueId)
    .filter(id => id && !id.startsWith('fb_') && !id.startsWith('fallback_')) as string[];
  if (realVenueIds.length > 0) {
    const bumpMetrics = async () => {
      const stmts = realVenueIds.map(id => env.DB.prepare(
        `INSERT INTO ranking_metrics (place_id, times_generated, times_viewed, times_voted, times_won)
         VALUES (?, 0, 0, 0, 1)
         ON CONFLICT(place_id) DO UPDATE SET times_won = times_won + 1`
      ).bind(id));
      try { await env.DB.batch(stmts); } catch (err) { console.error('quick-plan metrics bump failed:', err); }
    };
    if (ctx?.waitUntil) {
      ctx.waitUntil(bumpMetrics());
    } else {
      await bumpMetrics();
    }
  }

  return json({ success: true, data: { historyId } }, { headers: corsHeaders(env) });
}

const DISCOVERY_ZONES = [
  // === South Mumbai ===
  { name: 'Colaba', lat: 18.9219, lng: 72.8319, radius: 2000 },
  { name: 'Fort', lat: 18.9389, lng: 72.8354, radius: 2000 },
  { name: 'Churchgate', lat: 18.9347, lng: 72.8263, radius: 2000 },
  { name: 'Marine Lines', lat: 18.9455, lng: 72.8215, radius: 2000 },
  { name: 'Girgaon', lat: 18.9536, lng: 72.8159, radius: 2000 },
  { name: 'Grant Road', lat: 18.9636, lng: 72.8178, radius: 2000 },
  { name: 'Mumbai Central', lat: 18.9697, lng: 72.8199, radius: 2000 },
  { name: 'Mahalakshmi', lat: 18.9798, lng: 72.8167, radius: 2000 },
  // === Central Mumbai ===
  { name: 'Byculla', lat: 18.9795, lng: 72.8364, radius: 2000 },
  { name: 'Worli', lat: 19.0082, lng: 72.8178, radius: 2500 },
  { name: 'Lower Parel', lat: 18.9996, lng: 72.8283, radius: 2500 },
  { name: 'Prabhadevi', lat: 19.0073, lng: 72.8273, radius: 2000 },
  { name: 'Parel', lat: 19.0016, lng: 72.8429, radius: 2000 },
  { name: 'Dadar', lat: 19.0178, lng: 72.8478, radius: 2500 },
  { name: 'Matunga', lat: 19.0292, lng: 72.8457, radius: 2000 },
  { name: 'Sewri', lat: 19.0089, lng: 72.8600, radius: 2000 },
  { name: 'Wadala', lat: 19.0263, lng: 72.8631, radius: 2000 },
  { name: 'Sion', lat: 19.0453, lng: 72.8695, radius: 2000 },
  // === Western Suburbs ===
  { name: 'Mahim', lat: 19.0411, lng: 72.8380, radius: 2000 },
  { name: 'Bandra', lat: 19.0596, lng: 72.8295, radius: 3000 },
  { name: 'BKC', lat: 19.0660, lng: 72.8668, radius: 2500 },
  { name: 'Khar', lat: 19.0717, lng: 72.8355, radius: 2000 },
  { name: 'Santacruz', lat: 19.0824, lng: 72.8425, radius: 2500 },
  { name: 'Juhu', lat: 19.1075, lng: 72.8263, radius: 2500 },
  { name: 'Vile Parle', lat: 19.0990, lng: 72.8486, radius: 2500 },
  { name: 'Andheri', lat: 19.1136, lng: 72.8697, radius: 3500 },
  { name: 'Versova', lat: 19.1385, lng: 72.8116, radius: 2500 },
  { name: 'Jogeshwari', lat: 19.1346, lng: 72.8456, radius: 2500 },
  { name: 'Goregaon', lat: 19.1544, lng: 72.8482, radius: 3000 },
  { name: 'Malad', lat: 19.1872, lng: 72.8483, radius: 3000 },
  { name: 'Kandivali', lat: 19.2054, lng: 72.8544, radius: 3000 },
  { name: 'Borivali', lat: 19.2290, lng: 72.8570, radius: 3500 },
  { name: 'Dahisar', lat: 19.2618, lng: 72.8595, radius: 3000 },
  // === Eastern Suburbs (Central Line) ===
  { name: 'Kurla', lat: 19.0607, lng: 72.8826, radius: 3000 },
  { name: 'Chunabhatti', lat: 19.0417, lng: 72.8888, radius: 2000 },
  { name: 'Chembur', lat: 19.0622, lng: 72.8999, radius: 2500 },
  { name: 'Ghatkopar', lat: 19.0860, lng: 72.9082, radius: 3000 },
  { name: 'Vikhroli', lat: 19.1048, lng: 72.9297, radius: 2500 },
  { name: 'Powai', lat: 19.1176, lng: 72.9060, radius: 3000 },
  { name: 'Bhandup', lat: 19.1519, lng: 72.9396, radius: 2500 },
  { name: 'Mulund', lat: 19.1724, lng: 72.9596, radius: 3000 },
  { name: 'Thane', lat: 19.2183, lng: 72.9781, radius: 4500 },
  { name: 'Dombivli', lat: 19.2149, lng: 73.0893, radius: 3500 },
  // === Harbour Line / Navi Mumbai ===
  { name: 'Mankhurd', lat: 19.0683, lng: 72.9272, radius: 2500 },
  { name: 'Vashi', lat: 19.0745, lng: 72.9978, radius: 3500 },
  { name: 'Sanpada', lat: 19.0630, lng: 72.9998, radius: 2500 },
  { name: 'Juinagar', lat: 19.0445, lng: 73.0064, radius: 2000 },
  { name: 'Nerul', lat: 19.0341, lng: 73.0198, radius: 2500 },
  { name: 'Seawoods', lat: 19.0212, lng: 73.0192, radius: 2500 },
  { name: 'Belapur', lat: 19.0180, lng: 73.0392, radius: 3000 },
  { name: 'Kharghar', lat: 19.0460, lng: 73.0680, radius: 3000 },
  { name: 'Airoli', lat: 19.1505, lng: 73.0095, radius: 2500 },
  { name: 'Panvel', lat: 18.9894, lng: 73.1175, radius: 4000 },
];

const CONVERSATION_SCORES_WORKER: Record<string, number> = {
  POTTERY: 10,
  BOARD_GAMES: 8,
  ESCAPE_ROOM: 8,
  MUSEUM: 7,
  ART_GALLERY: 7,
  CAFE: 6,
  RESTAURANT: 5,
  PARK: 6,
  DESSERT: 5,
  ARCADE: 4,
  BOWLING: 4,
  MOVIE: 4,
  SPORTS: 3,
  MALL: 3,
};

const DISCOVERY_CATEGORY_TYPES = [
  { type: 'cafe', cat: 'CAFE' },
  { type: 'restaurant', cat: 'RESTAURANT' },
  { type: 'amusement_park', cat: 'ARCADE' },
  { type: 'bowling_alley', cat: 'BOWLING' },
  { type: 'museum', cat: 'MUSEUM' },
  { type: 'shopping_mall', cat: 'MALL' },
  { type: 'park', cat: 'PARK' },
  { type: 'bakery', cat: 'DESSERT' },
  { type: 'movie_theater', cat: 'MOVIE' },
  { type: 'stadium', cat: 'SPORTS' },
];

const STRONG_HANGOUT_NAME_PATTERNS = [
  'social', 'cafe', 'café', 'coffee', 'bistro', 'bakery', 'patisserie', 'dessert',
  'creamery', 'ice cream', 'gelato', 'waffle', 'theobroma', 'le15',
  'taproom', 'bar', 'brew', 'brewery', 'diner', 'kitchen', 'trattoria',
  'restaurant', 'pizza', 'sushi', 'ramen', 'bbq', 'barbeque',
  'arcade', 'game', 'gaming', 'timezone', 'smaaash', 'bowling', 'escape',
  'museum', 'gallery', 'art', 'studio', 'pottery', 'workshop',
  'promenade', 'beach', 'lake', 'garden', 'fort', 'national park', 'nature park',
  'cinema', 'pvr', 'inox', 'cinepolis', 'theatre', 'mall'
];

const WEAK_OR_NON_HANGOUT_PATTERNS = [
  ' pvt ltd', ' pvt. ltd', ' limited', ' ltd.', 'corporate', 'office',
  'apartment', ' housing', ' society', ' co-op', ' chs', 'chs ', 'c.h.s',
  'residency', 'residences', 'tower', 'villa', 'bungalow', 'building', 'bldg',
  'gate no', ' gate 1', ' gate 2', 'transit', 'compound', 'estate',
  'marriage hall', 'banquet hall', 'community hall', 'rickshaw', 'auto stand',
  'parking', 'metro station', 'railway station', 'bus stand', 'bus depot',
  'bus terminal', 'collection', 'boutique', 'clothing', 'designer', 'couture',
  'tailor', 'saree', 'fashion', 'textile', 'dulha', 'bridal', 'jewellers',
  'jewellery', 'jewelers', 'advisory', 'advisor', 'advisors', 'fund ', ' fund',
  'wealth', 'consultancy', 'consulting', 'associates', 'advocates', 'chambers',
  'law firm', 'legal', 'finance', 'financial', 'investments', 'venture',
  'capital', 'foundation', 'trust', 'ngo', 'charity', 'diagnostic', ' clinic',
  'clinic ', 'hospital', 'nursing home', 'dental', 'eyecare', 'enterprises',
  'services', 'store', 'shop', 'mart', 'supermarket', 'medical', 'pharma',
  'pharmacy', 'school', 'college', 'classes', 'tuition', 'hostel', 'pg ',
  'gymkhana', 'club house', 'ground', 'maidan', 'kridangan', 'football turf',
  'cricket ground', 'mandir', 'temple', 'masjid', 'church', 'vihar',
  'holiday', 'holidays', 'travel', 'travels', 'tour', 'tours', 'frame',
  'frames', 'branding', 'conclave', 'dynamic positioning', 'training centre',
  'training center', 'guest house', 'resturant service', 'hotel ', 'max',
  'wholesale', 'exhibition centre'
];

const GENERIC_WEAK_FOOD_PATTERNS = [
  'family restaurant', 'veg restaurant', 'pure veg', 'hotel ', 'fast food',
  'snacks corner', 'sweets', 'caterers', 'biryani', 'chinese foods',
  'juice centre', 'cold drinks', 'tea stall', 'dhaba', 'mess'
];

const LOW_INTENT_CHAIN_PATTERNS = [
  'mcdonald', 'domino', 'kfc', 'subway', 'burger king', 'pizza hut',
  'barbeque nation', 'bbq nation', 'monginis', 'ribbons and balloons',
  'cafe coffee day', 'café coffee day', 'ccd', 'mad over donuts',
  'belgian waffle', 'naturals ice cream', 'starbucks', 'barista', 'mccafé',
  'mccafe', 'coffee day express'
];

function hasAnyPattern(text: string, patterns: string[]) {
  return patterns.some(pattern => text.includes(pattern));
}

function isHighIntentHangoutPlace(name: string, cat: string, rating: number | null, reviewCount: number, googleTypes: string[] = []) {
  const normalized = `${name} ${googleTypes.join(' ')}`.toLowerCase();

  const hasStrongSignal = hasAnyPattern(normalized, STRONG_HANGOUT_NAME_PATTERNS);
  if (hasAnyPattern(normalized, LOW_INTENT_CHAIN_PATTERNS)) return false;
  if (hasAnyPattern(normalized, WEAK_OR_NON_HANGOUT_PATTERNS) && !hasStrongSignal) return false;
  const isHighlyReviewed = reviewCount >= 75;
  const isVeryHighlyRated = rating !== null && rating >= 4.3 && reviewCount >= 40;

  if (cat === 'RESTAURANT') {
    if (hasAnyPattern(normalized, GENERIC_WEAK_FOOD_PATTERNS) && !hasStrongSignal) return false;
    return hasStrongSignal || isHighlyReviewed || isVeryHighlyRated;
  }

  if (cat === 'PARK') {
    const scenicSignal = hasAnyPattern(normalized, ['promenade', 'beach', 'lake', 'fort', 'national park', 'nature park', 'waterfront', 'viewpoint', 'central park', 'jio world garden']);
    return scenicSignal && (reviewCount >= 25 || rating === null || rating >= 4.0);
  }

  if (cat === 'MALL') {
    return hasStrongSignal && reviewCount >= 100;
  }

  if (cat === 'CAFE' || cat === 'DESSERT') {
    return hasStrongSignal || isHighlyReviewed || isVeryHighlyRated;
  }

  return hasStrongSignal || isHighlyReviewed || isVeryHighlyRated;
}

function parseEventLocation(text: string) {
  const t = text.toLowerCase();
  if (t.includes('bandra')) return { lat: 19.0596, lng: 72.8295 };
  if (t.includes('andheri')) return { lat: 19.1136, lng: 72.8697 };
  if (t.includes('lower parel') || t.includes('parel')) return { lat: 19.0034, lng: 72.8276 };
  if (t.includes('worli')) return { lat: 19.0176, lng: 72.8179 };
  if (t.includes('juhu')) return { lat: 19.1075, lng: 72.8263 };
  if (t.includes('powai')) return { lat: 19.1176, lng: 72.9060 };
  if (t.includes('borivali')) return { lat: 19.2290, lng: 72.8570 };
  if (t.includes('vashi')) return { lat: 19.0745, lng: 72.9978 };
  if (t.includes('belapur')) return { lat: 19.0180, lng: 73.0392 };
  if (t.includes('thane')) return { lat: 19.2183, lng: 72.9781 };
  if (t.includes('dadar')) return { lat: 19.0178, lng: 72.8478 };
  return { lat: 19.0178, lng: 72.8478 };
}

async function discoverZonePlaces(db: D1Database, zoneName: string, lat: number, lng: number, radius: number, apiKey: string, onlyCategory?: string) {
  // Venue discovery is sourced through web imports, not Maps. Keep legacy function
  // signature for old callers, but fail closed before any external request.
  void db;
  void zoneName;
  void lat;
  void lng;
  void radius;
  void apiKey;
  void onlyCategory;
  return 0;

  /* legacy Maps discovery retained below for migration compatibility only
  // Perturb the search coordinates slightly (within 40% of search radius) to discover different places on each periodic run
  const maxOffsetDegrees = (radius * 0.4) / 111000;
  const angle = Math.random() * 2 * Math.PI;
  const distance = Math.random() * maxOffsetDegrees;
  const searchLat = lat + distance * Math.cos(angle);
  const searchLng = lng + distance * Math.sin(angle);

  const categoriesToSearch = onlyCategory
    ? DISCOVERY_CATEGORY_TYPES.filter(c => c.cat === onlyCategory.toUpperCase())
    : DISCOVERY_CATEGORY_TYPES;

  let discoveredCount = 0;
  let skippedExisting = 0;
  let skippedWeak = 0;
  let skippedQuality = 0;
  const seenPlaceIds = new Set<string>();

  for (const { type, cat } of categoriesToSearch) {
    const url = `https://maps.googleapis.com/maps/api/place/nearbysearch/json?location=${searchLat},${searchLng}&radius=${radius}&type=${type}&key=${apiKey}`;
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const data = await res.json() as any;
      const results = data?.results || [];

      for (const item of results.slice(0, 8)) {
        const placeId = item.place_id;
        if (!placeId || seenPlaceIds.has(placeId)) continue;
        seenPlaceIds.add(placeId);

        const name = item.name || 'Unknown Place';
        const address = item.vicinity || item.formatted_address || '';
        const placeLat = item.geometry?.location?.lat;
        const placeLng = item.geometry?.location?.lng;
        if (!placeLat || !placeLng) continue;

        const parsedRating = Number(item.rating || 0);
        const finalRating: number | null = parsedRating > 0 ? parsedRating : null;
        const finalReviewCount = Number(item.user_ratings_total || 0);

        const id = `GOOGLE_${placeId}`;

        // Skip if place already exists in database (fetch new places only)
        try {
          const existing = await db.prepare(`SELECT id FROM places WHERE id = ? LIMIT 1`).bind(id).first();
          if (existing) {
            skippedExisting++;
            continue;
          }
        } catch (e) {
          // Proceed if query fails for any reason
        }

        // Filter closed places
        const businessStatus = (item.business_status || '').toUpperCase();
        if (businessStatus.includes('CLOSED')) {
          continue;
        }

        // Quality Gate for Google Places. Unknown ratings are allowed only when the name/type is strongly hangout-coded.
        if (finalRating !== null && finalRating > 0 && finalReviewCount > 0 && (finalRating < 4.0 || finalReviewCount < 20)) {
          skippedQuality++;
          continue;
        }

        const nameLower = name.toLowerCase();
        const googleTypes = Array.isArray(item.types) ? item.types : [];
        if (!isHighIntentHangoutPlace(nameLower, cat, finalRating, finalReviewCount, googleTypes)) {
          skippedWeak++;
          continue;
        }

        let imageUrl: string | null = null;
        if (item.photos && item.photos.length > 0 && item.photos[0].photo_reference) {
          const photoRef = item.photos[0].photo_reference;
          imageUrl = `/api/places/photo?ref=${encodeURIComponent(photoRef)}`;
        }

        // Budget Calculations (supports both legacy numeric price_level and Places New string priceLevel + priceRange)
        const rawPl = item.priceLevel ?? item.price_level;
        const priceLevel =
          typeof rawPl === 'number'
            ? rawPl
            : rawPl === 'PRICE_LEVEL_FREE'
              ? 0
              : rawPl === 'PRICE_LEVEL_INEXPENSIVE'
                ? 1
                : rawPl === 'PRICE_LEVEL_MODERATE'
                  ? 2
                  : rawPl === 'PRICE_LEVEL_EXPENSIVE'
                    ? 3
                    : rawPl === 'PRICE_LEVEL_VERY_EXPENSIVE'
                      ? 4
                      : null;
        const isGastroBar =
          /&\s*bar\b|\bkitchen\s*&\s*bar\b|\bbar\s*(?:&|and)\s*kitchen\b|\bkitchen\s*(?:&|and)\s*bar\b|\brestro\b|\bgastropub\b|\btaproom\b|\bmicrobrewery\b|\bbrewery\b|\bskydeck\b|\blounge\b|\bdhaba\b/i.test(name) ||
          types.some((t: string) => ['bar', 'pub', 'night_club', 'wine_bar', 'cocktail_bar'].includes(String(t).toLowerCase()));
        const isPureDrinkBar = /\b(coffee\s*bar|espresso\s*bar|juice\s*bar|milkshake\s*bar|chai\s*bar|tea\s*bar)\b/i.test(name);
        if (cat === 'CAFE' && isGastroBar && !isPureDrinkBar) {
          cat = 'RESTAURANT';
        }
        let mandatoryCost = 0;
        let optionalCostMin = 0;
        let optionalCostMax = 0;
        const round25 = (n: number) => Math.max(0, Math.round(n / 25) * 25);
        const isFixedBuffet = /\b(barbeque\s*nation|bbq\s*nation|absolute\s*barbec?u?es|ab'?s|sigree|global\s*fusion|pirates\s*of\s*grill|flechazo)\b/i.test(name);
        const setFoodLeastComfort = (cMin: number, cMax: number) => {
          if (isFixedBuffet) {
            optionalCostMin = cMin;
            optionalCostMax = Math.max(cMin, cMax);
            return;
          }
          const maxOut = Math.max(cMax, Math.round(cMin * 1.20));
          const comfortMin = isGastroBar && cMin >= 500
            ? round25(Math.max(450, cMin * 0.82))
            : cMin >= 1400
              ? round25(Math.max(950, cMin * 0.80))
              : cat === 'DESSERT'
                ? round25(Math.max(125, cMin * 0.82))
                : cat === 'CAFE'
                  ? round25(Math.max(150, cMin * 0.82))
                  : round25(Math.max(200, cMin * 0.82));
          optionalCostMin = Math.min(comfortMin, maxOut);
          optionalCostMax = Math.max(optionalCostMin, maxOut);
        };

        const rangeStart = Number(item.priceRange?.startPrice?.units);
        const rangeEnd = Number(item.priceRange?.endPrice?.units);
        if (Number.isFinite(rangeStart) && rangeStart > 0 && ['CAFE', 'RESTAURANT', 'DESSERT'].includes(cat)) {
          mandatoryCost = 0;
          setFoodLeastComfort(Math.round(rangeStart), Number.isFinite(rangeEnd) && rangeEnd >= rangeStart ? Math.round(rangeEnd) : Math.round(rangeStart * 1.45));
        } else if (cat === 'CAFE') {
          mandatoryCost = 0;
          if (priceLevel === 4) setFoodLeastComfort(1500, 2800);
          else if (priceLevel === 3) setFoodLeastComfort(isGastroBar ? 950 : 600, isGastroBar ? 1550 : 950);
          else if (priceLevel === 2) setFoodLeastComfort(isGastroBar ? 750 : 350, isGastroBar ? 1200 : 650);
          else if (priceLevel === 1) setFoodLeastComfort(isGastroBar ? 550 : 200, isGastroBar ? 900 : 400);
          else setFoodLeastComfort(isGastroBar ? 800 : 300, isGastroBar ? 1350 : 600);
        } else if (cat === 'RESTAURANT') {
          mandatoryCost = 0;
          if (priceLevel === 4) setFoodLeastComfort(1500, 2800);
          else if (priceLevel === 3) setFoodLeastComfort(isGastroBar ? 950 : 650, isGastroBar ? 1550 : 1050);
          else if (priceLevel === 2) setFoodLeastComfort(isGastroBar ? 750 : 450, isGastroBar ? 1200 : 850);
          else if (priceLevel === 1) setFoodLeastComfort(isGastroBar ? 550 : 250, isGastroBar ? 900 : 500);
          else setFoodLeastComfort(isGastroBar ? 800 : 400, isGastroBar ? 1350 : 850);
        } else if (cat === 'DESSERT') {
          mandatoryCost = 0;
          if (priceLevel === 1) setFoodLeastComfort(150, 300);
          else if (priceLevel === 2) setFoodLeastComfort(250, 450);
          else if (priceLevel === 3) setFoodLeastComfort(350, 650);
          else if (priceLevel === 4) setFoodLeastComfort(1500, 2800);
          else setFoodLeastComfort(180, 400);
        } else if (cat === 'BOWLING') {
          mandatoryCost = 450;
          optionalCostMin = 0;
          optionalCostMax = 400;
        } else if (cat === 'ARCADE') {
          mandatoryCost = 200;
          optionalCostMin = 0;
          optionalCostMax = 450;
        } else if (cat === 'MUSEUM') {
          mandatoryCost = 150;
          optionalCostMin = 0;
          optionalCostMax = 100;
        } else if (cat === 'MALL') {
          mandatoryCost = 0;
          optionalCostMin = 100;
          optionalCostMax = 600;
        } else if (cat === 'PARK') {
          mandatoryCost = 0;
          optionalCostMin = 0;
          optionalCostMax = 0;
        } else if (cat === 'MOVIE') {
          mandatoryCost = 280;
          optionalCostMin = 0;
          optionalCostMax = 350;
        } else if (cat === 'SPORTS') {
          mandatoryCost = 250;
          optionalCostMin = 50;
          optionalCostMax = 450;
        }

        const now = new Date().toISOString();

        // Check for existing first_seen
        let firstSeen = now;
        try {
          const existing = await db.prepare(`SELECT first_seen FROM places WHERE id = ?`).bind(id).first<{ first_seen: string }>();
          if (existing?.first_seen) {
            firstSeen = existing.first_seen;
          }
        } catch (err) {
          // ignore
        }

        // Save to D1
        await db.prepare(
          `INSERT INTO places (
            id, name, address, lat, lng, rating, review_count, 
            source_name, source_place_id, last_verified, verified_at, 
            first_seen, business_status, image_url, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'GOOGLE', ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            address = excluded.address,
            lat = excluded.lat,
            lng = excluded.lng,
            rating = excluded.rating,
            review_count = excluded.review_count,
            last_verified = excluded.last_verified,
            verified_at = excluded.verified_at,
            business_status = excluded.business_status,
            image_url = COALESCE(excluded.image_url, places.image_url),
            updated_at = excluded.updated_at`
        ).bind(
          id, name, address, placeLat, placeLng, finalRating, finalReviewCount, 
          placeId, now, now, firstSeen, businessStatus, imageUrl, now, now
        ).run();

        // Save categories
        const catId1 = crypto.randomUUID();
        await db.prepare(
          `INSERT OR IGNORE INTO place_categories (id, place_id, category) VALUES (?, ?, ?)`
        ).bind(catId1, id, cat).run();

        // Classify
        let experienceType = 'OPTIONAL_STOP';
        if (['BOWLING', 'ARCADE', 'MUSEUM', 'POTTERY'].includes(cat)) {
          experienceType = 'PRIMARY_EXPERIENCE';
        } else if (['CAFE', 'RESTAURANT', 'DESSERT'].includes(cat)) {
          experienceType = 'FOOD_STOP';
        }
        const catId2 = crypto.randomUUID();
        await db.prepare(
          `INSERT OR IGNORE INTO place_categories (id, place_id, category) VALUES (?, ?, ?)`
        ).bind(catId2, id, experienceType).run();

        // Save costs
        await db.prepare(
          `INSERT OR REPLACE INTO place_costs (place_id, mandatory_cost, optional_cost_min, optional_cost_max)
           VALUES (?, ?, ?, ?)`
        ).bind(id, mandatoryCost, optionalCostMin, optionalCostMax).run();

        // Save scores
        const popularity = finalRating === null ? 0.5 : finalRating / 5.0;
        const budgetFriendliness = Math.max(0.0, Math.min(1.0, 1.0 - (mandatoryCost / 1500)));
        const conversationScoreVal = (CONVERSATION_SCORES_WORKER[cat] || 5) / 10.0;

        const groupSuitability = ['CAFE', 'RESTAURANT', 'BOWLING', 'ARCADE', 'MOVIE', 'SPORTS'].includes(cat) ? 0.8 : 0.5;
        const dateSuitability = ['CAFE', 'PARK', 'RESTAURANT', 'DESSERT', 'MOVIE'].includes(cat) ? 0.9 : 0.5;
        const friendsSuitability = ['BOWLING', 'ARCADE', 'CAFE', 'SPORTS', 'ESCAPE_ROOM'].includes(cat) ? 0.9 : 0.5;
        const familySuitability = ['MUSEUM', 'PARK', 'RESTAURANT', 'MOVIE', 'MALL'].includes(cat) ? 0.9 : 0.5;
        const weatherSuitability = ['PARK'].includes(cat) ? 0.6 : 1.0;
        const uniqueness = ['MUSEUM', 'ESCAPE_ROOM'].includes(cat) ? 0.8 : 0.5;
        const experienceScore = 0.8;
        const overall = (popularity + conversationScoreVal + experienceScore) / 3.0;

        await db.prepare(
          `INSERT OR REPLACE INTO place_scores (
            place_id, popularity, budget_friendliness, conversation, group_suitability,
            date_suitability, friends_suitability, family_suitability, weather_suitability,
            uniqueness, experience_score, overall
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          id, popularity, budgetFriendliness, conversationScoreVal, groupSuitability,
          dateSuitability, friendsSuitability, familySuitability, weatherSuitability,
          uniqueness, experienceScore, overall
        ).run();

        discoveredCount++;
      }
    } catch (err) {
      console.error(`Error discovering ${type} in ${zoneName}:`, err);
    }
  }

  console.log(`[DISCOVERY] ${zoneName}${onlyCategory ? `/${onlyCategory}` : ''}: inserted=${discoveredCount}, existing=${skippedExisting}, weak=${skippedWeak}, low_quality=${skippedQuality}`);
  return discoveredCount; */
}

function simpleHash(str: string): string {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return Math.abs(hash).toString(36);
}

async function rebuildFeaturedExperiences(db: D1Database) {
  console.log('Rebuilding featured experiences (top 50 active events)...');
  const now = new Date().toISOString();
  await db.batch([
    db.prepare(`DELETE FROM featured_experiences`),
    db.prepare(
      `INSERT INTO featured_experiences (id, experience_id, score, created_at, updated_at)
       SELECT 'feat_' || id, id, trending_score, ?, ?
       FROM experiences
       WHERE is_active = 1
       ORDER BY trending_score DESC
       LIMIT 50`
    ).bind(now, now),
  ]);
  console.log('Featured experiences rebuilt.');
}

async function discoverExperiences(db: D1Database, tavilyApiKey?: string) {
  const categories = ['CONCERT', 'WORKSHOP', 'POTTERY', 'PAINTING', 'COMIC_CON', 'ANIME_EVENT', 'STANDUP_COMEDY', 'ART_EXHIBITION'];
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO experience_sources (id, name, reliability_weight) VALUES ('BOOKMYSHOW', 'BookMyShow', 1.0)`),
    db.prepare(`INSERT OR IGNORE INTO experience_sources (id, name, reliability_weight) VALUES ('TAVILY', 'Tavily Search', 1.0)`),
    ...categories.map((cat) => db.prepare(`INSERT OR IGNORE INTO experience_categories (id, name) VALUES (?, ?)`).bind(cat, cat)),
  ]);

  let added = 0;
  const nowTime = new Date().toISOString();
  const nextMonthTime = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  // Query Tavily Search API concurrently across categories with strict 8s timeouts
  if (tavilyApiKey) {
    console.log('Tavily Search API key detected. Fetching live experiences...');
    const searchQueries = [
      { query: 'upcoming workshops in Mumbai', cat: 'WORKSHOP' },
      { query: 'upcoming pottery classes in Mumbai', cat: 'POTTERY' },
      { query: 'upcoming painting classes in Mumbai', cat: 'PAINTING' },
      { query: 'upcoming comic cons in Mumbai', cat: 'COMIC_CON' },
      { query: 'upcoming anime events in Mumbai', cat: 'ANIME_EVENT' },
      { query: 'upcoming standup comedy shows in Mumbai', cat: 'STANDUP_COMEDY' },
      { query: 'upcoming art exhibitions in Mumbai', cat: 'ART_EXHIBITION' },
      { query: 'upcoming concerts in Mumbai', cat: 'CONCERT' }
    ];

    const settled = await Promise.allSettled(
      searchQueries.map(async (item) => {
        const response = await fetch('https://api.tavily.com/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            api_key: tavilyApiKey,
            query: item.query,
            search_depth: 'advanced',
            max_results: 5,
          }),
          signal: AbortSignal.timeout(8_000),
        });
        if (!response.ok) return [];
        const searchData = (await response.json()) as any;
        return (searchData?.results || []).map((res: any) => ({ res, cat: item.cat }));
      })
    );

    const parsedItems: Array<{
      id: string;
      title: string;
      description: string;
      cat: string;
      lat: number;
      lng: number;
      price: number;
      url: string;
    }> = [];
    for (const outcome of settled) {
      if (outcome.status !== 'fulfilled') continue;
      for (const { res, cat } of outcome.value) {
        const title = res.title || 'Special Mumbai Event';
        const description = res.content || 'Enjoy an exciting event in Mumbai.';
        const url = res.url || 'https://www.google.com/search?q=' + encodeURIComponent(title);
        const { lat, lng } = parseEventLocation(title + ' ' + description);
        const id = 'exp_' + simpleHash(url);
        let price = 500;
        const priceMatch = description.match(/(?:rs\.?|inr|₹)\s*(\d+)/i);
        if (priceMatch) price = parseInt(priceMatch[1], 10);
        parsedItems.push({ id, title, description, cat, lat, lng, price, url });
      }
    }

    if (parsedItems.length > 0) {
      const uniqueIds = Array.from(new Set(parsedItems.map((p) => p.id)));
      const firstSeenMap = new Map<string, string>();
      try {
        const existingRes = await db
          .prepare(`SELECT id, first_seen FROM experiences WHERE id IN (${uniqueIds.map(() => '?').join(', ')})`)
          .bind(...uniqueIds)
          .all<{ id: string; first_seen: string }>();
        for (const r of existingRes.results || []) {
          if (r.first_seen) firstSeenMap.set(r.id, r.first_seen);
        }
      } catch { }

      const upsertStmts = parsedItems.map((item) => {
        const firstSeen = firstSeenMap.get(item.id) || nowTime;
        const daysSinceDiscovery = Math.max(0, (Date.now() - new Date(firstSeen).getTime()) / (1000 * 60 * 60 * 24));
        const freshness = Math.exp(-daysSinceDiscovery / 14);
        const trendingScore = 100 * freshness * 0.8;
        return db.prepare(
          `INSERT OR REPLACE INTO experiences (
            id, title, description, category, city, latitude, longitude,
            start_date, end_date, ticket_price, source, source_url, image_url,
            rating, popularity_score, is_recurring, is_active, trending_score, first_seen, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'Mumbai', ?, ?, ?, ?, ?, 'TAVILY', ?, ?, NULL, 0.8, 1, 1, ?, ?, ?, ?)`
        ).bind(
          item.id, item.title, item.description, item.cat, item.lat, item.lng,
          nowTime, nextMonthTime, item.price, item.url,
          'https://images.unsplash.com/photo-1543157145-f78c636d023d?w=500',
          trendingScore, firstSeen, nowTime, nowTime
        );
      });
      await db.batch(upsertStmts);
      added += upsertStmts.length;
    }
  }

  // 3. Inactivate stale/expired events
  try {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    await db.prepare(`UPDATE experiences SET is_active = 0 WHERE is_active = 1 AND updated_at < ?`).bind(thirtyDaysAgo).run();
    const todayStr = mumbaiDateString();
    await db.prepare(`UPDATE experiences SET is_active = 0 WHERE is_active = 1 AND end_date < ?`).bind(todayStr).run();
  } catch (err) {
    console.error('Error inactivating events:', err);
  }

  // 4. Rebuild featured experiences (Top 50)
  try {
    await rebuildFeaturedExperiences(db);
  } catch (err) {
    console.error('Error rebuilding featured experiences:', err);
  }

  return added;
}

async function handleAdminDiscoverZone(request: Request, env: Env) {
  void request;
  return json({
    success: false,
    error: { code: 'WEB_CATALOG_ONLY', message: 'Venue discovery uses sourced web imports; Maps discovery is disabled.' },
  }, { status: 410, headers: corsHeaders(env) });

  /* legacy admin route retained for API compatibility
  const body = await readJson<{ zoneName: string }>(request);
  const zoneName = body.zoneName;
  if (!zoneName) {
    return json({ success: false, error: { message: 'Missing zoneName' } }, { status: 400, headers: corsHeaders(env) });
  }

  const zone = DISCOVERY_ZONES.find(z => z.name.toLowerCase() === zoneName.toLowerCase());
  if (!zone) {
    return json({ success: false, error: { message: `Zone ${zoneName} not supported` } }, { status: 400, headers: corsHeaders(env) });
  }

  const apiKey = env.GOOGLE_MAPS_API_KEY || env.OLA_MAPS_API_KEY || '';
  if (!apiKey) {
    return json({ success: false, error: { message: 'GOOGLE_MAPS_API_KEY not configured on worker' } }, { status: 500, headers: corsHeaders(env) });
  }

  const count = await discoverZonePlaces(env.DB, zone.name, zone.lat, zone.lng, zone.radius, apiKey);
  return json({ success: true, count }, { headers: corsHeaders(env) }); */
}

async function handleAdminDiscoverExperiences(request: Request, env: Env) {
  void request;
  return json({
    success: false,
    error: { code: 'WEB_CATALOG_ONLY', message: 'Experiences require named, dated, source-backed imports; automated discovery is disabled.' },
  }, { status: 410, headers: corsHeaders(env) });
}

async function handleAdminCuratePlace(request: Request, env: Env, placeId: string) {
  const body = await readJson<{
    isFeatured?: boolean | number;
    isHidden?: boolean | number;
    boostFactor?: number;
  }>(request);

  const existing = await env.DB.prepare(`SELECT id FROM places WHERE id = ?`).bind(placeId).first();
  if (!existing) {
    return json({ success: false, error: { message: 'Place not found' } }, { status: 404, headers: corsHeaders(env) });
  }

  const isFeaturedVal = body.isFeatured === true || body.isFeatured === 1 ? 1 : 0;
  const isHiddenVal = body.isHidden === true || body.isHidden === 1 ? 1 : 0;
  const boostFactorVal = typeof body.boostFactor === 'number' ? body.boostFactor : 1.0;

  await env.DB.prepare(
    `UPDATE places
     SET is_featured = ?, is_hidden = ?, boost_factor = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).bind(isFeaturedVal, isHiddenVal, boostFactorVal, placeId).run();

  clearAdminPlacesMemoryCache();
  return json({ success: true }, { headers: corsHeaders(env) });
}

let zonesListMemoryCache: { expiresAt: number; zones: Array<{ name: string; centerLat: number; centerLng: number }> } | null = null;
const ZONES_LIST_CACHE_MS = 300_000;

async function getAdminPlacesWorker(request: Request, env: Env) {
  const url = new URL(request.url);
  const hasPageParam = url.searchParams.has('page') || url.searchParams.has('pageSize') || url.searchParams.has('q') || url.searchParams.has('category') || url.searchParams.has('visibility') || url.searchParams.has('sort');
  const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const pageSize = hasPageParam
    ? Math.max(1, Math.min(200, parseInt(url.searchParams.get('pageSize') || '50', 10) || 50))
    : 10000;
  const searchQ = (url.searchParams.get('q') || '').trim().toLowerCase();
  const categoryFilter = (url.searchParams.get('category') || '').trim().toUpperCase();
  const visibilityFilter = (url.searchParams.get('visibility') || 'ALL').trim().toUpperCase();
  const sortField = (url.searchParams.get('sort') || 'name').trim();
  const sortOrder = url.searchParams.get('sortOrder') === 'desc' ? 'desc' : 'asc';

  let zonesList: Array<{ name: string; centerLat: number; centerLng: number }> = [];
  if (zonesListMemoryCache && zonesListMemoryCache.expiresAt > Date.now()) {
    zonesList = zonesListMemoryCache.zones;
  } else {
    try {
      const zonesResult = await env.DB.prepare(`SELECT name, center_lat AS centerLat, center_lng AS centerLng FROM zones`).all<any>();
      zonesList = (zonesResult.results || []).filter((z: any) => z.centerLat && z.centerLng);
      zonesListMemoryCache = { expiresAt: Date.now() + ZONES_LIST_CACHE_MS, zones: zonesList };
    } catch (err) {
      console.error('Error fetching zones in worker:', err);
    }
  }

  const COS_LAT_SQ = 0.894;

  // Use true SQL WHERE + ORDER BY + LIMIT/OFFSET when paginated so D1 only reads ~50 rows
  if (hasPageParam) {
    const conditions: string[] = [];
    const bindings: any[] = [];

    if (searchQ) {
      const likePattern = `%${searchQ}%`;
      const matchedZones = zonesList.filter((z) => z.name.toLowerCase().includes(searchQ));
      if (matchedZones.length > 0 && matchedZones.length <= 5) {
        const zoneSql = matchedZones.map(() => '(p.lat BETWEEN ? AND ? AND p.lng BETWEEN ? AND ?)').join(' OR ');
        conditions.push(`(LOWER(p.name) LIKE ? OR LOWER(COALESCE(p.address, '')) LIKE ? OR ${zoneSql})`);
        bindings.push(likePattern, likePattern);
        for (const z of matchedZones) {
          bindings.push(z.centerLat - 0.045, z.centerLat + 0.045, z.centerLng - 0.045, z.centerLng + 0.045);
        }
      } else {
        conditions.push(`(LOWER(p.name) LIKE ? OR LOWER(COALESCE(p.address, '')) LIKE ?)`);
        bindings.push(likePattern, likePattern);
      }
    }
    if (categoryFilter && categoryFilter !== 'ALL') {
      conditions.push(`EXISTS (SELECT 1 FROM place_categories pc_f WHERE pc_f.place_id = p.id AND UPPER(pc_f.category) = ?)`);
      bindings.push(categoryFilter);
    }
    if (visibilityFilter === 'HIDDEN') {
      conditions.push(`p.is_hidden = 1`);
    } else if (visibilityFilter === 'VISIBLE') {
      conditions.push(`p.is_hidden = 0`);
    } else if (visibilityFilter === 'FEATURED') {
      conditions.push(`p.is_featured = 1`);
    } else if (visibilityFilter === 'REVIEWED') {
      conditions.push(`p.is_hidden = 0 AND COALESCE(p.rating, 0) > 0 AND COALESCE(p.review_count, 0) > 0`);
    } else if (visibilityFilter === 'UNRATED') {
      conditions.push(`p.is_hidden = 0 AND (p.rating IS NULL OR p.rating <= 0 OR p.review_count IS NULL OR p.review_count = 0)`);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const orderDir = sortOrder === 'desc' ? 'DESC' : 'ASC';
    const orderSql =
      sortField === 'rating'
        ? `CASE WHEN p.rating IS NULL OR p.rating <= 0 THEN 1 ELSE 0 END ASC, p.rating ${orderDir}, COALESCE(p.review_count, 0) DESC, p.name COLLATE NOCASE ASC`
        : sortField === 'reviews'
          ? `CASE WHEN p.review_count IS NULL OR p.review_count <= 0 THEN 1 ELSE 0 END ASC, p.review_count ${orderDir}, p.name COLLATE NOCASE ASC`
          : sortField === 'overall'
            ? `COALESCE(s.overall, 0) ${orderDir}, p.name COLLATE NOCASE ASC`
            : sortField === 'mandatoryCost'
              ? `COALESCE(c.mandatory_cost, 0) ${orderDir}, p.name COLLATE NOCASE ASC`
              : `p.name COLLATE NOCASE ${orderDir}`;

    const countRow = await env.DB.prepare(`SELECT COUNT(*) AS total FROM places p ${whereSql}`).bind(...bindings).first<{ total: number }>();
    const total = Number(countRow?.total ?? 0);
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * pageSize;

    const rowsRes = await env.DB.prepare(
      `SELECT
        p.id, p.name, p.address, p.lat, p.lng, p.rating, p.review_count AS reviewCount,
        p.is_featured AS isFeatured, p.is_hidden AS isHidden, p.boost_factor AS boostFactor,
        p.image_url AS imageUrl,
        c.mandatory_cost AS mandatoryCost, c.optional_cost_min AS optionalCostMin, c.optional_cost_max AS optionalCostMax,
        s.popularity, s.budget_friendliness AS budgetFriendliness, s.overall,
        (SELECT group_concat(pc3.category, ', ') FROM place_categories pc3 WHERE pc3.place_id = p.id) AS categories
       FROM places p
       LEFT JOIN place_costs c ON c.place_id = p.id
       LEFT JOIN place_scores s ON s.place_id = p.id
       ${whereSql}
       ORDER BY ${orderSql}
       LIMIT ? OFFSET ?`
    ).bind(...bindings, pageSize, offset).all<any>();

    const pagedData = (rowsRes.results || []).map((r: any) => {
      let zoneName = 'Mumbai';
      let minDistSq = Infinity;
      for (const z of zonesList) {
        const dLat = r.lat - z.centerLat;
        const dLng = r.lng - z.centerLng;
        const dSq = dLat * dLat + dLng * dLng * COS_LAT_SQ;
        if (dSq < minDistSq) {
          minDistSq = dSq;
          zoneName = z.name;
        }
      }
      return {
        ...r,
        imageUrl: r.imageUrl || getCategoryImageUrl(r.categories, r.name),
        zoneName,
        isFeatured: r.isFeatured === 1 || r.isFeatured === true ? 1 : 0,
        isHidden: r.isHidden === 1 || r.isHidden === true ? 1 : 0,
        boostFactor: typeof r.boostFactor === 'number' ? r.boostFactor : 1.0,
      };
    });

    return json(
      {
        success: true,
        data: pagedData,
        meta: { total, page: safePage, pageSize, totalPages },
      },
      {
        headers: {
          ...corsHeaders(env),
          'Cache-Control': 'private, max-age=15, stale-while-revalidate=30',
        },
      }
    );
  }

  let allPlaces: any[] | null = null;
  const cachedFull = adminPlacesMemoryCache.get('__full__');
  if (cachedFull && cachedFull.expiresAt > Date.now()) {
    allPlaces = JSON.parse(cachedFull.body);
  }

  if (!allPlaces) {
    const query = `
      WITH category_rollup AS (
        SELECT place_id, group_concat(category, ', ') AS categories
        FROM place_categories
        GROUP BY place_id
      )
      SELECT 
        p.id, p.name, p.address, p.lat, p.lng, p.rating, p.review_count AS reviewCount, 
        p.is_featured AS isFeatured, p.is_hidden AS isHidden, p.boost_factor AS boostFactor,
        p.image_url AS imageUrl,
        c.mandatory_cost AS mandatoryCost, c.optional_cost_min AS optionalCostMin, c.optional_cost_max AS optionalCostMax,
        s.popularity, s.budget_friendliness AS budgetFriendliness, s.overall,
        cr.categories
      FROM places p
      LEFT JOIN place_costs c ON c.place_id = p.id
      LEFT JOIN place_scores s ON s.place_id = p.id
      LEFT JOIN category_rollup cr ON cr.place_id = p.id
      ORDER BY p.name COLLATE NOCASE ASC
    `;
    const result = await env.DB.prepare(query).all();

    allPlaces = (result.results || []).map((r: any) => {
      let zoneName = 'Mumbai';
      let minDistSq = Infinity;
      for (const z of zonesList) {
        const dLat = r.lat - z.centerLat;
        const dLng = r.lng - z.centerLng;
        const dSq = dLat * dLat + dLng * dLng * COS_LAT_SQ;
        if (dSq < minDistSq) {
          minDistSq = dSq;
          zoneName = z.name;
        }
      }

      return {
        ...r,
        imageUrl: r.imageUrl || getCategoryImageUrl(r.categories, r.name),
        zoneName,
        isFeatured: r.isFeatured === 1 || r.isFeatured === true ? 1 : 0,
        isHidden: r.isHidden === 1 || r.isHidden === true ? 1 : 0,
        boostFactor: typeof r.boostFactor === 'number' ? r.boostFactor : 1.0,
      };
    });

    adminPlacesMemoryCache.set('__full__', {
      body: JSON.stringify(allPlaces),
      expiresAt: Date.now() + ADMIN_PLACES_MEMORY_CACHE_MS,
    });
  }

  let filtered = allPlaces;
  if (searchQ) {
    filtered = filtered.filter((p) =>
      String(p.name || '').toLowerCase().includes(searchQ) ||
      String(p.address || '').toLowerCase().includes(searchQ) ||
      String(p.zoneName || '').toLowerCase().includes(searchQ)
    );
  }
  if (categoryFilter && categoryFilter !== 'ALL') {
    filtered = filtered.filter((p) =>
      String(p.categories || '').toUpperCase().split(',').map((s) => s.trim()).includes(categoryFilter)
    );
  }
  if (visibilityFilter === 'HIDDEN') {
    filtered = filtered.filter((p) => p.isHidden === 1);
  } else if (visibilityFilter === 'VISIBLE') {
    filtered = filtered.filter((p) => p.isHidden === 0);
  } else if (visibilityFilter === 'FEATURED') {
    filtered = filtered.filter((p) => p.isFeatured === 1);
  }

  if (sortField === 'rating') {
    filtered = [...filtered].sort((a, b) => (b.rating || 0) - (a.rating || 0));
  } else if (sortField === 'reviews') {
    filtered = [...filtered].sort((a, b) => (b.reviewCount || 0) - (a.reviewCount || 0));
  } else if (sortField === 'overall') {
    filtered = [...filtered].sort((a, b) => (b.overall || 0) - (a.overall || 0));
  }

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;
  const pagedData = filtered.slice(start, start + pageSize);

  return json(
    {
      success: true,
      data: pagedData,
      meta: { total, page: safePage, pageSize, totalPages },
    },
    {
      headers: {
        ...corsHeaders(env),
        'Cache-Control': 'private, max-age=15, stale-while-revalidate=30',
      },
    }
  );
}

async function handleAddPlace(request: Request, env: Env) {
  const body = await readJson<any>(request);
  const placeId = body.id || uuid();
  const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : 'Unknown Place';
  const address = typeof body.address === 'string' ? body.address : '';
  const lat = Number(body.lat);
  const lng = Number(body.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !isWithinMumbaiRegion(lat, lng)) {
    return json({ success: false, error: { code: 'VALIDATION', message: 'Valid lat/lng within Mumbai region required.' } }, { status: 400, headers: corsHeaders(env) });
  }
  const finiteOr = (val: unknown, fallback: number | null) => {
    if (val === null || val === undefined || val === '') return fallback;
    const num = Number(val);
    return Number.isFinite(num) ? num : fallback;
  };
  const rating = finiteOr(body.rating, null);
  const reviewCount = Math.max(0, Math.round(finiteOr(body.reviewCount, 0) ?? 0));
  const isFeaturedVal = body.isFeatured === true || body.isFeatured === 1 ? 1 : 0;
  const isHiddenVal = body.isHidden === true || body.isHidden === 1 ? 1 : 0;
  const boostFactorVal = finiteOr(body.boostFactor, 1.0) ?? 1.0;
  const now = new Date().toISOString();

  const mandatoryCost = finiteOr(body.mandatoryCost, 0) ?? 0;
  const optionalCostMin = finiteOr(body.optionalCostMin, 0) ?? 0;
  const optionalCostMax = finiteOr(body.optionalCostMax, 0) ?? 0;

  const popularity = finiteOr(body.popularity, 0) ?? 0;
  const budgetFriendliness = finiteOr(body.budgetFriendliness, 0) ?? 0;
  const conversation = finiteOr(body.conversation, 0) ?? 0;
  const groupSuitability = finiteOr(body.groupSuitability, 0) ?? 0;
  const dateSuitability = finiteOr(body.dateSuitability, 0) ?? 0;
  const friendsSuitability = finiteOr(body.friendsSuitability, 0) ?? 0;
  const familySuitability = finiteOr(body.familySuitability, 0) ?? 0;
  const weatherSuitability = finiteOr(body.weatherSuitability, 0) ?? 0;
  const uniqueness = finiteOr(body.uniqueness, 0) ?? 0;
  const experienceScore = finiteOr(body.experienceScore, 0) ?? 0;
  const overall = finiteOr(body.overall, 0) ?? 0;

  const statements = [
    env.DB.prepare(
      `INSERT INTO places (id, name, address, lat, lng, rating, review_count, source_name, source_place_id, last_verified, verified_at, is_featured, is_hidden, boost_factor, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'MANUAL', ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(placeId, name, address, lat, lng, rating, reviewCount, placeId, now, now, isFeaturedVal, isHiddenVal, boostFactorVal, now, now),

    env.DB.prepare(
      `INSERT OR REPLACE INTO place_costs (place_id, mandatory_cost, optional_cost_min, optional_cost_max)
       VALUES (?, ?, ?, ?)`
    ).bind(placeId, mandatoryCost, optionalCostMin, optionalCostMax),

    env.DB.prepare(
      `INSERT OR REPLACE INTO place_scores (
        place_id, popularity, budget_friendliness, conversation, group_suitability,
        date_suitability, friends_suitability, family_suitability, weather_suitability,
        uniqueness, experience_score, overall
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      placeId, popularity, budgetFriendliness, conversation, groupSuitability,
      dateSuitability, friendsSuitability, familySuitability, weatherSuitability,
      uniqueness, experienceScore, overall
    )
  ];

  // Categories
  const categories = Array.isArray(body.categories) ? body.categories : (typeof body.categories === 'string' ? body.categories.split(',').map((c: string) => c.trim()) : []);
  for (const cat of categories) {
    if (cat) {
      statements.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO place_categories (id, place_id, category) VALUES (?, ?, ?)`
        ).bind(uuid(), placeId, cat.toUpperCase())
      );
    }
  }

  await env.DB.batch(statements);
  clearAdminPlacesMemoryCache();
  return json({ success: true, id: placeId }, { headers: corsHeaders(env) });
}

async function handleUpdatePlace(request: Request, env: Env, placeId: string) {
  const body = await readJson<any>(request);
  const existing = await env.DB.prepare(`SELECT id FROM places WHERE id = ?`).bind(placeId).first();
  if (!existing) {
    return json({ success: false, error: { message: 'Place not found' } }, { status: 404, headers: corsHeaders(env) });
  }

  const optNum = (v: unknown) => {
    if (v === undefined) return undefined;
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error('INVALID_NUMBER');
    return n;
  };
  let lat: number | undefined;
  let lng: number | undefined;
  let rating: number | null | undefined;
  let reviewCount: number | undefined;
  let boostFactorVal: number | undefined;
  let mandatoryCost: number | undefined;
  let optionalCostMin: number | undefined;
  let optionalCostMax: number | undefined;
  let popularity: number | undefined;
  let budgetFriendliness: number | undefined;
  let conversation: number | undefined;
  let groupSuitability: number | undefined;
  let dateSuitability: number | undefined;
  let friendsSuitability: number | undefined;
  let familySuitability: number | undefined;
  let weatherSuitability: number | undefined;
  let uniqueness: number | undefined;
  let experienceScore: number | undefined;
  let overall: number | undefined;
  try {
    lat = optNum(body.lat);
    lng = optNum(body.lng);
    if (lat !== undefined && (lat < 18.8 || lat > 19.5)) throw new Error('INVALID_NUMBER');
    if (lng !== undefined && (lng < 72.6 || lng > 73.3)) throw new Error('INVALID_NUMBER');
    rating = body.rating === null ? null : optNum(body.rating);
    reviewCount = optNum(body.reviewCount);
    boostFactorVal = optNum(body.boostFactor);
    mandatoryCost = optNum(body.mandatoryCost);
    optionalCostMin = optNum(body.optionalCostMin);
    optionalCostMax = optNum(body.optionalCostMax);
    popularity = optNum(body.popularity);
    budgetFriendliness = optNum(body.budgetFriendliness);
    conversation = optNum(body.conversation);
    groupSuitability = optNum(body.groupSuitability);
    dateSuitability = optNum(body.dateSuitability);
    friendsSuitability = optNum(body.friendsSuitability);
    familySuitability = optNum(body.familySuitability);
    weatherSuitability = optNum(body.weatherSuitability);
    uniqueness = optNum(body.uniqueness);
    experienceScore = optNum(body.experienceScore);
    overall = optNum(body.overall);
  } catch {
    return json({ success: false, error: { code: 'VALIDATION', message: 'Invalid numeric field value.' } }, { status: 400, headers: corsHeaders(env) });
  }
  const name = body.name;
  const address = body.address;
  const isFeaturedVal = body.isFeatured !== undefined ? (body.isFeatured === true || body.isFeatured === 1 ? 1 : 0) : undefined;
  const isHiddenVal = body.isHidden !== undefined ? (body.isHidden === true || body.isHidden === 1 ? 1 : 0) : undefined;

  const statements = [];

  // Update places fields
  let placesUpdate = 'UPDATE places SET updated_at = CURRENT_TIMESTAMP';
  const placesParams = [];
  if (name !== undefined) { placesUpdate += ', name = ?'; placesParams.push(name); }
  if (address !== undefined) { placesUpdate += ', address = ?'; placesParams.push(address); }
  if (lat !== undefined) { placesUpdate += ', lat = ?'; placesParams.push(lat); }
  if (lng !== undefined) { placesUpdate += ', lng = ?'; placesParams.push(lng); }
  if (rating !== undefined) { placesUpdate += ', rating = ?'; placesParams.push(rating); }
  if (reviewCount !== undefined) { placesUpdate += ', review_count = ?'; placesParams.push(reviewCount); }
  if (isFeaturedVal !== undefined) { placesUpdate += ', is_featured = ?'; placesParams.push(isFeaturedVal); }
  if (isHiddenVal !== undefined) { placesUpdate += ', is_hidden = ?'; placesParams.push(isHiddenVal); }
  if (boostFactorVal !== undefined) { placesUpdate += ', boost_factor = ?'; placesParams.push(boostFactorVal); }
  placesUpdate += ' WHERE id = ?';
  placesParams.push(placeId);
  statements.push(env.DB.prepare(placesUpdate).bind(...placesParams));

  // Update costs
  let costsUpdate = 'UPDATE place_costs SET place_id = place_id';
  const costsParams = [];
  if (mandatoryCost !== undefined) { costsUpdate += ', mandatory_cost = ?'; costsParams.push(mandatoryCost); }
  if (optionalCostMin !== undefined) { costsUpdate += ', optional_cost_min = ?'; costsParams.push(optionalCostMin); }
  if (optionalCostMax !== undefined) { costsUpdate += ', optional_cost_max = ?'; costsParams.push(optionalCostMax); }
  costsUpdate += ' WHERE place_id = ?';
  costsParams.push(placeId);
  statements.push(env.DB.prepare(costsUpdate).bind(...costsParams));

  // Update scores
  let scoresUpdate = 'UPDATE place_scores SET place_id = place_id';
  const scoresParams = [];
  if (popularity !== undefined) { scoresUpdate += ', popularity = ?'; scoresParams.push(popularity); }
  if (budgetFriendliness !== undefined) { scoresUpdate += ', budget_friendliness = ?'; scoresParams.push(budgetFriendliness); }
  if (conversation !== undefined) { scoresUpdate += ', conversation = ?'; scoresParams.push(conversation); }
  if (groupSuitability !== undefined) { scoresUpdate += ', group_suitability = ?'; scoresParams.push(groupSuitability); }
  if (dateSuitability !== undefined) { scoresUpdate += ', date_suitability = ?'; scoresParams.push(dateSuitability); }
  if (friendsSuitability !== undefined) { scoresUpdate += ', friends_suitability = ?'; scoresParams.push(friendsSuitability); }
  if (familySuitability !== undefined) { scoresUpdate += ', family_suitability = ?'; scoresParams.push(familySuitability); }
  if (weatherSuitability !== undefined) { scoresUpdate += ', weather_suitability = ?'; scoresParams.push(weatherSuitability); }
  if (uniqueness !== undefined) { scoresUpdate += ', uniqueness = ?'; scoresParams.push(uniqueness); }
  if (experienceScore !== undefined) { scoresUpdate += ', experience_score = ?'; scoresParams.push(experienceScore); }
  if (overall !== undefined) { scoresUpdate += ', overall = ?'; scoresParams.push(overall); }
  scoresUpdate += ' WHERE place_id = ?';
  scoresParams.push(placeId);
  statements.push(env.DB.prepare(scoresUpdate).bind(...scoresParams));

  // Update categories if provided
  if (body.categories !== undefined) {
    statements.push(env.DB.prepare(`DELETE FROM place_categories WHERE place_id = ?`).bind(placeId));
    const categories = Array.isArray(body.categories) ? body.categories : (typeof body.categories === 'string' ? body.categories.split(',').map((c: string) => c.trim()) : []);
    for (const cat of categories) {
      if (cat) {
        statements.push(
          env.DB.prepare(
            `INSERT OR IGNORE INTO place_categories (id, place_id, category) VALUES (?, ?, ?)`
          ).bind(uuid(), placeId, cat.toUpperCase())
        );
      }
    }
  }

  await env.DB.batch(statements);
  clearAdminPlacesMemoryCache();
  return json({ success: true }, { headers: corsHeaders(env) });
}

async function handleDeletePlace(request: Request, env: Env, placeId: string) {
  const existing = await env.DB.prepare(`SELECT id FROM places WHERE id = ?`).bind(placeId).first();
  if (!existing) {
    return json({ success: false, error: { message: 'Place not found' } }, { status: 404, headers: corsHeaders(env) });
  }

  const statements = [
    env.DB.prepare(`DELETE FROM place_categories WHERE place_id = ?`).bind(placeId),
    env.DB.prepare(`DELETE FROM place_costs WHERE place_id = ?`).bind(placeId),
    env.DB.prepare(`DELETE FROM place_scores WHERE place_id = ?`).bind(placeId),
    env.DB.prepare(`DELETE FROM ranking_metrics WHERE place_id = ?`).bind(placeId),
    env.DB.prepare(`DELETE FROM places WHERE id = ?`).bind(placeId)
  ];

  await env.DB.batch(statements);
  clearAdminPlacesMemoryCache();
  return json({ success: true }, { headers: corsHeaders(env) });
}

async function health(env: Env) {
  await env.DB.prepare(`SELECT id FROM users LIMIT 1`).first();
  return json(
    { ok: true, database: { reachable: true, driver: 'd1-binding' } },
    { headers: { ...corsHeaders(env), 'Cache-Control': 'public, max-age=10' } }
  );
}

export default {
  async fetch(request: Request, env: Env, ctx?: WorkerExecutionContext) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders(env) });
    }

    const reqStart = performance.now();
    const url = new URL(request.url);
    const finalize = (res: Response) => {
      const dur = Math.round(performance.now() - reqStart);
      if (dur > 400) {
        console.warn(`[worker] slow request ${request.method} ${url.pathname} -> ${res.status} (${dur}ms)`);
      }
      const headers = new Headers(res.headers);
      headers.set('Server-Timing', `worker;dur=${dur}`);
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
    };

    try {
      if (url.pathname === '/health/db' && request.method === 'GET') {
        return finalize(await health(env));
      }

      if (url.pathname === '/api/places/photo' && request.method === 'GET') {
        return finalize(await handlePlacePhotoWorker(request, env));
      }

      // Public share links — no auth. GET /public/plans/{planId}
      const shareMatch = url.pathname.match(/^\/public\/plans\/([^/]+)$/);
      if (shareMatch && request.method === 'GET') {
        return finalize(await getSharedPlan(request, env, shareMatch[1], ctx));
      }

      const unauthorized = await assertAuthorized(request, env);
      if (unauthorized) return finalize(unauthorized);

      // Cost-control endpoints — called by the Next.js host, not the browser.
      if (url.pathname === '/internal/cost-control/cache-lookup' && request.method === 'POST') return finalize(await handleCacheLookup(request, env));
      if (url.pathname === '/internal/cost-control/cache-store' && request.method === 'POST') return finalize(await handleCacheStore(request, env));
      if (url.pathname === '/internal/cost-control/cache-invalidate' && request.method === 'POST') return finalize(await handleCacheInvalidate(request, env));
      if (url.pathname === '/internal/cost-control/rate-check' && request.method === 'POST') return finalize(await handleRateCheck(request, env));
      if (url.pathname === '/internal/cost-control/inflight-acquire' && request.method === 'POST') return finalize(await handleInflightAcquire(request, env));
      if (url.pathname === '/internal/cost-control/inflight-release' && request.method === 'POST') return finalize(await handleInflightRelease(request, env));
      if (url.pathname === '/internal/cost-control/cost-record' && request.method === 'POST') return finalize(await handleCostRecord(request, env));
      if (url.pathname === '/internal/cost-control/rollup-bump' && request.method === 'POST') return finalize(await handleRollupBump(request, env));
      if (url.pathname === '/internal/cost-control/rollup-bump-batch' && request.method === 'POST') return finalize(await handleRollupBumpBatch(request, env));
      if (url.pathname === '/internal/cost-control/usage-summary' && request.method === 'GET') return finalize(await handleUsageSummary(request, env));

      if (url.pathname === '/internal/users/sync' && request.method === 'POST') return finalize(await syncUserWebhookWorker(request, env));
      const userDeleteMatch = url.pathname.match(/^\/internal\/users\/([^/]+)$/);
      if (userDeleteMatch && request.method === 'DELETE') {
        return finalize(await deleteUserWebhookWorker(request, env, decodeURIComponent(userDeleteMatch[1])));
      }

      // Places catalog reads for the Next.js planner (avoids bundling local.db).
      if (url.pathname === '/internal/places/by-zone' && request.method === 'POST') return finalize(await handlePlacesByZone(request, env));
      if (url.pathname === '/internal/places/zone-fallbacks' && request.method === 'GET') return finalize(await handleZoneFallbacks(request, env));
      if (url.pathname === '/internal/places/experiences' && request.method === 'GET') return finalize(await handleExperiencesRead(request, env));
      if (url.pathname === '/internal/maps/directions' && request.method === 'POST') return finalize(await handleMapsDirections(request, env));

      if (url.pathname === '/api/admin/discover-zone' && request.method === 'POST') return finalize(await handleAdminDiscoverZone(request, env));
      if (url.pathname === '/api/admin/trigger-cron' && request.method === 'POST') {
        void url;
        return finalize(json({
          success: false,
          error: { code: 'WEB_CATALOG_ONLY', message: 'Automated Maps discovery is disabled. Import source-backed catalog data instead.' },
        }, { status: 410, headers: corsHeaders(env) }));
      }
      if (url.pathname === '/api/admin/discover-experiences' && request.method === 'POST') return finalize(await handleAdminDiscoverExperiences(request, env));
      if (url.pathname === '/api/admin/places' && request.method === 'GET') return finalize(await getAdminPlacesWorker(request, env));
      if (url.pathname === '/api/admin/places' && request.method === 'POST') return finalize(await handleAddPlace(request, env));

      const curateMatch = url.pathname.match(/^\/api\/admin\/places\/([^/]+)\/curate$/);
      if (curateMatch && request.method === 'PATCH') {
        const placeId = curateMatch[1];
        return finalize(await handleAdminCuratePlace(request, env, placeId));
      }

      const placeMatch = url.pathname.match(/^\/api\/admin\/places\/([^/]+)$/);
      if (placeMatch) {
        const placeId = placeMatch[1];
        if (request.method === 'PATCH') return finalize(await handleUpdatePlace(request, env, placeId));
        if (request.method === 'DELETE') return finalize(await handleDeletePlace(request, env, placeId));
      }

      if (url.pathname === '/groups' && request.method === 'POST') return finalize(await createGroup(request, env));
      if (url.pathname === '/groups' && request.method === 'GET') return finalize(await listGroups(request, env));
      if (url.pathname === '/groups/join' && request.method === 'POST') return finalize(await joinGroup(request, env));
      if (url.pathname === '/users' && request.method === 'GET') return finalize(await getUser(request, env));
      if (url.pathname === '/users/profile' && request.method === 'PATCH') return finalize(await updateUserProfile(request, env));
      if (url.pathname === '/users/history' && request.method === 'GET') return finalize(await getUserHistory(request, env));
      if (url.pathname === '/internal/feedback/outing' && request.method === 'POST') return finalize(await submitOutingFeedbackWorker(request, env));
      if (url.pathname === '/internal/quick-plan/save' && request.method === 'POST') return finalize(await saveQuickPlanWorker(request, env, ctx));

      const groupMemberMatch = url.pathname.match(/^\/groups\/([^/]+)\/members\/([^/]+)$/);
      if (groupMemberMatch && request.method === 'DELETE') {
        return finalize(await removeMemberWorker(request, env, groupMemberMatch[1], groupMemberMatch[2]));
      }

      const groupMatch = url.pathname.match(/^\/groups\/([^/]+)(?:\/([^/]+))?$/);
      if (groupMatch) {
        const groupId = groupMatch[1];
        const action = groupMatch[2];

        if (!action && request.method === 'GET') return finalize(await getGroupDetails(request, env, groupId));
        if (!action && request.method === 'PATCH') return finalize(await updateGroupWorker(request, env, groupId));
        if (!action && request.method === 'DELETE') return finalize(await deleteGroupWorker(request, env, groupId));
        if (action === 'archive' && request.method === 'PATCH') return finalize(await archiveGroupWorker(request, env, groupId));
        if (action === 'leave' && request.method === 'POST') return finalize(await leaveGroupWorker(request, env, groupId));
        if (action === 'transfer-ownership' && request.method === 'POST') return finalize(await transferOwnershipWorker(request, env, groupId));
        if (action === 'presence' && request.method === 'PATCH') return finalize(await updateMemberPresence(request, env, groupId));
        if (action === 'start-details' && request.method === 'PATCH') return finalize(await startDetailsCollection(request, env, groupId));
        if (action === 'budget' && request.method === 'POST') return finalize(await submitBudget(request, env, groupId));
        if (action === 'location' && request.method === 'POST') return finalize(await submitLocation(request, env, groupId));
        if (action === 'vibes' && request.method === 'POST') return finalize(await submitVibes(request, env, groupId));
        if (action === 'plans' && request.method === 'POST') return finalize(await savePlans(request, env, groupId));
        if (action === 'plans' && request.method === 'GET') return finalize(await getPlans(request, env, groupId));
        if (action === 'vote' && request.method === 'POST') return finalize(await castVote(request, env, groupId, ctx));
        if (action === 'votes' && request.method === 'GET') return finalize(await tallyVotes(request, env, groupId));
        if (action === 'votes-user' && request.method === 'GET') return finalize(await getUserVote(request, env, groupId));
        if (action === 'close-voting' && request.method === 'PATCH') return finalize(await closeVoting(request, env, groupId));
        if (action === 'voting-deadline' && request.method === 'PATCH') return finalize(await setVotingDeadline(request, env, groupId));
      }

      return finalize(json(
        { success: false, error: { code: 'NOT_FOUND', message: 'Route not found.' } },
        { status: 404, headers: corsHeaders(env) }
      ));
    } catch (err) {
      console.error('Worker unhandled error:', err);
      return finalize(json(
        { success: false, error: { code: 'INTERNAL_ERROR', message: 'Internal server error.' } },
        { status: 500, headers: corsHeaders(env) }
      ));
    }
  },

  async scheduled(event: { cron: string }, env: Env, ctx: any) {
    void ctx;
    const nowSec = Math.floor(Date.now() / 1000);
    const nowIso = new Date().toISOString();
    const todayMumbai = mumbaiDateString();
    try {
      await env.DB.batch([
        env.DB.prepare(`DELETE FROM rate_limit_windows WHERE window_start_unix < ? AND (window_start_unix + window_size_sec) < ?`).bind(nowSec, nowSec),
        env.DB.prepare(`DELETE FROM inflight_requests WHERE expires_at_unix < ?`).bind(nowSec),
        env.DB.prepare(`DELETE FROM itinerary_cache WHERE expires_at < ?`).bind(nowIso),
        env.DB.prepare(`UPDATE experiences SET is_active = 0 WHERE end_date < ? AND is_active = 1`).bind(todayMumbai),
      ]);
      clearAdminPlacesMemoryCache();
      console.log(`[WORKER CRON ${event.cron}] Pruned expired rate limits, locks, cache, and past events.`);
    } catch (err) {
      console.error(`[WORKER CRON ${event.cron}] Cleanup failed:`, err);
    }
  }
};

// ─── Worker background functions ─────────────────────────────────────────────

async function getApiBudgetRemaining(db: D1Database, source: string): Promise<number> {
  const today = mumbaiDateString();
  try {
    const row = await db
      .prepare(`SELECT calls_used, calls_limit FROM api_budget WHERE day_utc = ? AND source = ?`)
      .bind(today, source)
      .first<{ calls_used: number; calls_limit: number }>();
    return row ? Math.max(0, row.calls_limit - row.calls_used) : (source === 'predictive' ? 500 : source === 'maintenance' ? 200 : 300);
  } catch {
    return 500;
  }
}

async function incrementApiBudget(db: D1Database, source: string): Promise<void> {
  const today = mumbaiDateString();
  const now = new Date().toISOString();
  const defaultLimit = source === 'predictive' ? 500 : source === 'maintenance' ? 200 : 300;
  try {
    await db.prepare(
      `INSERT INTO api_budget (id, day_utc, source, calls_used, calls_limit, updated_at)
       VALUES (?, ?, ?, 1, ?, ?)
       ON CONFLICT(day_utc, source) DO UPDATE SET calls_used = calls_used + 1, updated_at = ?`
    ).bind(crypto.randomUUID(), today, source, defaultLimit, now, now).run();
  } catch {
    // Non-critical
  }
}

async function resetDailyBudget(db: D1Database): Promise<void> {
  const yesterday = mumbaiDateString(new Date(Date.now() - 24 * 60 * 60 * 1000));
  try {
    await db.prepare(`DELETE FROM api_budget WHERE day_utc < ?`).bind(yesterday).run();
    console.log('[WORKER] Daily budget reset complete');
  } catch (e) {
    console.error('[WORKER] Budget reset failed:', e);
  }
}

async function computeZoneCoverage(db: D1Database): Promise<void> {
  // Only track categories we can actively discover via nearbysearch (ESCAPE_ROOM excluded — no suitable Ola type)
  const categories = ['CAFE', 'RESTAURANT', 'ARCADE', 'BOWLING', 'MUSEUM', 'MALL', 'PARK', 'DESSERT', 'SPORTS', 'MOVIE'];
  const now = new Date().toISOString();

  try {
    // Fetch all active places along with their categories and scores in a single query
    const placesRes = await db.prepare(
      `SELECT p.lat, p.lng, pc.category, p.business_status, ps.overall, p.review_count
       FROM places p
       JOIN place_categories pc ON pc.place_id = p.id
       LEFT JOIN place_scores ps ON ps.place_id = p.id
       WHERE p.is_hidden = 0`
    ).all<{ lat: number; lng: number; category: string; business_status: string; overall: number | null; review_count: number }>();

    const allPlaces = placesRes.results || [];
    const statements: D1PreparedStatement[] = [];

    for (const zone of DISCOVERY_ZONES) {
      const radiusKm = zone.radius / 1000;
      const latDiff = radiusKm / 111.0;
      const lngDiff = radiusKm / (111.0 * Math.cos(zone.lat * Math.PI / 180));

      const minLat = zone.lat - latDiff;
      const maxLat = zone.lat + latDiff;
      const minLng = zone.lng - lngDiff;
      const maxLng = zone.lng + lngDiff;

      // Filter places in memory for this zone's bounding box
      const zonePlaces = allPlaces.filter(
        p => p.lat >= minLat && p.lat <= maxLat && p.lng >= minLng && p.lng <= maxLng
      );

      for (const cat of categories) {
        const catPlaces = zonePlaces.filter(p => p.category === cat);
        const countTotal = catPlaces.length;
        const countViable = catPlaces.filter(
          p => p.business_status === 'OPERATIONAL' && (p.overall ?? 0) >= 0.58 && p.review_count >= 20
        ).length;

        const targetCount = 8;
        const deficitScore = countViable < targetCount ? (targetCount - countViable) / targetCount : 0;

        statements.push(
          db.prepare(
            `INSERT INTO zone_coverage (id, zone_name, category, count_viable, count_total, deficit_score, last_recomputed_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(zone_name, category) DO UPDATE SET
               count_viable = ?, count_total = ?, deficit_score = ?, last_recomputed_at = ?`
          ).bind(
            crypto.randomUUID(), zone.name, cat, countViable, countTotal, deficitScore, now,
            countViable, countTotal, deficitScore, now
          )
        );
      }
    }

    // Execute INSERT/UPDATE statements in batches of 100
    const BATCH_SIZE = 100;
    for (let i = 0; i < statements.length; i += BATCH_SIZE) {
      const chunk = statements.slice(i, i + BATCH_SIZE);
      await db.batch(chunk);
    }

    console.log('[WORKER] Zone coverage recomputed for all zones');
  } catch (e) {
    console.error('[WORKER] computeZoneCoverage failed:', e);
  }
}

async function seedDiscoveryQueue(db: D1Database): Promise<void> {
  const now = new Date().toISOString();
  try {
    const deficits = await db.prepare(
      `SELECT zone_name, category, deficit_score FROM zone_coverage
       WHERE deficit_score > 0 ORDER BY deficit_score DESC LIMIT 100`
    ).all<{ zone_name: string; category: string; deficit_score: number }>();

    // Fetch all currently pending discovery queue items up-front to prevent N+1 SELECT queries
    const pendingItems = await db.prepare(
      `SELECT zone_name, category FROM discovery_queue WHERE status = 'PENDING'`
    ).all<{ zone_name: string; category: string }>();

    const pendingSet = new Set(
      (pendingItems.results || []).map(item => `${item.zone_name}:${item.category}`)
    );

    const statements: D1PreparedStatement[] = [];

    for (const row of deficits.results ?? []) {
      // Skip if already pending
      if (pendingSet.has(`${row.zone_name}:${row.category}`)) {
        continue;
      }

      const zone = DISCOVERY_ZONES.find(z => z.name === row.zone_name);
      if (!zone) continue;

      const priority = Math.min(1.0, row.deficit_score * 1.2);
      statements.push(
        db.prepare(
          `INSERT INTO discovery_queue (id, zone_name, zone_lat, zone_lng, zone_radius, category, priority_score, reason, status, attempt_count, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'scheduled_refresh', 'PENDING', 0, ?, ?)`
        ).bind(
          crypto.randomUUID(), zone.name, zone.lat, zone.lng, zone.radius, row.category, priority, now, now
        )
      );
    }

    // Execute INSERT statements in batches of 100
    const BATCH_SIZE = 100;
    for (let i = 0; i < statements.length; i += BATCH_SIZE) {
      const chunk = statements.slice(i, i + BATCH_SIZE);
      await db.batch(chunk);
    }

    console.log(`[WORKER] Seeded ${statements.length} items into discovery queue`);
  } catch (e) {
    console.error('[WORKER] seedDiscoveryQueue failed:', e);
  }
}

async function consumeDiscoveryQueue(db: D1Database, apiKey: string, maxItems: number): Promise<void> {
  const remaining = await getApiBudgetRemaining(db, 'predictive');
  if (remaining <= 0) {
    console.log('[WORKER] Predictive API budget exhausted, skipping discovery tick');
    return;
  }

  const toProcess = Math.min(maxItems, remaining);

  try {
    let rows = await db.prepare(
      `SELECT * FROM discovery_queue WHERE status = 'PENDING' ORDER BY priority_score DESC LIMIT ?`
    ).bind(toProcess).all<any>();

    if (!rows.results || rows.results.length === 0) {
      console.log('[WORKER] Discovery queue empty; recomputing coverage and seeding deficits');
      await computeZoneCoverage(db);
      await seedDiscoveryQueue(db);
      rows = await db.prepare(
        `SELECT * FROM discovery_queue WHERE status = 'PENDING' ORDER BY priority_score DESC LIMIT ?`
      ).bind(toProcess).all<any>();
    }

    for (const item of rows.results ?? []) {
      const now = new Date().toISOString();
      try {
        // Mark in-progress
        await db.prepare(
          `UPDATE discovery_queue SET status = 'IN_PROGRESS', last_attempted_at = ?, attempt_count = attempt_count + 1, updated_at = ? WHERE id = ?`
        ).bind(now, now, item.id).run();

        const count = await discoverZonePlaces(db, item.zone_name, item.zone_lat, item.zone_lng, item.zone_radius, apiKey, item.category);
        await incrementApiBudget(db, 'predictive');

        await db.prepare(
          `UPDATE discovery_queue SET status = 'COMPLETED', last_error = NULL, updated_at = ? WHERE id = ?`
        ).bind(now, item.id).run();

        console.log(`[WORKER] Queue item completed: ${item.zone_name}/${item.category} → ${count} places`);
      } catch (itemErr) {
        const errMsg = itemErr instanceof Error ? itemErr.message : String(itemErr);
        await db.prepare(
          `UPDATE discovery_queue SET status = 'FAILED', last_error = ?, updated_at = ? WHERE id = ?`
        ).bind(errMsg.slice(0, 500), new Date().toISOString(), item.id).run();
        console.error(`[WORKER] Queue item failed: ${item.zone_name}/${item.category}:`, itemErr);
      }
    }
  } catch (e) {
    console.error('[WORKER] consumeDiscoveryQueue failed:', e);
  }
}

async function refreshStalePlaces(db: D1Database, apiKey: string, count: number): Promise<void> {
  // Existing rows are refreshed through reviewed web imports. Never call a maps
  // provider from scheduled or legacy maintenance paths.
  void db;
  void apiKey;
  void count;
  return;

  /* legacy provider refresh retained below for migration reference only
  const remaining = await getApiBudgetRemaining(db, 'maintenance');
  if (remaining <= 0) return;

  const staleCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  try {
    const rows = await db.prepare(
      `SELECT id, source_place_id FROM places
       WHERE is_hidden = 0 AND business_status = 'OPERATIONAL' AND last_verified < ?
       ORDER BY last_verified ASC LIMIT ?`
    ).bind(staleCutoff, Math.min(count, remaining)).all<{ id: string; source_place_id: string }>();

    const now = new Date().toISOString();
    for (const place of rows.results ?? []) {
      try {
        const detailsUrl = `https://api.olamaps.io/places/v1/details?place_id=${encodeURIComponent(place.source_place_id)}&api_key=${apiKey}`;
        const res = await fetch(detailsUrl, {
          headers: { 'X-Request-Id': `hangoutt-refresh-${Date.now()}`, 'Referer': 'http://localhost:3000', 'Origin': 'http://localhost:3000' },
          signal: AbortSignal.timeout(5000),
        });
        await incrementApiBudget(db, 'maintenance');

        if (!res.ok) {
          // If 404, increment miss counter; hide after 3 misses
          if (res.status === 404) {
            await db.prepare(
              `UPDATE places SET times_returned_zero_results = COALESCE(times_returned_zero_results, 0) + 1, updated_at = ? WHERE id = ?`
            ).bind(now, place.id).run().catch(() => {});
            const row = await db.prepare(`SELECT COALESCE(times_returned_zero_results, 0) as c FROM places WHERE id = ?`).bind(place.id).first<{ c: number }>();
            if (row && row.c >= 3) {
              await db.prepare(`UPDATE places SET is_hidden = 1, updated_at = ? WHERE id = ?`).bind(now, place.id).run();
              console.log(`[WORKER] Hidden place ${place.id} after 3 consecutive 404s`);
            }
          }
          continue;
        }

        const data = await res.json() as any;
        const result = data?.result;
        if (!result) continue;

        const businessStatus = (result.business_status || 'OPERATIONAL').toUpperCase();
        const isPermanentlyClosed = businessStatus.includes('PERMANENTLY') || businessStatus.includes('CLOSED_PERMANENTLY');
        const rating = result.rating ? Number(result.rating) : null;
        const reviewCount = result.user_ratings_total || 0;
        const phone = result.formatted_phone_number || null;
        const openingHoursJson = result.opening_hours ? JSON.stringify(result.opening_hours) : null;

        await db.prepare(
          `UPDATE places SET rating = ?, review_count = ?, business_status = ?, phone = ?,
           opening_hours_json = ?, last_verified = ?, is_hidden = ?, updated_at = ? WHERE id = ?`
        ).bind(rating, reviewCount, isPermanentlyClosed ? 'CLOSED_PERMANENTLY' : 'OPERATIONAL', phone,
          openingHoursJson, now, isPermanentlyClosed ? 1 : 0, now, place.id).run();

        if (isPermanentlyClosed) {
          console.log(`[WORKER] Marked ${place.id} as permanently closed`);
        }
      } catch (e) {
        console.error(`[WORKER] Refresh failed for place ${place.id}:`, e);
      }
    }
    console.log(`[WORKER] Refreshed up to ${count} stale places`);
  } catch (e) {
    console.error('[WORKER] refreshStalePlaces failed:', e);
  } */
}

async function recomputePopularity(db: D1Database): Promise<void> {
  try {
    // Update popularity score from ranking_metrics using log-scaled formula
    await db.prepare(
      `UPDATE place_scores SET popularity = (
         SELECT MAX(
           COALESCE(p.rating / 5.0, 0.5),
           MIN(1.0, (
             LOG(1 + rm.times_viewed) * 0.4 +
             LOG(1 + rm.times_voted) * 0.3 +
             LOG(1 + rm.times_won) * 0.3
           ) / 3.0)
         )
         FROM ranking_metrics rm
         JOIN places p ON p.id = rm.place_id
         WHERE rm.place_id = place_scores.place_id
       )
       WHERE place_id IN (SELECT place_id FROM ranking_metrics WHERE times_generated > 0)`
    ).run();

    // Recompute overall as average of popularity + conversation + experience_score
    // Scoped strictly to rows whose popularity actually refreshed so we don't burn D1 daily row writes.
    await db.prepare(
      `UPDATE place_scores
       SET overall = (popularity + conversation + experience_score) / 3.0
       WHERE place_id IN (SELECT place_id FROM ranking_metrics WHERE times_generated > 0)`
    ).run();

    console.log('[WORKER] Popularity recomputed from ranking_metrics');
  } catch (e) {
    console.error('[WORKER] recomputePopularity failed:', e);
  }
}

async function runDedupePass(db: D1Database): Promise<void> {
  // Hide places that have the same source_place_id as a higher-rated version
  try {
    await db.prepare(
      `UPDATE places SET is_hidden = 1 WHERE id IN (
         SELECT p2.id FROM places p1
         JOIN places p2 ON p1.source_place_id = p2.source_place_id AND p1.id != p2.id
         WHERE p1.rating >= COALESCE(p2.rating, 0) AND p1.id < p2.id AND p2.is_hidden = 0
       )`
    ).run();
    console.log('[WORKER] Dedupe pass complete');
  } catch (e) {
    console.error('[WORKER] runDedupePass failed:', e);
  }
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes.buffer;
}

async function handlePlacePhotoWorker(request: Request, env: Env) {
  try {
    const url = new URL(request.url);
    const id = url.searchParams.get('id')?.trim() || '';
    const ref = url.searchParams.get('ref')?.trim() || '';
    if ((!id && !ref) || id.length > 128 || ref.length > 512) {
      return json({ error: 'Missing or invalid photo identifier ("id" or "ref")' }, { status: 400, headers: corsHeaders(env) });
    }

    // 1. Check D1 cache by exact place id or legacy image_url
    const expectedImageUrl = ref ? `/api/places/photo?ref=${encodeURIComponent(ref)}` : '';
    const cached = id
      ? await env.DB.prepare(
        `SELECT image_data FROM places
           WHERE image_data IS NOT NULL AND id = ? LIMIT 1`
      ).bind(id).first<{ image_data: string }>()
      : await env.DB.prepare(
        `SELECT image_data FROM places
           WHERE image_data IS NOT NULL AND image_url = ? LIMIT 1`
      ).bind(expectedImageUrl).first<{ image_data: string }>();

    if (cached && cached.image_data) {
      const imageBuffer = base64ToArrayBuffer(cached.image_data);
      return new Response(imageBuffer, {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'public, max-age=604800, s-maxage=604800, stale-while-revalidate=86400',
          'Content-Length': String(imageBuffer.byteLength),
          ...corsHeaders(env)
        },
      });
    }

    const fallbackRedirect = async () => {
      try {
        const placeRecord = id
          ? await env.DB.prepare(
            `SELECT pc.category
               FROM places p
               JOIN place_categories pc ON p.id = pc.place_id
               WHERE p.id = ? LIMIT 1`
          ).bind(id).first<{ category: string }>()
          : await env.DB.prepare(
            `SELECT pc.category
               FROM places p
               JOIN place_categories pc ON p.id = pc.place_id
               WHERE p.image_url = ? LIMIT 1`
          ).bind(expectedImageUrl).first<{ category: string }>();
        const fallbackUrl = getCategoryImageUrl(placeRecord?.category, id || ref);
        return new Response(null, {
          status: 307,
          headers: {
            'Location': fallbackUrl,
            'Cache-Control': 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400',
            ...corsHeaders(env)
          }
        });
      } catch {
        return new Response(null, {
          status: 307,
          headers: {
            'Location': getCategoryImageUrl(),
            'Cache-Control': 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400',
            ...corsHeaders(env)
          }
        });
      }
    };

    // Legacy Google photo references are no longer resolved. Fresh catalog
    // rows carry direct sourced image URLs; old cached bytes still work above.
    return fallbackRedirect();
  } catch (err: any) {
    console.error('[PHOTO PROXY ERROR]', err);
    return new Response(null, {
      status: 307,
      headers: {
        'Location': 'https://images.unsplash.com/photo-1528605248644-14dd04022da1?w=600&auto=format&fit=crop',
        'Cache-Control': 'public, max-age=300',
        ...corsHeaders(env)
      }
    });
  }
}

// ---------------------------------------------------------------------------
// Cost-control endpoints. All backed by D1 tables created in migration 0019.
// Called by the Next.js host via hangoutApi so the frontend never touches
// a local SQLite file. All routes are behind assertAuthorized.
// ---------------------------------------------------------------------------

async function handlePlacesByZone(request: Request, env: Env) {
  const { lat, lng, radiusKm } = await readJson<{ lat: number; lng: number; radiusKm?: number }>(request);
  if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng) || !isWithinMumbaiRegion(lat, lng)) {
    return json({ success: false, error: { code: 'VALIDATION', message: 'Valid lat/lng within Mumbai region required' } }, { status: 400, headers: corsHeaders(env) });
  }
  const rawR = typeof radiusKm === 'number' && Number.isFinite(radiusKm) ? radiusKm : 6.0;
  const r = Math.min(35, Math.max(0.5, rawR));
  const cacheKey = `${lat.toFixed(4)}:${lng.toFixed(4)}:${r.toFixed(2)}`;
  const cached = zonePlacesMemoryCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return new Response(cached.body, { headers: { ...JSON_HEADERS, ...corsHeaders(env), 'Cache-Control': 'private, max-age=20' } });
  }
  const latDiff = r / 111.0;
  const lngDiff = r / (111.0 * Math.cos(lat * Math.PI / 180));

  const rs = await env.DB
    .prepare(
      `WITH top_places AS (
         SELECT
           p.id, p.name, p.address, p.lat, p.lng, p.rating, p.review_count AS reviewCount,
           p.last_verified AS lastVerified, p.is_featured AS isFeatured, p.is_hidden AS isHidden,
           p.boost_factor AS boostFactor, p.first_seen AS firstSeen, p.image_url AS imageUrl,
           p.source_url AS sourceUrl, p.opening_hours_json AS openingHoursJson,
           pcost.mandatory_cost AS mandatoryCost, pcost.optional_cost_min AS optionalCostMin, pcost.optional_cost_max AS optionalCostMax,
           ps.popularity, ps.budget_friendliness AS budgetFriendliness, ps.conversation,
           ps.group_suitability AS groupSuitability, ps.date_suitability AS dateSuitability,
           ps.friends_suitability AS friendsSuitability, ps.family_suitability AS familySuitability,
           ps.weather_suitability AS weatherSuitability, ps.uniqueness,
           ps.experience_score AS experienceScore, ps.overall AS overallScore,
           COALESCE(rm.times_generated, 0) AS timesGenerated,
           COALESCE(rm.times_viewed, 0) AS timesViewed,
           COALESCE(rm.times_voted, 0) AS timesVoted,
           COALESCE(rm.times_won, 0) AS timesWon
         FROM places p
         INNER JOIN place_costs pcost ON pcost.place_id = p.id
         LEFT JOIN place_scores ps ON ps.place_id = p.id
         LEFT JOIN ranking_metrics rm ON rm.place_id = p.id
         WHERE p.is_hidden = 0
           AND p.business_status = 'OPERATIONAL'
           AND p.lat BETWEEN ? AND ? AND p.lng BETWEEN ? AND ?
         ORDER BY (
           COALESCE(ps.overall, 0)
           + CASE WHEN COALESCE(p.review_count, 0) >= 20 AND COALESCE(p.rating, 0) >= 4.0 THEN 0.20 WHEN COALESCE(p.review_count, 0) > 0 THEN 0.10 ELSE 0 END
           + CASE WHEN p.is_featured = 1 THEN 0.25 ELSE 0 END
           + MIN(0.15, COALESCE(rm.times_won, 0) * 0.03)
         ) DESC,
         COALESCE(p.review_count, 0) DESC
         LIMIT 300
       )
       SELECT
         tp.*,
         COALESCE(
           (SELECT pc.category FROM place_categories pc
            WHERE pc.place_id = tp.id
              AND pc.category NOT IN ('QUIET_CAFE', 'QUICK_BITE', 'DATE_NIGHT', 'LATE_NIGHT', 'BUDGET_FRIENDLY', 'GROUP_FRIENDLY')
            ORDER BY pc.id LIMIT 1),
           (SELECT pc2.category FROM place_categories pc2 WHERE pc2.place_id = tp.id ORDER BY pc2.id LIMIT 1),
           'CAFE'
         ) AS category,
         (SELECT group_concat(pc3.category, ',') FROM place_categories pc3 WHERE pc3.place_id = tp.id) AS categories
       FROM top_places tp`
    )
    .bind(lat - latDiff, lat + latDiff, lng - lngDiff, lng + lngDiff)
    .all<any>();

  const enriched = (rs.results ?? []).map((r: any) => ({
    ...r,
    imageUrl: r.imageUrl || getCategoryImageUrl(r.categories || r.category, r.name),
  }));
  const body = JSON.stringify({ success: true, data: enriched });
  zonePlacesMemoryCache.set(cacheKey, { body, expiresAt: Date.now() + ZONE_PLACES_MEMORY_CACHE_MS });
  if (zonePlacesMemoryCache.size > 48) {
    const oldestKey = zonePlacesMemoryCache.keys().next().value;
    if (oldestKey) zonePlacesMemoryCache.delete(oldestKey);
  }
  return new Response(body, { headers: { ...JSON_HEADERS, ...corsHeaders(env), 'Cache-Control': 'private, max-age=20' } });
}

const olaDirectionsMemoryCache = new Map<string, { expiresAt: number; result: any }>();
const OLA_DIRECTIONS_CACHE_MS = 15 * 60 * 1000;

async function handleMapsDirections(request: Request, env: Env) {
  const body = await readJson<{
    legs?: Array<{ from: { lat: number; lng: number }; to: { lat: number; lng: number }; mode?: string }>;
  }>(request);
  const rawLegs = Array.isArray(body?.legs) ? body.legs.slice(0, 12) : [];
  if (rawLegs.length === 0) {
    return json({ success: true, data: { olaConfigured: Boolean(env.OLA_MAPS_API_KEY), results: [] } }, { headers: corsHeaders(env) });
  }

  const apiKey = env.OLA_MAPS_API_KEY || '';
  if (!apiKey) {
    return json({
      success: true,
      data: {
        olaConfigured: false,
        olaStatus: 0,
        results: rawLegs.map(() => ({ ok: false, reason: 'OLA_MAPS_API_KEY not set' })),
      },
    }, { headers: corsHeaders(env) });
  }

  let latestStatus = 0;
  const results = await Promise.all(
    rawLegs.map(async (leg) => {
      const fLat = Number(leg?.from?.lat);
      const fLng = Number(leg?.from?.lng);
      const tLat = Number(leg?.to?.lat);
      const tLng = Number(leg?.to?.lng);
      const mode = leg?.mode === 'walking' ? 'walking' : 'driving';
      if (!Number.isFinite(fLat) || !Number.isFinite(fLng) || !Number.isFinite(tLat) || !Number.isFinite(tLng)) {
        return { ok: false, reason: 'Invalid coordinates' };
      }

      const key = `${fLat.toFixed(4)},${fLng.toFixed(4)}->${tLat.toFixed(4)},${tLng.toFixed(4)}:${mode}`;
      const cached = olaDirectionsMemoryCache.get(key);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.result;
      }

      try {
        const olaUrl = `https://api.olamaps.io/routing/v1/directions?origin=${fLat},${fLng}&destination=${tLat},${tLng}&mode=${mode}&api_key=${encodeURIComponent(apiKey)}`;
        const res = await fetch(olaUrl, {
          method: 'POST',
          headers: {
            'X-Request-Id': uuid(),
            'Referer': 'http://localhost:3000/',
            'Origin': 'http://localhost:3000',
          },
          signal: AbortSignal.timeout(2500),
        });
        latestStatus = res.status;
        if (!res.ok) {
          const errText = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 140);
          return { ok: false, status: res.status, reason: `HTTP ${res.status}${errText ? `: ${errText}` : ''}` };
        }
        const payload = await res.json() as any;
        const route = payload?.routes?.[0];
        const firstLeg = route?.legs?.[0];
        const distMeters = Number(firstLeg?.distance ?? 0);
        const durSeconds = Number(firstLeg?.duration ?? 0);
        if (!Number.isFinite(distMeters) || distMeters <= 0 || !Number.isFinite(durSeconds) || durSeconds <= 0) {
          return { ok: false, status: res.status, reason: 'Empty route response' };
        }
        const out = {
          ok: true,
          status: res.status,
          distanceKm: Math.round((distMeters / 1000) * 100) / 100,
          durationMinutes: Math.max(1, Math.round(durSeconds / 60)),
          routeSummary: typeof route?.summary === 'string' ? route.summary : '',
          polyline: typeof route?.overview_polyline === 'string' ? route.overview_polyline : undefined,
        };
        olaDirectionsMemoryCache.set(key, { expiresAt: Date.now() + OLA_DIRECTIONS_CACHE_MS, result: out });
        if (olaDirectionsMemoryCache.size > 128) {
          const oldest = olaDirectionsMemoryCache.keys().next().value;
          if (oldest) olaDirectionsMemoryCache.delete(oldest);
        }
        return out;
      } catch (err: any) {
        return { ok: false, status: 0, reason: err?.name === 'TimeoutError' ? 'timeout' : 'fetch_error' };
      }
    })
  );

  return json({
    success: true,
    data: {
      olaConfigured: true,
      olaStatus: latestStatus,
      results,
    },
  }, { headers: corsHeaders(env) });
}

async function handleZoneFallbacks(_request: Request, env: Env) {
  const rs = await env.DB.prepare(
    `SELECT id, zone_name AS zoneName, name, category, lat, lng,
            estimated_cost_per_head AS estimatedCostPerHead,
            mandatory_cost AS mandatoryCost,
            optional_cost_min AS optionalCostMin,
            optional_cost_max AS optionalCostMax,
            address, rating
     FROM zone_fallbacks`
  ).all<any>();
  return json({ success: true, data: rs.results ?? [] }, { headers: { ...corsHeaders(env), 'Cache-Control': 'private, max-age=60' } });
}

async function handleExperiencesRead(_request: Request, env: Env) {
  const todayMumbai = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const rs = await env.DB.prepare(
    `SELECT e.id, e.title, e.description, e.category, e.city,
            e.latitude, e.longitude,
            e.start_date AS startDate, e.end_date AS endDate,
            e.ticket_price AS ticketPrice, e.capacity, e.source,
            e.source_url AS sourceUrl, e.image_url AS imageUrl,
            e.rating, e.popularity_score AS popularityScore,
            e.is_recurring AS isRecurring, e.is_active AS isActive,
            e.trending_score AS trendingScore, e.first_seen AS firstSeen,
            e.created_at AS createdAt, e.updated_at AS updatedAt,
            fe.id AS featuredId
     FROM experiences e
     LEFT JOIN featured_experiences fe ON fe.experience_id = e.id
     WHERE e.city = 'Mumbai' AND e.is_active = 1
       AND e.end_date >= ?
       AND e.source_url LIKE 'http%'
       AND e.source_url NOT LIKE '%example.com%'`
  ).bind(todayMumbai).all<any>();
  return json({ success: true, data: rs.results ?? [] }, { headers: { ...corsHeaders(env), 'Cache-Control': 'private, max-age=60' } });
}

async function handleCacheLookup(request: Request, env: Env) {
  const { key, plannerVersion } = await readJson<{ key: string; plannerVersion: string }>(request);
  if (!key || !plannerVersion) {
    return json({ success: false, error: { code: 'VALIDATION', message: 'key + plannerVersion required' } }, { status: 400, headers: corsHeaders(env) });
  }
  const nowIso = new Date().toISOString();
  const row = await env.DB
    .prepare(
      `SELECT key, planner_version AS plannerVersion, group_id AS groupId,
              plan_ids_json AS planIdsJson, plan_payload_json AS planPayloadJson,
              created_at AS createdAt, expires_at AS expiresAt, hits,
              generation_time_ms AS generationTimeMs, estimated_cost_cents AS estimatedCostCents
       FROM itinerary_cache WHERE key = ? AND planner_version = ? AND expires_at >= ? LIMIT 1`
    )
    .bind(key, plannerVersion, nowIso)
    .first<any>();
  if (!row) {
    return json({ success: true, data: { hit: false } }, { headers: corsHeaders(env) });
  }
  // Read-only cache lookup so cached hits consume zero D1 row writes.
  return json(
    {
      success: true,
      data: {
        hit: true,
        payloadJson: row.planPayloadJson,
        planIdsJson: row.planIdsJson,
        createdAt: row.createdAt,
        hits: (row.hits ?? 0) + 1,
        generationTimeMs: row.generationTimeMs ?? 0,
        estimatedCostCents: row.estimatedCostCents ?? 0,
      },
    },
    { headers: corsHeaders(env) }
  );
}

async function handleCacheStore(request: Request, env: Env) {
  const body = await readJson<{
    key: string;
    plannerVersion: string;
    groupId: string;
    planIdsJson: string;
    planPayloadJson: string;
    ttlHours?: number;
    generationTimeMs?: number;
    estimatedCostCents?: number;
  }>(request);
  if (!body.key || !body.plannerVersion || !body.groupId) {
    return json({ success: false, error: { code: 'VALIDATION', message: 'key, plannerVersion, groupId required' } }, { status: 400, headers: corsHeaders(env) });
  }
  const ttlHours = body.ttlHours ?? 24;
  const expiresAt = new Date(Date.now() + ttlHours * 3600 * 1000).toISOString();
  await env.DB
    .prepare(
      `INSERT INTO itinerary_cache
       (key, planner_version, group_id, plan_ids_json, plan_payload_json, expires_at, hits, generation_time_ms, estimated_cost_cents)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         planner_version = excluded.planner_version,
         plan_ids_json = excluded.plan_ids_json,
         plan_payload_json = excluded.plan_payload_json,
         expires_at = excluded.expires_at,
         generation_time_ms = excluded.generation_time_ms,
         estimated_cost_cents = excluded.estimated_cost_cents`
    )
    .bind(
      body.key,
      body.plannerVersion,
      body.groupId,
      body.planIdsJson,
      body.planPayloadJson,
      expiresAt,
      body.generationTimeMs ?? 0,
      body.estimatedCostCents ?? 0
    )
    .run();
  return json({ success: true }, { headers: corsHeaders(env) });
}

async function handleCacheInvalidate(request: Request, env: Env) {
  const { groupId } = await readJson<{ groupId: string }>(request);
  if (!groupId) {
    return json({ success: false, error: { code: 'VALIDATION', message: 'groupId required' } }, { status: 400, headers: corsHeaders(env) });
  }
  const result = await env.DB.prepare(`DELETE FROM itinerary_cache WHERE group_id = ?`).bind(groupId).run();
  return json({ success: true, data: { deleted: (result as any).meta?.changes ?? 0 } }, { headers: corsHeaders(env) });
}

interface RateCheckWindow { sizeSec: number; max: number; }
interface RateCheckSubject { kind: 'USER' | 'GROUP' | 'IP'; id: string; windows: RateCheckWindow[]; }

async function handleRateCheck(request: Request, env: Env) {
  const body = await readJson<{ operation: string; subjects: RateCheckSubject[] }>(request);
  const nowSec = Math.floor(Date.now() / 1000);
  const checks: Array<{
    kind: 'USER' | 'GROUP' | 'IP';
    id: string;
    w: RateCheckWindow;
    start: number;
    rowId: string;
  }> = [];

  for (const subject of body.subjects) {
    if (!subject.id) continue;
    for (const w of subject.windows) {
      const start = nowSec - (nowSec % w.sizeSec);
      const rowId = `${subject.kind}:${subject.id}:${body.operation}:${w.sizeSec}:${start}`;
      checks.push({ kind: subject.kind, id: subject.id, w, start, rowId });
    }
  }

  if (checks.length === 0) {
    return json({ success: true, data: { allowed: true } }, { headers: corsHeaders(env) });
  }

  const upsertStmts = checks.map((c) =>
    env.DB
      .prepare(
        `INSERT INTO rate_limit_windows (id, subject_kind, subject_id, operation, window_start_unix, window_size_sec, count)
         VALUES (?, ?, ?, ?, ?, ?, 1)
         ON CONFLICT(subject_kind, subject_id, operation, window_start_unix, window_size_sec)
         DO UPDATE SET count = count + 1`
      )
      .bind(c.rowId, c.kind, c.id, body.operation, c.start, c.w.sizeSec)
  );
  const selectStmts = checks.map((c) =>
    env.DB
      .prepare(
        `SELECT count FROM rate_limit_windows
         WHERE subject_kind = ? AND subject_id = ? AND operation = ? AND window_start_unix = ? AND window_size_sec = ?`
      )
      .bind(c.kind, c.id, body.operation, c.start, c.w.sizeSec)
  );

  const batchResults = (await env.DB.batch([...upsertStmts, ...selectStmts])) as Array<{ results?: Array<{ count: number }> }>;
  for (let i = 0; i < checks.length; i++) {
    const c = checks[i];
    const current = Number(batchResults[checks.length + i]?.results?.[0]?.count ?? 1);
    if (current > c.w.max) {
      return json(
        {
          success: true,
          data: {
            allowed: false,
            hit: {
              subjectKind: c.kind,
              subjectId: c.id,
              windowSizeSec: c.w.sizeSec,
              max: c.w.max,
              current,
              retryAfterSec: Math.max(1, (c.start + c.w.sizeSec) - nowSec),
            },
          },
        },
        { headers: corsHeaders(env) }
      );
    }
  }
  return json({ success: true, data: { allowed: true } }, { headers: corsHeaders(env) });
}

async function handleInflightAcquire(request: Request, env: Env) {
  const body = await readJson<{ key: string; operation: string; subjectId?: string; ttlSec?: number }>(request);
  const nowSec = Math.floor(Date.now() / 1000);
  const expiresAtUnix = nowSec + (body.ttlSec ?? 30);
  try {
    await env.DB
      .prepare(`INSERT INTO inflight_requests (key, operation, subject_id, expires_at_unix) VALUES (?, ?, ?, ?)`)
      .bind(body.key, body.operation, body.subjectId ?? null, expiresAtUnix)
      .run();
    return json({ success: true, data: { acquired: true } }, { headers: corsHeaders(env) });
  } catch {
    // Existing row — either live or stale.
    const row = await env.DB
      .prepare(`SELECT expires_at_unix AS expiresAtUnix FROM inflight_requests WHERE key = ?`)
      .bind(body.key)
      .first<{ expiresAtUnix: number }>();
    if (!row || row.expiresAtUnix < nowSec) {
      await env.DB.prepare(`DELETE FROM inflight_requests WHERE key = ?`).bind(body.key).run().catch(() => { });
      // Retry once, failing closed on conflict.
      try {
        await env.DB
          .prepare(`INSERT INTO inflight_requests (key, operation, subject_id, expires_at_unix) VALUES (?, ?, ?, ?)`)
          .bind(body.key, body.operation, body.subjectId ?? null, expiresAtUnix)
          .run();
        return json({ success: true, data: { acquired: true } }, { headers: corsHeaders(env) });
      } catch {
        return json({ success: true, data: { acquired: false } }, { headers: corsHeaders(env) });
      }
    }
    return json({ success: true, data: { acquired: false } }, { headers: corsHeaders(env) });
  }
}

async function handleInflightRelease(request: Request, env: Env) {
  const { key } = await readJson<{ key: string }>(request);
  await env.DB.prepare(`DELETE FROM inflight_requests WHERE key = ?`).bind(key).run().catch(() => { });
  return json({ success: true }, { headers: corsHeaders(env) });
}

async function handleCostRecord(request: Request, env: Env) {
  const body = await readJson<{
    userId?: string | null;
    groupId?: string | null;
    operation: string;
    provider: string;
    units?: number;
    costCents?: number;
    metadata?: unknown;
    cacheHit?: boolean;
  }>(request);
  await env.DB
    .prepare(
      `INSERT INTO cost_ledger (id, user_id, group_id, operation, provider, units, cost_cents, metadata, cache_hit)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      crypto.randomUUID(),
      body.userId ?? null,
      body.groupId ?? null,
      body.operation,
      body.provider,
      body.units ?? 1,
      body.costCents ?? 0,
      body.metadata ? JSON.stringify(body.metadata) : null,
      body.cacheHit ? 1 : 0
    )
    .run()
    .catch(() => { });
  return json({ success: true }, { headers: corsHeaders(env) });
}

async function handleRollupBump(request: Request, env: Env) {
  const body = await readJson<{
    subjectKind: 'GLOBAL' | 'USER' | 'GROUP';
    subjectId: string;
    plansGenerated?: number;
    cacheHits?: number;
    cacheMisses?: number;
    aiCalls?: number;
    externalCalls?: number;
    costCents?: number;
    timeSavedMs?: number;
  }>(request);
  const day = new Date().toISOString().slice(0, 10);
  const rowId = `${day}:${body.subjectKind}:${body.subjectId}`;
  await env.DB
    .prepare(
      `INSERT INTO usage_daily_rollup
       (id, day_utc, subject_kind, subject_id, plans_generated, cache_hits, cache_misses, ai_calls, external_calls, cost_cents, time_saved_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(day_utc, subject_kind, subject_id) DO UPDATE SET
         plans_generated = plans_generated + excluded.plans_generated,
         cache_hits = cache_hits + excluded.cache_hits,
         cache_misses = cache_misses + excluded.cache_misses,
         ai_calls = ai_calls + excluded.ai_calls,
         external_calls = external_calls + excluded.external_calls,
         cost_cents = cost_cents + excluded.cost_cents,
         time_saved_ms = time_saved_ms + excluded.time_saved_ms`
    )
    .bind(
      rowId,
      day,
      body.subjectKind,
      body.subjectId,
      body.plansGenerated ?? 0,
      body.cacheHits ?? 0,
      body.cacheMisses ?? 0,
      body.aiCalls ?? 0,
      body.externalCalls ?? 0,
      body.costCents ?? 0,
      body.timeSavedMs ?? 0
    )
    .run()
    .catch(() => { });
  return json({ success: true }, { headers: corsHeaders(env) });
}

async function handleRollupBumpBatch(request: Request, env: Env) {
  const body = await readJson<{
    bumps: Array<{
      subjectKind: 'GLOBAL' | 'USER' | 'GROUP';
      subjectId: string;
      plansGenerated?: number;
      cacheHits?: number;
      cacheMisses?: number;
      aiCalls?: number;
      externalCalls?: number;
      costCents?: number;
      timeSavedMs?: number;
    }>;
  }>(request);
  const bumps = Array.isArray(body.bumps) ? body.bumps : [];
  if (bumps.length === 0) {
    return json({ success: true }, { headers: corsHeaders(env) });
  }
  const day = new Date().toISOString().slice(0, 10);
  const statements = bumps.map((b) =>
    env.DB
      .prepare(
        `INSERT INTO usage_daily_rollup
         (id, day_utc, subject_kind, subject_id, plans_generated, cache_hits, cache_misses, ai_calls, external_calls, cost_cents, time_saved_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(day_utc, subject_kind, subject_id) DO UPDATE SET
           plans_generated = plans_generated + excluded.plans_generated,
           cache_hits = cache_hits + excluded.cache_hits,
           cache_misses = cache_misses + excluded.cache_misses,
           ai_calls = ai_calls + excluded.ai_calls,
           external_calls = external_calls + excluded.external_calls,
           cost_cents = cost_cents + excluded.cost_cents,
           time_saved_ms = time_saved_ms + excluded.time_saved_ms`
      )
      .bind(
        `${day}:${b.subjectKind}:${b.subjectId}`,
        day,
        b.subjectKind,
        b.subjectId,
        b.plansGenerated ?? 0,
        b.cacheHits ?? 0,
        b.cacheMisses ?? 0,
        b.aiCalls ?? 0,
        b.externalCalls ?? 0,
        b.costCents ?? 0,
        b.timeSavedMs ?? 0
      )
  );
  await env.DB.batch(statements).catch(() => { });
  return json({ success: true }, { headers: corsHeaders(env) });
}

async function handleUsageSummary(request: Request, env: Env) {
  const url = new URL(request.url);
  const parsedDays = parseInt(url.searchParams.get('days') || '7', 10);
  const days = Math.max(1, Math.min(90, Number.isFinite(parsedDays) ? parsedDays : 7));
  const now = Date.now();
  const fromIso = new Date(now - days * 86400 * 1000).toISOString();
  const dayCutoff = fromIso.slice(0, 10);
  const todayIso = new Date().toISOString().slice(0, 10);
  const monthStart = new Date().toISOString().slice(0, 7) + '-01';

  const [spendToday, spendMonth, breakdown, rollupRows, dauRow, topUsers, topGroups, cacheStats] = await Promise.all([
    env.DB.prepare(`SELECT COALESCE(SUM(cost_cents),0) AS total FROM cost_ledger WHERE at >= ?`).bind(todayIso).first<any>(),
    env.DB.prepare(`SELECT COALESCE(SUM(cost_cents),0) AS total FROM cost_ledger WHERE at >= ?`).bind(monthStart).first<any>(),
    env.DB
      .prepare(
        `SELECT operation, provider, COALESCE(SUM(units),0) AS units, COALESCE(SUM(cost_cents),0) AS costCents,
                COUNT(*) AS calls, COALESCE(SUM(cache_hit),0) AS cacheHits
         FROM cost_ledger WHERE at >= ? GROUP BY operation, provider`
      )
      .bind(fromIso)
      .all<any>(),
    env.DB
      .prepare(
        `SELECT day_utc AS dayUtc, plans_generated AS plansGenerated, cache_hits AS cacheHits,
                cache_misses AS cacheMisses, ai_calls AS aiCalls, external_calls AS externalCalls,
                cost_cents AS costCents, time_saved_ms AS timeSavedMs
         FROM usage_daily_rollup WHERE subject_kind = 'GLOBAL' AND day_utc >= ? ORDER BY day_utc DESC`
      )
      .bind(dayCutoff)
      .all<any>(),
    env.DB
      .prepare(`SELECT COUNT(DISTINCT user_id) AS count FROM cost_ledger WHERE at >= ? AND user_id IS NOT NULL`)
      .bind(todayIso)
      .first<any>(),
    env.DB
      .prepare(
        `SELECT user_id AS subjectId, COALESCE(SUM(cost_cents),0) AS costCents, COUNT(*) AS calls
         FROM cost_ledger WHERE at >= ? AND user_id IS NOT NULL
         GROUP BY user_id ORDER BY costCents DESC LIMIT 10`
      )
      .bind(fromIso)
      .all<any>(),
    env.DB
      .prepare(
        `SELECT group_id AS subjectId, COALESCE(SUM(cost_cents),0) AS costCents, COUNT(*) AS calls
         FROM cost_ledger WHERE at >= ? AND group_id IS NOT NULL
         GROUP BY group_id ORDER BY costCents DESC LIMIT 10`
      )
      .bind(fromIso)
      .all<any>(),
    env.DB
      .prepare(
        `SELECT COUNT(*) AS entries, COALESCE(SUM(hits),0) AS totalHits,
                COALESCE(AVG((julianday(current_timestamp) - julianday(created_at)) * 24), 0) AS avgAgeHours,
                COALESCE(SUM(hits * estimated_cost_cents), 0) AS estimatedSavedCents,
                COALESCE(SUM(hits * generation_time_ms), 0) AS estimatedTimeSavedMs
         FROM itinerary_cache`
      )
      .first<any>(),
  ]);

  return json(
    {
      success: true,
      data: {
        windowDays: days,
        generatedAt: new Date().toISOString(),
        spend: { todayCents: Number(spendToday?.total ?? 0), monthCents: Number(spendMonth?.total ?? 0) },
        daily: {
          activeUsers: Number(dauRow?.count ?? 0),
        },
        rollupByDay: rollupRows.results ?? [],
        operationBreakdown: breakdown.results ?? [],
        topUsersByCost: topUsers.results ?? [],
        topGroupsByCost: topGroups.results ?? [],
        cache: {
          entriesLive: Number(cacheStats?.entries ?? 0),
          totalHitsAllTime: Number(cacheStats?.totalHits ?? 0),
          avgAgeHours: Math.round(Number(cacheStats?.avgAgeHours ?? 0) * 10) / 10,
          estimatedSavedCentsAllTime: Number(cacheStats?.estimatedSavedCents ?? 0),
          estimatedTimeSavedMsAllTime: Number(cacheStats?.estimatedTimeSavedMs ?? 0),
        },
      },
    },
    { headers: corsHeaders(env) }
  );
}
