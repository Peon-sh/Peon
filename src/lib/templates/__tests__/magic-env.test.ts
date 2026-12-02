import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseDomain } from '@/lib/docker/labels';
import { createSupabaseMagicJwt, generateMagicEnv } from '@/lib/templates/magic-env';

const ctx = {
  serviceSlug: 'n8n',
  serviceUuid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
  baseDomain: '1.2.3.4.sslip.io',
};

function verifyHs256(jwt: string, secret: string): Record<string, unknown> {
  const [header, payload, sig] = jwt.split('.');
  expect(header && payload && sig).toBeTruthy();
  const expected = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
  expect(sig).toBe(expected);
  return JSON.parse(Buffer.from(payload!, 'base64url').toString()) as Record<string, unknown>;
}

describe('magic env SERVICE_URL scheme', () => {
  it('emits https URLs alongside the bare FQDN', () => {
    const env = generateMagicEnv('SERVICE_URL_N8N_5678', { ...ctx, https: true });

    expect(env.SERVICE_FQDN_N8N_5678).toBe('n8n-aaaaaaaa.1.2.3.4.sslip.io');
    expect(env.SERVICE_URL_N8N_5678).toBe('https://n8n-aaaaaaaa.1.2.3.4.sslip.io');
  });

  // The proxy derives the scheme from the domain string, so these two have to
  // agree: a bare hostname gets a TLS router with a Let's Encrypt cert, and an
  // app told `http://` would hand the browser links it then blocks.
  it('agrees with the scheme the proxy serves that host on', () => {
    const env = generateMagicEnv('SERVICE_URL_N8N_5678', { ...ctx, https: true });

    const host = env.SERVICE_FQDN_N8N_5678!;
    expect(parseDomain(host).scheme).toBe('https');
    expect(env.SERVICE_URL_N8N_5678).toBe(`https://${host}`);
  });

  it('still emits http when asked, for hosts with no proxy in front', () => {
    const env = generateMagicEnv('SERVICE_URL_N8N_5678', {
      ...ctx,
      baseDomain: null,
      https: false,
    });

    expect(env.SERVICE_URL_N8N_5678).toBe('http://n8n-aaaaaaaa.localhost');
  });

  it('gives the FQDN twin the same host as the URL', () => {
    const env = generateMagicEnv('SERVICE_FQDN_APP', { ...ctx, https: true });

    expect(env.SERVICE_URL_APP).toBe(`https://${env.SERVICE_FQDN_APP}`);
  });
});

describe('magic env Supabase JWTs', () => {
  it('signs anon and service_role keys with SERVICE_PASSWORD_JWT', () => {
    const env = generateMagicEnv(
      'SERVICE_PASSWORD_JWT SERVICE_SUPABASEANON_KEY SERVICE_SUPABASESERVICE_KEY',
      ctx,
    );

    expect(env.SERVICE_PASSWORD_JWT).toMatch(/^[A-Za-z0-9]{32}$/);
    expect(env.SERVICE_SUPABASEANON_KEY!.split('.')).toHaveLength(3);
    expect(env.SERVICE_SUPABASESERVICE_KEY!.split('.')).toHaveLength(3);

    const anon = verifyHs256(env.SERVICE_SUPABASEANON_KEY!, env.SERVICE_PASSWORD_JWT!);
    expect(anon.role).toBe('anon');
    expect(anon.iss).toBe('supabase');

    const service = verifyHs256(env.SERVICE_SUPABASESERVICE_KEY!, env.SERVICE_PASSWORD_JWT!);
    expect(service.role).toBe('service_role');
    expect(service.iss).toBe('supabase');
  });

  it('still creates JWTs when supabase keys appear before the password key in compose', () => {
    const env = generateMagicEnv(
      'SERVICE_SUPABASESERVICE_KEY SERVICE_SUPABASEANON_KEY SERVICE_PASSWORD_JWT',
      ctx,
    );

    const anon = verifyHs256(env.SERVICE_SUPABASEANON_KEY!, env.SERVICE_PASSWORD_JWT!);
    expect(anon.role).toBe('anon');
  });

  it('createSupabaseMagicJwt embeds the requested role', () => {
    const jwt = createSupabaseMagicJwt('test-secret-at-least-32-chars!!', 'service_role');
    const claims = verifyHs256(jwt, 'test-secret-at-least-32-chars!!');
    expect(claims.role).toBe('service_role');
  });

  it('does not change ordinary PASSWORD generation for other services', () => {
    const env = generateMagicEnv('SERVICE_PASSWORD_POSTGRES SERVICE_USER_ADMIN', ctx);
    expect(env.SERVICE_PASSWORD_POSTGRES).toMatch(/^[A-Za-z0-9]{32}$/);
    expect(env.SERVICE_USER_ADMIN).toMatch(/^[A-Za-z0-9]{16}$/);
    expect(env.SERVICE_SUPABASEANON_KEY).toBeUndefined();
  });
});
