import { describe, expect, it } from 'vitest';
import {
  assertSafeDisplayName,
  containsUnsafeDisplayChars,
  displayNameSchema,
  sanitizeDisplayName,
} from '../display-name';

describe('display-name validation', () => {
  it('allows normal names', () => {
    expect(containsUnsafeDisplayChars("Alice's Workspace")).toBe(false);
    expect(sanitizeDisplayName('  Acme Corp  ')).toBe('Acme Corp');
    expect(() => assertSafeDisplayName('Peon Prod')).not.toThrow();
    expect(displayNameSchema(80).safeParse('Advant Internal').success).toBe(true);
  });

  it('rejects HTML/SVG breakout characters', () => {
    expect(containsUnsafeDisplayChars('<svg onload=alert(1)>')).toBe(true);
    expect(containsUnsafeDisplayChars('</script><b>x</b>')).toBe(true);
    expect(() => assertSafeDisplayName('<b>PWN</b>')).toThrow(/cannot contain/);
    expect(displayNameSchema(80).safeParse('<svg onload=x>').success).toBe(false);
  });

  it('strips unsafe characters for external identity names', () => {
    expect(sanitizeDisplayName('<b>PWN26192</b>&"<x>')).toBe('bPWN26192/b&"x');
    expect(sanitizeDisplayName(`</script><svg/onload=alert(1)>`)).toBe('/scriptsvg/onload=alert(1)');
  });
});
