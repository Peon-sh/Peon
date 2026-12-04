import { prisma } from '@/lib/prisma';
import { TooManyRequestsError } from '@/lib/errors';

/** Hits older than this are deleted by `pruneRateLimitHits`. No rule window may exceed it. */
export const RATE_LIMIT_RETENTION_MS = 60 * 60 * 1000;

/** "At most `limit` hits for `key` within the last `windowMs` milliseconds." */
export type RateLimitRule = {
  key: string;
  limit: number;
  windowMs: number;
};

function formatWait(seconds: number): string {
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} minute${minutes === 1 ? '' : 's'}`;
}

/**
 * Record one hit per distinct key, then check every rule counting that hit.
 * If any rule is exceeded, remove the hits just recorded and throw a 429.
 *
 * Inserting before counting closes the check-then-insert race: N concurrent
 * requests each see the others' rows, so at most `limit` of them can pass.
 * Under a burst this errs on the strict side (a request may be rejected
 * because of a concurrent request that is itself rejected), which is the
 * safe direction for abuse protection.
 *
 * Backed by Postgres so limits hold across restarts and multiple app instances.
 */
export async function enforceRateLimits(
  rules: RateLimitRule[],
  message = 'Too many requests',
): Promise<void> {
  if (rules.length === 0) return;
  for (const rule of rules) {
    if (rule.windowMs > RATE_LIMIT_RETENTION_MS) {
      throw new Error(`Rate limit window for "${rule.key}" exceeds retention`);
    }
  }

  const now = Date.now();
  // Set createdAt from the same clock used for the window maths below.
  const createdAt = new Date(now);
  const keys = [...new Set(rules.map((rule) => rule.key))];
  const ownHits = await prisma.rateLimitHit.createManyAndReturn({
    data: keys.map((key) => ({ key, createdAt })),
    select: { id: true },
  });
  const ownIds = ownHits.map((hit) => hit.id);

  for (const rule of rules) {
    const since = new Date(now - rule.windowMs);
    const count = await prisma.rateLimitHit.count({
      where: { key: rule.key, createdAt: { gte: since } },
    });
    if (count <= rule.limit) continue;

    await prisma.rateLimitHit.deleteMany({ where: { id: { in: ownIds } } });

    // The earliest other hit in the window is the next to expire.
    const oldest = await prisma.rateLimitHit.findFirst({
      where: { key: rule.key, createdAt: { gte: since } },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    });
    const freesAt = (oldest?.createdAt.getTime() ?? now) + rule.windowMs;
    const retryAfterSeconds = Math.max(1, Math.ceil((freesAt - now) / 1000));
    throw new TooManyRequestsError(
      `${message}. Please try again in ${formatWait(retryAfterSeconds)}.`,
      retryAfterSeconds,
    );
  }
}

/** Delete every hit older than the retention period. Run periodically by the scheduler. */
export async function pruneRateLimitHits(now: Date = new Date()): Promise<number> {
  const { count } = await prisma.rateLimitHit.deleteMany({
    where: { createdAt: { lt: new Date(now.getTime() - RATE_LIMIT_RETENTION_MS) } },
  });
  return count;
}
