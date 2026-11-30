import { beforeEach, describe, expect, it, vi } from 'vitest';

const count = vi.fn();
const findFirst = vi.fn();
const createMany = vi.fn();
const deleteMany = vi.fn();

vi.mock('@/lib/prisma', () => ({
  prisma: {
    rateLimitHit: {
      count: (...a: unknown[]) => count(...a),
      findFirst: (...a: unknown[]) => findFirst(...a),
      createMany: (...a: unknown[]) => createMany(...a),
      deleteMany: (...a: unknown[]) => deleteMany(...a),
    },
  },
}));

import { enforceRateLimits } from '../rate-limit';
import { TooManyRequestsError } from '../errors';
import { resetOtpRules } from '@/services/internal/auth/otp-rate-limit';

const HOUR = 60 * 60 * 1000;

describe('enforceRateLimits', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-30T12:00:00Z'));
  });

  it('records one hit per distinct key when under all limits', async () => {
    count.mockResolvedValue(0);
    await enforceRateLimits([
      { key: 'a', limit: 1, windowMs: 60_000 },
      { key: 'a', limit: 3, windowMs: HOUR },
      { key: 'b', limit: 10, windowMs: HOUR },
    ]);
    expect(createMany).toHaveBeenCalledWith({ data: [{ key: 'a' }, { key: 'b' }] });
    expect(deleteMany).toHaveBeenCalledOnce();
  });

  it('throws 429 with retry-after and records nothing when a limit is hit', async () => {
    count.mockResolvedValueOnce(3);
    // Oldest hit in the window was 45 minutes ago → frees up in 15 minutes.
    findFirst.mockResolvedValue({ createdAt: new Date(Date.now() - 45 * 60 * 1000) });

    const err = await enforceRateLimits(
      [{ key: 'a', limit: 3, windowMs: HOUR }],
      'Too many reset code requests',
    ).catch((e) => e);

    expect(err).toBeInstanceOf(TooManyRequestsError);
    expect(err.status).toBe(429);
    expect(err.retryAfterSeconds).toBe(15 * 60);
    expect(err.message).toBe('Too many reset code requests. Please try again in 15 minutes.');
    expect(createMany).not.toHaveBeenCalled();
  });

  it('reports seconds for short cooldowns', async () => {
    count.mockResolvedValueOnce(1);
    findFirst.mockResolvedValue({ createdAt: new Date(Date.now() - 20_000) });
    const err = await enforceRateLimits([{ key: 'a', limit: 1, windowMs: 60_000 }]).catch(
      (e) => e,
    );
    expect(err.retryAfterSeconds).toBe(40);
    expect(err.message).toContain('40 seconds');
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
