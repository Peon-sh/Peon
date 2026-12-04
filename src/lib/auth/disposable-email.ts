import { AppError } from '@/lib/errors';
import { DISPOSABLE_EMAIL_DOMAINS } from './disposable-email-domains';

/** Extract the lowercase domain from an email, or null if the address is malformed. */
export function emailDomain(email: string): string | null {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf('@');
  if (at <= 0 || at === trimmed.length - 1) return null;
  const domain = trimmed.slice(at + 1);
  if (!domain.includes('.') || domain.startsWith('.') || domain.endsWith('.')) return null;
  return domain;
}

/**
 * True when the email's domain (or any parent domain) is on the disposable list.
 * e.g. `foo@mail.guerrillamail.com` matches `guerrillamail.com`.
 */
export function isDisposableEmail(email: string): boolean {
  const domain = emailDomain(email);
  if (!domain) return false;

  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) return true;

  const parts = domain.split('.');
  for (let i = 1; i < parts.length - 1; i++) {
    const parent = parts.slice(i).join('.');
    if (DISPOSABLE_EMAIL_DOMAINS.has(parent)) return true;
  }
  return false;
}

/** Reject disposable / temporary addresses for signup and invitations. */
export function assertNotDisposableEmail(email: string): void {
  if (isDisposableEmail(email)) {
    throw new AppError(
      'Disposable or temporary email addresses are not allowed.',
      422,
      'DISPOSABLE_EMAIL',
    );
  }
}
