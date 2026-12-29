import type { APIResponse, Route } from 'playwright';
import { assertSafeEgressUrl } from '@/lib/net/egress';

/** Schemes that never touch the network, so there is nothing to check. */
const LOCAL_SCHEMES = new Set(['data:', 'blob:']);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
/** Same cap browsers use before giving up on a redirect loop. */
export const MAX_PREVIEW_REDIRECTS = 10;

/** Throws when the preview browser must not load `url`. */
export type PreviewUrlCheck = (url: string) => Promise<void>;

export const checkPreviewUrl: PreviewUrlCheck = async (url) => {
  if (LOCAL_SCHEMES.has(new URL(url).protocol)) return;
  await assertSafeEgressUrl(url, {
    // Deployments serve plain http until TLS is issued.
    allowHttp: true,
    label: 'Deployment preview request',
  });
};

export interface PreviewRequestGuard {
  /** Route handler: install with `context.route('**\/*', guard.handle)`. */
  handle: (route: Route) => Promise<void>;
  /** Addresses the page tried to load that failed the check. */
  readonly blocked: readonly string[];
}

/**
 * Checks every request the preview browser makes, not only the first URL:
 * a public page can redirect to, or embed, an internal address, and the
 * screenshot is published.
 *
 * Playwright routes only the first hop of a redirect chain; later hops go
 * straight to the network, even when the route answered with a 3xx. So
 * redirects are followed here, one checked hop at a time, and the browser
 * only ever receives the final response.
 */
export function createPreviewRequestGuard(
  check: PreviewUrlCheck = checkPreviewUrl,
): PreviewRequestGuard {
  const blocked: string[] = [];

  const isAllowed = async (url: string): Promise<boolean> => {
    try {
      await check(url);
      return true;
    } catch {
      blocked.push(url);
      return false;
    }
  };

  const handle = async (route: Route): Promise<void> => {
    let url = route.request().url();
    try {
      if (!(await isAllowed(url))) return await route.abort('blockedbyclient');
      if (LOCAL_SCHEMES.has(new URL(url).protocol)) return await route.continue();

      let response: APIResponse = await route.fetch({ maxRedirects: 0 });
      for (let hop = 0; REDIRECT_STATUSES.has(response.status()); hop++) {
        const location = response.headers()['location'];
        if (!location) break;
        if (hop >= MAX_PREVIEW_REDIRECTS) return await route.abort('failed');

        url = new URL(location, url).toString();
        if (!(await isAllowed(url))) return await route.abort('blockedbyclient');
        response = await route.fetch({ url, maxRedirects: 0 });
      }

      await route.fulfill({ response });
    } catch {
      // Network failure, or the page closed mid-request.
      await route.abort('failed').catch(() => undefined);
    }
  };

  return { handle, blocked };
}
