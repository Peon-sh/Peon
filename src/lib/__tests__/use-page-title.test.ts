import { describe, expect, it } from 'vitest';
import { formatPageTitle } from '../use-page-title';

describe('formatPageTitle', () => {
  it('joins parts from most to least specific and adds the app name', () => {
    expect(formatPageTitle(['blog-db', 'Environment', 'blog-app'])).toBe(
      'blog-db · Environment · blog-app — Peon',
    );
  });

  it('skips missing parts while data is loading', () => {
    expect(formatPageTitle([undefined, 'Environment', null])).toBe('Environment — Peon');
    expect(formatPageTitle(['  ', ''])).toBe('Peon');
  });

  it('works for a simple page', () => {
    expect(formatPageTitle(['Storages'])).toBe('Storages — Peon');
  });
});
