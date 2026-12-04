import { enforceRateLimits, type RateLimitRule } from '@/lib/rate-limit';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/** Limits for sending password-reset codes. */
export const RESET_OTP_LIMITS = {
  /** Minimum gap between two codes for the same email. */
  emailCooldownMs: MINUTE,
  /** Max codes per email per hour (also caps code-guessing to 3 × 5 tries/hour). */
  emailPerHour: 3,
  /** Max reset requests per client IP per hour, across all emails. */
  ipPerHour: 10,
} as const;

export function resetOtpRules(email: string, ip: string | null): RateLimitRule[] {
  const emailKey = `otp:reset:email:${email.trim().toLowerCase()}`;
  const rules: RateLimitRule[] = [
    { key: emailKey, limit: 1, windowMs: RESET_OTP_LIMITS.emailCooldownMs },
    { key: emailKey, limit: RESET_OTP_LIMITS.emailPerHour, windowMs: HOUR },
  ];
  if (ip) {
    rules.push({ key: `otp:reset:ip:${ip}`, limit: RESET_OTP_LIMITS.ipPerHour, windowMs: HOUR });
  }
  return rules;
}

/**
 * Throws 429 when too many reset codes were requested. Call this BEFORE checking
 * whether the account exists, so the response doesn't reveal registered emails.
 */
export function assertResetOtpAllowed(email: string, ip: string | null): Promise<void> {
  return enforceRateLimits(resetOtpRules(email, ip), 'Too many reset code requests');
}
