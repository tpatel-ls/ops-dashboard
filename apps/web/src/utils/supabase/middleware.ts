import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { DEV_AUTH_COOKIE, DEV_AUTH_VALUE, isDevAuthAvailable } from '@/lib/dev-auth';
import { requestedAuthPath, safeNextPath } from '@/lib/auth-navigation';
import { supabasePublicConfig } from './config';

/**
 * Refreshes the Supabase session cookie on every matched request and gates page
 * navigations behind auth (2026 pattern: getClaims, never getSession server-side).
 *
 * Local-first safety: when Supabase isn't configured, this is a no-op so the app
 * runs fully on-device. API routes are never redirected - they self-guard
 * (same-origin / OPS_API_SECRET bearer) and must return JSON, not an HTML redirect.
 */
const PUBLIC_PATHS = ['/login', '/auth', '/~offline'];

export async function updateSession(request: NextRequest): Promise<NextResponse> {
  const { pathname, hostname } = request.nextUrl;
  const isApi = pathname.startsWith('/api');
  const isPublic = PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const hasDevAuth =
    isDevAuthAvailable(hostname) && request.cookies.get(DEV_AUTH_COOKIE)?.value === DEV_AUTH_VALUE;

  if (hasDevAuth) {
    if (pathname === '/login') return redirectPastLogin(request);
    return NextResponse.next({ request });
  }

  const config = supabasePublicConfig(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  );

  // Not configured: local-first, no auth gate.
  if (!config) return NextResponse.next({ request });

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(config.url, config.key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        supabaseResponse = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          supabaseResponse.cookies.set(name, value, options),
        );
      },
    },
  });

  // IMPORTANT: getClaims() validates the JWT (locally with the project's signing
  // keys when available). Do not insert logic between createServerClient and this.
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims ?? null;

  // Redirect only real page navigations; APIs self-guard and return JSON.
  if (!claims && !isApi && !isPublic) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = '/login';
    // The page's query is carried inside `next`. Keeping it on /login as well
    // let a stray `error` show a sign-in failure before any attempt.
    redirectUrl.search = '';
    redirectUrl.searchParams.set('next', requestedAuthPath(pathname, request.nextUrl.search));
    return NextResponse.redirect(redirectUrl);
  }

  // Already signed in → skip the login screen.
  if (claims && pathname === '/login') return redirectPastLogin(request);

  return supabaseResponse;
}

/**
 * Send a signed-in visit to the login screen on to the page it asked for. It
 * used to go to the default page, so a login tab left open while signing in
 * elsewhere lost its `next` on reload.
 */
function redirectPastLogin(request: NextRequest): NextResponse {
  const destination = safeNextPath(request.nextUrl.searchParams.get('next'));
  return NextResponse.redirect(new URL(destination, request.nextUrl.origin));
}
