import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AUTH_DESTINATION,
  loginErrorPath,
  requestedAuthPath,
  safeNextPath,
} from './auth-navigation';

describe('safeNextPath', () => {
  it('defaults sign-in to the configured-view entry point', () => {
    expect(DEFAULT_AUTH_DESTINATION).toBe('/');
    expect(safeNextPath(undefined)).toBe('/');
    expect(safeNextPath('')).toBe('/');
  });

  it('keeps safe same-origin application paths', () => {
    expect(safeNextPath('/projects')).toBe('/projects');
    expect(safeNextPath('/tasks?status=open')).toBe('/tasks?status=open');
  });

  it('rejects protocol-relative and backslash redirects', () => {
    expect(safeNextPath('//example.com')).toBe('/');
    expect(safeNextPath('/\\example.com')).toBe('/');
    expect(safeNextPath('https://example.com')).toBe('/');
  });

  it('rejects encoded redirects and malformed escapes', () => {
    expect(safeNextPath('/%2f%2fevil.example')).toBe('/');
    expect(safeNextPath('/folder%5c..%5cevil')).toBe('/');
    expect(safeNextPath('/tasks%')).toBe('/');
    expect(safeNextPath('/%252f%252fevil.example')).toBe('/');
    expect(safeNextPath('/auth%252fsignout')).toBe('/');
  });

  it('rejects redirects that exceed the decode safety depth', () => {
    let encoded = '//evil.example';
    for (let depth = 0; depth < 5; depth += 1) encoded = encodeURIComponent(encoded);

    expect(safeNextPath(`/${encoded}`)).toBe('/');
  });

  it('rejects unreasonably long redirect destinations', () => {
    expect(safeNextPath(`/${'a'.repeat(2048)}`)).toBe('/');
  });

  it('rejects control characters in redirect destinations', () => {
    expect(safeNextPath('/tasks\nset-cookie: unsafe')).toBe('/');
    expect(safeNextPath('/tasks%0d%0aunsafe')).toBe('/');
  });

  it('rejects authentication routes that would loop after sign-in', () => {
    expect(safeNextPath('/login')).toBe('/');
    expect(safeNextPath('/LOGIN?error=invalid')).toBe('/');
    expect(safeNextPath('/auth/dev-login')).toBe('/');
    expect(safeNextPath('/auth/signout')).toBe('/');
    expect(safeNextPath('/auth%2fsignout')).toBe('/');
  });
});

describe('requestedAuthPath', () => {
  it('preserves encoded query text for safe paths', () => {
    expect(requestedAuthPath('/projects', '?status=doing&label=blue%2Bgreen')).toEqual(
      '/projects?status=doing&label=blue%2Bgreen',
    );
  });

  it('preserves the original query through sign-in', () => {
    expect(requestedAuthPath('/tasks', '?status=blocked&sort=due')).toBe(
      '/tasks?status=blocked&sort=due',
    );
  });

  it('ignores text that is not a URL query', () => {
    expect(requestedAuthPath('/tasks', 'https://example.com')).toBe('/tasks');
  });
});

describe('loginErrorPath', () => {
  it('keeps the requested page so a retry after a failed sign-in still lands there', () => {
    const url = new URL(loginErrorPath('invalid', '/tasks?status=open'), 'https://app.test');
    expect(url.pathname).toBe('/login');
    expect(url.searchParams.get('error')).toBe('invalid');
    expect(url.searchParams.get('next')).toBe('/tasks?status=open');
  });

  it('leaves next off for the default destination and for an unsafe path', () => {
    expect(loginErrorPath('invalid', '/')).toBe('/login?error=invalid');
    expect(loginErrorPath('invalid', '//evil.example')).toBe('/login?error=invalid');
    expect(loginErrorPath('not-configured', undefined)).toBe('/login?error=not-configured');
  });
});
