import { describe, expect, it } from 'vitest';
import {
  assertNotDisposableEmail,
  emailDomain,
  isDisposableEmail,
} from '../disposable-email';

describe('emailDomain', () => {
  it('extracts a lowercase domain', () => {
    expect(emailDomain('User@Example.COM')).toBe('example.com');
    expect(emailDomain('  a@b.co  ')).toBe('b.co');
  });

  it('returns null for malformed addresses', () => {
    expect(emailDomain('')).toBeNull();
    expect(emailDomain('no-at')).toBeNull();
    expect(emailDomain('@nodomain')).toBeNull();
    expect(emailDomain('user@')).toBeNull();
    expect(emailDomain('user@localhost')).toBeNull();
  });
});

describe('isDisposableEmail', () => {
  it('blocks known disposable domains including euploading.com', () => {
    expect(isDisposableEmail('alice@euploading.com')).toBe(true);
    expect(isDisposableEmail('x@mailinator.com')).toBe(true);
    expect(isDisposableEmail('x@yopmail.com')).toBe(true);
    expect(isDisposableEmail('x@guerrillamail.com')).toBe(true);
    expect(isDisposableEmail('x@10minutemail.com')).toBe(true);
  });

  it('matches disposable parent domains for subdomains', () => {
    expect(isDisposableEmail('x@mail.guerrillamail.com')).toBe(true);
    expect(isDisposableEmail('x@foo.euploading.com')).toBe(true);
  });

  it('allows normal providers', () => {
    expect(isDisposableEmail('hiren@advant.xyz')).toBe(false);
    expect(isDisposableEmail('user@gmail.com')).toBe(false);
    expect(isDisposableEmail('user@outlook.com')).toBe(false);
    expect(isDisposableEmail('user@company.co.uk')).toBe(false);
  });

  it('is case-insensitive', () => {
    expect(isDisposableEmail('Alice@EUPLOADING.COM')).toBe(true);
  });
});

describe('assertNotDisposableEmail', () => {
  it('allows normal addresses', () => {
    expect(() => assertNotDisposableEmail('user@gmail.com')).not.toThrow();
  });

  it('rejects disposable addresses with a stable code', () => {
    try {
      assertNotDisposableEmail('recon@euploading.com');
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toMatchObject({
        status: 422,
        code: 'DISPOSABLE_EMAIL',
        message: 'Disposable or temporary email addresses are not allowed.',
      });
    }
  });
});
