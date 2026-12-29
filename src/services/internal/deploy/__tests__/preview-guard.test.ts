import { describe, it, expect, vi } from 'vitest';
import type { Route } from 'playwright';
import {
  MAX_PREVIEW_REDIRECTS,
  checkPreviewUrl,
  createPreviewRequestGuard,
  type PreviewUrlCheck,
} from '../preview-guard';

type FakeResponse = { status: number; location?: string };

/** A Route whose fetches are answered from `responses`, keyed by URL. */
function fakeRoute(url: string, responses: Record<string, FakeResponse>) {
  const fetched: string[] = [];
  const route = {
    request: () => ({ url: () => url }),
    abort: vi.fn(async () => undefined),
    continue: vi.fn(async () => undefined),
    fulfill: vi.fn(async () => undefined),
    fetch: vi.fn(async (opts: { url?: string; maxRedirects?: number }) => {
      expect(opts.maxRedirects).toBe(0);
      const target = opts.url ?? url;
      fetched.push(target);
      const res = responses[target];
      if (!res) throw new Error(`unexpected fetch ${target}`);
      return {
        status: () => res.status,
        headers: () => (res.location ? { location: res.location } : {}),
      };
    }),
  };
  return { route, asRoute: route as unknown as Route, fetched };
}

/** Treats any host named `internal` as a restricted address. */
const check: PreviewUrlCheck = async (url) => {
  if (new URL(url).hostname === 'internal') throw new Error('restricted');
};

describe('createPreviewRequestGuard', () => {
  it('fulfills a safe request with its response', async () => {
    const guard = createPreviewRequestGuard(check);
    const { route, asRoute } = fakeRoute('https://app.example/', {
      'https://app.example/': { status: 200 },
    });
    await guard.handle(asRoute);
    expect(route.fulfill).toHaveBeenCalledOnce();
    expect(route.abort).not.toHaveBeenCalled();
    expect(guard.blocked).toEqual([]);
  });

  it('blocks a restricted request without fetching it', async () => {
    const guard = createPreviewRequestGuard(check);
    const { route, asRoute } = fakeRoute('http://internal/latest/meta-data', {});
    await guard.handle(asRoute);
    expect(route.abort).toHaveBeenCalledWith('blockedbyclient');
    expect(route.fetch).not.toHaveBeenCalled();
    expect(guard.blocked).toEqual(['http://internal/latest/meta-data']);
  });

  it('blocks a redirect to a restricted address before following it', async () => {
    const guard = createPreviewRequestGuard(check);
    const { route, asRoute, fetched } = fakeRoute('https://app.example/', {
      'https://app.example/': { status: 302, location: 'http://internal/secret' },
    });
    await guard.handle(asRoute);
    expect(route.abort).toHaveBeenCalledWith('blockedbyclient');
    expect(route.fulfill).not.toHaveBeenCalled();
    expect(fetched).toEqual(['https://app.example/']);
    expect(guard.blocked).toEqual(['http://internal/secret']);
  });

  it('checks every hop of a redirect chain, not only the first', async () => {
    const guard = createPreviewRequestGuard(check);
    const { route, asRoute, fetched } = fakeRoute('https://a.example/', {
      'https://a.example/': { status: 301, location: 'https://b.example/' },
      'https://b.example/': { status: 307, location: 'http://internal/' },
    });
    await guard.handle(asRoute);
    expect(route.abort).toHaveBeenCalledWith('blockedbyclient');
    expect(fetched).toEqual(['https://a.example/', 'https://b.example/']);
  });

  it('follows safe redirects, resolving relative locations', async () => {
    const guard = createPreviewRequestGuard(check);
    const { route, asRoute, fetched } = fakeRoute('http://app.example/', {
      'http://app.example/': { status: 308, location: 'https://app.example/' },
      'https://app.example/': { status: 302, location: '/login' },
      'https://app.example/login': { status: 200 },
    });
    await guard.handle(asRoute);
    expect(fetched).toEqual([
      'http://app.example/',
      'https://app.example/',
      'https://app.example/login',
    ]);
    expect(route.fulfill).toHaveBeenCalledOnce();
  });

  it('gives up on redirect loops', async () => {
    const guard = createPreviewRequestGuard(check);
    const { route, asRoute, fetched } = fakeRoute('https://app.example/', {
      'https://app.example/': { status: 302, location: '/' },
    });
    await guard.handle(asRoute);
    expect(route.abort).toHaveBeenCalledWith('failed');
    expect(route.fulfill).not.toHaveBeenCalled();
    expect(fetched).toHaveLength(MAX_PREVIEW_REDIRECTS + 1);
  });

  it('aborts when the fetch fails', async () => {
    const guard = createPreviewRequestGuard(check);
    const { route, asRoute } = fakeRoute('https://down.example/', {});
    await guard.handle(asRoute);
    expect(route.abort).toHaveBeenCalledWith('failed');
  });

  it('lets data: URLs through without a network check', async () => {
    const guard = createPreviewRequestGuard(check);
    const { route, asRoute } = fakeRoute('data:image/png;base64,AAAA', {});
    await guard.handle(asRoute);
    expect(route.continue).toHaveBeenCalledOnce();
    expect(route.fetch).not.toHaveBeenCalled();
  });
});

describe('checkPreviewUrl', () => {
  it.each([
    'http://127.0.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://100.100.100.200/',
    'http://[::1]/',
    'file:///etc/passwd',
  ])('rejects %s', async (url) => {
    await expect(checkPreviewUrl(url)).rejects.toThrow();
  });

  it('allows a public IP over http', async () => {
    await expect(checkPreviewUrl('http://93.184.215.14/')).resolves.toBeUndefined();
  });
});
