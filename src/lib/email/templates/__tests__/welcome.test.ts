import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/env', () => ({
  serverEnv: () => ({ APP_URL: 'https://app.peon.sh' }),
}));

import { welcomeEmailTemplate } from '../welcome';

describe('welcomeEmailTemplate', () => {
  it('escapes HTML in the user name', () => {
    const rendered = welcomeEmailTemplate(`<svg onload="location='//evil.test'">`);
    expect(rendered.html).not.toContain('<svg onload');
    expect(rendered.html).toContain('&lt;svg onload=');
    expect(rendered.html).toContain('Hi &lt;svg');
  });

  it('escapes the document title', () => {
    const rendered = welcomeEmailTemplate('Alice');
    expect(rendered.html).toMatch(/<title>Welcome to Peon<\/title>/);
  });
});
