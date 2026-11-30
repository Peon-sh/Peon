import { prisma } from '@/lib/prisma';
import { TooManyRequestsError } from '@/lib/errors';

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
 * Check every rule; if any is exceeded throw a 429 without recording anything.
 * Otherwise record one hit per distinct key and prune hits that are older than
 * that key's longest window.
 *
 * Backed by Postgres so limits hold across restarts and multiple app instances.
 * Two requests racing at the exact same moment can both pass; that is fine for
 * abuse protection, which only needs to stop sustained bursts.
 */
export async function enforceRateLimits(
  rules: RateLimitRule[],
  message = 'Too many requests',
): Promise<void> {
  const now = Date.now();

  for (const rule of rules) {
    const since = new Date(now - rule.windowMs);
    const count = await prisma.rateLimitHit.count({
      where: { key: rule.key, createdAt: { gte: since } },
    });
    if (count < rule.limit) continue;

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

  const longestWindow = new Map<string, number>();
  for (const rule of rules) {
    longestWindow.set(rule.key, Math.max(longestWindow.get(rule.key) ?? 0, rule.windowMs));
  }
  const keys = [...longestWindow.keys()];
  if (keys.length === 0) return;

  await prisma.rateLimitHit.createMany({ data: keys.map((key) => ({ key })) });
  await prisma.rateLimitHit.deleteMany({
    where: {
      OR: keys.map((key) => ({
        key,
        createdAt: { lt: new Date(now - longestWindow.get(key)!) },
      })),
    },
  });
}
