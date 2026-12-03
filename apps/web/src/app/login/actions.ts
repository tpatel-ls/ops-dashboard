'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { createClient } from '@/utils/supabase/server';
import { loginErrorPath, safeNextPath } from '@/lib/auth-navigation';

/**
 * Single-user email/password sign-in. Public signups are disabled in the
 * Supabase dashboard; this only signs the one existing user in.
 */
export async function login(formData: FormData): Promise<void> {
  const email = String(formData.get('email') ?? '').trim();
  const password = String(formData.get('password') ?? '');
  // Only allow same-origin absolute paths. Reject protocol-relative (`//evil`)
  // and backslash (`/\evil`) forms, which browsers resolve off-site (open redirect).
  const next = safeNextPath(String(formData.get('next') ?? ''));

  const supabase = await createClient();
  if (!supabase) {
    redirect(loginErrorPath('not-configured', next));
  }

  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    // Never reflect raw provider errors, only which kind of failure it was.
    redirect(loginErrorPath(signInFailure(error), next));
  }

  revalidatePath('/', 'layout');
  redirect(next);
}

/**
 * Every failed sign-in used to read "Incorrect email or password". A rate
 * limit or an unreachable auth server then sent someone with the right
 * password into retyping it, which only extends a rate limit.
 */
function signInFailure(error: { name?: string; status?: number; code?: string }): string {
  if (error.status === 429 || error.code === 'over_request_rate_limit') return 'rate-limited';
  // supabase-js reports a network failure as AuthRetryableFetchError, status 0.
  if (error.name === 'AuthRetryableFetchError' || error.status === 0) return 'unavailable';
  if (error.status !== undefined && error.status >= 500) return 'unavailable';
  return 'invalid';
}
