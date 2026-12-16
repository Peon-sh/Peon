'use client';

import { useEffect } from 'react';

const APP_NAME = 'Peon';

/**
 * Build a browser tab title from the most specific part to the least,
 * e.g. `['blog-db', 'Environment', 'blog-app']` → "blog-db · Environment · blog-app — Peon".
 * Empty parts (data still loading) are skipped.
 */
export function formatPageTitle(parts: ReadonlyArray<string | null | undefined>): string {
  const filled = parts.map((p) => p?.trim()).filter((p): p is string => !!p);
  return filled.length ? `${filled.join(' · ')} — ${APP_NAME}` : APP_NAME;
}

/**
 * Set the browser tab title for a client page, so it shows in the tab and
 * Chrome's address-bar history suggestions. Pages here are Client Components,
 * which can't export `metadata`. Resets to "Peon" when the page unmounts so
 * a page without a title never shows the previous page's one.
 */
export function usePageTitle(...parts: Array<string | null | undefined>): void {
  const title = formatPageTitle(parts);
  useEffect(() => {
    const apply = () => {
      if (document.title !== title) document.title = title;
    };
    apply();
    // On client-side navigation Next.js re-applies the root layout's metadata
    // title ("Peon") after this effect has run, so watch <head> and put the
    // page title back whenever it is overwritten.
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      document.title = APP_NAME;
    };
  }, [title]);
}
