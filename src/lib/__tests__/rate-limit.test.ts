import { beforeEach, describe, expect, it, vi } from 'vitest';

const count = vi.fn();
const findFirst = vi.fn();
const createManyAndReturn = vi.fn();
const deleteMany = vi.fn();

vi.mock('@/lib/prisma', () => ({
  prisma: {
    rateLimitHit: {
      count: (...a: unknown[]) => count(...a),
      findFirst: (...a: unknown[]) => findFirst(...a),
      createManyAndReturn: (...a: unknown[]) => createManyAndReturn(...a),
      deleteMany: (...a: unknown[]) => deleteMany(...a),
    },
  },
}));

import { enforceRateLimits, pruneRateLimitHits } from '../rate-limit';
import { TooManyRequestsError } from '../errors';
import { resetOtpRules } from '@/services/internal/auth/otp-rate-limit';

const HOUR = 60 * 60 * 1000;
const NOW = new Date('2026-11-30T12:00:00Z');

describe('enforceRateLimits', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    createManyAndReturn.mockImplementation(({ data }: { data: unknown[] }) =>
      Promise.resolve(data.map((_, i) => ({ id: `own${i}` }))),
    );
  });

  it('inserts one hit per distinct key BEFORE counting, and keeps it when allowed', async () => {
    count.mockResolvedValue(1); // only our own hit
    await enforceRateLimits([
      { key: 'a', limit: 1, windowMs: 60_000 },
      { key: 'a', limit: 3, windowMs: HOUR },
      { key: 'b', limit: 10, windowMs: HOUR },
    ]);
    expect(createManyAndReturn).toHaveBeenCalledWith({
      data: [
        { key: 'a', createdAt: NOW },
        { key: 'b', createdAt: NOW },
      ],
      select: { id: true },
    });
    expect(createManyAndReturn.mock.invocationCallOrder[0]).toBeLessThan(
      count.mock.invocationCallOrder[0],
    );
    expect(deleteMany).not.toHaveBeenCalled();
  });

  it('allows exactly `limit` hits including its own', async () => {
    count.mockResolvedValue(3);
    await expect(
      enforceRateLimits([{ key: 'a', limit: 3, windowMs: HOUR }]),
    ).resolves.toBeUndefined();
  });

  it('removes its own hits and throws 429 with retry-after when over the limit', async () => {
    count.mockResolvedValueOnce(4); // 3 earlier + ours
    // Oldest other hit in the window was 45 minutes ago → frees up in 15 minutes.
    findFirst.mockResolvedValue({ createdAt: new Date(NOW.getTime() - 45 * 60 * 1000) });

    const err = await enforceRateLimits(
      [{ key: 'a', limit: 3, windowMs: HOUR }],
      'Too many reset code requests',
    ).catch((e) => e);

    expect(err).toBeInstanceOf(TooManyRequestsError);
    expect(err.status).toBe(429);
    expect(err.retryAfterSeconds).toBe(15 * 60);
    expect(err.message).toBe('Too many reset code requests. Please try again in 15 minutes.');
    expect(deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['own0'] } } });
  });

  it('a parallel burst cannot all pass: each request counts the others', async () => {
    // Simulate 5 concurrent requests against limit 1: every count sees all 5 rows.
    count.mockResolvedValue(5);
    findFirst.mockResolvedValue(null);
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        enforceRateLimits([{ key: 'a', limit: 1, windowMs: 60_000 }]),
      ),
    );
    expect(results.every((r) => r.status === 'rejected')).toBe(true);
  });

  it('reports seconds for short cooldowns', async () => {
    count.mockResolvedValueOnce(2);
    findFirst.mockResolvedValue({ createdAt: new Date(NOW.getTime() - 20_000) });
    const err = await enforceRateLimits([{ key: 'a', limit: 1, windowMs: 60_000 }]).catch(
      (e) => e,
    );
    expect(err.retryAfterSeconds).toBe(40);
    expect(err.message).toContain('40 seconds');
  });

  it('rejects windows longer than the prune retention', async () => {
    await expect(
      enforceRateLimits([{ key: 'a', limit: 1, windowMs: 2 * HOUR }]),
    ).rejects.toThrow(/exceeds retention/);
    expect(createManyAndReturn).not.toHaveBeenCalled();
  });
});

describe('pruneRateLimitHits', () => {
  it('deletes every hit older than one hour, for all keys', async () => {
    deleteMany.mockResolvedValue({ count: 7 });
    expect(await pruneRateLimitHits(NOW)).toBe(7);
    expect(deleteMany).toHaveBeenCalledWith({
      where: { createdAt: { lt: new Date(NOW.getTime() - HOUR) } },
    });
  });
});

describe('resetOtpRules', () => {
  it('normalises email and includes the IP rule when an IP is known', () => {
    const rules = resetOtpRules('  Foo@Example.COM ', '203.0.113.10');
    expect(rules.map((r) => r.key)).toEqual([
      'otp:reset:email:foo@example.com',
      'otp:reset:email:foo@example.com',
      'otp:reset:ip:203.0.113.10',
    ]);
  });

  it('skips the IP rule when the IP is unknown', () => {
    expect(resetOtpRules('a@b.com', null)).toHaveLength(2);
  });
});
