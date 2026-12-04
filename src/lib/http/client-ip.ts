import { isIP } from 'node:net';

/**
 * Client IP for security controls such as rate limiting.
 *
 * Production runs behind Cloudflare, which sets `cf-connecting-ip` to the real
 * client address and overwrites any value the client sent. We deliberately do
 * NOT use `X-Forwarded-For` here: its first entry is client-controlled, so an
 * attacker could rotate fake IPs or spend another user's quota.
 *
 * This is only trustworthy while the origin accepts traffic solely from
 * Cloudflare. Returns null when the header is missing or not a valid IP
 * (e.g. local development); callers should then skip IP-based limits.
 *
 * Kept separate from `extractSessionMeta`, which is display-only metadata.
 */
export function getTrustedClientIp(headers: Headers): string | null {
  const value = headers.get('cf-connecting-ip')?.trim();
  if (!value || isIP(value) === 0) return null;
  return value;
}
