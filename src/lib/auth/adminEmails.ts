import 'server-only';

/**
 * Canonical admin allowlist. Single source of truth used by:
 *   - src/actions/admin.ts  (admin-only server actions)
 *   - src/middleware.ts     (route gating for /admin/*)
 *   - src/lib/services/rateLimit.ts (bypasses all rate limits)
 *   - src/app/api/admin/usage/route.ts (dashboard auth)
 *
 * Reads additional comma-separated emails from `process.env.ADMIN_EMAILS`.
 */
const DEFAULT_ADMIN_EMAILS = [
  'abhishekjose780@gmail.com',
  'johannjoseph232006@gmail.com',
];

function getAdminEmailSet(): Set<string> {
  const extra = (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return new Set([...DEFAULT_ADMIN_EMAILS, ...extra]);
}

export const ADMIN_EMAILS: ReadonlySet<string> = getAdminEmailSet();

export function isAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return getAdminEmailSet().has(email.trim().toLowerCase());
}
