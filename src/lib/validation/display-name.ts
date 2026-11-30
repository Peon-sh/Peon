import { z } from 'zod';
import { ValidationError } from '@/lib/errors';

/** Characters that enable HTML/SVG breakout when names land in email HTML. */
const UNSAFE_DISPLAY_CHARS = /[<>]/;

export function containsUnsafeDisplayChars(value: string): boolean {
  return UNSAFE_DISPLAY_CHARS.test(value);
}

/** Strip angle brackets so Google / external names can still be stored safely. */
export function sanitizeDisplayName(value: string): string {
  return value.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
}

export function assertSafeDisplayName(value: string, label = 'Name'): void {
  if (containsUnsafeDisplayChars(value)) {
    throw new ValidationError(`${label} cannot contain < or > characters.`);
  }
}

/** Zod string for user-facing resource names (workspace, server, service, …). */
export function displayNameSchema(max: number, label = 'Name') {
  return z
    .string()
    .min(1)
    .max(max)
    .refine((v) => !containsUnsafeDisplayChars(v), {
      message: `${label} cannot contain < or > characters.`,
    });
}
