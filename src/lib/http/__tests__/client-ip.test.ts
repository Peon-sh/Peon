import { describe, expect, it } from 'vitest';
import { getTrustedClientIp } from '../client-ip';

describe('getTrustedClientIp', () => {
  it('uses cf-connecting-ip', () => {
    expect(getTrustedClientIp(new Headers({ 'cf-connecting-ip': '49.36.10.20' }))).toBe(
      '49.36.10.20',
    );
    expect(getTrustedClientIp(new Headers({ 'cf-connecting-ip': '2001:db8::1' }))).toBe(
      '2001:db8::1',
    );
  });

  it('ignores client-controlled X-Forwarded-For', () => {
    const headers = new Headers({ 'x-forwarded-for': '1.2.3.4, 49.36.10.20' });
    expect(getTrustedClientIp(headers)).toBeNull();
  });

  it('prefers cf-connecting-ip over a spoofed X-Forwarded-For', () => {
    const headers = new Headers({
      'x-forwarded-for': '1.2.3.4',
      'cf-connecting-ip': '49.36.10.20',
    });
    expect(getTrustedClientIp(headers)).toBe('49.36.10.20');
  });

  it('returns null for missing or invalid values', () => {
    expect(getTrustedClientIp(new Headers())).toBeNull();
    expect(getTrustedClientIp(new Headers({ 'cf-connecting-ip': 'not-an-ip' }))).toBeNull();
  });
});
