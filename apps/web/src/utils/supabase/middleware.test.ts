import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ claims: null as Record<string, unknown> | null }));

vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({
    auth: { getClaims: async () => ({ data: auth.claims ? { claims: auth.claims } : null }) },
  }),
}));

const { updateSession } = await import('./middleware');

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://example.supabase.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'publishable-key');
  auth.claims = null;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function redirectTarget(response: Response): string | null {
  const location = response.headers.get('location');
  if (!location) return null;
  const url = new URL(location);
  return `${url.pathname}${url.search}`;
}

describe('updateSession', () => {
  it('sends a signed-out page visit to the login screen with only the requested page', async () => {
    const response = await updateSession(
      new NextRequest('https://ops.example.com/projects?view=board&error=invalid'),
    );

    // The page's own query lives inside `next`; left on /login too, a stray
    // `error` showed a sign-in failure before any attempt.
    expect(redirectTarget(response)).toBe(
      '/login?next=%2Fprojects%3Fview%3Dboard%26error%3Dinvalid',
    );
  });

  it('sends an already signed-in visit to the login screen on to the requested page', async () => {
    auth.claims = { sub: 'user-1' };

    const response = await updateSession(
      new NextRequest('https://ops.example.com/login?next=%2Fprojects%3Fview%3Dboard'),
    );

    expect(redirectTarget(response)).toBe('/projects?view=board');
  });

  it('sends an already signed-in visit with an unsafe next to the default page', async () => {
    auth.claims = { sub: 'user-1' };

    const response = await updateSession(
      new NextRequest('https://ops.example.com/login?next=%2F%2Fevil.example'),
    );

    expect(redirectTarget(response)).toBe('/');
    expect(new URL(response.headers.get('location')!).host).toBe('ops.example.com');
  });

  it('sends a local dev sign-in visit to the login screen on to the requested page', async () => {
    const request = new NextRequest('http://localhost:3000/login?next=%2Fcalendar');
    request.cookies.set('ops-dev-auth', 'local');

    const response = await updateSession(request);

    expect(redirectTarget(response)).toBe('/calendar');
  });
});
